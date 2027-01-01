import { taskCalendarDate } from '../../domain/calendar/taskCalendarDate.js';
import { addDays, fmtISO, isValidDate, parseDate } from '../../scheduling/dates/index.js';

/**
 * Takvimin düzenleri. Termin ve Renkli görevi tek gününde, Plan ise planlanan
 * başlangıcından planlanan bitişine kadar kesintisiz gösterir; iki tarih kuralı
 * birbirinin yerine geçmez.
 */
export const CALENDAR_VIEWS = Object.freeze([
  Object.freeze({ id: 'termin', label: 'Termin', icon: 'CalendarMonth' }),
  Object.freeze({ id: 'plan', label: 'Plan', icon: 'CalendarRange' }),
  Object.freeze({ id: 'renkli', label: 'Renkli', icon: 'Palette' })
]);

export const resolveCalendarView = (value) => (CALENDAR_VIEWS.some((view) => view.id === value) ? value : 'termin');

/**
 * Kayıttaki tarihin takvim günü (`YYYY-MM-DD`).
 *
 * Saat taşıyan değer gününe iner. Taşan tarih elenir: `2026-02-30` ayrıştırılınca
 * sessizce 2 Mart olur ve görev yanlış günde görünürdü.
 */
export function dayKey(value) {
  if (!value) return null;
  const parsed = parseDate(value);
  if (!isValidDate(parsed)) return null;
  const key = fmtISO(parsed);
  const supplied = typeof value === 'string' ? value.slice(0, 10) : key;
  return /^\d{4}-\d{2}-\d{2}$/.test(supplied) && supplied !== key ? null : key;
}

/** Görevlerin takvimdeki aralıkları ve tarihi olmadığı için görünmeyenlerin sayısı. */
export function calendarSpans(tasks = [], view = 'termin') {
  const spans = [];
  let undated = 0;
  for (const task of tasks) {
    const start = view === 'plan' ? dayKey(task.plannedStart) || dayKey(task.plannedFinish) : dayKey(taskCalendarDate(task));
    const end = view === 'plan' ? dayKey(task.plannedFinish) || start : start;
    if (!start) undated += 1;
    else spans.push({ task, start, finish: end < start ? start : end });
  }
  return { spans, undated };
}

// Karşılaştırıcı bir kez kurulur; her çiftte `localeCompare` yoğun ayda sıralamayı yavaşlatıyordu.
const byName = new Intl.Collator('tr').compare;

export const orderCalendarSpans = (left, right) => (left.task.status === 'done') - (right.task.status === 'done')
  || (left.start < right.start ? -1 : left.start > right.start ? 1 : 0)
  || (left.finish > right.finish ? -1 : left.finish < right.finish ? 1 : 0)
  || byName(String(left.task.task || ''), String(right.task.task || ''))
  || String(left.task.id).localeCompare(String(right.task.id));

/** Aralıkları, verilen günlere değenlerle sınırlar; açık işler ve erken başlayanlar öndedir. */
export const spansBetween = (spans, first, last) => spans.filter((span) => span.start <= last && span.finish >= first).sort(orderCalendarSpans);

/**
 * Bir haftanın yerleşimi: her aralık, boş kaldığı ilk şeride oturur.
 *
 * @param {object[]} spans `spansBetween` sırasında aralıklar
 * @param {string} weekStart haftanın pazartesi günü
 * @param {number} limit çizilecek şerit sayısı; sığmayan iş günün `hidden` sayısına girer
 */
export function layoutWeek(spans, weekStart, limit) {
  const days = new Map(Array.from({ length: 7 }, (_, index) => [fmtISO(addDays(weekStart, index)), index]));
  const weekEnd = fmtISO(addDays(weekStart, 6));
  const lanes = [];
  const total = Array(7).fill(0);
  const hidden = Array(7).fill(0);
  const segments = [];
  for (const span of spans) {
    if (span.start > weekEnd || span.finish < weekStart) continue;
    const from = days.get(span.start) ?? 0;
    const to = days.get(span.finish) ?? 6;
    for (let day = from; day <= to; day += 1) total[day] += 1;
    let lane = lanes.findIndex((days) => days.slice(from, to + 1).every((busy) => !busy));
    if (lane < 0) lane = lanes.length;
    if (lane >= limit) {
      for (let day = from; day <= to; day += 1) hidden[day] += 1;
      continue;
    }
    lanes[lane] ||= Array(7).fill(false);
    lanes[lane].fill(true, from, to + 1);
    segments.push({ task: span.task, from, to, lane, before: span.start < weekStart, after: span.finish > weekEnd });
  }
  return { segments, total, hidden };
}
