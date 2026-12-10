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
    provider: doc.provider || "paystack",
    serviceFee: { mode: doc.serviceFee?.mode || "pass", flat: doc.serviceFee?.flat ?? 0, threshold: doc.serviceFee?.threshold ?? 0 },
    moolreAddsOwnFee: Boolean(doc.moolreAddsOwnFee),
    payouts: { mode: doc.payouts?.mode || "manual", confirmByPhone: doc.payouts?.confirmByPhone !== false, paused: Boolean(doc.payouts?.paused) },
    holdHours: doc.holdHours ?? 24,
    withdrawalFeePercent: doc.withdrawalFeePercent ?? 1.5,
    minWithdrawal: doc.minWithdrawal ?? 2000,
    marginGuardPercent: doc.marginGuardPercent ?? 3,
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
export async function updateSettings(input: Record<string, any>, adminUserId: string) {
  // Flatten what was sent into dotted paths ({ serviceFee: { mode } } → "serviceFee.mode"),
  // so one switch can change without touching its neighbours
  const set: Record<string, unknown> = { updatedBy: adminUserId };
  const flatten = (obj: Record<string, any>, prefix = "") => {
    for (const [key, value] of Object.entries(obj)) {
      if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, `${prefix}${key}.`);
      else if (value !== undefined) set[`${prefix}${key}`] = value;
    }
  };
  flatten(input);

  const doc = await PlatformSettings.findOneAndUpdate(
    { key: "platform" },
    { $set: set, $setOnInsert: { key: "platform" } },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  ).lean();
  await redis.del(CACHE_KEY).catch(() => {});
  return view(doc);
}
