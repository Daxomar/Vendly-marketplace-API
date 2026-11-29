import { z } from "zod";

// GET /api/v1/vendors/:slug
export const vendorSlugParamsSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Invalid vendor").max(80),
});
