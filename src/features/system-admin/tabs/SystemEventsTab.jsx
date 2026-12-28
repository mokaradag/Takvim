'use client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../../components/icons';
import { ColumnHeadRow, useColumnOrder } from '../../../components/ColumnOrder.jsx';
import { ColumnHead } from '../../../components/useTableColumns.jsx';
import { countRangeText } from '../../../domain/numbers/countRange.js';
import { ALERT_STATES, severityLabel } from '../../../domain/observability/eventModel.js';
import { TIME_RANGES, formatRelativeTime } from '../../../domain/observability/metrics.js';
import { AdminSection } from '../components/AdminSection.jsx';
import { DetailDrawer, DrawerField } from '../components/DetailDrawer.jsx';
import { alertStateLabel, severityTone, stalenessNotice } from '../systemAdminPresentation.js';
import { acknowledgeAlertRequest, loadSystemEventsRequest } from '../systemAdminClient.js';
import { useAdminResource } from '../useAdminResource.js';

/**
 * Hatalar ve Olaylar.
 *
 * Ham günlük dökümü DEĞİLDİR: yinelenen aynı sorun tek satırda toplanır, her
 * kayıt kararlı bir kod ve ilişkilendirme kimliği taşır. Yönetici buradan
 * "ne oldu, kaç kez oldu, hâlâ sürüyor mu, ne yapmalıyım" sorularını
 * yanıtlayabilir.
 */
const EVENTS_REFRESH_MS = 30000;
const PAGE_SIZE = 25;

const EMPTY_FILTERS = Object.freeze({ severity: '', component: '', code: '', search: '', occurrences: null, state: 'active', range: '24h' });

const EVENT_CELLS = {
  occurredAt: (event) => <td key="occurredAt" className="muted">{formatRelativeTime(event.occurredAt)}</td>,
  severity: (event) => (
    <td key="severity">
      <span className={`sysadmin-badge sysadmin-badge-${severityTone(event.severity)}`}>{severityLabel(event.severity)}</span>
    </td>
  ),
  component: (event) => <td key="component" className="tabular sysadmin-ref">{event.component}</td>,
  code: (event) => <td key="code" className="tabular sysadmin-ref">{event.code}</td>,
  summary: (event) => <td key="summary">{event.summary}</td>,
  occurrenceCount: (event) => <td key="occurrenceCount" className="tabular" data-align="number">{event.occurrenceCount}</td>
};

