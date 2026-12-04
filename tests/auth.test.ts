// Sign-up, email verification, sign-in, sign-out (Stage 1 checklist A)
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestApp, stopTestApp, newClient, signIn, lastEmail, pathOf } from "./helpers.js";

beforeAll(startTestApp);
afterAll(stopTestApp);

describe("reseller sign-up", () => {
  const email = "efua@example.com";
  const password = "Password123!";
  const client = newClient();

  it("creates the account and sends a verification email", async () => {
    const res = await client.post("/api/auth/sign-up/email", { name: "Efua Addo", email, password, phoneNumber: "0241112233" });
    expect(res.status).toBe(200);
    expect(lastEmail(email, "verification")).toBeDefined();
  });

  it("blocks sign-in until the email is verified", async () => {
    const res = await newClient().post("/api/auth/sign-in/email", { email, password });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");
  });

  it("verifies the email from the link", async () => {
    const res = await client.get(pathOf(lastEmail(email, "verification").url));
    expect([200, 302]).toContain(res.status);
  });

  it("signs in and becomes a reseller with a code and a store brand", async () => {
    const efua = await signIn(email, password);
    const res = await efua.get("/api/v1/me");
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe("reseller");
    expect(res.body.data.profile.resellerCode).toMatch(/^[2-9A-HJKMNP-Z]{6}$/); // random, no name in it

    const store = await efua.get("/api/v1/reseller/store-config");
    expect(store.body.data.branding.storeName).toBe("Efua's Picks");
  });

  it("refuses a wrong password", async () => {
    const res = await newClient().post("/api/auth/sign-in/email", { email, password: "WrongPass999!" });
    expect(res.status).toBe(401);
  });
});

describe("signing out", () => {
  it("ends the session", async () => {
    const ama = await signIn("ama@vendly.local");
    expect((await ama.get("/api/v1/me")).status).toBe(200);

    await ama.post("/api/auth/sign-out");
    const res = await ama.get("/api/v1/me");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });
});
