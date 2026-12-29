/**
 * Bilgin'in yedi yüzlü taşı: kurumsal yedigenin geometrisi. İşaret ve karşılama
 * ekranı aynı yüzleri kullanır; ölçüler 24 birimlik çizim alanındadır.
 */
export const STONE_SIDES = 7;
/* Işık sabittir, taş döner: yüzün tonu taştaki sırasına değil, durduğu yere bağlıdır. */
export const STONE_TONES = Object.freeze([1, .9, .76, .62, .5, .42, .58]);
const CENTER = 12;
/* Yüzün iç kenarı dış kenara göre bu kadar köşe döner: taşa kesme görünümü veren eğim. */
const TWIST = 0.62;

const round = (value) => Number(value.toFixed(2));

/** Yedigenin `step` köşesi yönünde, merkezden `radius` uzaktaki nokta. */
export function corner(radius, step, center = CENTER) {
  const angle = (step * 2 * Math.PI) / STONE_SIDES - Math.PI / 2;
  return [center + radius * Math.cos(angle), center + radius * Math.sin(angle)];
}

/** Noktaları köşeleri yuvarlatılmış kapalı bir yola çevirir. */
function roundedPath(points, radius) {
  const toward = (from, to) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [0, 1].map((axis) => round(from[axis] + ((to[axis] - from[axis]) / length) * radius));
  };
  return `${points.map((point, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    return `${index ? 'L' : 'M'}${toward(point, before)}Q${point.map(round)} ${toward(point, after)}`;
  }).join('')}Z`;
}

/** Noktaları ağırlık merkezine doğru, kenarlar yaklaşık `distance` birim içeri girecek kadar küçültür. */
function inset(points, distance) {
  const middle = [0, 1].map((axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
  const reach = points.reduce((sum, point) => sum + Math.hypot(point[0] - middle[0], point[1] - middle[1]), 0) / points.length;
  const scale = 1 - (distance * Math.SQRT2) / reach;
  return points.map((point) => [0, 1].map((axis) => middle[axis] + (point[axis] - middle[axis]) * scale));
}

/**
 * Taşın yüzleri, tepe köşesinden saat yönünde.
 *
 * @param {{outer: number, inner: number, gap: number, corner: number, node: number}} options
 *   dış ve iç yarıçap, yüzler arasındaki boşluk, köşe yuvarlaklığı ve çalışırken yüzün indiği noktanın uzaklığı
 */
export function stoneFacets({ outer, inner, gap, corner: cornerRadius, node }) {
  return Array.from({ length: STONE_SIDES }, (_, index) => ({
    path: roundedPath(inset([
      corner(outer, index), corner(outer, index + 1), corner(inner, index + 1 + TWIST), corner(inner, index + TWIST)
    ], gap / 2), cornerRadius),
    node: corner(node, index + TWIST).map(round),
    way: corner(1, index + TWIST, 0).map(round)
  }));
}
