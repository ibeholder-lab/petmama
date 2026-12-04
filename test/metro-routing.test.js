'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createYandexRouterProvider } = require('../geo/providers/yandex-router');
const { createMetroRoutingService, selectCandidates, _routeCache, _stationCache } = require('../geo/routing');

const stations = [
  { id: 1, name: 'Прямая', latitude: 55.751, longitude: 37.61 },
  { id: 2, name: 'Пешая', latitude: 55.752, longitude: 37.62 },
  { id: 3, name: 'Третья', latitude: 55.76, longitude: 37.63 },
];
const orderPoint = { latitude: 55.75, longitude: 37.61 };

test.beforeEach(() => { _routeCache.clear(); _stationCache.clear(); });

test('preselects the closest candidates by straight-line distance', () => {
  const selected = selectCandidates(stations, orderPoint, 2);
  assert.deepEqual(selected.map(item => item.id), [1, 2]);
  assert.ok(selected[0].straightDistanceM < selected[1].straightDistanceM);
});

test('chooses two shortest walking routes even when straight-line winner differs', async () => {
  const distanceByLatitude = new Map([[55.751, 1700], [55.752, 600], [55.76, 900]]);
  const service = createMetroRoutingService({
    loadStations: async () => stations,
    router: { walkingRoute: async ({ from }) => ({ distanceM: distanceByLatitude.get(from.latitude), durationSec: 500 }) },
    logger: { warn() {} },
  });
  const routes = await service.findNearestMetroRoutes({ ...orderPoint, city: 'Москва', limit: 2 });
  assert.deepEqual(routes.map(route => route.stationId), [2, 3]);
});

test('keeps one successful station and accepts no-route responses', async () => {
  const service = createMetroRoutingService({
    loadStations: async () => stations.slice(0, 2),
    router: { walkingRoute: async ({ from }) => from.latitude === 55.751 ? null : { distanceM: 730, durationSec: 510 } },
    logger: { warn() {} },
  });
  const routes = await service.findNearestMetroRoutes({ ...orderPoint, city: 'Москва' });
  assert.equal(routes.length, 1);
  assert.equal(routes[0].distanceM, 730);

  _routeCache.clear(); _stationCache.clear();
  const empty = createMetroRoutingService({ loadStations: async () => stations, router: { walkingRoute: async () => null }, logger: { warn() {} } });
  assert.deepEqual(await empty.findNearestMetroRoutes({ ...orderPoint, city: 'Москва' }), []);
});

test('reports total routing unavailability without leaking provider details', async () => {
  const service = createMetroRoutingService({
    loadStations: async () => stations,
    router: { walkingRoute: async () => { const error = new Error('secret'); error.code = 'unavailable'; throw error; } },
    logger: { warn() {} },
  });
  await assert.rejects(service.findNearestMetroRoutes({ ...orderPoint, city: 'Москва' }), error => error.code === 'unavailable' && !error.message.includes('secret'));
});

test('Router API receives explicit latitude,longitude order and normalizes steps', async () => {
  const previous = process.env.YANDEX_ROUTER_API_KEY;
  process.env.YANDEX_ROUTER_API_KEY = 'router-secret-test';
  let requestedUrl;
  const provider = createYandexRouterProvider({ fetchImpl: async url => {
    requestedUrl = new URL(url);
    return { ok: true, json: async () => ({ route: { legs: [{ status: 'OK', steps: [{ length: 300.4, duration: 180.2 }, { length: 99.6, duration: 59.8 }] }] } }) };
  } });
  try {
    const result = await provider.walkingRoute({ from: { latitude: 55.1, longitude: 37.2 }, to: { latitude: 55.3, longitude: 37.4 } });
    assert.equal(requestedUrl.searchParams.get('waypoints'), '55.1,37.2|55.3,37.4');
    assert.equal(requestedUrl.searchParams.get('mode'), 'walking');
    assert.deepEqual(result, { distanceM: 400, durationSec: 240 });
    assert.equal(requestedUrl.toString().includes('router-secret-test'), true);
    assert.equal(JSON.stringify(result).includes('router-secret-test'), false);
  } finally { process.env.YANDEX_ROUTER_API_KEY = previous; }
});

for (const [label, fetchImpl, code] of [
  ['HTTP 403', async () => ({ ok: false, status: 403 }), 'forbidden'],
  ['HTTP 429', async () => ({ ok: false, status: 429 }), 'rate_limited'],
  ['timeout', async () => { const error = new Error('timeout'); error.name = 'TimeoutError'; throw error; }, 'timeout'],
  ['network failure', async () => { throw new Error('network router-secret-test'); }, 'unavailable'],
]) {
  test(`Router API safely maps ${label}`, async () => {
    const previous = process.env.YANDEX_ROUTER_API_KEY;
    process.env.YANDEX_ROUTER_API_KEY = 'router-secret-test';
    try {
      const provider = createYandexRouterProvider({ fetchImpl });
      await assert.rejects(provider.walkingRoute({ from: orderPoint, to: { latitude: 55.8, longitude: 37.7 } }), error => error.code === code && !error.message.includes('router-secret-test'));
    } finally { process.env.YANDEX_ROUTER_API_KEY = previous; }
  });
}
