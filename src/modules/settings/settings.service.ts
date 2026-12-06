// MARKETPLACE RULES (one settings document, changed by admins).
// Read on hot paths (e.g. every join), so it's cached in Redis for a minute and
// cleared the moment an admin saves. MongoDB stays the source of truth.
import { PlatformSettings } from "../../models/index.js";
import { redis } from "../../db/redis.js";

const CACHE_KEY = "settings:platform";
const CACHE_SECONDS = 60;

function view(doc: any) {
  return {
    rejoinWait: { enabled: Boolean(doc.rejoinWait?.enabled), days: doc.rejoinWait?.days ?? 7 },
    updatedAt: doc.updatedAt || null,
    updatedBy: doc.updatedBy || null,
  };
}

// The rules, created with their defaults the first time
export async function getSettings() {
  const cached = await redis.get(CACHE_KEY).catch(() => null);
  if (cached) return JSON.parse(cached);

  const doc = await PlatformSettings.findOneAndUpdate(
    { key: "platform" },
    { $setOnInsert: { key: "platform" } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  const settings = view(doc);
  await redis.set(CACHE_KEY, JSON.stringify(settings), "EX", CACHE_SECONDS).catch(() => {});
  return settings;
}

// Save only what was sent (one switch at a time from the dashboard)
export async function updateSettings(input: { rejoinWait?: { enabled?: boolean; days?: number } }, adminUserId: string) {
  const set: Record<string, unknown> = { updatedBy: adminUserId };
  if (input.rejoinWait?.enabled !== undefined) set["rejoinWait.enabled"] = input.rejoinWait.enabled;
  if (input.rejoinWait?.days !== undefined) set["rejoinWait.days"] = input.rejoinWait.days;

  const doc = await PlatformSettings.findOneAndUpdate(
    { key: "platform" },
    { $set: set, $setOnInsert: { key: "platform" } },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  ).lean();
  await redis.del(CACHE_KEY).catch(() => {});
  return view(doc);
}
