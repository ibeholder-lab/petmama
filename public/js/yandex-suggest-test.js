(() => {
  const input = document.querySelector('#address');
  const find = document.querySelector('#find');
  const status = document.querySelector('#status');
  const results = document.querySelector('#results');
  const technical = document.querySelector('#technical');
  let mapsPromise;
  const setTechnical = value => { technical.textContent = JSON.stringify(value, null, 2); };
  const loadMaps = () => {
    if (window.ymaps) return Promise.resolve(window.ymaps);
    if (mapsPromise) return mapsPromise;
    const key = (window.YANDEX_SUGGEST_TEST_CONFIG || {}).mapsApiKey;
    mapsPromise = new Promise((resolve, reject) => {
      if (!key) return reject(new Error('Ключ JavaScript API не передан'));
      const script = document.createElement('script');
      script.src = 'https://api-maps.yandex.ru/2.1/?' + new URLSearchParams({ lang: 'ru_RU', apikey: key });
      script.onload = () => window.ymaps ? ymaps.ready(() => resolve(ymaps)) : reject(new Error('ymaps не инициализирован'));
      script.onerror = () => reject(new Error('Не удалось загрузить Yandex Maps JS API'));
      document.head.append(script);
    });
    return mapsPromise;
  };
  const showResults = data => {
    results.replaceChildren();
    for (const item of data.suggestions || []) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = (item.title || item.address || 'Без названия') + (item.address ? ' — ' + item.address : '');
      button.addEventListener('click', () => geocode(item.address || item.title));
      li.append(button);
      if (item.uri) { const meta = document.createElement('small'); meta.textContent = item.uri; li.append(meta); }
      results.append(li);
    }
  };
  async function geocode(address) {
    if (!address) return;
    status.textContent = 'Геокодируем выбранный адрес…';
    try {
      const maps = await loadMaps();
      const response = await maps.geocode(address, { results: 1 });
      const object = response.geoObjects.get(0);
      if (!object) throw new Error('Геообъект не найден');
      const coordinates = object.geometry.getCoordinates();
      status.textContent = 'Координаты получены: ' + coordinates[0] + ', ' + coordinates[1];
      technical.textContent += '\n\nГеокодирование:\n' + JSON.stringify({ address, latitude: coordinates[0], longitude: coordinates[1] }, null, 2);
    } catch (error) { status.textContent = 'Ошибка геокодирования: ' + (error.message || error); }
  }
  async function run() {
    const q = input.value.trim();
    if (!q) return;
    find.disabled = true;
    status.textContent = 'Запрашиваем backend proxy…';
    results.replaceChildren();
    try {
      const response = await fetch('/api/test/yandex-suggest?' + new URLSearchParams({ q }));
      const data = await response.json();
      setTechnical(data);
      if (!response.ok || !data.ok) throw new Error(data.error || 'Proxy вернул HTTP ' + response.status);
      showResults(data);
      status.textContent = 'Подсказок: ' + data.suggestions.length + '. Выберите адрес для геокодирования.';
    } catch (error) { status.textContent = 'Ошибка: ' + (error.message || error); }
    finally { find.disabled = false; }
  }
  find.addEventListener('click', run);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') run(); });
  run();
})();
