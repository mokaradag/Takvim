'use client';
import { useMemo, useRef, useState } from 'react';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { Icons } from '../../components/icons.jsx';
import { StickyTop } from '../../components/StickyTop.jsx';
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
 * işlem geçmişi. Sekmeler, dönem süzgeci ve Çözümleme'nin sayfa seçimi sabit üst alandadır.
 */
export function ReportsView({ activityView, layout = '', onLayoutChange, widgetStyle = 'levha', onWidgetStyleChange, onNavigate }) {
  const [tab, setTab] = useState('analysis');
  const [activityVisited, setActivityVisited] = useState(false);
  const [page, setPage] = useState(REPORT_PAGES[0].id);
  const tabsRef = useRef(null);
  const [headSlot, setHeadSlot] = useState(null);
  const [filterSlot, setFilterSlot] = useState(null);
  const source = useBoardData();
  const { workspaceTasks: allTasks, today: today_ } = source;

  // Aralık bütün ölçümlerin ÖNÜNDE uygulanır; her bileşen aynı kümeyi anlatır.
  const [dateRange, setDateRange] = useState({ preset: DEFAULT_DATE_RANGE_PRESET, start: '', end: '' });
  const activeRange = useMemo(() => resolveDateRangeSelection(dateRange, today_), [dateRange, today_]);
  const tasks = useMemo(() => filterTasksByDateRange(allTasks, activeRange), [allTasks, activeRange]);
  const board = useMemo(() => ({ ...source, tasks, horizonTasks: tasks, navigate: onNavigate }), [source, tasks, onNavigate]);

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
    <div className="reports-module" data-report-tab={tab}>
      <StickyTop>
        <div className="report-bar">
          <div className="request-tabs" data-tour="rapor.sekmeler" role="tablist" aria-label="Rapor türü" ref={tabsRef}>
            {REPORT_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                data-tour="rapor.sekme"
                data-tour-key={item.id}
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
          <DateRangeFilter
            hidden={tab !== 'analysis'} compact
            value={dateRange}
            onChange={setDateRange}
            summary={activeRange ? `${describeDateRange(activeRange)} · ${tasks.length}/${allTasks.length} görev` : null}
          />
          <div className="report-bar-filters" ref={setFilterSlot} hidden={tab !== 'activities'} />
        </div>
        <div ref={setHeadSlot} hidden={tab !== 'analysis'} />
      </StickyTop>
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
          headSlot={headSlot}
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
  const { tasks, today, projects: scope, historyMissing } = useHome();
  const openDetail = useOpenDetail();
  const projects = new Set(tasks.map((task) => task.projectId)).size;
  const undated = countUnknownCompletionDates(tasks);
  const unplanned = tasks.filter((task) => !task.plannedFinish).length;
  return (
    <>
      <div data-tour="rapor.baslik">
        <h2>{reportHeadline(tasks, today, scope, historyMissing)}</h2>
        <p>
          {tasks.length} görev, {projects} proje
          {undated > 0 && <>
            {' · '}
            <button
              type="button"
              className="link-button"
              onClick={(event) => openDetail('Bitiş tarihi girilmemiş tamamlanan görevler', undatedDone(tasks), { current: event.currentTarget }, (board) => undatedDone(board.tasks))}
            >
              {undated} tamamlanan görevin bitiş tarihi yok
            </button>, süre ve teslim oranına girmedi
          </>}
          {unplanned > 0 && ` · ${unplanned} görevin planlanan bitişi yok, özet ve plan eğrisi karşılaştırmasına girmedi`}
        </p>
      </div>
      <div className="seg" data-tour="rapor.sayfa" role="group" aria-label="Rapor sayfası">
        {REPORT_PAGES.map((item) => {
          const Icon = Icons[item.icon];
          return (
            <button
              key={item.id}
              type="button"
              data-tour="secenek"
              data-tour-key={item.id}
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
