// EXPLORE PRODUCTS: one vendor's shop as a reseller sees it.
//  - Before she joins: base prices only, so she can look around before committing.
//  - After she joins: the same page shows what she earns on each product, her store link
//    and caption, and which products still have no profit.
// Resellers see basePrice (their cost) but NEVER vendorPrice or Vendly's margin.
// Setting profit and the share kit use the existing store endpoints (resellerCatalog).
//
// Vendors have tens to a few hundred products, so a vendor's whole catalogue is read once
// and filtered, sorted and paged in memory: the profit filter and "highest profit" sort need
// her prices for every product anyway.
import { Product, Variant, VendorMembership, VendorProfile, Category } from "../../models/index.js";
import { notFound } from "../../utils/AppError.js";
import { availableStock, customerPrice, resellerProfit } from "../../utils/pricing.js";
import { productUrl, storeUrl } from "../../utils/links.js";
import { resellerPriceLookup } from "../catalog/resellerPrices.js";

// At or below this many units left, show "Low stock" / "2 left"
export const LOW_STOCK_AT = 5;

const stockState = (available: number) => (available <= 0 ? "out" : available <= LOW_STOCK_AT ? "low" : "in");

// The vendor, if she may look at it: approved vendors, or a suspended one she already joined
// (she should see that her store is closed). Never drafts or vendors she was blocked from.
async function findVendor(reseller: any, slug: string) {
  const vendor: any = await VendorProfile.findOne({ slug }).populate("categoryIds", "name slug").lean();
  const membership: any = vendor
    ? await VendorMembership.findOne({ resellerId: reseller._id, vendorId: vendor._id, status: { $in: ["approved", "blocked"] } }).lean()
    : null;
  const joined = membership?.status === "approved";
  const visible = vendor && (vendor.status === "approved" || (joined && vendor.status === "suspended"));
  if (!visible) throw notFound("VENDOR_NOT_FOUND", "Vendor not found");
  return { vendor, membership: joined ? membership : null, blocked: membership?.status === "blocked" };
}

// Every active product of the vendor with its variants, and her prices when she has joined
async function loadCatalogue(reseller: any, vendor: any, joined: boolean) {
  const products: any[] = await Product.find({ vendorId: vendor._id, status: "active" })
    .populate("categoryId", "name slug")
    .sort({ isFeatured: -1, createdAt: -1 })
    .lean();
  const variants: any[] = await Variant.find({ productId: { $in: products.map((p) => p._id) }, isActive: true })
    .sort({ createdAt: 1 })
    .lean();
  const prices = joined ? await resellerPriceLookup(reseller._id, variants) : null;

  const byProduct = new Map<string, any[]>();
  for (const v of variants) {
    const key = v.productId.toString();
    byProduct.set(key, [...(byProduct.get(key) || []), v]);
  }

  return products
    .map((p) => {
      const own = byProduct.get(p._id.toString()) || [];
      if (own.length === 0) return null; // nothing buyable yet
      return { product: p, variants: own.map((v) => variantView(v, prices)), markup: prices ? prices.markupFor(p._id) : null };
    })
    .filter(Boolean);
}

function variantView(v: any, prices: any) {
  const available = availableStock(v);
  const view: any = { id: v._id, label: v.label, options: v.options || {}, basePrice: v.basePrice, available, stock: stockState(available) };
  if (prices) {
    const asking = prices.askingPrice(v);
    const override = prices.overrideFor(v._id);
    view.override = override;
    view.customerPrice = customerPrice(v.basePrice, asking);
    view.profit = resellerProfit(v.basePrice, asking);
    // Her full price for this option was set below today's base price (the vendor's price
    // went up since): the customer pays the base price and she earns nothing on it.
    view.needsUpdate = override != null && override < v.basePrice;
  }
  return view;
}

function range(values: number[]) {
  return { min: Math.min(...values), max: Math.max(...values) };
}

// One card on the Explore page
function cardView(entry: any, joined: boolean) {
  const { product: p, variants } = entry;
  const total = variants.reduce((sum: number, v: any) => sum + Math.max(0, v.available), 0);
  const card: any = {
    slug: p.slug,
    title: p.title,
    category: p.categoryId?.name ? { name: p.categoryId.name, slug: p.categoryId.slug } : null,
    imageUrl: p.images?.[0]?.url || "",
    optionCount: variants.length,
    basePrice: range(variants.map((v: any) => v.basePrice)),
    stock: variants.every((v: any) => v.stock === "out") ? "out" : total <= LOW_STOCK_AT ? "low" : "in",
    createdAt: p.createdAt,
  };
  if (joined) {
    card.profit = range(variants.map((v: any) => v.profit));
    card.sellsFrom = Math.min(...variants.map((v: any) => v.customerPrice));
    card.hasProfit = card.profit.max > 0;
    card.needsUpdate = variants.some((v: any) => v.needsUpdate);
  }
  return card;
}

