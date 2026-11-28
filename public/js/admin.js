/**
 * Admin panel.
 *
 * Sign-in is by email and password through Firebase Authentication; the
 * server turns the verified sign-in into an admin session token, sent in the
 * X-Admin-Session header. The ADMIN_KEY still works as a backup
 * (X-Admin-Key). Both live in sessionStorage, so closing the tab signs out.
 */
import { $, $$, esc, img, money, toast } from './core.js';
import {
  applyEmailVerification, checkPasswordReset, completePasswordReset, emailAction,
  friendlyError, sendPasswordReset, signInWithPassword
} from './admin-firebase.js';

const SESSION_STORE = 'phbl_admin_session';
const KEY_STORE = 'phbl_admin_key';
let adminSession = sessionStorage.getItem(SESSION_STORE) || '';
let adminKey = sessionStorage.getItem(KEY_STORE) || '';
let products = [];
let settings = {};

/* -------------------------------------------------------------------- api */

const authHeaders = () =>
  adminSession ? { 'X-Admin-Session': adminSession } : adminKey ? { 'X-Admin-Key': adminKey } : {};

async function admin(path, { method = 'GET', body, raw, contentType } = {}) {
  const headers = authHeaders();
  if (raw) headers['Content-Type'] = contentType;
  else if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`/api/admin${path}`, {
    method,
    headers,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined)
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty */
  }
  if (res.status === 401) {
    signOut();
    throw new Error(data.error || 'Your session ended. Please sign in again.');
  }
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const fmtDate = d => (d ? new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '–');

/* ------------------------------------------------------------- sign in/out */

const loginError = $('[data-login-error]');
const loginOk = $('[data-login-ok]');
const showLoginError = message => {
  loginError.textContent = message;
  loginError.hidden = !message;
  if (message) loginOk.hidden = true;
};
const showLoginOk = message => {
  loginOk.textContent = message;
  loginOk.hidden = !message;
  if (message) loginError.hidden = true;
};

function showStep(step) {
  $('[data-password-form]').hidden = step !== 'password';
  $('[data-login-form]').hidden = step !== 'key';
  $('[data-reset-form]').hidden = step !== 'reset';
  $('[data-toggle-key]').textContent =
    step === 'key' ? 'Sign in with email and password instead' : 'Sign in with the admin key instead';
  showLoginError('');
  showLoginOk('');
  setTimeout(() => $(step === 'key' ? '#adminKey' : '#adminEmail')?.focus(), 0);
}

function signOut() {
  if (adminSession) post('/api/admin-auth/logout', {}).catch(() => {});
  adminSession = '';
  adminKey = '';
  sessionStorage.removeItem(SESSION_STORE);
  sessionStorage.removeItem(KEY_STORE);
  $('[data-app]').hidden = true;
  $('[data-login-screen]').hidden = false;
  showStep('password');
}

$('[data-password-form]').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Signing in…';
  showLoginError('');
  try {
    const idToken = await signInWithPassword(form.email.value.trim(), form.password.value);
    const { token } = await post('/api/admin-auth/firebase', { idToken });
    adminSession = token;
    adminKey = '';
    sessionStorage.setItem(SESSION_STORE, token);
    form.password.value = '';
    start();
  } catch (error) {
    if (error.code === 'phbl/verify-email') showLoginOk(error.message);
    else showLoginError(friendlyError(error));
  } finally {
    button.disabled = false;
    button.textContent = 'Sign in';
  }
});

$('[data-forgot]').addEventListener('click', async () => {
  const email = $('#adminEmail').value.trim();
  if (!email) {
    showLoginError('Enter your admin email first, then click “Forgot password?”.');
    $('#adminEmail').focus();
    return;
  }
  try {
    await sendPasswordReset(email);
    showLoginOk(`If ${email} has an admin account, a password reset email is on its way. Check the spam folder too.`);
  } catch (error) {
    showLoginError(friendlyError(error));
  }
});

$('[data-toggle-key]').addEventListener('click', () =>
  showStep($('[data-login-form]').hidden ? 'key' : 'password')
);

