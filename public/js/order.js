(() => {
  const form = document.querySelector('#order-form');
  if (!form || !form.elements.startDate) return;

  const money = new Intl.NumberFormat('ru-RU');
  const status = document.querySelector('.form-status');
  const submitButtons = [...document.querySelectorAll('[type="submit"][form="order-form"], #order-form [type="submit"]')];
  const addressInput = form.elements.address;
  const providerIdInput = form.elements.geoProviderId;
  const hiddenInput = name => form.elements[name] || (() => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    form.append(input);
    return input;
  })();
  const metroStationInput = hiddenInput('metroStationId');
  const addressLatInput = hiddenInput('addressLat');
  const addressLonInput = hiddenInput('addressLon');
  const geoList = document.querySelector('#address-suggestions');
  const geoStatus = document.querySelector('.geo-status');
  const value = name => form.elements[name]?.value || '';
  const selectedScheduleDates = new Set();
  const scheduleStyle = document.createElement('style');
  scheduleStyle.textContent = '.schedule-days{margin:12px 0}.schedule-days-note{margin:0 0 8px;color:#66736b;font-size:14px}.schedule-days-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));gap:8px}.schedule-day{min-width:0;padding:9px 5px;border:1px solid #ccd8cf;border-radius:10px;background:#fff;color:#24332a;cursor:pointer}.schedule-day strong,.schedule-day small{display:block}.schedule-day small{text-transform:capitalize;color:#66736b}.schedule-day.selected{border-color:#386448;background:#e6f1e8;color:#183b25}.schedule-day:focus-visible{outline:3px solid #9fc8aa;outline-offset:2px}.schedule-days-error{color:#a12f2f}@media(max-width:420px){.schedule-days-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}';
  document.head.append(scheduleStyle);
  let ymapsLoadPromise = null;
  function loadYandexMaps() {
    if (window.ymaps) return Promise.resolve(window.ymaps);
    if (ymapsLoadPromise) return ymapsLoadPromise;
    const config = window.PETMAMA_CONFIG || {};
    ymapsLoadPromise = new Promise((resolve, reject) => {
      if (!config.yandexMapsApiKey || !config.yandexSuggestApiKey) return reject(new Error('Ключи Yandex Maps не настроены.'));
      const params = new URLSearchParams({ lang: 'ru_RU', apikey: config.yandexMapsApiKey, suggest_apikey: config.yandexSuggestApiKey });
      const script = document.createElement('script');
      script.src = 'https://api-maps.yandex.ru/2.1/?' + params; script.async = true;
      script.onload = () => window.ymaps ? ymaps.ready(() => resolve(ymaps)) : reject(new Error('Yandex Maps не загрузились.'));
      script.onerror = () => reject(new Error('Не удалось загрузить Yandex Maps.'));
      document.head.append(script);
    });
    return ymapsLoadPromise;
  }

  const checked = name => Boolean(form.elements[name]?.checked);
  function validationMessage(field) {
    if (field.validity.customError && field.validationMessage) return field.validationMessage;
    if (field.validity.valueMissing) {
      if (field.type === 'checkbox' || field.type === 'radio' || field.tagName === 'SELECT') return 'Выберите вариант.';
      return 'Заполните это поле.';
    }
    if (field.validity.typeMismatch && field.type === 'email') return 'Введите корректный адрес электронной почты.';
    if (field.validity.patternMismatch && /Date$/.test(field.name)) return 'Введите дату в формате ДД.ММ.ГГГГ.';
    return 'Проверьте значение этого поля.';
  }

  form.addEventListener('invalid', event => {
    const field = event.target;
    if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) {
      field.setCustomValidity(validationMessage(field));
    }
  }, true);

  form.addEventListener('input', event => {
    event.target.setCustomValidity?.('');
    // Date fields are localized text inputs in the order wizard.  Refreshing on
    // input keeps the custom picker in sync even before a native change event
    // is emitted (for example when a date is typed or pasted).
    if (['startDate', 'endDate'].includes(event.target.name)) refreshSchedulePicker();
  });

  form.addEventListener('change', event => {
    event.target.setCustomValidity?.('');
    if (event.target.name === 'preferredMessenger') {
      form.querySelectorAll('input[name="preferredMessenger"]').forEach(field => field.setCustomValidity(''));
    }
  });

  function apiDate(name) {
    const displayed = value(name).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(displayed)) return displayed;
    const match = /^([0-9]{2})[.]([0-9]{2})[.]([0-9]{4})$/.exec(displayed);
    if (!match) return '';

    const [, day, month, year] = match;
    const iso = year + '-' + month + '-' + day;
    const date = new Date(iso + 'T00:00:00Z');
    return date.getUTCFullYear() === Number(year)
      && date.getUTCMonth() + 1 === Number(month)
      && date.getUTCDate() === Number(day)
      ? iso
      : '';
  }
  function dateRange() {
    const start = apiDate('startDate'); const end = apiDate('endDate');
    if (!start || !end || end < start) return [];
    const result = []; const cursor = new Date(`${start}T00:00:00Z`); const finish = new Date(`${end}T00:00:00Z`);
    while (cursor <= finish) { result.push(cursor.toISOString().slice(0, 10)); cursor.setUTCDate(cursor.getUTCDate() + 1); }
    return result;
  }
  function refreshSchedulePicker() {
    const slot = document.querySelector('#schedule-days'); const mode = value('scheduleMode'); if (!slot) return;
    const dates = dateRange(); for (const date of [...selectedScheduleDates]) if (!dates.includes(date)) selectedScheduleDates.delete(date);
    slot.hidden = mode !== 'custom'; slot.replaceChildren();
    if (mode !== 'custom') return;
    const note = document.createElement('p'); note.className = 'schedule-days-note'; note.textContent = 'Выберите дни, когда нужна няня.'; slot.append(note);
    const grid = document.createElement('div'); grid.className = 'schedule-days-grid';
    const week = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' });
    for (const date of dates) { const button = document.createElement('button'); const chosen = selectedScheduleDates.has(date); button.type = 'button'; button.className = `schedule-day${chosen ? ' selected' : ''}`; button.setAttribute('aria-pressed', String(chosen)); button.innerHTML = `<strong>${Number(date.slice(-2))}</strong><small>${week.format(new Date(`${date}T00:00:00`))}</small>`; button.addEventListener('click', () => { if (selectedScheduleDates.has(date)) selectedScheduleDates.delete(date); else selectedScheduleDates.add(date); refreshSchedulePicker(); scheduleCalculation(); }); grid.append(button); }
    slot.append(grid);
    if (!dates.length) slot.append(Object.assign(document.createElement('p'), { className: 'schedule-days-error', textContent: 'Сначала укажите корректный период.' }));
  }
  const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
  let timer = null;
  let requestNumber = 0;
  let controller = null;
  let confirmedSignature = '';
  let calculationPromise = null;
  let latestCalculation = null;
  let submitting = false;
  let addressVerified = false;
  let geoTimer = null;
  let geoController = null;
  let suggestions = [];
  let activeSuggestion = -1;
  let suggestRequestId = 0;
  let addressRequestId = 0;

  function priceInput() {
    return {
      startDate: apiDate('startDate'),
      endDate: apiDate('endDate'),
      visitsPerDay: value('visitsPerDay'),
      visitType: value('visitType'),
      pets: value('pets'),
      medicine: checked('medicine'),
      injections: checked('injections'),
      vetTasks: checked('vetTasks'),
      grooming: checked('grooming'),
      claws: checked('claws'),
      pickupKeys: checked('pickupKeys'),
      returnKeys: checked('returnKeys'),
      phone: value('phone'),
      scheduleMode: value('scheduleMode') || 'daily',
      ...(value('scheduleMode') === 'custom' ? { dailySchedule: [...selectedScheduleDates].sort().map(date => ({ date, visits: Number(value('visitsPerDay')) || 1, services: [] })) } : {}),
    };
  }

  const signature = input => JSON.stringify(input);

  function setSubmitState() {
    const current = signature(priceInput());
    const customReady = value('scheduleMode') !== 'custom' || selectedScheduleDates.size > 0;
    const ready = Boolean(value('startDate') && value('endDate') && customReady && confirmedSignature === current && addressVerified);
    submitButtons.forEach(button => { button.disabled = submitting || !ready; });
  }

  function clearPrice(message = 'Выберите даты, чтобы увидеть расчет.') {
    confirmedSignature = '';
    latestCalculation = null;
    // The fixed wizard header is fed by the same server-preview result as the
    // in-form summary. Clear it whenever that preview is no longer valid.
    window.dispatchEvent(new CustomEvent('petmama:order-calculated', { detail: null }));
    document.querySelectorAll('[data-total]').forEach(node => { node.textContent = '—'; });
    document.querySelectorAll('[data-days], [data-visits]').forEach(node => { node.textContent = '—'; });
    document.querySelectorAll('[data-extras]').forEach(node => { node.textContent = '—'; });
    document.querySelectorAll('[data-breakdown]').forEach(node => { node.innerHTML = ''; });
    document.querySelectorAll('[data-summary]').forEach(node => { node.textContent = message; });
    setSubmitState();
  }

  function render(result, inputSignature) {
    confirmedSignature = inputSignature;
    latestCalculation = result;
    const normalized = result.normalized;
    const breakdown = result.price.breakdown || [];
    const baseCodes = new Set(['base', 'second']);
    const extrasTotal = breakdown.filter(item => !baseCodes.has(item.code)).reduce((sum, item) => sum + item.amount, 0);
    document.querySelectorAll('[data-total]').forEach(node => { node.textContent = `${money.format(result.price.client_total)} ₽`; });
    document.querySelectorAll('[data-days]').forEach(node => { node.textContent = normalized.days; });
    document.querySelectorAll('[data-visits]').forEach(node => { node.textContent = normalized.visits; });
    document.querySelectorAll('[data-extras]').forEach(node => { node.textContent = `${money.format(extrasTotal)} ₽`; });
    document.querySelectorAll('[data-summary]').forEach(node => { node.textContent = `${normalized.days} ${plural(normalized.days, 'день', 'дня', 'дней')} заботы, ${normalized.visits} ${plural(normalized.visits, 'визит', 'визита', 'визитов')}.`; });
    document.querySelectorAll('[data-breakdown]').forEach(node => { node.innerHTML = breakdown.map(item => `<span><b>${item.title}</b><i>${money.format(item.amount)} ₽</i></span>`).join(''); });
    // Keep the header total in sync with this exact, server-authoritative preview.
    window.dispatchEvent(new CustomEvent('petmama:order-calculated', { detail: result.price }));
    setSubmitState();
  }

  async function calculateNow() {
    const input = priceInput();
    const inputSignature = signature(input);
    if (!input.startDate || !input.endDate || (input.scheduleMode === 'custom' && !input.dailySchedule.length)) {
      clearPrice();
      return false;
    }

    controller?.abort();
    controller = new AbortController();
    const ownRequest = ++requestNumber;
    confirmedSignature = '';
    document.querySelectorAll('[data-summary]').forEach(node => { node.textContent = 'Рассчитываем…'; });
    setSubmitState();

    try {
      const response = await fetch('/api/order/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await response.json() : {};
      if (!contentType.includes('application/json')) throw new Error('Сервис расчёта временно недоступен.');
      if (!response.ok) throw new Error(data.error || 'Не удалось рассчитать стоимость.');
      if (ownRequest !== requestNumber || inputSignature !== signature(priceInput())) return false;
      render(data, inputSignature);
      return true;
    } catch (error) {
      if (error.name === 'AbortError' || ownRequest !== requestNumber) return false;
      clearPrice(error.message || 'Не удалось рассчитать стоимость.');
      return false;
    }
  }

  // Both variants of the order wizard use the same server-side calculation.
  // Expose it before either wizard initializes so the active wizard can move
  // from contacts to the final confirmation screen.
  window.orderCalculation = {
    calculate: () => {
      clearTimeout(timer);
      calculationPromise = calculateNow();
      return calculationPromise;
    },
    result: () => latestCalculation,
  };

  function scheduleCalculation() {
    confirmedSignature = '';
    clearTimeout(timer);
    setSubmitState();
    timer = setTimeout(() => { calculationPromise = calculateNow(); }, 180);
  }

  function petCountText(count, type) {
    const forms = {
      'Кошка': ['кошка', 'кошки', 'кошек'],
      'Кролик': ['кролик', 'кролика', 'кроликов'],
      'Ёж': ['ёж', 'ежа', 'ежей'],
      'Рыбки': ['рыбка', 'рыбки', 'рыбок'],
      'Змея': ['змея', 'змеи', 'змей'],
      'Другое': ['животное', 'животных', 'животных'],
    };
    const words = forms[type] || forms['Другое'];
    return count + ' ' + plural(count, words[0], words[1], words[2]);
  }

  function syncPetCountLabels() {
    const select = form.elements.pets;
    if (!select) return;
    const type = value('petType');
    [...select.options].forEach(option => { option.textContent = petCountText(Number(option.value), type); });
  }

  function syncConditionalFields() {
    const typeSlot = document.querySelector('#pet-type-other-slot');
    const needsOtherType = value('petType') === 'Другое';
    if (typeSlot && needsOtherType && !typeSlot.firstElementChild) {
      typeSlot.innerHTML = '<label><span class="field-label">Уточните, о ком заботимся <b class="required-mark">*</b></span><input name="petTypeOther" required></label>';
    } else if (typeSlot && !needsOtherType) {
      typeSlot.replaceChildren();
    }

    const vetSlot = document.querySelector('#vet-tasks-details-slot');
    if (vetSlot && checked('vetTasks') && !vetSlot.firstElementChild) {
      vetSlot.innerHTML = '<label><span class="field-label">Уточните ветеринарные назначения <b class="required-mark">*</b></span><textarea name="vetTasksDetails" required></textarea></label>';
    } else if (vetSlot && !checked('vetTasks')) {
      vetSlot.replaceChildren();
    }
  }

  function conditional() {
    syncPetCountLabels();
    syncConditionalFields();
  }

  function showSuccess() {
    document.querySelector('.order-calculator')?.replaceWith(Object.assign(document.createElement('section'), {
      className: 'order-success calm-wrap',
      innerHTML: '<div class="order-success-card"><span aria-hidden="true">✓</span><h1>Спасибо за заявку!</h1><p>Вашу заявку уже видят наши няни.</p><p>Мы свяжемся с вами в ближайший день.</p><p>Хорошего дня!</p></div>',
    }));
    document.querySelector('.mobile-total-bar')?.remove();
    document.querySelector('.order-wizard-nav')?.remove();
    document.querySelector('.order-wizard-heading')?.remove();
    document.querySelector('.wizard-header-total')?.remove();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetAddressVerification() {
    addressVerified = false;
    if (providerIdInput) providerIdInput.value = '';
    if (form.elements.metro) form.elements.metro.value = '';
    metroStationInput.value = '';
    addressLatInput.value = '';
    addressLonInput.value = '';
    const metroLabel = document.querySelector('[data-metro-label]');
    if (metroLabel) metroLabel.textContent = 'Определим после выбора адреса';
    addressInput?.setCustomValidity('Выберите точный адрес с номером дома из подсказок.');
    setSubmitState();
  }

  function closeSuggestions() {
    suggestions = [];
    activeSuggestion = -1;
    if (geoList) {
      geoList.hidden = true;
      geoList.replaceChildren();
    }
    addressInput?.setAttribute('aria-expanded', 'false');
  }

  function setActiveSuggestion(index) {
    const options = [...(geoList?.querySelectorAll('[role="option"]') || [])];
    if (!options.length) return;
    activeSuggestion = (index + options.length) % options.length;
    options.forEach((option, optionIndex) => option.setAttribute('aria-selected', String(optionIndex === activeSuggestion)));
    options[activeSuggestion].scrollIntoView({ block: 'nearest' });
  }

  async function chooseSuggestion(suggestion) {
    closeSuggestions();
    const requestId = ++addressRequestId;
    if (geoStatus) geoStatus.textContent = 'Проверяем адрес…';
    try {
      await loadYandexMaps();
      const result = await ymaps.geocode(suggestion.value, { results: 1 });
      const object = result.geoObjects.get(0);
      if (!object) throw new Error('Не удалось определить координаты адреса.');
      const coordinates = object.geometry.getCoordinates();
      if (requestId !== addressRequestId) return;
      addressInput.value = suggestion.value;
      providerIdInput.value = suggestion.value;
      addressLatInput.value = String(coordinates[0]);
      addressLonInput.value = String(coordinates[1]);
      addressVerified = true; addressInput.setCustomValidity('');
      if (geoStatus) geoStatus.textContent = 'Определяем ближайшее метро…';
      const response = await fetch('/api/metro/candidates?lat=' + encodeURIComponent(coordinates[0]) + '&lon=' + encodeURIComponent(coordinates[1]) + '&city=' + encodeURIComponent(value('city')));
      const data = await response.json();
      const candidates = data.stations || [];
      const settled = await Promise.allSettled(candidates.map(async station => {
        const route = await ymaps.route([[station.lat, station.lon], coordinates], { multiRoute: true, routingMode: 'pedestrian' });
        const active = route.getActiveRoute(); if (!active) throw new Error('route unavailable');
        const distance = active.properties.get('distance'); const duration = active.properties.get('duration');
        return { station, distanceMeters: distance?.value ?? null, distanceText: distance?.text ?? '', durationSeconds: duration?.value ?? null, durationText: duration?.text ?? '' };
      }));
      if (requestId !== addressRequestId) return;
      const routes = settled.filter(x => x.status === 'fulfilled').map(x => x.value).sort((a, b) => (a.durationSeconds ?? a.distanceMeters ?? Infinity) - (b.durationSeconds ?? b.distanceMeters ?? Infinity));
      const best = routes[0];
      if (best && form.elements.metro) {
        const metroText = 'м. ' + best.station.name + (best.durationText ? ' · ' + best.durationText : '') + (best.distanceText ? ' · ' + best.distanceText : '');
        form.elements.metro.value = metroText;
        const metroLabel = document.querySelector('[data-metro-label]');
        if (metroLabel) metroLabel.textContent = metroText;
        metroStationInput.value = String(best.station.id);
      }
      if (geoStatus) geoStatus.textContent = best ? 'Адрес и метро определены.' : 'Адрес выбран. Метро не удалось определить.';
      setSubmitState();
    } catch (error) { if (requestId !== addressRequestId) return; resetAddressVerification(); if (geoStatus) geoStatus.textContent = error.message || 'Не удалось определить адрес.'; }
  }

  function renderSuggestions(items) {
    suggestions = items.filter(item => item.hasHouse && item.providerId).slice(0, 5);
    activeSuggestion = -1;
    geoList.replaceChildren();
    for (const suggestion of suggestions) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'geo-suggestion';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const title = document.createElement('strong');
      title.textContent = suggestion.title || suggestion.formattedAddress;
      const subtitle = document.createElement('small');
      subtitle.textContent = suggestion.subtitle || suggestion.formattedAddress;
      option.append(title, subtitle);
      option.addEventListener('click', () => chooseSuggestion(suggestion));
      geoList.append(option);
    }
    geoList.hidden = suggestions.length === 0;
    addressInput.setAttribute('aria-expanded', String(suggestions.length > 0));
    if (geoStatus) geoStatus.textContent = suggestions.length ? 'Выберите адрес из подсказок.' : (/\d/.test(addressInput.value) ? 'Уточните номер дома или продолжайте вводить адрес.' : 'Продолжайте вводить улицу и номер дома.');
  }

  async function loadSuggestions() {
    const query = addressInput.value.trim();
    if (query.length < 3) { closeSuggestions(); if (geoStatus) geoStatus.textContent = query ? 'Введите не менее трёх символов.' : ''; return; }
    const requestId = ++suggestRequestId;
    if (geoStatus) geoStatus.textContent = 'Поиск адреса…';
    try {
      const response = await fetch('/api/geo/suggest?' + new URLSearchParams({ q: query, city: value('city') }));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить подсказки.');
      if (requestId !== suggestRequestId) return;
      const list = Array.isArray(data.suggestions) ? data.suggestions : [];
      renderSuggestions(list.map(item => ({ value: item.formattedAddress, title: item.title || item.formattedAddress, formattedAddress: item.formattedAddress, hasHouse: item.hasHouse, providerId: item.providerId })));
    } catch (error) { if (requestId !== suggestRequestId) return; closeSuggestions(); if (geoStatus) geoStatus.textContent = error.message || 'Не удалось загрузить подсказки.'; }
  }

  addressInput?.addEventListener('input', () => {
    resetAddressVerification();
    clearTimeout(geoTimer);
    geoTimer = setTimeout(loadSuggestions, 350);
  });

  addressInput?.addEventListener('keydown', event => {
    if (geoList?.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSuggestion(activeSuggestion + 1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSuggestion(activeSuggestion - 1); }
    if (event.key === 'Escape') closeSuggestions();
    if (event.key === 'Enter' && activeSuggestion >= 0) {
      event.preventDefault();
      chooseSuggestion(suggestions[activeSuggestion]);
    }
  });

  const priceFields = new Set(Object.keys(priceInput()));
  form.addEventListener('input', event => {
    conditional();
    if (priceFields.has(event.target.name)) scheduleCalculation();
  });
  form.addEventListener('change', event => {
    const start = form.elements.startDate;
    const end = form.elements.endDate;
    if (start.value && end.type === 'date') end.min = start.value;
    conditional();
    if (['startDate', 'endDate', 'scheduleMode'].includes(event.target.name)) refreshSchedulePicker();
    if (priceFields.has(event.target.name)) scheduleCalculation();
    if (event.target.name === 'city') {
      addressInput.value = '';
      resetAddressVerification();
      closeSuggestions();
      if (geoStatus) geoStatus.textContent = '';
    }
  });

  form.elements.phone?.addEventListener('input', event => {
    let number = event.target.value.replace(/\D/g, '').replace(/^8/, '7').slice(0, 11);
    if (number.startsWith('7')) number = `+7 (${number.slice(1, 4)}${number.length > 4 ? ') ' : ''}${number.slice(4, 7)}${number.length > 7 ? '-' : ''}${number.slice(7, 9)}${number.length > 9 ? '-' : ''}${number.slice(9)}`;
    event.target.value = number;
    scheduleCalculation();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!addressVerified) resetAddressVerification();
    if (!form.reportValidity()) return;
    clearTimeout(timer);
    const currentSignature = signature(priceInput());
    if (confirmedSignature !== currentSignature) {
      calculationPromise = calculateNow();
      if (!await calculationPromise || confirmedSignature !== signature(priceInput())) {
        status.textContent = 'Подтвердите корректные параметры расчёта.';
        return;
      }
    }

    submitting = true;
    setSubmitState();
    status.textContent = 'Отправляем…';
    try {
      const body = Object.fromEntries(new FormData(form));
      body.startDate = apiDate('startDate');
      body.endDate = apiDate('endDate');
      body.scheduleMode = value('scheduleMode') || 'daily';
      if (body.scheduleMode === 'custom') body.dailySchedule = [...selectedScheduleDates].sort().map(date => ({ date, visits: Number(value('visitsPerDay')) || 1, services: [] }));
      for (const key of ['medicine', 'injections', 'grooming', 'claws', 'pickupKeys', 'returnKeys', 'vetTasks']) body[key] = checked(key);
      const response = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось отправить заявку.');
      if (data.communication_url) { window.location.assign(data.communication_url); return; }
      showSuccess();
    } catch (error) {
      status.textContent = error.message || 'Не удалось отправить заявку.';
    } finally {
      submitting = false;
      setSubmitState();
    }
  });

  conditional();
  refreshSchedulePicker();
  resetAddressVerification();
  clearPrice();
})();


