import { approveStudioDraft } from '../../../../../../../../../server/ai/report/reportStudioService.js';
import { assertStudioRequest, readStudioBody, studioErrorResponse, studioJson, STUDIO_SMALL_BODY_BYTES } from '../../../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/** Açık son onay: güncel sürüm, eksiksiz inceleme ve güncel yetki/kanıt yeniden doğrulamasıyla sunucuda verilir. */
export const POST = withRouteObservability('ai.api.report.studio.approve', async (request, context) => {
  try {
    assertStudioRequest(request);
    const body = await readStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES });
    return studioJson({ ok: true, durum: await approveStudioDraft({ draftId: context?.params?.draftId, body, signal: request.signal }) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
