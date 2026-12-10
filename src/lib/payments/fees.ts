// Provider fees and the service fee the customer pays (ROADMAP.md → Stage 4 → Service fee).
// All amounts in pesewas.
//
// "pass": the customer pays the provider's exact fee, GROSSED UP so that after the provider
// takes its cut Vendly still receives the full amount. Paying ₵100 through Paystack: total
// ₵101.99, Paystack keeps 1.95% of that (₵1.99), Vendly gets ₵100.00.
export type Provider = "paystack" | "moolre";
type FeeSettings = { mode: "pass" | "absorb" | "flat" | "threshold"; flat: number; threshold: number };

// What the provider keeps from a payment of `amount`
export function providerFee(amount: number, provider: Provider) {
  if (provider === "paystack") return Math.round(amount * 0.0195);
  // Moolre: 1% (min ₵0.50, max ₵10) + mobile network 1% (max ₵20)
  const moolre = Math.min(1000, Math.max(50, Math.round(amount * 0.01)));
  const network = Math.min(2000, Math.round(amount * 0.01));
  return moolre + network;
}

// The smallest total whose provider fee still leaves `base` for Vendly
export function grossUp(base: number, provider: Provider) {
  let total = base;
  while (total - providerFee(total, provider) < base) total += Math.max(1, base - (total - providerFee(total, provider)));
  return total;
}

// The service fee to add on top of `base` (items + delivery)
export function serviceFee(base: number, provider: Provider, fee: FeeSettings, moolreAddsOwnFee = false) {
  if (provider === "moolre" && moolreAddsOwnFee) return 0; // Moolre's page adds it; don't charge twice
  if (fee.mode === "absorb") return 0;
  if (fee.mode === "flat") return fee.flat;
  if (fee.mode === "threshold" && base < fee.threshold) return 0;
  return grossUp(base, provider) - base;
}
