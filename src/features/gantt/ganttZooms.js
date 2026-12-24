/** Gün başına piksel, uzaktan yakına. Yıl ve Ay, yıllar süren planı tek bakışta gösterir. */
export const GANTT_ZOOMS = Object.freeze([
  Object.freeze({ id: 'yil', label: 'Yıl', pixels: 2 }),
  Object.freeze({ id: 'ay', label: 'Ay', pixels: 7 }),
  Object.freeze({ id: 'dar', label: 'Dar', pixels: 22 }),
  Object.freeze({ id: 'orta', label: 'Orta', pixels: 28 }),
  Object.freeze({ id: 'genis', label: 'Geniş', pixels: 40 })
]);
export const DEFAULT_GANTT_ZOOM = 28;

/** Günlerin tek tek yazılamadığı uzak ölçek. */
export const isLongScale = (zoom) => zoom < 14;

/** Bir adım yakın ya da uzak ölçek; sınırdaysa `null`. */
export function nextGanttZoom(zoom, step) {
  return GANTT_ZOOMS[GANTT_ZOOMS.findIndex((item) => item.pixels === zoom) + step]?.pixels ?? null;
}
