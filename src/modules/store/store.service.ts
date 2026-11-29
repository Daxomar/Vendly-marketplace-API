// Public stores: what customers see at vendly.com/s/{resellerCode}/{storeSlug}.
//
// A store = one reseller + one vendor. Customers see the reseller's brand and
// the vendor's products at the reseller's prices. They NEVER see the vendor's
// name, vendorPrice, basePrice or the reseller's profit.
import { ResellerProfile, VendorMembership, VendorProfile, StoreConfig, Product, Variant, ResellerPrice, Category } from "../../models/index.js";
import { notFound, forbidden } from "../../utils/AppError.js";
import { customerPrice, availableStock } from "../../utils/pricing.js";
import { storeUrl, resellerHubUrl } from "../../utils/links.js";

const storeNotFound = () => notFound("STORE_NOT_FOUND", "We couldn't find that store");
const storeUnavailable = () => forbidden("STORE_UNAVAILABLE", "This store isn't available right now");

function publicBranding(config: any) {
  return {
    storeName: config?.branding?.storeName || "",
    tagline: config?.branding?.tagline || "",
    logoUrl: config?.branding?.logoUrl || "",
    themePreset: config?.branding?.themePreset || "emerald",
    contact: {
      whatsapp: config?.contact?.whatsapp || "",
      instagram: config?.contact?.instagram || "",
      tiktok: config?.contact?.tiktok || "",
    },
  };
}

// Everything a store page needs to know about WHICH store it is.
// Built from 4 lookups; resolveStore caches the result in Redis.
// Throws STORE_NOT_FOUND (doesn't exist) or STORE_UNAVAILABLE (exists but closed).
export async function buildStoreContext(resellerCode: string, storeSlug: string) {
  const reseller = await ResellerProfile.findOne({ resellerCode: resellerCode.toUpperCase() });
  if (!reseller) throw storeNotFound();

  const membership = await VendorMembership.findOne({ resellerId: reseller._id, storeSlug: storeSlug.toLowerCase() });
  if (!membership) throw storeNotFound();

  const vendor = await VendorProfile.findById(membership.vendorId).select("status");
  const config = await StoreConfig.findOne({ resellerId: reseller._id });

  const isOpen =
    reseller.status === "active" && membership.status === "approved" && vendor?.status === "approved" && config?.isActive !== false;
  if (!isOpen) throw storeUnavailable();

  // Plain data only (it goes into Redis as JSON)
  return {
    resellerId: reseller._id.toString(),
    resellerCode: reseller.resellerCode,
    membershipId: membership._id.toString(),
    vendorId: membership.vendorId.toString(),
    storeSlug: membership.storeSlug,
    storeTitle: membership.storeTitle,
    branding: publicBranding(config),
  };
}

type StoreContext = Awaited<ReturnType<typeof buildStoreContext>>;

// GET /store/:resellerCode/:storeSlug: the store's header info + its categories
export async function getStoreInfo(store: StoreContext) {
  const categoryIds = await Product.distinct("categoryId", { vendorId: store.vendorId, status: "active" });
  const categories = await Category.find({ _id: { $in: categoryIds }, isActive: true }).select("name slug").sort({ sortOrder: 1 }).lean();

  return {
    storeTitle: store.storeTitle,
    storeSlug: store.storeSlug,
    storeUrl: storeUrl(store.resellerCode, store.storeSlug),
    resellerCode: store.resellerCode,
    branding: store.branding,
    categories: categories.map((c) => ({ name: c.name, slug: c.slug })),
  };
}

// GET /store/:resellerCode: the reseller's page listing all their open stores
export async function getResellerHub(resellerCode: string) {
  const reseller = await ResellerProfile.findOne({ resellerCode: resellerCode.toUpperCase() });
  if (!reseller) throw storeNotFound();
  if (reseller.status !== "active") throw storeUnavailable();

  const memberships = await VendorMembership.find({ resellerId: reseller._id, status: "approved" }).sort({ joinedAt: 1, _id: 1 });
  const openVendors = await VendorProfile.find({ _id: { $in: memberships.map((m) => m.vendorId) }, status: "approved" }).select("_id");
  const open = new Set(openVendors.map((v) => v._id.toString()));
  const config = await StoreConfig.findOne({ resellerId: reseller._id });

  return {
    resellerCode: reseller.resellerCode,
    hubUrl: resellerHubUrl(reseller.resellerCode),
    branding: publicBranding(config),
    stores: memberships
      .filter((m) => open.has(m.vendorId.toString()))
      .map((m) => ({ storeTitle: m.storeTitle, storeSlug: m.storeSlug, storeUrl: storeUrl(reseller.resellerCode, m.storeSlug) })),
  };
}

// Turns products + their variants into what customers see, at THIS reseller's prices
async function priceProducts(store: StoreContext, products: any[]) {
  const variants = await Variant.find({ productId: { $in: products.map((p) => p._id) }, isActive: true }).lean();
  const prices = await ResellerPrice.find({ resellerId: store.resellerId, variantId: { $in: variants.map((v) => v._id) } }).lean();
  const priceByVariant = new Map(prices.map((p) => [p.variantId.toString(), p.price]));

  return products
    .map((p) => {
      const own = variants
        .filter((v) => v.productId.toString() === p._id.toString())
        .map((v) => ({
          id: v._id,
          label: v.label,
          options: v.options,
          price: customerPrice(v.basePrice, priceByVariant.get(v._id.toString())),
          available: availableStock(v),
        }));
      if (own.length === 0) return null; // nothing buyable → not shown

      return {
        id: p._id,
        slug: p.slug,
        title: p.title,
        brand: p.brand,
        description: p.description,
        images: (p.images || []).map((img: any) => img.url),
        category: p.categoryId ? { name: p.categoryId.name, slug: p.categoryId.slug } : null,
        attributes: p.attributes || {},
        variantOptions: p.variantOptions || [],
        priceFrom: Math.min(...own.map((v) => v.price)),
        inStock: own.some((v) => v.available > 0),
        variants: own,
      };
    })
    .filter(Boolean);
}

// GET /store/:resellerCode/:storeSlug/products?category=&q=&page=&limit=
export async function listStoreProducts(store: StoreContext, query: { category?: string; q?: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = { vendorId: store.vendorId, status: "active" };
  if (query.category) {
    const category = await Category.findOne({ slug: query.category });
    if (!category) return { items: [], meta: { page: query.page, limit: query.limit, total: 0 } };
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

  return { items: await priceProducts(store, products), meta: { page: query.page, limit: query.limit, total } };
}

// GET /store/:resellerCode/:storeSlug/products/:productSlug
export async function getStoreProduct(store: StoreContext, productSlug: string) {
  const product = await Product.findOne({ vendorId: store.vendorId, slug: productSlug.toLowerCase(), status: "active" })
    .populate("categoryId", "name slug")
    .lean();
  if (!product) throw notFound("PRODUCT_NOT_FOUND", "That product isn't in this store");

  const [priced] = await priceProducts(store, [product]);
  if (!priced) throw notFound("PRODUCT_NOT_FOUND", "That product isn't in this store");
  return priced;
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
