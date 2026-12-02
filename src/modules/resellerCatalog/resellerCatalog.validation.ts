import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
const pesewas = z.number().int("Use whole pesewas (₵1.00 = 100)").min(0).max(100_000_000);

export const storeParamsSchema = z.object({ membershipId: objectId });
export const storeProductParamsSchema = z.object({ membershipId: objectId, productSlug: z.string().trim().toLowerCase().min(1).max(80) });

// GET /reseller/stores/:membershipId/products
export const catalogueQuerySchema = z.object({
  category: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// PUT /reseller/stores/:membershipId/products/:productSlug/price
//   markup:    profit added to every variant's base price (null = remove)
//   overrides: a full price for particular variants (price: null = remove that override)
export const setPriceSchema = z
  .object({
    markup: pesewas.nullable().optional(),
    overrides: z.array(z.object({ variantId: objectId, price: pesewas.nullable() })).max(100).optional(),
  })
  .refine((b) => b.markup !== undefined || b.overrides !== undefined, { message: "Send markup and/or overrides" });

// GET .../share-kit?variantId=  (price for one variant; default: the cheapest)
export const shareKitQuerySchema = z.object({ variantId: objectId.optional() });
