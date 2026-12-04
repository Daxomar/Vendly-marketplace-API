// Short public codes:
//  - resellerCode: in store links, e.g. vendly.com/s/7KQ3MX/gadgets
//  - vendorCode:   in join links,  e.g. vendly.com/join/TECHHUB
//
// Reseller codes are random on purpose: no name in them (privacy, and they
// never go stale when she changes her name), and too many combinations to
// guess (31^6 ≈ 887 million). Customers tap links; nobody types them.
// Her brand shows on the page and in the WhatsApp link preview instead.
import { randomInt } from "node:crypto";

// No look-alikes: no 0/O, 1/I/L, so a code read out loud can't be misheard
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const RESELLER_CODE_LENGTH = 6;

// Letters only, uppercase, from a name: "Tech Hub GH" → "TECHHUBGH"
function lettersFrom(name: string, length: number) {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "");
  return (letters || "VND").slice(0, length);
}

export function randomResellerCode() {
  let code = "";
  for (let i = 0; i < RESELLER_CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

// "7KQ3MX". A clash is near impossible, but we still check; the caller's
// unique index is the final guard (see createResellerProfileForUser).
export async function generateResellerCode(isTaken: (code: string) => Promise<boolean>) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomResellerCode();
    if (!(await isTaken(code))) return code;
  }
  throw new Error("Could not generate a unique reseller code");
}

// Vendor codes stay readable on purpose: they're join links for resellers,
// and guessing one only lets a reseller join a vendor she could already find.
// "Tech Hub GH" → "TECHHUBGH", then "TECHHUBGH2"... if taken
export async function generateVendorCode(businessName: string, isTaken: (code: string) => Promise<boolean>) {
  const base = lettersFrom(businessName, 10);
  let code = base;
  let n = 2;
  while (await isTaken(code)) {
    code = `${base}${n}`;
    n++;
  }
  return code;
}

// MongoDB's "duplicate key" error, raised by a unique index
export const isDuplicateKey = (err: any, field?: string) =>
  err?.code === 11000 && (!field || Boolean(err?.keyPattern?.[field] ?? err?.keyValue?.[field]));
