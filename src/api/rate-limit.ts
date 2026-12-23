import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

const windowMs = 60_000;
const script = `
local clock=redis.call('TIME')
local now=tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-tonumber(ARGV[1]))
local count=redis.call('ZCARD',KEYS[1])
if count>=tonumber(ARGV[2]) then
  local oldest=redis.call('ZRANGE',KEYS[1],0,0,'WITHSCORES')
  return {0,0,math.max(1,math.ceil((tonumber(oldest[2])+tonumber(ARGV[1])-now)/1000))}
end
redis.call('ZADD',KEYS[1],now,ARGV[3])
redis.call('PEXPIRE',KEYS[1],ARGV[1])
return {1,tonumber(ARGV[2])-count-1,0}`;

export async function checkRateLimit(redis: Redis, id: string) {
  const configured = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 240);
  const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : 240;
  try {
    const result = await redis.eval(script, 1, `rate:user:${id}`, windowMs, limit, randomUUID());
    if (!Array.isArray(result) || result.length !== 3) {
      throw new Error('Invalid rate limit result');
    }
    return {
      allowed: result[0] === 1,
      remaining: Number(result[1]),
      retryAfter: Number(result[2]),
      limit,
    };
  } catch {
    process.stderr.write('Rate limit Redis unavailable\n');
    return { allowed: true, remaining: limit, retryAfter: 0, limit };
  }
}
