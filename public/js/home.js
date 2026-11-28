import { $, $$, esc, img, initPage, loadProducts, loadSettings, productCard } from './core.js';

initPage();

const ICONS = ['i-shield', 'i-cash', 'i-return', 'i-chat', 'i-truck', 'i-leaf'];

function fillRow(el, products, limit = 8) {
  const section = el.closest('section');
  if (!products.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  el.innerHTML = products.slice(0, limit).map(productCard).join('');
}

async function render() {
  const [products, s] = await Promise.all([loadProducts(), loadSettings()]);

  // Hero image and search suggestions.
  if (s.heroImage) $('[data-hero-image]').src = img(s.heroImage);
  $('[data-search-chips]').innerHTML = (s.searchSuggestions || [])
    .map(term => `<a class="chip" href="/shop.html?q=${encodeURIComponent(term)}">${esc(term)}</a>`)
    .join('');

  // Tagged rows.
  $$('[data-row]').forEach(el => fillRow(el, products.filter(p => p.tags.includes(el.dataset.row))));

  // Category rows.
  $$('[data-category-row]').forEach(el => fillRow(el, products.filter(p => p.category === el.dataset.categoryRow)));

  // Shop by concern.
  const concerns = (s.concerns || []).filter(c => c.name);
  const concernBox = $('[data-concerns]');
  concernBox.closest('section').hidden = !concerns.length;
  concernBox.innerHTML = concerns
    .map(
      c => `<a class="concern" href="/shop.html?concern=${encodeURIComponent(c.match)}">
        <div class="concern-leaf"><img src="${esc(img(c.image))}" alt="" loading="lazy"></div>
        <strong>${esc(c.name)}</strong>
        <span>${esc(c.blurb)}</span>
      </a>`
    )
    .join('');

  // Offer band.
  $('[data-offer]').hidden = !s.offerEnabled;

  // Reviews: only genuine reviews entered by the shop.
  const reviews = (s.testimonials || []).filter(t => t.text && t.name);
  $('[data-reviews-section]').hidden = !reviews.length;
  $('[data-reviews]').innerHTML = reviews
    .map(
      t => `<figure class="review">
        <div class="stars" aria-label="${t.rating} out of 5 stars">${'★'.repeat(t.rating)}${'☆'.repeat(5 - t.rating)}</div>
        <blockquote>${esc(t.text)}</blockquote>
        <footer><strong>${esc(t.name)}</strong>${t.product ? ` · ${esc(t.product)}` : ''}</footer>
      </figure>`
    )
    .join('');

  // Trust badges.
  $('[data-trust]').innerHTML = (s.trustBadges || [])
    .filter(b => b.title)
    .map(
      (b, i) => `<div class="trust-item">
        <svg class="icon"><use href="#${ICONS[i % ICONS.length]}"/></svg>
        <div><strong>${esc(b.title)}</strong><span>${esc(b.text)}</span></div>
      </div>`
    )
    .join('');
}

render().catch(error => {
  console.error(error);
  $$('[data-row], [data-category-row]').forEach(el => {
    el.innerHTML = '<div class="empty"><h3>Products could not load</h3><p>Please refresh the page in a moment.</p></div>';
  });
});
