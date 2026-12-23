import { createRoute } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Redis } from 'ioredis';
import { authenticate } from '../../api/auth.ts';
import type { AuthEnv } from '../../api/auth.ts';
import { errorDocumentation } from '../../api/errors.ts';
import { answerSupport, supportRequestSchema, supportResponseSchema } from './service.ts';

const route = createRoute({
  method: 'post',
  path: '/api/support/ask',
  tags: ['Support'],
  middleware: [authenticate],
  security: [{ bearerAuth: [] }],
  request: {
    body: { required: true, content: { 'application/json': { schema: supportRequestSchema } } },
  },
  responses: {
    200: {
      description: 'Grounded answer from authorized read-only order data',
      content: { 'application/json': { schema: supportResponseSchema } },
    },
    400: errorDocumentation('Invalid question'),
    401: errorDocumentation('Unauthorized'),
    403: errorDocumentation('Forbidden'),
    404: errorDocumentation('Order not found'),
    429: errorDocumentation('Rate limit exceeded'),
  },
});
export function registerSupportRoutes(app: OpenAPIHono<AuthEnv>, redis: Redis) {
  app.openapi(route, async (c) =>
    c.json(await answerSupport(redis, c.get('actor'), c.req.valid('json')), 200),
  );
}
