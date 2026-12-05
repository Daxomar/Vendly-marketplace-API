// THE RESELLER'S CATALOGUE (Stage 3): the products in one of their stores, with what they
// earn on each, their prices, and the share kit for WhatsApp Status.
//
// Resellers see basePrice (their cost) but NEVER vendorPrice or Vendly's margin.
// Prices: a markup per product (+₵30 on every variant) and optional full-price overrides per
// variant. The customer pays max(asking price, base price), so profit is never negative.
// Every query is scoped to req.reseller and one of THEIR open stores.
import { Product, Variant, VendorMembership, VendorProfile, ResellerMarkup, ResellerPrice, Category } from "../../models/index.js";
import { badRequest, forbidden, notFound } from "../../utils/AppError.js";
import { availableStock, customerPrice, resellerProfit } from "../../utils/pricing.js";
import { productUrl, storeUrl } from "../../utils/links.js";
import { resellerPriceLookup } from "../catalog/resellerPrices.js";

// ── Store + product lookups ───────────────────────────────

async function findOpenStore(reseller: any, membershipId: string) {
  const membership = await VendorMembership.findOne({ _id: membershipId, resellerId: reseller._id, status: "approved" });
  if (!membership) throw notFound("STORE_NOT_FOUND", "Store not found");
  const vendor = await VendorProfile.findById(membership.vendorId).select("status");
  if (vendor?.status !== "approved") throw forbidden("STORE_UNAVAILABLE", "This vendor is paused, so the store is closed for now");
  return membership;
}

async function findStoreProduct(membership: any, productSlug: string) {
  const product = await Product.findOne({ vendorId: membership.vendorId, slug: productSlug, status: "active" })
    .populate("categoryId", "name slug")
    .lean();
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "That product isn't in this store");
  return product;
}

// ── View ──────────────────────────────────────────────────

async function catalogueView(reseller: any, membership: any, products: any[]) {
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, isActive: true }).sort({ createdAt: 1 }).lean();
  const prices = await resellerPriceLookup(reseller._id, variants);

  return products
    .map((p) => {
      const own = variants
        .filter((v) => v.productId.toString() === p._id.toString())
        .map((v) => {
          const asking = prices.askingPrice(v);
          return {
            id: v._id,
            label: v.label,
            options: v.options || {},
            basePrice: v.basePrice, // the reseller's cost
            override: prices.overrideFor(v._id), // a full price set for this variant, or null
            yourPrice: asking, // what the reseller asks (null = sells at base)
            customerPrice: customerPrice(v.basePrice, asking),
            profit: resellerProfit(v.basePrice, asking),
            available: availableStock(v),
          };
        });
      if (own.length === 0) return null;

      return {
        id: p._id,
        slug: p.slug,
        title: p.title,
        brand: p.brand,
        description: p.description,
        images: (p.images || []).map((img: any) => img.url),
        videos: (p.videos || []).map((vid: any) => vid.url),
        category: p.categoryId?.name ? { name: p.categoryId.name, slug: p.categoryId.slug } : null,
        attributes: p.attributes || {},
        variantOptions: p.variantOptions || [],
        productUrl: productUrl(reseller.resellerCode, membership.storeSlug, p.slug),
        markup: prices.markupFor(p._id),
        priceFrom: Math.min(...own.map((v) => v.customerPrice)),
        profitFrom: Math.min(...own.map((v) => v.profit)),
        profitTo: Math.max(...own.map((v) => v.profit)),
        inStock: own.some((v) => v.available > 0),
        variants: own,
      };
    })
    .filter(Boolean);
}

// ── Reads ─────────────────────────────────────────────────

// GET /reseller/stores/:membershipId/products
export async function listCatalogue(reseller: any, membershipId: string, query: { category?: string; q?: string; page: number; limit: number }) {
  const membership = await findOpenStore(reseller, membershipId);
  const filter: Record<string, unknown> = { vendorId: membership.vendorId, status: "active" };
  if (query.category) {
    const category = await Category.findOne({ slug: query.category });
    if (!category) return { items: [], meta: { page: query.page, limit: query.limit, total: 0, storeUrl: storeUrl(reseller.resellerCode, membership.storeSlug) } };
    filter.categoryId = category._id;
  }
  if (query.q) {
    const pattern = { $regex: escapeRegex(query.q), $options: "i" };
    filter.$or = [{ title: pattern }, { brand: pattern }];
  }
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ isFeatured: -1, createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .populate("categoryId", "name slug")
      .lean(),
    Product.countDocuments(filter),
  ]);
  return {
    items: await catalogueView(reseller, membership, products),
    meta: { page: query.page, limit: query.limit, total, storeUrl: storeUrl(reseller.resellerCode, membership.storeSlug) },
  };
}

