// The price rules, in one place. All amounts in pesewas.
//
//   customer price  = the higher of (reseller's price, base price)
//   reseller profit = customer price − base price   (never below 0)
//
// No reseller price set → the item sells at base price and profit is 0.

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
