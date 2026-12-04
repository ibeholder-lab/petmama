'use strict';
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  try {
    await page.goto('https://petmama-test.kotocafe.ru/order', { waitUntil: 'networkidle' });
    const initial = await page.evaluate(() => ({
      config: { hasApiKey: !!window.PETMAMA_CONFIG?.yandexMapsApiKey, hasSuggestKey: !!window.PETMAMA_CONFIG?.yandexSuggestApiKey },
      ymaps: typeof window.ymaps,
      scripts: [...document.scripts].map(script => script.src).filter(src => src.includes('api-maps.yandex.ru')),
    }));
    const input = page.locator('[name="address"]');
    await input.fill('Москва, Ракетный бульвар, 11к2');
    await page.waitForTimeout(1400);
    const after = await page.evaluate(() => ({
      ymaps: typeof window.ymaps,
      scripts: [...document.scripts].map(script => script.src).filter(src => src.includes('api-maps.yandex.ru')).map(src => src.replace(/([?&](?:apikey|suggest_apikey)=)[^&]+/g, '$1***')),
      status: document.querySelector('.geo-status')?.textContent || '',
      suggestions: document.querySelectorAll('#address-suggestions [role="option"]').length,
    }));
    console.log(JSON.stringify({ initial, after, errors }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
