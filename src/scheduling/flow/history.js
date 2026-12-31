import { parseDate, fmtISO, isValidDate } from '../dates/index.js';
import { DEFAULT_CALENDAR, isWorkingDay } from '../calendars/index.js';

/**
 * Görev kayıtlarından akış geçmişi: iş ne zaman geldi, ne zaman bitti, termini neydi?
 *
 * Karar Destek'in bütün hesapları bu geçmişten çıkar; öncül-ardıl ilişkisi ya da
 * süre tahmini gerekmez. Günler bugüne göre tam sayıdır: bugün 0, dün -1.
 *
 * Kayıtların anlatamadıkları gizlenmez, `quality` içinde sayılır: silinen görev
 * yüklemede yoktur, yeniden açılan görevin eski bitişi tutulmaz, değiştirilen
 * terminin ilk hâli bilinmez, bitiş günü yazılmamış tamamlanmış görev haftaya
 * yerleştirilemez.
 */

/** Yüklenen geçmiş bir yıldır (bkz. recentTaskCutoff); pencere bu sınırın içinde kalır. */
export const HISTORY_WEEKS = 52;
export const HISTORY_START = 1 - HISTORY_WEEKS * 7;

const DAY_MS = 86400000;
let formatter;

/** Oluşturma anının Türkiye günü; `parseDate` anı yerel güne kırptığı için burada kullanılmaz. */
function createdDay(value) {
  if (!value) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  formatter ??= new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_CALENDAR.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Takvim gününü bugüne göre tam sayıya çevirir; okunamayan gün `null` olur. */
export function dayReader(today) {
  const origin = parseDate(today);
  const base = Date.UTC(origin.getFullYear(), origin.getMonth(), origin.getDate());
  return (value) => {
    if (!value || !Number.isFinite(base)) return null;
    const date = parseDate(value);
    if (!isValidDate(date) || (typeof value === 'string' && fmtISO(date) !== value.slice(0, 10))) return null;
    return (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - base) / DAY_MS;
  };
}

/** İş günü sayacının kapsadığı aralık; dışına taşan gün uçtaki değeri alır. */
export const COUNTED_FROM = -800;
const COUNTED_TO = 800;

/**
 * Güne kadar geçen iş günü sayısı. Kalan süre iş günüyle ölçülür: cuma günü
 * "pazartesiye üç gün var" demek, bir iş günü kaldığını gizler.
 */
export function workdayCounter(today, calendar = DEFAULT_CALENDAR) {
  const origin = parseDate(today);
  const counts = new Int32Array(COUNTED_TO - COUNTED_FROM + 1);
  let count = 0;
  for (let day = COUNTED_FROM; day <= COUNTED_TO; day += 1) {
    if (isWorkingDay(new Date(origin.getFullYear(), origin.getMonth(), origin.getDate() + day), calendar)) count += 1;
    counts[day - COUNTED_FROM] = count;
  }
  return (day) => counts[Math.min(COUNTED_TO, Math.max(COUNTED_FROM, day)) - COUNTED_FROM];
}

/** `from` ile `to` arasındaki iş günü sayısı, iki gün dahil. */
export const workdaysBetween = (workday, from, to) => workday(to) - workday(from - 1);

const isSeries = (task) => Boolean(task.recurrence || task.recurrenceParentId || task.recurrenceOccurrenceDate);

/**
 * İşin geldiği gün. Yinelenen işin bütün tekrarları tek seferde oluşturulur;
 * tekrar, oluşturulduğu gün değil kendi günü geldiğinde iş yükü olur. Bitmiş iş
 * bittiği günden sonra gelmiş sayılamaz.
 */
function scheduledDay(task, created, read) {
  const planned = isSeries(task) ? read(task.recurrenceOccurrenceDate) ?? read(task.plannedStart) : null;
  return planned == null ? created : Math.max(planned, created ?? planned);
}

/**
 * @param {Array<object>} tasks yetkili görevler
 * @param {Date|string} today değerlendirme günü
 * @returns {{items: Array<object>, quality: object}}
 *   `items`: `{task, created, arrival, finish, due, planned}`; `finish` yoksa iş açıktır,
 *   `arrival > 0` olan iş henüz gelmemiş bir tekrardır.
 */
export function flowHistory(tasks, today) {
  const read = dayReader(today);
  const quality = { total: 0, milestones: 0, undatedFinish: 0, undatedArrival: 0, withoutDue: 0, open: 0, hiddenAssignees: 0 };
  const items = [];
  for (const task of tasks) {
    if (task.milestone || task.isMilestone) { quality.milestones += 1; continue; }
    quality.total += 1;
    const done = task.status === 'done';
    const finish = done ? read(task.actualFinish) : null;
    if (done && (finish == null || finish > 0)) { quality.undatedFinish += 1; continue; }
    const created = typeof task.createdAt === 'string' && read(task.createdAt) == null ? null : read(createdDay(task.createdAt));
    const scheduled = scheduledDay(task, created, read);
    const arrival = scheduled == null || finish == null ? scheduled : Math.min(scheduled, finish);
    const due = read(task.targetFinish);
    if (arrival == null) quality.undatedArrival += 1;
    if (!done && !(arrival > 0)) {
      quality.open += 1;
      if (due == null) quality.withoutDue += 1;
      if (Number(task.assigneeCount) > (task.assigneeIds || []).length) quality.hiddenAssignees += 1;
    }
    items.push({ task, created, scheduled, arrival, finish, due, planned: isSeries(task) });
  }
  return { items, quality };
}

/** Bugün açık olan işler; günü gelmemiş tekrarlar girmez. */
export const openItems = (items) => items.filter((item) => item.finish == null && !(item.arrival > 0));

/** Gün, sonuncusu bugün biten yedi günlük dönemlerden kaçıncısında? Raporlar'daki haftalarla aynıdır. */
export const weekIndex = (day, count = HISTORY_WEEKS) => count - 1 - Math.floor(-day / 7);

/**
 * Haftalık akış: gelen, tamamlanan ve hafta sonunda açık kalan iş sayısı.
 *
 * Son hafta bugün biter. `firstWeek`, kayıtların başladığı haftadır; öncesi
 * "sıfır iş" değil "kayıt yok" demektir ve hiçbir hesaba girmez.
 *
 * Geliş günü yazılmamış iş gelen sayılmaz, ama bitene dek açık işin içindedir;
 * her haftanın açığı böylece bir öncekinden gelen ve bitenle tutar. Haftanın `dated`
 * değeri, geldiği gün bilinen işlerin o haftaki gelişi ve bitişidir.
 */
export function weeklyFlow(items, count = HISTORY_WEEKS) {
  const weeks = Array.from({ length: count }, (_, index) => ({ end: (index - count + 1) * 7, incoming: 0, planned: 0, done: 0, dated: 0, open: 0 }));
  const start = weeks[0].end - 6;
  const changes = new Array(count).fill(0);
  let before = 0;
  let undated = 0;
  let arrivals = 0;
  let first = count;
  for (const { arrival, finish, planned } of items) {
    if (arrival > 0) continue;
    const dated = arrival != null;
    if (dated) arrivals += 1;
    if (!dated) undated += 1;
    else if (arrival < start) before += 1;
    else {
      const index = weekIndex(arrival, count);
      weeks[index][planned ? 'planned' : 'incoming'] += 1;
      weeks[index].dated += 1;
      changes[index] += 1;
      first = Math.min(first, index);
    }
    if (finish == null) continue;
    if (finish < start) {
      if (dated) { before -= 1; arrivals -= 1; } else undated -= 1;
      continue;
    }
    const index = weekIndex(finish, count);
    weeks[index].done += 1;
    if (dated) weeks[index].dated += 1;
    changes[index] -= 1;
    // Gelişi yazılmamış işin bitişi de günü bilinen bir kayıttır.
    first = Math.min(first, index);
  }
  let open = before + undated;
  weeks.forEach((week, index) => { open += changes[index]; week.open = open; });
  // Pencereden önce gelmiş iş yalnız açılış stokudur; kayıtların başladığı haftayı öne çekmez.
  // `arrivals`: bu haftalarda yer alan, geldiği gün bilinen iş sayısı; günü gelmemiş tekrar geçmişe kanıt değildir.
  return { weeks, firstWeek: first, arrivals };
}

/** Önümüzdeki haftalarda günü gelecek, bugünden bilinen tekrarlar. İlk hafta yarın başlar. */
export function plannedArrivals(items, horizon, asOf = 0) {
  const counts = new Array(horizon).fill(0);
  for (const item of items) {
    const { planned, created, finish } = item;
    const arrival = item.scheduled ?? item.arrival;
    if (!planned || arrival == null || arrival <= asOf || (finish != null && finish <= asOf)) continue;
    if (created == null ? asOf < 0 : created > asOf) continue;
    const week = Math.floor((arrival - asOf - 1) / 7);
    if (week < horizon) counts[week] += 1;
  }
  return counts;
}
