// Runs before every test file, BEFORE the app's code is loaded.
// Points everything at a separate test database so your seed data is never
// touched, and captures emails instead of sending them.
import { config } from "dotenv";
import { vi } from "vitest";

config({ quiet: true }); // read .env for the connection strings

process.env.NODE_ENV = "test";

// Same MongoDB server, different database: ".../vendly" → ".../vendly_test"
const mongoUrl = new URL(process.env.MONGODB_URI || "mongodb://localhost:27017/vendly?directConnection=true");
mongoUrl.pathname = "/vendly_test";
process.env.MONGODB_URI = mongoUrl.toString();

// Same Redis server, a different numbered database (15) for tests
const redisUrl = new URL(process.env.REDIS_URL || "redis://localhost:6379");
redisUrl.pathname = "/15";
process.env.REDIS_URL = redisUrl.toString();

process.env.BETTER_AUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
process.env.FRONTEND_URL = "http://localhost:3000";

// Never send real emails from tests: keep them in a list the tests can read
process.env.SENDGRID_API_KEY = "";
export type SentEmail = { kind: "verification" | "reset"; to: string; url: string };
(globalThis as any).__sentEmails = [] as SentEmail[];

vi.mock("../src/lib/email/email.service.js", () => ({
  sendVerificationEmail: async ({ to, url }: { to: string; url: string }) => {
    (globalThis as any).__sentEmails.push({ kind: "verification", to, url });
  },
  sendResetPasswordEmail: async ({ to, url }: { to: string; url: string }) => {
    (globalThis as any).__sentEmails.push({ kind: "reset", to, url });
  },
}));
