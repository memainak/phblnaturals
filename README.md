# PHBL Naturals

The online store for Dr. Trinath's PHBL Naturals, the natural personal-care brand of
Purusottam Homeo Bikash Lab (Bonded), West Bengal.

- **Live site:** https://www.phblnaturals.com
- **Admin panel:** https://www.phblnaturals.com/admin (sign in with the `ADMIN_KEY` set in Vercel)

Plain HTML, CSS and JavaScript for the shop; a Node/Express API on a Vercel Function;
Supabase Postgres for data. Every push to `main` on GitHub redeploys the site.

## Project layout

```
public/            the storefront pages, as edited
  index.html         home: hero + search, best sellers, new arrivals, shop by concern,
                     collections, offer band, category rows, reviews, trust badges,
                     combos, WhatsApp support
  shop.html          all products, with category / concern / collection filters, search, sort
  product.html       one product (?slug=...): photos, price, stock, add to cart, details
  checkout.html      delivery details, cash on delivery or Razorpay
  track.html         order tracking and the order-confirmed page
  account.html       customer sign in / sign up and order history
  admin.html         the admin panel
  404.html
  css/               site.css (storefront), admin.css
  js/                core.js (cart, API, shared UI) + one script per page
  assets/            product and banner images shipped with the site
site/
  partials/          head, header and footer, inserted into every page at build time
  content/           privacy, refund and terms text
  policy.html        layout for the three policy pages
  business.json      business details used in the policies
scripts/build.mjs  builds public/ + site/ into dist/
api/index.js       the Vercel Function: serves /api/* and /media/*
backend/           the Express API, database code and tests
```

## What the admin panel manages

| Section | What you can do |
| --- | --- |
| Dashboard | Order counts, revenue, low-stock warnings, top sellers |
| Products | Add, edit, hide or delete products; upload photos (the first is the main one); set price, MRP, stock, category, concern, badge and whether a product shows in Best sellers, New arrivals or Combos. Stock can be changed straight from the table |
| Orders | Search and filter orders; change status (cancelling returns stock automatically) and payment status |
| Customers | Registered customers with order count and total spent |
| Messages | Contact messages and newsletter subscribers |
| Site settings | Announcement bar, hero text and image, search suggestions, offer banner, shop-by-concern tiles, trust badges, customer reviews, free-delivery threshold, delivery charge, cash on delivery on/off and fee, WhatsApp and contact details, social links |

Uploaded photos are resized in the browser and stored in the database, so there is no
separate file storage to set up.

To put a product under a "Shop by concern" tile, give the product the same **concern code**
as the tile (for example `glow`). Tiles and their codes are edited in Site settings.

## Run it locally

No database server needed: without `DATABASE_URL` the API uses PGlite (real Postgres in
WebAssembly) in `backend/data/`.

```bash
cd backend && npm install && cd .. && npm run dev
```

Then open http://localhost:4000 and http://localhost:4000/admin. Local settings go in
`backend/.env.local` (copy `backend/.env.example`).

```bash
npm run smoke   # 97 end-to-end checks
npm run race    # 8 simultaneous checkouts for the last unit of stock
```

Deployment and environment variables: see [DEPLOY.md](DEPLOY.md).
