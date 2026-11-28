import crypto from 'node:crypto';
import express from 'express';
import { all, one, query } from '../db.js';
import { requireAdmin } from '../middleware.js';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  findOrder,
  shapeOrder,
  updateOrderStatus,
  updatePaymentStatus
} from '../orders.js';
import { getSettings, updateSettings } from '../settings.js';
import { getProduct, listProducts } from '../store.js';
import { bad, notFound, posInt, slugify, str } from '../util.js';

export const adminRouter = express.Router();

adminRouter.use(requireAdmin);

/* ----------------------------------------------------------------- orders */

adminRouter.get('/orders', async (req, res) => {
  const status = str(req.query.status, 20);
  const paymentStatus = str(req.query.paymentStatus, 20);
  const q = str(req.query.q, 80);
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);

  const where = [];
  const params = [];

  if (status) {
    if (!ORDER_STATUSES.includes(status)) throw bad(`Unknown status "${status}".`);
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (paymentStatus) {
    if (!PAYMENT_STATUSES.includes(paymentStatus)) {
      throw bad(`Unknown payment status "${paymentStatus}".`);
    }
    params.push(paymentStatus);
    where.push(`payment_status = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    const i = params.length;
    where.push(
      `(id ILIKE $${i} OR customer_name ILIKE $${i} OR email ILIKE $${i} OR phone ILIKE $${i})`
    );
  }

  params.push(limit);

  const rows = await all(
    `SELECT * FROM orders
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );

  const orders = await Promise.all(rows.map(row => shapeOrder(row)));
  res.json({ ok: true, count: orders.length, orders });
});

adminRouter.get('/orders/:id', async (req, res) => {
  const row = await findOrder(req.params.id);
  if (!row) throw notFound('Order not found.');
  res.json({ ok: true, order: await shapeOrder(row) });
});

adminRouter.patch('/orders/:id', async (req, res) => {
  const row = await findOrder(req.params.id);
  if (!row) throw notFound('Order not found.');

  let order = await shapeOrder(row);
  if (req.body?.status !== undefined) {
    order = await updateOrderStatus(row.id, str(req.body.status, 20));
  }
  if (req.body?.paymentStatus !== undefined) {
    order = await updatePaymentStatus(row.id, str(req.body.paymentStatus, 20));
  }

  res.json({ ok: true, order });
});

/* --------------------------------------------------------------- products */

adminRouter.get('/products', async (_req, res) => {
  res.json({ ok: true, products: await listProducts({ includeInactive: true }) });
});

/** Accepts an array or a comma-separated string; returns a clean CSV string. */
const csv = (value, { max = 20, pattern = null, lower = false } = {}) => {
  const items = (Array.isArray(value) ? value : String(value ?? '').split(','))
    .map(v => String(v).trim())
    .map(v => (lower ? v.toLowerCase() : v))
    .filter(Boolean)
    .slice(0, max);
  if (pattern) {
    const badItem = items.find(v => !pattern.test(v));
    if (badItem) throw bad(`"${badItem}" is not allowed here.`);
  }
  return [...new Set(items)].join(',');
};

const IMAGE_URL =
  /^(\/media\/[a-f0-9]{24}|\.?\/assets\/[\w .()-]+\.(png|jpe?g|webp|gif)|https:\/\/[^\s,]+)$/i;
const TAG = /^[a-z0-9-]{1,30}$/;

const image = v => {
  const s = str(v, 300);
  if (s && !IMAGE_URL.test(s)) {
    throw bad('Image must be an uploaded image, a file in /assets, or an https:// link.');
  }
  return s;
};

/**
 * Every editable product field: API name -> [column, parser]. One table drives
 * create and update, so the two can never drift apart.
 */
const FIELDS = {
  name: ['name', v => str(v, 160)],
  slug: ['slug', v => slugify(str(v, 120))],
  category: ['category', v => str(v, 60)],
  price: ['price', v => posInt(v, { field: 'Price', min: 0 })],
  oldPrice: ['old_price', v => (v == null || v === '' ? null : posInt(v, { field: 'MRP', min: 0 }))],
  badge: ['badge', v => str(v, 40)],
  size: ['size', v => str(v, 40)],
  image: ['image', image],
  gallery: ['gallery', v => csv(v, { max: 8 }).split(',').filter(Boolean).map(image).join(',')],
  desc: ['description', v => str(v, 600)],
  ingredients: ['ingredients', v => str(v, 2000)],
  benefits: ['benefits', v => str(v, 2000)],
  usage: ['usage_text', v => str(v, 2000)],
  stock: ['stock', v => posInt(v, { field: 'Stock', min: 0 })],
  active: ['active', v => v === true || v === 'true' || v === 1],
  sortOrder: ['sort_order', v => posInt(v, { field: 'Sort order', min: 0 })],
  concern: ['concern', v => str(v, 40).toLowerCase()],
  tags: ['tags', v => csv(v, { max: 10, pattern: TAG, lower: true })]
};

// Older clients sent database column names; keep accepting them.
const ALIASES = {
  old_price: 'oldPrice',
  description: 'desc',
  usage_text: 'usage',
  sort_order: 'sortOrder'
};

function parseFields(body) {
  const out = {};
  for (const [key, raw] of Object.entries(body ?? {})) {
    const field = FIELDS[ALIASES[key] ?? key];
    if (!field) continue;
    out[field[0]] = field[1](raw);
  }
  return out;
}

adminRouter.post('/products', async (req, res) => {
  const fields = parseFields(req.body);
  if (!fields.name || !fields.category) throw bad('A product needs at least a name and a category.');
  if (fields.price == null) throw bad('A product needs a price.');

  fields.slug ||= slugify(`${fields.name}-${fields.size ?? ''}`);
  if (await one('SELECT 1 FROM products WHERE slug = $1', [fields.slug])) {
    throw bad(`Another product already uses the web address "${fields.slug}". Change the name or slug.`);
  }

  // Seeded ids are fixed, so a new product takes the next free id.
  const { next } = await one('SELECT COALESCE(MAX(id), 0) + 1 AS next FROM products');
  fields.id = next;
  fields.stock ??= 0;
  fields.active ??= true;
  fields.sort_order ??= 999;

  const columns = Object.keys(fields);
  await query(
    `INSERT INTO products (${columns.join(', ')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(fields)
  );

  res.status(201).json({ ok: true, product: await getProduct(next) });
});

adminRouter.patch('/products/:id', async (req, res) => {
  const id = posInt(req.params.id, { field: 'Product id' });
  if (!(await getProduct(id))) throw notFound('Product not found.');

  const fields = parseFields(req.body);
  if ('name' in fields && !fields.name) throw bad('The name cannot be empty.');
  if ('category' in fields && !fields.category) throw bad('The category cannot be empty.');
  if (fields.slug) {
    const clash = await one('SELECT id FROM products WHERE slug = $1 AND id <> $2', [fields.slug, id]);
    if (clash) throw bad(`Another product already uses the web address "${fields.slug}".`);
  } else {
    delete fields.slug;
  }

  const columns = Object.keys(fields);
  if (!columns.length) throw bad('Nothing to update. Send at least one editable field.');

  await query(
    `UPDATE products SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = now()
     WHERE id = $${columns.length + 1}`,
    [...Object.values(fields), id]
  );

  res.json({ ok: true, product: await getProduct(id) });
});

/**
 * Deletes a product for good. Past orders are unaffected: each order line keeps
 * its own copy of the name, size, image and price. Hide a product (active =
 * false) to take it off the shop without deleting it.
 */
adminRouter.delete('/products/:id', async (req, res) => {
  const id = posInt(req.params.id, { field: 'Product id' });
  if (!(await getProduct(id))) throw notFound('Product not found.');

  await query('DELETE FROM products WHERE id = $1', [id]);
  res.json({ ok: true, deleted: id });
});

/* ----------------------------------------------------------------- images */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const IMAGE_TYPES = {
  'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': b => b.subarray(0, 8).equals(PNG_SIGNATURE),
  'image/webp': b =>
    b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
};

/**
 * Upload a product photo: POST the raw image bytes with its Content-Type. The
 * admin panel shrinks photos in the browser first, so uploads stay small.
 */
adminRouter.post(
  '/images',
  express.raw({ type: Object.keys(IMAGE_TYPES), limit: '3mb' }),
  async (req, res) => {
    const mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const check = IMAGE_TYPES[mime];
    if (!check) throw bad('Upload a JPEG, PNG or WebP image.');
    if (!Buffer.isBuffer(req.body) || req.body.length < 16) throw bad('The image was empty.');
    if (!check(req.body)) throw bad('That file is not a valid image of the type it claims to be.');

    const id = crypto.randomBytes(12).toString('hex');
    await query('INSERT INTO images (id, mime, bytes, size) VALUES ($1, $2, $3, $4)', [
      id,
      mime,
      req.body,
      req.body.length
    ]);

    res.status(201).json({ ok: true, id, url: `/media/${id}`, size: req.body.length });
  }
);

adminRouter.get('/images', async (_req, res) => {
  const images = await all(
    `SELECT id, mime, size, created_at AS "createdAt" FROM images ORDER BY created_at DESC LIMIT 200`
  );
  res.json({ ok: true, images: images.map(i => ({ ...i, url: `/media/${i.id}` })) });
});

adminRouter.delete('/images/:id', async (req, res) => {
  const id = str(req.params.id, 40);
  const { rowCount } = await query('DELETE FROM images WHERE id = $1', [id]);
  if (!rowCount) throw notFound('Image not found.');
  res.json({ ok: true, deleted: id });
});

/* --------------------------------------------------------------- settings */

adminRouter.get('/settings', async (_req, res) => {
  res.json({ ok: true, settings: await getSettings() });
});

adminRouter.put('/settings', async (req, res) => {
  res.json({ ok: true, settings: await updateSettings(req.body) });
});

/* ------------------------------------------------- customers and messages */

adminRouter.get('/customers', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);

  const customers = await all(
    `SELECT u.id, u.name, u.email, u.phone,
            u.created_at AS "createdAt", u.last_login_at AS "lastLoginAt",
            COUNT(o.id)::int AS "orderCount",
            COALESCE(SUM(o.total) FILTER (WHERE o.status <> 'cancelled'), 0)::int AS "lifetimeValue"
     FROM users u
     LEFT JOIN orders o ON o.user_id = u.id
     GROUP BY u.id
     ORDER BY u.created_at DESC
     LIMIT $1`,
    [limit]
  );

  res.json({ ok: true, count: customers.length, customers });
});

adminRouter.get('/messages', async (req, res) => {
  const messages = await all('SELECT * FROM messages ORDER BY created_at DESC LIMIT $1', [
    Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
  ]);
  res.json({ ok: true, count: messages.length, messages });
});

adminRouter.patch('/messages/:id', async (req, res) => {
  const id = posInt(req.params.id, { field: 'Message id' });
  const handled = req.body?.handled !== false;

  const { rowCount } = await query('UPDATE messages SET handled = $1 WHERE id = $2', [handled, id]);
  if (!rowCount) throw notFound('Message not found.');

  res.json({ ok: true, id, handled });
});

adminRouter.get('/newsletter', async (_req, res) => {
  const subscribers = await all(
    'SELECT email, created_at AS "createdAt", active FROM newsletter ORDER BY created_at DESC'
  );
  res.json({ ok: true, count: subscribers.length, subscribers });
});

/* ------------------------------------------------------------------ stats */

adminRouter.get('/stats', async (_req, res) => {
  const [orders, revenue, customers, newsletter, messages, lowStock, topProducts] =
    await Promise.all([
      one(`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE status = 'pending')::int   AS pending,
               COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
               COUNT(*) FILTER (WHERE status = 'shipped')::int   AS shipped,
               COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
               COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
        FROM orders
      `),
      one(`
        SELECT COALESCE(SUM(total), 0)::int AS "paidTotal",
               COALESCE(SUM(total) FILTER (WHERE created_at >= now() - interval '30 days'), 0)::int
                 AS "last30Days"
        FROM orders WHERE payment_status = 'paid' AND status <> 'cancelled'
      `),
      one('SELECT COUNT(*)::int AS total FROM users'),
      one('SELECT COUNT(*)::int AS total FROM newsletter WHERE active = TRUE'),
      one(`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE handled = FALSE)::int AS open
        FROM messages
      `),
      all(`
        SELECT id, name, stock FROM products
        WHERE active = TRUE AND stock <= 5 ORDER BY stock, name
      `),
      all(`
        SELECT oi.product_id AS "productId", oi.name,
               SUM(oi.qty)::int AS "unitsSold",
               SUM(oi.line_total)::int AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.status <> 'cancelled'
        GROUP BY oi.product_id, oi.name
        ORDER BY "unitsSold" DESC
        LIMIT 10
      `)
    ]);

  res.json({
    ok: true,
    stats: { orders, revenue, customers, newsletter, messages, lowStock, topProducts }
  });
});
