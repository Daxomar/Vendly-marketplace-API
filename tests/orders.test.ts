// Stage 4: an order from cart to final, as in the story doc. Paystack is faked here: it says every
// payment is paid, for exactly what was asked.
//   Ama's store (7KQ3MX/gadgets) → quote → checkout → paid → TechHub starts it → admin pays
//   TechHub → sent → delivered; plus "My orders" by device, complaints, refunds and stock.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, type Client } from "./helpers.js";
import { Order } from "../src/models/index.js";

const charged = new Map<string, number>();
vi.mock("../src/lib/payments/paystack.js", () => ({
  paystack: {
    initialize: async (p: any) => {
      charged.set(p.reference, p.amount);
      return { paymentUrl: `https://checkout.paystack.test/${p.reference}` };
    },
    verify: async (reference: string) => ({ paid: true, stillPaying: false, amount: charged.get(reference), fee: 100 }),
    checkSignature: () => true,
    resolveAccount: async (accountNumber: string) => ({ accountName: "AMA MENSAH", accountNumber }),
    banks: async () => [],
  },
}));

const DEVICE = "test-device-0123456789abcdef";
const customer = newClient();
let admin: Client;
let techHub: Client;
let ama: Client;
let variantId: string;
let locationId: string;
let order: { orderCode: string; orderUrl: string; total: number };
const token = () => new URL(order.orderUrl).searchParams.get("t")!;

beforeAll(async () => {
  await startTestApp();
  admin = await signInAdmin();
  techHub = await signIn("techhub@vendly.local");
  ama = await signIn("ama@vendly.local");
  const product = (await customer.get("/api/v1/store/7KQ3MX/gadgets/products/iphone-15")).body.data;
  variantId = product.variants.find((v: any) => v.label === "128GB / Black").id;
  const places = (await customer.get("/api/v1/store/7KQ3MX/gadgets/delivery")).body.data;
  locationId = places.find((p: any) => p.name === "Osu").id;
});
afterAll(stopTestApp);

