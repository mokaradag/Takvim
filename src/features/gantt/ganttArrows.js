const STUB = 10;
/** Kırpılan uçlar ekranda görünmesin diye bölgenin dışında bırakılan pay. */
const MARGIN = 24;

/** Okun köşeleri; ardışık iki köşe her zaman yatay ya da dikey hizadadır. */
function corners({ fromX, fromY, toX, toY, fromSide, toSide }) {
  if (fromSide === 'L' && toSide === 'L') {
    const x = Math.min(fromX, toX) - STUB;
    return [[fromX, fromY], [x, fromY], [x, toY], [toX, toY]];
  }
  if (fromSide === 'R' && toSide === 'R') {
    const x = Math.max(fromX, toX) + STUB;
    return [[fromX, fromY], [x, fromY], [x, toY], [toX, toY]];
  }
  const leave = fromSide === 'R' ? fromX + STUB : fromX - STUB;
  if (fromSide === 'R' && toX > fromX) {
    const turn = Math.min(leave, (fromX + toX) / 2);
    return [[fromX, fromY], [turn, fromY], [turn, toY], [toX, toY]];
  }
  const enter = toSide === 'L' ? toX - STUB : toX + STUB;
  const middle = (fromY + toY) / 2;
  return [[fromX, fromY], [leave, fromY], [leave, middle], [enter, middle], [enter, toY], [toX, toY]];
}

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

/**
 * Ok, çizilen satırlardan en az birine bağlı mı ve çizilen günlere değiyor mu?
 * İki ucu da uzakta olan ok, ekrandaki işler hakkında bir şey söylemez.
 */
export function isArrowVisible({ fromX, fromY, toX, toY }, view) {
  const drawn = (y) => y >= view.top && y <= view.bottom;
  return (drawn(fromY) || drawn(toY))
    && Math.min(fromX, toX) - 12 <= view.right && Math.max(fromX, toX) + 12 >= view.left;
}

/** İlişki türü yazısının yeri; çizilen bölgenin dışındaysa `null`. */
export function arrowLabel({ fromX, fromY, toX, toY }, view) {
  const x = (fromX + toX) / 2;
  const y = (fromY + toY) / 2;
  const visible = x >= view.left - MARGIN && x <= view.right + MARGIN && y >= view.top - MARGIN && y <= view.bottom + MARGIN;
  return visible ? { x, y } : null;
}

/**
 * Bağımlılık okunun yolu, çizilen bölgeye kırpılmış olarak.
 *
 * Uzak iki işi bağlayan kesikli bir ok yüz binlerce piksel sürebilir; tarayıcı
 * görünmeyen bütün kesikleri de çiziyordu. Kenarlar yatay ya da dikey olduğundan
 * köşeleri bölgenin sınırına çekmek görünen kısmı değiştirmez.
 */
export function arrowPath(arrow, view) {
  return corners(arrow).map(([x, y], index) => {
    const left = clamp(x, view.left - MARGIN, view.right + MARGIN);
    const top = clamp(y, view.top - MARGIN, view.bottom + MARGIN);
    return `${index ? 'L' : 'M'} ${left} ${top}`;
  }).join(' ');
}
