'use strict';

function normalizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 11 && digits[0] === '8') digits = `7${digits.slice(1)}`;
  if (digits.length === 10) digits = `7${digits}`;
  if (!/^7\d{10}$/.test(digits)) throw new Error('Invalid phone');
  return `+${digits}`;
}

function createClientService({ request }) {
  if (!request) throw new Error('request is required');
  async function upsert({ fullName, phone, petName, comment }) {
    const phoneNormalized = normalizePhone(phone);
    const filter = encodeURIComponent(JSON.stringify({ phone_normalized: { _eq: phoneNormalized } }));
    const found = await request(`/items/clients?filter=${filter}&limit=1`);
    const data = { full_name: String(fullName || '').trim(), phone: String(phone || '').trim(), phone_normalized: phoneNormalized, pet_name: String(petName || '').trim(), comment: String(comment || '').trim() };
    if (found?.[0]) return { ...(await request(`/items/clients/${found[0].id}`, { method: 'PATCH', body: JSON.stringify(data) })), existed: true };
    try { return { ...(await request('/items/clients', { method: 'POST', body: JSON.stringify(data) })), existed: false }; }
    catch (error) { if (!/409|unique|duplicate/i.test(error.message)) throw error; const winner = await request(`/items/clients?filter=${filter}&limit=1`); if (!winner?.[0]) throw error; return { ...(await request(`/items/clients/${winner[0].id}`, { method: 'PATCH', body: JSON.stringify(data) })), existed: true }; }
  }
  return { upsert, normalizePhone };
}

module.exports = { createClientService, normalizePhone };