describe("checkout", () => {
  it("quotes the cart: Ama's price, delivery and the service fee", async () => {
    const res = await customer.post("/api/v1/store/7KQ3MX/gadgets/quote", { items: [{ variantId, qty: 1 }], locationId });
    expect(res.status).toBe(200);
    expect(res.body.data.subtotal).toBe(990000); // Ama's ₵9,900
    expect(res.body.data.delivery.fee).toBe(2500);
    expect(res.body.data.serviceFee).toBeGreaterThan(0);
    expect(res.body.data.total).toBe(990000 + 2500 + res.body.data.serviceFee);
    expect(JSON.stringify(res.body)).not.toContain("vendorPrice");
  });

  it("refuses a total that changed since the page showed it", async () => {
    const res = await customer.post("/api/v1/store/7KQ3MX/gadgets/checkout", {
      items: [{ variantId, qty: 1 }], locationId, expectedTotal: 1, customer: { name: "Esi Mensah", phone: "0241234567", address: "12 Oxford St, Osu" },
    });
    expect(res.body.code).toBe("PRICE_CHANGED");
  });

  it("places the order and returns the Paystack link", async () => {
    const q = (await customer.post("/api/v1/store/7KQ3MX/gadgets/quote", { items: [{ variantId, qty: 1 }], locationId })).body.data;
    const res = await customer.post("/api/v1/store/7KQ3MX/gadgets/checkout", {
      items: [{ variantId, qty: 1 }], locationId, expectedTotal: q.total, deviceId: DEVICE,
      customer: { name: "Esi Mensah", phone: "0241234567", address: "12 Oxford St, Osu" },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.paymentUrl).toContain("paystack");
    order = res.body.data;
  });

  it("the order page confirms the payment with Paystack", async () => {
    const res = await customer.get(`/api/v1/orders/${order.orderCode}?t=${token()}`);
    expect(res.body.data.status).toBe("pending");
    expect(res.body.data.step).toBe("new");
    expect(JSON.stringify(res.body)).not.toContain("TechHub");
  });

  it("a wrong link token finds nothing", async () => {
    expect((await customer.get(`/api/v1/orders/${order.orderCode}?t=not-the-right-token`)).body.code).toBe("ORDER_NOT_FOUND");
  });

  it("My orders lists what this phone bought", async () => {
    const res = await customer.post("/api/v1/orders/mine", { deviceId: DEVICE });
    expect(res.body.data.map((o: any) => o.code)).toContain(order.orderCode);
    expect((await customer.post("/api/v1/orders/mine", { deviceId: "another-device-0123456789" })).body.data).toHaveLength(0);
  });
});

describe("the journey", () => {
  let id: string;

  it("TechHub sees it without the customer, and starts it", async () => {
    const list = await techHub.get("/api/v1/vendor/orders?tab=pending");
    const mine = list.body.data.find((o: any) => o.code === order.orderCode);
    expect(mine.customer).toBeNull();
    // Tab totals are exact over all its orders, page size doesn't matter
    const one = await techHub.get("/api/v1/vendor/orders?tab=pending&limit=1");
    expect(one.body.meta.totals.pending.count).toBe(list.body.meta.total);
    expect(one.body.meta.totals.pending.toVendor).toBe(list.body.data.reduce((t: number, o: any) => t + o.toVendor, 0));
    id = mine.id;
    const res = await techHub.post(`/api/v1/vendor/orders/${id}/start`, { pickup: "12 Oxford Street, Osu" });
    expect(res.body.data.step).toBe("asked");
  });

  it("TechHub can't mark itself paid or sent before Vendly pays", async () => {
    expect((await techHub.post(`/api/v1/vendor/orders/${id}/sent`)).body.code).toBe("ORDER_STEP_NOT_ALLOWED");
  });

  it("the admin pays TechHub after the call, and the order moves on by itself", async () => {
    expect((await admin.get("/api/v1/admin/orders/payment-requests")).body.data.some((o: any) => o.code === order.orderCode)).toBe(true);
    const res = await admin.post("/api/v1/admin/orders/pay-vendor", { orderIds: [id], method: "momo", reference: "MP2612.1234", confirmedByPhone: true });
    expect(res.body.data.paid).toBe(1);
    const seen = await techHub.get(`/api/v1/vendor/orders/${id}`);
    expect(seen.body.data.step).toBe("vendor_paid");
    expect(seen.body.data.vendorPayment.reference).toBe("MP2612.1234");
  });

  it("sent out, then delivered, with the final time set", async () => {
    expect((await admin.post(`/api/v1/admin/orders/${id}/sent`)).body.data.status).toBe("processing");
    const res = await admin.post(`/api/v1/admin/orders/${id}/delivered`);
    expect(res.body.data.status).toBe("delivered");
    expect(new Date(res.body.data.finalAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("the customer complains once; the admin settles it", async () => {
    const first = await customer.post(`/api/v1/orders/${order.orderCode}/complaints`, { t: token(), reason: "damaged", message: "The screen is cracked" });
    expect(first.status).toBe(201);
    const second = await customer.post(`/api/v1/orders/${order.orderCode}/complaints`, { t: token(), reason: "damaged", message: "Again" });
    expect(second.body.code).toBe("COMPLAINT_OPEN");
    const list = await admin.get("/api/v1/admin/complaints?status=open");
    const c = list.body.data.find((x: any) => x.code === order.orderCode);
    const settled = await admin.patch(`/api/v1/admin/complaints/${c._id}`, { status: "resolved", resolution: "TechHub swapped the phone" });
    expect(settled.body.data.status).toBe("resolved");
    const page = await customer.get(`/api/v1/orders/${order.orderCode}?t=${token()}`);
    expect(page.body.data.complaints[0].resolution).toBe("TechHub swapped the phone");
  });
});

describe("refunds", () => {
  it("a refund keeps the service fee and puts the stock back", async () => {
    const before = (await customer.get("/api/v1/store/7KQ3MX/gadgets/products/iphone-15")).body.data.variants.find((v: any) => v.id === variantId).available;
    const q = (await customer.post("/api/v1/store/7KQ3MX/gadgets/quote", { items: [{ variantId, qty: 1 }], locationId })).body.data;
    const placed = (await customer.post("/api/v1/store/7KQ3MX/gadgets/checkout", {
      items: [{ variantId, qty: 1 }], locationId, expectedTotal: q.total, customer: { name: "Yaw Darko", phone: "0209876543", address: "Labone, near the school" },
    })).body.data;
    await customer.get(`/api/v1/orders/${placed.orderCode}?t=${new URL(placed.orderUrl).searchParams.get("t")}`); // paid
    const row = (await admin.get("/api/v1/admin/orders?tab=pending")).body.data.find((o: any) => o.code === placed.orderCode);
    const res = await admin.post(`/api/v1/admin/orders/${row._id}/refund`, { reason: "Customer changed her mind" });
    expect(res.body.data.status).toBe("refunded");
    expect(res.body.data.refundAmount).toBe(q.total - q.serviceFee);
    const after = (await customer.get("/api/v1/store/7KQ3MX/gadgets/products/iphone-15")).body.data.variants.find((v: any) => v.id === variantId).available;
    expect(after).toBe(before);
  });
});

describe("a refund after delivery (inside the 24 hours)", () => {
  // Place, pay, pay TechHub, send, deliver: then the customer returns it at hour 23.
  // Uses the Blue iPhone (stock 3) so the Black one's stock is left for the other tests.
  let blueId: string;
  beforeAll(async () => {
    const product = (await customer.get("/api/v1/store/7KQ3MX/gadgets/products/iphone-15")).body.data;
    blueId = product.variants.find((v: any) => v.label === "128GB / Blue").id;
  });
  async function deliveredOrder() {
    const variantId = blueId;
    const q = (await customer.post("/api/v1/store/7KQ3MX/gadgets/quote", { items: [{ variantId, qty: 1 }], locationId })).body.data;
    const placed = (await customer.post("/api/v1/store/7KQ3MX/gadgets/checkout", {
      items: [{ variantId, qty: 1 }], locationId, expectedTotal: q.total, customer: { name: "Efua Ansah", phone: "0201112223", address: "Osu, Oxford St" },
    })).body.data;
    await customer.get(`/api/v1/orders/${placed.orderCode}?t=${new URL(placed.orderUrl).searchParams.get("t")}`); // paid
    const row = (await admin.get("/api/v1/admin/orders?tab=pending")).body.data.find((o: any) => o.code === placed.orderCode);
    await admin.post("/api/v1/admin/orders/pay-vendor", { orderIds: [row._id], method: "momo", reference: "MP2612.7777", confirmedByPhone: true });
    await admin.post(`/api/v1/admin/orders/${row._id}/sent`);
    const delivered = (await admin.post(`/api/v1/admin/orders/${row._id}/delivered`)).body.data;
    return { id: row._id, code: placed.orderCode, order: delivered };
  }

  it("payment and delivery are two fields: paid + delivered", async () => {
    const { order: o } = await deliveredOrder();
    expect(o.paymentStatus).toBe("success");
    expect(o.deliveryStatus).toBe("delivered");
    expect(o.status).toBe("delivered");
  });

  it("refunding it drops the commission and the revenue, and TechHub owes Vendly back", async () => {
    const { id, code, order: o } = await deliveredOrder();
    const moneyBefore = (await ama.get("/api/v1/reseller/money")).body.data;
    const revenueBefore = (await admin.get("/api/v1/admin/revenue")).body.data;

    const res = await admin.post(`/api/v1/admin/orders/${id}/refund`, { reason: "Returned at hour 23: wrong colour" });
    expect(res.status).toBe(200);
    expect(res.body.data.paymentStatus).toBe("refunded");
    expect(res.body.data.deliveryStatus).toBe("delivered"); // the parcel facts don't change
    expect(res.body.data.vendorRefund.owed).toBe(o.toVendor);

    const moneyAfter = (await ama.get("/api/v1/reseller/money")).body.data;
    expect(moneyAfter.onTheWay).toBe(moneyBefore.onTheWay - o.resellerProfit);
    const mine = (await ama.get("/api/v1/reseller/orders?tab=closed")).body.data.find((x: any) => x.code === code);
    expect(mine.commission).toBe("cancelled");

    const revenueAfter = (await admin.get("/api/v1/admin/revenue")).body.data;
    expect(revenueAfter.paid).toBe(revenueBefore.paid - o.total);
    expect(revenueAfter.refunds.orders).toBe(revenueBefore.refunds.orders + 1);

    // TechHub pays Vendly back and takes the phone back
    expect((await admin.get("/api/v1/admin/vendor-refunds")).body.data.some((x: any) => x.code === code)).toBe(true);
    const back = await admin.post(`/api/v1/admin/orders/${id}/vendor-paid-back`, { reference: "MP2612.8888" });
    expect(back.body.data.vendorRefund.paidBackAt).toBeTruthy();
    expect((await admin.get("/api/v1/admin/vendor-refunds")).body.data.some((x: any) => x.code === code)).toBe(false);
  });

  it("after the 24 hours the commission is earned and the order can't be refunded", async () => {
    const { id, code } = await deliveredOrder();
    await Order.updateOne({ code }, { finalAt: new Date(Date.now() - 1000) });
    const mine = (await ama.get("/api/v1/reseller/orders?tab=delivered")).body.data.find((x: any) => x.code === code);
    expect(mine.commission).toBe("earned");
    expect((await admin.post(`/api/v1/admin/orders/${id}/refund`, { reason: "Too late" })).body.code).toBe("ORDER_STEP_NOT_ALLOWED");
  });
});

describe("Ama's money and withdrawals", () => {
  it("profit is on its way until the order is final, then available", async () => {
    const before = (await ama.get("/api/v1/reseller/money")).body.data;
    expect(before.onTheWay).toBeGreaterThan(0);
    // Jump past the 24 hours: the delivered order from "the journey" becomes final
    await Order.updateOne({ code: order.orderCode }, { finalAt: new Date(Date.now() - 1000) });
    const after = (await ama.get("/api/v1/reseller/money")).body.data;
    expect(after.available).toBeGreaterThan(0);
    expect(after.stores[0].earned).toBe(after.available);
  });

  it("needs payout details checked with Paystack first", async () => {
    const res = await ama.post("/api/v1/reseller/payouts", { amount: 2000 });
    expect(["PAYOUT_DETAILS_MISSING", "PAYOUT_TOO_SMALL"]).toContain(res.body.code);
  });

  it("asks for a payout, only one at a time, and the admin sends it", async () => {
    await ama.patch("/api/v1/reseller/profile", { payoutDetails: { method: "momo", bankCode: "MTN", network: "MTN", accountName: "Ama Mensah", accountNumber: "0245556666" } });
    const money = (await ama.get("/api/v1/reseller/money")).body.data;
    const asked = await ama.post("/api/v1/reseller/payouts", { amount: money.available });
    expect(asked.status).toBe(201);
    expect(asked.body.data.net).toBe(money.available - asked.body.data.fee);
    expect((await ama.post("/api/v1/reseller/payouts", { amount: 100 })).body.code).toBe("PAYOUT_ALREADY_REQUESTED");
    expect((await ama.get("/api/v1/reseller/money")).body.data.available).toBe(0);

    const list = await admin.get("/api/v1/admin/payouts?status=requested&search=ama");
    const p = list.body.data.find((x: any) => x.id === asked.body.data.id);
    expect(p.liveAvailable).toBe(money.available);
    const before = (await admin.get("/api/v1/admin/revenue")).body.data;
    // Sending it cost Vendly ₵1.00 (the MoMo charge): logged with the send, it lowers what Vendly kept
    const sent = await admin.patch(`/api/v1/admin/payouts/${p.id}`, { status: "sent", reference: "MP2612.9999", transferFee: 100 });
    expect(sent.body.data.status).toBe("sent");
    const after = (await admin.get("/api/v1/admin/revenue")).body.data;
    expect(after.withdrawalTransferFees).toBe(before.withdrawalTransferFees + 100);
    expect(after.kept).toBe(before.kept + asked.body.data.fee - 100);
    expect(JSON.stringify((await ama.get("/api/v1/reseller/payouts")).body)).not.toContain("transferFee");
    expect((await ama.get("/api/v1/reseller/money")).body.data.paidOut).toBe(money.available);
  });

  it("her orders list shows her profit, never the vendor price", async () => {
    const res = await ama.get("/api/v1/reseller/orders?tab=delivered");
    expect(res.body.data.some((o: any) => o.code === order.orderCode)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("vendorPrice");
  });
});

describe("Buy for self", () => {
  it("quotes at base price with no profit", async () => {
    const vendorId = (await ama.get("/api/v1/reseller/vendors/techhub")).body.data.id;
    const res = await ama.post(`/api/v1/reseller/buy/${vendorId}/quote`, { items: [{ variantId, qty: 1 }], locationId });
    expect(res.status).toBe(200);
    expect(res.body.data.subtotal).toBe(950000); // the seeded base price (₵9,500), no profit
  });
});

describe("vendor delivery", () => {
  it("is locked until an admin allows it, then own prices wait for approval", async () => {
    const mine = (await techHub.get("/api/v1/vendor/delivery")).body.data;
    expect(mine.canManage).toBe(false);
    expect((await techHub.patch(`/api/v1/vendor/delivery/${locationId}`, { isOn: false })).body.code).toBe("DELIVERY_LOCKED");
    const vendorId = (await admin.get("/api/v1/admin/vendors?search=TECHHUB")).body.data[0].id;
    await admin.patch(`/api/v1/admin/vendors/${vendorId}/delivery-access`, { canManageDelivery: true });
    const asked = await techHub.patch(`/api/v1/vendor/delivery/${locationId}`, { ownPrice: 3000 });
    expect(asked.body.data.places.find((p: any) => p.id === locationId).ownPriceStatus).toBe("pending");
    const req = (await admin.get("/api/v1/admin/delivery-requests")).body.data[0];
    await admin.patch(`/api/v1/admin/delivery-requests/${req.id}`, { approve: true });
    const place = (await techHub.get("/api/v1/vendor/delivery")).body.data.places.find((p: any) => p.id === locationId);
    expect(place.by).toBe("vendor");
    expect(place.price).toBe(3000);
  });
});

describe("home charts", () => {
  it("admin and vendor overviews count this month's orders", async () => {
    expect((await admin.get("/api/v1/admin/overview")).body.data.thisMonth.orders).toBeGreaterThan(0);
    expect((await techHub.get("/api/v1/vendor/overview")).body.data.thisMonth.paid).toBeGreaterThan(0);
    const vo = (await techHub.get("/api/v1/vendor/overview")).body.data;
    expect(vo.thisMonth.revenue).toBeGreaterThan(0); // sold this month, paid out or not
  });

  it("revenue adds up: customers paid = items + delivery + service fees, split by vendor", async () => {
    const r = (await admin.get("/api/v1/admin/revenue")).body.data;
    expect(r.orders).toBeGreaterThan(0);
    expect(r.paid).toBe(r.items + r.delivery + r.service);
    expect(r.byVendor.reduce((t: number, v: any) => t + v.sales, 0)).toBe(r.items);
    expect(r.byVendor.reduce((t: number, v: any) => t + v.kept, 0)).toBe(r.margin);
    expect((await admin.get("/api/v1/admin/revenue?month=2026-13")).status).toBe(400);
    expect((await techHub.get("/api/v1/admin/revenue")).status).toBe(403);
    // What's still to send: vendors not yet paid, commission not yet withdrawn, riders not yet done
    expect(r.toSend.vendors.amount).toBeGreaterThanOrEqual(0);
    expect(r.toSend.resellers.amount).toBeGreaterThanOrEqual(0);
    const home = (await admin.get("/api/v1/admin/overview")).body.data;
    expect(home.owed).toEqual(r.toSend);
    // All time: everything since the first order, the same rules; Home's cards use the same numbers
    const all = (await admin.get("/api/v1/admin/revenue?month=all")).body.data;
    expect(all.month).toBe("all");
    expect(all.paid).toBeGreaterThanOrEqual(r.paid);
    expect(home.allTime).toEqual({ sales: all.paid, orders: all.orders, profit: all.kept });
  });
});

describe("people pages", () => {
  it("admin reseller and vendor numbers come from paid orders", async () => {
    const r = (await admin.get("/api/v1/admin/stats/resellers")).body.data;
    expect(r.totals.volume).toBeGreaterThan(0);
    const amaId = Object.keys(r.byId)[0];
    expect(r.byId[amaId].orders).toBeGreaterThan(0);
    const detail = (await admin.get(`/api/v1/admin/stats/resellers/${amaId}`)).body.data;
    expect(detail.customers).toBeGreaterThan(0);
    expect(detail.thisMonth.days.length).toBeGreaterThan(27);
    expect(detail.recentOrders.length).toBeGreaterThan(0);
    expect(Array.isArray(detail.payouts)).toBe(true);
    const v = (await admin.get("/api/v1/admin/stats/vendors")).body.data;
    expect(Object.values(v.byId).some((x: any) => x.orders > 0)).toBe(true);
    const mine = (await techHub.get("/api/v1/vendor/stats/resellers")).body.data;
    expect(Object.values(mine.byId).some((x: any) => x.yourSales > 0)).toBe(true);
    expect((await techHub.get("/api/v1/admin/stats/vendors")).status).toBe(403);
    // Tab counts on complaints and withdrawals are exact counts by status
    const c = (await admin.get("/api/v1/admin/complaints?limit=1")).body.meta;
    expect(c.counts.open).toBe(c.open);
    const p = (await admin.get("/api/v1/admin/payouts?status=requested&limit=1")).body.meta;
    expect(p.counts.requested).toBe(p.waiting);
    const mySales = (await ama.get("/api/v1/reseller/sales")).body.data;
    expect(mySales.thisMonth.days.length).toBeGreaterThan(27);
  });
});
