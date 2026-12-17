'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');
const { client: clientTariff, nanny: nannyTariff } = pricing.prices;
const { createOrdersService, addressSearchContext } = require('../orders-service');

function validOrder(overrides = {}) {
  return {
    name: 'Анна', phone: '+7 999 123-45-67', email: 'anna@example.test',
    address: 'Тестовая, 1', petName: 'Муся', petType: 'Кошка', city: 'Москва',
    startDate: '2026-08-20', endDate: '2026-08-21', visitsPerDay: '1', visitType: '20', pets: '1',
    ...overrides,
  };
}

const verifiedAddress = {
  formattedAddress: 'Москва, Тверская улица, 12', country: 'Россия', region: 'Москва', city: 'Москва',
  street: 'Тверская улица', house: '12', latitude: 55.755814, longitude: 37.617635,
  precision: 'exact', provider: 'yandex', providerId: 'ymapsbm1://geo?data=test', kind: 'house',
};
const resolveAddress = async () => [verifiedAddress];
const noMetroRoutes = async () => [];

test('creation recalculates and stores both server prices while ignoring submitted totals', async () => {
  const writes = [];
  let calculateCalls = 0;
  const published = [];
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: noMetroRoutes,
    calculate(input) { calculateCalls += 1; return pricing.calculate(input); },
    async publish(orderId) { published.push(orderId); return { ok: true, messageId: 42 }; },
    async request(resource, options) {
      writes.push({ resource, options });
      if (resource.startsWith('/items/clients?')) return [];
      if (resource === '/items/clients') return { id: 17 };
      if (resource.startsWith('/items/clients/')) return {};
      if (resource === '/items/orders') return { id: 77 };
      return { id: 77 };
    },
  });

  const result = await service.create(validOrder({ total: 1, price: 1, client_total: 1, nanny_total: 1, unknownService: true }));
  const orderWrite = writes.find(write => write.resource === '/items/orders');
  const logWrite = writes.find(write => write.resource === '/items/order_log');
  const stored = JSON.parse(orderWrite.options.body);
  assert.equal(calculateCalls, 1);
  assert.equal(stored.client_price, pricing.calculate(validOrder()).client_total);
  assert.equal(stored.nanny_price, pricing.calculate(validOrder()).nanny_total);
  const createdLog = JSON.parse(logWrite.options.body);
  assert.equal(createdLog.event_type, 'order_created');
  assert.equal(createdLog.snapshot.details.calculation.client_total, pricing.calculate(validOrder()).client_total);
  assert.equal(stored.details.total, undefined);
  assert.equal(stored.details.nanny_total, undefined);
  assert.equal(stored.details.unknownService, undefined);
  assert.deepEqual(published, [77]);
  assert.deepEqual(result, { order_id: 77, client_id: 17, communication_required: true, price: pricing.calculate(validOrder()).client_total, telegram_published: true });
});

test('one-day order stores the nanny tariff rather than the client price', async () => {
  let stored;
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: noMetroRoutes,
    async publish() { return { ok: true, messageId: 43 }; },
    async request(resource, options) { if (resource === '/items/orders') stored = JSON.parse(options.body); return { id: 78 }; },
  });
  const order = validOrder({ endDate: '2026-08-20', grooming: true });
  const expected = pricing.calculate(order);
  await service.create(order);
  assert.equal(stored.client_price, expected.client_total);
  assert.equal(stored.nanny_price, expected.nanny_total);
  assert.notEqual(stored.nanny_price, stored.client_price);
});

test('Telegram failure does not lose a successfully saved order', async () => {
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: noMetroRoutes,
    async request() { return { id: 79 }; },
    async publish() { throw new Error('Telegram unavailable'); },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await service.create(validOrder());
    assert.deepEqual(result, { order_id: 79, client_id: 79, communication_required: true, price: pricing.calculate(validOrder()).client_total, telegram_published: false });
  } finally {
    console.error = originalError;
  }
});

