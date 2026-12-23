import { taskCompletionRate } from './taskCompletionRate.js';
import { addDays, diffDays, fmtISO, isValidDate, parseDate, today } from '../dates/index.js';

let ganttDateRangeOverride = null;

/**
 * Gantt gün ekseninin en fazla kapsayabileceği TAKVİM günü (≈10 yıl).
 *
 * Aralık, en erken planlanan başlangıç ile en geç planlanan bitişten hiçbir üst
 * sınır olmadan türetiliyordu. Sunucu SQL'in 0001–9999 tarih aralığını kabul
 * ettiği için, yanlış yazılmış TEK bir yıl (`2926` yerine `2026`) on binlerce
 * gün üretiyor; Gantt görünümleri bu diziyi dört kez dolaşıp gün başına birer
 * öge oluşturduğu için sekme donuyor ya da belleği tüketiyordu. Bu, projeyi
 * açan HER kullanıcıyı etkiler.
 *
 * Sınır aşıldığında aralık kırpılır ve `truncated` ile bildirilir; görünüm
 * kullanıcıya aralığın kısaltıldığını söyleyebilir.
 */
export const MAX_GANTT_RANGE_DAYS = 3660;

function boundedRange(start, end) {
  const span = diffDays(end, start);
  // Aralık İKİ UÇU DA KAPSAR: `start`..`end` arası gün sayısı `span + 1`'dir.
  // `span <= MAX` kabul edilip bitiş `start + MAX` yapılsaydı eksen
  // MAX_GANTT_RANGE_DAYS + 1 gün çizerdi — sınırın kendisi bir gün aşılırdı.
  if (!Number.isFinite(span) || span < MAX_GANTT_RANGE_DAYS) return { start, end, truncated: false };
  return { start, end: addDays(start, MAX_GANTT_RANGE_DAYS - 1), truncated: true };
}

