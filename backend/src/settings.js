/**
 * Site settings: the content and shop rules editable from the admin panel.
 *
 * Stored as one JSON document under the key "site". Anything not saved yet
 * falls back to DEFAULTS, so a fresh database serves a complete site. Values
 * are cached briefly because every page view and every price quote reads them.
 */
import { config } from './config.js';
import { one, query } from './db.js';
import { bad } from './util.js';

export const DEFAULTS = Object.freeze({
  // Header and hero
  announcement: 'Free delivery on orders over ₹999 · Cash on delivery available',
  heroEyebrow: 'Natural skin, hair & body care',
  heroTitle: 'Everyday care, rooted in nature',
  heroSubtitle:
    'Skin, hair and body care from Dr. Trinath’s PHBL Naturals, made with botanical ingredients for daily use.',
  heroImage: './assets/Natural_Skincare_Collection.png',
  searchSuggestions: ['Face wash', 'Aloe vera', 'Hair oil', 'Shampoo', 'Body oil', 'Charcoal'],

  // Offer band (hidden when offerEnabled is false)
  offerEnabled: true,
  offerEyebrow: 'Shop more, save more',
  offerTitle: 'Free delivery on orders over ₹999',
  offerText: 'Applied automatically at checkout. No code needed.',

  // Shop by concern tiles. `match` is compared with each product's concern.
  concerns: [
    { name: 'Oil & acne control', blurb: 'Clear, balanced skin', match: 'oil-control', image: './assets/Charcoal_Face.png' },
    { name: 'Glow & hydration', blurb: 'Soft, radiant skin', match: 'glow', image: './assets/ALOVERA_JAIL.png' },
    { name: 'Hair fall & strength', blurb: 'Stronger roots', match: 'hair-strength', image: './assets/Arnica_Rosemary_Shampoo.png' },
    { name: 'Scalp & dandruff', blurb: 'A calmer scalp', match: 'scalp', image: './assets/Botanical_Arnica_Hair.png' },
    { name: 'Dry skin & body', blurb: 'Deep nourishment', match: 'dry-skin', image: './assets/Puro_Olive_Body_Oil.png' },
    { name: 'Daily freshness', blurb: 'Clean and refreshed', match: 'freshness', image: './assets/Lemon_Ginger_Herbal.png' }
  ],

  // Reviews carousel: hidden while empty. Add only genuine customer reviews.
  testimonials: [],

  // Trust badges: keep each one true for the shop.
  trustBadges: [
    { title: 'Secure checkout', text: 'UPI, cards and net banking via Razorpay' },
    { title: 'Cash on delivery', text: 'Pay when your order arrives' },
    { title: '2-day returns', text: 'For damaged or wrong items' },
    { title: 'Real support', text: 'Talk to us on WhatsApp' }
  ],

  // Shop rules
  // Matches the free-delivery promise in the banner text above.
  freeShippingOver: 999,
  shippingFlat: config.pricing.shippingFlat,
  codFee: config.pricing.codFee,
  codEnabled: true,
  // Direct UPI (used while Razorpay is not connected). Empty upiId hides it.
  upiId: '',
  upiName: "Dr. Trinath's PHBL Naturals",

  // Contact
  whatsapp: '+91 89810 15679',
  supportHours: '',
  email: 'phblnaturals@gmail.com',
  phone: '+91 89810 15679',
  address: 'Saratpally, Midnapore, Paschim Medinipur',
  grievanceOfficer: 'Mr. Indrajit Dhar, National Sales Manager',
  instagram: '',
  facebook: '',
  youtube: ''
});

const SETTINGS_KEY = 'site';
const CACHE_MS = 15_000;
let cache = null;

/* ------------------------------------------------------------- validation */

const text = max => v => {
  if (v == null) return '';
  if (typeof v !== 'string') throw bad('Expected text.');
  return v.trim().slice(0, max);
};

const money = v => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000) throw bad('Amounts must be whole rupees from 0 to 100000.');
  return n;
};

const bool = v => v === true || v === 'true' || v === 1 || v === '1';

const list = (max, item) => v => {
  if (!Array.isArray(v)) throw bad('Expected a list.');
  return v.slice(0, max).map(item);
};

const url = v => {
  const s = text(500)(v);
  if (s && !/^(https?:\/\/|\.\/|\/)/.test(s)) throw bad('Links must start with https://, / or ./');
  return s;
};

const FIELDS = {
  announcement: text(200),
  heroEyebrow: text(80),
  heroTitle: text(120),
  heroSubtitle: text(300),
  heroImage: url,
  searchSuggestions: list(12, text(40)),
  offerEnabled: bool,
  offerEyebrow: text(80),
  offerTitle: text(120),
  offerText: text(240),
  concerns: list(12, c => ({
    name: text(60)(c?.name),
    blurb: text(80)(c?.blurb),
    match: text(40)(c?.match).toLowerCase(),
    image: url(c?.image)
  })),
  testimonials: list(30, t => ({
    name: text(60)(t?.name),
    product: text(80)(t?.product),
    text: text(400)(t?.text),
    rating: Math.min(5, Math.max(1, Number(t?.rating) || 5))
  })),
  trustBadges: list(6, b => ({ title: text(40)(b?.title), text: text(100)(b?.text) })),
  freeShippingOver: money,
  shippingFlat: money,
  codFee: money,
  codEnabled: bool,
  upiId: v => { const s = text(60)(v); if (s && !/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(s)) throw bad('Enter a UPI ID like shopname@okaxis.'); return s; },
  upiName: text(60),
  whatsapp: text(30),
  supportHours: text(80),
  email: text(120),
  phone: text(30),
  address: text(240),
  grievanceOfficer: text(120),
  instagram: url,
  facebook: url,
  youtube: url
};

/* -------------------------------------------------------------------- api */

export async function getSettings() {
  if (cache && cache.expires > Date.now()) return cache.value;

  const row = await one('SELECT value FROM settings WHERE key = $1', [SETTINGS_KEY]);
  const value = { ...DEFAULTS, ...(row?.value ?? {}) };
  cache = { value, expires: Date.now() + CACHE_MS };
  return value;
}

/** Validates a partial update, merges it into the stored document, saves it. */
export async function updateSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw bad('Send an object of settings to change.');
  }

  const clean = {};
  for (const [key, raw] of Object.entries(patch)) {
    const parse = FIELDS[key];
    if (!parse) continue;
    try {
      clean[key] = parse(raw);
    } catch (error) {
      throw bad(`${key}: ${error.message}`);
    }
  }
  if (!Object.keys(clean).length) throw bad('Nothing to update.');

  const row = await one('SELECT value FROM settings WHERE key = $1', [SETTINGS_KEY]);
  const next = { ...(row?.value ?? {}), ...clean };

  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(next)]
  );

  cache = null;
  return getSettings();
}

/** Shipping and COD rules, from settings. Used by priceBasket. */
export async function pricingRules() {
  const s = await getSettings();
  return {
    freeShippingOver: s.freeShippingOver,
    shippingFlat: s.shippingFlat,
    codFee: s.codFee,
    codEnabled: s.codEnabled,
    upiId: s.upiId
  };
}

/** Marker flags (not user-editable), e.g. whether the demo catalogue was seeded. */
export async function getFlag(name) {
  const row = await one('SELECT value FROM settings WHERE key = $1', [`flag:${name}`]);
  return row ? row.value : null;
}

export async function setFlag(name, value) {
  await query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [`flag:${name}`, JSON.stringify(value)]
  );
}
