// ONE-TIME: orders had one `status`; now they have paymentStatus + deliveryStatus.
// Converts every order that still has the old field, then removes it. Safe to run twice
// (the second run finds nothing). Run: npm run migrate:order-status
import { connectMongo, disconnectMongo } from "../db/mongo.js";
import { Order } from "../models/index.js";

// old status → [paymentStatus, deliveryStatus]
const MAP: Record<string, [string, string]> = {
  awaiting_payment: ["awaiting", "waiting"],
  pending: ["success", "waiting"],
  processing: ["success", "sent"],
  delivered: ["success", "delivered"],
  refunded: ["refunded", "waiting"],
  cancelled: ["refunded", "cancelled"],
  failed: ["failed", "waiting"],
  expired: ["expired", "waiting"],
};

async function main() {
  await connectMongo();
  const col = Order.collection; // raw collection: the model no longer knows `status`
  let changed = 0;
  for (const [old, [paymentStatus, deliveryStatus]] of Object.entries(MAP)) {
    const extra = paymentStatus === "refunded" ? { refundedAt: "$closedAt" } : {};
    const res = await col.updateMany(
      { status: old },
      [{ $set: { paymentStatus, deliveryStatus, ...extra } }, { $unset: "status" }]
    );
    changed += res.modifiedCount;
    if (res.modifiedCount) console.log(`${old}: ${res.modifiedCount} orders`);
  }
  // Old indexes on `status` are useless now; drop them (new ones are built on start)
  for (const ix of await col.indexes()) {
    if (ix.key && "status" in ix.key && ix.name) await col.dropIndex(ix.name).catch(() => {});
  }
  console.log(changed ? `Done: ${changed} orders converted.` : "Nothing to convert.");
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
