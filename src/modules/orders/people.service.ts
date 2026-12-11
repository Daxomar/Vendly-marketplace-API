// PEOPLE NUMBERS: the sales figures on the Resellers and Vendors pages, from paid orders only
// (paymentStatus "success"), with MongoDB aggregations. Each list gets one map keyed by id, in
// the shape the screens already use: { sales, orders, volume, owed, yourSales }.
//   sales / orders = paid orders this month · volume = what customers paid this month
//   owed  = what Vendly still owes a vendor (payment requests waiting)
//   yourSales = what a vendor got from one reseller's orders this month
import mongoose from "mongoose";
import { Order, Payout } from "../../models/index.js";
import { orderStatus } from "../../utils/orderStatus.js";

const PAID = { paymentStatus: "success" };
const oid = (id: any) => new mongoose.Types.ObjectId(String(id));
const monthStart = () => new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const keyed = (rows: any[]) => Object.fromEntries(rows.map(({ _id, ...rest }) => [String(_id), rest]));

// GET /admin/stats/resellers
export async function resellerStats() {
  const from = monthStart();
  const [rows, totals, paid] = await Promise.all([
    Order.aggregate([
      { $match: { ...PAID, resellerId: { $ne: null }, personal: { $ne: true }, paidAt: { $gte: from } } },
      { $group: { _id: "$resellerId", orders: { $sum: 1 }, volume: { $sum: "$total" }, profit: { $sum: "$resellerProfit" } } },
      { $addFields: { sales: "$orders" } },
    ]),
    Order.aggregate([
      { $match: { ...PAID, resellerId: { $ne: null }, personal: { $ne: true }, paidAt: { $gte: from } } },
      { $group: { _id: null, volume: { $sum: "$total" } } },
    ]),
    Payout.aggregate([{ $match: { status: "sent", decidedAt: { $gte: from } } }, { $group: { _id: null, paid: { $sum: "$net" } } }]),
  ]);
  return { totals: { volume: totals[0]?.volume || 0, paid: paid[0]?.paid || 0 }, byId: keyed(rows) };
}

// GET /admin/stats/vendors
export async function vendorStats() {
  const from = monthStart();
  const rows = await Order.aggregate([
    { $match: PAID },
    {
      $group: {
        _id: "$vendorId",
        orders: { $sum: { $cond: [{ $gte: ["$paidAt", from] }, 1, 0] } },
        volume: { $sum: { $cond: [{ $gte: ["$paidAt", from] }, "$total", 0] } },
        owed: { $sum: { $cond: [{ $and: [{ $eq: ["$deliveryStatus", "waiting"] }, { $in: ["$step", ["new", "asked"]] }] }, "$toVendor", 0] } },
        paidThisMonth: { $sum: { $cond: [{ $gte: ["$vendorPayment.paidAt", from] }, "$toVendor", 0] } },
        paidOrdersThisMonth: { $sum: { $cond: [{ $gte: ["$vendorPayment.paidAt", from] }, 1, 0] } },
        keptThisMonth: { $sum: { $cond: [{ $gte: ["$paidAt", from] }, "$vendlyMargin", 0] } },
      },
    },
    { $addFields: { sales: "$orders" } },
  ]);
  return { byId: keyed(rows) };
}

// GET /admin/stats/vendors/:vendorId/best-sellers: its five best products this month
export async function vendorBestSellers(vendorId: string) {
  return Order.aggregate([
    { $match: { ...PAID, vendorId: oid(vendorId), paidAt: { $gte: monthStart() } } },
    { $unwind: "$lines" },
    { $group: { _id: "$lines.productId", name: { $first: "$lines.title" }, photo: { $first: "$lines.image" }, sold: { $sum: "$lines.qty" }, total: { $sum: { $multiply: ["$lines.customerPrice", "$lines.qty"] } } } },
    { $sort: { sold: -1 } },
    { $limit: 5 },
  ]);
}

