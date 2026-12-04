'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');
const app = require('../app');

async function page(t, path) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
  assert.equal(response.status, 200);
  return response.text();
}

test('/order renders service labels from the client pricing config', async t => {
  const html = await page(t, '/order');
  const price = pricing.prices.client;
  for (const [code, unit] of [['VET', '/ визит'], ['COMBFUR', '/ заказ'], ['CUTCLAWS', '/ заказ'], ['KEYS', '/ заказ']]) {
    assert.match(html, new RegExp(`\\+${price[code]} ₽ ${unit}`));
  }
  assert.doesNotMatch(html, /\+150 ₽ \/ визит|\+200 ₽ \/ заказ/);
});

test('/prices renders every listed tariff from the client pricing config', async t => {
  const html = await page(t, '/prices');
  const price = pricing.prices.client;
  for (const code of ['BASE', 'PLAY', 'KEYS', 'COMBFUR', 'SECOND', 'CUTCLAWS', 'VET', 'ANIMALS']) {
    assert.match(html, new RegExp(`${price[code]} ₽`));
  }
  assert.doesNotMatch(html, /790 ₽|\+100 ₽/);
});
