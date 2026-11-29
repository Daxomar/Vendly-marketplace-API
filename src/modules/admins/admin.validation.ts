import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");

// POST /api/v1/admin/admins
export const createAdminSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().transform((e) => e.toLowerCase()),
});

// GET /api/v1/admin/resellers
export const listResellersQuerySchema = z.object({
  status: z.enum(["active", "suspended"]).optional(),
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const resellerIdParamsSchema = z.object({ resellerId: objectId });

// PATCH /api/v1/admin/resellers/:resellerId/status
export const setResellerStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
});
