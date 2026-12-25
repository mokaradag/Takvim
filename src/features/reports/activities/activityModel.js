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
 * Terminin sırayla aldığı değerler. İlk güncellemenin açıkça `null` olan önceki değeri "boş" olarak korunur.
 * Ara hareketlerin görünmediği (önceki değer son görünen değerle uyuşmayan) ya da ayrıntıların kısaltıldığı
 * durumlarda sahte bir geçiş zinciri üretilmez.
 */
export function targetTimeline(items) {
  const steps = [];
  let sawTargetChange = false;
  let hasLimited = false;
  for (const item of [...items].reverse()) {
    if (item.detailsLimited) hasLimited = true;
    const change = Array.isArray(item.parts) ? item.parts.find((part) => part.field === 'targetFinish') : null;
    if (!change) continue;
    sawTargetChange = true;
    const created = item.kind === 'created';
    const beforeValue = change.before || 'boş';
    if (!steps.length && !created) {
      steps.push({ value: beforeValue, note: 'önceki termin' });
    } else if (steps.length && !created && steps.at(-1).value !== beforeValue) {
      return { steps: [], incomplete: true };
    }
    steps.push({ value: change.after || 'boş', note: created ? 'ilk termin' : item.actorName });
  }
  if (hasLimited && sawTargetChange) return { steps: [], incomplete: true };
  return { steps: steps.length > 1 ? steps : [], incomplete: false };
}

export function targetSteps(items) {
  return targetTimeline(items).steps;
}
