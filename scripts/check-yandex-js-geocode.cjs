'use strict';

const { chromium } = require('playwright');
require('dotenv').config({ quiet: true });

const address = process.argv.slice(2).join(' ').trim() || 'Москва, Ракетный бульвар, 11к2';
const jsKey = process.env.YANDEX_MAPS_JS_API_KEY || process.env.YANDEX_GEOSUGGEST_API_KEY;
const suggestKey = process.env.YANDEX_GEOSUGGEST_API_KEY;

if (!jsKey || !suggestKey) throw new Error('Set YANDEX_MAPS_JS_API_KEY and YANDEX_GEOSUGGEST_API_KEY.');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto('about:blank');
    const result = await page.evaluate(async ({ address, jsKey, suggestKey }) => {
      try {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `https://api-maps.yandex.ru/2.1/?lang=ru_RU&apikey=${encodeURIComponent(jsKey)}&suggest_apikey=${encodeURIComponent(suggestKey)}`;
        script.onload = resolve;
        script.onerror = () => reject(new Error('Yandex Maps JS API failed to load.'));
        document.head.append(script);
      });
      await new Promise((resolve, reject) => window.ymaps ? ymaps.ready(resolve) : reject(new Error('ymaps unavailable')));
      const response = await new Promise((resolve, reject) => ymaps.geocode(address, { results: 1 }).then(resolve, reject));
      const object = response.geoObjects.get(0);
      if (!object) throw new Error('Address was not found.');
      const [lat, lon] = object.geometry.getCoordinates();
      return { ok: true, address: object.getAddressLine(), lat, lon };
      } catch (error) {
        return { ok: false, error: String(error?.message || error), fields: error && typeof error === 'object' ? Object.keys(error) : [] };
      }
    }, { address, jsKey, suggestKey });
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
