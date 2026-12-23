import { diffWorkingDays, resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { diffDays, fmt, fmtAxisDate, fmtISO } from '../../scheduling/dates/index.js';
import { getGroupScheduleSummaries, getStatus } from '../../scheduling/metrics/index.js';
import { selectPrimaryBaselineForProject } from '../../state/selectors/baselineSelectors.js';
import { workingDays } from './ganttPlanChange.js';

/** Projelerin birincil baz planındaki görev kayıtları: görev kimliği → kayıt. */
export function baselineSnapshots(projects = [], baselines = [], snapshots = []) {
  const primary = new Set(projects.map((project) => selectPrimaryBaselineForProject(baselines, project.id)?.id).filter(Boolean));
  return new Map(snapshots.filter((snapshot) => primary.has(snapshot.baselineId)).map((snapshot) => [snapshot.taskId, snapshot]));
}

export const dateRange = (start, finish, pattern = 'dd MMM yyyy') => (!start && !finish ? '—'
  : fmtISO(start) === fmtISO(finish) ? fmt(finish, pattern) : `${start ? fmt(start, pattern) : '?'} – ${finish ? fmt(finish, pattern) : '?'}`);

/** Zaman ekseninin yanındaki kısa aralık; yılı eksen başlığı söyler. */
export const axisRange = (start, finish) => (fmtISO(start) === fmtISO(finish) ? fmtAxisDate(finish) : `${fmtAxisDate(start)} – ${fmtAxisDate(finish)}`);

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
    duration: task.milestone ? null : workingDays(task.plannedStart, task.plannedFinish, calendar),
    variance: varianceText(finishVariance(task.plannedFinish, snapshot?.plannedFinish, calendar)),
    float: !schedule || !Number.isFinite(schedule.totalFloatDays) ? null
      : schedule.isCritical ? 'Kritik yolda' : daysText(schedule.totalFloatDays)
  };
}

/** Gösterilen bütün görevlerin toplamları; süzgeçten bağımsızdır. */
export function planTotals(tasks, { schedules = {}, snapshots = new Map(), calendar, todayKey }) {
  let done = 0;
  let late = 0;
  let critical = 0;
  let finish = null;
  let baselineFinish = null;
  for (const task of tasks) {
    const status = getStatus(task, todayKey).id;
    if (status === 'done') done += 1;
    else if (schedules[task.id]?.isCritical) critical += 1;
    if (status === 'overdue') late += 1;
    if (task.plannedFinish && (!finish || task.plannedFinish > finish)) finish = task.plannedFinish;
    const before = snapshots.get(task.id)?.plannedFinish;
    if (before && (!baselineFinish || before > baselineFinish)) baselineFinish = before;
  }
  return {
    total: tasks.length, done, late, critical, finish,
    progress: getGroupScheduleSummaries([['plan', tasks]]).plan?.progress ?? null,
    variance: varianceText(finishVariance(finish, baselineFinish, calendar))
  };
}
