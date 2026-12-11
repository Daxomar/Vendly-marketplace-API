// HOME CHARTS (Stage 4): this month and last month, day by day, from real orders.
//   admin:  what customers paid (paidAt), what Vendly kept (same rule as Revenue), how many orders
//   vendor: what Vendly paid the vendor (vendorPayment.paidAt), how many orders
import mongoose from "mongoose";
import { Order, Payout } from "../../models/index.js";

// Money counts paid orders only: paymentStatus "success" (refunded ones drop out)
const PAID: any = { paymentStatus: "success" };

function months() {
  const now = new Date();
  const thisStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return { lastStart, thisStart, nextStart: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
}

// One month's days, filled in so days with no orders show as 0
function fill(start: Date, rows: any[], keys: string[]) {
  const days = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return Array.from({ length: days }, (_, i) => {
    const row = rows.find((r) => r._id === i + 1) || {};
    return { day: i + 1, ...Object.fromEntries(keys.map((k) => [k, row[k] || 0])) };
  });
}
const sum = (days: any[], key: string) => days.reduce((t, d) => t + d[key], 0);

async function byDay(match: any, dateField: string, from: Date, to: Date, sums: Record<string, any>) {
  return Order.aggregate([
    { $match: { ...match, [dateField]: { $gte: from, $lt: to } } },
    { $group: { _id: { $dayOfMonth: { date: `$${dateField}`, timezone: "Africa/Accra" } }, ...sums } },
  ]);
}

// GET /admin/overview
export async function adminOverview() {
  const { lastStart, thisStart, nextStart } = months();
  // kept per order = margin + (service fee − provider fee) − transfer fee to the vendor
  const sums = {
    collected: { $sum: "$total" }, orders: { $sum: 1 },
    kept: { $sum: { $subtract: [{ $add: ["$vendlyMargin", "$serviceFee"] }, { $add: ["$providerFee", { $ifNull: ["$vendorPayment.fee", 0] }] }] } },
  };
  const match = PAID;
  const [last, now, all] = await Promise.all([
    byDay(match, "paidAt", lastStart, thisStart, sums),
    byDay(match, "paidAt", thisStart, nextStart, sums),
    // Everything ever collected: the Paystack Starter account stops at ₵30,000 in total
    Order.aggregate([{ $match: match }, { $group: { _id: null, collected: { $sum: "$total" } } }]),
  ]);
  const month = (start: Date, rows: any[]) => {
    const days = fill(start, rows, ["collected", "kept", "orders"]);
    return { collected: sum(days, "collected"), kept: sum(days, "kept"), orders: sum(days, "orders"), days };
  };
  return { thisMonth: month(thisStart, now), lastMonth: month(lastStart, last), collectedAllTime: all[0]?.collected || 0 };
}

// GET /vendor/overview
export async function vendorOverview(vendorId: any) {
  const { lastStart, thisStart, nextStart } = months();
  const sums = { paid: { $sum: "$toVendor" }, orders: { $sum: 1 } };
  const match = { vendorId: new mongoose.Types.ObjectId(String(vendorId)) }; // a refund after paying doesn't undo the transfer: owesVendly shows it
  // Revenue = what its paid orders are worth to the vendor (toVendor), counted when the customer
  // paid, whether or not Vendly has paid it out yet. Refunded orders drop out.
  const revenue = (from: Date, to: Date) =>
    Order.aggregate([
      { $match: { ...match, ...PAID, paidAt: { $gte: from, $lt: to } } },
      { $group: { _id: null, revenue: { $sum: "$toVendor" }, orders: { $sum: 1 } } },
    ]).then((r: any[]) => ({ revenue: r[0]?.revenue || 0, orders: r[0]?.orders || 0 }));
  const [last, now, waiting, revenueNow, revenueLast] = await Promise.all([
    byDay(match, "vendorPayment.paidAt", lastStart, thisStart, sums),
    byDay(match, "vendorPayment.paidAt", thisStart, nextStart, sums),
    Order.countDocuments({ vendorId, ...PAID, deliveryStatus: "waiting", step: "new" }),
    revenue(thisStart, nextStart),
    revenue(lastStart, thisStart),
  ]);
  const month = (start: Date, rows: any[]) => {
    const days = fill(start, rows, ["paid", "orders"]);
    return { paid: sum(days, "paid"), orders: sum(days, "orders"), days };
  };
  return {
    thisMonth: { ...month(thisStart, now), revenue: revenueNow.revenue, revenueOrders: revenueNow.orders },
    lastMonth: { ...month(lastStart, last), revenue: revenueLast.revenue, revenueOrders: revenueLast.orders },
    toStart: waiting,
  };
}

// GET /admin/revenue?month=2026-12: where every cedi customers paid in that month went.
// Counted: paymentStatus "success" only. Refunds return everything but the service fee,
// so a refunded order still leaves its service fee (and Paystack's fee) behind.
// kept = Vendly's margin + (service fees − Paystack fees) − transfer fees + withdrawal fees.
export async function adminRevenue(month?: string) {
  const [y, m] = month ? month.split("-").map(Number) : [new Date().getFullYear(), new Date().getMonth() + 1];
  const from = new Date(y, m - 1, 1), to = new Date(y, m, 1);
  const inMonth = { paidAt: { $gte: from, $lt: to } };

  const [live, gone, byVendor, payouts] = await Promise.all([
    Order.aggregate([
      { $match: { ...inMonth, ...PAID } },
      { $group: {
        _id: null, orders: { $sum: 1 }, paid: { $sum: "$total" }, items: { $sum: "$subtotal" },
        delivery: { $sum: "$delivery.fee" }, service: { $sum: "$serviceFee" },
        toVendors: { $sum: "$toVendor" },
        owed: { $sum: { $cond: [{ $ifNull: ["$vendorPayment.paidAt", false] }, 0, "$toVendor"] } },
        toResellers: { $sum: { $cond: ["$personal", 0, "$resellerProfit"] } },
        riders: { $sum: { $cond: [{ $eq: ["$delivery.by", "vendly"] }, "$delivery.fee", 0] } },
        providerFees: { $sum: "$providerFee" }, transferFees: { $sum: "$vendorPayment.fee" },
        margin: { $sum: "$vendlyMargin" },
      } },
    ]),
    Order.aggregate([
      { $match: { ...inMonth, paymentStatus: "refunded" } },
      { $group: { _id: null, orders: { $sum: 1 }, refunded: { $sum: { $subtract: ["$total", "$serviceFee"] } }, service: { $sum: "$serviceFee" }, providerFees: { $sum: "$providerFee" } } },
    ]),
    Order.aggregate([
      { $match: { ...inMonth, ...PAID } },
      { $group: { _id: "$vendorId", sales: { $sum: "$subtotal" }, kept: { $sum: "$vendlyMargin" }, orders: { $sum: 1 } } },
      { $lookup: { from: "vendorprofiles", localField: "_id", foreignField: "_id", as: "v" } },
      { $project: { name: { $ifNull: [{ $first: "$v.businessName" }, "Removed vendor"] }, sales: 1, kept: 1, orders: 1 } },
      { $sort: { kept: -1 } },
    ]),
    Payout.aggregate([
      { $match: { status: "sent", decidedAt: { $gte: from, $lt: to } } },
      { $group: { _id: null, fees: { $sum: "$fee" }, sent: { $sum: "$net" } } },
    ]),
  ]);
  const l = live[0] || {}, g = gone[0] || {}, p = payouts[0] || {};
  const n = (v: any) => v || 0;
  const kept = n(l.margin) + n(l.service) - n(l.providerFees) - n(l.transferFees) + n(p.fees)
    + n(g.service) - n(g.providerFees);
  return {
    month: `${y}-${String(m).padStart(2, "0")}`,
    orders: n(l.orders), paid: n(l.paid), items: n(l.items), delivery: n(l.delivery), service: n(l.service),
    toVendors: n(l.toVendors), owed: n(l.owed), toResellers: n(l.toResellers), riders: n(l.riders),
    providerFees: n(l.providerFees), transferFees: n(l.transferFees), margin: n(l.margin),
    withdrawalFees: n(p.fees), payoutsSent: n(p.sent),
    refunds: { orders: n(g.orders), amount: n(g.refunded), serviceKept: n(g.service) - n(g.providerFees) },
    kept,
    byVendor: byVendor.map((v: any) => ({ vendorId: v._id, name: v.name, sales: v.sales, kept: v.kept, orders: v.orders })),
  };
}
