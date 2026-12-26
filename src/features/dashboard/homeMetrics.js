import { ORGANIZATION_PATH_SEPARATOR, directorateKey, orgKeyLabel, organizationValue, unitKey } from '../../domain/organization/organizationHierarchy.js';
import { resolvePriority, PRIORITIES } from '../../domain/constants/index.js';
import { depId, finishStartBound, relTypeOf } from '../../scheduling/dependencies/index.js';
import { addDays, diffDays, endOfWeek, fmtISO, parseDate, startOfWeek } from '../../scheduling/dates/index.js';
import { meterCalendarScans, diffWorkingDays, holidayFor, isWorkingDay, resolveTaskCalendar, DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { taskCompletionDate } from '../../scheduling/metrics/index.js';
import { normalizeRecurrenceRule } from '../../scheduling/recurrence/index.js';
import { loadDayReader } from '../team/teamLoad.js';
import { taskCompletionRate } from '../../scheduling/metrics/taskCompletionRate.js';
import { STATUS_DISTRIBUTION_BUCKETS, selectStatusDistribution } from './statusDistribution.js';
import { assigneeKey, personIndexes, taskAssigneeEntries } from './workloadProjection.js';

/**
 * Ana sayfa bileşenlerinin saf hesapları.
 *
 * Her işlev görev kümesini dışarıdan alır ve yeni veri istemez. Tamamlanma günü
 * her yerde GERÇEKLEŞEN bitiştir; planlanan bitiş onun yerine geçmez.
 */

export const isOpen = (task) => task.status !== 'done';
export const isLate = (task, today) => isOpen(task) && Boolean(task.targetFinish) && diffDays(task.targetFinish, today) < 0;
export const isMilestone = (task) => Boolean(task.milestone || task.isMilestone);
export const percent = taskCompletionRate;
const byText = (left, right) => String(left).localeCompare(String(right), 'tr');

export function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const id = key(item);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(item);
  }
  return groups;
}

/** Son `count` yedi günlük dönem; sonuncusu bugünle biter. Termin ve tamamlanma aynı dönemde sayılır. */
export function weeklyDeliveries(tasks, today, count = 10) {
  const weeks = Array.from({ length: count }, (_, index) => {
    const end = addDays(today, (index - count + 1) * 7);
    return { end, start: addDays(end, -6), done: [], due: [] };
  });
  const place = (value, task, key) => {
    if (!value) return;
    const index = count - 1 - Math.floor(diffDays(today, value) / 7);
    if (index >= 0 && index < count) weeks[index][key].push(task);
  };
  for (const task of tasks) {
    place(measuredFinish(task, today), task, 'done');
    place(measurementDay(task.targetFinish), task, 'due');
  }
  return weeks;
}

/** Gecikme payına göre sağlık: %30 üzeri riskli, %10 üzeri dikkat. */
export function healthLevel(overdue, total) {
  const rate = total ? overdue / total : 0;
  if (rate > 0.3) return 'risk';
  return rate > 0.1 ? 'watch' : 'good';
}

// Üretilen ayırt edici ek, gerçek bir adla veya başka bir ekle çakışmamalıdır.
export function distinctRows(rows, hint) {
  const counts = new Map();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
  const used = new Set(counts.keys());
  const serial = new Map();
  return rows.map((row) => {
    if (counts.get(row.name) === 1) return row;
    const suffix = hint(row);
    const base = suffix ? `${row.name} (${suffix})` : row.name;
    let name = base;
    let index = serial.get(base) ?? 0;
    while (used.has(name)) name = `${base} · ${++index}`;
    serial.set(base, index);
    used.add(name);
    return { ...row, name };
  });
}

export const HEALTH_LABELS = Object.freeze({ risk: 'Riskli', watch: 'Dikkat', good: 'Yolunda' });
const HEALTH_ORDER = Object.freeze({ risk: 0, watch: 1, good: 2 });

