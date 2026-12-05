// Admin: vendors, impersonation, suspension, handover, admins, resellers
// (Stage 1 checklist E + Stage 2 admin tools)
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, lastEmail, resetTokenFrom, type Client } from "./helpers.js";

let admin: Client;
let seed: Awaited<ReturnType<typeof startTestApp>>;

beforeAll(async () => {
  seed = await startTestApp();
  admin = await signInAdmin();
});
afterAll(stopTestApp);

// Uses a "set your password" email to choose a password, then signs in
async function setPasswordAndSignIn(email: string, password: string) {
  const link = lastEmail(email, "reset");
  expect(link).toBeDefined();
  const reset = await newClient().post("/api/auth/reset-password", { newPassword: password, token: resetTokenFrom(link.url) });
  expect(reset.status).toBe(200);
  return signIn(email, password);
}

describe("managing vendors", () => {
  let glow: { _id: string; userId: string };

  it("lists the seeded vendors", async () => {
    const res = await admin.get("/api/v1/admin/vendors?status=approved");
    expect(res.body.meta.total).toBe(5); // TechHub, StyleCo, GlowBeauty, SoundCity, KickStep
  });

  it("shows one vendor in full: account, join link, products and resellers", async () => {
    const res = await admin.get(`/api/v1/admin/vendors/${seed.vendors.techHub._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.businessName).toBe("TechHub");
    expect(res.body.data.account.email).toBe("techhub@vendly.local");
    expect(res.body.data.joinUrl).toMatch(/\/join\/TECHHUB$/);
    expect(res.body.data.productCount).toBeGreaterThan(0);
    expect(res.body.data.resellers.map((r: any) => r.resellerCode)).toContain("7KQ3MX");
    expect(res.body.data.resellers[0].storeUrl).toMatch(/\/s\//);
  });

  it("creates a managed vendor without a password", async () => {
    const res = await admin.post("/api/v1/admin/vendors", {
      ownerName: "Yaa Owusu",
      email: "glow@vendly.local",
      businessName: "Glow GH",
      pickupLocation: { area: "East Legon", city: "Accra" },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.vendorCode).toBe("GLOWGH");
    expect(res.body.data.managedByAdmin).toBe(true);
    glow = res.body.data;
  });

  it("refuses a second vendor with the same email", async () => {
    const res = await admin.post("/api/v1/admin/vendors", { ownerName: "Yaa", email: "glow@vendly.local", businessName: "Glow Two" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("lets an admin act as the vendor, and records it", async () => {
    const acting = await signInAdmin();
    expect((await acting.post("/api/auth/admin/impersonate-user", { userId: glow.userId })).status).toBe(200);

    const me = await acting.get("/api/v1/me");
    expect(me.body.data.role).toBe("vendor");
    expect(me.body.data.profile.businessName).toBe("Glow GH");
    expect(me.body.data.impersonatedBy).toBeTruthy();

    const edit = await acting.patch("/api/v1/vendor/profile", { description: "Skincare and beauty" });
    expect(edit.body.data.description).toBe("Skincare and beauty");

    await acting.post("/api/auth/admin/stop-impersonating");
    expect((await acting.get("/api/v1/me")).body.data.role).toBe("admin");
  });

  it("suspending a vendor locks them out; approving restores access", async () => {
    const techHubId = seed.vendors.techHub._id.toString();
    const techHub = await signIn("techhub@vendly.local");

    await admin.patch(`/api/v1/admin/vendors/${techHubId}/status`, { status: "suspended" });
    const blocked = await techHub.get("/api/v1/vendor/profile");
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("ACCOUNT_SUSPENDED");

    await admin.patch(`/api/v1/admin/vendors/${techHubId}/status`, { status: "approved" });
    expect((await techHub.get("/api/v1/vendor/profile")).status).toBe(200);
  });

  it("hands a managed account over: the vendor sets a password and signs in", async () => {
    const res = await admin.post(`/api/v1/admin/vendors/${glow._id}/handover`);
    expect(res.status).toBe(200);
    expect(res.body.data.vendor.managedByAdmin).toBe(false);

    const yaa = await setPasswordAndSignIn("glow@vendly.local", "GlowPass123!");
    const me = await yaa.get("/api/v1/me");
    expect(me.body.data.profile.businessName).toBe("Glow GH");
  });
});

describe("managing admins", () => {
  it("creates an admin who sets their own password", async () => {
    const res = await admin.post("/api/v1/admin/admins", { name: "Second Admin", email: "Second@Vendly.Local" });
    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe("second@vendly.local");

    const second = await setPasswordAndSignIn("second@vendly.local", "AdminPass123!");
    const me = await second.get("/api/v1/me");
    expect(me.body.data.role).toBe("admin");
    expect(me.body.data.profile).toBeNull(); // admins get no reseller profile
  });

  it("refuses an email that already has an account", async () => {
    const res = await admin.post("/api/v1/admin/admins", { name: "Ama", email: "ama@vendly.local" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("EMAIL_IN_USE");
  });

  it("lists admins", async () => {
    const res = await admin.get("/api/v1/admin/admins");
    expect(res.body.data.map((a: any) => a.email)).toEqual(expect.arrayContaining(["second@vendly.local"]));
  });

  it("resellers can't create admins", async () => {
    const ama = await signIn("ama@vendly.local");
    const res = await ama.post("/api/v1/admin/admins", { name: "Sneaky", email: "sneaky@vendly.local" });
    expect(res.status).toBe(403);
  });
});

describe("managing resellers", () => {
  it("lists resellers with their store counts", async () => {
    const res = await admin.get("/api/v1/admin/resellers?search=7KQ3MX");
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].storeCount).toBe(2);
  });

  it("shows one reseller in full: account, balances and all their stores", async () => {
    const res = await admin.get(`/api/v1/admin/resellers/${seed.resellers.ama._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.reseller.resellerCode).toBe("7KQ3MX");
    expect(res.body.data.account.emailVerified).toBe(true);
    expect(res.body.data.reseller.balances).toBeDefined();
    expect(res.body.data.stores.map((s: any) => s.storeSlug).sort()).toEqual(["fashion", "gadgets"]);
    expect(res.body.data.stores[0].vendor.businessName).toBeTruthy();
  });

  it("404s for a reseller that doesn't exist", async () => {
    const res = await admin.get("/api/v1/admin/resellers/64b000000000000000000000");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESELLER_NOT_FOUND");
  });

  it("suspending a reseller locks their dashboard and closes their stores", async () => {
    const amaId = seed.resellers.ama._id.toString();
    const ama = await signIn("ama@vendly.local");
    expect((await newClient().get("/api/v1/store/7KQ3MX/gadgets")).status).toBe(200); // cached now

    await admin.patch(`/api/v1/admin/resellers/${amaId}/status`, { status: "suspended" });
    expect((await ama.get("/api/v1/reseller/profile")).body.code).toBe("ACCOUNT_SUSPENDED");
    const store = await newClient().get("/api/v1/store/7KQ3MX/gadgets");
    expect(store.status).toBe(403);
    expect(store.body.code).toBe("STORE_UNAVAILABLE");

    await admin.patch(`/api/v1/admin/resellers/${amaId}/status`, { status: "active" });
    expect((await newClient().get("/api/v1/store/7KQ3MX/gadgets")).status).toBe(200);
  });
});
