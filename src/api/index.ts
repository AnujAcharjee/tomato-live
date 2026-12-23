import { serve } from '@hono/node-server';
import { swaggerUI } from '@hono/swagger-ui';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { pool } from '../db/index.ts';
import { createRedisConnection } from '../db/redis.ts';
import { registerAuthRoutes } from './auth.ts';
import type { AuthEnv } from './auth.ts';
import { ApiError, errorResponse, handleError } from './errors.ts';
import { registerEvalRoutes } from '../modules/eval/actors.ts';
import { createDispatchQueue } from '../modules/dispatch/queue.ts';
import { registerOrderRoutes } from '../modules/orders/routes.ts';
import { registerPaymentRoutes } from '../modules/payments/webhook.ts';
import { registerDispatchRoutes } from '../modules/dispatch/routes.ts';
import { registerLocationRoutes } from '../modules/tracking/routes.ts';
import { registerTrackingStream } from '../modules/tracking/sse.ts';
import { registerSupportRoutes } from '../modules/support/routes.ts';

const redis = createRedisConnection({
  connectTimeout: 3000,
  commandTimeout: 3000,
  maxRetriesPerRequest: 1,
});
const dispatchQueue = createDispatchQueue(redis);

const app = new OpenAPIHono<AuthEnv>({
  defaultHook: (result) => {
    if (!result.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed');
    }
  },
});
app.onError(handleError);
app.notFound((c) => errorResponse(c, new ApiError(404, 'NOT_FOUND', 'Resource not found')));
app.use('*', async (c, next) => {
  c.set('redis', redis);
  await next();
});
registerAuthRoutes(app);
registerEvalRoutes(app, redis);
registerOrderRoutes(app, dispatchQueue, redis);
registerPaymentRoutes(app, redis);
registerDispatchRoutes(app, dispatchQueue, redis);
registerLocationRoutes(app, redis);
registerTrackingStream(app, redis);
registerSupportRoutes(app, redis);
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

const hostname = process.env.HOST ?? '127.0.0.1';
const server = serve(
  {
    fetch: app.fetch,
    port: Number(process.env.PORT ?? 3000),
    hostname,
  },
  (info) => {
    process.stdout.write(`API listening on http://${hostname}:${info.port}\n`);
  },
);

async function shutdown() {
  const deadline = setTimeout(() => {
    if ('closeAllConnections' in server) {
      server.closeAllConnections();
    }
  }, 5000);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  clearTimeout(deadline);
  await dispatchQueue.close();
  redis.disconnect();
  await pool.end();
}

process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});
