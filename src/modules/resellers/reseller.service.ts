// Admin side of resellers: list them, suspend or reactivate.
// (The reseller's own side, like editing their profile, is in modules/profiles.)
import { resellerMoney } from "../payouts/money.service.js";
import { ResellerProfile, VendorMembership } from "../../models/index.js";
import { notFound } from "../../utils/AppError.js";
import { storeUrl } from "../../utils/links.js";
import { invalidateResellerStores } from "../store/storeCache.js";
import { findUserById } from "../admins/admin.service.js";

export async function listResellers(query: { status?: string; search?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.search) {
    const pattern = { $regex: escapeRegex(query.search), $options: "i" };
    const id = query.search.trim();
    filter.$or = [{ name: pattern }, { email: pattern }, { resellerCode: pattern }, ...(/^[a-f0-9]{24}$/i.test(id) ? [{ _id: id }] : [])];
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

// One reseller in full, for the admin's reseller page: profile, login
// account, money totals and every store (including ones they left).
// Sales, orders and payouts join this in Stage 4.
export async function getResellerForAdmin(resellerId: string) {
  const reseller: any = await ResellerProfile.findById(resellerId).lean();
  if (!reseller) throw notFound("RESELLER_NOT_FOUND", "Reseller not found");

  const [user, memberships] = await Promise.all([
    findUserById(reseller.userId),
    VendorMembership.find({ resellerId: reseller._id })
      .sort({ joinedAt: -1, _id: -1 })
      .populate("vendorId", "businessName slug status")
      .lean(),
  ]);

  return {
    reseller: {
      id: reseller._id,
      name: reseller.name,
      email: reseller.email,
      phoneNumber: reseller.phoneNumber || null,
      resellerCode: reseller.resellerCode,
      status: reseller.status,
      balances: await liveBalances(reseller._id),
      totalSales: reseller.totalSales,
      payoutDetails: reseller.payoutDetails,
      createdAt: reseller.createdAt,
    },
    account: {
      emailVerified: Boolean(user?.emailVerified),
      banned: Boolean(user?.banned),
    },
    stores: memberships.map((m: any) => ({
      membershipId: m._id,
      storeTitle: m.storeTitle,
      storeSlug: m.storeSlug,
      storeUrl: storeUrl(reseller.resellerCode, m.storeSlug),
      status: m.status,
      joinedVia: m.joinedVia,
      joinedAt: m.joinedAt,
      vendor: m.vendorId ? { id: m.vendorId._id, businessName: m.vendorId.businessName, slug: m.vendorId.slug, status: m.vendorId.status } : null,
    })),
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

// The admin's view of her money, worked out live from orders (same as her Money page)
async function liveBalances(resellerId: any) {
  const m = await resellerMoney(resellerId);
  return { pending: m.onTheWay, available: m.available, paidOut: m.paidOut, requested: m.requested };
}
