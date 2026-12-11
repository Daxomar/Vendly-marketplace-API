// npm run seed:orders: run AFTER npm run seed. Places real orders through every reseller store,
// exactly as a customer would: the same quote → checkout → payment confirmation code the store uses.
// So each order touches everything a real purchase does: the store (reseller + vendor), her own
// prices, the delivery place and fee, price snapshots, stock (reserved, then taken), the payment
// fields. Every order stops at "paid, waiting for the vendor" (paymentStatus success, deliveryStatus
// waiting, step new): nobody has acted on it yet, so you can walk the whole journey by hand.
//
// Only Paystack is replaced, inside this script: no money moves and no internet is needed.
// Local only: refuses in production. Not used by the tests.
import { connectMongo, disconnectMongo } from "../db/mongo.js";
import { connectRedis, disconnectRedis } from "../db/redis.js";
import { env } from "../config/env.js";
import { paystack } from "../lib/payments/paystack.js";
import { Order, Product, Variant, VendorMembership } from "../models/index.js";
import { availableStock } from "../utils/pricing.js";
import * as checkout from "../modules/orders/checkout.service.js";

const ORDERS_PER_STORE = 4;
const CUSTOMERS = [
  { name: "Akosua Mensah", phone: "0244123456", address: "Osu, Oxford Street, near Koala" },
  { name: "Yaw Darko", phone: "0201234567", address: "East Legon, American House junction" },
  { name: "Efua Ansah", phone: "0551234567", address: "Legon campus, Akuafo Hall, room 112" },
  { name: "Kwesi Owusu", phone: "0277654321", address: "Madina, Zongo junction, opposite the pharmacy" },
  { name: "Abena Boateng", phone: "0249876543", address: "Spintex Road, Coca-Cola roundabout" },
  { name: "Kojo Asante", phone: "0509871234", address: "Kumasi, Adum, near the post office" },
];

// Stand-in for Paystack: the order is "paid" in full straight away, with Paystack's usual 1.95% fee
paystack.initialize = async () => ({ paymentUrl: "seed://paid" }) as any;
paystack.verify = async (reference: string) => {
  const order: any = await Order.findOne({ providerRef: reference }).lean();
  return { paid: true, amount: order.total, fee: Math.round(order.total * 0.0195) } as any;
};

const pick = <T,>(list: T[], i: number) => list[i % list.length];

async function main() {
  if (env.isProduction) throw new Error("Refusing to seed orders in production");
  await connectMongo();
  await connectRedis(); // checkout reads the platform settings through the Redis cache

  const memberships: any[] = await VendorMembership.find({ status: "approved" }).lean();
  if (!memberships.length) throw new Error("No stores found: run npm run seed first");
  let placed = 0, n = 0;
  const links: string[] = []; // the customer's private order pages

  for (const m of memberships) {
    const store = { resellerId: String(m.resellerId), vendorId: String(m.vendorId), membershipId: String(m._id), storeTitle: m.storeTitle };
    const places = await checkout.deliveryChoices(m.vendorId);
    if (!places.length) { console.log(`- ${m.storeTitle}: no delivery places, skipped`); continue; }

    // What this store sells right now: active products, options with stock left
    const live = await Product.find({ vendorId: m.vendorId, status: "active" }).select("_id").lean();
    const variants: any[] = (await Variant.find({ vendorId: m.vendorId, isActive: true, productId: { $in: live.map((p) => p._id) } }).lean())
      .filter((v) => availableStock(v) > 0);
    if (!variants.length) { console.log(`- ${m.storeTitle}: nothing in stock, skipped`); continue; }

    for (let i = 0; i < ORDERS_PER_STORE; i++, n++) {
      // One or two different items per order, one of each
      const items = [{ variantId: String(pick(variants, n)._id), qty: 1 }];
      const second = pick(variants, n + 3);
      if (n % 2 === 1 && String(second._id) !== items[0].variantId) items.push({ variantId: String(second._id), qty: 1 });
      const place: any = pick(places, n);
      try {
        const q: any = await checkout.quote(store as any, { items, locationId: place.id });
        const res: any = await checkout.checkout(store as any, {
          items, locationId: place.id, expectedTotal: q.total,
          customer: { ...pick(CUSTOMERS, n), note: "" }, deviceId: `seed-device-${n % 3}`,
        });
        const order: any = await Order.findOne({ code: res.orderCode }).lean();
        await checkout.confirmPayment(order.providerRef);
        placed++;
        links.push(`${m.storeTitle}: ${res.orderUrl}`);
      } catch (err: any) {
        console.log(`- ${m.storeTitle}: an order was skipped (${err.code || err.message})`);
      }
    }
    console.log(`✓ ${m.storeTitle}`);
  }

  console.log(`\nPlaced and paid ${placed} orders, all waiting for the vendor to start them.`);
  console.log("Find them in Admin → Orders (Pending) or as each vendor → Orders.\n\nWhat each customer sees (their private order page):");
  for (const l of links) console.log("  " + l);
  await disconnectMongo();
  await disconnectRedis();
}

main().catch(async (err) => {
  console.error(err);
  await disconnectMongo().catch(() => {});
  await disconnectRedis().catch(() => {});
  process.exit(1);
});
