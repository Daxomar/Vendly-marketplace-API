// PUBLIC: no login needed. Vendor directory, categories and the stores
// customers shop in. Checkout arrives here in Stage 4.
import { Router } from "express";
import { lenientLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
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

export default router;