/** Günlerin `origin` gününe uzaklığı. Aynı gün binlerce görevde yinelenir; her gün bir kez çözülür. */
export function dayDistances(origin) {
  const known = new Map();
  return (value) => {
    if (!known.has(value)) known.set(value, diffDays(value, origin));
    return known.get(value);
  };
}

/** Projenin gerçekleşen ve plana göre beklenen tamamlanma oranı. */
export function projectHealth(tasks, today) {
  const distance = dayDistances(today);
  const measurable = new Map();
  const canMeasure = (day) => {
    if (!measurable.has(day)) measurable.set(day, Boolean(measurementDay(day)));
    return measurable.get(day);
  };
  return [...groupBy(tasks, (task) => String(task.projectId ?? task.proje)).entries()].map(([id, items]) => {
    const overdue = items.filter((task) => isOpen(task) && task.targetFinish && distance(task.targetFinish) < 0);
    const comparable = items.filter((task) => canMeasure(task.plannedFinish || task.targetFinish));
    const comparableDone = comparable.filter((task) => !isOpen(task)).length;
    const expected = comparable.filter((task) => {
      const due = task.plannedFinish || task.targetFinish;
      return due && distance(due) <= 0;
    });
    const finishes = items.map((task) => task.plannedFinish).filter(Boolean).sort();
    return {
      id,
      name: items[0].proje || items[0].projectCode || 'Adsız proje',
      code: items[0].projectCode || null,
      items,
      open: items.filter(isOpen),
      overdue,
      done: items.filter((task) => !isOpen(task)).length,
      progress: percent(items.filter((task) => !isOpen(task)).length, items.length),
      comparableCount: comparable.length,
      comparableDone,
      gap: comparable.length ? comparableDone - expected.length : null,
      expectedCount: expected.length,
      expected: percent(expected.length, items.length),
      finish: finishes.at(-1) || null,
      health: healthLevel(overdue.length, items.length)
    };
  }).sort((left, right) => HEALTH_ORDER[left.health] - HEALTH_ORDER[right.health]
    || right.overdue.length - left.overdue.length
    || byText(left.name, right.name));
}

// İki yüzde de aynı karşılaştırılabilir görevlerden üretilir. Kısmi küme proje hükmü vermez.
export function projectComparison(tasks, today, projects, missingProjects) {
  const partialIds = partialProjectIds(projects);
  return projectHealth(tasks, today).map((row) => {
    const historyMissing = Boolean(missingProjects?.has(row.id));
    const partial = partialIds.has(row.id) || historyMissing;
    return {
      ...row, partial, historyMissing, gap: partial ? null : row.gap,
      progress: row.comparableCount ? percent(row.comparableDone, row.comparableCount) : null,
      expected: !historyMissing && row.comparableCount ? percent(row.expectedCount, row.comparableCount) : null
    };
  });
}

/**
 * Bitmemiş öncülü olan görevler. Öncül sayısına tamamlanmış öncüller girmez.
 * Gün payı yalnızca "bitince başla" ilişkisinde ve iki tarih de varken hesaplanır.
 */
export function dependencyRisks(tasks, workspaceTasks, today, projects = [], calendars = []) {
  return meterCalendarScans({ weeklyArithmetic: true, remainingDays: Infinity },
    () => indexedRisks(tasks, workspaceTasks, today, projects, calendars));
}

function indexedRisks(tasks, workspaceTasks, today, projects, calendars) {
  const byId = new Map(workspaceTasks.map((task) => [task.id, task]));
  return tasks.filter(isOpen).flatMap((task) => {
    const blocking = (task.deps || [])
      .map((dependency) => ({ dependency, predecessor: byId.get(depId(dependency)) }))
      .filter(({ predecessor }) => predecessor && predecessor.projectId === task.projectId && isOpen(predecessor));
    if (!blocking.length) return [];
    const calendar = resolveTaskCalendar(task, projects, calendars, homeCalendar(calendars));
    const links = blocking.map(({ dependency, predecessor }) => {
      const comparable = relTypeOf(dependency) === 'FS' && task.plannedStart && predecessor.plannedFinish;
      const ready = comparable && diffDays(predecessor.plannedFinish, today) > 0 ? predecessor.plannedFinish : fmtISO(today);
      const bound = comparable && finishStartBound(ready, dependency, calendar);
      return {
        predecessor,
        early: Boolean(bound && diffDays(task.plannedStart, bound) < 0),
        gapDays: bound ? diffWorkingDays(task.plannedStart, bound, calendar) : null
      };
    }).sort((left, right) => Number(right.early) - Number(left.early) || (left.gapDays ?? Infinity) - (right.gapDays ?? Infinity));
    return [{ task, ...links[0], blockingCount: blocking.length }];
  }).sort((left, right) => Number(right.early) - Number(left.early) || (left.gapDays ?? Infinity) - (right.gapDays ?? Infinity) || right.blockingCount - left.blockingCount);
}

