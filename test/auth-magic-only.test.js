'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const app = require('../app');
const runtimeFiles = [
  path.join(root, 'app.js'),
  path.join(root, 'auth-service.js'),
  ...fs.readdirSync(path.join(root, 'public', 'js')).map(file => path.join(root, 'public', 'js', file)),
];
const forbiddenRuntimePatterns = [
  /navigator\.credentials\.(?:create|get)\s*\(/i,
  /PublicKeyCredential/i,
  /passkey/i,
  /webauthn/i,
  /authenticator/i,
];
const legacyPasskeyRoutes = [
  '/auth/passkey', '/auth/webauthn', '/api/auth/passkey/register', '/api/auth/passkey/login',
  '/api/auth/webauthn/register/options', '/api/auth/webauthn/register/verify',
  '/api/auth/webauthn/login/options', '/api/auth/webauthn/login/verify',
];

async function withServer(run) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { return await run(server.address().port); }
  finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
async function request(port, pathname, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options);
  return { status: response.status, body: await response.text() };
}

test('authentication UI and shipped browser code provide magic link only', () => {
  const wizard = fs.readFileSync(path.join(root, 'public', 'js', 'order-wizard.js'), 'utf8');
  assert.match(wizard, /Войти по e-mail/);
  assert.match(wizard, /api\/auth\/magic-link/);
  const authEndpoints = [...new Set(wizard.match(/\/api\/auth\/[a-z0-9/-]+/gi) || [])];
  assert.deepEqual(authEndpoints, ['/api/auth/magic-link']);
  for (const filename of runtimeFiles) for (const pattern of forbiddenRuntimePatterns) assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), pattern, filename);
});

test('magic-link endpoint remains the only authentication request flow', async () => {
  await withServer(async port => {
    for (const body of [undefined, {}, { email: '' }, { email: 'not-an-email' }, { email: 'missing@example.test' }]) {
      const response = await request(port, '/api/auth/magic-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), { ok: true });
    }
  });
});

test('legacy passkey and WebAuthn routes are unavailable', async () => {
  await withServer(async port => {
    for (const route of legacyPasskeyRoutes) {
      const response = await request(port, route, { method: 'POST' });
      assert.ok([404, 410].includes(response.status), `${route} returned ${response.status}`);
    }
  });
});
