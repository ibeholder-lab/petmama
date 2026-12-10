'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.price'), override: false, quiet: true });

const PRICE_CODES = ['BASE', 'VET', 'PLAY', 'ANIMALS', 'SECOND', 'KEYS', 'COMBFUR', 'CUTCLAWS'];
const INPUT_KEYS = new Set([
  'startDate', 'endDate', 'visitsPerDay', 'visitType', 'pets',
  'medicine', 'injections', 'vetTasks', 'grooming', 'claws',
  'pickupKeys', 'returnKeys', 'scheduleMode', 'dailySchedule',
]);
const SCHEDULE_MODES = Object.freeze(['daily', 'every_other_day', 'custom']);
const DAY_SERVICES = new Set(['medicine', 'injections', 'vetTasks', 'grooming', 'claws']);

class PricingValidationError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'PricingValidationError';
    this.status = 422;
    this.fields = fields;
  }
}

function loadPrice(prefix, code) {
  const key = `PRICE_CAT_${prefix}_${code}`;
  const raw = process.env[key];
  if (!/^\d+$/.test(String(raw || ''))) throw new Error(`Invalid or missing price setting: ${key}`);
  return Number(raw);
}

function loadPrices() {
  return Object.freeze({
    client: Object.freeze(Object.fromEntries(PRICE_CODES.map(code => [code, loadPrice('CLIENT', code)]))),
    nanny: Object.freeze(Object.fromEntries(PRICE_CODES.map(code => [code, loadPrice('NANNY', code)]))),
  });
}

const prices = loadPrices();

function parseDate(value, field) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new PricingValidationError('Проверьте даты заказа.', { [field]: 'Некорректная дата.' });
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new PricingValidationError('Проверьте даты заказа.', { [field]: 'Некорректная дата.' });
  }
  return date;
}

function parseChoice(value, allowed, field) {
  const text = String(value ?? '');
  if (!allowed.includes(text)) throw new PricingValidationError('Проверьте параметры расчёта.', { [field]: 'Недопустимое значение.' });
  return text;
}

function parseInteger(value, min, max, field) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new PricingValidationError('Проверьте параметры расчёта.', { [field]: `Допустимо целое число от ${min} до ${max}.` });
  }
  return number;
}

function parseBoolean(value, field) {
  if (value === undefined || value === null || value === '' || value === false || value === 'false' || value === '0') return false;
  if (value === true || value === 'true' || value === '1' || value === 'yes' || value === 'on') return true;
  throw new PricingValidationError('Проверьте параметры расчёта.', { [field]: 'Ожидается логическое значение.' });
}

function isoDate(date) { return date.toISOString().slice(0, 10); }

function calendarDates(start, end, step = 1) {
  const result = [];
  for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + step)) result.push(isoDate(date));
  return result;
}

function parseDay(day, start, end, field) {
  if (!day || typeof day !== 'object' || Array.isArray(day)) throw new PricingValidationError('Проверьте расписание заказа.', { [field]: 'Некорректный день.' });
  const date = parseDate(day.date, `${field}.date`);
  if (date < start || date > end) throw new PricingValidationError('Проверьте расписание заказа.', { [field]: 'Дата вне периода заказа.' });
  const visits = parseInteger(day.visits ?? 1, 1, 2, `${field}.visits`);
  const services = Array.isArray(day.services) ? day.services.map(String) : [];
  if (new Set(services).size !== services.length || services.some(service => !DAY_SERVICES.has(service))) {
    throw new PricingValidationError('Проверьте расписание заказа.', { [field]: 'Недопустимые услуги дня.' });
  }
  return { date: isoDate(date), visits, services, ...(services.includes('vetTasks') && String(day.vetTasksDetails || '').trim() ? { vetTasksDetails: String(day.vetTasksDetails).trim() } : {}) };
}

function defaultDay(date, input) {
  return { date, visits: input.visitsPerDay, services: [...DAY_SERVICES].filter(service => input[service] === true) };
}

