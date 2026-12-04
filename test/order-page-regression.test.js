'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const orderJs = fs.readFileSync(path.join(root, 'public', 'js', 'order.js'), 'utf8');
const wizardJs = fs.readFileSync(path.join(root, 'public', 'js', 'order-wizard.js'), 'utf8');
const orderCss = fs.readFileSync(path.join(root, 'public', 'css', 'site.css'), 'utf8');

test('order messenger is required, unselected initially, and server allowlisted', () => {
  assert.match(app, /name === 'preferredMessenger' && value === 'telegram' \? ' required' : ''/);
  assert.match(app, /choice\('preferredMessenger','telegram','Telegram','',true\)/);
  assert.match(app, /checked \? ' checked' : ''/);
  assert.match(app, /\['whatsapp', 'telegram'\]\.includes\(preferredMessenger\)/);
  assert.match(app, /return res\.status\(422\)/);
});

test('successful order uses an isolated success state without a price', () => {
  assert.match(app, /id="order-success"/);
  assert.match(app, /Заявка отправлена/);
  assert.match(app, /Вернуться на главную/);
  assert.doesNotMatch(app.match(/id="order-success"[\s\S]*?<\/section><\/main>/)?.[0] || '', /₽|Предварительно|data-total/);
  assert.match(orderJs, /function showSuccess\(\)/);
  assert.match(orderJs, /window\.scrollTo/);
  assert.match(orderCss, /\.order-first-step-extras/);
});

test('wizard shows a server preview before contacts and keeps repeat-client entry on the first step', () => {
  assert.match(wizardJs, /const previewStep = orderSections\.length/);
  assert.match(wizardJs, /const contactsStep = previewStep \+ 1/);
  assert.match(wizardJs, /step === previewStep - 1/);
  assert.match(wizardJs, /await window\.orderCalculation\?\.calculate\?\.\(\)/);
  assert.match(wizardJs, /preview \? 'Продолжить к контактам'/);
  assert.match(wizardJs, /contacts \? 'Отправить заказ'/);
  assert.match(wizardJs, /orderSections\[0\]\.after\(firstStepExtras\)/);
  assert.match(wizardJs, /firstStepExtras\.hidden = step !== 0/);
  assert.match(wizardJs, /Войти по e-mail/);
  assert.match(wizardJs, /returnTo: '\/order'/);
  assert.match(wizardJs, /api\/auth\/magic-link/);
  assert.match(wizardJs, /petmama:order-calculated/);
  assert.doesNotMatch(wizardJs, /step === 0.*Пропустить/);
});

test('the rate shown on the first step is supplied by server pricing', () => {
  const pricing = fs.readFileSync(path.join(root, 'config', 'order-pricing.js'), 'utf8');
  assert.match(pricing, /visit_rate:/);
  assert.match(wizardJs, /event\.detail\?\.visit_rate/);
  assert.doesNotMatch(wizardJs, /790 ₽|690 ₽/);
});
