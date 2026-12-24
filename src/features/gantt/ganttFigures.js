import { diffWorkingDays, resolveTaskCalendar, withCalendarIndex } from '../../scheduling/calendars/index.js';
import { diffDays, fmt, fmtAxisDate, fmtISO, parseDate, isValidDate } from '../../scheduling/dates/index.js';
import { calculateTaskDateRange, getStatus } from '../../scheduling/metrics/index.js';
import { taskRollup } from '../../domain/selectors/wbsSelectors.js';
import { workingDays } from './ganttPlanChange.js';

/**
 * Çizelgenin kendiliğinden açıldığı gün aralığı. Baz plan aralığı ancak güncel plan
 * sınırın içinde kalıyorsa genişletir; yıllar önceki bir baz plan güncel planı eksenden
 * çıkaramaz, dışarıda kaldığı `truncated` ile bildirilir.
 */
export function ganttRange(tasks, snapshots, options) {
  const current = calculateTaskDateRange(tasks, options);
  if (!snapshots.length) return current;
  const wide = calculateTaskDateRange([...tasks, ...snapshots], options);
  const planned = tasks.some((task) => task.plannedStart && task.plannedFinish);
  const whole = wide.start <= current.start && wide.end >= current.end && (current.truncated || !wide.truncated);
  return !planned || whole ? wide : { ...current, truncated: true };
}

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

/**
 * Görev toplamlarının baz plan okuyucuları. Baz planı olan projeye sonradan eklenen
 * işin kendi kaydı yoktur, ama projenin bitişini o da belirler.
 */
export function baselineReaders(snapshots, tasks) {
  const projects = new Set(tasks.filter((task) => snapshots.has(task.id)).map((task) => String(task.projectId)));
  return {
    baselineFinishOf: (task) => snapshots.get(task.id)?.plannedFinish,
    inBaseline: (task) => projects.has(String(task.projectId))
  };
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
  const baseline = baselineReaders(snapshots, tasks);
  const total = taskRollup(tasks, schedules, { isLate: (task) => getStatus(task, todayKey).id === 'overdue', ...baseline });
  const finish = total.plannedFinish;
  const incomplete = tasks.some((task) => task.status !== 'done' && schedules[task.id]?.isCritical == null);
  const calendars = calendarOf && total.baselineFinish ? new Set(tasks.filter((item) => item.plannedStart && item.plannedFinish && baseline.inBaseline(item)).map(calendarOf)) : null;
  const mixed = calendars?.size > 1;
  const common = mixed ? null : calendars?.values().next().value || calendar;
  return {
    total: tasks.length, done: total.completedTaskCount, late: total.lateTaskCount,
    critical: total.openCriticalTaskCount, incomplete, finish,
    progress: tasks.length ? total.progress : null,
    variance: mixed ? 'Farklı takvimler' : varianceText(finishVariance(total.comparableFinish, total.baselineFinish, common))
  };
}
