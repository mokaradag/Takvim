import 'server-only';
import { aiErrorResponse, assertSameOriginAiRequest, readJsonBody } from '../aiRouteSupport.js';
import { COMPONENTS, EVENT_SEVERITIES } from '../../../domain/observability/eventModel.js';
import { logEvent } from '../../observability/structuredLogger.js';
import { AiError } from '../aiErrors.js';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { RICH_TEXT_LIMITS } from '../../../domain/ai/report/reportRichText.js';
import { TOOL_ERROR_CODES, ToolError } from '../tools/toolErrors.js';
import { generateStudioDraft, StudioError } from './reportStudioService.js';

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu HTTP yardımcıları.
 *
 * Her Stüdyo isteği (GET dahil) aynı kaynaktan kabul edilir; oturum ve sahiplik hizmet katmanında denetlenir.
 * Yanıtlar önbelleğe alınmaz. Hata gövdesi var olan sözleşmeyi izler (`{ error: { code, message, details } }`) ve
 * korunan içerik, istem, model metni ya da yol taşımaz. Beklenen iş kuralı hataları günlüğe yazılmaz.
 */

const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });
/** İstemcinin JSON gösterimi: Unicode metin, en çok üç biçim işareti ve blok üstverisi. */
const { maxSections, maxBlocksPerSection, maxRunsPerBlock, maxDocumentChars } = RICH_TEXT_LIMITS;
const RUN_JSON_BYTES = Buffer.byteLength('{"metin":"","kalin":true,"italik":true,"alti_cizili":true},');
export const STUDIO_SAVE_BODY_BYTES = 4 * maxDocumentChars
  + maxSections * maxBlocksPerSection * (maxRunsPerBlock * RUN_JSON_BYTES + 64) + 2048;
export const STUDIO_SMALL_BODY_BYTES = 32 * 1024;
export const STUDIO_KEEPALIVE_MS = 15000;
const BODY_TIMEOUT_MS = 10000;

export function studioJson(body, { status = 200 } = {}) {
  return Response.json(body, { status, headers: NO_STORE });
}

export function studioErrorResponse(error, signal) {
  if (signal?.aborted || error?.name === 'AbortError') return aiErrorResponse(new AiError(AI_ERROR_CODES.AI_CANCELLED));
  if (error?.name === 'TimeoutError' || (error instanceof ToolError && error.code === TOOL_ERROR_CODES.TIMEOUT)) {
    return aiErrorResponse(new AiError(AI_ERROR_CODES.AI_TIMEOUT));
  }
  if (error instanceof ToolError && error.code === TOOL_ERROR_CODES.BUSY) return aiErrorResponse(new AiError(AI_ERROR_CODES.AI_BUSY));
  if (error instanceof StudioError) {
    return Response.json({ error: { code: error.code, message: error.message, details: error.details ?? null } }, { status: error.status, headers: NO_STORE });
  }
  return aiErrorResponse(error);
}

/** Gövdeyi sınırlı ve süreli okur; gövdesi gecikmeli damlatılan istek işlemi tutamaz. */
export async function readStudioBody(request, { maxBytes = STUDIO_SMALL_BODY_BYTES, allowEmpty = false } = {}) {
  const timeout = AbortSignal.timeout(BODY_TIMEOUT_MS);
  const deadline = AbortSignal.any([request.signal, timeout]);
  try {
    return await readJsonBody(request, { maxBytes, signal: deadline, allowEmpty });
  } catch (error) {
    if (timeout.aborted && deadline.reason === timeout.reason) {
      throw new StudioError('STUDIO_BODY_TIMEOUT', 'İstek gövdesi süre sınırında tamamlanmadı.');
    }
    if (request.signal.aborted) throw new AiError(AI_ERROR_CODES.AI_CANCELLED);
    throw error;
  }
}

/** Gövdesi isteğe bağlı uç (taslak silme): JSON gövde varsa aynı sınırlarla okunur, yoksa `null` döner. */
export async function readOptionalStudioBody(request, { maxBytes = STUDIO_SMALL_BODY_BYTES } = {}) {
  return readStudioBody(request, { maxBytes, allowEmpty: true });
}

export function assertStudioRequest(request) {
  assertSameOriginAiRequest(request);
}

