import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { idempotencyKeys, orderOffers, orders, paymentEvents, users } from './schema.ts';

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ?? 'postgresql://tomato:tomato_local@127.0.0.1:5432/tomato_live',
  connectionTimeoutMillis: 3000,
  query_timeout: 3000,
});

export const db = drizzle(pool, {
  schema: { users, orders, orderOffers, idempotencyKeys, paymentEvents },
});
