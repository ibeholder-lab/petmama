'use strict';

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

function shortName(value) {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
  return parts.length < 2 ? (parts[0] || 'Котоняня') : `${parts[1]} ${Array.from(parts[0])[0].toUpperCase()}.`;
}

function word(count, forms) {
  const value = Math.abs(Number(count) || 0);
  if (value % 100 >= 11 && value % 100 <= 14) return forms[2];
  if (value % 10 === 1) return forms[0];
  if (value % 10 >= 2 && value % 10 <= 4) return forms[1];
  return forms[2];
}

function renderNannyCard(nanny, options = {}) {
  const id = String(nanny.id || '');
  const name = shortName(nanny.name);
  const metroCount = Array.isArray(nanny.metro) ? nanny.metro.length : Number(nanny.metroCount) || 0;
  const orderCount = Number(nanny.completedOrders) || 0;
  const reviewList = Array.isArray(nanny.reviews) ? nanny.reviews : [];
  const reviewCount = Number.isFinite(Number(nanny.reviewCount)) ? Number(nanny.reviewCount) : reviewList.length;
  const review = nanny.cardReview || reviewList.find(item => item && item.published && item.text) || reviewList.find(item => item && item.text);
  const description = String(nanny.shortDescription || nanny.description || nanny.city || '');
  const photo = nanny.image ? `<img src="${escapeHtml(nanny.image)}" alt="${escapeHtml(name)}, котоняня Котомама" width="600" height="600" loading="${options.imageLoading || 'lazy'}" decoding="async" onerror="this.closest('.pm-nanny-card__photo').classList.add('is-fallback');this.remove()">` : '';
  const stats = [
    metroCount > 0 ? `<span>${metroCount} ${word(metroCount, ['станция метро', 'станции метро', 'станций метро'])}</span>` : '',
    orderCount > 0 ? `<span>${orderCount} ${word(orderCount, ['заказ', 'заказа', 'заказов'])}</span>` : '',
    reviewCount > 0 ? `<span>${reviewCount} ${word(reviewCount, ['отзыв', 'отзыва', 'отзывов'])}</span>` : '',
  ].join('');
  const reviewHtml = review?.text ? `<span class="pm-nanny-card__review"><strong>Отзыв</strong><span>${escapeHtml(review.text)}</span></span>` : '';
  return `<a class="pm-nanny-card${options.className ? ` ${escapeHtml(options.className)}` : ''}" href="/nannies/${encodeURIComponent(id)}" aria-label="Посмотреть анкету: ${escapeHtml(name)}"><span class="pm-nanny-card__photo">${photo}<b aria-hidden="true">↗</b></span><span class="pm-nanny-card__body">${stats ? `<span class="pm-nanny-card__stats">${stats}</span>` : ''}<strong class="pm-nanny-card__name">${escapeHtml(name)}</strong><span class="pm-nanny-card__description">${escapeHtml(description)}</span>${reviewHtml}</span></a>`;
}

module.exports = { renderNannyCard };
