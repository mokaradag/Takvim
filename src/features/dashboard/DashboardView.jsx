'use client';
import { useCallback, useMemo, useState } from 'react';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { Icons } from '../../components/icons';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { matchesOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { useTaskOrganizationSelection } from '../tasks/TaskOrganizationFilterContext.jsx';
import { DEFAULT_CALENDAR, resolveProjectCalendar } from '../../scheduling/calendars';
import { parseDate } from '../../scheduling/dates';
import { useAppState } from '../../state/AppStateProvider';
import {
  useAllPeople, useAllProjects, useAssignmentCoordinations, useAssignmentScopeSicils, useCalendars, useNotificationSummary,
  usePortfolioSchedule, useScheduleRequests, useScheduleRequestSummary, useTaskActions, useTasks
} from '../../state/hooks';
import {
  DATE_RANGE_FIELDS,
  DEFAULT_DATE_RANGE_PRESET,
  describeDateRange,
  filterTasksByDateRange,
  resolveDateRangeSelection
} from '../shared/dateRangeFilter.js';
import { homeCalendar } from './homeMetrics.js';
import { HomeBoard } from './HomeBoard.jsx';
import { KpiTaskModal } from './KpiTaskModal.jsx';
import { HOME_FOCUSES, focusTasks, homeHeadline, homeTeamIds, resolveHomeFocus } from './homeFocus.js';
import { homeLayoutFor, storeHomeLayout } from './homeLayout.js';
import { resolveWidgetStyle } from './widgetStyles.js';
import { WidgetWindow } from './widgets/WidgetCard.jsx';
import { HomeProvider } from './widgets/parts.jsx';

/**
 * Ana sayfa: seçilen odağın (işlerim, ekibim, projeler) bugünü ve kullanıcının
 * seçtiği bileşenler. Bütün bileşenler aynı yetkili görev kümesinden hesaplanır;
 * odak, düzen ve biçim yalnızca sunumdur.
 */
export function DashboardView({
  focusPreference = 'auto', onFocusChange, planDetails = true, onNavigate,
  layout = '', onLayoutChange, widgetStyle: widgetStylePreference = 'levha', onWidgetStyleChange, dataMode = 'demo'
}) {
  const workspaceTasks = useTasks();
  const people = useAllPeople();
  const projects = useAllProjects();
  const calendars = useCalendars();
  const schedule = usePortfolioSchedule();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const scheduleRequests = useScheduleRequests();
  const assignmentCoordinations = useAssignmentCoordinations();
  const scheduleSummary = useScheduleRequestSummary();
  const notificationSummary = useNotificationSummary();
  const { workspace, currentUser, isExecutive, baselines, taskBaselineSnapshots } = useAppState();
  const { openTask } = useTaskActions();
  const focus = resolveHomeFocus(focusPreference, { isExecutive });
  const widgetStyle = resolveWidgetStyle(widgetStylePreference);
  const teamIds = useMemo(
    () => homeTeamIds({ currentUser, people, assignmentScopeSicils }),
    [currentUser, people, assignmentScopeSicils]
  );
  const allTasks = useMemo(
    () => focusTasks(workspaceTasks, focus, { currentUserId: currentUser?.id, teamIds }),
    [workspaceTasks, focus, currentUser?.id, teamIds]
  );
  // Gün sınırı izlenir: sayfa gece yarısını açık geçtiğinde yeniden çizilir ve
  // tarihe duyarlı bütün ölçümler tazelenir.
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const today_ = useMemo(() => parseDate(todayKey), [todayKey]);

  // Aralık seçimi bütün türetilmiş ölçümlerin önünde uygulanır ki her bileşen
  // aynı kümeyi anlatsın.
  const [dateRange, setDateRange] = useState({ preset: DEFAULT_DATE_RANGE_PRESET, start: '', end: '' });
  const activeRange = useMemo(
    () => resolveDateRangeSelection(dateRange, today_),
    [dateRange, today_]
  );
  const [dateField, setDateField] = useState('target');
  const tasks = useMemo(
    () => filterTasksByDateRange(allTasks, activeRange, DATE_RANGE_FIELDS.find((item) => item.id === dateField).window),
    [allTasks, activeRange, dateField]
  );
  // İleriye bakan bileşenler kurumsal kapsamı izler, tarih aralığını izlemez.
  const organizationTaskIds = dateRange.organizationTaskIds;
  const horizonTasks = useMemo(
    () => filterTasksByDateRange(allTasks, { organizationTaskIds }),
    [allTasks, organizationTaskIds]
  );

  const selection = useTaskOrganizationSelection();
  const availableTeam = useMemo(() => new Set(people.filter((person) =>
    (!teamIds || teamIds.has(String(person.id))) && (!selection || matchesOrgFilter(person, selection))).map((person) => String(person.id))), [people, selection, teamIds]);
  const [shift, setShift] = useState(0);
  const [editing, setEditing] = useState(false);
  const [detail, setDetail] = useState(null);
  const [enlarged, setEnlarged] = useState(null);
  const openDetail = useCallback((title, items, opener, pick = null) => {
    setDetail({ title, opener, pick, ids: new Set(items.map((task) => task.id)) });
  }, []);

  const home = useMemo(() => ({
    tasks, horizonTasks, workspaceTasks, people, teamIds, projects, calendars, schedule,
    historyMissing: schedule?.warnings?.some((warning) => warning.code === 'HISTORY_REQUIRED'
      && (!workspace?.selectedProject || String(warning.projectId) === String(workspace.selectedProject.id))),
    baselines, snapshots: taskBaselineSnapshots,
    calendar: resolveProjectCalendar(workspace?.selectedProject, calendars, homeCalendar(calendars)),
    availableTeam, shift, setShift,
    requests: { scheduleRequests, assignmentCoordinations, scheduleSummary, notificationSummary, connected: dataMode === 'actual' },
    today: today_, focus, planDetails, widgetStyle, currentUserId: currentUser?.id,
    openTask, openDetail, navigate: onNavigate
  }), [workspace?.selectedProject, availableTeam, shift, tasks, horizonTasks, workspaceTasks, people, teamIds, projects, calendars, schedule, baselines, taskBaselineSnapshots,
    scheduleRequests, assignmentCoordinations, scheduleSummary, notificationSummary, dataMode, today_, focus, planDetails, widgetStyle,
    currentUser?.id, openTask, openDetail, onNavigate]);

  const items = useMemo(() => homeLayoutFor(layout, focus), [layout, focus]);
  const detailTasks = useMemo(
    () => (detail ? detail.pick ? detail.pick(home) || [] : workspaceTasks.filter((task) => detail.ids.has(task.id)) : []),
    [detail, home, workspaceTasks]
  );

  return (
    <HomeProvider value={home}>
      <div className="home">
        <DateRangeFilter
          sticky
          field={dateField}
          onFieldChange={setDateField}
          value={dateRange}
          onChange={setDateRange}
          summary={activeRange
            ? `${describeDateRange(activeRange)} · ${tasks.length}/${allTasks.length} görev`
            : `${allTasks.length} görev`}
        />

        <header className="home-head">
          <div>
            <h2>{homeHeadline(focus, horizonTasks, today_)}</h2>
            <p>{longDate(today_)}</p>
          </div>
          <div className="seg" role="group" aria-label="Ana sayfa odağı">
            {HOME_FOCUSES.map((item) => (
              <button key={item.id} type="button" className={focus === item.id ? 'active' : ''} aria-pressed={focus === item.id} onClick={() => onFocusChange(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          <button type="button" className={`btn${editing ? ' primary' : ''}`} aria-pressed={editing} onClick={() => setEditing((value) => !value)}>
            {editing ? <Icons.Check size={14} /> : <Icons.Edit size={14} />}{editing ? 'Bitti' : 'Düzenle'}
          </button>
        </header>

        <HomeBoard
          key={focus}
          items={items}
          scope={{ focus, planDetails }}
          editing={editing}
          onChange={(next) => onLayoutChange(storeHomeLayout(layout, focus, next))}
          widgetStyle={widgetStyle}
          onWidgetStyleChange={onWidgetStyleChange}
          onEnlarge={(id, opener) => setEnlarged({ id, opener })}
        />

        {enlarged && <WidgetWindow key={enlarged.id} {...enlarged} blocked={Boolean(detail)} onClose={() => setEnlarged(null)} />}
        {detail && (
          <KpiTaskModal
            referenceDay={today_}
            title={detail.title}
            tasks={detailTasks}
            onClose={() => setDetail(null)}
            onOpenTask={openTask}
            restoreFocusRef={detail.opener}
          />
        )}
      </div>
    </HomeProvider>
  );
}

function longDate(date) {
  return date.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
