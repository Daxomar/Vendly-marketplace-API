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

## Stage 4: orders and money (decided with David, Dec 2026; being built now)

**Order statuses.** One order = one vendor (a cart with two vendors makes two orders).
- **Pending** = paid, being arranged with the vendor. Steps inside it: `new` (customer paid) →
  `asked` (vendor started the journey and asked to be paid) → `paid` (Vendly paid the vendor).
  Pending can also end as **refunded**, **failed** or **cancelled** (vendor couldn't fulfil).
- **Processing** = sent out (by the vendor or Vendly's rider). **Delivered** = with the customer.
- **Refunds keep the service fee** (David, 10 Dec 2026): a refunded or cancelled order gives back the
  items and delivery, never the service fee (`refundAmount` = total − service fee). The checkout says so.
- **Final** 24 hours after delivery (`holdHours`, an admin setting): no returns, no refunds after that.
- Before payment an order is `awaiting_payment`; unpaid ones end as `expired`.

**Checkout.**
- The cart on the phone holds only `{ variantId, qty }`. `POST /store/:code/:slug/quote` prices it.
- Checkout runs in one MongoDB transaction: price again (`PRICE_CHANGED`), reserve stock with a
  conditional `$inc` on `reservedStock` (lines sorted by variantId so two checkouts can't deadlock),
  create the order with a **snapshot per line** (`productId`, `variantId`, customer price, base price,
  vendor price, reseller profit, Vendly margin), then start the payment.
- Totals: `subtotal + delivery + serviceFee`. Never recompute a past order from today's prices.

**Service fee** (admin setting `serviceFee.mode`): `pass` (customer pays the provider's exact fee,
grossed up so Vendly receives the full amount), `absorb`, `flat`, `threshold` (pass above a total).
- Paystack: 1.95%. Moolre: 1%, min ₵0.50, max ₵10, + network 1%, max ₵20 (check whether Moolre adds
  its own fee on its page; if so, add nothing). Never also turn on Paystack's own "pass fees".

**Providers.** Paystack now, Moolre next, behind one interface (`initialize`, `verify`, `refund`).
The admin picks the active one; each order stores the provider it started on and finishes there.
Webhooks are never trusted alone: the API re-verifies with the provider, and the amount must equal
`order.total`. Safe when the same event arrives twice. The customer's return page also verifies,
so it works locally without a tunnel.

**Unpaid orders.** A once-a-minute sweep finds orders unpaid after 35 minutes, re-verifies with the
provider, and releases the reserved stock. Idempotent and safe with several API instances (a Redis
lock is optional). No BullMQ.

**Money: computed live, no ledger.**
- Reseller profit is `pending` until `availableAt = deliveredAt + holdHours`, then `available`.
- Vendor payment requests are per order; the admin confirms the vendor by phone first, then pays
  (manual, or Moolre/Paystack transfer later; always admin-approved). Several orders from one
  vendor can be paid in one batch. Each payment stores method, reference and fee.
- Reseller payouts: one open request each, checked against the live balance; withdrawal fee 1.5%
  (setting); margin guard 3% (a base price can't be closer than this to the vendor price).
- David's Paystack account is Starter (₵30,000 lifetime, no transfers): stay on it for now. No split
  payments, no subaccounts.

**Delivery.** Admin-defined locations with prices. Vendors pick their locations. A vendor can ask for
its own price in a location; once the admin approves, that vendor delivers there and gets the fee.
Otherwise Vendly delivers (its rider) and keeps the fee.

**Privacy.** Vendors never see the customer, except when they deliver themselves and Vendly has paid
them: then first name, last initial, masked phone and the address. Admins acting as the vendor see all.

**Also in Stage 4:** resellers buying for themselves at base price (Cart + My orders), complaints
(admin only), pagination everywhere (`?page&limit`, `meta { page, limit, total, pages }`).
**Payout details are checked with Paystack** (built): resellers and vendors pick their network or
bank, Paystack's `/bank/resolve` gives the registered name, and saving refuses a name that doesn't
match (`PAYOUT_NAME_MISMATCH`). The saved name is Paystack's spelling, with `verifiedAt`.

**Cloudinary files follow the product** (built): a photo or clip taken off a product is deleted from
Cloudinary after the save; archiving deletes the clips and every photo but the first (order snapshots
show it). **CSV import (next):** the vendor chooses "add to stock" or "replace stock". A row that
replaces a product's photos deletes the old ones from Cloudinary once the new ones are saved; rows
that match nothing create hidden products until they get a photo.

**Monitoring (to decide):** no Sentry or Prometheus yet. Errors go to the console logger
(`lib/logger.ts`). Sentry's free plan is the first step (errors with the request id); Prometheus only
when there's more than one server to watch.

**Later:** refunds through the provider (recorded by hand for now), SMS via Arkesel,
analytics and revenue reports.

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
- **Image and video compression:** Cloudinary `f_auto,q_auto,w_…` on every image URL (one helper),
  photos shrunk to ~1600px WebP on the phone before upload, videos converted to 720p `q_auto` by
  Cloudinary right after upload (set in the upload signature).
- **Giving campaigns** (the "philanthropist" idea): curated drives, verified adult students,
  essentials only at base price (no reseller profit), anonymous recipients, credit shown as impact.
