/** Rehberli turun yerleşimi: saf hesap, sayfaya dokunmaz. Birimler yakınlaştırmadan arındırılmış pikseldir. */
const LABEL_HEIGHT = 28;
const ROW = 36;
const clash = 1e5;
// Çizgi bundan uzayacaksa etiket, bölgenin içinde işaretin yanına konur.
const INSIDE = 150;
const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));

/**
 * Aydınlık kalan bölge: öğelerin birleşimi, payı ve sınırı.
 * Uzun bir tablo bütünüyle aydınlatılmaz; etiketlere yer kalsın diye başı gösterilir.
 */
export function litRegion(rects, stage, { pad = 8, maxHeight = (stage.bottom - stage.top) * .62 } = {}) {
  if (!rects.length) return null;
  const left = clamp(Math.min(...rects.map((r) => r.left)) - pad, stage.left + 4, stage.right);
  const right = clamp(Math.max(...rects.map((r) => r.right)) + pad, stage.left, stage.right - 4);
  const top = clamp(Math.min(...rects.map((r) => r.top)) - pad, stage.top + 4, stage.bottom);
  const bottom = clamp(Math.min(Math.max(...rects.map((r) => r.bottom)) + pad, top + maxHeight), stage.top, stage.bottom - 4);
  return right - left > 8 && bottom - top > 8 ? { left, top, right, bottom } : null;
}

/** Öğenin içinde oranla (0–1) verilen nokta; aydınlık bölgenin dışına düşerse `null`. */
export function markPoint(rect, x, y, region) {
  const point = [rect.left + (rect.right - rect.left) * x, rect.top + (rect.bottom - rect.top) * y];
  const inside = point[0] >= region.left && point[0] <= region.right && point[1] >= region.top && point[1] <= region.bottom;
  return inside ? point : null;
}

function candidates({ point: [x, y], width }, region, stage) {
  const list = [];
  const add = (left, top, end, extra = 0) => {
    if (left < stage.left || left + width > stage.right || top < stage.top || top + LABEL_HEIGHT > stage.bottom) return;
    const [dx, dy] = [Math.abs(end[0] - x), Math.abs(end[1] - y)];
    // Eğik çizgi, düz çizgiden pahalıdır.
    list.push({ left, top, right: left + width, bottom: top + LABEL_HEIGHT, end, cost: extra + Math.hypot(dx, dy) + Math.min(dx, dy) * 1.2 });
  };
  for (let row = 0; row < 4; row += 1) {
    for (const shift of [0, 16 - width / 2, width / 2 - 16, -40, 40, -84, 84]) {
      const left = clamp(x + shift - width / 2, stage.left, stage.right - width);
      const endX = clamp(x, left + 12, left + width - 12);
      const [above, below] = [region.top - 20 - row * ROW, region.bottom + 20 + row * ROW];
      add(left, above - LABEL_HEIGHT, [endX, above]);
      add(left, below, [endX, below]);
    }
  }
  for (const shift of [0, -ROW, ROW, -2 * ROW, 2 * ROW]) {
    add(region.right + 30, y + shift - LABEL_HEIGHT / 2, [region.right + 30, y + shift]);
    add(region.left - 30 - width, y + shift - LABEL_HEIGHT / 2, [region.left - 30, y + shift]);
  }
  // Yanda duran etiket, işaretin gösterdiği yazıyı örtebilir; altı ve üstü önce denenir.
  for (const [left, top, end, extra] of [
    [x - width / 2, y + 24, [x, y + 24], INSIDE], [x - width / 2, y - 24 - LABEL_HEIGHT, [x, y - 24], INSIDE],
    [x - 24 - width, y - LABEL_HEIGHT / 2, [x - 24, y], INSIDE + 20], [x + 24, y - LABEL_HEIGHT / 2, [x + 24, y], INSIDE + 20]
  ]) {
    if (left < region.left || left + width > region.right) continue;
    add(left, top, end, extra);
  }
  return list.sort((a, b) => a.cost - b.cost);
}

const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const cross = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
function lineMeets(a, b, box) {
  const [l, t, r, d] = [box.left - 6, box.top - 6, box.right + 6, box.bottom + 6];
  const inside = ([x, y]) => x > l && x < r && y > t && y < d;
  return inside(a) || inside(b) || cross(a, b, [l, t], [r, d]) || cross(a, b, [l, d], [r, t]);
}
function distance([x, y], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const along = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - ax - along * dx, y - ay - along * dy);
}
function conflict(p, a, q, b) {
  const overlap = a.left < b.right + 8 && b.left < a.right + 8 && a.top < b.bottom + 6 && b.top < a.bottom + 6;
  return (overlap ? clash : 0)
    + (cross(p, a.end, q, b.end) ? clash : 0)
    + (lineMeets(p, a.end, b) || lineMeets(q, b.end, a) ? clash : 0)
    + (distance(q, p, a.end) < 12 || distance(p, q, b.end) < 12 ? clash / 2 : 0);
}

/**
 * Etiketleri aydınlık bölgenin çevresine, çizgi çok uzayacaksa işaretin yanına
 * yerleştirir. Etiketler birbirine, çizgilere ve anlatım bandına binmez; çakışmadan
 * sığmayan etiketin yeri `null` döner ve adı anlatımda yazar.
 *
 * @param {{point: [number, number], width: number}[]} marks
 */
export function placeLabels(region, marks, stage) {
  const choices = marks.map((mark) => candidates(mark, mark.box ?? region, stage).slice(0, 36));
  let best = { cost: Infinity, picks: marks.map(() => null) };
  const search = (index, picks, cost) => {
    if (cost >= best.cost) return;
    if (index === marks.length) { best = { cost, picks }; return; }
    for (const choice of choices[index]) {
      const extra = picks.reduce((sum, pick, i) => sum + (pick ? conflict(marks[i].point, pick, marks[index].point, choice) : 0), 0);
      if (extra < clash) search(index + 1, [...picks, choice], cost + choice.cost + extra);
    }
    search(index + 1, [...picks, null], cost + clash);
  };
  search(0, [], 0);
  return best.picks;
}

/** Köşeleri yuvarlak delikli örtünün yolu. Bölge yokken delik ortada, sıfır boyludur; böylece açılışı da hareketlidir. */
export function scrimPath(region, { width, height }) {
  const box = region ?? { left: width / 2, right: width / 2, top: height / 2, bottom: height / 2 };
  const r = region ? 7 : 0;
  const [l, t, e, b] = [box.left, box.top, box.right, box.bottom].map(Math.round);
  return `path(evenodd, "M0 0H${width}V${height}H0ZM${l + r} ${t}H${e - r}Q${e} ${t} ${e} ${t + r}V${b - r}Q${e} ${b} ${e - r} ${b}H${l + r}Q${l} ${b} ${l} ${b - r}V${t + r}Q${l} ${t} ${l + r} ${t}Z")`;
}
