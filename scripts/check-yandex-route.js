#!/usr/bin/env node

// Одноразовая проверка API «Получение деталей маршрута» Яндекс Карт.
// Скрипт читает API-ключ и signing secret из окружения/.env,
// формирует подписанный GET-запрос и выводит расширенную диагностику.
//
// ВНИМАНИЕ: для диагностики API-ключ и signing secret выводятся в логах полностью.

require('dotenv').config({ quiet: true });

const crypto = require('crypto');

const apiKey = process.env.YANDEX_ROUTING_API_KEY?.trim();
const signingSecret = process.env.YANDEX_ROUTING_SIGNING_SECRET?.trim();

const referer = 'https://petmama-test.kotocafe.ru/';

const origin = {
  name: 'Красная площадь',
  lat: 55.753544,
  lon: 37.621202,
};

const destination = {
  name: 'Москва, проспект Мира, 1',
  lat: 55.781899,
  lon: 37.632167,
};

if (!apiKey) {
  console.error('Не задан YANDEX_ROUTING_API_KEY.');
  console.error('Добавьте в .env строку: YANDEX_ROUTING_API_KEY=ваш_ключ');
  process.exitCode = 1;
  return;
}

if (!signingSecret) {
  console.error('Не задан YANDEX_ROUTING_SIGNING_SECRET.');
  console.error(
    'Добавьте в .env строку: YANDEX_ROUTING_SIGNING_SECRET=ваш_секрет'
  );
  process.exitCode = 1;
  return;
}

const params = new URLSearchParams({
  apikey: apiKey,
  waypoints: `${origin.lat},${origin.lon}|${destination.lat},${destination.lon}`,
  mode: 'walking',
});

const host = 'https://api.routing.yandex.net';
const path = '/v2/route';

// URL для подписи должен быть БЕЗ signature и БЕЗ host.
const unsignedPath = `${path}?${params.toString()}`;

// Signing secret Яндекс выдает в Base64URL.
// Сначала декодируем его в бинарный вид.
const secretBytes = Buffer.from(signingSecret, 'base64url');

// Обычная подпись WithoutTTL:
// base64url(HMAC_SHA256(signing_secret, URL))
const signature = crypto
  .createHmac('sha256', secretBytes)
  .update(unsignedPath)
  .digest('base64url');

// signature обязательно добавляем ПОСЛЕДНИМ параметром.
const requestUrl =
  `${host}${unsignedPath}&signature=${encodeURIComponent(signature)}`;

const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 20_000);

function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);

  return minutes < 60
    ? `${minutes} мин`
    : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

function logRequest() {
  console.log('=== SIGNATURE DEBUG ===');
  console.log(`Signing URL: ${unsignedPath}`);
  console.log(`API key: ${apiKey}`);
  console.log(`Signing secret: ${signingSecret}`);
  console.log(`Signing secret length: ${signingSecret.length}`);
  console.log(`Decoded secret length: ${secretBytes.length} bytes`);
  console.log(`Signature: ${signature}`);
  console.log('=======================');

  console.log('\n=== HTTP REQUEST ===');
  console.log('Method: GET');
  console.log(`URL: ${requestUrl}`);

  console.log('Headers:');
  console.log(
    JSON.stringify(
      {
        Accept: 'application/json',
        Referer: referer,
      },
      null,
      2
    )
  );

  console.log(`API key length: ${apiKey.length}`);
  console.log(`API key: ${apiKey}`);
  console.log(`Referer: ${referer}`);
  console.log(`Waypoints: ${params.get('waypoints')}`);
  console.log(`Mode: ${params.get('mode')}`);
  console.log(`Signature: ${signature}`);
  console.log('====================');
}

async function main() {
  try {
    logRequest();

    const startedAt = Date.now();

    const response = await fetch(requestUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Referer: referer,
      },
      signal: controller.signal,
    });

    const elapsedMs = Date.now() - startedAt;
    const rawBody = await response.text();

    let body = null;

    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = null;
    }

    console.log('\n=== HTTP RESPONSE ===');
    console.log(`Status: ${response.status} ${response.statusText}`);
    console.log(`Elapsed: ${elapsedMs} ms`);

    console.log('Headers:');
    console.log(
      JSON.stringify(
        Object.fromEntries(response.headers.entries()),
        null,
        2
      )
    );

    console.log('\n=== YANDEX RESPONSE BODY ===');

    if (body !== null) {
      console.log(JSON.stringify(body, null, 2));
    } else {
      console.log(rawBody || '<empty body>');
    }

    console.log('============================');

    if (!response.ok) {
      const details =
        Array.isArray(body?.errors)
          ? body.errors.join('; ')
          : body?.message ||
            body?.error?.message ||
            body?.error ||
            rawBody ||
            `HTTP ${response.status}`;

      throw new Error(`Яндекс API вернул ошибку: ${details}`);
    }

    const legs = body?.route?.legs;

    if (!Array.isArray(legs) || legs.some((leg) => leg.status !== 'OK')) {
      const details =
        Array.isArray(body?.errors)
          ? body.errors.join('; ')
          : 'Маршрут не был построен.';

      throw new Error(details);
    }

    const steps = legs.flatMap((leg) => leg.steps || []);

    const distanceMetres = steps.reduce(
      (total, step) => total + (step.length || 0),
      0
    );

    const durationSeconds = steps.reduce(
      (total, step) => total + (step.duration || 0),
      0
    );

    console.log('\n=== RESULT ===');
    console.log(`Маршрут: ${origin.name} → ${destination.name}`);
    console.log(`Расстояние: ${(distanceMetres / 1000).toFixed(1)} км`);
    console.log(`Время: ${formatDuration(durationSeconds)}`);
    console.log(`Пробки: ${body.traffic_type || 'не указано'}`);
  } catch (error) {
    console.error('\n=== ERROR ===');

    if (error.name === 'AbortError') {
      console.error(
        'Проверка маршрутизации не прошла: превышено время ожидания ответа (20 с).'
      );
    } else {
      console.error(
        `Проверка маршрутизации не прошла: ${error.message}`
      );

      if (error.stack) {
        console.error('\nStack trace:');
        console.error(error.stack);
      }
    }

    process.exitCode = 1;
  } finally {
    clearTimeout(timeout);
  }
}

main();