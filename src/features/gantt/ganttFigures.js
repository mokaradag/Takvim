import { diffWorkingDays, resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { diffDays, fmt, fmtAxisDate, fmtISO } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { selectPrimaryBaselineForProject } from '../../state/selectors/baselineSelectors.js';
import { taskRollup } from '../../domain/selectors/wbsSelectors.js';
import { workingDays } from './ganttPlanChange.js';

/** Projelerin birincil baz planındaki görev kayıtları: görev kimliği → kayıt. */
export function baselineSnapshots(projects = [], baselines = [], snapshots = []) {
  const primary = new Set(projects.map((project) => selectPrimaryBaselineForProject(baselines, project.id)?.id).filter(Boolean));
  return new Map(snapshots.filter((snapshot) => primary.has(snapshot.baselineId)).map((snapshot) => [snapshot.taskId, snapshot]));
}

export const dateRange = (start, finish, pattern = 'dd MMM yyyy') => (!start && !finish ? '—'
  : start && finish && fmtISO(start) === fmtISO(finish) ? fmt(finish, pattern) : `${start ? fmt(start, pattern) : '?'} – ${finish ? fmt(finish, pattern) : '?'}`);

/** Zaman ekseninin yanındaki kısa aralık; yılı eksen başlığı söyler. */
export const axisRange = (start, finish) => (start && finish && fmtISO(start) === fmtISO(finish) ? fmtAxisDate(finish) : `${fmtAxisDate(start)} – ${fmtAxisDate(finish)}`);

export const daysText = (count, unit = 'iş günü') => `${count} ${unit}`;

/** Baz plandan sapma, iş günüyle; karşılaştırılamıyorsa `null`. */
export function varianceText(days) {
  if (days == null) return null;
  if (!days) return 'Sapma yok';
  return `${daysText(Math.abs(days))} ${days > 0 ? 'geç' : 'erken'}`;
}

/** Bitişin baz plana göre farkı; artı değer gecikmedir. */
export function finishVariance(finish, baselineFinish, calendar) {
  return finish && baselineFinish ? diffWorkingDays(finish, baselineFinish, calendar) : null;
}

/** Tek görevin ipucunda ve ayrıntısında okunan değerleri. */
export function taskFigures(task, { schedule = null, snapshot = null, projects = [], calendars = [], todayKey }) {
  const calendar = resolveTaskCalendar(task, projects, calendars);
  const status = getStatus(task, todayKey);
  return {
    calendar,
    status,
    lateDays: status.id === 'overdue' ? diffDays(todayKey, task.targetFinish) : 0,
    duration: task.milestone || task.isMilestone ? null : workingDays(task.plannedStart, task.plannedFinish, calendar),
    variance: varianceText(finishVariance(task.plannedFinish, snapshot?.plannedFinish, calendar)),
    float: !schedule || !Number.isFinite(schedule.totalFloatDays) ? null
      : schedule.isCritical ? 'Kritik yolda' : daysText(schedule.totalFloatDays)
  };
}

/** Gösterilen bütün görevlerin toplamları; süzgeçten bağımsızdır. */
export function planTotals(tasks, { schedules = {}, snapshots = new Map(), calendar, calendarOf, todayKey }) {
  const total = taskRollup(tasks, schedules, {
    isLate: (task) => getStatus(task, todayKey).id === 'overdue',
    baselineFinishOf: (task) => snapshots.get(task.id)?.plannedFinish
  });
  const finish = total.plannedFinish;
  const incomplete = tasks.some((task) => task.status !== 'done' && schedules[task.id]?.isCritical == null);
  const calendars = calendarOf && total.baselineFinish ? new Set(tasks.map(calendarOf)) : null;
  const mixed = calendars?.size > 1;
  const common = mixed ? null : calendars?.values().next().value || calendar;
  return {
    total: tasks.length, done: total.completedTaskCount, late: total.lateTaskCount,
    critical: total.openCriticalTaskCount, incomplete, finish,
    progress: tasks.length ? total.progress : null,
    variance: mixed ? 'Farklı takvimler' : varianceText(finishVariance(finish, total.baselineFinish, common))
  };
}
