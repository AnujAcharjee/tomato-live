import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { defineMiddleware } from 'hono/handler';
import { sign, verify } from 'hono/jwt';
import { userRole } from '../db/schema.ts';
import { ApiError, errorDocumentation } from './errors.ts';

const issuer = 'tomato-live';
const tokenLifetimeSeconds = 24 * 60 * 60;
const actorSchema = z.object({ id: z.uuid(), role: z.enum(userRole.enumValues) });
const tokenSchema = z.object({
  sub: z.uuid(),
  role: actorSchema.shape.role,
  iss: z.literal(issuer),
  iat: z.int().nonnegative(),
  exp: z.int().positive(),
});

export type Actor = z.infer<typeof actorSchema>;
export type Role = Actor['role'];
export type AuthEnv = { Variables: { actor: Actor } };

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new ApiError(503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');
  }
  return secret;
}

export async function issueAccessToken(actor: Actor) {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    { sub: actor.id, role: actor.role, iss: issuer, iat: now, exp: now + tokenLifetimeSeconds },
    getJwtSecret(),
    'HS256',
  );
}

export const authenticate = defineMiddleware<AuthEnv>(async (c, next) => {
  const token = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
  if (!token) {
    throw new ApiError(401, 'UNAUTHORIZED', 'A bearer token is required');
  }

  const secret = getJwtSecret();
  try {
    const payload = tokenSchema.parse(await verify(token, secret, { alg: 'HS256', iss: issuer }));
    c.set('actor', { id: payload.sub, role: payload.role });
  } catch {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid or expired bearer token');
  }
  await next();
});

export function requireRole(...roles: Array<Role>) {
  return defineMiddleware<AuthEnv>(async (c, next) => {
    const actor = c.get('actor');
    if (!actor) {
      throw new ApiError(401, 'UNAUTHORIZED', 'A bearer token is required');
    }
    if (!roles.includes(actor.role)) {
      throw new ApiError(403, 'FORBIDDEN', 'This role cannot access the resource');
    }
    await next();
  });
}

export function requireOwner(actor: Actor, ownerId: string) {
  if (actor.id !== ownerId) {
    throw new ApiError(403, 'FORBIDDEN', 'You cannot access this resource');
  }
}

const identityRoute = createRoute({
  method: 'get',
  path: '/api/auth/me',
  tags: ['Auth'],
  middleware: [authenticate],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: 'Authenticated identity',
      content: { 'application/json': { schema: actorSchema } },
    },
    401: errorDocumentation('Missing or invalid bearer token'),
    503: errorDocumentation('Authentication unavailable'),
  },
});

export function registerAuthRoutes(app: OpenAPIHono<AuthEnv>) {
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  app.openapi(identityRoute, (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(c.get('actor'), 200);
  });
}
