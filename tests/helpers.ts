// Shared helpers so each test reads like the manual checklist:
//   const ama = await signIn("ama@vendly.local");
//   const res = await ama.get("/api/v1/me");
import request from "supertest";
import app from "../src/app.js";
import { connectMongo, disconnectMongo } from "../src/db/mongo.js";
import { connectRedis, disconnectRedis } from "../src/db/redis.js";
import { seedDatabase, PASSWORD } from "../src/scripts/seedData.js";
import { env } from "../src/config/env.js";
import { SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } from "../src/scripts/seedLogins.js";

export { PASSWORD };
export const ADMIN_EMAIL = SEED_ADMIN_EMAIL;
export const ADMIN_PASSWORD = SEED_ADMIN_PASSWORD;
const ORIGIN = "http://localhost:3000"; // Better Auth requires an Origin on logged-in POSTs

// Connect + load fresh seed data (call in beforeAll)
export async function startTestApp() {
  await connectMongo();
  await connectRedis();
  return seedDatabase();
}

// Disconnect (call in afterAll)
export async function stopTestApp() {
  await disconnectRedis().catch(() => {});
  await disconnectMongo().catch(() => {});
}

// A browser-like client: keeps its login cookie between requests
export function newClient() {
  const agent = request.agent(app);
  return {
    get: (url: string) => agent.get(url).set("Origin", ORIGIN),
    post: (url: string, body: object = {}) => agent.post(url).set("Origin", ORIGIN).send(body),
    put: (url: string, body: object = {}) => agent.put(url).set("Origin", ORIGIN).send(body),
    patch: (url: string, body: object = {}) => agent.patch(url).set("Origin", ORIGIN).send(body),
    delete: (url: string) => agent.delete(url).set("Origin", ORIGIN),
  };
}

export type Client = ReturnType<typeof newClient>;

// A logged-in client (throws if the sign-in fails, so tests stop early)
export async function signIn(email: string, password = PASSWORD) {
  const client = newClient();
  const res = await client.post("/api/auth/sign-in/email", { email, password });
  if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return client;
}

export const signInAdmin = () => signIn(ADMIN_EMAIL, ADMIN_PASSWORD);

// Emails "sent" during tests (see tests/setup.ts)
export function lastEmail(to: string, kind?: "verification" | "reset") {
  const all = ((globalThis as any).__sentEmails || []).filter((e: any) => e.to === to && (!kind || e.kind === kind));
  return all.at(-1) as { kind: string; to: string; url: string } | undefined;
}

// "http://localhost:5000/api/auth/verify-email?token=..." → "/api/auth/verify-email?token=..."
export const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

// Reset links look like /api/auth/reset-password/<token>?callbackURL=...
export const resetTokenFrom = (url: string) => new URL(url).pathname.split("/").pop();
