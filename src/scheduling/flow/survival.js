/**
 * Bitmemiş işleri de sayan süre çözümlemesi (Kaplan–Meier).
 *
 * Yalnızca bitmiş işlerin ortalaması yanıltır: en uzun sürenler hâlâ açıktır ve
 * ortalamaya girmez. Burada açık iş, bugüne kadar "bitmediği bilinen" iş olarak
 * sayılır; gözlem başlamadan önce gelmiş iş de ancak gözlendiği günden sonra
 * risk kümesine katılır.
 */

/**
 * Günlük bitme payları.
 *
 * @param {Array<{enter: number, exit: number, event: boolean}>} spells işin gözlendiği
 *   ilk ve son gün; `event` son günde bittiğini, yoksa gözlemin orada kesildiğini söyler
 * @param {number} from ölçeğin ilk günü
 * @param {number} to ölçeğin son günü; daha geç günler burada toplanmaz, gözlem kesilir
 */
export function hazardTable(spells, from, to) {
  const size = to - from + 1;
  const change = new Float64Array(size + 1);
  const events = new Float64Array(size);
  for (const { enter, exit, event } of spells) {
    const start = Math.max(enter, from) - from;
    const last = Math.min(exit, to) - from;
    if (last < start || start >= size) continue;
    change[start] += 1;
    change[last + 1] -= 1;
    if (event && exit <= to) events[last] += 1;
  }
  const atRisk = new Float64Array(size);
  let open = 0;
  for (let index = 0; index < size; index += 1) {
    open += change[index];
    atRisk[index] = open;
  }
  return { from, to, atRisk, events };
}

const Z80 = 1.2816;

/**
 * Sağkalım eğrisi: işin yaşı ilerledikçe açık kalma payı ve %80 güven bandı
 * (Greenwood varyansı, log-log dönüşümü; band 0–1 dışına taşmaz).
 */
export function survivalCurve({ from, atRisk, events }) {
  const points = [];
  let survival = 1;
  let variance = 0;
  for (let index = 0; index < atRisk.length; index += 1) {
    const risk = atRisk[index];
    if (!risk) {
      points.push({ day: from + index, survival, low: points.at(-1)?.low ?? survival, high: points.at(-1)?.high ?? survival, atRisk: 0 });
      continue;
    }
    const finished = events[index];
    survival *= 1 - finished / risk;
    if (risk > finished) variance += finished / (risk * (risk - finished));
    const curved = survival > 0 && survival < 1;
    const spread = curved ? Math.exp(Z80 * Math.sqrt(variance) / Math.abs(Math.log(survival))) : 1;
    points.push({ day: from + index, survival, low: curved ? survival ** spread : survival, high: curved ? survival ** (1 / spread) : survival, atRisk: risk });
  }
  return points;
}

/** Payın altına ilk inilen gün; eğri o paya inmediyse `null`: "bilinmiyor" sıfır gün değildir. */
export const survivalDay = (points, share) => points.find((point) => point.atRisk && point.survival <= share)?.day ?? null;
