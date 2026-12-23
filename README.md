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
