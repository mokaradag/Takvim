import { extractActualId } from '../domain/identity/actualId.js';
import { NOTIFICATION_SOURCES } from '../domain/notifications/notificationInbox.js';

/**
 * Zil ve Talepler yüzeylerinin ORTAK yazma eylemleri.
 *
 * Zil, Talepler sekmeleri ve Atama Koordinasyonu aynı yolu kullanır; her
 * yüzeyin kendi yeniden yükleme kuralı kalmaz. Bağımlılıklar dışarıdan verilir:
 * böylece yarış ve belirsiz sonuç senaryoları React olmadan, denetlenen
 * sözlerle sınanabilir.
 */

const SOURCES = new Set(Object.values(NOTIFICATION_SOURCES));
const AMBIGUOUS_OUTCOME_CODES = new Set(['NETWORK', 'REQUEST_TIMEOUT']);

/** Sonucu bilinmeyen bir yazma: istek gitti ama yanıt gelmedi. */
export const OUTCOME_UNKNOWN_MESSAGE = 'Sunucudan yanıt alınamadı; kararın kaydedilip kaydedilmediği doğrulanamadı. '
  + 'Güncel koordinasyon kaydı okundu; kaydı kontrol etmeden yeniden karar vermeyin.';
export const OUTCOME_UNKNOWN_UNRECONCILED_MESSAGE = 'Sunucudan yanıt alınamadı; kararın kaydedilip kaydedilmediği doğrulanamadı '
  + 've güncel durum doğrulanamadı. “Kaydı yenile” ile durumu kontrol edin. Aynı karar yeniden gönderilmeyecek.';

function actualModeFailure(operation, message) {
  return { ok: false, code: 'ACTUAL_MODE_REQUIRED', message, error: { kind: 'persistence', code: 'ACTUAL_MODE_REQUIRED', message, operation } };
}

function refreshFailure(reload) {
  return reload?.error || { code: reload?.code || 'REFRESH_FAILED', message: reload?.message || 'Veriler yenilenemedi.' };
}

