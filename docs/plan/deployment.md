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

---

[Wiki home](README.md) · [Previous — Implementation milestones](implementation.md)
