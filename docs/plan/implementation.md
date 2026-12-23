# Implementation milestones

[Wiki home](README.md)

| Phase | Deliverable                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------- |
| 1     | Backend scaffold, strict TypeScript, Drizzle schema, Compose services and BullMQ connectivity check |
| 2     | JWT, roles, validation, unified errors, OpenAPI and evaluation actor provisioning                   |
| 3     | Order API, idempotency, state machine, cancellation and payment webhook                             |
| 4     | Redis location ingestion, asynchronous dispatch, offer expiry and recovery sweeper                  |
| 5     | Simulator and integration tests for assignment races, capacity contention and crash recovery        |
| 6     | SSE, reconnect snapshots, status broadcasting, derived-data reconciliation and ETA                  |
| 7     | Gemini support tools and delay classification, completing mandatory requirements                    |
| 8     | Order batching (route-aligned multi-order assignment), batched ETA and surge-aware dispatch scoring |
| 9     | Per-user Redis rate limiting                                                                        |
| 10    | Deployment, full evaluation verification, measured results and reproducible README                  |

Complete M1–M7 before implementing the three bonus features in phases 8–9. Verify batching, surge-aware assignment and rate limiting during phase 10 alongside the mandatory evaluation scenarios.

---

[Wiki home](README.md) · [Previous — API, payments and AI support](api-and-support.md) · [Next — Deployment and verification](deployment.md)
