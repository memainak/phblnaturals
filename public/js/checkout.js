import { $, api, cartDetails, clearCart, esc, getCart, img, initPage, loadUser, money } from './core.js';

initPage();

const form = $('[data-form]');
const errorBox = $('[data-error]');
let config = null;

const showError = message => {
  errorBox.textContent = message;
  errorBox.hidden = !message;
  if (message) errorBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
};

function renderMethods() {
  const methods = [];
  if (config.payments.razorpay) {
    methods.push(['upi', 'UPI', 'Google Pay, PhonePe, Paytm or any UPI app']);
    methods.push(['card', 'Card or net banking', 'Debit card, credit card or net banking']);
  } else if (config.payments.upiDirect) {
    methods.push(['upi', 'UPI', 'Scan a QR or pay from Google Pay, PhonePe, Paytm or any UPI app']);
  }
  if (config.payments.cod) {
    methods.push(['cod', 'Cash on delivery', config.pricing.codFee ? `${money(config.pricing.codFee)} handling fee` : 'Pay when it arrives']);
  }
  if (!methods.length) {
    $('[data-methods]').innerHTML = '<p class="notice notice-error">Ordering is paused right now. Please contact us on WhatsApp.</p>';
    $('[data-submit]').disabled = true;
    return;
  }
  $('[data-methods]').innerHTML = methods
    .map(
      ([value, label, hint], i) => `<label class="radio-card">
        <input type="radio" name="payment" value="${value}" ${i === 0 ? 'checked' : ''}>
        <span><strong>${label}</strong><small>${hint}</small></span>
      </label>`
    )
    .join('');
}

const method = () => form.querySelector('input[name="payment"]:checked')?.value || 'cod';

async function renderSummary() {
  const { lines } = await cartDetails();
  if (!lines.length) {
    $('[data-checkout]').innerHTML = `<div class="empty" style="grid-column:1/-1"><h3>Your cart is empty</h3>
      <p>Add products before checking out.</p>
      <p style="margin-top:16px"><a class="btn btn-primary btn-sm" href="/shop.html">Browse products</a></p></div>`;
    return false;
  }

  $('[data-lines]').innerHTML = lines
    .map(
      ({ product: p, qty }) => `<div class="line" style="grid-template-columns:56px 1fr auto">
        <img src="${esc(img(p.image))}" alt="" style="width:56px;height:56px">
        <div><strong>${esc(p.name)}</strong><small>${esc(p.size)} · Qty ${qty}</small></div>
        <strong>${money(p.price * qty)}</strong>
      </div>`
    )
    .join('');

  try {
    const { quote } = await api('/api/products/quote', {
      method: 'POST',
      body: { items: getCart(), paymentMethod: method() }
    });
    $('[data-totals]').innerHTML = `
      <div class="row-between"><span>Subtotal</span><span>${money(quote.subtotal)}</span></div>
      <div class="row-between"><span>Delivery</span><span>${quote.shipping ? money(quote.shipping) : 'Free'}</span></div>
      ${quote.codFee ? `<div class="row-between"><span>Cash on delivery fee</span><span>${money(quote.codFee)}</span></div>` : ''}
      <div class="row-between summary-total"><span>Total</span><span>${money(quote.total)}</span></div>`;
    showError('');
    $('[data-submit]').textContent = method() === 'cod' ? `Place order · ${money(quote.total)}` : `Pay ${money(quote.total)}`;
  } catch (error) {
    showError(error.details?.length ? `${error.message} Please update your cart.` : error.message);
  }
  return true;
}

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('The payment window could not load. Check your connection and try again.'));
    document.head.appendChild(s);
  });
}

async function payOnline(order, phone) {
  await loadRazorpay();
  const rzp = await api('/api/payments/razorpay/order', { method: 'POST', body: { orderId: order.id } });

  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay({
      key: rzp.keyId,
      order_id: rzp.razorpayOrderId,
      amount: rzp.amount,
      currency: rzp.currency,
      name: "Dr. Trinath's PHBL Naturals",
      description: `Order ${order.id}`,
      prefill: rzp.prefill,
      theme: { color: '#1e7b3c' },
      handler: async response => {
        try {
          await api('/api/payments/razorpay/verify', { method: 'POST', body: response });
          resolve();
        } catch (error) {
          reject(error);
        }
      },
      modal: {
        ondismiss: () =>
          reject(new Error(`Payment was not completed. Your order ${order.id} is saved; you can pay from the order tracking page or choose cash on delivery.`))
      }
    });
    checkout.on('payment.failed', () => reject(new Error('The payment failed. No money was taken. Please try again.')));
    checkout.open();
  }).then(() => phone);
}

form.addEventListener('change', event => {
  if (event.target.name === 'payment') renderSummary();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  showError('');

  const data = Object.fromEntries(new FormData(form));
  const phone = String(data.phone || '').replace(/\D/g, '').slice(-10);
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }
  if (phone.length !== 10) return showError('Enter a valid 10-digit mobile number.');

  const button = $('[data-submit]');
  button.disabled = true;
  const label = button.textContent;
  button.textContent = 'Placing your order…';

  try {
    const { order, requiresPayment } = await api('/api/orders', {
      method: 'POST',
      body: {
        name: data.name,
        email: data.email,
        phone,
        address: `${data.address.trim()}, PIN ${data.pin}`,
        notes: data.notes,
        payment: data.payment,
        items: getCart()
      }
    });

    if (requiresPayment && config.payments.razorpay) {
      button.textContent = 'Waiting for payment…';
      try {
        await payOnline(order, phone);
      } catch (error) {
        clearCart();
        location.href = `/track.html?id=${encodeURIComponent(order.id)}&phone=${phone}&payment=failed&msg=${encodeURIComponent(error.message)}`;
        return;
      }
    }

    clearCart();
    const upi = requiresPayment && !config.payments.razorpay ? '&pay=upi' : '';
    location.href = `/track.html?id=${encodeURIComponent(order.id)}&phone=${phone}&placed=1${upi}`;
  } catch (error) {
    showError(error.message);
    button.disabled = false;
    button.textContent = label;
  }
});

(async () => {
  config = await api('/api/config');
  renderMethods();
  if (!(await renderSummary())) return;

  const user = await loadUser();
  if (user) {
    form.name.value ||= user.name || '';
    form.email.value ||= user.email || '';
    form.phone.value ||= user.phone || '';
  }
})().catch(error => showError(error.message));
