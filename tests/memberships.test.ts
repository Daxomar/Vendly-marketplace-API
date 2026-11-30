// Joining vendors, store links, renaming and leaving (Stage 2)
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, signInAdmin, type Client } from "./helpers.js";

let kofi: Client;
let seed: Awaited<ReturnType<typeof startTestApp>>;

beforeAll(async () => {
  seed = await startTestApp();
  kofi = await signIn("kofi@vendly.local");
});
afterAll(stopTestApp);

describe("joining a vendor", () => {
  let gadgetsStoreId: string;

  it("Kofi starts with no stores", async () => {
    const res = await kofi.get("/api/v1/reseller/stores");
    expect(res.body.data).toEqual([]);
  });

  it("joins TechHub by its code and gets a store named after the category", async () => {
    const res = await kofi.post("/api/v1/reseller/memberships", { vendorCode: "techhub" });
    expect(res.status).toBe(201);
    expect(res.body.data.storeSlug).toBe("gadgets");
    expect(res.body.data.storeTitle).toBe("Kofi's Gadgets");
    expect(res.body.data.storeUrl).toBe("http://localhost:3000/s/KOFI7/gadgets");
    expect(res.body.data.vendor.businessName).toBe("TechHub");
    gadgetsStoreId = res.body.data.membershipId;
  });

  it("joining again changes nothing", async () => {
    const res = await kofi.post("/api/v1/reseller/memberships", { vendorCode: "TECHHUB" });
    expect(res.status).toBe(200);
    expect(res.body.data.membershipId).toBe(gadgetsStoreId);
  });

  it("joins StyleCo from the directory (by id)", async () => {
    const res = await kofi.post("/api/v1/reseller/memberships", { vendorId: seed.vendors.styleCo._id.toString() });
    expect(res.status).toBe(201);
    expect(res.body.data.storeSlug).toBe("fashion");
    expect(res.body.data.storeTitle).toBe("Kofi's Fashion");
  });

  it("the vendors list marks which ones he has joined", async () => {
    const res = await kofi.get("/api/v1/reseller/vendors");
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.every((v: any) => v.joined)).toBe(true);
    expect(res.body.data[0].store.storeUrl).toContain("/s/KOFI7/");
  });

  it("the store is live for customers straight away, at base price", async () => {
    const res = await newClient().get("/api/v1/store/KOFI7/gadgets/products/power-bank-20000mah");
    expect(res.status).toBe(200);
    expect(res.body.data.variants[0].price).toBe(33000); // base ₵330, Kofi set no price
  });

  it("refuses a code that doesn't exist", async () => {
    const res = await kofi.post("/api/v1/reseller/memberships", { vendorCode: "NOPE" });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("VENDOR_NOT_FOUND");
  });

  it("needs exactly one of vendorCode or vendorId", async () => {
    const res = await kofi.post("/api/v1/reseller/memberships", {});
    expect(res.status).toBe(400);
  });

  it("can't join a suspended vendor", async () => {
    const admin = await signInAdmin();
    const glow = await admin.post("/api/v1/admin/vendors", { ownerName: "Yaa", email: "glow@vendly.local", businessName: "Glow GH", approve: false });
    expect(glow.body.data.status).toBe("pending");
    const res = await kofi.post("/api/v1/reseller/memberships", { vendorId: glow.body.data._id });
    expect(res.status).toBe(404);
  });

  describe("renaming and leaving", () => {
    it("renames the store link and title", async () => {
      const res = await kofi.patch(`/api/v1/reseller/stores/${gadgetsStoreId}`, { storeSlug: "Campus-Tech", storeTitle: "Kofi's Campus Tech" });
      expect(res.status).toBe(200);
      expect(res.body.data.storeSlug).toBe("campus-tech");
      expect((await newClient().get("/api/v1/store/KOFI7/campus-tech")).status).toBe(200);
      expect((await newClient().get("/api/v1/store/KOFI7/gadgets")).status).toBe(404); // old link gone
    });

    it("refuses a link he already uses for another store", async () => {
      const res = await kofi.patch(`/api/v1/reseller/stores/${gadgetsStoreId}`, { storeSlug: "fashion" });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("STORE_SLUG_TAKEN");
    });

    it("refuses invalid link characters", async () => {
      const res = await kofi.patch(`/api/v1/reseller/stores/${gadgetsStoreId}`, { storeSlug: "my store!" });
      expect(res.status).toBe(400);
    });

    it("can't edit someone else's store", async () => {
      const ama = await signIn("ama@vendly.local");
      const res = await ama.patch(`/api/v1/reseller/stores/${gadgetsStoreId}`, { storeTitle: "Mine now" });
      expect(res.status).toBe(404);
    });

    it("leaving closes the store; rejoining brings the same link back", async () => {
      const left = await kofi.delete(`/api/v1/reseller/stores/${gadgetsStoreId}`);
      expect(left.body.data.status).toBe("left");
      const closed = await newClient().get("/api/v1/store/KOFI7/campus-tech");
      expect(closed.status).toBe(403);
      expect(closed.body.code).toBe("STORE_UNAVAILABLE");
      expect((await kofi.get("/api/v1/reseller/stores")).body.data).toHaveLength(1);

      const back = await kofi.post("/api/v1/reseller/memberships", { vendorCode: "TECHHUB" });
      expect(back.status).toBe(201);
      expect(back.body.data.storeSlug).toBe("campus-tech");
      expect((await newClient().get("/api/v1/store/KOFI7/campus-tech")).status).toBe(200);
    });
  });
});

describe("vendor's view", () => {
  it("TechHub sees who sells its products", async () => {
    const techHub = await signIn("techhub@vendly.local");
    const res = await techHub.get("/api/v1/vendor/resellers");
    expect(res.body.data.map((r: any) => r.resellerCode).sort()).toEqual(["AMA42", "KOFI7"]);
  });

  it("TechHub opens one of its resellers, without private details", async () => {
    const techHub = await signIn("techhub@vendly.local");
    const list = await techHub.get("/api/v1/vendor/resellers");
    const ama = list.body.data.find((r: any) => r.resellerCode === "AMA42");
    const res = await techHub.get(`/api/v1/vendor/resellers/${ama.resellerId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.store.storeSlug).toBe("gadgets");
    expect(res.body.data.reseller.email).toBeUndefined();
    expect(res.body.data.reseller.balances).toBeUndefined();
  });

  it("a vendor can't open someone who doesn't sell for them", async () => {
    const techHub = await signIn("techhub@vendly.local");
    const res = await techHub.get("/api/v1/vendor/resellers/64b000000000000000000000");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("RESELLER_NOT_FOUND");
  });
});
