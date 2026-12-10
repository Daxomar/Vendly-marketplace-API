// DELIVERY LOCATIONS (admin): where Vendly delivers and for how much. Customers pick one at
// checkout; the price is copied onto the order, so changing it never touches past orders.
// Vendor switches and own prices (VendorDelivery) come next; until then every vendor uses all.
import { DeliveryLocation, VendorDelivery, VendorProfile } from "../../models/index.js";
import { conflict, forbidden, notFound } from "../../utils/AppError.js";

export const listLocations = () => DeliveryLocation.find().sort({ name: 1 }).lean();

export async function createLocation(input: any) {
  try {
    return await DeliveryLocation.create(input);
  } catch (err: any) {
    if (err?.code === 11000) throw conflict("LOCATION_EXISTS", "A location with that name already exists");
    throw err;
  }
}

export async function updateLocation(id: string, input: any) {
  try {
    const location = await DeliveryLocation.findByIdAndUpdate(id, { $set: input }, { returnDocument: "after", runValidators: true });
    if (!location) throw notFound("LOCATION_NOT_FOUND", "Delivery location not found");
    return location;
  } catch (err: any) {
    if (err?.code === 11000) throw conflict("LOCATION_EXISTS", "A location with that name already exists");
    throw err;
  }
}

// ── Vendors' own delivery (Stage 4) ──
// Every vendor uses every active place by default (Vendly's rider, Vendly's price). An admin can
// let a vendor manage delivery: then it can switch places off, and ask for its own price at a
// place. Once an admin approves that price, the vendor delivers there itself and gets the fee.

// GET /vendor/delivery: each active place with this vendor's switch and own-price request
export async function vendorDelivery(vendorId: any) {
  const [vendor, locations, own] = await Promise.all([
    VendorProfile.findById(vendorId).select("canManageDelivery").lean(),
    DeliveryLocation.find({ isActive: true }).sort({ name: 1 }).lean(),
    VendorDelivery.find({ vendorId }).lean(),
  ]);
  const byLocation = new Map(own.map((d: any) => [d.locationId.toString(), d]));
  return {
    canManage: Boolean((vendor as any)?.canManageDelivery),
    places: locations.map((l: any) => {
      const d: any = byLocation.get(l._id.toString());
      return {
        id: l._id, name: l.name, covers: l.covers, vendlyPrice: l.price, isOn: d?.isOn !== false,
        ownPrice: d?.ownPrice ?? null, ownPriceStatus: d?.ownPriceStatus || "none",
        // Who delivers today and at what price
        by: d?.ownPriceStatus === "approved" ? "vendor" : "vendly",
        price: d?.ownPriceStatus === "approved" ? d.ownPrice : l.price,
      };
    }),
  };
}

async function mustManage(vendorId: any) {
  const vendor: any = await VendorProfile.findById(vendorId).select("canManageDelivery").lean();
  if (!vendor?.canManageDelivery) throw forbidden("DELIVERY_LOCKED", "Vendly manages your delivery for now. Ask Vendly to let you change it.");
}

// PATCH /vendor/delivery/:locationId { isOn?, ownPrice? } (ownPrice null = withdraw the request)
export async function updateVendorDelivery(vendorId: any, locationId: string, input: { isOn?: boolean; ownPrice?: number | null }) {
  await mustManage(vendorId);
  if (!(await DeliveryLocation.exists({ _id: locationId, isActive: true }))) throw notFound("LOCATION_NOT_FOUND", "Delivery location not found");
  const set: any = {};
  if (input.isOn !== undefined) set.isOn = input.isOn;
  if (input.ownPrice !== undefined) {
    set.ownPrice = input.ownPrice;
    set.ownPriceStatus = input.ownPrice === null ? "none" : "pending";
    set.decidedAt = null;
  }
  await VendorDelivery.updateOne({ vendorId, locationId }, { $set: set }, { upsert: true });
  return vendorDelivery(vendorId);
}

// GET /admin/delivery-requests: own prices waiting for a decision
export async function priceRequests() {
  const rows = await VendorDelivery.find({ ownPriceStatus: "pending" }).sort({ updatedAt: 1 })
    .populate("vendorId", "businessName").populate("locationId", "name price").lean();
  return rows.map((r: any) => ({
    id: r._id, vendor: { id: r.vendorId?._id, businessName: r.vendorId?.businessName },
    location: { id: r.locationId?._id, name: r.locationId?.name, vendlyPrice: r.locationId?.price },
    ownPrice: r.ownPrice, askedAt: r.updatedAt,
  }));
}

// PATCH /admin/delivery-requests/:id { approve: boolean }
export async function decidePriceRequest(id: string, approve: boolean) {
  const row = await VendorDelivery.findOneAndUpdate(
    { _id: id, ownPriceStatus: "pending" },
    { ownPriceStatus: approve ? "approved" : "rejected", decidedAt: new Date() },
    { returnDocument: "after" }
  );
  if (!row) throw conflict("REQUEST_DECIDED", "This price request was already decided");
  return row;
}

// PATCH /admin/vendors/:vendorId/delivery-access { canManageDelivery }
export async function setDeliveryAccess(vendorId: string, canManageDelivery: boolean) {
  const vendor = await VendorProfile.findByIdAndUpdate(vendorId, { canManageDelivery }, { returnDocument: "after" }).select("businessName canManageDelivery");
  if (!vendor) throw notFound("VENDOR_NOT_FOUND", "Vendor not found");
  return vendor;
}
