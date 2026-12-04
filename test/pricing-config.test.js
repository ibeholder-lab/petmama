'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');

test('all required environment tariffs are present, numeric and non-negative', () => {
  for (const side of ['client', 'nanny']) {
    assert.deepEqual(Object.keys(pricing.prices[side]).sort(), [...pricing.PRICE_CODES].sort());
    for (const code of pricing.PRICE_CODES) {
      const value = pricing.prices[side][code];
      assert.equal(typeof value, 'number', `${side}.${code}`);
      assert.ok(Number.isFinite(value) && value >= 0, `${side}.${code} must be non-negative`);
    }
  }
});
