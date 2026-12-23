'use client';
import { useCallback, useState } from 'react';
import { DataTable } from '../../../components/DataTable.jsx';
import { PAST_DATE_PRESETS, timestampDay } from '../../../components/dateMatchesFilter.js';
import { Icons } from '../../../components/icons';
import { GAUGE_KEYS, GAUGE_LABELS, TIME_RANGES, formatBytes, formatDuration, formatPercent, formatRelativeTime } from '../../../domain/observability/metrics.js';
import { AdminSection } from '../components/AdminSection.jsx';
import { MetricTile } from '../components/MetricTile.jsx';
import { TrendChart } from '../components/TrendChart.jsx';
import { baselineNarrative, stalenessNotice } from '../systemAdminPresentation.js';
import { loadSystemPerformanceRequest } from '../systemAdminClient.js';
import { useAdminResource } from '../useAdminResource.js';

/**
 * Performans.
 *
 * Geçmiş SQL'de saklanır; grafikler sayfa açıkken biriken geçici bir diziden
 * değil, kalıcı toplamlardan çizilir. Aralık sunucuda sınırlanır ve bu sekme
 * genel bakıştan DAHA SEYREK yenilenir: maliyetli veri, yalnızca bakılırken ve
 * ölçülü sıklıkta okunur.
 */
const PERFORMANCE_REFRESH_MS = 60000;

function gaugePoints(gauges, key) {
  return (gauges?.[key] || []).map((point) => ({ bucketStart: point.bucketStart, value: point.value }));
}

/**
 * Anlık ölçümü yazan en fazla uygulama örneği sayısı. Birden çok örnekte değer
 * SÜREÇLER ARASI ortalamadır; yapay zekâ kapasite sınırları da süreç başına
 * olduğu için grafik bunu açıkça söyler.
 */
export function gaugeInstanceCount(gauges, keys) {
  return keys.reduce((highest, key) => (gauges?.[key] || [])
    .reduce((max, point) => Math.max(max, Number(point.instanceCount) || 1), highest), 1);
}

/**
 * Değer SÜREÇ BAŞINA ortalamadır. Örnek sayısı yalnızca bilgi olarak verilir:
 * süreçler aralığın tamamında birlikte çalışmamış ya da eşit sayıda örnek
 * yazmamış olabilir; "örnek sayısı × ortalama" toplam yükü doğru anlatmaz.
 */
export function aiLoadDescription(instanceCount) {
  const base = 'Değerler uygulama örneği (süreç) başına zaman ağırlıklı ortalamadır; kapasite sınırları da süreç başınadır.';
  return instanceCount > 1
    ? `${base} Bu aralıkta ${instanceCount} uygulama örneği ölçüm yazdı; örnekler aynı sürede çalışmamış olabileceği için toplam yük bu değerden türetilemez.`
    : base;
}

function resourceValue(metric, format) {
  if (!metric?.available) return 'ölçülemiyor';
  return format(metric.value);
}

/**
 * Birleştirilmiş yüzdelik KESİN değildir.
 *
 * Kovalar arası ağırlıklı ortalama, birleşik örneklerin gerçek yüzdeliği
 * değildir; değer bu yüzden "≈" ile sunulur ve kesin sanılmaz.
 */
function percentileText(value, approximate) {
  const text = formatDuration(value);
  return approximate && text !== '—' ? `≈ ${text}` : text;
}

const measured = (key, label, render, extra = {}) => ({
  key,
  label,
  type: 'number',
  align: 'number',
  className: 'tabular',
  // ÖLÇÜLEMEYEN değer sıfır sayılmaz; iki yönde de en sonda kalır.
  value: (row) => (row[key] == null || row[key] === '' ? null : Number(row[key])),
  render,
  ...extra,
});

const OPERATION_COLUMNS = [
  { key: 'operation', label: 'İşlem', type: 'text', className: 'sysadmin-op-name', value: (row) => row.operation },
  measured('count', 'Sayı', (row) => row.count),
  ...['50', '95', '99'].map((rank) => measured(`p${rank}Ms`, `P${rank}`, (row) => percentileText(row[`p${rank}Ms`], row.percentilesApproximate), { unit: ' ms' })),
  measured('errorRate', 'Hata oranı', (row) => formatPercent(row.errorRate), {
    unit: ' %',
    value: (row) => (row.errorRate == null ? null : row.errorRate * 100),
  }),
  {
    key: 'lastSeenAt',
    label: 'Son görülme',
    type: 'date',
    align: 'number',
    className: 'muted',
    presets: PAST_DATE_PRESETS,
    value: (row) => timestampDay(row.lastSeenAt),
    sortValue: (row) => row.lastSeenAt,
    render: (row) => (row.lastSeenAt ? formatRelativeTime(row.lastSeenAt) : '—'),
  },
];
const SLOWEST_FIRST = { key: 'p95Ms', dir: 'desc' };

