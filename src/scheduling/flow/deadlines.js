import { COUNTED_FROM, HISTORY_START, workdaysBetween } from './history.js';

/**
 * Termin güvenilirliği: açık bir işin terminini kaçırma olasılığı.
 *
 * Soru doğrudan geçmişe sorulur: "Terminine şu kadar gün kala hâlâ açık olan
 * benzer işlerin kaçı gecikti?" Benzerlik yalnızca yapısal bilgiyle kurulur:
 * yinelenen iş olup olmadığı ve işe tanınan süre. Ad, etiket, öncelik ya da kişi
 * kullanılmaz. Yanıt bir formülün değil, gösterilebilen işlerin payıdır.
 *
 * Kalan ve tanınan süre iş günüyle ölçülür. Açık işin geciktiği, termini geçtiği
 * gün kesinleşir; bu yüzden terminini açık geçmiş iş "bitmedi" diye dışarıda
 * bırakılmaz, gecikmiş sayılır.
 */

/** Az benzeri olan işe eklenen genel payın ağırlığı (gözlem sayısı). */
const PRIOR_WEIGHT = 4;
/** Tanınan süresi iki katı içinde kalan işler benzerdir. */
const LEAD_RATIO = 2;
const Z80 = 1.2816;

const measurable = (item) => item.due != null && item.arrival != null && item.arrival > COUNTED_FROM && item.arrival <= item.due;
const missed = (item) => item.finish == null || item.finish > item.due;

const isRestDay = (workday, day) => workday(day) === workday(day - 1);

/**
 * Günün, termine kadar olan tatil dizisindeki yeri: ilk iş gününe kaç tatil günü var? İş gününde sıfırdır.
 * İş günü sayısı cumartesi ile pazarı ayıramaz; pazar günü sorulan soru cumartesi biteni açık saymamalıdır.
 */
function restDays(workday, day, due) {
  let next = day;
  while (next <= due && isRestDay(workday, next)) next += 1;
  return next - day;
}

/**
 * Sonucu `asOf` gününün sonunda belli olan işler; sonrasının bilgisi modele sızmaz.
 * `lead` işe tanınan süredir; benzerlik ölçüsü olarak en az bir gündür, `given` ise ham iş günü
 * sayısıdır; `wait` geldiği günün, `idle` bittiği günün tatil dizisindeki yeridir (bkz. `restDays`).
 * `spare`, iş bittiğinde termine kalan iş günüdür.
 *
 * `tables`, aynı kalan süre için yapılan sayımları saklar: binlerce açık iş yalnız
 * birkaç yüz farklı soru sorar.
 */
export function deadlineHistory(items, workday, asOf = -1) {
  const rows = [];
  for (const item of items) {
    if (asOf < -1 && item.created == null) continue;
    if (!measurable(item) || item.due > asOf || item.due < HISTORY_START || (item.created != null && item.created > asOf)) continue;
    // Pencereden önce bitmiş iş her yüklemede bulunmaz; kayıt ne kadar eskiye gidiyorsa sonuç ona göre değişmemelidir.
    if (item.finish != null && item.finish < HISTORY_START) continue;
    const given = workdaysBetween(workday, item.arrival, item.due);
    const late = missed(item);
    rows.push({
      item, late, given, wait: restDays(workday, item.arrival, item.due), lead: Math.max(1, given), restDue: isRestDay(workday, item.due),
      spare: late ? -Infinity : workdaysBetween(workday, item.finish, item.due), idle: late ? 0 : restDays(workday, item.finish, item.due)
    });
  }
  return { rows, tables: new Map() };
}

/**
 * O gün henüz gelmemiş ya da zaten bitmiş iş, "bu kadar gün kala açık" sorusunun konusu değildir.
 * Aynı iş günü sayısını paylaşan tatil günlerinde sırayı `rest` belirler: cumartesi gelen iş pazar günü de açıktır.
 * Termini iş gününde olan işin, terminine sıfır iş günü kalan bir günü yoktur.
 */
