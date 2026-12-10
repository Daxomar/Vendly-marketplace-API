// CHECKOUT: from a cart of { variantId, qty } to a paid order.
//
//   quote     → prices the cart fresh (same rules as the store) and lists delivery choices
//   checkout  → in ONE MongoDB transaction: price again, reserve stock, create the order with a
//               price snapshot per line. Then start the payment with the active provider.
//   confirm   → the provider says it's paid (webhook or the customer's return): check the amount,
//               move reserved stock out of stock. Safe to run twice.
//   sweep     → every minute: orders unpaid after STOCK_RESERVATION_MINUTES are re-checked with the
//               provider, then expired and their stock released.
// Customers never see vendor names, vendorPrice, basePrice or reseller profit (see customerView).
import { orderStatus } from "../../utils/orderStatus.js";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { Order, Product, Variant, DeliveryLocation, VendorDelivery, Complaint, VendorMembership, ResellerProfile, VendorProfile } from "../../models/index.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";
import { customerPrice, resellerProfit, availableStock } from "../../utils/pricing.js";
import { resellerPriceLookup } from "../catalog/resellerPrices.js";
import { getSettings } from "../settings/settings.service.js";
import { serviceFee } from "../../lib/payments/fees.js";
import { paymentProvider } from "../../lib/payments/index.js";
import { paystack } from "../../lib/payments/paystack.js";
import { env } from "../../config/env.js";
import { orderUrl } from "../../utils/links.js";
import { logger } from "../../lib/logger.js";

type CartItem = { variantId: string; qty: number };
type Store = { resellerId: string; vendorId: string; membershipId: string; storeTitle: string };

// Where this vendor delivers, and for how much. Every active location by default, minus the ones
// the vendor turned off; a vendor with an approved own price delivers there itself.
export async function deliveryChoices(vendorId: any) {
  const [locations, own] = await Promise.all([
    DeliveryLocation.find({ isActive: true }).sort({ name: 1 }).lean(),
    VendorDelivery.find({ vendorId }).lean(),
  ]);
  const byLocation = new Map(own.map((d) => [d.locationId.toString(), d]));
  return locations
    .filter((l) => byLocation.get(l._id.toString())?.isOn !== false)
    .map((l) => {
      const d = byLocation.get(l._id.toString());
      const vendorDelivers = d?.ownPriceStatus === "approved" && d.ownPrice != null;
      return { id: l._id.toString(), name: l.name, covers: l.covers, note: l.note, fee: vendorDelivers ? d.ownPrice : l.price, by: vendorDelivers ? "vendor" : "vendly" };
    });
}

// Prices a cart for one store. personal = a reseller buying for herself (base price, no profit).
async function priceCart(store: Store, items: CartItem[], personal = false) {
  if (!items.length) throw badRequest("CART_EMPTY", "Your cart is empty");
  const ids = [...new Set(items.map((i) => i.variantId))];
  const variants = await Variant.find({ _id: { $in: ids }, vendorId: store.vendorId, isActive: true }).lean();
  const products = await Product.find({ _id: { $in: variants.map((v) => v.productId) }, status: "active" }).lean();
  const productById = new Map(products.map((p) => [p._id.toString(), p]));
  const prices = personal ? null : await resellerPriceLookup(store.resellerId, variants);

  const lines = items.map((item) => {
    const v = variants.find((x) => x._id.toString() === item.variantId);
    const p = v && productById.get(v.productId.toString());
    if (!v || !p) throw badRequest("ITEM_UNAVAILABLE", "Something in your cart isn't sold here any more", { variantId: item.variantId });
    const asking = prices ? prices.askingPrice(v) : null;
    return {
      productId: p._id, variantId: v._id, title: p.title, label: v.label === "Default" ? "" : v.label, image: p.images?.[0]?.url || "",
      qty: item.qty, available: availableStock(v),
      customerPrice: customerPrice(v.basePrice, asking), basePrice: v.basePrice, vendorPrice: v.vendorPrice,
      resellerProfit: resellerProfit(v.basePrice, asking), vendlyMargin: v.basePrice - v.vendorPrice,
    };
  });
  return { lines, subtotal: lines.reduce((t, l) => t + l.customerPrice * l.qty, 0) };
}

