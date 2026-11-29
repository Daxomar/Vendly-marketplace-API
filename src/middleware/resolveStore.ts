// For public store routes (/store/:resellerCode/:storeSlug/...):
// works out which store this is and sets req.store.
//
// Checks Redis first; on a miss, builds it from MongoDB and caches it for
// 5 minutes. Missing store → 404 STORE_NOT_FOUND. Closed store (reseller or
// vendor suspended, reseller left the vendor) → 403 STORE_UNAVAILABLE.
import { Request, Response, NextFunction } from "express";
import { buildStoreContext } from "../modules/store/store.service.js";
import { storeKey, getCachedStore, setCachedStore } from "../modules/store/storeCache.js";

export async function resolveStore(req: Request, _res: Response, next: NextFunction) {
  const { resellerCode, storeSlug } = req.params as { resellerCode: string; storeSlug: string };
  const key = storeKey(resellerCode, storeSlug);

  let store = await getCachedStore(key);
  if (!store) {
    store = await buildStoreContext(resellerCode, storeSlug); // throws if missing or closed
    await setCachedStore(key, store);
  }

  req.store = store;
  next();
}
