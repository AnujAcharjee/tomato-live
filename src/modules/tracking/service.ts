import { and, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { z } from '@hono/zod-openapi';
import type { Redis } from 'ioredis';
import { db } from '../../db/index.ts';
import { orderStatus, orders, paymentStatus } from '../../db/schema.ts';
import { serializeOrder } from '../orders/service.ts';
import type { OrderResponse } from '../orders/schemas.ts';
import { orderResponseSchema } from '../orders/schemas.ts';
import { geoKey, heartbeatKey } from './location-store.ts';
import { planRoute } from './route-plan.ts';
import type { Coordinates } from './route-plan.ts';

const metadataSchema = z.object({ order: orderResponseSchema, active: z.boolean() });
export const trackingSnapshotSchema = z.object({
  order_id: z.uuid(),
  status: z.enum(orderStatus.enumValues),
  payment_status: z.enum(paymentStatus.enumValues),
  rider_id: z.uuid().nullable(),
  location: z.object({ lat: z.number(), lng: z.number(), timestamp: z.number() }).nullable(),
  eta_seconds: z.number().nullable(),
  revision: z.number(),
  timestamp: z.number(),
});
const statusRank = {
  PLACED: 0,
  ACCEPTED: 10,
  PREPARING: 20,
  READY: 30,
  PICKED_UP: 40,
  DELIVERED: 50,
  CANCELLED: 60,
};
export const trackingChannel = (id: string) => `order:track:${id}`;
const trackingKey = (id: string) => `order:tracking:${id}`;
const riderOrdersKey = (id: string) => `rider:orders:${id}`;

function active(order: OrderResponse) {
  return order.rider_id !== null && (order.status === 'READY' || order.status === 'PICKED_UP');
}
function revision(order: OrderResponse) {
  return statusRank[order.status] + (order.rider_id ? 1 : 0);
}

export async function riderLocation(redis: Redis, riderId: string) {
  const [heartbeat, positions] = await Promise.all([
    redis.get(heartbeatKey(riderId)),
    redis.geopos(geoKey, riderId),
  ]);
  const position = positions[0];
  if (!heartbeat || !position || !Array.isArray(position)) {
    return null;
  }
  return { lat: Number(position[1]), lng: Number(position[0]), timestamp: Number(heartbeat) };
}

export async function trackingSnapshot(
  redis: Redis,
  order: OrderResponse,
  knownLocation?: Coordinates & { timestamp: number },
) {
  const location =
    active(order) && order.rider_id
      ? (knownLocation ?? (await riderLocation(redis, order.rider_id)))
      : null;
  let etaSeconds: null | number = null;
  if (location) {
    const routeOrders = [order];
    if (order.rider_id) {
      const others = (await redis.smembers(riderOrdersKey(order.rider_id))).filter(
        (id) => id !== order.id,
      );
      if (others.length) {
        const entries = await redis.mget(...others.map(trackingKey));
        for (const entry of entries) {
          if (entry) {
            const metadata = metadataSchema.parse(JSON.parse(entry));
            if (metadata.active && metadata.order.rider_id === order.rider_id) {
              routeOrders.push(metadata.order);
            }
          }
        }
      }
    }
    const plan = planRoute(location, routeOrders);
    const dropoff = plan.stops.find((stop) => stop.orderId === order.id && stop.type === 'dropoff');
    etaSeconds = dropoff ? Math.ceil((dropoff.distanceKm / 25) * 3600) : null;
  }
  if (order.status === 'DELIVERED') {
    etaSeconds = 0;
  }
  return {
    order_id: order.id,
    status: order.status,
    payment_status: order.payment_status,
    rider_id: order.rider_id,
    location,
    eta_seconds: etaSeconds,
    revision: revision(order),
    timestamp: Date.now(),
  };
}

// Update versioned metadata and membership atomically; delayed post-commit writes cannot regress status.
const syncScript = `
local previous = redis.call('GET', KEYS[1])
local current = cjson.decode(ARGV[1])
if previous then
  local old = cjson.decode(previous)
  if old.revision > current.revision then return 0 end
  if old.revision == current.revision then
    if current.active then redis.call('SADD','rider:orders:' .. current.order.rider_id,current.order.id) end
    return 0
  end
  if old.order.rider_id ~= cjson.null then redis.call('SREM','rider:orders:' .. old.order.rider_id,old.order.id) end
end
redis.call('SET',KEYS[1],ARGV[1])
if current.active then redis.call('SADD','rider:orders:' .. current.order.rider_id,current.order.id)
else redis.call('EXPIRE',KEYS[1],3600) end
redis.call('PUBLISH',KEYS[2],ARGV[2])
return 1`;

export async function syncOrderTracking(redis: Redis, id: string) {
  try {
    const [row] = await db.select().from(orders).where(eq(orders.id, id));
    if (!row) {
      return;
    }
    const order = serializeOrder(row);
    await redis.eval(
      syncScript,
      2,
      trackingKey(id),
      trackingChannel(id),
      JSON.stringify({ order, revision: revision(order), active: active(order) }),
      JSON.stringify(await trackingSnapshot(redis, order)),
    );
  } catch {
    process.stderr.write('Tracking synchronization failed\n');
  }
}

export async function publishRiderLocation(redis: Redis, riderId: string, location: Coordinates) {
  const ids = await redis.smembers(riderOrdersKey(riderId));
  if (!ids.length) {
    return;
  }
  const entries = await redis.mget(...ids.map(trackingKey));
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry) {
        return;
      }
      const metadata = metadataSchema.parse(JSON.parse(entry));
      if (metadata.active && metadata.order.rider_id === riderId) {
        await redis.publish(
          trackingChannel(metadata.order.id),
          JSON.stringify(
            await trackingSnapshot(redis, metadata.order, { ...location, timestamp: Date.now() }),
          ),
        );
      }
    }),
  );
}

export async function reconcileTracking(redis: Redis) {
  const rows = await db
    .select({ id: orders.id })
    .from(orders)
    .where(
      or(
        and(isNotNull(orders.riderId), inArray(orders.status, ['READY', 'PICKED_UP'])),
        gte(orders.createdAt, sql`now() - interval '1 minute'`),
        gte(orders.cancelledAt, sql`now() - interval '1 minute'`),
        gte(orders.deliveredAt, sql`now() - interval '1 minute'`),
        gte(orders.readyAt, sql`now() - interval '1 minute'`),
      ),
    )
    .limit(1000);
  // Reconcile active assignments and recent transitions, including post-commit Redis failures.
  for (let offset = 0; offset < rows.length; offset += 25) {
    await Promise.all(
      rows.slice(offset, offset + 25).map((row) => syncOrderTracking(redis, row.id)),
    );
  }
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'rider:orders:*', 'COUNT', 100);
    cursor = next;
    for (const key of keys) {
      const ids = await redis.smembers(key);
      if (!ids.length) {
        continue;
      }
      const existing = await db
        .select({ id: orders.id, riderId: orders.riderId, status: orders.status })
        .from(orders)
        .where(inArray(orders.id, ids));
      const valid = new Set(
        existing
          .filter(
            (row) =>
              row.riderId === key.slice('rider:orders:'.length) &&
              ['READY', 'PICKED_UP'].includes(row.status),
          )
          .map((row) => row.id),
      );
      for (const id of ids) {
        if (!valid.has(id)) {
          await syncOrderTracking(redis, id);
          await redis.srem(key, id);
        }
      }
    }
  } while (cursor !== '0');
}
