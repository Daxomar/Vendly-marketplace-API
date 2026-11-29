// npm run create-admin -- --email you@vendly.com --name "Your Name"
//
// Creates an admin account on THIS server's database. Use it for the very
// first admin on a new server (after that, admins add admins from the
// dashboard). Never wipes anything; safe to run again.
//
// The new admin has no password yet: they get a "set your password" link by
// email (or printed below, if email isn't configured).
import { connectMongo, disconnectMongo } from "../db/mongo.js";
import * as adminService from "../modules/admins/admin.service.js";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  const name = arg("name")?.trim();

  if (!email || !name || !email.includes("@")) {
    console.error('Usage: npm run create-admin -- --email you@vendly.com --name "Your Name"');
    process.exit(1);
  }

  await connectMongo();

  const existing = await adminService.findUserByEmail(email);
  if (existing?.role === "admin") {
    console.log(`✅ ${email} is already an admin. Nothing to do.`);
    console.log('   Forgot the password? Use "forgot password" on the login page.');
  } else if (existing) {
    console.error(`❌ ${email} already belongs to a ${existing.role === "user" ? "reseller" : existing.role} account.`);
    console.error("   Use a different email for the admin account.");
    process.exitCode = 1;
  } else {
    await adminService.createAdmin({ name, email });
    console.log(`\n✅ Admin created: ${name} <${email}>`);
    console.log("   A link to set their password was sent (or printed above if email isn't configured).");
    console.log("   The link expires in 1 hour; after that, use \"forgot password\" on the login page.\n");
  }

  await disconnectMongo();
}

main().catch(async (err) => {
  console.error("❌ Could not create admin:", err.message);
  await disconnectMongo().catch(() => {});
  process.exit(1);
});