// Totals for a priced cart + a delivery choice
async function totals(subtotal: number, delivery?: { fee: number }) {
  const settings = await getSettings();
  const base = subtotal + (delivery?.fee || 0);
  const fee = serviceFee(base, settings.provider, settings.serviceFee, settings.moolreAddsOwnFee);
  return { provider: settings.provider, serviceFee: fee, total: base + fee };
}

// POST /store/:code/:slug/quote: what the cart costs right now (for the cart and checkout pages)
export async function quote(store: Store, input: { items: CartItem[]; locationId?: string }, personal = false) {
  const { lines, subtotal } = await priceCart(store, input.items, personal);
  const choices = await deliveryChoices(store.vendorId);
  const delivery = choices.find((c) => c.id === input.locationId);
  const t = await totals(subtotal, delivery);
  return {
    lines: lines.map((l) => ({ variantId: l.variantId, title: l.title, label: l.label, image: l.image, qty: l.qty, price: l.customerPrice, available: l.available, enough: l.available >= l.qty })),
    subtotal, delivery: delivery ? { id: delivery.id, name: delivery.name, fee: delivery.fee } : null, deliveryChoices: choices.map(({ by, ...c }) => c),
    serviceFee: t.serviceFee, total: t.total,
  };
}

const randomCode = () => {
  const now = new Date();
  const abc = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O, 1/I
  const tail = Array.from(crypto.randomBytes(4), (b) => abc[b % abc.length]).join("");
  return `VD-${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, "0")}-${tail}`;
};

// POST /store/:code/:slug/checkout
export async function checkout(store: Store, input: { items: CartItem[]; locationId: string; customer: any; expectedTotal: number; deviceId?: string }, personal = false) {
  const choices = await deliveryChoices(store.vendorId);
  const delivery = choices.find((c) => c.id === input.locationId);
  if (!delivery) throw badRequest("DELIVERY_UNAVAILABLE", "We don't deliver there for this store. Pick another place.");

  const session = await mongoose.startSession();
  let order: any;
  try {
    await session.withTransaction(async () => {
      const { lines, subtotal } = await priceCart(store, input.items, personal);
      const t = await totals(subtotal, delivery);
      if (t.total !== input.expectedTotal) throw conflict("PRICE_CHANGED", "A price changed since you opened the cart. Check the new total.", { total: t.total });

      // Reserve stock, one variant at a time in a fixed order (so two checkouts can't deadlock).
      // The filter only matches if enough is left, so two buyers can't take the last one.
      for (const l of [...lines].sort((a, b) => a.variantId.toString().localeCompare(b.variantId.toString()))) {
        const res = await Variant.updateOne(
          { _id: l.variantId, isActive: true, $expr: { $gte: [{ $subtract: ["$stock", "$reservedStock"] }, l.qty] } },
          { $inc: { reservedStock: l.qty } },
          { session }
        );
        if (res.modifiedCount !== 1) throw conflict("OUT_OF_STOCK", `Only ${l.available} of ${l.title} left`, { variantId: l.variantId, available: l.available });
      }

      const sum = (key: string) => lines.reduce((total, l: any) => total + l[key] * l.qty, 0);
      const code = randomCode();
      const created: any[] = await (Order as any).create(
        [{
          code, accessToken: crypto.randomBytes(18).toString("base64url"),
          vendorId: store.vendorId, resellerId: store.resellerId, membershipId: personal ? null : store.membershipId,
          storeTitle: personal ? "Personal order" : store.storeTitle, personal,
          customer: input.customer, deviceId: input.deviceId || null,
          delivery: { locationId: delivery.id, name: delivery.name, fee: delivery.fee, by: delivery.by },
          lines: lines.map(({ available, ...l }) => l),
          subtotal, serviceFee: t.serviceFee, total: t.total,
          toVendor: sum("vendorPrice") + (delivery.by === "vendor" ? delivery.fee : 0),
          resellerProfit: sum("resellerProfit"), vendlyMargin: sum("vendlyMargin"),
          provider: t.provider, providerRef: `${code}-${crypto.randomBytes(3).toString("hex")}`,
          expiresAt: new Date(Date.now() + env.STOCK_RESERVATION_MINUTES * 60_000),
        }],
        { session }
      );
      order = created[0];
    });
  } finally {
    await session.endSession();
  }

  // Start the payment. If the provider can't, give the stock back at once.
  try {
    const { paymentUrl } = await paymentProvider(order.provider).initialize({
      reference: order.providerRef, amount: order.total,
      email: `${order.customer.phone.replace(/\D/g, "")}@customers.vendly.app`, // Paystack needs an email; customers have none
      callbackUrl: orderUrl(order.code, order.accessToken), metadata: { orderCode: order.code },
    });
    return { orderCode: order.code, orderUrl: orderUrl(order.code, order.accessToken), paymentUrl, total: order.total };
  } catch (err) {
    await expire(order, "Payment couldn't start");
    throw err;
  }
}

