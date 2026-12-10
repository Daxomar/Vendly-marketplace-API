# Data model

Money is always **integer pesewas** (₵130.00 = `13000`).

## How the pieces connect

```
Better Auth user ──(userId)── ResellerProfile ──── StoreConfig (1 per reseller: brand)
       │                            │
       │                            └── VendorMembership ── VendorProfile ──(userId)── Better Auth user
       │                                  (= one store:                │
       │                                   /s/7KQ3MX/gadgets)           ├── Product ── Variant (price, stock)
       │                                                               │
       └── role: admin | vendor | user(reseller)          ResellerPrice (reseller × variant)

Category (platform-wide) ── Product
```

## From sign-up to a sale

1. **Reseller signs up** → Better Auth `user` (role `user`) → hook creates `ResellerProfile`
   (with `resellerCode`) + `StoreConfig` ("Ama's Picks").
2. **Admin creates a vendor** → `user` (role `vendor`) + `VendorProfile` (approved → `vendorCode`).
3. **Vendor lists products** → `Product` + one or more `Variant`s (vendorPrice, basePrice, stock).
4. **Reseller joins the vendor** → `VendorMembership` (auto-approved) with `storeSlug` + `storeTitle`.
   That membership *is* the store: `vendly.com/s/{resellerCode}/{storeSlug}`.
5. **Reseller sets prices** (optional) → `ResellerPrice` per variant. No record = sells at basePrice.
6. **Customer buys** from the store link → order with price snapshots (Stage 4).

## Collections (Stages 1–3)

### Better Auth (managed by Better Auth)
`user` { id, name, email, emailVerified, role, banned, phoneNumber } · `session` · `account` · `verification`

### ResellerProfile
| Field | Notes |
|---|---|
| userId | → Better Auth user id (string), unique |
| name, email, phoneNumber | copied from the user for fast lists |
| resellerCode | unique, used in store links (`7KQ3MX`) |
| status | `active` / `suspended` |
| balances.pending / available / paidOut | pesewas; only commission/payout code changes these |
| totalSales | count of completed items |
| payoutDetails | { method: momo/bank, network, accountName, accountNumber } |

### VendorProfile
| Field | Notes |
|---|---|
| userId | → Better Auth user id, unique |
| businessName, slug | slug unique (`techhub`), for the vendor directory |
| vendorCode | unique, set on approval; used in join links only (`TECHHUB`) |
| status | `pending` / `approved` / `suspended` (only approved vendors can use vendor routes) |
| description, logoUrl, logoPublicId | |
| contact { phone, email, address } | |
| pickupLocation { address, area, city } | where riders collect orders |
| categoryIds | → Category (directory + default store names) |
| payoutDetails | like the reseller's |
| managedByAdmin | true while Vendly runs the account |
| approvedAt | |

### VendorMembership (one reseller ↔ one vendor = one store)
| Field | Notes |
|---|---|
| resellerId | → ResellerProfile |
| vendorId | → VendorProfile |
| status | `approved` (default for now) / `pending` / `left` / `blocked` |
| joinedVia | `code` / `directory` / `admin` |
| storeSlug | unique per reseller (`gadgets`); never the vendor's name |
| storeTitle | "Ama's Gadgets" |
| joinedAt, leftAt | when she (re)joined / last left; `leftAt` drives the admin's rejoin wait |

Indexes: unique `{resellerId, vendorId}`, unique `{resellerId, storeSlug}`,
`{resellerId, status}`, `{vendorId, status}`.

Neither profile stores an array of the other; this collection is the only link.

### StoreConfig (the reseller's brand, shared by all their stores)
resellerId (unique) · branding { storeName, tagline, logoUrl, logoPublicId, themePreset } ·
contact { whatsapp, instagram, tiktok } · isActive

### Category (platform-wide)
name · slug (unique) · parentId · storeLabel ("Gadgets": default name for new stores) · attributeTemplate [{ key, label, type, options, required }] · sortOrder · isActive

### Product (belongs to one vendor)
vendorId · title · slug (unique per vendor) · categoryId · brand · description ·
images [{ url, publicId }] · videos [{ url, publicId }] (Status clips for the share kit) · attributes (map) · variantOptions [{ name, values }] ·
status (`draft` / `active` / `archived`) · isFeatured

### Variant (what customers actually buy)
| Field | Notes |
|---|---|
| productId, vendorId | |
| options, label | `{ Storage: "128GB", Colour: "Black" }` → "128GB / Black"; "Default" if none |
| sku | unique |
| vendorPrice | what the vendor receives |
| basePrice | what resellers see as base; must be ≥ vendorPrice. Automatic: vendorPrice + `VENDLY_MARGIN_PERCENT`, rounded up to ₵1 |
| basePriceLocked | true when an admin set basePrice by hand; then it only moves if vendorPrice climbs above it |
| stock, reservedStock | reservedStock = held by unpaid orders (Stage 4) |
| isActive | |

### ResellerMarkup (Stage 3)
resellerId · productId · vendorId · markup. Unique `{resellerId, productId}`.
The reseller's profit on every variant of one product ("+₵30 on every size").

### ResellerPrice (a per-variant override)
resellerId · variantId · vendorId · price. Unique `{resellerId, variantId}`. Wins over the markup.

Asking price = override, else basePrice + markup, else none (sells at base).
Customer pays `max(asking, basePrice)`; reseller profit = `max(0, asking − basePrice)`.
All of it lives in `utils/pricing.ts` and `modules/catalog/resellerPrices.ts`.

### PlatformSettings (one document: the marketplace rules admins control)
key `"platform"` (unique) · rejoinWait { enabled (default false), days (default 7, 1–90) } · updatedBy.
Read through `modules/settings/settings.service.ts` (cached in Redis for a minute, cleared on save).
A new admin-controlled rule goes here, in `settings.validation.ts` and in the admin Settings page.

### Order (Stage 4)
One reseller store (or a reseller buying for herself) + one vendor. `lines[]` keep price snapshots per unit
(customerPrice, basePrice, vendorPrice, resellerProfit, vendlyMargin); the order keeps their sums
(subtotal, toVendor, resellerProfit, vendlyMargin), delivery { name, fee, by }, serviceFee, total, providerFee.
**Two statuses, one fact each:**
- `paymentStatus`: awaiting → success | failed | expired; success → refunded (refundedAt, refundAmount = total − serviceFee)
- `deliveryStatus`: waiting (step: new → asked → vendor_paid) → sent → delivered (deliveredAt, finalAt = +24h); waiting → cancelled
Money counts `paymentStatus: "success"` only. Refunded after the vendor was paid: `vendorRefund { owed, paidBackAt, reference }`.
No Commission collection: the commission is the order's `resellerProfit`, and its state (pending / earned / cancelled)
is worked out from the two statuses, `finalAt` and `profitHeld`, so it can never disagree with the order.

### Payout
A reseller's withdrawal request: amount, fee, net, payoutTo snapshot, status requested → sent | rejected. One open request per reseller.
