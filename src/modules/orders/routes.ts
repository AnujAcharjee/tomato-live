import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { authenticate, requireRole } from '../../api/auth.ts';
import type { AuthEnv } from '../../api/auth.ts';
import { errorDocumentation } from '../../api/errors.ts';
import { enqueueDispatch } from '../dispatch/queue.ts';
import type { DispatchJob } from '../dispatch/queue.ts';
import {
  createOrderSchema,
  orderParamsSchema,
  orderResponseSchema,
  statusChangeSchema,
} from './schemas.ts';
import { changeOrderStatus, createOrder, getOrder } from './service.ts';
import { syncOrderTracking } from '../tracking/service.ts';

const orderContent = { 'application/json': { schema: orderResponseSchema } };
const commonErrors = {
  400: errorDocumentation('Invalid request'),
  401: errorDocumentation('Missing or invalid bearer token'),
  403: errorDocumentation('Forbidden'),
  404: errorDocumentation('Order or restaurant not found'),
  409: errorDocumentation('Conflicting request or illegal transition'),
  429: errorDocumentation('Rate limit exceeded'),
  503: errorDocumentation('Authentication unavailable'),
};

const createRouteConfig = createRoute({
  method: 'post',
  path: '/api/orders',
  tags: ['Orders'],
  middleware: [authenticate, requireRole('customer')],
  security: [{ bearerAuth: [] }],
  request: {
    headers: z.object({ 'idempotency-key': z.string().trim().min(1).max(255) }),
    body: { required: true, content: { 'application/json': { schema: createOrderSchema } } },
  },
  responses: {
    201: { description: 'Created order or stored idempotent response', content: orderContent },
    ...commonErrors,
  },
});

const readRoute = createRoute({
  method: 'get',
  path: '/api/orders/{id}',
  tags: ['Orders'],
  middleware: [authenticate],
  security: [{ bearerAuth: [] }],
  request: { params: orderParamsSchema },
  responses: { 200: { description: 'Order', content: orderContent }, ...commonErrors },
});

const statusRoute = createRoute({
  method: 'post',
  path: '/api/orders/{id}/status',
  tags: ['Orders'],
  middleware: [authenticate],
  security: [{ bearerAuth: [] }],
  request: {
    params: orderParamsSchema,
    body: { required: true, content: { 'application/json': { schema: statusChangeSchema } } },
  },
  responses: { 200: { description: 'Updated order', content: orderContent }, ...commonErrors },
});

export function registerOrderRoutes(
  app: OpenAPIHono<AuthEnv>,
  dispatchQueue: Queue<DispatchJob>,
  redis: Redis,
) {
  app.openapi(createRouteConfig, async (c) => {
    const order = await createOrder(
      c.get('actor').id,
      c.req.valid('header')['idempotency-key'],
      c.req.valid('json'),
    );
    return c.json(order, 201);
  });
  app.openapi(readRoute, async (c) =>
    c.json(await getOrder(c.get('actor'), c.req.valid('param').id), 200),
  );
  app.openapi(statusRoute, async (c) => {
    const order = await changeOrderStatus(
      c.get('actor'),
      c.req.valid('param').id,
      c.req.valid('json').status,
    );
    await syncOrderTracking(redis, order.id);
    if (order.status === 'READY' && !order.rider_id) {
      await enqueueDispatch(dispatchQueue, order.id);
    }
    return c.json(order, 200);
  });
}
