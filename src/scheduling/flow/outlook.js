import { workAging } from './aging.js';
import { controlChart } from './control.js';
import { countDistribution, deadlineHistory, lateRisk, validateDeadlines } from './deadlines.js';
import { MODEL_VERSION, backtestFlow, fitFlow, fitStart, forecastFlow } from './forecast.js';
import { HISTORY_WEEKS, flowHistory, openItems, plannedArrivals, weeklyFlow, workdayCounter } from './history.js';
import { arrivalsUnknown } from './pressure.js';

/**
 * Karar Destek'in tek hesap kaynağı.
 *
 * Ana sayfa, Ekip, Projeler, Raporlar, Karar Destek ve Bilgin aynı işlevi aynı
 * yetkili görevlerle çağırır; iki sayfada iki ayrı sonuç oluşamaz. İşlev saftır:
 * saat okumaz, istek atmaz, kayıt değiştirmez.
 */

/** Öngörü bu eşiklerin altında hiç verilmez; "yetersiz veri" sıfır demek değildir. */
export const MIN_WEEKS = 12;
export const MIN_FINISHED = 20;
const FULL_WEEKS = 26;
const MIN_COVERAGE = 0.65;
const MAX_UNDATED = 0.1;
const CONTROL_WEEKS = 26;
/** Haftalık ortalama en çok on iki haftadan alınır; dörtten az haftada söylenmez. */
const PACE_WEEKS = { min: 4, max: 12 };
export const RISK_DAYS = 14;

/** Sonucun güveni: yeterli, sınırlı ya da yetersiz; gerekçeler kullanıcıya olduğu gibi yazılır. */
function readiness({ weeks, finished, arrivals, active, read, quality, partial, backtest }) {
  const missing = [
    weeks > 0 && !arrivals && { id: 'arrivals' },
    weeks < MIN_WEEKS && { id: 'weeks', value: Math.max(0, weeks), needed: MIN_WEEKS },
    weeks >= MIN_WEEKS && !active && { id: 'inactive', value: read, needed: MIN_WEEKS },
    finished < MIN_FINISHED && { id: 'finished', value: finished, needed: MIN_FINISHED }
  ].filter(Boolean);
  if (missing.length && partial > 0) missing.push({ id: 'partial', value: partial });
  if (missing.length) return { state: 'insufficient', reasons: missing };
  const undated = quality.undatedFinish + quality.undatedArrival;
  const reasons = [
    weeks < FULL_WEEKS && { id: 'short', value: weeks, needed: FULL_WEEKS },
    backtest?.origins === 0 && { id: 'untested' },
    backtest?.origins > 0 && (backtest.skill == null || backtest.skill <= 0) && { id: 'skill' },
    backtest?.origins > 0 && backtest.coverage < MIN_COVERAGE && { id: 'coverage', value: backtest.coverage },
    undated > quality.total * MAX_UNDATED && { id: 'undated', value: undated },
    partial > 0 && { id: 'partial', value: partial }
  ].filter(Boolean);
  return { state: reasons.length ? 'limited' : 'ready', reasons };
}

/** Gerekçelerin tek metni; sayfa da Bilgin de aynı cümleyi yazar. */
const REASONS = new Map(Object.entries({
  weeks: ({ value, needed }) => (value ? `Kayıtlar ${value} haftalık; öngörü için en az ${needed} hafta gerekir.` : REASONS.get('inactive')({ value: HISTORY_WEEKS, needed })),
  inactive: ({ value, needed }) => `Son ${value} haftada günü bilinen gelen ya da biten iş yok; öngörü için en az ${needed} haftalık kayıt gerekir.`,
  finished: ({ value, needed }) => `Bitiş günü bilinen ${value} iş var; öngörü için en az ${needed} gerekir.`,
  arrivals: () => 'İşlerin geldiği gün yazılı olmayan haftalar var; öngörü için gelen iş de bilinmelidir.',
  short: ({ value }) => `Kayıtlar ${value} haftalık; mevsimsel değişim görülemez.`,
  untested: () => 'Öngörü geçmiş haftalarla sınanamadı; ne kadar tuttuğu bilinmiyor.',
  skill: () => 'Geçmişte “bugünkü düzey sürer” demekten daha isabetli olmadı.',
  coverage: ({ value }) => `Geçmişte %80 aralığın gerçekleşeni tutma payı %${Math.round(value * 100)} oldu; aralık dar kalabilir.`,
  undated: ({ value }) => `${value} işin geliş ya da bitiş günü yazılı değil.`,
  partial: ({ value }) => `${value} projeye kısmi erişiminiz var; yalnız görebildiğiniz işler sayılır.`
}));
export const reasonText = (reason) => REASONS.get(reason.id)?.(reason) ?? '';

/**
 * Bir iş kümesinin haftalık akışı ve öngörünün ölçüleri. Kapsamın bütünü de her
 * kolu da aynı işlevden geçer; yetersiz geçmişte `fit` boştur.
 */
