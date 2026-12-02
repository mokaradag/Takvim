import { refineStudioDraft } from '../../../../../../../../../server/ai/report/reportStudioService.js';
import { assertStudioRequest, readStudioBody, studioErrorResponse, studioJson, STUDIO_SMALL_BODY_BYTES } from '../../../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Yöneticinin açıkça istediği tek bölüm ya da seçim düzeltmesi: tek sınırlı model çağrısı, otomatik yeniden deneme
 * yok. Öneri taslağa uygulanmaz; bağlantı kesilirse sağlayıcı çağrısı iptal edilir.
 */
export const POST = withRouteObservability('ai.api.report.studio.refine', async (request, context) => {
  try {
    assertStudioRequest(request);
    const body = await readStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES });
    return studioJson({ ok: true, oneri: await refineStudioDraft({ draftId: context?.params?.draftId, body, signal: request.signal }) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
