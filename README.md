# Tomato Live

## Local setup

Use Node.js 24 or later, pnpm and Docker Compose.

```sh
pnpm install
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

In a second terminal, start the worker and enqueue a smoke-test job.

```sh
pnpm worker --smoke
```

- Health: <http://127.0.0.1:3000/health>
- Swagger UI: <http://127.0.0.1:3000/docs>
- OpenAPI JSON: <http://127.0.0.1:3000/openapi.json>

The development defaults connect to the local Compose services. Copy `.env.example` to `.env` to override them. Run `pnpm worker` to start the worker without enqueueing a test job.

Run `pnpm run lint`, `pnpm run typecheck` and `pnpm run format:check` to check the project.

## Database migrations

Edit `src/db/schema.ts`, run `pnpm db:generate` to generate a new migration, and run `pnpm db:check` to check migration history. Apply pending migrations with `pnpm db:migrate`. The migration command uses `DATABASE_URL` from the environment or `.env`, with the local Compose database as the default.

## Authentication and evaluation actors

Set `JWT_SECRET` to a randomly generated secret of at least 32 bytes. Enable `ENABLE_EVAL_HOOKS=true` in `.env` for the evaluation environment only. Restart the API after updating the environment.

`POST /api/eval/actors` creates actor records and returns signed bearer tokens. It accepts 0–1,000 actors per role, a positive integer rider capacity, and Redis GEO-compatible coordinates.

```json
{
  "riders": 100,
  "restaurants": 10,
  "customers": 200,
  "near": { "lat": 22.5726, "lng": 88.3639 },
  "rider_capacity": 2
}
```

Use the returned token in the `Authorization: Bearer <token>` header. Tokens expire after 24 hours. `GET /api/auth/me` returns the token's actor ID and role. Evaluation accounts use bearer tokens and have no password login.

Riders are initially online at the requested coordinates. Their Redis heartbeats expire after 60 seconds unless refreshed. The evaluation hook is disabled by default and does not require authentication when enabled.

## Orders and payments

Use the customer JWT and a unique `Idempotency-Key` header to create an order with `POST /api/orders`.

```json
{
  "restaurant_id": "22222222-2222-4222-8222-222222222222",
  "items": [{ "name": "Rice bowl", "qty": 2, "price": 15000 }],
  "dropoff": { "lat": 22.58, "lng": 88.37 }
}
```

Use a real restaurant ID returned by actor provisioning. Item prices and the calculated `total` use the smallest currency unit. The server derives pickup coordinates from the restaurant. Reusing the same key and order returns the original response with HTTP 201. Reusing the key for a different order returns HTTP 409.

`GET /api/orders/:id` returns the order, including `id`, `status` and `total`, to its customer, restaurant, assigned rider or an admin.

`POST /api/orders/:id/status` accepts a JSON body such as `{"status":"READY"}`. The allowed flow is `PLACED` → `ACCEPTED` → `READY` → `PICKED_UP` → `DELIVERED`, with optional `PREPARING` before `READY`. Customers may cancel before preparation, while restaurants and admins may cancel before pickup. The assigned rider performs pickup and delivery. Cancellation and delivery release reserved rider capacity atomically.

Set `PAYMENT_WEBHOOK_SECRET` in the environment. Use the designated test secret from the problem statement in an evaluation environment. `POST /api/payments/webhook` accepts the provider event and `X-Signature` header defined in the brief. The signature is HMAC-SHA256 over the timestamp, a period and the exact raw request body. The timestamp must be within five minutes of server time. Successful payment moves a placed order to `ACCEPTED`; an identical event retry returns `already_processed` without repeating the transition.

When an order becomes `READY`, the API commits the status and enqueues a job in `tomato-dispatch`. The worker searches online riders by distance within 25 km, reserves capacity and creates one 30-second offer. It retries expired offers and scans for missed jobs every 10 seconds.

## Rider location and dispatch

- `POST /api/riders/:id/location` accepts `{"lat":22.5726,"lng":88.3639}` using the rider's token. Send every five seconds.
- `GET /api/riders/:id/offers` returns `{"offers":[{"offer_id":"...","order_id":"..."}]}` for that rider.
- `POST /api/riders/:id/offers/:offerId/accept` confirms a valid offer. Repeat acceptance is idempotent. Late acceptance returns HTTP 409 and releases the reservation if still pending.

Keep `pnpm worker` running for dispatch and expiry recovery.

The dispatch score favors route-aligned batching (nearby pickup, aligned drop-off and bounded detour) for riders with spare capacity. Local demand-to-available-rider ratios are cached in Redis for ten seconds. During surges the initial search radius expands from 3 km to 12 km, with a 25 km maximum; older waiting jobs receive higher queue priority. Batched ETA follows a nearest-feasible stop sequence with pickup before each delivery.

## Live tracking

Subscribe with the order owner's bearer token to `GET /api/orders/:id/track` and `Accept: text/event-stream`. The stream sends an initial `snapshot` followed by `tracking` events with `status`, `rider_id`, `location`, and `eta_seconds`. A missing or offline rider has a null location and ETA. ETA estimates distance at 25 km/h, including pickup when required. Reconnect to receive current state, and expect keep-alive comments every 15 seconds.

## AI order support

Configure `GEMINI_API_KEY` and optionally `GEMINI_MODEL` in the environment. Send `POST /api/support/ask` with `{"order_id":"<order UUID>","question":"Why is my order late?"}` using an authorized bearer token. Gemini selects the read-only status or delay tool. The backend verifies the tool arguments, reads current PostgreSQL and Redis state, and constructs the factual answer. The response includes the delay classification, ETA and tool source. If Gemini is unavailable, the same tools run locally with `tool.source` set to `local`.

Authenticated API requests share a Redis sliding-window limit of 240 requests per user per minute by default. Set `RATE_LIMIT_PER_MINUTE` to adjust it. Responses expose `X-RateLimit-Limit` and `X-RateLimit-Remaining`; HTTP 429 includes `Retry-After`. Provider webhooks and environment-gated evaluation provisioning use their own authentication contracts. If Redis is unavailable, the limiter allows requests so durable order operations can continue.

## Dispatch integration and simulator

With the local API and worker running and evaluation hooks enabled, run `pnpm test:dispatch`. It exercises actual HTTP requests, duplicate queue jobs, a missed enqueue, competing accepts, expiry and capacity release using isolated temporary test actors.

Run `pnpm simulate --orders 200 --riders 100 --duration 120` for the good-to-have simulator, or change `--orders` to `300` for the evaluator scenario. The simulator creates real actors and orders, moves riders and records assignment latency, delivery counts and failures. Simulation records remain available for inspection.

Add `--verify-local` to audit delivered orders, remaining rider load, capacity violations and duplicate accepted offers directly in the local database. Run `pnpm simulate:locations --riders 500 --seconds 20` for a staggered 100-updates-per-second location workload.

## Local full-stack deployment

Stop any host API and worker processes before starting the containerized stack. Populate the local `.env` from the example with the JWT and evaluation secrets, then run:

```sh
docker compose -f docker-compose.yml -f docker-compose.app.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.app.yml ps
```

Compose waits for PostgreSQL, applies migrations, starts the API and worker, and routes local traffic through Caddy at <http://127.0.0.1:3000>. PostgreSQL and Redis use their existing persistent volumes. The Caddy endpoint is loopback-only for local verification. Run the simulator and integration suite against the same base URL.

See [local evaluation results](docs/plan/deployment.md) for the measured 300-order and 500-rider scenarios.
