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

  const list = document.querySelector('#plans-list');
  const status = document.querySelector('#form-result');
  const storageKey = 'gestia.cleaning-plans.v1';
  const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' });
  function readPlans() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      return Array.isArray(saved) ? saved.filter(plan => plan && typeof plan.id === 'string' &&
        typeof plan.service === 'string' && typeof plan.slot === 'string' && typeof plan.area === 'string' &&
        typeof plan.date === 'string' && Number.isFinite(Date.parse(plan.date))) : [];
    } catch { return []; }
  }
  function savePlans(plans) {
    try { localStorage.setItem(storageKey, JSON.stringify(plans)); return true; }
    catch { status.textContent = 'Не удалось сохранить план. Разрешите браузеру хранить данные сайта и попробуйте снова.'; return false; }
  }
  function render() {
    const plans = readPlans();
    list.closest('section').hidden = plans.length === 0;
    list.replaceChildren(...plans.map(plan => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = plan.service;
      const details = document.createElement('span');
      details.textContent = plan.area + ' м² · ' + dateFormat.format(new Date(plan.date + 'T12:00')) + ' · ' + plan.slot;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Удалить';
      remove.setAttribute('aria-label', 'Удалить план: ' + plan.service);
      remove.addEventListener('click', () => {
        if (!savePlans(readPlans().filter(item => item.id !== plan.id))) return;
        render();
        status.textContent = 'План удалён.';
        form.querySelector('button').focus({ preventScroll: true });
      });
      row.append(title, details, remove);
      return row;
    }));
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    const { service, date, slot, area } = Object.fromEntries(new FormData(form));
    const plans = readPlans();
    if (plans.some(item => item.service === service && item.date === date && item.slot === slot && item.area === area)) {
      status.textContent = 'Такой план уже сохранён.'; return;
    }
    const id = crypto.randomUUID();
    if (!savePlans([{ id, service, date, slot, area }, ...plans].slice(0, 20))) return;
    status.textContent = 'План сохранён. Вы найдёте его ниже.';
    render();
  });
  window.addEventListener('storage', event => { if (event.key === storageKey) render(); });
  render();
})();
