'use strict';

const TELEGRAM_GROUPS = Object.freeze({
  blizt: { label: 'BLIZT IOS', url: 'https://t.me/xitstylechanel' },
  rx7: { label: 'RX7 MODZ OFC', url: 'https://t.me/black_ios12' },
  daury: { label: 'DAURY IOS', url: 'https://t.me/+LkEqiRvrJIQzNzBh' }
});
const completed = new Set();
const activeTimers = new Map();
let turnstileId = null;
let keyTimer = null;
let lastKey = '';

const $ = selector => document.querySelector(selector);
const groupButtons = [...document.querySelectorAll('[data-group]')];

function updateProgress() {
  const count = completed.size;
  $('#progress-count').textContent = `${String(count).padStart(2, '0')} / 03`;
  $('#progress-fill').style.width = `${Math.round((count / 3) * 100)}%`;
  $('#progress-message').textContent = count === 3
    ? 'Los tres pasos están completos. Ya puedes continuar.'
    : `Te faltan ${3 - count} paso${3 - count === 1 ? '' : 's'} para continuar.`;
  $('#access-button').hidden = count !== 3;
  if (count === 3) $('#group-hint').textContent = 'Secuencia completa. Pulsa ACCEDER para continuar.';
}

function startGroupCountdown(button, groupId) {
  if (completed.has(groupId) || activeTimers.has(groupId)) return;
  const group = TELEGRAM_GROUPS[groupId];
  if (!group) return;

  // Abrir directamente desde el gesto evita que el navegador bloquee la pestaña.
  window.open(group.url, '_blank', 'noopener,noreferrer');
  button.disabled = true;
  button.classList.add('is-counting');
  let left = 3;
  const status = button.querySelector('.group-status');
  status.textContent = `ESPERA ${left}s`;

  const timer = window.setInterval(() => {
    left -= 1;
    if (left > 0) {
      status.textContent = `ESPERA ${left}s`;
      return;
    }
    window.clearInterval(timer);
    activeTimers.delete(groupId);
    completed.add(groupId);
    button.classList.remove('is-counting');
    button.classList.add('is-complete');
    status.textContent = 'COMPLETADO ✓';
    updateProgress();
  }, 1000);
  activeTimers.set(groupId, timer);
}

groupButtons.forEach(button => {
  button.addEventListener('click', () => startGroupCountdown(button, button.dataset.group));
});

function showError(message) {
  const error = $('#key-error');
  error.textContent = message;
  error.hidden = false;
}

function showKeyView() {
  $('#copy-button').classList.remove('copied');
  $('#copy-button').querySelector('span').textContent = 'COPIAR';
  $('#groups-view').hidden = true;
  $('#key-view').hidden = false;
  $('#captcha-note').textContent = 'Completa la verificación para solicitar una key.';
  $('#key-error').hidden = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  loadSiteConfig().then(config => {
    if (config.demo === true) {
      $('#captcha-note').textContent = 'Vista previa: la emisión está simulada y no genera una key real.';
      return issueKey('preview-demo-token', true);
    }
    if (!config.turnstileSiteKey) {
      showError('La verificación no está configurada. Inténtalo más tarde.');
      return;
    }
    loadTurnstile(config.turnstileSiteKey);
  }).catch(() => showError('No se pudo preparar la verificación segura. Inténtalo más tarde.'));
}

