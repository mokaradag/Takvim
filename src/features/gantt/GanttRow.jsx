'use client';
import { memo } from 'react';
import { Icons } from '../../components/icons';
import { Avatar, AvatarStack, PriorityLabel, StatusIcon, StatusPill } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { Tooltip } from '../../components/ui-extras';
import { projectColorVar } from '../../lib/colors';
import { fmt, fmtAxisDate } from '../../scheduling/dates';
import { getStatus } from '../../scheduling/metrics';
import { taskProgressValue } from '../tasks/taskDisplayValues.js';
import { GANTT_CPM_DATE_KEYS, ganttColumnValue } from './ganttColumnFilters.js';
import { axisRange, dateRange, daysText } from './ganttFigures.js';
import { workingDays } from './ganttPlanChange.js';
import { axisSpan, dueLine, overdueSpan, taskMark } from './ganttTimeline.js';
import { GanttBranchTip, GanttTaskTip } from './GanttTaskTip.jsx';

/** Yazının çubuğun sağına sığmadığı uzaklık; eksenin sonunda yazı sola geçer. */
export const LABEL_ROOM = 170;
/** Sağ uçtan çıkan okun dönüşü yazının ilk harfine değmesin diye bırakılan pay. */
const LINK_ROOM = 12;
const day = (value) => (value ? fmt(value, 'dd MMM yyyy') : '');

function taskCell(key, task, schedule, late) {
  if (key === 'status') return <StatusPill task={task} size={12} />;
  if (key === 'priority') return <PriorityLabel value={task.priority} />;
  if (key === 'keyword') return task.keyword && <TaskKeyword task={task} />;
  if (key === 'proje') return task.proje;
  if (key === 'progress') return `%${taskProgressValue(task)}`;
  if (key === 'sorumlu') {
    return (
      <span className="gantt-person">
        <AvatarStack names={task.sorumlu} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={2} size="sm" />
        {task.sorumlu?.length === 1 && <span>{task.sorumlu[0]}</span>}
      </span>
    );
  }
  if (key.startsWith('planned') || key === 'targetFinish') return late && key === 'targetFinish' ? <span className="is-late">{day(task[key])}</span> : day(task[key]);
  const value = ganttColumnValue(task, key, schedule);
  if (GANTT_CPM_DATE_KEYS.includes(key)) return day(value);
  if (value == null) return null;
  return key === 'totalFloat' && schedule.isCritical ? <b>{value} g</b> : `${value} g`;
}

function branchCell(key, { start, finish, progress }) {
  if (key === 'plannedStart') return day(start);
  if (key === 'plannedFinish') return day(finish);
  return key === 'progress' && progress != null ? `%${progress}` : null;
}

function Label({ from, back, axis, strong, children }) {
  return from + LABEL_ROOM > axis.width && back > LABEL_ROOM
    ? <span className={`gantt-label is-before${strong ? ' is-strong' : ''}`} style={{ right: axis.width - back + 6 }}>{children}</span>
    : <span className={`gantt-label${strong ? ' is-strong' : ''}`} style={{ left: from + 6 }}>{children}</span>;
}

function labelPosition(mark, linked, tail, due) {
  const end = mark && !mark.hidden ? (mark.point ? mark.x + 8 : mark.x + mark.w) : 0;
  const start = mark ? (mark.point ? mark.x - 8 : mark.x) : 0;
  const after = Math.max(end + (linked ? LINK_ROOM : 0), tail ? tail.x + tail.w : 0, due > end && due - end < 120 ? due : 0);
  return { after, start };
}

export function labelRight(task, chart, mark, linked, selected, editable) {
  const { axis, show, todayKey, todayX, layout } = chart;
  if (!selected && !(layout.labels && axis.zoom > 4 && (task.sorumlu?.[0] || mark.point))) return null;
  const due = show.due ? dueLine(axis, task) : null;
  const tail = getStatus(task, todayKey).id === 'overdue' ? overdueSpan(axis, task, mark, todayX) : null;
  const { after, start } = labelPosition(mark, linked, tail, due);
  const from = selected && editable ? after + 7 : after;
  return from + LABEL_ROOM > axis.width && start > LABEL_ROOM ? start : from + LABEL_ROOM;
}

