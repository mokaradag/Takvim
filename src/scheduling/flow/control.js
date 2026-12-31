/**
 * Olağandışı hafta: süreç denetim çizgeleri (XmR).
 *
 * Her hafta biraz oynar; sorulan, oynamanın alışılmış sınırı aşıp aşmadığıdır.
 * Sınırlar bir haftadan ötekine değişimin ortancasından kurulur; tek bir uç
 * hafta kendi sınırını genişletip kendini gizleyemez. Haftaların yarısından
 * çoğu birbirinin aynıysa bu ortanca sıfırdır; o zaman ortalaması kullanılır.
 */

const MEDIAN_FACTOR = 3.145;
const MEAN_FACTOR = 2.66;
const RUN_LENGTH = 8;
const MIN_CONTROL_WEEKS = 12;

const median = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * @param {Array<number|null>} values haftalık değerler, eskiden yeniye; bilinmeyen hafta `null`dır, hesaba ve işarete girmez
 * @returns {{center: number, low: number, high: number, signals: Array<{index: number, kind: string}>}|null}
 *   `spike` sınır dışında kalan tek hafta, `shift` ortanın aynı yanında kalan art arda
 *   sekiz haftanın sonuncusudur; yeterli hafta yoksa ya da haftaların çoğu boşsa `null`
 */
export function controlChart(values) {
  const known = values.filter((value) => value != null);
  if (known.length < MIN_CONTROL_WEEKS) return null;
  const center = median(known);
  // Çoğu haftası boş geçen sayıda her dolu hafta sınır dışı görünürdü; olağan aralık söylenmez.
  if (!center || known.filter((value) => !value).length * 2 >= known.length) return null;
  const changes = known.slice(1).map((value, index) => Math.abs(value - known[index]));
  const reach = MEDIAN_FACTOR * median(changes) || MEAN_FACTOR * (changes.reduce((sum, value) => sum + value, 0) / changes.length);
  const low = Math.max(0, center - reach);
  const high = center + reach;
  const signals = [];
  let run = 0;
  values.forEach((value, index) => {
    if (value == null) { run = 0; return; }
    const side = Math.sign(value - center);
    run = side && side === Math.sign(run) ? run + side : side;
    if (value > high || value < low) signals.push({ index, kind: 'spike', side });
    else if (Math.abs(run) >= RUN_LENGTH) signals.push({ index, kind: 'shift', side });
  });
  return { center, low, high, signals };
}