// GET /admin/stats/resellers/:resellerId: one reseller's page
export async function resellerDetail(resellerId: string) {
  const id = oid(resellerId);
  const now = new Date();
  const thisStart = monthStart();
  const lastStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [all, customers, unpaid, top, days, recent, payouts] = await Promise.all([
    Order.aggregate([
      { $match: { ...PAID, resellerId: id, personal: { $ne: true } } },
      { $group: { _id: null, volume: { $sum: "$total" }, orders: { $sum: 1 }, last: { $max: "$paidAt" } } },
    ]),
    // Customers = distinct phone numbers; repeat = phones with 2+ paid orders
    Order.aggregate([
      { $match: { ...PAID, resellerId: id, personal: { $ne: true } } },
      { $group: { _id: "$customer.phone", n: { $sum: 1 } } },
      { $group: { _id: null, customers: { $sum: 1 }, repeat: { $sum: { $cond: [{ $gte: ["$n", 2] }, 1, 0] } } } },
    ]),
    // Pending risk = share of her checkouts never paid (expired or failed)
    Order.aggregate([
      { $match: { resellerId: id, personal: { $ne: true } } },
      { $group: { _id: null, all: { $sum: 1 }, lost: { $sum: { $cond: [{ $in: ["$paymentStatus", ["expired", "failed"]] }, 1, 0] } } } },
    ]),
    Order.aggregate([
      { $match: { ...PAID, resellerId: id, personal: { $ne: true } } },
      { $unwind: "$lines" },
      { $group: { _id: "$lines.productId", name: { $first: "$lines.title" }, photo: { $first: "$lines.image" }, sold: { $sum: "$lines.qty" }, total: { $sum: { $multiply: ["$lines.customerPrice", "$lines.qty"] } } } },
      { $sort: { sold: -1 } },
      { $limit: 5 },
    ]),
    // Her commission per day, this month and last (Africa/Accra days)
    Order.aggregate([
      { $match: { ...PAID, resellerId: id, personal: { $ne: true }, paidAt: { $gte: lastStart } } },
      {
        $group: {
          _id: { thisMonth: { $gte: ["$paidAt", thisStart] }, day: { $dayOfMonth: { date: "$paidAt", timezone: "Africa/Accra" } } },
          earned: { $sum: "$resellerProfit" }, sales: { $sum: "$total" }, orders: { $sum: 1 },
        },
      },
    ]),
    // Her last 5 orders that were paid at some point (any status after that) and her last 5 withdrawals
    Order.find({ resellerId: id, paidAt: { $ne: null } }).sort({ paidAt: -1 }).limit(5)
      .select("code lines.title lines.qty total paidAt paymentStatus deliveryStatus").lean(),
    Payout.find({ resellerId: id }).sort({ createdAt: -1 }).limit(5).select("amount net status createdAt decidedAt").lean(),
  ]);
  const month = (isThis: boolean, start: Date) => {
    const count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    const d = Array.from({ length: count }, (_, i) => {
      const r = days.find((x: any) => x._id.thisMonth === isThis && x._id.day === i + 1);
      return { day: i + 1, earned: r?.earned || 0, sales: r?.sales || 0, orders: r?.orders || 0 };
    });
    const sum = (k: string) => d.reduce((t: number, x: any) => t + x[k], 0);
    return { earned: sum("earned"), sales: sum("sales"), orders: sum("orders"), days: d };
  };
  const a = all[0] || {}, c = customers[0] || {}, u = unpaid[0] || {};
  return {
    volume: a.volume || 0,
    orders: a.orders || 0,
    customers: c.customers || 0,
    repeat: c.repeat || 0,
    risk: u.all ? Math.round((u.lost / u.all) * 1000) / 10 : 0, // percent, one decimal
    daysSince: a.last ? Math.floor((now.getTime() - new Date(a.last).getTime()) / 86400_000) : null,
    topSelling: top.map((t: any) => ({ name: t.name, photo: t.photo, sold: t.sold, total: t.total })),
    recentOrders: recent.map((o: any) => ({
      code: o.code, title: o.lines[0]?.title + (o.lines.length > 1 ? ` + ${o.lines.length - 1} more` : ""),
      total: o.total, paidAt: o.paidAt, status: orderStatus(o),
    })),
    payouts: payouts.map((p: any) => ({ amount: p.amount, net: p.net, status: p.status, createdAt: p.createdAt, decidedAt: p.decidedAt })),
    thisMonth: month(true, thisStart),
    lastMonth: month(false, lastStart),
  };
}

// GET /vendor/stats/resellers: per reseller, this vendor's orders and what it got, this month
export async function vendorResellerStats(vendorId: any) {
  const rows = await Order.aggregate([
    { $match: { ...PAID, vendorId: oid(vendorId), resellerId: { $ne: null }, paidAt: { $gte: monthStart() } } },
    { $group: { _id: "$resellerId", orders: { $sum: 1 }, yourSales: { $sum: "$toVendor" } } },
    { $addFields: { sales: "$orders" } },
  ]);
  return { byId: keyed(rows) };
}

// GET /reseller/sales: her own daily chart (commission per day, this month and last), same numbers
// as the admin sees on her page. Paid orders only.
export async function mySales(resellerId: any) {
  const d = await resellerDetail(String(resellerId));
  return { thisMonth: d.thisMonth, lastMonth: d.lastMonth };
}
