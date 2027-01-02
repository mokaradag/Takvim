'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { ActionMenu } from '../../components/AnchoredPopover.jsx';
import { Icons } from '../../components/icons';
import { SearchableSelect } from '../../components/SearchableSelect.jsx';
import { StatusIcon } from '../../components/ui';
import { createEmptyOrgFilter, hasOrgSelection } from '../../domain/organization/organizationHierarchy.js';
import { buildWbsTree } from '../../domain/selectors/index.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { projectColorVar } from '../../lib/colors';
import { DEFAULT_CALENDAR, resolveTaskCalendar, withCalendarIndex } from '../../scheduling/calendars';
import { diffDays } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { useAllProjects, useCalendars, useAllPeople, useAllTasks, useCurrentUser, usePeople, usePortfolioSchedule, useTaskActions, useTasks, useWorkspace, useWorkspaceWbs } from '../../state/hooks';
import { PlanViewSwitch } from '../gantt/PlanControls.jsx';
import { TaskOrganizationFilterControls } from '../tasks/TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter } from '../tasks/TaskOrganizationFilterContext.jsx';
import { createTaskTableMatcher } from '../tasks/taskTableFacets.js';
import { useTaskOrganizationFilter } from '../tasks/useTaskOrganizationFilter.js';
import { KanbanCard, countLate } from './KanbanCard.jsx';
import { KanbanColumns, KanbanLanes } from './KanbanColumns.jsx';
import { KanbanFlowMenu } from './KanbanFlowMenu.jsx';
import { createKanbanSortState, finishOf, kanbanAssigneeOptions, matchesKanbanAssignee, sortKanbanTasks, taskAssigneeSicils, toggleKanbanSort } from './kanbanBoardPolicy.js';
import { BOARD_STAGES, FLOW_STAGES, activeByPerson, boardStatus, branchLookup, buildLanes, flowStage, groupByStage, startBlockers } from './kanbanStages.js';
import { FLOW_LANES, KANBAN_VIEWS, readFlowPreference, resolveKanbanView, writeFlowPreference } from './kanbanViews.js';
import { useKanbanMoves } from './useKanbanMoves.js';

const FLOW_IDS = FLOW_STAGES.map((stage) => stage.id);
const RECENT_DAYS = 28;
const STATUS_MENU_ICONS = Object.fromEntries(BOARD_STAGES.map(({ status }) => [status, ({ size }) => <StatusIcon id={status} size={size} />]));

const laneOf = (card) => card?.closest('[data-lane]')?.dataset.lane ?? null;

/** Akış panosunun hızlı süzgeçleri; birlikte açılabilir. */
const quickFilters = (userId, schedules, todayKey) => [
  ...(userId == null ? [] : [{ id: 'mine', label: 'Bana ait', icon: Icons.Users, tone: 'blue', test: (task) => taskAssigneeSicils(task).includes(String(userId)) }]),
  { id: 'late', label: 'Geciken', icon: Icons.Alert, tone: 'today', test: (task) => getStatus(task, todayKey).id === 'overdue' },
  { id: 'critical', label: 'Kritik yolda', icon: Icons.Critical, tone: 'amber', test: (task) => task.status !== 'done' && Boolean(schedules?.[task.id]?.isCritical) }
];

/**
 * Durum panosu. Üç düzen aynı görevleri, süzgeçleri ve kayıt yolunu paylaşır;
 * Akış düzeni sütunları planlanan başlangıç, öncül ve ilerlemeden ayrıştırır.
 */
