import { businessDate, CALENDAR_DAY_MS } from '../calendar/businessDate.js';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';

/**
 * Otomatik görev hatırlatma ilkesi.
 *
 * Modül SAFTIR: zaman, veritabanı ve ağ bağımlılığı yoktur; referans an dışarıdan
 * verilir. Böylece "pencereye girdi mi", "sıklık doldu mu" ve "bu aralık için
 * zaten gönderildi mi" soruları duvar saatinden bağımsız olarak sınanabilir.
 *
 * Kavramlar:
 *  - **Pencere**: termine ne kadar kala hatırlatmanın BAŞLAYACAĞI süre
 *    (örn. 7 gün). `kalan süre = termin - şimdi`.
 *  - **Sıklık**: pencere içindeyken hatırlatmanın ne sıklıkla YİNELENECEĞİ
 *    (örn. 2 günde bir).
 *  - **Aralık anahtarı (slot)**: pencere içindeki kaçıncı yinelemede
 *    olduğumuzu belirleyen DETERMİNİST anahtar. Zamanlayıcı saatte bir çalışsa
 *    bile aynı aralık için aynı anahtar üretilir; kalıcı gönderim geçmişi bu
 *    anahtarı benzersiz kabul ettiği için kopya ileti oluşamaz.
 *
 * Anahtar; termin, pencere ve sıklık değerlerini de taşır. Yönetici ayarları
 * değiştirdiğinde yeni bir aralık dizisi başlar; eski gönderimler yeni
 * yapılandırmayı susturmaz.
 */

export const REMINDER_UNITS = Object.freeze(['day', 'hour']);
export const REMINDER_UNIT_LABELS = Object.freeze({ day: 'gün', hour: 'saat' });

const MINUTES_PER_UNIT = Object.freeze({ day: 1440, hour: 60 });
const MAX_WINDOW_MINUTES = 365 * 1440;
export const MAX_REMINDER_FREQUENCY = 2147483647;
export const MAX_OVERDUE_FREQUENCY_DAYS = 365;
export const MAX_MANUAL_REMINDER_TASKS = 25;
export const OVERDUE_DELIVERY_HOUR = 9;
const reminderTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_CALENDAR.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
// Kırpma BİRİM ÜZERİNDEN yapılır: yalnızca `windowMinutes` sınırlandığında
// kaydedilen/gösterilen değer ("730 gün") motorun kullandığı süreden (365 gün)
// sapıyordu. Arayüzdeki `max` sunucu ucunu ve eski kayıtları korumaz.
export const MAX_REMINDER_WINDOW_VALUE = Object.freeze({ day: 365, hour: 365 * 24 });

/** Tamamlanmış/iptal edilmiş sayılan durumlar; hatırlatma DURUR. */
export const CLOSED_TASK_STATUSES = Object.freeze(['done', 'completed', 'cancelled', 'canceled', 'iptal']);

export const DEFAULT_REMINDER_SETTINGS = Object.freeze({
  // Kurulumdan hemen sonra kimseye habersiz posta gitmemesi için otomatik
  // gönderim KAPALI gelir; şablon ve zamanlama varsayılanları hazırdır.
  automaticEnabled: false,
  windowValue: 7,
  windowUnit: 'day',
  frequencyValue: 2,
  frequencyUnit: 'day',
  overdueEnabled: false,
  overdueFrequencyDays: 1
});

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function unit(value, fallback) {
  const text = String(value ?? '').trim().toLowerCase();
  return REMINDER_UNITS.includes(text) ? text : fallback;
}

