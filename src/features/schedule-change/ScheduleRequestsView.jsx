'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useAllProjects,
  useAssignmentCoordinations,
  useScheduleRequests,
  useTaskActions,
  useTaskNotifications
} from '../../state/hooks/index.js';
import { Icons } from '../../components/icons.jsx';
import { OptionIcon } from '../../components/Segmented.jsx';
import { AssignmentCoordinationView } from '../assignment-coordination/AssignmentCoordinationView.jsx';
import { useNotificationRead } from '../notifications/useNotificationRead.js';
import { TaskTablePagination } from '../tasks/TaskTablePagination.jsx';
import { RequestDesk } from './RequestDesk.jsx';
import { RequestFilters } from './RequestFilters.jsx';
import { fieldColumn, inboxFields } from './requestColumns.js';
import { buildRequestProjectOptions } from './requestInboxPresentation.js';
import { REQUESTS_VIEWS, resolveRequestsView } from './requestsViews.js';
import { useRequestInboxQuery } from './useRequestInboxQuery.js';

const COORDINATION_TAB = 'coordination';
const TABS = [
  { id: 'pending', label: 'Gelenler', icon: Icons.Inbox, hint: 'Kararınızı bekleyen kayıtlar ve okunmamış bildirimler' },
  { id: 'sent', label: 'Gönderdiklerim', icon: Icons.Send, hint: 'Gönderdiğiniz tarih ve atama talepleri' },
  { id: 'history', label: 'Geçmiş', icon: Icons.History, hint: 'Sonuçlanan talepler ve okunmuş olanlar dahil bütün atama bildirimleri' },
  // Atama koordinasyonu BİRİNCİ SINIF sekmedir: ayrı bir kenar çubuğu sayfası
  // açılmaz, var olan talep altyapısı olduğu gibi korunur.
  { id: COORDINATION_TAB, label: 'Atama Koordinasyonu', icon: Icons.Users, hint: 'Süzgeçlerinize uyan bütün atama koordinasyonu kayıtları' }
];
const INITIAL = { tab: 'pending', search: '', projectId: '', requester: '', category: '', status: '', from: '', to: '', page: 0, cursor: '' };

/**
 * Talepler sayfası.
 *
 * Gelenler, Gönderdiklerim ve Geçmiş üç kalıcı kaynağı (tarih talebi, atama
 * koordinasyonu, atama olayı) tek, sunucuda sayfalanan listede gösterir. Atama
 * Koordinasyonu kendi ayrıntılı süzgeç ve karar akışıyla ayrı sekmede kalır.
 * Görünüm (gelen kutusu, karar tablosu) yalnızca sunumu değiştirir.
 */
