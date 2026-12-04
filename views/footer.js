'use strict';

function renderFooter() {
  return `<footer class="site-footer"><div class="site-footer-inner"><div class="site-footer-brand"><strong>Котомама</strong><p>Бережный уход за кошкой у неё дома.</p></div><nav aria-label="Навигация в подвале"><a href="/#how">Как это работает</a><a href="/nannies">Няни</a><a href="/prices">Стоимость</a><a href="/legals">Правовая информация</a><a href="/confidentiality">Политика конфиденциальности</a></nav><div class="site-footer-legal"><p>ИП Кузин Владимир Владимирович<br>ИНН 771704820911</p><p>Благотворительный фонд помощи животным и людям «Хорошее дело»<br>ИНН 9717095228</p><p>Москва · ${new Date().getFullYear()}</p></div></div></footer>`;
}

module.exports = { renderFooter };
