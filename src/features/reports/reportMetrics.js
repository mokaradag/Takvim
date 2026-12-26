import { PRIORITIES, resolvePriority } from '../../domain/constants/index.js';
import { addDays, diffDays } from '../../scheduling/dates/index.js';
import { getStatus, taskCompletionDate } from '../../scheduling/metrics/index.js';
import { byFinishMonth, groupBy, isLate, isOpen, percent, planStanding, projectComparison, partialProjectIds, measuredFinish, measurementDay } from '../dashboard/homeMetrics.js';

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
export function deliveryDelays(tasks, today) {
  return tasks.flatMap((task) => {
    const finish = measuredFinish(task, today);
    const target = finish && measurementDay(task.targetFinish);
    return target ? [{ task, days: Math.max(0, diffDays(finish, target)) }] : [];
  });
}

/**
 * Çevrim süresi: gerçekleşen başlangıçtan gerçekleşen bitişe takvim günü, iki gün
 * dahil. İki tarihi de bilinmeyen ya da bitişi başlangıcından önce olan iş
 * ortalamaya girmez.
 */
export function cycleTimes(tasks, today) {
  return tasks.flatMap((task) => {
    const finish = measuredFinish(task, today);
    const start = finish && measurementDay(task.actualStart);
    if (!start) return [];
    const days = diffDays(finish, start) + 1;
    return days >= 1 ? [{ task, days }] : [];
  });
}

const average = (values) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

/** Dönemin dört ölçüsü ve her birinin arkasındaki görevler. */
export function periodMeasures(tasks, today, shared = null) {
  const done = tasks.filter((task) => !isOpen(task));
  const open = tasks.filter(isOpen);
  const delays = shared?.delays ?? deliveryDelays(done, today);
  const onTimeRows = [];
  const lateRows = [];
  for (const row of delays) {
    if (row.days > 0) lateRows.push(row.task);
    else onTimeRows.push(row.task);
  }
  const cycles = shared?.cycles ?? cycleTimes(done, today);
  const ordered = [...cycles].sort((left, right) => right.days - left.days);
  const days = ordered.map((row) => row.days);
  const future = done.filter((task) => {
    const finish = measurementDay(taskCompletionDate(task));
    return finish && today && diffDays(finish, today) > 0;
  }).length;
  return {
    future,
    completion: { rate: rateOf(done.length, tasks.length), done, total: tasks.length },
    onTime: {
      rate: rateOf(onTimeRows.length, delays.length),
      excluded: done.length - delays.length, onTime: onTimeRows.length, total: delays.length, items: onTimeRows, late: lateRows
    },
    cycle: {
      average: average(days), shortest: days.at(-1) ?? null, longest: days[0] ?? null,
      items: ordered.map((row) => row.task),
      excluded: done.length - cycles.length
    },
    open: { items: open, late: open.filter((task) => isLate(task, today)) }
  };
}

