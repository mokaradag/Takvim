'use client';
import { useEffect, useState } from 'react';
import { Icons } from '../../../components/icons';
import { COMPONENTS, severityLabel } from '../../../domain/observability/eventModel.js';
import { healthLabel } from '../../../domain/observability/healthModel.js';
import { formatBytes, formatDuration, formatRelativeTime, formatUptime } from '../../../domain/observability/metrics.js';
import { AdminSection, SkeletonRows } from '../components/AdminSection.jsx';
import { DetailDrawer, DrawerField } from '../components/DetailDrawer.jsx';
import { HealthDot } from '../components/HealthDot.jsx';
import { MetricTile } from '../components/MetricTile.jsx';
import { healthTone, severityTone } from '../systemAdminPresentation.js';

/**
 * Genel Durum.
 *
 * Yönetici on saniyede şu soruları yanıtlayabilmelidir: sistem sağlıklı mı,
 * ne bozuk, ne zaman bozuldu, ne yapmalıyım. Bu yüzden sıralama şudur:
 * durum → dikkat gerektirenler → bileşenler → göstergeler → eğilim → akış.
 */
function uptimeOf(components = []) {
  const application = components.find((component) => component.key === COMPONENTS.APPLICATION);
  return application?.detail?.uptimeSeconds ?? null;
}

function resourceOf(components = []) {
  return components.find((component) => component.key === COMPONENTS.RESOURCES)?.detail || null;
}

function outlookQueueOf(overview) {
  return overview?.outlook?.queue || null;
}

/** Yapay zekâ bileşeninin okunur künyesi; sayılar sunucu belleğinden gelir. */
function AiDrawerFields({ detail }) {
  const load = detail?.load;
  if (!load) return null;
  const telemetry = detail.telemetry || {};
  const sources = telemetry.bySource || {};
  const streams = telemetry.streams || null;
  const profiles = Object.entries(telemetry.byProfile || {});
  return (
    <>
      <DrawerField label="Etkin istek" value={`${load.active} / ${load.limits.maxActive}`} mono />
      <DrawerField label="Sıradaki istek" value={`${load.queued} / ${load.limits.maxQueued}`} mono />
      <DrawerField label="Kullanıcı başına sınır" value={`${load.limits.maxActivePerUser} etkin · ${load.limits.maxQueuedPerUser} sırada`} />
      <DrawerField label="Kapasite nedeniyle geri çevrilen" value={load.counters?.rejectedBusy ?? 0} mono />
      <DrawerField label="Sırada süresi dolan" value={load.counters?.queueTimeouts ?? 0} mono />
      <DrawerField label="Sağlayıcı P95" value={formatDuration(telemetry.latency?.provider?.p95Ms)} />
      {/* Rota AI akışı: ilk görünür metne kadar geçen süre ve akışların sonucu (içerik taşımaz). */}
      <DrawerField label="İlk metin P95" value={formatDuration(telemetry.latency?.firstToken?.p95Ms)} />
      {telemetry.assistantTurns && (
        <DrawerField label="Bilgin tur sonuçları" value={`Tamamlanan ${telemetry.assistantTurns.completed} · Başarısız ${telemetry.assistantTurns.failed} · Durdurulan ${telemetry.assistantTurns.cancelled}`} />
      )}
      {streams && (
        <DrawerField
          label="Sağlayıcı akış sonuçları"
          value={`Tamamlanan ${streams.completed ?? 0} · Durdurulan ${streams.cancelled ?? 0} · Yarıda kalan ${streams.interrupted ?? 0} · Süre aşımı ${streams.timeout ?? 0} · Başlamadan başarısız ${streams.failed ?? 0}`}
        />
      )}
      {profiles.length > 0 && (
        <DrawerField label="Profil dağılımı" value={profiles.map(([profile, count]) => `${profile} ${count}`).join(' · ')} mono />
      )}
      <DrawerField
        label="Anahtar kaynağı"
        value={`Kişisel ${sources.personal ?? 0} · Kurumsal ${sources.default ?? 0} · Anahtarsız ${sources.missing ?? 0}`}
      />
      <RotaDataDrawerFields rotaData={detail.rotaData} telemetry={telemetry} />
    </>
  );
}

