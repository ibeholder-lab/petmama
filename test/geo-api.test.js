'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');
const geo = require('../geo');

async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

const exact = {
  formattedAddress: 'Москва, Тверская улица, 12', country: 'Россия', region: 'Москва', city: 'Москва',
  street: 'Тверская улица', house: '12', entrance: null, latitude: 55.755814, longitude: 37.617635,
  precision: 'exact', provider: 'yandex', providerId: 'ymapsbm1://geo?data=test', kind: 'house',
};

test('suggest API returns an empty list for a short query', async () => {
  await withServer(async base => {
    const response = await fetch(`${base}/api/geo/suggest?q=ab`);
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(payload.suggestions, []);
  });
});

test('suggest API returns the current provider result without exposing secrets', async () => {
  geo._cache.set('suggest:москва:тверская', { value: Array.from({ length: 8 }, (_, i) => ({ formattedAddress: `Дом ${i}`, provider: 'yandex', providerId: `id-${i}`, hasHouse: true })), expiresAt: Date.now() + 60_000 });
  await withServer(async base => {
    const response = await fetch(`${base}/api/geo/suggest?q=Тверская&city=Москва`);
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.suggestions.length, 8);
    assert.equal(JSON.stringify(payload).includes('apikey'), false);
    assert.equal(JSON.stringify(payload).includes('secret'), false);
  });
});

test.skip('resolve API rejects a street and accepts an exact house (obsolete: /api/geo/resolve is not in the current API contract)', async () => {
  app.locals.geo = {
    geocode: async input => String(input?.providerId).includes('street') ? [{ ...exact, kind: 'street', house: null, precision: 'street' }] : [exact],
    isVerifiedHouse: result => Boolean(result.house && result.kind === 'house' && result.precision === 'exact'),
  };
  await withServer(async base => {
    const street = await fetch(`${base}/api/geo/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'street', city: 'Москва' }) });
    assert.equal(street.status, 422);
    const house = await fetch(`${base}/api/geo/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'house', city: 'Москва' }) });
    const payload = await house.json();
    assert.equal(house.status, 200);
    assert.equal(payload.address.longitude, 37.617635);
  });
});
