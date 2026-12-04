'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLegacyOrderQueue, safeEventFilename } = require('../legacy-order-queue');
const { createLegacyOrderWorker } = require('../legacy-order-worker');

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'legacy-order-queue-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  return createLegacyOrderQueue({ baseDir: path.join(root, 'queue') });
}
const payload = id => ({ source: 'legacy_order', legacy_order_id: id, order: { client_price: 1, status: 'done', nanny_id: 9, client_id: 8 } });

test('queue stores an atomic envelope and handles duplicates without path traversal', async t => {
  const queue = await fixture(t);
  const result = await queue.enqueue(payload('../unsafe/id'));
  assert.equal(result.state, 'queued');
  assert.match(result.filename, /^[a-f0-9]{64}\.json$/);
  const saved = JSON.parse(await fs.promises.readFile(queue.fileFor(queue.queueDir, result.filename), 'utf8'));
  assert.deepEqual(saved.payload, payload('../unsafe/id'));
  assert.equal(typeof saved.received_at, 'string');
  assert.equal((await queue.enqueue(payload('../unsafe/id'))).duplicate, true);
  assert.deepEqual((await fs.promises.readdir(queue.queueDir)).filter(name => name.endsWith('.tmp')), []);
  assert.notEqual(safeEventFilename('../unsafe/id').includes('/'), true);
});

test('queue rejects non-object, missing id, and oversized payload', async t => {
  const queue = await fixture(t);
  await assert.rejects(queue.enqueue([]), error => error.status === 422);
  await assert.rejects(queue.enqueue({}), error => error.status === 422);
  const small = createLegacyOrderQueue({ baseDir: queue.queueDir, maxPayloadBytes: 10 });
  await assert.rejects(small.enqueue(payload('too-big')), error => error.status === 413);
});

test('worker processes good files, fails bad files without blocking, and moves results', async t => {
  const queue = await fixture(t);
  await queue.enqueue(payload('good'));
  await queue.enqueue(payload('bad'));
  const calls = [];
  const worker = createLegacyOrderWorker({ queue, logger: { error() {} }, processOrder: async value => { calls.push(value.legacy_order_id); if (value.legacy_order_id === 'bad') throw new Error('expected failure'); return { order_id: 123, price: 777 }; } });
  const result = await worker.runOnce();
  assert.equal(result.filter(item => item.processed).length, 1);
  assert.equal(result.filter(item => item.failed).length, 1);
  assert.deepEqual(calls.sort(), ['bad', 'good']);
  const goodFile = safeEventFilename('good'), badFile = safeEventFilename('bad');
  await fs.promises.access(queue.fileFor(queue.processedDir, goodFile));
  await fs.promises.access(queue.fileFor(queue.failedDir, badFile));
  const reason = JSON.parse(await fs.promises.readFile(queue.fileFor(queue.failedDir, `${badFile}.error.json`), 'utf8'));
  assert.match(reason.error, /expected failure/);
  assert.equal((await worker.runOnce()).length, 0);
});
