import {
  $, $$, addToCart, bindQtyControls, esc, img, initPage, loadProducts, loadSettings, money, params, productCard, qtyControl
} from './core.js';

initPage();

async function render() {
  const [products, s] = await Promise.all([loadProducts(), loadSettings()]);
  const slug = params().get('slug');
  const id = Number(params().get('id'));
  const p = products.find(x => x.slug === slug) || products.find(x => x.id === id);
  const box = $('[data-product]');

  if (!p) {
    box.innerHTML = `<div class="empty" style="margin:64px 0"><h3>This product is not available</h3>
      <p>It may have been removed or renamed.</p>
      <p style="margin-top:16px"><a class="btn btn-primary btn-sm" href="/shop.html">Browse all products</a></p></div>`;
    return;
  }

  document.title = `${p.name} | Dr. Trinath's PHBL Naturals`;
  $('meta[name="description"]').content = p.desc || `${p.name} from PHBL Naturals.`;
  $('[data-crumb]').textContent = p.name;

  const images = [p.image, ...p.gallery].filter(Boolean);
  const off = p.oldPrice && p.oldPrice > p.price ? Math.round(((p.oldPrice - p.price) / p.oldPrice) * 100) : 0;
  const stockNote = !p.inStock
    ? '<p class="stock-note low">Out of stock</p>'
    : p.stock <= 5
      ? `<p class="stock-note low">Only ${p.stock} left</p>`
      : '<p class="stock-note ok">In stock, ready to ship</p>';
  const details = [
    ['Description', p.desc],
    ['Key ingredients', p.ingredients],
    ['Benefits', p.benefits],
    ['How to use', p.usage]
  ].filter(([, text]) => text);

  box.innerHTML = `<div class="pdp">
    <div class="pdp-media">
      <div class="pdp-main"><img data-main src="${esc(img(images[0]))}" alt="${esc(p.name)}" width="600" height="600"></div>
      ${images.length > 1
        ? `<div class="thumbs">${images
            .map((src, i) => `<button type="button" data-thumb="${esc(img(src))}" aria-pressed="${i === 0}" aria-label="Image ${i + 1}"><img src="${esc(img(src))}" alt=""></button>`)
            .join('')}</div>`
        : ''}
    </div>
    <div class="pdp-info">
      <p class="card-cat">${esc(p.category)}${p.size ? ` · ${esc(p.size)}` : ''}</p>
      <h1>${esc(p.name)}</h1>
      <div class="price">
        <strong>${money(p.price)}</strong>
        ${off ? `<s>${money(p.oldPrice)}</s><span class="off">${off}% off</span>` : ''}
      </div>
      <p class="card-size">Inclusive of all taxes</p>
      ${p.desc ? `<p class="lead">${esc(p.desc)}</p>` : ''}
      ${stockNote}
      <div class="buy-row">
        ${qtyControl(p.id, 1, p.name)}
        <button class="btn btn-ghost" type="button" data-add-qty ${p.inStock ? '' : 'disabled'}>Add to cart</button>
        <button class="btn btn-primary" type="button" data-buy ${p.inStock ? '' : 'disabled'}>Buy now</button>
      </div>
      <div class="pdp-perks">
        <div><svg class="icon"><use href="#i-truck"/></svg> Delivered in 5–7 days · free on orders over ${money(s.freeShippingOver)}</div>
        ${s.codEnabled ? '<div><svg class="icon"><use href="#i-cash"/></svg> Cash on delivery available</div>' : ''}
        <div><svg class="icon"><use href="#i-return"/></svg> Report damaged or wrong items within 2 days</div>
      </div>
      <div style="margin-top:24px">
        ${details.map(([title, text], i) => `<details class="acc" ${i === 0 ? 'open' : ''}><summary>${title}</summary><p>${esc(text)}</p></details>`).join('')}
      </div>
    </div>
  </div>`;

  let qty = 1;
  bindQtyControls(box, (_id, next) => {
    qty = Math.max(1, Math.min(next, p.stock || 1));
    $('[data-qty-input]', box).value = qty;
  });
  $('[data-add-qty]', box).addEventListener('click', () => addToCart(p.id, qty));
  $('[data-buy]', box).addEventListener('click', () => {
    addToCart(p.id, qty, { open: false });
    location.href = '/checkout.html';
  });
  box.addEventListener('click', event => {
    const t = event.target.closest('[data-thumb]');
    if (!t) return;
    $('[data-main]', box).src = t.dataset.thumb;
    $$('[data-thumb]', box).forEach(b => b.setAttribute('aria-pressed', String(b === t)));
  });

  const related = products.filter(x => x.id !== p.id && x.category === p.category).slice(0, 8);
  if (related.length) {
    $('[data-related-section]').hidden = false;
    $('[data-related]').innerHTML = related.map(productCard).join('');
  }
}

render().catch(() => {
  $('[data-product]').innerHTML = '<div class="empty" style="margin:64px 0"><h3>This product could not load</h3><p>Please refresh in a moment.</p></div>';
});