$('[data-login-form]').addEventListener('submit', async event => {
  event.preventDefault();
  showLoginError('');
  adminSession = '';
  adminKey = event.target.key.value.trim();
  try {
    await admin('/stats');
    sessionStorage.setItem(KEY_STORE, adminKey);
    start();
  } catch {
    showLoginError('That admin key is not correct.');
    adminKey = '';
  }
});

let resetCode = '';

$('[data-reset-form]').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  if (form.password.value !== form.password2.value) {
    showLoginError('The two passwords do not match.');
    return;
  }
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await completePasswordReset(resetCode, form.password.value);
    const email = $('[data-reset-for]').dataset.email || '';
    form.reset();
    showStep('password');
    $('#adminEmail').value = email;
    showLoginOk('Password changed. Sign in with your new password.');
    $('#adminPassword').focus();
  } catch (error) {
    showLoginError(friendlyError(error));
  } finally {
    button.disabled = false;
  }
});

/** Handles a verification or password-reset link from a Firebase email. */
async function handleEmailAction({ mode, oobCode }) {
  history.replaceState(null, '', '/admin');
  if (mode === 'verifyEmail') {
    showStep('password');
    try {
      await applyEmailVerification(oobCode);
      showLoginOk('Email verified. Sign in with your email and password.');
    } catch (error) {
      showLoginError(friendlyError(error));
    }
    return;
  }
  // resetPassword
  try {
    const email = await checkPasswordReset(oobCode);
    resetCode = oobCode;
    showStep('reset');
    $('[data-reset-for]').textContent = `Choose a new password for ${email}.`;
    $('[data-reset-for]').dataset.email = email;
    setTimeout(() => $('#newPassword').focus(), 0);
  } catch (error) {
    showStep('password');
    showLoginError(friendlyError(error));
  }
}

$('[data-signout]').addEventListener('click', signOut);

/* ------------------------------------------------------------- navigation */

const loaders = {
  dashboard: loadDashboard,
  products: loadProducts,
  orders: loadOrders,
  customers: loadCustomers,
  messages: loadMessages,
  settings: loadSettingsForm
};

