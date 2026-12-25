'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { Icons } from '../../components/icons.jsx';
import { appZoom } from '../../lib/zoom.js';
import { countUnknownCompletionDates, taskCompletionDate } from '../../scheduling/metrics';
import { WidgetPage } from '../dashboard/WidgetPage.jsx';
import { useBoardData } from '../dashboard/useBoardData.js';
import { useHome, useOpenDetail } from '../dashboard/widgets/parts.jsx';
import {
  DEFAULT_DATE_RANGE_PRESET,
  describeDateRange,
  filterTasksByDateRange,
  resolveDateRangeSelection
} from '../shared/dateRangeFilter.js';
import { TaskActivitiesView } from './activities/TaskActivitiesView.jsx';
import { resolveActivityView } from './activities/activityViews.js';
import { REPORT_CATALOG, REPORT_PAGES } from './reportCatalog.js';
import { reportHeadline } from './reportMetrics.js';
import { REPORT_VIEWS } from './reportViews.jsx';

const REPORT_TABS = [
  { id: 'analysis', label: 'Çözümleme', Icon: Icons.Chart },
  { id: 'activities', label: 'Görev Hareketleri', Icon: Icons.History }
];

/**
 * Raporlar: kullanıcının seçtiği bileşenlerden oluşan Çözümleme ve görevlerin
 * işlem geçmişi. Sekmeler ile dönem süzgeci tek yapışkan şerittedir.
 */
export function ReportsView({ activityView, layout = '', onLayoutChange, widgetStyle = 'levha', onWidgetStyleChange, onNavigate }) {
  const [tab, setTab] = useState('analysis');
  const [activityVisited, setActivityVisited] = useState(false);
  const [page, setPage] = useState(REPORT_PAGES[0].id);
  const tabsRef = useRef(null);
  const moduleRef = useRef(null);
  const barRef = useRef(null);
  const [filterSlot, setFilterSlot] = useState(null);
  const source = useBoardData();
  const { workspaceTasks: allTasks, today: today_ } = source;

  // Yapışkan rapor şeridi yalnızca içerik için yeterli yükseklik kaldığında sabitlenir;
  // aksi hâlde sayfa ile birlikte kayar ve odak kaydırma payı sıfırlanır.
  useLayoutEffect(() => {
    const container = moduleRef.current;
    const bar = barRef.current;
    const workspace = container?.closest('.content');
    if (!container || !bar || !workspace || typeof ResizeObserver !== 'function') return undefined;
    const apply = () => {
      const zoom = appZoom();
      const barHeight = bar.offsetHeight;
      const workspaceHeight = workspace.clientHeight;
      const fits = workspaceHeight > 0 && (barHeight + 220 < workspaceHeight) && (barHeight * zoom < workspaceHeight * zoom * 0.52);
      const stickyHeight = fits ? barHeight : 0;
      container.dataset.stickyFits = String(fits);
      container.style.setProperty('--report-bar-height', `${stickyHeight}px`);
      workspace.style.setProperty('--reports-sticky-height', stickyHeight ? `${stickyHeight + 12}px` : '0px');
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(bar);
    observer.observe(workspace);
    return () => {
      observer.disconnect();
      workspace.style.removeProperty('--reports-sticky-height');
    };
  }, [tab]);

  // Aralık bütün ölçümlerin ÖNÜNDE uygulanır; her bileşen aynı kümeyi anlatır.
  const [dateRange, setDateRange] = useState({ preset: DEFAULT_DATE_RANGE_PRESET, start: '', end: '' });
  const activeRange = useMemo(() => resolveDateRangeSelection(dateRange, today_), [dateRange, today_]);
  const tasks = useMemo(() => filterTasksByDateRange(allTasks, activeRange), [allTasks, activeRange]);
  const board = useMemo(() => {
    const visibleProjectIds = new Set(tasks.map((task) => String(task.projectId)));
    const historyMissing = visibleProjectIds.size > 0 && Boolean(
      source.schedule?.warnings?.some((warning) => warning.code === 'HISTORY_REQUIRED' && visibleProjectIds.has(String(warning.projectId)))
    );
    return { ...source, tasks, horizonTasks: tasks, historyMissing, navigate: onNavigate };
  }, [source, tasks, onNavigate]);

  const select = (id) => {
    setTab(id);
    if (id === 'activities') setActivityVisited(true);
  };
  const onTabKey = (event) => {
    const index = REPORT_TABS.findIndex((item) => item.id === tab);
    const next = {
      ArrowRight: (index + 1) % REPORT_TABS.length,
      ArrowLeft: (index - 1 + REPORT_TABS.length) % REPORT_TABS.length,
      Home: 0,
      End: REPORT_TABS.length - 1
    }[event.key];
    if (next == null) return;
    event.preventDefault();
    select(REPORT_TABS[next].id);
    tabsRef.current?.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="reports-module" data-report-tab={tab} ref={moduleRef}>
      <div className="report-bar workspace-sticky" ref={barRef}>
        <div className="request-tabs" role="tablist" aria-label="Rapor türü" ref={tabsRef}>
          {REPORT_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`report-tab-${item.id}`}
              aria-controls={`report-panel-${item.id}`}
              aria-selected={tab === item.id}
              tabIndex={tab === item.id ? 0 : -1}
              onClick={() => select(item.id)}
              onKeyDown={onTabKey}
            >
              <item.Icon size={15} aria-hidden="true" />
              {item.label}
            </button>
          ))}
        </div>
        {tab === 'analysis' && (
          <DateRangeFilter
            compact
            value={dateRange}
            onChange={setDateRange}
            summary={activeRange ? `${describeDateRange(activeRange)} · ${tasks.length}/${allTasks.length} görev` : null}
          />
        )}
        <div className="report-bar-filters" ref={setFilterSlot} hidden={tab !== 'activities'} />
      </div>
      <div role="tabpanel" id="report-panel-analysis" aria-labelledby="report-tab-analysis" className="board-page" hidden={tab !== 'analysis'}>
        <WidgetPage
          data={board}
          catalog={REPORT_CATALOG}
          views={REPORT_VIEWS}
          page={page}
          layout={layout}
          onLayoutChange={onLayoutChange}
          widgetStyle={widgetStyle}
          onWidgetStyleChange={onWidgetStyleChange}
          head={<ReportHead page={page} onPageChange={setPage} />}
        />
      </div>
      <div role="tabpanel" id="report-panel-activities" aria-labelledby="report-tab-activities" hidden={tab !== 'activities'}>
        {activityVisited && <TaskActivitiesView active={tab === 'activities'} view={resolveActivityView(activityView)} filterSlot={filterSlot} />}
      </div>
    </div>
  );
}