export function setGanttDateRangeOverride(range) {
  if (!range?.start || !range?.end) {
    ganttDateRangeOverride = null;
    return null;
  }
  const start = parseDate(range.start);
  const end = parseDate(range.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return ganttDateRangeOverride;
  ganttDateRangeOverride = boundedRange(start, end);
  return ganttDateRangeOverride;
}

export function clearGanttDateRangeOverride() {
  ganttDateRangeOverride = null;
}

export function taskPlannedDurationDays(task) {
  return Number.isFinite(task?.plannedDurationDays) ? Math.max(0, task.plannedDurationDays) : 0;
}

// Gantt görünümündeki eski adlandırma için geriye dönük uyum.
export const taskDurationDays = taskPlannedDurationDays;

export function calculateTaskDateRange(tasks, { paddingDays = 3, fallbackStart = today(), fallbackDays = 30 } = {}) {
  // Plan aralığı önceliklidir. Uzak bir termin planı görünümden çıkaramaz.
  const dates = new Map();
  const read = (value) => {
    if (!value) return null;
    if (!dates.has(value)) {
      const day = parseDate(value);
      const valid = isValidDate(day) && (typeof value !== 'string' || fmtISO(day) === value.slice(0, 10));
      dates.set(value, valid ? day : null);
    }
    return dates.get(value);
  };
  let min = null;
  let max = null;
  const deadlines = new Set();
  for (const task of tasks || []) {
    const start = read(task?.plannedStart);
    const end = read(task?.plannedFinish);
    if (start && end && end >= start) {
      if (!min || start < min) min = start;
      if (!max || end > max) max = end;
    }
    if (task?.targetFinish) deadlines.add(task.targetFinish);
  }
  const start = min ? addDays(min, -paddingDays) : parseDate(fallbackStart);
  const end = max ? addDays(max, paddingDays) : addDays(fallbackStart, fallbackDays);
  const range = boundedRange(start, end);
  if (range.truncated) return range;
  const earliest = addDays(end, 1 - MAX_GANTT_RANGE_DAYS);
  const latest = addDays(start, MAX_GANTT_RANGE_DAYS - 1);
  let first = start;
  let last = end;
  let truncated = false;
  for (const value of deadlines) {
    const due = read(value);
    if (!due) continue;
    if (due < earliest || due > latest) { truncated = true; continue; }
    if (due < first) first = due;
    if (due > last) last = due;
  }
  if (diffDays(last, first) >= MAX_GANTT_RANGE_DAYS) return { ...range, truncated: true };
  if (first !== start && diffDays(last, first) + paddingDays < MAX_GANTT_RANGE_DAYS) first = addDays(first, -paddingDays);
  if (last !== end && diffDays(last, first) + paddingDays < MAX_GANTT_RANGE_DAYS) last = addDays(last, paddingDays);
  return { start: first, end: last, truncated };
}

export function getTaskDateRange(tasks, options = {}) {
  if (ganttDateRangeOverride) return { ...ganttDateRangeOverride };
  return calculateTaskDateRange(tasks, options);
}

export function getGroupScheduleSummaries(groups) {
  const summaries = {};
  groups.forEach(([groupName, items]) => {
    const scheduled = items.filter((task) => !task.milestone && task.plannedStart && task.plannedFinish);
    if (!scheduled.length) {
      summaries[groupName] = null;
      return;
    }
    let start = parseDate(scheduled[0].plannedStart || scheduled[0].targetFinish);
    let end = parseDate(scheduled[0].plannedFinish || scheduled[0].targetFinish);
    let totalDuration = 0;
    let weightedProgress = 0;
    scheduled.forEach((task) => {
      const taskStart = parseDate(task.plannedStart);
      const taskEnd = parseDate(task.plannedFinish);
      if (taskStart < start) start = taskStart;
      if (taskEnd > end) end = taskEnd;
      const duration = taskPlannedDurationDays(task);
      const progress = task.progress != null ? task.progress : (task.status === 'done' ? 100 : 0);
      totalDuration += duration;
      weightedProgress += duration * progress;
    });
    summaries[groupName] = {
      start,
      end,
      // Bütün görevlerin süresi 0 olduğunda ağırlıklı ortalama tanımsızdır;
      // sabit 0 yazmak, hepsi tamamlanmış bir grubu %0 gösteriyordu. Bu durumda
      // AĞIRLIKSIZ ortalamaya düşülür.
      progress: totalDuration
        ? Math.round(weightedProgress / totalDuration)
        : Math.round(scheduled.reduce((sum, task) => (
          sum + (task.progress != null ? task.progress : (task.status === 'done' ? 100 : 0))
        ), 0) / scheduled.length),
      items: items.length,
      done: items.filter((task) => task.status === 'done').length
    };
  });
  return summaries;
}

/**
 * Tamamlanan bir görevin GERÇEKLEŞEN bitiş günü.
 *
 * Planlanan bitiş yedek olarak KULLANILMAZ. Plan bir niyettir: gelecek aya
 * planlanmış ama bugün bitirilen görev, plan tarihine yazıldığında eğriye
 * gelecek ay giriyor; gecikmiş bir plan ise görevi geçmişte bitmiş gibi
 * gösteriyordu. Gerçekleşen tarih yoksa görevin ne zaman bittiği BİLİNMİYORDUR
 * ve görev kronolojik ölçümlerin dışında bırakılır (sayısı ayrıca raporlanır).
 *
 * @returns {string|null} ISO tarih ya da `null`
 */
export function taskCompletionDate(task) {
  if (!task || task.status !== 'done') return null;
  return task.actualFinish || null;
}

/** Gerçekleşen bitişi olmayan tamamlanmış görev sayısı. */
export function countUnknownCompletionDates(tasks) {
  return (tasks || []).filter((task) => task?.status === 'done' && !task.actualFinish).length;
}

export function getStatus(task, referenceDate = today()) {
  if (task.status === 'done') return { id: 'done', label: 'Tamamlandı', cls: 'status-done' };
  if (task.targetFinish && diffDays(task.targetFinish, referenceDate) < 0) return { id: 'overdue', label: 'Geciken', cls: 'status-overdue' };
  if (task.status === 'in_progress') return { id: 'in_progress', label: 'Devam ediyor', cls: 'status-progress' };
  return { id: 'todo', label: 'Yapılacak', cls: 'status-todo' };
}

export function selectTaskStats(tasks, referenceDate = today()) {
  const done = tasks.filter((task) => task.status === 'done').length;
  const inProgress = tasks.filter((task) => task.status === 'in_progress').length;
  const todo = tasks.filter((task) => !task.status || task.status === 'todo').length;
  const overdue = tasks.filter(
    (task) => task.status !== 'done' && task.targetFinish && diffDays(task.targetFinish, referenceDate) < 0
  ).length;
  return {
    total: tasks.length,
    active: inProgress + todo,
    inProgress,
    todo,
    done,
    overdue,
    compRate: taskCompletionRate(done, tasks.length)
  };
}
