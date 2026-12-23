import { Redis } from 'ioredis';
import type { RedisOptions } from 'ioredis';

export function createRedisConnection(options: RedisOptions = {}) {
  return new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', options);
}