// GET /reseller/stores/:membershipId/products/:productSlug
export async function getCatalogueProduct(reseller: any, membershipId: string, productSlug: string) {
  const membership = await findOpenStore(reseller, membershipId);
  const product = await findStoreProduct(membership, productSlug);
  const [view] = await catalogueView(reseller, membership, [product]);
  if (!view) throw notFound("PRODUCT_NOT_FOUND", "That product isn't in this store");
  return view;
}

// ── Prices ────────────────────────────────────────────────

// PUT /reseller/stores/:membershipId/products/:productSlug/price
export async function setProductPrice(
  reseller: any,
  membershipId: string,
  productSlug: string,
  input: { markup?: number | null; overrides?: { variantId: string; price: number | null }[] }
) {
  const membership = await findOpenStore(reseller, membershipId);
  const product = await findStoreProduct(membership, productSlug);
  const ids = { resellerId: reseller._id, vendorId: membership.vendorId };

  if (input.overrides?.length) {
    const variants = await Variant.find({ _id: { $in: input.overrides.map((o) => o.variantId) }, productId: product._id, isActive: true });
    const byId = new Map(variants.map((v) => [v._id.toString(), v]));
    for (const o of input.overrides) {
      const variant = byId.get(o.variantId);
      if (!variant) throw notFound("VARIANT_NOT_FOUND", "That variant isn't part of this product");
      if (o.price !== null && o.price < variant.basePrice) {
        throw badRequest("PRICE_BELOW_BASE", `${variant.label}: your price can't be below the base price`, { basePrice: variant.basePrice });
      }
    }
  }

  // Her first profit anywhere? (The app celebrates that one with confetti.)
  const hadProfitBefore = Boolean(
    (await ResellerMarkup.exists({ resellerId: reseller._id, markup: { $gt: 0 } })) || (await ResellerPrice.exists({ resellerId: reseller._id }))
  );

  if (input.markup !== undefined) {
    if (input.markup === null) await ResellerMarkup.deleteOne({ resellerId: reseller._id, productId: product._id });
    else
      await ResellerMarkup.updateOne(
        { resellerId: reseller._id, productId: product._id },
        { $set: { ...ids, markup: input.markup } },
        { upsert: true }
      );
  }
  for (const o of input.overrides || []) {
    if (o.price === null) await ResellerPrice.deleteOne({ resellerId: reseller._id, variantId: o.variantId });
    else await ResellerPrice.updateOne({ resellerId: reseller._id, variantId: o.variantId }, { $set: { ...ids, price: o.price } }, { upsert: true });
  }

  const view: any = await getCatalogueProduct(reseller, membershipId, productSlug);
  return { ...view, firstProfit: !hadProfitBefore && view.profitTo > 0 };
}

// ── Share kit ─────────────────────────────────────────────

// "₵310" for whole cedis, "₵310.50" otherwise
const cedis = (pesewas: number) => `₵${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: pesewas % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// GET /reseller/stores/:membershipId/products/:productSlug/share-kit?variantId=
// Everything to post the product to WhatsApp Status: pictures, clips, link and a ready caption
export async function getShareKit(reseller: any, membershipId: string, productSlug: string, variantId?: string) {
  const product: any = await getCatalogueProduct(reseller, membershipId, productSlug);
  const chosen = variantId ? product.variants.find((v: any) => v.id.toString() === variantId) : null;
  if (variantId && !chosen) throw notFound("VARIANT_NOT_FOUND", "That variant isn't part of this product");

  const single = chosen || product.variants.length === 1;
  const price = chosen ? chosen.customerPrice : product.priceFrom;
  const priceLine = single ? cedis(price) : `From ${cedis(price)}`;
  const name = chosen && chosen.label !== "Default" ? `${product.title} (${chosen.label})` : product.title;

  const caption = [`${name} 🔥`, priceLine, product.inStock ? "In stock. Order here 👇" : "Order here 👇", product.productUrl].join("\n");

  return {
    productUrl: product.productUrl,
    title: name,
    price,
    priceLine,
    caption,
    images: product.images,
    videos: product.videos,
    inStock: product.inStock,
  };
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
