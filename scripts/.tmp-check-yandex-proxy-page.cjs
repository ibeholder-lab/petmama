const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://petmama-test.kotocafe.ru/yandex-suggest-test', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#status').textContent !== 'Запрашиваем backend proxy…');
  console.log(JSON.stringify({
    title: await page.title(),
    status: await page.locator('#status').textContent(),
    technicalHas403: (await page.locator('#technical').textContent()).includes('403'),
    consoleErrors: errors
  }));
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
