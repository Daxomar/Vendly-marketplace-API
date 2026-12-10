// Stage 4: an order from cart to final, as in the story doc. Paystack is faked here: it says every
// payment is paid, for exactly what was asked.
//   Ama's store (7KQ3MX/gadgets) → quote → checkout → paid → TechHub starts it → admin pays
//   TechHub → sent → delivered; plus "My orders" by device, complaints, refunds and stock.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, type Client } from "./helpers.js";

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
let variantId: string;
let locationId: string;
let order: { orderCode: string; orderUrl: string; total: number };
const token = () => new URL(order.orderUrl).searchParams.get("t")!;

beforeAll(async () => {
  await startTestApp();
  admin = await signInAdmin();
  techHub = await signIn("techhub@vendly.local");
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
