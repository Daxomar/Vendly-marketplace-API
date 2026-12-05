// npm run seed
// WIPES the local database and fills it with test data (see seedData.ts):
//   1 admin · 4 categories · 5 vendors with products (TechHub, StyleCo, GlowBeauty, SoundCity, KickStep) · 2 resellers
// Safe to run again whenever things get messy. Refuses to run in production.
import { env } from "../config/env.js";
import { connectMongo, disconnectMongo } from "../db/mongo.js";
import { connectRedis, disconnectRedis } from "../db/redis.js";
import { seedDatabase, PASSWORD } from "./seedData.js";
import { SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } from "./seedLogins.js";

if (env.isProduction) {
  console.error("❌ Refusing to seed: NODE_ENV is production");
  process.exit(1);
}

async function main() {
  console.log("🌱 Seeding Vendly (this wipes the local database)...");
  await connectMongo();
  await connectRedis();

  const { counts, vendors } = await seedDatabase();

  const front = env.FRONTEND_URL;
  console.log("\n✅ Done\n");
  console.log(`Categories: ${counts.categories} · Products: ${counts.products} · Variants: ${counts.variants}`);
  console.log(`Ama has set her own price on ${counts.amaPrices} TechHub items (the rest sell at base price)\n`);
  console.log("Logins (all emails are pre-verified):");
  console.table([
    { role: "admin", email: SEED_ADMIN_EMAIL, password: SEED_ADMIN_PASSWORD, notes: "" },
    { role: "vendor", email: "techhub@vendly.local", password: PASSWORD, notes: `TechHub · join code ${vendors.techHub.vendorCode}` },
    { role: "vendor", email: "styleco@vendly.local", password: PASSWORD, notes: `StyleCo · join code ${vendors.styleCo.vendorCode}` },
    { role: "vendor", email: "glowbeauty@ / soundcity@ / kickstep@vendly.local", password: PASSWORD, notes: "3 more vendors, nobody joined" },
    { role: "reseller", email: "ama@vendly.local", password: PASSWORD, notes: "7KQ3MX · joined TechHub + StyleCo" },
    { role: "reseller", email: "kofi@vendly.local", password: PASSWORD, notes: "R8TZ2H · no vendors yet" },
  ]);
  console.log("Try the stores (API):");
  console.log(`  http://localhost:${env.PORT}/api/v1/store/7KQ3MX/gadgets/products`);
  console.log(`  http://localhost:${env.PORT}/api/v1/store/7KQ3MX/fashion/products`);
  console.log(`Customer links (once the frontend is ready): ${front}/s/7KQ3MX/gadgets · ${front}/s/7KQ3MX/fashion\n`);

  await disconnectRedis();
  await disconnectMongo();
}

main().catch(async (err) => {
  console.error("❌ Seed failed:", err);
  await disconnectRedis().catch(() => {});
  await disconnectMongo().catch(() => {});
  process.exit(1);
});
