/**
 * Shared storefront code: API calls, the cart, the cart drawer, site settings
 * and product cards. Every page imports this module.
 *
 * The cart lives in localStorage (product id + quantity only). Prices are never
 * trusted from the browser: the server re-prices everything at checkout.
 */

/* ------------------------------------------------------------------ utils */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = value =>
  String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const money = n => `₹${Number(n || 0).toLocaleString('en-IN')}`;

/** Product images are stored as "./assets/x.png", "/media/id" or https URLs. */
export const img = src => (src ? String(src).replace(/^\.\//, '/') : '/assets/phbl-logo.jpg');

export const productUrl = p => `/product.html?slug=${encodeURIComponent(p.slug)}`;

export const params = () => new URLSearchParams(location.search);

/* -------------------------------------------------------------------- api */

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* not JSON */
  }
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.details = data.details;
    throw error;
  }
  return data;
}

/* ---------------------------------------------------------------- caches */

let productsPromise = null;
/** All active products, fetched once per page. The catalogue is small. */
export function loadProducts() {
  productsPromise ??= api('/api/products?limit=200').then(d => d.products);
  return productsPromise;
}

let settingsPromise = null;
export function loadSettings() {
  settingsPromise ??= api('/api/settings')
    .then(d => d.settings)
    .catch(() => ({}));
  return settingsPromise;
}

let userPromise = null;
export function loadUser() {
  userPromise ??= api('/api/auth/me')
    .then(d => d.user)
    .catch(() => null);
  return userPromise;
}
export const resetUser = () => {
  userPromise = null;
};

/* ------------------------------------------------------------------ toast */

let toastTimer;
export function toast(message) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ------------------------------------------------------------------- cart */

const CART_KEY = 'phbl_cart_v2';

export function getCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(raw)
      ? raw.filter(l => Number.isInteger(l.productId) && l.qty > 0).map(l => ({ productId: l.productId, qty: Math.min(l.qty, 99) }))
      : [];
  } catch {
    return [];
  }
}

function saveCart(lines) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    /* storage blocked: the cart lasts for this page only */
  }
  syncServerCart(lines);
  renderCart();
}

/** Signed-in customers also keep their cart on the server, across devices. */
let syncTimer;
function syncServerCart(lines) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    if (!(await loadUser())) return;
    api('/api/cart', { method: 'PUT', body: { items: lines } }).catch(() => {});
  }, 400);
}

export function addToCart(productId, qty = 1, { open = true } = {}) {
  const lines = getCart();
  const line = lines.find(l => l.productId === productId);
  if (line) line.qty = Math.min(line.qty + qty, 99);
  else lines.push({ productId, qty: Math.min(qty, 99) });
  saveCart(lines);
  if (open) openCart();
  else toast('Added to cart');
}

export function setQty(productId, qty) {
  const lines = getCart()
    .map(l => (l.productId === productId ? { ...l, qty: Math.min(qty, 99) } : l))
    .filter(l => l.qty > 0);
  saveCart(lines);
}

export function clearCart() {
  saveCart([]);
}

/** Cart lines joined with live product data; unavailable items are dropped. */
export async function cartDetails() {
  const products = await loadProducts();
  const byId = new Map(products.map(p => [p.id, p]));
  const lines = getCart()
    .map(l => ({ ...l, product: byId.get(l.productId) }))
    .filter(l => l.product);
  const subtotal = lines.reduce((n, l) => n + l.product.price * l.qty, 0);
  return { lines, subtotal, count: lines.reduce((n, l) => n + l.qty, 0) };
}

export function openCart() {
  document.body.classList.add('drawer-open');
  $('.drawer')?.setAttribute('aria-hidden', 'false');
  $('.drawer [data-cart-close]')?.focus();
}

export function closeCart() {
  document.body.classList.remove('drawer-open');
  $('.drawer')?.setAttribute('aria-hidden', 'true');
}

export function qtyControl(id, qty, label) {
  return `<div class="qty" data-qty-for="${id}">
    <button type="button" data-qty-step="-1" aria-label="Decrease ${esc(label)}">−</button>
    <input type="number" min="1" max="99" value="${qty}" aria-label="Quantity of ${esc(label)}" data-qty-input>
    <button type="button" data-qty-step="1" aria-label="Increase ${esc(label)}">+</button>
  </div>`;
}

