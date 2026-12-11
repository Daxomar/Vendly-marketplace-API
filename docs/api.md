# API reference (Stages 1–3)

Base URL locally: `http://localhost:5000`

Login uses a **cookie** set by Better Auth. Postman and Thunder Client keep it for you
automatically after you sign in; the browser does too (the frontend must send
`credentials: "include"`).

All `/api/v1` responses look like:
- success: `{ "success": true, "data": ..., "meta"?: {...} }`
- error: `{ "success": false, "code": "SOME_CODE", "message": "...", "details"?: ... }`


### Order statuses (two fields)
Every order has **`paymentStatus`** (`awaiting` → `success` | `failed` | `expired`; `success` → `refunded`) and
**`deliveryStatus`** (`waiting` → `sent` → `delivered`; `waiting` → `cancelled` when the vendor can't fulfil).
Every money number (Home, Revenue, vendor Home, reseller Money) counts `paymentStatus: "success"` only.
Responses also carry `status`, one word for screens (`utils/orderStatus.ts`): awaiting_payment, pending,
processing, delivered, refunded, cancelled, failed, expired. List tabs use the same words.
A reseller's commission on an order (`commission` in her orders list) is **pending**, **earned**
(success + delivered + 24h passed + not held: only this can be withdrawn) or **cancelled** (refunded).

## Auth (Better Auth, at `/api/auth`)

These responses come from Better Auth, so they don't use the `{ success, data }` shape.

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/auth/sign-up/email` | `{ name, email, password, phoneNumber?, callbackURL? }` | Creates a **reseller**. Sends a verification email (printed in the terminal if email isn't configured) |
| GET | `/api/auth/verify-email?token=...` | | The link from the email |
| POST | `/api/auth/send-verification-email` | `{ email, callbackURL? }` | Resend it |
| POST | `/api/auth/sign-in/email` | `{ email, password }` | Sets the session cookie. Unverified → 403 `EMAIL_NOT_VERIFIED` |
| POST | `/api/auth/sign-in/social` | `{ provider: "google", callbackURL }` | Only when Google keys are set |
| GET | `/api/auth/get-session` | | Current session or `null` |
| POST | `/api/auth/sign-out` | | |
| POST | `/api/auth/request-password-reset` | `{ email, redirectTo }` | Sends the reset link |
| POST | `/api/auth/reset-password` | `{ newPassword, token }` | |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword }` | Logged in |

`callbackURL` / `redirectTo` should be full frontend URLs, e.g. `http://localhost:3000/dashboard`.

### Admin tools (Better Auth admin plugin; admin only)
| Method | Path | Body |
|---|---|---|
| POST | `/api/auth/admin/impersonate-user` | `{ userId }`: act as that user (e.g. a vendor) for up to 1 hour |
| POST | `/api/auth/admin/stop-impersonating` | `{}`: back to the admin |
| GET | `/api/auth/admin/list-users` | query: `searchValue`, `limit`, `offset`... |
| POST | `/api/auth/admin/ban-user` / `unban-user` | `{ userId }` |

## Any logged-in user

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/me` | `{ user, role: "reseller" \| "vendor" \| "admin", profile, impersonatedBy }`. The frontend calls this after login to choose the dashboard |

## Public (no login)

| Method | Path | Returns |
|---|---|---|
| GET | `/health` | `{ ok: true }` |
| GET | `/api/v1/categories` | active categories |
| GET | `/api/v1/vendors?search=&category=` | **Vendor directory** (landing page): approved vendors, product counts, join links. No prices |
| GET | `/api/v1/vendors/:slug` | One vendor + up to 8 sample product photos. No prices |

### Stores (what customers see)

A store = one reseller + one vendor: `/s/{resellerCode}/{storeSlug}` on the frontend.
Prices shown = the reseller's price where set, otherwise the base price.
Never returned: vendor names, `vendorPrice`, `basePrice`, reseller profit.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/v1/store/:resellerCode` | The reseller's open stores with their links (one link for an Instagram bio) |
| GET | `/api/v1/store/:resellerCode/:storeSlug` | Store title, branding, contact, categories |
| GET | `/api/v1/store/:resellerCode/:storeSlug/products?category=&q=&page=&limit=` | Products with variants: `price`, `available`, `priceFrom`, `inStock` |
| GET | `/api/v1/store/:resellerCode/:storeSlug/products/:productSlug` | One product |

Store errors: `404 STORE_NOT_FOUND` (no such link) · `403 STORE_UNAVAILABLE` (reseller or vendor
suspended, or the reseller left that vendor) · `404 PRODUCT_NOT_FOUND`.
Store lookups are cached in Redis for 5 minutes and cleared the moment anything about the store changes.

**Store links can't be farmed.** `resellerCode` is 6 random characters with no name in it (`7KQ3MX`,
no 0/O/1/I/L; about 887 million possibilities). One IP that gets 30 `STORE_NOT_FOUND` in 10 minutes
gets `429 RATE_LIMITED` on `/store/*` until the window ends (`middleware/storeMissLimiter.ts`, counts in Redis).
Later: a reseller may claim a handle (`/s/amasgadgets`); her random code keeps working.

