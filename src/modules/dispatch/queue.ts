import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const dispatchQueueName = 'tomato-dispatch';
export type DispatchJob = { orderId: string; offerId?: string };

export function createDispatchQueue(connection: Redis) {
  const queue = new Queue<DispatchJob>(dispatchQueueName, { connection });
  queue.on('error', () => process.stderr.write('Dispatch queue connection error\n'));
  return queue;
}

export async function enqueueExpiry(
  queue: Queue<DispatchJob>,
  orderId: string,
  offerId: string,
  expiresAt: Date,
) {
  try {
    await queue.add(
      'expire',
      { orderId, offerId },
      {
        jobId: `expiry-${offerId}`,
        delay: Math.max(0, expiresAt.getTime() - Date.now()),
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  } catch {
    process.stderr.write('Offer expiry enqueue failed\n');
  }
}

export async function enqueueDispatch(
  queue: Queue<DispatchJob>,
  orderId: string,
  readyAt?: Date | null,
) {
  try {
    await queue.add(
      'dispatch',
      { orderId },
      {
        jobId: `dispatch-${orderId}`,
        priority: Math.max(
          1,
          1000 - Math.floor((Date.now() - (readyAt?.getTime() ?? Date.now())) / 1000),
        ),
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  } catch {
    // PostgreSQL retains READY orders for the recovery sweep if enqueueing fails after commit.
    process.stderr.write('Dispatch enqueue failed\n');
  }
}
