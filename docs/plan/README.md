# Tomato Live — Plan Wiki

Read the topic pages below for the agreed design and implementation details.

## Contents

| Page                                                | Covers                                               |
| --------------------------------------------------- | ---------------------------------------------------- |
| [Technology stack](technology-stack.md)             | Tools, runtime and process responsibilities          |
| [Architecture and structure](architecture.md)       | System diagram and backend module layout             |
| [Authoritative data and invariants](data-model.md)  | Tables, constraints and data ownership               |
| [Dispatch, expiry and recovery](dispatch.md)        | Assignment flow, locking, deadlines and sweeper      |
| [Location ingestion and live tracking](tracking.md) | Redis locations, SSE, ETA and reconciliation         |
| [API, payments and AI support](api-and-support.md)  | Contracts, authentication, payments and Gemini tools |
| [Implementation milestones](implementation.md)      | Build sequence and optional work                     |
| [Deployment and verification](deployment.md)        | Hosting, Compose, load tests and failure recovery    |
