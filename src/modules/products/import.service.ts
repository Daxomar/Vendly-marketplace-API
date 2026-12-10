// CSV IMPORT (vendor): many products at once. The browser reads the CSV and sends its rows; the
// API checks every row first (POST …/import/check, nothing saved), then applies the good ones
// (POST …/import). One row = one option. Matching, in order:
//   1. a SKU this vendor already has → update that option's price and stock
//   2. a product name this vendor already has → add the row as a new option of it
//   3. anything else → a new product, hidden (draft) until it has a photo
// Stock mode: "set" = the file's number is the new stock (a recount); "add" = extra stock to add
// (a delivery). Stock never goes below what unpaid checkouts hold: that row is flagged and kept
// at the held amount. An optional images column (URLs joined with |) replaces a product's photos;
// its old Cloudinary photos are deleted.
import { Category, Product, Variant } from "../../models/index.js";
import { deleteFiles, removedFiles } from "../../lib/cloudinary.js";
import { availableStock } from "../../utils/pricing.js";
import * as products from "./product.service.js";

export type ImportRow = { row: number; name: string; option?: string; sku?: string; price: string; stock: string; category?: string; images?: string };
type Mode = "set" | "add";

const clean = (s?: string) => (s || "").trim();
const key = (s: string) => s.trim().toLowerCase();

// Look at every row against what the vendor has now. Returns one result per row.
export async function checkImport(vendor: any, input: { mode: Mode; rows: ImportRow[] }) {
  const [variants, existingProducts, categories] = await Promise.all([
    Variant.find({ vendorId: vendor._id, isActive: true }).lean(),
    Product.find({ vendorId: vendor._id, status: { $ne: "archived" } }).select("title images").lean(),
    Category.find({ isActive: true }).select("name slug").lean(),
  ]);
  const bySku = new Map(variants.filter((v: any) => v.sku).map((v: any) => [v.sku.toUpperCase(), v]));
  const byTitle = new Map(existingProducts.map((p: any) => [key(p.title), p]));
  const categoryOf = (text: string) => categories.find((c: any) => key(c.name) === key(text) || c.slug === key(text));
  const seenSkus = new Map<string, number>();
  const newProducts = new Set<string>();

  return input.rows.map((r) => {
    const name = clean(r.name);
    const sku = clean(r.sku).toUpperCase();
    const priceCedis = Number(clean(r.price).replace(/,/g, ""));
    const stockInFile = Number(clean(r.stock));
    const base = { row: r.row, name, option: clean(r.option), sku };
    const skip = (problem: string) => ({ ...base, action: "skip", problem });

    if (name.length < 2) return skip("The name is missing.");
    if (!Number.isFinite(priceCedis) || priceCedis <= 0) return skip(`Price "${clean(r.price)}" isn't a number.`);
    if (!Number.isInteger(stockInFile) || stockInFile < 0) return skip(`Stock "${clean(r.stock)}" isn't a whole number.`);
    if (sku) {
      if (seenSkus.has(sku)) return skip(`SKU ${sku} is already used in row ${seenSkus.get(sku)}.`);
      seenSkus.set(sku, r.row);
    }
    const vendorPrice = Math.round(priceCedis * 100);
    const images = clean(r.images).split("|").map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u));

    const existing: any = sku && bySku.get(sku);
    if (existing) {
      const held = existing.reservedStock || 0;
      const wanted = input.mode === "add" ? existing.stock + stockInFile : stockInFile;
      const after = Math.max(wanted, held);
      return {
        ...base, action: "update", variantId: existing._id, productId: existing.productId, vendorPrice, images,
        now: availableStock(existing), file: stockInFile, stockAfter: after, held,
        flag: wanted < held ? `The file says ${stockInFile}, but ${held} ${held === 1 ? "is" : "are"} held in unpaid checkouts. Stock stays at ${held}.` : "",
      };
    }
    const product: any = byTitle.get(key(name));
    if (product) return { ...base, action: "new_option", productId: product._id, vendorPrice, images, now: null, file: stockInFile, stockAfter: stockInFile };

    const category: any = categoryOf(clean(r.category));
    if (!category) return skip(clean(r.category) ? `Category "${clean(r.category)}" doesn't exist. Use one from the list.` : "A new product needs a category.");
    const first = !newProducts.has(key(name));
    newProducts.add(key(name));
    return { ...base, action: first ? "new_product" : "new_option", newProductKey: key(name), categoryId: category._id, vendorPrice, images, now: null, file: stockInFile, stockAfter: stockInFile };
  });
}

// Check again, then apply the good rows in file order. Returns the counts and every row's result.
export async function runImport(vendor: any, input: { mode: Mode; rows: ImportRow[] }) {
  const results: any[] = await checkImport(vendor, input);
  const createdIds = new Map<string, string>(); // product name → id, for later rows of a new product
  const imagesDone = new Set<string>();
  let created = 0, updated = 0, options = 0;

  for (const r of results) {
    if (r.action === "skip") continue;
    try {
      const label = r.option || undefined;
      if (r.action === "update") {
        await products.updateVariant(vendor._id, String(r.productId), String(r.variantId), { vendorPrice: r.vendorPrice, stock: r.stockAfter });
        updated++;
      } else if (r.action === "new_product" && !createdIds.has(r.newProductKey)) {
        const p: any = await products.createProduct(vendor, {
          title: r.name, categoryId: String(r.categoryId), status: "draft",
          images: r.images.map((url: string) => ({ url })),
          variants: [{ label, sku: r.sku || undefined, vendorPrice: r.vendorPrice, stock: r.stockAfter }],
        });
        createdIds.set(r.newProductKey, String(p.id));
        if (r.images.length) imagesDone.add(String(p.id));
        created++;
      } else {
        const productId = r.productId ? String(r.productId) : createdIds.get(r.newProductKey);
        if (!productId) throw new Error("Its product wasn't created");
        await products.addVariant(vendor, productId, { label, sku: r.sku || undefined, vendorPrice: r.vendorPrice, stock: r.stockAfter } as any);
        r.productId = productId;
        options++;
      }
      // New photos for a product (first row that has them): replace, and delete the old files
      const productId = String(r.productId || createdIds.get(r.newProductKey));
      if (r.images.length && !imagesDone.has(productId)) {
        imagesDone.add(productId);
        const product: any = await Product.findOne({ _id: productId, vendorId: vendor._id });
        if (product) {
          const next = r.images.map((url: string) => ({ url }));
          const gone = removedFiles(product.images, next);
          product.images = next;
          await product.save();
          deleteFiles(gone);
        }
      }
      r.done = true;
    } catch (err: any) {
      r.action = "skip";
      r.problem = err?.message || "Couldn't be saved";
    }
  }
  return { created, updated, options, skipped: results.filter((r) => r.action === "skip").length, rows: results };
}
