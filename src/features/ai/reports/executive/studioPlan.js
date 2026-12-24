import { ReportRequestError, resolveReportPeriod } from '../../../../domain/ai/report/reportRequest.js';
import { businessDate } from '../../../../domain/calendar/businessDate.js';
import { formatDayRange, preflightStudioConfig, summarizeStudioConfig } from './studioModel.js';
import { structureReportPlan, structureSourceAvailability } from './studioStructureModel.js';
import { DEFAULT_REPORT_TITLE } from './StudioVisuals.jsx';

/**
 * Yapılandır ve Oluştur aşamalarının ortak belge görünümü: ön denetim sonucu, dönem, kaynak kullanılabilirliği, bölüm
 * planı ve kapak metinleri. Yalnızca yapılandırmadan türetilir; yetki kararı verilmez ve sunucuya istek yapılmaz.
 */
export function studioReportPlan({ config, options = null, sources = null, sourcesEditable = true, placementSession = null, now = Date.now() }) {
  const structureHeadings = options?.yapiBasliklari;
  const check = preflightStudioConfig(config, { now: new Date(now), structureHeadings });
  const request = config.istek;
  const period = resolvePeriod(request, businessDate(new Date(now)));
  const summary = summarizeStudioConfig(config, { options, normalized: check.normalized, period, errorField: check.field });
  const sourcesOpen = Boolean(sources && sourcesEditable && options?.kaynaklar?.durum === 'acik');
  const availability = structureSourceAvailability(config, sources, sourcesOpen, placementSession, performance.now());
  // Plan yalnızca kurumsal stil başlıkları yüklendiğinde gösterilir; aksi hâlde yapı kartı durumu açıklar.
  const plan = structureHeadings === null ? null : structureReportPlan(config, request.kapsam?.tur ?? null, structureHeadings, {
    availability, structured: check.ok ? Boolean(check.normalized.yapi) : undefined
  });
  return {
    check, period, summary, sourcesOpen, availability, plan,
    sourceNames: new Map(availability.sourceItems.map((item) => [item.kimlik, item.ad])),
    cover: {
      variant: config.sunum?.kapak, reportType: request.rapor_turu,
      title: config.kunye?.baslik?.trim() || DEFAULT_REPORT_TITLE, subtitle: config.kunye?.alt_baslik ?? '',
      period: period ? formatDayRange(period.baslangic, period.bitis) : '',
      scope: request.kapsam?.kimlikler?.length ? summary.find((line) => line.kimlik === 'kapsam').deger.replace(/^[^:]+:\s*/u, '') : ''
    }
  };
}

function resolvePeriod(request, today) {
  try {
    const { dateFrom, dateTo } = resolveReportPeriod(request.rapor_turu, request.donem, today);
    return { baslangic: dateFrom, bitis: dateTo };
  } catch (error) {
    if (error instanceof ReportRequestError) return null;
    throw error;
  }
}
