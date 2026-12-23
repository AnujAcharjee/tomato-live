import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  accept,
  createPaidOrder,
  expectStatus,
  getOffers,
  request,
  updateLocation,
  updateStatus,
} from './api-client.mjs';

const { values } = parseArgs({
  options: {
    orders: { type: 'string', default: '200' },
    riders: { type: 'string', default: '100' },
    duration: { type: 'string', default: '120' },
  },
});
const counts = {
  orders: Number(values.orders),
  riders: Number(values.riders),
  duration: Number(values.duration),
};
if (
  !Object.values(counts).every((value) => Number.isSafeInteger(value) && value > 0) ||
  counts.orders > 1000 ||
  counts.riders > 1000
) {
  throw new Error('Specify positive integer counts up to 1000 and a duration in seconds');
}
const near = { lat: 22.5726, lng: 88.3639 };
const actors = expectStatus(
  await request('POST', '/api/eval/actors', {
    riders: counts.riders,
    restaurants: Math.min(10, counts.orders),
    customers: counts.orders,
    near,
    rider_capacity: 2,
  }),
);
const started = Date.now();
const readyAt = new Map();
const assigned = new Map();
const delivered = new Set();
const latencies = [];
let locationUpdates = 0;
let failures = 0;
let finished = false;
let phase = 0;

async function riderLoop(rider, index) {
  let lastPing = 0;
  while (!finished) {
    try {
      if (Date.now() - lastPing >= 5000) {
        const offset = 0.003 * Math.sin(phase + index);
        expectStatus(
          await updateLocation(rider, { lat: near.lat + offset, lng: near.lng - offset }),
        );
        locationUpdates += 1;
        lastPing = Date.now();
      }
      const { offers } = expectStatus(await getOffers(rider));
      for (const offer of offers) {
        if (!readyAt.has(offer.order_id)) {
          continue;
        }
        const response = await accept(rider, offer.offer_id);
        if (response.status === 409) {
          continue;
        }
        expectStatus(response);
        const previous = assigned.get(offer.order_id);
        if (previous && previous !== rider.id) {
          throw new Error('Double assignment detected');
        }
        if (!previous) {
          assigned.set(offer.order_id, rider.id);
          latencies.push(Date.now() - readyAt.get(offer.order_id));
        }
        expectStatus(await updateStatus(offer.order_id, rider, 'PICKED_UP'));
        await delay(1000);
        expectStatus(await updateStatus(offer.order_id, rider, 'DELIVERED'));
        delivered.add(offer.order_id);
      }
    } catch {
      failures += 1;
    }
    await delay(750);
  }
}

const loops = actors.riders.map(riderLoop);
const ticker = setInterval(() => {
  phase += 0.25;
}, 5000);
try {
  const arrivals = actors.customers.map(async (customer, index) => {
    await delay(Math.floor((index * counts.duration * 1000) / counts.orders));
    try {
      const restaurant = actors.restaurants[index % actors.restaurants.length];
      const order = await createPaidOrder(customer, restaurant, {
        lat: near.lat + 0.01,
        lng: near.lng + 0.01,
      });
      readyAt.set(order.id, Date.now());
      expectStatus(await updateStatus(order.id, restaurant, 'READY'));
    } catch {
      failures += 1;
    }
  });
  await Promise.all(arrivals);
  const deadline = Date.now() + 60_000;
  while (delivered.size < counts.orders && Date.now() < deadline) {
    await delay(1000);
  }
} finally {
  finished = true;
  clearInterval(ticker);
  await Promise.all(loops);
}
latencies.sort((left, right) => left - right);
const p95 = latencies.length ? latencies[Math.ceil(latencies.length * 0.95) - 1] : null;
const summary = {
  requested: counts.orders,
  riders: counts.riders,
  ready: readyAt.size,
  assigned: assigned.size,
  delivered: delivered.size,
  locationUpdates,
  failures,
  durationSeconds: Math.round((Date.now() - started) / 1000),
  assignmentP95Ms: p95,
};
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
if (failures || delivered.size !== counts.orders) {
  process.exitCode = 1;
}
