# Vendly Marketplace API

Backend for Vendly: vendors list products, resellers sell them through their own branded
store links, customers buy without an account.

Rules for changing the code: **[AGENTS.md](AGENTS.md)** · How it fits together:
[docs/architecture.md](docs/architecture.md) · Data: [docs/data-model.md](docs/data-model.md) ·
Endpoints: [docs/api.md](docs/api.md)

## Run it locally

**Install once:** [Node.js 22 LTS](https://nodejs.org), Git, [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/Daxomar/Vendly-marketplace-API.git
cd Vendly-marketplace-API
npm install

# Create your env file, then generate a secret and paste it into BETTER_AUTH_SECRET
cp .env.example .env            # Windows PowerShell: copy .env.example .env
npm run gen:secret

# Start MongoDB + Redis (first time takes a minute to download)
docker compose up -d

# Fill the database with test data; it prints the logins at the end
npm run seed

# Start the API with hot reload
npm run dev
```

Open http://localhost:5000/health → `{"ok":true}`.

**Using MongoDB Atlas instead of Docker?** Put the Atlas connection string in `MONGODB_URI`
and only start Redis: `docker compose up -d redis`.

## Seed logins

| Role | Email | Password |
|---|---|---|
| Admin | admin@vendly.local | `SEED_ADMIN_PASSWORD` in .env (default `ChangeMe123!`) |
| Vendor: TechHub (join code TECHHUB) | techhub@vendly.local | `Password123!` |
| Vendor: StyleCo (join code STYLECO) | styleco@vendly.local | `Password123!` |
| Vendors: GlowBeauty, SoundCity, KickStep (4 products each, nobody has joined them) | glowbeauty@ / soundcity@ / kickstep@vendly.local | `Password123!` |
| Reseller: Ama (7KQ3MX, joined TechHub and StyleCo) | ama@vendly.local | `Password123!` |
| Reseller: Kofi (R8TZ2H, no vendors yet) | kofi@vendly.local | `Password123!` |

`npm run seed` wipes and reloads the local database every time you run it.
Product photos are real photos from [Unsplash](https://unsplash.com) (free under the Unsplash License), loaded from Unsplash when the page opens, so they need internet.

## Automated tests

```bash
npm test
```
Runs every check (sign-up, roles, admin tools, joining vendors, store prices, caching…) in about
15 seconds against a **separate test database**, so your seed data is untouched. Docker must be running.

## The first admin on a real server

`npm run seed` wipes the database, so never run it on a real server. Instead:
```bash
npm run create-admin -- --email you@vendly.com --name "Your Name"
```

## Try it

Postman's free plan allows 50 requests per collection, so the requests come split by audience.
Import these four files from `postman/` into Postman:

- `vendly-local.postman_environment.json`: the shared environment. **Select "Vendly local"** (top right)
  so ids saved by one collection are there in the others.
- `split/1-reseller-and-store…`, `split/2-vendor…`, `split/3-admin…`: one collection each.

Sign in with one of the logins above (the cookie is kept for you and works in every collection),
then try the requests in each folder. Thunder Client can import the full
`vendly-api.postman_collection.json` instead.

**Adding a request:** edit `postman/vendly-api.postman_collection.json` (the one source), then run
`npm run postman` to rebuild the split files and the environment. Re-import them in Postman.

Without email configured, verification and password-reset links are printed in the API
terminal: copy them into your browser.

## Optional services (.env)

| Feature | Keys | Without them |
|---|---|---|
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | email + password only |
| Email | `SENDGRID_API_KEY`, `EMAIL_FROM` | links printed in the terminal |
| Image uploads | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | uploads refused; seed uses placeholder images |
| Payments | `PAYSTACK_SECRET_KEY` | needed from Stage 4 |

On startup the API prints which of these are on.

Business setting: `VENDLY_MARGIN_PERCENT` (default `10`) sets base prices = vendor price + this margin,
rounded up to a whole cedi. Admins can still set any base price by hand.

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | API with hot reload |
| `npm run seed` | wipe + load test data |
| `npm test` | automated tests (separate database) |
| `npm run create-admin -- --email … --name …` | first admin on a new server |
| `npm run typecheck` | TypeScript check |
| `npm run build` / `npm start` | production build / run |
| `npm run gen:secret` | random secret for `BETTER_AUTH_SECRET` |
