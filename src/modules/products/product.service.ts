// PRODUCTS (Stage 3): vendors manage their catalogue; admins see everything and set base prices.
//
// Who sees which price (AGENTS.md → non-negotiables):
//   vendor   → vendorPrice only (what they receive). Never basePrice or reseller prices.
//   admin    → vendorPrice, basePrice and Vendly's margin.
//   reseller → basePrice (see resellerCatalog), never vendorPrice.
//   customer → only the final price (see store).
//
// Every vendor query is scoped by the logged-in vendor's id, never an id from the body.
import { deleteFiles, removedFiles } from "../../lib/cloudinary.js";
import { Product, Variant, Category } from "../../models/index.js";
import { badRequest, conflict, notFound } from "../../utils/AppError.js";
import { uniqueSlug } from "../../utils/slug.js";
import { availableStock, defaultBasePrice, nextBasePrice } from "../../utils/pricing.js";

type VariantInput = { options?: Record<string, string>; label?: string; sku?: string; vendorPrice: number; stock?: number };

// ── Views ──────────────────────────────────────────────────

function variantView(v: any, forAdmin: boolean) {
  const view: Record<string, unknown> = {
    id: v._id,
    label: v.label,
    options: v.options instanceof Map ? Object.fromEntries(v.options) : v.options || {},
    sku: v.sku,
    vendorPrice: v.vendorPrice,
    stock: v.stock,
    reservedStock: v.reservedStock || 0,
    available: availableStock(v),
    isActive: v.isActive,
  };
  if (forAdmin) {
    view.basePrice = v.basePrice;
    view.basePriceLocked = Boolean(v.basePriceLocked);
    view.margin = v.basePrice - v.vendorPrice; // Vendly's share per unit
  }
  return view;
}

function productView(p: any, variants: any[], forAdmin: boolean) {
  const own = variants.filter((v) => v.productId.toString() === p._id.toString());
  const active = own.filter((v) => v.isActive);
  const view: Record<string, unknown> = {
    id: p._id,
    slug: p.slug,
    title: p.title,
    brand: p.brand,
    description: p.description,
    images: p.images || [],
    videos: p.videos || [],
    category: p.categoryId?.name ? { id: p.categoryId._id, name: p.categoryId.name, slug: p.categoryId.slug } : null,
    attributes: p.attributes instanceof Map ? Object.fromEntries(p.attributes) : p.attributes || {},
    variantOptions: p.variantOptions || [],
    status: p.status,
    isFeatured: p.isFeatured,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    totalStock: active.reduce((sum, v) => sum + availableStock(v), 0),
    variants: own.map((v) => variantView(v, forAdmin)),
  };
  if (forAdmin) {
    view.vendor = p.vendorId?.businessName ? { id: p.vendorId._id, businessName: p.vendorId.businessName } : p.vendorId;
  }
  return view;
}

async function withVariants(products: any[], forAdmin: boolean) {
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) } }).sort({ createdAt: 1 }).lean();
  return products.map((p) => productView(p, variants, forAdmin));
}

// ── Checks and helpers ────────────────────────────────────

async function requireCategory(categoryId: string) {
  const category = await Category.findOne({ _id: categoryId, isActive: true });
  if (!category) throw badRequest("CATEGORY_NOT_FOUND", "Pick one of Vendly's categories");
  return category;
}

// Variant options must use the product's option names and values
function checkOptions(variantOptions: { name: string; values: string[] }[] | undefined, options: Record<string, string> = {}) {
  if (!variantOptions?.length) {
    if (Object.keys(options).length) throw badRequest("VARIANT_OPTIONS_MISMATCH", "Add the product's options (variantOptions) before using them on variants");
    return;
  }
  for (const [name, value] of Object.entries(options)) {
    const option = variantOptions.find((o) => o.name === name);
    if (!option || !option.values.includes(value)) {
      throw badRequest("VARIANT_OPTIONS_MISMATCH", `"${name}: ${value}" isn't one of this product's options`);
    }
  }
}

const labelFor = (input: { label?: string; options?: Record<string, string> }) =>
  input.label || Object.values(input.options || {}).join(" / ") || "Default";

