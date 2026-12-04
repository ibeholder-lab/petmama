#!/usr/bin/env node

const { chromium } = require('playwright');

const TEST_URL = 'https://petmama-test.kotocafe.ru/order';
const ADDRESS = 'Москва, Ракетный бульвар, 11-2-113';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  page.on('console', msg => {
    console.log(`[browser:${msg.type()}] ${msg.text()}`);
  });

  page.on('pageerror', error => {
    console.error('\n=== PAGE ERROR ===');
    console.error('Message:', error.message);
    console.error('Stack:');
    console.error(error.stack);
  });

  page.on('request', request => {
    const url = request.url();

    if (url.includes('suggest-maps.yandex.ru')) {
      const headers = request.headers();

      console.log('\n=== YANDEX SUGGEST REQUEST ===');
      console.log('Method:', request.method());
      console.log('URL:', maskSensitiveUrl(url));
      console.log('Origin:', headers.origin || '<not set>');
      console.log('Referer:', headers.referer || '<not set>');
      console.log('Sec-Fetch-Site:', headers['sec-fetch-site'] || '<not set>');
      console.log('==============================');
    }
  });

  page.on('requestfailed', request => {
    const url = request.url();

    if (
      url.includes('yandex') ||
      url.includes('suggest-maps') ||
      url.includes('api-maps')
    ) {
      console.error('\n[YANDEX REQUEST FAILED]');
      console.error('Method:', request.method());
      console.error('URL:', maskSensitiveUrl(url));
      console.error('Failure:', request.failure());
    }
  });

  page.on('response', async response => {
    const url = response.url();

    if (
      url.includes('yandex') ||
      url.includes('suggest-maps') ||
      url.includes('api-maps')
    ) {
      console.log(
        `[YANDEX RESPONSE] ${response.status()} ${response.request().method()} ${maskSensitiveUrl(url)}`
      );

      if (url.includes('suggest-maps.yandex.ru')) {
        const headers = await response.allHeaders();

        console.log('\n=== YANDEX SUGGEST RESPONSE ===');
        console.log('Status:', response.status());
        console.log(
          'Access-Control-Allow-Origin:',
          headers['access-control-allow-origin'] || '<not set>'
        );
        console.log(
          'Access-Control-Allow-Credentials:',
          headers['access-control-allow-credentials'] || '<not set>'
        );
        console.log('Content-Type:', headers['content-type'] || '<not set>');
        console.log('================================');
      }
    }
  });

  try {
    console.log('=== OPEN PAGE ===');
    console.log('URL:', TEST_URL);
    console.log('Address:', ADDRESS);

    const response = await page.goto(TEST_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    console.log(
      'Page status:',
      response ? `${response.status()} ${response.statusText()}` : 'no response'
    );

    console.log('\n=== CONFIG ===');

    const configState = await page.evaluate(() => {
      const config = window.PETMAMA_CONFIG || {};

      return {
        hasPetmamaConfig: !!window.PETMAMA_CONFIG,
        configKeys: Object.keys(config),
        hasMapsApiKey: !!config.yandexMapsApiKey,
        hasSuggestApiKey: !!config.yandexSuggestApiKey,
        mapsKeyLength: config.yandexMapsApiKey?.length || 0,
        suggestKeyLength: config.yandexSuggestApiKey?.length || 0,
        ymapsBeforeInput: typeof window.ymaps,
      };
    });

    console.log(JSON.stringify(configState, null, 2));

    console.log('\n=== ADDRESS INPUT ===');

    const addressInput = page.locator(
      '#order-form input[name="address"], #order-form [name="address"]'
    ).first();

    await addressInput.waitFor({ state: 'visible', timeout: 10_000 });

    console.log('Address input found.');

    await addressInput.fill(ADDRESS);

    console.log('Address entered.');
    console.log('Waiting for lazy Yandex Maps loader...');

    try {
      await page.waitForFunction(
        () => typeof window.ymaps === 'object',
        null,
        { timeout: 20_000 }
      );

      console.log('window.ymaps loaded.');
    } catch {
      console.error('window.ymaps did not load.');

      const scripts = await page.evaluate(() =>
        Array.from(document.scripts)
          .map(script => script.src)
          .filter(Boolean)
      );

      console.log('\n=== SCRIPT TAGS ===');

      for (const src of scripts) {
        console.log(maskSensitiveUrl(src));
      }

      process.exitCode = 1;
      return;
    }

    console.log('\n=== YMAPS READY ===');

    const readyResult = await page.evaluate(async () => {
      try {
        await window.ymaps.ready();

        return {
          ok: true,
          type: typeof window.ymaps,
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            name: error?.name || null,
            message: error?.message || String(error),
            stack: error?.stack || null,
          },
        };
      }
    });

    console.log(JSON.stringify(readyResult, null, 2));

    if (!readyResult.ok) {
      process.exitCode = 1;
      return;
    }

    console.log('\n=== SUGGEST TEST ===');

    const suggestResult = await page.evaluate(async address => {
      try {
        const results = await window.ymaps.suggest(address, { results: 7 });

        const list = Array.isArray(results)
          ? results
          : Object.values(results || {}).filter(
              item => item && typeof item === 'object' && item.value
            );

        return {
          ok: true,
          count: list.length,
          suggestions: list.map(item => ({
            value: item.value || null,
            displayName: item.displayName || null,
          })),
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            name: error?.name || null,
            message: error?.message || String(error),
            stack: error?.stack || null,
          },
        };
      }
    }, ADDRESS);

    console.log(JSON.stringify(suggestResult, null, 2));

    if (!suggestResult.ok || !suggestResult.suggestions?.length) {
      console.error('\nSuggest failed or returned no results.');
      process.exitCode = 1;
      return;
    }

    const selected =
      suggestResult.suggestions.find(item =>
        /ракетн/i.test(item.value || '')
      ) || suggestResult.suggestions[0];

    console.log('\n=== SELECTED SUGGESTION ===');
    console.log(JSON.stringify(selected, null, 2));

    console.log('\n=== GEOCODE TEST ===');

    const geocodeResult = await page.evaluate(async selectedAddress => {
      try {
        const result = await window.ymaps.geocode(selectedAddress, {
          results: 1,
        });

        const object = result.geoObjects.get(0);

        if (!object) {
          return {
            ok: false,
            error: {
              message: 'Yandex geocode returned no objects',
            },
          };
        }

        const coordinates = object.geometry.getCoordinates();

        return {
          ok: true,
          requestedAddress: selectedAddress,
          name:
            object.getAddressLine?.() ||
            object.properties.get('name') ||
            null,
          description:
            object.properties.get('description') || null,
          coordinates: {
            lat: coordinates[0],
            lon: coordinates[1],
          },
          precision:
            object.properties.get(
              'metaDataProperty.GeocoderMetaData.precision'
            ) || null,
          kind:
            object.properties.get(
              'metaDataProperty.GeocoderMetaData.kind'
            ) || null,
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            name: error?.name || null,
            message: error?.message || String(error),
            stack: error?.stack || null,
          },
        };
      }
    }, selected.value);

    console.log(JSON.stringify(geocodeResult, null, 2));

    if (!geocodeResult.ok) {
      process.exitCode = 1;
      return;
    }

    console.log('\n=== SUCCESS ===');
    console.log(`Address: ${geocodeResult.name}`);
    console.log(
      `Coordinates: ${geocodeResult.coordinates.lat}, ${geocodeResult.coordinates.lon}`
    );
  } catch (error) {
    console.error('\n=== PLAYWRIGHT ERROR ===');
    console.error(error.stack || error.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

function maskSensitiveUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);

    for (const key of [
      'apikey',
      'suggest_apikey',
      'key',
      'token',
      'signature',
    ]) {
      if (url.searchParams.has(key)) {
        const value = url.searchParams.get(key);

        url.searchParams.set(
          key,
          value && value.length > 8
            ? `${value.slice(0, 4)}***${value.slice(-4)}`
            : '***'
        );
      }
    }

    return url.toString();
  } catch {
    return rawUrl;
  }
}

main();