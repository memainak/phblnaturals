/**
 * Builds the site into dist/:
 *
 *   1. copies public/ (pages, css, js, assets)
 *   2. expands the shared partials in every page:
 *        <!-- @head -->   <!-- @header -->   <!-- @footer -->
 *   3. renders the privacy, refund and terms pages from site/content/
 *
 *   node scripts/build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const SITE = path.join(ROOT, 'site');
const OUT = path.join(ROOT, 'dist');

const fail = message => {
  console.error(`[build] ${message}`);
  process.exit(1);
};

const read = file => fs.readFileSync(file, 'utf8');

const partials = {
  head: read(path.join(SITE, 'partials', 'head.html')).trimEnd(),
  header: read(path.join(SITE, 'partials', 'header.html')).trimEnd(),
  footer: read(path.join(SITE, 'partials', 'footer.html')).trimEnd()
};

const year = String(new Date().getFullYear());

function expand(html, file) {
  const out = html.replace(/<!--\s*@(\w+)\s*-->/g, (match, name) => {
    if (!(name in partials)) fail(`${file}: unknown partial ${match}`);
    return partials[name];
  });
  return out.replaceAll('{{year}}', year);
}

/* --------------------------------------------------------------- 1 and 2 */

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(PUBLIC, OUT, { recursive: true, filter: src => !path.basename(src).startsWith('.') });

let pages = 0;
for (const entry of fs.readdirSync(OUT, { recursive: true })) {
  if (!entry.endsWith('.html')) continue;
  const file = path.join(OUT, entry);
  fs.writeFileSync(file, expand(read(file), entry));
  pages += 1;
}

/* --------------------------------------------------------------------- 3 */

const business = JSON.parse(read(path.join(SITE, 'business.json')));
const escapeHtml = v =>
  String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const brand = business.brandName;
const days = Number(business.returnWindowDays) || 2;

// Built from business.json; the page script then refreshes each value from
// the live site settings, so contact changes made in the admin panel show
// without a rebuild.
function contactBlock() {
  const rows = [];
  if (business.legalName) rows.push(`<li><strong>${escapeHtml(business.legalName)}</strong></li>`);
  if (business.email) {
    const e = escapeHtml(business.email);
    rows.push(`<li>Email: <a href="mailto:${e}" data-setting="email" data-setting-href="email">${e}</a></li>`);
  }
  if (business.phone) rows.push(`<li>Phone: <span data-setting="phone">${escapeHtml(business.phone)}</span></li>`);
  if (business.address) rows.push(`<li>Address: <span data-setting="address">${escapeHtml(business.address)}</span></li>`);
  if (business.grievanceOfficer) {
    rows.push(`<li>Grievance Officer: <span data-setting="grievanceOfficer">${escapeHtml(business.grievanceOfficer)}</span></li>`);
  }
  return rows.length
    ? `      <ul>\n        ${rows.join('\n        ')}\n      </ul>`
    : '      <p>Please use the contact details in the footer of this website.</p>';
}

const tokens = {
  brand: escapeHtml(brand),
  legal: escapeHtml(business.legalName || brand),
  days: String(days),
  hours: String(days * 24),
  region: escapeHtml(business.dataRegion || 'our hosting region'),
  updated: escapeHtml(business.lastUpdated),
  contact: contactBlock()
};

const fill = (template, extra = {}) =>
  template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
    const value = { ...tokens, ...extra }[key];
    if (value === undefined) fail(`unknown placeholder ${match} in a policy page`);
    return value;
  });

const shell = read(path.join(SITE, 'policy.html'));
const POLICIES = [
  ['privacy-policy.html', 'privacy.html', 'Privacy Policy', `How ${brand} collects, uses and protects your personal information.`],
  ['refund-policy.html', 'refund.html', 'Refund Policy', `${brand} refund and return policy: tell us within ${days} days of delivery.`],
  ['terms-and-conditions.html', 'terms.html', 'Terms & Conditions', `The terms that apply when you shop with ${brand}.`],
  ['shipping-policy.html', 'shipping.html', 'Shipping Policy', `Where ${brand} delivers, delivery charges and what to expect.`]
];

for (const [file, content, title, description] of POLICIES) {
  const body = fill(read(path.join(SITE, 'content', content)));
  const page = fill(shell.replace('{{year}}', '{{yearToken}}'), {
    title: escapeHtml(title),
    description: escapeHtml(description),
    body,
    yearToken: year
  });
  fs.writeFileSync(path.join(OUT, file), expand(page, file));
}

for (const [field, label] of [['email', 'contact email'], ['phone', 'phone'], ['address', 'address'], ['grievanceOfficer', 'grievance officer']]) {
  if (!business[field]) console.warn(`[build] warning: site/business.json is missing the ${label}.`);
}

const leftovers = fs.readdirSync(OUT, { recursive: true })
  .filter(f => f.endsWith('.html'))
  .filter(f => /<!--\s*@\w+\s*-->|\{\{\w+\}\}/.test(read(path.join(OUT, f))));
if (leftovers.length) fail(`unexpanded markers in: ${leftovers.join(', ')}`);

console.log(`[build] dist/ ready: ${pages} pages + ${POLICIES.length} policy pages`);