const comparable = (row, planned, { left, rest }) => row.item.planned === planned && (left || row.restDue)
  && (row.given > left || (row.given === left && row.wait >= rest))
  && (row.spare < left || (row.spare === left && row.idle <= rest));

/** Termine aynı yerde açık olan işlerin, tanınan süreye göre birikimli sayıları. */
function leadTable(history, planned, at) {
  const key = `${planned ? 't' : 'i'}${at.left}:${at.rest}`;
  let table = history.tables.get(key);
  if (table) return table;
  const rows = history.rows.filter((row) => comparable(row, planned, at));
  const size = rows.reduce((longest, row) => Math.max(longest, row.lead), 0) + 1;
  table = { all: new Int32Array(size), late: new Int32Array(size) };
  for (const row of rows) {
    table.all[row.lead] += 1;
    if (row.late) table.late[row.lead] += 1;
  }
  for (let lead = 1; lead < size; lead += 1) {
    table.all[lead] += table.all[lead - 1];
    table.late[lead] += table.late[lead - 1];
  }
  history.tables.set(key, table);
  return table;
}

/** Tanınan süresi iki katı içinde kalan işlerin en kısa ve en uzun süresi. */
const leadRange = (lead) => [Math.ceil(lead / LEAD_RATIO), lead * LEAD_RATIO];

/**
 * İşin terminini kaçırma olasılığı ve kaç benzer işe dayandığı.
 *
 * @param {object} history `deadlineHistory` sonucu
 * @param {object} item açık iş
 * @param {(day: number) => number} workday bkz. workdayCounter
 * @param {number} from işin bitebileceği ilk gün (bugün 0)
 */
export function lateRisk(history, item, workday, from = 0) {
  if (!measurable(item)) return null;
  if (item.due < from) return { probability: 1, low: 1, high: 1, left: 0, rest: 0, lead: 0, late: 0, size: 0 };
  // Günü gelmemiş tekrar ancak geldiği gün başlayabilir.
  const start = Math.max(from, item.arrival);
  const at = { left: workdaysBetween(workday, start, item.due), rest: restDays(workday, start, item.due) };
  const lead = Math.max(1, workdaysBetween(workday, item.arrival, item.due));
  const table = leadTable(history, item.planned, at);
  const last = table.all.length - 1;
  const total = table.all[last];
  if (!total) return null;
  const [shortest, longest] = leadRange(lead);
  const between = (counts) => counts[Math.min(last, longest)] - counts[Math.min(last, shortest - 1)];
  const [size, late] = [between(table.all), between(table.late)];
  if (!size) return null;
  const general = (table.late[last] + 1) / (total + 2);
  const weight = size + PRIOR_WEIGHT;
  const probability = (late + PRIOR_WEIGHT * general) / weight;
  return { probability, ...wilson(probability, weight), ...at, lead, late, size };
}

/** Olasılığın dayandığı benzer işler; kanıt istendiğinde aynı ölçütle okunur. */
export function similarItems(history, item, { left, rest, lead }) {
  const [shortest, longest] = leadRange(lead);
  return history.rows.filter((row) => comparable(row, item.planned, { left, rest }) && row.lead >= shortest && row.lead <= longest).map((row) => row.item);
}

