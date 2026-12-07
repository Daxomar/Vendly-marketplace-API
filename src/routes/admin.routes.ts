// ADMIN routes, mounted at /api/v1/admin. Every route: logged in → role "admin".
// User management (list users, ban, impersonate) comes from Better Auth's
// admin plugin at /api/auth/admin/*, so it isn't repeated here.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { generalLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as vendorController from "../modules/vendors/vendor.controller.js";
import * as adminController from "../modules/admins/admin.controller.js";
import {
  createVendorSchema,
  listVendorsQuerySchema,
  vendorIdParamsSchema,
  setVendorStatusSchema,
} from "../modules/vendors/vendor.validation.js";
import {
  createAdminSchema,
  listResellersQuerySchema,
  resellerIdParamsSchema,
  setResellerStatusSchema,
} from "../modules/admins/admin.validation.js";

import * as productController from "../modules/products/product.controller.js";
import {
  listProductsQuerySchema,
  productIdParamsSchema,
  variantIdParamsSchema,
  setProductStatusSchema,
  setBasePriceSchema,
} from "../modules/products/product.validation.js";
import * as categoryController from "../modules/catalog/category.controller.js";
import * as settingsController from "../modules/settings/settings.controller.js";
import { updateSettingsSchema } from "../modules/settings/settings.validation.js";
import { createCategorySchema, updateCategorySchema, categoryIdParamsSchema } from "../modules/catalog/category.validation.js";

const router = Router();

router.use(generalLimiter, requireAuth, requireRole("admin"));

// Vendors
router.post("/vendors", validate({ body: createVendorSchema }), vendorController.createVendor);
router.get("/vendors", validate({ query: listVendorsQuerySchema }), vendorController.listVendors);
router.get("/vendors/:vendorId", validate({ params: vendorIdParamsSchema }), vendorController.getVendor);
router.patch(
  "/vendors/:vendorId/status",
  validate({ params: vendorIdParamsSchema, body: setVendorStatusSchema }),
  vendorController.setVendorStatus
);
// Email the vendor a "set your password" link and stop managing the account
router.post("/vendors/:vendorId/handover", validate({ params: vendorIdParamsSchema }), vendorController.handOverVendor);

// Resellers
router.get("/resellers", validate({ query: listResellersQuerySchema }), adminController.listResellers);
router.get("/resellers/:resellerId", validate({ params: resellerIdParamsSchema }), adminController.getReseller);
router.patch(
  "/resellers/:resellerId/status",
  validate({ params: resellerIdParamsSchema, body: setResellerStatusSchema }),
  adminController.setResellerStatus
);

// Products (Stage 3): every vendor's products with vendor price, base price and margin.
// To create or edit a product, act as the vendor and use /vendor/products.
router.get("/products", validate({ query: listProductsQuerySchema }), productController.listAllProducts);
router.get("/products/:productId", validate({ params: productIdParamsSchema }), productController.getProduct);
router.patch(
  "/products/:productId/status",
  validate({ params: productIdParamsSchema, body: setProductStatusSchema }),
  productController.setProductStatus
);
router.patch(
  "/variants/:variantId/base-price",
  validate({ params: variantIdParamsSchema, body: setBasePriceSchema }),
  productController.setBasePrice
);

// Categories (shared by all vendors)
router.get("/categories", categoryController.listAllCategories);
router.post("/categories", validate({ body: createCategorySchema }), categoryController.createCategory);
router.patch(
  "/categories/:categoryId",
  validate({ params: categoryIdParamsSchema, body: updateCategorySchema }),
  categoryController.updateCategory
);

// Admins (new admins get a "set your password" email)
router.get("/admins", adminController.listAdmins);
router.post("/admins", validate({ body: createAdminSchema }), adminController.createAdmin);

// Marketplace rules the admin controls (e.g. the wait before rejoining a vendor)
router.get("/settings", settingsController.getSettings);
router.patch("/settings", validate({ body: updateSettingsSchema }), settingsController.updateSettings);

export default router;
