'use strict';

const fs = require('fs');
const path = require('path');
const { createLegacyOrderQueue } = require('./legacy-order-queue');

function createLegacyOrderWorker({ queue = createLegacyOrderQueue(), processOrder, fsPromises = fs.promises, logger = console } = {}) {
  if (typeof processOrder !== 'function') throw new TypeError('processOrder is required.');
  async function recoverClaims() {
    await queue.ensureDirectories();
    const files = await fsPromises.readdir(queue.queueDir);
    await Promise.all(files.filter(file => /^\.processing\.[a-f0-9]{64}\.json$/.test(file)).map(async file => {
      const original = file.replace(/^\.processing\./, '');
      await fsPromises.rename(queue.fileFor(queue.queueDir, file), queue.fileFor(queue.queueDir, original)).catch(() => {});
    }));
  }
  async function processFile(filename) {
    const source = queue.fileFor(queue.queueDir, filename);
    const claimed = `.processing.${filename}`;
    const claimPath = queue.fileFor(queue.queueDir, claimed);
    try { await fsPromises.rename(source, claimPath); } catch (error) { if (error.code === 'ENOENT') return { skipped: true }; throw error; }
    try {
      const envelope = JSON.parse(await fsPromises.readFile(claimPath, 'utf8'));
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || !envelope.payload || typeof envelope.payload !== 'object' || Array.isArray(envelope.payload)) throw new Error('Invalid queued legacy order envelope.');
      const result = await processOrder(envelope.payload);
      await fsPromises.rename(claimPath, queue.fileFor(queue.processedDir, filename));
      return { processed: true, result };
    } catch (error) {
      await fsPromises.rename(claimPath, queue.fileFor(queue.failedDir, filename));
      await fsPromises.writeFile(queue.fileFor(queue.failedDir, `${filename}.error.json`), JSON.stringify({ failed_at: new Date().toISOString(), error: String(error.message || error) }, null, 2));
      logger.error('Legacy order worker failed', { filename, error: error.message });
      return { failed: true, error };
    }
  }
  async function runOnce() {
    await recoverClaims();
    const files = (await fsPromises.readdir(queue.queueDir)).filter(file => /^[a-f0-9]{64}\.json$/.test(file)).sort();
    const results = [];
    for (const file of files) results.push(await processFile(file));
    return results;
  }
  return { runOnce, processFile, recoverClaims };
}

if (require.main === module) {
  const app = require('./app');
  const worker = createLegacyOrderWorker({ processOrder: app.processLegacyOrder });
  const intervalMs = Math.max(1000, Number(process.env.LEGACY_ORDER_WORKER_INTERVAL_MS || 5000));
  const run = () => worker.runOnce().catch(error => console.error('Legacy order worker scan failed', { error: error.message }));
  run(); setInterval(run, intervalMs);
}

module.exports = { createLegacyOrderWorker };
