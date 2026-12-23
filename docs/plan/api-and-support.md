# API, payments and AI support

[Wiki home](README.md)

Preserve all endpoint paths, fields, headers, actor responses and test-hook contracts in [PROBLEM_STATEMENT.md](../PROBLEM_STATEMENT.md).

- Generate OpenAPI from route schemas and serve documentation at `/docs`.
- Enforce JWT roles, resource ownership, input validation and one consistent error format.
- Issue HS256 access tokens with UUID subject, role, issuer and 24-hour expiry. Require a configured JWT secret, and verify bearer tokens without a database lookup. `GET /api/auth/me` returns the authenticated actor identity.
- Return request errors as `{"error":{"code":"...","message":"..."}}`.
- Make order creation atomic with its user-scoped idempotency record. Reusing a key with the same request returns the saved response. A different request returns a conflict.
- `POST /api/orders` accepts `restaurant_id`, `items` containing `name`, `qty` and `price`, and `dropoff` coordinates. The server calculates `total` in the smallest currency unit and uses the restaurant's stored pickup location. An optional supplied `total` must match the calculation.
- Enforce the legal state machine and documented cancellation rules. Pickup requires an assigned rider. Delivery and cancellation atomically update capacity and offers.
- Only customers can create orders. The owning restaurant or an admin can advance acceptance and preparation; the assigned rider alone can mark pickup and delivery. Customers may cancel `PLACED` or `ACCEPTED` orders, and the owning restaurant or admin may cancel any order before pickup. A repeated authorized status update returns the existing order without repeating capacity changes.
- Verify payment signatures using the exact raw-body contract, timestamp validation and timing-safe comparison. Validate the order and amount, deduplicate event IDs, and apply payment state atomically.
- Require successful payment before ACCEPTED. If the webhook also performs PLACED to ACCEPTED, a subsequent authorized ACCEPTED request for that paid order returns success idempotently.
- The payment webhook marks a successfully paid `PLACED` order as `ACCEPTED` in the same transaction. Reject signatures beyond a five-minute timestamp window or with incorrect digests. A matching event ID is acknowledged without processing again; reuse with different data returns a conflict.
- Keep the webhook secret in environment variables. Use the designated evaluation secret only in the evaluation environment.
- Gate actor provisioning with ENABLE_EVAL_HOOKS. Seed rider GEO locations and heartbeats from the requested near coordinates so created riders can participate immediately. Make partial provisioning failures recoverable.
- Provision evaluation actors as token-only accounts, with up to 1,000 actors per role per request. Store the location timestamp in each 60-second Redis heartbeat. Roll back the SQL inserts and clean up Redis entries if provisioning fails.
- List only the authenticated rider's valid pending offers using the exact response shape.
- Ground Gemini responses and delay classification in authorized read-only order and tracking tools. Report missing data accurately.
- Enforce per-user Redis rate limiting across endpoints, calibrated for the evaluator workload and rider ping frequency.

---

[Wiki home](README.md) · [Previous — Location ingestion and live tracking](tracking.md) · [Next — Implementation milestones](implementation.md)
