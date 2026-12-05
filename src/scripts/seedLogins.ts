// Logins for the local test data (npm run seed) and the automated tests.
// Dev-only: the seed refuses to run in production, and the live server's first
// admin comes from `npm run create-admin`, which sets no password. Kept here,
// not in config/env.ts, so the config production reads holds no passwords.
export const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || "admin@vendly.local";
export const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || "ChangeMe123!";
export const SEED_USER_PASSWORD = process.env.SEED_USER_PASSWORD || "Password123!";
