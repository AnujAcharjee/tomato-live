# Dispatch, expiry and recovery

[Wiki home](README.md)

1. Commit the READY transition in PostgreSQL, then enqueue a dispatch job. A recovery sweep finds eligible orders when enqueueing fails after the commit.
2. Find nearby riders with GEOSEARCH sorted by distance. Filter expired heartbeat keys and riders already attempted in the current retry cycle. Continue through candidates when nearby riders are full or locked. Retry with bounded backoff and expand the search radius when needed.
3. Lock the order, validate READY and absence of an assignment or pending offer, then lock the candidate rider. Reserve capacity and create a PENDING offer with a persisted 30-second deadline in one transaction.
4. Enqueue a delayed expiry job after commit. A periodic sweep recovers missed expiry jobs.
5. Accept offers only for the authenticated rider and current eligible order. Compare the deadline against database wall-clock time after acquiring locks. Reject at or after expiry. Atomically confirm the assignment and offer without reserving capacity again.
6. Expiry, cancellation and delivery release each reservation exactly once. All competing paths use a consistent lock order of order, existing offer if any, then rider. Duplicate jobs and repeated requests re-check persisted state before changing capacity.
7. Run a bounded recovery sweep every 10 seconds in the worker. Expire overdue offers transactionally and enqueue READY unassigned orders without pending offers. Use idempotent job handling and safe job deduplication so completed job records cannot block future dispatch attempts.

The sweeper replaces the custom outbox relay for dispatch recovery. A missed enqueue may wait until a later successful sweep. Immediate enqueue remains the normal path, and crash recovery latency must be measured.

---

[Wiki home](README.md) · [Previous — Authoritative data and invariants](data-model.md) · [Next — Location ingestion and live tracking](tracking.md)