// Keep the agreed text date format while offering the browser calendar on click.
(() => {
  const toIso = value => {
    const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value || '');
    if (!match) return '';
    const [, day, month, year] = match;
    const date = new Date(year + '-' + month + '-' + day + 'T00:00:00Z');
    return date.getUTCFullYear() === +year && date.getUTCMonth() + 1 === +month && date.getUTCDate() === +day ? year + '-' + month + '-' + day : '';
  };
  const toRu = iso => iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '';
  for (const field of document.querySelectorAll('#order-form input[name="startDate"], #order-form input[name="endDate"]')) {
    field.addEventListener('click', () => {
      const picker = document.createElement('input');
      picker.type = 'date'; picker.value = toIso(field.value);
      const rect = field.getBoundingClientRect();
      picker.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.bottom + 4}px;width:${rect.width}px;min-height:${rect.height}px;z-index:1000;opacity:1;pointer-events:auto`; 
      picker.addEventListener('change', () => { field.value = toRu(picker.value); field.dispatchEvent(new Event('change', { bubbles: true })); picker.remove(); });
      picker.addEventListener('blur', () => setTimeout(() => picker.remove(), 0), { once: true });
      document.body.append(picker);
      picker.focus(); if (picker.showPicker) picker.showPicker(); else picker.click();
    });
  }
})();

(() => {
  const form = document.querySelector('#order-form');
  const name = form?.elements.petName?.closest('label');
  const type = form?.elements.petType?.closest('label');
  if (name && type) type.parentElement.prepend(name);
})();

(() => {
  const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const toRu = date => String(date.getDate()).padStart(2, '0') + '.' + String(date.getMonth() + 1).padStart(2, '0') + '.' + date.getFullYear();
  const parse = value => { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value || ''); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
  let popup;
  const close = () => { popup?.remove(); popup = null; };
  function open(field) {
    close();
    let shown = parse(field.value) || new Date();
    const render = () => {
      const first = new Date(shown.getFullYear(), shown.getMonth(), 1);
      const start = (first.getDay() + 6) % 7;
      const count = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
      popup.innerHTML = '<div class="order-calendar-head"><button type="button" data-prev>‹</button><strong>' + months[shown.getMonth()] + ' ' + shown.getFullYear() + '</strong><button type="button" data-next>›</button></div><div class="order-calendar-week"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div><div class="order-calendar-days">' + Array.from({ length: start }, () => '<i></i>').join('') + Array.from({ length: count }, (_, i) => '<button type="button" data-day="' + (i + 1) + '">' + (i + 1) + '</button>').join('') + '</div>';
      popup.querySelector('[data-prev]').onclick = () => { shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1); render(); };
      popup.querySelector('[data-next]').onclick = () => { shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1); render(); };
      popup.querySelectorAll('[data-day]').forEach(button => button.onclick = () => { field.value = toRu(new Date(shown.getFullYear(), shown.getMonth(), +button.dataset.day)); field.dispatchEvent(new Event('change', { bubbles: true })); close(); });
    };
    const rect = field.getBoundingClientRect();
    popup = document.createElement('div'); popup.className = 'order-calendar'; popup.style.cssText = 'position:fixed;left:' + rect.left + 'px;top:' + (rect.bottom + 4) + 'px;z-index:1001'; document.body.append(popup); render();
    setTimeout(() => document.addEventListener('pointerdown', event => { if (popup && !popup.contains(event.target) && event.target !== field) close(); }, { once: true }), 0);
  }
  document.querySelectorAll('#order-form input[name="startDate"], #order-form input[name="endDate"]').forEach(field => field.addEventListener('click', event => { event.stopImmediatePropagation(); open(field); }, true));
})();

// The form remains a single HTML form; the wizard merely decides which of its
// existing sections is visible.  This keeps geo, pricing, prefilling and order
// submission on their original state and endpoints.
(() => {
  if (window.__orderWizardReady) return;
  window.__orderWizardReady = true;
  const form = document.querySelector('#order-form');
  const calculator = document.querySelector('.order-calculator');
  if (!form || !calculator) return;

  const sections = [...form.querySelectorAll('fieldset')];
  const names = ['Когда приходить', 'Куда приходить', 'О ком заботимся', 'Как знакомимся', 'Дополнительные задачи', 'Контакты'];
  const totalSteps = sections.length + 1;
  let step = 0;
  let isMoving = false;

  const heading = document.createElement('div');
  heading.className = 'order-wizard-heading';
  heading.innerHTML = '<p class="order-wizard-count"></p><h1 class="order-wizard-title"></h1>';
  calculator.before(heading);

  const summary = calculator.querySelector('.order-summary');
  const panel = document.createElement('nav');
  panel.className = 'order-wizard-nav';
  panel.setAttribute('aria-label', 'Навигация по форме заказа');
  panel.innerHTML = '<button class="order-wizard-back" type="button">Назад</button><button class="calm-button order-wizard-next" type="button">Далее</button>';
  document.body.append(panel);
  const back = panel.querySelector('.order-wizard-back');
  const next = panel.querySelector('.order-wizard-next');

  function activeFields() {
    return step < sections.length
      ? [...sections[step].querySelectorAll('input, select, textarea')].filter(field => field.type !== 'hidden' && !field.disabled)
      : [];
  }

  // The wizard uses this same server-backed calculation before it reveals the
  // final review screen. No totals are ever recomputed in the browser.
  window.orderCalculation = {
    calculate: () => {
      clearTimeout(timer);
      calculationPromise = calculateNow();
      return calculationPromise;
    },
    result: () => latestCalculation,
  };

  function firstInvalid() {
    const fields = activeFields();
    for (const field of fields) {
      if (!field.checkValidity()) return field;
    }
    return null;
  }

  function showInvalid(field) {
    field.reportValidity();
    field.focus({ preventScroll: true });
    field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function updateSummary() {
    if (!summary) return;
    const read = name => form.elements[name]?.value || '—';
    const checked = name => form.elements[name]?.checked;
    const extras = [['medicine','Таблетки'], ['injections','Уколы'], ['vetTasks','Ветеринарные назначения'], ['grooming','Вычесывание'], ['claws','Стрижка когтей'], ['pickupKeys','Забрать ключи'], ['returnKeys','Вернуть ключи']]
      .filter(([name]) => checked(name)).map(([, label]) => label).join(', ') || 'Не выбраны';
    const card = summary.querySelector('.summary-card');
    if (!card) return;
    const details = card.querySelector('.wizard-summary-details') || document.createElement('div');
    details.className = 'wizard-summary-details';
    details.innerHTML = `<p><b>Клиент:</b> ${read('name')}, ${read('phone')}<br><b>Питомец:</b> ${read('petName')} (${read('petType')})<br><b>Адрес:</b> ${read('city')}, ${read('address')}<br><b>Даты:</b> ${read('startDate')} — ${read('endDate')}<br><b>Визиты:</b> ${read('visitsPerDay')} в день, ${read('visitType')} минут<br><b>Дополнительно:</b> ${extras}</p>`;
    const breakdown = card.querySelector('[data-breakdown]');
    if (!details.isConnected) breakdown?.before(details);
  }

  function renderStep({ focus = false } = {}) {
    sections.forEach((section, index) => { section.hidden = index !== step; });
    const final = step === sections.length;
    if (summary) summary.hidden = !final;
    heading.querySelector('.order-wizard-count').textContent = `Шаг ${step + 1} из ${totalSteps}`;
    heading.querySelector('.order-wizard-title').textContent = final ? 'Предварительный расчёт' : names[step] || sections[step].querySelector('h2')?.textContent || '';
    back.disabled = step === 0;
    next.textContent = final ? 'Отправить заказ' : 'Далее';
    next.type = final ? 'submit' : 'button';
    next.setAttribute('form', final ? 'order-form' : '');
    panel.classList.toggle('is-final', final);
    if (final) updateSummary();
    if (focus) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  back.addEventListener('click', () => {
    if (step === 0 || isMoving) return;
    step -= 1;
    renderStep({ focus: true });
  });

  next.addEventListener('click', event => {
    if (step === sections.length) return;
    event.preventDefault();
    if (isMoving) return;
    isMoving = true;
    const invalid = firstInvalid();
    if (invalid) {
      showInvalid(invalid);
      isMoving = false;
      return;
    }
    step += 1;
    renderStep({ focus: true });
    isMoving = false;
  });

  // A final submit validates the whole form and sends the user directly to
  // the offending step instead of allowing an incomplete order to be created.
  form.addEventListener('submit', event => {
    if (step !== sections.length) return;
    const invalid = [...form.elements].find(field => field.willValidate && !field.checkValidity());
    if (!invalid) return;
    event.preventDefault();
    const index = sections.findIndex(section => section.contains(invalid));
    if (index >= 0) step = index;
    renderStep({ focus: true });
    setTimeout(() => showInvalid(invalid), 40);
  }, true);

  form.addEventListener('input', () => { if (step === sections.length) updateSummary(); });
  form.addEventListener('change', () => { if (step === sections.length) updateSummary(); });
  renderStep();
})();
