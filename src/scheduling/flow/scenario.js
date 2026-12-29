import { forecastFlow } from './forecast.js';
import { ascending, quantile } from './random.js';

/**
 * "Ne olur?" soruları: aynı akış modeli, değiştirilmiş varsayımlar.
 *
 * Bütün senaryolar temel öngörüyle aynı rastgele haftaları yaşar; aradaki fark
 * şans değil varsayımdır. Hiçbir senaryo kayıt değiştirmez ve saklanmaz.
 */

/** Hiçbir şeyin değişmediği varsayım. Çarpanlar yüzde, süreler haftadır. */
export const NEUTRAL = Object.freeze({ demand: 0, tempo: 0, burst: 0, burstWeek: 1, away: Object.freeze([]), awayWeeks: 0, from: 1 });

/**
 * Varsayımı modelin haftalık girdisine çevirir.
 *
 * @param {object} assumption bkz. NEUTRAL; `away` yokluğu denenen kişilerdir
 * @param {number} horizon hafta sayısı
 * @param {Map<string, number>} shares kişinin gözlenen tamamlamadaki payı
 */
export function scenarioInputs(assumption, horizon, shares = new Map()) {
  const { demand, tempo, burst, burstWeek, away, awayWeeks, from } = { ...NEUTRAL, ...assumption };
  const missing = Math.min(1, away.reduce((sum, id) => sum + (shares.get(id) ?? 0), 0));
  const weeks = Array.from({ length: horizon }, (_, index) => index + 1);
  return {
    demand: weeks.map((week) => (week >= from ? 1 + demand / 100 : 1)),
    tempo: weeks.map((week) => (week >= from ? 1 + tempo / 100 : 1) * (week <= awayWeeks ? 1 - missing : 1)),
    extra: weeks.map((week) => (week === burstWeek ? burst : 0))
  };
}

/** Kişilerin son haftalarda tamamlanan işteki payı; ortak iş sorumluları arasında bölünür. */
export function completionShares(items, since) {
  const shares = new Map();
  let total = 0;
  for (const { task, finish } of items) {
    const ids = task.assigneeIds || [];
    if (finish == null || finish < since || !ids.length) continue;
    total += 1;
    for (const id of ids) shares.set(String(id), (shares.get(String(id)) ?? 0) + 1 / ids.length);
  }
  return new Map(Array.from(shares, ([id, count]) => [id, count / total]));
}

/** Açık işin hedefe indiği ilk hafta (ortanca) ve ufuk sonunda hedefte olma olasılığı. */
export function recovery(forecast, target) {
  const week = forecast.findIndex((row) => row.open[2] <= target);
  const last = forecast.at(-1).sample;
  let reached = 0;
  for (const value of last) if (value <= target) reached += 1;
  return { week: week < 0 ? null : week + 1, probability: reached / last.length };
}

/**
 * Hedefe `confidence` olasılıkla ulaşmak için gereken tempo değişimi (yüzde).
 *
 * İkiye bölme, kendisi yeten ama bir puan eksiği yetmeyen değerde durur. Üst
 * sınırda da ulaşılamıyorsa `null` döner.
 *
 * @returns {{percent: number, probability: number}|null}
 */
export function requiredTempo(fit, options, { target, confidence = 0.8, limit = 100 }) {
  const chance = (tempo) => recovery(forecastFlow(fit, { ...options, tempo: options.planned.map(() => 1 + tempo / 100) }), target).probability;
  let [low, high] = [-100, limit];
  let probability = chance(limit);
  if (probability < confidence) return null;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const reached = chance(middle);
    if (reached >= confidence) [high, probability] = [middle, reached];
    else low = middle;
  }
  return { percent: high, probability };
}

const RANGE_WEEKS = 4;

/** Dört haftalık ortalamanın geçmişte ne kadar oynadığı; %10–%90 aralığı, ortalamaya göre yüzde. */
function observedRange(values) {
  const total = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (!total || values.length < RANGE_WEEKS * 2) return null;
  const means = ascending(values.slice(RANGE_WEEKS - 1).map((_, index) => {
    const window = values.slice(index, index + RANGE_WEEKS);
    return window.reduce((sum, value) => sum + value, 0) / RANGE_WEEKS;
  }));
  return [quantile(means, 0.1), quantile(means, 0.9)].map((value) => Math.round((value / total - 1) * 100));
}

/**
 * Duyarlılık: sonuç en çok hangi varsayıma bağlı?
 *
 * Her varsayım tek başına, geçmişte GERÇEKTEN görülen aralığın iki ucuna çekilir.
 * Rastgele seçilmiş ±%20 yerine gözlenen oynama kullanıldığı için çubukların
 * boyu birbiriyle karşılaştırılabilir.
 */
export function sensitivity(fit, options, { shares = new Map(), names = new Map() } = {}) {
  const horizon = options.planned.length;
  const outcome = (assumption) => forecastFlow(fit, { ...options, ...scenarioInputs(assumption, horizon, shares) }).at(-1).open[2];
  const demand = observedRange(fit.rows.map((row) => row.incoming));
  const tempo = observedRange(fit.rows.map((row) => row.done));
  const bursts = ascending(fit.rows.map((row) => Math.max(0, row.incoming - fit.incoming)));
  const burst = Math.round(quantile(bursts, 1));
  const [key, share] = [...shares].sort((left, right) => right[1] - left[1])[0] ?? [];
  const rows = [
    demand && { id: 'demand', low: { demand: demand[0] }, high: { demand: demand[1] }, range: demand },
    tempo && { id: 'tempo', low: { tempo: tempo[0] }, high: { tempo: tempo[1] }, range: tempo },
    burst > 0 && { id: 'burst', low: {}, high: { burst }, range: [0, burst] },
    share > 0 && shares.size > 1 && { id: 'away', low: {}, high: { away: [key], awayWeeks: 4 }, range: [0, 4], person: key, name: names.get(key) ?? null, share }
  ].filter(Boolean).map((row) => ({ ...row, outcomes: [outcome(row.low), outcome(row.high)] }));
  return rows.sort((left, right) => Math.abs(right.outcomes[1] - right.outcomes[0]) - Math.abs(left.outcomes[1] - left.outcomes[0]) || left.id.localeCompare(right.id));
}
