# Technology stack

[Wiki home](README.md)

| Component                     | Technology                                    |
| ----------------------------- | --------------------------------------------- |
| Package manager               | pnpm                                          |
| Runtime                       | Node.js 24 or later                           |
| API and OpenAPI               | Hono + @hono/zod-openapi                      |
| Language                      | TypeScript in strict mode                     |
| Primary database              | PostgreSQL                                    |
| ORM                           | Drizzle                                       |
| Location and heartbeat store  | Redis GEO and expiring heartbeat keys         |
| Message queue                 | BullMQ + ioredis                              |
| Event broadcasting            | Redis Pub/Sub                                 |
| Live tracking                 | Server-Sent Events (SSE)                      |
| Authentication and validation | JWT + Zod                                     |
| AI support                    | Google Gemini with authorized read-only tools |
| Linting                       | Oxlint with @cloudflare/oxlint-config         |
| Formatting                    | Oxfmt                                         |
| Reverse proxy                 | Caddy                                         |
| Deployment                    | Docker Compose on one VM                      |

Modular monolith with two Node.js processes sharing one codebase: the API process handles HTTP, location ingestion, and SSE; the worker process handles asynchronous dispatch, offer expiry, and periodic recovery. Verify BullMQ and ioredis connectivity on Node.js during Phase 1 before building dispatch flows.

---

[Wiki home](README.md) · [Next — Architecture and structure](architecture.md)
