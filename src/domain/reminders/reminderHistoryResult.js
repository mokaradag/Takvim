/** Gönderim geçmişinin sonuçları; süzgeç aynı kodları sunucuya gönderir. */
export const REMINDER_HISTORY_RESULTS = new Map([
  ['SENT', 'SMTP kabul etti'],
  ['PARTIAL', 'Kısmi kabul'],
  ['WAITING', 'Devam bekliyor'],
  ['PROCESSING', 'İşleniyor'],
  ['UNCERTAIN', 'Teslimat belirsiz'],
  ['FAILED', 'Başarısız'],
  ['NOT_SUBMITTED', 'SMTP kabulü gerçekleşmedi'],
  ['EXPIRED', 'Devam süresi doldu']
]);

/** Kaydın sonuç kodu; `HISTORY_RESULT` sorgu ifadesiyle aynı sırayı izler. */
export function reminderHistoryResult({ status, failureCode }) {
  if (failureCode === 'DELIVERY_NOT_SUBMITTED') return 'NOT_SUBMITTED';
  if (failureCode === 'RECIPIENTS_EXPIRED') return 'EXPIRED';
  if (status === 'UNCERTAIN' || failureCode === 'MAIL_DELIVERY_UNCERTAIN') return 'UNCERTAIN';
  if (failureCode === 'PARTIAL_RECIPIENTS') return 'PARTIAL';
  if (failureCode === 'RECIPIENTS_PENDING') return 'WAITING';
  if (status === 'SENT' || status === 'FAILED') return status;
  return 'PROCESSING';
}
