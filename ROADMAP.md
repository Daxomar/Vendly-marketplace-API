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

## Search and link previews (SEO)

**Done in code (web PR #23):** `sitemap.xml`, `robots.txt`, a description and canonical address on
every public page, and "noindex" on dashboards, sign-in pages, invite links and `/type`. Set
`NEXT_PUBLIC_SITE_URL` (e.g. `https://vendly.com`, no trailing slash) on the live web app, or the
sitemap and canonical links point at localhost.

**David: Google Search Console, once the site is live on its real domain**
1. Go to search.google.com/search-console and sign in with the Google account that should own Vendly.
2. Add property → choose **Domain** (covers www and non-www) → type the domain, e.g. `vendly.com`.
3. Google shows a **TXT record**. In the DNS settings where the domain was bought (or Vercel/Cloudflare
   if the nameservers point there), add it: type `TXT`, name `@`, value = the text Google gave.
   Wait a few minutes, then press **Verify** (DNS can take up to a day).
4. **Sitemaps** (left menu) → enter `sitemap.xml` → Submit. Status should become "Success".
5. **URL inspection** (top bar) → paste the home page URL → **Request indexing**. Repeat for
   `/for-vendors` and `/faq`.
6. Check after a week: **Pages** (what is indexed and why not), **Performance** (which searches bring
   people, clicks, position). Dashboards and login pages listed as "Excluded by noindex" is correct.
7. Optional: add the same domain to **Bing Webmaster Tools** (it can import from Search Console in one
   click) and to **Google Business Profile** if Vendly has an office or service area.

**Still to build (with Stage 4's customer store pages)**
- Link previews for store and product links on WhatsApp, Snapchat and Instagram: Open Graph title,
  description and a generated 1200×630 image per store and product (photo, name, customer price; never
  vendor name, base price or profit). Store pages say `noindex` but stay crawlable for previews.
- A share image for the landing page (`opengraph-image`).
- A few help pages answering what people search for ("sell online without stock in Ghana", "become a
  reseller", "sell on WhatsApp Status"); David writes or approves the wording.
- Later, with handles: store addresses like `ama-7kq3mx.vendly.store` on a separate store domain
  (wildcard DNS + certificate, `proxy.ts` rewrite to `/s/...`).

## After Stage 4
- **Pay for me:** the buyer turns her cart into a payment request (order status "waiting for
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
