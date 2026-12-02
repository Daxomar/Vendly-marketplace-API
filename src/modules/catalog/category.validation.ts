import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");

const attributeField = z.object({
  key: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(60),
  type: z.enum(["text", "number", "select"]).default("text"),
  options: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
  required: z.boolean().optional(),
});

const fields = {
  name: z.string().trim().min(2).max(60),
  storeLabel: z.string().trim().max(30).optional(), // "Gadgets" → default store name "Ama's Gadgets"
  parentId: objectId.nullable().optional(),
  attributeTemplate: z.array(attributeField).max(20).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
};

// POST /admin/categories
export const createCategorySchema = z.object(fields);

// PATCH /admin/categories/:categoryId
export const updateCategorySchema = z
  .object({ ...fields, name: fields.name.optional(), isActive: z.boolean().optional() })
  .refine((b) => Object.keys(b).length > 0, { message: "Send at least one field to change" });

export const categoryIdParamsSchema = z.object({ categoryId: objectId });
