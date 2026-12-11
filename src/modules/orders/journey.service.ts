// THE ORDER JOURNEY after payment. Two fields (see order.model.ts):
//   deliveryStatus waiting: step new → asked (vendor asks to be paid) → vendor_paid (admin paid)
//   → sent → delivered → final after holdHours (the reseller's commission is earned)
//   paymentStatus success → refunded: by the admin until finalAt, or when the vendor can't fulfil
//   (deliveryStatus cancelled). Refunded after the vendor was paid → vendorRefund.owed.
// Every move is one conditional update: it only happens from the right state, so a double click
// or two admins at once can't move an order twice.
import mongoose from "mongoose";
import crypto from "node:crypto";
import { Order, Variant, VendorProfile } from "../../models/index.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";
import { getSettings } from "../settings/settings.service.js";
import { TAB_FILTER as TABS, orderStatus } from "../../utils/orderStatus.js";

// Paid, not sent yet: where the vendor-payment steps happen
const WAITING: any = { paymentStatus: "success", deliveryStatus: "waiting" };

// What the customer gets back when an order is refunded or cancelled: everything except the
// service fee, which covered the payment provider and is never returned (David, 10 Dec 2026).
// If Vendly had already paid the vendor, the vendor owes that back (and takes its product back).
const REFUND = {
  paymentStatus: "refunded",
  refundAmount: { $subtract: ["$total", "$serviceFee"] },
  "vendorRefund.owed": { $cond: [{ $ifNull: ["$vendorPayment.paidAt", false] }, "$toVendor", 0] },
};

async function move(filter: object, update: object | object[], notAllowed: string) {
  const order = await Order.findOneAndUpdate(filter, update, { returnDocument: "after" });
  if (!order) throw conflict("ORDER_STEP_NOT_ALLOWED", notAllowed);
  const plain: any = order.toObject();
  return { ...plain, status: orderStatus(plain) }; // the one-word status for screens
}

// ── Lists ──
// Aggregations don't turn id strings into ObjectIds the way find() does, so do it here
const asIds = (scope: any) =>
  Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, /Id$/.test(k) ? new mongoose.Types.ObjectId(String(v)) : v]));

// Admin: every order. Vendor: their own (scope = { vendorId }). Reseller: hers (scope = { resellerId }).
export async function listOrders(scope: object, query: { tab: string; search?: string; page: number; limit: number }) {
  const filter: any = { ...scope, ...(TABS[query.tab] || TABS.pending) };
  // Search by order code (part of it is enough), the customer's phone, or the order's id
  if (query.search) {
    const q = query.search.trim();
    filter.$or = [
      { code: { $regex: q.toUpperCase().replace(/[^A-Z0-9-]/g, "") } },
      { "customer.phone": q.replace(/\s/g, "") },
      ...(/^[a-f0-9]{24}$/i.test(q) ? [{ _id: q }] : []),
    ];
  }
  const [items, total, tabTotals] = await Promise.all([
    Order.find(filter).sort({ paidAt: -1, createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate("vendorId", "businessName").lean(),
    Order.countDocuments(filter),
    // Exact per-tab totals over ALL of this viewer's orders (not just this page, and not the search):
    // how many, what customers paid, and the vendors' share. The tabs and summary cards use these.
    Promise.all(Object.entries(TABS).map(async ([tab, f]) => {
      const [r] = await Order.aggregate([
        { $match: { ...asIds(scope), ...f } },
        { $group: { _id: null, count: { $sum: 1 }, paid: { $sum: "$total" }, toVendor: { $sum: "$toVendor" } } },
      ]);
      return [tab, { count: r?.count || 0, paid: r?.paid || 0, toVendor: r?.toVendor || 0 }];
    })),
  ]);
  const totals = Object.fromEntries(tabTotals);
  const counts = Object.fromEntries(Object.entries(totals).map(([tab, t]: any) => [tab, t.count]));
  return {
    items: items.map((o: any) => ({ ...o, status: orderStatus(o) })),
    meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit), counts, totals },
  };
}

export async function getOrder(scope: object, id: string) {
  const order = await Order.findOne({ ...scope, _id: id }).populate("vendorId", "businessName contact payoutDetails").lean();
  if (!order) throw notFound("ORDER_NOT_FOUND", "Order not found");
  return { ...order, status: orderStatus(order) };
}

// ── Vendor ──
export const startJourney = (vendorId: any, id: string, pickup: string) =>
  move({ _id: id, vendorId, ...WAITING, step: "new" }, { step: "asked", askedAt: new Date(), pickup }, "This order has already been started");

