import { $, api, esc, img, initPage, money, params, whatsappLink, loadSettings } from './core.js';

initPage();

const STEPS = ['confirmed', 'packed', 'shipped', 'delivered'];
const form = $('[data-form]');

export function orderHtml(order) {
  const step = STEPS.indexOf(order.status);
  const progress =
    order.status === 'cancelled'
      ? '<p class="notice notice-error">This order was cancelled.</p>'
      : `<div class="chips">${STEPS.map(
          (s, i) => `<span class="chip" aria-pressed="${i <= step}">${i <= step ? '✓ ' : ''}${s[0].toUpperCase() + s.slice(1)}</span>`
        ).join('')}</div>`;

  return `<div class="panel">
    <div class="row-between" style="flex-wrap:wrap;gap:8px">
      <h2 style="margin:0">Order ${esc(order.id)}</h2>
      <span class="status-pill">${esc(order.status)}</span>
    </div>
    <p class="card-size">Placed ${new Date(order.placedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
      · Payment: ${esc(order.paymentMethod === 'cod' ? 'Cash on delivery' : order.paymentMethod === 'upi' ? 'UPI' : 'Online')} (${esc(order.paymentStatus)})</p>
    <div style="margin:16px 0">${progress}</div>
    <div class="summary-lines">
      ${order.items
        .map(
          i => `<div class="line" style="grid-template-columns:56px 1fr auto">
            <img src="${esc(img(i.image))}" alt="" style="width:56px;height:56px">
            <div><strong>${esc(i.name)}</strong><small>${esc(i.size)} · Qty ${i.qty}</small></div>
            <strong>${money(i.lineTotal)}</strong>
          </div>`
        )
        .join('')}
    </div>
    <div class="summary-lines" style="margin-top:16px">
      <div class="row-between"><span>Subtotal</span><span>${money(order.subtotal)}</span></div>
      <div class="row-between"><span>Delivery</span><span>${order.shipping ? money(order.shipping) : 'Free'}</span></div>
      ${order.codFee ? `<div class="row-between"><span>Cash on delivery fee</span><span>${money(order.codFee)}</span></div>` : ''}
      <div class="row-between summary-total"><span>Total</span><span>${money(order.total)}</span></div>
    </div>
    ${order.customer ? `<p class="card-size" style="margin-top:16px">Delivering to ${esc(order.customer.name)}, ${esc(order.customer.address)}</p>` : ''}
  </div>`;
}

/* -------------------------------------------------- pay by UPI directly */

function loadQr() {
  if (window.qrcode) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function showUpi(order, phone) {
  if (order.paymentMethod !== 'upi' || order.paymentStatus === 'paid' || order.status === 'cancelled') return;
  const { payments } = await api('/api/config');
  if (!payments.upiDirect) return;

  const link = `upi://pay?${new URLSearchParams({
    pa: payments.upiId, pn: payments.upiName || 'PHBL Naturals', am: order.total.toFixed(2), cu: 'INR', tn: `Order ${order.id}`
  })}`;
  const box = document.createElement('div');
  box.className = 'panel upi-pay';
  box.innerHTML = `
    <h2 style="margin:0 0 4px">Pay ${money(order.total)} by UPI</h2>
    <p class="card-size">Scan the QR with any UPI app, or tap the button on your phone. Then enter the transaction ID below so we can confirm your order.</p>
    <div class="upi-grid">
      <div class="upi-qr" data-qr aria-label="UPI QR code"></div>
      <div class="form">
        <a class="btn btn-primary btn-block" href="${esc(link)}">Open UPI app</a>
        <p class="card-size">UPI ID: <strong>${esc(payments.upiId)}</strong>
          <button class="link" type="button" data-copy-upi>Copy</button><br>
          Amount: <strong>${money(order.total)}</strong> · Note: ${esc(order.id)}</p>
        <form class="form" data-upi-form>
          <div class="field">
            <label for="upiRef">UPI transaction ID (UTR)</label>
            <input id="upiRef" name="ref" required inputmode="text" maxlength="30" placeholder="12-digit number" value="${esc(order.upiRef || '')}">
          </div>
          <button class="btn btn-ghost btn-block" type="submit">${order.upiRef ? 'Update transaction ID' : 'I have paid'}</button>
        </form>
        <p class="notice notice-ok" data-upi-ok ${order.upiRef ? '' : 'hidden'}>Thanks. We will confirm your payment shortly${order.upiRef ? ` (ref ${esc(order.upiRef)})` : ''}.</p>
        <p class="notice notice-error" data-upi-error hidden></p>
      </div>
    </div>`;
  $('[data-result]').prepend(box);

  loadQr().then(() => {
    const qr = window.qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    box.querySelector('[data-qr]').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  }).catch(() => box.querySelector('[data-qr]').remove());

  box.querySelector('[data-copy-upi]').addEventListener('click', e => {
    navigator.clipboard?.writeText(payments.upiId);
    e.target.textContent = 'Copied';
  });
  box.querySelector('[data-upi-form]').addEventListener('submit', async e => {
    e.preventDefault();
    const err = box.querySelector('[data-upi-error]');
    err.hidden = true;
    try {
      const { order: updated } = await api(`/api/orders/${encodeURIComponent(order.id)}/upi-ref`, {
        method: 'POST', body: { phone, ref: e.target.ref.value }
      });
      const ok = box.querySelector('[data-upi-ok]');
      ok.textContent = `Thanks. We will confirm your payment shortly (ref ${updated.upiRef}).`;
      ok.hidden = false;
    } catch (error) {
      err.textContent = error.message;
      err.hidden = false;
    }
  });
  if (params().get('pay') === 'upi') box.scrollIntoView({ block: 'start' });
}

async function lookup(id, phone) {
  $('[data-error]').hidden = true;
  $('[data-result]').innerHTML = '<p>Looking up your order…</p>';
  try {
    const { order } = await api(`/api/orders/lookup?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`);
    $('[data-result]').innerHTML = orderHtml(order);
    await showUpi(order, phone);
  } catch (error) {
    $('[data-result]').innerHTML = '';
    $('[data-error]').textContent = error.message;
    $('[data-error]').hidden = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  lookup(form.id.value.trim(), form.phone.value.replace(/\D/g, '').slice(-10));
});

const id = params().get('id');
const phone = params().get('phone');
if (id && phone) {
  form.id.value = id;
  form.phone.value = phone;

  if (params().get('placed')) {
    $('[data-heading]').textContent = 'Thank you for your order';
    $('[data-sub]').textContent = 'Keep your order number to track it here any time.';
    $('[data-placed]').textContent = params().get('pay') === 'upi'
      ? `Order ${id} is saved. Pay by UPI below to confirm it.`
      : `Order ${id} is confirmed. We will contact you on ${phone} about delivery.`;
    $('[data-placed]').hidden = false;
  } else if (params().get('payment') === 'failed') {
    loadSettings().then(s => {
      $('[data-error]').innerHTML = `${esc(params().get('msg') || 'Payment was not completed.')}
        <a class="link" href="${esc(whatsappLink(s.whatsapp, `Hi, my payment for order ${id} did not go through.`))}" target="_blank" rel="noopener">Get help on WhatsApp</a>`;
      $('[data-error]').hidden = false;
    });
  }
  lookup(id, phone);
}
