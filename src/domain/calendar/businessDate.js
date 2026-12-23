import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';

export const CALENDAR_DAY_MS = 24 * 60 * 60 * 1000;

export function businessDate(now = new Date(), timeZone = DEFAULT_CALENDAR.timezone) {
  for (const zone of [timeZone, DEFAULT_CALENDAR.timezone]) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(now);
      const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
      return `${values.year}-${values.month}-${values.day}`;
    } catch {
      // Geçersiz özel dilimde Rota takvimi kullanılır.
    }
  }
  throw new RangeError('Geçerli bir takvim günü hesaplanamadı.');
}

export function recentTaskCutoff(now = new Date()) {
  const day = businessDate(now);
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 365);
  return date.toISOString().slice(0, 10);
}