export async function renderCart() {
  const { lines, subtotal, count } = await cartDetails();
  const settings = await loadSettings();

  $$('[data-cart-count]').forEach(el => {
    el.textContent = count;
    el.hidden = count === 0;
  });

  const box = $('[data-cart-items]');
  if (!box) return;
  const foot = $('[data-cart-foot]');

  if (!lines.length) {
    box.innerHTML = `<div class="empty"><h3>Your cart is empty</h3><p>Add a product to get started.</p>
      <p style="margin-top:16px"><a class="btn btn-primary btn-sm" href="/shop.html">Browse products</a></p></div>`;
    foot.hidden = true;
    return;
  }

  foot.hidden = false;
  box.innerHTML = lines
    .map(
      ({ product: p, qty }) => `<div class="line">
        <img src="${esc(img(p.image))}" alt="">
        <div>
          <strong>${esc(p.name)}</strong>
          <small>${esc(p.size)} · ${money(p.price)}</small>
          ${qtyControl(p.id, qty, p.name)}
        </div>
        <div style="text-align:right">
          <strong>${money(p.price * qty)}</strong>
          <button class="line-remove" type="button" data-remove="${p.id}">Remove</button>
        </div>
      </div>`
    )
    .join('');

  $('[data-cart-subtotal]').textContent = money(subtotal);

  const threshold = Number(settings.freeShippingOver) || 0;
  const meter = $('[data-ship-meter]');
  if (meter && threshold > 0) {
    const left = threshold - subtotal;
    const pct = Math.min(100, Math.round((subtotal / threshold) * 100));
    meter.innerHTML = `${left > 0 ? `Add ${money(left)} more for free delivery` : 'You have free delivery'}
      <div class="bar"><i style="width:${pct}%"></i></div>`;
  } else if (meter) {
    meter.innerHTML = '';
  }
}

/** One delegated handler for quantity controls anywhere on the page. */
export function bindQtyControls(root, onChange) {
  root.addEventListener('click', event => {
    const step = event.target.closest('[data-qty-step]');
    if (!step) return;
    const wrap = step.closest('[data-qty-for]');
    const input = wrap.querySelector('[data-qty-input]');
    const next = Math.max(0, Math.min(99, (Number(input.value) || 0) + Number(step.dataset.qtyStep)));
    input.value = Math.max(1, next);
    onChange(Number(wrap.dataset.qtyFor), next);
  });
  root.addEventListener('change', event => {
    const input = event.target.closest('[data-qty-input]');
    if (!input) return;
    const wrap = input.closest('[data-qty-for]');
    const next = Math.max(1, Math.min(99, Math.round(Number(input.value) || 1)));
    input.value = next;
    onChange(Number(wrap.dataset.qtyFor), next);
  });
}

/* ---------------------------------------------------------- product card */

export function productCard(p) {
  const off = p.oldPrice && p.oldPrice > p.price ? Math.round(((p.oldPrice - p.price) / p.oldPrice) * 100) : 0;
  const badge = !p.inStock
    ? '<span class="badge badge-out">Out of stock</span>'
    : p.badge
      ? `<span class="badge">${esc(p.badge)}</span>`
      : '';
  return `<article class="card">
    ${badge}
    <a class="card-media" href="${productUrl(p)}" tabindex="-1" aria-hidden="true">
      <img src="${esc(img(p.image))}" alt="" loading="lazy" width="300" height="300">
    </a>
    <div class="card-body">
      <span class="card-cat">${esc(p.category)}</span>
      <h3 class="card-title"><a href="${productUrl(p)}">${esc(p.name)}</a></h3>
      <span class="card-size">${esc(p.size)}</span>
      <div class="price">
        <strong>${money(p.price)}</strong>
        ${off ? `<s>${money(p.oldPrice)}</s><span class="off">${off}% off</span>` : ''}
      </div>
    </div>
    <div class="card-actions">
      <button class="btn btn-ghost btn-sm btn-block" type="button" data-add="${p.id}" ${p.inStock ? '' : 'disabled'}>
        ${p.inStock ? 'Add to cart' : 'Sold out'}
      </button>
    </div>
  </article>`;
}

