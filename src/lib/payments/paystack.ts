// Paystack, the payment provider we use first. Three calls:
//   initialize: start a payment → a page to send the customer to
//   verify:     ask Paystack what really happened (never trust a webhook or redirect alone)
//   checkSignature: a webhook really came from Paystack (HMAC-SHA512 of the raw body)
import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";

const BASE = "https://api.paystack.co";

async function call(path: string, init: RequestInit = {}) {
  if (!env.PAYSTACK_SECRET_KEY) throw new AppError(503, "PAYMENTS_NOT_CONFIGURED", "Payments aren't set up on this server (PAYSTACK_SECRET_KEY missing)");
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const json: any = await res.json().catch(() => null);
  if (!res.ok || !json?.status) throw new AppError(502, "PAYMENT_PROVIDER_ERROR", json?.message || "Paystack didn't answer. Try again.");
  return json.data;
}

export const paystack = {
  async initialize(p: { reference: string; amount: number; email: string; callbackUrl: string; metadata?: object }) {
    const data = await call("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({ reference: p.reference, amount: p.amount, currency: "GHS", email: p.email, callback_url: p.callbackUrl, metadata: p.metadata }),
    });
    return { paymentUrl: data.authorization_url as string };
  },

  // { paid, amount, fee } — paid only when Paystack says "success"
  async verify(reference: string) {
    const data = await call(`/transaction/verify/${encodeURIComponent(reference)}`);
    return { paid: data.status === "success", stillPaying: ["ongoing", "pending", "processing"].includes(data.status), amount: data.amount as number, fee: (data.fees as number) || 0 };
  },

  // Where payouts can go: MoMo networks (MTN, VOD, ATL) or Ghana banks, as Paystack codes
  async banks(type: "mobile_money" | "ghipss") {
    const data = await call(`/bank?currency=GHS&type=${type}&perPage=100`);
    return (data as any[]).filter((b) => b.active && !b.is_deleted).map((b) => ({ name: b.name as string, code: b.code as string }));
  },

  // The name a MoMo number or bank account is registered to (GET /bank/resolve)
  async resolveAccount(accountNumber: string, bankCode: string) {
    const q = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
    const data = await call(`/bank/resolve?${q}`).catch((err) => {
      if (err.code === "PAYMENTS_NOT_CONFIGURED") throw err;
      throw new AppError(400, "PAYOUT_ACCOUNT_NOT_FOUND", "We couldn't find that number on that network. Check both and try again.");
    });
    return { accountName: (data.account_name as string) || "", accountNumber: data.account_number as string };
  },

  checkSignature(rawBody: Buffer, signature: string | undefined) {
    if (!signature || !env.PAYSTACK_SECRET_KEY) return false;
    const expected = crypto.createHmac("sha512", env.PAYSTACK_SECRET_KEY).update(rawBody).digest("hex");
    return expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  },
};
