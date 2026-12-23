# Location ingestion and live tracking

[Wiki home](README.md)

- Authenticate rider location updates and enforce rider ownership.
- Keep the steady-state ingestion path in Redis using GEOADD, a heartbeat key with a 60-second TTL, and active-order sets. Store the latest location timestamp for stale-data checks.
- Exclude riders whose heartbeat expired from dispatch, even if their GEO entries remain.
- Maintain rider-to-order tracking sets, stop ordering for batched deliveries, and the metadata required for ETA after assignment and state changes. Rebuild derived data from PostgreSQL after Redis loss and reconcile missed updates after database commits.
- Publish order-scoped location and status events through Redis Pub/Sub.
- Authorize SSE subscriptions against order ownership. Subscribe before obtaining the initial snapshot and handle buffered updates so initialization cannot silently miss state changes.
- Emit an authoritative snapshot on connection, followed by live updates and keep-alive comments every 15 seconds. Release subscriptions and timers on disconnect.
- Calculate approximate ETA from remaining distance across the rider's active stop sequence and estimated city speed. Account for pickup versus delivery, multi-order stop ordering, and represent stale or missing locations accurately.
- Treat Pub/Sub as transient delivery. Reconnect snapshots and recovery reconcile current state after interruptions.

---

[Wiki home](README.md) · [Previous — Dispatch, expiry and recovery](dispatch.md) · [Next — API, payments and AI support](api-and-support.md)
