'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const app = express();
const port = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, 'public');
const previewDemo = process.env.PREVIEW_DEMO === '1' && process.env.NODE_ENV !== 'production';
const previewFrameMode = process.env.WEBDEV_PREVIEW === '1' && process.env.NODE_ENV !== 'production';
const sessionSecret = process.env.SESSION_SECRET || (previewDemo ? 'preview-only-not-for-production-0123456789abcdef' : '');
const freeKeyToken = process.env.RX7_FREE_KEY_API_TOKEN || '';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://challenges.cloudflare.com'],
      styleSrc: ["'self'"],
      connectSrc: ["'self'", 'https://challenges.cloudflare.com'],
      frameSrc: ['https://challenges.cloudflare.com'],
      imgSrc: ["'self'", 'data:', 'https://challenges.cloudflare.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      ...(!previewFrameMode ? { frameAncestors: ["'none'"] } : {}),
      ...(process.env.NODE_ENV === 'production' ? { upgradeInsecureRequests: [] } : {})
    }
  },
  crossOriginEmbedderPolicy: false,
  frameguard: previewFrameMode ? false : { action: 'deny' },
  hsts: process.env.NODE_ENV === 'production'
}));
app.use(express.json({ limit: '8kb', strict: true }));
app.use('/api/', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  next();
});

const startLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'too_many_visits', message: 'Demasiados intentos. Espera unos minutos y vuelve a intentar.' }
});
const returnLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'too_many_returns', message: 'Demasiados retornos. Inicia el acceso otra vez.' }
});
const issueLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 4,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'too_many_requests', message: 'Demasiados intentos de key. Espera unos minutos.' }
});

