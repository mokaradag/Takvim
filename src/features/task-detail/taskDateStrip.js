import { addWorkingDays, countWorkingDays, moveToWorkingDay, DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { addDays, diffDays, fmtISO, parseDate, startOfWeek, today } from '../../scheduling/dates/index.js';

const MIN_DAYS = 21;
const MAX_TICKS = 6;

/**
 * Kilometre taşı yaması.
 *
 * Dönüm noktası TEK bir gündür: başlangıç ve bitiş aynı tarihe çekilir, süre
 * normalleştirme sırasında sıfırlanır (bkz. calculatePlannedDurationDays).
 * Sunucu da sıfır olmayan süreli bir kilometre taşını reddeder.
 */
export function milestonePatch(date) {
  // Yedek gün de KANONİK biçimde yazılır: `today()` bir `Date` nesnesi döndürür
  // ve görev modeli tarihleri ISO metin olarak taşır.
  const day = date || fmtISO(today());
  return { milestone: true, isMilestone: true, plannedStart: day, plannedFinish: day };
}

/**
 * Şeridin kapsadığı günler. Bütün tarihler önceki çerçeveye sığıyorsa çerçeve
 * yerinde durur; ok tuşuyla bir gün kaydırmak ölçeği oynatmaz.
 */
export function stripFrame(dates, previous = null) {
  const days = dates.filter(Boolean).map((value) => parseDate(value)).sort((left, right) => left - right);
  if (!days.length) return null;
  if (previous && previous.days <= Math.max(MIN_DAYS, diffDays(days.at(-1), days[0]) + 8) * 1.5 && diffDays(days[0], previous.start) >= 0 && diffDays(days.at(-1), previous.start) < previous.days) return previous;
  const start = addDays(days[0], -3);
  return { start, days: Math.max(MIN_DAYS, diffDays(days.at(-1), start) + 5) };
}

/** Çerçevedeki pazartesiler; uzun sürede en çok `limit` tanesi yazılır. */
export function stripTicks(frame, limit = MAX_TICKS) {
  const first = diffDays(addDays(startOfWeek(frame.start), 7), frame.start) % 7;
  const step = Math.max(1, Math.ceil((frame.days - first) / 7 / limit)) * 7;
  const ticks = [];
  for (let offset = first; offset < frame.days; offset += step) ticks.push({ offset, date: addDays(frame.start, offset) });
  return ticks;
}

/** Tarihin şeritteki yeri (%). `dayPart`: günün başı 0, ortası 0,5, sonu 1. */
export function stripPlace(frame, value, dayPart = 0) {
  return Math.min(100, Math.max(0, ((diffDays(value, frame.start) + dayPart) / frame.days) * 100));
}

const shift = (value, days) => fmtISO(addDays(parseDate(value), days));

/**
 * Planı gün gün kaydıran yama. Yalnızca PLANLANAN tarihler değişir; termin,
 * gerçekleşen tarihler ve baz plan yerinde kalır. Uçlardan biri ötekini aşamaz.
 */
export function movePlan({ plannedStart, plannedFinish, milestone }, part, days, calendar = DEFAULT_CALENDAR) {
  if (milestone) return milestonePatch(shift(plannedStart || plannedFinish, days));
  if (part === 'start') {
    const next = shift(plannedStart, days);
    return { plannedStart: next > plannedFinish ? plannedFinish : next };
  }
  if (part === 'finish') {
    const next = shift(plannedFinish, days);
    return { plannedFinish: next < plannedStart ? plannedStart : next };
  }
  const duration = countWorkingDays(plannedStart, plannedFinish, calendar, { byWeeks: true });
  const start = moveToWorkingDay(shift(plannedStart, days), calendar, Math.sign(days) || 1);
  const finish = start && addWorkingDays(start, Math.max(0, duration - 1), calendar);
  return finish ? { plannedStart: fmtISO(start), plannedFinish: fmtISO(finish) } : null;
}
