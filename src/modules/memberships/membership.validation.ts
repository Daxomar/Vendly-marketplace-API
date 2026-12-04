import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");

// POST /api/v1/reseller/memberships
// From a join link: { vendorCode: "TECHHUB" } · from the directory: { vendorId: "..." }
export const joinVendorSchema = z
  .object({
    vendorCode: z.string().trim().min(2).max(20).optional(),
    vendorId: objectId.optional(),
  })
  .refine((body) => Boolean(body.vendorCode) !== Boolean(body.vendorId), {
    message: "Send either vendorCode or vendorId (one of them)",
  });

export const membershipIdParamsSchema = z.object({ membershipId: objectId });

// GET /api/v1/vendor/resellers/:resellerId
export const vendorResellerParamsSchema = z.object({ resellerId: objectId });

// PATCH /api/v1/reseller/stores/:membershipId
export const updateStoreSchema = z
  .object({
    // Lowercase letters, numbers and single dashes: "gadgets", "campus-tech"
    storeSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes only")
      .min(2)
      .max(40)
      .optional(),
    storeTitle: z.string().trim().min(2).max(50).optional(),
  })
  .refine((body) => body.storeSlug || body.storeTitle, { message: "Send storeSlug and/or storeTitle" });

// GET /api/v1/vendors (public directory)
export const directoryQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  category: z.string().trim().max(60).optional(), // category slug
});

// GET /api/v1/reseller/vendors: the "Join a vendor" page. 10 a page by default.
// tab "joined" = only vendors she sells for; otherwise every approved vendor.
export const resellerVendorsQuerySchema = directoryQuerySchema.extend({
  tab: z.enum(["all", "joined"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
