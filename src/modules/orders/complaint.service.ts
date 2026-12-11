// COMPLAINTS: a customer (from her order page, with its private link) or the reseller raises one
// on a paid order; admins settle it. One open complaint per order. After the order is final
// (holdHours after delivery) nothing new can be raised.
import { Complaint, Order } from "../../models/index.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";

async function raise(order: any, from: "customer" | "reseller", input: { reason: string; message: string }) {
  if (order.paymentStatus !== "success") throw badRequest("ORDER_NOT_COMPLAINABLE", "Only paid orders that aren't closed can get a complaint");
  if (order.finalAt && order.finalAt < new Date()) throw badRequest("ORDER_FINAL", "This order is final: complaints close 24 hours after delivery");
  if (await Complaint.exists({ orderId: order._id, status: "open" })) throw conflict("COMPLAINT_OPEN", "There's already an open complaint on this order");
  return (Complaint as any).create({ orderId: order._id, code: order.code, from, reason: input.reason, message: input.message });
}

// POST /orders/:code/complaints { t, reason, message }
export async function customerComplaint(code: string, input: { t: string; reason: string; message: string }) {
  const order = await Order.findOne({ code: code.toUpperCase() });
  if (!order || order.accessToken !== input.t) throw notFound("ORDER_NOT_FOUND", "We couldn't find that order");
  return raise(order, "customer", input);
}

// POST /reseller/orders/:id/complaints
export async function resellerComplaint(resellerId: any, orderId: string, input: { reason: string; message: string }) {
  const order = await Order.findOne({ _id: orderId, resellerId });
  if (!order) throw notFound("ORDER_NOT_FOUND", "Order not found");
  return raise(order, "reseller", input);
}

// GET /admin/complaints?status=open|resolved|rejected&search=
export async function listComplaints(query: { status?: string; search?: string; page: number; limit: number }) {
  const filter: any = query.status ? { status: query.status } : {};
  // Search by order code (part of it is enough) or the complaint's id
  if (query.search) {
    const q = query.search.trim();
    filter.$or = [{ code: { $regex: q.toUpperCase().replace(/[^A-Z0-9-]/g, "") } }, ...(/^[a-f0-9]{24}$/i.test(q) ? [{ _id: q }] : [])];
  }
  const [items, total, open] = await Promise.all([
    Complaint.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit)
      .populate({ path: "orderId", select: "code status storeTitle total customer lines delivery profitHeld vendorId", populate: { path: "vendorId", select: "businessName" } }).lean(),
    Complaint.countDocuments(filter),
    Complaint.countDocuments({ status: "open" }),
  ]);
  // Exact count per status over ALL complaints (not the page, not the search), for the tabs
  const byStatus = await Complaint.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]);
  const counts = { open: 0, resolved: 0, rejected: 0, ...Object.fromEntries(byStatus.map((r: any) => [r._id, r.n])) };
  return { items, meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit), open, counts } };
}

// PATCH /admin/complaints/:id { status: resolved|rejected, resolution }
export async function settleComplaint(adminId: string, id: string, input: { status: "resolved" | "rejected"; resolution: string }) {
  const complaint = await Complaint.findOneAndUpdate(
    { _id: id, status: "open" },
    { status: input.status, resolution: input.resolution, decidedAt: new Date(), decidedBy: adminId },
    { returnDocument: "after" }
  );
  if (!complaint) throw conflict("COMPLAINT_CLOSED", "This complaint was already settled");
  return complaint;
}
