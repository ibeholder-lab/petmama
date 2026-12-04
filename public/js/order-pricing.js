'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.price'), override: false, quiet: true });

const PRICE_CODES = ['BASE', 'VET', 'PLAY', 'ANIMALS', 'SECOND', 'KEYS', 'COMBFUR', 'CUTCLAWS'];
const INPUT_KEYS = new Set([
  'startDate', 'endDate', 'visitsPerDay', 'visitType', 'pets',
  'medicine', 'injections', 'vetTasks', 'grooming', 'claws',
  'pickupKeys', 'returnKeys',
]);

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

function normalize(input = {}, { rejectUnknown = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PricingValidationError('Ожидается объект параметров заказа.');
  if (rejectUnknown) {
    const unknown = Object.keys(input).filter(key => !INPUT_KEYS.has(key));
    if (unknown.length) throw new PricingValidationError('Переданы неизвестные параметры расчёта.', { unknown });
  }

  const start = parseDate(input.startDate, 'startDate');
  const end = parseDate(input.endDate, 'endDate');
  if (end < start) throw new PricingValidationError('Дата окончания не может быть раньше даты начала.', { endDate: 'Дата раньше начала заказа.' });
  const days = Math.round((end - start) / 86400000) + 1;
  if (days > 365) throw new PricingValidationError('Заказ не может быть длиннее 365 дней.', { endDate: 'Слишком большой период.' });

  const normalized = {
    startDate: String(input.startDate),
    endDate: String(input.endDate),
    days,
    visitsPerDay: Number(parseChoice(input.visitsPerDay, ['1', '2'], 'visitsPerDay')),
    visitType: parseChoice(input.visitType, ['20', '40'], 'visitType'),
    pets: parseInteger(input.pets, 1, 8, 'pets'),
  };
  for (const field of ['medicine', 'injections', 'vetTasks', 'grooming', 'claws', 'pickupKeys', 'returnKeys']) {
    normalized[field] = parseBoolean(input[field], field);
  }
  // Other veterinary instructions are agreed separately and are not priced automatically.
  normalized.hasVetTask = normalized.medicine || normalized.injections;
  normalized.visits = normalized.days * normalized.visitsPerDay;
  return Object.freeze(normalized);
}

function calculateSide(tariff, input) {
  const breakdown = [];
  const add = (code, title, amount) => {
    if (amount) breakdown.push({ code, title, amount });
  };

  add('base', 'Базовые визиты', tariff.BASE * input.days);
  if (input.visitsPerDay === 2) add('second', 'Второй визит', tariff.SECOND * input.days);
  if (input.visitType === '40') add('play', 'Расширенный визит', tariff.PLAY * input.visits);
  if (input.pets > 5) add('animals', 'Животные сверх пяти', tariff.ANIMALS * (input.pets - 5) * input.visits);
  if (input.hasVetTask) add('vet', 'Ветеринарные задачи', tariff.VET * input.visits);
  if (input.grooming) add('combfur', 'Вычесать животное', tariff.COMBFUR);
  if (input.claws) add('cutclaws', 'Подстричь когти', tariff.CUTCLAWS);
  if (input.pickupKeys) add('pickup_keys', 'Забрать ключи лично', tariff.KEYS);
  if (input.returnKeys) add('return_keys', 'Вернуть ключи лично', tariff.KEYS);

  return { total: breakdown.reduce((sum, item) => sum + item.amount, 0), breakdown };
}

function calculate(input = {}, options = {}) {
  const normalized = normalize(input, options);
  const client = calculateSide(prices.client, normalized);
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
    normalized,
    nanny_rule: oneDayPassThrough ? 'one_day_client_total' : 'nanny_tariff',
  });
}

function toPublicResult(calculation) {
  return {
    client_total: calculation.client_total,
    breakdown: calculation.client_breakdown,
  };
}

module.exports = { PricingValidationError, PRICE_CODES, prices, normalize, calculate, toPublicResult };
