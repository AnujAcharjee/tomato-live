import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { streamSSE } from 'hono/streaming';
import type { Redis } from 'ioredis';
import { authenticate } from '../../api/auth.ts';
import type { AuthEnv } from '../../api/auth.ts';
import { errorDocumentation } from '../../api/errors.ts';
import { createRedisConnection } from '../../db/redis.ts';
import { getOrder } from '../orders/service.ts';
import { orderParamsSchema } from '../orders/schemas.ts';
import { trackingChannel, trackingSnapshot, trackingSnapshotSchema } from './service.ts';

const route = createRoute({
  method: 'get',
  path: '/api/orders/{id}/track',
  tags: ['Tracking'],
  middleware: [authenticate],
  security: [{ bearerAuth: [] }],
  request: { params: orderParamsSchema },
  responses: {
    200: {
      description: 'Server-sent tracking snapshots and updates with ETA in seconds',
      content: { 'text/event-stream': { schema: z.string() } },
    },
    401: errorDocumentation('Unauthorized'),
    403: errorDocumentation('Forbidden'),
    404: errorDocumentation('Order not found'),
    429: errorDocumentation('Rate limit exceeded'),
  },
});

export function registerTrackingStream(app: OpenAPIHono<AuthEnv>, redis: Redis) {
  app.openapi(route, async (c) => {
    const id = c.req.valid('param').id;
    const actor = c.get('actor');
    await getOrder(actor, id);
    const subscriber = createRedisConnection({ maxRetriesPerRequest: 1, commandTimeout: 3000 });
    const pending: Array<string> = [];
    let refresh = false;
    subscriber.on('error', () => {
      refresh = true;
    });
    subscriber.on('ready', () => {
      refresh = true;
    });
    subscriber.on('message', (_channel, message) => {
      pending.push(message);
      if (pending.length > 100) {
        pending.shift();
      }
    });
    try {
      await subscriber.subscribe(trackingChannel(id));
    } catch (error) {
      subscriber.disconnect();
      throw error;
    }
    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(
      c,
      async (stream) => {
        stream.onAbort(() => subscriber.disconnect());
        let revision = -1;
        let timestamp = 0;
        let lastKeepAlive = Date.now();
        try {
          while (!stream.aborted) {
            if (refresh || revision < 0) {
              refresh = false;
              const snapshot = await trackingSnapshot(redis, await getOrder(actor, id));
              revision = snapshot.revision;
              timestamp = snapshot.timestamp;
              await stream.writeSSE({ event: 'snapshot', data: JSON.stringify(snapshot) });
            }
            for (const message of pending.splice(0)) {
              const update = trackingSnapshotSchema.parse(JSON.parse(message));
              if (
                update.revision < revision ||
                (update.revision === revision && update.timestamp < timestamp)
              ) {
                continue;
              }
              revision = update.revision;
              timestamp = update.timestamp;
              await stream.writeSSE({ event: 'tracking', data: message });
            }
            if (Date.now() - lastKeepAlive >= 15_000) {
              await stream.write(': keep-alive\n\n');
              lastKeepAlive = Date.now();
            }
            await stream.sleep(100);
          }
        } finally {
          subscriber.disconnect();
        }
      },
      async (_error, stream) => {
        await stream.writeSSE({ event: 'error', data: '{"error":"Tracking stream interrupted"}' });
      },
    );
  });
}
