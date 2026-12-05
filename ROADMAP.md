# Vendly roadmap

What's decided but not built yet, so ideas from planning chats don't get lost.
Done work lives in the docs (`docs/api.md`); this file is only what's next.
Update it when something ships or a decision changes.

## Next
- **Vendor dashboard on the real API:** the products endpoints exist (Stage 3), but the vendor
  dashboard's inventory pages still show sample data. Wire products, variants, stock and photo
  uploads to the real API through the vendor adapter.
- **Admin dashboard on the real API** where endpoints exist (products, base prices, categories).
- **`setProductPrice`: markup alone clears per-option prices.** Today the app sends every option as
  `null` to switch back to "same on every option"; the API should guarantee it too.

## Stage 4: orders and money
- Cart on the customer's phone holds only `{ variantId, qty }`, never prices.
- `POST /store/:code/:slug/quote` prices the cart fresh (same rules as the catalogue) and checks stock.
- Checkout in one MongoDB transaction: price again (`PRICE_CHANGED` if different), reserve stock with a
  conditional `$inc` on `reservedStock`, create the order with a **price snapshot** per item
  (customerPrice, basePrice, vendorPrice, resellerProfit, vendlyMargin, Paystack fee), start Paystack.
- Paystack webhook: check signature and that the amount equals `order.total`; safe when sent twice;
  paid → stock and reservedStock down, profit to the reseller's pending balance.
- Unpaid after 30 min (BullMQ job): ask Paystack first; still paying → extend; otherwise release stock.
  Paid late: re-reserve if stock is there, else refund (Paystack keeps its 1.95% fee; whoever caused
  the refund absorbs it: vendor from their next payout, or Vendly).
- Who pays the 1.95% on normal orders: plan is Vendly, out of its margin. Decide before building.
- Earnings: pending → available after `COMMISSION_HOLD_HOURS`; reversals on refunds; a ledger.
- Payouts to MoMo (GHS 1 per transfer) and bank (GHS 8): `WITHDRAWAL_FEE_PESEWAS`.
- **Order access without accounts:** signed device cookie (as in StreamSell) stamped on orders; a
  private link per order sent by SMS; "Find my orders" by phone number + SMS code (never by phone
  number alone: orders hold addresses). Codes in Redis, 3 sends per hour, 5 wrong tries locks.
- **Complaints** (from StreamSell, extended): tied to an order, a reason, photos, routed to admin and
  the vendor, the reseller told; status open → in review → resolved / refunded; SMS on resolution.
- Decisions needed: delivery (who, fee, flat or by area), refunds and returns policy, hold period,
  payout schedule, SMS provider, who handles complaints on day one.

## After Stage 4
- **Pay for me:** the student turns her cart into a payment request (order status "waiting for
  someone to pay") and shares `vendly.com/pay/<random token>`. The payer sees items, total and her
  first name and town only. Stock is reserved only when the payer taps Pay; the link expires after
  48 hours; `recipient` and `payer` are kept separately on the order; the reseller still earns.
- **Vendor ranking in the Join a vendor directory:**
  - Now: an admin "featured" switch, then a daily shuffle (same for everyone that day). Not
    alphabetical, not first-come.
  - Later: a nightly vendor rating saved on `vendorprofiles` with its breakdown: reliability
    (on-time delivery, cancellations, complaints per 100 orders) weighted most, then recent sales,
    resellers actively selling, catalogue quality, and ratings. New vendors start at the average with
    a short boost; recent activity counts more; below a floor the vendor is hidden for review.
    Resellers see reasons ("Delivers on time 96%"), vendors see their own breakdown.
- **Notifications** (the bell): new order, vendor suspended, payout sent; SMS for the important ones.
- **Claimable store handles** (`/s/amasgadgets`) after a first sale; the random code keeps working.
- **Account lockout** after many wrong passwords on one account (on top of the per-IP limits).
- **Image compression** before upload and a resized-image helper.
- **Giving campaigns** (the "philanthropist" idea): curated drives, verified adult students,
  essentials only at base price (no reseller profit), anonymous recipients, credit shown as impact.
