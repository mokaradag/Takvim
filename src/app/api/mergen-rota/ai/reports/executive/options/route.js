import { loadStudioOptions } from '../../../../../../../server/ai/report/reportStudioService.js';
import { assertStudioRequest, studioErrorResponse, studioJson } from '../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Yönetici Rapor Stüdyosu durumu ve yetkili seçenekleri (4I-D). Kapsam seçenekleri yalnızca oturumun yetki
 * bağlamından gelir; Stüdyo kapalıysa içeriksiz durum döner.
 */
export const GET = withRouteObservability('ai.api.report.studio.options', async (request) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await loadStudioOptions({ signal: request.signal })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