/* ------------------------------------------------------------ site chrome */

export const whatsappLink = (number, text = 'Hi PHBL Naturals, I have a question.') => {
  const digits = String(number || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : '#';
};

async function applySettings() {
  const s = await loadSettings();
  $$('[data-setting]').forEach(el => {
    const value = s[el.dataset.setting];
    if (typeof value !== 'string') return;
    if (value) {
      el.textContent = value;
      el.hidden = false;
    } else if (el.hasAttribute('hidden') || el.dataset.setting === 'supportHours') {
      // Optional details stay hidden until the shop fills them in.
      el.hidden = true;
    }
  });
  $$('[data-setting-href]').forEach(el => {
    const key = el.dataset.settingHref;
    const value = s[key];
    if (!value) return;
    if (key === 'email') el.href = `mailto:${value}`;
    else if (key === 'phone') el.href = `tel:${value.replace(/[^\d+]/g, '')}`;
    else {
      el.href = value;
      el.hidden = false;
    }
  });
  $$('[data-money]').forEach(el => {
    const value = s[el.dataset.money];
    if (value !== '' && value != null && Number.isFinite(Number(value))) el.textContent = money(value);
  });
  $$('[data-whatsapp-link]').forEach(el => {
    el.href = whatsappLink(s.whatsapp);
  });
}

function bindChrome() {
  const menuBtn = $('[data-menu-toggle]');
  menuBtn?.addEventListener('click', () => {
    const open = $('#mobileNav').classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });

  const searchBtn = $('[data-search-toggle]');
  searchBtn?.addEventListener('click', () => {
    const open = $('#headerSearch').classList.toggle('open');
    searchBtn.setAttribute('aria-expanded', String(open));
    if (open) $('#headerQuery').focus();
  });

  // Mark the current nav link.
  const here = location.pathname + location.search;
  $$('.main-nav a').forEach(a => {
    const target = new URL(a.href);
    if (target.pathname + target.search === here || (a.getAttribute('href') === '/shop.html' && here === '/shop.html')) {
      a.setAttribute('aria-current', 'page');
    }
  });

  document.addEventListener('click', event => {
    if (event.target.closest('[data-cart-open]')) openCart();
    if (event.target.closest('[data-cart-close]')) closeCart();
    const add = event.target.closest('[data-add]');
    if (add) addToCart(Number(add.dataset.add));
    const remove = event.target.closest('[data-remove]');
    if (remove) setQty(Number(remove.dataset.remove), 0);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeCart();
  });

  const items = $('[data-cart-items]');
  if (items) bindQtyControls(items, (id, qty) => setQty(id, qty));
}

/** Call once per page. */
/* -------------------------------------------------------------- language */

/**
 * The top-bar language menu translates the page with Google Translate. The
 * choice is kept in the "googtrans" cookie, which Google's script reads on
 * every page, so it carries across the whole site.
 */
const LANGS = ['en', 'bn', 'hi', 'or'];

function currentLang() {
  const m = document.cookie.match(/(?:^|; )googtrans=\/en\/([a-z-]+)/);
  return m && LANGS.includes(m[1]) ? m[1] : 'en';
}

function setLangCookie(lang) {
  const host = location.hostname;
  const domains = ['', host, host.split('.').slice(-2).join('.')];
  for (const d of new Set(domains)) {
    const dom = d ? `; domain=.${d.replace(/^\./, '')}` : '';
    document.cookie = lang === 'en'
      ? `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${dom}`
      : `googtrans=/en/${lang}; path=/${dom}`;
  }
}

function initLanguage() {
  const select = $('[data-lang]');
  if (!select) return;
  const lang = currentLang();
  select.value = lang;
  select.addEventListener('change', () => {
    setLangCookie(select.value);
    location.reload();
  });
  if (lang === 'en') return;
  window.googleTranslateInit = () =>
    new window.google.translate.TranslateElement({ pageLanguage: 'en', includedLanguages: LANGS.join(','), autoDisplay: false }, 'google_translate_element');
  const s = document.createElement('script');
  s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateInit';
  s.async = true;
  document.head.appendChild(s);
}

export function initPage() {
  initLanguage();
  bindChrome();
  applySettings();
  renderCart().catch(() => {});
}