/** Hata olayının içeriksiz gövdesi: kararlı kod, sade ileti, yeniden denenebilirlik. */
function errorPayload(error) {
  if (error instanceof StudioError) return { kod: error.code, ileti: error.message, ayrinti: error.details ?? null, yenidenDenenebilir: error.code === 'STUDIO_GENERATION_IN_PROGRESS' };
  if (error instanceof AiError) {
    return { kod: error.code, ileti: error.message, ayrinti: error.details?.reason ? { neden: error.details.reason } : null, yenidenDenenebilir: Boolean(error.retryable) };
  }
  if (error?.name === 'TimeoutError') return errorPayload(new AiError(AI_ERROR_CODES.AI_TIMEOUT));
  if (error?.code && typeof error.message === 'string' && error.name === 'ServerPersistenceError') {
    return { kod: error.code, ileti: error.message, ayrinti: null, yenidenDenenebilir: error.code === 'DATABASE_UNAVAILABLE' };
  }
  if (error?.name === 'ToolError') return { kod: error.code, ileti: error.message, ayrinti: null, yenidenDenenebilir: ['BUSY', 'TIMEOUT'].includes(error.code) };
  return { kod: 'STUDIO_INTERNAL_ERROR', ileti: 'Rapor üretimi beklenmeyen bir nedenle tamamlanamadı.', ayrinti: null, yenidenDenenebilir: false };
}

/**
 * Rapor üretimi akışı (Server-Sent Events; POST gövdesi gerektiği için `fetch` ile okunur). Olaylar: `asama`
 * (gerçekleşen evre), sonlandırıcı `taslak` ya da `hata`. Canlı tutma yorumu (`: canli`) ilerleme değildir. İstemci
 * bağlantıyı keserse üretim, kanıt sorgularından sağlayıcı çağrısına kadar iptal edilir; tek sonlandırıcı olay
 * garantilidir ve süreölçer her yolda temizlenir.
 */
export function studioGenerationResponse({ body, signal, deps = null }) {
  const encoder = new TextEncoder();
  const controller = new AbortController();
  let finish = () => {};
  const onAbort = () => {
    controller.abort(signal.reason);
    finish();
  };
  const stream = new ReadableStream({
    start(output) {
      let closed = false;
      let keepalive;
      finish = ({ cancelled = false } = {}) => {
        if (closed) return;
        closed = true;
        clearInterval(keepalive);
        signal?.removeEventListener('abort', onAbort);
        if (!cancelled) {
          try { output.close(); }
          catch (error) { controller.abort(error); }
        }
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      const write = (text) => {
        if (closed) return;
        try { output.enqueue(encoder.encode(text)); }
        catch (error) {
          finish({ cancelled: true });
          controller.abort(error);
        }
      };
      const send = (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      keepalive = setInterval(() => write(': canli\n\n'), STUDIO_KEEPALIVE_MS);
      keepalive.unref?.();
      const startedAt = Date.now();
      send('kabul', { an: new Date(startedAt).toISOString() });
      generateStudioDraft({
        body,
        signal: controller.signal,
        emit: ({ asama, durum }) => send('asama', { asama, durum, gecenMs: Date.now() - startedAt }),
        ...(deps ? { deps } : {})
      }).then((draft) => {
        send('taslak', { taslak: draft });
      }, (error) => {
        if (closed) return;
        const payload = errorPayload(error);
        if (error?.status >= 500 || payload.kod === 'STUDIO_INTERNAL_ERROR') {
          logEvent({
            severity: EVENT_SEVERITIES.ERROR,
            component: COMPONENTS.AI,
            operation: 'ai.report.studio.generation',
            code: payload.kod,
            message: 'Stüdyo rapor üretimi sunucu hatasıyla durdu.'
          });
        }
        send('hata', payload);
      }).catch((error) => {
        controller.abort(error);
      }).finally(finish);
    },
    cancel(reason) {
      finish({ cancelled: true });
      controller.abort(reason);
    }
  });
  return new Response(stream, {
    status: 200,
    headers: {
      ...NO_STORE,
      'content-type': 'text/event-stream; charset=utf-8',
      'x-accel-buffering': 'no',
      connection: 'keep-alive'
    }
  });
}

/** Word belgesi yanıtı: ek olarak indirilir, içerik türü kesin, önbelleğe alınmaz, MIME koklama kapalı. */
export function studioDocumentResponse({ buffer, dosyaAdi }) {
  return new Response(buffer, {
    status: 200,
    headers: {
      ...NO_STORE,
      'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'content-disposition': `attachment; filename="${dosyaAdi}"`,
      'x-content-type-options': 'nosniff',
      'content-length': String(buffer.length)
    }
  });
}
