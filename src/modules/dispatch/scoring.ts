import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { db } from '../../db/index.ts';
import { orders, orderOffers, users } from '../../db/schema.ts';
import { geoKey, heartbeatKey } from '../tracking/location-store.ts';
import { batchDetour, distanceKm } from '../tracking/route-plan.ts';
import type { Coordinates, RouteOrder } from '../tracking/route-plan.ts';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Order = typeof orders.$inferSelect;
const route = (order: Order): RouteOrder => ({
  id: order.id,
  status: order.status,
  pickup: { lat: order.pickupLat, lng: order.pickupLng },
  dropoff: { lat: order.dropoffLat, lng: order.dropoffLng },
});

export async function rankedCandidates(tx: Transaction, redis: Redis, order: Order) {
  const pickup = route(order).pickup;
  const ids = (
    await redis.geosearch(geoKey, 'FROMLONLAT', pickup.lng, pickup.lat, 'BYRADIUS', 25, 'km', 'ASC')
  ).filter((id): id is string => typeof id === 'string');
  if (!ids.length) {
    return [];
  }
  const [heartbeats, positions] = await Promise.all([
    redis.mget(...ids.map(heartbeatKey)),
    redis.geopos(geoKey, ...ids),
  ]);
  const online = new Map<string, Coordinates>();
  ids.forEach((id, index) => {
    const point = positions[index];
    if (heartbeats[index] && Array.isArray(point)) {
      online.set(id, { lat: Number(point[1]), lng: Number(point[0]) });
    }
  });
  if (!online.size) {
    return [];
  }
  const available = await tx
    .select()
    .from(users)
    .where(
      and(
        inArray(users.id, [...online.keys()]),
        eq(users.role, 'rider'),
        lt(users.activeLoad, users.capacity),
      ),
    );
  const availableIds = available.map((rider) => rider.id);
  if (!availableIds.length) {
    return [];
  }
  const assigned = await tx
    .select()
    .from(orders)
    .where(
      and(inArray(orders.riderId, availableIds), inArray(orders.status, ['READY', 'PICKED_UP'])),
    );
  const pending = await tx
    .select({ order: orders, riderId: orderOffers.riderId })
    .from(orderOffers)
    .innerJoin(orders, eq(orders.id, orderOffers.orderId))
    .where(
      and(
        inArray(orderOffers.riderId, availableIds),
        eq(orderOffers.status, 'PENDING'),
        eq(orders.status, 'READY'),
      ),
    );
  const localSupply = available.filter((rider) => {
    const point = online.get(rider.id);
    return point && distanceKm(point, pickup) <= 3;
  }).length;
  const surgeKey = `dispatch:surge:${Math.floor(pickup.lat / 0.03)}:${Math.floor(pickup.lng / 0.03)}`;
  const cached = await redis.get(surgeKey);
  let ratio = Number(cached);
  if (cached === null) {
    const [demand] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(orders)
      .where(
        and(
          eq(orders.status, 'READY'),
          isNull(orders.riderId),
          sql`abs(${orders.pickupLat} - ${pickup.lat}) <= 0.03 and abs(${orders.pickupLng} - ${pickup.lng}) <= 0.03`,
        ),
      );
    ratio = demand.count / Math.max(1, localSupply);
    await redis.set(surgeKey, String(ratio), 'EX', 10);
  }
  const surge = ratio > 1.5;
  const initialRadius = surge ? 12 : 3;
  const results = [];
  for (const rider of available) {
    const location = online.get(rider.id);
    if (!location) {
      continue;
    }
    const distance = distanceKm(location, pickup);
    const routes = [
      ...assigned.filter((row) => row.riderId === rider.id).map(route),
      ...pending.filter((row) => row.riderId === rider.id).map((row) => route(row.order)),
    ];
    const detour = batchDetour(location, routes, route(order));
    if (rider.activeLoad > 0 && (routes.length !== rider.activeLoad || detour === null)) {
      continue;
    }
    const score = distance + (detour ?? 0) - (detour === null ? 0 : surge ? 6 : 2);
    results.push({
      id: rider.id,
      score,
      bucket: distance <= initialRadius ? 0 : 1,
      expectedLoad: rider.activeLoad,
    });
  }
  return results.sort((left, right) => left.bucket - right.bucket || left.score - right.score);
}
