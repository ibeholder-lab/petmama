'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function safeEventFilename(legacyOrderId) {
  const id = String(legacyOrderId || '').trim();
  if (!id || id.length > 255) throw new Error('legacy_order_id is required.');
  return `${crypto.createHash('sha256').update(id).digest('hex')}.json`;
}

function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

function createLegacyOrderQueue({ baseDir = path.join(__dirname, 'data', 'legacy-order-queue'), maxPayloadBytes = 1024 * 1024, fsPromises = fs.promises } = {}) {
  const root = path.resolve(baseDir);
  const queueDir = root;
  const processedDir = path.join(path.dirname(root), 'legacy-order-processed');
  const failedDir = path.join(path.dirname(root), 'legacy-order-failed');
  async function ensureDirectories() { await Promise.all([queueDir, processedDir, failedDir].map(dir => fsPromises.mkdir(dir, { recursive: true }))); }
  function fileFor(dir, filename) { return path.join(dir, filename); }
  async function state(filename) {
    for (const [name, dir] of [['queued', queueDir], ['processed', processedDir], ['failed', failedDir]]) {
      try { await fsPromises.access(fileFor(dir, filename)); return name; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return null;
  }
  async function enqueue(payload) {
    if (!isObject(payload)) { const error = new Error('JSON body must be an object.'); error.status = 422; throw error; }
    const legacyOrderId = String(payload.legacy_order_id || '').trim();
    if (!legacyOrderId) { const error = new Error('legacy_order_id is required.'); error.status = 422; throw error; }
    const serialized = JSON.stringify({ received_at: new Date().toISOString(), payload });
    if (Buffer.byteLength(serialized) > maxPayloadBytes) { const error = new Error('Payload is too large.'); error.status = 413; throw error; }
    const filename = safeEventFilename(legacyOrderId);
    await ensureDirectories();
    const existing = await state(filename);
    if (existing) return { state: existing, duplicate: true, filename };
    const destination = fileFor(queueDir, filename);
    const temporary = fileFor(queueDir, `.${filename}.${crypto.randomUUID()}.tmp`);
    await fsPromises.writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
    try {
      await fsPromises.link(temporary, destination);
      await fsPromises.unlink(temporary);
      return { state: 'queued', duplicate: false, filename };
    } catch (error) {
      await fsPromises.unlink(temporary).catch(() => {});
      if (error.code === 'EEXIST') return { state: await state(filename) || 'queued', duplicate: true, filename };
      throw error;
    }
  }
  return { queueDir, processedDir, failedDir, ensureDirectories, enqueue, state, fileFor, safeEventFilename };
}

module.exports = { createLegacyOrderQueue, safeEventFilename, isObject };
