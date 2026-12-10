// The order's two statuses (paymentStatus, deliveryStatus) in one word for lists and screens,
// and the filters each tab uses. Money is counted on PAID only: paymentStatus "success".
//   awaiting_payment · pending (paid, not sent) · processing (sent) · delivered
//   refunded · cancelled (vendor couldn't fulfil, customer refunded) · failed · expired
export const PAID: any = { paymentStatus: "success" };

export function orderStatus(o: { paymentStatus?: string; deliveryStatus?: string }) {
  if (o.paymentStatus === "awaiting") return "awaiting_payment";
  if (o.paymentStatus === "refunded") return o.deliveryStatus === "cancelled" ? "cancelled" : "refunded";
  if (o.paymentStatus !== "success") return o.paymentStatus; // failed, expired
  return ({ waiting: "pending", sent: "processing", delivered: "delivered" } as any)[o.deliveryStatus] || "pending";
}

// Tabs on the order lists → MongoDB filters
export const TAB_FILTER: Record<string, any> = {
  pending: { paymentStatus: "success", deliveryStatus: "waiting" },
  processing: { paymentStatus: "success", deliveryStatus: "sent" },
  delivered: { paymentStatus: "success", deliveryStatus: "delivered" },
  closed: { paymentStatus: { $in: ["refunded", "failed"] } },
};
