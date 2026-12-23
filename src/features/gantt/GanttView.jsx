'use client';
import React, { useState as useState2, useMemo as useMemo2, useEffect as useEffect2, useRef as useRef2 } from 'react';
import { GanttAssignees } from './GanttAssignees.jsx';
import { GanttDays } from './GanttDays.jsx';
import { GanttEdgeJumps } from './GanttEdgeJumps.jsx';
import { DEFAULT_GANTT_ZOOM, GanttZoom, barBox } from './GanttZoom.jsx';
import { ganttEdgeBars, isArrowVisible, useGanttPanes } from './useGanttPanes.js';
import { Icons } from '../../components/icons';
import { PRIORITIES, resolvePriority } from '../../domain/constants';
import { parseDate, fmtISO, fmt, diffDays, eachDay } from '../../scheduling/dates';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { depId, relTypeOf } from '../../scheduling/dependencies';
import { getTaskDateRange, getGroupScheduleSummaries, getStatus } from '../../scheduling/metrics';
import { projectColorVar, personColorVar, dataInk } from '../../lib/colors';
import { Avatar, AvatarStack, StatusPill, StatusIcon } from '../../components/ui';
import { ColumnHeading } from '../../components/ColumnHeading.jsx';
import { Tooltip, InfoButton, ColumnFilter } from '../../components/ui-extras';
import { useTasks, useProjects, usePeople, usePortfolioSchedule, useTaskActions } from '../../state/hooks';
import { taskProgressValue, taskSortValue, compareAssigneesBySicil } from '../tasks/taskDisplayValues.js';
import { isFilterActive } from '../tasks/taskColumns.js';
import { TASK_TABLE_FACET_KEYS, taskTableFacetValues, taskTableMatches } from '../tasks/taskTableFacets.js';
import { GanttOutlineControls } from './GanttOutlineControls.jsx';
import { usePersonLookup } from '../../components/PeopleDirectoryContext.jsx';
import { ganttAssigneeGroup } from './ganttAssignees.js';
import { GANTT_CPM_DATE_KEYS, GANTT_NUMERIC_KEYS, createGanttColumnFilters, ganttColumnValue, ganttMatchesDerivedFilters } from './ganttColumnFilters.js';

/* ── Gantt ──────────────────────────────────────────────── */
const GANTT_DEFAULT_COLS = {
  start: true,
  end: true,
  hedef: false,
  duration: false,
  earlyStart: false,
  earlyFinish: false,
  lateStart: false,
  lateFinish: false,
  totalFloat: false,
  freeFloat: false,
  progress: false,
  status: false,
  sorumlu: false,
  priority: false
};
const GANTT_COL_DEFS = [
  { key: 'start', label: 'Başlangıç', width: 78, align: 'right', render: (t) => fmtMaybe(t.plannedStart, 'dd MMM') },
  { key: 'end', label: 'Bitiş', width: 78, align: 'right', render: (t, today_) => {
      const overdue = t.status !== 'done' && t.targetFinish && diffDays(t.targetFinish, today_) < 0;
      return <span style={{ color: overdue ? 'var(--status-overdue)' : 'inherit', fontWeight: overdue ? 600 : 500 }}>{fmtMaybe(t.plannedFinish, 'dd MMM')}</span>;
  } },
  { key: 'hedef', label: 'Termin', width: 78, align: 'right', render: (t) => t.targetFinish ? fmt(t.targetFinish, 'dd MMM') : '—' },
  { key: 'duration', label: 'Süre', width: 56, align: 'right', render: (t) => {
      const d = ganttColumnValue(t, 'duration');
      return d == null ? <span className="muted">—</span> : <span className="tabular">{d}g</span>;
  } },
  { key: 'earlyStart', label: 'Erken Başlangıç', width: 96, align: 'right', render: (t, today_, schedule) => schedule ? fmt(schedule.earlyStart, 'dd MMM') : <span className="muted">—</span> },
  { key: 'earlyFinish', label: 'Erken Bitiş', width: 86, align: 'right', render: (t, today_, schedule) => schedule ? fmt(schedule.earlyFinish, 'dd MMM') : <span className="muted">—</span> },
  { key: 'lateStart', label: 'Geç Başlangıç', width: 92, align: 'right', render: (t, today_, schedule) => schedule ? fmt(schedule.lateStart, 'dd MMM') : <span className="muted">—</span> },
  { key: 'lateFinish', label: 'Geç Bitiş', width: 82, align: 'right', render: (t, today_, schedule) => schedule ? fmt(schedule.lateFinish, 'dd MMM') : <span className="muted">—</span> },
  { key: 'totalFloat', label: 'Toplam Bolluk', width: 88, align: 'right', render: (t, today_, schedule) => {
      if (!schedule) return <span className="muted">—</span>;
      const critical = schedule.totalFloatDays <= 0;
      return <span className="tabular" style={{ color: critical ? 'var(--status-overdue)' : 'inherit', fontWeight: critical ? 700 : 500 }}>{schedule.totalFloatDays}g</span>;
  } },
  { key: 'freeFloat', label: 'Serbest Bolluk', width: 88, align: 'right', render: (t, today_, schedule) => schedule ? <span className="tabular">{schedule.freeFloatDays}g</span> : <span className="muted">—</span> },
  { key: 'progress', label: '%', width: 56, align: 'right', render: (t) => {
      const p = taskProgressValue(t);
      return <span className="tabular">{p}%</span>;
  } },
  { key: 'status', label: 'Durum', width: 110, align: 'left', render: (t) => <StatusPill task={t} size={10.5} /> },
  { key: 'sorumlu', label: 'Sorumlu', width: 80, align: 'right', render: (t) => <AvatarStack names={t.sorumlu} personIds={t.assigneeIds} people={t.assigneeAvatarIdentities} max={2} size="sm" /> },
  { key: 'priority', label: 'Öncelik', width: 76, align: 'left', render: (t) => {
      const p = resolvePriority(t.priority);
      return <span style={{ fontSize: 11, fontWeight: 600, color: dataInk(p.color) }}>{p.label}</span>;
  } }
];