const undatedDone = (tasks) => tasks.filter((task) => task.status === 'done' && !taskCompletionDate(task));

/** Dönemin tek cümlelik özeti, kapsamı ve ölçüme girmeyen işler; yanında sayfa seçimi. */
function ReportHead({ page, onPageChange }) {
  const { tasks, today } = useHome();
  const openDetail = useOpenDetail();
  const activePageRef = useRef(null);
  const projects = new Set(tasks.map((task) => task.projectId)).size;
  const undated = countUnknownCompletionDates(tasks);
  const unplanned = tasks.filter((task) => !task.plannedFinish).length;
  return (
    <>
      <div>
        <h2>{reportHeadline(tasks, today)}</h2>
        <p>
          {tasks.length} görev, {projects} proje
          {undated > 0 && <>
            {' · '}
            <button
              type="button"
              className="link-button"
              onClick={() => openDetail('Bitiş tarihi girilmemiş tamamlanan görevler', undatedDone(tasks), activePageRef, (board) => undatedDone(board.tasks))}
            >
              {undated} tamamlanan görevin bitiş tarihi yok
            </button>, süre ve teslim oranına girmedi
          </>}
          {unplanned > 0 && ` · ${unplanned} görevin planlanan bitişi yok, özet ve plan eğrisi karşılaştırmasına girmedi`}
        </p>
      </div>
      <div className="seg" role="group" aria-label="Rapor sayfası">
        {REPORT_PAGES.map((item) => {
          const Icon = Icons[item.icon];
          return (
            <button
              key={item.id}
              ref={page === item.id ? activePageRef : null}
              type="button"
              className={page === item.id ? 'active' : ''}
              aria-pressed={page === item.id}
              onClick={() => onPageChange(item.id)}
            >
              <Icon size={14} aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>
    </>
  );
}
