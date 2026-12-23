# Data Model

[Wiki home](README.md)

- PostgreSQL owns durable state, concurrency locks, and auditability.
- Redis holds ephemeral state—5-second rider coordinates, heartbeats, active-order sets, and rate-limit counters.

## Enums

- **`user_role`**: `customer`, `rider`, `restaurant`, `admin`
- **`order_status`**: `PLACED`, `ACCEPTED`, `PREPARING`, `READY`, `PICKED_UP`, `DELIVERED`, `CANCELLED`
- **`payment_status`**: `PENDING`, `PAID`, `FAILED`
- **`offer_status`**: `PENDING`, `ACCEPTED`, `REJECTED`, `EXPIRED`

---

## Tables

### 1. `users`

Stores all actor roles (customers, riders, restaurants, admins) in one table.

| Column          | Type               | Constraints / Notes                 |
| --------------- | ------------------ | ----------------------------------- |
| `id`            | `uuid`             | PK, default random                  |
| `role`          | `user_role`        | Not null, indexed                   |
| `name`          | `text`             | Not null                            |
| `email`         | `text`             | Not null, unique                    |
| `password_hash` | `text`             | Not null                            |
| `capacity`      | `integer`          | Not null, default `0` (riders only) |
| `active_load`   | `integer`          | Not null, default `0`               |
| `lat`           | `double precision` | Nullable (restaurants only)         |
| `lng`           | `double precision` | Nullable (restaurants only)         |
| `created_at`    | `timestamptz`      | Not null, default `now()`           |

- **Constraint:** `CHECK (active_load >= 0 AND active_load <= capacity)`

---

### 2. `orders`

Tracks order lifecycle, payment gating, coordinates, and timestamps used by AI support to classify delays.

| Column           | Type               | Constraints / Notes                     |
| ---------------- | ------------------ | --------------------------------------- |
| `id`             | `uuid`             | PK, default random                      |
| `customer_id`    | `uuid`             | Not null, FK → `users(id)` (`RESTRICT`) |
| `restaurant_id`  | `uuid`             | Not null, FK → `users(id)` (`RESTRICT`) |
| `rider_id`       | `uuid`             | Nullable, FK → `users(id)` (`SET NULL`) |
| `status`         | `order_status`     | Not null, default `'PLACED'`            |
| `payment_status` | `payment_status`   | Not null, default `'PENDING'`           |
| `items`          | `jsonb`            | Not null (`[{ name, qty, price }]`)     |
| `total_amount`   | `integer`          | Not null (smallest currency unit)       |
| `pickup_lat`     | `double precision` | Not null                                |
| `pickup_lng`     | `double precision` | Not null                                |
| `dropoff_lat`    | `double precision` | Not null                                |
| `dropoff_lng`    | `double precision` | Not null                                |
| `created_at`     | `timestamptz`      | Not null, default `now()`               |
| `accepted_at`    | `timestamptz`      | Nullable                                |
| `ready_at`       | `timestamptz`      | Nullable                                |
| `picked_up_at`   | `timestamptz`      | Nullable                                |
| `delivered_at`   | `timestamptz`      | Nullable                                |
| `cancelled_at`   | `timestamptz`      | Nullable                                |

- **Indexes:** `(customer_id, created_at DESC)`, `(restaurant_id, status)`, `(rider_id, status)`

---

### 3. `order_offers`

Manages dispatch offers, 30-second expiry, and retry exclusion.

| Column         | Type           | Constraints / Notes                     |
| -------------- | -------------- | --------------------------------------- |
| `id`           | `uuid`         | PK, default random                      |
| `order_id`     | `uuid`         | Not null, FK → `orders(id)` (`CASCADE`) |
| `rider_id`     | `uuid`         | Not null, FK → `users(id)` (`CASCADE`)  |
| `status`       | `offer_status` | Not null, default `'PENDING'`           |
| `attempt`      | `integer`      | Not null, default `1` (retry cycle)     |
| `expires_at`   | `timestamptz`  | Not null (`created_at + 30s`)           |
| `created_at`   | `timestamptz`  | Not null, default `now()`               |
| `responded_at` | `timestamptz`  | Nullable                                |

- **Partial Unique Indexes:**
  - `UNIQUE (order_id) WHERE status = 'PENDING'` — at most one active offer per order
  - `UNIQUE (order_id) WHERE status = 'ACCEPTED'` — zero double assignment
- **Index:** `(status, expires_at)` for sweeper recovery

---

### 4. `idempotency_keys`

Prevents duplicate order creation on client retries.

| Column          | Type          | Constraints / Notes                          |
| --------------- | ------------- | -------------------------------------------- |
| `user_id`       | `uuid`        | PK (composite), FK → `users(id)` (`CASCADE`) |
| `key`           | `text`        | PK (composite)                               |
| `request_hash`  | `text`        | Not null (SHA-256 of normalized payload)     |
| `status_code`   | `integer`     | Not null                                     |
| `response_body` | `jsonb`       | Not null                                     |
| `created_at`    | `timestamptz` | Not null, default `now()`                    |

---

### 5. `payment_events`

Deduplicates signed payment webhooks (`POST /api/payments/webhook`).

| Column         | Type          | Constraints / Notes                      |
| -------------- | ------------- | ---------------------------------------- |
| `event_id`     | `text`        | PK (provider webhook `id`)               |
| `order_id`     | `uuid`        | Not null, FK → `orders(id)` (`RESTRICT`) |
| `type`         | `text`        | Not null (e.g. `payment.succeeded`)      |
| `amount`       | `integer`     | Not null                                 |
| `processed_at` | `timestamptz` | Not null, default `now()`                |

---

## Redis Data (Non-PostgreSQL)

- **Rider GEO:** `riders:geo` (`GEOADD` / `GEOSEARCH`)
- **Heartbeats:** `rider:heartbeat:<rider_id>` (60s TTL; missing key = offline)
- **Active orders per rider:** `rider:orders:<rider_id>` (Set of `order_id`s for pure-Redis ping fan-out)
- **Tracking Pub/Sub:** `order:track:<order_id>`
- **Rate limits:** sliding-window keys per `user_id`

---

[Wiki home](README.md) · [Previous — Architecture and structure](architecture.md) · [Next — Dispatch, expiry and recovery](dispatch.md)
