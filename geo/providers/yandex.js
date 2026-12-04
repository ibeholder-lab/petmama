'use strict';

const { normalizeSuggestion, normalizeGeocoderMember, geocoderMembers } = require('../normalize');

class GeoProviderError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'GeoProviderError';
    this.code = code;
    this.status = status;
  }
}

function providerError(status) {
  if (status === 400) return new GeoProviderError('bad_request', 'Некорректный запрос адреса.', 400);
  if (status === 403) return new GeoProviderError('forbidden', 'Сервис адресов временно недоступен.', 503);
  if (status === 429) return new GeoProviderError('rate_limited', 'Слишком много запросов. Попробуйте немного позже.', 429);
  return new GeoProviderError('unavailable', 'Сервис адресов временно недоступен.', 503);
}

function createYandexProvider({ fetchImpl = global.fetch, timeoutMs = 4500 } = {}) {
  async function request(url) {
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new GeoProviderError('timeout', 'Сервис адресов не ответил вовремя.', 504);
      }
      throw new GeoProviderError('unavailable', 'Сервис адресов временно недоступен.', 503);
    }
    if (!response.ok) throw providerError(response.status);
    try {
      return await response.json();
    } catch {
      throw new GeoProviderError('unavailable', 'Сервис адресов вернул некорректный ответ.', 503);
    }
  }

  return {
    async suggest(text, options = {}) {
      const key = process.env.YANDEX_GEOSUGGEST_API_KEY;
      if (!key) throw new GeoProviderError('unavailable', 'Сервис адресов не настроен.', 503);
      const selectedCity = String(options.city || '').trim();
      const city = selectedCity === 'Ближнее Подмосковье' ? 'Московская область' : selectedCity;
      const query = city && !String(text).toLowerCase().includes(city.toLowerCase()) ? `${city}, ${text}` : String(text);
      const url = new URL('https://suggest-maps.yandex.ru/v1/suggest');
      url.search = new URLSearchParams({
        apikey: key, text: query, lang: 'ru', results: '5', highlight: '0',
        countries: 'ru', types: 'geo', print_address: '1', attrs: 'uri',
      });
      const payload = await request(url);
      return (payload.results || []).slice(0, 5).map(normalizeSuggestion);
    },

    async geocode(address) {
      const key = process.env.YANDEX_GEOCODER_API_KEY;
      if (!key) throw new GeoProviderError('unavailable', 'Сервис адресов не настроен.', 503);
      const value = typeof address === 'object' && address?.providerId ? address.providerId : String(address || '').trim();
      const url = new URL('https://geocode-maps.yandex.ru/v1/');
      const params = { apikey: key, lang: 'ru_RU', format: 'json', results: '5' };
      if (String(value).startsWith('ymapsbm')) params.uri = value;
      else params.geocode = value;
      url.search = new URLSearchParams(params);
      const payload = await request(url);
      return geocoderMembers(payload).map(normalizeGeocoderMember);
    },

    async reverse(latitude, longitude) {
      return this.geocode(`${Number(longitude)},${Number(latitude)}`);
    },
  };
}

module.exports = { GeoProviderError, createYandexProvider };
