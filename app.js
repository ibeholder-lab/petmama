'use strict';

require('dotenv').config({ quiet: true });

const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const fs = require('fs');
const path = require('path');
const orderPricing = require('./config/order-pricing');
const publicationQueue = require('./publication-queue');
const { createLegacyOrderQueue } = require('./legacy-order-queue');
const {
  injectReviewsSection,
  mountReviewImages,
} = require('./reviews');
const { renderHeader } = require('./views/header');
const { renderFooter } = require('./views/footer');
const { renderCatDay } = require('./views/cat-day');
const { renderHome } = require('./views/home');
const { renderNannyCard } = require('./views/nanny-card');
const { renderWhyUs2 } = require('./views/why-us2');
const { catDaySteps } = require('./views/cat-day-data');
const geo = require('./geo');
const { loadMetroStations } = require('./orders-service');
const { createAsyncTtlCache } = require("./nannies-cache");
const { completedOrdersQuery, completedOrderCounts, orderWord } = require('./nanny-order-counts');
const { renderMarkdownSafe } = require('./markdown');
const { createAuthService } = require('./auth-service');
const { registerClientReviews } = require('./client-reviews');
const { registerPublicReviews } = require('./public-reviews');

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const siteUrl = process.env.SITE_URL || 'https://petmama-test.kotocafe.ru';

mountReviewImages(app, express);

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.static('public', { maxAge: '7d', etag: true }));

const nav = [['/', 'Главная'], ['/about', 'О сервисе'], ['/nannies', 'Котоняни'], ['/prices', 'Цены'], ['/order', 'Заказать']];
const pages = {
  '/': { title: 'Котомама — котоняня на дом в Москве | Уход за кошкой во время отъезда', description: 'Заботливая котоняня для вашей кошки дома.' },
  '/about': { title: 'О сервисе Котомама — почему кошкам лучше дома, чем в зоогостинице', description: 'Котомама — сервис домашнего ухода за кошками в Москве: котоняня приходит к питомцу, пока вы в отъезде.' },
  '/why-us': { title: 'Почему Котомама — домашняя няня для кошки', description: 'Безопасная и бережная забота о кошке дома.' },
  '/nannies': { title: 'Котоняни Котомама — проверенные няни для кошек в Москве', description: 'Познакомьтесь с проверенными котонянями Котомама в Москве и выберите человека для бережного ухода за вашей кошкой дома.' },
  '/prices': { title: 'Стоимость няни для кошки в Москве — Котомама', description: 'Цены на услуги котоняни в Москве: домашние визиты, уход за кошкой, передача ключей и дополнительные услуги Котомама.' },
  '/reviews': { title: 'Отзывы | Котомама', description: 'Отзывы клиентов Котомама о домашних визитах котоняни, уходе за кошками и внимательном сервисе.' },
  '/order': { title: 'Заказать котоняню в Москве — расчет стоимости ухода за кошкой | Котомама', description: 'Рассчитайте стоимость ухода за кошкой и оставьте заявку на услуги котоняни Котомама в Москве.' },
  '/legals': { title: 'Правовая информация Котомама — договоры, оферта и конфиденциальность', description: 'Правовые документы Котомама: договоры, пользовательское соглашение, политика конфиденциальности и неразглашения.' },
};
const tariffs = [{ visits: 1, price: orderPricing.prices.visit20 }, { visits: 2, price: orderPricing.prices.visit40 }];
const esc = (value = '') => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function directusHeaders() {
  const token = String(process.env.DIRECTUS_TOKEN || '');
  return { Accept: 'application/json', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function directusRequest(pathname, options = {}) {
  const baseUrl = String(process.env.DIRECTUS_URL || '').replace(/\/$/, '');
  if (!baseUrl) throw new Error('Хранилище заказов временно недоступно.');
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers: { ...directusHeaders(), ...(options.headers || {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.errors?.[0]?.message || `Directus returned ${response.status}`);
  return payload.data;
}
const parseCookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(v => v.trim().split('=').map(decodeURIComponent)).filter(v => v.length === 2));
const sessionCookie = 'petmama_client_session';
async function sendMagicMail({ to, url }) { if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) return; const nodemailer = require('nodemailer'); const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined }); await transport.sendMail({ from: process.env.SMTP_FROM, to, subject: 'Вход в Петмаму', text: `Войти в Петмаму: ${url}` }); }
const auth = createAuthService({ request: directusRequest, sendMail: sendMagicMail });
async function authenticatedClient(req) { return auth.clientForSession(parseCookies(req)[sessionCookie]); }
async function clientDiscount(id) {
  if (!id) return 0;
  const client = await directusRequest(`/items/clients/${id}?fields=discount`);
  const saved = Number(client?.discount);
  if (Number.isFinite(saved) && saved > 0) return Math.max(0, Math.min(100, Math.round(saved)));
  const f = encodeURIComponent(JSON.stringify({ client_id: { _eq: id }, status: { _in: ['completed', 'done', 'closed'] } }));
  const rows = await directusRequest(`/items/orders?fields=id&limit=-1&filter=${f}`);
  return rows.length >= 10 ? 10 : rows.length >= 5 ? 5 : 0;
}
function applyClientDiscount(calculation, percent) {
  const discountPercent = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  const discountAmount = discountPercent ? Math.round(calculation.client_total * discountPercent / 100) : 0;
  return { ...calculation, client_total: calculation.client_total - discountAmount, client_discount_percent: discountPercent, client_discount_amount: discountAmount };
}

function normalizeClientPhone(value) { return String(value || '').replace(/\D/g, '').replace(/^8/, '7'); }
function isPhoneNormalizedUniqueConflict(error) {
  const message = String(error?.message || '');
  return /phone_normalized/i.test(message) && /(unique|duplicate|violates|has to be unique)/i.test(message);
}
async function findClientByPhone(phoneNormalized, request = directusRequest) {
  // Older imports kept a leading plus, while new clients use digits only.
  // Search both representations so a returning client never gets a second
  // record merely because the historical phone formatting differs.
  const variants = [...new Set([phoneNormalized, `+${phoneNormalized}`])];
  const filter = encodeURIComponent(JSON.stringify({ _or: variants.map((value) => ({ phone_normalized: { _eq: value } })) }));
  const clients = await request(`/items/clients?fields=id&limit=1&filter=${filter}`);
  const id = Number(clients?.[0]?.id);
  return id || null;
}
async function getOrCreateClient(body, request = directusRequest) {
  const phoneNormalized = normalizeClientPhone(body.phone);
  let clientId = await findClientByPhone(phoneNormalized, request);
  if (clientId) {
    if (body.preferredMessenger) await request(`/items/clients/${clientId}`, { method: 'PATCH', body: JSON.stringify({ preferred_messenger: body.preferredMessenger }) });
    return clientId;
  }
  const clientBody = { full_name: String(body.name).trim(), phone: String(body.phone).trim(), phone_normalized: phoneNormalized, preferred_messenger: body.preferredMessenger || null, pet_name: String(body.petName || '').trim(), comment: String(body.comment || '').trim() || null };
  try {
    const client = await request('/items/clients', { method: 'POST', body: JSON.stringify(clientBody) });
    clientId = Number(client?.id);
  } catch (error) {
    if (!isPhoneNormalizedUniqueConflict(error)) throw error;
    clientId = await findClientByPhone(phoneNormalized, request);
    if (!clientId) throw error;
  }
  if (!clientId) throw new Error('Не удалось сохранить данн�oе клиента.');
  return clientId;
}

async function savePublicOrder(body, calculation, options = {}) {
  const clientId = await getOrCreateClient(body);
  const details = {
    client: { name: String(body.name).trim(), phone: String(body.phone).trim(), email: String(body.email).trim(), preferredMessenger: body.preferredMessenger }, petName: String(body.petName).trim(), petType: body.petType, petTypeOther: body.petTypeOther || null, petAge: body.petAge || null, character: body.character || null, petDetails: body.petDetails || null, comment: body.comment || null,
    client_discount_percent: Number(calculation.client_discount_percent) || 0,
    client_discount_amount: Number(calculation.client_discount_amount) || 0,
    calculation: { normalized: calculation.normalized, result: calculation, client_discount_percent: Number(calculation.client_discount_percent) || 0, client_discount_amount: Number(calculation.client_discount_amount) || 0 },
    services: { medicine: body.medicine === true, injections: body.injections === true, vetTasks: body.vetTasks === true, vetTasksDetails: body.vetTasksDetails || null, grooming: body.grooming === true, claws: body.claws === true, pickupKeys: body.pickupKeys === true, returnKeys: body.returnKeys === true },
  };
  if (options.legacyMetadata) details.legacy = options.legacyMetadata;
  const metroStationId = Number(body.metroStationId);
  const order = await directusRequest('/items/orders', { method: 'POST', body: JSON.stringify({ client_id: clientId, city: String(body.city || 'Москва'), street: String(body.address).trim(), address_input: String(body.address).trim(), address_formatted: String(body.address).trim(), latitude: Number.isFinite(Number(body.addressLat)) ? Number(body.addressLat) : null, longitude: Number.isFinite(Number(body.addressLon)) ? Number(body.addressLon) : null, metro_station: Number.isInteger(metroStationId) && metroStationId > 0 ? metroStationId : null, metro_name: String(body.metro || '').trim() || null, start_at: body.startDate, end_at: body.endDate, client_price: calculation.client_total, nanny_price: calculation.nanny_total, status: 'new', legacy_order_id: options.legacyOrderId || null, details }) });
  return { ...order, client_id: clientId };
}

