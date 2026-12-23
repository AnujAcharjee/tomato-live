import { z } from '@hono/zod-openapi';
import { orderStatus, paymentStatus } from '../../db/schema.ts';
import { coordinatesSchema } from '../tracking/location-store.ts';

export const maxAmount = 2_147_483_647;
export const itemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  qty: z.int().min(1).max(maxAmount),
  price: z.int().min(0).max(maxAmount),
});

export const createOrderSchema = z.object({
  restaurant_id: z.uuid(),
  items: z.array(itemSchema).min(1).max(100),
  dropoff: coordinatesSchema,
  total: z.int().positive().max(maxAmount).optional(),
});

export const orderParamsSchema = z.object({ id: z.uuid() });
export const statusChangeSchema = z.object({
  status: z.enum(['ACCEPTED', 'PREPARING', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
});

const date = z.iso.datetime();
export const orderResponseSchema = z.object({
  id: z.uuid(),
  customer_id: z.uuid(),
  restaurant_id: z.uuid(),
  rider_id: z.uuid().nullable(),
  status: z.enum(orderStatus.enumValues),
  payment_status: z.enum(paymentStatus.enumValues),
  items: z.array(itemSchema),
  total: z.int(),
  pickup: coordinatesSchema,
  dropoff: coordinatesSchema,
  created_at: date,
  accepted_at: date.nullable(),
  ready_at: date.nullable(),
  picked_up_at: date.nullable(),
  delivered_at: date.nullable(),
  cancelled_at: date.nullable(),
});

export type CreateOrder = z.infer<typeof createOrderSchema>;
export type OrderResponse = z.infer<typeof orderResponseSchema>;
export type OrderTransition = z.infer<typeof statusChangeSchema>['status'];
