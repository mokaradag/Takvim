import { createEventStreamParser } from '../../../../domain/ai/eventStreamParser.js';
import { REPORT_REFINEMENT_TIMEOUT_MS } from '../../../../domain/ai/report/reportRefinementActions.js';
import { RICH_TEXT_SCHEMA } from '../../../../domain/ai/report/reportRichText.js';
import { STUDIO_CONFIG_SCHEMA, STUDIO_DRAFT_VIEW_SCHEMA } from '../../../../domain/ai/report/reportStudioConfig.js';
import { publicRotaPath } from '../../../../lib/publicPath.js';
import { requestJson } from '../../../shared/jsonRequest.js';

/**
 * Yönetici Rapor Stüdyosu istemci sarmalayıcısı (4I-D).
 *
 * Tarayıcı yalnızca Rota sunucusuyla konuşur; model adı, profil, Sicil, kanıt paketi ya da onay beyanı gönderilmez.
 * Onay ve yetki her zaman sunucuda doğrulanır. Her sonuç aynı biçimdedir: başarıda `{ ok: true, ... }`, aksi hâlde
 * `{ ok: false, code, message, details }`. Korunan içerik tarayıcı depolamasına yazılmaz.
 */

const BASE = '/api/mergen-rota/ai/reports/executive';
/** Sunucu 15 sn'de bir canlı tutma gönderir; bu süre boyunca hiç bayt gelmezse bağlantı kopmuş sayılır. */
export const STUDIO_STREAM_INACTIVITY_MS = 45000;
const MAX_EVENT_CHARS = 4 * 1024 * 1024;
const DRAFT_TIMEOUT_MS = 120000;
const DOWNLOAD_URL_GRACE_MS = 5000;

function draftPath(draftId, suffix = '') {
  return `${BASE}/drafts/${encodeURIComponent(draftId)}${suffix}`;
}

function failure(response) {
  return {
    ok: false,
    code: response.code || 'REQUEST_FAILED',
    message: response.message || 'İşlem tamamlanamadı.',
    details: response.error?.details ?? response.details ?? null
  };
}