export async function cantFulfil(vendorId: any, id: string, reason: string) {
  return move(
    { _id: id, vendorId, ...WAITING, step: { $in: ["new", "asked"] } },
    [{ $set: { deliveryStatus: "cancelled", refundedAt: new Date(), closedAt: new Date(), closeReason: `Vendor couldn't fulfil: ${reason}. Refund the customer.`, ...REFUND } }],
    "Only orders Vendly hasn't paid you for yet can be cancelled"
  );
}

// ── Admin: pay the vendor (one order or several from the same vendor, one transfer) ──
export async function payVendor(adminId: string, input: { orderIds: string[]; method: string; reference: string; fee?: number; note?: string; confirmedByPhone?: boolean }) {
  const settings = await getSettings();
  if (settings.payouts.confirmByPhone && !input.confirmedByPhone) throw badRequest("CONFIRM_BY_PHONE", "Call the vendor and confirm the stock first");
  const orders = await Order.find({ _id: { $in: input.orderIds }, ...WAITING, step: { $in: ["new", "asked"] } }).lean();
  if (orders.length !== input.orderIds.length) throw conflict("ORDER_STEP_NOT_ALLOWED", "Some of these orders were already paid or closed");
  if (new Set(orders.map((o) => o.vendorId.toString())).size > 1) throw badRequest("ONE_VENDOR_PER_BATCH", "Pay one vendor at a time");
  const batch = orders.length > 1 ? crypto.randomBytes(4).toString("hex") : null;
  const feeEach = Math.round((input.fee || 0) / orders.length);
  await Order.updateMany(
    { _id: { $in: input.orderIds }, ...WAITING, step: { $in: ["new", "asked"] } },
    { step: "vendor_paid", vendorPayment: { method: input.method, reference: input.reference, fee: feeEach, note: input.note || "", paidAt: new Date(), paidBy: adminId, batch } }
  );
  return { paid: orders.length, total: orders.reduce((t, o) => t + o.toVendor, 0) };
}

// The admin sends a payment request back to the vendor (e.g. stock wasn't there on the call)
export const rejectRequest = (id: string, reason: string) =>
  move({ _id: id, ...WAITING, step: "asked" }, { step: "new", askedAt: null, "vendorPayment.note": `Request rejected: ${reason}` }, "Only open payment requests can be rejected");

// ── Both: sent out, delivered ──
// A vendor may only move its own orders, and only mark delivered when it delivers itself.
export const markSent = (scope: object, id: string) =>
  move({ ...scope, _id: id, ...WAITING, step: "vendor_paid" }, { deliveryStatus: "sent", sentAt: new Date() }, "Only orders the vendor has been paid for can be sent out");

export async function markDelivered(scope: object, id: string, byVendor = false) {
  const { holdHours } = await getSettings();
  const now = new Date();
  return move(
    { ...scope, _id: id, paymentStatus: "success", deliveryStatus: "sent", ...(byVendor ? { "delivery.by": "vendor" } : {}) },
    { deliveryStatus: "delivered", deliveredAt: now, finalAt: new Date(now.getTime() + holdHours * 3600_000) },
    byVendor ? "Only orders you deliver yourself can be marked delivered by you" : "Only orders that were sent out can be delivered"
  );
}

// ── Admin: refund (money goes back from the provider's dashboard for now) ──
// Allowed while the parcel is waiting, or after delivery until finalAt (delivered + holdHours).
// Not while it's out with a rider: wait for delivery, then refund. The customer gets the total
// minus the service fee. Items go back on the shelf only if they never left.
export async function refund(id: string, reason: string) {
  const now = new Date();
  const order = await move(
    { _id: id, paymentStatus: "success", $or: [{ deliveryStatus: "waiting" }, { deliveryStatus: "delivered", finalAt: { $gt: now } }] },
    [{ $set: { refundedAt: now, closedAt: now, closeReason: reason, ...REFUND } }],
    "Only paid orders that are waiting, or delivered less than 24 hours ago, can be refunded"
  );
  if (order.deliveryStatus === "waiting") {
    for (const l of order.lines) await Variant.updateOne({ _id: l.variantId }, { $inc: { stock: l.qty } }); // back on the shelf
  }
  return order;
}

// The vendor paid back what it got for a refunded order (and took its product back)
export const vendorPaidBack = (id: string, reference: string) =>
  move(
    { _id: id, paymentStatus: "refunded", "vendorRefund.owed": { $gt: 0 }, "vendorRefund.paidBackAt": null },
    { "vendorRefund.paidBackAt": new Date(), "vendorRefund.reference": reference },
    "Only refunded orders where the vendor still owes Vendly can be marked paid back"
  );

