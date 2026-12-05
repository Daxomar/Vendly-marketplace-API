// Stage 3: vendors manage products, admins set base prices, resellers set their prices and
// get a share kit, and customers see the right price. Each test reads like a manual check.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, type Client } from "./helpers.js";

let seed: Awaited<ReturnType<typeof startTestApp>>;
let techhub: Client, styleco: Client, ama: Client, kofi: Client, admin: Client;
let gadgetsId: string, fashionId: string;
const customer = () => newClient();

beforeAll(async () => {
  seed = await startTestApp();
  [techhub, styleco, ama, kofi, admin] = await Promise.all([
    signIn("techhub@vendly.local"),
    signIn("styleco@vendly.local"),
    signIn("ama@vendly.local"),
    signIn("kofi@vendly.local"),
    signInAdmin(),
  ]);
  const stores = (await ama.get("/api/v1/reseller/stores")).body.data;
  gadgetsId = stores.find((s: any) => s.storeSlug === "gadgets").membershipId;
  fashionId = stores.find((s: any) => s.storeSlug === "fashion").membershipId;
});
afterAll(stopTestApp);

const phonesCategory = () => seed.categories["phones-accessories"]._id.toString();

describe("a vendor's products", () => {
  let productId: string;

  it("creates a product with variants; base price = vendor price + 10%, rounded up to ₵1", async () => {
    const res = await techhub.post("/api/v1/vendor/products", {
      title: "Smart Watch S2",
      categoryId: phonesCategory(),
      brand: "Oraimo",
      description: "Heart rate, steps, 7-day battery.",
      images: [{ url: "https://res.cloudinary.com/demo/image/upload/watch.jpg", publicId: "watch" }],
      variantOptions: [{ name: "Colour", values: ["Black", "Silver"] }],
      variants: [
        { options: { Colour: "Black" }, vendorPrice: 35000, stock: 4 }, // ₵350
        { options: { Colour: "Silver" }, vendorPrice: 35050, stock: 2 }, // ₵350.50
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.slug).toBe("smart-watch-s2");
    expect(res.body.data.variants.map((v: any) => v.label)).toEqual(["Black", "Silver"]);
    expect(res.body.data.variants[0].sku).toBe("TECHHUB-SMART-WATCH-S2-1");
    productId = res.body.data.id;

    // The admin sees the base prices: ₵385.00 and ₵385.55 → ₵386.00
    const asAdmin = (await admin.get(`/api/v1/admin/products/${productId}`)).body.data;
    expect(asAdmin.variants.map((v: any) => v.basePrice)).toEqual([38500, 38600]);
    expect(asAdmin.variants[0].margin).toBe(3500);
    expect(asAdmin.vendor.businessName).toBe("TechHub");
  });

  it("never shows the vendor Vendly's base price or margin", async () => {
    const res = await techhub.get(`/api/v1/vendor/products/${productId}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/basePrice|margin/);
    expect(res.body.data.variants[0].vendorPrice).toBe(35000);
  });

  it("lists only my own products", async () => {
    const mine = (await techhub.get("/api/v1/vendor/products?limit=50")).body;
    expect(mine.data.every((p: any) => p.category?.slug === "phones-accessories")).toBe(true);
    expect(mine.meta.total).toBe(7); // 6 seeded + the watch
    expect((await styleco.get(`/api/v1/vendor/products/${productId}`)).body.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("rejects options the product doesn't have, and duplicate variants", async () => {
    const bad = await techhub.post(`/api/v1/vendor/products/${productId}/variants`, { options: { Colour: "Gold" }, vendorPrice: 35000 });
    expect(bad.body.code).toBe("VARIANT_OPTIONS_MISMATCH");
    const dup = await techhub.post(`/api/v1/vendor/products/${productId}/variants`, { options: { Colour: "Black" }, vendorPrice: 35000 });
    expect(dup.body.code).toBe("DUPLICATE_VARIANT");
  });

  it("rejects a category that doesn't exist and money with decimals", async () => {
    const res = await techhub.post("/api/v1/vendor/products", {
      title: "Ghost",
      categoryId: "0123456789abcdef01234567",
      variants: [{ vendorPrice: 1000 }],
    });
    expect(res.body.code).toBe("CATEGORY_NOT_FOUND");
    const decimals = await techhub.post("/api/v1/vendor/products", { title: "Half", categoryId: phonesCategory(), variants: [{ vendorPrice: 10.5 }] });
    expect(decimals.status).toBe(400);
  });

  it("a SKU can only be used once across Vendly", async () => {
    const res = await styleco.post("/api/v1/vendor/products", {
      title: "Copycat",
      categoryId: seed.categories["fashion"]._id.toString(),
      variants: [{ vendorPrice: 1000, sku: "TECHHUB-SMART-WATCH-S2-1" }],
    });
    expect(res.body.code).toBe("SKU_TAKEN");
    // ...and nothing half-made is left behind
    const list = (await styleco.get("/api/v1/vendor/products?q=Copycat")).body;
    expect(list.meta.total).toBe(0);
  });

  it("raising the vendor price moves the automatic base price with it", async () => {
    const product = (await techhub.get(`/api/v1/vendor/products/${productId}`)).body.data;
    await techhub.patch(`/api/v1/vendor/products/${productId}/variants/${product.variants[0].id}`, { vendorPrice: 40000 });
    const asAdmin = (await admin.get(`/api/v1/admin/products/${productId}`)).body.data;
    expect(asAdmin.variants[0].basePrice).toBe(44000);
  });

  it("archiving hides it from the vendor list and from stores", async () => {
    const res = await techhub.delete(`/api/v1/vendor/products/${productId}`);
    expect(res.body.data.status).toBe("archived");
    expect((await techhub.get("/api/v1/vendor/products?q=Smart")).body.meta.total).toBe(0);
    expect((await customer().get("/api/v1/store/7KQ3MX/gadgets/products/smart-watch-s2")).body.code).toBe("PRODUCT_NOT_FOUND");
  });
});

describe("base prices (admin)", () => {
  it("an admin can set a base price by hand, but never below the vendor price", async () => {
    const iphone = seed.techItems[0].variants[2]; // 256GB Black: vendor ₵10,500, base ₵11,000
    const low = await admin.patch(`/api/v1/admin/variants/${iphone._id}/base-price`, { basePrice: 1000000 });
    expect(low.body.code).toBe("BASE_BELOW_VENDOR_PRICE");

    const res = await admin.patch(`/api/v1/admin/variants/${iphone._id}/base-price`, { basePrice: 1120000 });
    const v = res.body.data.variants.find((x: any) => x.id === iphone._id.toString());
    expect(v.basePrice).toBe(1120000);
    expect(v.basePriceLocked).toBe(true);

    // null goes back to automatic: ₵10,500 + 10% = ₵11,550
    const back = await admin.patch(`/api/v1/admin/variants/${iphone._id}/base-price`, { basePrice: null });
    expect(back.body.data.variants.find((x: any) => x.id === iphone._id.toString()).basePrice).toBe(1155000);
  });

  it("vendors and resellers can't use admin product routes", async () => {
    expect((await techhub.get("/api/v1/admin/products")).status).toBe(403);
    expect((await ama.get("/api/v1/admin/products")).status).toBe(403);
  });
});

describe("a reseller's catalogue and prices", () => {
  it("shows base price, my price and what I keep, but never the vendor price", async () => {
    const res = await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/iphone-15`);
    expect(res.status).toBe(200);
    const black128 = res.body.data.variants.find((v: any) => v.label === "128GB / Black");
    expect(black128).toMatchObject({ basePrice: 950000, override: 990000, yourPrice: 990000, customerPrice: 990000, profit: 40000 });
    expect(res.body.data.productUrl).toMatch(/\/s\/7KQ3MX\/gadgets\/p\/iphone-15$/);
    expect(JSON.stringify(res.body)).not.toMatch(/vendorPrice|margin/);
  });

  it("a markup adds the same profit to every variant", async () => {
    const res = await ama.put(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set/price`, { markup: 4000 });
    expect(res.status).toBe(200);
    expect(res.body.data.markup).toBe(4000);
    expect(res.body.data.variants.every((v: any) => v.profit === 4000 && v.customerPrice === v.basePrice + 4000)).toBe(true);

    // Customers see the same prices in the store
    const store = (await customer().get("/api/v1/store/7KQ3MX/fashion/products/mens-kaftan-set")).body.data;
    expect(store.variants.map((v: any) => v.price)).toEqual(res.body.data.variants.map((v: any) => v.customerPrice));
  });

  it("a per-variant price overrides the markup for that variant only", async () => {
    const product = (await ama.get(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set`)).body.data;
    const xl = product.variants.find((v: any) => v.label === "XL");
    const res = await ama.put(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set/price`, {
      overrides: [{ variantId: xl.id, price: xl.basePrice + 7000 }],
    });
    const after = res.body.data.variants;
    expect(after.find((v: any) => v.label === "XL").profit).toBe(7000);
    expect(after.find((v: any) => v.label === "M").profit).toBe(4000);
  });

  it("can't price below the base price, and null removes a price", async () => {
    const product = (await ama.get(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set`)).body.data;
    const m = product.variants.find((v: any) => v.label === "M");
    const low = await ama.put(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set/price`, { overrides: [{ variantId: m.id, price: m.basePrice - 1 }] });
    expect(low.body.code).toBe("PRICE_BELOW_BASE");

    const cleared = await ama.put(`/api/v1/reseller/stores/${fashionId}/products/mens-kaftan-set/price`, { markup: null });
    expect(cleared.body.data.markup).toBeNull();
    expect(cleared.body.data.variants.find((v: any) => v.label === "M").profit).toBe(0);
    expect(cleared.body.data.variants.find((v: any) => v.label === "XL").profit).toBe(7000); // the override stays
  });

  it("if the base price rises above my price, the customer pays base and I keep ₵0 (never negative)", async () => {
    const earbuds = seed.techItems[2].variants[0]; // Ama asks ₵330 on base ₵280
    await admin.patch(`/api/v1/admin/variants/${earbuds._id}/base-price`, { basePrice: 35000 });
    const v = (await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/wireless-earbuds-pro`)).body.data.variants[0];
    expect(v).toMatchObject({ basePrice: 35000, yourPrice: 33000, customerPrice: 35000, profit: 0 });
  });

  it("variants from another product can't be priced through this one", async () => {
    const otherVariant = seed.techItems[0].variants[0]._id.toString();
    const res = await ama.put(`/api/v1/reseller/stores/${gadgetsId}/products/wireless-earbuds-pro/price`, { overrides: [{ variantId: otherVariant, price: 99999999 }] });
    expect(res.body.code).toBe("VARIANT_NOT_FOUND");
  });

  it("only works in my own stores", async () => {
    expect((await kofi.get(`/api/v1/reseller/stores/${gadgetsId}/products`)).body.code).toBe("STORE_NOT_FOUND");
    expect((await kofi.put(`/api/v1/reseller/stores/${gadgetsId}/products/iphone-15/price`, { markup: 100 })).body.code).toBe("STORE_NOT_FOUND");
  });

  it("lists the store's products with what I earn on each", async () => {
    const res = await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products?limit=50`);
    expect(res.status).toBe(200);
    expect(res.body.meta.storeUrl).toMatch(/\/s\/7KQ3MX\/gadgets$/);
    const iphone = res.body.data.find((p: any) => p.slug === "iphone-15");
    expect(iphone.profitTo).toBe(40000);
    expect(iphone.profitFrom).toBe(0);
  });
});

describe("the share kit", () => {
  it("gives the link, pictures and a ready caption with the customer price", async () => {
    const res = await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/power-bank-20000mah/share-kit`);
    expect(res.status).toBe(200);
    expect(res.body.data.priceLine).toBe("₵380");
    expect(res.body.data.caption).toContain("Power Bank 20000mAh");
    expect(res.body.data.caption).toContain("₵380");
    expect(res.body.data.caption).toContain(res.body.data.productUrl);
    expect(res.body.data.images.length).toBeGreaterThan(0);
  });

  it("says 'From' when variants have different prices, or names one variant if asked", async () => {
    const kit = (await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/iphone-15/share-kit`)).body.data;
    expect(kit.priceLine.startsWith("From ")).toBe(true);
    const iphone = (await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/iphone-15`)).body.data;
    const one = iphone.variants.find((v: any) => v.label === "128GB / Black");
    const single = (await ama.get(`/api/v1/reseller/stores/${gadgetsId}/products/iphone-15/share-kit?variantId=${one.id}`)).body.data;
    expect(single.title).toBe("iPhone 15 (128GB / Black)");
    expect(single.priceLine).toBe("₵9,900");
  });
});

describe("categories and uploads", () => {
  it("an admin adds and switches off categories", async () => {
    const res = await admin.post("/api/v1/admin/categories", { name: "Home & Kitchen", storeLabel: "Home" });
    expect(res.status).toBe(201);
    expect(res.body.data.slug).toBe("home-kitchen");
    await admin.patch(`/api/v1/admin/categories/${res.body.data._id}`, { isActive: false });
    const publicList = (await customer().get("/api/v1/categories")).body.data.map((c: any) => c.slug);
    expect(publicList).not.toContain("home-kitchen");
  });

  it("upload signing says clearly when Cloudinary isn't set up", async () => {
    const res = await techhub.post("/api/v1/vendor/uploads/signature");
    // Test servers have no Cloudinary keys; with keys this returns the signed fields
    expect([200, 503]).toContain(res.status);
    if (res.status === 503) expect(res.body.code).toBe("UPLOADS_NOT_CONFIGURED");
    else expect(res.body.data.fields.signature).toMatch(/^[a-f0-9]{40}$/);
  });
});
