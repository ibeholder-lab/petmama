'use strict';
require('dotenv').config();
const base = String(process.env.DIRECTUS_URL).replace(/\/$/, '');
const headers = { Authorization: `Bearer ${process.env.DIRECTUS_TOKEN}`, 'Content-Type': 'application/json' };
async function api(path, method = 'GET', body) { const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) }); if (r.status === 404) return null; const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(x)}`); return x.data; }
async function field(collection, field, type, schema = {}) { const exists = await api(`/fields/${collection}/${field}`); if (!exists) await api(`/fields/${collection}`, 'POST', { field, type, schema }); }
(async () => {
  if (!await api('/collections/clients')) await api('/collections', 'POST', { collection: 'clients', meta: { icon: 'person', note: 'Клиенты Петмамы' }, schema: {} });
  await field('clients', 'id', 'integer', { is_primary_key: true, has_auto_increment: true });
  for (const name of ['full_name','phone','phone_normalized','preferred_messenger','telegram_username','telegram_user_id','telegram_chat_id','pet_name','comment']) await field('clients', name, name === 'comment' ? 'text' : 'string', name === 'phone_normalized' ? { is_unique: true } : {});
  await field('clients', 'date_created', 'timestamp', { is_nullable: true }); await field('clients', 'date_updated', 'timestamp', { is_nullable: true });
  await field('orders', 'client_id', 'integer', { is_nullable: true });
  const relations = await api('/relations?limit=-1');
  if (!(relations || []).some(r => r.collection === 'orders' && r.field === 'client_id')) await api('/relations', 'POST', { collection: 'orders', field: 'client_id', related_collection: 'clients', schema: { on_delete: 'SET NULL' } });
  console.log('clients schema ready');
})().catch(e => { console.error(e.message); process.exit(1); });
