'use strict';

function renderHeader() {
  return `<header class="calm-header site-header"><a class="calm-brand" href="/" aria-label="Котомама"><img class="calm-brand-logo" src="/images/tilda/logo.jpg" alt=""><span class="calm-brand-copy"><b>КОТОМАМА</b><small>агентство котонянь</small></span></a><button class="calm-menu" type="button" aria-label="Открыть меню" aria-expanded="false"><span></span><span></span><span></span></button><nav class="calm-nav" aria-label="Основная навигация"><a href="/#how">Как это работает</a><a href="/nannies">Няни</a><a href="/why-us">Почему мы?</a><a href="/prices">Стоимость</a><a href="/reviews">Отзывы</a></nav><div class="calm-actions"><a class="calm-button" href="/order">Подобрать няню</a></div></header>`;
}

module.exports = { renderHeader };