**Login limits** (Better Auth, per IP, counts in Redis, off in tests): sign-in 30 per 5 min,
sign-up 30 per 10 min, password reset and verification emails 5 per 15 min, anything else 100 a
minute. Generous because campus Wi-Fi and mobile networks put many people behind one IP.
Over the limit: `429` from Better Auth.

### Checkout and orders (Stage 4, no login)

Money is pesewas. The customer never sees vendor names, vendor or base prices, or profit.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/v1/store/:code/:slug/delivery` | | Places this store delivers to: `{ id, name, covers, note, fee }` |
| POST | `/api/v1/store/:code/:slug/quote` | `{ items: [{ variantId, qty }], locationId? }` | Lines with `price`, `available`, `enough`; `subtotal`, `delivery`, `serviceFee`, `total`, `deliveryChoices` |
| POST | `/api/v1/store/:code/:slug/checkout` | `{ items, locationId, expectedTotal, deviceId?, customer: { name, phone, address, note? } }` | `201 { orderCode, orderUrl, paymentUrl, total }`: send the customer to `paymentUrl` (Paystack), which returns her to `orderUrl` |
| GET | `/api/v1/orders/:code?t=` | `t` = the private token in `orderUrl` | Her order: status (one word), paymentStatus, deliveryStatus, step, lines, totals, `refundAmount`, complaints. Checks Paystack while unpaid |
| POST | `/api/v1/orders/mine` | `{ deviceId }` | Orders placed from this phone, with their `orderUrl` |
| POST | `/api/v1/orders/:code/complaints` | `{ t, reason, message }` | `201`. Reasons: `not_delivered`, `damaged`, `wrong_item`, `not_as_described`, `other` |
| POST | `/api/v1/webhooks/paystack` | Paystack's raw body + `x-paystack-signature` | Signed calls only; the payment is still checked with Paystack |

Errors: `PRICE_CHANGED` (409, `details.total` = the new total), `OUT_OF_STOCK` (409), `ITEM_UNAVAILABLE`,
`DELIVERY_UNAVAILABLE`, `CART_EMPTY`, `PAYMENTS_NOT_CONFIGURED` (503, no `PAYSTACK_SECRET_KEY`),
`ORDER_NOT_FOUND`, `COMPLAINT_OPEN`, `ORDER_FINAL`, `ORDER_NOT_COMPLAINABLE`.

Unpaid orders hold their stock for `STOCK_RESERVATION_MINUTES` (35). Every minute the API checks
older ones with Paystack, then expires them and releases the stock.

## Reseller (`/api/v1/reseller`, role `user`)

| Method | Path | Body |
|---|---|---|
| GET | `/profile` | |
| PATCH | `/profile` | `{ name?, phoneNumber?, payoutDetails?: { method: "momo"\|"bank", network?, accountName, accountNumber } }` |
| GET | `/store-config` | |
| PATCH | `/store-config` | `{ branding?: { storeName?, tagline?, themePreset? }, contact?: { whatsapp?, instagram?, tiktok? } }` |

Theme presets: `emerald`, `midnight`, `sunset`, `ocean`, `rose`, `gold`.

**Vendors and stores**

| Method | Path | Body / query |
|---|---|---|
| GET | `/vendors?tab=all\|joined&category=&search=&page=1&limit=10` | The **Join a vendor** page. Each vendor: `productCount`, `priceRange {min,max}` (base prices), 4 `sampleProducts` (title, slug, imageUrl, basePrice), `shipsFrom`, `joined`, `canJoin`, and if joined its `store` with `storeStatus` (`open` / `suspended`). With `category`: `inCategory { name, slug, count }`, how many of that vendor's products are in it (a vendor can have several categories). Never `vendorPrice`. `meta`: `page, limit, total, counts { all, joined, categories: [{ slug, name, count }] }` (biggest category first). Order: `all` = not-joined first, then newest vendors; `joined` = newest joined first (best sellers first once orders exist) |
| POST | `/memberships` | `{ vendorCode: "TECHHUB" }` (join link) **or** `{ vendorId }` (directory). Auto-approved. `201` = new store, `200` = already joined |
| GET | `/stores` | My stores: `storeSlug`, `storeTitle`, `storeUrl`, `isOpen`, `storeStatus` (`open` / `suspended`; `paused` comes when vendors can pause their shop), the vendor |
| PATCH | `/stores/:membershipId` | `{ storeSlug?, storeTitle? }`: rename. `409 STORE_SLUG_TAKEN` if the link is used by another of my stores |
| DELETE | `/stores/:membershipId` | Leave the vendor. Rejoining later restores the same link |

New stores are named from the vendor's main category: TechHub (Phones & Accessories) → `gadgets`, "Ama's Gadgets".

**Explore products** (one vendor's shop, before and after joining). `:slug` is the vendor's slug.

| Method | Path | What |
|---|---|---|
| GET | `/reseller/vendors/:slug` | Header: name, logo, categories, ships from, product count, `status` (open / suspended), `joined`, `canJoin`. Joined: `store` with `storeUrl`, a ready `caption` and `productsWithProfit` |
| GET | `/reseller/vendors/:slug/products?q=&category=&profit=all\|none\|has&sort=newest\|price-asc\|price-desc\|profit&page=&limit=12` | Cards: photo, option count, `basePrice {min,max}`, `stock` (in / low / out, low = 5 or fewer left). Joined: `profit {min,max}`, `sellsFrom`, `hasProfit`, `needsUpdate`. `meta.categories` (chips), `meta.profitCounts` (joined) |
| GET | `/reseller/vendors/:slug/products/:productSlug` | Product page: description, photos, videos, options with stock, `previous` / `next`. Joined: `membershipId`, `markup`, `profit`, `nextNoProfit`, `noProfitCount` |

Saving profit and the share kit use the store endpoints below with `membershipId`. `PUT .../price`
also answers `firstProfit: true` the first time a reseller earns anything (the app shows confetti once).
`needsUpdate`: she set a full price for an option and the vendor's price has since risen above it, so
that option sells at base and earns her nothing until she updates it.

**A store's products, my prices and the share kit** (Stage 3). `:membershipId` is one of *my* open stores.

| Method | Path | Body / query |
|---|---|---|
| GET | `/stores/:membershipId/products` | `?category=&q=&page=&limit=`. Each product: `markup`, `priceFrom`, `profitFrom`/`profitTo`, `productUrl`, and per variant `basePrice` (my cost), `override`, `yourPrice`, `customerPrice`, `profit`, `available`. `meta.storeUrl` = the store link. Never `vendorPrice` |
| GET | `/stores/:membershipId/products/:productSlug` | One product, same shape |
| PUT | `/stores/:membershipId/products/:productSlug/price` | `{ markup?: pesewas \| null, overrides?: [{ variantId, price: pesewas \| null }] }`. Markup = profit on every variant; an override = a full price for one variant (wins over the markup). `null` removes. `400 PRICE_BELOW_BASE` if an override is under the base price |
| GET | `/stores/:membershipId/products/:productSlug/share-kit` | `?variantId=` (optional). `{ productUrl, title, price, priceLine ("₵380" or "From ₵9,500"), caption, images, videos, inStock }` |

How a variant's price is worked out (`utils/pricing.ts`): asking price = override, else base + markup, else
none; customer pays `max(asking, base)`; profit = customer price − base (never below 0). If the base price
later rises above my price, the customer pays the base and I keep ₵0 until I raise my price.

### Payout details and orders (reseller)

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/reseller/payout-banks?method=momo\|bank` | | `[{ name, code }]` from Paystack (MTN, VOD, ATL or banks) |
| POST | `/reseller/payout-check` | `{ bankCode, accountNumber }` | `{ accountName }`: the name Paystack has for it |
| PATCH | `/reseller/profile` | `{ payoutDetails: { method, bankCode, network?, accountName, accountNumber } }` | Checked with Paystack again: a different name → `400 PAYOUT_NAME_MISMATCH` (`details.registeredName`). Saves Paystack's spelling and `verifiedAt` |
| POST | `/reseller/orders/:id/complaints` | `{ reason, message }` | `201` |
| GET | `/reseller/money` | | Live, from orders: `available`, `onTheWay`, `paidOut`, `requested`, `earnedAllTime`, `stores[]` (earned / on its way per store), `openRequest`, `rules { feePercent, minWithdrawal, paused, holdHours }` |
| POST | `/reseller/payouts` | `{ amount }` (pesewas) | `201` a withdrawal request: `fee`, `net`, `payoutTo`. `PAYOUT_TOO_SMALL`, `PAYOUT_TOO_LARGE` (`details.available`), `PAYOUT_ALREADY_REQUESTED`, `PAYOUT_DETAILS_MISSING` (no Paystack-checked details), `PAYOUTS_PAUSED` |
| GET | `/reseller/payouts` | | Her withdrawals, newest first |
| GET | `/reseller/orders?tab=&store=&page=` | | Her orders: lines with her price and profit, `profitState` (`on_its_way`, `held`, `earned`, `lost`), customer first name and area. Never vendor prices. `meta.counts` per tab |
| GET | `/reseller/buy/:vendorId/delivery` | | **Buy for self**: places that vendor delivers to |
| POST | `/reseller/buy/:vendorId/quote` | `{ items, locationId? }` | Like the store quote, at **base price** (no profit) |
| POST | `/reseller/buy/:vendorId/checkout` | `{ items, locationId, expectedTotal, customer }` | `201 { orderCode, orderUrl, paymentUrl, total }`, a "Personal order" |

