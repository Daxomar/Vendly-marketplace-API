// Where Better Auth keeps its login rate-limit counts: Redis, so every API
// server shares them and a restart doesn't reset them. One Lua script counts
// and checks in a single step, so 10 requests arriving at once can't all slip
// through on a stale count.
import { redis } from "./redis.js";
import { logger } from "../lib/logger.js";

// KEYS[1] = counter, ARGV[1] = window in seconds. Returns [count, seconds left]
const CONSUME = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }
`;

export const redisRateLimitStorage = {
  async consume(key: string, rule: { window: number; max: number }) {
    try {
      const [count, ttl] = (await redis.eval(CONSUME, 1, `ratelimit:auth:${key}`, rule.window)) as [number, number];
      return count <= rule.max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: Math.max(ttl, 1) };
    } catch (err: any) {
      // Redis down: let people log in rather than lock everyone out
      logger.warn("Auth rate limit skipped (Redis)", { message: err.message });
      return { allowed: true, retryAfter: null };
    }
  },
};
