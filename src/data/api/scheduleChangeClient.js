import { publicRotaPath } from '../../lib/publicPath.js';
import { translateEntityRequest, restoreEntityResponse } from './activeActualIdAliases.js';

/**
 * İstek SÜRESİ SINIRLIDIR.
 *
 * Fetch'in kendiliğinden bir zaman aşımı yoktur: bağlantıyı kabul edip yanıt
 * göndermeyen (ya da başlıkları gönderip gövdeyi askıda bırakan) bir uç,
 * gönderim ve karar sözlerini sonsuza dek beklemede bırakıyordu.
 * Sayaç GÖVDE OKUNANA kadar açık tutulur; iptal edilen istek ağ hatası
 * biçimine çevrilir.
 */
const REQUEST_TIMEOUT_MS = 30000;

export async function requestJson(path, init, { restoreFormattingAliases = false } = {}) {
  const translated = translateEntityRequest(path, init);
  if (translated.failure) return translated.failure;
  ({ path, init } = translated);
  const abortable = typeof AbortController === 'function';
  const controller = abortable ? new AbortController() : null;
  const externalSignal = init?.signal;
  const onExternalAbort = () => controller?.abort();
  if (controller && externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort', onExternalAbort);
  };

  let response;
  try {
    response = await fetch(publicRotaPath(path), {
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      ...init,
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch {
    cleanup();
    return { ok: false, code: 'NETWORK', message: 'Sunucuya ulaşılamadı.' };
  }

  // KESİLEN gövde, boş gövdeden ayrılır: iptal `NETWORK` hatasıdır, ayrıştırıla-
  // mayan ama tamamlanmış bir gövde ise boş nesnedir (durum kodu eşlemesi korunur).
  // İç `.catch(() => ({}))` ikisini birleştirip zaman aşımına uğramış bir yanıtı
  // başarılı boş yanıt gibi gösteriyordu.
  let body;
  try {
    body = await response.json();
  } catch {
    if (controller?.signal.aborted) {
      cleanup();
      return { ok: false, code: 'NETWORK', message: 'Sunucuya ulaşılamadı.' };
    }
    body = {};
  } finally {
    cleanup();
  }
  if (!response.ok) {
    return {
      ok: false,
      ...(response.status >= 500 && init.method === 'POST' ? { uncertain: true } : {}),
      code: body?.error?.code || 'REQUEST_FAILED',
      message: body?.error?.message || 'İşlem tamamlanamadı.'
    };
  }
  const restored = restoreEntityResponse(body, {
    method: init?.method, guard: translated.responseGuard, account: translated.responseAccount, restoreFormattingAliases
  });
  return restored?.ok === false ? restored : { ok: true, value: restored };
}

export function submitScheduleChangeRequest(input) {
  return requestJson('/api/mergen-rota/schedule-changes', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function decideScheduleChangeRequest(requestId, decision, message = '') {
  return requestJson(`/api/mergen-rota/schedule-changes/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ decision, message })
  });
}

export function fetchScheduleChanges(query = {}) {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null && value !== ''));
  return requestJson(`/api/mergen-rota/schedule-changes?${params}`, { method: 'GET' });
}

export function markScheduleNotifications(notifications, action = 'read') {
  return requestJson('/api/mergen-rota/schedule-changes', {
    method: 'PATCH', body: JSON.stringify({ action, notifications: notifications.map(({ id, version }) => ({ id, version })) })
  });
}
