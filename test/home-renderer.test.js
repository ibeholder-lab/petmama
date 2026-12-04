'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const homeSource = fs.readFileSync(path.join(root, 'views', 'home.js'), 'utf8');

test('homepage has exactly one root route', () => {
  const matches = appSource.match(/app\.get\(\s*['"]\/['"]/g) || [];
  assert.equal(matches.length, 1);
});

test('homepage uses canonical renderHome renderer', () => {
  assert.match(
    appSource,
    /const\s*\{\s*renderHome\s*\}\s*=\s*require\(['"]\.\/views\/home['"]\)/
  );
  assert.match(appSource, /const data = await loadHomeData\(\)/);
  assert.match(appSource, /renderHome\(data\)/);
});

test('legacy homepage runtime paths are absent', () => {
  assert.doesNotMatch(appSource, /homeSections\s*\(/);
  assert.doesNotMatch(appSource, /homePage\s*\(/);
  assert.doesNotMatch(appSource, /\/home-new/);
  assert.doesNotMatch(appSource, /home-new\.html/);
  assert.doesNotMatch(appSource, /public\/templates\/home\.html/);
});

test('canonical home renderer contains one hero', () => {
  const matches = homeSource.match(/Кошки дома\./g) || [];
  assert.equal(matches.length, 1);
});