test('client coordinates are ignored and replaced by server verified coordinates', async () => {
  let stored;
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: noMetroRoutes,
    async publish() { return { ok: true }; },
    async request(resource, options) { if (resource === '/items/orders') stored = JSON.parse(options.body); return { id: 80 }; },
  });
  await service.create(validOrder({ latitude: 1, longitude: 2 }));
  assert.equal(stored.latitude, 55.755814);
  assert.equal(stored.longitude, 37.617635);
  assert.equal(stored.details.latitude, undefined);
  assert.equal(stored.details.longitude, undefined);
});

test('an address without an exact house is rejected before saving', async () => {
  let writes = 0;
  const service = createOrdersService({
    resolveAddress: async () => [{ ...verifiedAddress, house: null, kind: 'street', precision: 'street' }],
    findNearestMetroRoutes: noMetroRoutes,
    async request() { writes += 1; },
  });
  await assert.rejects(service.create(validOrder()), /точный адрес/i);
  assert.equal(writes, 0);
});

test('near Moscow uses the Yandex-recognized region as search context', () => {
  assert.equal(addressSearchContext('Ближнее Подмосковье'), 'Московская область');
});

test('routing failure does not block order creation', async () => {
  const writes = [];
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: async () => { const error = new Error('router failed'); error.code = 'unavailable'; throw error; },
    logger: { error() {} },
    async publish() { return { ok: true }; },
    async request(resource, options) { writes.push(resource); return { id: 81 }; },
  });
  const result = await service.create(validOrder());
  assert.equal(result.order_id, 81);
  assert.deepEqual(writes.slice(-2), ['/items/orders', '/items/order_log']);
});

test('recalculation is idempotent while coordinates stay unchanged', async () => {
  let routeCalls = 0;
  const service = createOrdersService({
    findNearestMetroRoutes: async () => { routeCalls += 1; return []; },
    async request() { return {
      id: 82, city: 'Москва', latitude: 55.755814, longitude: 37.617635,
      nearest_metro_routes: [{ station_id: 1, name: 'Охотный Ряд', distance_m: 300, duration_sec: 240 }],
      nearest_metro_calculated_at: '2026-08-17T20:00:00.000Z',
      nearest_metro_location_key: 'москва:55.755814,37.617635',
    }; },
  });
  const result = await service.recalculateMetro(82);
  assert.equal(result.skipped, true);
  assert.equal(routeCalls, 0);
});

test('changed coordinates trigger a fresh calculation', async () => {
  let routeCalls = 0;
  const writes = [];
  const service = createOrdersService({
    findNearestMetroRoutes: async () => { routeCalls += 1; return [{ stationId: 2, name: 'Театральная', distanceM: 450, durationSec: 330 }]; },
    async request(resource, options) {
      if (options?.method === 'PATCH') { writes.push(JSON.parse(options.body)); return { id: 83 }; }
      return { id: 83, city: 'Москва', latitude: 55.76, longitude: 37.62, nearest_metro_routes: [], nearest_metro_calculated_at: '2026-08-17T20:00:00.000Z', nearest_metro_location_key: 'москва:55.70,37.50' };
    },
  });
  const result = await service.recalculateMetro(83);
  assert.equal(result.skipped, false);
  assert.equal(routeCalls, 1);
  assert.equal(writes[0].nearest_metro_routes[0].distance_m, 450);
});

test('address update confirms coordinates and starts a fresh calculation', async () => {
  let routeCalls = 0;
  const writes = [];
  const service = createOrdersService({
    resolveAddress,
    findNearestMetroRoutes: async () => { routeCalls += 1; return []; },
    async request(resource, options) {
      if (!options?.body) return { id: 84, city: 'Москва', street: 'Старый адрес', address_input: 'Старый адрес' };
      writes.push({ resource, body: JSON.parse(options.body) }); return { id: 84 };
    },
  });
  await service.updateAddress(84, { city: 'Москва', address: 'Тверская, 12' });
  assert.equal(routeCalls, 1);
  assert.equal(writes[0].body.latitude, 55.755814);
  assert.equal(writes[1].body.changes.street.new, 'Тверская улица, 12');
  assert.equal(writes[2].body.nearest_metro_location_key, 'москва:55.755814,37.617635');
});
