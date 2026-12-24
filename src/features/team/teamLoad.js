import {
  applyOrgSelection, createEmptyOrgFilter, departmentKey, directorateKey, orgKeyLabel, orgKeyParentLabel, organizationValue, unitKey
} from '../../domain/organization/organizationHierarchy.js';
import { isWorkingDay, resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { addDays, diffDays, fmtAxisDate, startOfWeek } from '../../scheduling/dates/index.js';

/**
 * Ekip sayfasının saf hesapları.
 *
 * Yük, bir kişinin AYNI iş gününde taşıdığı açık görev sayısıdır; haftanın
 * değeri o haftanın en dolu günüdür. Görev planlandığı her iş gününde sayılır.
 * Planı olmayan görev yalnızca termin gününde, planı geçmiş açık görev ise ilk
 * iş gününde sayılır: iş hâlâ yapılacaktır.
 */
export const LOAD_WEEKS = 8;

const isOpen = (task) => task.status !== 'done';
const byText = (left, right) => String(left || '').localeCompare(String(right || ''), 'tr');

export function loadFrame(today) {
  const start = startOfWeek(today);
  return {
    start,
    days: LOAD_WEEKS * 7,
    today: diffDays(today, start),
    weeks: Array.from({ length: LOAD_WEEKS }, (_, index) => {
      const monday = fmtAxisDate(addDays(start, index * 7));
      return {
        index,
        start: addDays(start, index * 7),
        label: ['Bu hafta', 'Gelecek'][index] || monday,
        title: ['Bu hafta', 'Gelecek hafta'][index] || `${monday} haftası`
      };
    })
  };
}

/** Görevin yük taşıdığı günler; takvim başına iş günleri bir kez hesaplanır. */
export function loadDayReader(frame, projects, calendars, fallback) {
  const workingDays = new Map();
  const workingOf = (calendar) => {
    if (!workingDays.has(calendar)) {
      const days = [];
      for (let day = frame.today; day < frame.days; day += 1) if (isWorkingDay(addDays(frame.start, day), calendar)) days.push(day);
      workingDays.set(calendar, days);
    }
    return workingDays.get(calendar);
  };
  const cache = new Map();
  return (task) => {
    if (!cache.has(task)) {
      const at = (value) => (value ? diffDays(value, frame.start) : null);
      const start = at(task.plannedStart);
      const finish = at(task.plannedFinish);
      const due = at(task.targetFinish);
      const planned = start != null && finish != null && finish >= start;
      const from = planned ? start : due;
      const to = planned ? finish : due;
      const working = from == null ? [] : workingOf(resolveTaskCalendar(task, projects, calendars, fallback));
      cache.set(task, to != null && to < frame.today ? working.slice(0, 1) : working.filter((day) => day >= from && day <= to));
    }
    return cache.get(task);
  };
}

/** Bugünden sonra aynı güne düşen iki ve daha çok teslim. */
function deliveryClashes(tasks, today) {
  const byDay = new Map();
  for (const task of tasks) {
    if (!task.targetFinish || diffDays(task.targetFinish, today) < 0) continue;
    const date = String(task.targetFinish).slice(0, 10);
    if (!byDay.has(date)) byDay.set(date, []);
    byDay.get(date).push(task);
  }
  return [...byDay].filter(([, items]) => items.length > 1).sort(([left], [right]) => byText(left, right)).map(([date, items]) => ({ date, items }));
}

/** Kişi başına gün gün yük, haftaların en dolu günü ve teslim çakışmaları. */
export function personLoad(tasks, frame, daysOf, today) {
  const daily = Array.from({ length: frame.days }, () => []);
  for (const task of tasks) for (const day of daysOf(task)) daily[day].push(task);
  const clashes = deliveryClashes(tasks, today);
  const weeks = frame.weeks.map(({ index }) => {
    const collisions = clashes.filter(({ date }) => Math.floor(diffDays(date, frame.start) / 7) === index);
    const days = daily.slice(index * 7, index * 7 + 7);
    const peak = Math.max(...days.map((items) => items.length));
    return {
      peak,
      items: [...new Set(days.flat())],
      clashes: collisions,
      clash: collisions[0] || null
    };
  });
  return { daily, weeks, clashes, peak: Math.max(...weeks.map((week) => week.peak)) };
}

/**
 * Haftaların en dolu gününde `belongs` işlerinin sayısı. Tepeye birden çok gün
 * ulaşıyorsa payın en yüksek olduğu gün okunur.
 */
export function peakShare({ weeks, daily }, belongs) {
  return weeks.map(({ peak }, index) => Math.max(0, ...daily.slice(index * 7, index * 7 + 7)
    .map((items) => (items.length === peak ? items.filter(belongs).length : 0))));
}

/** Yakın görevler: en yakın ilgili tarih, sonra görev adı. */
const upcomingDate = (task) => task.targetFinish || task.plannedFinish || '9999-12-31';
const byUpcoming = (left, right) => upcomingDate(left).localeCompare(upcomingDate(right)) || byText(left.task, right.task);

/** Bir kişinin göreve bağlı kimlikleri. Sicili olmayan eski kayıt ada göre bağlanır. */
export function tasksByPerson(tasks, people) {
  // Aynı adlı birden fazla kişi varsa iş bir sicile mal edilemez.
  const idsByName = new Map();
  for (const person of people) idsByName.set(person.name, [...(idsByName.get(person.name) || []), String(person.id)]);
  const map = new Map();
  for (const task of tasks) {
    const ids = (task.assigneeIds || []).length
      ? task.assigneeIds.map(String)
      : (task.sorumlu || []).flatMap((name) => idsByName.get(name)?.length === 1 ? idsByName.get(name) : []);
    for (const id of new Set(ids)) {
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(task);
    }
  }
  return map;
}

/** Kişi satırları ada, sonra sicile göre dizilir; tablo sıralaması kararlı olduğu için eşitlikte bu sıra kalır. */
export function teamRows({ people, tasks, projects, calendars, today, directory = people }) {
  const frame = loadFrame(today);
  const daysOf = loadDayReader(frame, projects, calendars);
  const owned = tasksByPerson(tasks, directory);
  return people.map((person) => {
    const all = (owned.get(String(person.id)) || []).sort(byUpcoming);
    const open = all.filter(isOpen);
    return {
      person,
      total: all.length,
      done: all.length - open.length,
      open,
      active: open.filter((task) => task.status === 'in_progress'),
      late: open.filter((task) => task.targetFinish && diffDays(task.targetFinish, today) < 0),
      upcomingSort: open.length ? `${upcomingDate(open[0])}|${open[0].task || ''}` : '',
      ...personLoad(open, frame, daysOf, today)
    };
  }).sort((left, right) => byText(left.person.name, right.person.name)
    || byText(left.person.employeeNo || left.person.id, right.person.employeeNo || right.person.id));
}

/** Hiç sorumlusu olmayan açık işler. Adı bu kullanıcıya kapalı sorumlu, sorumlu sayılır. */
export function unownedTasks(tasks) {
  return tasks.filter((task) => isOpen(task)
    && !Number(task.assigneeCount ?? 0) && !(task.assigneeIds || []).length && !(task.sorumlu || []).length)
    .sort(byUpcoming);
}

export function personSearchText(person) {
  return [
    person.name, person.employeeNo, person.username, person.role, person.team,
    ...['sector', 'directorate', 'department', 'unit'].map((field) => organizationValue(person, field))
  ].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR');
}

/** Sayfa kişinin kendi müdürlüğüyle, o yoksa direktörlüğüyle açılır; ikisi de yoksa bütün dizinle. */
export function ownOrgFilter(people, userId) {
  const own = people.find((person) => String(person.id) === String(userId));
  const empty = createEmptyOrgFilter();
  if (!own?.organization?.directorate) return empty;
  const department = departmentKey(own);
  return department
    ? applyOrgSelection(empty, 'department', department)
    : applyOrgSelection(empty, 'directorate', directorateKey(own));
}

export function teamUnitId(person) {
  if (!person) return '';
  const fallback = organizationValue(person, 'unit') || person.team || '';
  const parent = organizationValue(person, 'directorate');
  return unitKey(person) || (parent ? JSON.stringify([parent, fallback]) : fallback);
}

/** Satırları birime göre kümeler: önce kullanıcının birimi, sonra ada göre. Küme içindeki sıra korunur. */
export function groupByUnit(rows, ownUnit = '') {
  const groups = new Map();
  for (const row of rows) {
    const fallback = organizationValue(row.person, 'unit') || row.person.team || '';
    const parent = organizationValue(row.person, 'directorate');
    const id = teamUnitId(row.person);
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        name: unitKey(row.person) ? orgKeyLabel(id, 'unit') : fallback || 'Birimi tanımsız',
        parent: unitKey(row.person) ? orgKeyParentLabel(id, 'unit') : parent || '',
        rows: []
      });
    }
    groups.get(id).rows.push(row);
  }
  return [...groups.values()].sort((left, right) => Number(right.id === ownUnit && Boolean(ownUnit)) - Number(left.id === ownUnit && Boolean(ownUnit))
    || byText(left.name, right.name) || byText(left.id, right.id));
}

/** Birimin haftada süren işleri; birden çok sorumlusu olan iş bir kez sayılır. */
export function unitWeeks(rows) {
  return Array.from({ length: LOAD_WEEKS }, (_, index) => [...new Set(rows.flatMap((row) => row.weeks[index].items))]);
}
