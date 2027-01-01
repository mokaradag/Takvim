import { plannedArrivals, weeklyFlow } from './history.js';
import { createRandom, quantile, seedOf } from './random.js';

/**
 * Açık iş öngörüsü: gözlenen haftaların yeniden örneklenmesiyle akış benzetimi.
 *
 * Bir haftada biten iş iki şeye bağlıdır: ekibin alışılmış temposu ve eldeki iş.
 * İkisinin payı son 26 haftadan en küçük karelerle okunur; tempo yüke hiç
 * tepki vermiyorsa eğim 0, açık işin hep aynı payı bitiyorsa 1'e yaklaşır.
 *
 * Belirsizliğin üç kaynağı da aralığa girer: haftadan haftaya oynama (gözlenen
 * hafta çekilir), ortalamanın bilinmemesi (çekilen hafta torbaya geri eklenir,
 * Pólya torbası) ve eğimin bilinmemesi (eğim kendi hatasıyla çekilir). Bugünden
 * bilinen tekrarlar tahmin edilmez, günü gelince eklenir.
 */

export const MODEL_VERSION = 'akis-1';
export const DEFAULT_PATHS = 2000;
export const LEVELS = Object.freeze([0.1, 0.25, 0.5, 0.75, 0.9]);
export const FIT_WEEKS = 26;

/** Kesirli beklentiyi yansız tam sayıya çevirir; 2,3 iş on çekimin üçünde 3 olur. */
const wholeWork = (value, draw) => Math.floor(value + draw);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const average = (rows, pick) => rows.reduce((sum, row) => sum + pick(row), 0) / (rows.length || 1);

/** Ölçülerin okuduğu ilk hafta: kayıtların başladığı hafta yalnız açılış stokunu verir, akışı sayılmaz. */
export const fitStart = ({ weeks, firstWeek }, end = weeks.length - 1) => Math.max(firstWeek + 1, end - FIT_WEEKS + 1);

/** `end` haftasına kadar gözlenenlerden akışın ölçüleri; sonrası kullanılmaz. */
export function fitFlow({ weeks, firstWeek }, end = weeks.length - 1) {
  const rows = [];
  for (let index = fitStart({ weeks, firstWeek }, end); index <= end; index += 1) {
    const { incoming, planned, done } = weeks[index];
    rows.push({ incoming, done, pool: weeks[index - 1].open + incoming + planned });
  }
  const pool = average(rows, (row) => row.pool);
  const pace = average(rows, (row) => row.done);
  const spread = rows.reduce((sum, row) => sum + (row.pool - pool) ** 2, 0);
  const response = spread ? clamp(rows.reduce((sum, row) => sum + (row.pool - pool) * (row.done - pace), 0) / spread, 0, 1) : 0;
  // İki ölçü tahmin edildiği için artıklar gerçekte olduğundan küçük görünür; serbestlik derecesiyle düzeltilir.
  const freedom = Math.max(1, rows.length - 2);
  for (const row of rows) {
    row.surprise = row.done - pace - response * (row.pool - pool);
  }
  const noise = rows.reduce((sum, row) => sum + row.surprise ** 2, 0) / freedom;
  const inflation = Math.sqrt(rows.length / freedom);
  for (const row of rows) row.surprise *= inflation;
  return {
    rows, pool, pace, response, incoming: average(rows, (row) => row.incoming),
    responseError: spread ? Math.sqrt(noise / spread) : 0, peak: Math.max(0, ...rows.map((row) => row.done))
  };
}

const flat = (horizon, value) => new Array(horizon).fill(value);

/**
 * @param {object} fit `fitFlow` sonucu
 * @param {object} options
 * @param {number} options.open bugünkü açık iş
 * @param {number[]} options.planned haftalara göre bilinen tekrarlar
 * @param {number[]} [options.demand] gelen işin haftalık çarpanı
 * @param {number[]} [options.tempo] tamamlama temposunun haftalık çarpanı
 * @param {number[]} [options.extra] tek seferlik ek iş
 * @param {number[]} [options.rates] aynı yollarla denenecek sabit tempo çarpanları
 */
