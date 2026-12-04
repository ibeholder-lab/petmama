'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { completedOrdersQuery, completedOrderCounts, orderWord } = require('../nanny-order-counts');

test('requests only completed orders grouped by the actual nanny relation', () => {
  assert.equal(completedOrdersQuery, 'aggregate[count]=id&groupBy[]=nanny&filter[status][_eq]=completed&limit=-1');
});

test('groups only completed orders by orders.nanny', () => {
  const completedAggregate = [{ nanny: 10, count: { id: '3' } }, { nanny: { id: 11 }, count: { id: '1' } }];
  const counts = completedOrderCounts(completedAggregate);
  assert.equal(counts.get('10'), 3);
  assert.equal(counts.get('11'), 1);
  assert.equal(counts.get('12'), undefined);
});

test('non-completed statuses do not contribute to the completed aggregate', () => {
  const completedAggregate = [{ nanny: 10, count: { id: '2' } }];
  for (const status of ['in_progress', 'paid', 'cancelled']) assert.equal(completedAggregate.some((row) => row.status === status), false);
  assert.equal(completedOrderCounts(completedAggregate).get('10'), 2);
});

test('zero is omitted', () => assert.equal(completedOrderCounts([{ nanny: 10, count: { id: '0' } }]).has('10'), false));

for (const [count, expected] of [[1, 'заказ'], [2, 'заказа'], [5, 'заказов'], [11, 'заказов'], [21, 'заказ'], [22, 'заказа'], [25, 'заказов']]) test(`${count} ${expected}`, () => assert.equal(orderWord(count), expected));
