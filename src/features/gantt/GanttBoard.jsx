'use client';
import { useCallback, useContext, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActionMenu, AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { ActionNotice } from '../../components/ActionNotice.jsx';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { ColumnMoves, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { ColumnFilter } from '../../components/ui-extras';
import { Icons } from '../../components/icons';
import { usePersonLookup } from '../../components/PeopleDirectoryContext.jsx';
import { buildWbsTree, flattenWbsTree, formatWbsPath, selectWbsRollupIndex } from '../../domain/selectors/index.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { diffDays, fmtISO, parseDate } from '../../scheduling/dates';
import { useAllProjects, useAllTasks, useAllWbs, useCalendars, usePlanningBaselines, useSessionContext, usePeople, usePortfolioSchedule, useProjects, useTaskActions, useTasks, useWorkspace, useWorkspaceWbs } from '../../state/hooks';
import { ScheduleChangeDialog } from '../schedule-change/ScheduleChangeDialog.jsx';
import { taskColumnOptions } from '../tasks/taskColumnOptions.jsx';
import { isFilterActive } from '../tasks/taskColumns.js';
import { taskTableFacetValues, createTaskTableMatcher } from '../tasks/taskTableFacets.js';
import { wbsNodeOptions } from '../wbs/wbsNodeOptions.js';
import { GanttAxisGrid } from './GanttAxis.jsx';
import { GanttDivider } from './GanttDivider.jsx';
import { GanttEdgeJumps } from './GanttEdgeJumps.jsx';
import { GanttHead, NAME_COLUMN } from './GanttHead.jsx';
import { GanttMovePicker, GanttPlanEditor } from './GanttPlanEditor.jsx';
import { GanttRow, labelRight } from './GanttRow.jsx';
import { GanttDock, GanttFootline } from './GanttSummary.jsx';
import { GanttToolbar } from './GanttToolbar.jsx';
import { GanttViewMenu } from './GanttViewMenu.jsx';
import { arrowLabel, arrowPath, isArrowVisible } from './ganttArrows.js';
import { ganttAssigneeGroup } from './ganttAssignees.js';
import { createGanttColumnFilters, ganttMatchesDerivedFilters } from './ganttColumnFilters.js';
import { baselineSnapshots, ganttRange, planTotals } from './ganttFigures.js';
import { criticalLinkSets, ganttLinks, rightLinkedTasks, successorIndex, taskChain } from './ganttLinks.js';
import { planChangeBlock } from './ganttPlanChange.js';
import { GANTT_GROUPINGS, branchIds, closedAtLevel, ganttOutline, ganttRows, ganttTaskOrder, levelOfClosed, outlineDepth } from './ganttRows.js';
import { GANTT_COLUMNS, ganttTableWidth, readGanttTable, resizeGanttTable, toggleGanttColumn, visibleGanttColumns, writeGanttTable } from './ganttTable.js';
import { ganttAxis, hasPlan, taskMark } from './ganttTimeline.js';
import { ganttWarnings } from './ganttWarnings.js';
import { DEFAULT_GANTT_ZOOM } from './ganttZooms.js';
import { planLayout } from './planViews.js';
import { useGanttActions } from './useGanttActions.js';
import { useGanttPlanDrag } from './useGanttPlanDrag.js';
import { GANTT_HEAD, useGanttScroll } from './useGanttScroll.js';

const NOTHING = Object.freeze({});
const PHONE_NAME = 116;
const DOCKED_NAME = 220;

const toggled = (set, id) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

/** Ok ucu; ilişkinin girdiği kenara bakar. */
const arrowHead = ({ toX, toY, toSide }) => {
  const back = toSide === 'L' ? -6 : 6;
  return `${toX + back},${toY - 3.5} ${toX},${toY} ${toX + back},${toY + 3.5}`;
};

const Links = ({ links, view }) => {
  const drawn = links.filter((link) => isArrowVisible(link, view));
  const width = Math.max(0, view.right - view.left);
  const height = Math.max(0, view.bottom - view.top);
  if (!drawn.length || !width || !height) return null;
  return (
    <svg className="gantt-links" data-tour="gantt.baglar" aria-hidden="true" width={width} height={height} viewBox={`${view.left} ${view.top} ${width} ${height}`} style={{ top: view.top, left: view.left }}>
      {drawn.map((link) => {
        const className = link.selected ? 'is-selected' : link.critical ? 'is-critical' : undefined;
        const label = link.note && arrowLabel(link, view);
        return (
          <g key={link.id} className={className}>
            <path d={arrowPath(link, view)} />
            <polygon data-tour="gantt.ok" points={arrowHead(link)} />
            {label && <text x={label.x + 6} y={label.y - 5}>{link.note}</text>}
          </g>
        );
      })}
    </svg>
  );
};

/**
 * Proje ve portföy Gantt'ı.
 *
 * Satırlar, zaman ekseni ve ilişkiler saf işlevlerden gelir; burada yalnızca
 * görünüm durumu tutulur. Proje değişince bileşen yeniden kurulur, otomatik
 * veri yenilemesinde kişinin ölçeği, süzgeçleri, açık dalları ve aralığı korunur.
 *
 * @param {boolean} props.compact görev penceresi yanda açık
 * @param {string} props.tablePreference sütun ve genişlik tercihi (bkz. `ganttTable.js`)
 */
export function GanttBoard({ compact, view, onViewChange, tablePreference, onTablePreference }) {
  const workspace = useWorkspace();
  const { baselines, taskBaselineSnapshots } = usePlanningBaselines();
  const allProjects = useAllProjects();
  const allTasks = useAllTasks();
  const allWbs = useAllWbs();
  const calendars = useCalendars();
  const session = useSessionContext();
  const tasks = useTasks();
  const projects = useProjects();
  const people = usePeople();
  const wbs = useWorkspaceWbs();
  const schedule = usePortfolioSchedule();
  const { openTask, submitScheduleChange } = useTaskActions();
  const actions = useGanttActions();
  const lookup = usePersonLookup();
  const phone = useMediaQuery('(max-width: 720px)');
  const todayKey = useTodayKey();
  const gridId = useId();

  const portfolio = workspace.mode === 'portfolio';
  const layout = planLayout(view);
  const schedules = schedule?.tasks || NOTHING;
  const scheduleProjects = schedule?.projects || NOTHING;

  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [scope, setScope] = useState('all');
  const [filters, setFilters] = useState(createGanttColumnFilters);
  const [sort, setSort] = useState({ key: null, dir: 'asc' });
  const [openFilter, setOpenFilter] = useState(null);
  const suspended = useContext(PopoversSuspended);
  if (suspended && openFilter?.anchor) setOpenFilter({ ...openFilter, anchor: null, value: filters[openFilter.column.key] });
  if (openFilter && !openFilter.anchor && openFilter.value !== filters[openFilter.column.key]) setOpenFilter(null);
  const [zoom, setZoom] = useState(DEFAULT_GANTT_ZOOM);
  const [chosenGrouping, setGrouping] = useState(null);
  // Süzgeç açıkken ayrı bir küme tutulur: eşleşen görev kapalı dalda gizli kalmaz.
  const [folds, setFolds] = useState(() => ({ plain: new Set(), filtered: new Set() }));
  const [customRange, setCustomRange] = useState(null);
  const [layers, setLayers] = useState({ view: layout.id, values: NOTHING });
  const [activeId, setActiveId] = useState(null);
  const [chainFor, setChainFor] = useState(null);
  const [tableDraft, setTableDraft] = useState(null);
  const [menu, setMenu] = useState(null);
  const [panel, setPanel] = useState(null);
  const [editor, setEditor] = useState(null);
  const beginEdit = (next) => { if (!actions.busy) setEditor(next); };
  const [dueRequest, setDueRequest] = useState(null);
  const reveal = useRef(null);
  const treeRef = useRef(null);

  // ── Satırlar ──────────────────────────────────────────────
  const groupings = useMemo(
    () => GANTT_GROUPINGS.filter(({ id }) => id === 'sorumlu' || id === (!portfolio && wbs.length ? 'yapi' : 'proje')),
    [portfolio, wbs.length]
  );
  const grouping = groupings.some(({ id }) => id === chosenGrouping) ? chosenGrouping : groupings[0].id;
  const assigneeOf = useMemo(() => {
    const cache = new WeakMap();
    return (task) => {
      if (!cache.has(task)) cache.set(task, ganttAssigneeGroup(task, lookup));
      return cache.get(task);
    };
  }, [lookup]);
  const tree = useMemo(() => (grouping === 'yapi' ? buildWbsTree(wbs) : []), [grouping, wbs]);
  const rollups = useMemo(() => (grouping === 'yapi' ? selectWbsRollupIndex(wbs, tasks, schedules) : new Map()), [grouping, wbs, tasks, schedules]);
  const outline = useMemo(
    () => ganttOutline({ grouping, tasks, schedules, tree, rollups, projects, assigneeOf }),
    [grouping, tasks, schedules, tree, rollups, projects, assigneeOf]
  );

  const filtering = scope !== 'all' || Boolean(query.trim()) || Object.values(filters).some(isFilterActive);
  const inScope = useCallback((task) => (scope === 'open' ? task.status !== 'done' : scope === 'critical' ? Boolean(schedules[task.id]?.isCritical) : true)
    && ganttMatchesDerivedFilters(task, filters, schedules[task.id], parseDate(todayKey)), [scope, filters, schedules, todayKey]);
  const matches = useMemo(() => {
    if (!filtering) return null;
    const matchesRow = createTaskTableMatcher({ search: query, filters }, null, parseDate(todayKey));
    const passed = new Set(tasks.filter((task) => inScope(task) && matchesRow(task)));
    return (task) => passed.has(task);
  }, [filtering, tasks, inScope, query, filters, todayKey]);
  const order = useMemo(() => ganttTaskOrder({ sort, schedules, assigneeOf }), [sort, schedules, assigneeOf]);
  const foldKey = filtering ? 'filtered' : 'plain';
  const closed = folds[foldKey];
  const { rows, total: shownCount } = useMemo(() => ganttRows(outline, { matches, closed, order, sort }), [outline, matches, closed, order, sort]);
  const rowIndex = useMemo(() => new Map(rows.map((row, index) => [String(row.id), index])), [rows]);
  const taskById = useMemo(() => new Map(tasks.map((task) => [String(task.id), task])), [tasks]);
  const depth = useMemo(() => outlineDepth(outline), [outline]);
  const allClosed = useMemo(() => outline.length > 0 && outline.every((branch) => closed.has(branch.id)), [outline, closed]);

  const setClosed = (value) => setFolds((current) => ({ ...current, [foldKey]: typeof value === 'function' ? value(current[foldKey]) : value }));
  const fold = (id) => setClosed((current) => toggled(current, id));
  // Yeni bir süzgeç, dalların kapalılığını önceki süzgeçten devralmaz.
  const beginFilter = () => { if (!filtering) setFolds((current) => ({ ...current, filtered: new Set() })); };
  const changeFilter = (key, value) => { beginFilter(); setFilters((current) => ({ ...current, [key]: value })); };
  const clearFilters = () => { setSearch(''); setScope('all'); setFilters(createGanttColumnFilters()); };

  // ── Zaman ekseni ──────────────────────────────────────────
  const snapshots = useMemo(() => baselineSnapshots(projects, baselines, taskBaselineSnapshots, tasks), [projects, baselines, taskBaselineSnapshots, tasks]);
  const show = useMemo(() => ({
    critical: true, due: true, baseline: layout.baseline, links: layout.links === 'all', ...(layers.view === layout.id ? layers.values : NOTHING)
  }), [layout, layers]);
  const automatic = useMemo(() => ganttRange(tasks, show.baseline ? [...snapshots.values()] : [], { paddingDays: 3, fallbackStart: parseDate(todayKey), fallbackDays: 30 }), [tasks, todayKey, show.baseline, snapshots]);
  const range = customRange || automatic;
  const startKey = fmtISO(range.start);
  const endKey = fmtISO(range.end);
  const axis = useMemo(() => ganttAxis({ start: parseDate(startKey), end: parseDate(endKey) }, zoom), [startKey, endKey, zoom]);
  const todayIndex = diffDays(todayKey, axis.start);
  const todayX = (todayIndex + 0.5) * zoom;
  const barAt = useCallback((index) => {
    const task = rows[index]?.task;
    if (!hasPlan(task)) return null;
    return [axis.x(task.plannedStart), axis.x(task.plannedFinish) + axis.zoom];
  }, [rows, axis]);

  // ── Tablo ─────────────────────────────────────────────────
  const savedTable = useMemo(() => readGanttTable(tablePreference, layout.id), [tablePreference, layout.id]);
  useEffect(() => { setTableDraft(null); }, [layout.id, compact, phone]);
  const table = tableDraft || savedTable;
  const columnOrder = useColumnOrder('gantt', GANTT_COLUMNS);
  const columns = useMemo(() => visibleGanttColumns(table.columns, filters, compact || phone, columnOrder.columns), [table.columns, filters, compact, phone, columnOrder.columns]);
  const tableWidth = ganttTableWidth(phone ? PHONE_NAME : compact ? Math.min(DOCKED_NAME, table.name) : table.name, columns);
  const saveTable = (next) => { setTableDraft(null); onTablePreference?.(writeGanttTable(tablePreference, layout.id, next)); };

  const { scrollRef, goToday, showRow, showTime, rows: [firstRow, lastRow], days: dayRange, view: drawn, total: height, before, after } = useGanttScroll({
    rowCount: rows.length, rowHeight: layout.row, dayCount: axis.days.length, zoom, start: axis.start, todayX, barAt, tableWidth, resetKey: scope
  });

  // ── Seçim ─────────────────────────────────────────────────
  const activeIndex = rowIndex.get(String(activeId));
  const selected = activeIndex == null ? null : taskById.get(String(activeId)) || null;
  const successors = useMemo(() => successorIndex(tasks), [tasks]);
  // Zincir, istendiği göreve bağlıdır; başka görev seçilince kapanır.
  const chainShown = Boolean(selected) && chainFor === selected.id;
  const chain = useMemo(
    () => (selected && (layout.links === 'chain' || chainShown) ? taskChain(selected.id, taskById, successors) : null),
    [selected, layout.links, chainShown, taskById, successors]
  );
  const access = selected ? actions.accessTo(selected) : null;
  const editBlock = selected ? planChangeBlock(selected, access) : null;
  const projectsById = useMemo(() => new Map(allProjects.map((item) => [String(item.id), [item]])), [allProjects]);
  const calendarOf = useCallback((task) => resolveTaskCalendar(task, projectsById.get(String(task.projectId)) || allProjects, calendars), [projectsById, allProjects, calendars]);
  const drag = useGanttPlanDrag({
    scrollRef, zoom, tableWidth, task: selected && !actions.busy && !editor && !editBlock && !compact ? selected : null, calendar: selected ? calendarOf(selected) : undefined,
    onDrop: (task, change, anchor) => beginEdit({ kind: 'plan', task, change, anchor })
  });
  const draft = drag.draft || (editor?.kind === 'plan' && editor.change ? { id: editor.task.id, change: editor.change } : null);

  /** Görevi satırına kaydırır; kapalı dallarda ya da süzgeç dışındaysa önce görünür kılar. */
  const select = (id) => {
    setActiveId(id);
    if (!rowIndex.has(String(id))) {
      if (matches && !matches(taskById.get(String(id)))) clearFilters();
      const ancestors = new Set();
      const locate = (branch) => {
        if (!branch.tasks.some((item) => String(item.id) === String(id)) && !branch.children.some(locate)) return false;
        ancestors.add(branch.id);
        return true;
      };
      outline.some(locate);
      const expand = (closed) => new Set([...closed].filter((key) => !ancestors.has(key)));
      setFolds((current) => ({ plain: expand(current.plain), filtered: expand(current.filtered) }));
    }
    reveal.current = String(id);
  };
  useEffect(() => {
    const id = reveal.current;
    const index = id == null ? undefined : rowIndex.get(id);
    if (index == null) return;
    reveal.current = null;
    showRow(index, 3);
    const mark = taskMark(axis, rows[index].task);
    if (mark) showTime(mark.x, mark.x + mark.w);
  });

  // ── Çizim girdileri ───────────────────────────────────────
  const paths = useMemo(() => {
    const result = new Map();
    if (portfolio || grouping === 'yapi') return result;
    const byId = new Map(wbs.map((node) => [node.id, node]));
    return { get(id) {
      if (!result.has(id)) result.set(id, formatWbsPath(wbs, id, byId));
      return result.get(id);
    } };
  }, [portfolio, grouping, wbs]);
  const placeOf = useCallback((task) => (portfolio
    ? [task.projectCode, task.proje].filter(Boolean).join(' · ')
    : grouping !== 'yapi' && task.wbsId ? paths.get(task.wbsId) : null), [portfolio, grouping, paths]);
  const chart = useMemo(() => ({
    axis, layout, columns, show, todayKey, todayX, calendarOf, placeOf, tableWidth,
    template: `minmax(0, 1fr) ${columns.map((column) => `${column.width}px `).join('')}24px`
  }), [axis, layout, columns, show, todayKey, todayX, calendarOf, placeOf, tableWidth]);
  const criticalSets = useMemo(() => (show.critical ? criticalLinkSets(scheduleProjects) : new Map()), [show.critical, scheduleProjects]);
  const links = useMemo(() => ganttLinks({
    rows, range: [firstRow, lastRow], rowIndex, rowHeight: layout.row, axis, successors, criticalSets,
    mode: show.links ? 'all' : layout.links === 'all' ? 'critical' : layout.links, selectedId: selected?.id, chain
  }), [rows, firstRow, lastRow, rowIndex, layout, axis, successors, criticalSets, show.links, selected?.id, chain]);
  const rightLinked = useMemo(() => rightLinkedTasks(links), [links]);
  const reachedIds = useMemo(() => new Set(links.map(({ to }) => to)), [links]);
  const edgeBars = useMemo(() => rows.slice(firstRow, lastRow).flatMap(({ task }, offset) => {
    const mark = task && taskMark(axis, task);
    return mark && !mark.hidden && (mark.point || mark.w > 0) ? [{ id: task.id, name: task.task, labelEnd: labelRight(task, chart, mark, rightLinked.has(String(task.id)), selected?.id === task.id, !editBlock && !compact), start: task.plannedStart, finish: task.plannedFinish, from: mark.x, to: mark.x + (mark.w || 1), top: (firstRow + offset) * layout.row }] : [];
  }), [rows, firstRow, lastRow, axis, layout.row, chart, rightLinked, selected?.id, editBlock, compact]);
  const warnings = useMemo(
    () => ganttWarnings({ warnings: schedule?.warnings, projects, tasks, truncated: !customRange && automatic.truncated }),
    [schedule?.warnings, projects, tasks, customRange, automatic.truncated]
  );
  const summaryShown = layout.id !== 'cizelge' && !compact && !phone && tasks.length > 0;
  const context = useMemo(() => ({
    projects: allProjects, calendars, todayKey,
    taskById: allTasks === tasks ? taskById : new Map(allTasks.map((task) => [String(task.id), task])),
    successors: allTasks === tasks ? successors : successorIndex(allTasks)
  }), [allProjects, calendars, todayKey, taskById, successors, tasks, allTasks]);
  const totals = useMemo(
    () => (summaryShown ? planTotals(tasks, { schedules, snapshots, todayKey, calendarOf }) : null),
    [summaryShown, tasks, schedules, snapshots, todayKey, calendarOf]
  );
  const facetOptions = useMemo(() => {
    if (openFilter?.column.type !== 'multi') return [];
    const { key } = openFilter.column;
    const visible = taskTableFacetValues(tasks.filter(inScope), { search: query, filters }, key, parseDate(todayKey));
    return taskColumnOptions(key, visible, filters[key], { projects, people });
  }, [openFilter, tasks, inScope, query, filters, todayKey, projects, people]);

  // ── Eylemler ──────────────────────────────────────────────
  useEffect(() => {
    if (panel?.kind === 'warnings' && !warnings.length) setPanel(null);
  }, [panel, warnings.length]);
  const moveProject = editor?.kind === 'wbs' ? editor.task.projectId : null;
  const nodeOptions = useMemo(() => {
    if (moveProject == null) return [];
    const nodes = allWbs.filter((node) => String(node.projectId) === String(moveProject));
    return wbsNodeOptions(flattenWbsTree(buildWbsTree(nodes)));
  }, [allWbs, moveProject]);
  useEffect(() => {
    if (!editor || actions.busy) return;
    const current = taskById.get(String(editor.task.id));
    if (!current || (editor.kind === 'wbs' ? !actions.accessTo(current).canChooseWbs : planChangeBlock(current, actions.accessTo(current)))) {
      setEditor(null);
    }
  }, [editor, taskById, actions]);
  const editPlan = (task, anchor) => beginEdit({ kind: 'plan', task, change: null, anchor });
  const movePlanNode = (task, anchor) => beginEdit({ kind: 'wbs', task, anchor });
  const requestsDue = (task, rights) => rights.canProposeSchedule && String(session?.dataMode).toLowerCase() === 'actual' && Boolean(task);
  const openMenu = (task, anchor) => {
    if (actions.busy) return;
    treeRef.current?.focus({ preventScroll: true });
    const rights = actions.accessTo(task);
    const block = planChangeBlock(task, rights);
    const linked = Boolean(task.deps?.length || successors.get(String(task.id))?.length);
    const hasNodes = allWbs.some((node) => String(node.projectId) === String(task.projectId));
    setMenu({
      task, anchor,
      items: [
        { label: 'Görevi aç', icon: Icons.ArrowRight, hint: 'Enter', onSelect: () => openTask(task) },
        { label: 'Tarihleri değiştir', icon: Icons.Calendar, tone: 'teal', disabled: block, onSelect: () => editPlan(task, anchor) },
        requestsDue(task, rights) && { label: 'Termin değişikliği iste', icon: Icons.Send, tone: 'violet', onSelect: () => setDueRequest({ id: task.id }) },
        hasNodes && { label: 'Başka düğüme taşı', icon: Icons.Hierarchy, tone: 'amber', disabled: rights.ok && rights.canChooseWbs ? null : 'Proje yetkisi ister', onSelect: () => movePlanNode(task, anchor) },
        linked && layout.links !== 'chain' && null,
        linked && layout.links !== 'chain' && { label: chainFor === task.id ? 'Zinciri kapat' : 'Zinciri öne çıkar', icon: Icons.Link, tone: 'blue', onSelect: () => setChainFor(chainFor === task.id ? null : task.id) }
      ].filter((item) => item !== false)
    });
  };
  const selectionActions = selected && {
    open: () => openTask(selected),
    edit: editBlock ? null : (anchor) => editPlan(selected, anchor),
    move: access.ok && access.canChooseWbs && allWbs.some((node) => String(node.projectId) === String(selected.projectId)) ? (anchor) => movePlanNode(selected, anchor) : null,
    clear: () => { treeRef.current?.focus({ preventScroll: true }); setActiveId(null); }
  };

  // Sekme durağı olmayan düğmeye basınca tarayıcı odağı ona verir; oklar çalışsın diye ağaca döner.
  const focusTree = () => treeRef.current?.focus({ preventScroll: true });
  const onClick = (event) => {
    if (event.target.closest('.gantt-divider-track')) return;
    if (event.target.closest('.gantt-jumps')) { focusTree(); return; }
    const foldButton = event.target.closest('[data-fold]');
    if (foldButton) { focusTree(); fold(foldButton.dataset.fold); return; }
    const element = event.target.closest('[data-row]');
    if (!element) { if (!event.target.closest('[role="columnheader"]')) setActiveId(null); return; }
    const row = rows[rowIndex.get(element.dataset.row)];
    if (!row) return;
    const menuButton = event.target.closest('[data-menu]');
    if (menuButton) { setActiveId(row.id); openMenu(row.task, menuButton); return; }
    if (row.branch) {
      if (event.target.closest('.gantt-table')) { setActiveId(row.id); fold(row.id); } else setActiveId(null);
      return;
    }
    // İlk tıklama seçer, seçili göreve tıklamak açar; pencere zaten yandaysa doğrudan ona geçilir.
    if (compact || activeId === row.id) openTask(row.task);
    setActiveId(row.id);
  };
  const onContextMenu = (event) => {
    const row = rows[rowIndex.get(event.target.closest('[data-row]')?.dataset.row)];
    if (!row?.task) return;
    event.preventDefault();
    setActiveId(row.id);
    openMenu(row.task, { x: event.clientX, y: event.clientY });
  };
  const onKeyDown = (event) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = activeId == null ? -1 : rowIndex.get(String(activeId)) ?? -1;
    const row = rows[current];
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight || 0) - GANTT_HEAD) / layout.row) - 1);
    const go = (index) => {
      const next = Math.max(0, Math.min(rows.length - 1, index));
      if (!rows[next]) return;
      setActiveId(rows[next].id);
      showRow(next);
    };
    const pan = (days) => { scrollRef.current.scrollLeft += days * zoom; };
    const keys = new Map([
      ['ArrowDown', () => go(current + 1)],
      ['ArrowUp', () => go(current < 0 ? 0 : current - 1)],
      ['PageDown', () => go(current + page)],
      ['PageUp', () => go(current - page)],
      ['Home', () => go(0)],
      ['End', () => go(rows.length - 1)],
      ['ArrowRight', () => {
        if (event.shiftKey) pan(7);
        else if (row?.branch && !row.leaf && !row.open) fold(row.id);
        else go(current + 1);
      }],
      ['ArrowLeft', () => {
        if (event.shiftKey) pan(-7);
        else if (row?.branch && row.open && !row.leaf) fold(row.id);
        else if (row?.parent != null) go(rowIndex.get(row.parent));
      }],
      ['Enter', () => (row?.task ? openTask(row.task) : row && !row.leaf && fold(row.id))],
      [' ', () => row?.branch && !row.leaf && fold(row.id)],
      ['Escape', () => setActiveId(null)],
      ['ContextMenu', () => {
        if (!row?.task) return;
        showRow(current);
        const anchor = document.getElementById(`${gridId}-${row.id}`)?.querySelector('[data-menu]');
        openMenu(row.task, anchor || scrollRef.current);
      }]
    ]);
    const handle = keys.get(event.shiftKey && event.key === 'F10' ? 'ContextMenu' : event.key);
    if (!handle || (event.key === 'Escape' && activeId == null)) return;
    event.preventDefault();
    handle();
  };

  // Termin isteği canlı görevle çalışır; görev ya da istek yetkisi kalkınca pencere kapanır.
  const dueTask = dueRequest && taskById.get(String(dueRequest.id));
  const dueRights = dueTask && actions.accessTo(dueTask);
  const dueOpen = Boolean(dueTask) && requestsDue(dueTask, dueRights);
  useEffect(() => {
    if (dueRequest && !dueOpen) setDueRequest(null);
  }, [dueRequest, dueOpen]);

  const closeEditor = () => setEditor((current) => current === editor ? null : current);
  const level = useMemo(() => panel?.kind === 'view' && grouping === 'yapi' ? levelOfClosed(outline, closed) : null, [panel, grouping, outline, closed]);

  return (
    <section className="plan-page" data-layout={layout.id} style={{ '--gantt-row': `${layout.row}px`, '--gantt-bar': `${layout.bar}px`, '--gantt-table': `${tableWidth}px` }}>
      <GanttToolbar
        search={search} onSearch={(value) => { beginFilter(); setSearch(value); }}
        scope={scope} onScope={(value) => { beginFilter(); setScope(value); }}
        filtering={filtering} shown={shownCount} total={tasks.length} onClear={clearFilters}
        warnings={warnings.length} warningsOpen={panel?.kind === 'warnings'} onWarnings={(anchor) => setPanel((current) => (current ? null : { kind: 'warnings', anchor }))}
        view={layout.id} onViewChange={onViewChange}
        onToday={goToday} zoom={zoom} onZoom={setZoom}
        menuOpen={panel?.kind === 'view'} onMenu={(anchor) => setPanel((current) => (current ? null : { kind: 'view', anchor }))}
      />
      <div className="plan-sheet">
        <div className="gantt-stage">
          <div className="gantt-scroll" data-tour="gantt.cizelge" ref={scrollRef} onPointerDownCapture={drag.onPointerDownCapture} onClickCapture={drag.onClickCapture} onClick={onClick} onContextMenu={onContextMenu}>
            <div className="gantt-canvas" style={{ width: tableWidth + axis.width }}>
              {!phone && !compact && (
                <GanttDivider
                  width={tableWidth}
                  height={height + GANTT_HEAD}
                  onResize={(delta) => setTableDraft(resizeGanttTable(savedTable, delta, filters, columnOrder.columns))}
                  onCommit={(delta) => (delta ? saveTable(resizeGanttTable(savedTable, delta, filters, columnOrder.columns)) : setTableDraft(null))}
                />
              )}
              <div
                ref={treeRef}
                role="treegrid"
                tabIndex={0}
                aria-label="Gantt çizelgesi"
                aria-rowcount={rows.length + 1}
                aria-activedescendant={activeId != null && activeIndex >= firstRow && activeIndex < lastRow ? `${gridId}-${activeId}` : undefined}
                onKeyDown={onKeyDown}
              >
                <GanttHead
                  chart={chart} order={columnOrder} dayRange={dayRange} todayIndex={todayIndex} sort={sort} filters={filters} selection={draft?.id === selected?.id && draft ? { ...selected, ...draft.change } : selected}
                  openColumn={openFilter?.anchor ? openFilter.column.key : null} allClosed={allClosed}
                  onFoldAll={() => setClosed(allClosed ? new Set() : new Set(branchIds(outline)))}
                  onSort={(key, dir) => setSort({ key, dir })}
                  onOpenColumn={(key, anchor) => setOpenFilter((current) => (current?.anchor && current.column.key === key ? null : { anchor, column: key === NAME_COLUMN.key ? NAME_COLUMN : columns.find((column) => column.key === key) }))}
                />
                <div className="gantt-body" role="rowgroup" style={{ height, paddingTop: before }}>
                  <div className="gantt-back" aria-hidden="true" style={{ left: tableWidth, width: axis.width, height }}>
                    <GanttAxisGrid axis={axis} range={dayRange} todayIndex={todayIndex} />
                    <Links links={links} view={drawn} />
                  </div>
                  {rows.slice(firstRow, lastRow).map((row, offset) => {
                    const { task } = row;
                    const isSelected = Boolean(task) && row.id === selected?.id;
                    return (
                      <GanttRow
                        key={row.id}
                        row={row}
                        position={firstRow + offset + 2}
                        domId={`${gridId}-${row.id}`}
                        chart={chart}
                        schedule={task && schedules[task.id]}
                        snapshot={task && snapshots.get(task.id)}
                        draft={task && draft?.id === task.id ? draft.change : null}
                        active={row.id === activeId}
                        selected={isSelected}
                        dimmed={Boolean(chain && task && !chain.has(String(task.id)))}
                        editable={isSelected && !editBlock && !compact}
                        linked={Boolean(task && rightLinked.has(String(task.id)))}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="gantt-jumps" style={{ top: GANTT_HEAD }}>
                <GanttEdgeJumps paneRef={scrollRef} bars={edgeBars} reached={reachedIds} width={axis.width} height={layout.row} tableWidth={tableWidth} />
              </div>
              {!rows.length && (
                <p className="plan-empty">
                  {!tasks.length ? 'Gösterilecek görev yok.' : scope === 'critical' && tasks.some((item) => item.status !== 'done' && schedules[item.id]?.isCritical == null) ? 'Kritik yol hesaplanamadı; nedeni çizelge notlarındadır.' : 'Bu süzgece uyan görev yok.'}
                  {filtering && <button type="button" className="btn ghost sm" onClick={clearFilters}>Süzgeçleri temizle</button>}
                </p>
              )}
            </div>
          </div>
          <ActionNotice notice={actions.notice} onDismiss={actions.dismiss} />
        </div>
        {summaryShown && (layout.id === 'cetvel'
          ? <GanttFootline task={selected} schedule={selected && schedules[selected.id]} snapshot={selected && snapshots.get(selected.id)} totals={totals} context={context} actions={selectionActions} />
          : <GanttDock task={selected} tasks={tasks} taskById={taskById} successors={successors} schedules={schedules} snapshots={snapshots} totals={totals} context={context} actions={selectionActions} onSelect={(id) => { treeRef.current?.focus({ preventScroll: true }); select(id); }} />)}
      </div>

      {openFilter && (
        <ColumnMoves anchor={openFilter.anchor} order={columnOrder} visible={columns.map(({ key }) => key)}>
        <ColumnFilter
          key={openFilter.column.key}
          columnId={openFilter.column.key}
          label={openFilter.column.title || openFilter.column.label}
          anchor={openFilter.anchor}
          type={openFilter.column.type}
          options={facetOptions}
          preserveOptionOrder={openFilter.column.key === 'sorumlu'}
          value={filters[openFilter.column.key]}
          onChange={(value) => changeFilter(openFilter.column.key, value)}
          onClose={() => setOpenFilter(null)}
          focusOnOpen
          sort={sort.key === openFilter.column.key ? sort.dir : null}
          onSort={(dir) => setSort({ key: openFilter.column.key, dir })}
          numericMin={openFilter.column.min}
          numericMax={openFilter.column.max}
          numericUnit={openFilter.column.unit}
        />
        </ColumnMoves>
      )}
      {menu && <ActionMenu anchor={menu.anchor} label={`${menu.task.task} eylemleri`} items={menu.items} onClose={() => setMenu(null)} restoreFocusRef={treeRef} />}
      {panel?.kind === 'warnings' && (
        <AnchoredPopover anchor={panel.anchor} align="end" label="Çizelge notları" className="plan-notes" onClose={() => setPanel(null)} restoreFocusRef={treeRef}>
          <ul>{warnings.map(({ text, projects: names }) => <li key={text}>{text}{portfolio && names.length > 0 && <small>{names.slice(0, 4).join(', ')}{names.length > 4 && ` ve ${names.length - 4} proje daha`}</small>}</li>)}</ul>
        </AnchoredPopover>
      )}
      {panel?.kind === 'view' && (
        <GanttViewMenu
          anchor={panel.anchor} onClose={() => setPanel(null)} compact={compact || phone}
          groupings={groupings} grouping={grouping} onGrouping={(value) => { setGrouping(value); setFolds({ plain: new Set(), filtered: new Set() }); }}
          levels={grouping === 'yapi' ? depth : 0} level={level} onLevel={(value) => setClosed(closedAtLevel(outline, value))}
          show={show} onShow={(key, value) => setLayers({ view: layout.id, values: { ...(layers.view === layout.id ? layers.values : NOTHING), [key]: value } })}
          options={columnOrder.columns} columns={table.columns} customized={columnOrder.custom || Boolean(tablePreference?.includes(`${layout.id}=`))}
          onColumn={(key) => saveTable({ ...table, columns: toggleGanttColumn(table.columns, key) })}
          onResetColumns={() => { saveTable({ name: layout.name, columns: layout.columns }); if (columnOrder.custom) columnOrder.reset(); }}
          range={range} custom={Boolean(customRange)} onRange={(value) => { setCustomRange(value); return value || automatic; }}
        />
      )}
      {editor?.kind === 'plan' && !dueRequest && (
        <GanttPlanEditor key={editor.task.id}
          anchor={editor.anchor} task={editor.task} change={editor.change} calendar={calendarOf(editor.task)} snapshot={snapshots.get(editor.task.id)} context={context}
          busy={actions.busy} restoreFocusRef={treeRef} onSave={actions.savePlan} onClose={closeEditor}
          onDraft={(change) => setEditor((current) => current === editor ? { ...current, change } : current)}
          onRequestDue={requestsDue(editor.task, actions.accessTo(editor.task)) ? () => setDueRequest({ id: editor.task.id }) : null}
        />
      )}
      {editor?.kind === 'wbs' && (
        <GanttMovePicker key={editor.task.id} anchor={editor.anchor} task={editor.task} options={nodeOptions} busy={actions.busy} restoreFocusRef={treeRef} onMove={actions.moveTo} onClose={closeEditor} />
      )}
      {dueOpen && (
        <ScheduleChangeDialog
          task={dueTask}
          onCancel={() => setDueRequest(null)}
          onSubmit={async (input) => {
            const result = await submitScheduleChange(input);
            // İstek gidince plan düzenleyicisine dönülmez; vazgeçince taslak yerindedir.
            if (result?.ok) { closeEditor(); actions.notify({ text: 'Tarih değişikliği isteği gönderildi.' }); }
            return result;
          }}
          fields={dueRights.canControlSchedule && !dueRights.canEditTargetFinish ? ['targetFinish'] : null}
        />
      )}
    </section>
  );
}
