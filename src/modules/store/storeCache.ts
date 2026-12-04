// Redis cache for store lookups: "/s/7KQ3MX/gadgets" → which reseller,
// vendor and branding. Every customer page view needs this, so caching it
// saves several database queries per visit.
//
// Rules:
//  - Only valid, open stores are cached (never "not found").
//  - Anything that changes a store deletes its key, so customers never see
//    a stale store for more than a moment.
//  - If Redis is down, everything still works from MongoDB, just slower.
import { redis } from "../../db/redis.js";
import { logger } from "../../lib/logger.js";
import { ResellerProfile, VendorMembership } from "../../models/index.js";

const TTL_SECONDS = 300; // 5 minutes

export const storeKey = (resellerCode: string, storeSlug: string) =>
  `store:${resellerCode.toUpperCase()}:${storeSlug.toLowerCase()}`;

export async function getCachedStore(key: string) {
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err: any) {
    logger.warn("Store cache read failed; using the database", { message: err.message });
    return null;
  }
}

export async function setCachedStore(key: string, value: unknown) {
  try {
    await redis.set(key, JSON.stringify(value), "EX", TTL_SECONDS);
  } catch (err: any) {
    logger.warn("Store cache write failed", { message: err.message });
  }
}

async function deleteKeys(keys: string[]) {
  if (keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch (err: any) {
    logger.warn("Store cache delete failed", { message: err.message });
  }
}

// Wipe every cached store (used by the seed script after wiping the database)
export async function clearStoreCache() {
  try {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", "store:*", "COUNT", 200);
      if (keys.length) await redis.del(...keys);
      cursor = next;
    } while (cursor !== "0");
  } catch (err: any) {
    logger.warn("Could not clear the store cache", { message: err.message });
  }
}

// One store changed (renamed, left, blocked)
export async function invalidateStore(resellerCode: string, storeSlug: string) {
  await deleteKeys([storeKey(resellerCode, storeSlug)]);
}

// Something that affects ALL of a reseller's stores (branding, suspension)
export async function invalidateResellerStores(resellerId: any) {
  const reseller = await ResellerProfile.findById(resellerId).select("resellerCode");
  if (!reseller) return;
  const memberships = await VendorMembership.find({ resellerId }).select("storeSlug");
  await deleteKeys(memberships.map((m) => storeKey(reseller.resellerCode, m.storeSlug)));
}

// Something that affects every store selling this vendor's products (suspension)
export async function invalidateVendorStores(vendorId: any) {
  const memberships = await VendorMembership.find({ vendorId }).select("resellerId storeSlug");
  if (memberships.length === 0) return;
  const resellers = await ResellerProfile.find({ _id: { $in: memberships.map((m) => m.resellerId) } }).select("resellerCode");
  const codeById = new Map(resellers.map((r) => [r._id.toString(), r.resellerCode]));
  await deleteKeys(
    memberships
      .filter((m) => codeById.has(m.resellerId.toString()))
      .map((m) => storeKey(codeById.get(m.resellerId.toString()), m.storeSlug))
  );
}
