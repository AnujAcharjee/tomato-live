import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import {
  accept,
  baseUrl,
  createPaidOrder,
  expectStatus,
  getOffers,
  request,
  updateLocation,
  updateStatus,
} from './api-client.mjs';

const databaseUrl = new URL(process.env.DATABASE_URL);
const redisUrl = new URL(process.env.REDIS_URL);
for (const url of [databaseUrl, redisUrl, new URL(baseUrl)]) {
  assert.ok(
    ['127.0.0.1', 'localhost'].includes(url.hostname),
    'Integration failure injection requires local services',
  );
}
assert.equal(databaseUrl.pathname, '/tomato_live');
const pool = new Pool({ connectionString: databaseUrl.href });
const redis = new Redis(redisUrl.href, { maxRetriesPerRequest: 1 });
const queue = new Queue('tomato-dispatch', { connection: redis });
const near = { lat: -23.5, lng: 45.1 };
let actorIds = [];
let riders = [];

async function waitForOffer(rider, orderId) {
  for (let i = 0; i < 80; i += 1) {
    const { offers } = expectStatus(await getOffers(rider));
    const offer = offers.find((item) => item.order_id === orderId);
    if (offer) {
      return offer;
    }
    await delay(250);
  }
  throw new Error('Timed out waiting for an offer');
}

try {
  const actors = expectStatus(
    await request('POST', '/api/eval/actors', {
      riders: 2,
      restaurants: 1,
      customers: 1,
      near,
      rider_capacity: 1,
    }),
  );
  riders = actors.riders;
  actorIds = [...riders, ...actors.restaurants, ...actors.customers].map((actor) => actor.id);
  const [first, second] = riders;
  const [restaurant] = actors.restaurants;
  const [customer] = actors.customers;
  expectStatus(await updateLocation(first, near));
  expectStatus(await updateLocation(second, { lat: near.lat + 0.01, lng: near.lng + 0.01 }));
  assert.equal((await updateLocation({ ...second, token: first.token }, near)).status, 403);

  const order = await createPaidOrder(customer, restaurant, near);
  expectStatus(await updateStatus(order.id, restaurant, 'READY'));
  const offer = await waitForOffer(first, order.id);
  await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      queue.add(
        'dispatch',
        { orderId: order.id },
        { jobId: `duplicate-${order.id}-${index}`, removeOnComplete: true, removeOnFail: true },
      ),
    ),
  );
  for (const response of await Promise.all(
    Array.from({ length: 8 }, () => accept(first, offer.offer_id)),
  )) {
    expectStatus(response);
  }
  assert.equal(
    (await pool.query('SELECT active_load FROM users WHERE id=$1', [first.id])).rows[0].active_load,
    1,
  );
  assert.equal(
    (await pool.query('SELECT count(*)::int AS n FROM order_offers WHERE order_id=$1', [order.id]))
      .rows[0].n,
    1,
  );

  const waiting = await createPaidOrder(customer, restaurant, near);
  // Simulate a crash after the READY database commit but before queue enqueue.
  await pool.query("UPDATE orders SET status='READY', ready_at=now() WHERE id=$1", [waiting.id]);
  const secondOffer = await waitForOffer(second, waiting.id);
  assert.equal(
    (await pool.query('SELECT active_load FROM users WHERE id=$1', [second.id])).rows[0]
      .active_load,
    1,
  );
  // Move the persisted deadline into the past so a delayed job and accept race safely.
  await pool.query(
    "UPDATE order_offers SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [secondOffer.offer_id],
  );
  assert.equal((await accept(second, secondOffer.offer_id)).status, 409);
  assert.equal(
    (await pool.query('SELECT active_load FROM users WHERE id=$1', [second.id])).rows[0]
      .active_load,
    0,
  );
  expectStatus(await updateStatus(order.id, restaurant, 'CANCELLED'));
  const retry = await waitForOffer(first, waiting.id);
  assert.notEqual(retry.offer_id, secondOffer.offer_id);
  expectStatus(await accept(first, retry.offer_id));
  expectStatus(await updateStatus(waiting.id, first, 'PICKED_UP'));
  for (const response of await Promise.all(
    Array.from({ length: 5 }, () => updateStatus(waiting.id, first, 'DELIVERED')),
  )) {
    expectStatus(response);
  }
  const loads = await pool.query('SELECT active_load FROM users WHERE id=ANY($1::uuid[])', [
    riders.map((rider) => rider.id),
  ]);
  assert.ok(loads.rows.every((row) => row.active_load === 0));
  process.stdout.write(
    'PASS ownership, duplicate dispatch, competing accepts, capacity, missed-enqueue sweep, late acceptance, retry exclusion and concurrent delivery\n',
  );
} finally {
  if (actorIds.length) {
    const result = await pool.query('SELECT id FROM orders WHERE customer_id=ANY($1::uuid[])', [
      actorIds,
    ]);
    const ids = result.rows.map((row) => row.id);
    await pool.query('DELETE FROM payment_events WHERE order_id=ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM orders WHERE id=ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [actorIds]);
  }
  if (riders.length) {
    await redis.zrem('riders:geo', ...riders.map((rider) => rider.id));
    await redis.del(...riders.map((rider) => `rider:heartbeat:${rider.id}`));
  }
  await queue.close();
  redis.disconnect();
  await pool.end();
}