function invalidResponse() {
  return { ok: false, code: 'INVALID_RESPONSE', message: 'Sunucu işlemin sonucunu doğrulamadı.' };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDraftId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{24}$/u.test(value);

function isDraftView(draft, expectedId = null) {
  return draft?.sema === STUDIO_DRAFT_VIEW_SCHEMA && isDraftId(draft.kimlik)
    && (expectedId === null || expectedId === draft.kimlik)
    && Number.isSafeInteger(draft.surum) && draft.surum > 0
    && Number.isSafeInteger(draft.incelemeSurumu) && draft.incelemeSurumu > 0
    && Number.isFinite(draft.kalanMs) && draft.kalanMs >= 0
    && (draft.yerlesimOturumu === undefined || isDraftId(draft.yerlesimOturumu))
    && draft.yapilandirma?.sema === STUDIO_CONFIG_SCHEMA
    && ['istek', 'yazim', 'sunum', 'kunye'].every((field) => isObject(draft.yapilandirma[field]))
    && [draft.belge, draft.ozgun].every((doc) => doc?.sema === RICH_TEXT_SCHEMA && Array.isArray(doc.bolumler))
    && [draft.bolumler, draft.iddialar, draft.kanitlar, draft.revizyonlar].every(Array.isArray)
    && (draft.sorunluIddialar === undefined || Array.isArray(draft.sorunluIddialar))
    && [draft.rapor, draft.sunum, draft.model].every(isObject);
}

async function readErrorBody(response) {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

async function json(path, init, options, field, type = 'object') {
  const response = await requestJson(path, init, options);
  if (!response.ok) return failure(response);
  if (!Object.hasOwn(response, field) || (type === 'array' ? !Array.isArray(response[field]) : typeof response[field] !== type || response[field] === null)) {
    return invalidResponse();
  }
  return response;
}

/** Kullanıcının kendi etkin taslaklarının içeriksiz üstverisi (sayfa yenilendiğinde taslağı yeniden bulmak için). */
export function listStudioDrafts({ signal } = {}) {
  return json(`${BASE}/drafts`, { method: 'GET' }, { signal, timeoutMs: 15000 }, 'taslaklar', 'array');
}

export function loadStudioOptions({ signal } = {}) {
  return json(`${BASE}/options`, { method: 'GET' }, { signal, timeoutMs: 30000 }, 'durum', 'string');
}

export async function loadStudioDraft(draftId, { signal } = {}) {
  let firstReading = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const startedAt = performance.now();
    const result = await json(draftPath(draftId), { method: 'GET' }, { signal, timeoutMs: DRAFT_TIMEOUT_MS }, 'taslak');
    if (!result.ok) return result;
    if (!isDraftView(result.taslak, draftId)) return invalidResponse();
    const receivedAt = performance.now();
    const serverTime = result.okumaIslemMs;
    const measuredAt = Number.isFinite(serverTime) && serverTime >= 0 ? Math.min(receivedAt, startedAt + serverTime) : receivedAt;
    const { kalanMs, sonaErme } = result.taslak;
    if (kalanMs === 0) {
      if (result.taslak.kaynaklar?.sonaErme && result.taslak.kaynaklar.sonaErme === sonaErme) {
        return { ok: false, code: 'STUDIO_DRAFT_INVALIDATED', message: 'Rapora eklenen kaynakların süresi doldu. Raporu yeniden oluşturun.', details: { neden: 'kaynak' } };
      }
      return { ok: false, code: 'STUDIO_DRAFT_EXPIRED', message: 'Taslağın geçici süresi doldu.' };
    }
    // Toplam aktarım süresi, yanıtın dönmeden önceki bekleme süresini de içerir.
    if (kalanMs > receivedAt - measuredAt && (!firstReading || sonaErme !== firstReading.sonaErme || kalanMs < firstReading.kalanMs)) {
      return { ...result, measuredAt };
    }
    firstReading = { kalanMs, sonaErme };
  }
  return { ok: false, code: 'REQUEST_TIMEOUT', message: 'Taslağın kalan süresi doğrulanamadı. Yeniden deneyin.' };
}

async function writeDraftStatus(path, method, body, signal, timeoutMs) {
  const result = await json(path, { method, body: JSON.stringify(body) }, { signal, timeoutMs }, 'durum');
  if (!result.ok) return result;
  const status = result.durum;
  return Number.isSafeInteger(status.surum) && status.surum > 0
    && Number.isSafeInteger(status.incelemeSurumu) && status.incelemeSurumu > 0
    && ['taslak', 'onaylandi'].includes(status.durum)
    && Array.isArray(status.bolumler) && status.bolumler.every((section) => typeof section?.kimlik === 'string'
      && typeof section.duzenlendi === 'boolean' && typeof section.incelendi === 'boolean'
      && (section.kanitlar === undefined || (Array.isArray(section.kanitlar) && section.kanitlar.every((id) => typeof id === 'string'))))
    && (status.kompozisyon === undefined || isObject(status.kompozisyon))
    && (status.revizyonlar === undefined || Array.isArray(status.revizyonlar))
    && (status.kalanMs === undefined || (Number.isFinite(status.kalanMs) && status.kalanMs >= 0))
    ? result : invalidResponse();
}

export function saveStudioDraft(draftId, body, { signal } = {}) {
  const changesDocument = body?.belge !== undefined || body?.geriYukle !== undefined;
  return writeDraftStatus(draftPath(draftId), 'PATCH', body, signal, changesDocument ? DRAFT_TIMEOUT_MS : 30000);
}

export function discardStudioDraft(draftId, { reason = null, signal } = {}) {
  return json(draftPath(draftId), { method: 'DELETE', body: JSON.stringify(reason ? { neden: reason } : {}) }, { signal, timeoutMs: 15000 }, 'silindi', 'boolean');
}

export function refineStudioDraft(draftId, body, { signal } = {}) {
  return json(draftPath(draftId, '/refinements'), { method: 'POST', body: JSON.stringify(body) }, { signal, timeoutMs: REPORT_REFINEMENT_TIMEOUT_MS }, 'oneri');
}

export function approveStudioDraft(draftId, body, { signal } = {}) {
  return writeDraftStatus(draftPath(draftId, '/approval'), 'POST', body, signal, DRAFT_TIMEOUT_MS);
}

/**
 * Onaylı taslağın Word belgesini indirir. Belge yalnızca bellek içi nesne bağlantısıyla kaydettirilir ve bağlantı
 * tarayıcıya devretme payı sonunda bırakılır; içerik tarayıcı depolamasına yazılmaz.
 */
export async function downloadStudioDocument(draftId, surum, { signal, incelemeSurumu } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, DRAFT_TIMEOUT_MS);
  const checkCancellation = () => {
    if (controller.signal.aborted) throw new DOMException('Belge indirme durdu.', 'AbortError');
  };
  try {
    const response = await fetch(publicRotaPath(`${BASE}/drafts/${encodeURIComponent(draftId)}/document`), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ surum, incelemeSurumu }),
      signal: controller.signal
    });
    const type = String(response.headers.get('content-type') || '');
    if (!response.ok || !type.startsWith('application/vnd.openxmlformats-officedocument.wordprocessingml.document')) {
      let body;
      try {
        body = await readErrorBody(response);
      } catch (error) {
        if (response.status === 409) return { ok: false, code: 'STUDIO_EXPORT_RECHECK', message: 'Belge onayı yeniden doğrulanmalı.' };
        throw error;
      }
      if (response.status === 409 && !body?.error?.code) {
        return { ok: false, code: 'STUDIO_EXPORT_RECHECK', message: 'Belge onayı yeniden doğrulanmalı.' };
      }
      if (response.status !== 409) checkCancellation();
      return { ok: false, code: body?.error?.code || 'REQUEST_FAILED', message: body?.error?.message || 'Belge indirilemedi.', details: body?.error?.details ?? null };
    }
    const blob = await response.blob();
    checkCancellation();
    if (blob.size === 0) return invalidResponse();
    const disposition = String(response.headers.get('content-disposition') || '');
    const fileName = /filename="([A-Za-z0-9_.-]{1,120})"/u.exec(disposition)?.[1] || 'Yonetici_Raporu.docx';
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    try {
      anchor.href = url;
      anchor.download = fileName;
      anchor.rel = 'noopener';
      document.body.append(anchor);
      anchor.click();
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_GRACE_MS);
    }
    const state = response.headers.get('x-rota-snapshot');
    return { ok: true, fileName, size: blob.size, ...(state && { kayitlarDegisti: state === 'unknown' ? null : state === 'true' }) };
  } catch {
    if (signal?.aborted) return { ok: false, code: 'REQUEST_CANCELLED', message: 'Belge indirme iptal edildi.' };
    if (controller.signal.aborted) return { ok: false, code: 'REQUEST_TIMEOUT', message: 'Belge indirme zaman aşımına uğradı. Yeniden deneyin.' };
    return { ok: false, code: 'NETWORK', message: 'Belge indirilemedi.' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Rapor üretimi akışını okur. `onStage({ asama, durum, gecenMs })` gerçek evre olaylarını iletir. İptal için çağıranın
 * `signal`'ı kullanılır: bağlantı kapanınca sunucu kanıt sorgularını ve sağlayıcı çağrısını durdurur. Canlı tutma
 * yorumu ilerleme sayılmaz; `STUDIO_STREAM_INACTIVITY_MS` boyunca hiç bayt gelmezse bağlantı kopmuş sayılır.
 */
export async function streamStudioGeneration(config, { signal, onStage = () => {}, onAccepted, sources = null } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  let inactivity = null;
  let timedOut = false;
  let submitted = false;
  let draftId = null;
  const resetInactivity = () => {
    if (inactivity) clearTimeout(inactivity);
    inactivity = setTimeout(() => { timedOut = true; controller.abort(); }, STUDIO_STREAM_INACTIVITY_MS);
  };
  const cleanup = () => {
    if (inactivity) clearTimeout(inactivity);
    signal?.removeEventListener?.('abort', abort);
  };
  const recovery = () => ({ uncertain: true, ...(draftId ? { draftId } : {}) });
  const cancelledResult = () => (timedOut
    ? { ok: false, code: 'STREAM_INACTIVE', ...recovery(), message: 'Sunucu bağlantısı yanıt vermez oldu.' }
    : { ok: false, code: 'REQUEST_CANCELLED', message: 'Rapor üretimi iptal edildi.', cancelled: true, ...(submitted ? recovery() : {}) });
  const interrupted = (code, message) => ({
    ok: false, code, ...recovery(), message: message + ' Yeniden oluşturmak için Yapılandır aşamasını kullanın.'
  });
  if (controller.signal.aborted) {
    cleanup();
    return cancelledResult();
  }
  let response;
  try {
    resetInactivity();
    submitted = true;
    response = await fetch(publicRotaPath(`${BASE}/drafts`), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      // 4I-E1: ek kaynak yoksa gövde bugünküyle aynıdır.
      body: JSON.stringify(sources ? { yapilandirma: config, kaynaklar: sources } : { yapilandirma: config }),
      signal: controller.signal
    });
  } catch {
    cleanup();
    return controller.signal.aborted ? cancelledResult() : interrupted('NETWORK', 'Sunucuya ulaşılamadı.');
  }
  const type = String(response.headers.get('content-type') || '');
  if (response.status >= 400 && response.status < 500) submitted = false;
  if (!response.ok || !type.startsWith('text/event-stream') || !response.body) {
    let body;
    try {
      body = await readErrorBody(response);
    } catch {
      return controller.signal.aborted ? cancelledResult() : interrupted('NETWORK', 'Bağlantı koptu.');
    } finally {
      cleanup();
    }
    if (controller.signal.aborted) return cancelledResult();
    return { ok: false, code: body?.error?.code || 'REQUEST_FAILED', message: body?.error?.message || (submitted ? 'Üretimin sonucu doğrulanamadı. Taslak kaydedilmiş olabilir.' : 'Rapor üretimi başlatılamadı.'), details: body?.error?.details ?? null,
      ...(submitted && !body?.error?.code ? recovery() : {}) };
  }
  const parser = createEventStreamParser({ maxEventChars: MAX_EVENT_CHARS, tooLarge: () => new Error('STREAM_EVENT_TOO_LARGE') });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      let step;
      try {
        step = await reader.read();
      } catch {
        return controller.signal.aborted ? cancelledResult() : interrupted('NETWORK', 'Bağlantı koptu.');
      }
      if (controller.signal.aborted) return cancelledResult();
      if (step.done) break;
      resetInactivity();
      const events = parser.push(decoder.decode(step.value, { stream: true }));
      for (const { event, data } of events) {
        if (controller.signal.aborted) return cancelledResult();
        let payload = null;
        try { payload = JSON.parse(data); } catch { payload = null; }
        if (event === 'kabul' && draftId === null && isDraftId(payload?.taslakKimligi)) {
          draftId = payload.taslakKimligi;
          onAccepted?.(draftId);
        }
        if (event === 'asama' && payload) onStage(payload);
        if (event === 'taslak') {
          return isDraftView(payload?.taslak, draftId) ? { ok: true, taslak: payload.taslak, measuredAt: performance.now() }
            : { ...invalidResponse(), ...recovery() };
        }
        if (event === 'hata') {
          return { ok: false, code: payload?.kod || 'REQUEST_FAILED', message: payload?.ileti || 'Rapor üretilemedi.', details: payload?.ayrinti ?? null, retryable: Boolean(payload?.yenidenDenenebilir) };
        }
      }
    }
    return controller.signal.aborted ? cancelledResult() : interrupted('STREAM_INCOMPLETE', 'Rapor üretimi beklenmedik biçimde sonlandı.');
  } catch {
    return controller.signal.aborted ? cancelledResult() : { ...invalidResponse(), ...recovery() };
  } finally {
    cleanup();
    reader.cancel().catch(() => {});
  }
}

