// The reseller's "Explore products" page: one vendor's shop, before or after joining.
import { z } from "zod";

const slug = z.string().trim().toLowerCase().min(1).max(80);

export const exploreVendorParamsSchema = z.object({ slug });
export const exploreProductParamsSchema = z.object({ slug, productSlug: slug });

// GET /api/v1/reseller/vendors/:slug/products?q=&category=&profit=&sort=&page=&limit=
export const exploreProductsQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().max(60).optional(), // category slug
  profit: z.enum(["all", "none", "has"]).default("all"), // joined only: products without / with her profit
  sort: z.enum(["newest", "price-asc", "price-desc", "profit"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});
