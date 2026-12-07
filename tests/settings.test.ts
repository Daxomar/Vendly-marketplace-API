// Marketplace rules the admin controls. Each test reads like a manual check.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, signIn, signInAdmin, type Client } from "./helpers.js";
import { VendorMembership } from "../src/models/index.js";

let admin: Client, ama: Client;

beforeAll(async () => {
  await startTestApp();
  [admin, ama] = await Promise.all([signInAdmin(), signIn("ama@vendly.local")]);
});
afterAll(stopTestApp);

describe("marketplace rules (admin settings)", () => {
  it("start with the rejoin wait off, 7 days", async () => {
    const res = await admin.get("/api/v1/admin/settings");
    expect(res.status).toBe(200);
    expect(res.body.data.rejoinWait).toEqual({ enabled: false, days: 7 });
  });

  it("only admins can see or change them", async () => {
    expect((await ama.get("/api/v1/admin/settings")).status).toBe(403);
    expect((await ama.patch("/api/v1/admin/settings", { rejoinWait: { enabled: true } })).status).toBe(403);
  });

  it("refuse anything that isn't a rule, or days outside 1 to 90", async () => {
    expect((await admin.patch("/api/v1/admin/settings", { rejoinWait: { days: 0 } })).status).toBe(400);
    expect((await admin.patch("/api/v1/admin/settings", { somethingElse: true })).status).toBe(400);
  });
});

describe("waiting before rejoining a vendor", () => {
  let membershipId: string, vendorId: string;

  beforeAll(async () => {
    const store = (await ama.get("/api/v1/reseller/stores")).body.data.find((s: any) => s.storeSlug === "gadgets");
    membershipId = store.membershipId;
    vendorId = store.vendor.id;
  });

  it("with the wait off, she can leave and rejoin straight away", async () => {
    expect((await ama.delete(`/api/v1/reseller/stores/${membershipId}`)).status).toBe(200);
    const back = await ama.post("/api/v1/reseller/memberships", { vendorId });
    expect(back.status).toBe(201);
    expect(back.body.data.storeSlug).toBe("gadgets"); // same link as before
  });

  it("with the wait on, rejoining too soon is refused with the date she can", async () => {
    const saved = await admin.patch("/api/v1/admin/settings", { rejoinWait: { enabled: true, days: 7 } });
    expect(saved.body.data.rejoinWait).toEqual({ enabled: true, days: 7 });

    await ama.delete(`/api/v1/reseller/stores/${membershipId}`);
    const res = await ama.post("/api/v1/reseller/memberships", { vendorId });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REJOIN_TOO_SOON");
    expect(new Date(res.body.details.availableAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600 * 1000);
  });

  it("after the wait has passed, she can rejoin", async () => {
    await VendorMembership.updateOne({ _id: membershipId }, { leftAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) });
    expect((await ama.post("/api/v1/reseller/memberships", { vendorId })).status).toBe(201);
  });

  it("turning the wait off lets people rejoin at once again", async () => {
    await ama.delete(`/api/v1/reseller/stores/${membershipId}`);
    await admin.patch("/api/v1/admin/settings", { rejoinWait: { enabled: false } });
    expect((await ama.post("/api/v1/reseller/memberships", { vendorId })).status).toBe(201);
  });
});
