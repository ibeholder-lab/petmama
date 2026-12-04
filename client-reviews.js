'use strict';

// Client reviews deliberately keep all eligibility checks on the server.  The
// browser submits only an order choice, review text, and IDs of files it just
// uploaded; it never supplies the client, nanny, or public display identity.
function registerClientReviews(app, express, deps) {
  const { directusRequest, authenticatedClient, loadNannies, layout, esc, shortNannyName, nannyImage } = deps;
  const permitted = { status: { _in: ['paid', 'in_progress'] }, end_at: { _lt: new Date().toISOString() }, nanny: { _nnull: true } };
  const orderFilter = (clientId, extra = {}) => encodeURIComponent(JSON.stringify({ client_id: { _eq: clientId }, ...permitted, ...extra }));
  const ordersFor = async (clientId, extra = {}) => (await directusRequest(`/items/orders?fields=id,client_id,nanny,start_at,end_at,status&limit=-1&sort=-end_at&filter=${orderFilter(clientId, extra)}`)) || [];
  const reviewIds = async ids => {
    if (!ids.length) return new Set();
    const filter = encodeURIComponent(JSON.stringify({ is_client_review: { _eq: true }, order_id: { _in: ids.join(',') } }));
    return new Set(((await directusRequest(`/items/nanny_reviews?fields=order_id&limit=-1&filter=${filter}`)) || []).map(row => String(row.order_id)));
  };
  const date = value => {
    const parsed = new Date(String(value || '').slice(0, 10) + 'T00:00:00');
    return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).format(parsed);
  };
  const period = order => order.start_at === order.end_at ? date(order.start_at) : `${date(order.start_at)} — ${date(order.end_at)}`;
  const login = returnTo => `<section class="review-flow"><h1>Отзывы и заказы</h1><p>Войдите по ссылке из письма, чтобы увидеть свои заказы и оставить подтверждённый отзыв.</p><label>Почта<input type="email" id="review-email" autocomplete="email" required></label><button class="button" id="review-login" type="button">Получить ссылку</button><p id="review-login-status" aria-live="polite"></p><script>document.getElementById('review-login').onclick=async()=>{const e=document.getElementById('review-email');if(!e.reportValidity())return;await fetch('/api/auth/magic-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:e.value,returnTo:${JSON.stringify(returnTo)}})});document.getElementById('review-login-status').textContent='Проверьте почту: отправили ссылку для входа.'}</script></section>`;
  const shell = body => `<article class="nanny-profile review-page"><style>.review-flow{max-width:720px;margin:36px auto 80px;padding:28px;border:1px solid rgba(37,27,24,.12);border-radius:16px;background:#fff}.review-flow h1{margin-top:0}.review-flow label{display:grid;gap:7px;margin:17px 0;font-weight:700}.review-flow input,.review-flow textarea,.review-flow select{box-sizing:border-box;width:100%;padding:12px;border:1px solid #cfc5bc;border-radius:8px;font:16px Arial}.review-flow textarea{min-height:140px;resize:vertical}.review-order{display:flex;gap:16px;align-items:center;padding:16px 0;border-top:1px solid #e7ded6}.review-order img,.review-nanny img{width:74px;height:74px;object-fit:cover;border-radius:12px}.review-order div{flex:1}.review-order p{margin:4px 0;color:#766962}.review-order .button{white-space:nowrap}.review-nanny{display:flex;gap:16px;align-items:center;margin:34px 0 0}.review-file-list{display:grid;gap:8px;margin:8px 0}.review-file{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px;background:#f4eee8;border-radius:8px}.review-file button{border:0;background:transparent;color:#a15f40;font:inherit;cursor:pointer}.review-help{color:#766962;font-size:14px}@media(max-width:620px){.review-flow{margin:22px 0 48px;padding:20px}.review-order{align-items:flex-start;flex-wrap:wrap}.review-order .button{width:100%;text-align:center}}</style>${body}</article>`;
  const findNanny = async id => (await loadNannies()).find(nanny => String(nanny.id) === String(id));
  const verifyOrder = async (clientId, nannyId, orderId) => (await ordersFor(clientId, { id: { _eq: orderId }, nanny: { _eq: Number(nannyId) } }))[0] || null;

  app.get('/my-reviews', async (req, res, next) => { try {
    const client = await authenticatedClient(req);
    if (!client) return res.send(layout('/my-reviews', shell(login('/my-reviews')), { title: 'Мои отзывы и заказы' }));
    const nannies = await loadNannies(), orders = await ordersFor(client.id), done = await reviewIds(orders.map(order => order.id));
    const body = `<section class="review-flow"><h1>Мои отзывы и заказы</h1>${orders.length ? orders.map(order => { const nanny = nannies.find(item => String(item.id) === String(order.nanny)); if (!nanny) return ''; const reviewed = done.has(String(order.id)); return `<article class="review-order"><img src="${esc(nannyImage(nanny))}" alt="${esc(shortNannyName(nanny.name))}"><div><strong>${esc(shortNannyName(nanny.name))}</strong><p>${esc(period(order))}</p></div>${reviewed ? '<span>Отзыв оставлен</span>' : `<a class="button" href="/nannies/${encodeURIComponent(nanny.id)}/addreview?order=${encodeURIComponent(order.id)}">Оставить отзыв</a>`}</article>`; }).join('') : '<p>Завершённых заказов для отзыва пока нет.</p>'}</section>`;
    return res.send(layout('/my-reviews', shell(body), { title: 'Мои отзывы и заказы' }));
  } catch (error) { next(error); } });

  app.get('/nannies/:id/addreview', async (req, res, next) => { try {
    const nanny = await findNanny(req.params.id); if (!nanny) return next();
    const client = await authenticatedClient(req), returnTo = `/nannies/${encodeURIComponent(nanny.id)}/addreview`;
    if (!client) return res.send(layout(returnTo, shell(login(returnTo)), { title: `Оставить отзыв — ${shortNannyName(nanny.name)}` }));
    const orders = await ordersFor(client.id, { nanny: { _eq: Number(nanny.id) } });
    if (!orders.length) return res.send(layout(returnTo, shell(`<section class="review-flow"><h1>Оставить отзыв</h1><p>Мы не нашли завершённый заказ с этой няней.</p><p><a href="/my-reviews">Мои отзывы и заказы</a></p></section>`), { title: 'Оставить отзыв' }));
    const done = await reviewIds(orders.map(order => order.id));
    const available = orders.filter(order => !done.has(String(order.id)));
    if (req.query.sent === '1') return res.send(layout(returnTo, shell(`<section class="review-flow"><h1>Спасибо за отзыв!</h1><p><a href="/nannies/${encodeURIComponent(nanny.id)}">Вернуться на страницу няни</a></p><p><a href="/my-reviews">Мои отзывы и заказы</a></p></section>`), { title: 'Спасибо за отзыв' }));
    if (!available.length) return res.send(layout(returnTo, shell(`<section class="review-flow"><h1>Отзыв оставлен</h1><p><a href="/my-reviews">Мои отзывы и заказы</a></p></section>`), { title: 'Оставить отзыв' }));
    const selected = available.find(order => String(order.id) === String(req.query.order)) || available[0];
    const choice = available.length > 1 ? `<label>Выберите заказ<select name="order_id">${available.map(order => `<option value="${esc(order.id)}"${order.id === selected.id ? ' selected' : ''}>${esc(period(order))}</option>`).join('')}</select></label>` : `<input type="hidden" name="order_id" value="${esc(selected.id)}">`;
    const form = `<div class="review-nanny"><img src="${esc(nannyImage(nanny))}" alt="${esc(shortNannyName(nanny.name))}"><div><p class="eyebrow">Котоняня Котомама</p><h2>${esc(shortNannyName(nanny.name))}</h2><p>${esc(period(selected))} · ${esc(client.full_name || 'Клиент')}${client.pet_name ? ` · ${esc(client.pet_name)}` : ''}</p></div></div><section class="review-flow"><h1>Оставить отзыв</h1><form id="client-review-form" method="post">${choice}<label>Ваш отзыв<textarea name="review_text" required maxlength="5000"></textarea></label><label>Фотографии<input id="review-files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><p class="review-help">До 5 фото, JPEG, PNG или WebP — до 8 МБ каждое.</p><div class="review-file-list" id="review-file-list"></div><input type="hidden" name="image_ids" id="review-image-ids"><input name="website" class="trap" tabindex="-1" autocomplete="off"><button class="button" type="submit">Отправить отзыв</button></form></section><script>(()=>{const input=document.getElementById('review-files'),list=document.getElementById('review-file-list'),form=document.getElementById('client-review-form');let files=[];input.onchange=()=>{files=[...input.files].slice(0,5).filter(f=>/^(image\\/(jpeg|png|webp))$/.test(f.type)&&f.size<=8*1024*1024);list.innerHTML=files.map((f,i)=>'<div class="review-file"><span>'+f.name+'</span><button type="button" data-i="'+i+'">Удалить</button></div>').join('')};list.onclick=e=>{const i=e.target.dataset.i;if(i!==undefined){files.splice(+i,1);input.value='';input.onchange()}};form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button');b.disabled=true;try{const ids=[];for(const f of files){const r=await fetch('/api/review-images',{method:'POST',headers:{'Content-Type':f.type,'X-File-Name':encodeURIComponent(f.name)},body:f});if(!r.ok)throw new Error();ids.push((await r.json()).id)}document.getElementById('review-image-ids').value=ids.join(',');form.submit()}catch{alert('Не удалось загрузить фотографию. Попробуйте ещё раз.');b.disabled=false}}})();</script>`;
    return res.send(layout(returnTo, shell(form), { title: `Оставить отзыв — ${shortNannyName(nanny.name)}` }));
  } catch (error) { next(error); } });

  app.post('/api/review-images', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '8mb' }), async (req, res) => { try {
    const client = await authenticatedClient(req); if (!client || !Buffer.isBuffer(req.body) || !req.body.length) return res.sendStatus(401);
    const type = String(req.headers['content-type'] || ''); if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return res.sendStatus(415);
    const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'photo')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'photo';
    const form = new FormData(); form.append('file', new Blob([req.body], { type }), fileName);
    const base = String(process.env.DIRECTUS_URL || '').replace(/\/$/, ''); const response = await fetch(`${base}/files`, { method: 'POST', headers: process.env.DIRECTUS_TOKEN ? { Authorization: `Bearer ${process.env.DIRECTUS_TOKEN}` } : {}, body: form }); const payload = await response.json();
    if (!response.ok || !payload.data?.id) throw new Error('Directus file upload failed'); return res.status(201).json({ id: payload.data.id });
  } catch (error) { res.status(502).json({ error: 'Не удалось загрузить файл.' }); } });

  app.post('/nannies/:id/addreview', async (req, res, next) => { try {
    const nanny = await findNanny(req.params.id); if (!nanny) return next(); const client = await authenticatedClient(req); const route = `/nannies/${encodeURIComponent(nanny.id)}/addreview`;
    if (!client) return res.redirect(303, route); const text = String(req.body.review_text || '').trim(); if (req.body.website || !text || text.length > 5000) return res.status(422).redirect(303, route);
    const order = await verifyOrder(client.id, nanny.id, String(req.body.order_id || '')); if (!order) return res.status(403).send(layout(route, shell('<section class="review-flow"><h1>Заказ недоступен</h1><p><a href="/reviews">Мои отзывы и заказы</a></p></section>'), { title: 'Оставить отзыв' }));
    const exists = await reviewIds([order.id]); if (exists.has(String(order.id))) return res.redirect(303, `${route}?sent=1`);
    const review = await directusRequest('/items/nanny_reviews', { method: 'POST', body: JSON.stringify({ nanny_id: Number(nanny.id), client_id: client.id, order_id: order.id, is_client_review: true, client_name: client.full_name || 'Клиент', pet_name: client.pet_name || 'Питомец', review_text: text, review_date: new Date().toISOString().slice(0, 10), rating: 5, is_published: true, is_pinned: false }) });
    const ids = [...new Set(String(req.body.image_ids || '').split(',').filter(id => /^[a-f0-9-]{16,}$/i.test(id)).slice(0, 5))]; for (const file_id of ids) await directusRequest('/items/nanny_review_images', { method: 'POST', body: JSON.stringify({ review_id: review.id, file_id }) });
    return res.redirect(303, `${route}?sent=1`);
  } catch (error) { next(error); } });
}

module.exports = { registerClientReviews };