function legacyValidation(message) { const error = new Error(message); error.status = 422; return error; }
function normalizeLegacyDate(value) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(value || ''));
  if (!match) throw legacyValidation('Legacy date must use DD.MM.YYYY.');
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) throw legacyValidation('Invalid legacy date.');
  return `${year}-${month}-${day}`;
}
function mapLegacyOrder(payload = {}) {
  const client = payload.client || {}, order = payload.order || {}, services = order.services || {};
  const legacyOrderId = String(payload.legacy_order_id || '').trim();
  const fullAddress = String(order.address?.full || '').trim();
  const street = String(order.address?.street || '').trim(), house = String(order.address?.house || '').trim();
  const address = fullAddress || (street && house ? [street, house].join(', ') : '');
  if (payload.source !== 'legacy_order' || !legacyOrderId || legacyOrderId.length > 255 || !String(client.name || '').trim() || !String(client.phone || '').trim() || !String(client.email || '').trim() || !address) throw legacyValidation('Проверьте обязательные поля legacy-заказа.');
  const visitType = String(order.duration || '');
  if (!['20', '40'].includes(visitType)) throw legacyValidation('Legacy duration must be 20 or 40.');
  const petType = order.animal_type === 'cat' ? 'Кошка' : order.animal_type === 'dog' ? 'Собака' : 'Другое';
  if (petType === 'Другое') throw legacyValidation('Unsupported legacy animal type.');
  const scheduleMode = String(order.schedule_mode || 'daily').trim();
  const dailyServices = [...(services.vet_pills ? ['medicine'] : []), ...(services.vet_injection ? ['injections'] : []), ...(services.vet_other ? ['vetTasks'] : []), ...(services.combfur ? ['grooming'] : []), ...(services.cutclaws ? ['claws'] : [])];
  const body = {
    name: String(client.name).trim(), phone: String(client.phone).trim(), email: String(client.email).trim(),
    city: String(order.town || '').trim(), metro: String(order.metro || '').trim(), address,
    addressLat: order.address?.latitude, addressLon: order.address?.longitude,
    startDate: normalizeLegacyDate(order.date_from), endDate: normalizeLegacyDate(order.date_to), visitsPerDay: String(order.visits_per_day || ''), visitType,
    pets: String(order.animals_count || ''), petType, petName: '', comment: String(order.comments || ''),
    medicine: Boolean(services.vet_pills), injections: Boolean(services.vet_injection), vetTasks: Boolean(services.vet_other), vetTasksDetails: String(services.vet_details || ''),
    grooming: Boolean(services.combfur), claws: Boolean(services.cutclaws), pickupKeys: Boolean(services.keys), returnKeys: false, scheduleMode,
    ...(scheduleMode === 'custom' ? { dailySchedule: Array.isArray(order.visit_dates) ? order.visit_dates.map(date => ({ date: String(date), visits: Number(order.visits_per_day || 1), services: dailyServices, ...(services.vet_other && String(services.vet_details || '').trim() ? { vetTasksDetails: String(services.vet_details).trim() } : {}) })) : [] } : {}),
  };
  return { legacyOrderId, body, legacy: { source: 'petmama_old_order', source_version: Number(payload.source_version || 1), legacy_order_id: legacyOrderId, legacy_amount: Number(order.legacy_calculation?.amount), legacy_description: String(order.legacy_description || ''), legacy_description_for_nanny: String(order.legacy_description_for_nanny || ''), metro: body.metro || null, raw_service_flags: services } };
}

async function readLegacyImport(legacyOrderId) {
  const filter = encodeURIComponent(JSON.stringify({ legacy_order_id: { _eq: legacyOrderId } }));
  const rows = await directusRequest(`/items/orders?fields=id,client_id,legacy_order_id&limit=1&filter=${filter}`);
  return rows?.[0] || null;
}

async function processLegacyOrder(payload) {
  const mapped = mapLegacyOrder(payload);
  const calculation = orderPricing.calculate(mapped.body);
  const legacyAmount = mapped.legacy.legacy_amount;
  mapped.legacy.calculated_amount = calculation.client_total;
  mapped.legacy.amount_match = Number.isFinite(legacyAmount) && legacyAmount === calculation.client_total;
  const existing = await readLegacyImport(mapped.legacyOrderId);
  if (existing) return { duplicate: true, order_id: existing.id, client_id: existing.client_id, legacy_amount: legacyAmount, calculated_amount: calculation.client_total, amount_match: mapped.legacy.amount_match };
  try {
    const order = await savePublicOrder(mapped.body, calculation, { legacyOrderId: mapped.legacyOrderId, legacyMetadata: mapped.legacy });
    console.info('Legacy shadow order imported', { orderId: order.id, legacyOrderId: mapped.legacyOrderId, total: calculation.client_total });
    return { duplicate: false, order_id: order.id, client_id: order.client_id, legacy_amount: legacyAmount, calculated_amount: calculation.client_total, amount_match: mapped.legacy.amount_match };
  } catch (error) {
    if (mapped.legacyOrderId && /unique|duplicate/i.test(error.message)) {
      const duplicate = await readLegacyImport(mapped.legacyOrderId);
      if (duplicate) return { duplicate: true, order_id: duplicate.id, client_id: duplicate.client_id, legacy_amount: legacyAmount, calculated_amount: calculation.client_total, amount_match: mapped.legacy.amount_match };
    }
    throw error;
  }
}

let legacyOrderQueue = createLegacyOrderQueue({ baseDir: process.env.LEGACY_ORDER_QUEUE_DIR || path.join(__dirname, 'data', 'legacy-order-queue') });

