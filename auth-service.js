'use strict';
const crypto = require('crypto');
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
function createAuthService({ request, sendMail, now = () => new Date() }) {
  const ttl = () => Math.max(1, Number(process.env.MAGIC_LINK_TTL_MINUTES || 15));
  const days = () => Math.max(1, Number(process.env.SESSION_TTL_DAYS || 30));
  async function client(email) { const f = encodeURIComponent(JSON.stringify({ email_normalized: { _eq: email } })); return (await request(`/items/clients?fields=id,full_name,email,phone,pet_name&limit=1&filter=${f}`))?.[0] || null; }
  return {
    async requestMagicLink(value, returnTo = '') { const email = normalizeEmail(value); if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: true }; const c = await client(email); if (!c) return { ok: true }; const token = crypto.randomBytes(32).toString('base64url'); await request('/items/client_magic_links', { method: 'POST', body: JSON.stringify({ client_id: c.id, token_hash: hash(token), expires_at: new Date(now().getTime() + ttl() * 60000).toISOString(), used_at: null }) }); const safeReturn = /^\/(?:reviews|nannies\/[^/?#]+\/addreview)$/.test(returnTo) ? returnTo : '/order'; await sendMail?.({ to: email, url: `${String(process.env.SITE_URL || '').replace(/\/$/, '')}/auth/magic?token=${encodeURIComponent(token)}&returnTo=${encodeURIComponent(safeReturn)}` }); return { ok: true }; },
    async consume(token) { const f = encodeURIComponent(JSON.stringify({ token_hash: { _eq: hash(token) }, used_at: { _null: true }, expires_at: { _gt: now().toISOString() } })); const row = (await request(`/items/client_magic_links?fields=id,client_id&limit=1&filter=${f}`))?.[0]; if (!row) return null; await request(`/items/client_magic_links/${row.id}`, { method: 'PATCH', body: JSON.stringify({ used_at: now().toISOString() }) }); const sessionToken = crypto.randomBytes(32).toString('base64url'); await request('/items/client_sessions', { method: 'POST', body: JSON.stringify({ client_id: row.client_id, session_token_hash: hash(sessionToken), expires_at: new Date(now().getTime() + days() * 86400000).toISOString(), revoked_at: null }) }); return { sessionToken, clientId: row.client_id }; },
    async clientForSession(token) { if (!token) return null; const f = encodeURIComponent(JSON.stringify({ session_token_hash: { _eq: hash(token) }, revoked_at: { _null: true }, expires_at: { _gt: now().toISOString() } })); const s = (await request(`/items/client_sessions?fields=client_id&limit=1&filter=${f}`))?.[0]; if (!s) return null; return (await request(`/items/clients?fields=id,full_name,email,phone,pet_name&limit=1&filter[id][_eq]=${encodeURIComponent(s.client_id)}`))?.[0] || null; },
  };
}
module.exports = { createAuthService };