/** Bugünün işi: teslim, başlangıç ve bugün süren planlı işler. Bir görev tek grupta görünür. */
export function todayPlan(tasks, today) {
  const open = tasks.filter(isOpen);
  const isToday = (value) => Boolean(value) && diffDays(value, today) === 0;
  const due = open.filter((task) => isToday(task.targetFinish));
  const rest = open.filter((task) => !due.includes(task) && !isLate(task, today));
  const starting = rest.filter((task) => isToday(task.plannedStart));
  const running = rest.filter((task) => !starting.includes(task) && task.plannedStart && task.plannedFinish
    && diffDays(task.plannedStart, today) < 0 && diffDays(task.plannedFinish, today) >= 0);
  return [
    { id: 'due', label: 'Bugün teslim', tasks: due },
    { id: 'starting', label: 'Bugün başlayan', tasks: starting },
    { id: 'running', label: 'Süren', tasks: running }
  ].filter((group) => group.tasks.length);
}

/** Yedi gün içinde başlaması planlanan, henüz başlamamış işler. */
export function startingSoon(tasks, today) {
  return tasks
    .filter((task) => isOpen(task) && task.status !== 'in_progress' && !task.actualStart && task.plannedStart
      && diffDays(task.plannedStart, today) >= 0 && diffDays(task.plannedStart, today) < 7)
    .sort((left, right) => String(left.plannedStart).localeCompare(String(right.plannedStart)));
}

/** Pazartesiden başlayan ay ızgarası: her günün teslimleri, tatili ve kilometre taşları. */
export function monthGrid(tasks, month, today, calendar) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = startOfWeek(first);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const byDay = groupBy(tasks.filter((task) => task.targetFinish), (task) => String(task.targetFinish).slice(0, 10));
  return Array.from({ length: diffDays(endOfWeek(last), start) + 1 }, (_, index) => {
    const date = addDays(start, index);
    const key = fmtISO(date);
    const items = byDay.get(key) || [];
    return {
      key,
      date,
      items,
      inMonth: date.getMonth() === month.getMonth(),
      today: diffDays(date, today) === 0,
      holiday: holidayFor(date, calendar),
      working: isWorkingDay(date, calendar),
      late: items.some((task) => isLate(task, today)),
      milestone: items.some(isMilestone)
    };
  });
}

export function openMilestones(tasks) {
  return tasks
    .filter((task) => isMilestone(task) && isOpen(task) && (task.targetFinish || task.plannedFinish || task.plannedStart))
    .map((task) => ({ task, date: task.plannedFinish || task.plannedStart || task.targetFinish }))
    .sort((left, right) => String(left.date).localeCompare(String(right.date)));
}

/** Tekrar serilerinin sıradaki açık yinelemesi. Seri kimliği şablon görevin kimliğidir. */
export function nextRecurrences(tasks) {
  const members = tasks.filter((task) => task.recurrenceParentId || normalizeRecurrenceRule(task.recurrence));
  return [...groupBy(members, (task) => String(task.recurrenceParentId || task.id)).values()].flatMap((items) => {
    const date = (task) => task.targetFinish || task.plannedFinish || task.plannedStart || '';
    const open = items.filter(isOpen).sort((left, right) => String(date(left)).localeCompare(String(date(right))));
    const rule = items.map((task) => normalizeRecurrenceRule(task.recurrence)).find(Boolean) || null;
    return open.length ? [{ task: open[0], date: date(open[0]) || null, rule, open: open.length, total: items.length }] : [];
  }).sort((left, right) => String(left.date || '9999').localeCompare(String(right.date || '9999')));
}