export function KanbanView({ view: preference, onViewChange, flow: flowPreference, onFlowChange }) {
  const view = resolveKanbanView(preference);
  const flowing = view === 'akis';
  const flow = useMemo(() => readFlowPreference(flowPreference, FLOW_IDS), [flowPreference]);
  const tasks = useTasks();
  const allTasks = useAllTasks();
  const people = usePeople();
  const directory = useAllPeople();
  const wbs = useWorkspaceWbs();
  const currentUser = useCurrentUser();
  const { selectedProject } = useWorkspace();
  const schedules = usePortfolioSchedule()?.tasks;
  const { openTask } = useTaskActions();
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const projects = useAllProjects();
  const calendars = useCalendars();
  const calendarOf = useMemo(() => {
    const byId = new Map(projects.map((project) => [String(project.id), [project]]));
    return (task) => (task.deps?.length ? resolveTaskCalendar(task, byId.get(String(task.projectId)) || projects, calendars) : undefined);
  }, [projects, calendars]);
  const boardRef = useRef(null);
  const stageFocus = useRef(null);
  const cardFocus = useRef(null);
  const [search, setSearch] = useState('');
  const [assignee, setAssignee] = useState('');
  const [quick, setQuick] = useState([]);
  const [sortState, setSortState] = useState(() => createKanbanSortState());
  const [activeId, setActiveId] = useState(null);
  const [menu, setMenu] = useState(null);
  const [flowMenu, setFlowMenu] = useState(null);

  const { selection, setSelection } = useSharedTaskOrganizationFilter();
  const organization = useTaskOrganizationFilter(tasks, people, selection, setSelection);
  const searchedTasks = useMemo(() => organization.filteredTasks.filter(createTaskTableMatcher({ search })), [organization.filteredTasks, search]);
  // Seçenekler süzülmüş kümeden türetilir; seçili Sicil başka bir süzgeç
  // nedeniyle geçici olarak sonuçsuz kalsa da kullanıcının seçimi korunur.
  const assigneeOptions = useMemo(() => {
    const options = kanbanAssigneeOptions(searchedTasks, directory);
    if (!assignee || options.some((option) => option.value === assignee)) return options;
    return [...options, { value: assignee, label: directory.find((person) => String(person.id) === assignee)?.name || assignee }];
  }, [searchedTasks, directory, assignee]);
  const filters = useMemo(() => quickFilters(currentUser?.id, schedules, todayKey), [currentUser?.id, schedules, todayKey]);
  const scopedTasks = useMemo(() => (assignee ? searchedTasks.filter((task) => matchesKanbanAssignee(task, assignee)) : searchedTasks), [searchedTasks, assignee]);
  const shown = useMemo(() => {
    const tests = flowing ? filters.filter((filter) => quick.includes(filter.id)) : [];
    return tests.length ? scopedTasks.filter((task) => tests.every((filter) => filter.test(task))) : scopedTasks;
  }, [scopedTasks, filters, quick, flowing]);
  // Hesaplanamayan kritik yol "kritik değil" sayılmaz; kaç işin dışarıda kaldığı yazılır.
  const unknownCritical = useMemo(() => {
    if (!flowing || !quick.includes('critical')) return 0;
    const others = filters.filter((filter) => filter.id !== 'critical' && quick.includes(filter.id));
    return scopedTasks.filter((task) => task.status !== 'done' && schedules?.[task.id]?.isCritical == null && others.every((filter) => filter.test(task))).length;
  }, [flowing, quick, filters, scopedTasks, schedules]);
  const filtering = Boolean(search) || Boolean(assignee) || hasOrgSelection(organization.selection) || (flowing && quick.length > 0);
  const clearFilters = () => { setSearch(''); setAssignee(''); setQuick([]); setSelection(createEmptyOrgFilter()); };

  const taskById = useMemo(() => new Map(allTasks.map((task) => [String(task.id), task])), [allTasks]);
  const stages = flowing ? FLOW_STAGES : BOARD_STAGES;
  const stageOf = useMemo(() => {
    const placed = new Map();
    return (task) => {
      if (!placed.has(task)) placed.set(task, flowing ? flowStage(task, taskById, todayKey, calendarOf(task)) : boardStatus(task));
      return placed.get(task);
    };
  }, [flowing, taskById, todayKey, calendarOf]);
  const stageSort = useMemo(() => Object.fromEntries(stages.map((stage) => [stage.id, sortState[stage.id] || sortState[stage.status]])), [stages, sortState]);
  const groups = useMemo(() => {
    const grouped = withCalendarIndex(() => groupByStage(shown, stages, stageOf));
    for (const stage of stages) grouped.set(stage.id, sortKanbanTasks(grouped.get(stage.id), stageSort[stage.id], stage.status === 'done' ? finishOf : undefined));
    return grouped;
  }, [shown, stages, stageOf, stageSort]);
  const peopleById = useMemo(() => new Map(directory.map((person) => [String(person.id), person])), [directory]);
  const active = useMemo(() => (flowing && flow.limit ? activeByPerson(allTasks) : new Map()), [flowing, flow.limit, allTasks]);
  const overloaded = [...active].filter(([, count]) => count > flow.limit).map(([id, count]) => `${peopleById.get(id)?.name || id}: ${count} iş`);

  const laneChoices = FLOW_LANES.filter((lane) => (selectedProject ? lane.id !== 'proje' : lane.id !== 'dal'));
  const lane = laneChoices.some((choice) => choice.id === flow.lane) ? flow.lane : 'yok';
  const branchOf = useMemo(() => (lane === 'dal' ? branchLookup(buildWbsTree(wbs)) : new Map()), [lane, wbs]);
  const lanes = useMemo(() => (flowing && lane !== 'yok' ? buildLanes([...groups.values()].flat(), lane, { people: peopleById, branchOf }) : null), [flowing, lane, groups, peopleById, branchOf]);
  const changeFlow = (change) => onFlowChange?.(writeFlowPreference({ ...flow, ...change }));

  const moves = useKanbanMoves({
    shown,
    explain(task, stage, { moved = true } = {}) {
      if (!flowing) return null;
      const parts = [];
      const landed = flowStage(task, taskById, todayKey, calendarOf(task));
      if (FLOW_STAGES.includes(stage) && landed !== stage.id) {
        const name = FLOW_STAGES.find((item) => item.id === landed).title;
        parts.push(`“${task.task}” ${name} sütununda: bu ayrım planlanan başlangıç, öncül ve ilerlemeden okunur.`);
      }
      if (moved && task.status === 'in_progress' && flow.limit) {
        const counts = activeByPerson([...allTasks.filter((item) => item.id !== task.id), task]);
        const full = taskAssigneeSicils(task).filter((id) => counts.get(id) > flow.limit);
        if (full.length) parts.push(`${parts.length ? '' : `“${task.task}” taşındı. `}${full.map((id) => `${peopleById.get(id)?.name || id}: devam eden ${counts.get(id)} iş`).join(', ')}; sınır ${flow.limit}.`);
      }
      return parts.join(' ') || null;
    }
  });
  const { drag, over } = moves;
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const stage = stageFocus.current;
    if (stage && !flow.closed.includes(stage)) {
      stageFocus.current = null;
      if (document.activeElement === document.body) document.getElementById(`kanban-${stage}`)?.parentElement.querySelector('button')?.focus();
    }
    const prior = cardFocus.current;
    if (prior && !prior.card?.isConnected) {
      cardFocus.current = null;
      if (document.activeElement !== document.body) return;
      const copies = [...board.querySelectorAll('[data-task-id]')].filter((item) => item.dataset.taskId === prior.id);
      const next = copies.find((item) => laneOf(item) === prior.lane) || copies[0];
      (next || board.querySelector('.kanban-sort-toggle'))?.focus();
    }
  }, [flow.closed, groups, lanes, moves.flashId]);

  const taskAt = (target) => {
    const element = target.closest?.('.k-item')?.querySelector('[data-task-id]');
    return element ? { element, task: taskById.get(element.dataset.taskId) } : {};
  };
  const openMenu = (task, anchor, card) => {
    const status = boardStatus(task);
    setActiveId(task.id);
    setMenu({
      task, anchor,
      items: [
        { label: 'Görevi aç', icon: Icons.ArrowRight, hint: 'Enter', onSelect: () => openTask(task) },
        null,
        ...BOARD_STAGES.filter((stage) => stage.status !== status).map((stage) => ({
          label: `${stage.title} durumuna al`, icon: STATUS_MENU_ICONS[stage.status], disabled: moves.blockOf(task, stage.status), onSelect: () => {
            cardFocus.current = { card, id: String(task.id), lane: laneOf(card) };
            moves.move(task, stage);
          }
        }))
      ]
    });
  };

  /** Bırakılacak sütun; kulvarlı panoda yalnızca işin kendi kulvarı kabul eder. */
  const dropTarget = (event) => {
    const cell = event.target.closest('[data-stage]');
    if (!drag || !cell || (cell.dataset.lane ?? null) !== drag.lane) return null;
    return { key: [cell.dataset.lane, cell.dataset.stage].filter(Boolean).join('|'), stage: stages.find((stage) => stage.id === cell.dataset.stage) };
  };
  const endDrag = () => { moves.setDrag(null); moves.setOver(null); };
  const boardEvents = {
    onClick(event) {
      const { task, element } = taskAt(event.target);
      if (!task) return;
      const button = event.target.closest('[data-menu]');
      if (button) openMenu(task, button, element);
      else if (event.target.closest('[data-task-id]')) openTask(task);
    },
    onContextMenu(event) {
      const { task, element } = taskAt(event.target);
      if (!task) return;
      event.preventDefault();
      openMenu(task, { x: event.clientX, y: event.clientY }, element);
    },
    onFocus(event) {
      const id = event.target.dataset?.taskId;
      if (id) setActiveId(id);
    },
    // Yakalama evresi: kartın ipucu kendi tuş işleyicisini taşır.
    onKeyDownCapture(event) {
      if (!event.target.dataset?.taskId) return;
      const { element, task } = taskAt(event.target);
      const list = element.closest('ul');
      const step = (to) => { event.preventDefault(); to?.focus(); };
      const cards = () => [...list.querySelectorAll('[data-task-id]')];
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openTask(task); }
      else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { event.preventDefault(); openMenu(task, element, element); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') step(cards()[cards().indexOf(element) + (event.key === 'ArrowDown' ? 1 : -1)]);
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const lists = [...boardRef.current.querySelectorAll('ul')].filter((item) => item.querySelector('[data-task-id]'));
        step(lists[lists.indexOf(list) + (event.key === 'ArrowRight' ? 1 : -1)]?.querySelector('[data-task-id]'));
      }
    },
    onDragStart(event) {
      const { task } = taskAt(event.target);
      if (!task) return;
      const block = moves.blockOf(task);
      if (block) { event.preventDefault(); moves.refuse(block); return; }
      // Firefox, veri deposu boşsa sürüklemeyi iptal eder.
      event.dataTransfer?.setData?.('text/plain', String(task.id));
      moves.setDrag({ task, id: task.id, lane: event.target.closest('[data-lane]')?.dataset.lane ?? null });
    },
    onDragOver(event) {
      const target = dropTarget(event);
      if (target) event.preventDefault();
      moves.setOver(target?.key ?? null);
    },
    onDrop(event) {
      const target = dropTarget(event);
      const task = drag && taskById.get(String(drag.id));
      event.preventDefault();
      endDrag();
      if (!target?.stage) return;
      if (task && task === drag.task && shown.includes(task)
        && (!lanes || lanes.some((item) => item.id === drag.lane && item.tasks.includes(task)))) moves.move(task, target.stage);
      else moves.refuse('Görev değişti. Güncel karttan yeniden seçin.');
    },
    onDragEnd: endDrag
  };

  const renderCard = (task, first, stage, inLane) => (
    <KanbanCard
      key={task.id}
      task={task}
      color={projectColorVar(task.proje)}
      look={view}
      schedule={schedules?.[task.id]}
      blockers={stage.id === 'bekliyor' ? startBlockers(task, taskById, todayKey, calendarOf(task)) : undefined}
      showProject={!selectedProject && !(lanes && lane === 'proje')}
      laneId={inLane?.person ? inLane.id : undefined}
      todayKey={todayKey}
      dragging={drag?.id === task.id}
      flash={moves.flashId === task.id}
      tabbable={first}
    />
  );
  const board = {
    stages, groups, activeId, sortState: stageSort, todayKey, renderCard, drag, over, compact: flowing,
    closed: flowing ? flow.closed : undefined,
    onSort: (id) => setSortState((current) => toggleKanbanSort({ ...current, [id]: stageSort[id] }, id)),
    onOpenStage: (id) => { stageFocus.current = id; changeFlow({ closed: flow.closed.filter((item) => item !== id) }); }
  };
  const grid = stages.map((stage) => (flowing && flow.closed.includes(stage.id) ? '44px' : flowing ? 'minmax(208px, 1fr)' : 'minmax(220px, 1fr)')).join(' ');
  // Dar ekranda sütunlar yana kayar; kapalı sütunun izi de dar kalır.
  const narrow = stages.map((stage) => (flowing && flow.closed.includes(stage.id) ? '44px' : 'min(84%, 320px)')).join(' ');
  const emptyText = unknownCritical ? 'Kritik yol bu görevler için hesaplanamadı.' : filtering ? 'Eşleşen görev yok.' : 'Görev yok.';
  const late = flowing ? countLate(shown, todayKey) : 0;
  const finished = flowing ? shown.filter((task) => task.status === 'done' && task.actualFinish && diffDays(todayKey, task.actualFinish) >= 0 && diffDays(todayKey, task.actualFinish) < RECENT_DAYS).length : 0;

  return (
    <div className="plan-page kanban-page">
      <div className="plan-toolbar">
        <label className="topbar-search" data-tour="kanban.ara">
          <Icons.Search size={14} aria-hidden="true" />
          <input aria-label="Kanban görevlerinde ara" placeholder="Görev, proje veya sorumlu ara" value={search} onChange={(event) => setSearch(event.target.value)} />
          {search && <button type="button" className="icon-btn" aria-label="Aramayı temizle" onClick={() => setSearch('')}><Icons.Close size={12} /></button>}
        </label>
        <SearchableSelect
          className="task-org-select"
          value={assignee}
          options={[
            { value: '', label: 'Tüm sorumlular', icon: <Icons.Users size={12} /> },
            ...assigneeOptions.map(({ value, label }) => ({ value, label, description: value, keywords: [label, value], icon: <Icons.Users size={12} /> }))
          ]}
          onChange={setAssignee}
          searchPlaceholder="Ad veya sicil ara"
          ariaLabel="Sorumlu filtresi"
          disabled={assigneeOptions.length === 0}
          compact
        />
        <TaskOrganizationFilterControls compact organization={organization} />
        {flowing && filters.map(({ id, label, icon: Icon, tone }) => (
          <button key={id} type="button" className="quick-filter" aria-pressed={quick.includes(id)} onClick={() => setQuick(quick.includes(id) ? quick.filter((item) => item !== id) : [...quick, id])}><Icon size={13} className={`tone-${tone}`} aria-hidden="true" /> {label}</button>
        ))}
        {filtering && (
          <span className="plan-count">
            <span role="status">{shown.length} / {tasks.length} görev</span>
            <button type="button" className="icon-btn" aria-label="Filtreleri temizle" title="Filtreleri temizle" onClick={clearFilters}><Icons.Close size={13} aria-hidden="true" /></button>
          </span>
        )}
        <span className="plan-toolbar-gap" />
        <span className="kanban-look" data-tour="kanban.duzen">
          <PlanViewSwitch views={KANBAN_VIEWS} view={view} onViewChange={onViewChange} label="Kanban düzeni" />
          {flowing && <button type="button" className="icon-btn" data-tour="kanban.akis" aria-label="Görünüm" title="Kulvar, iş sınırı ve sütunlar" aria-haspopup="dialog" aria-expanded={Boolean(flowMenu)} onClick={(event) => setFlowMenu(event.currentTarget)}><Icons.Sliders size={16} className="tone-blue" aria-hidden="true" /></button>}
        </span>
      </div>
      <ActionNotice notice={moves.notice} onDismiss={moves.dismiss} />
      <span className="sr-only" role="status">{moves.said}</span>
      <div className={flowing ? 'plan-sheet' : 'kanban-frame'}>
        <div ref={boardRef} data-tour="kanban.pano" className={`kanban is-${view}${lanes ? ' has-lanes' : ''}`} style={{ '--kanban-grid': grid, '--kanban-narrow': narrow }} {...boardEvents}>
          {lanes
            ? <KanbanLanes key={lane} scrollRef={boardRef} {...board} emptyText={emptyText} lanes={lanes} stageOf={stageOf} limit={flow.limit} activeOf={(id) => active.get(id) || 0} />
            : <KanbanColumns {...board} emptyText={emptyText} />}
        </div>
        {flowing && (
          <footer className="plan-footline">
            <span><b>{shown.length}</b> görev</span>
            <span><b>{shown.filter((task) => task.status !== 'done').length}</b> açık</span>
            {late > 0 && <span className="is-late"><b>{late}</b> geciken</span>}
            <span>Son 4 haftada <b>{finished}</b> iş bitti</span>
            {unknownCritical > 0 && <span className="is-late">Kritik yolu hesaplanamayan <b>{unknownCritical}</b> iş gösterilmiyor</span>}
            {overloaded.length > 0 && <span className="is-late" title={overloaded.join('\n')}><b>{overloaded.length}</b> kişi iş sınırının üstünde</span>}
          </footer>
        )}
      </div>
      {menu && <ActionMenu anchor={menu.anchor} label={`${menu.task.task} işlemleri`} items={menu.items} onClose={() => setMenu(null)} />}
      {flowMenu && <KanbanFlowMenu anchor={flowMenu} lanes={laneChoices} flow={{ ...flow, lane }} onFlow={changeFlow} onClose={() => setFlowMenu(null)} />}
    </div>
  );
}
