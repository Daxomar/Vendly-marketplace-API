// PUBLIC: no login needed. Vendor directory, categories and the stores
// customers shop in, and checkout (Stage 4).
import { Router } from "express";
import { lenientLimiter, strictLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as orderController from "../modules/orders/order.controller.js";
import * as orderV from "../modules/orders/order.validation.js";
import { resolveStore } from "../middleware/resolveStore.js";
import { storeMissLimiter } from "../middleware/storeMissLimiter.js";
import * as categoryController from "../modules/catalog/category.controller.js";
import * as directoryController from "../modules/directory/directory.controller.js";
import * as storeController from "../modules/store/store.controller.js";
import { directoryQuerySchema } from "../modules/memberships/membership.validation.js";
import { resellerParamsSchema, storeParamsSchema, productParamsSchema, storeProductsQuerySchema } from "../modules/store/store.validation.js";
import { vendorSlugParamsSchema } from "../modules/directory/directory.validation.js";

const router = Router();

router.use(lenientLimiter);

router.get("/categories", categoryController.listCategories);

// Vendor directory (landing page)
router.get("/vendors", validate({ query: directoryQuerySchema }), directoryController.listDirectory);
router.get("/vendors/:slug", validate({ params: vendorSlugParamsSchema }), directoryController.getDirectoryVendor);

// Stores: /store/7KQ3MX (all her stores) and /store/7KQ3MX/gadgets/...
// Too many "store not found" from one IP = someone guessing links: blocked for a while.
router.use("/store", storeMissLimiter);
router.get("/store/:resellerCode", validate({ params: resellerParamsSchema }), storeController.getResellerHub);
router.get("/store/:resellerCode/:storeSlug", validate({ params: storeParamsSchema }), resolveStore, storeController.getStoreInfo);
router.get(
  "/store/:resellerCode/:storeSlug/products",
  validate({ params: storeParamsSchema, query: storeProductsQuerySchema }),
  resolveStore,
  storeController.listStoreProducts
);
router.get(
  "/store/:resellerCode/:storeSlug/products/:productSlug",
  validate({ params: productParamsSchema }),
  resolveStore,
  storeController.getStoreProduct
);

// ── Checkout (Stage 4): delivery places, a fresh quote, then the order and its Paystack link ──
router.get("/store/:resellerCode/:storeSlug/delivery", validate({ params: storeParamsSchema }), resolveStore, orderController.deliveryChoices);
router.post("/store/:resellerCode/:storeSlug/quote", validate({ params: storeParamsSchema, body: orderV.quoteSchema }), resolveStore, orderController.quote);
router.post("/store/:resellerCode/:storeSlug/checkout", strictLimiter, validate({ params: storeParamsSchema, body: orderV.checkoutSchema }), resolveStore, orderController.checkout);

// The customer's order page (private link), orders from this phone, and complaints
router.get("/orders/:code", validate({ params: orderV.orderCodeParamsSchema, query: orderV.orderTokenQuerySchema }), orderController.customerOrder);
router.post("/orders/mine", validate({ body: orderV.myOrdersSchema }), orderController.myOrders);
router.post("/orders/:code/complaints", strictLimiter, validate({ params: orderV.orderCodeParamsSchema, body: orderV.customerComplaintSchema }), orderController.customerComplaint);

export default router;