// ------------------------------------------------------------------ 4I-E1 ek kaynaklar

const SOURCE_UPLOAD_TIMEOUT_MS = 90000;
const isSourceSession = (value) => isObject(value) && typeof value.oturum === 'string' && /^[A-Za-z0-9_-]{24}$/u.test(value.oturum)
  && Array.isArray(value.belgeler) && isObject(value.butce) && Number.isFinite(value.kalanMs) && value.kalanMs >= 0;

async function sourceSession(path, init, options) {
  const measuredAt = performance.now();
  const result = await json(path, init, options, 'kaynakOturumu');
  if (!result.ok) return result;
  return isSourceSession(result.kaynakOturumu) ? { ...result, kaynakOturumu: { ...result.kaynakOturumu, measuredAt } } : invalidResponse();
}

function sourcePath(sessionId) {
  return `${BASE}/sources/${encodeURIComponent(sessionId)}`;
}

/** Kullanıcının açık geçici kaynak oturumlarını içeriksiz üstveriyle listeler. */
export async function listReportSourceSessions({ signal } = {}) {
  const measuredAt = performance.now();
  const result = await json(`${BASE}/sources`, { method: 'GET' }, { signal, timeoutMs: 15000 }, 'kaynakOturumlari', 'array');
  if (!result.ok) return result;
  const receivedAt = performance.now();
  return result.kaynakOturumlari.every(isSourceSession)
    ? { ...result, kaynakOturumlari: result.kaynakOturumlari.map((view) => ({ ...view, measuredAt, receivedAt })) }
    : invalidResponse();
}

