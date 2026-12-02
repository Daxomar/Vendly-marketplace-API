// VENDOR routes, mounted at /api/v1/vendor.
// Every route: logged in → role "vendor" → approved vendor loaded (req.vendor).
// While Vendly manages vendors, admins reach these by impersonating the vendor.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { loadVendor } from "../middleware/loadVendor.js";
import { generalLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as profileController from "../modules/profiles/profile.controller.js";
import * as membershipController from "../modules/memberships/membership.controller.js";
import { updateVendorProfileSchema } from "../modules/profiles/profile.validation.js";
import { vendorResellerParamsSchema } from "../modules/memberships/membership.validation.js";
import * as productController from "../modules/products/product.controller.js";
import * as uploadController from "../modules/uploads/upload.controller.js";
import {
  createProductSchema,
  updateProductSchema,
  createVariantSchema,
  updateVariantSchema,
  productIdParamsSchema,
  variantParamsSchema,
  listProductsQuerySchema,
} from "../modules/products/product.validation.js";

const router = Router();

router.use(generalLimiter, requireAuth, requireRole("vendor"), loadVendor);

router.get("/profile", profileController.getVendorProfile);
router.patch("/profile", validate({ body: updateVendorProfileSchema }), profileController.updateVendorProfile);

// Who sells my products
router.get("/resellers", membershipController.listVendorResellers);
router.get("/resellers/:resellerId", validate({ params: vendorResellerParamsSchema }), membershipController.getVendorReseller);

// My products (Stage 3). Vendors see their own price only, never Vendly's base price.
router.get("/products", validate({ query: listProductsQuerySchema }), productController.listMyProducts);
router.post("/products", validate({ body: createProductSchema }), productController.createProduct);
router.get("/products/:productId", validate({ params: productIdParamsSchema }), productController.getMyProduct);
router.patch("/products/:productId", validate({ params: productIdParamsSchema, body: updateProductSchema }), productController.updateProduct);
router.delete("/products/:productId", validate({ params: productIdParamsSchema }), productController.archiveProduct);
router.post("/products/:productId/variants", validate({ params: productIdParamsSchema, body: createVariantSchema }), productController.addVariant);
router.patch(
  "/products/:productId/variants/:variantId",
  validate({ params: variantParamsSchema, body: updateVariantSchema }),
  productController.updateVariant
);

// Signed fields so the browser can upload a product photo or clip straight to Cloudinary
router.post("/uploads/signature", uploadController.signVendorImageUpload);

export default router;