async function publishOrderToDispatchChannel(orderId) {
  const response = await fetch('http://127.0.0.1:3202/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId }),
    signal: AbortSignal.timeout(5000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.error || result.code || `Order bot returned ${response.status}`);
  return result;
}

function renderYandexMetrika() {
  if (process.env.NODE_ENV !== 'production') return { head: '', body: '' };
  return {
    head: `<script>(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();for(var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return;}}k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");ym(83788810,"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true,webvisor:true});</script>`,
    body: '<noscript><div><img src="https://mc.yandex.ru/watch/83788810" style="position:absolute; left:-9999px;" alt="" /></div></noscript>',
  };
}

function layout(path, body, options = {}) {
  const meta = pages[path] || options;
  const title = meta.title || 'Котомама';
  const active = path === '/' ? '/' : path;
  const links = nav.map(([href, label]) => `<a href="${href}"${active === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title><meta name="description" content="${esc(meta.description || 'Котомама — бережный уход за кошками на дому.')}"><link rel="canonical" href="${siteUrl}${path}"><meta property="og:title" content="${esc(title)}"><meta property="og:type" content="website"><meta property="og:url" content="${siteUrl}${path}"><link rel="stylesheet" href="/css/site.css?v=legal-documents-20261220"><link rel="stylesheet" href="/css/header.css?v=header-geometry-contract-20260921"><link rel="stylesheet" href="/css/footer.css?v=footer-split-20260826a"><link rel="stylesheet" href="/css/pages/internal-page-rhythm.css?v=public-rhythm-20260923h">${options.head || ''}${renderYandexMetrika().head}</head><body${options.bodyClass ? ' class="' + esc(options.bodyClass) + '"' : ''}>${renderYandexMetrika().body}${options.skipLink === false ? '' : '<a class="skip" href="#main">К содержанию</a>'}${renderHeader()}${options.bodyIsMain ? body : '<main id="main" tabindex="-1">' + body + '</main>'}${renderFooter()}${options.siteScript === false ? '' : '<script src="/js/site.js?v=mobile-drawer-20260827c" defer></script>'}${options.order ? '<script src="/js/order.js" defer></script>' : ''}${options.profile ? '<script src="/js/nanny-profile.js?v=20260831e" defer></script>' : ''}</body></html>`;
}
const cta = '<a class="button" href="/order">Рассчитать стоимость</a>';
function hero(title, text, image = 'cat-care-hero.jpg') { return `<section class="hero"><div class="hero-copy"><h1>${title}</h1><p>${text}</p>${cta}</div><img src="/images/${image}" alt="Кошка дома" width="1200" height="800" fetchpriority="high"></section>`; }
function cards(items) { return `<section class="cards">${items.map(x => `<article><h2>${x[0]}</h2><p>${x[1]}</p></article>`).join('')}</section>`; }
const nannies = [
  { id: 'olga', name: 'Ольга', city: 'Москва', image: 'olga.jpeg', description: 'С кошками я на одной волне примерно 15 лет. Дома живут три кошечки, у каждой свой характер. Бережно следую привычному распорядку, внимательно отношусь к кормлению, чистоте лотка и настроению питомца.' },
  { id: 'lev', name: 'Лев', city: 'Москва', image: 'lev.jpeg', description: 'Имею дома кота и кошку, большой опыт ухода. Могу давать лекарства и вычёсывать, спокойно выполняю подробные инструкции хозяев и после визита отправляю понятный фотоотчёт.' },
  { id: 'natalia', name: 'Наталья', city: 'Москва', image: 'natalia.jpeg', description: 'Всегда в доме были кошечки. Буду рада позаботиться о питомце в привычной обстановке: накормить, поменять воду, убрать лоток, уделить время спокойному общению и сообщить, как прошёл визит.' },
];

function shortNannyName(fullName = '') {
  const parts = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] || 'Котоняня';
  return `${parts[1]} ${Array.from(parts[0])[0].toUpperCase()}.`;
}

function nannyImage(nanny) {
  if (!nanny.image) return '/images/tilda/logo.jpg';
  return /^(https?:\/\/|\/)/.test(nanny.image) ? nanny.image : `/images/nannies/${encodeURIComponent(nanny.image)}`;
}

function directusAsset(value) {
  const id = typeof value === 'object' && value ? (value.id || value.filename_disk) : value;
  return id ? `/nanny-photo/${encodeURIComponent(String(id))}` : '';
}

function normalizeNanny(row, photoByNanny = new Map(), detailsByNanny = new Map()) {
  const fullName = String(row.full_name || [row.first_name, row.last_name].filter(Boolean).join(' ') || row.name || '').trim();
  const image = directusAsset(row.photo || row.image || row.avatar || row.main_photo || photoByNanny.get(String(row.id)));
  const details = detailsByNanny.get(String(row.id)) || {};
  const shortDescription = String(row.short_description || row.description || row.biography || row.bio || row.about || row.profile || '');
  const fullDescription = String(row.full_description || '');
  return {
    petPhotos: details.petPhotos || [],
    id: String(row.id), name: fullName || 'Котоняня', city: String(row.city || row.location || 'Москва'), image,
    description: shortDescription, shortDescription, fullDescription,
    photos: details.photos || [], metro: details.metro || [], reviews: details.reviews || [],
  };
}

async function loadNanniesFromDirectus() {
  const baseUrl = String(process.env.DIRECTUS_URL || '').replace(/\/$/, '');
  // A nanny is public only while she explicitly accepts new orders.
  // Do not fall back to the static directory: its entries do not have a
  // current availability status.
  if (!baseUrl) return [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const headers = { Accept: 'application/json' };
    if (process.env.DIRECTUS_TOKEN) headers.Authorization = `Bearer ${process.env.DIRECTUS_TOKEN}`;
    const [response, photosResponse, metroLinksResponse, reviewsResponse, reviewImagesResponse, petMediaResponse, completedOrdersResponse] = await Promise.all([
      fetch(`${baseUrl}/items/nannies?fields=*&limit=-1&sort=id`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/nanny_photos?fields=*&limit=-1&sort=-is_main,id`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/nannies_metro_stations?fields=nannies_id,metro_stations_id&limit=-1`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/nanny_reviews?fields=id,nanny_id,client_name,pet_name,rating,review_text,review_date,review_screenshot,is_client_review,is_published&limit=-1&sort=-review_date,id`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/nanny_review_images?fields=review_id,file_id&limit=-1`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/nanny_pet_media?fields=nanny_id,file_id,media_type,created_at&limit=-1&sort=created_at,id`, { headers, signal: controller.signal }),
      fetch(`${baseUrl}/items/orders?${completedOrdersQuery}`, { headers, signal: controller.signal }),
    ]);
    if (!response.ok) throw new Error(`Directus returned ${response.status}`);
    const payload = await response.json();
    const photosPayload = photosResponse.ok ? await photosResponse.json() : { data: [] };
    const completedOrdersPayload = completedOrdersResponse.ok ? await completedOrdersResponse.json() : { data: [] };
    const completedOrdersByNanny = completedOrderCounts(completedOrdersPayload.data);
    const photoByNanny = new Map(), detailsByNanny = new Map();
    const detailFor = id => {
      const key = String(id);
      if (!detailsByNanny.has(key)) detailsByNanny.set(key, { photos: [], petPhotos: [], metro: [], reviews: [] });
      return detailsByNanny.get(key);
    };
    for (const photo of Array.isArray(photosPayload.data) ? photosPayload.data : []) {
      const nannyId = photo.nanny_id && typeof photo.nanny_id === 'object' ? photo.nanny_id.id : photo.nanny_id;
      const file = photo.file_id || photo.file || photo.image;
      if (!nannyId || !file) continue;
      if (!photoByNanny.has(String(nannyId))) photoByNanny.set(String(nannyId), file);
      detailFor(nannyId).photos.push(directusAsset(file));
    }
    const metroLinksPayload = metroLinksResponse.ok ? await metroLinksResponse.json() : { data: [] };
    const metroLinks = Array.isArray(metroLinksPayload.data) ? metroLinksPayload.data : [];
    const petMediaPayload = petMediaResponse.ok ? await petMediaResponse.json() : { data: [] };
    for (const media of Array.isArray(petMediaPayload.data) ? petMediaPayload.data : []) {
      const nannyId = media.nanny_id && typeof media.nanny_id === 'object' ? media.nanny_id.id : media.nanny_id;
      const fileId = media.file_id && typeof media.file_id === 'object' ? media.file_id.id : media.file_id;
      if (!nannyId || !fileId || media.media_type !== 'photo') continue;
      detailFor(nannyId).petPhotos.push(directusAsset(fileId));
    }
    const stationIds = [...new Set(metroLinks.map(link => {
      const station = link.metro_stations_id;
      return station && typeof station === 'object' ? station.id : station;
    }).filter(Boolean))];
    if (stationIds.length) {
      const stationsResponse = await fetch(`${baseUrl}/items/metro_stations?fields=id,name,line_name,line_color&limit=-1&filter[id][_in]=${encodeURIComponent(stationIds.join(','))}`, { headers, signal: controller.signal });
      const stationsPayload = stationsResponse.ok ? await stationsResponse.json() : { data: [] };
      const stationsById = new Map((Array.isArray(stationsPayload.data) ? stationsPayload.data : []).map(station => [String(station.id), station]));
      for (const link of metroLinks) {
        const nannyId = link.nannies_id && typeof link.nannies_id === 'object' ? link.nannies_id.id : link.nannies_id;
        const station = link.metro_stations_id && typeof link.metro_stations_id === 'object' ? link.metro_stations_id.id : link.metro_stations_id;
        const metroStation = stationsById.get(String(station));
        if (nannyId && metroStation) detailFor(nannyId).metro.push(metroStation);
      }
    }
    const reviewImagesPayload = reviewImagesResponse.ok ? await reviewImagesResponse.json() : { data: [] };
    const imagesByReview = new Map();
    for (const link of Array.isArray(reviewImagesPayload.data) ? reviewImagesPayload.data : []) {
      const reviewId = link.review_id && typeof link.review_id === 'object' ? link.review_id.id : link.review_id;
      const fileId = link.file_id && typeof link.file_id === 'object' ? link.file_id.id : link.file_id;
      if (!reviewId || !fileId) continue;
      const key = String(reviewId);
      if (!imagesByReview.has(key)) imagesByReview.set(key, []);
      imagesByReview.get(key).push(String(fileId));
    }
    const reviewsPayload = reviewsResponse.ok ? await reviewsResponse.json() : { data: [] };
    for (const review of Array.isArray(reviewsPayload.data) ? reviewsPayload.data : []) {
      const nannyId = review.nanny_id && typeof review.nanny_id === 'object' ? review.nanny_id.id : review.nanny_id;
      if (!nannyId || !review.review_text) continue;
      detailFor(nannyId).reviews.push({ clientName: String(review.client_name || 'Клиент'), petName: String(review.pet_name || ''), rating: Math.max(0, Math.min(5, Number(review.rating) || 0)), text: String(review.review_text), date: String(review.review_date || ''), clientReview: review.is_client_review === true, published: review.is_published === true, screenshot: directusAsset(review.review_screenshot), images: [...new Set(imagesByReview.get(String(review.id)) || [])] });
    }
    return Array.isArray(payload.data)
      ? payload.data.filter(row => row.is_active === true).map(row => ({ ...normalizeNanny(row, photoByNanny, detailsByNanny), completedOrders: completedOrdersByNanny.get(String(row.id)) || 0 })).filter(item => item.id && item.name !== 'Котоняня')
      : [];
  } catch (error) {
    console.warn('Nanny directory fallback:', error.message);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

const NANNIES_CACHE_TTL_MS = 60_000;
const loadNannies = createAsyncTtlCache(loadNanniesFromDirectus, { ttlMs: NANNIES_CACHE_TTL_MS }).get;
const compactNanniesStyles = `<style>.nannies-directory{padding:48px 0}.nannies-directory-heading{max-width:720px;margin-bottom:28px}.nannies-directory-heading>p:last-child{max-width:680px;margin-bottom:0;font-size:16px;line-height:1.45}.directory-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.nannies-directory .directory-card{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px;min-height:250px;padding:18px;overflow:hidden;border:1px solid rgba(36,31,27,.1);border-radius:16px;background:#fff;color:inherit;text-decoration:none;box-shadow:none}.nannies-directory .directory-card:hover{border-color:rgba(185,110,56,.38);background:#fffcf8}.nannies-directory .directory-card:focus-visible{outline:3px solid #b96e38;outline-offset:3px}.nannies-directory .directory-card-photo{position:relative;display:block;aspect-ratio:1/1;align-self:start;overflow:hidden;border-radius:12px;background:#efe6dd}.nannies-directory .directory-card-photo img{display:block;width:100%;height:100%;object-fit:cover}.nannies-directory .directory-card-photo.is-fallback::after,.nannies-directory .directory-card-photo:not(:has(img))::after{content:'Котомама';position:absolute;inset:0;display:grid;place-items:center;padding:16px;color:#8b7668;font:600 clamp(16px,1.5vw,22px)/1.05 Georgia,serif;text-align:center}.nannies-directory .directory-card-content{display:flex;flex-direction:column;min-width:0;padding:2px 0}.nannies-directory .directory-card-meta{display:flex;flex-wrap:wrap;gap:8px 14px;margin:0 0 11px;color:#766d66;font-size:13px;line-height:1.35}.nannies-directory .directory-card-metro{color:#9b5360}.nannies-directory .directory-card-reviews{color:#527a6b}.nannies-directory .directory-card-name{display:block;margin:0 0 10px;color:#251b18;font:600 clamp(24px,2.1vw,30px)/1.08 Georgia,serif}.nannies-directory .directory-card-description{display:-webkit-box;margin:0;overflow:hidden;color:#6c655f;font-size:15px;line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:3}.nannies-directory .directory-card-review{display:block;margin-top:14px;padding:11px 12px 12px;border:1px solid rgba(82,122,107,.16);border-radius:10px;background:#edf7f1;color:#4d6259}.nannies-directory .directory-card-review-title{display:flex;align-items:center;gap:6px;margin-bottom:5px;color:#3d6657;font-size:12px;font-weight:700;line-height:1.2}.nannies-directory .directory-card-review-title::before{content:'“';font:700 22px/.8 Georgia,serif}.nannies-directory .directory-card-review-text{display:-webkit-box;overflow:hidden;font-size:13px;line-height:1.4;-webkit-box-orient:vertical;-webkit-line-clamp:2}.nannies-directory .directory-card-more{display:inline-flex;align-items:center;gap:4px;margin-top:auto;padding-top:12px;color:#a15f40;font-size:13px;line-height:16px}.nannies-directory .directory-card-cta{display:none}@media(max-width:980px){.nannies-directory{padding-top:40px}.directory-grid{grid-template-columns:1fr}}@media(max-width:620px){.nannies-directory{width:calc(100% - 32px);padding:28px 0}.nannies-directory-heading{margin-bottom:20px}.nannies-directory-heading h1{font-size:clamp(32px,10vw,38px);margin-bottom:12px}.nannies-directory-heading>p:last-child{font-size:15px}.directory-grid{gap:14px}.nannies-directory .directory-card{grid-template-columns:1fr;gap:14px;padding:14px}.nannies-directory .directory-card-photo{width:100%;aspect-ratio:1/1}.nannies-directory .directory-card-content{padding:0}.nannies-directory .directory-card-meta{margin-bottom:9px}.nannies-directory .directory-card-name{font-size:26px}.nannies-directory .directory-card-more{padding-top:11px}}</style>`;

const mobileNanniesStyles = `<style>@media(max-width:620px){.nannies-directory{width:calc(100% - 24px);padding:28px 0}.directory-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.nannies-directory .directory-card{grid-template-columns:1fr;gap:9px;min-height:0;padding:9px;border-radius:13px}.nannies-directory .directory-card-photo{width:100%;aspect-ratio:1/1;border-radius:9px}.nannies-directory .directory-card-content{padding:0}.nannies-directory .directory-card-meta{flex-wrap:nowrap;gap:5px;margin-bottom:7px;font-size:10px;line-height:1.25}.nannies-directory .directory-card-metro,.nannies-directory .directory-card-reviews{min-width:0;padding:4px 5px;overflow:hidden;border-radius:999px;text-overflow:ellipsis;white-space:nowrap}.nannies-directory .directory-card-metro{background:#fbeced}.nannies-directory .directory-card-reviews{background:#eef7f1}.nannies-directory .directory-card-name{margin-bottom:7px;font-size:18px;line-height:1.1;overflow-wrap:anywhere}.nannies-directory .directory-card-description{font-size:12px;line-height:1.35}.nannies-directory .directory-card-review{margin-top:9px;padding:8px;border-radius:8px}.nannies-directory .directory-card-review-title{gap:4px;margin-bottom:3px;font-size:10px}.nannies-directory .directory-card-review-title::before{font-size:17px}.nannies-directory .directory-card-review-text{font-size:11px;line-height:1.3;-webkit-line-clamp:2}.nannies-directory .directory-card-more{align-self:flex-end;padding-top:7px;font-size:0;line-height:1}.nannies-directory .directory-card-more span{font-size:16px;line-height:1}}</style>`;

function nanniesPage(profiles) {
  const orderedProfiles = [...profiles].sort((left, right) => Number(Boolean(right.image)) - Number(Boolean(left.image)));
  const profileCards = orderedProfiles.map(nanny => renderNannyCard({
    ...nanny,
    cardReview: (nanny.reviews || []).find(review => review.published && review.text) || (nanny.reviews || []).find(review => review.text),
  })).join('');
  return `<section class="nannies-directory"><div class="nannies-directory-heading"><h1 class="page-title">Котоняни, которым можно доверять</h1><p>Познакомьтесь с теми, кто заботится о кошках дома. Подберём няню с учётом вашего района и особенностей питомца.</p></div><div class="pm-nanny-card-grid">${profileCards}</div></section>`;
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function homeNannyPreview(profiles) {
  const candidates = profiles.filter(nanny => nanny.image && String(nanny.description || '').trim());
  const withReviews = candidates.filter(nanny => nanny.reviews?.some(review => review.published && review.text));
  const withoutReviews = candidates.filter(nanny => !nanny.reviews?.some(review => review.published && review.text));
  return [...shuffle(withReviews), ...shuffle(withoutReviews)].slice(0, 4).map(nanny => ({
    ...nanny,
    cardReview: (nanny.reviews || []).find(review => review.published && review.text) || null,
  }));
}

function reviewImageUrl(assetId, width, format = '') {
  const base = `/nanny-photo/${encodeURIComponent(String(assetId))}?width=${width}`;
  return format ? `${base}&format=${format}` : base;
}
function reviewImagePicture(assetId, index) {
  const avif = [480, 768].map(width => `${reviewImageUrl(assetId, width, 'avif')} ${width}w`).join(', ');
  const webp = [480, 768].map(width => `${reviewImageUrl(assetId, width, 'webp')} ${width}w`).join(', ');
  const sizes = '(max-width: 700px) calc(100vw - 76px), (max-width: 1000px) 45vw, 420px';
  return `<picture><source type="image/avif" srcset="${avif}" sizes="${sizes}"><source type="image/webp" srcset="${webp}" sizes="${sizes}"><img src="${reviewImageUrl(assetId, 768)}" srcset="${reviewImageUrl(assetId, 480)} 480w, ${reviewImageUrl(assetId, 768)} 768w" sizes="${sizes}" width="384" height="384" alt="Фото к отзыву ${index + 1}" loading="lazy" decoding="async"></picture>`;
}

function nannyProfilePage(nanny) {
  const publicName = shortNannyName(nanny.name);
  const shortDescription = nanny.shortDescription || nanny.description || '';
  const petPhotos = [...new Set((nanny.petPhotos || []).filter(Boolean))];
  const galleryItems = (items, label, group) => items.map((url, index) => `<button class="nanny-gallery-item" type="button" data-nanny-photo="${esc(url)}" data-nanny-gallery="${group}" aria-label="Открыть ${label} ${index + 1}"><img src="${esc(url)}" alt="${esc(publicName)}: ${label} ${index + 1}" loading="lazy"></button>`).join('');
  const petVisible = petPhotos.slice(0, 6);
  const petGallerySection = petPhotos.length ? `<section class="nanny-profile-section" id="nanny-pets"><h2>С питомцами</h2><div class="nanny-photo-gallery nanny-pet-gallery">${galleryItems(petVisible, 'фотографию с питомцем', 'pets')}${petPhotos.length > 6 ? `<button class="nanny-gallery-more" type="button" data-nanny-gallery-more="pets">+${petPhotos.length - 6} фото</button>` : ''}</div><div class="nanny-gallery-source" data-nanny-gallery-source="pets" hidden>${galleryItems(petPhotos.slice(6), 'фотографию с питомцем', 'pets')}</div></section>` : '';
  const fullDescription = nanny.fullDescription || '';
  const metro = [...new Map((nanny.metro || []).filter(Boolean).map(station => [String(station.id || station.name), station])).values()];
  const photos = [...new Set((nanny.photos || []).filter(Boolean))];
  const formatDate = value => value ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${value}T00:00:00`)) : '';
  const aboutContent = fullDescription && fullDescription !== shortDescription ? renderMarkdownSafe(fullDescription) : renderMarkdownSafe(shortDescription);
  const metroGroups = [...metro.reduce((groups, station) => { const line = String(station.line_name || 'Другие станции'); if (!groups.has(line)) groups.set(line, { color: station.line_color || '', names: new Set() }); groups.get(line).names.add(String(station.name)); return groups; }, new Map()).entries()].sort(([a], [b]) => a.localeCompare(b, 'ru')).map(([line, group], index, groups) => `<li><span class="nanny-metro-line-color"${group.color ? ` style="--metro-line-color:${esc(group.color)}"` : ''} aria-hidden="true"></span><strong>${esc(line)} линия</strong> — ${[...group.names].sort((a, b) => a.localeCompare(b, 'ru')).map(esc).join(', ')}${index < groups.length - 1 ? ';' : ''}</li>`);
  const metroContent = metroGroups.length ? `<h3>Удобные станции метро</h3><ul class="nanny-metro-list">${metroGroups.join('')}</ul>` : '';
  const hasAboutContent = Boolean(aboutContent || metroContent);
  const fullDescriptionSection = hasAboutContent ? `<section class="nanny-profile-section nanny-about" id="nanny-about"><h2>О няне</h2><div class="nanny-description-markdown">${aboutContent}</div>${metroContent}</section>` : '';
  const gallerySection = photos.length ? `<section class="nanny-profile-section" id="nanny-photos"><h2>Фотографии</h2><div class="nanny-photo-gallery">${galleryItems(photos, 'фотографию няни', 'nanny')}</div></section>` : '';
  const reviewsSection = nanny.reviews?.length ? `<section class="nanny-profile-section nanny-reviews" id="nanny-reviews"><h2>Отзывы о няне</h2><div class="nanny-reviews-list">${nanny.reviews.map(review => `<article class="nanny-review${review.images?.length ? ' nanny-review-has-images' : ''}"><div class="nanny-review-head"><strong>${esc(review.clientName)}${review.petName ? ` · ${esc(review.petName)}` : ''}</strong>${review.rating ? `<span aria-label="Оценка: ${review.rating} из 5">${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}</span>` : ''}</div>${review.clientReview ? '<small class="client-review-mark">Отзыв клиента</small>' : ''}<p class="nanny-review-text">${esc(review.text)}</p><button class="nanny-review-more" type="button" hidden aria-expanded="false">Читать полностью</button>${review.date ? `<time datetime="${esc(review.date)}">${esc(formatDate(review.date))}</time>` : ''}${review.images?.length ? `<div class="nanny-review-images">${review.images.map((assetId, index) => reviewImagePicture(assetId, index)).join('')}</div>` : ''}${review.screenshot ? `<a class="nanny-review-proof" href="${esc(review.screenshot)}" target="_blank" rel="noopener">Скриншот отзыва</a>` : ''}</article>`).join('')}</div></section>` : '';
  const reviewsCta = nanny.reviews?.length ? `<p class="nanny-reviews-cta"><a class="nanny-add-review" href="/nannies/${encodeURIComponent(nanny.id)}/addreview">Оставить отзыв</a></p>` : '';
  let contents = `<nav class="nanny-profile-contents" aria-label="Навигация по анкете"><a href="#nanny-about">О няне</a>${photos.length ? '<a href="#nanny-photos">Фотографии</a>' : ''}${nanny.reviews?.length ? '<a href="#nanny-reviews">Отзывы</a>' : ''}${petPhotos.length ? '<a href="#nanny-pets">С питомцами</a>' : ''}</nav>`;
  if (!hasAboutContent) contents = contents.replace(new RegExp(String.fromCharCode(60,97,32,104,114,101,102,61,34) + "#nanny-about" + String.fromCharCode(34,62) + "[^<]*</a>"), String());
  return `<article class="nanny-profile"><p><a class="nanny-profile-back" href="/nannies">← Все котоняни</a></p><div class="nanny-profile-grid"><figure><img src="${nannyImage(nanny)}" alt="${esc(publicName)}, котоняня Котомама" width="800" height="800" onerror="this.onerror=null;this.src='/images/tilda/logo.jpg'"></figure><div><p class="eyebrow">Котоняня Котомама · ${esc(nanny.city)}</p><h1>${esc(publicName)}</h1><div class="nanny-profile-description nanny-description-markdown">${renderMarkdownSafe(shortDescription)}</div><a class="nanny-add-review" href="/nannies/${encodeURIComponent(nanny.id)}/addreview">Оставить отзыв</a></div></div>${contents}${fullDescriptionSection}${gallerySection}${reviewsSection}${reviewsCta}${petGallerySection}<dialog class="nanny-gallery-dialog" role="dialog" aria-modal="true" aria-label="Просмотр фотографий"><button class="nanny-gallery-prev" type="button" aria-label="Предыдущая фотография">‹</button><button class="nanny-gallery-close" type="button" aria-label="Закрыть">×</button><img alt=""><button class="nanny-gallery-next" type="button" aria-label="Следующая фотография">›</button></dialog></article>`;
}

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'petmama', environment: process.env.NODE_ENV || 'development' }));
app.get('/favicon.ico', (req, res) => res.redirect(302, '/images/tilda/logo.jpg'));
app.get('/js/order-pricing.js', (req, res) => res.type('application/javascript').sendFile(path.join(__dirname, 'config', 'order-pricing.js')));
app.get('/nanny-photo/:assetId', async (req, res, next) => {
  const baseUrl = String(process.env.DIRECTUS_URL || '').replace(/\/$/, '');
  if (!baseUrl) return res.sendStatus(404);
  try {
    const headers = {};
    if (process.env.DIRECTUS_TOKEN) headers.Authorization = `Bearer ${process.env.DIRECTUS_TOKEN}`;
    const params = new URLSearchParams();
    for (const key of ['width', 'height', 'fit', 'format', 'quality']) {
      const value = req.query[key];
      if (typeof value === 'string' && /^[a-z0-9-]+$/i.test(value)) params.set(key, value);
    }
    const query = params.toString();
    const upstream = await fetch(`${baseUrl}/assets/${encodeURIComponent(req.params.assetId)}${query ? `?${query}` : ''}`, { headers });
    if (!upstream.ok) return res.sendStatus(upstream.status === 404 ? 404 : 502);
    res.set('Cache-Control', 'public, max-age=86400');
    if (upstream.headers.get('content-type')) res.type(upstream.headers.get('content-type'));
    return res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    return next(error);
  }
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.get('/sitemap.xml', (req, res) => { const urls = Object.keys(pages).concat(['/nanny_client_contract','/confidentiality','/nanny_nda','/client_agreement','/nanny_agreement']); res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${siteUrl}${u}</loc></url>`).join('')}</urlset>`); });
async function loadHomeData() {
  const [profiles, reviews] = await Promise.all([loadNannies(), publicReviews.realPhotoReviews()]);
  return { homeNannies: homeNannyPreview(profiles), reviewsHtml: publicReviews.renderHomeSection(reviews) };
}
app.get('/', async (req, res, next) => {
  try {
    const data = await loadHomeData();
    return res.set('Cache-Control', 'no-store').send(layout('/', renderHome(data), {
      bodyClass: 'home-calm',
      bodyIsMain: true,
      skipLink: false,
      siteScript: false,
      head: '<link rel="icon" href="/images/tilda/logo.jpg"><link rel="stylesheet" href="/css/components/nanny-card.css?v=20260923f"><link rel="stylesheet" href="/css/home.css?v=home-mobile-rhythm-20260923e"><link rel="stylesheet" href="/css/pages/cat-day.css?v=cat-day-mobile-rhythm-20260923"><link rel="preload" as="image" href="/images/tilda/home-hero-cat-20260823-v2.webp?v=20260823-1920" fetchpriority="high">',
    }));
  } catch (error) { return next(error); }
});
app.get('/test/cat-day', (req, res) => res.send(layout('/test/cat-day', `<link rel="stylesheet" href="/css/pages/cat-day.css?v=cat-day-20260826c">${renderCatDay()}`, { title: 'День глазами кошки | Котомама' })));
app.get('/about', (req, res) => res.send(layout('/about', `${hero('Кошке лучше дома. Мы просто приходим в гости.', 'Вместо незнакомой переноски и гостиницы — привычный дом и внимательный человек.', 'cat-hero-window.jpg')}${cards([['Без переезда', 'Кошка остаётся на своей территории.'], ['Проверенные котоняни', 'Мы внимательно подходим к подбору исполнителей.'], ['Всегда на связи', 'Получайте новости и фотографии после визитов.']])}`)));
app.get('/why-us', (req, res) => res.send(layout('/why-us', `${renderWhyUs2()}`)));
app.get('/nannies', async (req, res, next) => {
  try {
    return res.send(layout('/nannies', '<link rel=stylesheet href=/css/components/nanny-card.css?v=20260923e><link rel=stylesheet href=/css/pages/nannies.css?v=nannies-split-20260920>' + nanniesPage(await loadNannies())));
  } catch (error) {
    return next(error);
  }
});
const publicReviews = registerPublicReviews(app, { directusRequest, layout, esc });
registerClientReviews(app, express, { directusRequest, authenticatedClient, loadNannies, layout, esc, shortNannyName, nannyImage });
app.get('/nannies/:id', async (req, res, next) => {
  try {
    const nanny = (await loadNannies()).find(item => item.id === req.params.id);
    if (!nanny) return next();
    const publicName = shortNannyName(nanny.name);
    return res.send(layout(`/nannies/${nanny.id}`, '<link rel=stylesheet href=/css/pages/nanny-profile.css?v=header-strip-20260921>' + nannyProfilePage(nanny), {
      title: `${publicName} — котоняня Котомама`,
      description: `Анкета котоняни ${publicName}.`,
      profile: true,
    }));
  } catch (error) {
    return next(error);
  }
});
function pricesPage() {
  const price = orderPricing.prices.client;
  const money = value => `${value} ₽`;
  const row = (icon, title, note, value, unit = '') => `<article class="price-row"><span class="price-icon">${icon}</span><div class="price-copy"><strong>${title}</strong>${note ? `<small>${note}</small>` : ''}</div><div class="price-cost">${value}${unit ? `<small>${unit}</small>` : ''}</div></article>`;
  return layout('/prices', `<link rel="stylesheet" href="/css/pages/prices.css?v=prices-split-20260826a"><section class="prices-page"><div class="prices-intro"><h1>Цены</h1><p>Прозрачные условия и честные цены.<br>Вы платите только за то, что действительно нужно вашему питомцу.</p></div><section class="prices-group"><h2>Основные услуги</h2><div class="prices-card">${row('⌂', '1 визит в день', 'Кормление, уборка, уход и внимание питомцу.', money(price.BASE), '/ день')}${row('◷', '40 минут', 'Больше внимания, общения, игр и подробный отчёт.', `+${money(price.PLAY)}`, '/ визит')}</div></section><section class="prices-group keys-transfer"><h2>Передача ключей</h2><p class="keys-transfer-note">Ключи обычно оставляют у соседей, консьержа или в согласованном месте. Если удобнее передать их лично, можно заказать отдельный выезд няни.</p><div class="prices-card">${row('⌘', 'Забрать ключи', '', money(price.KEYS), '/ заказ')}${row('⌘', 'Отдать ключи', '', money(price.KEYS), '/ заказ')}</div></section><section class="prices-group"><h2>Дополнительные услуги</h2><div class="prices-card">${row('⌁', 'Вычёсывание', 'Вычёсывание шерсти питомца.', money(price.COMBFUR), '/ заказ')}${row('+2', '2-й визит в день', 'Дополнительный визит няни в тот же день.', `+${money(price.SECOND)}`, '/ день')}${row('✂', 'Стрижка когтей', 'Аккуратная стрижка когтей питомца.', money(price.CUTCLAWS), '/ заказ')}${row('◒', 'Дать таблетку', 'Дать таблетки по инструкции владельца.', money(price.VET), '/ визит')}${row('✚', 'Сделать укол', 'Сделать укол по инструкции владельца.', money(price.VET), '/ визит')}${row('+', 'Другие ветеринарные назначения', 'Стоимость и детали согласуются отдельно.', 'По договорённости')}${row('♧', 'Полить цветы, покормить рыбок', 'Небольшие бытовые задачи во время визита.', 'Бесплатно')}${row('♟', 'С 6-го питомца', 'Доплата за каждого питомца сверх пяти.', `+${money(price.ANIMALS)}`, '/ питомца за визит')}</div></section><section class="prices-group"><div class="discounts"><h2>Скидки для постоянных клиентов</h2><div class="discount-list"><div><strong>Скидка 5%</strong><span>после 5-го заказа</span></div><div><strong>Скидка 10%</strong><span>после 10-го заказа</span></div></div></div></section><aside class="price-note"><strong>Важно</strong><br><span>Все услуги выполняются с любовью и заботой. Мы следуем вашим рекомендациям и поддерживаем привычный режим питомца.</span></aside></section>`);
}
app.get('/prices', (req, res) => res.send(pricesPage()));

function orderPage() {
  const select = (name, options, value) => `<select name="${name}" id="${name}">${options.map(([v, label]) => `<option value="${v}"${v === value ? ' selected' : ''}>${label}</option>`).join('')}</select>`;
  const choice = (name, value, title, note, checked = false) => `<label class="order-choice"><input type="${['visitType', 'preferredMessenger'].includes(name) ? 'radio' : 'checkbox'}" name="${name}" value="${value}"${checked ? ' checked' : ''}${name === 'preferredMessenger' && value === 'telegram' ? ' required' : ''}><span><strong>${title}</strong><small>${note}</small></span></label>`;
  const mapsConfig = JSON.stringify({ yandexMapsApiKey: String(process.env.YANDEX_MAPS_JS_API_KEY || '').trim(), yandexSuggestApiKey: String(process.env.YANDEX_GEOSUGGEST_API_KEY || '').trim() }).replace(/</g, '\u003c');
  const metrika = renderYandexMetrika();
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${pages['/order'].title}</title><link rel="icon" href="/images/tilda/logo.jpg"><link rel="stylesheet" href="/css/site.css?v=nanny-review-images-20260827b"><link rel="stylesheet" href="/css/header.css?v=header-strip-20260921"><link rel="stylesheet" href="/css/footer.css?v=footer-split-20260826a"><link rel="stylesheet" href="/css/pages/order.css?v=preferred-messenger-20260926"><link rel="stylesheet" href="/css/order-wizard.css?v=order-wizard-20260827-burger2"><script>window.PETMAMA_CONFIG=${mapsConfig};</script>${metrika.head}</head><body class="home-calm order-body order-wizard">${metrika.body}${renderHeader()}<main class="order-main"><section class="order-calculator calm-wrap"><form id="order-form" class="order-form" action="/api/order" novalidate><fieldset><h2>Когда приходить</h2><div class="order-fields two"><label>Дата начала<input name="startDate" type="date" required></label><label>Дата окончания<input name="endDate" type="date" required></label></div><label>Режим выходов${select('scheduleMode', [['daily','Ежедневно'],['every_other_day','Через день'],['custom','По графику']], 'daily')}</label><div id="schedule-days" class="schedule-days" hidden></div><label>Визитов в день${select('visitsPerDay', [['1','1 визит'],['2','2 визита']], '1')}</label></fieldset><fieldset><h2>Куда приходить</h2><div class="order-fields two"><label>Город${select('city', [['Москва','Москва'],['Санкт-Петербург','Санкт-Петербург'],['Ближнее Подмосковье','Ближнее Подмосковье']], 'Москва')}</label><input name="metro" type="hidden"><div class="metro-readonly"><span>Ближайшая станция метро</span><span data-metro-label>Определим после выбора адреса</span></div></div><div class="geo-field"><label>Улица и дом<input id="address" name="address" placeholder="Например: Тверская, 12" autocomplete="off" aria-autocomplete="list" aria-controls="address-suggestions" aria-expanded="false" required></label><input name="geoProviderId" type="hidden"><div id="address-suggestions" class="geo-suggestions" role="listbox" hidden></div><p class="geo-status" aria-live="polite"></p></div><p class="order-help">Сейчас нам нужен только адрес дома, чтобы подобрать ближайшего ситтера. Детали доступа в квартиру вы сможете передать выбранной няне после подтверждения заказа.</p></fieldset><fieldset><h2>О ком заботимся</h2><div class="order-fields two"><label>О ком заботимся${select('petType', [['Кошка','Кошка'],['Кролик','Кролик'],['Ёж','Ёж'],['Рыбки','Рыбки'],['Змея','Змея'],['Другое','Другое']], 'Кошка')}</label><label>Сколько животных дома${select('pets', Array.from({length:8}, (_, i) => [String(i+1), `${i+1} ${i === 0 ? 'животное' : 'животных'}`]), '1')}</label></div><div id="pet-type-other-slot"></div><div class="order-fields two"><label>Как зовут питомца<input name="petName" placeholder="Например: Муся" required></label></div></fieldset><fieldset><h2>Как знакомимся</h2><div class="meeting-text"><p>Перед началом заказа вы получите анкету няни: опыт, район работы и информацию о человеке, который будет приходить к животному.</p><p>До первого визита можно спокойно обсудить уход в мессенджере: кормление, лекарства, привычки животного и особенности доступа в квартиру.</p></div><p class="meeting-note">Ключи обычно оставляют у соседей, консьержа или в согласованном месте. Если удобнее передать их лично, можно заказать отдельный выезд няни.</p><div class="option-grid">${choice('pickupKeys','yes','Забрать ключи лично','+500 ₽')}${choice('returnKeys','yes','Вернуть ключи лично','+500 ₽')}</div></fieldset><fieldset><h2>Дополнительные задачи</h2><div class="visit-format"><h3>Длительность визита</h3><div class="option-grid">${choice('visitType','20','20 минут','Кормление, вода, чистка лотка и фотоотчёт',true)}${choice('visitType','40','40 минут','Больше внимания, общения, игр и подробный отчёт')}</div></div><div class="check-list">${choice('medicine','yes','Дать таблетки','+150 ₽ / визит')}${choice('injections','yes','Дать уколы','+200 ₽ / визит')}${choice('vetTasks','yes','Сделать ветеринарные назначения','Стоимость по согласованию')}<div id="vet-tasks-details-slot"></div>${choice('grooming','yes','Вычесать животное','+200 ₽ / заказ')}${choice('claws','yes','Подстричь когти','+200 ₽ / заказ')}</div></fieldset><fieldset><h2>Контакты</h2><div class="order-fields two"><label>Ваше имя<input name="name" autocomplete="name" required maxlength="100"></label><label>Телефон<input name="phone" inputmode="tel" autocomplete="tel" placeholder="+7 (___) ___-__-__" required></label></div><label>Почта<input name="email" type="email" inputmode="email" autocomplete="email" required placeholder="name@example.com"></label><div class="preferred-messenger"><span>Где удобнее связаться?</span><div class="option-grid">${choice('preferredMessenger','whatsapp','WhatsApp','')}${choice('preferredMessenger','telegram','Telegram','',true)}</div></div><label>Комментарий<textarea name="comment" placeholder="Расскажите про корм, лоток, лекарства или другие важные детали"></textarea></label><input class="trap" name="website" tabindex="-1" autocomplete="off"></fieldset></form><aside class="order-summary"><div class="summary-card"><span>Предварительно</span><strong data-total>0 ₽</strong><p data-summary>Выберите даты, чтобы увидеть расчет.</p><dl><div><dt>Дней заботы</dt><dd data-days>1</dd></div><div><dt>Всего визитов</dt><dd data-visits>1</dd></div><div><dt>Дополнительно</dt><dd data-extras>0 ₽</dd></div></dl><div data-breakdown class="extras-breakdown"></div><button class="calm-button" type="submit" form="order-form">Отправить заявку</button><p class="form-status" role="status" aria-live="polite"></p><small>Финальную стоимость подтвердит менеджер после проверки адреса и инструкций.</small></div></aside></section></main><div class="mobile-total-bar"><div><span>Предварительно</span><strong data-total>0 ₽</strong></div><button class="calm-button" type="submit" form="order-form">Отправить</button></div><script src="/js/site.js?v=mobile-drawer-20260827c" defer></script><script src="/js/order-pricing.js" defer></script><script src="/js/order.js?v=order-location-fields-20261007" defer></script></body></html>`;
}
app.get('/order', (req, res) => res.send(orderPage()
  .replaceAll('name="startDate" type="date" required', 'name="startDate" type="text" inputmode="numeric" autocomplete="off" placeholder="ДД.ММ.ГГГГ" pattern="\\d{2}\\.\\d{2}\\.\\d{4}" title="Введите дату в формате ДД.ММ.ГГГГ" required')
  .replaceAll('name="endDate" type="date" required', 'name="endDate" type="text" inputmode="numeric" autocomplete="off" placeholder="ДД.ММ.ГГГГ" pattern="\\d{2}\\.\\d{2}\\.\\d{4}" title="Введите дату в формате ДД.ММ.ГГГГ" required')
  .replaceAll('<script src="/js/order-pricing.js" defer></script>', '')
  .replaceAll('+500 ₽', `+${orderPricing.prices.client.KEYS} ₽ / заказ`)
  .replaceAll('+150 ₽ / визит', `+${orderPricing.prices.client.VET} ₽ / визит`)
  .replaceAll('+200 ₽ / визит', `+${orderPricing.prices.client.VET} ₽ / визит`)
  .replaceAll('Вычесать животное</strong><small>+200 ₽ / заказ', `Вычесать животное</strong><small>+${orderPricing.prices.client.COMBFUR} ₽ / заказ`)
  .replaceAll('Подстричь когти</strong><small>+200 ₽ / заказ', `Подстричь когти</strong><small>+${orderPricing.prices.client.CUTCLAWS} ₽ / заказ`)
  .replace('</main>', '<section class="order-success" id="order-success" hidden aria-labelledby="order-success-title"><div class="order-success-card"><span aria-hidden="true">✓</span><h1 id="order-success-title">Заявка отправлена</h1><p>Спасибо! Мы получили заказ.</p><p>Скоро свяжемся с вами и подберём котоняню.</p><a class="calm-button" href="/">Вернуться на главную</a></div></section></main>')
  .replace('order.css?v=preferred-messenger-20260926', 'order.css?v=order-success-20260926')
  .replace('/css/site.css?v=nanny-review-images-20260827b', '/css/site.css?v=legal-documents-20261220')
  .replace('</head>', `<meta name="description" content="${pages['/order'].description}"><link rel="canonical" href="${siteUrl}/order"></head>`)
  .replace('<script src="/js/order.js?v=order-location-fields-20261007" defer></script>', '<script src="/js/order-wizard.js?v=order-step-one-layout-discount-20261216" defer></script><script src="/js/order.js?v=order-location-fields-discount-20261216" defer></script>')));

const legal = {
  '/legals': ['Правовая информация', 'Здесь собраны документы, регулирующие работу сервиса Котомама.', [['/nanny_client_contract','Договор между клиентом и няней'],['/confidentiality','Политика конфиденциальности'],['/nanny_nda','Политика неразглашения'],['/client_agreement','Пользовательское соглашение'],['/nanny_agreement','Договор няни с платформой']]],
  '/nanny_client_contract': ['Договор между клиентом и няней', 'Условия оказания услуг по уходу за домашними животными.'],
  '/confidentiality': ['Политика конфиденциальности', 'Настоящая политика определяет порядок обработки информации, предоставленной пользователем сервиса.'],
  '/nanny_nda': ['ОБЯЗАТЕЛЬСТВО о неразглашении конфиденциальной информации (в том числе персональных данных)', 'Исполнитель обязуется не раскрывать сведения, полученные при оказании услуг.'],
  '/client_agreement': ['Пользовательское соглашение с владельцем домашнего животного', 'Условия использования сервиса Котомама и оформления заявок.'],
  '/nanny_agreement': ['Пользовательское соглашение с няней', 'Условия взаимодействия исполнителя с платформой Котомама.'],
};
const legalHtml = { '/nanny_client_contract': fs.readFileSync(path.join(__dirname, 'views', 'nanny-client-contract.html'), 'utf8'), '/confidentiality': fs.readFileSync(path.join(__dirname, 'views', 'confidentiality.html'), 'utf8'), '/client_agreement': fs.readFileSync(path.join(__dirname, 'views', 'client-agreement.html'), 'utf8'), '/nanny_nda': fs.readFileSync(path.join(__dirname, 'views', 'nanny-nda.html'), 'utf8'), '/nanny_agreement': fs.readFileSync(path.join(__dirname, 'views', 'nanny-agreement.html'), 'utf8') };
Object.entries(legal).forEach(([path, doc]) => app.get(path, (req, res) => { const extra = legalHtml[path] || (doc[2] ? `<ul class="legalDocuments">${doc[2].map(([href,label]) => `<li><a href="${href}">${label}<span aria-hidden="true">→</span></a></li>`).join('')}</ul>` : '<p>Полный текст документа предоставляется пользователю при оформлении услуги и является неотъемлемой частью условий сервиса.</p>'); const backLink = path === '/legals' ? '' : '<p><a href="/legals">← Правовая информация</a></p>'; res.send(layout(path, `<article class="legal">${backLink}<h1>${doc[0]}</h1><p>${doc[1]}</p>${extra}</article>`, { title: `${doc[0]} | Котомама`, description: doc[1] })); }));
app.post('/api/orders', (req, res) => { const name = String(req.body.name || '').trim(); const phone = String(req.body.phone || '').replace(/[^\d+]/g, ''); const visits = Number(req.body.visits); if (req.body.website || name.length < 2 || phone.replace(/\D/g, '').length < 10 || !tariffs.some(t => t.visits === visits)) return res.status(422).json({ error: 'Проверьте имя, телефон и количество визитов.' }); console.info('Order accepted', { visits, nameLength: name.length }); res.status(201).json({ ok: true, message: 'Заявка отправлена. Мы скоро свяжемся с вами.' }); });
app.post('/api/auth/magic-link', async (req, res) => { try { await auth.requestMagicLink(req.body?.email, req.body?.returnTo); } catch (error) { console.error('Magic link request failed', error.message); } res.json({ ok: true }); });
app.get('/auth/magic', async (req, res) => { try { const result = await auth.consume(req.query.token); if (!result) return res.status(400).send('Ссылка недействительна или устарела.'); res.cookie(sessionCookie, result.sessionToken, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 30 * 86400e3, path: '/' }); const returnTo = /^\/(?:reviews|nannies\/[^/?#]+\/addreview)$/.test(String(req.query.returnTo || '')) ? String(req.query.returnTo) : '/order'; res.redirect(returnTo); } catch { res.status(400).send('Ссылка недействительна или устарела.'); } });
app.get('/api/auth/me', async (req, res) => { try { const client = await authenticatedClient(req); if (!client) return res.status(401).json({ authenticated: false }); res.json({ authenticated: true, client: { name: client.full_name, email: client.email, phone: client.phone, petName: client.pet_name }, discountPercent: await clientDiscount(client.id) }); } catch { res.status(401).json({ authenticated: false }); } });
app.post('/api/order/calculate', async (req, res) => {
  const body = req.body || {};
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  const start = String(body.startDate || '');
  const end = String(body.endDate || '');
  if (!validDate(start) || !validDate(end) || new Date(`${end}T00:00:00`) < new Date(`${start}T00:00:00`)) {
    return res.status(422).json({ error: 'Укажите корректные даты визитов.' });
  }
  try {
    const calculation = orderPricing.calculate(body);
    let discountPercent = 0;
    try {
      const client = await authenticatedClient(req);
      const clientId = client?.id || await findClientByPhone(normalizeClientPhone(body.phone));
      discountPercent = await clientDiscount(clientId);
    } catch (error) {
      console.warn('Order calculation discount unavailable', error.message);
    }
    const discountAmount = Math.round(calculation.client_total * discountPercent / 100);
    return res.json({
      normalized: calculation.normalized,
      price: { ...orderPricing.toPublicResult(calculation), subtotal: calculation.client_total, discount_percent: discountPercent, discount_amount: discountAmount, client_total: calculation.client_total - discountAmount },
    });
  } catch (error) {
    return res.status(error.status || 422).json({ error: error.message || 'Не удалось рассчитать стоимость.' });
  }
});
app.get('/api/geo/suggest', async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    const city = String(req.query.city || '').trim();
    let suggestions;
    try {
      suggestions = await geo.suggest(query, { city });
    } catch {
      const matches = await geo.geocode([city, query].filter(Boolean).join(', '));
      suggestions = matches.map(item => ({ ...item, title: item.formattedAddress, subtitle: '', hasHouse: Boolean(item.house) }));
    }
    res.json({ suggestions });
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message || 'Сервис адресов временно недоступен.' });
  }
});
app.get('/api/metro/candidates', async (req, res) => {
  const latitude = Number(req.query.lat);
  const longitude = Number(req.query.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return res.status(422).json({ error: 'Некорректные координаты адреса.' });
  try {
    const stations = await loadMetroStations(req.query.city);
    const nearest = stations
      .map(station => ({ id: station.id, name: station.name, lat: Number(station.latitude), lon: Number(station.longitude) }))
      .filter(station => Number.isFinite(station.lat) && Number.isFinite(station.lon))
      .sort((a, b) => (a.lat - latitude) ** 2 + (a.lon - longitude) ** 2 - ((b.lat - latitude) ** 2 + (b.lon - longitude) ** 2))
      .slice(0, 5);
    res.json({ stations: nearest });
  } catch (error) {
    res.status(503).json({ error: 'Не удалось загрузить станции метро.' });
  }
});
app.post('/api/order', async (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const phone = String(body.phone || '').replace(/\D/g, '');
  const email = String(body.email || '').trim();
  const invalidDates = !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(body.endDate || '') || new Date(`${body.endDate}T00:00:00`) < new Date(`${body.startDate}T00:00:00`);
  const preferredMessenger = String(body.preferredMessenger || '').trim().toLowerCase();
  if (body.website || body.legalConsent !== 'accepted' || name.length < 2 || phone.length < 10 || !/^\S+@\S+\.\S+$/.test(email) || !String(body.address || '').trim() || !String(body.petName || '').trim() || invalidDates || !['whatsapp', 'telegram'].includes(preferredMessenger) || (body.petType === 'Другое' && !String(body.petTypeOther || '').trim()) || (body.vetTasks && !String(body.vetTasksDetails || '').trim())) return res.status(422).json({ error: 'Проверьте обязательные поля формы.' });
  body.preferredMessenger = preferredMessenger;
  try {
    const rawCalculation = orderPricing.calculate(body);
    const clientId = await findClientByPhone(normalizeClientPhone(body.phone));
    const calculation = applyClientDiscount(rawCalculation, await clientDiscount(clientId));
    const order = await savePublicOrder(body, calculation);
    console.info('Order accepted', { source: '/order', orderId: order.id, total: calculation.client_total, visits: calculation.normalized.visits });
    res.status(201).json({ ok: true, message: 'Заявка отправлена. Мы скоро свяжемся с вами.', calculation });
  } catch (error) {
    if (error instanceof orderPricing.PricingValidationError) return res.status(422).json({ error: error.message, fields: error.fields });
    console.error('Order save failed', { source: '/order', error: error.message });
    res.status(503).json({ error: 'Не удалось сохранить заявку. Попробуйте ещё раз позже.' });
  }
});
const legacyAllowedOrigin = 'https://petmama.kotocafe.ru';
function legacyCors(req, res, next) {
  if (req.get('origin') === legacyAllowedOrigin) {
    res.set('Access-Control-Allow-Origin', legacyAllowedOrigin);
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.vary('Origin');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
}
app.options('/api/legacy/orders', legacyCors);
app.post('/api/legacy/orders', legacyCors, async (req, res) => {
  try {
    const result = await processLegacyOrder(req.body || {});
    return res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
  } catch (error) {
    if (error.status === 422 || error instanceof orderPricing.PricingValidationError) return res.status(422).json({ error: error.message || 'Некорректный legacy-заказ.' });
    console.error('Legacy shadow order import failed', { error: error.message });
    return res.status(503).json({ error: 'Не удалось импортировать legacy-заказ.' });
  }
});
app.options('/api/legacy/order-events', legacyCors);
app.post('/api/legacy/order-events', legacyCors, async (req, res) => {
  try {
    const result = await legacyOrderQueue.enqueue(req.body);
    return res.status(202).json({ ok: true, duplicate: result.duplicate, state: result.state });
  } catch (error) {
    const status = error.status || 503;
    return res.status(status).json({ error: error.message || 'Не удалось принять legacy-заказ.' });
  }
});
app.use((req, res) => res.status(404).send(layout('/404', '<section class="simple"><h1>Страница не найдена</h1><p>Возможно, ссылка устарела.</p><a class="button" href="/">На главную</a></section>', { title: 'Страница не найдена | Котомама' })));
if (require.main === module) {
  app.listen(port, host, () => console.log(`PetMama listening on http://${host}:${port}`));
}

module.exports = app;
module.exports.mapLegacyOrder = mapLegacyOrder;
module.exports.normalizeLegacyDate = normalizeLegacyDate;

module.exports.getOrCreateClient = getOrCreateClient;
module.exports.processLegacyOrder = processLegacyOrder;
module.exports.setLegacyOrderQueue = queue => { legacyOrderQueue = queue; };
