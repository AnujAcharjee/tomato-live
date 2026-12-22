import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';

const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const queueName = 'tomato-smoke';
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const worker = new Worker<Record<string, never>, string>(
  queueName,
  (job) => {
    process.stdout.write(`Processed test job ${job.id ?? 'unknown'} (${job.name})\n`);
    return Promise.resolve('ok');
  },
  { connection },
);

worker.on('error', () => process.stderr.write('Worker connection error\n'));
worker.on('failed', (job) => {
  process.stderr.write(`Test job ${job?.id ?? 'unknown'} failed\n`);
});
worker.on('completed', (job) => {
  process.stdout.write(`Completed test job ${job.id ?? 'unknown'}\n`);
});

await worker.waitUntilReady();
process.stdout.write('BullMQ worker ready\n');

if (process.argv.includes('--smoke')) {
  const producerConnection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const queue = new Queue(queueName, { connection: producerConnection });
  try {
    const job = await queue.add('test', {}, { removeOnComplete: true, removeOnFail: true });
    process.stdout.write(`Enqueued test job ${job.id ?? 'unknown'}\n`);
  } finally {
    await queue.close();
    producerConnection.disconnect();
  }
}

async function shutdown() {
  await worker.close();
  connection.disconnect();
}

process.once('SIGINT', () => {
  void shutdown();
});
process.once('SIGTERM', () => {
  void shutdown();
});
