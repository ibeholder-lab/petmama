'use strict';

const completedOrdersQuery = 'aggregate[count]=id&groupBy[]=nanny&filter[status][_eq]=completed&limit=-1';

function relationId(value) {
  return value && typeof value === 'object' ? (value.id || null) : value || null;
}

function completedOrderCounts(rows) {
  const counts = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const nannyId = relationId(row.nanny);
    const count = Number(row?.count?.id ?? row?.count ?? 0);
    if (!nannyId || !Number.isFinite(count) || count <= 0) continue;
    counts.set(String(nannyId), count);
  }
  return counts;
}

function orderWord(count) {
  const value = Math.abs(Number(count) || 0);
  if (value % 100 >= 11 && value % 100 <= 14) return 'заказов';
  if (value % 10 === 1) return 'заказ';
  if (value % 10 >= 2 && value % 10 <= 4) return 'заказа';
  return 'заказов';
}

module.exports = { completedOrdersQuery, completedOrderCounts, orderWord };
