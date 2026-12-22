# API, payments and AI support

[Wiki home](README.md)

Preserve all endpoint paths, fields, headers, actor responses and test-hook contracts in [PROBLEM_STATEMENT.md](../../PROBLEM_STATEMENT.md).

- Generate OpenAPI from route schemas and serve documentation at `/docs`.
- Enforce JWT roles, resource ownership, input validation and one consistent error format.
- Make order creation atomic with its user-scoped idempotency record. Reusing a key with the same request returns the saved response. A different request returns a conflict.
- Enforce the legal state machine and documented cancellation rules. Pickup requires an assigned rider. Delivery and cancellation atomically update capacity and offers.
- Verify payment signatures using the exact raw-body contract, timestamp validation and timing-safe comparison. Validate the order and amount, deduplicate event IDs, and apply payment state atomically.
- Require successful payment before ACCEPTED. If the webhook also performs PLACED to ACCEPTED, a subsequent authorized ACCEPTED request for that paid order returns success idempotently.
- Keep the webhook secret in environment variables. Use the designated evaluation secret only in the evaluation environment.
- Gate actor provisioning with ENABLE_EVAL_HOOKS. Seed rider GEO locations and heartbeats from the requested near coordinates so created riders can participate immediately. Make partial provisioning failures recoverable.
- List only the authenticated rider's valid pending offers using the exact response shape.
- Ground Gemini responses and delay classification in authorized read-only order and tracking tools. Report missing data accurately.

Per-user Redis rate limiting is optional work after M1–M7. Account for the evaluator workload and rider ping frequency when setting limits. Bonus points depend on evaluation and are not guaranteed by implementing one bonus feature.

---

[Wiki home](README.md) · [Previous — Location ingestion and live tracking](tracking.md) · [Next — Implementation milestones](implementation.md)
