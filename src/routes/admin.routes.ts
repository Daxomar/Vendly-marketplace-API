// ADMIN routes, mounted at /api/v1/admin. Every route: logged in → role "admin".
// User management (list users, ban, impersonate) comes from Better Auth's
// admin plugin at /api/auth/admin/*, so it isn't repeated here.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { generalLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as orderController from "../modules/orders/order.controller.js";
import * as orderV from "../modules/orders/order.validation.js";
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

// Home chart: this month and last month from real orders
router.get("/overview", orderController.adminOverview);
// People pages: sales numbers from paid orders
router.get("/stats/resellers", orderController.resellerStats);
router.get("/stats/resellers/:resellerId", validate({ params: orderV.resellerIdParamsSchema }), orderController.resellerDetailStats);
router.get("/stats/vendors", orderController.vendorStats);
router.get("/stats/vendors/:vendorId/best-sellers", validate({ params: orderV.vendorIdParamsSchema }), orderController.vendorBestSellers);
router.get("/revenue", validate({ query: orderV.revenueQuerySchema }), orderController.adminRevenue);

// ── Orders (Stage 4): every order, the vendor payment step, sent / delivered, refunds ──
router.get("/orders", validate({ query: orderV.listOrdersQuerySchema }), orderController.adminOrders);
router.get("/orders/payment-requests", orderController.paymentRequests);
router.post("/orders/pay-vendor", validate({ body: orderV.payVendorSchema }), orderController.payVendor);
router.get("/orders/:id", validate({ params: orderV.orderIdParamsSchema }), orderController.adminOrder);
router.post("/orders/:id/reject-request", validate({ params: orderV.orderIdParamsSchema, body: orderV.reasonSchema }), orderController.rejectRequest);
router.post("/orders/:id/sent", validate({ params: orderV.orderIdParamsSchema }), orderController.adminSent);
router.post("/orders/:id/delivered", validate({ params: orderV.orderIdParamsSchema }), orderController.adminDelivered);
router.post("/orders/:id/refund", validate({ params: orderV.orderIdParamsSchema, body: orderV.reasonSchema }), orderController.refund);
// Refunded after the vendor was paid: what vendors owe back, and marking it paid back
router.get("/vendor-refunds", orderController.vendorOwes);
router.post("/orders/:id/vendor-paid-back", validate({ params: orderV.orderIdParamsSchema, body: orderV.paidBackSchema }), orderController.vendorPaidBack);
router.post("/orders/:id/hold", validate({ params: orderV.orderIdParamsSchema, body: orderV.holdSchema }), orderController.hold);

// Complaints (customers and resellers raise them; only admins settle them)
router.get("/complaints", validate({ query: orderV.complaintsQuerySchema }), orderController.listComplaints);
router.patch("/complaints/:id", validate({ params: orderV.orderIdParamsSchema, body: orderV.settleComplaintSchema }), orderController.settleComplaint);

// Vendors' own delivery prices, and who may manage their delivery
router.get("/delivery-requests", orderController.priceRequests);
router.patch("/delivery-requests/:id", validate({ params: orderV.orderIdParamsSchema, body: orderV.decidePriceSchema }), orderController.decidePriceRequest);
router.patch("/vendors/:vendorId/delivery-access", validate({ params: orderV.vendorIdParamsSchema, body: orderV.deliveryAccessSchema }), orderController.setDeliveryAccess);

// Reseller payouts: requests with live balances; mark sent (with the reference) or reject
router.get("/payouts", validate({ query: orderV.payoutsQuerySchema }), orderController.listPayouts);
router.patch("/payouts/:id", validate({ params: orderV.orderIdParamsSchema, body: orderV.decidePayoutSchema }), orderController.decidePayout);

// Delivery places and prices
router.get("/delivery-locations", orderController.listLocations);
router.post("/delivery-locations", validate({ body: orderV.createLocationSchema }), orderController.createLocation);
router.patch("/delivery-locations/:id", validate({ params: orderV.orderIdParamsSchema, body: orderV.updateLocationSchema }), orderController.updateLocation);

export default router;