/** Görevin zaman bölmesindeki işaretleri: baz plan, plan, kritik çizgi, gecikme ve termin. */
function TaskMarks({ task, chart, schedule, snapshot, draft, selected, editable, linked, place }) {
  const { axis, layout, show, todayX, todayKey } = chart;
  const mark = taskMark(axis, task);
  const late = getStatus(task, todayKey).id === 'overdue';
  const due = show.due ? dueLine(axis, task) : null;
  const tail = late ? overdueSpan(axis, task, mark, todayX) : null;
  const critical = show.critical && schedule?.isCritical;
  const status = task.status === 'done' ? 'done' : task.status === 'in_progress' ? 'in_progress' : 'todo';
  const progress = taskProgressValue(task);
  const baseline = (show.baseline || selected) && snapshot?.plannedStart && snapshot.plannedFinish
    && (snapshot.plannedStart !== task.plannedStart || snapshot.plannedFinish !== task.plannedFinish)
    ? axisSpan(axis, snapshot.plannedStart, snapshot.plannedFinish) : null;
  const moved = draft && { ...task, ...draft };
  const drawn = moved && taskMark(axis, moved);
  // Eksenin dışına taşınan taslak kenara yapıştırılmaz.
  const ghost = drawn && !drawn.hidden && (drawn.point || drawn.w > 0) ? drawn : null;
  const { after, start } = labelPosition(mark, linked, tail, due);
  const name = task.milestone ? null : task.sorumlu?.[0] && `${task.sorumlu[0]}${task.sorumlu.length > 1 ? ` +${task.sorumlu.length - 1}` : ''}`;

  return (
    <>
      {baseline && <i className="gantt-baseline" style={{ left: baseline.x, width: baseline.w }} />}
      {due != null && <i data-tour="gantt.termin" className={`gantt-due${late ? ' is-late' : ''}`} style={{ left: due }} />}
      {tail && <i data-tour="gantt.gecikme" className="gantt-late" style={{ left: tail.x, width: tail.w }} />}
      {mark && !mark.hidden && (mark.point || mark.w > 0) && (
        <Tooltip
          asChild
          delay={260}
          disabled={Boolean(draft)}
          title={task.task}
          icon={<StatusIcon id={late ? 'overdue' : status} size={14} />}
          content={<GanttTaskTip task={task} schedule={schedule} snapshot={snapshot} place={place} />}
        >
          <span
            data-tour={critical ? 'gantt.cubuk gantt.kritik' : 'gantt.cubuk'}
            className={`${mark.point ? 'gantt-point' : 'gantt-bar'} is-${status}${critical ? ' is-critical' : ''}${editable ? ' is-editable' : ''}${draft ? ' is-origin' : ''}`}
            style={mark.point ? { left: mark.x } : { left: mark.x, width: Math.max(2, mark.w) }}
            data-grip={editable ? 'whole' : undefined}
          >
            {!mark.point && status !== 'done' && progress > 0 && <i style={{ width: `${Math.min(100, progress)}%` }} />}
          </span>
        </Tooltip>
      )}
      {editable && !draft && mark && !mark.point && mark.w > 0 && (
        <>
          {axis.x(task.plannedStart) >= 0 && <i className="gantt-grip" data-grip="start" style={{ left: mark.x - 9 }} />}
          {axis.x(task.plannedFinish) + axis.zoom <= axis.width && <i className="gantt-grip is-finish" data-grip="finish" style={{ left: mark.x + mark.w }} />}
        </>
      )}
      {ghost && (
        <>
          <i className={`gantt-ghost${ghost.point ? ' is-point' : ''}`} style={ghost.point ? { left: ghost.x } : { left: ghost.x, width: ghost.w }} />
          <Label axis={axis} strong from={ghost.point ? ghost.x + 8 : ghost.x + ghost.w} back={ghost.point ? ghost.x - 8 : ghost.x}>
            {axisRange(moved.plannedStart, moved.plannedFinish)}{!moved.milestone && `, ${daysText(workingDays(moved.plannedStart, moved.plannedFinish, chart.calendarOf(task)))}`}
          </Label>
        </>
      )}
      {!moved && mark && !mark.hidden && (mark.point || mark.w > 0) && (selected
        ? <Label axis={axis} strong from={editable ? after + 7 : after} back={start}>{axisRange(task.plannedStart, task.plannedFinish)}</Label>
        : layout.labels && axis.zoom > 4 && (name || mark.point) && <Label axis={axis} from={after} back={start}>{mark.point ? fmtAxisDate(task.plannedFinish) : name}</Label>)}
    </>
  );
}

