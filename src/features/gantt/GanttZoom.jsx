'use client';

/** Gün başına piksel. Yıl ve Ay, yıllar süren planı tek bakışta gösterir. */
export const GANTT_ZOOMS = Object.freeze([
  Object.freeze({ id: 'yil', label: 'Yıl', pixels: 2, title: 'Birkaç yıl bir arada' }),
  Object.freeze({ id: 'ay', label: 'Ay', pixels: 7, title: 'Birkaç ay bir arada' }),
  Object.freeze({ id: 'dar', label: 'Dar', pixels: 22, title: 'Dar gün genişliği' }),
  Object.freeze({ id: 'orta', label: 'Orta', pixels: 28, title: 'Orta gün genişliği' }),
  Object.freeze({ id: 'genis', label: 'Geniş', pixels: 40, title: 'Geniş gün genişliği' })
]);
export const DEFAULT_GANTT_ZOOM = 28;

/** Günlerin tek tek yazılamadığı uzak ölçek. */
export const isLongScale = (zoom) => zoom < 14;

/** Uzak ölçekte kısa çubuk şişirilmez; içine yazı sığmıyorsa yazılmaz. */
export function barBox(width, zoom) {
  const drawn = isLongScale(zoom) ? width : Math.min(width, Math.max(20, width - 4));
  return { width: drawn, inset: (width - drawn) / 2, labelled: !isLongScale(zoom) || drawn >= 44 };
}

export function GanttZoom({ zoom, onZoom, onToday }) {
  return (
    <>
      <button type="button" className="btn sm" onClick={onToday}>Bugün</button>
      <div className="seg" role="group" aria-label="Yakınlaştırma">
        {GANTT_ZOOMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={zoom === item.pixels ? 'active' : ''}
            aria-pressed={zoom === item.pixels}
            title={item.title}
            onClick={() => onZoom(item.pixels)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </>
  );
}