function simulate(fit, { open, planned, paths, seed, demand, tempo, extra, rates = null }) {
  const horizon = planned.length;
  const seeds = createRandom(seedOf(seed));
  const result = rates ? rates.map(() => new Float64Array(paths)) : Array.from({ length: horizon }, () => ({ open: new Float64Array(paths), incoming: new Float64Array(paths), done: new Float64Array(paths) }));
  const drawn = new Int32Array(horizon);
  const { rows } = fit;
  for (let path = 0; path < paths; path += 1) {
    const random = createRandom(Math.floor(seeds() * 2 ** 32));
    const levels = rates ? flat(rates.length, open) : null;
    const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const response = clamp(fit.response + fit.responseError * normal, 0, 1);
    let current = open;
    for (let week = 0; week < horizon; week += 1) {
      // Çekim sırası varsayımlardan bağımsızdır: senaryolar aynı rastgele haftaları yaşar, fark yalnızca varsayımdan gelir.
      const pick = Math.floor(random() * (rows.length + week));
      const arrivalDraw = random();
      const doneDraw = random();
      drawn[week] = pick < rows.length ? pick : drawn[pick - rows.length];
      const row = rows[drawn[week]];
      const incoming = wholeWork(row.incoming * demand[week], arrivalDraw) + planned[week] + extra[week];
      if (rates) {
        for (let i = 0; i < rates.length; i += 1) {
          const pool = levels[i] + incoming;
          levels[i] = pool - completed(fit, response, row, pool, rates[i], doneDraw);
          if (week === horizon - 1) result[i][path] = levels[i];
        }
        continue;
      }
      const pool = current + incoming;
      const done = completed(fit, response, row, pool, tempo[week], doneDraw);
      current = pool - done;
      result[week].open[path] = current;
      result[week].incoming[path] = incoming;
      result[week].done[path] = done;
    }
  }
  return result;
}

function completed(fit, response, row, pool, rate, draw) {
  const pace = clamp(fit.pace + response * (pool - fit.pool) + row.surprise, 0, fit.peak) * rate;
  return clamp(wholeWork(pace, draw), 0, pool);
}

/** Hedef değişse de aynı dönem sonu örnekleri kullanılabilir. */
export function tempoSamples(fit, { open, planned, paths = DEFAULT_PATHS, seed = MODEL_VERSION, demand, extra }, limit = 100) {
  const rates = Array.from({ length: 101 + limit }, (_, index) => 1 + (index - 100) / 100);
  return simulate(fit, { open, planned, paths, seed, rates, demand: demand ?? flat(planned.length, 1), extra: extra ?? flat(planned.length, 0) });
}

function quantiles(sample) {
  const sorted = Float64Array.from(sample).sort();
  return LEVELS.map((level) => quantile(sorted, level));
}

/**
 * Akış öngörüsü. Varsayım verilmezse geçmiş olduğu gibi sürer; aynı girdi her
 * zaman aynı sonucu verir.
 */
export function forecastFlow(fit, { open, planned, demand, tempo, extra, paths = DEFAULT_PATHS, seed = MODEL_VERSION }) {
  const horizon = planned.length;
  const weeks = simulate(fit, {
    open, planned, paths, seed, demand: demand ?? flat(horizon, 1), tempo: tempo ?? flat(horizon, 1), extra: extra ?? flat(horizon, 0)
  });
  const totals = new Float64Array(paths);
  return weeks.map((week, index) => {
    for (let path = 0; path < paths; path += 1) totals[path] += week.done[path];
    return {
      weeklyDone: quantile(totals.slice().sort(), 0.5) / (index + 1),
      open: quantiles(week.open), incoming: quantiles(week.incoming), done: quantiles(week.done), sample: week.open
    };
  });
}

const TEST_HORIZON = 4;
const TEST_PATHS = 300;
const MIN_FIT_WEEKS = 10;

/**
 * Yürüyen başlangıçlı geriye dönük sınama: her geçmiş haftada model yalnızca o
 * haftaya kadar bilinenlerle kurulur, sonraki dört haftanın açık işini söyler ve
 * gerçekleşenle karşılaştırılır. Taban model "bugünkü düzey sürer" der.
 *
 * `coverage`, %80 aralığın gerçekleşeni tutma payıdır; `skill` tabana göre kazançtır.
 */
export function backtestFlow(items, flow) {
  // Geliş günü bilinmeyen işi sonradan öğrenilen bitişiyle geçmişe taşımayız.
  const observed = items.filter((item) => item.created != null && (item.finish == null || item.created <= item.finish));
  const history = observed.length === items.length ? flow : weeklyFlow(observed, flow.weeks.length);
  const { weeks, firstWeek } = history;
  const total = { loss: 0, baseline: 0, inside: 0, size: 0 };
  let origins = 0;
  for (let origin = firstWeek + MIN_FIT_WEEKS; origin < weeks.length - TEST_HORIZON; origin += 1) {
    const fit = fitFlow(history, origin);
    const options = { open: weeks[origin].open, planned: plannedArrivals(observed, TEST_HORIZON, weeks[origin].end), paths: TEST_PATHS, seed: `${MODEL_VERSION}:${origin}` };
    const forecast = forecastFlow(fit, options);
    origins += 1;
    forecast.forEach((week, step) => {
      const actual = weeks[origin + 1 + step].open;
      total.loss += Math.abs(actual - week.open[2]);
      total.baseline += Math.abs(actual - options.open);
      if (actual >= week.open[0] && actual <= week.open[4]) total.inside += 1;
      total.size += 1;
    });
  }
  return {
    origins, coverage: total.size ? total.inside / total.size : null,
    skill: total.baseline ? 1 - total.loss / total.baseline : null
  };
}
