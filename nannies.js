'use strict';
const base = String(process.env.DIRECTUS_URL || '').replace(/\/$/, '');
const token = process.env.DIRECTUS_TOKEN;
class NannyDataError extends Error {}
function relationId(value) { return value && typeof value === 'object' ? (value.id || value.directus_files_id || null) : value || null; }
async function read(collection, parameters) {
  if (!base || !token) throw new NannyDataError('Directus configuration is unavailable');
  const url = new URL(base + '/items/' + collection);
  for (const [key, value] of Object.entries(parameters)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  let response;
  try { response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) }); }
  catch { throw new NannyDataError('Directus request failed'); }
  if (!response.ok) throw new NannyDataError('Directus returned ' + response.status);
  const payload = await response.json();
  return Array.isArray(payload.data) ? payload.data : [];
}
async function hydrate(rows) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id).join(',');
  const [photos, links] = await Promise.all([
    read('nanny_photos', { fields: 'nanny_id,is_main,file_id', sort: '-is_main,id', 'filter[nanny_id][_in]': ids }),
    read('nannies_metro_stations', { fields: 'nannies_id,metro_stations_id', 'filter[nannies_id][_in]': ids })
  ]);
  const stationIds = [...new Set(links.map((row) => relationId(row.metro_stations_id)).filter(Boolean))];
  const stations = stationIds.length ? await read('metro_stations', { fields: 'id,name', sort: 'name', 'filter[id][_in]': stationIds.join(',') }) : [];
  const stationNames = new Map(stations.map((row) => [String(row.id), row.name || '']));
  const byPhoto = new Map(), byMetro = new Map();
  for (const photo of photos) { const key = String(photo.nanny_id); byPhoto.set(key, [...(byPhoto.get(key) || []), photo]); }
  for (const link of links) { const name = stationNames.get(String(relationId(link.metro_stations_id))); if (name) { const key = String(link.nannies_id); byMetro.set(key, [...(byMetro.get(key) || []), name]); } }
  return rows.map((row) => {
    const ownPhotos = byPhoto.get(String(row.id)) || [];
    const photo = ownPhotos.find((item) => item.is_main) || ownPhotos[0];
    const file = photo && relationId(photo.file_id);
    return { id: row.id, name: row.name || '', shortDescription: row.short_description || '', fullDescription: row.full_description || '', completedOrders: Number(row.completed_orders) || 0, publicToken: row.public_token || '', photoUrl: file ? '/nanny-photo/' + encodeURIComponent(file) : null, metro: byMetro.get(String(row.id)) || [] };
  });
}
async function getAsset(fileId) { if (!base || !token) throw new NannyDataError('Directus configuration is unavailable'); let response; try { response = await fetch(base + '/assets/' + encodeURIComponent(fileId), { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10000) }); } catch { throw new NannyDataError('Directus asset request failed'); } if (!response.ok || !response.body) throw new NannyDataError('Directus asset returned ' + response.status); return { body: response.body, contentType: response.headers.get('content-type') || 'application/octet-stream' }; }
const fields = 'id,name,short_description,full_description,completed_orders,public_token,is_active';
async function listActiveNannies() { return hydrate(await read('nannies', { fields, sort: 'name', limit: '-1', 'filter[is_active][_eq]': 'true' })); }
async function getNannyByToken(publicToken) { const rows = await read('nannies', { fields, limit: '1', 'filter[public_token][_eq]': publicToken, 'filter[is_active][_eq]': 'true' }); return (await hydrate(rows))[0] || null; }
module.exports = { NannyDataError, getAsset, listActiveNannies, getNannyByToken };
