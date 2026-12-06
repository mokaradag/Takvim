import { createReportSourceSession, listReportSourceSessions } from '../../../../../../../server/ai/report/reportSourceService.js';
import { assertStudioRequest, studioErrorResponse, studioJson } from '../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/**
 * Destekleyici kaynak oturumları (4I-E1). Oturum güvenilir kullanıcı kimliğine bağlı, 60 dakikalık ve geçicidir;
 * yanıtlar metin içermez (belge adı, özet, uyarı ve bütçe). Özellik kapalıysa içeriksiz 503 döner.
 */
export const GET = withRouteObservability('ai.api.report.sources.list', async (request) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await listReportSourceSessions()) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/** Yeni boş kaynak oturumu açar; belgeler ardından oturuma tek tek yüklenir. */
export const POST = withRouteObservability('ai.api.report.sources.create', async (request) => {
  try {
    assertStudioRequest(request);
    return studioJson({ ok: true, ...(await createReportSourceSession()) }, { status: 201 });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
