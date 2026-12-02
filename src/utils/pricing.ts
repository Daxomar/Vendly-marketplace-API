// The price rules, in one place. All amounts in pesewas.
//
//   base price      = vendor price + Vendly's margin, rounded up to a whole cedi
//                     (unless an admin set it by hand)
//   reseller price  = the reseller's override for that variant, otherwise base + their markup
//   customer price  = the higher of (reseller's price, base price)
//   reseller profit = customer price − base price   (never below 0)
//
// No reseller price set → the item sells at base price and profit is 0.
import { env } from "../config/env.js";

// Vendly's margin on top of what the vendor receives, rounded UP to a whole cedi
// (₵35.00 at 10% → ₵38.50 → ₵39.00) so prices look clean.
export function defaultBasePrice(vendorPrice: number, marginPercent = env.VENDLY_MARGIN_PERCENT) {
  const withMargin = vendorPrice * (1 + marginPercent / 100);
  return Math.ceil(withMargin / 100) * 100;
}

// The base price after a vendor changes their price
export function nextBasePrice(variant: { vendorPrice: number; basePrice: number; basePriceLocked?: boolean }) {
  if (!variant.basePriceLocked) return defaultBasePrice(variant.vendorPrice);
  return Math.max(variant.basePrice, variant.vendorPrice); // a hand-set base never drops below the vendor price
}

// What the reseller asks for one variant: their override, else base + markup, else nothing
export function resellerAskingPrice(basePrice: number, markup?: number | null, override?: number | null) {
  if (override != null) return override;
  if (markup != null) return basePrice + markup;
  return null;
}

export function customerPrice(basePrice: number, resellerPrice?: number | null) {
  return Math.max(basePrice, resellerPrice ?? 0);
}

export function resellerProfit(basePrice: number, resellerPrice?: number | null) {
  return Math.max(0, (resellerPrice ?? 0) - basePrice);
}

// Units a customer can buy right now (some may be held by unpaid orders)
export function availableStock(variant: { stock: number; reservedStock?: number }) {
  return Math.max(0, variant.stock - (variant.reservedStock || 0));
}
