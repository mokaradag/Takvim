import { COUNTED_FROM, HISTORY_START, workdaysBetween } from './history.js';
import { hazardTable, survivalCurve, survivalDay } from './survival.js';

/**
 * İş yaşı: açık iş, benzerlerinin alışılmış süresini aştı mı?
 *
 * Süre iş günüyle, geldiği günden başlayarak sayılır. Yinelenen işler kısa
 * sürelidir; ayrı eğriyle değerlendirilir ki tek seferlik uzun işi olağandışı
 * göstermesinler. Pay, işin yaşına ulaşan benzer işlerin payıdır: %8, "yüz işten
 * sekizi bu kadar uzun sürdü" demektir.
 */

/** Bu paya eşit veya daha düşük payla ulaşılan yaş olağandışıdır. */
export const UNUSUAL_SHARE = 0.1;
/** Eğrinin ilk günden o yaşa kadar her gün en az bu kadar işe dayanması gerekir; destek koparsa sonrası için sonuç söylenmez. */
export const MIN_AT_RISK = 10;

function durationCurve(items, workday) {
  const spells = items.filter((item) => item.arrival != null && item.arrival > COUNTED_FROM && item.arrival <= 0 && (item.finish == null || item.finish >= HISTORY_START)).map(({ arrival, finish }) => ({
    // Pencereden önce biten iş görülmez; önce gelmiş iş, görülmeyenlerin ulaşabildiği en uzun süreden sonra gözlenir.
    enter: arrival < HISTORY_START ? Math.max(1, workdaysBetween(workday, arrival, HISTORY_START - 1)) + 1 : 1,
    // Hafta sonu gelip aynı gün biten iş de bir gün sürmüş sayılır.
    exit: Math.max(1, workdaysBetween(workday, arrival, finish ?? 0)), event: finish != null
  }));
  // Eğri gözlenen en uzun yaşa kadar uzanır; iş günü sayacının aralığı onu kendiliğinden sınırlar.
  const points = survivalCurve(hazardTable(spells, 1, spells.reduce((longest, spell) => Math.max(longest, spell.exit), 1)));
  const gap = points.findIndex((point) => point.atRisk < MIN_AT_RISK);
  const supported = gap < 0 ? points.length : gap;
  // Yarı ve %85 yaşları da yalnız desteklenen bölümden okunur; oraya kadar ulaşılmadıysa söylenmez.
  const reliable = points.slice(0, supported);
  return { supported, size: spells.filter((spell) => spell.event).length, points, half: survivalDay(reliable, 0.5), most: survivalDay(reliable, 0.15) };
}

export function workAging(items, open, workday) {
  const curves = new Map([false, true].map((planned) => [planned, durationCurve(items.filter((item) => item.planned === planned), workday)]));
  const rows = open.filter((item) => item.arrival != null).map((item) => {
    const curve = curves.get(item.planned);
    const age = Math.max(1, workdaysBetween(workday, item.arrival, 0));
    // `age` gününe açık ulaşan işlerin payı, bir önceki günün sonundaki paydır; desteği de o güne kadar aranır.
    // `age` gününün kendi risk kümesi aranmaz: olağandışı iş zaten çok az benzerin ulaştığı yaştadır.
    const lowerBound = item.arrival <= COUNTED_FROM;
    const enough = !lowerBound && curve.supported > 0 && age <= curve.supported + 1;
    const share = enough ? (age === 1 ? 1 : curve.points[age - 2].survival) : null;
    return {
      item, age, lowerBound, share, unusual: share != null && share <= UNUSUAL_SHARE + Number.EPSILON,
      half: enough ? curve.half : null, most: enough ? curve.most : null
    };
  });
  return { curves, rows: rows.sort((left, right) => (left.share ?? 1) - (right.share ?? 1) || right.age - left.age) };
}
