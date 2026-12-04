// Stops people guessing store links in bulk (e.g. trying code after code to
// collect resellers' WhatsApp numbers). Real customers tap links they were
// sent, so they almost never hit "store not found"; a guesser hits it all the
// time. Each IP gets STORE_MISS_LIMIT misses per window, then a short block.
//
// Counts live in Redis (temporary data, shared by every server). If Redis is
// down we let the request through: shopping matters more than this check.
import { Request, Response, NextFunction } from "express";
import { redis } from "../db/redis.js";
import { logger } from "../lib/logger.js";

export const STORE_MISS_LIMIT = 30;
export const STORE_MISS_WINDOW_SECONDS = 10 * 60;

export const storeMissKey = (ip: string) => `miss:store:${ip}`;

export async function storeMissLimiter(req: Request, res: Response, next: NextFunction) {
  const key = storeMissKey(req.ip || "unknown");

  try {
    const misses = Number(await redis.get(key)) || 0;
    if (misses >= STORE_MISS_LIMIT) {
      const retryAfter = Math.max(await redis.ttl(key), 1);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({ success: false, code: "RATE_LIMITED", message: "Too many requests, please slow down." });
    }
  } catch (err: any) {
    logger.warn("Store miss limiter skipped (Redis)", { message: err.message });
    return next();
  }

  // errorHandler leaves the error code in res.locals; count only unknown stores
  res.on("finish", () => {
    if (res.locals.errorCode !== "STORE_NOT_FOUND") return;
    redis
      .multi()
      .incr(key)
      .expire(key, STORE_MISS_WINDOW_SECONDS, "NX")
      .exec()
      .catch(() => {});
  });

  next();
}
