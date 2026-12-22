# Verification rules

- Map every change to the mandatory requirements and evaluation checklist in `docs/PROBLEM_STATEMENT.md`
- Run `pnpm run lint` and `pnpm run format:check`. Run relevant type-checking and test scripts defined in `package.json` as they are added. Report actual outcomes and any checks that could not run.
- Test real endpoints across roles, invalid inputs, unauthorized access, illegal transitions, and forged/replayed webhooks.
- When dispatch changes, verify parallel accepts, capacity contention, duplicate queue delivery, late accepts (post-30s), and reassignment after expiry.
- Verify SSE tracking events, ETA updates, and client reconnects with moving riders.
- Record actual simulator load, timing, and pass/fail metrics against the brief's targets (300 orders / 100 riders in 2 minutes).
- Document reproducible setup, env vars, and working endpoints; ask for user confirmation before public repo or deployment actions.
