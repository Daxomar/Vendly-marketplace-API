// Public stores and the vendor directory: what customers and visitors see (Stage 2)
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin } from "./helpers.js";
import { redis } from "../src/db/redis.js";

let seed: Awaited<ReturnType<typeof startTestApp>>;
const customer = () => newClient(); // no login, like a real customer

beforeAll(async () => {
  seed = await startTestApp();
});
afterAll(stopTestApp);

describe("a store page", () => {
  it("shows the reseller's brand and the store's categories", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets");
    expect(res.status).toBe(200);
    expect(res.body.data.storeTitle).toBe("Ama's Gadgets");
    expect(res.body.data.branding.storeName).toBe("Ama's Picks");
    expect(res.body.data.categories.map((c: any) => c.slug)).toEqual(["phones-accessories"]);
  });

  it("works with any letter case in the link", async () => {
    expect((await customer().get("/api/v1/store/7kq3mx/Gadgets")).status).toBe(200);
  });

  it("caches the store in Redis", async () => {
    await customer().get("/api/v1/store/7KQ3MX/gadgets");
    expect(await redis.exists("store:7KQ3MX:gadgets")).toBe(1);
  });

  it("missing stores return STORE_NOT_FOUND", async () => {
    expect((await customer().get("/api/v1/store/7KQ3MX/nope")).body.code).toBe("STORE_NOT_FOUND");
    expect((await customer().get("/api/v1/store/NOBODY1/gadgets")).body.code).toBe("STORE_NOT_FOUND");
    expect((await customer().get("/api/v1/store/R8TZ2H/gadgets")).body.code).toBe("STORE_NOT_FOUND"); // Kofi hasn't joined
  });
});

describe("store products and prices", () => {
  it("lists only this vendor's products", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products?limit=50");
    expect(res.body.meta.total).toBe(6);
    expect(res.body.data.every((p: any) => p.category.slug === "phones-accessories")).toBe(true);
  });

  it("uses Ama's price where she set one, base price elsewhere", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products/iphone-15");
    const byLabel = Object.fromEntries(res.body.data.variants.map((v: any) => [v.label, v.price]));
    expect(byLabel["128GB / Black"]).toBe(990000); // Ama's ₵9,900
    expect(byLabel["128GB / Blue"]).toBe(950000); // base ₵9,500
    expect(byLabel["256GB / Black"]).toBe(1100000); // base ₵11,000
    expect(res.body.data.priceFrom).toBe(950000);
  });

  it("never shows vendor prices, base prices or the vendor's name", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products?limit=50");
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("basePrice");
    expect(text).not.toContain("vendorPrice");
    expect(text).not.toContain("TechHub");
  });

  it("shows sold-out variants as unavailable", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products/clear-phone-case");
    const black = res.body.data.variants.find((v: any) => v.label === "Black");
    expect(black.available).toBe(0);
    expect(res.body.data.inStock).toBe(true); // the clear one is in stock
  });

  it("searches by title or brand", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products?q=samsung");
    expect(res.body.data.map((p: any) => p.title).sort()).toEqual(["Samsung Galaxy A15", "USB-C Fast Charger 25W"]);
  });

  it("a product from another vendor isn't in this store", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets/products/ankara-wrap-dress");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("PRODUCT_NOT_FOUND");
  });
});

describe("changes show up immediately (cache refresh)", () => {
  it("branding changes appear on the store", async () => {
    await customer().get("/api/v1/store/7KQ3MX/gadgets"); // cache it
    const ama = await signIn("ama@vendly.local");
    await ama.patch("/api/v1/reseller/store-config", { branding: { tagline: "New drops every Friday" } });
    const res = await customer().get("/api/v1/store/7KQ3MX/gadgets");
    expect(res.body.data.branding.tagline).toBe("New drops every Friday");
  });

  it("a suspended vendor's stores close at once, and reopen on approval", async () => {
    const admin = await signInAdmin();
    const techHubId = seed.vendors.techHub._id.toString();
    await customer().get("/api/v1/store/7KQ3MX/gadgets"); // cache it

    await admin.patch(`/api/v1/admin/vendors/${techHubId}/status`, { status: "suspended" });
    const closed = await customer().get("/api/v1/store/7KQ3MX/gadgets/products");
    expect(closed.status).toBe(403);
    expect(closed.body.code).toBe("STORE_UNAVAILABLE");
    // Ama's other store is unaffected
    expect((await customer().get("/api/v1/store/7KQ3MX/fashion")).status).toBe(200);
    // Ama's dashboard shows the store as suspended (red dot), and the vendor stays in her Joined tab
    const ama = await signIn("ama@vendly.local");
    const stores = (await ama.get("/api/v1/reseller/stores")).body.data;
    expect(Object.fromEntries(stores.map((s: any) => [s.storeSlug, s.storeStatus]))).toEqual({ gadgets: "suspended", fashion: "open" });
    const joined = (await ama.get("/api/v1/reseller/vendors?tab=joined")).body.data;
    expect(joined.find((v: any) => v.businessName === "TechHub")).toMatchObject({ canJoin: false, store: { storeStatus: "suspended" } });

    await admin.patch(`/api/v1/admin/vendors/${techHubId}/status`, { status: "approved" });
    expect((await customer().get("/api/v1/store/7KQ3MX/gadgets")).status).toBe(200);
  });
});

describe("a reseller's page of stores", () => {
  it("lists Ama's open stores with their links", async () => {
    const res = await customer().get("/api/v1/store/7KQ3MX");
    expect(res.body.data.stores.map((s: any) => s.storeSlug)).toEqual(["gadgets", "fashion"]);
    expect(res.body.data.stores[0].storeUrl).toBe("http://localhost:3000/s/7KQ3MX/gadgets");
  });
});

describe("the vendor directory (landing page)", () => {
  it("lists approved vendors with product counts and join links", async () => {
    const res = await customer().get("/api/v1/vendors");
    expect(res.body.data.map((v: any) => [v.businessName, v.productCount])).toEqual([
      ["GlowBeauty", 4],
      ["KickStep", 4],
      ["SoundCity", 4],
      ["StyleCo", 6],
      ["TechHub", 6],
    ]);
    expect(res.body.data[4].joinUrl).toBe("http://localhost:3000/join/TECHHUB");
  });

  it("filters by category", async () => {
    const res = await customer().get("/api/v1/vendors?category=fashion");
    expect(res.body.data.map((v: any) => v.businessName)).toEqual(["KickStep", "StyleCo"]);
  });

  it("shows a vendor's page with sample photos but no prices", async () => {
    const res = await customer().get("/api/v1/vendors/techhub");
    expect(res.body.data.sampleProducts.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toMatch(/price/i);
  });
});

describe("guessing store links", () => {
  it("blocks an IP after 30 unknown stores, even for a real store, then lets it back in", async () => {
    const keys = await redis.keys("miss:store:*");
    if (keys.length) await redis.del(...keys);

    for (let i = 0; i < 30; i++) {
      expect((await customer().get(`/api/v1/store/ZZZZ${i}`)).body.code).toBe("STORE_NOT_FOUND");
    }
    const blocked = await customer().get("/api/v1/store/7KQ3MX/gadgets");
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");

    // The block lasts until the window ends (here: we clear it)
    await redis.del(...(await redis.keys("miss:store:*")));
    expect((await customer().get("/api/v1/store/7KQ3MX/gadgets")).status).toBe(200);
  });

  it("doesn't count real stores or other errors", async () => {
    for (let i = 0; i < 40; i++) await customer().get("/api/v1/store/7KQ3MX/gadgets");
    expect(await redis.keys("miss:store:*")).toEqual([]);
  });
});
