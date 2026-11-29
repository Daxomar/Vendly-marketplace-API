// Admin side of resellers: list them, suspend or reactivate.
// (The reseller's own side, like editing their profile, is in modules/profiles.)
import { ResellerProfile, VendorMembership } from "../../models/index.js";
import { notFound } from "../../utils/AppError.js";
import { invalidateResellerStores } from "../store/storeCache.js";

export async function listResellers(query: { status?: string; search?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.search) {
    const pattern = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [{ name: pattern }, { email: pattern }, { resellerCode: pattern }];
  }

  const [items, total] = await Promise.all([
    ResellerProfile.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    ResellerProfile.countDocuments(filter),
  ]);

  // How many vendors each reseller sells for
  const counts = await VendorMembership.aggregate([
    { $match: { resellerId: { $in: items.map((r) => r._id) }, status: "approved" } },
    { $group: { _id: "$resellerId", count: { $sum: 1 } } },
  ]);
  const countById = new Map(counts.map((c) => [c._id.toString(), c.count]));

  return {
    items: items.map((r) => ({ ...r, storeCount: countById.get(r._id.toString()) || 0 })),
    meta: { page: query.page, limit: query.limit, total },
  };
}

// Suspended resellers can't use their dashboard, and all their stores show
// "unavailable". Their balances stay theirs.
export async function setResellerStatus(resellerId: string, status: "active" | "suspended") {
  const reseller = await ResellerProfile.findByIdAndUpdate(resellerId, { status }, { returnDocument: "after" });
  if (!reseller) throw notFound("RESELLER_NOT_FOUND", "Reseller not found");
  await invalidateResellerStores(reseller._id);
  return reseller;
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
