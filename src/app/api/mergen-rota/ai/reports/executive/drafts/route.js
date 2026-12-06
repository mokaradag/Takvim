import { listStudioDrafts } from '../../../../../../../server/ai/report/reportStudioService.js';
import { assertStudioRequest, readStudioBody, studioErrorResponse, studioGenerationResponse, studioJson, STUDIO_GENERATION_BODY_BYTES } from '../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Yeni rapor taslağı üretimi (4I-D): yapılandırma → yetkili kanıt → plan → tek yazım çağrısı → taslak. Gövde
 * okunduktan sonra yanıt gerçek evre olaylarıyla akış olarak sürer; bağlantı kesilirse üretim iptal edilir.
 */
export const POST = withRouteObservability('ai.api.report.studio.generate', async (request) => {
  try {
    assertStudioRequest(request);
    const body = await readStudioBody(request, { maxBytes: STUDIO_GENERATION_BODY_BYTES });
    return studioGenerationResponse({ body, signal: request.signal });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/**
 * Kullanıcının kendi etkin taslaklarının içeriksiz üstverisi (kimlik, durum, sürüm, kalan süre). Sayfa yenilendiğinde
 * taslağın tarayıcı deposu kullanılmadan yeniden bulunmasını sağlar.
 */
export const GET = withRouteObservability('ai.api.report.studio.list', async (request) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await listStudioDrafts()) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