/** Ayarları kanonik biçime indirger; geçersiz alanlar varsayılana düşer. */
export function normalizeReminderSettings(input = {}) {
  const windowUnit = unit(input.windowUnit, DEFAULT_REMINDER_SETTINGS.windowUnit);
  const frequencyUnit = unit(input.frequencyUnit, DEFAULT_REMINDER_SETTINGS.frequencyUnit);
  const windowValue = Math.min(
    positiveInteger(input.windowValue, DEFAULT_REMINDER_SETTINGS.windowValue),
    MAX_REMINDER_WINDOW_VALUE[windowUnit]
  );
  const frequencyValue = Math.min(MAX_REMINDER_FREQUENCY,
    positiveInteger(input.frequencyValue, DEFAULT_REMINDER_SETTINGS.frequencyValue));
  const windowMinutes = Math.min(windowValue * MINUTES_PER_UNIT[windowUnit], MAX_WINDOW_MINUTES);
  return {
    automaticEnabled: Boolean(input.automaticEnabled),
    overdueEnabled: input.overdueEnabled === true,
    overdueFrequencyDays: Math.min(MAX_OVERDUE_FREQUENCY_DAYS,
      positiveInteger(input.overdueFrequencyDays, DEFAULT_REMINDER_SETTINGS.overdueFrequencyDays)),
    windowValue,
    windowUnit,
    frequencyValue,
    frequencyUnit,
    windowMinutes,
    // Sıklık pencereye KIRPILMAZ: yöneticinin gördüğü değerle motorun kullandığı
    // değer aynı kalır. Pencereden uzun bir sıklık, pencere içinde doğal olarak
    // tek aralık üretir (`slotIndex` 0'da kalır); sessizce kısaltılmaz.
    frequencyMinutes: Math.max(1, frequencyValue * MINUTES_PER_UNIT[frequencyUnit])
  };
}

/** Yöneticiye gösterilen okunur özet. */
export function describeReminderSchedule(settings) {
  const normalized = normalizeReminderSettings(settings);
  if (!normalized.automaticEnabled) {
    return 'Yaklaşan görevler için otomatik gönderim kapalı. Elle hatırlatma gönderilebilir.';
  }
  const windowLabel = `${normalized.windowValue} ${REMINDER_UNIT_LABELS[normalized.windowUnit]}`;
  const frequencyLabel = `${normalized.frequencyValue} ${REMINDER_UNIT_LABELS[normalized.frequencyUnit]}`;
  // Sıklık pencereden uzunsa bu AÇIKÇA söylenir; plan sessizce kısaltılmadığı
  // için yönetici tek hatırlatma alacağını ekranda görür.
  const singleSlot = normalized.frequencyMinutes >= normalized.windowMinutes;
  const frequencySuffix = normalized.frequencyUnit === 'hour' ? 'te' : 'de';
  return `Otomatik hatırlatmalar termine ${windowLabel} kala başlar ve ${frequencyLabel}${frequencySuffix} bir yinelenir. `
    + (singleSlot ? 'Sıklık pencereden uzun olduğu için pencere içinde tek hatırlatma gönderilir. ' : '')
    + 'Termin gününde son hatırlatma gönderilir; görev tamamlandığında, iptal edildiğinde '
    + 'ya da termin günü geçtiğinde durur.';
}

/** Görev kapalı mı (tamamlandı/iptal)? */
export function isClosedTaskStatus(status) {
  return CLOSED_TASK_STATUSES.includes(String(status ?? '').trim().toLowerCase());
}

function parseDueDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) {
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Kalan süreyi insan okunur biçimde anlatır.
 *
 * Gün sayısı YUKARI yuvarlanır ve `remaining_days` yer tutucusuyla birebir
 * aynı değeri verir: aynı iletide "3 gün kaldı" yazarken sayının 2 görünmesi
 * okuyucuyu yanıltırdı. Bir günden az kalan süre saat olarak anlatılır.
 *
 * Gecikme TAKVİM GÜNÜYLE ölçülür. Termin yalnızca tarih taşır; gün başlangıcına
 * göre hesaplanan dakika farkı termin gününün öğleninde negatife düşüyor ve
 * bugün teslim edilecek görev "1 gün geçti" diye anlatılıyordu.
 *
 * @param {number|null} remainingMinutes termin anına kalan dakika
 * @param {{remainingDays?: number|null}} [context] hazır hesaplanmış gün farkı
 */
export function describeRemainingDuration(remainingMinutes, { remainingDays = null } = {}) {
  if (remainingMinutes == null) return 'termin tarihi belirtilmemiş';
  const days = remainingDays == null
    ? Math.ceil(remainingMinutes / MINUTES_PER_UNIT.day)
    : remainingDays;
  if (days === 0) return 'bugün son gün';
  if (days < 0) return `${Math.abs(days)} gün geçti`;
  if (remainingMinutes >= MINUTES_PER_UNIT.day) return `${days} gün kaldı`;
  return `${Math.ceil(remainingMinutes / MINUTES_PER_UNIT.hour)} saat kaldı`;
}

/**
 * Bir görevin OTOMATİK hatırlatma uygunluğunu değerlendirir.
 *
 * @param {object} task görev kaydı (`targetFinish`, `status`)
 * @param {object} settings yönetici ayarları
 * @param {Date} now referans an
 * @returns {{eligible: boolean, reason: string, slotKey: string|null,
 *   remainingMinutes: number|null, remainingDays: number|null,
 *   dueDate: string|null, slotIndex: number|null, dueDay: boolean}}
 */
export function evaluateReminderEligibility(task, settings, now = new Date(), businessClock = null) {
  const normalized = normalizeReminderSettings(settings);
  const base = {
    eligible: false,
    reason: 'NOT_ELIGIBLE',
    slotKey: null,
    slotIndex: null,
    dueDay: false,
    remainingMinutes: null,
    remainingDays: null,
    dueDate: null
  };

  if (!normalized.automaticEnabled) return { ...base, reason: 'AUTOMATIC_DISABLED' };
  if (!task) return { ...base, reason: 'TASK_NOT_FOUND' };
  if (isClosedTaskStatus(task.status)) return { ...base, reason: 'TASK_CLOSED' };

  const due = parseDueDate(task.targetFinish);
  if (!due) return { ...base, reason: 'NO_DUE_DATE' };

  const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
  const remainingMinutes = businessClock
    ? (calendarDayStamp(dueDate) - calendarDayStamp(businessClock.today)) / 60000 - businessClock.minuteOfDay
    : Math.floor((due.getTime() - now.getTime()) / 60000);
  const remainingDays = Math.ceil(remainingMinutes / MINUTES_PER_UNIT.day);
  const withTiming = { ...base, remainingMinutes, remainingDays, dueDate };
  // Termin bir TAKVİM GÜNÜDÜR; o gün bitene dek görev gecikmiş sayılmaz.
  const dueDayEnd = new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1).getTime();
  const seriesPrefix = `${dueDate}|w${normalized.windowMinutes}|f${normalized.frequencyMinutes}`;

  // Yaklaşan görev ilkesi termin günü bittiğinde durur. Gecikmeler ayrı ilkeye tabidir.
  if (businessClock ? dueDate < businessClock.today : now.getTime() >= dueDayEnd) return { ...withTiming, reason: 'PAST_DUE' };
  if (remainingMinutes > normalized.windowMinutes) return { ...withTiming, reason: 'OUTSIDE_WINDOW' };

  if (remainingMinutes <= 0) {
    // Termin günü KENDİ aralığını taşır. Sayısal aralıkla paylaşılan bir anahtar,
    // benzersiz `(TaskId, SlotKey)` kısıtı yüzünden son hatırlatmayı susturuyordu.
    return { ...withTiming, eligible: true, reason: 'DUE', dueDay: true, slotIndex: null, slotKey: `${seriesPrefix}|sdue` };
  }

  const elapsedInWindow = normalized.windowMinutes - remainingMinutes;
  const slotIndex = Math.floor(elapsedInWindow / normalized.frequencyMinutes);
  return {
    ...withTiming,
    eligible: true,
    reason: 'DUE',
    slotIndex,
    // Anahtar termini, pencereyi ve sıklığı taşır: bunlardan biri değiştiğinde
    // yeni bir aralık dizisi başlar ve geçmiş gönderimler yeni planı susturmaz.
    slotKey: `${seriesPrefix}|s${slotIndex}`
  };
}

/**
 * Bir görev kümesinden otomatik gönderime UYGUN olanları seçer.
 *
 * Her görev bağımsız değerlendirilir: biri elenirse ötekiler etkilenmez.
 */
