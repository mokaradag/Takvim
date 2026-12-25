import { PRIORITIES, resolvePriority } from '../../domain/constants/index.js';
import { addDays, diffDays } from '../../scheduling/dates/index.js';
import { getStatus, taskCompletionDate } from '../../scheduling/metrics/index.js';
import { byFinishMonth, groupBy, isLate, isOpen, percent, planStanding, projectHealth } from '../dashboard/homeMetrics.js';

/**
 * Raporların saf hesapları.
 *
 * Bilinmeyen değer sıfır sayılmaz: paydası olmayan oran ve ortalama `null` döner,
 * dışarıda kalan görev sayısı ayrıca bildirilir. Tamamlanma günü her yerde
 * GERÇEKLEŞEN bitiştir.
 */

/** Oran; paydası yoksa hesaplanamaz ve `null` döner. */
export const rateOf = (part, total) => (total ? percent(part, total) : null);

/** Termini ve gerçekleşen bitişi bilinen teslimlerin kaç gün geç kaldığı; erken ve zamanında olan 0'dır. */
export function deliveryDelays(tasks) {
  return tasks.flatMap((task) => {
    const finish = taskCompletionDate(task);
    return finish && task.targetFinish ? [{ task, days: Math.max(0, diffDays(finish, task.targetFinish)) }] : [];
  });
}

/**
 * Çevrim süresi: gerçekleşen başlangıçtan gerçekleşen bitişe takvim günü, iki gün
 * dahil. İki tarihi de bilinmeyen ya da bitişi başlangıcından önce olan iş
 * ortalamaya girmez.
 */
function cycleTimes(tasks) {
  return tasks.flatMap((task) => {
    const finish = taskCompletionDate(task);
    if (!finish || !task.actualStart) return [];
    const days = diffDays(finish, task.actualStart) + 1;
    return days >= 1 ? [{ task, days }] : [];
  });
}

const average = (values) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

/** Dönemin dört ölçüsü ve her birinin arkasındaki görevler. */
export function periodMeasures(tasks, today) {
  const done = tasks.filter((task) => !isOpen(task));
  const open = tasks.filter(isOpen);
  const delays = deliveryDelays(tasks);
  const late = delays.filter((row) => row.days > 0);
  const cycles = cycleTimes(tasks);
  const days = cycles.map((row) => row.days);
  return {
    completion: { rate: rateOf(done.length, tasks.length), done, total: tasks.length },
    onTime: {
      rate: rateOf(delays.length - late.length, delays.length),
      onTime: delays.length - late.length, total: delays.length, late: late.map((row) => row.task)
    },
    cycle: {
      average: average(days), shortest: Math.min(...days), longest: Math.max(...days),
      items: [...cycles].sort((left, right) => right.days - left.days).map((row) => row.task),
      excluded: done.length - cycles.length
    },
    open: { items: open, late: open.filter((task) => isLate(task, today)) }
  };
}

/** Son `count` ayın zamanında teslim oranı ve ortalama çevrim süresi; o ay biten iş yoksa değer `null`dır. */
export function monthlyMeasures(tasks, today, count = 6) {
  const inMonths = (rows) => byFinishMonth(rows, ({ task }) => taskCompletionDate(task), today, count);
  const cycles = inMonths(cycleTimes(tasks));
  return inMonths(deliveryDelays(tasks)).map(({ date, items }, index) => ({
    month: date,
    onTime: rateOf(items.filter((row) => row.days === 0).length, items.length),
    cycle: average(cycles[index].items.map((row) => row.days))
  }));
}

/** Haftalık dönemlerin ortalama teslimi; haftada birden az iş sıfır görünmesin diye tek ondalıkla. */
export const weeklyAverage = (weeks) => Math.round((weeks.reduce((sum, week) => sum + week.done.length, 0) / weeks.length) * 10) / 10;

/** Son `count` günün her birine kadar tamamlanmış işlerin birikimli sayısı (`points`) ve o günlerde biten iş (`finished`). */
export function completionCurve(tasks, today, count = 30) {
  const start = addDays(today, 1 - count);
  const finishes = tasks.map(taskCompletionDate).filter(Boolean).map((value) => diffDays(value, start));
  return {
    finished: finishes.filter((finish) => finish >= 0 && finish < count).length,
    points: Array.from({ length: count }, (_, offset) => ({
      offset,
      date: addDays(start, offset),
      done: finishes.filter((finish) => finish <= offset).length
    }))
  };
}