function b64url(value) {
  return Buffer.from(value).toString('base64url');
}
function signature(value, secret = sessionSecret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}
function signPayload(payload) {
  const encoded = b64url(JSON.stringify(payload));
  return `${encoded}.${signature(encoded)}`;
}
function verifyPayload(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const encoded = value.slice(0, dot);
  const supplied = value.slice(dot + 1);
  const expected = signature(encoded);
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}
function parseCookies(req) {
  const result = Object.create(null);
  for (const part of String(req.headers.cookie || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try { result[name] = decodeURIComponent(value); } catch {}
  }
  return result;
}
function cookieOptions(maxAge) {
  const secure = process.env.NODE_ENV === 'production' || previewFrameMode;
  const sameSite = previewFrameMode ? 'None' : 'Lax';
  return `Path=/; Max-Age=${maxAge}; SameSite=${sameSite}; HttpOnly${secure ? '; Secure' : ''}`;
}
function setSignedCookie(res, name, payload, maxAge) {
  res.append('Set-Cookie', `${name}=${encodeURIComponent(signPayload(payload))}; ${cookieOptions(maxAge)}`);
}
function clearCookie(res, name) {
  res.append('Set-Cookie', `${name}=; ${cookieOptions(0)}`);
}
function sessionFor(req) {
  const token = parseCookies(req).rx7_fk_session;
  const session = verifyPayload(token);
  if (!session || typeof session.sid !== 'string' || !Number.isFinite(session.exp) || session.exp <= Date.now()) return null;
  return session;
}
function hasGate(req) {
  if (previewDemo) return true;
  const session = sessionFor(req);
  const gate = verifyPayload(parseCookies(req).rx7_fk_gate);
  return Boolean(session && gate && gate.sid === session.sid && Number.isFinite(gate.exp) && gate.exp > Date.now());
}
function requireGateApi(req, res, next) {
  if (hasGate(req)) return next();
  return res.status(403).json({ error: 'shortener_required', message: 'Vuelve a entrar mediante el enlace de acceso.' });
}
function requireSameOrigin(req, res, next) {
  if (previewDemo) return next();
  const expected = publicOrigin();
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');
  if (!origin || origin !== expected || (fetchSite && !['same-origin', 'same-site', 'none'].includes(fetchSite))) {
    return res.status(403).json({ error: 'origin_rejected', message: 'Solicitud rechazada.' });
  }
  return next();
}
function publicOrigin() {
  return new URL(process.env.PUBLIC_BASE_URL).origin;
}
function requireEnvironment() {
  const names = [
    'PUBLIC_BASE_URL', 'SESSION_SECRET', 'SHRINKEARN_API_KEY', 'KEYDESK_API_BASE',
    'RX7_FREE_KEY_API_TOKEN', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'
  ];
  const missing = names.filter(name => !String(process.env[name] || '').trim());
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  if (Buffer.byteLength(process.env.SESSION_SECRET, 'utf8') < 32) throw new Error('SESSION_SECRET must be at least 32 bytes.');
  if (!/^[a-f0-9]{64}$/i.test(process.env.RX7_FREE_KEY_API_TOKEN)) throw new Error('RX7_FREE_KEY_API_TOKEN must be 64 hexadecimal characters.');
  const publicUrl = new URL(process.env.PUBLIC_BASE_URL);
  if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash || !['', '/'].includes(publicUrl.pathname)) {
    throw new Error('PUBLIC_BASE_URL must be an HTTPS origin without a path, query, or credentials.');
  }
  const keydeskUrl = new URL(process.env.KEYDESK_API_BASE);
  if (keydeskUrl.protocol !== 'https:' || keydeskUrl.username || keydeskUrl.password || keydeskUrl.search || keydeskUrl.hash) {
    throw new Error('KEYDESK_API_BASE must be an HTTPS URL without credentials, query, or fragment.');
  }
  const shortenerUrl = new URL(process.env.SHRINKEARN_API_URL || 'https://shrinkearn.com/api');
  if (shortenerUrl.protocol !== 'https:' || shortenerUrl.hostname !== 'shrinkearn.com' || shortenerUrl.username || shortenerUrl.password || shortenerUrl.search || shortenerUrl.hash) {
    throw new Error('SHRINKEARN_API_URL must use HTTPS on shrinkearn.com without credentials or query.');
  }
  if (process.env.NODE_ENV === 'production' && (process.env.PREVIEW_DEMO === '1' || process.env.WEBDEV_PREVIEW === '1')) {
    throw new Error('Preview-only flags cannot be enabled in production.');
  }
}
function isAllowedShortenerUrl(value) {
  try {
    const url = new URL(value);
    const hosts = new Set(['shrinkearn.com', 'www.shrinkearn.com', 'shrink.pe', 'www.shrink.pe', 'clk.sh', 'www.clk.sh', 'srnky.com']);
    return url.protocol === 'https:' && !url.port && hosts.has(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}
async function shortenUrl(destination) {
  const endpoint = new URL(process.env.SHRINKEARN_API_URL || 'https://shrinkearn.com/api');
  endpoint.searchParams.set('api', process.env.SHRINKEARN_API_KEY);
  endpoint.searchParams.set('url', destination);
  endpoint.searchParams.set('format', 'json');
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json, text/plain;q=0.9' },
    signal: AbortSignal.timeout(10000),
    redirect: 'error'
  });
  const bodyText = await response.text();
  if (!response.ok || bodyText.length > 16_384) throw new Error('ShrinkEarn API request failed.');
  let data;
  try { data = JSON.parse(bodyText); } catch { data = bodyText.trim(); }
  if (data && typeof data === 'object' && String(data.status || '').toLowerCase() === 'error') throw new Error('ShrinkEarn rejected the request.');
  const candidates = typeof data === 'string' ? [data] : [
    data?.shortenedUrl, data?.shortened_url, data?.short_url, data?.shortened,
    data?.url, data?.link, data?.result?.shortenedUrl, data?.result?.short_url,
    data?.data?.shortenedUrl, data?.data?.short_url, data?.data?.url
  ];
  const shortUrl = candidates.find(value => typeof value === 'string' && value.trim());
  if (!shortUrl || !isAllowedShortenerUrl(shortUrl.trim())) throw new Error('ShrinkEarn returned an unsupported URL.');
  return shortUrl.trim();
}
function sendShortenerError(res) {
  res.status(503).type('text/plain; charset=utf-8').send('No se pudo iniciar el enlace ShrinkEarn. Reintenta más tarde.');
}
function sendApp(res) {
  res.setHeader('Cache-Control', 'no-store, private');
  return res.sendFile(path.join(publicDir, 'index.html'));
}
async function consumeGateTicket(nonce) {
  const ticketHash = crypto.createHash('sha256').update(nonce).digest('hex');
  const apiBase = process.env.KEYDESK_API_BASE.replace(/\/+$/, '');
  const response = await fetch(`${apiBase}/api/internal/gate-ticket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${freeKeyToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ ticket_hash: ticketHash }),
    signal: AbortSignal.timeout(8000)
  });
  const bodyText = await response.text();
  if (bodyText.length > 2048) return false;
  let result = null;
  try { result = JSON.parse(bodyText); } catch {}
  return response.ok && result?.ok === true && result.consumed === true;
}
async function redirectThroughShortener(req, res) {
  try {
    let session = sessionFor(req);
    if (!session) {
      session = { sid: crypto.randomBytes(24).toString('base64url'), exp: Date.now() + 7 * 24 * 60 * 60 * 1000 };
      setSignedCookie(res, 'rx7_fk_session', session, 7 * 24 * 60 * 60);
    }
    const nonce = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 60 * 60 * 1000;
    setSignedCookie(res, 'rx7_fk_pending', { sid: session.sid, nonce, exp: expiresAt }, 60 * 60);
    const callback = new URL('/gate/return', publicOrigin());
    callback.searchParams.set('state', nonce);
    const shortUrl = await shortenUrl(callback.toString());
    return res.redirect(302, shortUrl);
  } catch {
    clearCookie(res, 'rx7_fk_pending');
    return sendShortenerError(res);
  }
}
function gatePage(req, res) {
  if (previewDemo) return sendApp(res);
  if (hasGate(req)) return sendApp(res);
  return redirectThroughShortener(req, res);
}
function digestForKeydesk(kind, value) {
  return crypto.createHmac('sha256', freeKeyToken).update(`${kind}:${value}`).digest('hex');
}
async function verifyTurnstile(token, ip) {
  if (previewDemo) return true;
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) return false;
  const form = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token });
  if (ip && net.isIP(ip)) form.set('remoteip', ip);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(8000)
    });
    const result = await response.json();
    return response.ok && result.success === true && result.hostname === new URL(process.env.PUBLIC_BASE_URL).hostname;
  } catch {
    return false;
  }
}
function claimCookieFor(req, res, session) {
  const old = verifyPayload(parseCookies(req).rx7_fk_claim);
  if (old && old.sid === session.sid && typeof old.id === 'string' && old.exp > Date.now()) return old.id;
  const id = crypto.randomUUID();
  setSignedCookie(res, 'rx7_fk_claim', { sid: session.sid, id, exp: Date.now() + 15 * 60 * 1000 }, 15 * 60);
  return id;
}

app.get('/healthz', (_req, res) => res.json({ ok: true, service: 'rx7-free-key' }));
app.get('/manus-routes.json', (_req, res) => res.sendFile(path.join(publicDir, 'manus-routes.json')));
app.get('/gate/return', returnLimiter, async (req, res) => {
  if (previewDemo) return res.redirect(303, '/');
  const session = sessionFor(req);
  const pending = verifyPayload(parseCookies(req).rx7_fk_pending);
  const state = String(req.query.state || '');
  if (!session || !pending || pending.sid !== session.sid || pending.nonce !== state || pending.exp <= Date.now()) {
    clearCookie(res, 'rx7_fk_pending');
    return res.status(403).type('text/plain; charset=utf-8').send('El acceso expiró o no se inició desde ShrinkEarn. Vuelve a abrir el sitio para comenzar de nuevo.');
  }
  let consumed;
  try {
    consumed = await consumeGateTicket(pending.nonce);
  } catch {
    return res.status(503).type('text/plain; charset=utf-8').send('No se pudo confirmar el ticket de acceso. Vuelve a iniciar el enlace ShrinkEarn en unos momentos.');
  }
  if (!consumed) {
    clearCookie(res, 'rx7_fk_pending');
    return res.status(403).type('text/plain; charset=utf-8').send('Este ticket ya se utilizó o no pudo validarse. Vuelve a iniciar el enlace ShrinkEarn.');
  }
  clearCookie(res, 'rx7_fk_pending');
  setSignedCookie(res, 'rx7_fk_gate', { sid: session.sid, exp: Date.now() + 30 * 60 * 1000 }, 30 * 60);
  return res.redirect(303, '/');
});
app.get('/', startLimiter, gatePage);
app.get('/index.html', startLimiter, gatePage);
app.get('/api/config', requireGateApi, (_req, res) => {
  res.json({ turnstileSiteKey: previewDemo ? '' : process.env.TURNSTILE_SITE_KEY, demo: previewDemo });
});
app.post('/api/key', requireSameOrigin, issueLimiter, requireGateApi, async (req, res) => {
  try {
    if (previewDemo) {
      return res.json({ key: 'HBOX-DEMO-KEY-1234', app_id: 'hbo', expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), demo: true });
    }
    const session = sessionFor(req);
    if (!session) return res.status(403).json({ error: 'session_required', message: 'Vuelve a comenzar el acceso.' });
    const challenge = await verifyTurnstile(req.body?.turnstile_token, req.ip);
    if (!challenge) return res.status(403).json({ error: 'challenge_failed', message: 'No se pudo validar el control antiabuso. Inténtalo otra vez.' });
    const ip = req.ip || req.socket.remoteAddress || '';
    if (!net.isIP(ip)) return res.status(400).json({ error: 'request_invalid', message: 'No se pudo validar esta solicitud.' });
    const requestId = claimCookieFor(req, res, session);
    const requestBody = {
      request_id: requestId,
      visitor_hash: digestForKeydesk('visitor', session.sid),
      ip_hash: digestForKeydesk('ip', ip)
    };
    const apiBase = process.env.KEYDESK_API_BASE.replace(/\/+$/, '');
    const response = await fetch(`${apiBase}/api/internal/free-key`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${freeKeyToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(20000)
    });
    const bodyText = await response.text();
    if (bodyText.length > 16_384) throw new Error('KeyDesk response exceeded limit.');
    let result = null;
    try { result = JSON.parse(bodyText); } catch {}
    if (!response.ok) {
      if (response.status === 429) return res.status(429).json({ error: 'limit_reached', message: result?.message || 'Ya se solicitó una key gratuita recientemente.' });
      return res.status(response.status === 503 ? 503 : 502).json({ error: 'keydesk_unavailable', message: 'No se pudo emitir la key en este momento. Inténtalo más tarde.' });
    }
    const expiry = Date.parse(result?.expires_at);
    const remaining = expiry - Date.now();
    if (typeof result?.key !== 'string' || !/^HBOX-[A-HJ-NP-Z2-9]{11}$/.test(result.key) || result.app_id !== 'hbo' || !Number.isFinite(expiry) || remaining < 23 * 60 * 60 * 1000 || remaining > 25 * 60 * 60 * 1000) {
      return res.status(502).json({ error: 'keydesk_invalid_response', message: 'El servicio no confirmó una key HBOX válida por un día.' });
    }
    return res.json({ key: result.key, app_id: 'hbo', expires_at: new Date(expiry).toISOString(), demo: false });
  } catch {
    return res.status(502).json({ error: 'keydesk_unavailable', message: 'No se pudo emitir la key en este momento. Inténtalo más tarde.' });
  }
});
app.post('/api/reset', requireSameOrigin, (req, res) => {
  for (const name of ['rx7_fk_gate', 'rx7_fk_pending', 'rx7_fk_session', 'rx7_fk_claim']) clearCookie(res, name);
  return res.status(204).end();
});

app.use((req, res, next) => {
  if (hasGate(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'shortener_required', message: 'Vuelve a entrar mediante el enlace de acceso.' });
  return redirectThroughShortener(req, res);
});
app.use('/assets', express.static(path.join(publicDir, 'assets'), { fallthrough: false, maxAge: '1h', immutable: false }));
app.use((_req, res) => sendApp(res));
app.use((error, _req, res, _next) => {
  if (res.headersSent) return;
  const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
  return res.status(status).json({ error: 'request_failed', message: 'No se pudo completar la solicitud.' });
});

if (require.main === module) {
  try {
    if (!previewDemo) requireEnvironment();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  app.listen(port, '0.0.0.0', () => console.log(`RX7 FREE KEY listening on port ${port}`));
}

module.exports = { app, signPayload, verifyPayload, isAllowedShortenerUrl };