function show(view) {
  $$('[data-view]').forEach(b => (b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $$('[data-panel]').forEach(p => (p.hidden = p.dataset.panel !== view));
  location.hash = view;
  loaders[view]().catch(e => toast(e.message));
}

$$('[data-view]').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

async function start() {
  $('[data-login-screen]').hidden = true;
  $('[data-app]').hidden = false;
  settings = (await admin('/settings')).settings;
  const view = location.hash.slice(1);
  show(loaders[view] ? view : 'dashboard');
}

/* -------------------------------------------------------------- dashboard */

async function loadDashboard() {
  const { stats } = await admin('/stats');
  const cards = [
    ['Orders', stats.orders.total],
    ['Waiting to ship', (stats.orders.pending || 0) + (stats.orders.confirmed || 0)],
    ['Paid revenue', money(stats.revenue.paidTotal)],
    ['Last 30 days', money(stats.revenue.last30Days)],
    ['Customers', stats.customers.total],
    ['Open messages', stats.messages.open]
  ];
  $('[data-stats]').innerHTML = cards.map(([k, v]) => `<div class="stat"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('');

  $('[data-low-stock]').innerHTML = stats.lowStock.length
    ? `<div class="mini-list">${stats.lowStock.map(p => `<div><span>${esc(p.name)}</span><strong>${p.stock} left</strong></div>`).join('')}</div>`
    : '<p class="card-size">No products are low on stock.</p>';

  $('[data-top-products]').innerHTML = stats.topProducts.length
    ? `<div class="mini-list">${stats.topProducts.map(p => `<div><span>${esc(p.name)}</span><span>${p.unitsSold} sold · ${money(p.revenue)}</span></div>`).join('')}</div>`
    : '<p class="card-size">No sales yet.</p>';
}

/* --------------------------------------------------------------- products */

async function loadProducts() {
  products = (await admin('/products')).products;
  renderProducts();
}

function renderProducts() {
  const q = $('[data-product-search]').value.trim().toLowerCase();
  const rows = products.filter(p => !q || `${p.name} ${p.category}`.toLowerCase().includes(q));
  $('[data-product-rows]').innerHTML = rows.length
    ? rows
        .map(
          p => `<tr class="clickable" data-edit="${p.id}">
            <td><div class="prod-cell"><img src="${esc(img(p.image))}" alt=""><div><strong>${esc(p.name)}</strong><div class="card-size">${esc(p.size)}</div></div></div></td>
            <td>${esc(p.category)}</td>
            <td>${money(p.price)}${p.oldPrice ? ` <s class="card-size">${money(p.oldPrice)}</s>` : ''}</td>
            <td><input class="stock-input ${p.stock <= 5 ? 'low' : ''}" type="number" min="0" value="${p.stock}" data-stock="${p.id}" aria-label="Stock for ${esc(p.name)}"></td>
            <td><span class="status-pill ${p.active ? '' : 'pill-hidden'}">${p.active ? 'Visible' : 'Hidden'}</span></td>
            <td><button class="btn btn-ghost btn-sm" type="button" data-edit="${p.id}">Edit</button></td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="6">No products found.</td></tr>';
}

$('[data-product-search]').addEventListener('input', renderProducts);

// Quick stock edits straight from the table.
$('[data-product-rows]').addEventListener('click', e => {
  if (e.target.closest('[data-stock]')) return;
  const row = e.target.closest('[data-edit]');
  if (row) openEditor(products.find(p => p.id === Number(row.dataset.edit)));
});
$('[data-product-rows]').addEventListener('change', async e => {
  const input = e.target.closest('[data-stock]');
  if (!input) return;
  try {
    const { product } = await admin(`/products/${input.dataset.stock}`, { method: 'PATCH', body: { stock: Number(input.value) } });
    Object.assign(products.find(p => p.id === product.id), product);
    input.classList.toggle('low', product.stock <= 5);
    toast(`Stock for ${product.name} set to ${product.stock}`);
  } catch (error) {
    toast(error.message);
  }
});

/* ----------------------------------------------------------------- editor */

const editor = $('[data-editor]');
const ef = $('[data-editor-form]');
let editing = null;
let photos = [];

function renderPhotos() {
  $('[data-photos]').innerHTML = photos.length
    ? photos
        .map(
          (src, i) => `<div class="photo">
            <img src="${esc(img(src))}" alt="Photo ${i + 1}">
            <div class="photo-actions">
              <button type="button" data-photo-first="${i}" aria-label="Make main photo" title="Make main photo">★</button>
              <button type="button" data-photo-remove="${i}" aria-label="Remove photo" title="Remove photo">✕</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="card-size">No photos yet.</p>';
}

function openEditor(p = null) {
  editing = p;
  ef.reset();
  $('[data-editor-error]').hidden = true;
  $('[data-editor-title]').textContent = p ? `Edit ${p.name}` : 'Add product';
  $('[data-delete-product]').hidden = !p;

  $('[data-concern-select]').innerHTML =
    '<option value="">None</option>' +
    (settings.concerns || []).map(c => `<option value="${esc(c.match)}">${esc(c.name)}</option>`).join('');

  const v = p || { stock: 0, active: true, sortOrder: 999, tags: [] };
  for (const name of ['name', 'category', 'size', 'price', 'oldPrice', 'stock', 'badge', 'concern', 'sortOrder', 'desc', 'ingredients', 'benefits', 'usage']) {
    if (ef[name]) ef[name].value = v[name] ?? '';
  }
  ef.active.checked = v.active !== false;
  $$('input[name="tag"]', ef).forEach(c => (c.checked = (v.tags || []).includes(c.value)));

  photos = p ? [p.image, ...(p.gallery || [])].filter(Boolean) : [];
  renderPhotos();
  $('[data-upload-status]').textContent = '';
  editor.showModal();
}

$('[data-new-product]').addEventListener('click', () => openEditor());
$$('[data-editor-close]').forEach(b => b.addEventListener('click', () => editor.close()));

$('[data-photos]').addEventListener('click', e => {
  const first = e.target.closest('[data-photo-first]');
  const remove = e.target.closest('[data-photo-remove]');
  if (first) {
    const [moved] = photos.splice(Number(first.dataset.photoFirst), 1);
    photos.unshift(moved);
  }
  if (remove) photos.splice(Number(remove.dataset.photoRemove), 1);
  renderPhotos();
});

/** Shrinks a photo in the browser so uploads stay small and fast. */
async function shrink(file, max = 1400) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const type = 'image/webp';
  const blob = await new Promise(r => canvas.toBlob(r, type, 0.86));
  if (blob && blob.type === type) return blob;
  return new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.86));
}

$('[data-photo-input]').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  const status = $('[data-upload-status]');
  for (const [i, file] of files.entries()) {
    status.textContent = `Uploading ${i + 1} of ${files.length}…`;
    try {
      const blob = await shrink(file);
      const { url } = await admin('/images', { method: 'POST', raw: blob, contentType: blob.type });
      photos.push(url);
      renderPhotos();
    } catch (error) {
      status.textContent = `${file.name}: ${error.message}`;
      return;
    }
  }
  status.textContent = files.length ? 'Uploaded. Remember to save the product.' : '';
});

ef.addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('[data-editor-error]');
  err.hidden = true;

  const body = {
    name: ef.name.value,
    category: ef.category.value,
    size: ef.size.value,
    price: Number(ef.price.value),
    oldPrice: ef.oldPrice.value === '' ? null : Number(ef.oldPrice.value),
    stock: Number(ef.stock.value || 0),
    badge: ef.badge.value,
    concern: ef.concern.value,
    sortOrder: Number(ef.sortOrder.value || 999),
    desc: ef.desc.value,
    ingredients: ef.ingredients.value,
    benefits: ef.benefits.value,
    usage: ef.usage.value,
    active: ef.active.checked,
    tags: $$('input[name="tag"]:checked', ef).map(c => c.value),
    image: photos[0] || '',
    gallery: photos.slice(1)
  };

  try {
    if (editing) await admin(`/products/${editing.id}`, { method: 'PATCH', body });
    else await admin('/products', { method: 'POST', body });
    editor.close();
    toast(editing ? 'Product saved' : 'Product added');
    loadProducts();
  } catch (error) {
    err.textContent = error.message;
    err.hidden = false;
  }
});

$('[data-delete-product]').addEventListener('click', async () => {
  if (!editing) return;
  const sure = confirm(
    `Delete "${editing.name}" permanently?\n\nPast orders keep their details. To take it off the shop without deleting, untick "Visible on the shop" instead.`
  );
  if (!sure) return;
  try {
    await admin(`/products/${editing.id}`, { method: 'DELETE' });
    editor.close();
    toast('Product deleted');
    loadProducts();
  } catch (error) {
    $('[data-editor-error]').textContent = error.message;
    $('[data-editor-error]').hidden = false;
  }
});

/* ----------------------------------------------------------------- orders */

const STATUSES = ['pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
const PAY = ['unpaid', 'paid', 'failed', 'refunded'];
let orders = [];
let orderTimer;

async function loadOrders() {
  const q = $('[data-order-search]').value.trim();
  const status = $('[data-order-status]').value;
  const qs = new URLSearchParams({ limit: '200', ...(q && { q }), ...(status && { status }) });
  orders = (await admin(`/orders?${qs}`)).orders;
  $('[data-order-rows]').innerHTML = orders.length
    ? orders
        .map(
          o => `<tr class="clickable" data-order="${esc(o.id)}">
            <td><strong>${esc(o.id)}</strong><div class="card-size">${fmtDate(o.placedAt)}</div></td>
            <td>${esc(o.customer?.name)}<div class="card-size">${esc(o.customer?.phone)}</div></td>
            <td>${o.items.reduce((n, i) => n + i.qty, 0)}</td>
            <td>${money(o.total)}</td>
            <td>${o.paymentMethod === 'cod' ? 'COD' : o.paymentMethod === 'upi' ? 'UPI' : 'Online'} · ${esc(o.paymentStatus)}${o.upiRef && o.paymentStatus !== 'paid' ? ' · <strong>check UTR</strong>' : ''}</td>
            <td><span class="status-pill">${esc(o.status)}</span></td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="6">No orders found.</td></tr>';
}

$('[data-order-search]').addEventListener('input', () => {
  clearTimeout(orderTimer);
  orderTimer = setTimeout(() => loadOrders().catch(e => toast(e.message)), 300);
});
$('[data-order-status]').addEventListener('change', () => loadOrders().catch(e => toast(e.message)));

const orderDialog = $('[data-order-dialog]');

function renderOrder(o) {
  $('[data-order-detail]').innerHTML = `
    <header class="admin-head"><h2>Order ${esc(o.id)}</h2><button class="icon-btn" type="button" data-close-order aria-label="Close">✕</button></header>
    <div class="editor-grid" style="margin-top:16px">
      <div class="form">
        <div class="field"><span class="label">Customer</span>
          <p>${esc(o.customer.name)}<br>${esc(o.customer.phone)} · ${esc(o.customer.email)}<br>${esc(o.customer.address)}</p>
          ${o.notes ? `<p class="card-size">Note: ${esc(o.notes)}</p>` : ''}
        </div>
        <div class="field-row">
          <div class="field"><label for="o-status">Order status</label>
            <select id="o-status" data-set-status>${STATUSES.map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
          </div>
          <div class="field"><label for="o-pay">Payment</label>
            <select id="o-pay" data-set-pay>${PAY.map(s => `<option ${s === o.paymentStatus ? 'selected' : ''}>${s}</option>`).join('')}</select>
          </div>
        </div>
        <p class="card-size">Placed ${new Date(o.placedAt).toLocaleString('en-IN')} · ${o.paymentMethod === 'cod' ? 'Cash on delivery' : o.paymentMethod === 'upi' ? 'UPI' : 'Online payment'}</p>
        ${o.upiRef ? `<p class="notice notice-ok">UPI transaction ID from the customer: <strong>${esc(o.upiRef)}</strong>. Find it in your bank or UPI app, then set Payment to “paid”.</p>` : ''}
        <p class="card-size">Cancelling returns the items to stock automatically.</p>
      </div>
      <div class="summary-lines">
        ${o.items.map(i => `<div class="row-between"><span>${esc(i.name)} ${esc(i.size)} × ${i.qty}</span><span>${money(i.lineTotal)}</span></div>`).join('')}
        <div class="row-between"><span>Delivery</span><span>${money(o.shipping)}</span></div>
        ${o.codFee ? `<div class="row-between"><span>COD fee</span><span>${money(o.codFee)}</span></div>` : ''}
        <div class="row-between summary-total"><span>Total</span><span>${money(o.total)}</span></div>
      </div>
    </div>`;
}

$('[data-order-rows]').addEventListener('click', e => {
  const row = e.target.closest('[data-order]');
  if (!row) return;
  renderOrder(orders.find(o => o.id === row.dataset.order));
  orderDialog.showModal();
});

orderDialog.addEventListener('click', e => {
  if (e.target.closest('[data-close-order]')) orderDialog.close();
});
orderDialog.addEventListener('change', async e => {
  const id = $('[data-order-detail] h2').textContent.replace('Order ', '');
  const body = e.target.matches('[data-set-status]')
    ? { status: e.target.value }
    : e.target.matches('[data-set-pay]')
      ? { paymentStatus: e.target.value }
      : null;
  if (!body) return;
  if (body.status === 'cancelled' && !confirm('Cancel this order? Its items go back into stock.')) {
    renderOrder(orders.find(o => o.id === id));
    return;
  }
  try {
    const { order } = await admin(`/orders/${encodeURIComponent(id)}`, { method: 'PATCH', body });
    orders = orders.map(o => (o.id === order.id ? order : o));
    renderOrder(order);
    toast('Order updated');
    loadOrders();
  } catch (error) {
    toast(error.message);
    renderOrder(orders.find(o => o.id === id));
  }
});

/* -------------------------------------------------------------- customers */

async function loadCustomers() {
  const { customers } = await admin('/customers');
  $('[data-customer-rows]').innerHTML = customers.length
    ? customers
        .map(
          c => `<tr><td>${esc(c.name)}</td><td>${esc(c.email || '–')}</td><td>${esc(c.phone || '–')}</td>
            <td>${c.orderCount}</td><td>${money(c.lifetimeValue)}</td><td>${fmtDate(c.createdAt)}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="6">No customer accounts yet. Guests who check out without an account appear under Orders.</td></tr>';
}

/* --------------------------------------------------------------- messages */

async function loadMessages() {
  const [{ messages }, { subscribers }] = await Promise.all([admin('/messages'), admin('/newsletter')]);
  $('[data-messages]').innerHTML = messages.length
    ? `<div class="mini-list">${messages
        .map(
          m => `<div style="display:block">
            <strong>${esc(m.name)}</strong> <span class="card-size">${esc(m.email)} ${esc(m.phone || '')} · ${fmtDate(m.created_at)}</span>
            ${m.subject ? `<p><em>${esc(m.subject)}</em></p>` : ''}
            <p>${esc(m.message)}</p>
            ${m.handled ? '<span class="status-pill pill-hidden">Handled</span>' : `<button class="btn btn-ghost btn-sm" type="button" data-handled="${m.id}">Mark handled</button>`}
          </div>`
        )
        .join('')}</div>`
    : '<p class="card-size">No messages yet.</p>';
  $('[data-subscribers]').innerHTML = subscribers.length
    ? `<div class="mini-list">${subscribers.map(s => `<div><span>${esc(s.email)}</span><span class="card-size">${fmtDate(s.createdAt)}</span></div>`).join('')}</div>`
    : '<p class="card-size">No subscribers yet.</p>';
}

$('[data-messages]').addEventListener('click', async e => {
  const b = e.target.closest('[data-handled]');
  if (!b) return;
  await admin(`/messages/${b.dataset.handled}`, { method: 'PATCH', body: { handled: true } }).catch(err => toast(err.message));
  loadMessages();
});

/* --------------------------------------------------------------- settings */

const TEXT_GROUPS = [
  ['Header & hero', [
    ['announcement', 'Announcement bar'],
    ['heroEyebrow', 'Hero small heading'],
    ['heroTitle', 'Hero headline'],
    ['heroSubtitle', 'Hero text', 'textarea'],
    ['heroImage', 'Hero image', 'image'],
    ['searchSuggestions', 'Search suggestions (comma separated)', 'csv']
  ]],
  ['Offer banner', [
    ['offerEnabled', 'Show the offer banner', 'checkbox'],
    ['offerEyebrow', 'Small heading'],
    ['offerTitle', 'Headline'],
    ['offerText', 'Text']
  ]],
  ['Shipping & payment', [
    ['freeShippingOver', 'Free delivery on orders over (₹)', 'number'],
    ['shippingFlat', 'Delivery charge below that (₹)', 'number'],
    ['codEnabled', 'Offer cash on delivery', 'checkbox'],
    ['codFee', 'Cash on delivery fee (₹)', 'number'],
    ['upiId', 'Your UPI ID for direct UPI payments (e.g. shop@okaxis; empty hides UPI)'],
    ['upiName', 'Name shown in the customer\'s UPI app']
  ]],
  ['Contact & social', [
    ['whatsapp', 'WhatsApp number'],
    ['supportHours', 'Support hours'],
    ['email', 'Email'],
    ['phone', 'Phone'],
    ['address', 'Address', 'textarea'],
    ['grievanceOfficer', 'Grievance officer'],
    ['instagram', 'Instagram link'],
    ['facebook', 'Facebook link'],
    ['youtube', 'YouTube link']
  ]]
];

const REPEATERS = {
  concerns: { title: 'Shop by concern tiles', hint: 'The "code" links products to a tile: set the same code as a product’s concern.', fields: [['name', 'Name'], ['blurb', 'Short line'], ['match', 'Code'], ['image', 'Image', 'image']] },
  trustBadges: { title: 'Trust badges', hint: 'Keep every badge true for the shop.', fields: [['title', 'Title'], ['text', 'Text']] },
  testimonials: { title: 'Customer reviews', hint: 'Only add genuine reviews from real customers. The section stays hidden while this list is empty.', fields: [['name', 'Customer name'], ['product', 'Product'], ['text', 'Review'], ['rating', 'Stars (1-5)', 'number']] }
};

function field(key, label, type = 'text', value = settings[key]) {
  const id = `s-${key}-${Math.random().toString(36).slice(2, 7)}`;
  if (type === 'checkbox') return `<label class="check"><input type="checkbox" data-key="${key}" ${value ? 'checked' : ''}> ${label}</label>`;
  if (type === 'textarea') return `<div class="field"><label for="${id}">${label}</label><textarea id="${id}" data-key="${key}">${esc(value)}</textarea></div>`;
  if (type === 'image') {
    return `<div class="field"><label for="${id}">${label}</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="${id}" data-key="${key}" value="${esc(value)}" style="flex:1">
        <label class="btn btn-ghost btn-sm upload-btn" style="margin:0">Upload<input type="file" accept="image/*" hidden data-upload-for="${id}"></label>
      </div></div>`;
  }
  const v = type === 'csv' ? (value || []).join(', ') : value ?? '';
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" data-key="${key}" data-type="${type}" type="${type === 'number' ? 'number' : 'text'}" value="${esc(v)}"></div>`;
}

function repeaterRow(name, item = {}) {
  return `<div class="repeat-row" data-row-of="${name}">
    ${REPEATERS[name].fields.map(([k, l, t]) => field(k, l, t, item[k])).join('')}
    <button class="icon-btn" type="button" data-remove-row aria-label="Remove">✕</button>
  </div>`;
}

async function loadSettingsForm() {
  settings = (await admin('/settings')).settings;
  $('[data-settings-form]').innerHTML =
    TEXT_GROUPS.map(([title, fields]) => `<div class="panel"><h2>${title}</h2>${fields.map(f => field(...f)).join('')}</div>`).join('') +
    Object.entries(REPEATERS)
      .map(
        ([name, r]) => `<div class="panel" data-repeater="${name}">
          <h2>${r.title}</h2><p class="hint-block">${r.hint}</p>
          <div data-rows>${(settings[name] || []).map(item => repeaterRow(name, item)).join('')}</div>
          <button class="btn btn-ghost btn-sm" type="button" data-add-row="${name}" style="width:fit-content">Add</button>
        </div>`
      )
      .join('');
}

const sf = $('[data-settings-form]');

sf.addEventListener('click', e => {
  const add = e.target.closest('[data-add-row]');
  if (add) add.previousElementSibling.insertAdjacentHTML('beforeend', repeaterRow(add.dataset.addRow));
  const remove = e.target.closest('[data-remove-row]');
  if (remove) remove.closest('.repeat-row').remove();
});

sf.addEventListener('change', async e => {
  const input = e.target.closest('[data-upload-for]');
  if (!input || !input.files[0]) return;
  try {
    const blob = await shrink(input.files[0]);
    const { url } = await admin('/images', { method: 'POST', raw: blob, contentType: blob.type });
    document.getElementById(input.dataset.uploadFor).value = url;
    toast('Image uploaded. Save to apply.');
  } catch (error) {
    toast(error.message);
  }
});

function readValue(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'number') return Number(el.value || 0);
  if (el.dataset.type === 'csv') return el.value.split(',').map(s => s.trim()).filter(Boolean);
  return el.value;
}

sf.addEventListener('submit', async e => {
  e.preventDefault();
  const patch = {};
  $$('.panel:not([data-repeater]) [data-key]', sf).forEach(el => (patch[el.dataset.key] = readValue(el)));
  $$('[data-repeater]', sf).forEach(panel => {
    patch[panel.dataset.repeater] = $$('.repeat-row', panel).map(row =>
      Object.fromEntries($$('[data-key]', row).map(el => [el.dataset.key, readValue(el)]))
    );
  });
  try {
    settings = (await admin('/settings', { method: 'PUT', body: patch })).settings;
    toast('Settings saved. The shop updates within a few seconds.');
  } catch (error) {
    toast(error.message);
  }
});

/* ------------------------------------------------------------------ boot */

const action = emailAction();
if (action) handleEmailAction(action);
else if (adminSession || adminKey) start().catch(() => signOut());
else showStep('password');
