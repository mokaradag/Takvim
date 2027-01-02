'use client';
import { useMemo, useState } from 'react';
import { DateRangeFilter } from '../../components/DateRangeFilter';
import { Icons } from '../../components/icons.jsx';
import { StickyTop } from '../../components/StickyTop.jsx';
import { matchesOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { createTaskAssigneeOrganizationIndex } from '../../domain/organization/taskOrganizationFilter.js';
import { useTaskOrganizationSelection } from '../tasks/TaskOrganizationFilterContext.jsx';
import { useAppState } from '../../state/AppStateProvider';
import {
  useAssignmentCoordinations, useAssignmentScopeSicils, useNotificationSummary, useScheduleRequests, useScheduleRequestSummary
} from '../../state/hooks';
import {
  DATE_RANGE_FIELDS,
  DEFAULT_DATE_RANGE_PRESET,
  describeDateRange,
  filterTasksByDateRange,
  resolveDateRangeSelection
} from '../shared/dateRangeFilter.js';
import { WidgetPage } from './WidgetPage.jsx';
import { HOME_FOCUSES, focusTasks, homeHeadline, homeTeamIds, resolveHomeFocus } from './homeFocus.js';
import { HOME_CATALOG } from './homeLayout.js';
import { useBoardData } from './useBoardData.js';
import { withAssigneeIds } from '../decision/decisionScope.js';
import { OUTLOOK_WIDGETS } from '../decision/outlookWidgets.jsx';
import { HOME_VIEWS } from './widgets/index.jsx';

const VIEWS = { ...HOME_VIEWS, ...OUTLOOK_WIDGETS };

/**
 * Ana sayfa: seçilen odağın (işlerim, ekibim, projeler) bugünü ve kullanıcının
 * seçtiği bileşenler. Bütün bileşenler aynı yetkili görev kümesinden hesaplanır;
 * odak, düzen ve biçim yalnızca sunumdur.
 */
export function DashboardView({
  focusPreference = 'auto', onFocusChange, onNavigate,
  layout = '', onLayoutChange, widgetStyle = 'levha', onWidgetStyleChange, dataMode = 'demo'
}) {
  const source = useBoardData();
  const { workspaceTasks, people, today: today_, currentUserId } = source;
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const scheduleRequests = useScheduleRequests();
  const assignmentCoordinations = useAssignmentCoordinations();
  const scheduleSummary = useScheduleRequestSummary();
  const notificationSummary = useNotificationSummary();
  const { currentUser, isExecutive } = useAppState();
  const focus = resolveHomeFocus(focusPreference, { isExecutive });
  const teamIds = useMemo(
    () => homeTeamIds({ currentUser, people, assignmentScopeSicils }),
    [currentUser, people, assignmentScopeSicils]
  );
  const allTasks = useMemo(
    () => focusTasks(workspaceTasks, focus, { currentUserId, teamIds }),
    [workspaceTasks, focus, currentUserId, teamIds]
  );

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

  // Öngörü, bağlantısının açtığı Karar Destek ile aynı işleri sayar; belirlenemeyen ekip yerine bütün işler gösterilmez.
  const forecastTasks = useMemo(
    () => (focus === 'team' && !teamIds ? null : filterTasksByDateRange(
      focusTasks(withAssigneeIds(workspaceTasks, createTaskAssigneeOrganizationIndex(people)), focus, { currentUserId, teamIds }), { organizationTaskIds }
    )),
    [workspaceTasks, people, focus, currentUserId, teamIds, organizationTaskIds]
  );

  const selection = useTaskOrganizationSelection();
  const availableTeam = useMemo(() => new Set(people.filter((person) =>
    (!teamIds || teamIds.has(String(person.id))) && (!selection || matchesOrgFilter(person, selection))).map((person) => String(person.id))), [people, selection, teamIds]);
  const [shift, setShift] = useState(0);
  const [headSlot, setHeadSlot] = useState(null);

  const headline = useMemo(() => homeHeadline(focus, horizonTasks, today_), [focus, horizonTasks, today_]);
  const home = useMemo(() => ({
    ...source, tasks, horizonTasks, forecastTasks, teamIds, availableTeam, shift, setShift, focus, navigate: onNavigate,
    requests: { scheduleRequests, assignmentCoordinations, scheduleSummary, notificationSummary, connected: dataMode === 'actual' }
  }), [source, tasks, horizonTasks, forecastTasks, teamIds, availableTeam, shift, focus, onNavigate,
    scheduleRequests, assignmentCoordinations, scheduleSummary, notificationSummary, dataMode]);

  return (
    <div className="board-page">
      <StickyTop>
        <DateRangeFilter
          field={dateField}
          onFieldChange={setDateField}
          value={dateRange}
          onChange={setDateRange}
          summary={activeRange
            ? `${describeDateRange(activeRange)} · ${tasks.length}/${allTasks.length} görev`
            : `${allTasks.length} görev`}
        />
        <div ref={setHeadSlot} />
      </StickyTop>
      <WidgetPage
        headSlot={headSlot}
        data={home}
        catalog={HOME_CATALOG}
        views={VIEWS}
        page={focus}
        layout={layout}
        onLayoutChange={onLayoutChange}
        widgetStyle={widgetStyle}
        onWidgetStyleChange={onWidgetStyleChange}
        head={<>
          <div data-tour="ozet.baslik">
            <h2>{headline}</h2>
            <p>{longDate(today_)}</p>
          </div>
          <div className="seg" data-tour="ozet.odak" role="group" aria-label="Ana sayfa odağı">
            {HOME_FOCUSES.map((item) => {
              const Icon = Icons[item.icon];
              return (
                <button key={item.id} type="button" className={focus === item.id ? 'active' : ''} aria-pressed={focus === item.id} onClick={() => onFocusChange(item.id)}>
                  <Icon size={14} aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </>}
      />
    </div>
  );
}

function longDate(date) {
  return date.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
