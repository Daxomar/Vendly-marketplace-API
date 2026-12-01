// Memberships: a reseller joining a vendor. Each membership is also one of
// the reseller's stores (vendly.com/s/{resellerCode}/{storeSlug}).
// Resellers are auto-approved for now.
import { VendorMembership, VendorProfile, Product, Category } from "../../models/index.js";
import { notFound, forbidden, conflict } from "../../utils/AppError.js";
import { uniqueSlug, slugify } from "../../utils/slug.js";
import { storeUrl, joinUrl } from "../../utils/links.js";
import { invalidateStore } from "../store/storeCache.js";

// What resellers may see about a vendor (never prices or payout details)
const vendorSummaryFields = "businessName slug vendorCode description logoUrl categoryIds";

// Active product counts for a list of vendors: { vendorId → count }
async function productCounts(vendorIds: any[]) {
  const rows = await Product.aggregate([
    { $match: { vendorId: { $in: vendorIds }, status: "active" } },
    { $group: { _id: "$vendorId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id.toString(), r.count]));
}

function vendorSummary(vendor: any, productCount: number) {
  return {
    id: vendor._id,
    businessName: vendor.businessName,
    slug: vendor.slug,
    description: vendor.description,
    logoUrl: vendor.logoUrl,
    categories: vendor.categoryIds, // populated: [{ name, slug }]
    productCount,
    joinCode: vendor.vendorCode,
    joinUrl: vendor.vendorCode ? joinUrl(vendor.vendorCode) : null,
  };
}

function storeView(membership: any, reseller: any, vendor: any, productCount: number) {
  return {
    membershipId: membership._id,
    storeSlug: membership.storeSlug,
    storeTitle: membership.storeTitle,
    storeUrl: storeUrl(reseller.resellerCode, membership.storeSlug),
    status: membership.status,
    joinedVia: membership.joinedVia,
    joinedAt: membership.joinedAt,
    vendor: vendor ? vendorSummary(vendor, productCount) : null,
  };
}

// Default store name from the vendor's main category:
// Phones & Accessories (storeLabel "Gadgets") → slug "gadgets", title "Ama's Gadgets"
async function defaultStoreNames(reseller: any, vendor: any) {
  const category = vendor.categoryIds?.length ? await Category.findById(vendor.categoryIds[0]) : null;
  const label = category?.storeLabel || category?.name?.split(/[\s&,]+/)[0] || "Store";
  const firstName = (reseller.name || "My").trim().split(/\s+/)[0];

  const storeSlug = await uniqueSlug(label, async (slug) =>
    Boolean(await VendorMembership.exists({ resellerId: reseller._id, storeSlug: slug }))
  );
  return { storeSlug, storeTitle: `${firstName}'s ${label}` };
}

// ── Reseller actions ───────────────────────────────────────

// Join by code (from a join link) or by vendor id (from the directory).
// Joining twice is harmless: it returns the existing store.
export async function joinVendor(reseller: any, input: { vendorCode?: string; vendorId?: string }) {
  const vendor = await VendorProfile.findOne(
    input.vendorCode ? { vendorCode: input.vendorCode.toUpperCase() } : { _id: input.vendorId }
  ).populate("categoryIds", "name slug");
  if (!vendor || vendor.status !== "approved") {
    throw notFound("VENDOR_NOT_FOUND", "That vendor doesn't exist or isn't accepting resellers");
  }

  let membership = await VendorMembership.findOne({ resellerId: reseller._id, vendorId: vendor._id });
  let alreadyMember = false;

  if (membership?.status === "blocked") {
    throw forbidden("MEMBERSHIP_BLOCKED", "You can't sell for this vendor. Contact Vendly support.");
  }

  if (membership?.status === "approved") {
    alreadyMember = true;
  } else if (membership) {
    // Rejoining after leaving: same store link as before
    membership.status = "approved";
    membership.joinedAt = new Date();
    await membership.save();
  } else {
    const names = await defaultStoreNames(reseller, vendor);
    membership = await VendorMembership.create({
      resellerId: reseller._id,
      vendorId: vendor._id,
      status: "approved",
      joinedVia: input.vendorCode ? "code" : "directory",
      ...names,
    });
  }

  const counts = await productCounts([vendor._id]);
  return { alreadyMember, store: storeView(membership, reseller, vendor, counts.get(vendor._id.toString()) || 0) };
}

// The reseller's stores (approved memberships), newest first
export async function listMyStores(reseller: any) {
  const memberships = await VendorMembership.find({ resellerId: reseller._id, status: "approved" }).sort({ joinedAt: -1, _id: -1 });
  const vendors = await VendorProfile.find({ _id: { $in: memberships.map((m) => m.vendorId) } })
    .select(vendorSummaryFields + " status")
    .populate("categoryIds", "name slug");
  const vendorById = new Map(vendors.map((v) => [v._id.toString(), v]));
  const counts = await productCounts(vendors.map((v) => v._id));

  return memberships.map((m) => {
    const vendor = vendorById.get(m.vendorId.toString());
    const view = storeView(m, reseller, vendor, counts.get(m.vendorId.toString()) || 0);
    // A suspended vendor's store stays listed but shows as paused
    return { ...view, isOpen: vendor?.status === "approved" };
  });
}

// Every approved vendor, each marked joined or not (the dashboard's Vendors tab)
export async function listVendorsForReseller(reseller: any, query: { search?: string; category?: string }) {
  const vendors = await findDirectoryVendors(query);
  const memberships = await VendorMembership.find({ resellerId: reseller._id, vendorId: { $in: vendors.map((v) => v._id) } });
  const membershipByVendor = new Map(memberships.map((m) => [m.vendorId.toString(), m]));
  const counts = await productCounts(vendors.map((v) => v._id));

  return vendors.map((v) => {
    const m = membershipByVendor.get(v._id.toString());
    const joined = m?.status === "approved";
    return {
      ...vendorSummary(v, counts.get(v._id.toString()) || 0),
      joined,
      store: joined ? { membershipId: m._id, storeSlug: m.storeSlug, storeTitle: m.storeTitle, storeUrl: storeUrl(reseller.resellerCode, m.storeSlug) } : null,
      canJoin: m?.status !== "blocked",
    };
  });
}

async function findOwnMembership(reseller: any, membershipId: string) {
  const membership = await VendorMembership.findOne({ _id: membershipId, resellerId: reseller._id });
  if (!membership) throw notFound("STORE_NOT_FOUND", "Store not found");
  return membership;
}

// Rename a store's link and/or title
export async function updateStore(reseller: any, membershipId: string, input: { storeSlug?: string; storeTitle?: string }) {
  const membership = await findOwnMembership(reseller, membershipId);
  if (membership.status !== "approved") throw forbidden("STORE_NOT_ACTIVE", "Rejoin this vendor before editing its store");

  const oldSlug = membership.storeSlug;
  if (input.storeSlug && input.storeSlug !== oldSlug) {
    const slug = slugify(input.storeSlug);
    const taken = await VendorMembership.exists({ resellerId: reseller._id, storeSlug: slug, _id: { $ne: membership._id } });
    if (taken) throw conflict("STORE_SLUG_TAKEN", `You already have a store at /${slug}`);
    membership.storeSlug = slug;
  }
  if (input.storeTitle) membership.storeTitle = input.storeTitle;
  await membership.save();

  await invalidateStore(reseller.resellerCode, oldSlug);
  return { membershipId: membership._id, storeSlug: membership.storeSlug, storeTitle: membership.storeTitle, storeUrl: storeUrl(reseller.resellerCode, membership.storeSlug) };
}

// Leaving keeps the record (past orders still point to it); rejoining restores the same link
export async function leaveVendor(reseller: any, membershipId: string) {
  const membership = await findOwnMembership(reseller, membershipId);
  if (membership.status === "approved") {
    membership.status = "left";
    await membership.save();
    await invalidateStore(reseller.resellerCode, membership.storeSlug);
  }
  return { membershipId: membership._id, status: membership.status };
}

// ── Vendor side ────────────────────────────────────────────

// Who sells this vendor's products
export async function listVendorResellers(vendorId: any) {
  const memberships = await VendorMembership.find({ vendorId, status: "approved" })
    .sort({ joinedAt: -1, _id: -1 })
    .populate("resellerId", "name resellerCode status");
  return memberships
    .filter((m: any) => m.resellerId)
    .map((m: any) => ({
      resellerId: m.resellerId._id,
      resellerName: m.resellerId.name,
      resellerCode: m.resellerId.resellerCode,
      resellerStatus: m.resellerId.status,
      storeTitle: m.storeTitle,
      storeSlug: m.storeSlug,
      storeUrl: storeUrl(m.resellerId.resellerCode, m.storeSlug),
      joinedVia: m.joinedVia,
      joinedAt: m.joinedAt,
    }));
}

// One reseller, as this vendor sees them: who they are and their store for
// this vendor. No email, phone or balances: those stay between Vendly and
// the reseller. (Sales for this vendor join this in Stage 4.)
export async function getVendorReseller(vendorId: any, resellerId: string) {
  const membership: any = await VendorMembership.findOne({ vendorId, resellerId })
    .populate("resellerId", "name resellerCode status createdAt")
    .lean();
  if (!membership?.resellerId) throw notFound("RESELLER_NOT_FOUND", "This reseller doesn't sell for you");

  const reseller = membership.resellerId;
  return {
    reseller: {
      id: reseller._id,
      name: reseller.name,
      resellerCode: reseller.resellerCode,
      status: reseller.status,
      memberSince: reseller.createdAt,
    },
    store: {
      membershipId: membership._id,
      storeTitle: membership.storeTitle,
      storeSlug: membership.storeSlug,
      storeUrl: storeUrl(reseller.resellerCode, membership.storeSlug),
      status: membership.status,
      joinedVia: membership.joinedVia,
      joinedAt: membership.joinedAt,
    },
  };
}

// ── Shared with the public directory ───────────────────────

export async function findDirectoryVendors(query: { search?: string; category?: string }) {
  const filter: Record<string, unknown> = { status: "approved" };
  if (query.search) filter.businessName = { $regex: escapeRegex(query.search), $options: "i" };
  if (query.category) {
    const category = await Category.findOne({ slug: query.category });
    if (!category) return [];
    filter.categoryIds = category._id;
  }
  return VendorProfile.find(filter).select(vendorSummaryFields).populate("categoryIds", "name slug").sort({ businessName: 1 });
}

export { productCounts, vendorSummary };

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