// SKUs are unique across Vendly: TECHHUB-IPHONE-15-2. A vendor's own SKU is kept as typed (uppercase).
// `pending` holds SKUs picked earlier in the same request (not saved yet), so a batch never repeats one.
async function makeSku(vendor: any, productSlug: string, wanted?: string, pending = new Set<string>()) {
  if (wanted) {
    const sku = wanted.toUpperCase();
    if (pending.has(sku) || (await Variant.exists({ sku }))) throw conflict("SKU_TAKEN", `The SKU ${sku} is already used`);
    pending.add(sku);
    return sku;
  }
  const base = `${vendor.vendorCode || "V"}-${productSlug.slice(0, 16)}`.toUpperCase();
  let n = 1;
  while (pending.has(`${base}-${n}`) || (await Variant.exists({ sku: `${base}-${n}` }))) n++;
  pending.add(`${base}-${n}`);
  return `${base}-${n}`;
}

async function buildVariant(vendor: any, product: any, input: VariantInput, pendingSkus?: Set<string>) {
  return {
    productId: product._id,
    vendorId: vendor._id,
    options: input.options || {},
    label: labelFor(input),
    sku: await makeSku(vendor, product.slug, input.sku, pendingSkus),
    vendorPrice: input.vendorPrice,
    basePrice: defaultBasePrice(input.vendorPrice),
    stock: input.stock ?? 0,
  };
}

function noDuplicateLabels(labels: string[]) {
  const seen = new Set<string>();
  for (const l of labels.map((x) => x.toLowerCase())) {
    if (seen.has(l)) throw badRequest("DUPLICATE_VARIANT", `Two variants are both "${l}"`);
    seen.add(l);
  }
}

async function findVendorProduct(vendorId: any, productId: string) {
  const product = await Product.findOne({ _id: productId, vendorId });
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "Product not found");
  return product;
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── Vendor ────────────────────────────────────────────────

export async function listVendorProducts(vendorId: any, query: { status?: string; q?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = { vendorId };
  filter.status = query.status || { $ne: "archived" };
  if (query.q) filter.title = { $regex: escapeRegex(query.q), $options: "i" };

  const [products, total] = await Promise.all([
    Product.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).populate("categoryId", "name slug").lean(),
    Product.countDocuments(filter),
  ]);
  return { items: await withVariants(products, false), meta: { page: query.page, limit: query.limit, total } };
}

export async function getVendorProduct(vendorId: any, productId: string) {
  const product = await Product.findOne({ _id: productId, vendorId }).populate("categoryId", "name slug").lean();
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "Product not found");
  const [view] = await withVariants([product], false);
  return view;
}

export async function createProduct(vendor: any, input: any) {
  await requireCategory(input.categoryId);
  for (const v of input.variants) checkOptions(input.variantOptions, v.options);
  noDuplicateLabels(input.variants.map(labelFor));
  const wantedSkus = input.variants.map((v: VariantInput) => v.sku?.toUpperCase()).filter(Boolean);
  if (new Set(wantedSkus).size !== wantedSkus.length) throw badRequest("DUPLICATE_SKU", "Two variants have the same SKU");

  const slug = await uniqueSlug(input.title, async (s) => Boolean(await Product.exists({ vendorId: vendor._id, slug: s })));
  const { variants: variantInputs, ...fields } = input;
  const product = await Product.create({ ...fields, vendorId: vendor._id, slug, status: input.status || "active" });

  // If a variant fails (e.g. SKU taken), remove what was created so no half-product is left behind
  try {
    const docs = [];
    const pendingSkus = new Set<string>();
    for (const v of variantInputs) docs.push(await buildVariant(vendor, product, v, pendingSkus));
    await Variant.insertMany(docs);
  } catch (err) {
    await Variant.deleteMany({ productId: product._id });
    await product.deleteOne();
    throw err;
  }
  return getVendorProduct(vendor._id, product._id.toString());
}

export async function updateProduct(vendorId: any, productId: string, input: any) {
  const product = await findVendorProduct(vendorId, productId);
  if (input.categoryId) await requireCategory(input.categoryId);
  if (input.variantOptions) {
    const variants = await Variant.find({ productId: product._id, isActive: true });
    for (const v of variants) checkOptions(input.variantOptions, Object.fromEntries(v.options || new Map()));
  }
  // Photos and clips taken off the product are deleted from Cloudinary once the save worked
  const gone = {
    images: input.images ? removedFiles(product.images, input.images) : [],
    videos: input.videos ? removedFiles(product.videos, input.videos) : [],
  };
  // The slug (the link) stays the same when the title changes, so shared links keep working
  Object.assign(product, input);
  await product.save();
  deleteFiles(gone.images);
  deleteFiles(gone.videos, "video");
  return getVendorProduct(vendorId, productId);
}

