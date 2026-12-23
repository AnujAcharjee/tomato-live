# Architecture and structure

[Wiki home](README.md)

```mermaid
flowchart TD
    C[Clients / Evaluator] --> P[Caddy]
    P --> API[API and SSE Process]
    API --> DB[(PostgreSQL)]
    API --> R[(Redis)]
    API --> AI[Gemini with Authorized Tools]
    AI --> DB
    AI --> R
    R -->|BullMQ jobs| W[Dispatch Worker and Recovery Sweeper]
    W --> DB
    W --> R
    R -->|Pub/Sub| API
    API -->|SSE| C
```

Single backend codebase at the repository root shared by the API and worker processes. Keep the load simulator separate when implemented.

```text
src/
├── api/            # Hono app, OpenAPI (/docs), JWT/RBAC, rate limiter
│   ├── index.ts    # API and SSE entrypoint
│   ├── auth.ts     # JWT signing, authentication and authorization
│   └── errors.ts   # Unified HTTP errors
├── modules/
│   ├── orders/     # State machine, cancellation, idempotency
│   ├── payments/   # Raw-body HMAC verification and replay protection
│   ├── tracking/   # GEO writes, heartbeats, ETA, SSE fan-out
│   ├── dispatch/   # BullMQ producers, worker, expiry, sweeper
│   ├── support/    # Gemini tools and delay classification
│   └── eval/       # Env-gated POST /api/eval/actors seeder
├── db/             # Drizzle schema, migrations, PostgreSQL pool, Redis connection factory
└── worker.ts       # Standalone worker and sweeper entrypoint
```

---

[Wiki home](README.md) · [Previous — Technology stack](technology-stack.md) · [Next — Authoritative data and invariants](data-model.md)
