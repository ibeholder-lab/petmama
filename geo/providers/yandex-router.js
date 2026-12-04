'use strict';

class RouterProviderError extends Error {
  constructor(code, status = 503) {
    super('Сервис маршрутов временно недоступен.');
    this.name = 'RouterProviderError';
    this.code = code;
    this.status = status;
  }
}

function errorForStatus(status) {
  if (status === 403 || status === 401) return new RouterProviderError('forbidden', 503);
  if (status === 429) return new RouterProviderError('rate_limited', 429);
  return new RouterProviderError('unavailable', 503);
}

function finiteCoordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeRoute(payload) {
  const leg = payload?.route?.legs?.[0];
  if (!leg || leg.status !== 'OK' || !Array.isArray(leg.steps)) return null;
  const totals = leg.steps.reduce((sum, step) => {
    const length = Number(step?.length);
    const duration = Number(step?.duration);
    if (!Number.isFinite(length) || length < 0 || !Number.isFinite(duration) || duration < 0) return sum;
    return { distanceM: sum.distanceM + length, durationSec: sum.durationSec + duration };
  }, { distanceM: 0, durationSec: 0 });
  if (totals.distanceM <= 0 || totals.durationSec <= 0) return null;
  return { distanceM: Math.round(totals.distanceM), durationSec: Math.round(totals.durationSec) };
}

function createYandexRouterProvider({ fetchImpl = global.fetch, timeoutMs = 5000 } = {}) {
  return {
    async walkingRoute({ from, to }) {
      // Older deployments use YANDEX_ROUTING_API_KEY; support both names so
      // the router remains available during the configuration migration.
      const key = process.env.YANDEX_ROUTER_API_KEY || process.env.YANDEX_ROUTING_API_KEY;
      if (!key) throw new RouterProviderError('unavailable', 503);
      const fromLatitude = finiteCoordinate(from?.latitude);
      const fromLongitude = finiteCoordinate(from?.longitude);
      const toLatitude = finiteCoordinate(to?.latitude);
      const toLongitude = finiteCoordinate(to?.longitude);
      if ([fromLatitude, fromLongitude, toLatitude, toLongitude].includes(null)) {
        throw new RouterProviderError('bad_coordinates', 422);
      }

      const url = new URL('https://api.routing.yandex.net/v2/route');
      url.search = new URLSearchParams({
        apikey: key,
        mode: 'walking',
        waypoints: `${fromLatitude},${fromLongitude}|${toLatitude},${toLongitude}`,
      });

      let response;
      try {
        response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new RouterProviderError('timeout', 504);
        throw new RouterProviderError('unavailable', 503);
      }
      if (!response.ok) throw errorForStatus(response.status);

      let payload;
      try { payload = await response.json(); } catch { throw new RouterProviderError('invalid_response', 503); }
      return normalizeRoute(payload);
    },
  };
}

module.exports = { RouterProviderError, createYandexRouterProvider, normalizeRoute };
