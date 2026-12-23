import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const dispatchQueueName = 'tomato-dispatch';
export type DispatchJob = { orderId: string };

export function createDispatchQueue(connection: Redis) {
  const queue = new Queue<DispatchJob>(dispatchQueueName, { connection });
  queue.on('error', () => process.stderr.write('Dispatch queue connection error\n'));
  return queue;
}

export async function enqueueDispatch(queue: Queue<DispatchJob>, orderId: string) {
  try {
    await queue.add(
      'dispatch',
      { orderId },
      {
        jobId: `dispatch-${orderId}`,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  } catch {
    // PostgreSQL retains READY orders for the recovery sweep if enqueueing fails after commit.
    process.stderr.write('Dispatch enqueue failed\n');
  }
}
