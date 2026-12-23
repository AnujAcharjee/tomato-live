import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { authenticate, requireOwner, requireRole } from '../../api/auth.ts';
import type { AuthEnv } from '../../api/auth.ts';
import { ApiError, errorDocumentation } from '../../api/errors.ts';
import { enqueueDispatch } from './queue.ts';
import type { DispatchJob } from './queue.ts';
import { acceptOffer, listOffers } from './service.ts';
import { syncOrderTracking } from '../tracking/service.ts';
const errors = {
  400: errorDocumentation('Invalid ID'),
  401: errorDocumentation('Unauthorized'),
  403: errorDocumentation('Forbidden'),
  404: errorDocumentation('Offer not found'),
  409: errorDocumentation('Offer expired or unavailable'),
  429: errorDocumentation('Rate limit exceeded'),
};
const listRoute = createRoute({
  method: 'get',
  path: '/api/riders/{id}/offers',
  tags: ['Dispatch'],
  middleware: [authenticate, requireRole('rider')],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    200: {
      description: 'Valid pending offers',
      content: {
        'application/json': {
          schema: z.object({
            offers: z.array(z.object({ offer_id: z.uuid(), order_id: z.uuid() })),
          }),
        },
      },
    },
    ...errors,
  },
});
const acceptRoute = createRoute({
  method: 'post',
  path: '/api/riders/{id}/offers/{offerId}/accept',
  tags: ['Dispatch'],
  middleware: [authenticate, requireRole('rider')],
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.uuid(), offerId: z.uuid() }) },
  responses: {
    200: {
      description: 'Offer accepted',
      content: {
        'application/json': {
          schema: z.object({
            offer_id: z.uuid(),
            order_id: z.uuid(),
            rider_id: z.uuid(),
            status: z.literal('ACCEPTED'),
          }),
        },
      },
    },
    ...errors,
  },
});
export function registerDispatchRoutes(
  app: OpenAPIHono<AuthEnv>,
  queue: Queue<DispatchJob>,
  redis: Redis,
) {
  app.openapi(listRoute, async (c) => {
    const { id } = c.req.valid('param');
    requireOwner(c.get('actor'), id);
    return c.json({ offers: await listOffers(id) }, 200);
  });
  app.openapi(acceptRoute, async (c) => {
    const { id, offerId } = c.req.valid('param');
    requireOwner(c.get('actor'), id);
    const result = await acceptOffer(id, offerId);
    if (result.expired) {
      await enqueueDispatch(queue, result.orderId);
      throw new ApiError(409, 'OFFER_EXPIRED', 'Offer acceptance deadline has passed');
    }
    await syncOrderTracking(redis, result.orderId);
    return c.json(
      { offer_id: offerId, order_id: result.orderId, rider_id: id, status: 'ACCEPTED' as const },
      200,
    );
  });
}