function resolveDailySchedule({ start, end, scheduleMode, submitted, defaults }) {
  const generated = scheduleMode === 'every_other_day' ? calendarDates(start, end, 2) : calendarDates(start, end);
  if (scheduleMode === 'custom') {
    if (!Array.isArray(submitted) || !submitted.length) throw new PricingValidationError('Выберите хотя бы один день выхода.', { dailySchedule: 'Расписание не может быть пустым.' });
    const days = submitted.map((day, index) => parseDay(day, start, end, `dailySchedule.${index}`));
    const unique = new Set(days.map(day => day.date));
    if (unique.size !== days.length) throw new PricingValidationError('Проверьте расписание заказа.', { dailySchedule: 'Даты не должны повторяться.' });
    return days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const existing = new Map();
  if (Array.isArray(submitted)) {
    submitted.forEach((day, index) => {
      const parsed = parseDay(day, start, end, `dailySchedule.${index}`);
      if (existing.has(parsed.date)) throw new PricingValidationError('Проверьте расписание заказа.', { dailySchedule: 'Даты не должны повторяться.' });
      existing.set(parsed.date, parsed);
    });
  }
  return generated.map(date => existing.get(date) || defaultDay(date, defaults));
}

function normalize(input = {}, { rejectUnknown = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PricingValidationError('Ожидается объект параметров заказа.');
  if (rejectUnknown) {
    const unknown = Object.keys(input).filter(key => !INPUT_KEYS.has(key));
    if (unknown.length) throw new PricingValidationError('Переданы неизвестные параметры расчёта.', { unknown });
  }

  const start = parseDate(input.startDate, 'startDate');
  const end = parseDate(input.endDate, 'endDate');
  if (end < start) throw new PricingValidationError('Дата окончания не может быть раньше даты начала.', { endDate: 'Дата раньше начала заказа.' });
  const calendarDayCount = Math.round((end - start) / 86400000) + 1;
  if (calendarDayCount > 365) throw new PricingValidationError('Заказ не может быть длиннее 365 дней.', { endDate: 'Слишком большой период.' });

  const normalized = {
    startDate: String(input.startDate),
    endDate: String(input.endDate),
    visitsPerDay: Number(parseChoice(input.visitsPerDay, ['1', '2'], 'visitsPerDay')),
    visitType: parseChoice(input.visitType === undefined || input.visitType === '' ? '20' : input.visitType, ['20', '40'], 'visitType'),
    pets: parseInteger(input.pets, 1, 8, 'pets'),
  };
  for (const field of ['medicine', 'injections', 'vetTasks', 'grooming', 'claws', 'pickupKeys', 'returnKeys']) {
    normalized[field] = parseBoolean(input[field], field);
  }
  normalized.scheduleMode = input.scheduleMode === undefined || input.scheduleMode === null || input.scheduleMode === '' ? 'daily' : parseChoice(input.scheduleMode, SCHEDULE_MODES, 'scheduleMode');
  normalized.dailySchedule = resolveDailySchedule({ start, end, scheduleMode: normalized.scheduleMode, submitted: input.dailySchedule, defaults: normalized });
  normalized.days = normalized.dailySchedule.length;
  // Other veterinary instructions are agreed separately and are not priced automatically.
  normalized.visits = normalized.dailySchedule.reduce((sum, day) => sum + day.visits, 0);
  return Object.freeze(normalized);
}

function dailyItems(tariff, input, day, basePrice) {
  const items = [];
  const add = (code, title, amount) => { if (amount) items.push({ code, title, amount }); };
  add('care', 'Базовый визит', basePrice);
  if (day.visits === 2) add('second', 'Второй визит', tariff.SECOND);
  if (input.visitType === '40') add('play', 'Расширенный визит', tariff.PLAY * day.visits);
  if (input.pets > 5) add('animals', 'Питомцы сверх пяти', tariff.ANIMALS * (input.pets - 5) * day.visits);
  if (day.services.includes('medicine') || day.services.includes('injections')) add('vet', 'Ветеринарные задачи', tariff.VET * day.visits);
  if (day.services.includes('grooming')) add('combfur', 'Вычесать питомца', tariff.COMBFUR);
  if (day.services.includes('claws')) add('cutclaws', 'Подстричь когти', tariff.CUTCLAWS);
  return items;
}

function calculateSide(tariff, input, { client = false } = {}) {
  const breakdown = [];
  const add = (code, title, amount) => {
    if (amount) breakdown.push({ code, title, amount });
  };

  // The customer tariff is configured in .env.price. Do not apply a second,
  // stale short-order rate here: the configured client base price is 690 ₽
  // for every service day.
  const basePrice = tariff.BASE;
  const daily = input.dailySchedule.map(day => ({ date: day.date, visits: day.visits, items: dailyItems(tariff, input, day, basePrice) }));
  const byCode = new Map();
  for (const day of daily) for (const item of day.items) {
    const code = item.code === 'care' ? 'base' : item.code;
    const current = byCode.get(code) || { code, title: item.title, amount: 0 };
    current.amount += item.amount; byCode.set(code, current);
  }
  for (const item of byCode.values()) add(item.code, item.title, item.amount);
  if (input.pickupKeys) add('pickup_keys', 'Забрать ключи лично', tariff.KEYS);
  if (input.returnKeys) add('return_keys', 'Вернуть ключи лично', tariff.KEYS);
  return { total: breakdown.reduce((sum, item) => sum + item.amount, 0), breakdown, daily };
}

function calculate(input = {}, options = {}) {
  const normalized = normalize(input, options);
  const client = calculateSide(prices.client, normalized, { client: true });
  const nannyCalculated = calculateSide(prices.nanny, normalized);
  const oneDayPassThrough = normalized.days === 1;
  const nanny = oneDayPassThrough
    ? { total: client.total, breakdown: client.breakdown.map(item => ({ ...item })) }
    : nannyCalculated;

  return Object.freeze({
    client_total: client.total,
    nanny_total: nanny.total,
    client_breakdown: client.breakdown,
    nanny_breakdown: nanny.breakdown,
    client_daily_breakdown: client.daily,
    nanny_daily_breakdown: nanny.daily,
    normalized,
    nanny_rule: oneDayPassThrough ? 'one_day_client_total' : 'nanny_tariff',
  });
}

function toPublicResult(calculation) {
  return {
    client_total: calculation.client_total,
    breakdown: calculation.client_breakdown,
    // This is intentionally calculated on the server.  The first wizard step
    // shows an informational per-visit rate without reproducing tariff rules
    // in browser code.
    visit_rate: calculation.client_daily_breakdown[0]?.items.find(item => item.code === 'care')?.amount || null,
  };
}

module.exports = { PricingValidationError, PRICE_CODES, prices, normalize, calculate, toPublicResult, resolveDailySchedule };