const CPM_WARNING_LABELS = {
  CROSS_PROJECT_DEPENDENCY: 'Projeler arası bağımlılık bu CPM görünümünde desteklenmiyor.',
  DEPENDENCY_CYCLE: 'Bağımlılık döngüsü algılandı.',
  MISSING_PREDECESSOR: 'Eksik bir öncül görev referansı var.',
  SELF_DEPENDENCY: 'Bir görev kendisine bağımlı olamaz.',
  MISSING_TASK_DATE: 'CPM için gerekli görev tarihi eksik.',
  INVALID_TASK_DATE: 'Geçersiz bir görev tarihi var.',
  INVALID_TASK_DATES: 'Görev başlangıç ve bitiş tarihleri geçersiz.',
  MISSING_PROJECT_START: 'Proje başlangıcı belirlenemedi.',
  INVALID_PROJECT_START: 'Proje başlangıcı geçersiz.',
  UNKNOWN_PROJECT: 'Görevin geçerli bir proje ilişkisi yok.'
};

function warningText(warning, projectById) {
  const project = warning.projectId ? projectById.get(warning.projectId) : null;
  const scope = project?.name || (warning.taskId ? `Görev ${warning.taskId}` : 'Zamanlama');
  return `${scope}: ${CPM_WARNING_LABELS[warning.code] || warning.message} [${warning.code}]`;
}

function hasPlannedRange(task) {
  return Boolean(task?.plannedStart && task?.plannedFinish);
}

function fmtMaybe(value, pattern) {
  return value ? fmt(value, pattern) : <span className="muted">—</span>;
}

const GANTT_SCOPES = [['all', 'Tümü'], ['open', 'Açık'], ['critical', 'Kritik']];

