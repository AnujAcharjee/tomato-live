import { and, asc, eq, gt, isNull, lt, lte, notExists, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ApiError } from '../../api/errors.ts';
import { db } from '../../db/index.ts';
import { orderOffers, orders, users } from '../../db/schema.ts';
import { geoKey, heartbeatKey } from '../tracking/location-store.ts';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Offer = typeof orderOffers.$inferSelect;
type Order = typeof orders.$inferSelect;

async function databaseTime(tx: Transaction) {
  const result = await tx.execute<{ now: string }>(sql`select clock_timestamp() as now`);
  return new Date(result.rows[0].now);
}

async function onlineCandidates(redis: Redis, order: Order) {
  const nearby = (
    await redis.geosearch(
      geoKey,
      'FROMLONLAT',
      order.pickupLng,
      order.pickupLat,
      'BYRADIUS',
      25,
      'km',
      'ASC',
    )
  ).filter((id): id is string => typeof id === 'string');
  if (!nearby.length) {
    return [];
  }
  const heartbeats = await redis.mget(...nearby.map(heartbeatKey));
  return nearby.filter((_id, index) => heartbeats[index] !== null);
}

export async function dispatchOrder(redis: Redis, orderId: string) {
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order || order.status !== 'READY' || order.riderId || order.paymentStatus !== 'PAID') {
      return null;
    }
    const history = await tx.select().from(orderOffers).where(eq(orderOffers.orderId, orderId));
    if (history.some((offer) => offer.status === 'PENDING' || offer.status === 'ACCEPTED')) {
      return null;
    }
    const online = await onlineCandidates(redis, order);
    if (!online.length) {
      return null;
    }
    const attempt = Math.max(1, ...history.map((offer) => offer.attempt));
    const attempted = new Set(
      history.filter((offer) => offer.attempt === attempt).map((offer) => offer.riderId),
    );
    const candidates = online.filter((id) => !attempted.has(id));
    const latestResponse = Math.max(
      0,
      ...history.map((offer) => offer.respondedAt?.getTime() ?? 0),
    );
    if (Date.now() - latestResponse >= 10_000) {
      candidates.push(...online.filter((id) => attempted.has(id)));
    }
    for (const riderId of candidates) {
      const [rider] = await tx
        .select()
        .from(users)
        .where(
          and(eq(users.id, riderId), eq(users.role, 'rider'), lt(users.activeLoad, users.capacity)),
        )
        .for('update', { skipLocked: true });
      if (!rider || !(await redis.exists(heartbeatKey(riderId)))) {
        continue;
      }
      const now = await databaseTime(tx);
      const [offer] = await tx
        .insert(orderOffers)
        .values({
          orderId,
          riderId,
          attempt: attempted.has(riderId) ? attempt + 1 : attempt,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 30_000),
        })
        .returning();
      await tx
        .update(users)
        .set({ activeLoad: sql`${users.activeLoad} + 1` })
        .where(eq(users.id, riderId));
      return offer;
    }
    return null;
  });
}

// Lock order, then offer, then rider. Release and offer state commit together.
async function lockRider(tx: Transaction, riderId: string) {
  const [rider] = await tx
    .select()
    .from(users)
    .where(and(eq(users.id, riderId), eq(users.role, 'rider')))
    .for('update');
  if (!rider || rider.activeLoad < 1) {
    throw new ApiError(409, 'RESERVATION_CONFLICT', 'Rider reservation is missing');
  }
}

async function expireLockedOffer(tx: Transaction, offer: Offer, now: Date) {
  await tx
    .update(orderOffers)
    .set({ status: 'EXPIRED', respondedAt: now })
    .where(eq(orderOffers.id, offer.id));
  await tx
    .update(users)
    .set({ activeLoad: sql`${users.activeLoad} - 1` })
    .where(and(eq(users.id, offer.riderId), gt(users.activeLoad, 0)));
}

export async function expireOffer(orderId: string, offerId: string) {
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) {
      return false;
    }
    const [offer] = await tx
      .select()
      .from(orderOffers)
      .where(and(eq(orderOffers.id, offerId), eq(orderOffers.orderId, orderId)))
      .for('update');
    if (!offer || offer.status !== 'PENDING') {
      return false;
    }
    await lockRider(tx, offer.riderId);
    const now = await databaseTime(tx);
    if (offer.expiresAt > now) {
      return false;
    }
    await expireLockedOffer(tx, offer, now);
    return order.status === 'READY' && !order.riderId;
  });
}

export async function listOffers(riderId: string) {
  return db
    .select({ offer_id: orderOffers.id, order_id: orderOffers.orderId })
    .from(orderOffers)
    .innerJoin(orders, eq(orders.id, orderOffers.orderId))
    .where(
      and(
        eq(orderOffers.riderId, riderId),
        eq(orderOffers.status, 'PENDING'),
        gt(orderOffers.expiresAt, sql`clock_timestamp()`),
        eq(orders.status, 'READY'),
        isNull(orders.riderId),
      ),
    );
}

export async function acceptOffer(riderId: string, offerId: string) {
  const [reference] = await db
    .select({ orderId: orderOffers.orderId })
    .from(orderOffers)
    .where(and(eq(orderOffers.id, offerId), eq(orderOffers.riderId, riderId)));
  if (!reference) {
    throw new ApiError(404, 'OFFER_NOT_FOUND', 'Offer not found');
  }
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, reference.orderId))
      .for('update');
    const [offer] = await tx
      .select()
      .from(orderOffers)
      .where(and(eq(orderOffers.id, offerId), eq(orderOffers.riderId, riderId)))
      .for('update');
    if (!order || !offer) {
      throw new ApiError(404, 'OFFER_NOT_FOUND', 'Offer not found');
    }
    if (offer.status === 'ACCEPTED' && order.riderId === riderId) {
      return { orderId: order.id, expired: false };
    }
    if (offer.status !== 'PENDING' || order.status !== 'READY' || order.riderId) {
      throw new ApiError(409, 'OFFER_UNAVAILABLE', 'Offer is no longer available');
    }
    await lockRider(tx, riderId);
    const now = await databaseTime(tx);
    if (offer.expiresAt <= now) {
      await expireLockedOffer(tx, offer, now);
      return { orderId: order.id, expired: true };
    }
    await tx
      .update(orderOffers)
      .set({ status: 'ACCEPTED', respondedAt: now })
      .where(eq(orderOffers.id, offer.id));
    await tx.update(orders).set({ riderId }).where(eq(orders.id, order.id));
    return { orderId: order.id, expired: false };
  });
}

export async function overdueOffers() {
  return db
    .select({ id: orderOffers.id, orderId: orderOffers.orderId, expiresAt: orderOffers.expiresAt })
    .from(orderOffers)
    .where(
      and(eq(orderOffers.status, 'PENDING'), lte(orderOffers.expiresAt, sql`clock_timestamp()`)),
    )
    .orderBy(asc(orderOffers.expiresAt))
    .limit(250);
}

export async function waitingOrders() {
  return db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.status, 'READY'),
        eq(orders.paymentStatus, 'PAID'),
        isNull(orders.riderId),
        notExists(
          db
            .select({ id: orderOffers.id })
            .from(orderOffers)
            .where(and(eq(orderOffers.orderId, orders.id), eq(orderOffers.status, 'PENDING'))),
        ),
      ),
    )
    .orderBy(asc(orders.readyAt))
    .limit(250);
}
