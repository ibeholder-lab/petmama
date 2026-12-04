(() => {
  window.__siteMenuReady = true;
  const header = document.querySelector('.site-header');
  const trigger = header?.querySelector('.calm-menu');
  const sourceNav = header?.querySelector('.calm-nav');
  if (!header || !trigger || !sourceNav || document.querySelector('.site-menu-drawer')) return;

  const overlay = document.createElement('button');
  const drawer = document.createElement('aside');
  const close = document.createElement('button');
  const isCurrent = href => {
    const url = new URL(href, window.location.origin);
    return url.hash ? window.location.pathname === '/' && window.location.hash === url.hash : url.pathname === window.location.pathname;
  };
  const links = [...sourceNav.querySelectorAll('a[href]')].map(link => {
    const copy = link.cloneNode(true);
    copy.classList.toggle('is-active', isCurrent(copy.href));
    copy.setAttribute('aria-current', isCurrent(copy.href) ? 'page' : 'false');
    return copy;
  });
  const cta = document.createElement('a');
  cta.className = 'site-menu-drawer__cta';
  cta.href = '/order';
  cta.textContent = 'Подобрать няню';
  cta.classList.toggle('is-active', window.location.pathname === '/order');
  if (window.location.pathname === '/order') cta.setAttribute('aria-current', 'page');

  overlay.className = 'site-menu-overlay';
  overlay.type = 'button';
  overlay.tabIndex = -1;
  overlay.setAttribute('aria-label', 'Закрыть меню');
  drawer.className = 'site-menu-drawer';
  drawer.setAttribute('aria-label', 'Меню');
  drawer.setAttribute('aria-hidden', 'true');
  drawer.innerHTML = '<div class="site-menu-drawer__brand"><b>КОТОМАМА</b><small>агентство котонянь</small></div><nav class="site-menu-drawer__links" aria-label="Основная навигация"></nav>';
  close.className = 'site-menu-drawer__close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Закрыть меню');
  close.textContent = '×';
  drawer.prepend(close);
  drawer.querySelector('.site-menu-drawer__links').append(...links);
  drawer.append(cta);
  document.body.append(overlay, drawer);

  let opener = null;
  const closeDrawer = () => {
    if (!document.body.classList.contains('site-menu-open')) return;
    document.body.classList.remove('site-menu-open');
    drawer.setAttribute('aria-hidden', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    requestAnimationFrame(() => opener?.focus());
  };
  const openDrawer = () => {
    opener = trigger;
    document.body.classList.add('site-menu-open');
    drawer.setAttribute('aria-hidden', 'false');
    trigger.setAttribute('aria-expanded', 'true');
    close.focus();
  };
  trigger.addEventListener('click', () => document.body.classList.contains('site-menu-open') ? closeDrawer() : openDrawer());
  overlay.addEventListener('click', closeDrawer);
  close.addEventListener('click', closeDrawer);
  drawer.addEventListener('click', event => { if (event.target.closest('a[href]')) closeDrawer(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') return closeDrawer();
    if (event.key !== 'Tab' || !document.body.classList.contains('site-menu-open')) return;
    const focusable = [...drawer.querySelectorAll('a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(node => !node.hidden);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
})();

(() => {
  if (!document.body.classList.contains('home-calm')) return;
  const title = document.querySelector('.calm-hero-copy h1');
  const lead = document.querySelector('.calm-hero-copy > p');
  const metrics = document.querySelector('.calm-badges');
  const heroCta = document.querySelector('.calm-hero-actions .calm-button-large');
  if (title) title.innerHTML = 'Кошки дома.<br>Мы рядом <span class="hero-heart" aria-hidden="true">♡</span>';
  if (lead) lead.innerHTML = 'Няни приходят к вашим котикам, когда вы не можете.<br>С любовью, опытом и заботой.';
  if (heroCta) heroCta.textContent = window.matchMedia('(max-width: 820px)').matches ? 'Рассчитать стоимость' : 'Подобрать няню';
  if (metrics) metrics.innerHTML = '<span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/></svg><strong>6 лет</strong><em>на рынке</em></span><span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2"/><path d="M3 20c0-4 2.6-6 6-6s6 2 6 6M15 15c3.4-.2 6 1.5 6 5"/></svg><strong>100</strong><em>опытных нянь</em></span><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.4 5.4 0 0 0-7.6 0L12 5.8l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6L12 21l8.8-8.8a5.4 5.4 0 0 0 0-7.6Z"/></svg><strong>7 000+</strong><em>обработанных<br>заказов</em></span><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 6v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6l8-3Z"/><path d="m8.5 12 2.2 2.2 4.8-4.8"/></svg><strong>100%</strong><em>проверенные<br>няни</em></span>';
  const hero = document.querySelector('.calm-hero');
  if (hero && metrics && window.matchMedia('(max-width: 820px)').matches) hero.append(metrics);
})();
