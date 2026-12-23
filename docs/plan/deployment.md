# Deployment and verification

[Wiki home](README.md)

- Run Caddy, the API process, worker process, PostgreSQL and Redis through Docker Compose on one VM. Route public API and SSE traffic to the API process. Verify HTTPS and prompt SSE delivery through Caddy.
- Follow the Notion plan's hosting order of AWS EC2 first and Oracle ARM if available. Verify account costs, capacity and image compatibility before deployment. Public deployment and paid resources require authorization.
- Configure health checks, persistent database and Redis storage, migrations, environment variables and graceful shutdown. Verify worker recovery after restarts.
- Run the evaluator scenario of 300 order arrivals over two minutes with 100 moving riders. Also support the brief's 200-order simulator scenario.
- Measure the extended 500-rider scenario, approximately 100 location updates per second at five-second intervals. Report latency, throughput, resource usage and recovery time from actual runs.
- Verify no double assignments, no capacity violations, deadline enforcement, waiting-order recovery, idempotency, signed payments, authorized tracking and grounded support responses.
- Inject failures between database commits and queue or Redis updates. Check missed-enqueue recovery, missing expiry-job recovery, Redis tracking reconstruction and concurrent sweeps.
- Record reproducible commands and observed results. Capacity and performance claims require measurements.

## Local deployment verification (2026-12-23)

The full Compose stack was built and started locally with Node.js 24, PostgreSQL 17, Redis 7.4, Caddy, the migration service, API and dispatch worker. The migration service exited successfully, the API health check reported both dependencies up, and the Caddy route exposed the complete OpenAPI specification.

| Scenario                                                                | Observed result                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm test:dispatch`                                                    | Passed duplicate dispatch, competing accepts, capacity, missed enqueue, late acceptance, retry exclusion and concurrent delivery                                                                                                     |
| Worker restart and missing expiry job                                   | READY order recovered in 5,171 ms after restarting the worker. An offer with a persisted 30-second deadline and deleted delayed job expired, released capacity and was offered to the next rider within 10,086 ms after its deadline |
| `pnpm simulate --orders 300 --riders 100 --duration 120 --verify-local` | 300 READY, assigned and delivered; 123 seconds including drain; p95 assignment 1,974 ms; 2,289 location updates; zero failures                                                                                                       |
| PostgreSQL audit for the 300-order scenario                             | 300 delivered, zero duplicate accepted offers, zero capacity violations, zero remaining rider load                                                                                                                                   |
| `pnpm simulate:locations --riders 500 --seconds 20`                     | 1,999 updates, 99.95 updates/s, p95 15 ms, zero failures                                                                                                                                                                             |
| SSE and tracking                                                        | Authorized snapshot, movement and ETA, reconnect, Redis metadata reconstruction, delivery event passed                                                                                                                               |
| Auth, orders and payments                                               | Concurrent idempotent creates, signed payment replay deduplication, role checks and illegal transitions passed                                                                                                                       |
| Batching and surge                                                      | Two aligned orders on one rider; pickup precedence and bounded detour verified; observed surge ratio 2                                                                                                                               |
| Rate limiting                                                           | Three of eight concurrent requests permitted at a limit of three; five HTTP 429 responses, other user independent                                                                                                                    |
| AI support                                                              | Grounded local tool results and mocked Gemini tool selection passed; actual provider verification requires a configured key                                                                                                          |

Two Docker resource samples observed during the 300-order run ranged from 47.50–55.21% CPU and 158.9–173.2 MiB for the API, 4.22–11.92% CPU and 66.91–109.1 MiB for the worker, 22.52–29.64% CPU and 85.25–87.85 MiB for PostgreSQL, and 5.64–7.23% CPU and 12.18–13.2 MiB for Redis. These are point-in-time observations.

Local HTTP deployment was selected for this milestone. Public GitHub publication, public TLS and cloud hosting are outside this verification scope.

---

[Wiki home](README.md) · [Previous — Implementation milestones](implementation.md)
