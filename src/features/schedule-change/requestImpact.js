import { extractActualId } from '../../domain/identity/actualId.js';
import { depId, lagValueOf, relTypeOf } from '../../scheduling/dependencies/index.js';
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
 * Önerilen tarihlerin görülebilen sonuçları: yeni bitişten önce başlayan ardıl
 * görevler ve sorumluların yeni hedef gününe zaten düşen teslimleri. Görev
 * kullanıcının verisinde yoksa hiçbir şey söylenmez.
 */
export function scheduleImpact(request, tasks = []) {
  const task = requestedTask(request, tasks);
  if (!task) return null;
  const current = requestDates(request, 'original');
  const proposed = requestDates(request, 'proposed');
  const id = idOf(task.id);
  const open = tasks.filter((other) => other !== task && other.status !== 'done');
  const finishMoves = proposed.plannedFinish && proposed.plannedFinish !== current.plannedFinish;
  const targetMoves = proposed.targetFinish && proposed.targetFinish !== current.targetFinish;
  return {
    task,
    successors: finishMoves ? open.filter((other) => other.plannedStart && dayOf(other.plannedStart) <= dayOf(proposed.plannedFinish)
      && (other.deps || []).some((dependency) => idOf(depId(dependency)) === id && relTypeOf(dependency) === 'FS' && lagValueOf(dependency) >= 0)) : null,
    deliveries: targetMoves ? open.filter((other) => dayOf(other.targetFinish) === dayOf(proposed.targetFinish)
      && (other.assigneeIds || []).some((person) => (task.assigneeIds || []).includes(person))) : null
  };
}
