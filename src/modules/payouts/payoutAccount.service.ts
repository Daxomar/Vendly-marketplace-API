// PAYOUT DETAILS CHECK: before a reseller or vendor saves where their money goes, Paystack tells
// us the name that MoMo number or bank account is registered to, and it has to match the name
// they typed. What's saved is Paystack's name, with when it was checked, so Vendly never sends
// money to a stranger's wallet because of a typo.
//   method momo → bankCode is the network (MTN, VOD, ATL); method bank → the bank's code
import { paystack } from "../../lib/payments/paystack.js";
import { badRequest } from "../../utils/AppError.js";

let cached: Record<string, { at: number; list: { name: string; code: string }[] }> = {};

// The networks or banks to pick from (kept 6 hours: they rarely change)
export async function payoutBanks(method: "momo" | "bank") {
  const type = method === "momo" ? "mobile_money" : "ghipss";
  if (cached[type] && Date.now() - cached[type].at < 6 * 3600_000) return cached[type].list;
  const list = await paystack.banks(type);
  cached[type] = { at: Date.now(), list };
  return list;
}

// "AMA  OWUSU-MENSAH" → ["ama", "owusu", "mensah"]
const words = (name: string) => name.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);

// Names match when they share at least two words, or every word of the shorter one (one-word names)
export function namesMatch(typed: string, registered: string) {
  const a = words(typed), b = new Set(words(registered));
  const shared = a.filter((w) => b.has(w)).length;
  return shared >= 2 || (shared > 0 && shared === Math.min(a.length, b.size));
}

// Just look the account up (the "Check name" button): no matching, nothing saved
export async function lookUp(input: { bankCode: string; accountNumber: string }) {
  return paystack.resolveAccount(input.accountNumber, input.bankCode);
}

// On save: look it up again and require the typed name to match. Returns what to store.
export async function verifiedDetails(input: { method: string; bankCode: string; network?: string; accountName: string; accountNumber: string }) {
  const found = await paystack.resolveAccount(input.accountNumber, input.bankCode);
  if (!namesMatch(input.accountName, found.accountName)) {
    throw badRequest("PAYOUT_NAME_MISMATCH", `That ${input.method === "momo" ? "number" : "account"} is registered to ${found.accountName}, not ${input.accountName}.`, { registeredName: found.accountName });
  }
  return { ...input, accountName: found.accountName, verifiedAt: new Date() };
}