/** Geçici kaynak oturumu açar (60 dakika; içerik yalnızca sunucu belleğinde). */
export function createReportSourceSession({ signal } = {}) {
  return sourceSession(`${BASE}/sources`, { method: 'POST', body: '{}' }, { signal, timeoutMs: 15000 });
}

export function readReportSourceSession(sessionId, { signal } = {}) {
  return sourceSession(sourcePath(sessionId), { method: 'GET' }, { signal, timeoutMs: 15000 });
}

/** Dosyayı base64 olarak okur; içerik tarayıcı depolamasına yazılmaz. */
export function readFileAsBase64(file, { signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal?.addEventListener('abort', abort, { once: true });
    reader.onload = () => {
      signal?.removeEventListener('abort', abort);
      const text = String(reader.result || '');
      const comma = text.indexOf(',');
      resolve(comma >= 0 ? text.slice(comma + 1) : '');
    };
    reader.onerror = reader.onabort = () => {
      signal?.removeEventListener('abort', abort);
      reject(new DOMException('Dosya okunamadı.', 'AbortError'));
    };
    reader.readAsDataURL(file);
  });
}

/** Oturuma tek belge yükler; sunucu belgeyi sınırlı çıkarıcıyla işler ve güncel oturum görünümünü döndürür. */
export function uploadReportSource(sessionId, { ad, icerik }, { signal } = {}) {
  return sourceSession(sourcePath(sessionId), { method: 'POST', body: JSON.stringify({ ad, icerik }) }, { signal, timeoutMs: SOURCE_UPLOAD_TIMEOUT_MS });
}

