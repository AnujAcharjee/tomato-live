import { serve } from '@hono/node-server';
import { swaggerUI } from '@hono/swagger-ui';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { Redis } from 'ioredis';
import { Pool } from 'pg';

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ?? 'postgresql://tomato:tomato_local@127.0.0.1:5432/tomato_live',
  connectionTimeoutMillis: 3000,
  query_timeout: 3000,
});
const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', {
  connectTimeout: 3000,
  commandTimeout: 3000,
  maxRetriesPerRequest: 1,
});

const app = new OpenAPIHono();
const healthSchema = z.object({
  status: z.enum(['ok', 'unavailable']),
  postgres: z.enum(['up', 'down']),
  redis: z.enum(['up', 'down']),
});

const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  responses: {
    200: {
      description: 'Dependencies are healthy',
      content: { 'application/json': { schema: healthSchema } },
    },
    503: {
      description: 'A dependency is unavailable',
      content: { 'application/json': { schema: healthSchema } },
    },
  },
});

app.openapi(healthRoute, async (c) => {
  const [databaseCheck, redisCheck] = await Promise.allSettled([
    pool.query('SELECT 1'),
    redis.ping(),
  ]);
  const postgres = databaseCheck.status === 'fulfilled' ? 'up' : 'down';
  const redisStatus =
    redisCheck.status === 'fulfilled' && redisCheck.value === 'PONG' ? 'up' : 'down';

  if (postgres === 'up' && redisStatus === 'up') {
    return c.json({ status: 'ok', postgres, redis: redisStatus }, 200);
  }
  return c.json({ status: 'unavailable', postgres, redis: redisStatus }, 503);
});

app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: { title: 'Tomato Live API', version: '0.1.0' },
});
app.get('/docs', swaggerUI({ url: '/openapi.json' }));

pool.on('error', () => process.stderr.write('PostgreSQL connection error\n'));
redis.on('error', () => process.stderr.write('Redis connection error\n'));

const server = serve(
  { fetch: app.fetch, port: Number(process.env.PORT ?? 3000), hostname: '127.0.0.1' },
  (info) => {
    process.stdout.write(`API listening on http://127.0.0.1:${info.port}\n`);
  },
);

async function shutdown() {
  server.close();
  redis.disconnect();
  await pool.end();
}

process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});
