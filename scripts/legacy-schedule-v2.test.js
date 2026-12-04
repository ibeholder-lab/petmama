'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('./app');

const base = overrides => ({
  source: 'legacy_order',
  source_version: 2,
  legacy_order_id: '900001',
  client: { name: 'Тест', phone: '+79990000000', email: 'test@example.com' },
  order: {
    town: 'Москва', metro: 'Тестовая', address: { full: 'Тестовая улица, 1' },
    date_from: '05.10.2026', date_to: '18.10.2026', duration: 20, visits_per_day: 1,
    animals_count: 1, animal_type: 'cat', comments: '', services: {},
    legacy_calculation: { amount: 1 },
    ...overrides,
  },
});

test('legacy every-other-day uses 7 visit days but preserves actual range', () => {
  const mapped = app.mapLegacyOrder(base({ schedule_mode: 'every_other_day' }));
  assert.equal(mapped.body.startDate, '2026-10-05');
  assert.equal(mapped.body.endDate, '2026-10-18');
  assert.equal(mapped.pricingBody.startDate, '2026-10-05');
  assert.equal(mapped.pricingBody.endDate, '2026-10-11');
  assert.deepEqual(mapped.legacy.visit_dates, ['2026-10-05','2026-10-07','2026-10-09','2026-10-11','2026-10-13','2026-10-15','2026-10-17']);
});

test('legacy custom schedule prices by explicit number of visit days', () => {
  const mapped = app.mapLegacyOrder(base({
    date_from: '07.10.2026', date_to: '13.10.2026', schedule_mode: 'custom',
    visit_dates: ['2026-10-07','2026-10-09','2026-10-11','2026-10-13'],
  }));
  assert.equal(mapped.body.endDate, '2026-10-13');
  assert.equal(mapped.pricingBody.endDate, '2026-10-10');
  assert.equal(mapped.legacy.visit_dates.length, 4);
});

test('legacy full address is accepted without artificial street/house split', () => {
  const mapped = app.mapLegacyOrder(base({ schedule_mode: 'daily', date_from: '27.11.2026', date_to: '29.11.2026' }));
  assert.equal(mapped.body.address, 'Тестовая улица, 1');
  assert.equal(mapped.legacy.visit_dates.length, 3);
});
