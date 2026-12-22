---
name: dispatch-safety
description: Implement or review queue-driven rider assignment, offer expiration, capacity, concurrent accepts, retries, or dispatch races in Tomato Live.
---

# Dispatch safety

1. Read `docs/PROBLEM_STATEMENT.md` (M2–M4), `.agents/rules/architecture.md`, and relevant pages from `docs/plan/README.md`. Identify order, offer, capacity, and queue representations in the codebase.
2. Trace `READY` → dispatch → offer creation → accept/timeout. Verify strict lock order (`order` → `rider`), lazy expiry on post-30s accepts, and capacity release on expiry, cancellation, or delivery.
3. Apply the smallest change preserving single assignment, capacity bounds, offer validity, and retry idempotency under concurrency.
4. Exercise competing accepts, competing orders for one rider, post-30s accepts, rider exclusion on retry, and sweeper recovery against real PostgreSQL and Redis where available.
5. Report invariant checks, test commands, observed results, and any unexecuted cases.
