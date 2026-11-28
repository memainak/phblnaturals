import { $, $$, api, esc, getCart, initPage, loadUser, money, resetUser } from './core.js';

initPage();

const showError = message => {
  $('[data-error]').textContent = message;
  $('[data-error]').hidden = !message;
};

$$('[data-tab]').forEach(tab =>
  tab.addEventListener('click', () => {
    $$('[data-tab]').forEach(t => t.setAttribute('aria-pressed', String(t === tab)));
    $('[data-login]').hidden = tab.dataset.tab !== 'login';
    $('[data-signup]').hidden = tab.dataset.tab !== 'signup';
    showError('');
  })
);

async function submit(form, path) {
  showError('');
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await api(path, { method: 'POST', body: { ...Object.fromEntries(new FormData(form)), cart: getCart() } });
    resetUser();
    await render();
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
}

$('[data-login]').addEventListener('submit', e => {
  e.preventDefault();
  submit(e.target, '/api/auth/login');
});
$('[data-signup]').addEventListener('submit', e => {
  e.preventDefault();
  submit(e.target, '/api/auth/signup');
});
$('[data-logout]').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  resetUser();
  render();
});

async function render() {
  const user = await loadUser();
  $('[data-guest]').hidden = Boolean(user);
  $('[data-member]').hidden = !user;
  if (!user) {
    $('[data-heading]').textContent = 'Sign in or create an account';
    return;
  }

  $('[data-heading]').textContent = `Hello, ${user.name.split(' ')[0]}`;
  $('[data-user-name]').textContent = user.name;
  $('[data-user-contact]').textContent = [user.email, user.phone].filter(Boolean).join(' · ');

  const { orders } = await api('/api/orders');
  $('[data-orders]').innerHTML = orders.length
    ? orders
        .map(
          o => `<div class="order-card">
            <div class="row-between"><strong>${esc(o.id)}</strong><span class="status-pill">${esc(o.status)}</span></div>
            <span class="card-size">${new Date(o.placedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
              · ${o.items.length} ${o.items.length === 1 ? 'item' : 'items'} · ${money(o.total)}</span>
            <span class="card-size">${o.items.map(i => esc(i.name)).join(', ')}</span>
          </div>`
        )
        .join('')
    : '<div class="empty"><h3>No orders yet</h3><p><a class="link" href="/shop.html">Start shopping</a></p></div>';
}

render().catch(error => showError(error.message));