## Vendor (`/api/v1/vendor`, role `vendor`, approved only)

| Method | Path | Body |
|---|---|---|
| GET | `/profile` | |
| PATCH | `/profile` | `{ description?, contact?: {...}, pickupLocation?: { address?, area?, city? }, payoutDetails? }` |
| GET | `/resellers` | Who sells my products: reseller id, name, code, store title, joined date |
| GET | `/resellers/:resellerId` | One reseller and their store for me. No email, phone or balances. 404 `RESELLER_NOT_FOUND` if they never joined me |

**My products** (Stage 3). Vendors see their own price (`vendorPrice`) only, never Vendly's base price or reseller prices.
Money is pesewas (₵350 = `35000`).

| Method | Path | Body / query |
|---|---|---|
| GET | `/products` | `?status=draft\|active\|archived&q=&page=&limit=` (archived hidden unless asked) |
| POST | `/products` | `{ title, categoryId, brand?, description?, images?: [{ url, publicId? }], videos?: [...], attributes?: { key: value }, variantOptions?: [{ name, values }], status?: "draft"\|"active", variants: [{ options?, label?, sku?, vendorPrice, stock? }] }`. At least one variant (a simple product has one with no options). Label defaults to the option values ("128GB / Black") or "Default"; SKU defaults to `TECHHUB-IPHONE-15-1` |
| GET | `/products/:productId` | |
| PATCH | `/products/:productId` | Any product field (not variants). The link (`slug`) never changes, so shared links keep working |
| DELETE | `/products/:productId` | Archives it (hidden from stores; kept for past orders) |
| POST | `/products/:productId/variants` | `{ options?, label?, sku?, vendorPrice, stock? }` |
| PATCH | `/products/:productId/variants/:variantId` | `{ options?, label?, vendorPrice?, stock?, isActive? }`. Stock can't go below what unpaid orders hold |
| POST | `/uploads/signature` | Signed fields for a browser → Cloudinary upload: `{ uploadUrl, videoUploadUrl, fields: { api_key, timestamp, folder, signature } }`. `503 UPLOADS_NOT_CONFIGURED` without Cloudinary keys |
| POST | `/products/import/check` | CSV import, nothing saved. Body `{ mode: "set"\|"add", rows: [{ row, name, option?, sku?, price (cedis text), stock, category?, images? }] }` (max 500). Each row comes back with `action`: `update` (same SKU), `new_option` (same product name), `new_product` (saved as draft until it has a photo) or `skip` + `problem`; plus `stockAfter` and a `flag` when stock would go below what unpaid checkouts hold |
| POST | `/products/import` | Same body. Checks again, then saves the good rows: `{ created, updated, options, skipped, rows }`. `images` (URLs joined with `\|`) replaces a product's photos and deletes the old Cloudinary files |

