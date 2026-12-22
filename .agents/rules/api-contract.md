# API contract rules

- Match exact route paths, methods, headers, JSON fields, and state values in `docs/PROBLEM_STATEMENT.md`
- Validate all inputs with Zod; enforce JWT roles and resource ownership; return one consistent error format.
- Enforce Idempotency-Key on `POST /api/orders`, legal state transitions, and payment-gated acceptance (keep ACCEPTED idempotent once paid).
- Gate `POST /api/eval/actors` behind the eval env flag, preserve its response contract, and seed riders into both PostgreSQL and Redis GEO with active heartbeats.
- Verify `POST /api/payments/webhook`against the raw body, timestamp skew, and HMAC-SHA256 format; deduplicate by event id.
- Ground `POST /api/support/ask` answers and delay classifications strictly in authorized, read-only tool data; never invent statuses.
- Keep `/docs` OpenAPI aligned with implemented routes and document SSE tracking in the README.
