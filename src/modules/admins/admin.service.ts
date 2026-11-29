// Admin accounts and "set your password" links.
//
// Nobody becomes an admin by signing up: public sign-up always makes a
// reseller. Admins are created only by:
//   - `npm run create-admin` (the very first admin on a new server), or
//   - an existing admin, via POST /api/v1/admin/admins
import { ObjectId } from "mongodb";
import { auth } from "../../config/auth.js";
import { env } from "../../config/env.js";
import { authDb } from "../../db/mongo.js";
import { conflict, notFound } from "../../utils/AppError.js";

// Where the frontend's "choose a new password" page lives
const setPasswordPage = () => `${env.FRONTEND_URL}/reset-password`;

// Emails a one-time link (valid 1 hour) to choose a password. Works for
// accounts that have no password yet: Better Auth creates the password
// login when the link is used.
export async function sendSetPasswordLink(email: string) {
  await auth.api.requestPasswordReset({ body: { email, redirectTo: setPasswordPage() } });
}

export async function findUserByEmail(email: string) {
  return authDb.collection("user").findOne({ email: email.toLowerCase() });
}

export async function findUserById(userId: string) {
  if (!ObjectId.isValid(userId)) return null;
  return authDb.collection("user").findOne({ _id: new ObjectId(userId) });
}

// Creates an admin with no password and sends them the set-password link
export async function createAdmin({ name, email }: { name: string; email: string }) {
  const existing = await findUserByEmail(email);
  if (existing) {
    throw conflict(
      existing.role === "admin" ? "ALREADY_ADMIN" : "EMAIL_IN_USE",
      existing.role === "admin" ? "That person is already an admin" : "That email already belongs to another account"
    );
  }

  const { user } = await auth.api.createUser({
    body: { name, email, role: "admin", data: { emailVerified: true } } as any,
  });
  await sendSetPasswordLink(email);

  return { id: user.id, name: user.name, email: user.email, role: "admin" };
}

// Lists admin accounts (newest first)
export async function listAdmins() {
  const admins = await authDb
    .collection("user")
    .find({ role: "admin" }, { projection: { name: 1, email: 1, createdAt: 1, banned: 1 } })
    .sort({ createdAt: -1 })
    .toArray();
  return admins.map((a) => ({ id: a._id.toString(), name: a.name, email: a.email, banned: Boolean(a.banned), createdAt: a.createdAt }));
}

export async function getUserOrThrow(userId: string) {
  const user = await findUserById(userId);
  if (!user) throw notFound("USER_NOT_FOUND", "No login account found for this profile");
  return user;
}