/**
 * Birikimli akış: planı başlamış görevlerin son `count` gündeki dağılımı.
 *
 * Görevin geçmiş durumu saklanmadığı için her gün bugünkü durumdan ve
 * tarihlerden kurulur. Başlangıcı bilinmeyen görev "bugün başlamış", bitiş tarihi
 * bilinmeyen tamamlanmış görev "sürüyor" sayılmaz; ikisi de dışarıda kalır.
 */
export function cumulativeFlow(tasks, today, count = 14) {
  const start = addDays(today, 1 - count);
  const placed = tasks.flatMap((task) => {
    const begins = task.plannedStart ? diffDays(task.plannedStart, start) : NaN;
    const finish = taskCompletionDate(task);
    if (!Number.isFinite(begins) || (!isOpen(task) && !finish)) return [];
    return [{ begins, finish: finish ? diffDays(finish, start) : Infinity, running: ['in_progress', 'done'].includes(task.status) }];
  });
  return {
    excluded: tasks.length - placed.length,
    days: Array.from({ length: count }, (_, offset) => {
      const day = { offset, date: addDays(start, offset), done: 0, progress: 0, todo: 0 };
      for (const task of placed) {
        if (task.begins > offset) continue;
        day[task.finish <= offset ? 'done' : task.running ? 'progress' : 'todo'] += 1;
      }
      return day;
    })
  };
}

const RISK_STATES = Object.freeze([
  Object.freeze({ id: 'todo', label: 'Yapılacak' }),
  Object.freeze({ id: 'in_progress', label: 'Devam eden' }),
  Object.freeze({ id: 'overdue', label: 'Geciken' })
]);

/** Açık işlerin öncelik × durum tablosu; satırlar en yüksek öncelikten başlar. */
export function riskByState(tasks, today) {
  const open = tasks.filter(isOpen);
  return Object.values(PRIORITIES).sort((left, right) => left.order - right.order).map((priority) => {
    const items = open.filter((task) => resolvePriority(task.priority).id === priority.id);
    return { priority, cells: RISK_STATES.map((band) => ({ band, items: items.filter((task) => getStatus(task, today).id === band.id) })) };
  });
}

/** Etiketlerin bütün görevlerdeki payı; en çok açık iş taşıyan etiket başta gelir. */
export function labelTotals(tasks, today) {
  return [...groupBy(tasks, (task) => String(task.keyword || '').trim())].map(([label, items]) => {
    const late = items.filter((task) => isLate(task, today));
    const done = items.filter((task) => !isOpen(task));
    return { id: label, label: label || 'Etiketsiz', items, done, late, open: items.length - done.length, rate: percent(done.length, items.length) };
  }).sort((left, right) => right.open - left.open || right.items.length - left.items.length || left.label.localeCompare(right.label, 'tr'));
}

/** Projelerin yan yana karnesi: sağlık, plana göre fark, zamanında teslim ve çevrim süresi. */
export function projectScorecard(tasks, today) {
  return projectHealth(tasks, today).map((row) => {
    const { onTime, cycle } = periodMeasures(row.items, today);
    return { ...row, gap: row.done - row.expectedCount, onTime: onTime.rate, delivered: onTime.total, cycle: cycle.average };
  });
}

/** Sayfa başındaki tek cümle: planın bugünkü yeri ile gerçekleşen. */
export function reportHeadline(tasks, today) {
  if (!tasks.length) return 'Bu kapsamda görev yok.';
  const { total, due, done, gap } = planStanding(tasks, today);
  if (!total) return 'Planlanan bitiş tarihi olan görev yok.';
  const place = gap === 0 ? 'plan tutuyor' : `${Math.abs(gap)} iş ${gap < 0 ? 'geride' : 'önde'}`;
  return `Plan %${percent(due, total)}, gerçekleşen %${percent(done, total)}: ${place}.`;
}
