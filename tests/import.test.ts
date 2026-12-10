// CSV import: TechHub checks a file (nothing saved), then imports it. Same SKU = update,
// same name = new option, anything else = a new hidden product. Bad rows are skipped.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, signIn, type Client } from "./helpers.js";

let techhub: Client;
let existingSku: string, existingStock: number, existingTitle: string;

beforeAll(async () => {
  await startTestApp();
  techhub = await signIn("techhub@vendly.local");
  const first = (await techhub.get("/api/v1/vendor/products?limit=1")).body.data[0];
  const product = (await techhub.get(`/api/v1/vendor/products/${first.id}`)).body.data;
  existingTitle = product.title;
  existingSku = product.variants[0].sku;
  existingStock = product.variants[0].stock;
});
afterAll(stopTestApp);

const rows = () => [
  { row: 2, name: existingTitle, option: "", sku: existingSku, price: "9,000", stock: "3", category: "" },
  { row: 3, name: "Laptop Stand", option: "Silver", sku: "TH-STAND-1", price: "150", stock: "20", category: "Phones & Accessories" },
  { row: 4, name: "Laptop Stand", option: "Black", sku: "TH-STAND-2", price: "150", stock: "10", category: "Phones & Accessories" },
  { row: 5, name: "Phone Tripod", sku: "TH-TRIPOD", price: "80", stock: "5", category: "Phone stuffs" },
  { row: 6, name: "Ring Light", sku: "TH-RING", price: "1,2OO", stock: "4", category: "Phones & Accessories" },
  { row: 7, name: "Car Holder", sku: "TH-STAND-1", price: "40", stock: "8", category: "Phones & Accessories" },
];

describe("CSV import", () => {
  it("checks every row without saving anything", async () => {
    const res = await techhub.post("/api/v1/vendor/products/import/check", { mode: "add", rows: rows() });
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: any) => r.action)).toEqual(["update", "new_product", "new_option", "skip", "skip", "skip"]);
    expect(res.body.data[0].stockAfter).toBe(existingStock + 3); // "add" mode
    expect(res.body.data[3].problem).toMatch(/Phone stuffs/);
    expect(res.body.data[4].problem).toMatch(/isn't a number/);
    expect(res.body.data[5].problem).toMatch(/row 3/);
    const list = (await techhub.get("/api/v1/vendor/products?q=Laptop")).body.data;
    expect(list).toHaveLength(0);
  });

  it("imports the good rows: updates, a new hidden product with two options, prices in pesewas", async () => {
    const res = await techhub.post("/api/v1/vendor/products/import", { mode: "set", rows: rows() });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ created: 1, updated: 1, options: 1, skipped: 3 });

    const stand = (await techhub.get("/api/v1/vendor/products?q=Laptop")).body.data[0];
    const full = (await techhub.get(`/api/v1/vendor/products/${stand.id}`)).body.data;
    expect(full.status).toBe("draft"); // no photo yet
    expect(full.variants.map((v: any) => [v.label, v.sku, v.vendorPrice, v.stock])).toEqual([
      ["Silver", "TH-STAND-1", 15000, 20],
      ["Black", "TH-STAND-2", 15000, 10],
    ]);
  });

  it("the same file again only updates (set mode never doubles stock)", async () => {
    const res = await techhub.post("/api/v1/vendor/products/import", { mode: "set", rows: rows().slice(0, 3) });
    expect(res.body.data).toMatchObject({ created: 0, updated: 3, options: 0 });
    const stand = (await techhub.get("/api/v1/vendor/products?q=Laptop")).body.data;
    expect(stand).toHaveLength(1);
  });

  it("refuses a file with no rows", async () => {
    const res = await techhub.post("/api/v1/vendor/products/import", { mode: "set", rows: [] });
    expect(res.status).toBe(400);
  });
});
