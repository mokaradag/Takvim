/**
 * Darboğaz ölçüsü: iş hangi kolda birikiyor?
 *
 * Bir haftanın farkı çoğu zaman oynamadır. "Birikiyor" denebilmesi için haftalık
 * net akışın (gelen eksi biten) ortalaması, kendi %80 güven aralığıyla sıfırın
 * üstünde kalmalıdır. Açık iş, kolun kendi temposuyla haftaya çevrilir; böylece
 * büyüklükleri farklı kollar aynı ölçüde okunur.
 */

export const PRESSURE_WEEKS = 12;
/** On iki haftalık ortalamanın %80 aralığı (Student t, 11 serbestlik derecesi). */
const T80 = 1.363;

/**
 * Haftalardan birinde biten işlerin hiçbirinin geldiği gün bilinmiyorsa o haftanın geleni sıfır değil, bilinmeyendir; dönemin toplamı da
 * söylenemez. Tempo, birikme, olağan aralık ve öngörü aynı kurala uyar.
 */
export const arrivalsUnknown = (weeks, arrivals) => arrivals === 0 || weeks.some((week) => week.done && !week.dated);

/** `flow`, kolun haftalık akışıdır (bkz. weeklyFlow). */
export function flowPressure({ weeks, firstWeek, arrivals }, count = PRESSURE_WEEKS) {
  const recent = weeks.slice(-count);
  const open = recent.at(-1).open;
  const done = recent.reduce((sum, week) => sum + week.done, 0) / count;
  if (weeks.length - firstWeek < count) return { open, state: 'unknown', weeks: recent };
  // Gelişler bilinmiyorsa birikme de erime de söylenemez; ama biten işler sayılmıştır, tempo ve kaç haftalık iş olduğu gizlenmez.
  if (arrivalsUnknown(recent, arrivals)) return { open, state: 'unknown', weeks: recent, done, weeksOfWork: done ? open / done : null };
  const changes = recent.map((week) => week.incoming + week.planned - week.done);
  const net = changes.reduce((sum, value) => sum + value, 0) / count;
  const variance = changes.reduce((sum, value) => sum + (value - net) ** 2, 0) / (count - 1);
  const reach = T80 * Math.sqrt(variance / count);
  return {
    open, net, low: net - reach, high: net + reach, done, weeks: recent,
    incoming: recent.reduce((sum, week) => sum + week.incoming + week.planned, 0) / count,
    // Hiç iş bitirmeyen kolun kaç haftalık işi olduğu söylenemez; sonsuz ya da sıfır değildir.
    weeksOfWork: done ? open / done : null,
    state: net - reach > 0 ? 'growing' : net + reach < 0 ? 'shrinking' : 'steady'
  };
}
