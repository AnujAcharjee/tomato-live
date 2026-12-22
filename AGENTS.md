# Tomato Live — Agent Guide

## Start here

- Read [plan wiki](docs/plan/README.md) and its relevant linked wiki pages before answering architecture or design questions, planning work, or implementing changes. The plan wiki is the source of truth for agreed technology, architecture, implementation, and deployment decisions. Record agreed design changes in the relevant topic page, keeping the evaluation contract authoritative.
- Read [PROBLEM_STATEMENT.md](docs/PROBLEM_STATEMENT.md) before planning or implementing a feature. It is the source of truth for the evaluation contract.

## Workspace

- Use Node.js and pnpm from the repository root. Inspect package manifests before adding dependencies or running scripts.
- Keep the application under `src/` with the module boundaries and entrypoints defined in the plan wiki.
- Keep implementation focused on mandatory requirements M1–M7 before optional and bonus features.

## Working agreements

- Preserve the exact automated-test endpoints, field names, signature format, and response contracts in the brief.
- Keep secrets in environment variables and sensitive values out of logs and source control. Use the designated test secret only in the evaluation environment.