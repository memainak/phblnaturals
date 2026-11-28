import express from 'express';
import { query } from '../db.js';
import { rateLimit, requireAuth } from '../middleware.js';
import {
  cancelOrder,
  createOrder,
  findOrder,
  listOrdersForUser,
  shapeOrder
} from '../orders.js';
import { HttpError, normalisePhone, notFound, str } from '../util.js';

export const ordersRouter = express.Router();

/** POST /api/orders — place an order. Works for guests and signed-in customers. */
ordersRouter.post('/', rateLimit(12, 60_000), async (req, res) => {
  const { order, requiresPayment } = await createOrder({ body: req.body, user: req.user });

  res.status(201).json({
    ok: true,
    order,
    requiresPayment,
    next: requiresPayment
      ? 'Create a Razorpay order at POST /api/payments/razorpay/order to collect payment.'
      : 'Cash on delivery order confirmed.'
  });
});

/**
 * POST /api/orders/:id/upi-ref { phone, ref }
 * After paying the shop's UPI ID directly, the customer sends the UPI
 * transaction reference (UTR). The admin checks it in the bank app and marks
 * the order paid. The phone on the order is the shared secret, as in lookup.
 */
ordersRouter.post('/:id/upi-ref', rateLimit(10, 60_000), async (req, res) => {
  const row = await findOrder(req.params.id);
  if (!row) throw notFound('No order was found with that id.');
  const isOwner = req.user && row.user_id === req.user.id;
  if (!isOwner && normalisePhone(req.body?.phone) !== row.phone) {
    throw new HttpError(403, 'The mobile number does not match this order.');
  }
  if (row.payment_method !== 'upi' || row.payment_status === 'paid' || row.status === 'cancelled') {
    throw new HttpError(409, 'This order does not need a UPI reference.');
  }
  const ref = String(req.body?.ref ?? '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{8,30}$/.test(ref)) {
    throw new HttpError(400, 'Enter the 12-digit UPI transaction ID (UTR) shown in your UPI app.');
  }
  await query('UPDATE orders SET upi_ref = $1, updated_at = now() WHERE id = $2', [ref, row.id]);
  res.json({ ok: true, order: await shapeOrder(await findOrder(row.id)) });
});

/** GET /api/orders — the signed-in customer's own order history. */
ordersRouter.get('/', requireAuth, async (req, res) => {
  res.json({ ok: true, orders: await listOrdersForUser(req.user.id) });
});

/**
 * GET /api/orders/lookup?id=PHBL-XXXX&phone=9876543210
 * Guest order tracking. The phone number on the order acts as the shared
 * secret, so an order id alone is not enough to read someone's address.
 */
ordersRouter.get('/lookup', rateLimit(30, 60_000), async (req, res) => {
  const id = str(req.query.id ?? req.query.orderId, 32);
  if (!id) throw new HttpError(400, 'Provide the order id you were given at checkout.');

  const row = await findOrder(id);
  if (!row) throw notFound('No order was found with that id.');

  const isOwner = req.user && row.user_id === req.user.id;

  if (!isOwner) {
    const phone = normalisePhone(req.query.phone);
    if (!phone || phone !== row.phone) {
      throw new HttpError(403, 'The mobile number does not match this order.');
    }
  }

  res.json({ ok: true, order: await shapeOrder(row) });
});

ordersRouter.get('/:id', requireAuth, async (req, res) => {
  const row = await findOrder(req.params.id);
  if (!row || row.user_id !== req.user.id) throw notFound('No order was found with that id.');
  res.json({ ok: true, order: await shapeOrder(row) });
});

/** A customer may cancel their own order until it ships. */
ordersRouter.post('/:id/cancel', requireAuth, rateLimit(10, 60_000), async (req, res) => {
  const row = await findOrder(req.params.id);
  if (!row || row.user_id !== req.user.id) throw notFound('No order was found with that id.');

  if (!['pending', 'confirmed', 'packed'].includes(row.status)) {
    throw new HttpError(
      409,
      `An order that is already ${row.status} cannot be cancelled here. Please contact us.`
    );
  }

  res.json({ ok: true, order: await cancelOrder(row.id) });
});
