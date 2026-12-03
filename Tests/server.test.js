'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.PREVIEW_DEMO = '1';
process.env.WEBDEV_PREVIEW = '1';
const { app, signPayload, verifyPayload, isAllowedShortenerUrl } = require('../server');
const TEST_SESSION_SECRET = 'test-session-secret-that-is-longer-than-thirty-two-bytes';

test('shortener allowlist accepts ShrinkEarn redirect host and rejects unsafe URLs', () => {
  assert.equal(isAllowedShortenerUrl('https://srnky.com/QlFp2aN'), true);
  assert.equal(isAllowedShortenerUrl('http://srnky.com/QlFp2aN'), false);
  assert.equal(isAllowedShortenerUrl('https://evil.example/QlFp2aN'), false);
});

function signedCookie(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', TEST_SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitForHealth(baseUrl, child) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('production test server exited before becoming ready');
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('production test server did not become ready');
}

test('signed payload rejects tampering', () => {
  const token = signPayload({ sid: 'test-session', exp: Date.now() + 10000 });
  assert.equal(verifyPayload(token).sid, 'test-session');
  assert.equal(verifyPayload(`${token.slice(0, -1)}x`), null);
});

test('Preview serves the site and only returns a simulated HBOX key', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const home = await fetch(`${baseUrl}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /UNETE AH NUESTROS GRUPOS D TELEGRAM/);
  const js = await fetch(`${baseUrl}/assets/app.js`);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /window\.open\(group\.url/);
  const key = await fetch(`${baseUrl}/api/key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnstile_token: 'preview-demo-token' })
  });
  const body = await key.json();
  assert.equal(key.status, 200);
  assert.equal(body.app_id, 'hbo');
  assert.equal(body.demo, true);
  assert.match(body.key, /^HBOX-DEMO-/);
});

test('production rejects direct access to the key APIs without a ShrinkEarn return', async t => {
  const port = await freePort();
  const childScript = `
    const consumed = new Set();
    global.fetch = async (input, init = {}) => {
      if (!String(input).endsWith('/api/internal/gate-ticket')) throw new Error('Unexpected network request in test');
      const { ticket_hash: ticketHash } = JSON.parse(init.body);
      const replay = consumed.has(ticketHash);
      if (!replay) consumed.add(ticketHash);
      return new Response(JSON.stringify(replay ? { error: 'ticket_replayed' } : { ok: true, consumed: true }), {
        status: replay ? 409 : 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };
    const { app } = require(${JSON.stringify(path.join(__dirname, '..', 'server.js'))});
    app.listen(Number(process.env.PORT), '127.0.0.1');
  `;
  const child = spawn(process.execPath, ['-e', childScript], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      PORT: String(port),
      PREVIEW_DEMO: '0',
      WEBDEV_PREVIEW: '0',
      PUBLIC_BASE_URL: 'https://free-key.test',
      SESSION_SECRET: TEST_SESSION_SECRET,
      SHRINKEARN_API_URL: 'https://shrinkearn.com/api',
      SHRINKEARN_API_KEY: 'test-only-not-a-real-key',
      KEYDESK_API_BASE: 'https://keydesk.test/keydesk',
      RX7_FREE_KEY_API_TOKEN: 'a'.repeat(64),
      TURNSTILE_SITE_KEY: 'test-site-key',
      TURNSTILE_SECRET_KEY: 'test-secret-key'
    }
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('exit', resolve));
    }
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl, child);
  } catch (error) {
    throw new Error(`${error.message}; stderr=${stderr}`);
  }

  const config = await fetch(`${baseUrl}/api/config`);
  assert.equal(config.status, 403);
  assert.equal((await config.json()).error, 'shortener_required');

  const key = await fetch(`${baseUrl}/api/key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://free-key.test' },
    body: JSON.stringify({ turnstile_token: 'not-a-real-turnstile-token' })
  });
  assert.equal(key.status, 403);
  assert.equal((await key.json()).error, 'shortener_required');

  const sid = 'replay-test-session';
  const nonce = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + 5 * 60 * 1000;
  const cookies = [
    `rx7_fk_session=${signedCookie({ sid, exp: expires })}`,
    `rx7_fk_pending=${signedCookie({ sid, nonce, exp: expires })}`
  ].join('; ');
  const callbackUrl = `${baseUrl}/gate/return?state=${encodeURIComponent(nonce)}`;
  const returned = await fetch(callbackUrl, { headers: { Cookie: cookies }, redirect: 'manual' });
  assert.equal(returned.status, 303);
  assert.equal(returned.headers.get('location'), '/');
  assert.match(returned.headers.get('set-cookie') || '', /rx7_fk_gate=/);

  const replay = await fetch(callbackUrl, { headers: { Cookie: cookies }, redirect: 'manual' });
  assert.equal(replay.status, 403);
  assert.match(await replay.text(), /ticket ya se utilizó/);
});
