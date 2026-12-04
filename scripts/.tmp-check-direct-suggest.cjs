const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text().replace(/apikey=[^&\s]+/g, 'apikey=REDACTED').replace(/suggest_apikey=[^&\s]+/g, 'suggest_apikey=REDACTED')); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://petmama-test.kotocafe.ru/geosuggest-test', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  console.log(JSON.stringify({
    title: await page.title(),
    status: await page.locator('#status').textContent(),
    results: await page.locator('#results li').count(),
    hasYmaps: await page.evaluate(() => typeof window.ymaps === 'object'),
    consoleErrors: errors
  }));
  await browser.close();
})().catch(error => { console.error(error.message); process.exit(1); });
