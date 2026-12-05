// Explore products: a vendor's shop as a reseller sees it, before and after joining.
// Each test reads like a manual check.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, signIn, type Client } from "./helpers.js";

let seed: Awaited<ReturnType<typeof startTestApp>>;
let ama: Client, kofi: Client, techhub: Client;
let gadgetsId: string;

beforeAll(async () => {
  seed = await startTestApp();
  [ama, kofi, techhub] = await Promise.all([signIn("ama@vendly.local"), signIn("kofi@vendly.local"), signIn("techhub@vendly.local")]);
  gadgetsId = (await ama.get("/api/v1/reseller/stores")).body.data.find((s: any) => s.storeSlug === "gadgets").membershipId;
});
afterAll(stopTestApp);

describe("before joining (Kofi)", () => {
  it("shows the vendor, with a Join button and no store", async () => {
    const res = await kofi.get("/api/v1/reseller/vendors/techhub");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ businessName: "TechHub", status: "open", joined: false, canJoin: true, store: null });
    expect(res.body.data.productCount).toBeGreaterThan(0);
  });

  it("lists products at base prices only: no profit, never the vendor's price", async () => {
    const res = await kofi.get("/api/v1/reseller/vendors/techhub/products");
    expect(res.status).toBe(200);
    const card = res.body.data[0];
    expect(card).toHaveProperty("basePrice.min");
    expect(card).not.toHaveProperty("profit");
    expect(res.body.meta.profitCounts).toBeNull();
    expect(JSON.stringify(res.body)).not.toMatch(/vendorPrice|margin/);
  });

  it("opens a product read-only", async () => {
    const res = await kofi.get("/api/v1/reseller/vendors/techhub/products/iphone-15");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ joined: false, slug: "iphone-15" });
    expect(res.body.data).not.toHaveProperty("membershipId");
    expect(res.body.data.variants[0]).not.toHaveProperty("profit");
  });

  it("404s an unknown vendor or product", async () => {
    expect((await kofi.get("/api/v1/reseller/vendors/nope")).body.code).toBe("VENDOR_NOT_FOUND");
    expect((await kofi.get("/api/v1/reseller/vendors/techhub/products/nope")).body.code).toBe("PRODUCT_NOT_FOUND");
  });
});

describe("after joining (Ama)", () => {
  it("shows her store link and a ready caption", async () => {
    const store = (await ama.get("/api/v1/reseller/vendors/techhub")).body.data.store;
    expect(store.storeUrl).toMatch(/\/s\/7KQ3MX\/gadgets$/);
    expect(store.caption).toContain(store.storeUrl);
    expect(store.productsWithProfit).toBe(3); // the three products she priced in the seed
  });

  it("shows what she earns on each product, and filters by profit", async () => {
    const all = await ama.get("/api/v1/reseller/vendors/techhub/products?limit=48");
    const iphone = all.body.data.find((c: any) => c.slug === "iphone-15");
    expect(iphone).toMatchObject({ hasProfit: true, needsUpdate: false });
    expect(iphone.profit.max).toBe(40000); // +₵400 on the 128GB Black
    const { all: total, none, has } = all.body.meta.profitCounts;
    expect(none + has).toBe(total);

    const without = await ama.get("/api/v1/reseller/vendors/techhub/products?profit=none&limit=48");
    expect(without.body.data.every((c: any) => !c.hasProfit)).toBe(true);
    expect(without.body.meta.total).toBe(none);
  });

  it("searches, filters by category and sorts by price", async () => {
    const found = await ama.get("/api/v1/reseller/vendors/techhub/products?q=iphone");
    expect(found.body.data.map((c: any) => c.slug)).toContain("iphone-15");
    expect(found.body.data.every((c: any) => /iphone/i.test(c.title))).toBe(true);

    const cheap = (await ama.get("/api/v1/reseller/vendors/techhub/products?sort=price-asc&limit=48")).body.data;
    const prices = cheap.map((c: any) => c.basePrice.min);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));

    const chip = (await ama.get("/api/v1/reseller/vendors/techhub/products")).body.meta.categories[0];
    const inChip = await ama.get(`/api/v1/reseller/vendors/techhub/products?category=${chip.slug}&limit=48`);
    expect(inChip.body.meta.total).toBe(chip.count);
  });

  it("product page: her profit, the next product to price, and previous/next", async () => {
    const p = (await ama.get("/api/v1/reseller/vendors/techhub/products/iphone-15")).body.data;
    expect(p.membershipId).toBe(gadgetsId);
    expect(p.productUrl).toMatch(/\/s\/7KQ3MX\/gadgets\/p\/iphone-15$/);
    expect(p.nextNoProfit).toHaveProperty("slug");
    expect(p.noProfitCount).toBeGreaterThan(0);
    expect(p.previous === null || typeof p.previous.slug === "string").toBe(true);
  });

  it("flags a price the vendor's new price has overtaken", async () => {
    const product = seed.techItems[0]; // iPhone: Ama's own ₵9,900 on the 128GB Black
    const variant = product.variants[0];
    await techhub.patch(`/api/v1/vendor/products/${product.product._id}/variants/${variant._id}`, { vendorPrice: 950000 }); // base → ₵10,450

    const p = (await ama.get("/api/v1/reseller/vendors/techhub/products/iphone-15")).body.data;
    const v = p.variants.find((x: any) => x.id === variant._id.toString());
    expect(v).toMatchObject({ needsUpdate: true, profit: 0 });
    expect(v.customerPrice).toBe(v.basePrice); // the customer pays the base, never less
    expect(p.needsUpdate).toBe(true);
  });
});

describe("first profit ever", () => {
  it("is true once, the first time a reseller earns anything", async () => {
    const vendor = (await kofi.get("/api/v1/reseller/vendors/techhub")).body.data;
    const joined = await kofi.post("/api/v1/reseller/memberships", { vendorId: vendor.id });
    const membershipId = joined.body.data.membershipId;

    const first = await kofi.put(`/api/v1/reseller/stores/${membershipId}/products/iphone-15/price`, { markup: 20000 });
    expect(first.status).toBe(200);
    expect(first.body.data.firstProfit).toBe(true);

    const again = await kofi.put(`/api/v1/reseller/stores/${membershipId}/products/samsung-galaxy-a15/price`, { markup: 10000 });
    expect(again.body.data.firstProfit).toBe(false);
  });
});
