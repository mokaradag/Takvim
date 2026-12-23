import { extractActualId } from '../../domain/identity/actualId.js';
import { applyDependencyLag, depId, finishStartBound, relTypeOf } from '../../scheduling/dependencies/index.js';
import { moveToWorkingDay, resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { diffDays } from '../../scheduling/dates/index.js';
import { requestDates } from './scheduleChangePresentation.js';

const idOf = (value) => extractActualId(value) ?? value;
const dayOf = (value) => String(value || '').slice(0, 10);

/** Talebin görevi, kullanıcının zaten yetkili olduğu görevler arasında aranır; ek okuma yapılmaz. */
export function requestedTask(request, tasks = []) {
  if (!request?.taskId) return null;
  const id = idOf(request.taskId);
  return tasks.find((task) => idOf(task.id) === id) || null;
}

/**
 * Önerilen tarihlerin görülebilen sonuçları: bağımlılık sınırını aşan ardıl
 * görevler ve sorumluların yeni hedef gününe zaten düşen teslimleri. Görev
 * kullanıcının verisinde yoksa hiçbir şey söylenmez.
 */
export function scheduleImpact(request, tasks = [], projects = [], calendars = []) {
  const task = requestedTask(request, tasks);
  if (!task) return null;
  const current = requestDates(request, 'original');
  const proposed = requestDates(request, 'proposed');
  const id = idOf(task.id);
  const open = tasks.filter((other) => other !== task && other.status !== 'done');
  const startMoves = proposed.plannedStart !== current.plannedStart;
  const finishMoves = proposed.plannedFinish !== current.plannedFinish;
  const targetMoves = proposed.targetFinish && proposed.targetFinish !== current.targetFinish;
  const known = (item) => (item.assigneeIds?.length || 0) >= Math.max(item.assigneeCount || 0, item.sorumlu?.length || 0);
  const comparable = task.assigneeIds?.length && known(task) && open.every((other) =>
    dayOf(other.targetFinish) !== dayOf(proposed.targetFinish) || known(other));
  let incomplete = false;
  const successors = startMoves || finishMoves ? open.filter((other) =>
    (other.deps || []).some((dependency) => {
      if (idOf(depId(dependency)) !== id) return false;
      const type = relTypeOf(dependency);
      if (type[0] === 'S' ? !startMoves : !finishMoves) return false;
      const source = type[0] === 'S' ? proposed.plannedStart : proposed.plannedFinish;
      const target = type[1] === 'S' ? other.plannedStart : other.plannedFinish;
      const calendar = resolveTaskCalendar(other, projects, calendars);
      const lagged = source && type !== 'FS' && applyDependencyLag(source, dependency, calendar);
      const bound = type === 'FS' ? source && finishStartBound(source, dependency, calendar)
        : lagged && moveToWorkingDay(lagged, calendar, 1);
      if (!target || !bound) incomplete = true;
      return Boolean(target && bound && diffDays(target, bound) < 0);
    })) : null;
  return {
    task, successors, incomplete,
    deliveries: targetMoves && comparable ? open.filter((other) => dayOf(other.targetFinish) === dayOf(proposed.targetFinish)
      && (other.assigneeIds || []).some((person) => (task.assigneeIds || []).includes(person))) : null
  };
}