export function SystemPerformanceTab({ enabled = true }) {
  const [range, setRange] = useState('24h');

  const loader = useCallback((options) => loadSystemPerformanceRequest(range, options), [range]);
  const resource = useAdminResource(loader, { intervalMs: PERFORMANCE_REFRESH_MS, enabled });
  const data = resource.data?.range?.id === range ? resource.data : null;

  const operations = data?.operations || [];

  if (!enabled) {
    return (
      <AdminSection
        title="Başarım ölçümleri"
        icon="Chart"
        empty
        emptyMessage="Demo Kipinde üretim başarım verisi okunmaz."
        emptyHint="Gerçek Sistem verisine geçerek P50/P95/P99, hata oranı ve kaynak eğilimlerini görüntüleyin."
      />
    );
  }

  const notice = stalenessNotice({ stale: resource.stale, lastUpdatedAt: resource.lastUpdatedAt, error: resource.error });
  const summary = data?.summary || {};
  const resources = data?.resources || {};
  const approximate = summary.percentilesApproximate === true;
  // Hiç veri alınamadıysa "ölçülen işlem yok" DEĞİL, "alınamadı" gösterilir.
  const requestError = !data && resource.error
    ? `Başarım verisi alınamadı (${resource.error.code}). ${resource.error.message || ''}`.trim()
    : null;
  const bucketSeconds = Math.round((data?.range?.bucketMs || 300000) / 1000);

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="sysadmin-toolbar">
        <div className="seg sysadmin-range" role="group" aria-label="Zaman aralığı">
          {Object.values(TIME_RANGES).map((option) => (
            <button
              key={option.id}
              type="button"
              className={range === option.id ? 'active' : ''}
              aria-pressed={range === option.id}
              onClick={() => setRange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="sysadmin-toolbar-right">
          {notice && <span className="sysadmin-stale-note">{notice}</span>}
          <button type="button" className="btn ghost sm" onClick={resource.refresh} disabled={resource.refreshing}>
            <Icons.Refresh size={13} className={resource.refreshing ? 'sysadmin-spin' : ''} /> Yenile
          </button>
        </div>
      </div>

      {data?.schemaReady === false && (
        <div className="card sysadmin-warning" role="status">
          <Icons.Database size={14} aria-hidden="true" />
          Telemetri tabloları bulunamadı. <code>database/MR_Upgrade_0012_System_Observability.sql</code> betiği
          çalıştırılana kadar geçmiş eğilim saklanmaz; yalnızca bu sürecin belleğindeki özet gösterilir.
        </div>
      )}

      <AdminSection
        title="Özet"
        icon="Activity"
        loading={resource.loading}
        error={requestError}
        description={approximate
          ? 'Yüzdelikler birden çok kovanın ağırlıklı ortalamasıdır; “≈” ile işaretli değerler yaklaşıktır.'
          : null}
      >
        <div className="sysadmin-tile-grid">
          <MetricTile label="İstek sayısı" value={summary.count} unit="count" icon="Table" />
          <MetricTile label="Hata oranı" value={summary.errorRate} unit="ratio" icon="Alert"
            tone={summary.errorRate > 0 ? 'warn' : 'neutral'}
            hint={baselineNarrative(data?.baseline?.errorRate, { unit: 'ratio' })} />
          <MetricTile label="Ortalama süre" value={summary.avgMs} unit="ms" icon="Clock" />
          <MetricTile label="P50" value={percentileText(summary.p50Ms, approximate)} unit="raw" icon="Clock" />
          <MetricTile label="P95" value={percentileText(summary.p95Ms, approximate)} unit="raw" icon="Clock"
            hint={baselineNarrative(data?.baseline?.p95, { unit: 'ms' })} />
          <MetricTile label="P99" value={percentileText(summary.p99Ms, approximate)} unit="raw" icon="Clock" />
          <MetricTile label="En yavaş gözlem" value={summary.maxMs} unit="ms" icon="TrendUp" />
          <MetricTile label="Güncel pencere" value={data?.live?.p95Ms} unit="ms" icon="Activity"
            hint={data?.live?.count ? `${data.live.count} istek (son 15 dk)` : 'son 15 dakikada istek yok'} />
        </div>
      </AdminSection>

      <AdminSection
        title="Yanıt süresi dağılımı"
        icon="Chart"
        description="Kovalar arası yüzdelikler ağırlıklı ortalamadır; kesin değer güncel pencerede hesaplanır."
        loading={resource.loading}
      >
        <TrendChart
          label="P50, P95 ve P99 yanıt süresi"
          unit="ms"
          bucketSeconds={bucketSeconds}
          series={[
            { id: 'p95', label: 'P95', color: 'var(--accent)', points: (data?.series || []).map((row) => ({ bucketStart: row.bucketStart, value: row.p95Ms })) },
            { id: 'p50', label: 'P50', color: 'var(--status-done-ink)', points: (data?.series || []).map((row) => ({ bucketStart: row.bucketStart, value: row.p50Ms })) },
            { id: 'p99', label: 'P99', color: 'var(--status-blocked-ink)', dashed: true, points: (data?.series || []).map((row) => ({ bucketStart: row.bucketStart, value: row.p99Ms })) }
          ]}
        />
      </AdminSection>

      <div className="sysadmin-chart-grid">
        <AdminSection title="Hata oranı" icon="Alert" loading={resource.loading}>
          <TrendChart
            label="Hata oranı eğilimi"
            unit="ratio"
            bucketSeconds={bucketSeconds}
            series={[{ id: 'error', label: 'Hata oranı', color: 'var(--status-overdue-ink)', points: (data?.series || []).map((row) => ({ bucketStart: row.bucketStart, value: row.errorRate })) }]}
          />
        </AdminSection>
        <AdminSection title="İstek hacmi" icon="TrendUp" loading={resource.loading}>
          <TrendChart
            label="İstek hacmi eğilimi"
            unit="count"
            bucketSeconds={bucketSeconds}
            series={[{ id: 'count', label: 'İstek', color: 'var(--c-cyan)', points: (data?.series || []).map((row) => ({ bucketStart: row.bucketStart, value: row.count })) }]}
          />
        </AdminSection>
        <AdminSection title={GAUGE_LABELS[GAUGE_KEYS.PROCESS_HEAP_USED]} icon="Layers" loading={resource.loading}>
          {/* Değerler BAYT'tır: birimsiz sayı olarak yazılırsa eksen ve nokta
              etiketleri okunamaz büyüklükte tam sayılar gösterir. */}
          <TrendChart
            label="Süreç belleği eğilimi"
            unit="bytes"
            bucketSeconds={bucketSeconds}
            series={[{ id: 'heap', label: 'Yığın', color: 'var(--c-purple)', points: gaugePoints(data?.gauges, GAUGE_KEYS.PROCESS_HEAP_USED) }]}
          />
        </AdminSection>
        {/* Kuyruk DERİNLİĞİ (kayıt) ile kuyruk YAŞI (dakika) aynı eksene
            çizilemez: ölçekleri birbirini bastırır ve eksen iki ayrı birimi
            temsil etmiş olurdu. İki ayrı grafik kullanılır. */}
        <AdminSection title={GAUGE_LABELS[GAUGE_KEYS.OUTLOOK_QUEUE_PENDING]} icon="Mail" loading={resource.loading}>
          <TrendChart
            label="Outlook kuyruk derinliği"
            unit="count"
            bucketSeconds={bucketSeconds}
            series={[
              { id: 'pending', label: 'Bekleyen kayıt', color: 'var(--accent)', points: gaugePoints(data?.gauges, GAUGE_KEYS.OUTLOOK_QUEUE_PENDING) }
            ]}
          />
        </AdminSection>
        <AdminSection title={GAUGE_LABELS[GAUGE_KEYS.OUTLOOK_QUEUE_OLDEST_MINUTES]} icon="Clock" loading={resource.loading}>
          <TrendChart
            label="Outlook kuyruğunda en eski bekleyen kaydın yaşı"
            unit="minutes"
            bucketSeconds={bucketSeconds}
            series={[
              { id: 'oldest', label: 'En eski (dk)', color: 'var(--status-blocked-ink)', points: gaugePoints(data?.gauges, GAUGE_KEYS.OUTLOOK_QUEUE_OLDEST_MINUTES) }
            ]}
          />
        </AdminSection>
        {/* Etkin ve sıradaki yapay zekâ istekleri aynı birimi (istek) taşır. */}
        <AdminSection
          title="Yapay zekâ yükü"
          icon="Sparkles"
          loading={resource.loading}
          description={aiLoadDescription(gaugeInstanceCount(data?.gauges, [GAUGE_KEYS.AI_ACTIVE_REQUESTS, GAUGE_KEYS.AI_QUEUED_REQUESTS]))}
        >
          <TrendChart
            label="Süreç başına etkin ve sıradaki yapay zekâ istekleri (ortalama)"
            unit="count"
            bucketSeconds={bucketSeconds}
            series={[
              { id: 'ai-active', label: `${GAUGE_LABELS[GAUGE_KEYS.AI_ACTIVE_REQUESTS]} (süreç başı)`, color: 'var(--accent)', points: gaugePoints(data?.gauges, GAUGE_KEYS.AI_ACTIVE_REQUESTS) },
              { id: 'ai-queued', label: `${GAUGE_LABELS[GAUGE_KEYS.AI_QUEUED_REQUESTS]} (süreç başı)`, color: 'var(--status-blocked-ink)', dashed: true, points: gaugePoints(data?.gauges, GAUGE_KEYS.AI_QUEUED_REQUESTS) }
            ]}
          />
        </AdminSection>
      </div>

      <AdminSection
        title="Yavaş İşlemler"
        icon="Table"
        description="Ortalama gecikmeye göre en yavaş işlemler. Sütun başlıklarından sıralayın ve süzün."
        loading={resource.loading}
        error={requestError}
        empty={!resource.loading && !requestError && operations.length === 0}
        emptyMessage="Bu aralıkta ölçülen işlem yok."
      >
        <div className="sysadmin-table-wrap">
          {/* Tabloya ERİŞİLEBİLİR AD verilir; ekran okuyucu kullanıcısı sayfadaki
              öteki tablolardan ayırabilmelidir. */}
          <DataTable className="tbl sysadmin-table" aria-label="Yavaş işlemler" rows={operations} columns={OPERATION_COLUMNS}
            rowKey={(row) => row.operation} initialSort={SLOWEST_FIRST} />
        </div>
      </AdminSection>

      <AdminSection
        title="Süreç ve sunucu kaynakları"
        icon="Server"
        description="Bu platformda ölçülemeyen değerler uydurulmaz; açıkça “ölçülemiyor” yazar."
        loading={resource.loading}
      >
        <div className="sysadmin-resource-grid">
          <ResourceRow label="Çalışma zamanı" value={resources.runtimeVersion || 'bilinmiyor'} />
          <ResourceRow label="Platform" value={resources.platform || 'bilinmiyor'} />
          <ResourceRow label="Süreç belleği (RSS)" value={resourceValue(resources.rss, formatBytes)} />
          <ResourceRow label="Kullanılan yığın" value={resourceValue(resources.heapUsed, formatBytes)} />
          <ResourceRow label="Yığın toplamı" value={resourceValue(resources.heapTotal, formatBytes)} />
          <ResourceRow label="Yığın kullanım oranı" value={resourceValue(resources.heapUsedRatio, formatPercent)} />
          <ResourceRow label="Süreç CPU kullanımı" value={resourceValue(resources.cpuPercent, (value) => `%${value.toFixed(1)}`)} />
          <ResourceRow label="Olay döngüsü gecikmesi" value={resourceValue(resources.eventLoopDelayMs, formatDuration)} />
          <ResourceRow label="Sunucu yük ortalaması" value={resourceValue(resources.hostLoadAverage, (value) => value.toFixed(2))} />
          <ResourceRow label="Sunucu belleği kullanımı" value={resourceValue(resources.hostMemory?.usedRatio, formatPercent)} />
        </div>
      </AdminSection>
    </div>
  );
}

function ResourceRow({ label, value }) {
  return (
    <div className="sysadmin-resource-row">
      <span>{label}</span>
      <strong className="tabular">{value}</strong>
    </div>
  );
}
