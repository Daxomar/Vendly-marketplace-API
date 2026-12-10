// Splits the full Postman collection into smaller ones, one per audience.
// Why: Postman's free plan stops at 50 requests per collection, and the full
// collection has more. Keep editing vendly-api.postman_collection.json (the one
// source of truth), then run `npm run postman` to rebuild the files in split/.
//
// Saved ids (membershipId, productId...) live in the shared environment
// (vendly-local.postman_environment.json), so an id saved while signed in as the
// vendor is still there when you switch to the admin collection.
import { readFileSync, writeFileSync } from "node:fs";

const dir = new URL(".", import.meta.url);
const full = JSON.parse(readFileSync(new URL("vendly-api.postman_collection.json", dir), "utf8"));

const LIMIT = 50; // Postman free plan
const folder = (prefix) => {
  const f = full.item.find((i) => i.name.startsWith(prefix));
  if (!f) throw new Error(`No folder starting with "${prefix}"`);
  return f;
};

// Which folders go in which collection. Public and Auth go in every one so each
// collection can sign in and look up categories on its own.
const parts = [
  { file: "1-reseller-and-store", name: "Vendly API · 1 Reseller & store", folders: ["0.", "1.", "2.", "5."] },
  { file: "2-vendor", name: "Vendly API · 2 Vendor", folders: ["0.", "1.", "3."] },
  { file: "3-admin", name: "Vendly API · 3 Admin", folders: ["0.", "1.", "4."] },
  // Stage 4: checkout and the reseller's money; then the admin's orders and money
  { file: "4-checkout-and-money", name: "Vendly API · 4 Checkout & reseller money", folders: ["0.", "1.", "6.", "7."] },
  { file: "5-admin-orders", name: "Vendly API · 5 Admin orders & money", folders: ["0.", "1.", "8."] },
];

const countRequests = (items) => items.reduce((n, i) => n + (i.item ? countRequests(i.item) : 1), 0);

for (const part of parts) {
  const item = part.folders.map(folder);
  const count = countRequests(item);
  if (count > LIMIT) throw new Error(`${part.name} has ${count} requests (max ${LIMIT}). Split it further.`);

  const collection = {
    info: { ...full.info, name: part.name, description: `${full.info.description}\n\nBuilt from vendly-api.postman_collection.json by postman/split.mjs. Use with the "Vendly local" environment.` },
    // Only the addresses stay as collection variables (a fallback); ids live in the environment.
    variable: full.variable.filter((v) => ["baseUrl", "frontendUrl"].includes(v.key)),
    item,
  };
  delete collection.info._postman_id;
  writeFileSync(new URL(`split/${part.file}.postman_collection.json`, dir), JSON.stringify(collection, null, 2) + "\n");
  console.log(`${part.name}: ${count} requests`);
}

// The shared environment: every collection variable, plus any id a script saves.
const saved = [...JSON.stringify(full).matchAll(/pm\.environment\.set\(\\?["']([A-Za-z]+)/g)].map((m) => m[1]);
const keys = [...new Set([...full.variable.map((v) => v.key), ...saved])];
const environment = {
  name: "Vendly local",
  values: keys.map((key) => ({ key, value: full.variable.find((v) => v.key === key)?.value ?? "", enabled: true })),
};
writeFileSync(new URL("vendly-local.postman_environment.json", dir), JSON.stringify(environment, null, 2) + "\n");
console.log(`Environment "Vendly local": ${keys.join(", ")}`);
