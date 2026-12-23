import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Redis } from 'ioredis';
import { authenticate, requireOwner, requireRole } from '../../api/auth.ts';
import type { AuthEnv } from '../../api/auth.ts';
import { errorDocumentation } from '../../api/errors.ts';
import { coordinatesSchema, storeRiderLocations } from './location-store.ts';
import { publishRiderLocation } from './service.ts';
const locationRoute = createRoute({
  method: 'post',
  path: '/api/riders/{id}/location',
  tags: ['Tracking'],
  middleware: [authenticate, requireRole('rider')],
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.uuid() }),
    body: { required: true, content: { 'application/json': { schema: coordinatesSchema } } },
  },
  responses: {
    200: {
      description: 'Location stored',
      content: { 'application/json': { schema: z.object({ status: z.literal('ok') }) } },
    },
    400: errorDocumentation('Invalid coordinates'),
    401: errorDocumentation('Unauthorized'),
    403: errorDocumentation('Forbidden'),
    429: errorDocumentation('Rate limit exceeded'),
  },
});
export function registerLocationRoutes(app: OpenAPIHono<AuthEnv>, redis: Redis) {
  app.openapi(locationRoute, async (c) => {
    const { id } = c.req.valid('param');
    requireOwner(c.get('actor'), id);
    await storeRiderLocations(redis, [id], c.req.valid('json'));
    await publishRiderLocation(redis, id, c.req.valid('json'));
    return c.json({ status: 'ok' as const }, 200);
  });
}
