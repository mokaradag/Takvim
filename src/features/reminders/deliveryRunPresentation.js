import { reminderRunOutcome, reminderFailureMessage } from '../../domain/reminders/reminderRunOutcome.js';
import { outlookFailureMessage } from '../../domain/outlook/outlookFailures.js';

const count = (value) => Number(value) || 0;

function failures(summary, format = outlookFailureMessage) {
  const codes = new Set([
    summary.reason,
    ...Object.keys(summary.failureCodes || {}),
    ...(summary.results || []).filter((item) => item.status === 'FAILED').map((item) => item.reason || item.code)
  ].filter(Boolean));
  if (summary.ok === false && !codes.size) codes.add('UNEXPECTED_ERROR');
  return [...new Set([...codes].map(format))].join(' ');
}

function claimSkipMessage(code, value) {
  const label = code === 'ALREADY_SENT' ? 'Eşleşme başka bir turda işleniyor veya daha önce işlendi.'
    : reminderFailureMessage(code);
  return `${count(value)} görev–alıcı eşleşmesi atlandı. ${label}`;
}

export function outlookRunSummary(summary) {
  if (summary.enabled === false) return 'Outlook tümleştirmesi: kapalı.';
  return `Outlook: ${count(summary.claimed)} iş alındı, ${count(summary.sent)} gönderildi, `
    + `${count(summary.unchanged)} değişmedi, ${count(summary.cancelled)} iptal edildi, ${count(summary.failed)} başarısız.`
    + (summary.inProgress ? ` ${count(summary.inProgress)} iş eşzamanlı değişiklik nedeniyle yeniden değerlendirilecek.` : '')
    + (summary.exhausted ? ` Deneme eşiğini aşan: ${count(summary.exhausted)}; otomatik yeniden deneme durdu.` : '')
    + (failures(summary) ? ` ${failures(summary)}` : '');
}

function reminderSummary(summary) {
  if (summary.enabled === false) return 'Otomatik hatırlatma: kapalı.';
  if (typeof summary.emailsSent === 'number') {
    return `Hatırlatmalar: ${count(summary.emailsSent)} e-posta SMTP tarafından kabul edildi, ${count(summary.tasksSent)} farklı görev bildirildi, ${count(summary.failed)} başarısız veya belirsiz.`
      + (summary.partial ? ' Tur kısmen tamamlandı.' : '');
  }
  return `Hatırlatmalar: ${count(summary.sent)} gönderildi, ${count(summary.skipped)} atlandı, ${count(summary.failed)} başarısız.`
    + (summary.partial ? ` ${count(summary.partial)} kısmi alıcı teslimatı.` : '');
}

function reminderRunLines(summary) {
  const lines = [reminderSummary(summary)];
  if (summary.deferred > 0) {
    const next = summary.trigger === 'BULK' ? 'bu istekte tamamlanmadı' : 'sonraki turlarda yeniden değerlendirilecek';
    lines.push(`${summary.deferred} görev–alıcı eşleşmesi ${next}.`);
  }
  if (summary.skippedReasons?.NO_ASSIGNEES > 0) {
    lines.push(`${summary.skippedReasons.NO_ASSIGNEES} görevin sorumlusu yok.`);
  }
  if (summary.missingRecipients > 0) lines.push(`${summary.missingRecipients} görev–alıcı eşleşmesinde adres doğrulanamadı.`);
  for (const [code, value] of Object.entries(summary.claimSkippedReasons || {})) {
    if (code !== summary.reason) lines.push(claimSkipMessage(code, value));
  }
  if (summary.skippedReasons?.TASK_CLOSED > 0) {
    lines.push(`${summary.skippedReasons.TASK_CLOSED} kapalı görev atlandı.`);
  }
  for (const [code, value] of Object.entries(summary.legacySkippedReasons || {})) {
    lines.push(`${value} eski görev atlandı. ${reminderFailureMessage(code)}`);
  }
  if (summary.legacyDeferredUnknown > 0) {
    lines.push(`${summary.legacyDeferredUnknown} eski görev için kalan alıcı sayısı doğrulanamadı.`);
  }
  const reminderFailures = failures(summary, reminderFailureMessage);
  if (reminderFailures) lines.push(reminderFailures);
  return lines;
}

export function deliveryRunMessage(response) {
  const reminderResult = response.reminders || (typeof response.enabled === 'boolean' ? response : null);
  const reminders = reminderResult ? reminderRunOutcome(reminderResult) : null;
  if (!reminders && !response.outlook) return { type: 'error', text: response.message || outlookFailureMessage(response.code) };
  const lines = reminders ? reminderRunLines(reminders) : [];
  if (response.outlook) lines.push(outlookRunSummary(response.outlook));
  const failed = response.ok === false || reminders?.ok === false || count(reminders?.failed) > 0 || response.outlook?.ok === false;
  const type = failed ? 'error' : count(reminders?.partial) > 0 ? 'warning' : 'success';
  return { type, text: lines.join('\n') };
}