function EventTable({ columns, events, empty, onOpen }) {
  const captionId = useId();
  const order = useColumnOrder('olaylar', columns);
  // Tabloya ERİŞİLEBİLİR AD verilir: ekran okuyucu ile tablo tablo gezen
  // kullanıcı, sayfadaki öteki tablolardan ayırt edebilmelidir.
  return (
    <table className="tbl sysadmin-table" aria-labelledby={captionId}>
      <caption id={captionId} className="sr-only">Olay geçmişi</caption>
      <thead>
        <ColumnHeadRow order={order}>
          {order.columns.map((column) => <ColumnHead key={column.key} column={column} />)}
          {/* Boş başlık, ayrıntı düğmesi sütununun amacını duyurmazdı. */}
          <th><span className="sr-only">İşlemler</span></th>
        </ColumnHeadRow>
      </thead>
      <tbody>
        {empty && !events.length && <tr><td colSpan={columns.length + 1}>Seçilen süzgeçlerle olay bulunamadı.</td></tr>}
        {events.map((event) => (
          <tr key={event.id}>
            {order.ids.map((id) => EVENT_CELLS[id](event))}
            <td style={{ textAlign: 'right' }}>
              <button type="button" className="btn ghost sm" onClick={() => onOpen(event.id)} aria-label={`${event.summary} ayrıntısını aç`}>
                <Icons.ChevronRight size={12} />
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SystemEventsTab({ enabled = true, focusedComponent = null, navigationToken = 0 }) {
  const [filters, setFilters] = useState(() => ({ ...EMPTY_FILTERS, component: focusedComponent || '' }));
  const [offset, setOffset] = useState(0);
  // Çekmece kaydın KOPYASINI değil KİMLİĞİNİ tutar: tıklama anındaki kopya,
  // yoklama uyarıyı güncelledikten ya da başka bir yönetici onayladıktan sonra
  // eski durumu ve geçersiz "Uyarıyı onayla" eylemini göstermeyi sürdürürdü.
  const [selection, setSelection] = useState(null);
  const [acknowledging, setAcknowledging] = useState(null);
  const [acknowledgeError, setAcknowledgeError] = useState(null);
  const selectDetail = (next) => {
    setAcknowledgeError(null);
    setSelection(next);
  };
  // Onay akışının TAMAMI (istek + yenileme) tek uçuşla korunur.
  const acknowledgeLockRef = useRef(false);

  const loader = useCallback((options) => loadSystemEventsRequest({
    ...filters,
    occurrences: countRangeText(filters.occurrences),
    offset,
    limit: PAGE_SIZE
  }, options), [filters, offset]);
  const resource = useAdminResource(loader, { intervalMs: EVENTS_REFRESH_MS, enabled });

  // Başlangıç değeri bir KEZ okunur; sağlık şeridi bu sekme açıkken başka bir
  // bileşen seçtiğinde süzgeç de değişmelidir, yoksa ekran bir öncekinin
  // olaylarını göstermeye devam eder.
  useEffect(() => {
    setOffset(0);
    setFilters((current) => (current.component === (focusedComponent || '')
      ? current
      : { ...current, component: focusedComponent || '' }));
  }, [focusedComponent, navigationToken]);

  const setFilter = (key, value) => {
    setOffset(0);
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const acknowledge = async (alertId) => {
    // İki onay üst üste binerse ikinci yenileme düşer ve ikinci uyarı bir
    // sonraki yoklamaya kadar açık görünürdü.
    if (acknowledgeLockRef.current) return false;
    acknowledgeLockRef.current = true;
    setAcknowledging(alertId);
    setAcknowledgeError(null);
    try {
      const response = await acknowledgeAlertRequest(alertId);
      // Başarısız onay SESSİZ geçmez: durum değişmediği halde çekmece
      // kapanırsa yönetici uyarının onaylandığını sanır.
      if (!response?.ok) {
        setAcknowledgeError(response?.message || 'Uyarı onaylanamadı.');
        return false;
      }
      await resource.refresh(true);
      return true;
    } finally {
      acknowledgeLockRef.current = false;
      setAcknowledging(null);
    }
  };

  const data = resource.data;
  const total = data?.total || 0;

  // Yenileme toplamı azaltabilir (süzgeç, saklama sınırı): geçersiz kalan bir
  // sapma boş sayfa ve "51–10 / 10" gibi anlamsız bir aralık gösterirdi.
  useEffect(() => {
    if (!data) return;
    const lastPageOffset = total > 0 ? Math.max(0, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE) : 0;
    if (offset > lastPageOffset) setOffset(lastPageOffset);
  }, [data, total, offset]);

  // Seçili kayıt listeden düştüyse (çözüldü, süzgeç değişti, saklama sınırı)
  // çekmece KAPANIR; bayat bir kopyayı göstermeye devam etmez.
  useEffect(() => {
    if (!selection || !data) return;
    const source = selection.kind === 'alert' ? (data.alerts || []) : (data.events || []);
    if (!source.some((item) => item.id === selection.id)) setSelection(null);
  }, [data, selection]);

  if (!enabled) {
    return (
      <AdminSection
        title="İşletim olayları"
        empty
        emptyMessage="Demo Kipinde işletim olayları okunmaz."
        emptyHint="Gerçek Sistem verisine geçerek uyarıları, olay geçmişini ve ilişkilendirme kimliklerini görüntüleyin."
      />
    );
  }

  const alerts = data?.alerts || [];
  const events = data?.events || [];
  const filtered = Object.entries(EMPTY_FILTERS).some(([key, value]) => filters[key] !== value);
  // Çekmece HER render'da güncel listeden çözülür: onay ve yoklama sonrası
  // ekranda kaydın son durumu durur.
  const detail = selection
    ? (selection.kind === 'alert' ? alerts : events).find((item) => item.id === selection.id) || null
    : null;
  const notice = stalenessNotice({ stale: resource.stale, lastUpdatedAt: resource.lastUpdatedAt, error: resource.error });
  const hasNext = offset + PAGE_SIZE < total;
  // Hiç veri alınamadıysa "kayıt yok" DEĞİL, "alınamadı" gösterilir.
  const requestError = !data && resource.error
    ? `Olaylar alınamadı (${resource.error.code}). ${resource.error.message}`
    : null;

  // Olaylar sunucuda sayfalanır: başlıklar yukarıdaki süzgeçlerle aynı sorguyu yazar.
  const choice = (key, options, initial = '') => ({
    value: filters[key] === initial ? '' : filters[key],
    onChange: (value) => setFilter(key, value || initial),
    options: [{ value: '', label: 'Tümü' }, ...options]
  });
  const named = (options) => (options || []).map((option) => ({ value: option.id, label: option.label || option.id }));
  const columns = [
    { key: 'occurredAt', label: 'Zaman', control: { ...choice('range', [], EMPTY_FILTERS.range), options: named(Object.values(TIME_RANGES)).map((option) => (option.value === EMPTY_FILTERS.range ? { ...option, value: '' } : option)) } },
    { key: 'severity', label: 'Ağırlık', control: choice('severity', named(data?.filters?.severities)) },
    { key: 'component', label: 'Bileşen', control: choice('component', named(data?.filters?.components)) },
    { key: 'code', label: 'Kod', control: choice('code', (data?.filters?.codes || []).map(({ id }) => ({ value: id, label: id }))) },
    { key: 'summary', label: 'Özet', control: { type: 'text', value: filters.search, onChange: (value) => setFilter('search', value || '') } },
    { key: 'occurrenceCount', label: 'Yineleme', align: 'number', control: { type: 'number', value: filters.occurrences, onChange: (value) => setFilter('occurrences', value || null) } }
  ];

  return (
    <div className="sysadmin-sheet">
      <div className="sysadmin-filters" role="search">
        <label className="sysadmin-filter sysadmin-filter-grow">
          <span className="sr-only">Ara</span>
          <input
            className="input"
            type="search"
            value={filters.search}
            placeholder="Özet ya da olay kodu ara"
            onChange={(event) => setFilter('search', event.target.value)}
          />
        </label>
        <label className="sysadmin-filter">
          <span className="sr-only">Ağırlık</span>
          <select className="input" value={filters.severity} onChange={(event) => setFilter('severity', event.target.value)}>
            <option value="">Tüm ağırlıklar</option>
            {(data?.filters?.severities || []).map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="sysadmin-filter">
          <span className="sr-only">Bileşen</span>
          <select className="input" value={filters.component} onChange={(event) => setFilter('component', event.target.value)}>
            <option value="">Tüm bileşenler</option>
            {(data?.filters?.components || []).map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="sysadmin-filter">
          <span className="sr-only">Olay kodu</span>
          <select className="input" value={filters.code} onChange={(event) => setFilter('code', event.target.value)}>
            <option value="">Tüm kodlar</option>
            {(data?.filters?.codes || []).map((option) => (
              <option key={option.id} value={option.id}>{option.id}</option>
            ))}
          </select>
        </label>
        <label className="sysadmin-filter">
          <span className="sr-only">Zaman aralığı</span>
          <select className="input" value={filters.range} onChange={(event) => setFilter('range', event.target.value)}>
            {Object.values(TIME_RANGES).map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="sysadmin-filter">
          <span className="sr-only">Uyarı durumu</span>
          <select className="input" value={filters.state} onChange={(event) => setFilter('state', event.target.value)}>
            <option value="active">Açık uyarılar</option>
            <option value="all">Çözülen uyarılar dâhil</option>
          </select>
        </label>
        <button type="button" className="btn ghost sm" hidden={!filtered} onClick={() => { setFilters({ ...EMPTY_FILTERS }); setOffset(0); }}>
          Süzgeçleri temizle
        </button>
      </div>

      <p className="sysadmin-notice" role="status" aria-live="polite">{notice}</p>

      {data?.schemaReady === false && (
        <div className="sysadmin-warning" role="status">
          <Icons.Database size={14} aria-hidden="true" />
          Olay ve uyarı tabloları bulunamadı. <code>database/MR_Upgrade_0012_System_Observability.sql</code> betiği
          çalıştırılmadan kalıcı olay geçmişi tutulmaz.
        </div>
      )}

      <AdminSection
        title="Uyarılar"
        loading={resource.loading}
        error={requestError}
        empty={!resource.loading && !requestError && alerts.length === 0}
        emptyMessage="Açık uyarı yok."
      >
        {acknowledgeError && (
          <p className="sysadmin-inline-error" role="alert">
            <Icons.Alert size={13} aria-hidden="true" /> {acknowledgeError}
          </p>
        )}
        <ul className="sysadmin-issues">
          {alerts.map((alert) => (
            <li key={alert.id} className="sysadmin-issue">
              <span className={`sysadmin-badge sysadmin-badge-${severityTone(alert.severity)}`}>{severityLabel(alert.severity)}</span>
              <div className="sysadmin-issue-copy">
                <strong>{alert.summary}</strong>
                <span className="sysadmin-issue-meta">
                  {[
                    alert.component,
                    alert.code,
                    alertStateLabel(alert.state),
                    alert.occurrenceCount > 1 && `${alert.occurrenceCount} kez`,
                    `İlk ${formatRelativeTime(alert.firstSeenAt)}`,
                    `Son ${formatRelativeTime(alert.lastSeenAt)}`
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className="sysadmin-issue-actions">
                <button type="button" className="btn ghost sm" onClick={() => selectDetail({ kind: 'alert', id: alert.id })}>
                  Ayrıntı
                </button>
                {alert.state === ALERT_STATES.OPEN && (
                  <button
                    type="button"
                    className="btn sm"
                    // Tek uçuş: bir onay sürerken BÜTÜN onay düğmeleri kapalıdır.
                    disabled={acknowledging != null}
                    onClick={() => acknowledge(alert.id)}
                  >
                    {acknowledging === alert.id ? 'Onaylanıyor…' : 'Onayla'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </AdminSection>

      <AdminSection
        title="Olay geçmişi"
        description={`${total} kayıt`}
        loading={resource.loading}
        empty={false} error={requestError}

      >
        <div className="sysadmin-table-wrap">
          <EventTable columns={columns} events={events} empty={!requestError && !resource.loading} onOpen={(id) => selectDetail({ kind: 'event', id })} />
        </div>
        <div className="sysadmin-pager">
          <button type="button" className="btn ghost sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
            <Icons.ChevronLeft size={12} /> Önceki
          </button>
          <span className="muted">{total === 0 ? '0' : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} / ${total}`}</span>
          <button type="button" className="btn ghost sm" disabled={!hasNext} onClick={() => setOffset(offset + PAGE_SIZE)}>
            Sonraki <Icons.ChevronRight size={12} />
          </button>
        </div>
      </AdminSection>

      {detail && (
        <DetailDrawer
          title={detail.summary}
          subtitle={`${severityLabel(detail.severity)} · ${detail.component}`}
          onClose={() => selectDetail(null)}
          footer={selection?.kind === 'alert' && detail.state === ALERT_STATES.OPEN ? (
            <button
              type="button"
              className="btn primary sm"
              disabled={acknowledging != null}
              // Onay BAŞARISIZ olursa çekmece açık kalır ve neden gösterilir;
              // kapanan çekmece uyarının onaylandığı izlenimi verirdi.
              onClick={async () => { if (await acknowledge(detail.id)) selectDetail(null); }}
            >
              <Icons.Check size={13} /> {acknowledging != null ? 'Onaylanıyor…' : 'Uyarıyı onayla'}
            </button>
          ) : null}
        >
          <div className="col" style={{ gap: 10 }}>
            {acknowledgeError && (
              <p className="sysadmin-inline-error" role="alert">
                <Icons.Alert size={13} aria-hidden="true" /> {acknowledgeError}
              </p>
            )}
            <DrawerField label="Olay kodu" value={detail.code} mono />
            <DrawerField label="Bileşen" value={detail.component} mono />
            <DrawerField label="İlişkilendirme kimliği" value={detail.correlationId} mono />
            <DrawerField label="Yineleme" value={detail.occurrenceCount} mono />
            {selection?.kind === 'alert' ? (
              <>
                <DrawerField label="Durum" value={alertStateLabel(detail.state)} />
                <DrawerField label="İlk görülme" value={detail.firstSeenAt} mono />
                <DrawerField label="Son görülme" value={detail.lastSeenAt} mono />
                <DrawerField label="Onaylayan sicil" value={detail.acknowledgedBySicil} mono />
                <DrawerField label="Çözülme" value={detail.resolvedAt} mono />
              </>
            ) : (
              <DrawerField label="Zaman" value={detail.occurredAt} mono />
            )}
            {detail.detail && <p className="sysadmin-drawer-message">{detail.detail}</p>}
            {detail.action && (
              <p className="sysadmin-drawer-message sysadmin-drawer-action">
                <Icons.Info size={12} aria-hidden="true" /> {detail.action}
              </p>
            )}
            {detail.context && (
              <pre className="sysadmin-drawer-json">{JSON.stringify(detail.context, null, 2)}</pre>
            )}
          </div>
        </DetailDrawer>
      )}
    </div>
  );
}
