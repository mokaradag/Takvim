'use client';
import { useEffect, useMemo, useState } from 'react';
import { Icons } from '../../components/icons.jsx';
import { Segmented } from '../../components/Segmented.jsx';
import { useAllProjects, useAssignmentCoordinations, useTaskActions } from '../../state/hooks/index.js';
import { useNotificationRead } from '../notifications/useNotificationRead.js';
import { RequestDesk } from '../schedule-change/RequestDesk.jsx';
import { RequestFilters } from '../schedule-change/RequestFilters.jsx';
import { coordinationFields, fieldColumn } from '../schedule-change/requestColumns.js';
import { buildRequestProjectOptions } from '../schedule-change/requestInboxPresentation.js';
import { REQUEST_GROUPINGS, resolveRequestGrouping } from '../schedule-change/requestsViews.js';
import { TaskTablePagination } from '../tasks/TaskTablePagination.jsx';
import { useAssignmentCoordinationQuery } from './useAssignmentCoordinationQuery.js';

const SCOPES = Object.freeze([
  { value: 'all', label: 'Tüm kayıtlar' },
  { value: 'pending', label: 'Kararımı bekleyenler' },
  { value: 'sent', label: 'Gönderdiklerim' },
  { value: 'history', label: 'Sonuçlananlar' }
]);

const GROUPING_OPTIONS = REQUEST_GROUPINGS.map(({ id, label, icon }) => [id, label, Icons[icon]]);

const INITIAL = Object.freeze({
  tab: 'all', search: '', projectId: '', requester: '', assignee: '',
  organization: '', status: '', from: '', to: '', page: 0
});

const COLUMNS = [
  ['title', 'Görev', 'projectId'],
  ['assignee', 'Görevlendirilen', 'assignee'],
  ['organization', 'Birim', 'organization'],
  ['actor', 'Talep eden', 'requester'],
  ['date', 'Tarih', 'from'],
  ['status', 'Durum', 'status']
];

/**
 * Talepler · Atama Koordinasyonu.
 *
 * Geçmiş uygulama anlık görüntüsüne yüklenmez: süzgeçler ve sayfalama sunucuda
 * uygulanır. Kapsam seçimi ikinci bir sekme katmanı açmaz; olağan süzgeçlerin
 * arasında durur.
 */
export function AssignmentCoordinationView({ notes, decisions, view = 'kutu', grouping: groupingPreference, onGroupingChange, onTotalChange, focusFallback = () => null }) {
  const [query, setQuery] = useState(INITIAL);
  const grouping = resolveRequestGrouping(groupingPreference);
  const projects = useAllProjects();
  const bellCoordinations = useAssignmentCoordinations();
  const { markNotifications } = useTaskActions();
  const { data, retainedProjects, confirmedTotal, loading, error, refresh } = useAssignmentCoordinationQuery(query);
  const { markRead, markError, retryMark } = useNotificationRead(markNotifications, refresh);
  // Sekme sayacı, süzgeçlere uyan "Tüm kayıtlar" sayısıdır. Kapsam seçimi
  // (ör. Kararımı bekleyenler) onu sıfıra indirmez; karar bekleyen sayısı
  // ayrı bir anlamdır.
  useEffect(() => {
    if (confirmedTotal != null) onTotalChange?.(confirmedTotal);
  }, [confirmedTotal, onTotalChange]);

  const projectOptions = useMemo(
    () => buildRequestProjectOptions(projects, bellCoordinations, retainedProjects, data.projects, data.items),
    [bellCoordinations, data.items, data.projects, projects, retainedProjects]
  );
  const fields = useMemo(() => coordinationFields(projectOptions, SCOPES), [projectOptions]);
  const change = (values) => setQuery((current) => ({ ...current, ...values, page: 0 }));

  return (
    <RequestDesk
      notes={notes}
      decisions={decisions}
      scopeKey={JSON.stringify(query)}
      view={view}
      grouping={grouping}
      label="Atama koordinasyonu kayıtları"
      items={data.items}
      tableId="koordinasyon"
      columns={COLUMNS.map(([key, label, field]) => fieldColumn(key, label, fields.find((item) => item.key === field), query, change))}
      refresh={refresh}
      markRead={markRead}
      focusFallback={focusFallback}
      empty={!loading && !error ? 'Bu görünümde koordinasyon kaydı bulunamadı.' : ''}
      controls={<>
        <RequestFilters
          query={query}
          change={change}
          onClear={() => setQuery(INITIAL)}
          fields={fields}
          placeholder="Görev, proje, kişi veya not"
          inHeadings={view === 'tablo'}
        />
        {view !== 'tablo' && <div className="request-grouping"><Segmented label="Gruplama" value={grouping} options={GROUPING_OPTIONS} onChange={onGroupingChange} /></div>}
      </>}
      messages={<>
        {error && <p role="alert" className="schedule-modal-error">{error}
          <button type="button" className="btn ghost sm" onClick={refresh}>Yenile</button>
        </p>}
        {markError && <p role="alert" className="schedule-modal-error">{markError}
          <button type="button" className="btn ghost sm" onClick={retryMark}>Okundu işaretini yinele</button>
        </p>}
        {loading && <p className="muted request-loading" role="status">Kayıtlar yükleniyor…</p>}
      </>}
      footer={(
        <TaskTablePagination
          page={data.page}
          pageCount={Math.max(1, Math.ceil(data.total / data.pageSize))}
          label="Talep sayfaları"
          setPage={(update) => setQuery((current) => ({
            ...current,
            page: typeof update === 'function' ? update(data.page) : update
          }))}
        />
      )}
    />
  );
}