function CpmTooltipRows({ schedule }) {
  if (!schedule) return null;
  return (
    <>
      <div className="rt-sep" />
      <div className="rt-row"><span className="rt-label">Erken Başlangıç</span><span className="rt-val">{fmt(schedule.earlyStart, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Erken Bitiş</span><span className="rt-val">{fmt(schedule.earlyFinish, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Geç Başlangıç</span><span className="rt-val">{fmt(schedule.lateStart, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Geç Bitiş</span><span className="rt-val">{fmt(schedule.lateFinish, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Toplam Bolluk</span><span className="rt-val" style={schedule.totalFloatDays <= 0 ? { color: 'var(--status-overdue-ink)', fontWeight: 700 } : null}>{schedule.totalFloatDays}g</span></div>
      <div className="rt-row"><span className="rt-label">Serbest Bolluk</span><span className="rt-val">{schedule.freeFloatDays}g</span></div>
      <div className="rt-row"><span className="rt-label">CPM Durumu</span><span className="rt-val" style={schedule.isCritical ? { color: 'var(--status-overdue-ink)', fontWeight: 700 } : null}>{schedule.isCritical ? 'Kritik' : 'Kritik değil'}</span></div>
    </>
  );
}

/**
 * Görevleri Gantt zaman çizelgesinde proje veya sorumlu gruplarıyla gösterir.
 * Sorumlu sıralamasında sayısal Sicil karşılaştırmasını kullanır.
 *
 * @param {boolean} [props.compact] görev penceresi yandayken yalnızca görev adı
 *   ve süzgeci etkin sütunlar kalır; kişinin sütun seçimi değişmez.
 */
export function GanttView({ compact = false }) {
  const tasks = useTasks();
  const projects = useProjects();
  const people = usePeople();
  const schedule = usePortfolioSchedule();
  const criticalDependencySets = useMemo2(() => new Map(
    Object.entries(schedule.projects).map(([id, project]) => [id, new Set(project.criticalDependencyKeys || [])])
  ), [schedule.projects]);
  const { openTask: onOpenTask } = useTaskActions();
  const todayKey = useTodayKey();
  const today_ = useMemo2(() => parseDate(todayKey), [todayKey]);
  const [groupBy, setGroupBy] = useState2('proje');
  const [scope, setScope] = useState2('all'); // all | open | critical
  const [zoom, setZoom] = useState2(DEFAULT_GANTT_ZOOM); // Gün başına piksel.
  const [hotTaskId, setHotTaskId] = useState2(null);
  const [cols, setCols] = useState2(GANTT_DEFAULT_COLS);
  const [colsOpen, setColsOpen] = useState2(false);
  const [globalSearch, setGlobalSearch] = useState2('');
  const [collapsed, setCollapsed] = useState2(() => new Set()); // Daraltılmış grupların adları.
  const [colFilters, setColFilters] = useState2(createGanttColumnFilters);
  const [sort, setSort] = useState2({ key: null, dir: 'asc' });

  const projectById = useMemo2(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const projectByName = useMemo2(() => new Map(projects.map((project) => [project.name, project])), [projects]);

  // Açık/kritik seçimi sütun süzgeçlerinden ÖNCE uygulanır: sütun seçenekleri de
  // bu daraltılmış kümeden türetilir.
  const scopedTasks = useMemo2(() => {
    if (scope === 'open') return tasks.filter((task) => task.status !== 'done');
    if (scope === 'critical') return tasks.filter((task) => schedule.tasks[task.id]?.isCritical);
    return tasks;
  }, [tasks, scope, schedule]);

  const derivedScopedTasks = useMemo2(
    () => scopedTasks.filter((task) => ganttMatchesDerivedFilters(task, colFilters, schedule.tasks[task.id], today_)),
    [scopedTasks, colFilters, schedule.tasks, today_]
  );

  // Arama ve sütun süzgeçleri Görevler tablosuyla AYNI yüklemi kullanır
  // (bkz. features/tasks/taskTableFacets.js): iki ekranda iki ayrı kopya,
  // birinde düzeltilen bir kuralı ötekinde bırakıyordu.
  const filteredTasks = useMemo2(
    () => derivedScopedTasks.filter((task) => taskTableMatches(task, { search: globalSearch, filters: colFilters }, null, today_)),
    [derivedScopedTasks, globalSearch, colFilters, today_]
  );

  // Sütun seçenekleri ÇAPRAZ süzülür: bir sütuna süzgeç uygulandığında öteki
  // sütunlarda yalnızca hâlâ görünen değerler listelenir.
  const facets = useMemo2(() => Object.fromEntries(TASK_TABLE_FACET_KEYS.map((key) => [
    key,
    taskTableFacetValues(derivedScopedTasks, { search: globalSearch, filters: colFilters }, key, today_)
  ])), [derivedScopedTasks, globalSearch, colFilters, today_]);

  const hasFilters = !!(scope !== 'all' || globalSearch || colFilters.task || colFilters.proje.length || colFilters.sorumlu.length || colFilters.priority.length || colFilters.status.length || colFilters.progress || colFilters.plannedStart || colFilters.plannedFinish || colFilters.targetFinish
    || [...GANTT_CPM_DATE_KEYS, ...GANTT_NUMERIC_KEYS].some((key) => colFilters[key]));
  const clearAllFilters = () => {
    setScope('all');
    setGlobalSearch('');
    setColFilters(createGanttColumnFilters());
  };

  // Sütun başına süzgeçlerin ayarlayıcıları.
  const setCF = (k, v) => setColFilters(f => ({ ...f, [k]: v }));
  const sortFor = (key) => (dir) => setSort({ key, dir });
  const sortDirFor = (key) => sort.key === key ? sort.dir : null;

  // Görünür sütunlar.
  const visibleCols = useMemo2(
    () => GANTT_COL_DEFS.filter((c) => cols[c.key] && (!compact || isFilterActive(colFilters[c.key]))),
    [cols, colFilters, compact]
  );
  const totalLeftW = useMemo2(() => 220 + visibleCols.reduce((s, c) => s + c.width + 6, 0) + (compact ? 0 : 40), [compact, visibleCols]);
  // Sol satırların ızgara şablonu.
  const gridTemplate = useMemo2(() => {
    return `minmax(180px, 1fr) ${visibleCols.map(c => `${c.width}px`).join(' ')}${compact ? '' : ' 28px'}`;
  }, [visibleCols, compact]);

  // CSS değişkenleri atanır.
  const wrapStyle = {
    '--gantt-left-w': `${totalLeftW}px`,
    '--gantt-left-cols': gridTemplate
  };

  // Kararlı görev aralığı hesabı çizelgeleme katmanındadır; kayıtlı tarihler görünür çubuk tarihi kalır.
  const range = useMemo2(() => getTaskDateRange(tasks, { paddingDays: 3, fallbackStart: today_ }), [tasks, today_]);
  const days = useMemo2(() => eachDay(range.start, range.end), [range]);
  const totalWidth = days.length * zoom;

  const personLookup = usePersonLookup();
  const assigneeByTask = useMemo2(() => new Map(filteredTasks.map((task) =>
    [task.id, ganttAssigneeGroup(task, personLookup)])), [filteredTasks, personLookup]);
  const assigneeGroups = useMemo2(() => new Map([...assigneeByTask.values()].map((group) =>
    [group.key, group])), [assigneeByTask]);

  // Sorumlu grupları aynı adlı kişileri Sicil üzerinden ayırır.
  const groups = useMemo2(() => {
    const map = Object.create(null);
    filteredTasks.forEach(t => {
      const key = groupBy === 'proje' ? t.proje : assigneeByTask.get(t.id).key;
      map[key] = map[key] || [];
      map[key].push(t);
    });
    Object.values(map).forEach(arr => {
      // Varsa sütun sırası uygulanır; yoksa başlangıçla sıralanır.
      arr.sort((a, b) => {
        if (sort.key) {
          if (sort.key === 'sorumlu') return compareAssigneesBySicil(assigneeByTask.get(a.id), assigneeByTask.get(b.id), sort.dir);
          let va = taskSortValue(a, sort.key), vb = taskSortValue(b, sort.key);
          if (GANTT_CPM_DATE_KEYS.includes(sort.key) || GANTT_NUMERIC_KEYS.includes(sort.key)) {
            va = ganttColumnValue(a, sort.key, schedule.tasks[a.id]);
            vb = ganttColumnValue(b, sort.key, schedule.tasks[b.id]);
            if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
          }
          if (sort.key === 'priority') { va = resolvePriority(a.priority).order; vb = resolvePriority(b.priority).order; }
          if (va == null) va = '';
          if (vb == null) vb = '';
          if (va < vb) return sort.dir === 'asc' ? -1 : 1;
          if (va > vb) return sort.dir === 'asc' ? 1 : -1;
          return 0;
        }
        return parseDate(a.plannedStart) - parseDate(b.plannedStart);
      });
    });
    return Object.entries(map).sort((a, b) => groupBy === 'proje'
      ? a[0].localeCompare(b[0], 'tr')
      : compareAssigneesBySicil(assigneeGroups.get(a[0]), assigneeGroups.get(b[0]),
          sort.key === 'sorumlu' ? sort.dir : 'asc')
        || a[0].localeCompare(b[0], 'tr'));
  }, [filteredTasks, groupBy, sort, assigneeByTask, assigneeGroups, schedule.tasks]);

  const xForDate = (d) => diffDays(d, range.start) * zoom;

  // Çubuk geometrisi SINIRLANMIŞ eksene kırpılır.
  //
  // Aralık üst sınıra dayandığında (bkz. MAX_GANTT_RANGE_DAYS) gün başlığı
  // kırpılmış aralığı çizer, ama çubuklar HAM görev tarihlerinden ölçülüyordu:
  // aralık dışına taşan bir görev kaydırılabilir içeriği gün başlığının
  // ötesine büyütüyor, çubuk etiketsiz bir alanda kalıyordu. Denetimler
  // "görünüm kısaltıldı" derken çubukların taşması tutarsız bir görünüm
  // bırakıyordu. Aynı uyuşmazlık grup özet çubukları için de geçerliydi.
  const axisWidth = days.length * zoom;
  const clampBar = (startValue, finishValue) => {
    const rawX = xForDate(parseDate(startValue));
    const rawEnd = rawX + (diffDays(finishValue, startValue) + 1) * zoom;
    const x = Math.max(0, Math.min(rawX, axisWidth));
    const end = Math.max(x, Math.min(rawEnd, axisWidth));
    return { x, w: end - x, clipped: rawX < 0 || rawEnd > axisWidth };
  };

  // Çizelge toplamları saftır ve bağımsız sınanabilir.
  const groupSummaries = useMemo2(() => getGroupScheduleSummaries(groups), [groups]);

  // Satır listesi MEMOLANIR. Her çizimde yeniden kurulduğunda kimliği de
  // değişiyor; `rowTops` ve `depArrows` bu diziyi bağımlılık listesinde
  // taşıdığı için ikisi de her çizimde baştan hesaplanıyordu. `depArrows`
  // bütün satırları ve bağımlılıkları dolaşıp ok dizinini kurar; işaretçiyi
  // gezdirmek `hotTaskId` durumunu değiştirdiği için bu tam hesap fare
  // hareketiyle tekrar tekrar çalışıyordu.
  const rows = useMemo2(() => {
    const list = [];
    groups.forEach(([groupName, items]) => {
      const isCollapsed = collapsed.has(groupName);
      const project = groupBy === 'proje' ? projectByName.get(groupName) : null;
      list.push({
        type: 'group',
        key: groupName,
        name: groupBy === 'proje' ? groupName : assigneeGroups.get(groupName).name,
        assignee: groupBy === 'proje' ? null : assigneeGroups.get(groupName),
        summary: groupSummaries[groupName],
        projectSchedule: project ? schedule.projects[project.id] || null : null,
        collapsed: isCollapsed,
        itemCount: items.length
      });
      if (!isCollapsed) items.forEach(t => list.push({ type: 'task', task: t, groupName }));
    });
    return list;
  }, [groups, collapsed, groupBy, projectByName, schedule, groupSummaries, assigneeGroups]);

  const expandAllGroups = () => setCollapsed(new Set());
  // Daraltma listesi görünen grupların kararlı anahtarlarını tutar.
  const collapseAllGroups = () => setCollapsed(new Set(groups.map(([name]) => name)));

  const toggleCollapse = (name) => {
    setCollapsed(s => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name); else n.add(name);
      return n;
    });
  };

  const ROW_H = 38;
  const GROUP_H = 32;
  const HEAD_H = 56;

  // Her satırın dikey konumu hesaplanır; grup başlığı daha küçüktür.
  const rowTops = useMemo2(() => {
    const tops = [];
    let y = 0;
    rows.forEach(r => {
      tops.push(y);
      y += r.type === 'group' ? GROUP_H : ROW_H;
    });
    return { tops, total: y };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // Bugünün yatay konumu gün sütununun merkezidir.
  const todayX = xForDate(today_) + zoom / 2;
  const barAt = (index) => {
    const task = rows[index]?.task;
    if (!task || !hasPlannedRange(task)) return null;
    const { x, w } = clampBar(task.plannedStart, task.plannedFinish);
    return [x, x + w];
  };

  const { leftRef, rightRef, goToday, view, arrowLayer, rows: [firstRow, lastRow], days: visibleDays, before, after } = useGanttPanes({
    rowTops,
    dayCount: days.length,
    zoom,
    start: range.start,
    todayX,
    barAt,
    resetKey: `${scope}|${groupBy}`
  });
  const edgeBars = useMemo2(() => ganttEdgeBars(rows, [firstRow, lastRow], rowTops.tops, barAt),
    // `barAt` her çizimde yeniden kurulur; okuduğu değerler aşağıdadır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, firstRow, lastRow, rowTops, range, zoom]);

  // Bağımlılık okları FS SS FF ve SF için uygun yolu izler.
  const depArrows = useMemo2(() => {
    const arrows = [];
    const taskRowIdx = {};
    rows.forEach((r, i) => { if (r.type === 'task') taskRowIdx[r.task.id] = i; });

    rows.forEach((r, i) => {
      if (r.type !== 'task' || !r.task.deps) return;
      r.task.deps.forEach(dep => {
        const dId = depId(dep);
        const type = relTypeOf(dep);
        const j = taskRowIdx[dId];
        if (j === undefined) return;
        const depTask = rows[j].task;
        if (!hasPlannedRange(depTask) || !hasPlannedRange(r.task)) return;

        const fromY = rowTops.tops[j] + 19;
        const toY = rowTops.tops[i] + 19;

        const predStart = xForDate(parseDate(depTask.plannedStart));
        const predEnd = xForDate(parseDate(depTask.plannedFinish)) + zoom;
        const succStart = xForDate(parseDate(r.task.plannedStart));
        const succEnd = xForDate(parseDate(r.task.plannedFinish)) + zoom;

        let fromX, toX, fromSide, toSide;
        if (type === 'FS') { fromX = predEnd; toX = succStart; fromSide = 'R'; toSide = 'L'; }
        else if (type === 'SS') { fromX = predStart; toX = succStart; fromSide = 'L'; toSide = 'L'; }
        else if (type === 'FF') { fromX = predEnd; toX = succEnd; fromSide = 'R'; toSide = 'R'; }
        else { fromX = predStart; toX = succEnd; fromSide = 'L'; toSide = 'R'; }

        const critical = Boolean(criticalDependencySets.get(String(r.task.projectId))?.has(`${dId}::${r.task.id}`));
        arrows.push({
          id: `${dId}-${r.task.id}-${type}`,
          type, fromX, fromY, toX, toY, fromSide, toSide,
          fromTaskId: dId, toTaskId: r.task.id,
          critical
        });
      });
    });
    return arrows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, range, zoom, rowTops, criticalDependencySets]);

  function buildArrowPath(a) {
    const { fromX, fromY, toX, toY, fromSide, toSide } = a;
    const STUB = 10;
    if (fromSide === 'R' && toSide === 'L') {
      if (toX <= fromX) {
        const midY = fromY + (toY - fromY) / 2;
        return `M ${fromX} ${fromY} h ${STUB} V ${midY} H ${toX - STUB} V ${toY} H ${toX}`;
      }
      return `M ${fromX} ${fromY} h ${STUB} V ${toY} H ${toX}`;
    }
    if (fromSide === 'L' && toSide === 'L') {
      const leftX = Math.min(fromX, toX) - STUB;
      return `M ${fromX} ${fromY} H ${leftX} V ${toY} H ${toX}`;
    }
    if (fromSide === 'R' && toSide === 'R') {
      const rightX = Math.max(fromX, toX) + STUB;
      return `M ${fromX} ${fromY} H ${rightX} V ${toY} H ${toX}`;
    }
    const midY = fromY + (toY - fromY) / 2;
    return `M ${fromX} ${fromY} H ${fromX - STUB} V ${midY} H ${toX + STUB} V ${toY} H ${toX}`;
  }

  const toggleCol = (k) => setCols(c => ({ ...c, [k]: !c[k] }));

  return (
    <div className="col" style={{ gap: 12 }}>
      {/** Genel arama içeren başlık denetimleri (ortak süzgeç şeridi). */}
      <div className="row gantt-toolbar" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="topbar-search" style={{ flex: 1, minWidth: 240, maxWidth: 380 }}>
          <Icons.Search size={14} />
          <input
            placeholder="Tüm Gantt'ta ara: görev, proje, sorumlu, etiket..."
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
          />
          {globalSearch && <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setGlobalSearch('')}><Icons.Close size={12} /></button>}
        </div>
        <div className="seg">
          <button className={groupBy === 'proje' ? 'active' : ''} onClick={() => setGroupBy('proje')}>Projeye göre</button>
          <button className={groupBy === 'sorumlu' ? 'active' : ''} onClick={() => setGroupBy('sorumlu')}>Sorumluya göre</button>
        </div>
        <div className="seg">
          {GANTT_SCOPES.map(([id, label]) => (
            <button key={id} type="button" className={scope === id ? 'active' : ''} aria-pressed={scope === id} onClick={() => setScope(id)}>{label}</button>
          ))}
        </div>
        <span className="muted tabular" style={{ fontSize: 12 }}>{filteredTasks.length} / {tasks.length} görev</span>
        {hasFilters && (
          <button className="btn ghost sm" onClick={clearAllFilters}>
            <Icons.Close size={12} /> Filtreleri temizle
          </button>
        )}
        <div className="row gantt-toolbar-right" style={{ marginLeft: 'auto', gap: 6 }}>
          {/* Grup satırları tek tıkla topluca açılıp kapanır. */}
          <GanttOutlineControls onExpandAll={expandAllGroups} onCollapseAll={collapseAllGroups} />
          <GanttZoom zoom={zoom} onZoom={setZoom} onToday={goToday} />
          <InfoButton title="Gantt görünümü" icon={<Icons.Gantt size={12} />} corner accent="var(--c-purple)">
            <p>Görev çubukları kayıtlı başlangıç ve bitiş tarihlerine göre konumlanır. CPM sonuçları kritik görevleri ve ilişkileri vurgular; hesaplanan tarihler ayrı sütun ve bilgi alanlarında gösterilir.</p>
            <div className="rt-sep" />
            <p><strong>Çubuk tipleri:</strong></p>
            <div className="rt-row"><span style={{ width: 16, height: 6, background: 'var(--accent)', borderRadius: 2 }} /><span>Normal görev</span></div>
            <div className="rt-row"><span style={{ width: 16, height: 6, background: 'linear-gradient(180deg, var(--text) 0%, color-mix(in oklab, var(--text) 80%, black) 100%)', borderRadius: 1 }} /><span>Özet (rollup)</span></div>
            <div className="rt-row"><span style={{ width: 12, height: 12, background: 'var(--status-overdue)', transform: 'rotate(45deg)' }} /><span>Kilometre taşı</span></div>
            <div className="rt-row"><span style={{ width: 16, height: 6, border: '2px solid var(--status-overdue)', borderRadius: 2 }} /><span>Kritik CPM görevi</span></div>
            <div className="rt-sep" />
            <div className="rt-row"><Icons.Filter size={12} className="rt-ico" /><span>Sütun başlığına tıkla: filtre & sıralama</span></div>
            <div className="rt-row"><Icons.ChevronDown size={12} className="rt-ico" /><span>Grup başlığına tıkla: daralt/genişlet</span></div>
            <div className="rt-row"><Icons.Grip size={12} className="rt-ico" /><span>Boş alana basılı tut: yatay kaydır</span></div>
            <div className="rt-row"><Icons.ChevronLeft size={12} className="rt-ico" /><span>Kenardaki tarih: ekran dışındaki çubuğa git</span></div>
            <div className="rt-row"><Icons.Link size={12} className="rt-ico" /><span>FS, SS, FF, SF ilişki tipleri</span></div>
          </InfoButton>
        </div>
      </div>

      {schedule.warnings.length > 0 && (
        <div
          style={{
            padding: '9px 12px',
            borderRadius: 8,
            border: '1px solid color-mix(in oklab, var(--status-overdue) 38%, var(--border))',
            background: 'color-mix(in oklab, var(--status-overdue) 7%, var(--bg-elev))',
            fontSize: 11.5
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>CPM zamanlama uyarıları</div>
          {schedule.warnings.slice(0, 3).map((warning, index) => (
            <div key={`${warning.projectId || warning.taskId || 'schedule'}-${warning.code}-${index}`} className="muted">
              {warningText(warning, projectById)}
            </div>
          ))}
          {schedule.warnings.length > 3 && <div className="muted">+{schedule.warnings.length - 3} ek uyarı</div>}
        </div>
      )}

      {/* Gösterge açıklaması.*/}
      <div className="row" style={{ gap: 14, fontSize: 11.5, color: 'var(--text-dim)', flexWrap: 'wrap' }}>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 12, height: 10, borderRadius: 2, background: 'color-mix(in oklab, var(--text-dim) 8%, transparent)' }} /> Hafta sonu
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 12, height: 10, borderRadius: 2, background: 'repeating-linear-gradient(135deg, color-mix(in oklab, var(--status-overdue) 25%, transparent) 0 3px, transparent 3px 6px)' }} /> Resmi tatil
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 1, height: 12, background: 'var(--line-today)' }} /> Bugün
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 1, height: 12, background: 'var(--line-due)' }} /> Termin
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 10, height: 6, background: 'linear-gradient(180deg, var(--text) 0%, color-mix(in oklab, var(--text) 80%, black) 100%)', borderRadius: 1 }} /> Özet (rollup)
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 10, height: 10, background: 'var(--status-overdue)', transform: 'rotate(45deg)' }} /> Kilometre taşı
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 12, height: 7, border: '2px solid var(--status-overdue)', borderRadius: 2 }} /> Kritik görev
        </span>
        <span className="row" style={{ gap: 6 }}>
          <span style={{ width: 16, height: 2, background: 'var(--status-overdue)' }} /> Kritik ilişki
        </span>
        <span className="row" style={{ gap: 6 }}>
          <Icons.Link size={11} /> FS / SS / FF / SF
        </span>
      </div>

      <div className="gantt-wrap" style={wrapStyle}>
        {/* Sol bölüm.*/}
        <div className="gantt-left" ref={leftRef}>
          <div className="gantt-left-head">
            <div className="row" style={{ gap: 6 }}>
              <GanttColHead
                label="Görev"
                filter={colFilters.task}
                onFilter={(v) => setCF('task', v)}
                onSort={sortFor('task')}
                sortKey={sortDirFor('task')}
                filterType="text"
              />
              <span style={{ flex: 1 }} />
            </div>
            {visibleCols.map(c => {
              // Sütun başına süzgeç türü belirlenir.
              let filterType = null;
              let filterOptions = null;
              let filterValue = null;
              let onFilter = null;
              let onSort = sortFor(c.key === 'start' ? 'plannedStart' : c.key === 'end' ? 'plannedFinish' : c.key === 'hedef' ? 'targetFinish' : c.key);
              let sortKey = sortDirFor(c.key === 'start' ? 'plannedStart' : c.key === 'end' ? 'plannedFinish' : c.key === 'hedef' ? 'targetFinish' : c.key);
              let numMin = null, numMax = null, numUnit = '';
              if (c.key === 'start') { filterType = 'date'; filterValue = colFilters.plannedStart; onFilter = (v) => setCF('plannedStart', v); }
              else if (c.key === 'end') { filterType = 'date'; filterValue = colFilters.plannedFinish; onFilter = (v) => setCF('plannedFinish', v); }
              else if (c.key === 'hedef') { filterType = 'date'; filterValue = colFilters.targetFinish; onFilter = (v) => setCF('targetFinish', v); }
              else if (GANTT_CPM_DATE_KEYS.includes(c.key)) { filterType = 'date'; filterValue = colFilters[c.key]; onFilter = (v) => setCF(c.key, v); }
              else if (GANTT_NUMERIC_KEYS.includes(c.key)) { filterType = 'number'; filterValue = colFilters[c.key]; onFilter = (v) => setCF(c.key, v); numUnit = 'g'; }
              else if (c.key === 'progress') { filterType = 'number'; filterValue = colFilters.progress; onFilter = (v) => setCF('progress', v); numMin = 0; numMax = 100; numUnit = '%'; }
              else if (c.key === 'status') {
                filterType = 'multi';
                filterValue = colFilters.status;
                onFilter = (v) => setCF('status', v);
                filterOptions = [
                  { value: 'todo', label: 'Yapılacak', icon: <StatusIcon id="todo" size={11} /> },
                  { value: 'in_progress', label: 'Devam ediyor', icon: <StatusIcon id="in_progress" size={11} /> },
                  { value: 'done', label: 'Tamamlandı', icon: <StatusIcon id="done" size={11} /> },
                  { value: 'overdue', label: 'Geciken', icon: <StatusIcon id="overdue" size={11} /> }
                ].filter((option) => facets.status.has(option.value) || colFilters.status.includes(option.value));
              }
              else if (c.key === 'sorumlu') {
                filterType = 'multi';
                filterValue = colFilters.sorumlu;
                onFilter = (v) => setCF('sorumlu', v);
                // Canlı arama sicil, unvan ve birim üzerinde de çalışır. Süzgeç
                // değeri KARARLI Sicil kimliğidir: ada göre süzülseydi aynı adlı
                // iki çalışan tek seçenekte birleşir ve biri seçildiğinde diğerinin
                // görevleri de listelenirdi.
                filterOptions = people
                  .filter((p) => facets.sorumlu.has(String(p.id)) || colFilters.sorumlu.includes(String(p.id)))
                  .slice()
                  .sort(compareAssigneesBySicil)
                  .map(p => ({
                    value: String(p.id),
                    label: p.employeeNo ? `${p.employeeNo} · ${p.name}` : p.name,
                    keywords: [p.name, p.employeeNo, p.username, p.role, p.team, p.organization?.department, p.organization?.unit],
                    icon: <Avatar name={p.name} person={p} size="sm" />
                  }));
              }
              else if (c.key === 'priority') {
                filterType = 'multi';
                filterValue = colFilters.priority;
                onFilter = (v) => setCF('priority', v);
                filterOptions = Object.values(PRIORITIES)
                  .filter((p) => facets.priority.has(p.id) || colFilters.priority.includes(p.id))
                  .map(p => ({ value: p.id, label: p.label, icon: <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color }} /> }));
              }
              return (
                <div key={c.key} style={{ textAlign: c.align === 'right' ? 'right' : 'left' }}>
                  <GanttColHead
                    label={c.label}
                    filter={filterValue}
                    onFilter={onFilter}
                    onSort={onSort}
                    sortKey={sortKey}
                    filterType={filterType}
                    filterOptions={filterOptions}
                    preserveOptionOrder={c.key === 'sorumlu'}
                    numericMin={numMin}
                    numericMax={numMax}
                    numericUnit={numUnit}
                    align={c.align}
                  />
                </div>
              );
            })}
            {!compact && <div style={{ position: 'relative' }}>
              <button className="cols-btn" onClick={(e) => { e.stopPropagation(); setColsOpen(o => !o); }} title="Sütunları yönet">
                <Icons.Columns size={13} />
              </button>
              {colsOpen && (
                <ColsPopover cols={cols} onToggle={toggleCol} onClose={() => setColsOpen(false)} />
              )}
            </div>}
          </div>
          <div style={{ height: before }} />
          {rows.slice(firstRow, lastRow).map((r, offset) => {
            const i = firstRow + offset;
            if (r.type === 'group') {
              const s = r.summary;
              const projectSchedule = r.projectSchedule;
              return (
                <div
                  key={`g-${r.name}-${i}`}
                  className={`gantt-group-header${r.collapsed ? ' collapsed' : ''}`}
                  onClick={() => toggleCollapse(r.key)}
                  style={{ cursor: 'pointer' }}
                  title={r.collapsed ? 'Genişlet' : 'Daralt'}
                >
                  <Icons.ChevronDown size={11} className="gh-chevron" style={{ transform: r.collapsed ? 'rotate(-90deg)' : 'none', transition: 'transform 0.18s', flexShrink: 0 }} />
                  {r.assignee && r.assignee.key !== 'unassigned:'
                    ? <Avatar name={r.assignee.name} person={r.assignee.person} lookupPerson={false} size="sm" />
                    : <span style={{ width: 8, height: 8, borderRadius: 2, background: groupBy === 'proje' ? projectColorVar(r.name) : personColorVar(r.name) }} />}
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                  {s && !compact && (
                    <span className="muted tabular" style={{ fontSize: 10, fontWeight: 600 }}>
                      {s.done}/{s.items} · {s.progress}%
                      {projectSchedule?.status === 'valid' && ` · ${projectSchedule.criticalTaskIds.length} kritik · CPM ${fmt(projectSchedule.projectFinish, 'dd MMM')}`}
                      {projectSchedule?.status === 'invalid' && ' · CPM uyarısı'}
                    </span>
                  )}
                </div>
              );
            }
            const t = r.task;
            const taskSchedule = schedule.tasks[t.id];
            const isCritical = !!taskSchedule?.isCritical;
            return (
              <div
                key={t.id}
                className={`gantt-task-row${hotTaskId === t.id ? ' hot' : ''}`}
                onClick={() => onOpenTask(t)}
                onMouseEnter={() => setHotTaskId(t.id)}
                onMouseLeave={() => setHotTaskId(null)}
                style={{ cursor: 'pointer' }}
              >
                <div className="tr-name">
                  {t.milestone
                    ? <Icons.Diamond size={11} style={{ color: isCritical ? 'var(--status-overdue)' : projectColorVar(t.proje), flexShrink: 0 }} />
                    : <span style={{ width: 3, height: 18, borderRadius: 2, background: projectColorVar(t.proje), flexShrink: 0 }} />
                  }
                  <span>{t.task}</span>
                  {isCritical && <span title="Kritik CPM görevi" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--status-overdue)', flexShrink: 0 }} />}
                </div>
                {visibleCols.map(c => (
                  <div key={c.key} className="tr-date" style={{ textAlign: c.align === 'right' ? 'right' : 'left' }}>
                    {c.render(t, today_, taskSchedule)}
                  </div>
                ))}
                <div />
              </div>
            );
          })}
          <div style={{ height: after }} />
        </div>

        {/* Sağ çizim alanı.*/}
        <div className="gantt-right" ref={rightRef} role="region" aria-label="Zaman çizelgesi" tabIndex={0}>
          <div className="gantt-right-inner" style={{ width: totalWidth, position: 'relative', height: HEAD_H + rowTops.total }}>
            <GanttDays days={days} range={visibleDays} zoom={zoom} today={today_} />

            {/* Satır arka planı çubuk özet ve kilometre taşı.*/}
            {rows.slice(firstRow, lastRow).map((r, offset) => {
              const i = firstRow + offset;
              const top = HEAD_H + rowTops.tops[i];
              if (r.type === 'group') {
                const s = r.summary;
                const projectSchedule = r.projectSchedule;
                return (
                  <React.Fragment key={`gr-${i}`}>
                    <div
                      style={{
                        position: 'absolute',
                        top, left: 0, right: 0,
                        width: '100%', height: GROUP_H, boxSizing: 'border-box',
                        background: 'color-mix(in oklab, var(--text) 4%, var(--bg-elev))',
                        borderBottom: '1px solid var(--border-strong)'
                      }}
                    />
                    {s && (
                      <Tooltip
                        title={`${r.name} · Özet`}
                        icon={r.assignee && r.assignee.key !== 'unassigned:'
                          ? <Avatar name={r.assignee.name} person={r.assignee.person} lookupPerson={false} size="sm" />
                          : <Icons.Layers size={12} />}
                        content={
                          <>
                            <div className="rt-row"><span className="rt-label">Başlangıç</span><span className="rt-val">{fmt(fmtISO(s.start), 'dd MMM yyyy')}</span></div>
                            <div className="rt-row"><span className="rt-label">Bitiş</span><span className="rt-val">{fmt(fmtISO(s.end), 'dd MMM yyyy')}</span></div>
                            <div className="rt-row"><span className="rt-label">Süre</span><span className="rt-val">{diffDays(s.end, s.start) + 1} gün</span></div>
                            <div className="rt-sep" />
                            <div className="rt-row"><span className="rt-label">Görev</span><span className="rt-val">{s.items}</span></div>
                            <div className="rt-row"><span className="rt-label">Tamamlanan</span><span className="rt-val" style={{ color: 'var(--status-done-ink)' }}>{s.done}</span></div>
                            <div className="rt-row"><span className="rt-label">İlerleme</span><span className="rt-val">{s.progress}%</span></div>
                            {projectSchedule?.status === 'valid' && (
                              <>
                                <div className="rt-sep" />
                                <div className="rt-row"><span className="rt-label">CPM Bitiş</span><span className="rt-val">{fmt(projectSchedule.projectFinish, 'dd MMM yyyy')}</span></div>
                                <div className="rt-row"><span className="rt-label">Kritik Görev</span><span className="rt-val" style={{ color: 'var(--status-overdue-ink)', fontWeight: 700 }}>{projectSchedule.criticalTaskIds.length}</span></div>
                              </>
                            )}
                            {projectSchedule?.status === 'invalid' && (
                              <>
                                <div className="rt-sep" />
                                <div className="rt-row"><span className="rt-label">CPM</span><span className="rt-val" style={{ color: 'var(--status-overdue-ink)' }}>{projectSchedule.error.code}</span></div>
                              </>
                            )}
                          </>
                        }
                      >
                        <div
                          className="gantt-summary-bar"
                          style={{
                            top: top + 9,
                            left: clampBar(s.start, s.end).x,
                            width: Math.max(8, clampBar(s.start, s.end).w),
                            pointerEvents: 'auto'
                          }}
                        >
                          <div className="summary-progress" style={{ width: `${Math.min(100, s.progress)}%` }} />
                        </div>
                      </Tooltip>
                    )}
                  </React.Fragment>
                );
              }
              const t = r.task;
              const taskSchedule = schedule.tasks[t.id];
              const isCritical = !!taskSchedule?.isCritical;
              // Termin çizgisi, termin gününün sonundadır.
              const dueX = t.targetFinish ? xForDate(parseDate(t.targetFinish)) + zoom : null;
              const dueLine = dueX > 0 && dueX <= totalWidth && (
                <i className={`gantt-due${getStatus(t).id === 'overdue' ? ' is-late' : ''}`} aria-hidden="true" style={{ top: top + 3, left: dueX }} />
              );
              if (!hasPlannedRange(t)) {
                return (
                  <React.Fragment key={t.id}>
                    <div style={{ position: 'absolute', top, left: 0, right: 0, height: ROW_H, borderBottom: '1px solid var(--border)' }} />
                    {dueLine}
                  </React.Fragment>
                );
              }
              if (t.milestone) {
                const x = xForDate(parseDate(t.plannedStart)) + zoom / 2 - 8;
                const status = getStatus(t);
                return (
                  <React.Fragment key={t.id}>
                    <div style={{ position: 'absolute', top, left: 0, right: 0, height: ROW_H, borderBottom: '1px solid var(--border)' }} />
                    {dueLine}
                    <Tooltip
                      title={`${t.task} · Kilometre taşı`}
                      icon={<Icons.Diamond size={11} />}
                      content={
                        <>
                          <div className="rt-row"><span className="rt-label">Proje</span><span className="rt-val">{t.proje}</span></div>
                          <div className="rt-row"><span className="rt-label">Tarih</span><span className="rt-val">{t.targetFinish ? fmt(t.targetFinish, 'dd MMM yyyy') : '—'}</span></div>
                          <div className="rt-row"><span className="rt-label">Durum</span><span className="rt-val">{status.label}</span></div>
                          <GanttAssignees task={t} />
                          <CpmTooltipRows schedule={taskSchedule} />
                        </>
                      }
                    >
                      <div
                        className="gantt-milestone"
                        style={{ '--milestone-color': isCritical ? 'var(--status-overdue)' : projectColorVar(t.proje), top: top + 11, left: x }}
                        onClick={() => onOpenTask(t)}
                        onMouseEnter={() => setHotTaskId(t.id)}
                        onMouseLeave={() => setHotTaskId(null)}
                      />
                    </Tooltip>
                  </React.Fragment>
                );
              }
              const { x, w } = clampBar(t.plannedStart, t.plannedFinish);
              const bar = barBox(w, zoom);
              const color = projectColorVar(t.proje);
              const done = t.status === 'done';
              const pct = t.progress != null ? t.progress : (done ? 100 : 0);
              const overdue = t.status !== 'done' && t.targetFinish && diffDays(t.targetFinish, today_) < 0;
              const status = getStatus(t);
              return (
                <React.Fragment key={t.id}>
                  <div style={{ position: 'absolute', top, left: 0, right: 0, height: ROW_H, borderBottom: '1px solid var(--border)' }} />
                  {dueLine}
                  <Tooltip
                    title={t.task}
                    icon={<span style={{ width: 12, height: 8, borderRadius: 2, background: color, display: 'inline-block' }} />}
                    content={
                      <>
                        <div className="rt-row"><span className="rt-label">Proje</span><span className="rt-val">{t.proje}</span></div>
                        <div className="rt-row"><span className="rt-label">Başlangıç</span><span className="rt-val">{fmt(t.plannedStart, 'dd MMM yyyy')}</span></div>
                        <div className="rt-row"><span className="rt-label">Bitiş</span><span className="rt-val">{fmt(t.plannedFinish, 'dd MMM yyyy')}</span></div>
                        <div className="rt-row"><span className="rt-label">Termin</span><span className="rt-val" style={overdue ? { color: 'var(--status-overdue-ink)' } : null}>{t.targetFinish ? fmt(t.targetFinish, 'dd MMM yyyy') : '—'}</span></div>
                        <div className="rt-sep" />
                        <div className="rt-row"><span className="rt-label">Durum</span><span className="rt-val">{status.label}</span></div>
                        <div className="rt-row"><span className="rt-label">İlerleme</span><span className="rt-val">{pct}%</span></div>
                        <GanttAssignees task={t} />
                        <CpmTooltipRows schedule={taskSchedule} />
                      </>
                    }
                  >
                    <div
                      className={`gantt-bar${done ? ' done' : ''}`}
                      style={{
                        '--bar-color': color,
                        position: 'absolute',
                        left: x + 2,
                        width: bar.width,
                        top: top + 8,
                        boxShadow: isCritical ? '0 0 0 2px var(--status-overdue)' : undefined
                      }}
                      onClick={() => onOpenTask(t)}
                      onMouseEnter={() => setHotTaskId(t.id)}
                      onMouseLeave={() => setHotTaskId(null)}
                    >
                      {pct > 0 && pct < 100 && (
                        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(to right, color-mix(in oklab, ${color} 58%, black) ${pct}%, transparent ${pct}%)`, borderRadius: 'inherit' }} />
                      )}
                      {bar.labelled && <span style={{ position: 'relative', zIndex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.keyword}</span>}
                    </div>
                  </Tooltip>
                </React.Fragment>
              );
            })}

            {/* Bağımlılık okları.*/}
            <svg {...arrowLayer}>
              <defs>
                <marker id="arrowhead" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L6,3 z" fill="var(--text-muted)" />
                </marker>
                <marker id="arrowhead-hot" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L6,3 z" fill="var(--accent)" />
                </marker>
                <marker id="arrowhead-critical" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L6,3 z" fill="var(--status-overdue)" />
                </marker>
              </defs>
              {depArrows.filter((a) => isArrowVisible(a, view)).map((a) => {
                const hot = hotTaskId === a.fromTaskId || hotTaskId === a.toTaskId;
                const d = buildArrowPath(a);
                const midX = (a.fromX + a.toX) / 2;
                const midY = (a.fromY + a.toY) / 2;
                const markerId = hot ? 'arrowhead-hot' : a.critical ? 'arrowhead-critical' : 'arrowhead';
                return (
                  <g key={a.id} className={`dep-arrow${hot ? ' hot' : ''}`}>
                    <path
                      d={d}
                      stroke={hot ? 'var(--accent)' : a.critical ? 'var(--status-overdue)' : undefined}
                      strokeWidth={a.critical ? 1.8 : undefined}
                      strokeDasharray={hot || a.critical ? '0' : '3 3'}
                      markerEnd={`url(#${markerId})`}
                    />
                    <rect className="lbl-bg" x={midX - 11} y={midY - 7} width="22" height="13" rx="3" />
                    <text className="lbl" x={midX} y={midY + 3} textAnchor="middle" style={a.critical && !hot ? { fill: 'var(--status-overdue)', fontWeight: 700 } : undefined}>{a.type}</text>
                  </g>
                );
              })}
            </svg>

            {/* Bugün işareti.*/}
            {todayX >= 0 && todayX <= totalWidth && (
              <div className="gantt-today-marker" style={{ left: todayX, height: HEAD_H + rowTops.total }} />
            )}
            <GanttEdgeJumps paneRef={rightRef} bars={edgeBars} width={totalWidth} height={ROW_H} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Gantt sütunu için sıralama ve filtre menüsünü gösterir; seçenek sırasını koruyabilir. */
function GanttColHead({ label, filter, onFilter, onSort, sortKey, filterType, filterOptions, preserveOptionOrder = false, numericMin, numericMax, numericUnit, align = 'left' }) {
  const [open, setOpen] = useState2(false);
  const anchorRef = useRef2(null);
  const active = filterType === 'text' ? !!filter : Array.isArray(filter) ? filter.length > 0 : !!filter;
  if (!filterType) {
    return <span style={{ textAlign: align }}>{label}</span>;
  }
  return (
    <>
      <ColumnHeading label={label} sort={sortKey} onSort={onSort} filtered={active} open={open} onToggle={() => setOpen(o => !o)} anchorRef={anchorRef} />
      {open && (
        <ColumnFilter
          label={label}
          anchor={anchorRef.current}
          type={filterType}
          options={filterOptions || []}
          preserveOptionOrder={preserveOptionOrder}
          value={filter}
          onChange={onFilter}
          onClose={() => setOpen(false)}
          sort={sortKey}
          onSort={onSort}
          numericMin={numericMin}
          numericMax={numericMax}
          numericUnit={numericUnit}
        />
      )}
    </>
  );
}

function ColsPopover({ cols, onToggle, onClose }) {
  const ref = useRef2(null);
  useEffect2(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={ref} className="gantt-cols-pop" style={{ right: 0, top: 28 }}>
      <div className="gp-head">Sütunlar</div>
      {GANTT_COL_DEFS.map(c => (
        <label key={c.key}>
          <input type="checkbox" checked={!!cols[c.key]} onChange={() => onToggle(c.key)} />
          <span>{c.label}</span>
        </label>
      ))}
    </div>
  );
}
