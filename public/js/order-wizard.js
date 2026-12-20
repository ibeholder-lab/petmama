(() => {
  if (window.__orderWizardReady) return;
  window.__orderWizardReady = true;
  const form = document.querySelector('#order-form');
  const calculator = document.querySelector('.order-calculator');
  if (!form || !calculator) return;
  document.body.classList.add('order-wizard');
  const header = document.querySelector('.site-header');
  const headerTotal = document.createElement('span');
  headerTotal.className = 'wizard-header-total';
  headerTotal.setAttribute('aria-live', 'polite');
  header?.append(headerTotal);
  const money = new Intl.NumberFormat('ru-RU');
  window.addEventListener('petmama:order-calculated', event => {
    const total = Number(event.detail?.client_total);
    const discount = Number(event.detail?.discount_amount || 0);
    headerTotal.textContent = Number.isFinite(total) ? money.format(total) + " ₽ · " + document.querySelector("[data-days]")?.textContent + " дн." + (discount ? " · найдена скидка " + event.detail.discount_percent + "%" : "") : "";
  });
  const sections = [...form.querySelectorAll('fieldset')];
  const contactSection = sections.at(-1);
  contactSection.insertAdjacentHTML('beforeend', `<label class="order-legal-consent"><input type="checkbox" name="legalConsent" value="accepted" required><span>Нажимая на кнопку, вы соглашаетесь с <a href="/client_agreement" target="_blank" rel="noopener">офертой</a>, <a href="/confidentiality" target="_blank" rel="noopener">политикой конфиденциальности</a> и <a href="/nanny_nda" target="_blank" rel="noopener">политикой неразглашения данных</a>.</span></label>`);
  const orderSections = sections.slice(0, -1);
  const names = ['Когда приходить', 'Куда приходить', 'О ком заботимся', 'Как знакомимся', 'Дополнительные задачи'];
  const previewStep = orderSections.length;
  const contactsStep = previewStep + 1;
  const totalSteps = contactsStep + 1;
  let step = 0;
  let moving = false;
  const heading = document.createElement('div');
  heading.className = 'order-wizard-heading';
  heading.innerHTML = '<p class="order-wizard-count"></p><h1 class="order-wizard-title"></h1>';
  calculator.before(heading);
  // This stays on the first screen as an optional action: it must not affect
  // wizard navigation or the seven-step count.
  const firstStepExtras = document.createElement('div');
  firstStepExtras.className = 'order-first-step-extras';
  firstStepExtras.innerHTML = `<section class="order-repeat-client-card" aria-labelledby="repeat-client-title">
    <div class="order-card-icon" aria-hidden="true">⌁</div>
    <div class="order-card-copy"><h2 id="repeat-client-title">Уже заказывали у нас?</h2><p>Войдите, чтобы быстрее оформить заказ, использовать свои адреса и контакты, а также получать скидку постоянного клиента.</p></div>
    <button class="order-login-toggle" type="button" aria-expanded="false" aria-controls="order-login-form">Войти по e-mail</button>
    <div class="order-login-inline" id="order-login-form" hidden><label>Почта<input type="email" placeholder="name@example.com" autocomplete="email"></label><button class="calm-button" type="button">Получить ссылку</button><p class="order-login-status" aria-live="polite"></p></div>
  </section><section class="order-rate-card" aria-labelledby="order-rate-title">
    <div class="order-card-icon order-rate-icon" aria-hidden="true">₽</div>
    <div class="order-card-copy"><h2 id="order-rate-title">Текущая стоимость</h2><p>Один визит — <b data-visit-rate>—</b> в день.</p><small>Точная сумма будет рассчитана на следующем этапе с учётом всех параметров и дополнительных задач.</small></div>
    <div class="order-rate-value"><strong data-visit-rate>—</strong><span>за визит в день</span></div>
  </section>`;
  orderSections[0].after(firstStepExtras);
  const firstStepLayout = document.createElement('div');
  firstStepLayout.className = 'order-first-step-layout';
  orderSections[0].before(firstStepLayout);
  firstStepLayout.append(orderSections[0], firstStepExtras);



  const repeatClientEntry = firstStepExtras.querySelector('.order-repeat-client-card');
  const loginForm = firstStepExtras.querySelector('.order-login-inline');
  const loginToggle = firstStepExtras.querySelector('.order-login-toggle');
  loginToggle.addEventListener('click', () => {
    const opening = loginForm.hidden;
    loginForm.hidden = !opening;
    loginToggle.setAttribute('aria-expanded', String(opening));
    if (opening) loginForm.querySelector('input').focus();
  });
  const loginEmail = repeatClientEntry.querySelector('input');
  loginForm.querySelector('.calm-button').addEventListener('click', async () => {
    if (!loginEmail.reportValidity()) return;
    const status = repeatClientEntry.querySelector('.order-login-status');
    try {
      const response = await fetch('/api/auth/magic-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: loginEmail.value.trim(), returnTo: '/order' }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Не удалось отправить ссылку.');
      status.textContent = data.message || 'Проверьте почту: отправили ссылку для входа.';
    } catch (error) {
      status.textContent = error.message || 'Не удалось отправить ссылку.';
    }
  });
  window.addEventListener('petmama:order-calculated', event => {
    const rate = Number(event.detail?.visit_rate);
    const text = Number.isFinite(rate) ? `${money.format(rate)} ₽` : '—';
    firstStepExtras.querySelectorAll('[data-visit-rate]').forEach(node => { node.textContent = text; });
  });
  const summary = calculator.querySelector('.order-summary');
  const panel = document.createElement('nav');
  panel.className = 'order-wizard-nav';
  panel.setAttribute('aria-label', 'Навигация по форме заказа');
  panel.innerHTML = '<button class="order-wizard-back" type="button">Назад</button><button class="calm-button order-wizard-next" type="button">Далее</button>';
  document.body.append(panel);
  const back = panel.querySelector('.order-wizard-back');
  const next = panel.querySelector('.order-wizard-next');
  const legalConsent = form.elements.legalConsent;
  const updateConsentState = () => {
    if (step === contactsStep) next.disabled = !legalConsent.checked;
  };
  legalConsent.addEventListener('change', updateConsentState);
  const activeFields = () => {
    const section = step < previewStep ? orderSections[step] : step === contactsStep ? contactSection : null;
    return section ? [...section.querySelectorAll('input,select,textarea')].filter(field => field.type !== 'hidden' && !field.disabled) : [];
  };
  const focus = field => {
    field.reportValidity();
    field.focus({ preventScroll: true });
    field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  function calculationDetails() {
    const result = window.orderCalculation?.result?.();
    const price = result?.price;
    const card = summary?.querySelector('.summary-card');
    if (!result || !price || !card) return;
    let details = card.querySelector('.wizard-summary-details');
    if (!details) {
      details = document.createElement('div');
      details.className = 'wizard-summary-details';
      card.querySelector('[data-breakdown]')?.before(details);
    }
    const discount = Number(price.discount_amount || 0);
    details.textContent = `Даты: ${form.elements.startDate.value} — ${form.elements.endDate.value}. Дней: ${result.normalized.days}. Визитов: ${result.normalized.visits}.${discount ? ` Скидка клиента ${price.discount_percent}%: −${money.format(discount)} ₽.` : ''} Итого к оплате: ${money.format(price.client_total)} ₽.`;
  }
  function render(scroll = false) {
    const preview = step === previewStep;
    const contacts = step === contactsStep;
    sections.forEach(section => { section.hidden = true; });
    if (step < previewStep) orderSections[step].hidden = false;
    firstStepExtras.hidden = step !== 0;
    headerTotal.hidden = false;
    if (contacts) contactSection.hidden = false;
    if (summary) summary.hidden = !preview;
    heading.querySelector('.order-wizard-count').textContent = `Шаг ${step + 1} из ${totalSteps}`;
    heading.querySelector('.order-wizard-title').textContent = preview ? 'Предварительный расчёт' : contacts ? 'Контакты' : names[step];
    back.disabled = step === 0;
    next.textContent = contacts ? 'Отправить заказ' : preview ? 'Продолжить к контактам' : 'Далее';
    panel.classList.toggle('is-final', contacts);
    updateConsentState();
    if (preview) calculationDetails();
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  back.addEventListener('click', () => {
    if (step > 0 && !moving) { step -= 1; render(true); }
  });
  next.addEventListener('click', async event => {
    event.preventDefault();
    if (moving) return;
    if (step === previewStep) { step = contactsStep; render(true); return; }
    const invalid = activeFields().find(field => !field.checkValidity());
    if (invalid) { focus(invalid); return; }
    if (step === contactsStep) { form.requestSubmit(); return; }
    moving = true;
    if (step === previewStep - 1) {
      next.disabled = true;
      try {
        if (!await window.orderCalculation?.calculate?.()) return;
        step = previewStep;
        render(true);
      } finally {
        next.disabled = false;
        moving = false;
      }
      return;
    }
    step += 1;
    render(true);
    moving = false;
  });
  form.addEventListener('submit', event => {
    if (step !== contactsStep) { event.preventDefault(); return; }
    const invalid = [...form.elements].find(field => field.willValidate && !field.checkValidity());
    if (!invalid) return;
    event.preventDefault();
    const index = orderSections.findIndex(section => section.contains(invalid));
    step = index >= 0 ? index : contactsStep;
    render(true);
    setTimeout(() => focus(invalid), 40);
  }, true);
  render();
})();
