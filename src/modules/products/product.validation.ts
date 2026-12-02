import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
// Money is whole pesewas: ₵95.00 = 9500. Up to ₵1,000,000.
const pesewas = z.number().int("Use whole pesewas (₵1.00 = 100)").min(1).max(100_000_000);

const image = z.object({
  url: z.string().trim().url(),
  publicId: z.string().trim().max(200).optional(), // Cloudinary id, so the image can be deleted later
});

// { Storage: "128GB", Colour: "Black" }
const variantOptionsMap = z.record(z.string().trim().min(1).max(30), z.string().trim().min(1).max(40));

const variantInput = z.object({
  options: variantOptionsMap.optional(),
  label: z.string().trim().min(1).max(80).optional(), // default: the option values joined, or "Default"
  sku: z.string().trim().min(2).max(40).optional(), // default: generated
  vendorPrice: pesewas,
  stock: z.number().int().min(0).max(100_000).default(0),
});

const productFields = {
  title: z.string().trim().min(2).max(120),
  categoryId: objectId,
  brand: z.string().trim().max(60).optional(),
  description: z.string().trim().max(5000).optional(),
  images: z.array(image).max(10).optional(),
  videos: z.array(image).max(2).optional(), // short Status clips, uploaded to Cloudinary like images
  attributes: z.record(z.string().trim().min(1).max(40), z.string().trim().max(120)).optional(),
  // The choices customers pick from: [{ name: "Storage", values: ["128GB", "256GB"] }]
  variantOptions: z
    .array(z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.string().trim().min(1).max(40)).min(1).max(30) }))
    .max(3)
    .optional(),
  status: z.enum(["draft", "active"]).optional(),
};

// POST /vendor/products
export const createProductSchema = z.object({
  ...productFields,
  variants: z.array(variantInput).min(1, "Add at least one variant (use one with no options for a simple product)").max(100),
});

// PATCH /vendor/products/:productId (variants are changed through their own routes)
export const updateProductSchema = z
  .object({ ...productFields, title: productFields.title.optional(), categoryId: objectId.optional(), status: z.enum(["draft", "active", "archived"]).optional() })
  .refine((b) => Object.keys(b).length > 0, { message: "Send at least one field to change" });

// POST /vendor/products/:productId/variants
export const createVariantSchema = variantInput;

// PATCH /vendor/products/:productId/variants/:variantId
export const updateVariantSchema = z
  .object({
    options: variantOptionsMap.optional(),
    label: z.string().trim().min(1).max(80).optional(),
    vendorPrice: pesewas.optional(),
    stock: z.number().int().min(0).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Send at least one field to change" });

export const productIdParamsSchema = z.object({ productId: objectId });
export const variantParamsSchema = z.object({ productId: objectId, variantId: objectId });
export const variantIdParamsSchema = z.object({ variantId: objectId });

// GET /vendor/products and /admin/products
export const listProductsQuerySchema = z.object({
  status: z.enum(["draft", "active", "archived"]).optional(),
  q: z.string().trim().max(80).optional(),
  vendorId: objectId.optional(), // admin only
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// PATCH /admin/products/:productId/status
export const setProductStatusSchema = z.object({ status: z.enum(["draft", "active", "archived"]), isFeatured: z.boolean().optional() });

// PATCH /admin/variants/:variantId/base-price: { basePrice } to set by hand, { basePrice: null } to go back to automatic
export const setBasePriceSchema = z.object({ basePrice: pesewas.nullable() });
