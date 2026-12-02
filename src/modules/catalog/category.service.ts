// Categories are shared by all vendors. Read publicly; created and edited by admins.
import { Category } from "../../models/index.js";
import { notFound } from "../../utils/AppError.js";
import { uniqueSlug } from "../../utils/slug.js";

// Active categories, parents first, in display order
export async function listCategories() {
  return Category.find({ isActive: true }).sort({ parentId: 1, sortOrder: 1, name: 1 }).lean();
}

// Every category, including switched-off ones (admin list)
export async function listAllCategories() {
  return Category.find().sort({ parentId: 1, sortOrder: 1, name: 1 }).lean();
}

export async function createCategory(input: any) {
  const slug = await uniqueSlug(input.name, async (s) => Boolean(await Category.exists({ slug: s })));
  return Category.create({ ...input, slug });
}

// The slug stays the same when renamed, so store filters and links keep working.
// Switch a category off with { isActive: false } instead of deleting it (products point at it).
export async function updateCategory(categoryId: string, input: any) {
  const category = await Category.findById(categoryId);
  if (!category) throw notFound("CATEGORY_NOT_FOUND", "Category not found");
  Object.assign(category, input);
  await category.save();
  return category;
}