// Refunded orders whose vendor still owes Vendly (admin → Vendor payments)
export const vendorOwes = () =>
  Order.find({ paymentStatus: "refunded", "vendorRefund.owed": { $gt: 0 }, "vendorRefund.paidBackAt": null })
    .sort({ refundedAt: 1 }).populate("vendorId", "businessName contact").lean();

// Admin holds (or releases) the reseller's profit while a complaint is looked at
export const holdProfit = (id: string, held: boolean) =>
  move({ _id: id, paymentStatus: "success", deliveryStatus: "delivered" }, { profitHeld: held }, "Only delivered orders have a profit to hold");

// ── What each side may see ──
// Vendors never see the customer, unless they deliver it themselves AND Vendly has paid them:
// then first name, last initial, masked phone and the address. Admins acting as them see it all.
export function vendorView(o: any, actingAdmin = false) {
  const canSee = actingAdmin || (o.delivery.by === "vendor" && (o.step === "vendor_paid" || ["sent", "delivered"].includes(o.deliveryStatus)));
  const names = o.customer.name.trim().split(/\s+/);
  return {
    id: o._id, code: o.code, status: orderStatus(o), paymentStatus: o.paymentStatus, deliveryStatus: o.deliveryStatus, step: o.step, storeTitle: o.storeTitle, personal: o.personal,
    lines: o.lines.map((l: any) => ({ title: l.title, label: l.label, image: l.image, qty: l.qty, vendorPrice: l.vendorPrice })),
    delivery: { name: o.delivery.name, by: o.delivery.by, fee: o.delivery.by === "vendor" ? o.delivery.fee : undefined },
    toVendor: o.toVendor, pickup: o.pickup,
    customer: !canSee ? null : actingAdmin ? o.customer : {
      name: names.length > 1 ? `${names[0]} ${names.at(-1)[0]}.` : names[0],
      phone: o.customer.phone.replace(/\d(?=\d{4})/g, "•"), address: o.customer.address, note: o.customer.note,
    },
    vendorPayment: o.step === "vendor_paid" || o.vendorPayment?.paidAt ? { method: o.vendorPayment.method, reference: o.vendorPayment.reference, paidAt: o.vendorPayment.paidAt } : null,
    paidAt: o.paidAt, askedAt: o.askedAt, sentAt: o.sentAt, deliveredAt: o.deliveredAt, finalAt: o.finalAt, closeReason: o.closeReason, createdAt: o.createdAt,
    vendorRefund: o.vendorRefund?.owed ? o.vendorRefund : undefined, // what it owes Vendly back for a refund
  };
}

// The vendor's payment history and what's still owed
export async function vendorPayments(vendorId: any) {
  const orders = await Order.find({ vendorId, $or: [{ step: { $in: ["asked", "vendor_paid"] } }, { "vendorPayment.paidAt": { $ne: null } }, { deliveryStatus: "cancelled" }] })
    .sort({ askedAt: -1, createdAt: -1 }).limit(100).lean();
  const paid = orders.filter((o) => o.vendorPayment?.paidAt);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const vendor = await VendorProfile.findById(vendorId).select("payoutDetails").lean();
  return {
    waiting: orders.filter((o) => o.step === "asked").reduce((t, o) => t + o.toVendor, 0),
    paidThisMonth: paid.filter((o) => o.vendorPayment.paidAt >= monthStart).reduce((t, o) => t + o.toVendor, 0),
    paidAllTime: paid.reduce((t, o) => t + o.toVendor, 0),
    // Refunded after Vendly paid it: pay this back and collect the product
    owesVendly: (await Order.aggregate([
      { $match: { vendorId: (orders[0] as any)?.vendorId ?? vendorId, paymentStatus: "refunded", "vendorRefund.paidBackAt": null } },
      { $group: { _id: null, owed: { $sum: "$vendorRefund.owed" } } },
    ]))[0]?.owed || 0,
    payoutDetails: (vendor as any)?.payoutDetails || null,
    history: orders.map((o) => ({ id: o._id, code: o.code, title: o.lines[0].title, image: o.lines[0].image, amount: o.toVendor, askedAt: o.askedAt, status: o.deliveryStatus === "cancelled" ? "cancelled" : o.vendorPayment?.paidAt ? "paid" : "waiting", paidAt: o.vendorPayment?.paidAt, reference: o.vendorPayment?.reference || "" })),
  };
}

// Admin → Vendor payments: open requests (asked), oldest first, with how to pay each vendor
export async function paymentRequests() {
  return Order.find({ ...WAITING, step: { $in: ["new", "asked"] } })
    .sort({ askedAt: 1, paidAt: 1 }).populate("vendorId", "businessName contact payoutDetails").lean();
}
