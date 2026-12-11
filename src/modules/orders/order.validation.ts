// Input rules for checkout, the order journey, complaints and delivery locations.
// Money is integer pesewas everywhere.
import { z } from "zod";
import { COMPLAINT_REASONS } from "../../models/complaint.model.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
const pesewas = z.number().int().min(0).max(100_000_000);
const deviceId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "Invalid device id");

const items = z.array(z.object({ variantId: objectId, qty: z.number().int().min(1).max(20) })).min(1).max(30);

// ── Customer ──
export const quoteSchema = z.object({ items, locationId: objectId.optional() });
export const checkoutSchema = z.object({
  items,
  locationId: objectId,
  expectedTotal: pesewas, // what the page showed: a different total → PRICE_CHANGED
  deviceId: deviceId.optional(),
  customer: z.object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().regex(/^0\d{9}$|^\+?233\d{9}$/, "A Ghana phone number, e.g. 024 123 4567"),
    address: z.string().trim().min(5).max(200),
    note: z.string().trim().max(200).optional(),
  }),
});
export const orderCodeParamsSchema = z.object({ code: z.string().regex(/^VD-\d{4}-[A-Z0-9]{4}$/i, "Invalid order code") });
export const orderTokenQuerySchema = z.object({ t: z.string().min(10).max(64) });
export const myOrdersSchema = z.object({ deviceId });
export const complaintSchema = z.object({
  reason: z.enum(COMPLAINT_REASONS),
  message: z.string().trim().min(5).max(1000),
});
export const customerComplaintSchema = complaintSchema.extend({ t: z.string().min(10).max(64) });

// ── Staff ──
export const orderIdParamsSchema = z.object({ id: objectId });
export const listOrdersQuerySchema = z.object({
  tab: z.enum(["pending", "processing", "delivered", "closed"]).default("pending"),
  search: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const startSchema = z.object({ pickup: z.string().trim().min(3).max(200) });
export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const payVendorSchema = z.object({
  orderIds: z.array(objectId).min(1).max(50),
  method: z.enum(["momo", "bank", "cash"]),
  reference: z.string().trim().min(3).max(100),
  fee: pesewas.optional(),
  note: z.string().trim().max(300).optional(),
  confirmedByPhone: z.boolean().optional(),
});
export const holdSchema = z.object({ held: z.boolean() });
export const complaintsQuerySchema = z.object({
  status: z.enum(["open", "resolved", "rejected"]).optional(),
  search: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const settleComplaintSchema = z.object({ status: z.enum(["resolved", "rejected"]), resolution: z.string().trim().min(3).max(1000) });

const location = {
  name: z.string().trim().min(2).max(60),
  covers: z.string().trim().max(200).optional(),
  note: z.string().trim().max(200).optional(),
  price: pesewas,
  isActive: z.boolean().optional(),
};
export const createLocationSchema = z.object(location);
export const updateLocationSchema = z.object(location).partial();

// ── Reseller money and her orders ──
export const payoutRequestSchema = z.object({ amount: z.number().int().min(100).max(100_000_000) });
export const resellerOrdersQuerySchema = z.object({
  tab: z.enum(["pending", "processing", "delivered", "closed"]).default("pending"),
  store: objectId.optional(), // a membershipId: one store's orders
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const vendorIdParamsSchema = z.object({ vendorId: objectId });
// Buy for self: no deviceId; the customer is herself (name/phone/address still asked, for the rider)
export const personalCheckoutSchema = checkoutSchema.omit({ deviceId: true });

// ── Admin payouts ──
export const payoutsQuerySchema = z.object({
  status: z.enum(["requested", "sent", "rejected"]).optional(),
  search: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const decidePayoutSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("sent"), reference: z.string().trim().min(3).max(100), transferFee: pesewas.optional() }), // transferFee: what sending it cost Vendly
  z.object({ status: z.literal("rejected"), reason: z.string().trim().min(3).max(300) }),
]);

// ── Vendor delivery ──
export const locationIdParamsSchema = z.object({ locationId: objectId });
export const vendorDeliverySchema = z.object({ isOn: z.boolean().optional(), ownPrice: pesewas.nullable().optional() }).refine((b) => b.isOn !== undefined || b.ownPrice !== undefined, "Send isOn or ownPrice");
export const decidePriceSchema = z.object({ approve: z.boolean() });
export const deliveryAccessSchema = z.object({ canManageDelivery: z.boolean() });

// GET /admin/revenue?month=2026-12 (defaults to this month)
export const revenueQuerySchema = z.object({ month: z.string().regex(/^(\d{4}-(0[1-9]|1[0-2])|all)$/, "Use YYYY-MM or all").optional() });

// POST /admin/orders/:id/vendor-paid-back: the vendor returned what it got for a refunded order
export const paidBackSchema = z.object({ reference: z.string().trim().min(3).max(100) });

// People stats params
export const resellerIdParamsSchema = z.object({ resellerId: z.string().regex(/^[a-f0-9]{24}$/i, "Not a valid id") });
