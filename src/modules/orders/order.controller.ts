// Orders: checkout (customers), the journey (vendors and admins), complaints, delivery places.
// Controllers read the request, call ONE service function and answer. Scope comes from the
// logged-in vendor or reseller, never from the body.
import { Request, Response } from "express";
import * as checkoutService from "./checkout.service.js";
import * as journey from "./journey.service.js";
import * as complaints from "./complaint.service.js";
import * as delivery from "./delivery.service.js";
import * as money from "../payouts/money.service.js";
import * as people from "./people.service.js";
import * as overview from "./overview.service.js";
import { ok, created } from "../../utils/respond.js";

const v = (req: Request) => req.validated as any;
const actingAdmin = (req: Request) => Boolean(req.user?.impersonatedBy);

// ── Customer (public) ──
export async function deliveryChoices(req: Request, res: Response) {
  ok(res, (await checkoutService.deliveryChoices(req.store.vendorId)).map(({ by, ...c }) => c));
}
export async function quote(req: Request, res: Response) {
  ok(res, await checkoutService.quote(req.store, req.body));
}
export async function checkout(req: Request, res: Response) {
  created(res, await checkoutService.checkout(req.store, req.body));
}
export async function customerOrder(req: Request, res: Response) {
  ok(res, await checkoutService.customerOrder(v(req).params.code, v(req).query.t));
}
export async function myOrders(req: Request, res: Response) {
  ok(res, await checkoutService.myOrders(req.body.deviceId));
}
export async function customerComplaint(req: Request, res: Response) {
  created(res, await complaints.customerComplaint(v(req).params.code, req.body));
}

// ── Vendor ──
export async function vendorOrders(req: Request, res: Response) {
  const { items, meta } = await journey.listOrders({ vendorId: req.vendor._id }, v(req).query);
  ok(res, items.map((o: any) => journey.vendorView(o, actingAdmin(req))), meta);
}
export async function vendorOrder(req: Request, res: Response) {
  ok(res, journey.vendorView(await journey.getOrder({ vendorId: req.vendor._id }, v(req).params.id), actingAdmin(req)));
}
export async function vendorStart(req: Request, res: Response) {
  ok(res, journey.vendorView(await journey.startJourney(req.vendor._id, v(req).params.id, req.body.pickup), actingAdmin(req)));
}
export async function vendorCantFulfil(req: Request, res: Response) {
  ok(res, journey.vendorView(await journey.cantFulfil(req.vendor._id, v(req).params.id, req.body.reason), actingAdmin(req)));
}
export async function vendorSent(req: Request, res: Response) {
  ok(res, journey.vendorView(await journey.markSent({ vendorId: req.vendor._id, "delivery.by": "vendor" }, v(req).params.id), actingAdmin(req)));
}
export async function vendorDelivered(req: Request, res: Response) {
  ok(res, journey.vendorView(await journey.markDelivered({ vendorId: req.vendor._id }, v(req).params.id, true), actingAdmin(req)));
}
export async function vendorPayments(req: Request, res: Response) {
  ok(res, await journey.vendorPayments(req.vendor._id));
}

// ── Reseller ──
export async function resellerComplaint(req: Request, res: Response) {
  created(res, await complaints.resellerComplaint(req.reseller._id, v(req).params.id, req.body));
}

// ── Admin ──
export async function adminOrders(req: Request, res: Response) {
  const { items, meta } = await journey.listOrders({}, v(req).query);
  ok(res, items, meta);
}
export async function adminOrder(req: Request, res: Response) {
  ok(res, await journey.getOrder({}, v(req).params.id));
}
export async function payVendor(req: Request, res: Response) {
  ok(res, await journey.payVendor(req.user.id, req.body));
}
export async function paymentRequests(_req: Request, res: Response) {
  ok(res, await journey.paymentRequests());
}
export async function rejectRequest(req: Request, res: Response) {
  ok(res, await journey.rejectRequest(v(req).params.id, req.body.reason));
}
export async function adminSent(req: Request, res: Response) {
  ok(res, await journey.markSent({}, v(req).params.id));
}
export async function adminDelivered(req: Request, res: Response) {
  ok(res, await journey.markDelivered({}, v(req).params.id));
}
export async function refund(req: Request, res: Response) {
  ok(res, await journey.refund(v(req).params.id, req.body.reason));
}
export async function vendorOwes(_req: Request, res: Response) {
  ok(res, await journey.vendorOwes());
}
export async function vendorPaidBack(req: Request, res: Response) {
  ok(res, await journey.vendorPaidBack(v(req).params.id, req.body.reference));
}
export async function hold(req: Request, res: Response) {
  ok(res, await journey.holdProfit(v(req).params.id, req.body.held));
}
export async function listComplaints(req: Request, res: Response) {
  const { items, meta } = await complaints.listComplaints(v(req).query);
  ok(res, items, meta);
}
export async function settleComplaint(req: Request, res: Response) {
  ok(res, await complaints.settleComplaint(req.user.id, v(req).params.id, req.body));
}
export async function listLocations(_req: Request, res: Response) {
  ok(res, await delivery.listLocations());
}
export async function createLocation(req: Request, res: Response) {
  created(res, await delivery.createLocation(req.body));
}
export async function updateLocation(req: Request, res: Response) {
  ok(res, await delivery.updateLocation(v(req).params.id, req.body));
}

