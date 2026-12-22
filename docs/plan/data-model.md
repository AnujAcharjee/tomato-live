# Authoritative data and invariants

[Wiki home](README.md)

| Table            | Responsibility and constraints                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users            | Actor roles, rider capacity and active_load, with CHECK enforcing 0 <= active_load <= capacity                                                          |
| orders           | Customer, restaurant, assigned rider, legal status, payment status, total and pickup/drop-off coordinates                                               |
| order_offers     | Rider, order, status, expiry and retry cycle, with a partial unique index allowing one PENDING offer per order and at most one ACCEPTED offer per order |
| idempotency_keys | User-scoped key, request hash, saved status and response, unique on user and key                                                                        |
| payment_events   | Unique provider event ID, order, amount and processing time                                                                                             |

PostgreSQL owns assignments, reservations, payment state and idempotency. Redis holds current locations, heartbeats, queue state and derived active-order tracking data.

---

[Wiki home](README.md) · [Previous — Architecture and structure](architecture.md) · [Next — Dispatch, expiry and recovery](dispatch.md)
