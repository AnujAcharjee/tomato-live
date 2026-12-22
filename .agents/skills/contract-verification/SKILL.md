---
name: contract-verification
description: Implement or validate Tomato Live API routes, test hooks, authentication, state transitions, payment webhook, realtime tracking, OpenAPI or grounded AI support against the problem statement.
---

# Contract verification

1. Read `docs/PROBLEM_STATEMENT.md`, `.agents/rules/api-contract.md`, and relevant pages from `docs/plan/README.md`. Extract exact request, response, auth, and state requirements for the affected feature.
2. Locate the route, Zod validation, and persistence path. Implement or inspect the contract using existing modules.
3. Exercise valid/invalid inputs, role boundaries, `Idempotency-Key` retries (same and mismatched payload), and forged/replayed webhook signatures. Verify exact response fields and error format.
4. Confirm `/docs` OpenAPI matches implemented Zod schemas and update the README if public behavior changed.
5. Report requirements verified, commands/requests run, and any uncovered gaps or unexecuted checks.
