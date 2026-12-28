import { randomBytes } from 'node:crypto';
import { APP_ROOT_PATH, IMPLICIT_SESSION_ENDPOINT, LOGIN_ENDPOINT } from './keycloakFlows.js';

/**
 * Implicit köprünün tarayıcı tarafı geri dönüş sayfası.
 *
 * Bu sayfa BİLİNÇLİ olarak sıradan bir uygulama sayfası değildir: URL parçası
 * (fragment) tam uygulama paketi yüklenmeden, ilk satırda işlenip SİLİNMELİDİR.
 * Bu yüzden route handler tek bir küçük HTML gövdesi döndürür.
 *
 * Jetonun yaşam alanı üçtür ve üçü de geçicidir:
 *   1. Keycloak'ın döndürdüğü URL parçası (hemen silinir),
 *   2. bu betiğin yerel değişkeni,
 *   3. köprü ucuna yapılan TEK kimlikli POST isteği.
 *
 * Jeton `localStorage`, `sessionStorage`, `IndexedDB`, çerez, sorgu dizesi veya
 * uygulama durumunda SAKLANMAZ ve hiçbir günlük çağrısına verilmez.
 */

const HTML_ESCAPES = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
});

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

/** `</script>` kaçışı ve satır ayırıcıları dâhil güvenli JavaScript dizgesi. */
export function escapeJsString(value) {
  return JSON.stringify(String(value ?? ''))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Yanıt başına kriptografik rastgele nonce (satır içi script + stil için). */
export function createCspNonce() {
  return randomBytes(18).toString('base64url');
}

export function contentSecurityPolicy(nonce) {
  const safeNonce = escapeHtml(nonce);
  return [
    "default-src 'none'",
    `script-src 'nonce-${safeNonce}'`,
    `style-src 'nonce-${safeNonce}'`,
    "connect-src 'self'",
    "img-src 'none'",
    "font-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'"
  ].join('; ');
}

export function implicitCallbackHeaders(nonce) {
  return {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store, max-age=0',
    pragma: 'no-cache',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': contentSecurityPolicy(nonce)
  };
}

/**
 * Açılış ekranının (styles/stage.css) zemini, ölçüleri ve ilerleme çubuğu. Sayfa
 * uygulamanın stil dosyasını yüklemez; değerler, Keycloak'tan uygulamaya
 * geçerken ekran değişmiş gibi görünmesin diye orayla aynı tutulur.
 */
const STYLES = `
  :root { color-scheme: dark; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    grid-template-rows: auto minmax(min-content, 1fr);
    background: rgb(13 31 76);
    color: #fff;
    font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
  }
  header, main { padding-inline: clamp(24px, 7vw, 112px); }
  header { display: flex; align-items: center; gap: 10px; min-height: 84px; font-size: 15px; font-weight: 650; }
  header span { padding-left: 11px; border-left: 1px solid rgb(255 255 255 / 28%); }
  main { display: grid; align-content: safe center; padding-block: 24px; }
  main > div { max-width: 400px; }
  h1 { margin: 0; font-size: clamp(26px, 3vw, 36px); font-weight: 650; line-height: 1.2; letter-spacing: -.015em; text-wrap: balance; }
  p { margin: 18px 0 0; color: rgb(198 209 234); font-size: 16px; line-height: 1.6; }
  a { color: #fff; }
  .ilerleme { position: relative; width: min(260px, 100%); height: 3px; margin-top: 28px; overflow: hidden; background: rgb(255 255 255 / 16%); }
  .ilerleme span { position: absolute; inset: 0 auto 0 0; width: 40%; background: rgb(255 112 58); animation: ilerleme 1.35s cubic-bezier(.65, 0, .35, 1) infinite; }
  @keyframes ilerleme { 0% { transform: translateX(-110%); } 100% { transform: translateX(275%); } }
  @media (width <= 640px) { main { align-content: start; } }
  @media (prefers-reduced-motion: reduce) { .ilerleme span { left: 30%; animation: none; } }
  @media (forced-colors: active) { .ilerleme span { background: Highlight; } }
  [hidden] { display: none; }
`.trim();

/**
 * Sayfa betiği. Sıra bilinçlidir: parça ÖNCE okunur, HEMEN silinir, ancak ondan
 * SONRA ağ isteği yapılır. Böylece jeton adres çubuğunda, geçmişte, `Referer`
 * başlığında veya yer imlerinde kalmaz.
 */
function callbackScript({ sessionEndpoint, appRootPath = APP_ROOT_PATH }) {
  return `
(function () {
  'use strict';

  var SESSION_ENDPOINT = ${escapeJsString(sessionEndpoint)};
  var APP_ROOT = ${escapeJsString(appRootPath)};

  function node(id) {
    return document.getElementById(id);
  }

  function showFailure(message) {
    var loading = node('rota-yukleniyor');
    var failure = node('rota-hata');
    var text = node('rota-hata-metni');
    if (loading) loading.hidden = true;
    if (failure) failure.hidden = false;
    if (text) text.textContent = message;
  }

  function safeReturnTo(value) {
    if (typeof value !== 'string') return APP_ROOT;
    // Tarayıcı, adresi çözmeden ÖNCE sekme/CR/LF karakterlerini atar:
    // '/\t/evil.example' denetimden geçip '//evil.example' olarak çözülüyordu.
    // Denetim bu yüzden denetim karakterleri temizlendikten SONRA yapılır.
    var cleaned = '';
    for (var index = 0; index < value.length; index += 1) {
      var code = value.charCodeAt(index);
      if (code > 31 && code !== 127) cleaned += value.charAt(index);
    }
    if (cleaned.charAt(0) !== '/' || cleaned.charAt(1) === '/') return APP_ROOT;
    if (cleaned.indexOf('\\\\') >= 0) return APP_ROOT;
    return cleaned;
  }

  var hash = window.location.hash || '';
  var fragment = new URLSearchParams(hash.charAt(0) === '#' ? hash.slice(1) : hash);
  var accessToken = fragment.get('access_token') || '';
  var state = fragment.get('state') || '';
  var providerError = fragment.get('error') || '';
  var providerErrorDescription = fragment.get('error_description') || '';

  // Parça DERHÂL silinir: ağ isteğinden, günlükten ve geçmişten önce.
  var fragmentCleared = false;
  try {
    history.replaceState(null, document.title, window.location.pathname + window.location.search);
    fragmentCleared = !window.location.hash;
  } catch (ignored) {
    fragmentCleared = false;
  }
  if (!fragmentCleared) {
    // Son çare: parçayı doğrudan adres çubuğundan düşür.
    try {
      window.location.hash = '';
      fragmentCleared = !window.location.hash || window.location.hash === '#';
    } catch (alsoIgnored) {
      fragmentCleared = false;
    }
  }
  fragment = null;
  hash = '';

  // KAPALI BAŞARISIZLIK: parça silinemiyorsa jeton adres çubuğunda ve geçmişte
  // kalır. Bu durumda jeton ağa HİÇ verilmez ve akış burada durur.
  if (!fragmentCleared) {
    accessToken = '';
    state = '';
    showFailure('Kimlik bilgisi adres çubuğundan temizlenemedi. Güvenlik nedeniyle oturum açma durduruldu.');
    return;
  }

  if (providerError) {
    var detail = String(providerErrorDescription).slice(0, 200);
    showFailure('Kimlik sağlayıcısı oturum açma isteğini reddetti.' + (detail ? ' (' + detail + ')' : ''));
    return;
  }
  if (!accessToken) {
    showFailure('Kimlik sağlayıcısından erişim jetonu alınamadı.');
    return;
  }
  if (!state) {
    showFailure('Oturum açma isteği doğrulanamadı: durum değeri alınamadı.');
    return;
  }

  fetch(SESSION_ENDPOINT, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Authorization': 'Bearer ' + accessToken,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ state: state })
  }).then(function (response) {
    // Jeton gönderildi; yerel kopya hemen bırakılır.
    accessToken = '';
    state = '';
    if (!response.ok) {
      showFailure('Kurumsal oturum doğrulanamadı. Lütfen yeniden oturum açın.');
      return null;
    }
    return response.json();
  }).then(function (payload) {
    if (!payload) return;
    if (payload.authenticated !== true) {
      showFailure('Kurumsal oturum doğrulanamadı. Lütfen yeniden oturum açın.');
      return;
    }
    window.location.replace(safeReturnTo(payload.returnTo));
  }).catch(function () {
    accessToken = '';
    state = '';
    showFailure('Kurumsal oturum sunucusuna ulaşılamadı. Lütfen yeniden deneyin.');
  });
})();
`.trim();
}

export function renderImplicitCallbackPage({
  nonce = createCspNonce(),
  sessionEndpoint = IMPLICIT_SESSION_ENDPOINT,
  loginPath = LOGIN_ENDPOINT
} = {}) {
  const safeNonce = escapeHtml(nonce);
  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>MERGEN Rota — Kurumsal oturum</title>
<style nonce="${safeNonce}">
${STYLES}
</style>
</head>
<body>
<header>
<svg viewBox="0 0 24 24" width="26" height="26" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="#fff" stroke-width="1.8"/><path d="M12 5.78 14.12 12H9.88Z" fill="#ff7a4d"/><path d="M12 18.22 9.88 12h4.24Z" fill="#fff"/><circle cx="12" cy="12" r="1.15" fill="rgb(13 31 76)"/></svg>
<span>MERGEN Rota</span>
</header>
<main>
<div id="rota-yukleniyor" role="status">
<h1>Kurumsal oturum hazırlanıyor</h1>
<p>Kurumsal oturumunuz doğrulanıyor. Lütfen bekleyin.</p>
<div class="ilerleme" aria-hidden="true"><span></span></div>
</div>
<div id="rota-hata" role="alert" hidden>
<h1>Kurumsal oturum açılamadı</h1>
<p id="rota-hata-metni"></p>
<p><a id="rota-yeniden" href="${escapeHtml(loginPath)}">Yeniden oturum aç</a></p>
</div>
</main>
<script nonce="${safeNonce}">
${callbackScript({ sessionEndpoint })}
</script>
</body>
</html>
`;
}

export function implicitCallbackResponse(options = {}) {
  const nonce = options.nonce || createCspNonce();
  return new Response(renderImplicitCallbackPage({ ...options, nonce }), {
    status: 200,
    headers: implicitCallbackHeaders(nonce)
  });
}
