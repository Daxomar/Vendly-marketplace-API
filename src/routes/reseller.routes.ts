// RESELLER routes, mounted at /api/v1/reseller.
// The guard chain is applied ONCE below, so every route in this file is
// automatically: logged in → role "user" (reseller) → req.reseller loaded.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireRole } from "../middleware/requireRole.js";
import { loadReseller } from "../middleware/loadReseller.js";
import { generalLimiter } from "../middleware/rateLimiters.js";
import { validate } from "../middleware/validate.js";
import * as orderController from "../modules/orders/order.controller.js";
import * as orderV from "../modules/orders/order.validation.js";
import * as profileController from "../modules/profiles/profile.controller.js";
import * as payoutAccountController from "../modules/payouts/payoutAccount.controller.js";
import { payoutBanksQuerySchema, payoutCheckSchema } from "../modules/profiles/profile.validation.js";
import * as membershipController from "../modules/memberships/membership.controller.js";
import * as catalogueController from "../modules/resellerCatalog/resellerCatalog.controller.js";
import {
  storeParamsSchema,
  storeProductParamsSchema,
  catalogueQuerySchema,
  setPriceSchema,
  shareKitQuerySchema,
} from "../modules/resellerCatalog/resellerCatalog.validation.js";
import { updateResellerProfileSchema, updateStoreConfigSchema } from "../modules/profiles/profile.validation.js";
import {
  joinVendorSchema,
  resellerVendorsQuerySchema,
  membershipIdParamsSchema,
  updateStoreSchema,
  directoryQuerySchema,
} from "../modules/memberships/membership.validation.js";
import * as exploreController from "../modules/explore/explore.controller.js";
import { exploreVendorParamsSchema, exploreProductParamsSchema, exploreProductsQuerySchema } from "../modules/explore/explore.validation.js";

const router = Router();

router.use(generalLimiter, requireAuth, requireRole("user"), loadReseller);

// Profile
router.get("/profile", profileController.getResellerProfile);
router.patch("/profile", validate({ body: updateResellerProfileSchema }), profileController.updateResellerProfile);

// Payout details: pick a network or bank, then Paystack says whose name the account is in.
// Saving payoutDetails on /profile checks it again and refuses a name that doesn't match.
router.get("/payout-banks", validate({ query: payoutBanksQuerySchema }), payoutAccountController.banks);
router.post("/payout-check", validate({ body: payoutCheckSchema }), payoutAccountController.check);

// Store branding (shared by all the reseller's stores)
router.get("/store-config", profileController.getStoreConfig);
router.patch("/store-config", validate({ body: updateStoreConfigSchema }), profileController.updateStoreConfig);

// Vendors: browse all (marked joined / not joined) and join one
router.get("/vendors", validate({ query: resellerVendorsQuerySchema }), membershipController.listVendorsForReseller);
router.post("/memberships", validate({ body: joinVendorSchema }), membershipController.joinVendor);

// Explore products: one vendor's shop (base prices before joining, her profit after)
router.get("/vendors/:slug", validate({ params: exploreVendorParamsSchema }), exploreController.getVendor);
router.get(
  "/vendors/:slug/products",
  validate({ params: exploreVendorParamsSchema, query: exploreProductsQuerySchema }),
  exploreController.listProducts
);
router.get("/vendors/:slug/products/:productSlug", validate({ params: exploreProductParamsSchema }), exploreController.getProduct);

// My stores (one per joined vendor): list, rename, leave
router.get("/stores", membershipController.listMyStores);
router.patch(
  "/stores/:membershipId",
  validate({ params: membershipIdParamsSchema, body: updateStoreSchema }),
  membershipController.updateStore
);
router.delete("/stores/:membershipId", validate({ params: membershipIdParamsSchema }), membershipController.leaveVendor);

// A store's products: my prices, what I earn, and the share kit (Stage 3)
router.get(
  "/stores/:membershipId/products",
  validate({ params: storeParamsSchema, query: catalogueQuerySchema }),
  catalogueController.listCatalogue
);
router.get("/stores/:membershipId/products/:productSlug", validate({ params: storeProductParamsSchema }), catalogueController.getProduct);
router.put(
  "/stores/:membershipId/products/:productSlug/price",
  validate({ params: storeProductParamsSchema, body: setPriceSchema }),
  catalogueController.setPrice
);
router.get(
  "/stores/:membershipId/products/:productSlug/share-kit",
  validate({ params: storeProductParamsSchema, query: shareKitQuerySchema }),
  catalogueController.getShareKit
);

// ── Money (Stage 4): live balances, withdrawals, her orders ──
router.get("/sales", orderController.mySales); // Home chart
router.get("/money", orderController.resellerMoney);
router.get("/payouts", orderController.resellerPayouts);
router.post("/payouts", validate({ body: orderV.payoutRequestSchema }), orderController.requestPayout);
router.get("/orders", validate({ query: orderV.resellerOrdersQuerySchema }), orderController.resellerOrders);

// Buy for self: from any approved vendor at base price (the products come from /vendors/:slug/products)
router.get("/buy/:vendorId/delivery", validate({ params: orderV.vendorIdParamsSchema }), orderController.personalChoices);
router.post("/buy/:vendorId/quote", validate({ params: orderV.vendorIdParamsSchema, body: orderV.quoteSchema }), orderController.personalQuote);
router.post("/buy/:vendorId/checkout", validate({ params: orderV.vendorIdParamsSchema, body: orderV.personalCheckoutSchema }), orderController.personalCheckout);

// Complaints on one of her orders (Stage 4)
router.post("/orders/:id/complaints", validate({ params: orderV.orderIdParamsSchema, body: orderV.complaintSchema }), orderController.resellerComplaint);

export default router;