async function loadSiteConfig() {
  const response = await fetch('/api/config', { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('config_unavailable');
  return response.json();
}

function loadTurnstile(siteKey) {
  if (window.turnstile) return renderTurnstile(siteKey);
  if (document.querySelector('script[data-turnstile]')) {
    const wait = window.setInterval(() => {
      if (window.turnstile) {
        window.clearInterval(wait);
        renderTurnstile(siteKey);
      }
    }, 100);
    window.setTimeout(() => window.clearInterval(wait), 10000);
    return;
  }
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  script.defer = true;
  script.dataset.turnstile = 'true';
  script.onload = () => renderTurnstile(siteKey);
  script.onerror = () => showError('No se pudo cargar la verificación antiabuso.');
  document.head.append(script);
}

function renderTurnstile(siteKey) {
  if (!window.turnstile || turnstileId !== null) return;
  $('#captcha-note').textContent = 'Completa el control de seguridad para generar tu key.';
  turnstileId = window.turnstile.render('#turnstile-widget', {
    sitekey: siteKey,
    theme: 'dark',
    callback: token => {
      $('#captcha-note').textContent = 'Verificación completa. Solicitando tu key…';
      issueKey(token, false);
    },
    'expired-callback': () => {
      $('#captcha-note').textContent = 'La verificación venció. Complétala de nuevo.';
    },
    'error-callback': () => showError('La verificación no respondió. Inténtalo otra vez.')
  });
}

async function issueKey(token, demo) {
  if (!token || $('#key-loading').hidden === false || lastKey) return;
  $('#key-loading').hidden = false;
  $('#key-error').hidden = true;
  try {
    const response = await fetch('/api/key', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstile_token: token })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || 'No se pudo emitir la key. Inténtalo más tarde.');
    if (typeof data?.key !== 'string' || data.app_id !== 'hbo' || (demo && data.demo !== true)) {
      throw new Error('El servicio no confirmó una key HBOX válida.');
    }
    lastKey = data.key;
    $('#key-value').textContent = data.key;
    $('#key-loading').hidden = true;
    $('#key-result').hidden = false;
    $('#captcha-area').hidden = true;
    $('#copy-status').textContent = 'La key se ocultará al terminar el contador. No compartas la pantalla.';
    beginKeyTimer();
  } catch (error) {
    $('#key-loading').hidden = true;
    showError(error.message || 'No se pudo emitir la key. Inténtalo más tarde.');
    if (window.turnstile && turnstileId !== null) window.turnstile.reset(turnstileId);
  }
}

function beginKeyTimer() {
  let seconds = 15;
  $('#seconds-left').textContent = String(seconds);
  keyTimer = window.setInterval(() => {
    seconds -= 1;
    $('#seconds-left').textContent = String(Math.max(seconds, 0));
    if (seconds <= 0) {
      window.clearInterval(keyTimer);
      keyTimer = null;
      expireKeyView();
    }
  }, 1000);
}

async function expireKeyView() {
  lastKey = '';
  $('#key-value').textContent = '—';
  $('#key-result').hidden = true;
  $('#copy-status').textContent = 'El tiempo terminó. Volviendo al inicio del acortador…';
  try {
    await fetch('/api/reset', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
  } catch {}
  window.location.assign('/');
}

$('#copy-button').addEventListener('click', async () => {
  if (!lastKey) return;
  try {
    await navigator.clipboard.writeText(lastKey);
    $('#copy-status').textContent = 'Key copiada. El contador sigue activo.';
    $('#copy-button').classList.add('copied');
    $('#copy-button').querySelector('span').textContent = 'COPIADA';
  } catch {
    $('#copy-status').textContent = 'No se pudo copiar automáticamente. Selecciona la key antes de que termine el contador.';
  }
});

$('#access-button').addEventListener('click', showKeyView);
$('#back-button').addEventListener('click', () => {
  if (keyTimer) window.clearInterval(keyTimer);
  keyTimer = null;
  lastKey = '';
  $('#key-value').textContent = '—';
  $('#key-result').hidden = true;
  $('#key-view').hidden = true;
  $('#groups-view').hidden = false;
  $('#captcha-area').hidden = false;
  $('#key-loading').hidden = true;
  $('#key-error').hidden = true;
  $('#copy-button').classList.remove('copied');
  $('#copy-button').querySelector('span').textContent = 'COPIAR';
  if (window.turnstile && turnstileId !== null) window.turnstile.remove(turnstileId);
  turnstileId = null;
});

updateProgress();
