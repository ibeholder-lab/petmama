'use strict';

const pricing = require('./config/order-pricing');
const geo = require('./geo');
const { locationKey } = require('./geo/routing');
const { createClientService } = require('./client-service');

const base = String(process.env.DIRECTUS_URL || '').replace(/\/$/, '');
const directusHeaders = {
  Authorization: `Bearer ${process.env.DIRECTUS_TOKEN || ''}`,
  'Content-Type': 'application/json',
};
const DETAIL_FIELDS = [
  'startDate', 'endDate', 'visitsPerDay', 'visitType', 'city', 'metroStationId',
  'address', 'petType', 'petTypeOther', 'pets', 'petName', 'petAge', 'character',
  'petDetails', 'pickupKeys', 'returnKeys', 'medicine', 'injections', 'vetTasks',
  'vetTasksDetails', 'extraTasksComment', 'grooming', 'claws', 'name', 'phone', 'email', 'comment',
];

class OrderValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OrderValidationError';
    this.status = 422;
  }
}

async function directusRequest(resource, options = {}) {
  if (!base || !process.env.DIRECTUS_TOKEN) throw new Error('Directus configuration is unavailable');
  const response = await fetch(`${base}${resource}`, { ...options, headers: directusHeaders });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Directus ${response.status}`);
  return payload.data;
}

async function publishOrder(orderId) {
  const url = process.env.NANNY_DISPATCH_INTERNAL_URL || 'http://127.0.0.1:3203/dispatch';
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }), signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) throw new Error(`Order dispatch failed: ${payload.code || response.status}`);
  return payload;
}

function safeLogValue(value) {
  if (Array.isArray(value)) return value.map(safeLogValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !/(token|password|secret|cookie|authorization|api[_-]?key)/i.test(key)).map(([key, item]) => [key, safeLogValue(item)]));
  return value;
}
async function writeOrderLog(request, orderId, eventType, payload, actor = {}) {
  return request('/items/order_log', { method: 'POST', body: JSON.stringify({ order_id: orderId, event_type: eventType, actor_type: actor.type || 'client', source: actor.source || 'petmama_order_form', ...safeLogValue(payload) }) });
}

async function loadMetroStations(city) {
  const params = new URLSearchParams({ fields: 'id,name,city,latitude,longitude,is_active,transport_type', limit: '-1' });
  const rows = await directusRequest(`/items/metro_stations?${params}`);
  const wantedCity = String(city || '').trim().toLowerCase();
  return (rows || []).filter(row => row.is_active !== false && String(row.transport_type || 'metro') === 'metro' && String(row.city || '').trim().toLowerCase() === wantedCity);
}

const defaultMetroRouting = geo.createMetroRoutingService({ loadStations: loadMetroStations });

function storedMetroRoutes(routes) {
  return (routes || []).map(route => ({
    station_id: route.stationId,
    name: route.name,
    distance_m: route.distanceM,
    duration_sec: route.durationSec,
  }));
}

function validateOrder(body) {
  const name = String(body.name || '').trim();
  const phone = String(body.phone || '').replace(/\D/g, '');
  const email = String(body.email || '').trim();
  if (
    body.website || name.length < 2 || phone.length < 10 ||
    !/^\S+@\S+\.\S+$/.test(email) || !String(body.address || '').trim() ||
    !String(body.petName || '').trim() ||
    (body.petType === 'Другое' && !String(body.petTypeOther || '').trim()) ||
    (body.vetTasks && !String(body.vetTasksDetails || '').trim())
  ) throw new OrderValidationError('Проверьте обязательные поля формы.');
  return { name, phone, email };
}

function matchesSelectedCity(selected, resolved) {
  const city = String(resolved.city || '').toLowerCase();
  const region = String(resolved.region || '').toLowerCase();
  if (selected === 'Москва') return city === 'москва';
  if (selected === 'Санкт-Петербург') return city === 'санкт-петербург';
  if (selected === 'Ближнее Подмосковье') return region.includes('московская область');
  return false;
}

function addressSearchContext(selected) {
  return selected === 'Ближнее Подмосковье' ? 'Московская область' : String(selected || '').trim();
}

function createOrdersService({
  request = directusRequest,
  calculate = pricing.calculate,
  publish = publishOrder,
  resolveAddress = geo.geocode,
  findNearestMetroRoutes = defaultMetroRouting.findNearestMetroRoutes,
  logger = console,
} = {}) {
  const clients = createClientService({ request });
  async function calculateAndSaveMetro(order, { force = false } = {}) {
    const key = locationKey(order);
    if (!force && order.nearest_metro_calculated_at && order.nearest_metro_location_key === key) {
      return { routes: order.nearest_metro_routes || [], skipped: true };
    }
    const routes = await findNearestMetroRoutes({ latitude: Number(order.latitude), longitude: Number(order.longitude), city: order.city, limit: 2 });
    const stored = storedMetroRoutes(routes);
    await request(`/items/orders/${encodeURIComponent(order.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        nearest_metro_routes: stored,
        nearest_metro_calculated_at: new Date().toISOString(),
        nearest_metro_location_key: key,
      }),
    });
    if (JSON.stringify(order.nearest_metro_routes || null) !== JSON.stringify(stored)) {
      await writeOrderLog(request, order.id, 'order_updated', { changes: { nearest_metro_routes: { old: order.nearest_metro_routes || null, new: stored } } }, { type: 'system', source: 'metro_routing' });
    }
    return { routes: stored, skipped: false };
  }

  async function recalculateMetro(orderId, { force = false } = {}) {
    const id = Number(orderId);
    if (!Number.isInteger(id) || id <= 0) throw new OrderValidationError('Заказ не найден.');
    const order = await request(`/items/orders/${encodeURIComponent(id)}?fields=id,city,latitude,longitude,nearest_metro_routes,nearest_metro_calculated_at,nearest_metro_location_key`);
    if (!order || !Number.isFinite(Number(order.latitude)) || !Number.isFinite(Number(order.longitude))) throw new OrderValidationError('У заказа нет подтверждённых координат.');
    return calculateAndSaveMetro(order, { force });
  }

  async function updateAddress(orderId, body = {}) {
    const city = String(body.city || '').trim();
    const address = String(body.address || '').trim();
    const geoResults = await resolveAddress(`${addressSearchContext(city)}, ${address}`);
    const resolvedAddress = geoResults.find(geo.isVerifiedHouse);
    if (!resolvedAddress || !matchesSelectedCity(city, resolvedAddress)) throw new OrderValidationError('Выберите точный адрес с номером дома в указанном городе.');
    const id = Number(orderId);
    const previous = await request(`/items/orders/${encodeURIComponent(id)}?fields=city,street,address_input,address_formatted,latitude,longitude`);
    const patch = {
      city,
      street: [resolvedAddress.street, resolvedAddress.house].filter(Boolean).join(', '),
      address_input: address,
      address_formatted: resolvedAddress.formattedAddress,
      latitude: resolvedAddress.latitude,
      longitude: resolvedAddress.longitude,
    };
    const changes = Object.fromEntries(Object.entries(patch).filter(([field, value]) => JSON.stringify(previous?.[field]) !== JSON.stringify(value)).map(([field, value]) => [field, { old: previous?.[field] ?? null, new: value }]));
    const order = await request(`/items/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (Object.keys(changes).length) await writeOrderLog(request, id, 'order_updated', { changes }, { type: 'dispatcher', source: 'dispatch_address' });
    try {
      return await calculateAndSaveMetro({ ...order, id, city, latitude: resolvedAddress.latitude, longitude: resolvedAddress.longitude });
    } catch (error) {
      logger.error('Order address saved but metro routing failed', { orderId: id, code: error?.code || 'unavailable' });
      return { routes: order?.nearest_metro_routes || [], skipped: false, pending: true };
    }
  }

  return {
    async create(body = {}) {
      const contact = validateOrder(body);
      const calculation = calculate(body);
      const geoResults = await resolveAddress(`${addressSearchContext(body.city)}, ${String(body.address || '').trim()}`);
      const resolvedAddress = geoResults.find(geo.isVerifiedHouse);
      if (!resolvedAddress || !matchesSelectedCity(body.city, resolvedAddress)) {
        throw new OrderValidationError('Выберите точный адрес с номером дома в указанном городе.');
      }
      let metro = null;
      if (body.metroStationId) {
        metro = await request(`/items/metro_stations/${encodeURIComponent(body.metroStationId)}`);
        if (!metro) throw new OrderValidationError('Станция метро не найдена.');
      }

      const safeDetails = Object.fromEntries(DETAIL_FIELDS.filter(field => body[field] !== undefined).map(field => [field, body[field]]));
      Object.assign(safeDetails, contact);
      const client = await clients.upsert({ fullName: contact.name, phone: contact.phone, petName: body.petName, comment: body.comment });
      // Store the contact selected by an existing client with the order as well.
      // The dispatch page can then render the contact action immediately, without
      // depending on a second client lookup being up to date.
      const clientContact = await request('/items/clients/' + client.id + '?fields=preferred_messenger,phone_normalized,telegram_username,telegram_user_id');
      if (clientContact?.preferred_messenger) {
        safeDetails.clientContact = {
          preferredMessenger: clientContact.preferred_messenger,
          phoneNormalized: clientContact.phone_normalized || contact.phone,
          telegramUsername: clientContact.telegram_username || null,
          telegramUserId: clientContact.telegram_user_id || null,
        };
      }
      safeDetails.calculation = {
        client_total: calculation.client_total,
        client_breakdown: calculation.client_breakdown,
        normalized: calculation.normalized,
      };

      const order = await request('/items/orders', {
        method: 'POST',
        body: JSON.stringify({
          city: body.city || '',
          street: [resolvedAddress.street, resolvedAddress.house].filter(Boolean).join(', '),
          address_input: String(body.address || '').trim(),
          address_formatted: resolvedAddress.formattedAddress,
          latitude: resolvedAddress.latitude,
          longitude: resolvedAddress.longitude,
          metro_station: metro?.id || null,
          metro_name: metro?.name || null,
          start_at: `${calculation.normalized.startDate}T00:00:00`,
          end_at: `${calculation.normalized.endDate}T23:59:59`,
          client_price: calculation.client_total,
          nanny_price: calculation.nanny_total,
          nanny: null,
          client_id: client.id,
          details: safeDetails,
          status: 'new',
        }),
      });
      await writeOrderLog(request, order.id, 'order_created', { snapshot: { ...order, details: safeDetails } });

      try {
        await calculateAndSaveMetro({
          id: order.id,
          city: body.city || '',
          latitude: resolvedAddress.latitude,
          longitude: resolvedAddress.longitude,
        }, { force: true });
      } catch (error) {
        logger.error('Order saved but metro routing failed', { orderId: order.id, code: error?.code || 'unavailable' });
      }

      let publication = null;
      try {
        publication = await publish(order.id);
      } catch (error) {
        console.error('Order saved but Telegram publication failed', { orderId: order.id, error: String(error?.message || error) });
      }

      return { order_id: order.id, client_id: client.id, communication_required: !clientContact?.preferred_messenger, price: calculation.client_total, telegram_published: Boolean(publication?.ok) };
    },
    recalculateMetro,
    updateAddress,
  };
}

const defaultService = createOrdersService();
module.exports = {
  OrderValidationError,
  createOrdersService,
  publishOrder,
  matchesSelectedCity,
  addressSearchContext,
  create: defaultService.create,
  recalculateMetro: defaultService.recalculateMetro,
  updateAddress: defaultService.updateAddress,
  loadMetroStations,
};
