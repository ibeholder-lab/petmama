'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const pricing = require('../config/order-pricing');
const app = require('../app');

const input = {
  startDate: '2026-08-20', endDate: '2026-08-21', visitsPerDay: '2',
  visitType: '40', pets: '2', medicine: true, injections: false,
  vetTasks: false, grooming: true, claws: false, pickupKeys: false, returnKeys: true,
};

test('calculation API matches module and does not expose nanny amount', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order/calculate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const payload = await response.json();
  const direct = pricing.calculate(input);
  assert.equal(response.status, 200);
  assert.equal(payload.price.client_total, direct.client_total);
  assert.deepEqual(payload.price.breakdown, direct.client_breakdown);
  assert.equal(JSON.stringify(payload).includes('nanny'), false);
});

test('calculation API returns a clear validation error', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order/calculate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, endDate: '2026-08-19' }),
  });
  const payload = await response.json();
  assert.equal(response.status, 422);
  assert.equal(typeof payload.error, "string");
  assert.ok(payload.error.length > 0);
});

test('final order returns 422 for invalid pricing input before creating an order', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const response = await fetch(`http://127.0.0.1:${port}/api/order`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input, visitType: 'invalid', name: 'Тестовый клиент', phone: '+79991234567',
      email: 'test@example.com', address: 'Тестовая улица, 1', petName: 'Муся', petType: 'Кошка',
    }),
  });
  const payload = await response.json();
  assert.equal(response.status, 422);
  assert.equal(typeof payload.error, 'string');
  assert.ok(payload.error.length > 0);
});
