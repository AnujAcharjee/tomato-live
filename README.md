# Tomato Live

Tomato Live is a food delivery backend that assigns ready orders to nearby riders and streams delivery updates and ETAs to customers. It uses TypeScript, Hono, PostgreSQL, Redis, and BullMQ.

[Architecture](ARCHITECTURE.md)

## Setup

With Docker and Docker Compose installed, copy [`.env.example`](.env.example) to `.env` from the repository root.

For Bash, run the following command.

```bash
cp .env.example .env
```

For PowerShell, run the following command.

```powershell
Copy-Item .env.example .env
```

Set the environment variables below, then start the stack.

```sh
docker compose -f docker-compose.yml -f docker-compose.app.yml up -d --build --wait
```

Compose applies the database migrations and starts the API and dispatch worker. Open the [API docs](http://127.0.0.1:3000/docs) or check [service health](http://127.0.0.1:3000/health).

### Local development

Use Node.js 24+, pnpm 10, and the same `.env` setup. Run only PostgreSQL and Redis in Docker.

```sh
pnpm install
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

Leave the API running. Open a second terminal in the repository root and start the dispatch worker.

```sh
pnpm worker
```

### Environment variables

The defaults in [`.env.example`](.env.example) point to local PostgreSQL and Redis. Set these values for evaluation.

- `JWT_SECRET` — a random secret of at least 32 bytes.
- `ENABLE_EVAL_HOOKS=true` — enables test account creation.
- `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test` — the signing secret expected by the evaluator.
- `GEMINI_API_KEY` — optional. Set it to try live Gemini tool selection. Support uses local tool selection when Gemini is unavailable.

## Test logins

In the [API docs](http://127.0.0.1:3000/docs), run `POST /api/eval/actors` with this body to create one rider, one restaurant, and one customer.

```json
{
  "riders": 1,
  "restaurants": 1,
  "customers": 1,
  "near": { "lat": 22.5726, "lng": 88.3639 },
  "rider_capacity": 2
}
```

Use the returned token for the role you want to test as `Authorization: Bearer <token>`. Check the account with `GET /api/auth/me`.

For live tracking, connect to `GET /api/orders/:id/track` with the customer's token and `Accept: text/event-stream`. The stream sends a `snapshot` on connect, then `tracking` events with status, rider location, and ETA.

## Feature status

| Requirement                                                     | Status      |
| --------------------------------------------------------------- | ----------- |
| M1 · Role-based auth, validation, and API docs                  | Implemented |
| M2 · Order lifecycle and idempotent creation                    | Implemented |
| M3 · Rider location updates and 60-second offline detection     | Implemented |
| M4 · Queued dispatch, 30-second offers, and capacity checks     | Implemented |
| M5 · Live tracking and ETA over SSE                             | Implemented |
| M6 · Signed payment webhooks with replay handling               | Implemented |
| M7 · Order support and delay classification from live data      | Implemented |
| G1–G2 · Dispatch race tests and moving-rider simulator          | Implemented |
| Bonus · Route batching, surge-aware dispatch, and rate limiting | Implemented |
| Deployment                                                      | Implemented |

### Verification

With the stack running and local dependencies installed, run `pnpm test:dispatch` for dispatch race tests. The recorded load test delivered 300 orders with 100 riders in 124 seconds, including drain, with zero double assignments or rider capacity violations.

```sh
pnpm simulate --orders 300 --riders 100 --duration 120 --verify-local
pnpm simulate:locations --riders 500 --seconds 20
```

## AI usage log

| Date            | AI usage                                                                      | Verification                                        |
| --------------- | ----------------------------------------------------------------------------- | --------------------------------------------------- |
| Dec 22–23, 2026 | Used AI to refine the architecture and check it against the evaluation brief. | Brief review, migration checks, and local startup.  |
| Dec 23, 2026    | Used AI to write API routes, dispatch and tracking code, and test scripts.    | Static checks, dispatch race tests, and load tests. |
| Dec 24, 2026    | Used AI to review API behavior and test coverage.                             | Local API and SSE checks.                           |
