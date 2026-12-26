import { BURN_TYPES } from '../../../domain/ai/answerChart.js';
import { CALENDAR_DAY_MS } from '../../../domain/calendar/businessDate.js';

const TWO_WEEKS = 14 * CALENDAR_DAY_MS;

/**
 * Takvim aralıklarının ortak ölçeği (yüzde). İlk ve son gün süreye dahildir.
 * Bugün yalnız kayıtlara yakınsa ölçeğe girer: aylar önceki bir plan, bugünü
 * gösterebilmek için okunmaz biçimde sıkıştırılmaz.
 */
export function scheduleGeometry(ranges, today = null) {
  const spans = ranges.map(({ start, date }) => ({ start: Date.parse(start ?? date), end: Date.parse(date) + CALENDAR_DAY_MS }));
  let first = Math.min(...spans.map((span) => span.start));
  let last = Math.max(...spans.map((span) => span.end));
  const now = today ? Date.parse(today) : NaN;
  const room = Math.max((last - first) / 2, TWO_WEEKS);
  const near = now >= first - room && now < last + room;
  if (near) {
    first = Math.min(first, now);
    last = Math.max(last, now + CALENDAR_DAY_MS);
  }
  const percent = (value) => value / (last - first) * 100;
  return Object.freeze({
    spans: spans.map(({ start, end }) => ({ left: percent(start - first), width: percent(end - start) })),
    today: near ? percent(now + CALENDAR_DAY_MS / 2 - first) : null
  });
}

/** Sıfırdan başlayan eksenin kılavuz değerleri: en çok dört aralık; tam sayı ölçüsünde kesirli kılavuz yoktur. */
export function axisTicks(max, whole = false) {
  // Çok küçük geçerli değerlerde bölme veya ondalık basamak sıfıra yuvarlanabilir.
  const rough = Math.max(Number.MIN_VALUE, (max || 1) / 3);
  const power = Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power)
    .find((candidate) => candidate >= rough && (!whole || Number.isInteger(candidate))) ?? 1;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
}

/** Etiketleri sıraları korunarak en az `gap` kadar aralar; hepsi `[min, max]` içinde kalır. */
export function spreadLabels(positions, gap, min, max) {
  const order = positions.map((y, index) => ({ y, index })).sort((left, right) => left.y - right.y);
  let edge = min - gap;
  for (const item of order) { item.y = Math.max(item.y, edge + gap); edge = item.y; }
  edge = max + gap;
  for (const item of order.reverse()) { item.y = Math.min(item.y, edge - gap); edge = item.y; }
  const spread = [];
  for (const { y, index } of order) spread[index] = y;
  return spread;
}

/**
 * Yatay eksende üst üste binmeden yazılabilen dönem adları. İlk ve son dönem her
 * zaman yazılır; aradakiler eşit adımla seyrelir. `measure` metnin genişliğidir.
 */
export function axisLabels(labels, positions, { min, max, measure }) {
  const last = labels.length - 1;
  const place = (index, limit = max - min) => {
    const width = Math.min(measure(labels[index]), limit);
    const left = Math.max(min, Math.min(max - width, positions[index] - width / 2));
    return { index, x: left + width / 2, left, right: left + width };
  };
  if (last === 0) return [place(0)];
  for (let step = 1; step <= last; step += 1) {
    const picked = [];
    for (let index = 0; index + step / 2 < last; index += step) picked.push(place(index));
    picked.push(place(last));
    if (picked.every((item, position) => !position || item.left - picked[position - 1].right >= 12)) return picked;
  }
  // İki uç birlikte sığmıyorsa her biri yarıya kısalır.
  const half = Math.max(0, (max - min - 12) / 2);
  const first = place(0, half);
  const end = place(last, half);
  return [
    { ...first, left: min, right: min + first.right - first.left, x: min + (first.right - first.left) / 2 },
    { ...end, left: max - (end.right - end.left), right: max, x: max - (end.right - end.left) / 2 }
  ];
}

/** Bitiş sayaçları bir sonraki kayıt gününe kadar sabit kalır. Ara köşeler veri noktası değildir. */
function seriesPath(points, stepped) {
  return points.map(({ x, y }, i) => stepped && i > 0 ? `${x},${points[i - 1].y} ${x},${y}` : `${x},${y}`).join(' ');
}

const FRAME = Object.freeze({ left: 28, right: 312, top: 22, bottom: 134 });

/** Doğrulanmış serilerin ortak ölçeği ve çizim koordinatları. Tek bitiş günü eksenin ortasındadır. */
export function seriesGeometry({ type, items, series }, frame = FRAME) {
  const scatter = type === 'scatter' || type === 'bubble';
  const drawn = items.flatMap(item => scatter ? [item.values[1]] : item.values);
  const max = Math.max(0, ...drawn) || 1;
  if (type === 'heatmap') return { max };
  const { left, right, top, bottom } = frame;
  const ticks = axisTicks(max, drawn.every(Number.isInteger));
  const y = value => bottom - value / ticks.at(-1) * (bottom - top);
  const guides = ticks.map(value => ({ value, y: y(value) }));
  if (scatter) {
    const across = items.map(item => item.values[0]);
    const xTicks = axisTicks(Math.max(0, ...across) || 1, across.every(Number.isInteger));
    const x = value => left + (right - left) * value / xTicks.at(-1);
    const maxSize = type === 'bubble' ? Math.max(...items.map(item => item.values[2])) : 1;
    const points = items.map(({ values }) => ({
      x: x(values[0]),
      y: y(values[1]),
      radius: type === 'bubble' ? 14 * Math.sqrt(values[2] / (maxSize || 1)) : 5
    }));
    return Object.freeze({ max, guides, columns: xTicks.map(value => ({ value, x: x(value) })), points });
  }
  const stepped = BURN_TYPES.includes(type);
  const ticksX = items.map((item, i) => stepped ? Date.parse(item.label) : i);
  const span = ticksX.at(-1) - ticksX[0];
  const positions = ticksX.map(tick => span ? left + (right - left) * (tick - ticksX[0]) / span : (left + right) / 2);
  const lines = series.map((name, j) => {
    const points = items.map((item, i) => ({ x: positions[i], y: y(item.values[j]) }));
    return { name, points, path: seriesPath(points, stepped) };
  });
  return Object.freeze({ max, guides, positions, lines });
}