const ESCALATION_REASON_LABELS = Object.freeze({ VERIFICATION_FAILED: 'Doğrulanamayan', LENGTH: 'Uzunluk sınırı', EMPTY_COMPLETION: 'Boş yanıt', REQUEST_DECLARATION: 'İstek bildirimi', OTHER: 'Diğer' });
const ESCALATION_OUTCOME_LABELS = Object.freeze({
  grounded: 'Kanıtlı', abstained: 'Çekimser', clarification: 'Açıklama', not_found: 'Bulunamadı', unavailable: 'Kullanılamıyor', general_redirect: 'Yönlendirme', failed: 'Doğrulanamayan', error: 'Hata', timeout: 'Süre aşımı', other: 'Diğer'
});
const countList = (entries, labels) => entries.map(([key, count]) => `${labels[key] || key} ${count}`).join(' · ');

/** Rota verisi araçları: yalnızca sayılar ve sonuç sınıfları (içerik, argüman ya da SQL taşımaz). */
export function RotaDataDrawerFields({ rotaData, telemetry }) {
  if (!rotaData?.enabled) return <DrawerField label="Rota verisi araçları" value="Kapalı" />;
  const tools = telemetry.tools || {};
  const grounding = telemetry.grounding || {};
  const planner = telemetry.planner || {};
  const withoutDecision = Math.max(0, Object.values(planner.semantic || {}).reduce((sum, count) => sum + count, 0)
    - Object.values(planner.decisions || {}).reduce((sum, count) => sum + count, 0));
  const evidence = rotaData.evidenceSchema?.ready === true ? 'Hazır' : rotaData.evidenceSchema?.ready === false ? 'Kurulmamış (0018)' : 'Henüz denetlenmedi';
  const failures = Object.entries(tools.byOutcome || {}).filter(([code]) => code !== 'OK');
  const escalations = grounding.escalations || {};
  const reasons = Object.entries(escalations.byReason || {});
  const outcomes = Object.entries(escalations.byOutcome || {});
  return (
    <>
      <DrawerField label="Rota verisi araçları" value={`Açık · Kanıt tablosu: ${evidence}`} />
      <DrawerField label="Araç çağrıları" value={`${tools.calls ?? 0} çağrı · P95 ${formatDuration(tools.latency?.p95Ms)}`} />
      {failures.length > 0 && (
        <DrawerField label="Araç hata sınıfları" value={failures.map(([code, count]) => `${code} ${count}`).join(' · ')} mono />
      )}
      <DrawerField
        label="Kanıta dayalı yanıtlar"
        value={`Kanıtlı ${grounding.grounded ?? 0} · Genel sohbete yönlendirilen ${grounding.general_redirect ?? 0} · Çekimser ${grounding.abstained ?? 0} · Açıklama ${grounding.clarification ?? 0} · Bulunamadı ${grounding.not_found ?? 0} · Kullanılamıyor ${grounding.unavailable ?? 0} · Doğrulanamayan ${grounding.failed ?? 0} · Düzeltilen ${grounding.repaired ?? 0}`}
      />
      <DrawerField
        label="Standart → Derin düşünme devri"
        value={[`${escalations.total ?? 0} devir`,
          ...(reasons.length ? [`Neden: ${countList(reasons, ESCALATION_REASON_LABELS)}`] : []),
          ...(outcomes.length ? [`Sonuç: ${countList(outcomes, ESCALATION_OUTCOME_LABELS)}`] : [])].join(' · ')}
      />
      <DrawerField label="Planlayıcı kararları" value={countList(Object.entries(planner.decisions || {}), { rota: 'Rota', general: 'Genel', clarify: 'Açıklama', abstain: 'Çekimser', invalid: 'Geçersiz', text_fields: 'Metin izni' }) || 'Henüz karar yok'} />
      <DrawerField label="Plan kararı oluşmayan turlar" value={withoutDecision} />
      <DrawerField label="Planlayıcı ret türleri" value={countList(Object.entries(planner.rejections || {}), {}) || 'Yok'} />
      <DrawerField label="Anlamsal danışmanlık" value={[countList(Object.entries(planner.semantic || {}), { reranked: 'Yeniden sıralı', first_stage: 'İlk aşama', unavailable: 'Kullanılamıyor' }) || 'Henüz ölçüm yok', countList(Object.entries(planner.semanticReasons || {}), { TIMEOUT: 'Süre aşımı', PROFILE_DISABLED: 'Kapalı', PROFILE_NOT_CONFIGURED: 'Tanımsız', MODEL_UNAVAILABLE: 'Model yok', INTERNAL_UNAVAILABLE: 'İç hata', OTHER: 'Diğer' }), `Çok bölümlü: ${planner.multiPart ?? 0}`].filter(Boolean).join(' · ')} />
      <DrawerField label="Görünür çıktısız model yanıtı" value={`${telemetry.emptyCompletions ?? 0}`} />
      {rotaData.toolGate && (
        <DrawerField label="Araç SQL kapısı" value={`Etkin ${rotaData.toolGate.active} · Sırada ${rotaData.toolGate.queued}`} mono />
      )}
    </>
  );
}

