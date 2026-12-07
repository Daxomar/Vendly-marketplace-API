// Memberships: a reseller joining a vendor. Each membership is also one of
// the reseller's stores (vendly.com/s/{resellerCode}/{storeSlug}).
// Resellers are auto-approved for now.
import { VendorMembership, VendorProfile, Product, Variant, Category } from "../../models/index.js";
import { notFound, forbidden, conflict } from "../../utils/AppError.js";
import { uniqueSlug, slugify } from "../../utils/slug.js";
import { storeUrl, joinUrl } from "../../utils/links.js";
import { invalidateStore } from "../store/storeCache.js";
import { getSettings } from "../settings/settings.service.js";

// What resellers may see about a vendor (never prices or payout details)
const vendorSummaryFields = "businessName slug vendorCode description logoUrl categoryIds pickupLocation.city createdAt";

// Active product counts for a list of vendors: { vendorId → count }
// Active products per vendor; with a category, only the products in it (or its sub-categories)
async function productCounts(vendorIds: any[], categoryId?: any) {
  const match: any = { vendorId: { $in: vendorIds }, status: "active" };
  if (categoryId) {
    const children = await Category.find({ parentId: categoryId }).distinct("_id");
    match.categoryId = { $in: [categoryId, ...children] };
  }
  const rows = await Product.aggregate([
    { $match: match },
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

// The admin can make resellers wait N days before rejoining a vendor they left
// (Settings → Marketplace rules), so nobody hops in and out.
async function checkRejoinWait(membership: any, vendor: any) {
  const { rejoinWait } = await getSettings();
  if (!rejoinWait.enabled || membership.status !== "left" || !membership.leftAt) return;
  const availableAt = new Date(membership.leftAt.getTime() + rejoinWait.days * 24 * 60 * 60 * 1000);
  if (availableAt > new Date()) {
    const when = availableAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Accra" });
    throw conflict("REJOIN_TOO_SOON", `You left ${vendor.businessName} recently. You can join again from ${when}.`, {
      availableAt: availableAt.toISOString(),
    });
  }
}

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
    // Rejoining after leaving: same store link as before, unless the admin's
    // rejoin wait is on and she left too recently
    await checkRejoinWait(membership, vendor);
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
    // A suspended vendor's store stays listed, shown as closed (red dot in the menu)
    return { ...view, isOpen: vendor?.status === "approved", storeStatus: storeStatus(vendor) };
  });
}

// Whether customers can buy from a store right now. "paused" is for later, when vendors
// can pause their own shop (holiday mode); today a store is open or its vendor is suspended.
function storeStatus(vendor: any): "open" | "suspended" {
  return vendor?.status === "approved" ? "open" : "suspended";
}

// The "Join a vendor" page: vendors 10 at a page, with what a reseller needs to decide
// (product count, base price range, 4 sample products). Never vendorPrice.
// Order: tab "all" → vendors she hasn't joined first, then newest vendors.
//        tab "joined" → her best sellers first once orders exist (Stage 4);
//        until then, the ones she joined most recently.
export async function listVendorsForReseller(
  reseller: any,
  query: { search?: string; category?: string; tab: "all" | "joined"; page: number; limit: number }
) {
  const memberships = await VendorMembership.find({ resellerId: reseller._id, status: { $in: ["approved", "blocked"] } });
  const membershipByVendor = new Map(memberships.map((m) => [m.vendorId.toString(), m]));
  const joinedIds = memberships.filter((m) => m.status === "approved").map((m) => m.vendorId);

  // Joined vendors stay listed even if suspended (she should see that); otherwise approved only
  const filter: Record<string, unknown> =
    query.tab === "joined" ? { _id: { $in: joinedIds }, status: { $in: ["approved", "suspended"] } } : { status: "approved" };
  if (query.search) filter.businessName = { $regex: escapeRegex(query.search), $options: "i" };
  let category: any = null;
  if (query.category) {
    category = await Category.findOne({ slug: query.category });
    filter.categoryIds = category ? category._id : { $in: [] }; // unknown category → no vendors
  }

  const vendors = await VendorProfile.find(filter).select(vendorSummaryFields + " status").populate("categoryIds", "name slug").lean();
  const isJoined = (v: any) => membershipByVendor.get(v._id.toString())?.status === "approved";
  if (query.tab === "joined") {
    // TODO Stage 4: sort by her sales with this vendor, then by joinedAt
    const joinedAt = (v: any) => membershipByVendor.get(v._id.toString())?.joinedAt?.getTime() || 0;
    vendors.sort((a, b) => joinedAt(b) - joinedAt(a));
  } else {
    vendors.sort((a: any, b: any) => Number(isJoined(a)) - Number(isJoined(b)) || b.createdAt - a.createdAt);
  }

  const total = vendors.length;
  const pageVendors = vendors.slice((query.page - 1) * query.limit, query.page * query.limit);
  const extras = await vendorExtras(pageVendors.map((v) => v._id));
  // In a category tab: how many of each vendor's products are in it ("TechHub · 5 in Bags"),
  // since one vendor can sell several kinds of things
  const inCategory = category ? await productCounts(pageVendors.map((v) => v._id), category._id) : null;

  const items = pageVendors.map((v: any) => {
    const m = membershipByVendor.get(v._id.toString());
    const joined = m?.status === "approved";
    const extra = extras.get(v._id.toString());
    return {
      ...vendorSummary(v, extra?.productCount || 0),
      shipsFrom: v.pickupLocation?.city || "",
      priceRange: extra?.priceRange || null,
      inCategory: inCategory
        ? { name: category.name, slug: category.slug, count: inCategory.get(v._id.toString()) || 0 }
        : null,
      sampleProducts: extra?.sampleProducts || [],
      joined,
      canJoin: m?.status !== "blocked" && v.status === "approved",
      store: joined
        ? {
            membershipId: m._id,
            storeSlug: m.storeSlug,
            storeTitle: m.storeTitle,
            storeUrl: storeUrl(reseller.resellerCode, m.storeSlug),
            storeStatus: storeStatus(v),
          }
        : null,
    };
  });

  return { items, meta: { page: query.page, limit: query.limit, total, counts: await vendorCounts(joinedIds) } };
}

