// Reseller + vendor areas, role guards, error handling (Stage 1 checklist B, C, D, F)
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, type Client } from "./helpers.js";

let ama: Client;
let techHub: Client;

beforeAll(async () => {
  await startTestApp();
  ama = await signIn("ama@vendly.local");
  techHub = await signIn("techhub@vendly.local");
});
afterAll(stopTestApp);

describe("reseller area (Ama)", () => {
  it("/me shows Ama as a reseller with code 7KQ3MX", async () => {
    const res = await ama.get("/api/v1/me");
    expect(res.body.data.role).toBe("reseller");
    expect(res.body.data.profile.resellerCode).toBe("7KQ3MX");
  });

  it("updates store branding without wiping other fields", async () => {
    const res = await ama.patch("/api/v1/reseller/store-config", { branding: { tagline: "Campus favourites", themePreset: "sunset" } });
    expect(res.status).toBe(200);
    expect(res.body.data.branding.tagline).toBe("Campus favourites");
    expect(res.body.data.branding.themePreset).toBe("sunset");
    expect(res.body.data.branding.storeName).toBe("Ama's Picks"); // untouched
  });

  it("rejects a theme that doesn't exist", async () => {
    const res = await ama.patch("/api/v1/reseller/store-config", { branding: { themePreset: "purple" } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("ignores attempts to change protected fields", async () => {
    const res = await ama.patch("/api/v1/reseller/profile", { balances: { available: 999999 }, resellerCode: "HACK1", status: "active" });
    expect(res.status).toBe(200);
    expect(res.body.data.balances.available).toBe(0);
    expect(res.body.data.resellerCode).toBe("7KQ3MX");
  });

  it("saves payout details", async () => {
    const payoutDetails = { method: "momo", network: "MTN", accountName: "Ama Mensah", accountNumber: "0245556666" };
    const res = await ama.patch("/api/v1/reseller/profile", { payoutDetails });
    expect(res.body.data.payoutDetails).toMatchObject(payoutDetails);
  });
});

describe("role guards", () => {
  it("blocks a reseller from vendor routes", async () => {
    const res = await ama.get("/api/v1/vendor/profile");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("INSUFFICIENT_PERMISSIONS");
  });

  it("blocks a reseller from admin routes", async () => {
    const res = await ama.get("/api/v1/admin/vendors");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("INSUFFICIENT_PERMISSIONS");
  });

  it("blocks a vendor from reseller routes", async () => {
    const res = await techHub.get("/api/v1/reseller/profile");
    expect(res.status).toBe(403);
  });

  it("blocks logged-out callers", async () => {
    const res = await newClient().get("/api/v1/reseller/profile");
    expect(res.status).toBe(401);
  });
});

describe("vendor area (TechHub)", () => {
  it("/me shows TechHub as a vendor", async () => {
    const res = await techHub.get("/api/v1/me");
    expect(res.body.data.role).toBe("vendor");
    expect(res.body.data.profile.vendorCode).toBe("TECHHUB");
  });

  it("updates the pickup location without wiping other fields", async () => {
    const res = await techHub.patch("/api/v1/vendor/profile", { pickupLocation: { address: "14 Oxford Street" } });
    expect(res.status).toBe(200);
    expect(res.body.data.pickupLocation).toMatchObject({ address: "14 Oxford Street", area: "Osu", city: "Accra" });
  });
});

describe("error handling", () => {
  it("unknown routes return JSON 404", async () => {
    const res = await newClient().get("/api/v1/nothing-here");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("ROUTE_NOT_FOUND");
  });

  it("malformed ids return 400", async () => {
    const admin = await signInAdmin();
    const res = await admin.get("/api/v1/admin/vendors/abc");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });
});