export function selectDueReminders(tasks = [], settings, now = new Date()) {
  const due = [];
  for (const task of tasks) {
    const evaluation = evaluateReminderEligibility(task, settings, now);
    if (evaluation.eligible) due.push({ task, ...evaluation });
  }
  return due;
}

export const REMINDER_CATEGORY = Object.freeze({
  OVERDUE: 'OVERDUE', TODAY: 'TODAY', UPCOMING: 'UPCOMING', UNDATED: 'UNDATED'
});

function calendarDayStamp(date) {
  if (typeof date !== 'string' || date.length !== 10 || date[4] !== '-' || date[7] !== '-') return NaN;
  const stamp = Date.parse(date);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== date) return NaN;
  return stamp;
}

function reminderDateCategory(daysLate) {
  if (daysLate === null) return REMINDER_CATEGORY.UNDATED;
  if (daysLate > 0) return REMINDER_CATEGORY.OVERDUE;
  return daysLate === 0 ? REMINDER_CATEGORY.TODAY : REMINDER_CATEGORY.UPCOMING;
}

export function reminderCalendarTiming(dueDate, today) {
  const difference = (calendarDayStamp(today) - calendarDayStamp(dueDate)) / CALENDAR_DAY_MS;
  const daysLate = Number.isInteger(difference) ? difference : null;
  const timing = { category: reminderDateCategory(daysLate), daysLate };
  return timing;
}

export function reminderBusinessClock(now = new Date()) {
  const today = businessDate(now);
  const [hour, minute] = reminderTime.format(now).split(':').map(Number);
  return { today, hour, minuteOfDay: hour * 60 + minute };
}

export function singleAutomaticReminderCategory(settings, clock) {
  const includesOverdue = settings.overdueEnabled && clock.hour >= OVERDUE_DELIVERY_HOUR;
  if (!settings.automaticEnabled) return includesOverdue ? REMINDER_CATEGORY.OVERDUE : null;
  const includesUpcoming = settings.windowMinutes >= MINUTES_PER_UNIT.day - clock.minuteOfDay;
  return includesOverdue || includesUpcoming ? null : REMINDER_CATEGORY.TODAY;
}

/** Yaklaşan görevlerin mevcut aralık anahtarlarını korur. Gecikme, Rota takviminde hesaplanır. */
function overdueEligibility(task, settings, clock, timing) {
  if (!settings.overdueEnabled) return { ...timing, eligible: false, reason: 'OVERDUE_DISABLED' };
  if (clock.hour < OVERDUE_DELIVERY_HOUR) return { ...timing, eligible: false, reason: 'BEFORE_OVERDUE_TIME' };
  const frequency = Math.min(MAX_OVERDUE_FREQUENCY_DAYS, positiveInteger(settings.overdueFrequencyDays, 1));
  const period = Math.floor((timing.daysLate - 1) / frequency);
  const slotKey = `${task.targetFinish}|o${frequency}|s${period}`;
  return { ...timing, eligible: true, reason: 'DUE', slotKey };
}

export function evaluateConsolidatedReminder(task, settings, now, clock = reminderBusinessClock(now)) {
  if (!task || isClosedTaskStatus(task.status)) return { eligible: false, reason: task ? 'TASK_CLOSED' : 'TASK_NOT_FOUND' };
  const timing = reminderCalendarTiming(task.targetFinish, clock.today);
  if (timing.category === REMINDER_CATEGORY.OVERDUE) return overdueEligibility(task, settings, clock, timing);
  const eligibility = evaluateReminderEligibility(task, settings, now, clock);
  return { ...eligibility, ...timing };
}

export function describeOverdueSchedule(settings) {
  if (!settings.overdueEnabled) return 'Geciken görevler için otomatik gönderim kapalı.';
  const frequency = Number(settings.overdueFrequencyDays) || 1;
  return `Geciken açık görevler için ${frequency === 1 ? 'günde bir' : `${frequency} günde bir`} hatırlatma gönderilir. İlk uygun zamanlayıcı turu Türkiye saatiyle 09.00’dan sonra gönderimi yapar.`;
}
