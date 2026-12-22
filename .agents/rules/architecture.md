# Architecture rules

- Keep a single modular codebase at the repository root with two processes (API/SSE and worker) respecting module boundaries. Inspect existing dependencies before adding new ones.
- HTTP handlers validate and persist state; dispatch and offer expiry run asynchronously via BullMQ.
- Enforce assignment uniqueness and rider capacity in PostgreSQL using transactional constraints, partial unique indexes, and strict lock order (order → rider); lazily expire late accepts and keep retries idempotent.
- Keep 5-second rider location ingestion pure Redis (GEO, 60s heartbeat TTL, active-order lookup, Pub/Sub) with zero PostgreSQL hits.
- Publish authenticated, order-scoped SSE updates with an initial snapshot, periodic keep-alives, and ETA derived from live location (handling stale/offline riders).
- Record any agreed architectural changes in `docs/plan/README.md` and its linked pages.