export function SystemOverviewTab({
  overview = null,
  loading = false,
  error = null,
  demoMode = false,
  onNavigate
}) {
  const [selection, setDetail] = useState(null);
  const selectedItem = selection?.kind === 'component'
    ? overview?.components?.find((item) => item.key === selection.id)
    : overview?.attention?.find((item) => item.id === selection?.id);
  const detail = selection && selectedItem ? { kind: selection.kind, item: selectedItem } : null;
  useEffect(() => {
    if (selection && !selectedItem) setDetail(null);
  }, [selection, selectedItem]);

  if (demoMode) {
    return (
      <div className="sysadmin-sheet">
        <AdminSection
          title="Canlı sistem durumu"
          description="Demo Kipinde üretim sağlık uçları çağrılmaz."
          empty
          emptyMessage="Demo Kipinde canlı gözlemlenebilirlik kullanılamaz."
          emptyHint="Gerçek Sistem verisine geçerek sağlık, başarım ve kuyruk ölçümlerini görüntüleyin."
        />
      </div>
    );
  }

  if (loading && !overview) {
    return (
      <div className="sysadmin-sheet">
        <section className="sysadmin-section"><SkeletonRows count={4} /></section>
        <section className="sysadmin-section"><SkeletonRows count={5} /></section>
      </div>
    );
  }

  const components = overview?.components || [];
  const attention = overview?.attention || [];
  const api = overview?.api || {};
  const trends = overview?.trends || {};
  const queue = outlookQueueOf(overview);
  const resources = resourceOf(components);
  const wbs = components.find((component) => component.key === COMPONENTS.CORPORATE_WBS);
  const reminder = components.find((component) => component.key === COMPONENTS.REMINDER);
  // Hiç veri alınamadıysa bölümler BOŞ değil, ALINAMADI durumundadır: "Açık bir
  // sorun yok" demek, ölçülemeyen bir sistemi sağlıklı göstermek olurdu.
  const requestError = !overview && error
    ? `Sistem durumu alınamadı (${error.code}). ${error.message || ''}`.trim()
    : null;
  // Kuyruk yaşı SUNUCU anlık görüntü anına göre hesaplanır; tarayıcı saatiyle
  // sunucu arasındaki kayma yanlış bir yaş (ve yanlış uyarı tonu) üretirdi.
  const generatedAtMs = overview?.generatedAt ? new Date(overview.generatedAt).getTime() : null;
  const oldestUnattemptedAt = overview?.outlook?.age?.oldestUnattemptedAt || null;
  const oldestUnattemptedMs = oldestUnattemptedAt ? new Date(oldestUnattemptedAt).getTime() : null;
  const oldestMinutes = Number.isFinite(generatedAtMs) && Number.isFinite(oldestUnattemptedMs)
    ? Math.max(0, (generatedAtMs - oldestUnattemptedMs) / 60000)
    : null;

  return (
    <div className="sysadmin-sheet">
      <AdminSection
        title="Dikkat Gerektirenler"
        error={requestError}
        empty={!requestError && attention.length === 0}
        emptyMessage="Açık bir sorun yok. Sağlıklı sistem sessizdir."
        emptyHint={overview?.alertsSchemaReady === false
          ? 'Uyarı tabloları bulunamadı; 0012 yükseltmesi uygulanmalıdır.'
          : null}
      >
        <ul className="sysadmin-issues">
          {attention.map((item) => (
            <li key={item.id} className="sysadmin-issue">
              <span className={`sysadmin-badge sysadmin-badge-${severityTone(item.severity)}`}>
                {severityLabel(item.severity)}
              </span>
              <div className="sysadmin-issue-copy">
                <strong>{item.summary}</strong>
                {item.action && <p>{item.action}</p>}
                <span className="sysadmin-issue-meta">
                  {[
                    item.component,
                    item.active ? 'Sürüyor' : 'Kapandı',
                    item.occurrenceCount > 1 && `${item.occurrenceCount} kez`,
                    `İlk ${item.firstSeenAt ? formatRelativeTime(item.firstSeenAt) : '—'}`,
                    `Son ${item.lastSeenAt ? formatRelativeTime(item.lastSeenAt) : '—'}`
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className="sysadmin-issue-actions">
                <button type="button" className="btn ghost sm" onClick={() => setDetail({ kind: 'attention', id: item.id })}>
                  Ayrıntı
                </button>
                <button type="button" className="btn ghost sm" onClick={() => onNavigate?.(item.tab, item.component)}>
                  İlgili sekmeyi aç
                </button>
              </div>
            </li>
          ))}
        </ul>
      </AdminSection>

      <AdminSection
        title="Bileşen sağlığı"
        error={requestError}
        empty={!requestError && components.length === 0}
        emptyMessage="Bileşen durumu alınamadı."
      >
        <div className="sysadmin-components">
          {components.map((component) => (
            <button
              key={component.key}
              type="button"
              className={`sysadmin-component sysadmin-component-${healthTone(component.state)}`}
              onClick={() => setDetail({ kind: 'component', id: component.key })}
            >
              <strong>{component.label}</strong>
              <HealthDot state={component.state} size={14} stale={component.stale} />
              <span className="sysadmin-component-message">{component.message}</span>
              <span className="sysadmin-component-meta">
                {component.durationMs != null && <span className="tabular">{formatDuration(component.durationMs)}</span>}
                <span>Son başarı: {component.lastSuccessAt ? formatRelativeTime(component.lastSuccessAt) : 'bilinmiyor'}</span>
              </span>
            </button>
          ))}
        </div>
      </AdminSection>

      <AdminSection
        title="İşletim göstergeleri"
        description={api.windowMs ? `Son ${Math.round(api.windowMs / 60000)} dakika` : null}
      >
        <div className="sysadmin-tile-grid">
          <MetricTile label="API P95" value={api.p95Ms} unit="ms" trend={trends.latencyP95}
            hint={api.count ? `${api.count} istek` : 'ölçüm yok'} />
          {/* Ölçüm YOKLUĞU "hata yok" değildir: telemetri gelmediğinde
              yönetici sıfır hata gördüğünü sanmamalıdır. */}
          <MetricTile label="Hata oranı" value={api.errorRate} unit="ratio" trend={trends.errorRate}
            trendColor="var(--status-overdue)"
            hint={api.errorCount == null ? 'ölçüm yok' : (api.errorCount ? `${api.errorCount} hata` : 'hata yok')} />
          <MetricTile label="Bekleyen Outlook" value={queue?.pending} unit="count"
            trend={trends.queueDepth} onClick={() => onNavigate?.('kuyruklar', COMPONENTS.OUTLOOK)} />
          <MetricTile label="Hatalı teslimat" value={queue?.failed} unit="count"
            tone={queue?.failed ? 'warn' : 'neutral'} onClick={() => onNavigate?.('kuyruklar', COMPONENTS.OUTLOOK)} />
          {/* Bekleyen kayıt yoksa yaş SIFIR değil, ÖLÇÜLEMEZDİR. */}
          <MetricTile label="En eski bekleyen" unit="minutes" value={oldestMinutes}
            hint="dakika (hiç denenmemiş kayıt)" />
          <MetricTile label="Son CN43N eşitlemesi" unit="raw"
            value={wbs?.detail?.lastSuccessfulSyncAt ? formatRelativeTime(wbs.detail.lastSuccessfulSyncAt) : '—'} />
          <MetricTile label="Son hatırlatma turu" unit="raw"
            hint={reminder?.detail?.lastRun?.observedAt ? 'Beş dakikalık zamanlayıcı ölçümü' : undefined}
            value={reminder?.detail?.lastRun?.observedAt || reminder?.detail?.lastRun?.completedAt
              ? formatRelativeTime(reminder.detail.lastRun.observedAt || reminder.detail.lastRun.completedAt)
              : reminder?.detail?.automaticEnabled || reminder?.detail?.overdueEnabled ? 'henüz yok' : 'kapalı'} />
          <MetricTile label="Süreç belleği" unit="raw"
            value={resources?.heapUsed != null ? formatBytes(resources.heapUsed) : '—'} trend={trends.memory} />
          <MetricTile label="Çalışma süresi" unit="raw" value={formatUptime(uptimeOf(components))} />
        </div>
      </AdminSection>

      <AdminSection
        title="Son işletim olayları"
        description="Yalnızca bu sunucunun kayıtları"
        error={requestError}
        empty={!requestError && (overview?.feed || []).length === 0}
        emptyMessage="Bu sunucuda henüz işletim olayı kaydedilmedi."
      >
        <ul className="sysadmin-feed">
          {(overview?.feed || []).map((entry, index) => (
            <li key={`${entry.at}-${entry.code}-${index}`}>
              <span className={`sysadmin-dot sysadmin-dot-${severityTone(entry.severity)}`} aria-hidden="true" />
              <span className="sysadmin-feed-summary">{entry.summary}</span>
              <span className="sysadmin-feed-meta">{entry.component} · {formatRelativeTime(entry.at)}</span>
            </li>
          ))}
        </ul>
      </AdminSection>

      {detail && (
        <DetailDrawer
          title={detail.kind === 'component' ? detail.item.label : detail.item.summary}
          subtitle={detail.kind === 'component' ? healthLabel(detail.item.state) : severityLabel(detail.item.severity)}
          onClose={() => setDetail(null)}
        >
          {detail.kind === 'component' ? (
            <div className="col" style={{ gap: 10 }}>
              <p className="sysadmin-drawer-message">{detail.item.message}</p>
              <DrawerField label="Bileşen" value={detail.item.key} mono />
              <DrawerField label="Durum" value={healthLabel(detail.item.state)} />
              <DrawerField label="Son denetim" value={detail.item.lastCheckedAt} mono />
              <DrawerField label="Son başarılı işlem" value={detail.item.lastSuccessAt || 'bilinmiyor'} mono />
              <DrawerField label="Yanıt süresi" value={detail.item.durationMs != null ? formatDuration(detail.item.durationMs) : null} />
              {detail.item.key === COMPONENTS.CORPORATE_WBS && (
                <>
                  <DrawerField label="Son başarılı eşitleme" value={detail.item.detail?.lastSuccessfulSyncAt || 'bilinmiyor'} mono />
                  <DrawerField label="Son içerik değişikliği" value={detail.item.detail?.lastContentChangeAt || 'bilinmiyor'} mono />
                  <DrawerField label="Proje" value={detail.item.detail?.projectCount ?? 0} mono />
                  <DrawerField label="WBS düğümü" value={detail.item.detail?.nodeCount ?? 0} mono />
                </>
              )}
              {detail.item.key === COMPONENTS.AI && <AiDrawerFields detail={detail.item.detail} />}
              {detail.item.detail && (
                <pre className="sysadmin-drawer-json">{JSON.stringify(detail.item.detail, null, 2)}</pre>
              )}
            </div>
          ) : (
            <div className="col" style={{ gap: 10 }}>
              <DrawerField label="Olay kodu" value={detail.item.code} mono />
              <DrawerField label="Bileşen" value={detail.item.component} mono />
              <DrawerField label="Ağırlık" value={severityLabel(detail.item.severity)} />
              <DrawerField label="İlk görülme" value={detail.item.firstSeenAt} mono />
              <DrawerField label="Son görülme" value={detail.item.lastSeenAt} mono />
              <DrawerField label="Yineleme" value={detail.item.occurrenceCount} mono />
              {detail.item.detail && <p className="sysadmin-drawer-message">{detail.item.detail}</p>}
              {detail.item.action && <p className="sysadmin-drawer-message"><Icons.Info size={12} /> {detail.item.action}</p>}
            </div>
          )}
        </DetailDrawer>
      )}
    </div>
  );
}
