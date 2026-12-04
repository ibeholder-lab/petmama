'use strict';

const { createYandexRouterProvider } = require('./providers/yandex-router');

const routeCache = new Map();
const ROUTE_CACHE_TTL_MS = 10 * 60_000;
const stationCache = new Map();
const STATION_CACHE_TTL_MS = 5 * 60_000;

class MetroRoutingUnavailableError extends Error {
  constructor() {
    super('Metro routing unavailable');
    this.name = 'MetroRoutingUnavailableError';
    this.code = 'unavailable';
  }
}

function radians(value) { return Number(value) * Math.PI / 180; }
function haversineDistanceM(a, b) {
  const earthRadiusM = 6_371_000;
  const dLatitude = radians(b.latitude - a.latitude);
  const dLongitude = radians(b.longitude - a.longitude);
  const latitude1 = radians(a.latitude);
  const latitude2 = radians(b.latitude);
  const value = Math.sin(dLatitude / 2) ** 2 + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(dLongitude / 2) ** 2;
  return 2 * earthRadiusM * Math.asin(Math.sqrt(value));
}

function selectCandidates(stations, point, limit = 6) {
  return stations
    .filter(station => Number.isFinite(Number(station.latitude)) && Number.isFinite(Number(station.longitude)))
    .map(station => ({ ...station, straightDistanceM: haversineDistanceM(point, { latitude: Number(station.latitude), longitude: Number(station.longitude) }) }))
    .sort((a, b) => a.straightDistanceM - b.straightDistanceM)
    .slice(0, Math.max(1, Math.min(6, Number(limit) || 6)));
}

function locationKey({ latitude, longitude, city }) {
  return `${String(city || '').trim().toLowerCase()}:${Number(latitude).toFixed(6)},${Number(longitude).toFixed(6)}`;
}

function routeKey(from, to) {
  return `${Number(from.latitude).toFixed(6)},${Number(from.longitude).toFixed(6)}>${Number(to.latitude).toFixed(6)},${Number(to.longitude).toFixed(6)}`;
}

async function cachedRoute(router, from, to) {
  const key = routeKey(from, to);
  const cached = routeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = await router.walkingRoute({ from, to });
  routeCache.set(key, { value, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
  if (routeCache.size > 500) for (const [itemKey, item] of routeCache) if (item.expiresAt <= Date.now()) routeCache.delete(itemKey);
  return value;
}

async function inBatches(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

function createMetroRoutingService({ loadStations, router = createYandexRouterProvider(), logger = console } = {}) {
  if (typeof loadStations !== 'function') throw new TypeError('loadStations is required');
  async function stationsForCity(city) {
    const key = String(city || '').trim().toLowerCase();
    const cached = stationCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const value = await loadStations(city);
    stationCache.set(key, { value, expiresAt: Date.now() + STATION_CACHE_TTL_MS });
    return value;
  }

  return {
    async findNearestMetroRoutes({ latitude, longitude, city, limit = 2, candidateLimit = 6 }) {
      const point = { latitude: Number(latitude), longitude: Number(longitude) };
      if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return [];
      const candidates = selectCandidates(await stationsForCity(city), point, candidateLimit);
      const routed = await inBatches(candidates, 2, async station => {
        try {
          const result = await cachedRoute(router, { latitude: Number(station.latitude), longitude: Number(station.longitude) }, point);
          if (!result) return { status: 'no_route' };
          return { status: 'ok', value: { stationId: station.id, name: String(station.name || ''), distanceM: result.distanceM, durationSec: result.durationSec } };
        } catch (error) {
          logger.warn('Metro route candidate failed', { stationId: station.id, code: error?.code || 'unavailable', status: error?.status || 503 });
          return { status: 'error' };
        }
      });
      if (candidates.length && routed.every(result => result.status === 'error')) throw new MetroRoutingUnavailableError();
      return routed.filter(result => result.status === 'ok').map(result => result.value).sort((a, b) => a.distanceM - b.distanceM).slice(0, Math.max(1, Number(limit) || 2));
    },
  };
}

module.exports = { MetroRoutingUnavailableError, createMetroRoutingService, haversineDistanceM, selectCandidates, locationKey, _routeCache: routeCache, _stationCache: stationCache };
