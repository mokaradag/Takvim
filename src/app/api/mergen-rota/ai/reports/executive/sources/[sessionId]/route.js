import {
  deleteReportSource,
  inspectReportSource,
  readReportSourceSession,
  REPORT_SOURCE_UPLOAD_BODY_BYTES,
  REPORT_SOURCE_UPLOAD_TIMEOUT_MS,
  uploadReportSource
} from '../../../../../../../../server/ai/report/reportSourceService.js';
import {
  assertStudioRequest,
  readOptionalStudioBody,
  readStudioBody,
  studioErrorResponse,
  studioJson,
  STUDIO_SMALL_BODY_BYTES
} from '../../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/** Kaynak oturumunun içeriksiz görünümü; başka kullanıcının oturumu 404 alır. */
export const GET = withRouteObservability('ai.api.report.sources.read', async (request, context) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await readReportSourceSession({ sessionId: context?.params?.sessionId })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/**
 * Oturuma tek belge yükler (`{ ad, icerik: base64 }`). Gövde ancak oturum sahipliği, işlem kilidi ve sınırlar
 * doğrulandıktan sonra okunur; dosya sınırlı çıkarıcıyla işlenir, ham baytlar saklanmaz.
 */
export const POST = withRouteObservability('ai.api.report.sources.upload', async (request, context) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await uploadReportSource({
      sessionId: context?.params?.sessionId,
      signal: request.signal,
      readBody: (signal) => readStudioBody(request, { maxBytes: REPORT_SOURCE_UPLOAD_BODY_BYTES, timeoutMs: REPORT_SOURCE_UPLOAD_TIMEOUT_MS, signal })
    })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/** Gövdesiz istek oturumu, `{ belge }` gövdesi tek belgeyi siler; bağlı taslaklar hemen geçersizleşir. */
export const DELETE = withRouteObservability('ai.api.report.sources.delete', async (request, context) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await deleteReportSource({
      sessionId: context?.params?.sessionId,
      readBody: () => readOptionalStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES })
    })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/**
 * 4I-E4B: tek belgenin sınırlı içerik incelemesi (`{ belge }`) ve kapsam kararı (`{ belge, kapsam }`). İnceleme
 * hiçbir şeyi değiştirmez; kapsam değişikliği belgeyi kullanan taslakları mevcut kaynak yaşam döngüsüyle geçersiz kılar.
 */
export const PATCH = withRouteObservability('ai.api.report.sources.inspect', async (request, context) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await inspectReportSource({
      sessionId: context?.params?.sessionId,
      readBody: () => readStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES })
    })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
