import { discardStudioDraft, readStudioDraft, saveStudioDraft } from '../../../../../../../../server/ai/report/reportStudioService.js';
import {
  assertStudioRequest,
  readOptionalStudioBody,
  readStudioBody,
  studioErrorResponse,
  studioJson,
  STUDIO_SAVE_BODY_BYTES,
  STUDIO_SMALL_BODY_BYTES
} from '../../../../../../../../server/ai/report/reportStudioRoutes.js';
import { withRouteObservability } from '../../../../../../../../server/observability/observeOperation.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

/** Taslak önizlemesi: her okumada güncel yetki ve kanıtla yeniden doğrulanır; başka kullanıcının taslağı 404 alır. */
export const GET = withRouteObservability('ai.api.report.studio.draft.read', async (request, context) => {
  const startedAt = Date.now();
  try {
    assertStudioRequest(request);
    const taslak = await readStudioDraft({ draftId: context?.params?.draftId, signal: request.signal });
    const measuredAt = Date.parse(taslak.sonaErme) - taslak.kalanMs;
    return studioJson({ ok: true, taslak, okumaIslemMs: Math.max(0, measuredAt - startedAt) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/** Düzenleme ve inceleme kaydı: beklenen sürümle; yanıt içerik taşımaz. */
export const PATCH = withRouteObservability('ai.api.report.studio.draft.save', async (request, context) => {
  try {
    assertStudioRequest(request);
    const body = await readStudioBody(request, { maxBytes: STUDIO_SAVE_BODY_BYTES });
    return studioJson({ ok: true, durum: await saveStudioDraft({ draftId: context?.params?.draftId, body }) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});

/** Taslaktan vazgeçme ya da not rızasının geri çekilmesi: içerik hemen bırakılır. */
export const DELETE = withRouteObservability('ai.api.report.studio.draft.discard', async (request, context) => {
  try {
    assertStudioRequest(request);
    const body = await readOptionalStudioBody(request, { maxBytes: STUDIO_SMALL_BODY_BYTES });
    return studioJson({ ok: true, ...(await discardStudioDraft({ draftId: context?.params?.draftId, body })) });
  } catch (error) {
    return studioErrorResponse(error, request.signal);
  }
});