/**
 * Plan eğrisi: planlanan ve gerçekleşen bitişlerin birikimli sayısı.
 * Gerçekleşen eğri bugünde biter; ileri tarih için tahmin çizilmez.
 */
export function planCurve(tasks, today, points = 16) {
  const planned = tasks.map((task) => measurementDay(task.plannedFinish)).filter(Boolean).sort((a, b) => a - b);
  const actual = tasks.filter((task) => measurementDay(task.plannedFinish)).map((task) => measuredFinish(task, today)).filter(Boolean).sort((a, b) => a - b);
  if (planned.length < 2) return null;
  const first = actual.length && actual[0] < planned[0] ? actual[0] : planned[0];
  const start = first >= today ? addDays(today, -1) : first;
  const end = planned.at(-1) > today ? planned.at(-1) : today;
  const span = diffDays(end, start);
  if (span < 1) return null;
  const count = (dates, day) => dates.filter((date) => date <= day).length;
  const steps = Math.min(points, span + 1);
  const days = new Set(Array.from({ length: steps }, (_, index) => Math.round((index / (steps - 1 || 1)) * span)));
  const todayOffset = diffDays(today, start);
  if (todayOffset >= 0 && todayOffset <= span) days.add(todayOffset);
  return {
    start,
    end,
    span,
    todayOffset,
    plannedTotal: planned.length,
    points: [...days].sort((left, right) => left - right).map((offset) => {
      const day = addDays(start, offset);
      return { offset, date: day, planned: count(planned, day), actual: offset <= todayOffset ? count(actual, day) : null };
    })
  };
}

/**
 * Planlanan bitişi olan işlerin bugünkü durumu: bitmesi gereken ve biten.
 * Bitiş tarihi girilmemiş ya da ileri bir gün olan tamamlanmış iş de bitmiştir;
 * eğride yeri olmadığı için `offCurve` olarak ayrıca bildirilir ve geride sayılmaz.
 */
export function planStanding(tasks, today) {
  const planned = tasks.filter((task) => measurementDay(task.plannedFinish));
  const finished = planned.filter((task) => !isOpen(task));
  const due = planned.filter((task) => diffDays(task.plannedFinish, today) <= 0).length;
  return {
    total: planned.length,
    due,
    done: finished.length,
    gap: finished.length - due,
    offCurve: finished.filter((task) => !measuredFinish(task, today)).length,
    unplanned: tasks.length - planned.length
  };
}

/** Son `count` ay ve her birinde biten satırlar; satırın tarihi bir kez çözülür. */
export function byFinishMonth(rows, finishOf, today, count) {
  const months = Array.from({ length: count }, (_, index) => ({
    date: new Date(today.getFullYear(), today.getMonth() - (count - 1 - index), 1), items: []
  }));
  const first = today.getFullYear() * 12 + today.getMonth() - (count - 1);
  for (const row of rows) {
    const finish = parseDate(finishOf(row));
    months[finish.getFullYear() * 12 + finish.getMonth() - first]?.items.push(row);
  }
  return months;
}

/** Kısmi erişimli proje kimlikleri (yalnızca yetkili alt küme görünür). */
export function partialProjectIds(projects = []) {
  return new Set(
    (projects || [])
      .filter((project) => project && (project.accessLevel === 'PARTIAL' || project.schedulingCapability === 'SUPPRESSED_PARTIAL'))
      .map((project) => String(project.id))
  );
}

