# PHBL Naturals: backend

The Express API behind the storefront in `../public`: catalogue, customer accounts, cart,
orders, Razorpay payments, newsletter, contact messages, product photos, site settings and
the admin API. Runs as one Vercel Function (`../api/index.js`) in production and as
`node server.js` locally. Data lives in Postgres: Supabase in production, PGlite locally.

## Run it

```bash
npm install
cp .env.example .env.local      # then fill in SESSION_SECRET and ADMIN_KEY
npm --prefix .. run build       # builds the site into ../dist
npm run dev
```

The demo catalogue is inserted once, on an empty database. After that, products are
managed only from the admin panel; restarting the server never changes or restores them.

```bash
npm run smoke   # 97 end-to-end checks against a scratch database
npm run race    # concurrent checkout for the last unit of stock
```

## API

Public:

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Status and which database is connected |
| `GET /api/settings` | Site content and shop rules for the storefront |
| `GET /api/config` | Pricing and payment options for checkout |
| `GET /api/products` | Products; filters `category`, `concern`, `tag`, `q`, `sort` |
| `GET /api/products/:idOrSlug` | One product |
| `POST /api/products/quote` | Re-prices a basket server-side |
| `POST /api/orders` | Places an order (guest or signed in) |
| `GET /api/orders/lookup?id=&phone=` | Guest order tracking |
| `POST /api/auth/signup`, `/login`, `/logout` | Customer accounts |
| `GET/PUT /api/cart` | A signed-in customer's saved cart |
| `POST /api/payments/razorpay/order`, `/verify`, `/webhook` | Online payment |
| `GET /media/:id` | Uploaded product photos |

Admin (header `X-Admin-Key: <ADMIN_KEY>`), under `/api/admin`:

| Route | Purpose |
| --- | --- |
| `GET /stats` | Dashboard numbers |
| `GET/POST /products`, `PATCH/DELETE /products/:id` | Product management |
| `POST /images` (raw JPEG/PNG/WebP body), `GET /images`, `DELETE /images/:id` | Photos |
| `GET /orders`, `GET/PATCH /orders/:id` | Orders and status changes |
| `GET /customers`, `GET/PATCH /messages`, `GET /newsletter` | Customers and messages |
| `GET/PUT /settings` | Site settings |

## Layout

```
server.js               local entry point
src/
  app.js                middleware order, routes, /media, static site for local use
  config.js             environment, defaults, production guards
  db.js                 Postgres / PGlite, schema and migrations
  settings.js           editable site settings, with defaults and validation
  seed.js               one-time demo catalogue
  store.js              products, cart, basket pricing, stock
  orders.js             order creation, state changes, stock release
  middleware.js         CORS, security headers, rate limits, sessions, errors
  routes/               auth · products · cart · orders · payments · content · admin
tools/
  smoke.mjs             end-to-end tests
  race.mjs              concurrent stock-reservation check
```
