// Reseller codes: random, no name, no look-alike characters, and a clash is retried
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { randomResellerCode, generateResellerCode, generateVendorCode } from "../src/utils/codes.js";
import { startTestApp, stopTestApp } from "./helpers.js";
import { createResellerProfileForUser } from "../src/modules/profiles/profile.service.js";

beforeAll(startTestApp);
afterAll(stopTestApp);

describe("reseller codes", () => {
  it("are 6 characters with no 0, O, 1, I or L", () => {
    for (let i = 0; i < 500; i++) expect(randomResellerCode()).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
  });

  it("draw again when a code is taken", async () => {
    let calls = 0;
    const code = await generateResellerCode(async () => ++calls < 3); // first two are "taken"
    expect(calls).toBe(3);
    expect(code).toHaveLength(6);
  });

  it("give up loudly instead of looping forever", async () => {
    await expect(generateResellerCode(async () => true)).rejects.toThrow("Could not generate");
  });

  it("one profile per user, even when sign-up runs twice at the same moment", async () => {
    const user = { id: "race-user-1", name: "Esi Race", email: "esi.race@vendly.local" };
    const [a, b] = await Promise.all([createResellerProfileForUser(user), createResellerProfileForUser(user)]);
    expect(String(a._id)).toBe(String(b._id));
  });
});

describe("vendor codes", () => {
  it("stay readable and count up when taken", async () => {
    const taken = new Set(["TECHHUB", "TECHHUB2"]);
    expect(await generateVendorCode("Tech Hub", async (c) => taken.has(c))).toBe("TECHHUB3");
  });
});