Uploading a photo: POST the file plus `fields` as form data to `uploadUrl`; Cloudinary replies with
`secure_url` and `public_id`, which go into `images: [{ url: secure_url, publicId: public_id }]`.

Base price = vendor price + `VENDLY_MARGIN_PERCENT` (default 10%), rounded **up** to a whole cedi.
It follows the vendor price automatically unless an admin set it by hand.

### Orders and payout details (vendor)

Payout details: the same `payout-banks`, `payout-check` and Paystack check on `PATCH /vendor/profile`.

| Method | Path | Body | What it does |
|---|---|---|---|
| GET | `/vendor/orders?tab=pending\|processing\|delivered\|closed&search=&page=` | | Its orders. `customer` is `null` unless it delivers itself and Vendly has paid it (then first name, masked phone, address). Same `meta.counts` and `meta.totals` as admin, for its own orders |
| GET | `/vendor/orders/:id` | | One order |
| POST | `/vendor/orders/:id/start` | `{ pickup }` | new → asked: starts it and asks Vendly to be paid |
| POST | `/vendor/orders/:id/cant-fulfil` | `{ reason }` | Cancels before Vendly pays. The customer is refunded minus the service fee |
| POST | `/vendor/orders/:id/sent`, `/delivered` | | Only orders it delivers itself, after Vendly paid it |
| GET | `/vendor/payments` | | `waiting`, `paidThisMonth`, `paidAllTime`, `history` |