// "Delete" archives: past orders still point at it. Its Status clips and every photo but the
// first are deleted from Cloudinary; the first stays, because order snapshots show it.
export async function archiveProduct(vendorId: any, productId: string) {
  const product = await findVendorProduct(vendorId, productId);
  const [first, ...rest] = product.images || [];
  const clips = product.videos || [];
  product.status = "archived";
  product.images = (first ? [first] : []) as any;
  product.videos = [] as any;
  await product.save();
  deleteFiles(rest);
  deleteFiles(clips, "video");
  return { id: product._id, status: product.status };
}

export async function addVariant(vendor: any, productId: string, input: VariantInput) {
  const product = await findVendorProduct(vendor._id, productId);
  checkOptions(product.variantOptions as any, input.options);
  const existing = await Variant.find({ productId: product._id, isActive: true }).select("label");
  noDuplicateLabels([...existing.map((v) => v.label), labelFor(input)]);
  await Variant.create(await buildVariant(vendor, product, input));
  return getVendorProduct(vendor._id, productId);
}

export async function updateVariant(vendorId: any, productId: string, variantId: string, input: any) {
  const product = await findVendorProduct(vendorId, productId);
  const variant = await Variant.findOne({ _id: variantId, productId: product._id, vendorId });
  if (!variant) throw notFound("VARIANT_NOT_FOUND", "Variant not found");

  if (input.options) {
    checkOptions(product.variantOptions as any, input.options);
    variant.options = input.options;
    if (!input.label) variant.label = labelFor({ options: input.options });
  }
  if (input.label) variant.label = input.label;
  if (input.stock !== undefined) {
    if (input.stock < (variant.reservedStock || 0)) {
      throw badRequest("STOCK_BELOW_RESERVED", `${variant.reservedStock} are held by unpaid orders; stock can't go below that`);
    }
    variant.stock = input.stock;
  }
  if (input.isActive !== undefined) variant.isActive = input.isActive;
  if (input.vendorPrice !== undefined) {
    variant.vendorPrice = input.vendorPrice;
    variant.basePrice = nextBasePrice(variant);
  }
  if (input.label || input.options) {
    const others = await Variant.find({ productId: product._id, isActive: true, _id: { $ne: variant._id } }).select("label");
    noDuplicateLabels([...others.map((v) => v.label), variant.label]);
  }
  await variant.save();
  return getVendorProduct(vendorId, productId);
}

// ── Admin ─────────────────────────────────────────────────

export async function listAllProducts(query: { status?: string; q?: string; vendorId?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.vendorId) filter.vendorId = query.vendorId;
  if (query.q) filter.title = { $regex: escapeRegex(query.q), $options: "i" };

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("categoryId", "name slug")
      .populate("vendorId", "businessName")
      .lean(),
    Product.countDocuments(filter),
  ]);
  return { items: await withVariants(products, true), meta: { page: query.page, limit: query.limit, total } };
}

export async function getProductForAdmin(productId: string) {
  const product = await Product.findById(productId).populate("categoryId", "name slug").populate("vendorId", "businessName").lean();
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "Product not found");
  const [view] = await withVariants([product], true);
  return view;
}

export async function setProductStatus(productId: string, input: { status: string; isFeatured?: boolean }) {
  const product = await Product.findById(productId);
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "Product not found");
  product.status = input.status as any;
  if (input.isFeatured !== undefined) product.isFeatured = input.isFeatured;
  await product.save();
  return getProductForAdmin(productId);
}

// Set a base price by hand (locks it), or send null to go back to vendor price + margin
export async function setBasePrice(variantId: string, basePrice: number | null) {
  const variant = await Variant.findById(variantId);
  if (!variant) throw notFound("VARIANT_NOT_FOUND", "Variant not found");
  if (basePrice === null) {
    variant.basePriceLocked = false;
    variant.basePrice = defaultBasePrice(variant.vendorPrice);
  } else {
    if (basePrice < variant.vendorPrice) {
      throw badRequest("BASE_BELOW_VENDOR_PRICE", "The base price can't be lower than what the vendor receives");
    }
    variant.basePrice = basePrice;
    variant.basePriceLocked = true;
  }
  await variant.save();
  return getProductForAdmin(variant.productId.toString());
}
