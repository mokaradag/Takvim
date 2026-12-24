import { diffWorkingDays, resolveTaskCalendar, withCalendarIndex } from '../../scheduling/calendars/index.js';
import { diffDays, fmt, fmtAxisDate, fmtISO, parseDate, isValidDate } from '../../scheduling/dates/index.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { taskRollup } from '../../domain/selectors/wbsSelectors.js';
import { workingDays } from './ganttPlanChange.js';

/** Projelerin birincil baz planındaki görev kayıtları: görev kimliği → kayıt. */
export function baselineSnapshots(projects = [], baselines = [], snapshots = [], tasks) {
  const pending = new Set(projects.map((project) => String(project.id)));
  const owners = new Map();
  for (const baseline of baselines) {
    const key = String(baseline.projectId);
    if (baseline.isPrimary && baseline.id != null && pending.delete(key)) owners.set(String(baseline.id), key);
  }
  const result = new Map();
  if (!owners.size) return result;
  const current = tasks && new Map(tasks.map((task) => [String(task.id), task]));
  for (const snapshot of snapshots) {
    const project = owners.get(String(snapshot.baselineId));
    const task = current?.get(String(snapshot.taskId));
    if (project && (!current || (task && String(task.projectId) === project))) result.set(task?.id ?? snapshot.taskId, snapshot);
  }
  return result;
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
  if (![finish, baselineFinish].every((value) => value && isValidDate(parseDate(value)) && fmtISO(value) === String(value).slice(0, 10))) return null;
  return withCalendarIndex(() => diffWorkingDays(finish, baselineFinish, calendar));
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
  const calendars = calendarOf && total.baselineFinish ? new Set(tasks.filter((item) => item.plannedFinish && snapshots.get(item.id)?.plannedFinish).map(calendarOf)) : null;
  const mixed = calendars?.size > 1;
  const common = mixed ? null : calendars?.values().next().value || calendar;
  return {
    total: tasks.length, done: total.completedTaskCount, late: total.lateTaskCount,
    critical: total.openCriticalTaskCount, incomplete, finish,
    progress: tasks.length ? Math.min(total.completedTaskCount < tasks.length ? 99 : 100, total.progress) : null,
    variance: mixed ? 'Farklı takvimler' : varianceText(finishVariance(total.comparableFinish, total.baselineFinish, common))
  };
}
