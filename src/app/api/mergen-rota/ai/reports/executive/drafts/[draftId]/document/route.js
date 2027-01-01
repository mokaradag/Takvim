import { exportStudioDraft } from '../../../../../../../../../server/ai/report/reportStudioService.js';
import {
  assertStudioRequest,
  readStudioBody,
  studioDocumentResponse,
  studioErrorResponse,
  STUDIO_SMALL_BODY_BYTES
} from '../../../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Onaylanmış taslağın kurumsal Word belgesi. Her indirmede onay bağı, yetki ve kanıt sunucuda yeniden doğrulanır;
 * istemcinin "onaylandı" beyanına güvenilmez.
 */
export const POST = withRouteObservability('ai.api.report.studio.document', async (request, context) => {
  try {
    assertStudioRequest(request);
    const body = await readStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES });
    const { buffer, dosyaAdi, kayitlarDegisti } = await exportStudioDraft({ draftId: context?.params?.draftId, body, signal: request.signal });
    return studioDocumentResponse({ buffer, dosyaAdi, kayitlarDegisti });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
