'use strict';

function registerPublicReviews(app, deps) {
  const { directusRequest, layout, esc } = deps;
  const asset = id => `/nanny-photo/${encodeURIComponent(String(id))}?width=768`;
  const date = value => {
    const parsed = new Date(`${value}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(parsed);
  };
  // Fisher–Yates keeps each permutation equally likely, unlike a random sort
  // comparator, and does not mutate the cached source array.
  const shuffle = values => {
    const result = [...values];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const pick = Math.floor(Math.random() * (index + 1));
      [result[index], result[pick]] = [result[pick], result[index]];
    }
    return result;
  };
  async function publishedLinkedReviews() {
    const [reviews, images, nannyPhotos] = await Promise.all([
      directusRequest('/items/nanny_reviews?fields=id,nanny_id.id,nanny_id.name,client_name,pet_name,review_text,review_date,is_published&limit=-1&sort=-review_date,id'),
      directusRequest('/items/nanny_review_images?fields=review_id,file_id&limit=-1'),
      directusRequest('/items/nanny_photos?fields=nanny_id,file_id,is_main,id&limit=-1&sort=-is_main,id'),
    ]);
    const photos = new Map();
    for (const image of images || []) {
      if (!image.review_id || !image.file_id) continue;
      const key = String(image.review_id);
      if (!photos.has(key)) photos.set(key, []);
      photos.get(key).push(String(image.file_id));
    }
    const photosByNanny = new Map();
    for (const photo of nannyPhotos || []) {
      const nannyId = photo.nanny_id && typeof photo.nanny_id === 'object' ? photo.nanny_id.id : photo.nanny_id;
      if (!nannyId || !photo.file_id || photosByNanny.has(String(nannyId))) continue;
      photosByNanny.set(String(nannyId), String(photo.file_id));
    }
    return (reviews || []).filter(review => {
      const nanny = review.nanny_id;
      return Boolean(review.is_published) && nanny && typeof nanny === 'object' && nanny.id;
    }).map(review => {
      const nanny = review.nanny_id;
      return {
        ...review,
        nanny: { id: String(nanny.id), name: String(nanny.name || 'Котоняня'), photo: photosByNanny.get(String(nanny.id)) || '' },
        images: [...new Set(photos.get(String(review.id)) || [])],
      };
    });
  }
  function card(review) {
    const bodyId = `review-${review.id}`;
    const meta = [review.client_name, review.pet_name, date(review.review_date)].filter(Boolean).join(' · ');
    const image = review.images[0] ? `<img src="${asset(review.images[0])}" alt="Фото к отзыву" width="768" height="500" loading="lazy" decoding="async">` : '';
    const nannyPhoto = review.nanny.photo ? `<img src="${asset(review.nanny.photo)}" alt="" width="32" height="32" loading="lazy" decoding="async">` : '';
    return `<article class="public-review-card${image ? '' : ' public-review-card--no-image'}" data-review-id="${esc(String(review.id))}" data-has-photo="${image ? 'true' : 'false'}">${image}<div class="public-review-card-body"><p id="${bodyId}" class="public-review-text">${esc(review.review_text)}</p><button class="public-review-toggle" type="button" hidden aria-expanded="false" aria-controls="${bodyId}">Прочитать далее</button>${meta ? `<p class="public-review-meta">${esc(meta)}</p>` : ''}<a class="public-review-nanny" href="/nannies/${encodeURIComponent(review.nanny.id)}">${nannyPhoto}<span>Котоняня ${esc(review.nanny.name)}</span><span aria-hidden="true">→</span></a></div></article>`;
  }
  const styles = `<style>.public-reviews{width:min(1128px,calc(100% - 48px));margin:58px auto 84px}.public-reviews h1{margin:0 0 28px}.public-reviews-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:18px}.reviews-page-grid{display:block;column-count:3;column-gap:16px}.reviews-page-grid .public-review-card{display:inline-flex;box-sizing:border-box;width:100%;margin:0 0 16px;break-inside:avoid;page-break-inside:avoid;vertical-align:top}.public-review-card{display:flex;flex-direction:column;min-width:0;overflow:hidden;border:1px solid rgba(36,31,27,.1);border-radius:16px;background:#fff}.public-review-card>img{display:block;width:100%;height:230px;object-fit:cover;border-radius:15px 15px 0 0}.public-review-card-body{display:flex;min-width:0;flex-direction:column;padding:17px 18px}.public-review-text{display:-webkit-box;margin:0;overflow:hidden;font-size:15px;line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:5}.public-review-text.is-expanded{display:block;overflow:auto}.public-review-toggle{align-self:flex-start;margin:10px 0 0;padding:0;border:0;background:none;color:#a15f40;font:inherit;cursor:pointer;text-decoration:underline}.public-review-meta{margin:12px 0 0;color:#766d66;font-size:13px;line-height:1.35}.public-review-nanny{display:flex;align-items:center;gap:8px;min-width:0;margin-top:15px;color:#57463c;font-size:13px;font-weight:600;line-height:1.25;text-decoration:none}.public-review-nanny:hover{text-decoration:underline}.public-review-nanny>img{flex:0 0 32px;width:32px;height:32px;border-radius:50%;object-fit:cover;background:#f1e8df}.public-review-nanny span:first-of-type{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.public-review-nanny span:last-child{color:#a15f40;font-size:17px}@media(max-width:620px){.public-reviews{width:calc(100% - 32px);margin:32px auto 56px}.public-reviews-grid{grid-template-columns:1fr;gap:14px}.reviews-page-grid{display:block;column-count:2;column-gap:10px}.reviews-page-grid .public-review-card{margin-bottom:10px;border-radius:12px}.reviews-page-grid .public-review-card>img{height:124px;border-radius:11px 11px 0 0}.reviews-page-grid .public-review-card-body{padding:12px}.reviews-page-grid .public-review-text{font-size:13px;line-height:1.42;-webkit-line-clamp:6}.reviews-page-grid .public-review-toggle{margin-top:8px;font-size:13px}.reviews-page-grid .public-review-meta{margin-top:10px;font-size:11px;line-height:1.3}.reviews-page-grid .public-review-nanny{gap:6px;margin-top:11px;font-size:11px}.reviews-page-grid .public-review-nanny>img{flex-basis:26px;width:26px;height:26px}.reviews-page-grid .public-review-nanny span:last-child{font-size:14px}}@media(max-width:319px){.reviews-page-grid{column-count:1}}</style>`;
  const script = `<script>document.querySelectorAll('.public-review-card').forEach(card=>{const text=card.querySelector('.public-review-text'),button=card.querySelector('.public-review-toggle');if(text.scrollHeight>text.clientHeight+1){button.hidden=false;button.onclick=()=>{const open=text.classList.toggle('is-expanded');button.textContent=open?'Свернуть':'Прочитать далее';button.setAttribute('aria-expanded',String(open))}}});</script>`;
  app.get('/reviews', async (req, res, next) => { try {
    const reviews = await publishedLinkedReviews();
    const withPhotos = shuffle(reviews.filter(review => review.images.length));
    const withoutPhotos = shuffle(reviews.filter(review => !review.images.length));
    const visibleReviews = [...withPhotos, ...withoutPhotos].slice(0, 20);
    res.set('Cache-Control', 'no-store').send(layout('/reviews', `${styles}<section class="public-reviews"><h1>Отзывы</h1>${visibleReviews.length ? `<div class="public-reviews-grid reviews-page-grid">${visibleReviews.map(card).join('')}</div>` : '<p>Пока нет опубликованных отзывов.</p>'}</section>${script}`, { title: 'Отзывы | Котомама' }));
  } catch (error) { next(error); } });
  function renderHomeSection(reviews) {
    const picks = shuffle(reviews).slice(0, 6);
    return `${styles}<section class="public-reviews review-gallery-home" id="reviews"><p class="eyebrow">Отзывы</p><h2>Нам доверяют самое важное</h2>${picks.length ? `<div class="public-reviews-grid">${picks.map(card).join('')}</div>` : '<p>Пока нет отзывов с фотографиями.</p>'}</section>${script}`;
  }
  return { realPhotoReviews: publishedLinkedReviews, renderHomeSection };
}

module.exports = { registerPublicReviews };