/** Son `count` ayın zamanında teslim oranı ve ortalama çevrim süresi; veri gününden ileri bitişler ölçülmez. */
export function monthlyMeasures(tasks, today, count = 6, shared = null) {
  const upToToday = (rows) => rows.filter(({ task }) => {
    const finish = taskCompletionDate(task);
    return finish && diffDays(finish, today) <= 0;
  });
  const inMonths = (rows) => byFinishMonth(upToToday(rows), ({ task }) => taskCompletionDate(task), today, count);
  const cycles = inMonths(shared?.cycles ?? cycleTimes(tasks));
  return inMonths(shared?.delays ?? deliveryDelays(tasks)).map(({ date, items }, index) => ({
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
  const finishes = tasks.map((task) => measuredFinish(task, today)).filter(Boolean).map((value) => diffDays(value, start));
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
    const planned = measurementDay(task.plannedStart);
    const actual = measurementDay(task.actualStart);
    const finish = measuredFinish(task, today);
    if ((!planned && !actual) || (!isOpen(task) && !finish) || (finish && actual && actual > finish)) return [];
    const begins = diffDays(actual && (!planned || actual < planned) ? actual : planned, start);
    const running = ['in_progress', 'done'].includes(task.status) ? diffDays(actual || planned, start) : Infinity;
    return [{ begins, finish: finish ? diffDays(finish, start) : Infinity, running }];
  });
  return {
    future: placed.filter((task) => task.begins >= count).length,
    excluded: tasks.length - placed.length,
    days: Array.from({ length: count }, (_, offset) => {
      const day = { offset, date: addDays(start, offset), done: 0, progress: 0, todo: 0 };
      for (const task of placed) {
        if (task.begins > offset) continue;
        day[task.finish <= offset ? 'done' : task.running <= offset ? 'progress' : 'todo'] += 1;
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

/** Açık işlerin öncelik × durum tablosu; tek geçişte her görev bir kez sınıflandırılır. */
export function riskByState(tasks, today) {
  const priorities = Object.values(PRIORITIES).sort((left, right) => left.order - right.order);
  const rows = priorities.map((priority) => ({
    priority,
    cells: RISK_STATES.map((band) => ({ band, items: [] }))
  }));
  const byPriority = new Map(rows.map((row) => [row.priority.id, new Map(row.cells.map((cell) => [cell.band.id, cell.items]))]));
  for (const task of tasks) {
    if (!isOpen(task)) continue;
    const priorityId = resolvePriority(task.priority).id;
    const stateId = getStatus(task, today).id;
    byPriority.get(priorityId)?.get(stateId)?.push(task);
  }
  return rows;
}

/** Etiketlerin bütün görevlerdeki payı; boş etiket gerçek «Etiketsiz» etiketiyle çakışmaz. */
export function labelTotals(tasks, today) {
  const grouped = groupBy(tasks, (task) => String(task.keyword || '').trim());
  let emptyLabel = grouped.has('Etiketsiz') ? 'Etiket belirtilmemiş' : 'Etiketsiz';
  for (let i = 2; grouped.has(emptyLabel); i += 1) emptyLabel = `Etiket belirtilmemiş (${i})`;
  return [...grouped].map(([label, items]) => {
    const late = items.filter((task) => isLate(task, today));
    const done = items.filter((task) => !isOpen(task));
    return { id: label, label: label || emptyLabel, items, done, late, open: items.length - done.length, rate: percent(done.length, items.length) };
  }).sort((left, right) => right.open - left.open || right.items.length - left.items.length || left.label.localeCompare(right.label, 'tr'));
}

/** Projelerin yan yana karnesi: sağlık, karşılaştırılabilir plana göre fark, zamanında teslim ve çevrim süresi. */
export function projectScorecard(tasks, today, projects = [], missingProjects) {
  return projectComparison(tasks, today, projects, missingProjects).map((row) => {
    const delays = deliveryDelays(row.items, today);
    const cycles = cycleTimes(row.items, today);
    return {
      ...row,
      onTime: rateOf(delays.filter(({ days }) => days === 0).length, delays.length),
      delivered: delays.length,
      cycle: average(cycles.map(({ days }) => days)),
      cycleCount: cycles.length,
      cycleExcluded: row.done - cycles.length
    };
  });
}

/** Sayfa başındaki tek cümle: planın bugünkü yeri ile gerçekleşen. */
export function reportHeadline(tasks, today, projects, historyMissing = false) {
  if (historyMissing) return 'Geçmiş eksik olduğu için plan karşılaştırması yapılamıyor.';
  const partial = partialProjectIds(projects);
  if (tasks.some((task) => partial.has(String(task.projectId)))) return 'Kısmi erişim nedeniyle yalnızca görünür görevler gösteriliyor.';
  if (!tasks.length) return 'Bu kapsamda görev yok.';
  const { total, due, done, gap } = planStanding(tasks, today);
  if (!total) return 'Planlanan bitiş tarihi olan görev yok.';
  const place = gap === 0 ? 'plan tutuyor' : `${Math.abs(gap)} iş ${gap < 0 ? 'geride' : 'önde'}`;
  return `Plan %${percent(due, total)}, gerçekleşen %${percent(done, total)}: ${place}.`;
}
