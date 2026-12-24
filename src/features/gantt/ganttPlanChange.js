import { calculatePlannedDurationDays } from '../../scheduling/plans/index.js';
import { diffDays } from '../../scheduling/dates/index.js';
import { resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { dependencyBreach, depId } from '../../scheduling/dependencies/index.js';

const same = (left, right) => (left?.slice(0, 10) || null) === (right?.slice(0, 10) || null);

/** Yamadan yalnızca gerçekten değişen plan tarihleri; değişiklik yoksa `null`. */
export function planDateChange(task, { plannedStart = task.plannedStart, plannedFinish = task.plannedFinish }) {
  const change = {};
  if (!same(plannedStart, task.plannedStart)) change.plannedStart = plannedStart;
  if (!same(plannedFinish, task.plannedFinish)) change.plannedFinish = plannedFinish;
  return Object.keys(change).length ? change : null;
}

export const workingDays = (start, finish, calendar) => calculatePlannedDurationDays({
  plannedStart: start?.slice(0, 10), plannedFinish: finish?.slice(0, 10), calendarId: calendar?.id
}, { calendars: calendar ? [calendar] : [], countByWeeks: true });

/**
 * Plan değişikliğinin görülebilen sonuçları. Yalnızca haber verir: hiçbir ardıl
 * görev kendiliğinden kaymaz, karar kullanıcınındır.
 *
 * @param {Map} taskById görünen görevler
 * @param {Map} successors `successorIndex` çıktısı
 * @returns `before`/`after`: iş günü; `pastDue`: yeni bitiş terminden sonra mı;
 *   `after`daki tarihlerle sınırını aşan `successors` ve sınırı aşılan `predecessors`
 */
export function planConsequences(task, change, { taskById, successors, projects = [], calendars = [] }) {
  const calendar = resolveTaskCalendar(task, projects, calendars);
  const next = { ...task, ...change };
  const milestone = Boolean(task.milestone || task.isMilestone);
  let unknown = (task.deps || []).some((dep) => !taskById.has(String(depId(dep))));
  const breaks = (dependency, predecessor, successor, rules) => {
    const breach = dependencyBreach(dependency, predecessor, successor, rules);
    if (breach == null) unknown = true;
    return breach === true;
  };
  return {
    before: milestone ? null : workingDays(task.plannedStart, task.plannedFinish, calendar),
    after: milestone ? null : workingDays(next.plannedStart, next.plannedFinish, calendar),
    pastDue: Boolean(next.targetFinish && next.plannedFinish && diffDays(next.plannedFinish, next.targetFinish) > 0),
    successors: (successors.get(String(task.id)) || [])
      .filter(({ task: other, dependency }) => other.status !== 'done'
        && breaks(dependency, next, other, resolveTaskCalendar(other, projects, calendars)))
      .map(({ task: other }) => other),
    predecessors: (task.deps || [])
      .map((dependency) => ({ dependency, other: taskById.get(String(depId(dependency))) }))
      .filter(({ dependency, other }) => other && breaks(dependency, other, next, calendar))
      .map(({ other }) => other),
    unknown
  };
}

/** Tarihlerin bu görevde çizelgeden değiştirilemeyişinin nedeni; değiştirilebiliyorsa `null`. */
export function planChangeBlock(task, access) {
  if (!access?.ok) return 'Bu görev salt okunur';
  if (!access.canControlSchedule) return 'Plan tarihleri proje yetkisi ister';
  if (task.recurrence) return 'Tekrarlayan görev, görev penceresinden değiştirilir';
  if (!task.plannedStart || !task.plannedFinish) return 'Plan tarihi yok; görev penceresinden girilir';
  return null;
}
