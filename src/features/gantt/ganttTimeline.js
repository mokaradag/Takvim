import { diffDays, eachDay } from '../../scheduling/dates/index.js';

/** Zaman ekseni: günler, ölçek ve bir günün yatay yeri. */
export function ganttAxis({ start, end }, zoom) {
  const days = eachDay(start, end);
  return { start, days, zoom, width: days.length * zoom, x: (day) => diffDays(day, start) * zoom };
}

/** Uçlar dâhil gün aralığının eksene kırpılmış yeri; eksenin dışında genişlik sıfırdır. */
export function axisSpan(axis, start, finish) {
  const from = axis.x(start);
  const to = axis.x(finish) + axis.zoom;
  const x = Math.max(0, Math.min(from, axis.width));
  return { x, w: Math.max(x, Math.min(to, axis.width)) - x };
}

/** Planı çizilebilen görev; eksik tarih bugüne yakıştırılmaz. */
export const hasPlan = (task) => Boolean(task?.plannedStart && task?.plannedFinish);

/** Görevin çizelgedeki işareti: çubuk ya da günün ortasına konan kilometre taşı. */
export function taskMark(axis, task) {
  if (!hasPlan(task)) return null;
  if (!task.milestone) return axisSpan(axis, task.plannedStart, task.plannedFinish);
  const x = axis.x(task.plannedStart) + axis.zoom / 2;
  return x < 0 || x > axis.width ? { x: Math.min(Math.max(x, 0), axis.width), w: 0, point: true, hidden: true } : { x, w: 0, point: true };
}

/** Termin gününün sonu; eksenin dışındaysa `null`. */
export function dueLine(axis, task) {
  if (!task.targetFinish) return null;
  const x = axis.x(task.targetFinish) + axis.zoom;
  return x > 0 && x <= axis.width ? x : null;
}

/** Terminini geçmiş işin gecikmesi: çubuğun ya da terminin sonundan bugüne. */
export function overdueSpan(axis, task, mark, todayX) {
  const due = axis.x(task.targetFinish) + axis.zoom;
  const from = Math.max(due, mark ? mark.x + mark.w : 0, 0);
  const to = Math.min(todayX, axis.width);
  return to - from > 1 ? { x: from, w: to - from } : null;
}

/** Geniş tablo sola kayarak zaman eksenine en az 144 piksel bırakır. */
export const tableOverflow = (pane, width) => Math.max(0, width + 144 - pane.clientWidth);