export function createNotificationActions({
  isActualMode,
  flush,
  reloadData,
  applyStateAction,
  beginInboxRead,
  getInboxSequence = null,
  markItems,
  decideCoordination,
  readCoordination
}) {
  // Örtüşen okundu/temizlendi istekleri sıraya alınır: istemci başlangıç
  // sırasının sunucu işleme sırasından ayrışması engellenir.
  let markQueue = Promise.resolve();
  const submitted = new Set();

  async function refreshAfterWrite() {
    try {
      return await reloadData({ preserveFailedTaskUpdates: true });
    } catch {
      return { ok: false, code: 'REFRESH_FAILED', message: 'Veriler yenilenemedi.' };
    }
  }

  function enqueueMark(work) {
    const run = markQueue.then(work, work);
    markQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * Okundu / temizlendi.
   *
   * Sunucu güncel zil kutusunu aynı işlemde döndürür; yalnızca o uygulanır.
   * İşaret sürerken daha yüksek sıra numaralı bir anlık görüntü okuması
   * başlamışsa (işaret işlenmeden önce okumuş olabilir) işaret sonrası bir
   * uzlaştırma okuması yapılır. Belirsiz ağ/zaman aşımı hatalarında da
   * işlenen işaretin kaybolmaması için güncel durum okunur, ancak hata sonucu
   * gizlenmez.
   */
  function markNotifications(items = [], action = 'read') {
    if (!isActualMode()) return Promise.resolve(actualModeFailure('notifications/mark', 'Bildirimler yalnızca Gerçek Sistem kipinde işaretlenebilir.'));
    const notifications = items.filter((item) => item && SOURCES.has(item.source));
    if (!notifications.length) return Promise.resolve({ ok: true, value: { ok: true } });
    return enqueueMark(async () => {
      const inboxSequence = beginInboxRead();
      const result = await markItems(notifications, action);
      if (!result?.ok) {
        if (AMBIGUOUS_OUTCOME_CODES.has(result?.code)) {
          await refreshAfterWrite();
        }
        return result;
      }
      if (result.value?.inbox) {
        const superseded = typeof getInboxSequence === 'function' && getInboxSequence() > inboxSequence;
        applyStateAction({ type: 'notifications/inbox-refreshed', inbox: result.value.inbox, inboxSequence });
        if (superseded) {
          const reload = await refreshAfterWrite();
          return reload?.ok === false ? { ...result, refreshError: refreshFailure(reload) } : result;
        }
        return result;
      }
      const reload = await refreshAfterWrite();
      return reload?.ok === false ? { ...result, refreshError: refreshFailure(reload) } : result;
    });
  }

  /**
   * Atama koordinasyonu kararı.
   *
   * Başarı ancak sunucu işlemi kaydettikten sonra bildirilir; ardından görev
   * ve zil, karardan SONRA başlayan bir okumayla uzlaştırılır. Uzlaştırma
   * başarısızsa sonuç `refreshError` taşır ve arayüz bunu başarılı eşitleme
   * gibi göstermez. Yanıt alınamadıysa (zaman aşımı, kopan bağlantı) istek
   * YENİDEN GÖNDERİLMEZ: güncel durum okunur; ancak karar öncesi sürümle aynı
   * kalan veya listede gözlenemeyen bir okuma kesin uzlaştırma sayılmaz.
   */
  async function decideAssignmentCoordination(coordinationId, input) {
    const key = JSON.stringify([extractActualId(coordinationId) ?? coordinationId, input?.version]);
    if (submitted.has(key)) return { ok: false, code: 'ALREADY_SUBMITTED', message: 'Bu sürüm için karar zaten gönderildi.' };
    submitted.add(key);
    let result;
    try {
      result = await submitCoordination(coordinationId, input);
      return result;
    } finally {
      if (!result?.ok && result?.code !== 'OUTCOME_UNKNOWN') submitted.delete(key);
    }
  }

  async function submitCoordination(coordinationId, input) {
    if (!isActualMode()) {
      return actualModeFailure('assignment-coordination/decide', 'Atama koordinasyonu yalnızca Gerçek Sistem kipinde kullanılabilir.');
    }
    const flushed = await flush();
    if (flushed && flushed.ok === false) {
      return { ok: false, code: flushed.error?.code || 'FLUSH_FAILED', message: flushed.error?.message || 'Bekleyen değişiklikler kaydedilemedi.' };
    }
    let result;
    try {
      result = await decideCoordination(coordinationId, input);
    } catch {
      result = { ok: false, code: 'NETWORK' };
    }
    if (!result?.ok) {
      const ambiguous = AMBIGUOUS_OUTCOME_CODES.has(result?.code);
      if (ambiguous || result?.code === 'CONFLICT' || result?.code === 'FORBIDDEN') {
        // Zil önizlemesi sınırlıdır. Önce kaydı kendi yetki yüklemiyle kimliğinden
        // oku; ardından anlık görüntüyü yenile ki uzlaştırılan kayıttan daha eski
        // bir görev sorumlusu görünümü kalmasın.
        let lookup;
        try { lookup = await readCoordination(coordinationId); }
        catch { lookup = null; }
        const reload = await refreshAfterWrite();
        const observed = lookup?.ok ? lookup.value?.record : null;
        // Aynı sürüm, kararın henüz işlenmediği anlamına da gelebilir.
        const advanced = Boolean(observed?.version && input?.version && observed.version !== input.version);
        if (ambiguous) {
          return {
            ok: false,
            code: 'OUTCOME_UNKNOWN',
            message: advanced ? OUTCOME_UNKNOWN_MESSAGE : OUTCOME_UNKNOWN_UNRECONCILED_MESSAGE,
            reconciled: advanced,
            ...(advanced ? { record: observed } : {}),
            ...(advanced && reload?.ok === false ? { refreshError: refreshFailure(reload) } : {})
          };
        }
        return { ...result, record: observed };
      }
      return result;
    }
    const reload = await refreshAfterWrite();
    return reload?.ok === false ? { ...result, refreshError: refreshFailure(reload) } : result;
  }

  return { markNotifications, decideAssignmentCoordination };
}