// Releases the stock of an unpaid order. Only the first call does anything.
async function expire(order: any, reason: string) {
  const done = await Order.updateOne({ _id: order._id, paymentStatus: "awaiting" }, { paymentStatus: "expired", closedAt: new Date(), closeReason: reason });
  if (done.modifiedCount !== 1) return;
  for (const l of order.lines) await Variant.updateOne({ _id: l.variantId }, { $inc: { reservedStock: -l.qty } });
}

// The provider says this reference is paid. Checks the amount, then moves the stock. Idempotent.
export async function confirmPayment(providerRef: string) {
  const order: any = await Order.findOne({ providerRef });
  if (!order || !["awaiting", "expired"].includes(order.paymentStatus)) return order;
  const result = await paymentProvider(order.provider).verify(providerRef);
  if (!result.paid) return order;
  if (result.amount !== order.total) {
    logger.error(`Paid amount doesn't match order ${order.code}: paid ${result.amount}, expected ${order.total}`);
    await Order.updateOne({ _id: order._id }, { closeReason: `Amount mismatch: paid ${result.amount}, expected ${order.total}` });
    return order;
  }
  const paid = { paymentStatus: "success", deliveryStatus: "waiting", step: "new", paidAt: new Date(), providerFee: result.fee };

  if (order.paymentStatus === "awaiting") {
    const moved = await Order.updateOne({ _id: order._id, paymentStatus: "awaiting" }, paid);
    if (moved.modifiedCount === 1) {
      for (const l of order.lines) await Variant.updateOne({ _id: l.variantId }, { $inc: { stock: -l.qty, reservedStock: -l.qty } });
    }
  } else {
    // Paid after it expired (stock already released): take it again if it's still there,
    // otherwise the order fails and must be refunded.
    const taken: any[] = [];
    for (const l of order.lines) {
      const res = await Variant.updateOne({ _id: l.variantId, $expr: { $gte: [{ $subtract: ["$stock", "$reservedStock"] }, l.qty] } }, { $inc: { stock: -l.qty } });
      if (res.modifiedCount !== 1) break;
      taken.push(l);
    }
    if (taken.length === order.lines.length) await Order.updateOne({ _id: order._id, paymentStatus: "expired" }, { ...paid, closedAt: null, closeReason: "" });
    else {
      for (const l of taken) await Variant.updateOne({ _id: l.variantId }, { $inc: { stock: l.qty } });
      await Order.updateOne({ _id: order._id, paymentStatus: "expired" }, { paymentStatus: "failed", paidAt: new Date(), closeReason: "Paid after the stock was released and it's gone: refund the customer" });
    }
  }
  return Order.findById(order._id);
}

// POST /webhooks/paystack: Paystack says a payment changed. Only a correct signature counts, and
// even then confirmPayment asks Paystack again before believing it. Always answers 200 quickly
// for a signed call, so Paystack doesn't keep retrying.
export async function handlePaystackWebhook(rawBody: Buffer, signature: string | undefined) {
  if (!paystack.checkSignature(rawBody, signature)) throw badRequest("BAD_SIGNATURE", "Not from Paystack");
  const event = JSON.parse(rawBody.toString("utf8"));
  if (event?.event === "charge.success" && event.data?.reference) {
    await confirmPayment(event.data.reference).catch((err) => logger.error(`Webhook confirm failed for ${event.data.reference}: ${err?.message}`));
  }
  return { received: true };
}

