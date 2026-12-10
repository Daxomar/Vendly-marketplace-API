// npm run seed:orders: run AFTER npm run seed. Adds ~40 orders across every reseller store, this
// month and last, in every state (paid and waiting, asked, vendor paid, sent, delivered, earned,
// refunded, cancelled, expired), plus a complaint and a withdrawal request per reseller, so every
// screen has real numbers. Prices come from the seeded variants (base price + a markup), so the
// snapshots add up. Local only: refuses in production. Not used by the tests.
import crypto from "node:crypto";
import { connectMongo, disconnectMongo } from "../db/mongo.js";
import { env } from "../config/env.js";
import { Complaint, DeliveryLocation, Order, Payout, ResellerProfile, Variant, VendorMembership } from "../models/index.js";

const rand = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(a: T[]) => a[rand(a.length)];
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
const NAMES = ["Akosua Mensah", "Yaw Darko", "Efua Ansah", "Kwesi Owusu", "Abena Boateng", "Kojo Asante", "Esi Quaye", "Nana Adjei"];

// Each order's story: [paymentStatus, deliveryStatus, step, hours since paid]
const STORIES: [string, string, string | null, number][] = [
  ["success", "waiting", "new", 2], ["success", "waiting", "asked", 5], ["success", "waiting", "vendor_paid", 8],
  ["success", "sent", "vendor_paid", 20], ["success", "delivered", "vendor_paid", 30], // inside the 24h: pending
  ["success", "delivered", "vendor_paid", 24 * 6], ["success", "delivered", "vendor_paid", 24 * 12], // earned
  ["success", "delivered", "vendor_paid", 24 * 35], // last month, earned
  ["refunded", "delivered", "vendor_paid", 40], // returned inside the 24h: vendor owes back
  ["refunded", "cancelled", "new", 24 * 3], // vendor couldn't fulfil
  ["expired", "waiting", null, 24 * 2], // never paid
];

async function main() {
  if (env.isProduction) throw new Error("Refusing to seed orders in production");
  await connectMongo();
  const memberships = await VendorMembership.find({ status: "approved" }).lean();
  const places = await DeliveryLocation.find({}).lean();
  if (!memberships.length || !places.length) throw new Error("Run npm run seed first");
  let n = 0;

  for (const m of memberships as any[]) {
    const variants = await Variant.find({ vendorId: m.vendorId, isActive: true }).populate("productId", "title images status").lean();
    const usable = variants.filter((v: any) => v.productId && v.basePrice);
    if (!usable.length) continue;
    for (const story of [...STORIES, ...STORIES.slice(4, 8)]) {
      const [paymentStatus, deliveryStatus, step, hours] = story;
      const v: any = pick(usable);
      const qty = 1 + rand(2);
      const customerPrice = Math.ceil((v.basePrice * 1.08) / 100) * 100; // a markup, rounded to ₵1
      const line = {
        productId: v.productId._id, variantId: v._id, title: v.productId.title, label: v.label || "",
        image: v.productId.images?.[0]?.url || "", qty,
        customerPrice, basePrice: v.basePrice, vendorPrice: v.vendorPrice,
        resellerProfit: customerPrice - v.basePrice, vendlyMargin: v.basePrice - v.vendorPrice,
      };
      const place: any = pick(places);
      const fee = place.price ?? place.fee ?? 2500;
      const subtotal = customerPrice * qty;
      const serviceFee = Math.round((subtotal + fee) * 0.0199);
      const total = subtotal + fee + serviceFee;
      const paidAt = paymentStatus === "expired" ? null : hoursAgo(hours);
      const delivered = deliveryStatus === "delivered" ? hoursAgo(Math.max(1, hours - 6)) : null;
      const vendorPaid = step === "vendor_paid";
      const toVendor = v.vendorPrice * qty;
      await (Order as any).create({
        code: `VD-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
        accessToken: crypto.randomBytes(16).toString("hex"),
        vendorId: m.vendorId, resellerId: m.resellerId, membershipId: m._id, storeTitle: m.storeTitle,
        customer: { name: pick(NAMES), phone: `024${String(1000000 + rand(8999999))}`, address: `${place.name}, near the junction`, note: "" },
        delivery: { locationId: place._id, name: place.name, fee, by: "vendly" },
        lines: [line], subtotal, serviceFee, total, toVendor,
        resellerProfit: line.resellerProfit * qty, vendlyMargin: line.vendlyMargin * qty,
        provider: "paystack", providerRef: `SEED_${crypto.randomBytes(6).toString("hex")}`, providerFee: paidAt ? serviceFee : 0,
        paymentStatus, deliveryStatus, step: paymentStatus === "expired" ? null : step,
        paidAt, expiresAt: hoursAgo(hours - 0.5), createdAt: hoursAgo(hours + 0.2),
        askedAt: step === "asked" || vendorPaid ? hoursAgo(hours - 1) : null,
        vendorPayment: vendorPaid ? { method: "momo", reference: `MP${rand(99999)}`, fee: 100, paidAt: hoursAgo(hours - 2), paidBy: "seed" } : undefined,
        sentAt: ["sent", "delivered"].includes(deliveryStatus) ? hoursAgo(hours - 3) : null,
        deliveredAt: delivered,
        finalAt: delivered ? new Date(delivered.getTime() + 24 * 3600_000) : null,
        ...(paymentStatus === "refunded" ? {
          refundAmount: total - serviceFee, refundedAt: hoursAgo(Math.max(1, hours - 10)), closeReason: "Seeded refund",
          vendorRefund: { owed: vendorPaid ? toVendor : 0, paidBackAt: null, reference: "" },
        } : {}),
        ...(paymentStatus === "expired" ? { closeReason: "Not paid in time" } : {}),
      });
      n++;
    }
  }

  // A complaint on one recent delivered order, and a withdrawal request per reseller
  const recent: any = await Order.findOne({ paymentStatus: "success", deliveryStatus: "delivered", finalAt: { $gt: new Date() } });
  if (recent) await (Complaint as any).create({ orderId: recent._id, code: recent.code, reason: "damaged", message: "The box was dented", status: "open" }).catch((e) => console.log("complaint skipped:", e.message));
  for (const r of (await ResellerProfile.find({}).lean()) as any[]) {
    await (Payout as any).create({
      resellerId: r._id, amount: 2000, fee: 30, net: 1970, status: "requested",
      payoutTo: { method: "momo", network: "MTN", accountName: r.name || "Reseller", accountNumber: "0240000000" },
    }).catch((e) => console.log("payout skipped:", e.message));
  }
  console.log(`Seeded ${n} orders, a complaint and a withdrawal request per reseller.`);
  await disconnectMongo();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
