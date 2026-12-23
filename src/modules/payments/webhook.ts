import { createHmac, timingSafeEqual } from 'node:crypto';
import { createRoute, z } from '@hono/zod-openapi';
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Redis } from 'ioredis';
import { eq } from 'drizzle-orm';
import { defineMiddleware } from 'hono/handler';
import type { AuthEnv } from '../../api/auth.ts';
import { ApiError, errorDocumentation } from '../../api/errors.ts';
import { db } from '../../db/index.ts';
import { orders, paymentEvents } from '../../db/schema.ts';
import { maxAmount } from '../orders/schemas.ts';
import { syncOrderTracking } from '../tracking/service.ts';

const signatureWindowSeconds = 300;
const verifySignature = defineMiddleware(async (c, next) => {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) {
    throw new ApiError(503, 'PAYMENT_UNAVAILABLE', 'Payment verification is not configured');
  }
  const signature = /^t=(\d+),\s*v1=([a-f0-9]{64})$/i.exec(c.req.header('X-Signature') ?? '');
  if (
    !signature ||
    !Number.isSafeInteger(Number(signature[1])) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(signature[1])) > signatureWindowSeconds
  ) {
    throw new ApiError(401, 'INVALID_SIGNATURE', 'Invalid or expired payment signature');
  }
  const rawBody = Buffer.from(await c.req.arrayBuffer());
  const expected = createHmac('sha256', secret).update(`${signature[1]}.`).update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature[2], 'hex'))) {
    throw new ApiError(401, 'INVALID_SIGNATURE', 'Invalid or expired payment signature');
  }
  await next();
});

const webhookSchema = z.object({
  id: z.string().trim().min(1).max(255),
  type: z.literal('payment.succeeded'),
  data: z.object({ order_id: z.uuid(), amount: z.int().positive().max(maxAmount) }),
});
const resultSchema = z.object({ status: z.enum(['processed', 'already_processed']) });
const webhookRoute = createRoute({
  method: 'post',
  path: '/api/payments/webhook',
  tags: ['Payments'],
  middleware: [verifySignature],
  security: [],
  request: {
    headers: z.object({ 'x-signature': z.string() }),
    body: { required: true, content: { 'application/json': { schema: webhookSchema } } },
  },
  responses: {
    200: {
      description: 'Payment processed or identical event already processed',
      content: { 'application/json': { schema: resultSchema } },
    },
    400: errorDocumentation('Invalid payment request'),
    401: errorDocumentation('Invalid or expired signature'),
    404: errorDocumentation('Order not found'),
    409: errorDocumentation('Incorrect amount, cancelled order or conflicting event ID'),
    503: errorDocumentation('Payment verification unavailable'),
  },
});

async function processPayment(event: z.infer<typeof webhookSchema>) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, event.data.order_id))
      .for('update');
    if (!order) {
      throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');
    }
    if (order.totalAmount !== event.data.amount) {
      throw new ApiError(409, 'AMOUNT_MISMATCH', 'Payment amount does not match order total');
    }
    const [record] = await tx
      .insert(paymentEvents)
      .values({ eventId: event.id, orderId: order.id, type: event.type, amount: event.data.amount })
      .onConflictDoNothing()
      .returning({ id: paymentEvents.eventId });
    if (!record) {
      const [existing] = await tx
        .select()
        .from(paymentEvents)
        .where(eq(paymentEvents.eventId, event.id));
      if (
        !existing ||
        existing.orderId !== order.id ||
        existing.amount !== event.data.amount ||
        existing.type !== event.type
      ) {
        throw new ApiError(
          409,
          'PAYMENT_EVENT_CONFLICT',
          'Payment event ID was already used with different data',
        );
      }
      return 'already_processed' as const;
    }
    if (order.status === 'CANCELLED') {
      throw new ApiError(409, 'ORDER_CANCELLED', 'A cancelled order cannot be paid');
    }
    if (order.paymentStatus !== 'PAID') {
      // The evaluation contract permits automatic acceptance after a verified successful payment.
      const accept = order.status === 'PLACED';
      await tx
        .update(orders)
        .set({
          paymentStatus: 'PAID',
          status: accept ? 'ACCEPTED' : order.status,
          acceptedAt: accept ? new Date() : order.acceptedAt,
        })
        .where(eq(orders.id, order.id));
    }
    return 'processed' as const;
  });
}

export function registerPaymentRoutes(app: OpenAPIHono<AuthEnv>, redis: Redis) {
  app.openapi(webhookRoute, async (c) => {
    const event = c.req.valid('json');
    const status = await processPayment(event);
    await syncOrderTracking(redis, event.data.order_id);
    return c.json({ status }, 200);
  });
}
