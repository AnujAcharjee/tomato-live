# Tomato Live: order dispatch and live tracking backend

## Overview

Tomato does 50,000 orders a day in one city. When food is ready, the nearest free rider must be assigned within seconds. No order may go to two riders, no rider may take more than they can carry, and customers must see the rider move live with an ETA.

Build the backend. A frontend is optional; the API is what we test.

## Architecture expected

- Order API
- An async dispatch worker driven by a queue (never inside the HTTP request)
- Rider location ingestion (pings every 5 seconds)
- A realtime gateway (WebSocket or SSE) for tracking

One deployable with clear modules is fine.

## Required contract

| Method | Endpoint                                 | Requirement                                         |
| ------ | ---------------------------------------- | --------------------------------------------------- |
| POST   | `/api/orders`                            | `Idempotency-Key` header required                   |
| POST   | `/api/orders/:id/status`                 | Update order status                                 |
| POST   | `/api/riders/:id/location`               | Ingest rider location                               |
| POST   | `/api/riders/:id/offers/:offerId/accept` | Accept a dispatch offer                             |
| GET    | `/api/orders/:id`                        | Order JSON includes `id`, `status` and `total`      |
| GET    | `/api/orders/:id/track`                  | SSE or a WebSocket channel documented in the README |
| GET    | `/docs`                                  | OpenAPI docs                                        |

## Test hooks

Our automated tests use these endpoints. Keep them exactly as specified.

### Create actors

`POST /api/eval/actors`

Request body:

```text
{"riders": n, "restaurants": n, "customers": n, "near": {"lat", "lng"}, "rider_capacity": 2}
```

Response:

```text
{"riders": [{"id", "token", "capacity"}], "restaurants": [{"id", "token"}], "customers": [{"id", "token"}]}
```

Enable it with an env flag on your deployment.

### List rider offers

`GET /api/riders/:id/offers`

Response for that rider:

```text
{"offers": [{"offer_id", "order_id"}]}
```

### Payment webhook

`POST /api/payments/webhook`

Request body:

```text
{"id", "type": "payment.succeeded", "data": {"order_id", "amount"}}
```

Header:

```text
X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
```

Set the webhook secret on your deployment to `whsec_aiopen_r2_test` so our tests can sign events.

Your GitHub repo must be public, created after the brief unlocks.

## Core requirements

### Mandatory

| ID  | Area                | Requirement                                                                                                                                                                                                                                  |
| --- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Auth and roles      | Customer, restaurant, rider, admin (JWT), input validation, one consistent error format.                                                                                                                                                     |
| M2  | Order state machine | Only legal transitions (`PLACED` → `ACCEPTED` → `READY` → `PICKED_UP` → `DELIVERED`, with cancellation rules). Idempotent order creation.                                                                                                    |
| M3  | Rider locations     | High-frequency pings stored efficiently (Redis GEO, PostGIS or similar). Riders silent for 60 seconds go offline.                                                                                                                            |
| M4  | Dispatch            | When an order is `READY`, offer it to the nearest available rider in a radius. Accept within 30 seconds or it moves to the next rider. Safe under parallel dispatch: never two riders for one order, never more than capacity for one rider. |
| M5  | Live tracking       | Customers subscribe to their order and get rider location and status in real time, with an ETA that updates.                                                                                                                                 |
| M6  | Payments            | A mock provider sends a signed webhook. Verify the signature, process it idempotently, and only accept the order after payment succeeds.                                                                                                     |
| M7  | AI support          | `POST /api/support/ask` answers "where is my order?" and "why is it late?" from real order data through tool calls, never inventing a status. Also classify delay reasons for ops.                                                           |

### Good to have

| ID  | Requirement                                                       |
| --- | ----------------------------------------------------------------- |
| G1  | Integration tests for dispatch races.                             |
| G2  | A simulator script that creates 200 orders and 100 moving riders. |

### Bonus

- Batching 2 orders on one route to one rider.
- Surge-aware assignment.
- Rate limiting.

## Evaluation checklist

| Area                          | What we look for                                                           | Points |
| ----------------------------- | -------------------------------------------------------------------------- | -----: |
| API design and auth           | Roles, validation, errors, docs                                            |     10 |
| State machine and idempotency | Illegal transitions rejected, no duplicate orders                          |     15 |
| Location store                | Efficient writes, nearest-rider queries, offline detection                 |     10 |
| Dispatch under concurrency    | Our simulator: 100 riders, 300 orders in 2 minutes, zero double assignment |     20 |
| Realtime tracking and ETA     | Events arrive, ETA sensible                                                |     15 |
| Payment webhook               | Forged and replayed webhooks rejected                                      |     10 |
| AI support                    | Grounded answers, no invented status                                       |     10 |
| Engineering                   | Tests, deployment, docs                                                    |     10 |
| Bonus                         | Any bonus feature, working live                                            |    +30 |

## Walkthrough

The walkthrough will ask about:

- How you prevent double assignment.
- What happens when a rider accepts after the timeout.
- How location writes scale.
