# Tomato Live Architecture

Tomato Live uses one TypeScript codebase and two Node.js processes. The API handles orders, payments, and live tracking. A separate worker finds riders and manages dispatch offers, so an order update can return while dispatch runs in the background.

See the [README](README.md) for setup and test accounts.

## System diagram

![System diagram showing the client, API, dispatch worker, and their dependencies](docs/system-diagram.svg)

- **Caddy** routes HTTP requests and tracking streams to the API.
- **PostgreSQL** owns orders, payments, offers, and rider capacity.
- **Redis** stores rider locations and heartbeats, hosts the BullMQ queue, and distributes live tracking updates. It also supports rate limiting and surge scoring.
- **Docker Compose** runs both processes and their dependencies. A one-shot migration service applies the database schema before the API and worker start.

## From order to delivery

1. **Place the order.** The API stores the order and its idempotency record in one transaction. Retrying with the same key and request returns the saved response. Reusing the key with different data returns a conflict.
2. **Confirm payment.** A signed webhook records the payment and advances the order to `ACCEPTED` in the same transaction. A replay of the same event is acknowledged without applying the payment again.
3. **Find a rider.** When the restaurant marks the order `READY`, the API commits the change and queues a dispatch job. The worker uses Redis to find nearby, online riders, then checks availability and reserves capacity in PostgreSQL.
4. **Offer and assign.** The rider has 30 seconds to accept. If the offer expires, the worker releases the reserved capacity and retries dispatch. An acceptance after the deadline returns `409 OFFER_EXPIRED`.
5. **Track and deliver.** The customer receives order status, rider location, and an updated ETA over server-sent events (SSE). Delivery releases the rider's capacity.

## Dispatch safety and recovery

**Assignment and capacity.** Transactions acquire locks in the same order: order, existing offer, then rider. Creating an offer and reserving capacity commit together. Accepting the offer confirms the assignment without reserving another slot. PostgreSQL allows at most one pending offer and one accepted offer per order, and enforces `0 <= active_load <= capacity`.

**Missed jobs and timeouts.** The acceptance path checks the persisted deadline against the database clock after acquiring locks. A recovery sweep runs every 10 seconds to expire overdue offers, requeue eligible orders whose dispatch job was missed, and rebuild Redis tracking metadata from PostgreSQL. Recovery can take until a later successful sweep.

**Batching and surge.** A rider with spare capacity can take a second order if its route adds a limited detour. The worker searches up to 25 km and prioritizes the first 3 km under normal demand or 12 km during a surge. See the [dispatch design](docs/plan/dispatch.md) for the scoring and retry details.

## Live tracking and support

- **Rider location.** Redis GEO stores the latest coordinates. Each ping refreshes a 60-second heartbeat, and an expired heartbeat makes the rider ineligible for dispatch. Location pings use Redis metadata to reach the streams for that rider's active orders.
- **Tracking stream.** The API subscribes before reading the initial snapshot, then uses revisions and timestamps to discard stale updates. Reconnecting fetches a fresh snapshot. The stream sends a keep-alive every 15 seconds.
- **ETA.** The app estimates time at 25 km/h over the rider's remaining stops and keeps pickups ahead of their corresponding drop-offs. The estimate uses straight-line distance and omits traffic and road geometry.
- **AI support.** The API checks order access, then Gemini selects either `get_order_status` or `classify_delay`. The backend validates the selection, reads PostgreSQL and Redis, and builds the response. Local tool selection is available when Gemini is unavailable.

## Data model

![Data model showing how users, orders, offers, idempotency records, and payment events relate](docs/data-model.svg)

| PostgreSQL table   | What it stores                                                                        |
| ------------------ | ------------------------------------------------------------------------------------- |
| `users`            | Account roles and rider capacity, including reserved slots.                           |
| `orders`           | Customer, restaurant, assigned rider, items, payment state, and lifecycle timestamps. |
| `order_offers`     | Rider offers, deadlines, and outcomes for each dispatch attempt.                      |
| `idempotency_keys` | A user-scoped request hash and saved response for order creation.                     |
| `payment_events`   | Provider event IDs and payment details used to detect replays.                        |

See the [Drizzle schema](src/db/schema.ts) for columns and constraints and the [data model notes](docs/plan/data-model.md) for ownership and consistency rules.

## Design trade-offs

| Decision                             | Benefit                                                                          | Trade-off                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| PostgreSQL transactions for dispatch | Assignment and capacity changes commit together.                                 | Contending requests must coordinate through row locks.        |
| Periodic recovery sweep              | Recovers missed queue jobs without a separate relay.                             | A missed enqueue can wait for a later sweep.                  |
| Redis for locations and live updates | High-frequency pings stay off the SQL write path.                                | Tracking metadata needs reconciliation after Redis data loss. |
| SSE for tracking                     | One-way updates fit standard HTTP and support reconnects.                        | Clients recover missed updates from a fresh snapshot.         |
| Read-only tools for Gemini           | The API controls access and builds answers from order data.                      | Answers are limited to the supported tools.                   |
| Rate limiting fails open             | A Redis outage does not block requests solely because throttling is unavailable. | Per-user throttling is suspended until Redis recovers.        |

## Where to look in the code

| Path                                                                                                | Responsibility                                              |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [`src/api/index.ts`](src/api/index.ts)                                                              | HTTP entry point, middleware, and OpenAPI docs.             |
| [`src/worker.ts`](src/worker.ts) and [`src/modules/dispatch/`](src/modules/dispatch/)               | Dispatch jobs, offers, scoring, and recovery.               |
| [`src/modules/orders/`](src/modules/orders/) and [`src/modules/payments/`](src/modules/payments/)   | Order lifecycle, idempotency, and payment webhooks.         |
| [`src/modules/tracking/`](src/modules/tracking/) and [`src/modules/support/`](src/modules/support/) | Rider locations, SSE, ETA, and order support.               |
| [`src/modules/eval/`](src/modules/eval/) and [`src/db/`](src/db/)                                   | Test account provisioning, database access, and migrations. |
