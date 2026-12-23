'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GanttAssignees } from './GanttAssignees.jsx';
import { GanttDays } from './GanttDays.jsx';
import { GanttEdgeJumps } from './GanttEdgeJumps.jsx';
import { DEFAULT_GANTT_ZOOM, GanttZoom, barBox } from './GanttZoom.jsx';
import { ganttEdgeBars, isArrowVisible, useGanttPanes } from './useGanttPanes.js';
import { Icons } from '../../components/icons';
import { InfoButton, Tooltip } from '../../components/ui-extras';
import { buildWbsTree, selectWbsRollupIndex } from '../../domain/selectors/index.js';
import { GanttOutlineControls } from './GanttOutlineControls.jsx';
import { allWbsIds, expandedIdsForLevel, levelForExpandedIds, wbsTreeDepth } from './ganttOutlineLevels.js';
import { projectColorVar } from '../../lib/colors';
import { depId, relTypeOf } from '../../scheduling/dependencies';
import {
  diffDays,
  eachDay,
  fmt,
  parseDate,
  today
} from '../../scheduling/dates';
import { getStatus, getTaskDateRange } from '../../scheduling/metrics';
import {
  useProjectSchedule,
  useTaskActions,
  useWorkspace,
  useWorkspaceTasks,
  useWorkspaceWbs
} from '../../state/hooks';

const EMPTY_SCHEDULE_TASKS = Object.freeze({});
const ROW_H = 38;
const GROUP_H = 32;
const HEAD_H = 56;

function buildRows(tree, tasks, expanded, rollups) {
  const directTasks = new Map();
  for (const task of tasks) {
    const bucket = directTasks.get(task.wbsId) || [];
    bucket.push(task);
    directTasks.set(task.wbsId, bucket);
  }
  for (const bucket of directTasks.values()) {
    bucket.sort((a, b) => (a.plannedStart || '').localeCompare(b.plannedStart || '') || a.task.localeCompare(b.task, 'tr'));
  }

  const rows = [];
  const visited = new Set();
  const visit = (node, depth) => {
    if (!node || visited.has(node.id)) return;
    visited.add(node.id);
    rows.push({
      type: 'wbs',
      id: `wbs:${node.id}`,
      node,
      depth,
      rollup: rollups.get(node.id) || null
    });
    if (!expanded.has(node.id)) return;
    for (const task of directTasks.get(node.id) || []) {
      rows.push({ type: 'task', id: `task:${task.id}`, task, depth: depth + 1 });
    }
    for (const child of node.children || []) visit(child, depth + 1);
  };
  for (const root of tree) visit(root, 0);
  return rows;
}