const isSourcePreview = (value) => isObject(value) && /^Y[1-9]\d{0,2}$/u.test(value.kimlik) && ['docx', 'pdf', 'xlsx'].includes(value.dosyaTuru)
  && isObject(value.ozet) && Array.isArray(value.uyarilar) && (value.kapsam === null || isObject(value.kapsam)) && typeof value.kapsanabilir === 'boolean'
  && (value.dosyaTuru === 'pdf' ? Array.isArray(value.sayfalar) : value.dosyaTuru === 'xlsx' ? Array.isArray(value.calismaSayfalari) : Array.isArray(value.bolumler));

/**
 * 4I-E4B: belgenin sınırlı içerik önizlemesini okur (`kapsam` verilmezse) ya da kapsamını değiştirir (`null` tüm
 * belge). Ölçümler ve geçerlilik sunucuda kalır; dönen değer yalnızca gösterim içindir. Model çağrısı yapılmaz.
 */
export async function inspectReportSource(sessionId, documentId, { kapsam, kapsamSurumu } = {}, { signal } = {}) {
  const measuredAt = performance.now();
  const body = kapsam === undefined ? { belge: documentId } : { belge: documentId, kapsam, kapsamSurumu };
  const result = await json(sourcePath(sessionId), { method: 'PATCH', body: JSON.stringify(body) }, { signal, timeoutMs: 15000 }, 'belge');
  if (!result.ok) return result;
  if (!isSourcePreview(result.belge) || result.belge.kimlik !== documentId || !isSourceSession(result.kaynakOturumu) || result.kaynakOturumu.oturum !== sessionId
    || typeof result.degisti !== 'boolean' || !Number.isSafeInteger(result.gecersizTaslak) || result.gecersizTaslak < 0) {
    return invalidResponse();
  }
  return { ...result, kaynakOturumu: { ...result.kaynakOturumu, measuredAt } };
}

/** `documentId` verilirse tek belgeyi, verilmezse bütün oturumu siler. */
export function deleteReportSource(sessionId, documentId = null, { signal } = {}) {
  const init = { method: 'DELETE', body: JSON.stringify(documentId ? { belge: documentId } : {}) };
  const options = { signal, timeoutMs: 15000 };
  return documentId ? sourceSession(sourcePath(sessionId), init, options) : json(sourcePath(sessionId), init, options, 'silindi', 'boolean');
}
