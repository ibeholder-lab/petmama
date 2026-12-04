'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSuggestion, normalizeGeocoderMember } = require('../geo/normalize');
const { createYandexProvider } = require('../geo/providers/yandex');
const geo = require('../geo');

const member = overrides => ({
  GeoObject: {
    uri: 'ymapsbm1://geo?data=test',
    Point: { pos: '37.617635 55.755814' },
    metaDataProperty: { GeocoderMetaData: {
      kind: 'house', precision: 'exact', text: 'Россия, Москва, Тверская улица, 12',
      Address: { formatted: 'Москва, Тверская улица, 12', Components: [
        { kind: 'country', name: 'Россия' }, { kind: 'province', name: 'Москва' },
        { kind: 'locality', name: 'Москва' }, { kind: 'street', name: 'Тверская улица' },
        { kind: 'house', name: '12' },
      ] },
      ...overrides,
    } },
  },
});

test('normalizes Yandex geocoder response and keeps longitude/latitude order explicit', () => {
  const result = normalizeGeocoderMember(member());
  assert.equal(result.formattedAddress, 'Москва, Тверская улица, 12');
  assert.equal(result.longitude, 37.617635);
  assert.equal(result.latitude, 55.755814);
  assert.equal(result.house, '12');
  assert.equal(result.provider, 'yandex');
});

test('prefers the administrative region over a federal district', () => {
  const result = normalizeGeocoderMember(member({ Address: { formatted: 'Химки, Ленинградская улица, 1', Components: [
    { kind: 'country', name: 'Россия' }, { kind: 'province', name: 'Центральный федеральный округ' },
    { kind: 'province', name: 'Московская область' }, { kind: 'locality', name: 'Химки' },
    { kind: 'street', name: 'Ленинградская улица' }, { kind: 'house', name: '1' },
  ] } }));
  assert.equal(result.region, 'Московская область');
});

test('normalizes a house suggestion without provider-specific response fields', () => {
  const result = normalizeSuggestion({
    title: { text: 'Тверская улица, 12' }, subtitle: { text: 'Москва' }, tags: ['house'], uri: 'ymapsbm1://geo?data=test',
    address: { formatted_address: 'Москва, Тверская улица, 12', component: [{ name: '12', kind: ['HOUSE'] }] },
  });
  assert.equal(result.hasHouse, true);
  assert.equal(result.house, '12');
  assert.equal('apikey' in result, false);
});

test('empty and too short suggestions do not call the provider', async () => {
  assert.deepEqual(await geo.suggest(''), []);
  assert.deepEqual(await geo.suggest('ab'), []);
});

test('only exact house results are verified', () => {
  assert.equal(geo.isVerifiedHouse(normalizeGeocoderMember(member())), true);
  assert.equal(geo.isVerifiedHouse(normalizeGeocoderMember(member({ kind: 'street', precision: 'street', Address: { formatted: 'Москва, Тверская улица', Components: [{ kind: 'street', name: 'Тверская улица' }] } }))), false);
});

test('provider returns no results as an empty array', async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY;
  process.env.YANDEX_GEOCODER_API_KEY = 'secret-test-key';
  const provider = createYandexProvider({ fetchImpl: async () => ({ ok: true, json: async () => ({ response: { GeoObjectCollection: { featureMember: [] } } }) }) });
  try { assert.deepEqual(await provider.geocode('Москва'), []); } finally { process.env.YANDEX_GEOCODER_API_KEY = previous; }
});

for (const [status, code, publicStatus] of [[403, 'forbidden', 503], [429, 'rate_limited', 429]]) {
  test(`provider maps HTTP ${status} without exposing the key`, async () => {
    const previous = process.env.YANDEX_GEOCODER_API_KEY;
    process.env.YANDEX_GEOCODER_API_KEY = 'secret-test-key';
    const provider = createYandexProvider({ fetchImpl: async () => ({ ok: false, status }) });
    try {
      await assert.rejects(provider.geocode('Москва'), error => error.code === code && error.status === publicStatus && !error.message.includes('secret-test-key'));
    } finally { process.env.YANDEX_GEOCODER_API_KEY = previous; }
  });
}

test('provider maps timeout and network unavailability', async () => {
  const previous = process.env.YANDEX_GEOCODER_API_KEY;
  process.env.YANDEX_GEOCODER_API_KEY = 'secret-test-key';
  try {
    const timeout = createYandexProvider({ fetchImpl: async () => { const error = new Error('timeout'); error.name = 'TimeoutError'; throw error; } });
    await assert.rejects(timeout.geocode('Москва'), error => error.code === 'timeout' && error.status === 504);
    const unavailable = createYandexProvider({ fetchImpl: async () => { throw new Error('network failed secret-test-key'); } });
    await assert.rejects(unavailable.geocode('Москва'), error => error.code === 'unavailable' && !error.message.includes('secret-test-key'));
  } finally { process.env.YANDEX_GEOCODER_API_KEY = previous; }
});
