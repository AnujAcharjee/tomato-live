import { Worker } from 'bullmq';
import { pool } from './db/index.ts';
import { createRedisConnection } from './db/redis.ts';
import {
  createDispatchQueue,
  dispatchQueueName,
  enqueueDispatch,
  enqueueExpiry,
} from './modules/dispatch/queue.ts';
import type { DispatchJob } from './modules/dispatch/queue.ts';
import { reconcileTracking } from './modules/tracking/service.ts';
import {
  dispatchOrder,
  expireOffer,
  overdueOffers,
  waitingOrders,
} from './modules/dispatch/service.ts';

const workerConnection = createRedisConnection({ maxRetriesPerRequest: null });
const redis = createRedisConnection({ maxRetriesPerRequest: 1, commandTimeout: 3000 });
const queue = createDispatchQueue(redis);
const worker = new Worker<DispatchJob>(
  dispatchQueueName,
  async (job) => {
    if (job.name === 'smoke') {
      process.stdout.write('Processed dispatch smoke job\n');
      return 'ok';
    }
    if (job.name === 'expire' && job.data.offerId) {
      if (await expireOffer(job.data.orderId, job.data.offerId)) {
        await enqueueDispatch(queue, job.data.orderId);
      }
      return;
    }
    const offer = await dispatchOrder(redis, job.data.orderId);
    if (offer) {
      await enqueueExpiry(queue, offer.orderId, offer.id, offer.expiresAt);
    }
  },
  { connection: workerConnection, concurrency: 12 },
);
worker.on('error', () => process.stderr.write('Dispatch worker connection error\n'));
worker.on('failed', (job) => process.stderr.write(`Dispatch job ${job?.id ?? 'unknown'} failed\n`));
redis.on('error', () => process.stderr.write('Dispatch Redis connection error\n'));
pool.on('error', () => process.stderr.write('Dispatch PostgreSQL connection error\n'));

let activeSweep: Promise<void> | null = null;
async function sweep() {
  try {
    const overdue = await overdueOffers();
    await Promise.all(
      overdue.map((offer) => enqueueExpiry(queue, offer.orderId, offer.id, offer.expiresAt)),
    );
    const waiting = await waitingOrders();
    await Promise.all(waiting.map((order) => enqueueDispatch(queue, order.id, order.readyAt)));
    await reconcileTracking(redis);
  } catch {
    process.stderr.write('Dispatch recovery sweep failed\n');
  }
}

function scheduleSweep() {
  if (!activeSweep) {
    activeSweep = sweep().finally(() => {
      activeSweep = null;
    });
  }
}

await worker.waitUntilReady();
process.stdout.write('Dispatch worker ready\n');
const timer = setInterval(scheduleSweep, 10_000);
scheduleSweep();
if (process.argv.includes('--smoke')) {
  await queue.add('smoke', { orderId: 'smoke' }, { removeOnComplete: true, removeOnFail: true });
}

async function shutdown() {
  clearInterval(timer);
  await worker.close();
  await activeSweep;
  await queue.close();
  workerConnection.disconnect();
  redis.disconnect();
  await pool.end();
}
process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});
