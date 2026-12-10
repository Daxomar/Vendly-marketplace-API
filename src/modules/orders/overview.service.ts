// HOME CHARTS (Stage 4): this month and last month, day by day, from real orders.
//   admin:  what customers paid (paidAt), what Vendly kept (margin), how many orders
//   vendor: what Vendly paid the vendor (vendorPayment.paidAt), how many orders
import mongoose from "mongoose";
import { Order } from "../../models/index.js";

const PAID = ["pending", "processing", "delivered", "refunded", "cancelled"];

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
  const sums = { collected: { $sum: "$total" }, kept: { $sum: "$vendlyMargin" }, orders: { $sum: 1 } };
  const match = { status: { $in: PAID } };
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
  const match = { vendorId: new mongoose.Types.ObjectId(String(vendorId)) };
  const [last, now, waiting] = await Promise.all([
    byDay(match, "vendorPayment.paidAt", lastStart, thisStart, sums),
    byDay(match, "vendorPayment.paidAt", thisStart, nextStart, sums),
    Order.countDocuments({ vendorId, status: "pending", step: "new" }),
  ]);
  const month = (start: Date, rows: any[]) => {
    const days = fill(start, rows, ["paid", "orders"]);
    return { paid: sum(days, "paid"), orders: sum(days, "orders"), days };
  };
  return { thisMonth: month(thisStart, now), lastMonth: month(lastStart, last), toStart: waiting };
}
