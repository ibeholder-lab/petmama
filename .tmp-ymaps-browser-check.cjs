const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('https://petmama-test.kotocafe.ru/order', { waitUntil: 'networkidle' });
  const result = await page.evaluate(async () => {
    await new Promise((resolve, reject) => { if (!window.ymaps) reject(new Error('ymaps missing')); else ymaps.ready(resolve); });
    const raw = await window.ymaps.suggest('Москва, Ракетный бульвар, 11к2', { results: 7 });
    return { type: typeof raw, array: Array.isArray(raw), keys: raw && typeof raw === 'object' ? Object.keys(raw) : [], value: raw };
  });
  console.log(JSON.stringify({ result, errors }));
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
