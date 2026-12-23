import { randomUUID } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { defineMiddleware } from 'hono/handler';
import type { Redis } from 'ioredis';
import { issueAccessToken } from '../../api/auth.ts';
import type { AuthEnv, Role } from '../../api/auth.ts';
import { ApiError, errorDocumentation } from '../../api/errors.ts';
import { db } from '../../db/index.ts';
import { users } from '../../db/schema.ts';
import {
  coordinatesSchema,
  removeRiderLocations,
  storeRiderLocations,
} from '../tracking/location-store.ts';

const actorCount = z.int().min(0).max(1000);
const requestSchema = z.object({
  riders: actorCount,
  restaurants: actorCount,
  customers: actorCount,
  near: coordinatesSchema,
  rider_capacity: z.int().min(1).max(2_147_483_647),
});
const tokenActorSchema = z.object({ id: z.uuid(), token: z.string() });
const responseSchema = z.object({
  riders: z.array(tokenActorSchema.extend({ capacity: z.int() })),
  restaurants: z.array(tokenActorSchema),
  customers: z.array(tokenActorSchema),
});

const evalEnabled = defineMiddleware(async (_c, next) => {
  if (process.env.ENABLE_EVAL_HOOKS !== 'true') {
    throw new ApiError(404, 'NOT_FOUND', 'Resource not found');
  }
  await next();
});

const actorsRoute = createRoute({
  method: 'post',
  path: '/api/eval/actors',
  tags: ['Evaluation'],
  summary: 'Provision evaluation actors near the supplied coordinates',
  middleware: [evalEnabled],
  security: [],
  request: { body: { required: true, content: { 'application/json': { schema: requestSchema } } } },
  responses: {
    200: {
      description: 'Created actors and access tokens',
      content: { 'application/json': { schema: responseSchema } },
    },
    400: errorDocumentation('Invalid actor request'),
    404: errorDocumentation('Evaluation hooks disabled'),
    415: errorDocumentation('Unsupported content type'),
    503: errorDocumentation('Provisioning unavailable'),
  },
});

function makeActors(
  role: Exclude<Role, 'admin'>,
  count: number,
  input: z.infer<typeof requestSchema>,
) {
  return Array.from({ length: count }, () => {
    const id = randomUUID();
    return {
      id,
      role,
      name: `Eval ${role} ${id}`,
      email: `eval-${id}@tomato.invalid`,
      passwordHash: '!eval-token-only',
      capacity: role === 'rider' ? input.rider_capacity : 0,
      lat: role === 'restaurant' ? input.near.lat : null,
      lng: role === 'restaurant' ? input.near.lng : null,
    };
  });
}

async function actorToken(actor: { id: string; role: Role }) {
  return { id: actor.id, token: await issueAccessToken(actor) };
}

export function registerEvalRoutes(app: OpenAPIHono<AuthEnv>, redis: Redis) {
  app.openapi(actorsRoute, async (c) => {
    const input = c.req.valid('json');
    const riders = makeActors('rider', input.riders, input);
    const restaurants = makeActors('restaurant', input.restaurants, input);
    const customers = makeActors('customer', input.customers, input);
    const actors = [...riders, ...restaurants, ...customers];
    const riderIds = riders.map((rider) => rider.id);

    const response = {
      riders: await Promise.all(
        riders.map(async (rider) => ({ ...(await actorToken(rider)), capacity: rider.capacity })),
      ),
      restaurants: await Promise.all(restaurants.map(actorToken)),
      customers: await Promise.all(customers.map(actorToken)),
    };

    if (actors.length) {
      let redisWriteAttempted = false;
      try {
        await db.transaction(async (tx) => {
          await tx.insert(users).values(actors);
          redisWriteAttempted = riderIds.length > 0;
          await storeRiderLocations(redis, riderIds, input.near);
        });
      } catch {
        if (redisWriteAttempted) {
          try {
            await removeRiderLocations(redis, riderIds);
          } catch {
            process.stderr.write('Evaluation rider location cleanup failed\n');
          }
        }
        throw new ApiError(
          503,
          'PROVISIONING_UNAVAILABLE',
          'Actor provisioning failed; retry the request',
        );
      }
    }
    c.header('Cache-Control', 'no-store');
    return c.json(response, 200);
  });
}
