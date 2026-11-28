import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config, razorpayEnabled, usingManagedPostgres } from './config.js';
import { cleanupExpiredSessions, dbKind, initDb, one } from './db.js';
import {
  attachUser,
  cors,
  errorHandler,
  notFoundHandler,
  parseCookies,
  securityHeaders
} from './middleware.js';
import { adminRouter } from './routes/admin.js';
import { adminAuthRouter } from './routes/adminAuth.js';
import { authRouter } from './routes/auth.js';
import { cartRouter } from './routes/cart.js';
import { contentRouter } from './routes/content.js';
import { ordersRouter } from './routes/orders.js';
import { paymentsRouter, razorpayWebhook } from './routes/payments.js';
import { productsRouter } from './routes/products.js';
import { seedProducts } from './seed.js';
import { getSettings } from './settings.js';

/**
 * One-time startup: connect, apply the schema, seed the catalogue. On a
 * serverless host this runs once per cold start, so it is memoised. A failure
 * is not memoised: the next request tries again, so a brief database outage
 * does not leave the instance broken until it is recycled.
 */
let ready = null;

export function bootstrap() {
  ready ??= (async () => {
    await initDb();
    await seedProducts();
    await cleanupExpiredSessions();
    return dbKind();
  })().catch(error => {
    ready = null;
    throw error;
  });
  return ready;
}

export function createApp({ serveFrontend = true } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeaders);
  app.use(cors);

  // Every database-backed request waits for the schema to exist.
  const needsDb = async (_req, _res, next) => {
    try {
      await bootstrap();
      next();
    } catch (error) {
      next(error);
    }
  };

  // The webhook must see the exact bytes Razorpay signed, so it is mounted
  // with a raw body parser ahead of express.json().
  app.post(
    '/api/payments/razorpay/webhook',
    express.raw({ type: '*/*', limit: '256kb' }),
    needsDb,
    razorpayWebhook
  );

  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false, limit: '128kb' }));
  app.use(parseCookies);

  /* --------------------------------------------------------------- media */

  // Product photos uploaded from the admin panel. The id is random and an
  // upload is never changed in place, so browsers and the CDN may cache it
  // for a year.
  app.get('/media/:id', needsDb, async (req, res, next) => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return next();
    const row = await one('SELECT mime, bytes FROM images WHERE id = $1', [req.params.id]);
    if (!row) return res.status(404).type('text').send('Image not found');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.type(row.mime).send(Buffer.from(row.bytes));
  });

  /* ----------------------------------------------------------------- api */

  app.use('/api', needsDb, attachUser);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'phbl-naturals-backend',
      env: config.env,
      database: dbKind(),
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString()
    });
  });

  // Public site content and shop rules, for every page of the storefront.
  app.get('/api/settings', async (_req, res) => {
    res.json({ ok: true, settings: await getSettings() });
  });

  app.get('/api/config', async (req, res) => {
    const s = await getSettings();
    res.json({
      ok: true,
      currency: 'INR',
      pricing: {
        freeShippingOver: s.freeShippingOver,
        shippingFlat: s.shippingFlat,
        codFee: s.codFee
      },
      payments: {
        cod: s.codEnabled,
        upiDirect: !razorpayEnabled && Boolean(s.upiId),
        upiId: !razorpayEnabled ? s.upiId || null : null,
        upiName: s.upiName,
        razorpay: razorpayEnabled,
        razorpayKeyId: razorpayEnabled ? config.razorpay.keyId : null
      },
      auth: { passwordLogin: true, google: false, otp: false },
      user: req.user ?? null
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/cart', cartRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api', contentRouter); // /api/newsletter, /api/contact
  app.use('/api/admin-auth', adminAuthRouter);
  app.use('/api/admin', adminRouter);

  app.use(notFoundHandler);

  /* ------------------------------------------------------------ frontend */

  // Locally (and in the tests) the built site in dist/ is served from here.
  // On Vercel the CDN serves it and this function only answers /api and /media.
  const indexPath = path.join(config.frontendDir, 'index.html');

  if (serveFrontend && fs.existsSync(indexPath)) {
    app.get('/admin', (_req, res) => res.sendFile(path.join(config.frontendDir, 'admin.html')));
    app.use(express.static(config.frontendDir, { extensions: ['html'], maxAge: '5m' }));
    app.use((req, res) => {
      const notFound = path.join(config.frontendDir, '404.html');
      if (fs.existsSync(notFound)) return res.status(404).sendFile(notFound);
      return res.status(404).type('text').send('Not found');
    });
  } else if (serveFrontend) {
    app.get('/', (_req, res) => {
      res.type('html').send(
        `<h1>PHBL Naturals API</h1>
         <p>The site has not been built. Run <code>npm run build</code> in the project root,
         or set <code>FRONTEND_DIR</code>.</p>
         <p><a href="/api/health">/api/health</a> · <a href="/api/products">/api/products</a></p>`
      );
    });
  }

  app.use(errorHandler);
  return app;
}

export { usingManagedPostgres };
