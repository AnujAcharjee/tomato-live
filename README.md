# Tomato Live

## Local setup

Use Node.js 24 or later, pnpm and Docker Compose.

```sh
pnpm install
docker compose up -d --wait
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
