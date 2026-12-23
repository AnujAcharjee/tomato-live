import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const userRole = pgEnum('user_role', ['customer', 'rider', 'restaurant', 'admin']);
export const orderStatus = pgEnum('order_status', [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
]);
export const paymentStatus = pgEnum('payment_status', ['PENDING', 'PAID', 'FAILED']);
export const offerStatus = pgEnum('offer_status', ['PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED']);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    role: userRole('role').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    capacity: integer('capacity').notNull().default(0),
    activeLoad: integer('active_load').notNull().default(0),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('users_role_idx').on(table.role),
    check(
      'users_capacity_check',
      sql`${table.activeLoad} >= 0 AND ${table.activeLoad} <= ${table.capacity}`,
    ),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    riderId: uuid('rider_id').references(() => users.id, { onDelete: 'set null' }),
    status: orderStatus('status').notNull().default('PLACED'),
    paymentStatus: paymentStatus('payment_status').notNull().default('PENDING'),
    items: jsonb('items').$type<Array<{ name: string; qty: number; price: number }>>().notNull(),
    totalAmount: integer('total_amount').notNull(),
    pickupLat: doublePrecision('pickup_lat').notNull(),
    pickupLng: doublePrecision('pickup_lng').notNull(),
    dropoffLat: doublePrecision('dropoff_lat').notNull(),
    dropoffLng: doublePrecision('dropoff_lng').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (table) => [
    index('orders_customer_created_idx').on(table.customerId, table.createdAt.desc()),
    index('orders_restaurant_status_idx').on(table.restaurantId, table.status),
    index('orders_rider_status_idx').on(table.riderId, table.status),
  ],
);

export const orderOffers = pgTable(
  'order_offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: offerStatus('status').notNull().default('PENDING'),
    attempt: integer('attempt').notNull().default(1),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '30 seconds'`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('order_offers_pending_order_idx')
      .on(table.orderId)
      .where(sql`${table.status} = 'PENDING'`),
    uniqueIndex('order_offers_accepted_order_idx')
      .on(table.orderId)
      .where(sql`${table.status} = 'ACCEPTED'`),
    index('order_offers_status_expires_idx').on(table.status, table.expiresAt),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.key] })],
);

export const paymentEvents = pgTable('payment_events', {
  eventId: text('event_id').primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'restrict' }),
  type: text('type').notNull(),
  amount: integer('amount').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});
