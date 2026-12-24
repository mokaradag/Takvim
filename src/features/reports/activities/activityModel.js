import { Icons } from '../../../components/icons.jsx';
import { DEFAULT_CALENDAR } from '../../../scheduling/calendars/index.js';

/** Sunucunun hareket türleri: süzgeç adı, cümledeki eylemi ve tablodaki adı. */
export const ACTIVITY_KINDS = Object.freeze({
  created: { filter: 'Oluşturulan', verb: 'oluşturdu', label: 'Oluşturuldu', Icon: Icons.Plus },
  updated: { filter: 'Güncellenen', verb: 'güncelledi', label: 'Güncellendi', Icon: Icons.Edit },
  completed: { filter: 'Tamamlanan', verb: 'tamamladı', label: 'Tamamlandı', Icon: Icons.Check },
  deleted: { filter: 'Silinen', verb: 'sildi', label: 'Silindi', Icon: Icons.Trash }
});

const format = (options) => new Intl.DateTimeFormat('tr-TR', { timeZone: DEFAULT_CALENDAR.timezone, ...options });
const time = format({ hour: '2-digit', minute: '2-digit' });
const stamp = format({ day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = format({ day: 'numeric', month: 'short', weekday: 'long' });
const dayWithYear = format({ day: 'numeric', month: 'short', year: 'numeric', weekday: 'long' });
const key = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_CALENDAR.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });

export const activityTime = (occurredAt) => time.format(new Date(occurredAt));
export const activityStamp = (occurredAt) => stamp.format(new Date(occurredAt));

/** Takvim gününü kaydırır; `day` YYYY-AA-GG biçimindedir. */
export function shiftDay(value, offset) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function dayTitle(date, dayKey, todayKey) {
  const text = (dayKey.slice(0, 4) === todayKey.slice(0, 4) ? day : dayWithYear).format(date);
  if (dayKey === todayKey) return `Bugün, ${text}`;
  return dayKey === shiftDay(todayKey, -1) ? `Dün, ${text}` : text;
}

/** Sunucunun yeniden eskiye sıraladığı hareketleri Türkiye gününe göre böler. */
export function groupByDay(items, todayKey) {
  const days = [];
  for (const item of items) {
    const date = new Date(item.occurredAt);
    const dayKey = key.format(date);
    if (days.at(-1)?.key !== dayKey) days.push({ key: dayKey, title: dayTitle(date, dayKey, todayKey), items: [] });
    days.at(-1).items.push(item);
  }
  return days;
}

/**
 * Terminin sırayla aldığı değerler. İlk değer, ilk değişiklikten önceki termindir; oluşturma hareketi
 * gösterilen kümede değilse "ilk termin" sayılmaz, çünkü daha eski bir değişiklik görülmüyor olabilir.
 */
export function targetSteps(items) {
  const steps = [];
  for (const item of [...items].reverse()) {
    const change = item.parts?.find((part) => part.field === 'targetFinish');
    if (!change) continue;
    const created = item.kind === 'created';
    if (!steps.length && !created && change.before) steps.push({ value: change.before, note: 'önceki termin' });
    steps.push({ value: change.after || 'boş', note: created ? 'ilk termin' : item.actorName });
  }
  return steps.length > 1 ? steps : [];
}
