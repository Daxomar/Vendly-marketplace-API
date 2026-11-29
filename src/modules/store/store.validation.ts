import { z } from "zod";

const resellerCode = z.string().trim().regex(/^[A-Za-z0-9]{2,20}$/, "Invalid store link");
const slug = z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/i, "Invalid store link").max(60);

export const resellerParamsSchema = z.object({ resellerCode });
export const storeParamsSchema = z.object({ resellerCode, storeSlug: slug });
export const productParamsSchema = z.object({ resellerCode, storeSlug: slug, productSlug: slug });

// GET /store/:resellerCode/:storeSlug/products
export const storeProductsQuerySchema = z.object({
  category: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});
