import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseDelimited, buildVisitDates, validateRow, mapRowToPayload, runImport } from './import-new-orders-csv-v2.mjs';

const csvPath = process.env.PETMAMA_TEST_CSV || new URL('./orders.csv', import.meta.url).pathname;
const rows = parseDelimited(fs.readFileSync(csvPath, 'utf8'), ';');
const byId = id => rows.find(r => r.externalid === id);

test('all sample rows validate', () => {
  for (const row of rows) assert.deepEqual(validateRow(row), [], row.externalid);
});

test('daily schedule', () => assert.deepEqual(buildVisitDates(byId('11089')), ['2026-11-27','2026-11-28','2026-11-29']));
test('every other day schedule', () => assert.deepEqual(buildVisitDates(byId('11160')), ['2026-10-05','2026-10-07','2026-10-09','2026-10-11','2026-10-13','2026-10-15','2026-10-17']));
test('custom schedule from Russian comment', () => assert.deepEqual(buildVisitDates(byId('11158')), ['2026-10-07','2026-10-09','2026-10-11','2026-10-13']));
test('payload matches legacy endpoint v2 contract', () => {
  const p = mapRowToPayload(byId('11160'));
  assert.equal(p.source, 'legacy_order');
  assert.equal(p.legacy_order_id, '11160');
  assert.equal(p.order.schedule_mode, 'every_other_day');
  assert.equal(p.order.visit_dates, undefined);
  assert.equal(p.order.address.full, 'Хорошевское шоссе, 25А к.1');
  assert.equal(p.order.animal_type, 'cat');
});

test('dry-run counts visits without requiring visit_dates on daily/every_other_day payloads', async () => {
  const report = await runImport({ file: new URL('./orders.csv', import.meta.url).pathname, endpoint: 'http://unused.test', stage: 'Входящие', allStages: false, apply: false, timeoutMs: 1000 });
  assert.equal(report.totals.would_send, 5);
  assert.deepEqual(report.rows.filter(row => row.action === 'would_send').map(row => [row.externalid, row.visit_count]), [['11073', 7], ['11089', 3], ['11154', 7], ['11158', 4], ['11160', 7]]);
});