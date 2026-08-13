'use strict';

// This UMD module is deliberately served to the browser too: both client and
// server calculate from exactly the same Tilda-derived pricing rules.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OrderPricing = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  const prices = Object.freeze({ visit20: 690, visit40: 890, extraPetPerVisit: 200, medicinePerVisit: 150, injectionsPerVisit: 200, groomingPerOrder: 200, clawsPerOrder: 200, pickupKeys: 500, returnKeys: 500 });
  const safeDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? new Date(`${value}T00:00:00`) : null;
  function daysBetween(start, end) {
    const from = safeDate(start), to = safeDate(end);
    if (!from || !to || to < from) return 1;
    return Math.max(1, Math.round((to - from) / 86400000) + 1);
  }
  function calculate(input = {}) {
    const days = daysBetween(input.startDate, input.endDate);
    const visitsPerDay = Number(input.visitsPerDay) === 2 ? 2 : 1;
    const visits = days * visitsPerDay;
    const visitPrice = input.visitType === '40' ? prices.visit40 : prices.visit20;
    const pets = Math.min(8, Math.max(1, Number(input.pets) || 1));
    const extras = [];
    const add = (key, label, amount) => { if (amount) extras.push({ key, label, amount }); };
    add('extraPets', 'Дополнительные питомцы', (pets - 1) * prices.extraPetPerVisit * visits);
    if (input.medicine) add('medicine', 'Дать таблетки', prices.medicinePerVisit * visits);
    if (input.injections) add('injections', 'Дать уколы', prices.injectionsPerVisit * visits);
    if (input.grooming) add('grooming', 'Вычесать питомца', prices.groomingPerOrder);
    if (input.claws) add('claws', 'Подстричь когти', prices.clawsPerOrder);
    if (input.pickupKeys) add('pickupKeys', 'Забрать ключи лично', prices.pickupKeys);
    if (input.returnKeys) add('returnKeys', 'Вернуть ключи лично', prices.returnKeys);
    const extrasTotal = extras.reduce((sum, item) => sum + item.amount, 0);
    return { days, visitsPerDay, visits, visitPrice, extras, extrasTotal, total: visits * visitPrice + extrasTotal };
  }
  return { prices, daysBetween, calculate };
}));