// Every minute: unpaid orders past their time
export async function sweepUnpaid() {
  const due = await Order.find({ paymentStatus: "awaiting", expiresAt: { $lt: new Date() } }).limit(50);
  for (const order of due) {
    try {
      const result = await paymentProvider(order.provider as any).verify(order.providerRef);
      if (result.paid) await confirmPayment(order.providerRef);
      else if (result.stillPaying) await Order.updateOne({ _id: order._id }, { expiresAt: new Date(Date.now() + 10 * 60_000) });
      else await expire(order, "Not paid in time");
    } catch {
      // The provider didn't answer (or doesn't know the reference): expire anyway after 2 hours
      if (Date.now() - order.createdAt.getTime() > 2 * 3600_000) await expire(order, "Not paid in time");
    }
  }
  return due.length;
}

// Buy for self: a reseller buying from an approved vendor for herself, at base price (no
// profit). Same checkout and journey as any order; it shows as "Personal order".
export async function personalStore(resellerId: any, vendorId: string): Promise<Store> {
  const vendor = await VendorProfile.findOne({ _id: vendorId, status: "approved" }).select("_id").lean();
  if (!vendor) throw notFound("VENDOR_NOT_FOUND", "That vendor isn't selling right now");
  return { resellerId: String(resellerId), vendorId: String(vendor._id), membershipId: "", storeTitle: "Personal order" };
}

// POST /orders/mine { deviceId }: every order placed from this phone, newest first, with links
export async function myOrders(deviceId: string) {
  const orders = await Order.find({ deviceId, paymentStatus: { $ne: "expired" } }).sort({ createdAt: -1 }).limit(50).lean();
  return orders.map((o: any) => ({
    code: o.code, status: orderStatus(o), storeTitle: o.storeTitle, total: o.total, placedAt: o.createdAt,
    title: o.lines[0]?.title, image: o.lines[0]?.image, items: o.lines.reduce((n: number, l: any) => n + l.qty, 0),
    orderUrl: orderUrl(o.code, o.accessToken),
  }));
}

// GET /orders/:code?t=token: the customer's own order page. Checks the payment if still open.
export async function customerOrder(code: string, token: string) {
  let order: any = await Order.findOne({ code: code.toUpperCase() });
  if (!order || order.accessToken !== token) throw notFound("ORDER_NOT_FOUND", "We couldn't find that order");
  if (order.paymentStatus === "awaiting") order = (await confirmPayment(order.providerRef).catch(() => order)) || order;
  // A link back to the store it came from (to shop again), when it was a store order
  const [membership, reseller] = await Promise.all([
    order.membershipId ? VendorMembership.findById(order.membershipId).select("storeSlug").lean() : null,
    order.resellerId ? ResellerProfile.findById(order.resellerId).select("resellerCode").lean() : null,
  ]);
  const storePath = membership && reseller ? `/s/${(reseller as any).resellerCode}/${(membership as any).storeSlug}` : null;
  return {
    storePath,
    code: order.code, status: orderStatus(order), paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus, step: order.step, placedAt: order.createdAt, paidAt: order.paidAt,
    sentAt: order.sentAt, deliveredAt: order.deliveredAt, storeTitle: order.storeTitle,
    lines: order.lines.map((l: any) => ({ title: l.title, label: l.label, image: l.image, qty: l.qty, price: l.customerPrice })),
    subtotal: order.subtotal, delivery: { name: order.delivery.name, fee: order.delivery.fee }, serviceFee: order.serviceFee, total: order.total,
    customer: order.customer, refundAmount: order.refundAmount || 0,
    finalAt: order.finalAt,
    complaints: (await Complaint.find({ orderId: order._id }).sort({ createdAt: -1 }).lean()).map((c: any) => ({ id: c._id, reason: c.reason, message: c.message, status: c.status, resolution: c.resolution, createdAt: c.createdAt })),
  };
}