// GET /reseller/vendors/:slug: the page header, her store link and caption once joined
export async function getVendor(reseller: any, slug: string) {
  const { vendor, membership, blocked } = await findVendor(reseller, slug);
  const catalogue = await loadCatalogue(reseller, vendor, Boolean(membership));
  const categories = (vendor.categoryIds || []).map((c: any) => c.name);
  const status = vendor.status === "approved" ? "open" : "suspended";

  let store = null;
  if (membership) {
    const url = storeUrl(reseller.resellerCode, membership.storeSlug);
    const withProfit = catalogue.filter((e: any) => e.variants.some((v: any) => v.profit > 0)).length;
    store = {
      membershipId: membership._id,
      storeSlug: membership.storeSlug,
      storeTitle: membership.storeTitle,
      storeUrl: url,
      storeStatus: status,
      caption: storeCaption(membership.storeTitle, categories, url),
      productsWithProfit: withProfit,
    };
  }

  return {
    id: vendor._id,
    slug: vendor.slug,
    businessName: vendor.businessName,
    description: vendor.description,
    logoUrl: vendor.logoUrl,
    categories,
    shipsFrom: vendor.pickupLocation?.city || "",
    productCount: catalogue.length,
    status,
    joined: Boolean(membership),
    canJoin: !membership && !blocked && vendor.status === "approved",
    store,
  };
}

// Ready-made text for sharing the whole store (no picture): she can edit it before posting
function storeCaption(storeTitle: string, categories: string[], url: string) {
  const what = categories.length ? categories.slice(0, 2).join(" and ").toLowerCase() : "great finds";
  return `Shop ${what} at ${storeTitle}. Order here 👇\n${url}`;
}

// GET /reseller/vendors/:slug/products: the grid, with search, category, profit filter, sort, pages
export async function listProducts(
  reseller: any,
  slug: string,
  query: { q?: string; category?: string; profit: "all" | "none" | "has"; sort: string; page: number; limit: number }
) {
  const { vendor, membership } = await findVendor(reseller, slug);
  const joined = Boolean(membership);
  const cards = (await loadCatalogue(reseller, vendor, joined)).map((e: any) => cardView(e, joined));

  // Chips: this vendor's own categories, biggest first (counted before the category filter)
  const categoryCounts = new Map<string, { slug: string; name: string; count: number }>();
  for (const c of cards) {
    if (!c.category) continue;
    const entry = categoryCounts.get(c.category.slug) || { ...c.category, count: 0 };
    entry.count += 1;
    categoryCounts.set(c.category.slug, entry);
  }

  let items = cards;
  if (query.q) {
    const needle = query.q.toLowerCase();
    items = items.filter((c: any) => c.title.toLowerCase().includes(needle));
  }
  if (query.category) items = items.filter((c: any) => c.category?.slug === query.category);
  const counts = joined
    ? { all: items.length, none: items.filter((c: any) => !c.hasProfit).length, has: items.filter((c: any) => c.hasProfit).length }
    : null;
  if (joined && query.profit === "none") items = items.filter((c: any) => !c.hasProfit);
  if (joined && query.profit === "has") items = items.filter((c: any) => c.hasProfit);

  const sorters: Record<string, (a: any, b: any) => number> = {
    newest: () => 0, // already featured-first, newest-first from the database
    "price-asc": (a, b) => a.basePrice.min - b.basePrice.min,
    "price-desc": (a, b) => b.basePrice.min - a.basePrice.min,
    profit: (a, b) => (b.profit?.max ?? 0) - (a.profit?.max ?? 0),
  };
  items = [...items].sort(sorters[query.sort] || sorters.newest);

  const total = items.length;
  const page = items.slice((query.page - 1) * query.limit, query.page * query.limit).map(({ createdAt, ...card }: any) => card);
  return {
    items: page,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      categories: [...categoryCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      profitCounts: counts,
    },
  };
}

// GET /reseller/vendors/:slug/products/:productSlug: the product page
export async function getProduct(reseller: any, slug: string, productSlug: string) {
  const { vendor, membership } = await findVendor(reseller, slug);
  const joined = Boolean(membership);
  const catalogue = await loadCatalogue(reseller, vendor, joined);
  const index = catalogue.findIndex((e: any) => e.product.slug === productSlug);
  if (index === -1) throw notFound("PRODUCT_NOT_FOUND", "That product isn't in this shop");
  const entry: any = catalogue[index];
  const p = entry.product;
  const card = cardView(entry, joined);

  const neighbour = (e: any) => (e ? { slug: e.product.slug, title: e.product.title } : null);
  const view: any = {
    slug: p.slug,
    title: p.title,
    brand: p.brand || "",
    description: p.description || "",
    category: card.category,
    images: (p.images || []).map((img: any) => img.url),
    videos: (p.videos || []).map((vid: any) => vid.url),
    basePrice: card.basePrice,
    stock: card.stock,
    variants: entry.variants,
    previous: neighbour(catalogue[index - 1]),
    next: neighbour(catalogue[index + 1]),
    joined,
  };

  if (joined) {
    // For "Price your next product": the next one (after this) that still earns her nothing
    const rest = [...catalogue.slice(index + 1), ...catalogue.slice(0, index)];
    const nextNoProfit: any = rest.find((e: any) => e.variants.every((v: any) => v.profit === 0));
    Object.assign(view, {
      membershipId: membership._id,
      productUrl: productUrl(reseller.resellerCode, membership.storeSlug, p.slug),
      markup: entry.markup,
      profit: card.profit,
      sellsFrom: card.sellsFrom,
      hasProfit: card.hasProfit,
      needsUpdate: card.needsUpdate,
      noProfitCount: catalogue.filter((e: any) => e.variants.every((v: any) => v.profit === 0)).length,
      nextNoProfit: nextNoProfit ? { ...neighbour(nextNoProfit), ...pick(cardView(nextNoProfit, true)) } : null,
    });
  }
  return view;
}

const pick = (c: any) => ({ imageUrl: c.imageUrl, basePrice: c.basePrice });