function CriticalPathDetails({ schedule }) {
  if (!schedule) return null;
  return (
    <>
      <div className="rt-sep" />
      <div className="rt-row"><span className="rt-label">Erken Başlangıç</span><span className="rt-val">{fmt(schedule.earlyStart, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Erken Bitiş</span><span className="rt-val">{fmt(schedule.earlyFinish, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Geç Başlangıç</span><span className="rt-val">{fmt(schedule.lateStart, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Geç Bitiş</span><span className="rt-val">{fmt(schedule.lateFinish, 'dd MMM yyyy')}</span></div>
      <div className="rt-row"><span className="rt-label">Toplam Bolluk</span><span className="rt-val">{schedule.totalFloatDays}g</span></div>
      <div className="rt-row"><span className="rt-label">Kritik yol</span><span className="rt-val" style={schedule.isCritical ? { color: 'var(--status-overdue-ink)', fontWeight: 700 } : null}>{schedule.isCritical ? 'Kritik görev' : 'Kritik değil'}</span></div>
    </>
  );
}

function arrowPath({ fromX, fromY, toX, toY, fromSide, toSide }) {
  const stub = 10;
  if (fromSide === 'R' && toSide === 'L') {
    if (toX <= fromX) {
      const midY = fromY + (toY - fromY) / 2;
      return `M ${fromX} ${fromY} h ${stub} V ${midY} H ${toX - stub} V ${toY} H ${toX}`;
    }
    return `M ${fromX} ${fromY} h ${stub} V ${toY} H ${toX}`;
  }
  if (fromSide === 'L' && toSide === 'L') {
    const leftX = Math.min(fromX, toX) - stub;
    return `M ${fromX} ${fromY} H ${leftX} V ${toY} H ${toX}`;
  }
  if (fromSide === 'R' && toSide === 'R') {
    const rightX = Math.max(fromX, toX) + stub;
    return `M ${fromX} ${fromY} H ${rightX} V ${toY} H ${toX}`;
  }
  const midY = fromY + (toY - fromY) / 2;
  return `M ${fromX} ${fromY} H ${fromX - stub} V ${midY} H ${toX + stub} V ${toY} H ${toX}`;
}

export function WbsGanttView({ compact = false }) {
  const workspace = useWorkspace();
  const tasks = useWorkspaceTasks();
  const wbs = useWorkspaceWbs();
  const projectSchedule = useProjectSchedule(workspace.selectedProjectId);
  const { openTask } = useTaskActions();
  const [expanded, setExpanded] = useState(() => new Set());
  const [zoom, setZoom] = useState(DEFAULT_GANTT_ZOOM);
  const [openOnly, setOpenOnly] = useState(false);
  const [hotTaskId, setHotTaskId] = useState(null);
  // Daha önce görülen düğümler: "yeni eklenen dal açık başlasın" kuralı, ancak
  // gerçekten YENİ olan düğümler için uygulanır.
  const seenWbsIdsRef = useRef(new Set());
  const today_ = useMemo(() => today(), []);
  const hasWbs = wbs.length > 0;
  const scheduleAvailable = projectSchedule?.status === 'valid';
  const criticalDependencySet = useMemo(
    () => new Set(projectSchedule?.criticalDependencyKeys || []),
    [projectSchedule?.criticalDependencyKeys]
  );
  const criticalPathUnavailable = projectSchedule?.status === 'invalid';

  // Açık dallar YALNIZCA proje değişiminde sıfırlanır. Etki `wbs` dizisine de
  // bağlıydı ve her WBS değişikliği (ve her otomatik yenileme) diziyi yeniden
  // kurduğu için kullanıcının kapattığı dallar kendiliğinden yeniden açılıyordu.
  useEffect(() => {
    seenWbsIdsRef.current = new Set();
    setExpanded(new Set());
  }, [workspace.selectedProjectId]);

  // Yeni gelen düğümler açık başlar; kullanıcının kapattığı dallar korunur.
  //
  // `seenWbsIdsRef` güncellemesi DURUM GÜNCELLEYİCİSİNİN DIŞINDA yapılır. React
  // bir güncelleyiciyi tek bir işleme için birden çok kez çağırabilir (StrictMode
  // geliştirme derlemelerinde çağırır); ref mutasyonu içerideyken ikinci çağrıda
  // bütün kimlikler zaten "görülmüş" oluyor, döngü hepsini atlıyor ve güncelleyici
  // `previous` döndürüyordu: yeni gelen dallar açılmıyordu — etkinin garanti
  // etmesi gereken davranışın tam tersi.
  useEffect(() => {
    const newIds = wbs.map((node) => node.id).filter((id) => !seenWbsIdsRef.current.has(id));
    if (!newIds.length) return;
    for (const id of newIds) seenWbsIdsRef.current.add(id);
    setExpanded((previous) => {
      const next = new Set(previous);
      for (const id of newIds) next.add(id);
      return next;
    });
  }, [wbs]);

  const tree = useMemo(() => buildWbsTree(wbs), [wbs]);
  const scheduleTasks = scheduleAvailable ? projectSchedule.tasks : EMPTY_SCHEDULE_TASKS;
  const rollups = useMemo(() => selectWbsRollupIndex(wbs, tasks, scheduleTasks), [wbs, tasks, scheduleTasks]);
  // Yalnızca satırlar süzülür; paket toplamları ve zaman aralığı bütün görevlerden gelir.
  const shownTasks = useMemo(() => (openOnly ? tasks.filter((task) => task.status !== 'done') : tasks), [tasks, openOnly]);
  const rows = useMemo(
    () => buildRows(tree, shownTasks, expanded, rollups),
    [tree, shownTasks, expanded, rollups]
  );
  // Seviye düğmeleri açık dal kümesinden türetilir; kullanıcı dalları tek tek
  // açtıysa hiçbir seviye etkin görünmez (bkz. ganttOutlineLevels.js).
  const outlineDepth = useMemo(() => wbsTreeDepth(tree), [tree]);
  const activeOutlineLevel = useMemo(() => levelForExpandedIds(tree, expanded), [tree, expanded]);
  const knownWbsIds = useMemo(() => new Set(wbs.map((node) => node.id)), [wbs]);
  const unassignedTasks = useMemo(
    () => shownTasks.filter((task) => !task.wbsId || !knownWbsIds.has(task.wbsId)),
    [shownTasks, knownWbsIds]
  );
  const visibleRows = useMemo(() => {
    if (!unassignedTasks.length) return rows;
    return [
      ...rows,
      { type: 'wbs-unassigned', id: 'wbs:unassigned', depth: 0, label: `Atanmamış WBS (${unassignedTasks.length})` },
      ...unassignedTasks.map((task) => ({ type: 'task', id: `unassigned:${task.id}`, task, depth: 1 }))
    ];
  }, [rows, unassignedTasks]);

  const scheduledTasks = useMemo(
    () => tasks.filter((task) => task.plannedStart && task.plannedFinish),
    [tasks]
  );
  const range = useMemo(
    () => getTaskDateRange(scheduledTasks, { paddingDays: 3, fallbackStart: today_, fallbackDays: 30 }),
    [scheduledTasks, today_]
  );
  const days = useMemo(() => eachDay(range.start, range.end), [range]);
  const totalWidth = days.length * zoom;
  const xForDate = useCallback((date) => diffDays(date, range.start) * zoom, [range.start, zoom]);

  const rowTops = useMemo(() => {
    const tops = [];
    let total = 0;
    for (const row of visibleRows) {
      tops.push(total);
      total += row.type === 'task' ? ROW_H : GROUP_H;
    }
    return { tops, total };
  }, [visibleRows]);

  const todayX = xForDate(today_) + zoom / 2;
  const barAt = useCallback((index) => {
    const task = visibleRows[index]?.task;
    if (!task?.plannedStart || !task.plannedFinish) return null;
    const left = xForDate(parseDate(task.plannedStart));
    return [left, left + (diffDays(task.plannedFinish, task.plannedStart) + 1) * zoom];
  }, [visibleRows, xForDate, zoom]);

  const { leftRef, rightRef, goToday, view, arrowLayer, rows: [firstRow, lastRow], days: visibleDays, before, after } = useGanttPanes({
    rowTops,
    dayCount: days.length,
    zoom,
    start: range.start,
    todayX,
    barAt,
    resetKey: `${workspace.selectedProjectId}|${openOnly}`,
    ready: hasWbs
  });
  const edgeBars = useMemo(() => ganttEdgeBars(visibleRows, [firstRow, lastRow], rowTops.tops, barAt), [visibleRows, firstRow, lastRow, rowTops, barAt]);

  const taskRowIndex = useMemo(() => {
    const index = new Map();
    visibleRows.forEach((row, rowIndex) => {
      if (row.type === 'task') index.set(row.task.id, rowIndex);
    });
    return index;
  }, [visibleRows]);

  const arrows = useMemo(() => {
    const result = [];
    visibleRows.forEach((row, rowIndex) => {
      if (row.type !== 'task') return;
      for (const dependency of row.task.deps || []) {
        const predecessorId = depId(dependency);
        const predecessorIndex = taskRowIndex.get(predecessorId);
        if (predecessorIndex == null) continue;
        const predecessor = visibleRows[predecessorIndex].task;
        if (!predecessor?.plannedStart || !predecessor?.plannedFinish || !row.task.plannedStart || !row.task.plannedFinish) continue;

        const type = relTypeOf(dependency);
        const predStart = xForDate(parseDate(predecessor.plannedStart));
        const predEnd = xForDate(parseDate(predecessor.plannedFinish)) + zoom;
        const succStart = xForDate(parseDate(row.task.plannedStart));
        const succEnd = xForDate(parseDate(row.task.plannedFinish)) + zoom;
        let fromX;
        let toX;
        let fromSide;
        let toSide;
        if (type === 'FS') { fromX = predEnd; toX = succStart; fromSide = 'R'; toSide = 'L'; }
        else if (type === 'SS') { fromX = predStart; toX = succStart; fromSide = 'L'; toSide = 'L'; }
        else if (type === 'FF') { fromX = predEnd; toX = succEnd; fromSide = 'R'; toSide = 'R'; }
        else { fromX = predStart; toX = succEnd; fromSide = 'L'; toSide = 'R'; }

        result.push({
          id: `${predecessorId}-${row.task.id}-${type}`,
          fromTaskId: predecessorId,
          toTaskId: row.task.id,
          fromX,
          toX,
          fromSide,
          toSide,
          fromY: rowTops.tops[predecessorIndex] + ROW_H / 2,
          toY: rowTops.tops[rowIndex] + ROW_H / 2,
          critical: scheduleAvailable && criticalDependencySet.has(`${predecessorId}::${row.task.id}`)
        });
      }
    });
    return result;
  }, [visibleRows, taskRowIndex, rowTops, xForDate, zoom, scheduleAvailable, criticalDependencySet]);

  const toggle = (id) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!hasWbs) {
    return <div className="card muted">Bu projede WBS bulunmadığı için hiyerarşik Gantt oluşturulamıyor.</div>;
  }

  const projectColor = projectColorVar(workspace.selectedProject?.name || '');
  const wrapStyle = {
    '--gantt-left-w': compact ? '230px' : '360px',
    '--gantt-left-cols': compact ? 'minmax(190px, 1fr)' : 'minmax(320px, 1fr)'
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        <div className="col" style={{ gap: 2 }}>
          <div style={{ fontWeight: 700 }}>{workspace.selectedProject?.name} · WBS Gantt</div>
          <div className="muted" style={{ fontSize: 11.5 }}>WBS hiyerarşisi ve görevler aynı zaman ekseninde gösterilir. Kullanılabilir olduğunda kritik yol ve bağımlılık vurguları da eklenir.</div>
        </div>
        <div className="row gantt-toolbar-right" style={{ marginLeft: 'auto', gap: 6 }}>
          <div className="seg" role="group" aria-label="Gösterilen işler">
            <button type="button" className={openOnly ? '' : 'active'} aria-pressed={!openOnly} onClick={() => setOpenOnly(false)}>Tümü</button>
            <button type="button" className={openOnly ? 'active' : ''} aria-pressed={openOnly} onClick={() => setOpenOnly(true)}>Açık</button>
          </div>
          {/* Anahat denetimleri: tümünü genişlet/daralt ve seviye seçimi. */}
          <GanttOutlineControls
            onExpandAll={() => setExpanded(allWbsIds(tree))}
            onCollapseAll={() => setExpanded(new Set())}
            levels={outlineDepth}
            activeLevel={activeOutlineLevel}
            onSelectLevel={(level) => setExpanded(expandedIdsForLevel(tree, level))}
          />
          <GanttZoom zoom={zoom} onZoom={setZoom} onToday={goToday} />
          <InfoButton title="Kritik Yol" icon={<Icons.Gantt size={12} />} corner accent="var(--c-purple)">
            <p>Kritik Yol Yöntemi (CPM), proje bitişini doğrudan etkileyen görev zincirini gösterir. Kırmızı çerçeveli görevlerde gecikme proje bitişini geciktirebilir.</p>
            <div className="rt-sep" />
            <div className="rt-row"><Icons.ChevronDown size={12} className="rt-ico" /><span>WBS satırına tıkla: daralt/genişlet</span></div>
            <div className="rt-row"><Icons.Grip size={12} className="rt-ico" /><span>Boş alana basılı tut: yatay kaydır</span></div>
            <div className="rt-row"><Icons.Link size={12} className="rt-ico" /><span>Bağımlılık çizgileri: FS / SS / FF / SF</span></div>
          </InfoButton>
        </div>
      </div>

      {criticalPathUnavailable && (
        <div className="card" style={{ padding: '10px 12px', borderColor: 'color-mix(in oklab, var(--status-overdue) 28%, var(--border))' }}>
          <div style={{ fontSize: 12.5, fontWeight: 700 }}>Kritik yol bilgisi şu anda kullanılamıyor</div>
          <div className="muted" style={{ marginTop: 3, fontSize: 11.5 }}>Görev tarihleri veya bağımlılık ilişkileri gözden geçirilmeli. WBS ve planlanan zaman çizelgesi gösterilmeye devam ediyor.</div>
        </div>
      )}

      <div className="row" style={{ gap: 14, fontSize: 11.5, color: 'var(--text-dim)', flexWrap: 'wrap' }}>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 6, background: 'linear-gradient(180deg, var(--text) 0%, color-mix(in oklab, var(--text) 80%, black) 100%)', borderRadius: 1 }} /> WBS özeti</span>
        {scheduleAvailable && <span className="row" style={{ gap: 6 }}><span style={{ width: 12, height: 7, border: '2px solid var(--status-overdue)', borderRadius: 2 }} /> Kritik görev</span>}
        {scheduleAvailable && <span className="row" style={{ gap: 6 }}><span style={{ width: 16, height: 2, background: 'var(--status-overdue)' }} /> Kritik ilişki</span>}
        <span className="row" style={{ gap: 6 }}><span style={{ width: 1, height: 12, background: 'var(--line-today)' }} /> Bugün</span>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 1, height: 12, background: 'var(--line-due)' }} /> Termin</span>
      </div>

      <div className="gantt-wrap" style={wrapStyle}>
        <div className="gantt-left" ref={leftRef}>
          <div className="gantt-left-head" style={{ display: 'flex', alignItems: 'center', padding: '0 12px', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>WBS / GÖREV</div>
          <div style={{ height: before }} />
          {visibleRows.slice(firstRow, lastRow).map((row) => {
            if (row.type !== 'task') {
              const unassigned = row.type === 'wbs-unassigned';
              const collapsed = !unassigned && !expanded.has(row.node.id);
              return (
                <div
                  key={row.id}
                  className={`gantt-group-header${collapsed ? ' collapsed' : ''}`}
                  onClick={() => !unassigned && toggle(row.node.id)}
                  style={{ cursor: unassigned ? 'default' : 'pointer', paddingLeft: 10 + row.depth * 18 }}
                >
                  {!unassigned && <Icons.ChevronDown size={11} style={{ transform: collapsed ? 'rotate(-90deg)' : 'none', transition: 'transform 0.18s' }} />}
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: unassigned ? 'var(--status-overdue)' : projectColor }} />
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{unassigned ? row.label : `${row.node.code} ${row.node.name}`}</span>
                  {!unassigned && row.rollup && (
                    <span className="muted tabular" style={{ marginLeft: 'auto', flexShrink: 0, whiteSpace: 'nowrap', fontSize: 10, fontWeight: 600 }}>
                      {row.rollup.taskCount} görev · {row.rollup.progress}%{scheduleAvailable ? ` · ${row.rollup.criticalTaskCount} kritik` : ''}
                    </span>
                  )}
                </div>
              );
            }

            const taskSchedule = scheduleTasks[row.task.id];
            const critical = scheduleAvailable && Boolean(taskSchedule?.isCritical);
            return (
              <div
                key={row.id}
                className={`gantt-task-row${hotTaskId === row.task.id ? ' hot' : ''}`}
                onClick={() => openTask(row.task)}
                onMouseEnter={() => setHotTaskId(row.task.id)}
                onMouseLeave={() => setHotTaskId(null)}
                style={{ cursor: 'pointer' }}
              >
                <div className="tr-name" style={{ paddingLeft: 12 + row.depth * 18 }}>
                  {row.task.milestone
                    ? <Icons.Diamond size={11} style={{ color: critical ? 'var(--status-overdue)' : projectColor }} />
                    : <span style={{ width: 3, height: 18, borderRadius: 2, background: projectColor }} />}
                  <span>{row.task.task}</span>
                  {critical && <span title="Kritik yol görevi" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--status-overdue)', flexShrink: 0 }} />}
                </div>
              </div>
            );
          })}
          <div style={{ height: after }} />
        </div>

        <div className="gantt-right" ref={rightRef} role="region" aria-label="Zaman çizelgesi" tabIndex={0}>
          <div className="gantt-right-inner" style={{ width: totalWidth, position: 'relative', height: HEAD_H + rowTops.total }}>
            <GanttDays days={days} range={visibleDays} zoom={zoom} today={today_} />

            {visibleRows.slice(firstRow, lastRow).map((row, offset) => {
              const top = HEAD_H + rowTops.tops[firstRow + offset];
              if (row.type !== 'task') {
                const rollup = row.type === 'wbs' ? row.rollup : null;
                return (
                  <React.Fragment key={`canvas-${row.id}`}>
                    <div style={{ position: 'absolute', top, left: 0, right: 0, height: GROUP_H, background: 'color-mix(in oklab, var(--text) 4%, var(--bg-elev))', borderBottom: '1px solid var(--border-strong)' }} />
                    {rollup?.plannedStart && rollup?.plannedFinish && (
                      <Tooltip
                        title={`${row.node.code} ${row.node.name}`}
                        icon={<Icons.Layers size={12} />}
                        content={<>
                          <div className="rt-row"><span className="rt-label">Başlangıç</span><span className="rt-val">{fmt(rollup.plannedStart, 'dd MMM yyyy')}</span></div>
                          <div className="rt-row"><span className="rt-label">Bitiş</span><span className="rt-val">{fmt(rollup.plannedFinish, 'dd MMM yyyy')}</span></div>
                          <div className="rt-row"><span className="rt-label">Görev</span><span className="rt-val">{rollup.taskCount}</span></div>
                          <div className="rt-row"><span className="rt-label">İlerleme</span><span className="rt-val">{rollup.progress}%</span></div>
                          {scheduleAvailable && <div className="rt-row"><span className="rt-label">Kritik görev</span><span className="rt-val">{rollup.criticalTaskCount}</span></div>}
                        </>}
                      >
                        <div className="gantt-summary-bar" style={{ top: top + 9, left: xForDate(parseDate(rollup.plannedStart)), width: Math.max(8, (diffDays(rollup.plannedFinish, rollup.plannedStart) + 1) * zoom), pointerEvents: 'auto' }}>
                          <div className="summary-progress" style={{ width: `${Math.min(100, rollup.progress)}%` }} />
                        </div>
                      </Tooltip>
                    )}
                  </React.Fragment>
                );
              }

              const task = row.task;
              const taskSchedule = scheduleTasks[task.id];
              const critical = scheduleAvailable && Boolean(taskSchedule?.isCritical);
              const status = getStatus(task, today_);
              const overdue = task.status !== 'done' && task.targetFinish && diffDays(task.targetFinish, today_) < 0;
              const progress = task.progress != null ? task.progress : (task.status === 'done' ? 100 : 0);
              // Termin çizgisi, termin gününün sonundadır.
              const dueX = task.targetFinish ? xForDate(parseDate(task.targetFinish)) + zoom : null;
              const rowLine = (
                <>
                  <div style={{ position: 'absolute', top, left: 0, right: 0, height: ROW_H, borderBottom: '1px solid var(--border)' }} />
                  {dueX > 0 && dueX <= totalWidth && (
                    <i className={`gantt-due${status.id === 'overdue' ? ' is-late' : ''}`} aria-hidden="true" style={{ top: top + 3, left: dueX }} />
                  )}
                </>
              );
              if (!task.plannedStart || !task.plannedFinish) return <React.Fragment key={`canvas-${row.id}`}>{rowLine}</React.Fragment>;

              if (task.milestone) {
                const left = xForDate(parseDate(task.plannedStart)) + zoom / 2 - 8;
                return (
                  <React.Fragment key={`canvas-${row.id}`}>
                    {rowLine}
                    <Tooltip title={`${task.task} · Kilometre taşı`} icon={<Icons.Diamond size={11} />} content={<>
                      <div className="rt-row"><span className="rt-label">Tarih</span><span className="rt-val">{fmt(task.plannedStart, 'dd MMM yyyy')}</span></div>
                      <div className="rt-row"><span className="rt-label">Durum</span><span className="rt-val">{status.label}</span></div>
                      <GanttAssignees task={task} />
                      <CriticalPathDetails schedule={taskSchedule} />
                    </>}>
                      <div className="gantt-milestone" style={{ '--milestone-color': critical ? 'var(--status-overdue)' : projectColor, top: top + 11, left }} onClick={() => openTask(task)} onMouseEnter={() => setHotTaskId(task.id)} onMouseLeave={() => setHotTaskId(null)} />
                    </Tooltip>
                  </React.Fragment>
                );
              }

              const left = xForDate(parseDate(task.plannedStart));
              const bar = barBox((diffDays(task.plannedFinish, task.plannedStart) + 1) * zoom, zoom);
              return (
                <React.Fragment key={`canvas-${row.id}`}>
                  {rowLine}
                  <Tooltip title={task.task} icon={<span style={{ width: 12, height: 8, borderRadius: 2, background: projectColor, display: 'inline-block' }} />} content={<>
                    <div className="rt-row"><span className="rt-label">Başlangıç</span><span className="rt-val">{fmt(task.plannedStart, 'dd MMM yyyy')}</span></div>
                    <div className="rt-row"><span className="rt-label">Bitiş</span><span className="rt-val">{fmt(task.plannedFinish, 'dd MMM yyyy')}</span></div>
                    <div className="rt-row"><span className="rt-label">Termin</span><span className="rt-val" style={overdue ? { color: 'var(--status-overdue-ink)' } : null}>{task.targetFinish ? fmt(task.targetFinish, 'dd MMM yyyy') : '—'}</span></div>
                    <div className="rt-sep" />
                    <div className="rt-row"><span className="rt-label">Durum</span><span className="rt-val">{status.label}</span></div>
                    <div className="rt-row"><span className="rt-label">İlerleme</span><span className="rt-val">{progress}%</span></div>
                    <GanttAssignees task={task} />
                    <CriticalPathDetails schedule={taskSchedule} />
                  </>}>
                    <div className={`gantt-bar${task.status === 'done' ? ' done' : ''}`} style={{ '--bar-color': projectColor, position: 'absolute', left: left + 2, width: bar.width, top: top + 8, boxShadow: critical ? '0 0 0 2px var(--status-overdue)' : undefined }} onClick={() => openTask(task)} onMouseEnter={() => setHotTaskId(task.id)} onMouseLeave={() => setHotTaskId(null)}>
                      {progress > 0 && progress < 100 && <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(to right, color-mix(in oklab, ${projectColor} 58%, black) ${progress}%, transparent ${progress}%)`, borderRadius: 'inherit' }} />}
                      {bar.labelled && <span style={{ position: 'relative', zIndex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.keyword || task.task}</span>}
                    </div>
                  </Tooltip>
                </React.Fragment>
              );
            })}

            <svg {...arrowLayer}>
              <defs>
                <marker id="wbs-arrowhead" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L0,6 L6,3 z" fill="var(--text-muted)" /></marker>
                <marker id="wbs-arrowhead-hot" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L0,6 L6,3 z" fill="var(--accent)" /></marker>
                <marker id="wbs-arrowhead-critical" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L0,6 L6,3 z" fill="var(--status-overdue)" /></marker>
              </defs>
              {arrows.filter((arrow) => isArrowVisible(arrow, view)).map((arrow) => {
                const hot = hotTaskId === arrow.fromTaskId || hotTaskId === arrow.toTaskId;
                return (
                <path
                  key={arrow.id}
                  d={arrowPath(arrow)}
                  fill="none"
                  stroke={arrow.critical ? 'var(--status-overdue)' : hot ? 'var(--accent)' : 'var(--text-muted)'}
                  strokeWidth={arrow.critical || hot ? 1.8 : 1.1}
                  opacity={arrow.critical || hot ? 0.95 : 0.55}
                  markerEnd={`url(#${arrow.critical ? 'wbs-arrowhead-critical' : hot ? 'wbs-arrowhead-hot' : 'wbs-arrowhead'})`}
                />
                );
              })}
            </svg>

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
