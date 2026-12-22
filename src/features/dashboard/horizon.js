import { isWorkingDay, resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { TR_MONTHS, addDays, diffDays, endOfWeek, parseDate, startOfWeek } from '../../scheduling/dates/index.js';

/**
 * Ana sayfa zaman şeridinin saf hesabı.
 *
 * Şerit geçen haftadan başlar ve beş hafta sürer: gecikenin nereden geldiği ve
 * yaklaşan ay aynı bakışta görünür. Konumlar şeridin başından itibaren gün
 * sayısıdır; çizim katmanı bunları yüzdeye çevirir.
 */
const WEEKS = 5;

/** "14–20 Ara", ay değişiyorsa "28 Ara–3 Oca". */
function weekLabel(monday) {
  const sunday = addDays(monday, 6);
  const month = (date) => TR_MONTHS[date.getMonth()];
  return month(monday) === month(sunday)
    ? `${monday.getDate()}–${sunday.getDate()} ${month(sunday)}`
    : `${monday.getDate()} ${month(monday)}–${sunday.getDate()} ${month(sunday)}`;
}

export function horizonFrame(today) {
  const start = startOfWeek(addDays(today, -7));
  return {
    start,
    days: WEEKS * 7,
    today: diffDays(today, start),
    weeks: Array.from({ length: WEEKS }, (_, index) => {
      const monday = addDays(start, index * 7);
      const current = index === 1;
      return { offset: index * 7, current, label: current ? 'Bu hafta' : weekLabel(monday) };
    })
  };
}

const offset = (value, frame) => (value ? diffDays(value, frame.start) : null);

/** Görevin şeritteki yeri. Bitiş günleri dahildir; bu yüzden çubuk ertesi gün sınırında biter. */
export function taskSpan(task, frame) {
  const done = task.status === 'done';
  const due = offset(task.targetFinish, frame);
  const start = offset(task.plannedStart, frame);
  const finish = offset(task.plannedFinish, frame);
  const planned = start != null && finish != null && finish >= start;
  return {
    done,
    from: planned ? start : null,
    to: planned ? finish + 1 : null,
    due: due == null ? null : due + 1,
    lateDays: !done && due != null && due < frame.today ? frame.today - due : 0,
    progress: Math.max(0, Math.min(100, Number(task.progress) || 0))
  };
}

/** Şeridin görünen aralığına kırpılmış yüzde konumu. */
export function clipToFrame(from, to, frame) {
  const left = Math.max(0, Math.min(frame.days, from));
  const right = Math.max(0, Math.min(frame.days, to));
  return { left: (left / frame.days) * 100, width: (Math.max(0, right - left) / frame.days) * 100 };
}

const isOpen = (task) => task.status !== 'done';
const byDue = (left, right) => String(left.targetFinish || '9999').localeCompare(String(right.targetFinish || '9999'));

export function sortByDue(tasks) {
  return [...tasks].sort(byDue);
}

const DUE_GROUPS = Object.freeze([
  { id: 'overdue', label: 'Geciken' },
  { id: 'today', label: 'Bugün' },
  { id: 'week', label: 'Bu hafta' },
  { id: 'next', label: 'Gelecek hafta' },
  { id: 'later', label: 'Sonra' },
  { id: 'none', label: 'Terminsiz' }
]);

function dueGroup(task, today) {
  if (!task.targetFinish) return 'none';
  const days = diffDays(task.targetFinish, today);
  const weekEnd = diffDays(endOfWeek(today), today);
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= weekEnd) return 'week';
  return days <= weekEnd + 7 ? 'next' : 'later';
}

/** Açık görevler, termine göre sıralı ve gruplu. `limit` toplam satır sınırıdır. */
export function dueGroups(tasks, today, limit = Infinity) {
  const visible = sortByDue(tasks.filter(isOpen)).slice(0, limit);
  return DUE_GROUPS
    .map((group) => ({ ...group, tasks: visible.filter((task) => dueGroup(task, today) === group.id) }))
    .filter((group) => group.tasks.length);
}

function isOverdue(task, today) {
  return isOpen(task) && Boolean(task.targetFinish) && diffDays(task.targetFinish, today) < 0;
}

/**
 * Açık işi olan kişiler: önce gecikeni olan, sonra en çok açık işi olan.
 * `teamIds` verildiğinde yalnızca o kişiler satır alır.
 */
export function personRows(tasks, people, today, teamIds = null) {
  const byPerson = new Map();
  for (const task of tasks) {
    if (!isOpen(task)) continue;
    for (const id of new Set((task.assigneeIds || []).map(String))) {
      if (teamIds && !teamIds.has(id)) continue;
      if (!byPerson.has(id)) byPerson.set(id, []);
      byPerson.get(id).push(task);
    }
  }
  const directory = new Map(people.map((person) => [String(person.id), person]));
  return [...byPerson.entries()]
    // Dizinde bulunmayan kişi adsız bir satır üretmez.
    .filter(([id]) => directory.has(id))
    .map(([id, owned]) => ({
      id,
      person: directory.get(id),
      name: directory.get(id).name,
      tasks: owned,
      overdue: owned.filter((task) => isOverdue(task, today)).length
    }))
    .sort((left, right) => right.overdue - left.overdue
      || right.tasks.length - left.tasks.length
      || left.name.localeCompare(right.name, 'tr'));
}

/** Projeler: önce gecikeni olan, sonra bitişi en yakın olan. */
export function projectRows(tasks, today) {
  const byProject = new Map();
  for (const task of tasks) {
    const id = String(task.projectId);
    if (!byProject.has(id)) byProject.set(id, []);
    byProject.get(id).push(task);
  }
  return [...byProject.entries()].map(([id, owned]) => {
    const starts = owned.map((task) => task.plannedStart).filter(Boolean).sort();
    const finishes = owned.map((task) => task.plannedFinish).filter(Boolean).sort();
    return {
      id,
      name: owned[0].proje || owned[0].projectCode || id,
      tasks: owned.filter(isOpen),
      total: owned.length,
      done: owned.filter((task) => !isOpen(task)).length,
      overdue: owned.filter((task) => isOverdue(task, today)).length,
      start: starts[0] || null,
      finish: finishes[finishes.length - 1] || null,
      milestones: owned.filter((task) => (task.milestone || task.isMilestone) && (task.plannedStart || task.plannedFinish))
    };
  }).sort((left, right) => right.overdue - left.overdue
    || String(left.finish || '9999').localeCompare(String(right.finish || '9999')));
}

/**
 * Kişinin iş günü başına taşıdığı açık görev sayısı. Görev, planlandığı her gün
 * sayılır; planı olmayan görev yalnızca termin gününde sayılır.
 */
export function dailyLoad(tasks, frame, projects = [], calendars = []) {
  const load = new Array(frame.days).fill(0);
  for (const task of tasks) {
    const span = taskSpan(task, frame);
    const from = span.from ?? (span.due == null ? null : span.due - 1);
    const to = span.to ?? span.due;
    if (from == null) continue;
    const calendar = resolveTaskCalendar(task, projects, calendars);
    for (let day = Math.max(0, from); day < Math.min(frame.days, to); day += 1) {
      if (isWorkingDay(addDays(frame.start, day), calendar)) load[day] += 1;
    }
  }
  return load;
}

export function horizonDate(frame, day) {
  return parseDate(addDays(frame.start, day));
}
