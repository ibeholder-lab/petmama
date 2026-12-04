'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');
const app = require('../app');
const { createLegacyOrderQueue, safeEventFilename } = require('../legacy-order-queue');
const fs = require('fs');
const os = require('os');
const path = require('path');

const input = {
  startDate: '2026-08-20', endDate: '2026-08-21', visitsPerDay: '2',
  visitType: '40', pets: '2', medicine: true, injections: false,
  vetTasks: false, grooming: true, claws: false, pickupKeys: false, returnKeys: true,
};

test('calculation API matches module and does not expose nanny amount', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order/calculate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const payload = await response.json();
  const direct = pricing.calculate(input);
  assert.equal(response.status, 200);
  assert.equal(payload.price.client_total, direct.client_total);
  assert.deepEqual(payload.price.breakdown, direct.client_breakdown);
  assert.equal(JSON.stringify(payload).includes('nanny'), false);
});

test('calculation API returns a clear validation error', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order/calculate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, endDate: '2026-08-19' }),
  });
  const payload = await response.json();
  assert.equal(response.status, 422);
  assert.equal(typeof payload.error, "string");
  assert.ok(payload.error.length > 0);
});

test('final order returns 422 for invalid pricing input before creating an order', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input, visitType: 'invalid', name: 'Тестовый клиент', phone: '+79991234567',
      email: 'test@example.com', address: 'Тестовая улица, 1', petName: 'Муся', petType: 'Кошка',
    }),
  });
  const payload = await response.json();
  assert.equal(response.status, 422);
  assert.equal(typeof payload.error, 'string');
  assert.ok(payload.error.length > 0);
});

const legacyBase = {
  source: 'legacy_order', legacy_order_id: 'unit-legacy-1',
  client: { name: 'Тест', phone: '+79990000001', email: 'test@example.com', client_price: 1, client_id: 99 },
  order: { town: 'Москва', address: { full: 'Тестовая, 1' }, date_from: '01.10.2026', date_to: '03.10.2026', duration: 20, visits_per_day: 1, animals_count: 1, animal_type: 'cat', schedule_mode: 'daily', client_price: 1, nanny_price: 1, status: 'done', nanny_id: 99, client_id: 99, services: {} },
};

test('legacy mapper uses full address, fallback address, and ignores client-controlled pricing/status ids', () => {
  const mapped = app.mapLegacyOrder(legacyBase);
  assert.equal(mapped.body.address, 'Тестовая, 1');
  assert.equal(mapped.body.scheduleMode, 'daily');
  assert.equal(mapped.body.dailySchedule, undefined);
  const fallback = app.mapLegacyOrder({ ...legacyBase, legacy_order_id: 'unit-legacy-2', order: { ...legacyBase.order, address: { street: 'Ленина', house: '7' } } });
  assert.equal(fallback.body.address, 'Ленина, 7');
  const calculated = pricing.calculate(mapped.body);
  assert.equal(calculated.normalized.scheduleMode, 'daily');
  assert.equal(Object.hasOwn(mapped.body, 'client_price'), false);
  assert.equal(Object.hasOwn(mapped.body, 'nanny_price'), false);
  assert.equal(Object.hasOwn(mapped.body, 'status'), false);
});

test('legacy mapper turns custom visit_dates into dailySchedule with per-day services', () => {
  const mapped = app.mapLegacyOrder({ ...legacyBase, legacy_order_id: 'unit-legacy-custom', order: { ...legacyBase.order, schedule_mode: 'custom', visit_dates: ['2026-10-03', '2026-10-01'], services: { vet_pills: true, combfur: true } } });
  assert.equal(mapped.body.scheduleMode, 'custom');
  assert.deepEqual(mapped.body.dailySchedule.map(day => day.date), ['2026-10-03', '2026-10-01']);
  assert.deepEqual(mapped.body.dailySchedule[0].services, ['medicine', 'grooming']);
  assert.equal(pricing.calculate(mapped.body).normalized.days, 2);
});

test('legacy mapper/pricing reject malformed custom schedule, duplicate dates, and dates outside period', () => {
  assert.throws(() => pricing.calculate(app.mapLegacyOrder({ ...legacyBase, legacy_order_id: 'bad-mode', order: { ...legacyBase.order, schedule_mode: 'nope' } }).body));
  for (const dates of [['2026-10-01', '2026-10-01'], ['2026-09-30']]) {
    const mapped = app.mapLegacyOrder({ ...legacyBase, legacy_order_id: `bad-${dates.join('-')}`, order: { ...legacyBase.order, schedule_mode: 'custom', visit_dates: dates } });
    assert.throws(() => pricing.calculate(mapped.body));
  }
});
test('getOrCreateClient recovers phone_normalized unique race with a confirmed lookup', async () => {
  let lookups = 0; let creates = 0; const requests = [];
  const request = async (path, options = {}) => {
    requests.push({ path, method: options.method || 'GET' });
    if (path.startsWith('/items/clients?')) return ++lookups <= 2 ? [] : [{ id: 77 }];
    if (path === '/items/clients' && options.method === 'POST') {
      creates += 1;
      if (creates === 1) return { id: 77 };
      throw new Error('Value "79990000002" for field "phone_normalized" in collection "clients" has to be unique.');
    }
    throw new Error(`unexpected request ${path}`);
  };
  const body = { name: 'Race', phone: '+7 999 000-00-02', petName: 'Кот', comment: '' };
  const ids = await Promise.all([app.getOrCreateClient(body, request), app.getOrCreateClient(body, request)]);
  assert.deepEqual(ids, [77, 77]);
  assert.equal(creates, 2);
  assert.equal(requests.filter(x => x.method === 'PATCH').length, 0);
});

test('getOrCreateClient does not mask unrelated client creation errors', async () => {
  const request = async (path, options = {}) => {
    if (path.startsWith('/items/clients?')) return [];
    if (path === '/items/clients' && options.method === 'POST') throw new Error('database connection lost');
  };
  await assert.rejects(app.getOrCreateClient({ name: 'Race', phone: '+79990000003' }, request), /database connection lost/);
});

test('legacy event endpoint only stores structured JSON and rejects invalid bodies', async t => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'legacy-event-api-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const queue = createLegacyOrderQueue({ baseDir: path.join(root, 'queue') });
  app.setLegacyOrderQueue(queue);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/legacy/order-events`;
  const event = { ...legacyBase, legacy_order_id: 'event-api-1', order: { ...legacyBase.order, client_price: 1, status: 'done', nanny_id: 99, client_id: 99 } };
  const accepted = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) });
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).duplicate, false);
  const filename = safeEventFilename(event.legacy_order_id);
  assert.deepEqual(JSON.parse(await fs.promises.readFile(queue.fileFor(queue.queueDir, filename), 'utf8')).payload, event);
  const duplicate = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) });
  assert.equal((await duplicate.json()).duplicate, true);
  const invalid = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([]) });
  assert.equal(invalid.status, 422);
  const missing = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(missing.status, 422);
});
