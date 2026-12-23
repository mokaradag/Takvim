import { diffDays } from '../../scheduling/dates/index.js';
import { diffWorkingDays } from '../../scheduling/calendars/index.js';

const EMPTY = Object.freeze({ total: 0, direct: 0, done: 0, open: 0, late: 0, critical: 0, progress: null, start: null, finish: null, variance: null });

/**
 * Düğümün altındaki bütün görevlerden okunan değerler.
 * Görevi olmayan düğümde ilerleme, baz planı olmayanda sapma boştur; sıfır yazılmaz.
 * @param {object} rollup `selectWbsRollupIndex` toplamı
 */
export function wbsNodeFigures(rollup, calendar) {
  if (!rollup) return EMPTY;
  const { taskCount: total, completedTaskCount: done, plannedStart: start, plannedFinish: finish, baselineFinish } = rollup;
  return {
    total, done, start, finish,
    direct: rollup.directTaskCount,
    open: total - done,
    late: rollup.lateTaskCount,
    critical: rollup.openCriticalTaskCount,
    progress: total ? rollup.progress : null,
    variance: finish && baselineFinish ? diffWorkingDays(finish, baselineFinish, calendar) : null
  };
}

/** Bütün ağacın kapsadığı aralık; satırlardaki şeritler bu ölçekte çizilir. */
export function treeSpan(roots) {
  let start = null;
  let finish = null;
  for (const root of roots) {
    if (root?.plannedStart && (!start || root.plannedStart < start)) start = root.plannedStart;
    if (root?.plannedFinish && (!finish || root.plannedFinish > finish)) finish = root.plannedFinish;
  }
  return start && finish ? { start, finish, days: diffDays(finish, start) + 1 } : null;
}

/** Aralığın şeritteki yeri, yüzdeyle. */
export function spanPlace(span, start, finish) {
  const left = (diffDays(start, span.start) / span.days) * 100;
  return { left, width: Math.max(0.6, ((diffDays(finish, start) + 1) / span.days) * 100) };
}