/** Dalın ilerlemesi. Çubuğun dolgusu yalnız planlanan işleri ölçer; toplamdan farklıysa ikisi adıyla yazılır. */
function progressText({ progress, fill }, suffix = '') {
  if (progress == null) return '';
  return fill == null || fill === progress ? `, %${progress}${suffix}` : `, toplam %${progress}${suffix}; planlanan iş %${fill}`;
}

function BranchMarks({ row, chart }) {
  const { summary } = row.branch;
  if (!summary.start || !summary.finish) return null;
  const { x, w } = axisSpan(chart.axis, summary.start, summary.finish);
  if (!w) return null;
  return (
    <>
      <Tooltip asChild delay={260} title={row.branch.name} content={<GanttBranchTip summary={summary} />}>
        <span className="plan-summary" data-tour="gantt.ozet" style={{ left: x, width: w }}><i style={{ width: `${summary.fill ?? summary.progress ?? 0}%` }} /></span>
      </Tooltip>
      {!row.open && chart.layout.labels && <Label axis={chart.axis} from={x + w} back={x}>{summary.total} görev{progressText(summary)}</Label>}
    </>
  );
}

/**
 * Çizelgenin satırı. Olaylar satır başına bağlanmaz; kapsayıcı `data-*`
 * niteliklerinden okur. Girdileri değişmeyen satır yeniden çizilmez.
 */
export const GanttRow = memo(function GanttRow({ row, position, domId, chart, schedule, snapshot, draft, active, selected, dimmed, editable, linked }) {
  const { task, branch } = row;
  const { axis, columns, template, tableWidth, todayKey } = chart;
  const status = task && getStatus(task, todayKey);
  const className = `gantt-row${branch ? ' is-branch' : ''}${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}`;
  return (
    <div
      role="row"
      id={domId}
      className={className}
      data-tour={task ? 'gantt.satir' : 'gantt.dal'}
      data-row={row.id}
      aria-rowindex={position}
      aria-level={row.depth + 1}
      aria-expanded={branch && !row.leaf ? row.open : undefined}
      aria-selected={task ? selected : undefined}
    >
      <div className="gantt-table" role="none" style={{ width: tableWidth, gridTemplateColumns: template }}>
        <div role="gridcell" data-tour="gantt.ad" className="gantt-name" style={{ paddingLeft: row.depth * 14 + (task ? 6 : 0) }}>
          {branch && (row.leaf
            ? <span className="plan-fold" />
            : <button type="button" tabIndex={-1} className="plan-fold" data-tour="gantt.katla" data-fold={row.id} aria-label={`${branch.name} dalını ${row.open ? 'kapat' : 'aç'}`}><Icons.ChevronDown size={14} aria-hidden="true" /></button>)}
          {task && <StatusIcon id={status.id} size={14} />}
          {branch?.kind === 'person' && <Avatar name={branch.name} person={branch.assignee.person} lookupPerson={false} size="sm" />}
          {branch?.kind === 'project' && <i className="gantt-project" style={{ background: projectColorVar(branch.name) }} />}
          {branch?.code && <span className="plan-code">{branch.code}</span>}
          <span title={branch?.name || task.task}>{branch?.name || task.task}</span>
        </div>
        {columns.map(({ key, align }) => (
          <div key={key} role="gridcell" className={align === 'end' ? 'is-end' : undefined}>
            {task ? taskCell(key, task, schedule, status.id === 'overdue') : branchCell(key, branch.summary)}
          </div>
        ))}
        <div role="gridcell" className="gantt-row-menu">
          {task && <button type="button" tabIndex={-1} className="plan-more" data-tour="gantt.islem" data-menu aria-label={`${task.task} eylemleri`} aria-haspopup="menu"><Icons.More size={16} aria-hidden="true" /></button>}
        </div>
      </div>
      <div
        role="gridcell"
        className="gantt-time"
        style={{ width: axis.width }}
        aria-label={task
          ? `${status.label}, plan ${dateRange(task.plannedStart, task.plannedFinish)}${task.targetFinish ? `, termin ${day(task.targetFinish)}` : ''}${schedule?.isCritical ? ', kritik yolda' : ''}`
          : `${branch.summary.total} görev${progressText(branch.summary, ' tamamlandı')}`}
      >
        {task
          ? <TaskMarks task={task} chart={chart} schedule={schedule} snapshot={snapshot} draft={draft} selected={selected} editable={editable} linked={linked} place={chart.placeOf(task)} />
          : <BranchMarks row={row} chart={chart} />}
      </div>
    </div>
  );
});
