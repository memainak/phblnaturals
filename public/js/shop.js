import { $, esc, initPage, loadProducts, loadSettings, params, productCard } from './core.js';

initPage();

const TAG_LABELS = { bestseller: 'Best sellers', new: 'New arrivals', combo: 'Combos & gifts' };
const SORTS = {
  featured: (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
  new: (a, b) => b.id - a.id,
  low: (a, b) => a.price - b.price,
  high: (a, b) => b.price - a.price,
  name: (a, b) => a.name.localeCompare(b.name)
};

const state = {
  category: params().get('category') || '',
  concern: params().get('concern') || '',
  tag: params().get('tag') || '',
  q: params().get('q') || '',
  sort: SORTS[params().get('sort')] ? params().get('sort') : 'featured'
};

let products = [];
let concernNames = {};

function chip(group, value, label) {
  const pressed = state[group] === value;
  return `<button class="chip" type="button" data-group="${group}" data-value="${esc(value)}" aria-pressed="${pressed}">${esc(label)}</button>`;
}

function renderFilters() {
  const categories = [...new Set(products.map(p => p.category))].sort();
  $('[data-filter="category"]').innerHTML =
    chip('category', '', 'All') + categories.map(c => chip('category', c, c)).join('');

  const concerns = [...new Set(products.map(p => p.concern).filter(Boolean))];
  $('[data-filter="concern"]').innerHTML =
    chip('concern', '', 'Any') + concerns.map(c => chip('concern', c, concernNames[c] || c)).join('');

  const tags = Object.keys(TAG_LABELS).filter(t => products.some(p => p.tags.includes(t)));
  $('[data-filter="tag"]').innerHTML = chip('tag', '', 'All') + tags.map(t => chip('tag', t, TAG_LABELS[t])).join('');
}

function render() {
  const q = state.q.trim().toLowerCase();
  const list = products
    .filter(p => !state.category || p.category === state.category)
    .filter(p => !state.concern || p.concern === state.concern)
    .filter(p => !state.tag || p.tags.includes(state.tag))
    .filter(p => !q || `${p.name} ${p.category} ${p.desc} ${p.concern}`.toLowerCase().includes(q))
    .sort(SORTS[state.sort]);

  const title = state.q
    ? `Results for “${state.q}”`
    : TAG_LABELS[state.tag] || concernNames[state.concern] || state.category || 'All products';
  $('[data-title]').textContent = title;
  $('[data-crumb]').textContent = title;
  document.title = `${title} | Dr. Trinath's PHBL Naturals`;

  $('[data-count]').textContent = `${list.length} ${list.length === 1 ? 'product' : 'products'}`;
  $('[data-grid]').innerHTML = list.length
    ? list.map(productCard).join('')
    : `<div class="empty" style="grid-column:1/-1"><h3>No products match</h3>
        <p>Try a different search or clear the filters.</p>
        <p style="margin-top:16px"><a class="btn btn-ghost btn-sm" href="/shop.html">Clear filters</a></p></div>`;

  renderFilters();

  const url = new URL(location.href);
  for (const key of ['category', 'concern', 'tag', 'q', 'sort']) {
    if (state[key] && !(key === 'sort' && state[key] === 'featured')) url.searchParams.set(key, state[key]);
    else url.searchParams.delete(key);
  }
  history.replaceState(null, '', url);
}

document.addEventListener('click', event => {
  const c = event.target.closest('[data-group]');
  if (!c) return;
  state[c.dataset.group] = c.dataset.value;
  render();
});

$('[data-sort]').value = state.sort;
$('[data-sort]').addEventListener('change', e => {
  state.sort = e.target.value;
  render();
});

const search = $('[data-search]');
search.q.value = state.q;
search.addEventListener('submit', e => {
  e.preventDefault();
  state.q = search.q.value;
  render();
});
search.q.addEventListener('input', () => {
  state.q = search.q.value;
  render();
});

Promise.all([loadProducts(), loadSettings()])
  .then(([list, s]) => {
    products = list;
    concernNames = Object.fromEntries((s.concerns || []).map(c => [c.match, c.name]));
    render();
  })
  .catch(() => {
    $('[data-count]').textContent = '';
    $('[data-grid]').innerHTML = '<div class="empty"><h3>Products could not load</h3><p>Please refresh in a moment.</p></div>';
  });
