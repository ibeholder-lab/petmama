'use strict';

function createAsyncTtlCache(load, { ttlMs, now = Date.now, onError = () => {} }) {
  let value;
  let expiresAt = 0;
  let pending;

  async function get() {
    if (value !== undefined && now() < expiresAt) return value;
    if (pending) return pending;
    pending = Promise.resolve().then(load).then(result => {
      value = result;
      expiresAt = now() + ttlMs;
      return result;
    }).catch(error => {
      onError(error);
      return [];
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return { get };
}

module.exports = { createAsyncTtlCache };