| GET | `/vendor/overview` | | Home: `thisMonth`/`lastMonth` `{ paid, orders, days[], revenue, revenueOrders }` (paid = what Vendly paid out, by payment date; revenue = toVendor of its paid orders, by the customer's payment date, paid out or not), `toStart` (orders waiting for it) |
| GET | `/vendor/delivery` | | `canManage`, and each place: `isOn`, `vendlyPrice`, `ownPrice`, `ownPriceStatus`, `by` (who delivers), `price` |
| PATCH | `/vendor/delivery/:locationId` | `{ isOn?, ownPrice? }` | Only when `canManage` (else `403 DELIVERY_LOCKED`). An own price waits for the admin; `ownPrice: null` withdraws it |

"Vendly paid you" is never the vendor's to mark: it happens when an admin pays (`pay-vendor`).

## Admin (`/api/v1/admin`, role `admin`)

| Method | Path | Body / query |
|---|---|---|
| POST | `/vendors` | `{ ownerName, email, password?, businessName, description?, phone?, categoryIds?, pickupLocation?, approve? (default true) }` |
| GET | `/vendors` | `?status=pending\|approved\|suspended&search=&page=1&limit=20` (search: business name, join code or id) |
| GET | `/vendors/:vendorId` | The vendor page: profile, login account (name, email, verified, banned), `joinUrl`, `productCount` and `resellers` (each with store title and link) |
| PATCH | `/vendors/:vendorId/status` | `{ status: "approved" \| "suspended" \| "pending" }`. First approval generates the `vendorCode`. Suspending closes all stores selling this vendor at once |
| POST | `/vendors/:vendorId/handover` | Emails the vendor a "set your password" link (1 hour) and sets `managedByAdmin: false` |
| GET | `/resellers?status=&search=` | Resellers (search by name, email, reseller code or id) with `storeCount` |
| GET | `/resellers/:resellerId` | The reseller page: profile, login account (verified? banned?), balances, payout details and every store, including ones they left |
| PATCH | `/resellers/:resellerId/status` | `{ status: "active" \| "suspended" }`. Suspended resellers can't use their dashboard; their stores close |
| GET | `/products` | `?vendorId=&status=&q=&page=&limit=`. Every vendor's products with `vendorPrice`, `basePrice`, `basePriceLocked`, `margin` and the vendor's name |
| GET | `/products/:productId` | One product, same detail |
| PATCH | `/products/:productId/status` | `{ status: "draft"\|"active"\|"archived", isFeatured? }` |
| PATCH | `/variants/:variantId/base-price` | `{ basePrice }` sets it by hand (locks it); `{ basePrice: null }` goes back to vendor price + margin. `400 BASE_BELOW_VENDOR_PRICE` |
| GET | `/categories` | All categories, including switched-off ones |
| POST | `/categories` | `{ name, storeLabel?, parentId?, attributeTemplate?: [{ key, label, type, options?, required? }], sortOrder? }` |
| PATCH | `/categories/:categoryId` | Same fields + `isActive`. Switch off instead of deleting; the slug never changes |
| GET | `/admins` | Admin accounts |
| POST | `/admins` | `{ name, email }`: creates an admin, who gets a "set your password" email |
| GET | `/settings` | Marketplace rules: `{ rejoinWait: { enabled, days }, updatedAt, updatedBy }` |
| PATCH | `/settings` | Change any of them, one at a time is fine: `{ rejoinWait: { enabled?, days? (1–90) } }`. Cached for a minute, cleared on save |

Leave `password` out when Vendly manages the vendor: admins act as the vendor through impersonation,
and hand the account over later.

### Orders, complaints, delivery (admin, Stage 4)

| Method | Path | Body | What it does |
|---|---|---|---|
| GET | `/admin/orders?tab=&search=&page=` | | Every order; `meta.counts` per tab and `meta.totals` per tab `{ count, paid, toVendor }` over ALL orders (not the page, not the search), so tabs and summary cards are exact. `search` = order code (or part), customer phone or order id |
| GET | `/admin/orders/payment-requests` | | Orders waiting for the vendor to be paid, oldest first, with payout details |
| POST | `/admin/orders/pay-vendor` | `{ orderIds, method, reference, fee?, note?, confirmedByPhone }` | Marks them vendor_paid. One vendor per batch |
| GET | `/admin/orders/:id` | | One order, with the customer |
| POST | `/admin/orders/:id/reject-request` | `{ reason }` | Sends a payment request back to new |
| POST | `/admin/orders/:id/sent`, `/delivered` | | processing, then delivered (`finalAt` = + holdHours) |
| POST | `/admin/orders/:id/refund` | `{ reason }` | While the parcel is waiting, or delivered and before `finalAt` (24h). `paymentStatus` → refunded; `refundAmount` = total − service fee; stock goes back only if it never left; if the vendor was already paid, `vendorRefund.owed` = what it got. The reseller's commission becomes cancelled |
| GET | `/admin/vendor-refunds` | | Refunded orders whose vendor still owes Vendly (`vendorRefund.owed`, not paid back) |
| POST | `/admin/orders/:id/vendor-paid-back` | `{ reference }` | The vendor returned the money (and took its product back) |
| POST | `/admin/orders/:id/hold` | `{ held }` | Holds the reseller's profit on a delivered order |
| GET | `/admin/complaints?status=open\|resolved\|rejected&search=` | | With the order; `meta.open`, and `meta.counts` per status over all complaints (not the page or the search) |
| PATCH | `/admin/complaints/:id` | `{ status: resolved\|rejected, resolution }` | The customer sees the resolution on her order page |
| GET, POST | `/admin/delivery-locations` | `{ name, covers?, note?, price, isActive? }` | Places and prices |
| PATCH | `/admin/delivery-locations/:id` | any of those | Past orders keep the price they paid |
| GET | `/admin/delivery-requests` | | Vendors' own prices waiting |
| PATCH | `/admin/delivery-requests/:id` | `{ approve }` | Approved: the vendor delivers there itself, at its price |
| PATCH | `/admin/vendors/:vendorId/delivery-access` | `{ canManageDelivery }` | Lets a vendor switch places and ask for prices |
| GET | `/admin/payouts?status=requested\|sent\|rejected&search=` | | Withdrawals with the reseller (`name`, `resellerCode`, `stores`) and `liveAvailable` (her balance, this request included). `meta.waiting`, and `meta.counts` and `meta.amounts` (sum asked) per status over all withdrawals (not the page or the search) |
| PATCH | `/admin/payouts/:id` | `{ status: "sent", reference, transferFee? }` or `{ status: "rejected", reason }` | Payouts are Manual: send the MoMo, then mark it sent. `transferFee` = what sending it cost Vendly (pesewas); it lowers Revenue's `kept`. Admins see it in the list; resellers never do |
| GET | `/admin/overview` | | Home chart from real orders: `thisMonth`/`lastMonth` `{ collected, kept, orders, days[] }`, `collectedAllTime` (for the Paystack Starter limit), `owed` = what's still to send right now (same as Revenue's `toSend`), `allTime` `{ sales, orders, profit }` (same as Revenue with `month=all`). `kept` per order = margin + service fee − Paystack fee − vendor transfer fee logged |
| GET | `/admin/stats/resellers` | | People pages, paid orders only: `{ totals: { volume, paid }, byId: { <resellerId>: { sales, orders, volume, profit } } }` (this month) |
| GET | `/admin/stats/resellers/:resellerId` | | One reseller: `{ volume, orders, customers, repeat, risk (% unpaid checkouts), daysSince, topSelling[], recentOrders[{ code, title, total, paidAt, status }], payouts[{ amount, net, status, createdAt, decidedAt }], thisMonth, lastMonth: { earned, sales, orders, days[] } }` |
| GET | `/admin/stats/vendors` | | `byId: { <vendorId>: { sales, orders, volume, owed, paidThisMonth, paidOrdersThisMonth, keptThisMonth } }` |
| GET | `/admin/stats/vendors/:vendorId/best-sellers` | | Its 5 best products this month: `[{ name, photo, sold, total }]` |
| GET | `/reseller/sales` | | Her Home chart: `{ thisMonth, lastMonth: { earned, sales, orders, days: [{ day, earned, sales, orders }] } }`, paid orders only |
| GET | `/vendor/stats/resellers` | | Per reseller, this vendor's paid orders this month: `byId: { <resellerId>: { sales, orders, yourSales } }` |
| GET | `/admin/revenue` | `?month=YYYY-MM` or `?month=all` (default this month) | Where every cedi customers paid went: `{ orders, paid, items, delivery, service, toVendors, owed, toResellers, riders, providerFees, transferFees, margin, withdrawalFees, payoutsSent, refunds: { orders, amount, serviceKept }, kept, byVendor: [{ vendorId, name, sales, kept, orders }] }`. Live orders only (paid, not refunded or cancelled). kept = margin + service fees − Paystack fees − transfer fees + withdrawal fees (+ service fees left by refunds). Also `withdrawalTransferFees` (logged cost of sending withdrawals, subtracted from `kept`: kept = so far, after every fee logged) and `toSend` = what's still to send right now, all time: `{ vendors: { amount, orders, asking, askingAmount }, resellers: { amount, requested, requestedAmount }, riders: { amount, orders } }` |

