import 'server-only';
import { AI_ERROR_CODES } from '../../domain/ai/aiErrorCatalog.js';
import { COMPONENTS, EVENT_SEVERITIES } from '../../domain/observability/eventModel.js';
import { safeErrorResponse, ServerPersistenceError } from '../errors.js';
import { isSameOriginRequest } from '../identity/sameOriginRequest.js';
import { logEvent } from '../observability/structuredLogger.js';
import { AiError, isAiError } from './aiErrors.js';

/**
 * Yapay zekâ uçlarının ortak yanıt ve gövde yardımcıları.
 *
 * Yanıtlar önbelleğe alınmaz. Hata gövdesi var olan sözleşmeyi izler
 * (`{ error: { code, message, details } }`); yeniden denenebilir sonuçlar
 * `Retry-After` başlığı taşır.
 */

const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });
const MAX_BODY_BYTES = 8192;
/** Gövde tamponunun ilk boyu; dolunca iki katına, en çok gövde sınırına büyür. */
const BODY_BUFFER_BYTES = 16 * 1024;

export function aiJson(body, { status = 200 } = {}) {
  return Response.json(body, { status, headers: NO_STORE });
}

function invalidBody(reason) {
  return new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason } });
}

/**
 * Durum değiştiren her yapay zekâ isteği aynı kaynaktan gelmelidir.
 *
 * Gövdesiz `POST /probe` ve `POST /credential/validation` basit (ön denetimsiz)
 * isteklerdir: `SameSite=Lax` çerezi aynı sitedeki kardeş bir kaynağın
 * formuyla da gider ve kullanıcının anahtarıyla sağlayıcı çağrısı ya da kapasite
 * tüketimi tetiklenebilirdi. Denetim oturum çözümünden ÖNCE yapılır.
 */
export function assertSameOriginAiRequest(request) {
  if (!isSameOriginRequest(request)) {
    throw new ServerPersistenceError('FORBIDDEN', 'Yapay zekâ isteği aynı kaynaktan gelmelidir.');
  }
}

const requestMediaType = (request) => (request.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();

/**
 * İstek gövdesini SINIRLI okur; gövde yoksa `null` döner.
 *
 * `signal` işlemin süre sınırıdır: gövdeyi yavaşça damlatan istemci, okumayı
 * sınırın ötesinde tutamaz. Sinyal kesilince okuyucu iptal edilir ve
 * `signal.reason` fırlatılır. İstemcinin gövde gönderirken bağlantıyı kesmesi iç
 * hata değil, kararlı bir istek sonucudur. `contentRejection` verilirse gövde
 * yalnızca boş olabilir: ilk baytta o nedenle reddedilir.
 *
 * Parçalar geldikçe tek tampona kopyalanır: bellek gövdenin boyuyla artar, istemcinin onu kaç parçaya böldüğüyle değil.
 */
async function readBoundedBody(request, { maxBytes, signal, contentRejection = null }) {
  signal?.throwIfAborted();
  const reader = request.body?.getReader();
  if (!reader) return null;
  const onAbort = () => {
    reader.cancel(signal.reason).catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  const refuse = (reason) => {
    void reader.cancel().catch(() => {});
    return invalidBody(reason);
  };
  let buffer = Buffer.allocUnsafe(Math.min(maxBytes, BODY_BUFFER_BYTES));
  let total = 0;
  try {
    for (;;) {
      let step;
      try {
        step = await reader.read();
      } catch {
        signal?.throwIfAborted();
        throw invalidBody('BODY_INTERRUPTED');
      }
      // İptal edilen okuyucu bekleyen okumayı `done` ile bitirir; bu bir gövde sonu değildir.
      signal?.throwIfAborted();
      const { done, value } = step;
      if (done) break;
      if (!value.byteLength) continue;
      if (contentRejection) throw refuse(contentRejection);
      const end = total + value.byteLength;
      if (end > maxBytes) throw refuse('BODY_TOO_LARGE');
      if (end > buffer.length) {
        const larger = Buffer.allocUnsafe(Math.min(maxBytes, Math.max(end, buffer.length * 2)));
        buffer.copy(larger, 0, 0, total);
        buffer = larger;
      }
      buffer.set(value, total);
      total = end;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  return buffer.subarray(0, total);
}

/**
 * JSON gövdesini SINIRLI okur.
 *
 * Ayrıştırma hatası günlüğe yazılmaz ve yanıta taşınmaz: çalışma zamanının
 * JSON hata iletisi gövdenin bir parçasını (ör. bir API anahtarını) içerebilir.
 */
export async function readJsonBody(request, { maxBytes = MAX_BODY_BYTES, signal = null, allowEmpty = false } = {}) {
  const isJson = requestMediaType(request) === 'application/json';
  if (!isJson && !allowEmpty) throw invalidBody('CONTENT_TYPE');
  const bytes = await readBoundedBody(request, { maxBytes, signal, contentRejection: isJson ? null : 'CONTENT_TYPE' });
  if (allowEmpty && !bytes?.length) return null;
  if (!bytes) throw invalidBody('EMPTY_BODY');
  let parsed = null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalidBody('MALFORMED_JSON');
  return parsed;
}

/** Tek türde ikili gövde. Sınırı aştığını baştan bildiren istek hiç okunmaz; bildirmeyen, sınırda kesilir. */
export async function readBinaryBody(request, { mediaType, maxBytes, signal = null }) {
  if (requestMediaType(request) !== mediaType) throw invalidBody('CONTENT_TYPE');
  if (Number(request.headers.get('content-length')) > maxBytes) throw invalidBody('BODY_TOO_LARGE');
  const bytes = await readBoundedBody(request, { maxBytes, signal });
  if (!bytes?.length) throw invalidBody('EMPTY_BODY');
  return bytes;
}

function aiErrorBody(error) {
  return { error: { code: error.code, message: error.message, details: error.details ?? null } };
}

export function aiErrorResponse(error) {
  if (isAiError(error)) {
    const headers = { ...NO_STORE };
    if (error.retryAfterMs) headers['retry-after'] = String(Math.max(1, Math.ceil(error.retryAfterMs / 1000)));
    return Response.json(aiErrorBody(error), { status: error.status, headers });
  }
  // Oturum, yetki ve veritabanı hataları var olan sözleşmeyle döner; önbellek
  // anlamı öteki yapay zekâ yanıtlarıyla aynıdır.
  if (error instanceof ServerPersistenceError) {
    const response = safeErrorResponse(error);
    response.headers.set('cache-control', 'no-store');
    return response;
  }
  logEvent({
    severity: EVENT_SEVERITIES.ERROR,
    component: COMPONENTS.AI,
    operation: 'ai.api',
    code: AI_ERROR_CODES.AI_INTERNAL_ERROR,
    message: 'Yapay zekâ ucunda beklenmeyen hata.',
    error
  });
  const internal = new AiError(AI_ERROR_CODES.AI_INTERNAL_ERROR);
  return Response.json(aiErrorBody(internal), { status: internal.status, headers: NO_STORE });
}