export function flowBase(items, horizon) {
  const flow = weeklyFlow(items);
  const open = openItems(items);
  const weeks = flow.weeks.length - flow.firstWeek;
  const finished = flow.weeks.slice(flow.firstWeek).reduce((sum, week) => sum + week.done, 0);
  // Bitişler tek başına öngörü kurmaya yetmez; kayıtlardan önce gelmiş açık iş de gelişleri bilinir kılmaz.
  // Öngörü yalnız okuduğu haftalardan kurulur: orada hiçbir iş gelip bitmediyse eski kayıtlar yetmez, okumadığı haftadaki eksik de onu engellemez.
  const fitted = flow.weeks.slice(fitStart(flow));
  const arrivals = !arrivalsUnknown(fitted, flow.arrivals);
  const active = fitted.some((week) => week.incoming + week.planned + week.done > 0);
  return {
    items, open, flow, weeks, finished, arrivals, active, read: fitted.length,
    fit: arrivals && active && weeks >= MIN_WEEKS && finished >= MIN_FINISHED ? fitFlow(flow) : null,
    options: { open: open.length, planned: plannedArrivals(items, horizon), seed: MODEL_VERSION }
  };
}

/** Haftanın gelen iş sayısı; o hafta bitenlerden birinin geldiği gün bilinmiyorsa eksik sayı değil `null`dır. */
export const arrivedIn = ({ flow }, week) => (arrivalsUnknown([week], flow.arrivals) ? null : week.incoming + week.planned);

/** Son `past` haftanın (verilmezse gösterilen bütün haftaların) herhangi birinde gelen iş bilinmiyor mu? */
export const hasUnknownArrivals = (outlook, past = Infinity) => outlook.recent.slice(-past).some((week) => arrivedIn(outlook, week) == null);

/** Son `past` haftanın herhangi birinde gelen iş biliniyor mu? */
export const hasKnownArrivals = (outlook, past = Infinity) => outlook.recent.slice(-past).some((week) => arrivedIn(outlook, week) != null);

/** Haftada gelen ve biten iş; sayfanın cümlesi de Bilgin de bunu söyler. Haftalardan birinin gelişi bilinmiyorsa gelen `null`dır. */
function weeklyPace(recent, arrivals) {
  const weeks = recent.slice(-PACE_WEEKS.max);
  if (weeks.length < PACE_WEEKS.min) return null;
  const average = (pick) => weeks.reduce((sum, week) => sum + pick(week), 0) / weeks.length;
  return { incoming: arrivalsUnknown(weeks, arrivals) ? null : average((week) => week.incoming + week.planned), done: average((week) => week.done) };
}

/**
 * @param {object} input
 * @param {Array<object>} input.tasks kapsamdaki yetkili görevler
 * @param {Date|string} input.today
 * @param {object} [input.calendar] iş günü takvimi
 * @param {number} [input.horizon] öngörülecek hafta sayısı
 * @param {number} [input.partial] kapsamdaki kısmi erişimli proje sayısı
 */
export function flowOutlook({ tasks, today, calendar, horizon = 8, partial = 0 }) {
  const { items, quality } = flowHistory(tasks, today);
  const workday = workdayCounter(today, calendar);
  const base = flowBase(items, horizon);
  const { open, flow, fit, options } = base;
  const recent = flow.weeks.slice(Math.max(flow.firstWeek, flow.weeks.length - CONTROL_WEEKS));
  const backtest = fit ? backtestFlow(items, flow) : null;

  const history = deadlineHistory(items, workday);
  // Günü gelmemiş tekrarların terminleri de bellidir; takvimde olduğu gibi burada da sayılır. Yakın teslimlerin sayısı öngörü süresine bağlı değildir.
  const reach = Math.max(horizon * 7, RISK_DAYS);
  const risks = items.filter((item) => item.finish == null && item.due != null && item.due >= 0 && item.due <= reach)
    .map((item) => ({ item, risk: lateRisk(history, item, workday) }))
    .sort((left, right) => (right.risk?.probability ?? -1) - (left.risk?.probability ?? -1) || left.item.due - right.item.due || String(left.item.task.id).localeCompare(String(right.item.task.id)));
  const soon = risks.filter(({ item }) => item.due < RISK_DAYS);
  const measured = soon.filter(({ risk }) => risk);

  const incoming = arrivalsUnknown(recent, flow.arrivals) ? null : controlChart(recent.map((week) => week.incoming + week.planned));
  const done = controlChart(recent.map((week) => week.done));
  const start = (flow.weeks[flow.firstWeek]?.end ?? 6) - 6;
  const observed = items.filter(({ finish, arrival }) => (finish == null || finish >= start) && !(arrival > 0));
  const sample = {
    total: observed.length + quality.undatedFinish,
    undatedFinish: quality.undatedFinish,
    undatedArrival: observed.filter(({ arrival }) => arrival == null).length
  };

  return {
    ...base, version: MODEL_VERSION, horizon, quality, workday, backtest, history,
    readiness: readiness({ weeks: base.weeks, finished: base.finished, arrivals: base.arrivals, active: base.active, read: base.read, quality: sample, partial, backtest }),
    forecast: fit ? forecastFlow(fit, options) : null,
    control: incoming || done ? { incoming, done } : null,
    recent, pace: weeklyPace(recent, flow.arrivals),
    late: open.filter((item) => item.due != null && item.due < 0),
    risks, soon: { total: soon.length, unknown: soon.length - measured.length, measured: measured.length, ...(measured.length ? countDistribution(measured.map(({ risk }) => risk.probability)) : { low: null, high: null, expected: null }) },
    deadlines: validateDeadlines(items, workday),
    aging: workAging(items, open, workday)
  };
}
