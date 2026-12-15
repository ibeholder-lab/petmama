'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');
const base = (overrides = {}) => ({ startDate: '2026-10-01', endDate: '2026-10-07', visitsPerDay: '1', pets: '1', visitType: '20', ...overrides });
const dates = result => result.normalized.dailySchedule.map(day => day.date);
const clientBase = pricing.prices.client.BASE;

test('daily creates every date in the period', () => {
  const result = pricing.calculate(base());
  assert.equal(result.normalized.scheduleMode, 'daily');
  assert.deepEqual(dates(result), ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07']);
  assert.equal(result.normalized.days, 7); assert.equal(result.normalized.visits, 7); assert.equal(result.client_total, 7 * clientBase);
});
test('every-other-day starts at startDate and includes aligned endDate', () => {
  const result = pricing.calculate(base({ scheduleMode: 'every_other_day' }));
  assert.deepEqual(dates(result), ['2026-10-01', '2026-10-03', '2026-10-05', '2026-10-07']); assert.equal(result.client_total, 4 * clientBase);
});
test('every-other-day preserves start parity and handles one day', () => {
  assert.deepEqual(dates(pricing.calculate(base({ startDate: '2026-10-02', scheduleMode: 'every_other_day' }))), ['2026-10-02', '2026-10-04', '2026-10-06']);
  assert.equal(pricing.calculate(base({ endDate: '2026-10-01', scheduleMode: 'every_other_day' })).normalized.days, 1);
});
test('custom accepts, normalizes and sorts chosen dates', () => {
  const result = pricing.calculate(base({ scheduleMode: 'custom', dailySchedule: [{ date: '2026-10-07' }, { date: '2026-10-01' }, { date: '2026-10-03' }] }));
  assert.deepEqual(dates(result), ['2026-10-01', '2026-10-03', '2026-10-07']); assert.equal(result.client_total, 3 * clientBase);
});
test('custom rejects empty, duplicate, invalid and out-of-period dates', () => {
  for (const dailySchedule of [[], [{ date: '2026-10-01' }, { date: '2026-10-01' }], [{ date: '2026-09-30' }], [{ date: '2026-10-08' }], [{ date: 'invalid' }]]) assert.throws(() => pricing.calculate(base({ scheduleMode: 'custom', dailySchedule })), pricing.PricingValidationError);
});
test('all service days use the configured client base price', () => {
  const nine = pricing.calculate(base({ endDate: '2026-10-17', scheduleMode: 'every_other_day' })); const ten = pricing.calculate(base({ endDate: '2026-10-19', scheduleMode: 'every_other_day' }));
  assert.equal(nine.normalized.days, 9); assert.equal(nine.client_total, 9 * clientBase); assert.equal(ten.normalized.days, 10); assert.equal(ten.client_total, 10 * clientBase);
});
test('visits and services are calculated from dailySchedule', () => {
  const result = pricing.calculate(base({ scheduleMode: 'custom', dailySchedule: [{ date: '2026-10-01', visits: 1, services: [] }, { date: '2026-10-03', visits: 2, services: ['medicine'] }] }));
  assert.equal(result.normalized.visits, 3); assert.equal(result.client_total, 2 * clientBase + pricing.prices.client.SECOND + 2 * pricing.prices.client.VET); assert.equal(result.client_daily_breakdown[1].visits, 2);
});
test('daily retains individual settings for surviving dates', () => {
  const result = pricing.calculate(base({ endDate: '2026-10-03', dailySchedule: [{ date: '2026-10-02', visits: 2, services: ['claws'] }] }));
  assert.equal(result.normalized.dailySchedule[1].visits, 2); assert.deepEqual(result.normalized.dailySchedule[1].services, ['claws']);
});
test('public result does not expose nanny prices', () => { const result = pricing.toPublicResult(pricing.calculate(base())); assert.equal(result.client_total, 7 * clientBase); assert.equal('nanny_total' in result, false); });
