'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const pricing = require('../config/order-pricing');
const baseUrl = process.env.DIRECTUS_URL;
const headers = { Authorization: `Bearer ${process.env.DIRECTUS_TOKEN}`, 'content-type': 'application/json' };
async function request(pathname, init = {}) { const response = await fetch(baseUrl + pathname, { ...init, headers: { ...headers, ...(init.headers || {}) } }); const json = await response.json(); if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(json)}`); return json.data; }
async function client() { const phone = '79990009999'; const filter = encodeURIComponent(JSON.stringify({ phone_normalized: { _eq: phone } })); const rows = await request(`/items/clients?fields=id&limit=1&filter=${filter}`); if (rows[0]) return rows[0].id; return (await request('/items/clients', { method: 'POST', body: JSON.stringify({ full_name: 'TEST Schedule QA', phone: '+7 999 000-99-99', phone_normalized: phone, preferred_messenger: 'telegram', pet_name: 'Тест', comment: 'TEST only — schedule verification' }) })).id; }
const specs = [
  ['A daily 9', { startDate: '2026-10-01', endDate: '2026-10-09', visitsPerDay: '1', pets: '1', visitType: '20', scheduleMode: 'daily' }],
  ['B daily 10', { startDate: '2026-10-01', endDate: '2026-10-10', visitsPerDay: '1', pets: '1', visitType: '20', scheduleMode: 'daily' }],
  ['C every other', { startDate: '2026-10-01', endDate: '2026-10-07', visitsPerDay: '1', pets: '1', visitType: '20', scheduleMode: 'every_other_day' }],
  ['D custom', { startDate: '2026-10-01', endDate: '2026-10-09', visitsPerDay: '1', pets: '1', visitType: '20', scheduleMode: 'custom', dailySchedule: ['01','02','05','08'].map(day => ({ date: `2026-10-${day}`, visits: 1, services: [] })) }],
];
(async () => { const clientId = await client(); const result = []; for (const [label, input] of specs) { const calculation = pricing.calculate(input); const details = { _dispatch_test: true, name: `TEST ${label}`, petName: 'Тест', petSummary: 'Тестовый питомец', calculation: { normalized: calculation.normalized, result: calculation }, services: {} }; const order = await request('/items/orders', { method: 'POST', body: JSON.stringify({ client_id: clientId, city: 'Москва', street: 'TEST, не обслуживать', address_input: 'TEST, не обслуживать', address_formatted: 'TEST, не обслуживать', start_at: input.startDate, end_at: input.endDate, client_price: calculation.client_total, nanny_price: calculation.nanny_total, status: 'new', details }) }); result.push({ id: order.id, label, total: calculation.client_total, normalized: calculation.normalized }); } console.log(JSON.stringify(result)); })().catch(error => { console.error(error.message); process.exit(1); });
