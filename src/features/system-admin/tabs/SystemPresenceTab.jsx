'use client';
import { useCallback, useMemo } from 'react';
import { DataTable } from '../../../components/DataTable.jsx';
import { PRESENCE_ACTIVE_WINDOW_MS, isPresenceActive } from '../../../domain/presence/presenceModel.js';
import { AdminSection } from '../components/AdminSection.jsx';
import { MetricTile } from '../components/MetricTile.jsx';
import { loadSystemPresenceRequest } from '../systemAdminClient.js';
import { useAdminResource } from '../useAdminResource.js';
import { presenceDuration, presenceReferenceMs, presenceTimestamp, stalenessNotice } from '../systemAdminPresentation.js';

/**
 * Sistem Yönetimi · Aktif Kullanıcılar.
 *
 * "Aktif" AÇIK bir tanımdır ve "oturum açmış kullanıcı listesi" DEĞİLDİR:
 * son üç dakika içinde kimliği doğrulanmış bir nabız görülen kullanıcıdır.
 *
 * Yoklama YALNIZCA bu sekme etkinken çalışır; veri ana uygulama anlık
 * görüntüsüne girmez ve yetki sunucuda bağımsız olarak denetlenir.
 */
const REFRESH_INTERVAL_MS = 30000;

function minutesSince(value, referenceMs) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time <= referenceMs ? Math.round((referenceMs - time) / 60000) : null;
}

const organization = (key, label) => ({ key, label, type: 'multi', value: (user) => user[key] || '—' });

function presenceColumns(referenceMs) {
  return [
    {
      key: 'name',
      label: 'Ad Soyad',
      type: 'text',
      value: (user) => user.name,
      render: (user) => (
        <span className="sysadmin-presence-name">
          <span className={`sysadmin-dot ${user.active ? 'sysadmin-dot-ok' : 'sysadmin-dot-idle'}`} aria-hidden="true" />
          {user.name}
        </span>
      )
    },
    { key: 'sicil', label: 'Sicil', type: 'text', className: 'tabular', value: (user) => user.sicil },
    organization('directorate', 'Direktörlük'),
    organization('department', 'Müdürlük'),
    organization('unit', 'Birim'),
    {
      key: 'sessionMinutes', label: 'Aktif süre', type: 'number', unit: ' dk', className: 'tabular',
      value: (user) => user.sessionMinutes, render: (user) => presenceDuration(user.sessionStartedAt, referenceMs)
    },
    {
      key: 'idleMinutes', label: 'Son görülme', title: 'Son görülme (dakika önce)', type: 'number', unit: ' dk', className: 'tabular',
      value: (user) => user.idleMinutes, render: (user) => presenceTimestamp(user.lastSeenAt)
    }
  ];
}

export function SystemPresenceTab({ enabled = true }) {
  const load = useCallback((options) => loadSystemPresenceRequest(options), []);
  const presence = useAdminResource(load, { intervalMs: REFRESH_INTERVAL_MS, enabled });
  const data = presence.data;
  const metrics = data?.metrics || {};
  const activeWindowMs = data?.definition?.activeWindowMs || PRESENCE_ACTIVE_WINDOW_MS;
  const activeMinutes = Math.round(activeWindowMs / 60000);
  // Başvuru anı SUNUCUNUN yanıt anıdır (bkz. SystemQueuesTab). Tarayıcı saati
  // SQL Server saatinden birkaç dakika saparsa ileri saatte bütün satırlar
  // boşta görünüyor, geri saatte yeni oturumun süresi "—" yazıyordu; "Şu anda
  // aktif" kutusu ise sunucuda hesaplandığı için liste ile çelişiyordu.
  const referenceMs = presenceReferenceMs(data?.generatedAt);
  const users = useMemo(() => (data?.users || []).map((user) => ({
    ...user,
    active: isPresenceActive(user.lastSeenAt, referenceMs, activeWindowMs),
    sessionMinutes: minutesSince(user.sessionStartedAt, referenceMs),
    idleMinutes: minutesSince(user.lastSeenAt, referenceMs)
  })), [data, referenceMs, activeWindowMs]);
  const columns = useMemo(() => presenceColumns(referenceMs), [referenceMs]);
  const notice = stalenessNotice({
    stale: presence.stale,
    lastUpdatedAt: presence.lastUpdatedAt,
    error: presence.error
  });

  // Demo Kipinde sorgu HİÇ çalışmaz. Dal olmadan sekme boş ölçüm kutuları ve
  // "Şu anda etkin kullanıcı görünmüyor." iletisini çiziyor, yönetici bunu
  // canlı varlık hakkında bir SAPTAMA olarak okuyordu (bkz. SystemQueuesTab).
  if (!enabled) {
    return (
      <AdminSection
        title="Aktif kullanıcılar"
        empty
        emptyMessage="Demo Kipinde varlık verisi okunmaz."
        emptyHint="Gerçek Sistem verisine geçerek son üç dakikada nabız görülen kullanıcıları izleyin."
        className="sysadmin-presence-section"
      />
    );
  }

  return (
    <div className="sysadmin-presence">
      <div className="sysadmin-tile-grid sysadmin-presence-metrics">
        <MetricTile label="Şu anda aktif" value={metrics.activeCount} />
        <MetricTile label="Son 15 dakikada aktif" value={metrics.recentCount} />
        <MetricTile label="Aktif direktörlük" value={metrics.directorateCount} />
        <MetricTile label="Aktif müdürlük" value={metrics.departmentCount} />
      </div>

      <AdminSection
        title="Aktif kullanıcılar"
        description={`Son ${activeMinutes} dakikada etkin olanlar “aktif” sayılır; liste son 15 dakikayı kapsar.`}
        loading={presence.loading}
        error={!data && presence.error ? (presence.error.message || presence.error.code) : null}
        empty={!presence.loading && Boolean(data) && users.length === 0}
        emptyMessage="Şu anda etkin kullanıcı görünmüyor."
        emptyHint={data?.enabled === false ? 'Varlık tablosu bu kurulumda henüz oluşturulmamış.' : null}
        className="sysadmin-presence-section"
        actions={notice && <span className="sysadmin-stale-note" role="status">{notice}</span>}
      >
        {/* Kaydırma `.sysadmin-presence-scroll` üzerindedir ve içinde
            satırlar etkileşimli değildir: kap odaklanabilir olmazsa klavye
            kullanan biri listenin kalan satırlarına ulaşamaz. */}
        <div className="sysadmin-presence-scroll" tabIndex={0} role="region" aria-label="Aktif kullanıcılar listesi">
          <DataTable tableId="kullanicilar" className="tbl sysadmin-table sysadmin-presence-table" rows={users} columns={columns} rowKey={(user) => user.sicil}
            rowClass={(user) => (user.active ? undefined : 'is-idle')}>
            <caption className="sr-only">Aktif kullanıcılar</caption>
          </DataTable>
        </div>
      </AdminSection>
    </div>
  );
}
