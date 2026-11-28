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
      · Payment: ${esc(order.paymentMethod === 'cod' ? 'Cash on delivery' : 'Online')} (${esc(order.paymentStatus)})</p>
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

async function lookup(id, phone) {
  $('[data-error]').hidden = true;
  $('[data-result]').innerHTML = '<p>Looking up your order…</p>';
  try {
    const { order } = await api(`/api/orders/lookup?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`);
    $('[data-result]').innerHTML = orderHtml(order);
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
    $('[data-placed]').textContent = `Order ${id} is confirmed. We will contact you on ${phone} about delivery.`;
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
