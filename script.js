(() => {
  const menu = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.main-nav');
  function setMenu(open) {
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    nav.classList.toggle('open', open);
  }
  menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
  nav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setMenu(false)));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') { setMenu(false); menu.focus(); }
  });
  const form = document.querySelector('#lead-form');
  const service = form.elements.service;
  document.querySelectorAll('[data-service]').forEach(link => link.addEventListener('click', () => {
    service.value = link.dataset.service;
  }));
  document.querySelector('#year').textContent = new Date().getFullYear();
  const date = new Date();
  form.elements.date.min = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');

  const status = document.querySelector('#form-result');
  const button = form.querySelector('[type="submit"]');
  const endpoint = window.GESTIA_CONFIG?.leadEndpoint?.trim();

  function showStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle('error', error);
  }

  if (!endpoint) {
    button.disabled = true;
    showStatus('Приём заявок сейчас недоступен.', true);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!endpoint || button.disabled) return;
    const lead = Object.fromEntries(new FormData(form));
    lead.name = lead.name.trim();
    lead.phone = lead.phone.trim();
    if (!lead.name) {
      showStatus('Укажите имя.', true);
      form.elements.name.focus();
      return;
    }
    if (lead.phone.replace(/\D/g, '').length < 10) {
      showStatus('Укажите телефон с кодом страны или города.', true);
      form.elements.phone.focus();
      return;
    }
    lead.consent = form.elements.consent.checked;
    button.disabled = true;
    button.textContent = 'Отправляем заявку…';
    showStatus('Отправляем заявку…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lead),
        signal: AbortSignal.timeout(15000)
      });
      if (response.status === 429) {
        showStatus('Слишком много попыток. Повторите через минуту.', true);
        return;
      }
      if (!response.ok || (await response.json()).ok !== true) throw new Error('No delivery confirmation');
      form.reset();
      showStatus('Заявка отправлена. Мы свяжемся с вами, чтобы уточнить детали.');
    } catch {
      showStatus('Не удалось подтвердить отправку. Проверьте связь и повторите попытку.', true);
    } finally {
      button.disabled = false;
      button.textContent = 'Отправить заявку';
    }
  });
})();
