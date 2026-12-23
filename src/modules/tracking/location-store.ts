import type { Redis } from 'ioredis';
import { z } from '@hono/zod-openapi';

export const coordinatesSchema = z.object({
  lat: z.number().min(-85.05112878).max(85.05112878),
  lng: z.number().min(-180).max(180),
});

export const geoKey = 'riders:geo';
const heartbeatTtlSeconds = 60;

export function heartbeatKey(riderId: string) {
  return `rider:heartbeat:${riderId}`;
}

export async function storeRiderLocations(
  redis: Redis,
  riderIds: Array<string>,
  location: z.infer<typeof coordinatesSchema>,
) {
  if (!riderIds.length) {
    return;
  }

  const timestamp = Date.now().toString();
  const commands = redis.multi();
  for (const riderId of riderIds) {
    commands.geoadd(geoKey, location.lng, location.lat, riderId);
    commands.set(heartbeatKey(riderId), timestamp, 'EX', heartbeatTtlSeconds);
  }
  const results = await commands.exec();
  if (!results || results.some(([error]) => error !== null)) {
    throw new Error('Rider location write failed');
  }
}

export async function removeRiderLocations(redis: Redis, riderIds: Array<string>) {
  if (!riderIds.length) {
    return;
  }

  const commands = redis.multi();
  commands.zrem(geoKey, ...riderIds);
  commands.del(...riderIds.map(heartbeatKey));
  const results = await commands.exec();
  if (!results || results.some(([error]) => error !== null)) {
    throw new Error('Rider location cleanup failed');
  }
}