export function measurementDay(value) {
  if (!value) return null;
  if (typeof value !== 'string') {
    const date = parseDate(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  // Ölçüler takvim günüyle çalışır. Geçersiz günün sonraki aya taşınmasına izin verme.
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(day + 'T00:00:00');
  return date.getDate() === Number(day.slice(8)) ? date : null;
}

export function measuredFinish(task, today) {
  const finish = taskCompletionDate(task);
  const day = measurementDay(finish);
  return day && (!today || diffDays(day, today) <= 0) ? day : null;
}

/** Termini ve gerçekleşen bitişi bilinen işlerin zamanında teslim payı, son altı ay. */
export function onTimeDelivery(tasks, today, months = 6) {
  const known = tasks.filter((task) => measuredFinish(task, today) && measurementDay(task.targetFinish));
  const onTime = (task) => diffDays(task.actualFinish, task.targetFinish) <= 0;
  const rows = byFinishMonth(known, taskCompletionDate, today, months).map(({ date, items }) => (
    { date, items, onTime: items.filter(onTime), late: items.filter((task) => !onTime(task)) }
  ));
  const counted = rows.flatMap((row) => row.items);
  return { rows, total: counted.length, onTime: counted.filter(onTime).length, late: counted.filter((task) => !onTime(task)) };
}

export function labelBreakdown(tasks, today) {
  return [...groupBy(tasks.filter(isOpen), (task) => String(task.keyword || '').trim()).entries()]
    .map(([label, items]) => ({ id: label, label: label || 'Etiketsiz', items, late: items.filter((task) => isLate(task, today)) }))
    .sort((left, right) => right.items.length - left.items.length || byText(left.label, right.label));
}

export const URGENCY_BANDS = Object.freeze([
  Object.freeze({ id: 'late', label: 'Geciken' }),
  Object.freeze({ id: 'week', label: 'Bu hafta' }),
  Object.freeze({ id: 'next', label: 'Gelecek hafta' }),
  Object.freeze({ id: 'later', label: 'Sonra' }),
  Object.freeze({ id: 'none', label: 'Terminsiz' })
]);

function urgencyBand(task, today) {
  if (!task.targetFinish) return 'none';
  const days = diffDays(task.targetFinish, today);
  const weekEnd = diffDays(endOfWeek(today), today);
  if (days < 0) return 'late';
  if (days <= weekEnd) return 'week';
  return days <= weekEnd + 7 ? 'next' : 'later';
}

/** Açık işlerin öncelik × aciliyet tablosu; satırlar en yüksek öncelikten başlar. */
export function urgencyMatrix(tasks, today) {
  const cells = groupBy(tasks.filter(isOpen), (task) => `${resolvePriority(task.priority).id}:${urgencyBand(task, today)}`);
  return Object.values(PRIORITIES)
    .sort((left, right) => left.order - right.order)
    .map((priority) => ({
      priority,
      cells: URGENCY_BANDS.map((band) => ({ band, items: cells.get(`${priority.id}:${band.id}`) || [] }))
    }));
}

/** Önümüzdeki dört haftanın iş günlerinde teslim sayısı; tatile düşen teslim de görünür. */
export function deliveryDensity(tasks, today, calendar, days = 28) {
  const byDay = groupBy(tasks.filter((task) => isOpen(task) && task.targetFinish), (task) => String(task.targetFinish).slice(0, 10));
  return Array.from({ length: days }, (_, index) => addDays(today, index)).flatMap((date) => {
    const items = byDay.get(fmtISO(date)) || [];
    const working = isWorkingDay(date, calendar);
    return working || items.length ? [{ date, items, working }] : [];
  });
}

/** Açık işin planlanan bitişi ile birincil baz planın farkı; artı değer geriye kaymadır. */
export function baselineSlips(tasks, baselines = [], snapshots = []) {
  const primary = new Map(baselines.filter((baseline) => baseline.isPrimary).map((baseline) => [baseline.projectId, baseline.id]));
  const byTask = new Map(snapshots.map((snapshot) => [`${snapshot.taskId}|${snapshot.baselineId}`, snapshot]));
  return tasks.filter(isOpen).flatMap((task) => {
    const snapshot = byTask.get(`${task.id}|${primary.get(task.projectId)}`);
    return snapshot?.plannedFinish && task.plannedFinish
      ? [{ task, baseFinish: snapshot.plannedFinish, slipDays: diffDays(task.plannedFinish, snapshot.plannedFinish) }]
      : [];
  }).sort((left, right) => right.slipDays - left.slipDays);
}

/** Bolluğu en az olan açık işler. Hesabı geçerli olmayan projeler listeye girmez. */
export function floatRanking(tasks, schedule) {
  return tasks.filter(isOpen).flatMap((task) => {
    const float = schedule?.tasks?.[task.id]?.totalFloatDays;
    return Number.isFinite(float) ? [{ task, floatDays: float, critical: float <= 0 }] : [];
  }).sort((left, right) => left.floatDays - right.floatDays
    || String(left.task.plannedFinish || '9999').localeCompare(String(right.task.plannedFinish || '9999')));
}

/**
 * Kişilerin açık işleri: geciken, bu hafta teslim ve sonrası. İşi olmayan ekip
 * üyesi de satır alır. `personId` yalnızca kimliği bu kullanıcıya açıksa doludur.
 */
export function teamLoad(tasks, people, today, teamIds = null) {
  return loadBreakdown(tasks, people, today, teamIds).rows;
}

export function loadBreakdown(tasks, people, today, teamIds = null) {
  const weekEnd = diffDays(endOfWeek(today), today);
  let hiddenAssignedCount = 0;
  let unplacedLate = 0;
  const indexes = personIndexes(people);
  const rows = new Map();
  for (const task of tasks.filter(isOpen)) {
    const entries = taskAssigneeEntries(task, indexes);
    if (Number(task.assigneeCount) > entries.length) {
      hiddenAssignedCount += 1;
      if (!entries.some((person) => !teamIds || teamIds.has(person.id)) && isLate(task, today)) unplacedLate += 1;
    }
    for (const assignee of entries) {
      if (teamIds && !teamIds.has(assignee.id)) continue;
      if (!rows.has(assignee.key)) rows.set(assignee.key, { id: assignee.key, personId: assignee.id, name: assignee.name, person: assignee.person, items: new Set() });
      const row = rows.get(assignee.key);
      row.personId ??= assignee.id;
      row.items.add(task);
    }
  }
  for (const personId of teamIds || []) {
    const person = indexes.byId.get(String(personId));
    if (!person) continue;
    const key = assigneeKey(person);
    if (!rows.has(key)) rows.set(key, { id: key, personId, name: person.name, person, items: [] });
  }
  const ranked = [...rows.values()].map((row) => {
    const items = [...row.items];
    const late = [], week = [], rest = [];
    for (const task of items) {
      if (isLate(task, today)) late.push(task);
      else if (task.targetFinish && diffDays(task.targetFinish, today) <= weekEnd) week.push(task);
      else rest.push(task);
    }
    return { ...row, items, late, week, rest };
  }).sort((left, right) => right.items.length - left.items.length || byText(left.name, right.name));
  return { rows: ranked, hiddenAssignedCount, unplacedLate };
}

export function homeCalendar(calendars) {
  return calendars?.find((item) => item.isDefault) || (calendars?.length === 1 ? calendars[0] : DEFAULT_CALENDAR);
}

const AVAILABLE_WORKING_DAYS = 10;

/** Önümüzdeki on iş gününde en az iş taşıyanlar; araya giren tatil aralığı uzatır. */
export function availablePeople(load, today, projects, calendars, calendar = homeCalendar(calendars)) {
  let days = 0;
  for (let working = 0; working < AVAILABLE_WORKING_DAYS && days < 366; days += 1) {
    if (isWorkingDay(addDays(today, days), calendar)) working += 1;
  }
  const frame = { start: today, days, today: 0 };
  const daysOf = loadDayReader(frame, projects, calendars, calendar);
  const working = new Map();
  const mask = (source) => {
    if (!working.has(source)) working.set(source, Array.from({ length: days }, (_, day) => isWorkingDay(addDays(today, day), source)));
    return working.get(source);
  };
  return load.map((row) => {
    const daily = Array(days).fill(0);
    const masks = new Set([mask(calendar)]);
    for (const task of row.items) {
      const contributing = daysOf(task);
      if (!contributing.length) continue;
      masks.add(mask(resolveTaskCalendar(task, projects, calendars, calendar)));
      for (const day of contributing) daily[day] += 1;
    }
    const shared = [...masks];
    const free = daily.map((count, day) => count === 0 && shared.every((mask) => mask[day]));
    return { ...row, daily, free, freeDays: free.filter(Boolean).length };
  }).sort((left, right) => right.freeDays - left.freeDays || left.items.length - right.items.length || byText(left.name, right.name));
}

/** Müdürlüğü tanımsız kişinin birimi direktörlüğüyle birlikte ayırt edilir. */
function unitGroupKey(person) {
  const unit = organizationValue(person, 'unit');
  return unitKey(person) || (unit && [directorateKey(person), '', unit].join(ORGANIZATION_PATH_SEPARATOR));
}

/** Birimlerin açık işleri. Birden çok birimden sorumlusu olan iş, her birimde bir kez sayılır. */
export function unitLoad(load) {
  return [...groupBy(load, (row) => unitGroupKey(row.person)).entries()].map(([key, rows]) => {
    const unique = (field) => [...new Map(rows.flatMap((row) => row[field]).map((task) => [task.id, task])).values()];
    const items = unique('items');
    return {
      id: key || '—',
      name: key ? orgKeyLabel(key, 'unit') : 'Birimi tanımsız',
      people: rows.length,
      items,
      late: unique('late'),
      week: unique('week'),
      rest: unique('rest')
    };
  }).filter((unit) => unit.items.length)
    .sort((left, right) => right.items.length - left.items.length || byText(left.name, right.name));
}

/** Sayı kartları: beş kova birbirini dışlar, dördünün toplamı toplam göreve eşittir. */
export function numberCards({ tasks, today }) {
  const distribution = selectStatusDistribution(tasks, today);
  const items = Object.fromEntries(distribution.segments.map((segment) => [segment.id, segment.items]));
  const of = (id) => items[id] || [];
  const shares = STATUS_DISTRIBUTION_BUCKETS.map((bucket) => ({ id: bucket.id, share: percent(of(bucket.id).length, distribution.total) }));
  const lastWeek = of('done').filter((task) => {
    const finish = taskCompletionDate(task);
    const days = finish ? diffDays(finish, today) : null;
    return days != null && days <= 0 && days > -7;
  }).length;
  const oldest = of('overdue').reduce((days, task) => Math.max(days, -diffDays(task.targetFinish, today)), 0);
  const dueToday = of('in_progress').filter((task) => task.targetFinish && diffDays(task.targetFinish, today) === 0).length;
  const card = (id, label, note, about) => ({ id, label, items: of(id), note, about, parts: shares.filter((part) => part.id === id) });
  return [
    { id: 'all', label: 'Toplam görev', items: tasks, note: `%${distribution.completionRate} tamamlandı`, parts: shares, about: 'Seçili odaktaki açık ve tamamlanmış görevler. Tarih aralığı ve kurumsal süzgeç bu sayıyı daraltır.' },
    card('overdue', 'Geciken', oldest ? `En eskisi ${oldest} gün` : 'Geciken iş yok', 'Termini geçmiş ve hâlâ tamamlanmamış görevler.'),
    card('in_progress', 'Devam eden', dueToday ? `${dueToday} tanesi bugün teslim` : 'Bugün teslim yok', 'Üzerinde çalışılan ve termini geçmemiş görevler. Termini geçenler “Geciken” kartında sayılır; dört durum kartının toplamı her zaman toplam görev sayısına eşittir.'),
    card('todo', 'Yapılacak', `${startingSoon(of('todo'), today).length} tanesi yedi gün içinde başlıyor`, 'Henüz başlanmamış ve termini geçmemiş görevler.'),
    card('done', 'Tamamlanan', `Son 7 günde ${lastWeek}`, 'Durumu “Tamamlandı” olarak işaretlenmiş görevler.')
  ];
}
