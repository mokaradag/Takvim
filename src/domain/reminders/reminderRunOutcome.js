import { outlookFailureMessage, safeOutlookFailureCode } from '../outlook/outlookFailures.js';

const MESSAGES = Object.freeze({
  REMINDER_RUN_LIMIT: 'Güvenli görev veya alıcı sınırına ulaşıldı. Sonuç yalnızca değerlendirilen kayıtları kapsar.',
  BULK_RECIPIENT_LIMIT: 'Seçim tek gönderim turunun alıcı sınırını aşıyor. Görevleri daha küçük gruplar halinde seçip yeniden onaylayın.',
  ALREADY_SENT: 'Başka bir gönderim bu hatırlatmayı işliyor veya daha önce işledi.',
  REMINDER_CLAIM_RELEASE_FAILED: 'SMTP kabulü gerçekleşmedi ve gönderim sahipliğinin bırakıldığı doğrulanamadı.',
  REMINDER_AUDIT_FAILED: 'SMTP sonucu alındı ancak gönderim kaydının güncellendiği doğrulanamadı.',
  REMINDER_SCAN_TIMEOUT: 'Aday taramasının süresi doldu. Sonuç yalnızca değerlendirilen kayıtları kapsar.',
  REMINDER_RUN_TIMEOUT: 'Tur süre sınırına ulaştı.',
  TASK_CHANGED: 'Görev veya proje gönderimden önce değişti. Güncel kayıtlar sonraki turda değerlendirilecek.',
  TASK_ACCESS_CHANGED: 'Bazı görevler için gönderim yetkisi değişti.',
  TASK_CLOSED: 'Tamamlanmış veya iptal edilmiş görevlere toplu hatırlatma gönderilmez.',
  OUTSIDE_WINDOW: 'Görev, kayıtlı hatırlatma penceresinin dışında.',
  AUTOMATIC_DISABLED: 'Yaklaşan görev ilkesi kapalı.',
  OVERDUE_DISABLED: 'Gecikme ilkesi kapalı.',
  BEFORE_OVERDUE_TIME: 'Gecikme ilkesinin gönderim saati henüz gelmedi.',
  PAST_DUE: 'Görevin termin günü sona erdi.',
  NO_DUE_DATE: 'Görevin termin tarihi yok.',
  SLOT_CHANGED: 'Gönderim aralığı tur sırasında değişti. Görevler güncel aralıkta yeniden değerlendirilecek.',
  RECIPIENT_CHANGED: 'Alıcı bilgisi gönderimden önce değişti veya artık doğrulanamıyor.',
  SETTINGS_CHANGED: 'Kayıtlı hatırlatma ayarları tur sırasında değişti. Kalan iletiler durduruldu.',
  MANUAL_REMINDER_RATE_LIMITED: 'Seçimde yakın zamanda hatırlatma denenmiş bir görev var. Bekleme süresi dolunca yeniden deneyin.',
  SELF_TEST_BLOCKED: 'Test iletisi gönderilemedi. Son beş dakika içinde test yapılmış olabilir ya da adres birden çok kurumsal hesaba bağlı olabilir.',
  PARTIAL_RECIPIENTS: 'Görevin bazı sorumlularına gönderim yapılamadı.',
  RECIPIENTS_PENDING: 'Denenmeyen alıcılar için gönderim bekliyor.',
  RECIPIENTS_EXPIRED: 'Gönderime devam etme süresi doldu.',
  DELIVERY_NOT_SUBMITTED: 'İleti SMTP tarafından kabul edilmeden gönderim durdu.',
  SMTP_TEMPORARY_REJECTION: 'SMTP sunucusu iletiyi geçici olarak reddetti.',
  TASK_NOT_FOUND: 'Hatırlatma gönderilecek görev bulunamadı.',
  PROJECT_INACTIVE: 'Görevin projesi devre dışı olduğu için hatırlatma gönderilemedi.',
  NO_RECIPIENTS: 'Hatırlatma için geçerli alıcı adresi bulunamadı.',
  MAIL_DELIVERY_UNCERTAIN: 'Bazı teslimatların sonucu belirsiz; otomatik yeniden gönderilmeyecek.',
  REMINDER_TEMPLATE_TOO_LARGE: 'Hatırlatma şablonu boyut sınırını aşıyor.',
  REMINDER_RENDER_TOO_LARGE: 'Hatırlatma içeriği gönderim boyutu sınırını aşıyor.'
});

export function safeReminderFailureCode(code) {
  return Object.hasOwn(MESSAGES, code) ? code : safeOutlookFailureCode(code);
}

export function reminderFailureMessage(code) {
  const safe = safeReminderFailureCode(code);
  return Object.hasOwn(MESSAGES, safe) ? `${safe}: ${MESSAGES[safe]}` : outlookFailureMessage(safe);
}

export function reminderRunOutcome(summary = {}) {
  const failedItems = (summary.results || []).filter((item) => item.status === 'FAILED' || item.reason === 'MAIL_DELIVERY_UNCERTAIN');
  const failed = Math.max(Number(summary.failed) || 0, failedItems.length);
  const ok = summary.ok !== false && failed === 0;
  const failureCodes = { ...summary.failureCodes };
  const observedCodes = {};
  for (const item of failedItems) {
    const code = safeReminderFailureCode(item.reason || item.code);
    observedCodes[code] = (observedCodes[code] || 0) + 1;
    failureCodes[code] = Math.max(Number(summary.failureCodes?.[code]) || 0, observedCodes[code]);
  }
  return { ...summary, failed, ok, failureCodes,
    ...(!ok ? { reason: safeReminderFailureCode(summary.reason || failedItems[0]?.reason || failedItems[0]?.code) } : {}) };
}
