'use strict';

const path = require('path');

const reviews = require('./src/data/reviews.json');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[character]));
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[randomIndex]] = [result[randomIndex], result[index]];
  }
  return result;
}

function imageUrl(review) {
  return `/review-images/${encodeURIComponent(review.imageFile || '')}`;
}

function renderReviewsSection() {
  const cards = shuffle(reviews).slice(0, 6).map(review => `
    <article class="customer-review">
      <img class="customer-review-photo" src="${escapeHtml(imageUrl(review))}" alt="${escapeHtml(review.pet || 'Кошка клиента Котомамы')}" width="800" height="800" loading="lazy">
      <div class="customer-review-body">
        <p class="customer-review-text">«${escapeHtml(review.text)}»</p>
        <p class="customer-review-author"><strong>${escapeHtml(review.name)}</strong>${review.pet ? ` и ${escapeHtml(review.pet)}` : ''}</p>
      </div>
    </article>`).join('');

  return `
    <style>
      .customer-reviews{padding:88px 0;background:#f1e8df;color:#241f1b}
      .customer-reviews .calm-wrap{width:min(100% - 48px,1128px);margin:0 auto}
      .customer-reviews-heading{max-width:670px;margin-bottom:36px}
      .customer-reviews .eyebrow{margin:0 0 12px;color:#a76542;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
      .customer-reviews h2{margin:0;font-family:Georgia,"Times New Roman",serif;font-size:clamp(32px,4vw,48px);line-height:1.05;font-weight:400}
      .customer-reviews-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
      .customer-review{overflow:hidden;margin:0;border:1px solid rgba(36,31,27,.08);border-radius:16px;background:#fff}
      .customer-review-photo,.customer-review img{display:block;width:100%;height:auto;aspect-ratio:1/1;object-fit:cover}
      .customer-review-body{padding:19px 20px 21px}
      .customer-review-text{margin:0;font-size:15px;line-height:1.5}
      .customer-review-author{margin:16px 0 0;color:#766d66;font-size:13px}
      .customer-review-author strong{color:#241f1b}
      @media(max-width:620px){
        .customer-reviews{padding:56px 0}
        .customer-reviews .calm-wrap{width:calc(100% - 40px);max-width:430px}
        .customer-reviews-heading{margin-bottom:25px}
        .customer-reviews-grid{grid-auto-columns:78%;grid-auto-flow:column;grid-template-columns:none;grid-template-rows:repeat(2,auto);gap:12px;margin-right:-20px;padding:0 20px 4px 0;overflow-x:auto;-webkit-overflow-scrolling:touch;scroll-snap-type:x mandatory;scrollbar-width:none}
        .customer-reviews-grid::-webkit-scrollbar{display:none}
        .customer-review{scroll-snap-align:start}
        .customer-review-body{padding:15px 16px 17px}
        .customer-review-text{font-size:13px;line-height:1.45}
      }
    </style>
    <section class="calm-section customer-reviews" id="reviews" aria-labelledby="customer-reviews-title">
      <div class="calm-wrap">
        <div class="customer-reviews-heading">
          <p class="eyebrow">Отзывы клиентов</p>
          <h2 id="customer-reviews-title">Спокойно уезжать, когда кошка в заботливых руках</h2>
        </div>
        <div class="customer-reviews-grid">${cards}</div>
      </div>
    </section>`;
}

function injectReviewsSection(fragment) {
  const openingTag = '<section class="calm-section reports">';
  const start = fragment.indexOf(openingTag);
  if (start === -1) return fragment;

  const end = fragment.indexOf('</section>', start);
  if (end === -1) return fragment;

  return `${fragment.slice(0, start)}${renderReviewsSection()}${fragment.slice(end + '</section>'.length)}`;
}

function mountReviewImages(app, express) {
  app.use('/review-images', express.static(path.join(__dirname, 'src', 'data', 'review-images'), {
    maxAge: '7d',
    etag: true,
  }));
}

module.exports = { injectReviewsSection, mountReviewImages };
