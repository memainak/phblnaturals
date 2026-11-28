import { $, api, initPage, loadSettings, loadUser } from './core.js';

initPage();

const form = $('[data-contact-form]');
const error = $('[data-error]');
const ok = $('[data-ok]');

loadSettings().then(s => {
  if (s.supportHours) $('[data-hours-row]').hidden = false;
});

loadUser().then(user => {
  if (!user) return;
  form.name.value ||= user.name || '';
  form.email.value ||= user.email || '';
  form.phone.value ||= user.phone || '';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  error.hidden = true;
  ok.hidden = true;
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    const result = await api('/api/contact', { method: 'POST', body: data });
    ok.textContent = result.message || 'Thank you. We will get back to you shortly.';
    ok.hidden = false;
    form.message.value = '';
  } catch (e) {
    error.textContent = e.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});
