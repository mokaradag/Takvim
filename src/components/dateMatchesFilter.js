/**
 * Sütun tarih süzgeci eşleşmesi.
 *
 * `ui-extras.jsx` içinden AYRI bir modüle alınmıştır: işlev tamamen saftır ve
 * hiç JSX içermez, ama JSX taşıyan bir dosyada durduğu için düz Node ile
 * içe aktarılamıyordu. Davranış bu yüzden yalnızca KAYNAK METNİ üzerinden
 * sınanabiliyordu; öyle bir sınama kuralın kendisini değil, yazılışını
 * sabitler ve ilk yeniden düzenlemede yanlış yerde kırılır.
 */
import { addDays, endOfWeek, fmtISO, parseDate, startOfWeek, today } from '../scheduling/dates/index.js';

export const DATE_FILTER_PRESETS = [
  ['overdue', 'Geciken'],
  ['today', 'Bugün'],
  ['tomorrow', 'Yarın'],
  ['lastWeek', 'Geçen hafta'],
  ['thisWeek', 'Bu hafta'],
  ['nextWeek', 'Gelecek hafta'],
  ['lastMonth', 'Geçen ay'],
  ['thisMonth', 'Bu ay'],
  ['nextMonth', 'Gelecek ay'],
  ['last7', 'Son 7 gün'],
  ['last30', 'Son 30 gün'],
  ['next30', 'Sonraki 30 gün'],
  ['none', 'Tarihsiz']
];

/** Kayıt zamanı geçmiştir; gelecek günlerin hazır seçimleri orada anlamsızdır. */
export const PAST_DATE_PRESETS = ['today', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30'];

export function dateMatchesFilter(iso, spec, referenceDay = today()) {
  if (!spec) return true;
  if (spec.mode === 'preset' && spec.preset === 'none') return !iso;
  const t = referenceDay;
  // EKSİK ya da çözülemeyen tarih hiçbir aralıkla eşleşmez; onu yalnızca
  // "Tarihsiz" ön ayarı gösterir.
  //
  // Ölçüt `parseDate`in SESSİZ YEDEĞİdir: `parseDate(value)` yalancı (falsy)
  // her değerde `new Date()` — yani BUGÜNÜ — döndürür. Elenmezlerse tarihsiz
  // bir Gantt satırı `before`/`after`/`range` süzgeçlerinden geçer ve dahası
  // "bugün" ön ayarıyla eşleşir. `TasksView` bu değerleri çağrı öncesinde
  // zaten eliyor, `GanttView` ise doğrudan veriyordu.
  //
  // `0` da bu kümededir: `!0` doğru olduğu için sayısal dal hiç çalışmaz ve
  // `parseDate(0)` dönem başlangıcını DEĞİL bugünü verir. "Sayısal dönem
  // damgasını koru" biçiminde bir düzeltme bu yüzden yanlıştır; `0` süzgece
  // sokulursa bozuk bir kayıt güncel tarihle eşleşir.
  //
  // Mantıksal değerler ayrıca elenir: `true` yalancı değildir ve
  // `parseDate(true)` 1 Ocak 1970'i verir. Sonlu olmayan sayılar da öyle.
  if (!iso
    || typeof iso === 'boolean'
    || (typeof iso === 'number' && !Number.isFinite(iso))
    || (typeof iso === 'string' && !iso.trim())
  ) return false;
  const d = parseDate(iso);
  if (Number.isNaN(d?.getTime?.())) return false;
  // Takvim dışı ISO günleri sonraki aya taşınarak eşleşmemelidir.
  const datePart = typeof iso === 'string' ? iso.trim().split(/[T\s]/)[0] : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart) && fmtISO(d) !== datePart) return false;
  if (spec.mode === 'range') {
    if (spec.from && d < parseDate(spec.from)) return false;
    if (spec.to && d > parseDate(spec.to)) return false;
    return true;
  }
  if (spec.mode === 'before') {
    if (spec.to && d > parseDate(spec.to)) return false;
    return true;
  }
  if (spec.mode === 'after') {
    if (spec.from && d < parseDate(spec.from)) return false;
    return true;
  }
  if (spec.mode === 'preset') {
    const range = datePresetRange(spec.preset, t);
    if (!range) return true;
    const day = fmtISO(d);
    return (!range.from || day >= range.from) && (!range.to || day <= range.to);
  }
  return true;
}

/** Zaman damgasının yerel takvim günü; tarih süzgeci günlerle karşılaştırır. */
export function timestampDay(value) {
  const time = value ? new Date(value) : null;
  return time && !Number.isNaN(time.getTime()) ? fmtISO(time) : '';
}

/** Hazır seçimin kapsadığı günler (uçlar dahil); sunucuda süzülen tablolar da bunu gönderir. */
export function datePresetRange(preset, referenceDay = today()) {
  const t = referenceDay;
  const month = (offset) => [new Date(t.getFullYear(), t.getMonth() + offset, 1), new Date(t.getFullYear(), t.getMonth() + offset + 1, 0)];
  const week = (offset) => [startOfWeek(addDays(t, offset * 7)), endOfWeek(addDays(t, offset * 7))];
  const ranges = new Map([
    ['overdue', () => [null, addDays(t, -1)]],
    ['today', () => [t, t]],
    ['tomorrow', () => [addDays(t, 1), addDays(t, 1)]],
    ['lastWeek', () => week(-1)],
    ['thisWeek', () => week(0)],
    ['nextWeek', () => week(1)],
    ['lastMonth', () => month(-1)],
    ['thisMonth', () => month(0)],
    ['nextMonth', () => month(1)],
    ['last7', () => [addDays(t, -7), t]],
    ['last30', () => [addDays(t, -30), t]],
    ['next30', () => [t, addDays(t, 30)]]
  ]);
  const range = ranges.get(preset);
  if (!range) return null;
  const [from, to] = range();
  return { from: from ? fmtISO(from) : '', to: to ? fmtISO(to) : '' };
}