// For the page's cards and tabs: all approved vendors, the ones she joined, and per category
async function vendorCounts(joinedIds: any[]) {
  const [all, joined, perCategory] = await Promise.all([
    VendorProfile.countDocuments({ status: "approved" }),
    VendorProfile.countDocuments({ _id: { $in: joinedIds }, status: { $in: ["approved", "suspended"] } }),
    VendorProfile.aggregate([
      { $match: { status: "approved" } },
      { $unwind: "$categoryIds" },
      { $group: { _id: "$categoryIds", count: { $sum: 1 } } },
    ]),
  ]);
  const categories = await Category.find({ _id: { $in: perCategory.map((c) => c._id) } }).select("name slug sortOrder").lean();
  const countById = new Map(perCategory.map((c) => [c._id.toString(), c.count]));
  return {
    all,
    joined,
    // Biggest first, so the laptop shows the busiest categories and tucks the rest under "More"
    categories: categories
      .map((c: any) => ({ slug: c.slug, name: c.name, count: countById.get(c._id.toString()) || 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

// Per vendor: active product count, base price range and 4 newest products (photo + "from" base price)
async function vendorExtras(vendorIds: any[]) {
  const products = await Product.find({ vendorId: { $in: vendorIds }, status: "active" })
    .select("vendorId title slug images createdAt")
    .sort({ createdAt: -1 })
    .lean();
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, isActive: true })
    .select("productId basePrice")
    .lean();

  const fromPrice = new Map<string, number>(); // productId → lowest base price
  for (const v of variants) {
    const key = v.productId.toString();
    fromPrice.set(key, Math.min(fromPrice.get(key) ?? Infinity, v.basePrice));
  }

  const result = new Map<string, any>();
  for (const p of products) {
    const key = p.vendorId.toString();
    const entry = result.get(key) || { productCount: 0, priceRange: null, sampleProducts: [] };
    entry.productCount += 1;
    const price = fromPrice.get(p._id.toString());
    if (price !== undefined) {
      entry.priceRange = entry.priceRange
        ? { min: Math.min(entry.priceRange.min, price), max: Math.max(entry.priceRange.max, price) }
        : { min: price, max: price };
    }
    if (entry.sampleProducts.length < 4) {
      entry.sampleProducts.push({ title: p.title, slug: p.slug, imageUrl: p.images?.[0]?.url || "", basePrice: price ?? null });
    }
    result.set(key, entry);
  }

  // The range's top should be the most expensive variant, not just each product's cheapest
  const maxByVendor = await Variant.aggregate([
    { $match: { productId: { $in: products.map((p) => p._id) }, isActive: true } },
    { $group: { _id: "$vendorId", max: { $max: "$basePrice" } } },
  ]);
  for (const row of maxByVendor) {
    const entry = result.get(row._id.toString());
    if (entry?.priceRange) entry.priceRange.max = Math.max(entry.priceRange.max, row.max);
  }
  return result;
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
    membership.leftAt = new Date();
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
