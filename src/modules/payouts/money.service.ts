// RESELLER MONEY (Stage 4): balances are worked out live from orders and payouts every time,
// never stored, so they can't drift (ROADMAP: "Money: computed live, no ledger").
// A commission (the order's resellerProfit) is in one of three states, worked out from the order:
//   Pending   = payment success, not yet earned (not delivered, inside the 24h, or held for a complaint)
//   Earned    = payment success + delivered + finalAt passed + not held. Only this can be withdrawn.
//   Cancelled = payment refunded (or failed): it never counts.
// (The response keeps the key onTheWay for Pending, so older screens still read it.)
//   available  = earned − paid out − asked for (an open request holds its amount)
// Withdrawals: one open request at a time, at least minWithdrawal, a withdrawalFeePercent fee,
// to payout details already checked with Paystack. The admin sends it by hand, then marks it sent.
import mongoose from "mongoose";
import { Order, Payout, ResellerProfile, VendorMembership } from "../../models/index.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";
import { getSettings } from "../settings/settings.service.js";
import { TAB_FILTER, orderStatus } from "../../utils/orderStatus.js";

const oid = (id: any) => new mongoose.Types.ObjectId(String(id));
// Earned: the one rule, used by the totals and by each order's commission state
const EARNED = (now: Date) => ({ $and: [{ $eq: ["$deliveryStatus", "delivered"] }, { $lte: ["$finalAt", now] }, { $ne: ["$profitHeld", true] }] });
export function commissionState(o: any, now = new Date()) {
  if (o.paymentStatus !== "success") return "cancelled";
  return o.deliveryStatus === "delivered" && o.finalAt && o.finalAt <= now && !o.profitHeld ? "earned" : "pending";
}

// Profit per store, split into on-its-way and earned
async function profitByStore(resellerId: any) {
  const now = new Date();
  return Order.aggregate([
    { $match: { resellerId: oid(resellerId), personal: { $ne: true }, paymentStatus: "success" } },
    {
      $group: {
        _id: "$membershipId",
        storeTitle: { $last: "$storeTitle" },
        orders: { $sum: 1 },
        earned: {
          $sum: { $cond: [EARNED(now), "$resellerProfit", 0] },
        },
        onTheWay: {
          $sum: { $cond: [EARNED(now), 0, "$resellerProfit"] },
        },
      },
    },
  ]);
}

async function payoutTotals(resellerId: any) {
  const rows = await Payout.aggregate([
    { $match: { resellerId: oid(resellerId), status: { $in: ["requested", "sent"] } } },
    { $group: { _id: "$status", amount: { $sum: "$amount" } } },
  ]);
  const of = (status: string) => rows.find((r) => r._id === status)?.amount || 0;
  return { paidOut: of("sent"), requested: of("requested") };
}

// GET /reseller/money: the totals, store by store, the open request and the rules
export async function resellerMoney(resellerId: any) {
  const [stores, totals, open, settings] = await Promise.all([
    profitByStore(resellerId),
    payoutTotals(resellerId),
    Payout.findOne({ resellerId, status: "requested" }).lean(),
    getSettings(),
  ]);
  const earned = stores.reduce((t, s) => t + s.earned, 0);
  const onTheWay = stores.reduce((t, s) => t + s.onTheWay, 0);
  return {
    available: Math.max(0, earned - totals.paidOut - totals.requested),
    onTheWay,
    paidOut: totals.paidOut,
    requested: totals.requested,
    earnedAllTime: earned + onTheWay,
    stores: stores.map((s) => ({ membershipId: s._id, storeTitle: s.storeTitle, orders: s.orders, earned: s.earned, onTheWay: s.onTheWay })),
    openRequest: open ? payoutView(open) : null,
    rules: {
      feePercent: settings.withdrawalFeePercent,
      minWithdrawal: settings.minWithdrawal,
      paused: Boolean(settings.payouts?.paused),
      holdHours: settings.holdHours,
    },
  };
}

const payoutView = (p: any) => ({
  id: p._id, amount: p.amount, fee: p.fee, net: p.net, payoutTo: p.payoutTo, status: p.status,
  reference: p.reference, reason: p.reason, requestedAt: p.createdAt, decidedAt: p.decidedAt,
});

// POST /reseller/payouts { amount }
export async function requestPayout(resellerId: any, amount: number) {
  const [profile, money] = await Promise.all([ResellerProfile.findById(resellerId).lean(), resellerMoney(resellerId)]);
  if (!profile) throw notFound("PROFILE_NOT_FOUND", "Reseller profile not found");
  if (money.rules.paused) throw badRequest("PAYOUTS_PAUSED", "Withdrawals are paused for now. Try again later.");
  if (money.openRequest) throw conflict("PAYOUT_ALREADY_REQUESTED", "You already have a withdrawal waiting. Wait for it to be sent first.");
  const details: any = profile.payoutDetails;
  if (!details?.accountNumber || !details?.verifiedAt) throw badRequest("PAYOUT_DETAILS_MISSING", "Add your MoMo number or bank account in your profile first.");
  if (amount < money.rules.minWithdrawal) throw badRequest("PAYOUT_TOO_SMALL", `The smallest withdrawal is ₵${(money.rules.minWithdrawal / 100).toFixed(2)}.`, { minWithdrawal: money.rules.minWithdrawal });
  if (amount > money.available) throw badRequest("PAYOUT_TOO_LARGE", "That's more than you can withdraw right now.", { available: money.available });

  const fee = Math.round((amount * money.rules.feePercent) / 100);
  try {
    const payout = await (Payout as any).create({
      resellerId, amount, fee, net: amount - fee,
      payoutTo: { method: details.method, network: details.network, accountName: details.accountName, accountNumber: details.accountNumber },
    });
    return payoutView(payout);
  } catch (err: any) {
    // Two taps at once: the unique index on open requests lets only one through
    if (err?.code === 11000) throw conflict("PAYOUT_ALREADY_REQUESTED", "You already have a withdrawal waiting.");
    throw err;
  }
}

