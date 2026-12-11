// VENDOR routes, mounted at /api/v1/vendor.
// Every route: logged in → role "vendor" → approved vendor loaded (req.vendor).
// While Vendly manages vendors, admins reach these by impersonating the vendor.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { loadVendor } from "../middleware/loadVendor.js";
import { generalLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as orderController from "../modules/orders/order.controller.js";
import * as orderV from "../modules/orders/order.validation.js";
import * as profileController from "../modules/profiles/profile.controller.js";
import * as payoutAccountController from "../modules/payouts/payoutAccount.controller.js";
import { payoutBanksQuerySchema, payoutCheckSchema } from "../modules/profiles/profile.validation.js";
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
  importSchema,
} from "../modules/products/product.validation.js";

const router = Router();

router.use(generalLimiter, requireAuth, requireRole("vendor"), loadVendor);

router.get("/profile", profileController.getVendorProfile);
router.patch("/profile", validate({ body: updateVendorProfileSchema }), profileController.updateVendorProfile);

// Payout details: pick a network or bank, then Paystack says whose name the account is in.
// Saving payoutDetails on /profile checks it again and refuses a name that doesn't match.
router.get("/payout-banks", validate({ query: payoutBanksQuerySchema }), payoutAccountController.banks);
router.post("/payout-check", validate({ body: payoutCheckSchema }), payoutAccountController.check);

// Who sells my products
router.get("/resellers", membershipController.listVendorResellers);
router.get("/resellers/:resellerId", validate({ params: vendorResellerParamsSchema }), membershipController.getVendorReseller);

// My products (Stage 3). Vendors see their own price only, never Vendly's base price.
router.get("/products", validate({ query: listProductsQuerySchema }), productController.listMyProducts);
router.post("/products", validate({ body: createProductSchema }), productController.createProduct);
// CSV import: check the rows (nothing saved), then import the good ones
router.post("/products/import/check", validate({ body: importSchema }), productController.checkImport);
router.post("/products/import", validate({ body: importSchema }), productController.runImport);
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

// ── Orders (Stage 4). The vendor starts an order (asks to be paid) or says it can't fulfil it.
// "Vendly paid you" is never the vendor's to mark: it happens when an admin pays (pay-vendor).
// Sent out / delivered only for orders the vendor delivers itself. ──
router.get("/orders", validate({ query: orderV.listOrdersQuerySchema }), orderController.vendorOrders);
router.get("/orders/:id", validate({ params: orderV.orderIdParamsSchema }), orderController.vendorOrder);
router.post("/orders/:id/start", validate({ params: orderV.orderIdParamsSchema, body: orderV.startSchema }), orderController.vendorStart);
router.post("/orders/:id/cant-fulfil", validate({ params: orderV.orderIdParamsSchema, body: orderV.reasonSchema }), orderController.vendorCantFulfil);
router.post("/orders/:id/sent", validate({ params: orderV.orderIdParamsSchema }), orderController.vendorSent);
router.post("/orders/:id/delivered", validate({ params: orderV.orderIdParamsSchema }), orderController.vendorDelivered);
router.get("/payments", orderController.vendorPayments);
router.get("/stats/resellers", orderController.vendorResellerStats);
router.get("/overview", orderController.vendorOverview);

// Delivery: places, on/off and own-price requests (only once Vendly lets this vendor manage it)
router.get("/delivery", orderController.vendorDelivery);
router.patch("/delivery/:locationId", validate({ params: orderV.locationIdParamsSchema, body: orderV.vendorDeliverySchema }), orderController.updateVendorDelivery);

export default router;
