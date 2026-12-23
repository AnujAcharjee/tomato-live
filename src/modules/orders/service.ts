import { createHash } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { Actor } from '../../api/auth.ts';
import { ApiError } from '../../api/errors.ts';
import { db } from '../../db/index.ts';
import { idempotencyKeys, orderOffers, orders, users } from '../../db/schema.ts';
import { maxAmount, orderResponseSchema } from './schemas.ts';
import type { CreateOrder, OrderResponse, OrderTransition } from './schemas.ts';

type Order = typeof orders.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function serializeOrder(order: Order): OrderResponse {
  return {
    id: order.id,
    customer_id: order.customerId,
    restaurant_id: order.restaurantId,
    rider_id: order.riderId,
    status: order.status,
    payment_status: order.paymentStatus,
    items: order.items,
    total: order.totalAmount,
    pickup: { lat: order.pickupLat, lng: order.pickupLng },
    dropoff: { lat: order.dropoffLat, lng: order.dropoffLng },
    created_at: order.createdAt.toISOString(),
    accepted_at: order.acceptedAt?.toISOString() ?? null,
    ready_at: order.readyAt?.toISOString() ?? null,
    picked_up_at: order.pickedUpAt?.toISOString() ?? null,
    delivered_at: order.deliveredAt?.toISOString() ?? null,
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
  };
}

function assertOrderAccess(actor: Actor, order: Order) {
  const ownerByRole = {
    customer: order.customerId,
    restaurant: order.restaurantId,
    rider: order.riderId,
  };
  if (actor.role !== 'admin' && actor.id !== ownerByRole[actor.role]) {
    throw new ApiError(403, 'FORBIDDEN', 'You cannot access this order');
  }
}

export async function createOrder(customerId: string, key: string, input: CreateOrder) {
  const total = input.items.reduce((sum, item) => sum + item.qty * item.price, 0);
  if (
    !Number.isSafeInteger(total) ||
    total <= 0 ||
    total > maxAmount ||
    (input.total !== undefined && input.total !== total)
  ) {
    throw new ApiError(
      400,
      'INVALID_TOTAL',
      'The order total must match the sum of item prices and quantities',
    );
  }
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        restaurant_id: input.restaurant_id,
        items: input.items,
        dropoff: input.dropoff,
        total,
      }),
    )
    .digest('hex');

  return db.transaction(async (tx) => {
    const [customer] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, customerId), eq(users.role, 'customer')))
      .for('key share');
    if (!customer) {
      throw new ApiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    }
    // The unique key serializes concurrent attempts. The response placeholder is never committed alone.
    const [claim] = await tx
      .insert(idempotencyKeys)
      .values({ userId: customerId, key, requestHash, statusCode: 201, responseBody: {} })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    const keyFilter = and(eq(idempotencyKeys.userId, customerId), eq(idempotencyKeys.key, key));
    if (!claim) {
      const [saved] = await tx.select().from(idempotencyKeys).where(keyFilter);
      if (!saved || saved.requestHash !== requestHash) {
        throw new ApiError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'This idempotency key was already used with a different order',
        );
      }
      return orderResponseSchema.parse(saved.responseBody);
    }

    const [restaurant] = await tx
      .select({ lat: users.lat, lng: users.lng })
      .from(users)
      .where(and(eq(users.id, input.restaurant_id), eq(users.role, 'restaurant')));
    if (!restaurant || restaurant.lat === null || restaurant.lng === null) {
      throw new ApiError(
        404,
        'RESTAURANT_NOT_FOUND',
        'Restaurant with a pickup location not found',
      );
    }

    const [order] = await tx
      .insert(orders)
      .values({
        customerId,
        restaurantId: input.restaurant_id,
        items: input.items,
        totalAmount: total,
        pickupLat: restaurant.lat,
        pickupLng: restaurant.lng,
        dropoffLat: input.dropoff.lat,
        dropoffLng: input.dropoff.lng,
      })
      .returning();
    const response = serializeOrder(order);
    await tx.update(idempotencyKeys).set({ responseBody: response }).where(keyFilter);
    return response;
  });
}

export async function getOrder(actor: Actor, id: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }
  assertOrderAccess(actor, order);
  return serializeOrder(order);
}

const transitions: Record<Order['status'], Array<OrderTransition>> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

function assertTransitionRole(actor: Actor, order: Order, status: OrderTransition) {
  assertOrderAccess(actor, order);
  if (status === 'CANCELLED') {
    if (
      actor.role === 'rider' ||
      (actor.role === 'customer' && !['PLACED', 'ACCEPTED', 'CANCELLED'].includes(order.status))
    ) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'This actor cannot cancel the order at its current stage',
      );
    }
    return;
  }
  if (status === 'PICKED_UP' || status === 'DELIVERED') {
    if (actor.role !== 'rider' || order.riderId !== actor.id) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the assigned rider can update pickup or delivery');
    }
    return;
  }
  if (actor.role !== 'restaurant' && actor.role !== 'admin') {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only the restaurant or an admin can update preparation status',
    );
  }
}

async function releaseReservation(
  tx: Transaction,
  order: Order,
  status: OrderTransition,
  now: Date,
) {
  let riderId = order.riderId;
  if (status === 'CANCELLED') {
    // Lock order (in caller), then pending offer, then rider, consistent with dispatch.
    const [pending] = await tx
      .select()
      .from(orderOffers)
      .where(and(eq(orderOffers.orderId, order.id), eq(orderOffers.status, 'PENDING')))
      .for('update');
    if (pending) {
      if (riderId) {
        throw new ApiError(
          409,
          'RESERVATION_CONFLICT',
          'Order has inconsistent rider reservations',
        );
      }
      riderId = pending.riderId;
      await tx
        .update(orderOffers)
        .set({ status: 'REJECTED', respondedAt: now })
        .where(eq(orderOffers.id, pending.id));
    }
  }
  if (!riderId) {
    return;
  }
  const [released] = await tx
    .update(users)
    .set({ activeLoad: sql`${users.activeLoad} - 1` })
    .where(and(eq(users.id, riderId), eq(users.role, 'rider'), gt(users.activeLoad, 0)))
    .returning({ id: users.id });
  if (!released) {
    throw new ApiError(409, 'RESERVATION_CONFLICT', 'Rider reservation could not be released');
  }
}

export async function changeOrderStatus(actor: Actor, id: string, status: OrderTransition) {
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    if (!order) {
      throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }
    assertTransitionRole(actor, order, status);

    if (status === order.status) {
      return serializeOrder(order);
    }
    if (!transitions[order.status].includes(status)) {
      throw new ApiError(
        409,
        'INVALID_TRANSITION',
        'The requested order status transition is not allowed',
      );
    }
    if (status === 'ACCEPTED' && order.paymentStatus !== 'PAID') {
      throw new ApiError(
        409,
        'PAYMENT_REQUIRED',
        'Payment must succeed before accepting the order',
      );
    }

    const now = new Date();
    if (status === 'CANCELLED' || status === 'DELIVERED') {
      await releaseReservation(tx, order, status, now);
    }
    const [updated] = await tx
      .update(orders)
      .set({
        status,
        acceptedAt: status === 'ACCEPTED' ? now : order.acceptedAt,
        readyAt: status === 'READY' ? now : order.readyAt,
        pickedUpAt: status === 'PICKED_UP' ? now : order.pickedUpAt,
        deliveredAt: status === 'DELIVERED' ? now : order.deliveredAt,
        cancelledAt: status === 'CANCELLED' ? now : order.cancelledAt,
      })
      .where(eq(orders.id, id))
      .returning();
    return serializeOrder(updated);
  });
}