### The first admin on a new server

```bash
npm run create-admin -- --email you@vendly.com --name "Your Name"
```
Never wipes anything and is safe to repeat. The new admin gets a "set your password" link
(printed in the terminal if email isn't configured). After that, admins add admins from the dashboard.

## Error codes you'll see

| Code | Status | When |
|---|---|---|
| `UNAUTHORIZED` | 401 | no / expired session |
| `INSUFFICIENT_PERMISSIONS` | 403 | wrong role for the route |
| `ACCOUNT_SUSPENDED` | 403 | reseller or vendor suspended |
| `VENDOR_NOT_APPROVED` | 403 | vendor still pending |
| `STORE_NOT_FOUND` / `STORE_UNAVAILABLE` | 404 / 403 | see Stores |
| `VENDOR_NOT_FOUND` | 404 | join code wrong, or vendor not approved |
| `MEMBERSHIP_BLOCKED` | 403 | Vendly blocked this reseller from this vendor |
| `REJOIN_TOO_SOON` | 409 | the admin's rejoin wait is on and she left this vendor recently; `details.availableAt` says when she can join again |
| `STORE_SLUG_TAKEN` | 409 | rename to a link already used by another of your stores |
| `EMAIL_IN_USE` / `ALREADY_ADMIN` | 409 | creating an admin |
| `PRODUCT_NOT_FOUND` / `VARIANT_NOT_FOUND` | 404 | not yours, archived, or wrong product |
| `CATEGORY_NOT_FOUND` | 400 / 404 | unknown or switched-off category |
| `VARIANT_OPTIONS_MISMATCH` | 400 | a variant uses an option the product doesn't have |
| `DUPLICATE_VARIANT` / `DUPLICATE_SKU` | 400 | two variants with the same label / SKU in one request |
| `SKU_TAKEN` | 409 | SKU already used anywhere on Vendly |
| `STOCK_BELOW_RESERVED` | 400 | stock set below what unpaid orders hold |
| `BASE_BELOW_VENDOR_PRICE` | 400 | admin base price under the vendor price |
| `PRICE_BELOW_BASE` | 400 | reseller override under the base price |
| `UPLOADS_NOT_CONFIGURED` | 503 | Cloudinary keys missing on the server |
| `VALIDATION_ERROR` | 400 | bad input; `details` lists `{ field, message }` |
| `INVALID_ID` | 400 | malformed id |
| `DUPLICATE` | 409 | unique value already used |
| `RATE_LIMITED` | 429 | too many requests |
| `ROUTE_NOT_FOUND` | 404 | unknown URL |
| `INTERNAL_ERROR` | 500 | a bug; quote the `requestId` |
