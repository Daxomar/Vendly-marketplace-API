// The public vendor directory (landing page): which vendors resellers can
// sell for. Shows vendors and sample product photos, never prices: base
// prices are for resellers, not the public.
import { VendorProfile, Product } from "../../models/index.js";
import { notFound } from "../../utils/AppError.js";
import { findDirectoryVendors, productCounts, vendorSummary } from "../memberships/membership.service.js";

export async function listDirectory(query: { search?: string; category?: string }) {
  const vendors = await findDirectoryVendors(query);
  const counts = await productCounts(vendors.map((v) => v._id));
  return vendors.map((v) => vendorSummary(v, counts.get(v._id.toString()) || 0));
}

export async function getDirectoryVendor(slug: string) {
  const vendor = await VendorProfile.findOne({ slug: slug.toLowerCase(), status: "approved" })
    .select("businessName slug vendorCode description logoUrl categoryIds")
    .populate("categoryIds", "name slug");
  if (!vendor) throw notFound("VENDOR_NOT_FOUND", "Vendor not found");

  const [counts, samples] = await Promise.all([
    productCounts([vendor._id]),
    Product.find({ vendorId: vendor._id, status: "active" }).sort({ isFeatured: -1, createdAt: -1 }).limit(8).select("title images").lean(),
  ]);

  return {
    ...vendorSummary(vendor, counts.get(vendor._id.toString()) || 0),
    sampleProducts: samples.map((p) => ({ title: p.title, image: p.images?.[0]?.url || null })),
  };
}
