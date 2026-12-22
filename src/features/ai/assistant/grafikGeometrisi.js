import { BURN_TYPES } from '../../../domain/ai/answerChart.js';
import { CALENDAR_DAY_MS } from '../../../domain/calendar/businessDate.js';

/** Planın ilk ve son günü süreye dahildir. */
export function scheduleGeometry(items) {
  const ranges = items.map(item => ({ start: Date.parse(item.start), end: Date.parse(item.date) + CALENDAR_DAY_MS }));
  const first = Math.min(...ranges.map(range => range.start));
  const span = Math.max(...ranges.map(range => range.end)) - first;
  return ranges.map(({ start, end }) => ({ left: (start - first) / span * 100, width: (end - start) / span * 100 }));
}

/** Bitiş sayaçları bir sonraki kayıt gününe kadar sabit kalır. Ara köşeler veri noktası değildir. */
function seriesPath(points, stepped) {
  return points.map(({ x, y }, i) => stepped && i > 0 ? `${x},${points[i - 1].y} ${x},${y}` : `${x},${y}`).join(' ');
}

/** Doğrulanmış serilerin ortak ölçeği ve çizim koordinatları. Tek bitiş günü eksenin ortasındadır. */
export function seriesGeometry({ type, items, series }) {
  const scatter = type === 'scatter' || type === 'bubble';
  const max = Math.max(1, ...items.flatMap(item => scatter ? [item.values[1]] : item.values));
  if (type === 'heatmap') return { max };
  const y = value => 134 - value / max * 112;
  if (scatter) {
    const maxX = Math.max(1, ...items.map(item => item.values[0]));
    const maxSize = type === 'bubble' ? Math.max(...items.map(item => item.values[2])) : 1;
    const points = items.map(({ values }) => ({
      x: 28 + 284 * values[0] / maxX,
      y: y(values[1]),
      radius: type === 'bubble' ? 14 * Math.sqrt(values[2] / maxSize) : 4
    }));
    return Object.freeze({ max, maxX, points });
  }
  const stepped = BURN_TYPES.includes(type);
  const ticks = items.map((item, i) => stepped ? Date.parse(item.label) : i);
  const span = ticks.at(-1) - ticks[0];
  const positions = ticks.map(tick => span ? 28 + 284 * (tick - ticks[0]) / span : 170);
  const lines = series.map((name, j) => {
    const points = items.map((item, i) => ({ x: positions[i], y: y(item.values[j]) }));
    return { name, points, path: seriesPath(points, stepped) };
  });
  return Object.freeze({ max, lines });
}