// GET /reseller/payouts: her withdrawals, newest first
export async function resellerPayouts(resellerId: any) {
  return (await Payout.find({ resellerId }).sort({ createdAt: -1 }).limit(100).lean()).map(payoutView);
}

// GET /admin/payouts?status=&search=: requests with the reseller and her live balance beside it
export async function listPayouts(query: { status?: string; search?: string; page: number; limit: number }) {
  const filter: any = {};
  if (query.status) filter.status = query.status;
  if (query.search) {
    const q = query.search.trim();
    const resellers = await ResellerProfile.find({
      $or: [{ name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { resellerCode: q.toUpperCase() }],
    }).select("_id").lean();
    filter.$or = [{ resellerId: { $in: resellers.map((r) => r._id) } }, ...(/^[a-f0-9]{24}$/i.test(q) ? [{ _id: q }, { resellerId: q }] : [])];
  }
  const [items, total, waiting] = await Promise.all([
    Payout.find(filter).sort({ status: 1, createdAt: 1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate("resellerId", "name resellerCode").lean(),
    Payout.countDocuments(filter),
    Payout.countDocuments({ status: "requested" }),
  ]);
  const withBalance = await Promise.all(items.map(async (p: any) => {
    const money = p.status === "requested" ? await resellerMoney(p.resellerId._id) : null;
    const stores = p.status === "requested" ? await VendorMembership.countDocuments({ resellerId: p.resellerId._id, status: "approved" } as any) : 0;
    return {
      ...payoutView(p),
      transferFee: p.transferFee || 0, // admin only: what sending it cost Vendly
      reseller: { id: p.resellerId?._id, name: p.resellerId?.name, resellerCode: p.resellerId?.resellerCode, stores },
      // What she could take if this request were cancelled: her available + this amount
      liveAvailable: money ? money.available + p.amount : null,
      onTheWay: money?.onTheWay ?? null,
    };
  }));
  // Exact count per status over ALL withdrawals (not the page, not the search), for the tabs
  const byStatus = await Payout.aggregate([{ $group: { _id: "$status", n: { $sum: 1 }, amount: { $sum: "$amount" } } }]);
  const counts = { requested: 0, sent: 0, rejected: 0, ...Object.fromEntries(byStatus.map((r: any) => [r._id, r.n])) };
  const amounts = { requested: 0, sent: 0, rejected: 0, ...Object.fromEntries(byStatus.map((r: any) => [r._id, r.amount])) };
  return { items: withBalance, meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit), waiting, counts, amounts } };
}

// PATCH /admin/payouts/:id { status: sent, reference } | { status: rejected, reason }
export async function decidePayout(adminId: string, id: string, input: { status: "sent" | "rejected"; reference?: string; reason?: string; transferFee?: number }) {
  if (input.status === "sent" && !input.reference) throw badRequest("REFERENCE_REQUIRED", "Add the MoMo or bank reference");
  if (input.status === "rejected" && !input.reason) throw badRequest("REASON_REQUIRED", "Say why, so the reseller knows");
  const payout = await Payout.findOneAndUpdate(
    { _id: id, status: "requested" },
    { status: input.status, reference: input.reference || "", reason: input.reason || "", transferFee: input.status === "sent" ? input.transferFee || 0 : 0, decidedAt: new Date(), decidedBy: adminId },
    { returnDocument: "after" }
  );
  if (!payout) throw conflict("PAYOUT_ALREADY_DECIDED", "This withdrawal was already sent or rejected");
  return payoutView(payout);
}

// GET /reseller/orders?tab=&store=: her orders. She sees what was sold, her profit and the
// customer's first name and area (to follow up), never the vendor's price.
export async function resellerOrders(resellerId: any, query: { tab: string; store?: string; page: number; limit: number }) {
  const byTab = TAB_FILTER;
  const filter: any = { resellerId, ...byTab[query.tab] };
  if (query.store) filter.membershipId = query.store;
  const base = { resellerId, ...(query.store ? { membershipId: query.store } : {}) };
  const [items, total, counts] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Order.countDocuments(filter),
    Promise.all(Object.entries(byTab).map(async ([k, f]) => [k, await Order.countDocuments({ ...base, ...f })])),
  ]);
  const now = new Date();
  return {
    items: items.map((o: any) => ({
      id: o._id, code: o.code, status: orderStatus(o), step: o.step, storeTitle: o.storeTitle, membershipId: o.membershipId, personal: o.personal,
      lines: o.lines.map((l: any) => ({ title: l.title, label: l.label, image: l.image, qty: l.qty, price: l.customerPrice, profit: l.resellerProfit })),
      total: o.total, profit: o.resellerProfit, placedAt: o.paidAt || o.createdAt, deliveredAt: o.deliveredAt,
      commission: commissionState(o, now), held: Boolean(o.profitHeld), // pending | earned | cancelled
      customer: { firstName: (o.customer?.name || "").split(" ")[0], area: o.delivery?.name },
    })),
    meta: { page: query.page, limit: query.limit, total, counts: Object.fromEntries(counts) },
  };
}
