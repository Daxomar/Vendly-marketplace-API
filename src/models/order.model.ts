// One order = one reseller store (or a reseller buying for herself) + ONE vendor.
//
// Every line keeps a PRICE SNAPSHOT from the moment of checkout. Never recompute a past order
// from today's prices. All money in pesewas.
//
// Two separate statuses (David's rule: money and parcel are different questions):
//   paymentStatus:  awaiting → success | failed | expired;  success → refunded
//   deliveryStatus: waiting → sent → delivered;  waiting → cancelled (vendor couldn't fulfil)
// EVERY money number (revenue, Vendly's margin, reseller profit) counts paymentStatus "success"
// only, whatever the delivery says. A refund is allowed until finalAt (delivered + holdHours):
// the order turns "refunded", the reseller's profit on it is gone, and if the vendor was already
// paid it owes Vendly that amount back (vendorRefund) and takes its product back.
// While deliveryStatus is "waiting", `step` says where the vendor payment is: new → asked → vendor_paid.
// One word for screens: orderStatus() in utils/orderStatus.ts.
import mongoose from "mongoose";

const lineSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, ref: "Variant", required: true },
    title: { type: String, required: true },
    label: { type: String, default: "" }, // "128GB / Black"
    image: { type: String, default: "" },
    qty: { type: Number, required: true, min: 1 },
    // Snapshot, per unit
    customerPrice: { type: Number, required: true },
    basePrice: { type: Number, required: true },
    vendorPrice: { type: Number, required: true },
    resellerProfit: { type: Number, required: true },
    vendlyMargin: { type: Number, required: true }, // basePrice − vendorPrice
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true }, // "VD-2612-4K7Q"
    accessToken: { type: String, required: true }, // the customer's private order link (no accounts)
    // A random id the customer's browser keeps, so "My orders" on that phone can list her orders
    // without an account. Never shown to anyone; knowing it = being that phone.
    deviceId: { type: String, default: null, index: true },

    vendorId: { type: mongoose.Schema.Types.ObjectId, ref: "VendorProfile", required: true },
    resellerId: { type: mongoose.Schema.Types.ObjectId, ref: "ResellerProfile", default: null }, // who earns
    membershipId: { type: mongoose.Schema.Types.ObjectId, ref: "VendorMembership", default: null },
    storeTitle: { type: String, default: "" },
    personal: { type: Boolean, default: false }, // a reseller buying for herself at base price

    customer: {
      name: { type: String, required: true, trim: true },
      phone: { type: String, required: true, trim: true },
      address: { type: String, required: true, trim: true },
      note: { type: String, trim: true, default: "" },
    },
    delivery: {
      locationId: { type: mongoose.Schema.Types.ObjectId, ref: "DeliveryLocation", required: true },
      name: { type: String, required: true },
      fee: { type: Number, required: true }, // what the customer paid for delivery
      by: { type: String, enum: ["vendly", "vendor"], required: true }, // vendor = approved own price
    },

    lines: { type: [lineSchema], required: true },
    subtotal: { type: Number, required: true },
    serviceFee: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true }, // subtotal + delivery.fee + serviceFee: what the provider charges
    // What everyone gets (sums of the line snapshots, kept so lists don't re-add lines)
    toVendor: { type: Number, required: true }, // Σ vendorPrice × qty (+ delivery fee when the vendor delivers)
    resellerProfit: { type: Number, required: true },
    vendlyMargin: { type: Number, required: true },

    provider: { type: String, enum: ["paystack", "moolre"], required: true },
    providerRef: { type: String, required: true, unique: true }, // our reference sent to the provider
    providerFee: { type: Number, default: 0 }, // what the provider kept, once known

    paymentStatus: { type: String, enum: ["awaiting", "success", "failed", "expired", "refunded"], default: "awaiting" },
    deliveryStatus: { type: String, enum: ["waiting", "sent", "delivered", "cancelled"], default: "waiting" },
    step: { type: String, enum: ["new", "asked", "vendor_paid", null], default: null },

    paidAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }, // unpaid after this → stock released
    askedAt: { type: Date, default: null },
    pickup: { type: String, default: "" }, // "Right now", "Later today", "Tomorrow"
    vendorPayment: {
      method: { type: String, default: "" }, // bank · momo · moolre · paystack
      reference: { type: String, default: "" },
      fee: { type: Number, default: 0 }, // transfer fee Vendly paid
      note: { type: String, default: "" }, // from the call
      paidAt: { type: Date, default: null },
      paidBy: { type: String, default: null }, // admin user id
      batch: { type: String, default: null }, // orders paid in one transfer share this
    },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    finalAt: { type: Date, default: null }, // deliveredAt + holdHours: the reseller's profit is available
    profitHeld: { type: Boolean, default: false }, // admin held it (complaint inside the window)
    closedAt: { type: Date, default: null },
    closeReason: { type: String, default: "" },
    refundAmount: { type: Number, default: 0 }, // refunded: total minus the service fee (never returned)
    refundedAt: { type: Date, default: null },
    // Refunded after Vendly had paid the vendor: the vendor pays this back and takes its product back
    vendorRefund: {
      owed: { type: Number, default: 0 },
      paidBackAt: { type: Date, default: null },
      reference: { type: String, default: "" },
    },
  },
  { timestamps: true }
);

orderSchema.index({ paymentStatus: 1, deliveryStatus: 1, createdAt: -1 });
orderSchema.index({ vendorId: 1, paymentStatus: 1, deliveryStatus: 1, createdAt: -1 });
orderSchema.index({ resellerId: 1, paymentStatus: 1, finalAt: 1 });
orderSchema.index({ paymentStatus: 1, paidAt: 1 }); // revenue by month
orderSchema.index({ paymentStatus: 1, expiresAt: 1 }); // the unpaid sweep
orderSchema.index({ "vendorRefund.owed": 1, "vendorRefund.paidBackAt": 1 });
orderSchema.index({ step: 1 }); // vendor payment requests

export const Order = mongoose.model("Order", orderSchema);