/** Payın %80 güven aralığı (Wilson); küçük örnekte sıfıra ya da bire yapışmaz. */
export function wilson(share, size) {
  const spread = Z80 ** 2 / size;
  const center = (share + spread / 2) / (1 + spread);
  const half = Z80 * Math.sqrt(share * (1 - share) / size + spread / (4 * size)) / (1 + spread);
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/**
 * Bağımsız ama eşit olmayan olasılıkların toplam dağılımı (Poisson-binom).
 * Beklenen sayı tek başına yanıltır; %80 aralık aynı dağılımdan okunur.
 */
export function countDistribution(probabilities) {
  const shares = new Float64Array(probabilities.length + 1);
  shares[0] = 1;
  let first = 0;
  let last = 0;
  // Her adımda iki uçta en çok makine duyarlılığının n'de biri kadar kütleyi dışarıda bırak.
  const tail = Number.EPSILON / Math.max(1, probabilities.length);
  for (const probability of probabilities) {
    last += 1;
    for (let k = last; k > first; k -= 1) shares[k] = shares[k] * (1 - probability) + shares[k - 1] * probability;
    shares[first] *= 1 - probability;
    if (shares[first] < tail) shares[first++] = 0;
    if (shares[last] < tail) shares[last--] = 0;
  }
  const at = (level) => {
    let total = 0;
    const index = shares.findIndex((share) => { total += share; return total >= level - 1e-12; });
    return index < 0 ? shares.length - 1 : index;
  };
  return { expected: probabilities.reduce((sum, value) => sum + value, 0), low: at(0.1), high: at(0.9) };
}

const ORIGINS = 26;
const LOOKAHEAD = 14;
const MIN_HISTORY = 20;

/** Sınama gününde bilinen ve izleyen iki haftada sonucu gözlenebilen teslim. */
function deliveryAtOrigin(record, asOf) {
  if (record.created == null || record.created > asOf) return null;
  const item = record.planned ? { ...record, arrival: record.scheduled ?? record.arrival } : record;
  if (!measurable(item) || (!item.planned && item.arrival > asOf)) return null;
  if (item.due <= asOf || item.due > asOf + LOOKAHEAD || item.due >= 0) return null;
  return item.finish != null && item.finish <= asOf ? null : item;
}

/**
 * Yöntemin geçmişte ne kadar doğru söylediği.
 *
 * Son 26 haftanın her birinin sonunda, yalnızca o güne kadar bilinenlerle sonraki
 * iki haftanın terminleri tahmin edilir ve gerçekleşenle karşılaştırılır. Taban
 * model, o güne kadarki genel gecikme payını her işe aynı söyler.
 */
export function validateDeadlines(items, workday) {
  const pairs = [];
  let baseline = 0;
  for (let step = ORIGINS; step >= 1; step -= 1) {
    const asOf = -7 * step;
    const history = deadlineHistory(items, workday, asOf);
    if (history.rows.length < MIN_HISTORY) continue;
    const base = history.rows.reduce((sum, row) => sum + (row.late ? 1 : 0), 0) / history.rows.length;
    for (const record of items) {
      const item = deliveryAtOrigin(record, asOf);
      if (!item) continue;
      const risk = lateRisk(history, item, workday, asOf + 1);
      if (!risk) continue;
      const late = missed(item) ? 1 : 0;
      pairs.push({ predicted: risk.probability, late });
      baseline += (base - late) ** 2;
    }
  }
  if (!pairs.length) return { size: 0, brier: null, baseline: null, skill: null, bins: [] };
  const brier = pairs.reduce((sum, pair) => sum + (pair.predicted - pair.late) ** 2, 0) / pairs.length;
  baseline /= pairs.length;
  return { size: pairs.length, brier, baseline, skill: baseline ? 1 - brier / baseline : null, bins: calibrationBins(pairs) };
}

/** Söylenen olasılık ile gerçekleşen payı yan yana koyan eşit sayılı gruplar. */
export function calibrationBins(pairs, count = 5) {
  const sorted = [...pairs].sort((left, right) => left.predicted - right.predicted);
  const groups = Math.min(count, Math.floor(sorted.length / 10)) || (sorted.length ? 1 : 0);
  return Array.from({ length: groups }, (_, index) => {
    const rows = sorted.slice(Math.floor(index * sorted.length / groups), Math.floor((index + 1) * sorted.length / groups));
    const observed = rows.reduce((sum, row) => sum + row.late, 0) / rows.length;
    return { size: rows.length, predicted: rows.reduce((sum, row) => sum + row.predicted, 0) / rows.length, observed, ...wilson(observed, rows.length) };
  });
}