// ── Paystack webhook (raw body; mounted in app.ts before express.json) ──
export async function paystackWebhook(req: Request, res: Response) {
  ok(res, await checkoutService.handlePaystackWebhook(req.body as Buffer, req.headers["x-paystack-signature"] as string | undefined));
}

// ── Reseller money, orders and Buy for self (Stage 4) ──

export async function resellerMoney(req: Request, res: Response) {
  ok(res, await money.resellerMoney(req.reseller._id));
}
export async function resellerPayouts(req: Request, res: Response) {
  ok(res, await money.resellerPayouts(req.reseller._id));
}
export async function requestPayout(req: Request, res: Response) {
  created(res, await money.requestPayout(req.reseller._id, req.body.amount));
}
export async function resellerOrders(req: Request, res: Response) {
  const { items, meta } = await money.resellerOrders(req.reseller._id, v(req).query);
  ok(res, items, meta);
}
export async function personalChoices(req: Request, res: Response) {
  const store = await checkoutService.personalStore(req.reseller._id, v(req).params.vendorId);
  ok(res, (await checkoutService.deliveryChoices(store.vendorId)).map(({ by, ...c }) => c));
}
export async function personalQuote(req: Request, res: Response) {
  ok(res, await checkoutService.quote(await checkoutService.personalStore(req.reseller._id, v(req).params.vendorId), req.body, true));
}
export async function personalCheckout(req: Request, res: Response) {
  created(res, await checkoutService.checkout(await checkoutService.personalStore(req.reseller._id, v(req).params.vendorId), req.body, true));
}

// ── Admin payouts ──
export async function listPayouts(req: Request, res: Response) {
  const { items, meta } = await money.listPayouts(v(req).query);
  ok(res, items, meta);
}
export async function decidePayout(req: Request, res: Response) {
  ok(res, await money.decidePayout(req.user.id, v(req).params.id, req.body));
}

// ── Vendor delivery ──
export async function vendorDelivery(req: Request, res: Response) {
  ok(res, await delivery.vendorDelivery(req.vendor._id));
}
export async function updateVendorDelivery(req: Request, res: Response) {
  ok(res, await delivery.updateVendorDelivery(req.vendor._id, v(req).params.locationId, req.body));
}
export async function priceRequests(_req: Request, res: Response) {
  ok(res, await delivery.priceRequests());
}
export async function decidePriceRequest(req: Request, res: Response) {
  ok(res, await delivery.decidePriceRequest(v(req).params.id, req.body.approve));
}
export async function setDeliveryAccess(req: Request, res: Response) {
  ok(res, await delivery.setDeliveryAccess(v(req).params.vendorId, req.body.canManageDelivery));
}

// ── Home charts ──
export async function adminOverview(_req: Request, res: Response) {
  ok(res, await overview.adminOverview());
}
export async function adminRevenue(req: Request, res: Response) {
  ok(res, await overview.adminRevenue(req.validated.query.month));
}
export async function vendorOverview(req: Request, res: Response) {
  ok(res, await overview.vendorOverview(req.vendor._id));
}

// People pages: sales numbers from paid orders
export async function resellerStats(_req: Request, res: Response) {
  ok(res, await people.resellerStats());
}
export async function resellerDetailStats(req: Request, res: Response) {
  ok(res, await people.resellerDetail(v(req).params.resellerId));
}
export async function vendorStats(_req: Request, res: Response) {
  ok(res, await people.vendorStats());
}
export async function vendorBestSellers(req: Request, res: Response) {
  ok(res, await people.vendorBestSellers(v(req).params.vendorId));
}
export async function vendorResellerStats(req: Request, res: Response) {
  ok(res, await people.vendorResellerStats(req.vendor._id));
}
export async function mySales(req: Request, res: Response) {
  ok(res, await people.mySales(req.reseller._id));
}
