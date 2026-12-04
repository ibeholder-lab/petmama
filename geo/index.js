'use strict';

const { createYandexProvider, GeoProviderError } = require('./providers/yandex');
const { createMetroRoutingService } = require('./routing');

const cache = new Map();
const CACHE_TTL_MS = 60_000;

function provider() {
  const name = String(process.env.GEO_PROVIDER || 'yandex').toLowerCase();
  if (name === 'yandex') return createYandexProvider();
  throw new GeoProviderError('unavailable', 'Сервис адресов не настроен.', 503);
}

async function cached(key, load) {
  const existing = cache.get(key);
  if (existing && existing.expiresAt > Date.now()) return existing.value;
  const value = await load();
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  if (cache.size > 250) {
    for (const [cacheKey, item] of cache) if (item.expiresAt <= Date.now()) cache.delete(cacheKey);
  }
  return value;
}

async function suggest(text, options = {}) {
  const value = String(text || '').trim();
  if (value.length < 3) return [];
  const city = String(options.city || '').trim();
  return cached(`suggest:${city}:${value}`.toLowerCase(), () => provider().suggest(value, { city }));
}

async function geocode(address) {
  const value = typeof address === 'object' ? address : String(address || '').trim();
  const key = typeof value === 'object' ? value.providerId : value;
  if (!key) return [];
  return cached(`geocode:${key}`, () => provider().geocode(value));
}

async function reverse(latitude, longitude) {
  if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) return [];
  return cached(`reverse:${latitude}:${longitude}`, () => provider().reverse(Number(latitude), Number(longitude)));
}

function isVerifiedHouse(result) {
  return Boolean(result && result.house && ['house', 'entrance'].includes(result.kind) && result.precision === 'exact' && Number.isFinite(result.latitude) && Number.isFinite(result.longitude));
}

module.exports = { suggest, geocode, reverse, isVerifiedHouse, createMetroRoutingService, GeoProviderError, _cache: cache };
