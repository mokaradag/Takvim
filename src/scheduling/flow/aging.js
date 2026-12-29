import { HISTORY_START, workdaysBetween } from './history.js';
import { hazardTable, survivalCurve, survivalDay } from './survival.js';

/**
 * İş yaşı: açık iş, benzerlerinin alışılmış süresini aştı mı?
 *
 * Süre iş günüyle, geldiği günden başlayarak sayılır. Yinelenen işler kısa
 * sürelidir; ayrı eğriyle değerlendirilir ki tek seferlik uzun işi olağandışı
 * göstermesinler. Pay, işin yaşına ulaşan benzer işlerin payıdır: %8, "yüz işten
 * sekizi bu kadar uzun sürdü" demektir.
 */

const MAX_AGE = 260;
/** Bu payın altındaki yaş olağandışıdır. */
export const UNUSUAL_SHARE = 0.1;
/** Eğrinin o yaşta en az bu kadar işe dayanması gerekir; altında sonuç söylenmez. */
export const MIN_AT_RISK = 10;

function durationCurve(items, workday) {
  const spells = items.filter((item) => item.arrival != null && item.arrival <= 0 && (item.finish == null || item.finish >= HISTORY_START)).map(({ arrival, finish }) => ({
    enter: arrival < HISTORY_START ? workdaysBetween(workday, arrival, HISTORY_START) : 1,
    // Hafta sonu gelip aynı gün biten iş de bir gün sürmüş sayılır.
    exit: Math.max(1, workdaysBetween(workday, arrival, finish ?? 0)), event: finish != null
  }));
  const points = survivalCurve(hazardTable(spells, 1, MAX_AGE));
  return { size: spells.filter((spell) => spell.event).length, points, half: survivalDay(points, 0.5), most: survivalDay(points, 0.15) };
}

export function workAging(items, open, workday) {
  const curves = new Map([false, true].map((planned) => [planned, durationCurve(items.filter((item) => item.planned === planned), workday)]));
  const rows = open.filter((item) => item.arrival != null).map((item) => {
    const curve = curves.get(item.planned);
    const age = Math.max(1, workdaysBetween(workday, item.arrival, 0));
    // `age` gününe açık ulaşan işlerin payı, bir önceki günün sonundaki paydır.
    const point = age > 1 ? curve.points[age - 2] : { survival: 1, atRisk: curve.points[0]?.atRisk ?? 0 };
    const share = point && point.atRisk >= MIN_AT_RISK ? point.survival : null;
    return { item, age, share, unusual: share != null && share < UNUSUAL_SHARE, half: curve.half, most: curve.most };
  });
  return { curves, rows: rows.sort((left, right) => (left.share ?? 1) - (right.share ?? 1) || right.age - left.age) };
}