export function ScheduleRequestsView({ target, view: viewPreference = 'kutu', onViewChange, grouping, onGroupingChange }) {
  const view = resolveRequestsView(viewPreference);
  const notes = useRef(new Map());
  const locks = useRef(new Set());
  const [decisionError, report] = useState(null);
  const decisions = { locks: locks.current, report };
  const [query, setQuery] = useState(INITIAL);
  const [pageCursors, setPageCursors] = useState({});
  const [activeTab, setActiveTab] = useState('pending');
  const [coordinationTotal, setCoordinationTotal] = useState(null);
  const projects = useAllProjects();
  const bellRequests = useScheduleRequests();
  const bellCoordinations = useAssignmentCoordinations();
  const bellNotifications = useTaskNotifications();
  const { markNotifications } = useTaskActions();
  const coordinationActive = activeTab === COORDINATION_TAB;
  const { data, retainedProjects, loading, error, actual, refresh } = useRequestInboxQuery(query, !coordinationActive);
  const projectOptions = useMemo(
    () => buildRequestProjectOptions(
      projects,
      bellRequests,
      bellCoordinations,
      bellNotifications,
      retainedProjects,
      data.projects,
      data.items
    ),
    [bellCoordinations, bellNotifications, bellRequests, data.items, data.projects, projects, retainedProjects]
  );
  const tabsRef = useRef(null);
  const { markRead, markError, retryMark, clearMarkError } = useNotificationRead(markNotifications, refresh);
  const { cursorReset, page: visiblePage, pageSize, total, nextCursor, hasNext } = data;
  const totalPages = Math.ceil(total / pageSize);
  const pageCount = hasNext === false ? visiblePage + 1 : Math.max(visiblePage + (hasNext ? 2 : 1), totalPages);

  useEffect(() => {
    if (loading || error || (visiblePage === query.page && !cursorReset)) return;
    setPageCursors({});
    setQuery((current) => ({ ...current, page: visiblePage, cursor: '' }));
  }, [cursorReset, error, loading, query.page, visiblePage]);
  const change = (values) => {
    setPageCursors({});
    setQuery((current) => ({ ...current, ...values, page: 0, cursor: '' }));
  };
  const selectTab = (id) => {
    if (id === activeTab) return;
    setActiveTab(id);
    clearMarkError();
    if (id !== COORDINATION_TAB) change({ tab: id });
    else setCoordinationTotal(null);
  };
  // Sayaç anlamları: Gelenler/Gönderdiklerim/Geçmiş, sekmenin süzgeçli kayıt
  // sayısıdır (okunmamış sayısı DEĞİL). Atama Koordinasyonu, sekmenin kendi
  // süzgeçlerine uyan "Tüm kayıtlar" sayısıdır; karar bekleyen sayısı değildir.
  const tabCount = (id) => (id === COORDINATION_TAB
    ? (coordinationActive && coordinationTotal != null ? coordinationTotal : data.counts.coordination ?? 0)
    : data.counts[id] ?? 0);

  const fields = useMemo(() => inboxFields(projectOptions), [projectOptions]);
  const columns = ['Görev', 'İstenen', 'Talep eden', 'Tarih', 'Durum']
    .map((label, index) => fieldColumn(['title', 'ask', 'actor', 'date', 'status'][index], label, fields[index], query, change));
  const activeHint = TABS.find((tab) => tab.id === activeTab)?.hint;
  const focusTab = () => tabsRef.current?.querySelector('[role="tab"][aria-selected="true"]') || null;

  return <div className="requests-view">
    <div className="request-bar">
      <div ref={tabsRef} data-tour="talep.kutular" className="request-tabs" role="tablist" aria-label="Talep türü">
        {TABS.map((tab, index) => <button key={tab.id} type="button" role="tab" data-tour="talep.kutu" data-tour-key={tab.id} id={`requests-${tab.id}-tab`}
          aria-controls="requests-panel" aria-selected={activeTab === tab.id} tabIndex={activeTab === tab.id ? 0 : -1}
          title={tab.hint}
          onClick={() => selectTab(tab.id)} onKeyDown={(event) => {
            let next;
            if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
            if (event.key === 'ArrowLeft') next = (index + TABS.length - 1) % TABS.length;
            if (event.key === 'Home') next = 0;
            if (event.key === 'End') next = TABS.length - 1;
            if (next == null) return;
            event.preventDefault(); selectTab(TABS[next].id);
            tabsRef.current?.querySelectorAll('[role="tab"]')[next]?.focus();
          }}><tab.icon size={14} aria-hidden="true" />{tab.label}<span>{tabCount(tab.id)}</span></button>)}
      </div>
      <div className="seg" data-tour="talep.gorunum" role="group" aria-label="Talepler görünümü">
        {REQUESTS_VIEWS.map((item) => (
          <button key={item.id} type="button" className={view === item.id ? 'active' : ''} aria-pressed={view === item.id} onClick={() => onViewChange?.(item.id)}><OptionIcon name={item.icon} />{item.label}</button>
        ))}
      </div>
    </div>
    <section className="requests-panel" id="requests-panel" role="tabpanel" aria-labelledby={`requests-${activeTab}-tab`}
      aria-describedby="requests-panel-hint" aria-busy={coordinationActive ? undefined : loading}>
      <p id="requests-panel-hint" className="sr-only">{activeHint}</p>
      {actual && decisionError && <p role="alert" className="schedule-modal-error">{decisionError}</p>}
      {!actual && <p className="empty"><Icons.Inbox size={22} aria-hidden="true" />Talepler ve bildirimler Gerçek Sistem kipinde kullanılabilir.</p>}
      {coordinationActive && actual && <AssignmentCoordinationView notes={notes.current} decisions={decisions} view={view} grouping={grouping} onGroupingChange={(value) => onGroupingChange?.(value)} onTotalChange={setCoordinationTotal} focusFallback={focusTab} />}
      {!coordinationActive && actual && (
        <RequestDesk
          // Sekme değişince açık ayrıntı kapanır; geri dönen kullanıcının önüne eski kayıt açılmaz.
          key={activeTab} scopeKey={JSON.stringify(query)}
          target={query === INITIAL ? target : null}
          targetReady={!loading && !error}
          notes={notes.current}
          decisions={decisions}
          view={view}
          label="Talepler ve bildirimler"
          items={data.items}
          columns={columns}
          tableId="talepler"
          grouped={activeTab === 'pending'}
          refresh={refresh}
          markRead={markRead}
          focusFallback={focusTab}
          empty={!loading && !error ? 'Bu görünümde kayıt bulunamadı.' : ''}
          controls={(
            <RequestFilters
              query={query}
              change={change}
              onClear={() => change({ ...INITIAL, tab: query.tab })}
              fields={fields}
              placeholder="Görev, proje, kişi veya not"
              inHeadings={view === 'tablo'}
            />
          )}
          messages={<>
            {error && <p role="alert" className="schedule-modal-error">{error}
              <button type="button" className="btn ghost sm" onClick={refresh}>Yenile</button>
            </p>}
            {markError && <p role="alert" className="schedule-modal-error">{markError}
              <button type="button" className="btn ghost sm" onClick={retryMark}>Okundu işaretini yinele</button>
            </p>}
            {loading && <p className="muted request-loading" role="status">Talepler yükleniyor…</p>}
          </>}
          footer={<TaskTablePagination page={visiblePage} pageCount={pageCount} label="Talep sayfaları"
            setPage={(update) => {
              const nextPage = typeof update === 'function' ? update(visiblePage) : update;
              const nextCursors = { ...pageCursors };
              if (nextCursor) nextCursors[visiblePage + 1] = nextCursor;
              else delete nextCursors[visiblePage + 1];
              setPageCursors(nextCursors);
              setQuery((current) => ({ ...current, page: nextPage, cursor: nextPage === 0 ? '' : (nextCursors[nextPage] || '') }));
            }} />}
        />
      )}
    </section>
  </div>;
}
