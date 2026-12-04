import { reminderRunOutcome, retryableSmtpReason, safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  describeRecipientProblems,
  resolveReminderRecipients,
  summarizeRecipientProblems
} from '../../domain/reminders/reminderRecipients.js';
import { buildReminderValues } from '../../domain/reminders/reminderValues.js';
import { renderReminderEmail } from '../../domain/reminders/reminderTemplate.js';
import { businessDate } from '../../domain/calendar/businessDate.js';
import { evaluateConsolidatedReminder, evaluateReminderEligibility } from '../../domain/reminders/reminderPolicy.js';
import { MAX_REMINDER_RECIPIENTS, fullyAcceptedRecipientProgress, orderAndFingerprintRecipients, readRecipientProgress, writeRecipientProgress } from './reminderRecipientProgress.js';
import { deliverConsolidatedReminders } from './consolidatedReminderService.js';
import { sendMail } from '../mail/mailService.js';
import { boundedExecutor, probeDeadline } from '../observability/boundedExecution.js';
import { getSmtpConfig, isSmtpConfigured } from '../mail/smtpConfig.js';
import {
  ABANDONED_CLAIM_MINUTES,
  claimAutomaticReminder,
  completeReminderLog,
  deferReminderLog,
  loadLastManualReminderAt,
  loadReminderProgress,
  releaseAutomaticReminder,
  resumeManualReminder,
  loadReminderCandidates,
  loadReminderRecipientRows,
  loadReminderSettings,
  loadReminderTask,
  loadReminderTaskProjectState,
  logManualReminder
} from './reminderStore.js';

/**
 * Hatırlatma gönderiminin ORTAK çekirdeği.
 *
 * Elle ve otomatik akışlar aynı adımları paylaşır: alıcı çözümü → şablon
 * yerleştirme → SMTP → kalıcı gönderim kaydı. İkinci bir uygulama yazılmaz;
 * böylece iki yol arasında davranış farkı oluşamaz.
 */

/**
 * Gönderim kaydını EN İYİ ÇABAYLA kapatır.
 *
 * Denetim kaydının yazılamaması teslimatın kendisini geçersiz kılmaz; hatayı
 * yukarı taşımak, SMTP'nin kabul ettiği bir iletiyi "başarısız" göstererek
 * kullanıcıyı ikinci kez göndermeye iterdi.
 *
 * @returns {Promise<boolean>} kayıt güncellendi mi
 */
async function finalizeLog(executor, logId, outcome) {
  if (logId == null) return true;
  try {
    return await completeReminderLog(executor, logId, outcome);
  } catch (error) {
    console.error('[reminders] gönderim kaydı güncellenemedi', {
      logId,
      code: error?.code || error?.number || null
    });
    return false;
  }
}

async function resolveTaskReminderRecipients(executor, taskId) {
  const rows = await loadReminderRecipientRows(executor, taskId);
  return { rows, ...resolveReminderRecipients(rows) };
}

function reminderAssigneeNames(rows) {
  // Doğrudan görev sorumlusu kanonik görüntüde ortak sorumlu adını görebilir.
  // Kullanıcı adı ve dizin kimliği dönüş seçeneği değildir.
  const assigneeNames = [], seenSicils = new Set();
  for (const row of rows) {
    const sicil = String(row?.sicil ?? '').trim();
    if (sicil && seenSicils.has(sicil)) continue;
    if (sicil) seenSicils.add(sicil);
    const name = String(row?.name || '').trim();
    if (name) assigneeNames.push(name);
  }
  return assigneeNames;
}

function renderTaskReminder(task, rows, template, now) {
  return renderReminderEmail(template, buildReminderValues(task, { assigneeNames: reminderAssigneeNames(rows), now }));
}

/**
 * Tek bir görev için hatırlatma gönderir.
 *
 * @param {object} executor SQL yürütücüsü
 * @param {{task: object, settings: object, kind: 'MANUAL'|'AUTOMATIC',
 *   logId: number|null, actorSicil: number|null, now?: Date}} input
 * @returns {Promise<{ok: boolean, code?: string, message?: string,
 *   recipientCount?: number, problems?: Array<object>, warnings?: string[],
 *   partial?: boolean}>}
 *   `problems` AYRINTILIDIR ve sunucuda kalır; `warnings` istemciye dönebilen
 *   kapsam güvenli özettir.
 */
export async function deliverTaskReminder(executor, {
  task,
  settings,
  kind,
  logId = null,
  actorSicil = null,
  reclaimed = false,
  claimCode = null,
  now = new Date(),
  recovery = null,
  execution = null,
  // Posta hizmeti ENJEKTE EDİLEBİLİR: testler SMTP sunucusu olmadan da
  // başarı/başarısızlık yollarını sınayabilir. Üretimde varsayılan kullanılır.
  send = sendMail
}) {
  const { rows, recipients, resolved, problems } = await resolveTaskReminderRecipients(executor, task.id);
  execution?.signal.throwIfAborted();
  const finalizeOwned = (outcome) => finalizeTaskDelivery(executor, recovery || execution, logId, { ...outcome, claimCode });
  // Uyarılar KİMLİK TAŞIMAZ: kapsam dışı bir eş sorumlunun adı yanıtla dışarı
  // sızmamalıdır (ayrıntılı `problems` sunucuda kalır).
  const warnings = summarizeRecipientProblems(problems);

  const revalidateRecipient = kind === 'AUTOMATIC' && recovery?.slotKey != null;
  const template = { subject: settings.subject, body: settings.body };
  let rendered = revalidateRecipient || !recipients.length ? null : renderTaskReminder(task, rows, template, now);
  if (rendered?.ok === false) {
    await finalizeOwned({ status: 'FAILED', recipients: [], failureCode: rendered.code, preserveRecipients: reclaimed });
    return { ok: false, code: rendered.code, message: rendered.message, problems, warnings };
  }
  // Sınırlı ilerleme zarfı adres içermez. Konumlar tam alıcı kümesine bağlanır;
  // böylece dizin veya atama değişimi konumları yeniden oynatamaz.
  // başka kişilere oynatılamaz. 0 denenmemiş, 1 belirsiz, 2 gönderilmiş, 3 kesin hatadır.
  const { digest: savedProgress, recipientCount: savedRecipientCount } = recipients.length || revalidateRecipient
    ? await loadReminderProgress(executor, logId) : { digest: null, recipientCount: 0 };
  execution?.signal.throwIfAborted();
  const previous = readRecipientProgress(savedProgress, savedRecipientCount);
  if (!recipients.length) {
    if (revalidateRecipient && fullyAcceptedRecipientProgress(previous, savedRecipientCount)) {
      const recorded = await finalizeOwned({
        status: 'SENT', preserveRecipients: true
      });
      return { ok: true, recipientCount: savedRecipientCount, acceptedThisRun: 0, auditFailed: !recorded, problems, warnings };
    }
    await finalizeOwned({ status: 'FAILED', recipients: [], failureCode: 'NO_RECIPIENTS', preserveRecipients: reclaimed });
    return { ok: false, code: 'NO_RECIPIENTS', message: describeRecipientProblems(problems), problems, warnings };
  }
  if (revalidateRecipient && recipients.length > MAX_REMINDER_RECIPIENTS && previous
    && previous.states.length <= MAX_REMINDER_RECIPIENTS) {
    const code = 'RECIPIENT_PROGRESS_LIMIT';
    const recorded = await finalizeOwned({
      status: 'PENDING', failureCode: 'RECIPIENTS_PENDING', preserveRecipients: true
    });
    return { ok: false, code, deferredFailureCode: code, retryable: recorded, auditFailed: !recorded,
      remainingRecipients: previous.states.filter((state) => state === '0').length, recipientCount: savedRecipientCount,
      acceptedThisRun: 0, problems, warnings };
  }
  const fingerprint = orderAndFingerprintRecipients(recipients);
  const checkpointExists = reclaimed || savedProgress?.startsWith('delivery1:') || savedProgress?.startsWith('delivery2:');
  const unattempted = !savedRecipientCount && previous?.states.every((state) => state === '0');
  const matches = previous?.fingerprint === fingerprint && previous.states.length === recipients.length;
  if ((checkpointExists && !previous) || (previous && !unattempted && !matches)) {
    await finalizeOwned({ status: 'PENDING', failureCode: 'MAIL_DELIVERY_UNCERTAIN', preserveRecipients: true });
    return { ok: false, code: 'MAIL_DELIVERY_UNCERTAIN', deliveryMayHaveEscaped: true, problems,
      message: 'Önceki teslimat ilerlemesi doğrulanamadı; yinelenen posta riskine karşı yeniden gönderilmeyecek.',
      warnings: [...warnings, 'Önceki alıcı ilerlemesi güncel listeyle doğrulanamadı; teslimatlar otomatik yinelenmeyecek.'] };
  }
  const states = matches ? previous.states : recipients.map(() => '0');
  if (states.length > MAX_REMINDER_RECIPIENTS) {
    const code = 'RECIPIENT_PROGRESS_LIMIT';
    const message = 'Hatırlatma alıcı sayısı gönderim ilerlemesi sınırını aşıyor.';
    await finalizeOwned({ status: 'FAILED', failureCode: code, preserveRecipients: true });
    return { ok: false, code, message, problems, warnings };
  }
  const delivered = recipients.filter((_email, index) => states[index] === '2');
  const previouslyAccepted = delivered.length;
  const earlierAcceptances = Math.max(0, savedRecipientCount - previouslyAccepted);
  const daily = settings.consolidationReady ? previous?.daily || { day: '', accepted: 0 } : null;
  let binding = null, changedRecipients = false;
  const progress = () => binding
    ? writeRecipientProgress(binding.fingerprint, binding.indices.map((index) => states[index] ?? '3'), daily)
    : writeRecipientProgress(fingerprint, states, daily);
  let failed = states.includes('3') ? { code: 'SMTP_SEND_FAILED' } : null;
  let checkpointFailed = false, preSendCheckpointFailed = false, failedThisRun = false;
  let recoveryReason = null, deferredFailureCode = null, temporaryRejections = 0;
  let uncertain = states.includes('1'), uncertainThisRun = false, attempted = states.filter((state) => state !== '0').length;
  const checkpoint = () => completeReminderLog(executor, logId, { status: 'PENDING', recipients: delivered,
    recipientCount: delivered.length + earlierAcceptances, failureCode: 'DELIVERY_IN_PROGRESS', progress: progress(), active: true, claimCode });
  // Kabul süresi devam eden oturumdan ayrı sınırlanır. Yalıtılmış ileti
  // en çok on dört süreli aşama taşır: bağlantı, karşılama, EHLO, STARTTLS, TLS, EHLO,
  // üç LOGIN değişimi, MAIL, RCPT, DATA, kabul ve QUIT. Bu aşamalar korunur.
  // tek süre sonunda sağlıklı iletiyi kesmek yerine komut zaman aşımlarını kullanır.
  const controller = new AbortController();
  const timeoutMs = isSmtpConfigured() ? getSmtpConfig().timeoutMs : 20000;
  const budgetMs = Math.min(120000, timeoutMs * Math.min(recipients.length, 6));
  const deadline = Date.now() + budgetMs;
  // Son katı süre parça parça TLS veya duraklayan taşımayı da sınırlar.
  // Mevcut terk edilmiş sahiplik penceresinin yarısı okuma ve sonuçlandırmaya ayrılır;
  // uzun ayarlı zaman aşımı otomatik sahiplik ömrünü aşmamalıdır.
  const hardBudgetMs = Math.min(budgetMs + 14 * timeoutMs, ABANDONED_CLAIM_MINUTES * 30000);
  const runSignal = recovery?.signal || execution?.signal;
  const signal = runSignal ? AbortSignal.any([controller.signal, runSignal]) : controller.signal;
  const exhausted = () => signal.aborted || Date.now() >= deadline || recovery?.budget.remaining === 0;
  const timer = setTimeout(() => controller.abort(), hardBudgetMs);
  const refreshRecovery = async () => {
    const current = await revalidateLegacyRecipients(executor, task, settings, recovery, resolved);
    recoveryReason = current.reason;
    if (recoveryReason || exhausted()) return null;
    if (current.recipients.length > MAX_REMINDER_RECIPIENTS) {
      deferredFailureCode = 'RECIPIENT_PROGRESS_LIMIT';
      return null;
    }
    const removed = skipRemovedRecipients(recipients, states, current.retained);
    changedRecipients ||= removed > 0 || current.recipients.length > current.retained.size;
    binding = rebindRecipientProgress(recipients, states, current);
    return current;
  };
  try {
    for (const [index, email] of recipients.entries()) {
      if (states[index] !== '0') continue;
      if (exhausted()) break;
      if (revalidateRecipient) {
        if (!await refreshRecovery()) break;
        if (states[index] === '3') continue;
      }
      // SMTP başlamadan önce belirsiz konum kalıcıdır. Son doğrulama gönderilemeyeceğini
      // gösterirse konum geri alınır ve önceki SMTP kabulleri korunur.
      states[index] = '1';
      try {
        if (!await checkpoint()) throw new Error('Sahiplik doğrulanamadı.');
      } catch {
        states[index] = '0';
        checkpointFailed = preSendCheckpointFailed = true;
        failed = { code: 'UNEXPECTED_ERROR', message: 'Gönderim ilerlemesi kaydedilemedi.' };
        break;
      }
      if (revalidateRecipient) {
        states[index] = '0';
        const current = await refreshRecovery();
        if (!current) break;
        if (states[index] === '3') continue;
        rendered = renderTaskReminder(current.task, current.rows, template, current.now);
        if (rendered.ok === false) {
          deferredFailureCode = rendered.code;
          break;
        }
        states[index] = '1';
      }
      if (exhausted()) {
        states[index] = '0';
        break;
      }
      attempted += 1;
      if (recovery) recovery.budget.remaining -= 1;
      let sent;
      try {
        sent = await send({ to: [email], subject: rendered.subject, html: rendered.html, text: rendered.text, signal, waitForClose: true });
      } catch {
        sent = { ok: false, code: 'SMTP_SEND_FAILED', deliveryMayHaveEscaped: true };
      }
      const retry = recovery && retryableSmtpReason(sent, safeReminderFailureCode(sent.code), recovery.signal, 'SCHEDULER');
      if (sent.ok) {
        delivered.push(email);
        states[index] = '2';
        if (daily) recordDailyAcceptance(daily, sent.acceptedAt || new Date());
      } else if (sent.deliveryMayHaveEscaped) { uncertain = true; uncertainThisRun = true; }
      else if (retry || (sent.deliveryMayHaveEscaped === false && runSignal?.aborted && sent.code === 'SMTP_TIMEOUT')) {
        states[index] = '0';
        if (retry === 'SMTP_TEMPORARY_REJECTION') temporaryRejections += 1;
        else if (retry) recoveryReason = retry;
      } else { failed = sent; failedThisRun = true; states[index] = '3'; }
      if (runSignal?.aborted || recoveryReason) break;
      try {
        if (!await checkpoint()) throw new Error('Sahiplik doğrulanamadı.');
      } catch {
        checkpointFailed = true;
        // 0021 öncesi akış tamamlanmamış turun denetim hatasını önceki biçimde bildirir.
        if (!settings.consolidationReady && states.includes('0')) uncertain = uncertainThisRun = true;
        break;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  const remainingRecipients = states.filter((state) => state === '0').length;
  if (remainingRecipients && (checkpointFailed || !temporaryRejections)) {
    warnings.push(checkpointFailed
      ? 'Gönderim ilerlemesi kaydedilemediği için kalan sorumlulara gönderim denenmedi.'
      : 'Gönderim süresi dolduğu için kalan sorumlulara gönderim denenmedi.');
  }
  if (changedRecipients) warnings.push('Gönderimden önce ataması veya adresi değişen sorumlular atlandı.');
  const acceptedThisRun = delivered.length - previouslyAccepted;
  const recipientCount = delivered.length + earlierAcceptances;
  const finalize = (outcome) => finalizeOwned({ ...outcome, recipientCount: outcome.recipients.length + earlierAcceptances });
  if (recoveryReason && ['SLOT_CHANGED', 'TASK_CHANGED'].includes(recoveryReason)) {
    const code = uncertain ? 'MAIL_DELIVERY_UNCERTAIN' : recoveryReason;
    const recorded = await finalize({ status: uncertain ? 'PENDING' : recipientCount ? 'SENT' : 'FAILED',
      recipients: delivered, failureCode: code, progress: progress() });
    return { ok: false, skipped: !uncertain, code, auditFailed: !recorded, acceptedThisRun,
      deliveryMayHaveEscaped: uncertain, recipientCount, temporaryRejections, problems, warnings };
  }
  if (remainingRecipients) {
    const outcome = { status: 'PENDING', recipients: delivered, failureCode: 'RECIPIENTS_PENDING', progress: progress() };
    const recorded = await finalize(outcome) || Boolean(preSendCheckpointFailed && claimCode && await finalize(outcome));
    const code = uncertainThisRun ? 'MAIL_DELIVERY_UNCERTAIN' : recoveryReason || deferredFailureCode || (!recorded || checkpointFailed
      ? 'UNEXPECTED_ERROR' : failedThisRun ? failed.code : temporaryRejections ? 'SMTP_TEMPORARY_REJECTION' : 'RECIPIENTS_PENDING');
    return { ok: false, code, retryable: recorded && !uncertainThisRun && !failedThisRun && !checkpointFailed,
      auditFailed: !recorded, recoveryReason, deferredFailureCode, temporaryRejections,
      message: pendingRecipientMessage(code, failed), deliveryMayHaveEscaped: uncertainThisRun,
      recipientCount, acceptedThisRun, remainingRecipients, problems,
      warnings: [...warnings, recorded ? 'Denenmeyen alıcılar sonraki gönderimde devam edecek.' : 'Gönderim ilerlemesi doğrulanamadı.'] };
  }
  if (uncertain) {
    const code = 'MAIL_DELIVERY_UNCERTAIN';
    const message = 'Bazı teslimatların sonucu belirsiz; yinelenen posta riskine karşı otomatik yeniden gönderilmeyecek.';
    // PENDING ile CompletedAt ve ayrı kod son belirsizliktir; SENT veya
    // kesin hata değildir. Eski sahiplik kurtarması bu teslimi yeniden deneyemez.
    const outcome = { status: 'PENDING', recipients: delivered, failureCode: code, progress: progress() };
    const recorded = await finalize(outcome) || await finalize(outcome);
    if (!recorded) warnings.push('Gönderim geçmişi kaydının tamamlandığı doğrulanamadı.');
    const result = {
      ok: false, code, message, deliveryMayHaveEscaped: true, recipientCount,
      acceptedThisRun, remainingRecipients, temporaryRejections, auditFailed: !recorded, problems, warnings: [...warnings, message]
    };
    return result;
  }
  if (!recipientCount) {
    const skipped = Boolean(changedRecipients && !failed);
    const code = skipped ? 'RECIPIENT_CHANGED' : failed?.code;
    const recorded = await finalize({ status: 'FAILED', recipients: recipients.slice(0, attempted), failureCode: code });
    return { ok: false, skipped, code, temporaryRejections, auditFailed: !recorded, message: failed?.message, problems, warnings };
  }
  if (failed) warnings.push('Bazı sorumlulara hatırlatma iletilemedi.');

  // Kısmi alıcı çözümü geçmişte de GÖRÜNÜR kalır: durum SENT'tir ama neden
  // alanı eksik sorumlu olduğunu söyler.
  const audited = await finalize({
    status: 'SENT',
    recipients: delivered,
    failureCode: problems.length || failed || changedRecipients ? 'PARTIAL_RECIPIENTS' : null,
    progress: daily ? progress() : null
  });
  return {
    ok: true,
    recipientCount,
    acceptedThisRun,
    temporaryRejections,
    auditFailed: !audited,
    // Adresler istemciye DÖNMEZ: kişisel veri gereksiz yere tarayıcıya taşınmaz.
    message: `Hatırlatma e-postası ${recipientCount} sorumluya gönderildi.`,
    problems,
    partial: problems.length > 0 || Boolean(failed) || changedRecipients,
    ...(failedThisRun ? { definitiveFailureCode: failed.code } : {}),
    warnings: audited
      ? warnings
      : [...warnings, 'Hatırlatma gönderildi; gönderim geçmişi kaydı güncellenemedi.']
  };
}

function pendingRecipientMessage(code, failed) {
  if (code === 'MAIL_DELIVERY_UNCERTAIN') return 'Bazı teslimatların sonucu belirsiz.';
  if (code === 'SMTP_TEMPORARY_REJECTION') return 'SMTP sunucusu bazı alıcıları geçici olarak reddetti.';
  if (code === 'RECIPIENTS_PENDING') return 'Denenmeyen alıcılara gönderim sonraki çalıştırmada devam edecek.';
  return failed?.message || 'Gönderim ilerlemesi kaydedilemedi.';
}

const assignmentKey = ({ sicil, email }) => `${sicil}:${email.toLowerCase()}`;

function skipRemovedRecipients(recipients, states, retained) {
  let skipped = 0;
  for (const [index, email] of recipients.entries()) {
    if (states[index] === '0' && !retained.has(email.toLowerCase())) {
      states[index] = '3';
      skipped += 1;
    }
  }
  return skipped;
}

function rebindRecipientProgress(original, states, { recipients, retained }) {
  // Kesin kabuller denetim sayacında kalır. Belirsiz alıcıların konumu yeniden bağlanamaz.
  if (!recipients.length || states.some((state, index) => state === '1'
    && !retained.has(original[index].toLowerCase()))) return null;
  if (retained.size === original.length && recipients.length === original.length) return null;
  const positions = new Map(original.map((email, index) => [email.toLowerCase(), index]));
  const fingerprint = orderAndFingerprintRecipients(recipients);
  const indices = recipients.map((email) => retained.has(email.toLowerCase()) ? positions.get(email.toLowerCase()) : undefined);
  return { fingerprint, indices };
}

async function revalidateLegacyRecipients(executor, task, settings, recovery, initial) {
  try {
    const current = await loadReminderTask(executor, task.id);
    if (!current || current.projectId !== task.projectId) return { reason: 'TASK_CHANGED' };
    const { recipients, resolved, rows } = await resolveTaskReminderRecipients(executor, task.id);
    const saved = await loadReminderSettings(executor);
    if (saved.rowVersion !== settings.rowVersion) return { reason: 'SETTINGS_CHANGED' };
    const now = recovery.clockNow();
    if (evaluateConsolidatedReminder(current, saved, now).slotKey !== recovery.slotKey) return { reason: 'SLOT_CHANGED' };
    const assigned = new Set(resolved.map(assignmentKey));
    const retained = new Set(initial.filter((row) => assigned.has(assignmentKey(row))).map(({ email }) => email.toLowerCase()));
    return { recipients, retained, task: current, rows, now };
  } catch (error) {
    if (recovery.signal.aborted) return { reason: 'REMINDER_RUN_TIMEOUT' };
    console.error('[reminders] eski alıcının durumu doğrulanamadı', { code: error?.code || error?.number || null });
    return { reason: 'DATABASE_QUERY_FAILED' };
  }
}

function recordDailyAcceptance(daily, at) {
  const day = businessDate(at);
  daily.accepted = daily.day === day ? daily.accepted + 1 : 1;
  daily.day = day;
}

// Kesilen turda dahi son SMTP sonucu için kısa bir bağımsız SQL bütçesi kullanılır.
async function finalizeTaskDelivery(executor, recovery, logId, outcome) {
  if (!recovery) return finalizeLog(executor, logId, outcome);
  const finalization = probeDeadline(5000);
  try {
    return await finalizeLog(boundedExecutor(recovery.pool, finalization.signal), logId, outcome);
  } finally {
    finalization.close();
  }
}

/** Aynı kullanıcının aynı göreve elle hatırlatma gönderme aralığı (ms). */
export const MANUAL_REMINDER_MIN_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Görev YÜKLENEMEDİĞİNDE nedeni ayırt eder.
 *
 * `loadReminderTask` etkin proje koşulunu taşır, bu yüzden "görev gerçekten
 * yok" ile "görev duruyor ama projesi devre dışı" aynı boş sonuca düşer. Tek
 * bir `TASK_NOT_FOUND` bildirmek, görevi ekranında GÖREN kullanıcıya
 * "bulunamadı" (404) diyordu; kullanıcı da hatayı bir arıza sanıp yeniden
 * deniyordu. Ayrım YALNIZCA raporlamadadır: iki durumda da posta gönderilmez.
 *
 * Neden okunamazsa (ağ/izin) genel `TASK_NOT_FOUND` korunur; ek bir tanı
 * sorgusu asıl akışı çökertmemelidir.
 */
async function unloadableTaskReason(executor, taskId) {
  let state = null;
  try {
    state = await loadReminderTaskProjectState(executor, taskId);
  } catch {
    return 'TASK_NOT_FOUND';
  }
  return state?.exists && !state.projectActive ? 'PROJECT_INACTIVE' : 'TASK_NOT_FOUND';
}

async function unloadableTaskFailure(executor, taskId) {
  const code = await unloadableTaskReason(executor, taskId);
  return code === 'PROJECT_INACTIVE'
    ? { ok: false, code, message: 'Görevin projesi devre dışı bırakıldığı için hatırlatma gönderilemez.' }
    : { ok: false, code, message: 'Hatırlatma gönderilecek görev bulunamadı.' };
}

/**
 * ELLE tetiklenen hatırlatma.
 *
 * Alıcılar yalnızca görevin kendisinden türetilir; istemci alıcı listesi
 * gönderemez (açık posta rölesi olmaması için).
 */
export async function sendManualReminder(executor, {
  taskId,
  actorSicil,
  now = new Date(),
  send = sendMail,
  minIntervalMs = MANUAL_REMINDER_MIN_INTERVAL_MS,
  // Yetki, GÖNDERİME GİRECEK satıra karşı yeniden doğrulanır. İlk denetim ile
  // bu yükleme ayrı sorgulardır; görev arada başka bir projeye taşınmış ya da
  // yeniden atanmış olabilir ve eski duruma dayanan bir yetki, kullanıcının
  // artık göremediği bir görevin sorumlularına posta göndermeye yeterdi.
  authorize = null
}) {
  const task = await loadReminderTask(executor, taskId);
  if (!task) return unloadableTaskFailure(executor, taskId);
  if (authorize) await authorize(task);

  const settings = await loadReminderSettings(executor);
  const resumed = await resumeManualReminder(executor, task.id, actorSicil, settings.consolidationReady);
  const resumedLogId = resumed?.logId;

  // EN KÜÇÜK ARALIK: görevi görebilen herkes bu ucu çağırabilir ve her çağrı
  // bütün sorumlulara gerçek e-posta gönderir. Sınır olmadan uç üzerinde bir
  // döngü, iş arkadaşlarının posta kutularını doldurabilir ve SMTP aktarıcısını
  // engelletebilirdi.
  //
  // Bu ön okuma YALNIZCA kullanıcıya gösterilecek bekleme süresini üretir;
  // sınırı gerçekten uygulayan denetim aşağıdaki koşullu kayıt açmadır. Ayrı
  // bir okuma tek başına yarışa açıktı: aynı kullanıcının iki eşzamanlı isteği
  // de "son gönderim yok" görüp ikisi de posta gönderiyordu.
  const rateLimited = async () => {
    const lastAt = await loadLastManualReminderAt(executor, task.id, actorSicil, settings.consolidationReady);
    const elapsedMs = lastAt ? now.getTime() - lastAt.getTime() : 0;
    const remainingMs = Math.max(1000, minIntervalMs - Math.max(0, elapsedMs));
    const waitSeconds = Math.ceil(remainingMs / 1000);
    return {
      ok: false,
      code: 'MANUAL_REMINDER_RATE_LIMITED',
      message: `Bu görev için az önce hatırlatma gönderildi. ${waitSeconds} saniye sonra yeniden deneyebilirsiniz.`,
      retryAfterSeconds: waitSeconds
    };
  };

  const lastManualAt = resumedLogId == null ? await loadLastManualReminderAt(executor, task.id, actorSicil, settings.consolidationReady) : null;
  if (lastManualAt && minIntervalMs > 0) {
    const elapsedMs = now.getTime() - lastManualAt.getTime();
    if (elapsedMs >= 0 && elapsedMs < minIntervalMs) return rateLimited();
  }

  // Elle gönderim, otomatik hatırlatma KAPALI olsa da çalışır.
  const logId = resumedLogId ?? await logManualReminder(executor, {
    taskId: task.id,
    projectId: task.projectId,
    slotKey: `manual:${randomUUID()}`,
    actorSicil,
    consolidationReady: settings.consolidationReady,
    intervalStart: minIntervalMs > 0 ? new Date(now.getTime() - minIntervalMs) : null
  });
  // Sahiplenme başarısız: aralık henüz dolmamış ya da eşzamanlı bir istek
  // hakkı az önce almış. Hiçbir posta gönderilmez.
  if (logId == null && minIntervalMs > 0) return rateLimited();

  try {
    return await deliverTaskReminder(executor, { task, settings, kind: 'MANUAL', logId, actorSicil, reclaimed: resumedLogId != null, now, send });
  } catch (error) {
    // Devamdan beri onaylanan gönderimler dahil son kalıcı alıcı kontrol noktası korunur.
    // Bu kontrol noktasının üzerine eski kopya geri yüklenmez.
    if (resumedLogId != null) await deferReminderLog(executor, logId);
    else await finalizeLog(executor, logId, { status: 'FAILED', recipients: [], failureCode: 'UNEXPECTED_ERROR' });
    throw error;
  }
}

/** Durdurma anahtarının yeniden okunma aralığı (ms). */
const SETTINGS_REFRESH_MS = 30000;

/**
 * OTOMATİK hatırlatma turu.
 *
 * Her görev bağımsız işlenir: birinin gönderimi başarısız olduğunda tur durmaz,
 * öteki uygun görevler işlenmeye devam eder.
 *
 * @returns {Promise<{ok: boolean, enabled: boolean, evaluated: number,
 *   sent: number, skipped: number, failed: number, partial: number,
 *   results: Array<object>}>}
 */
export async function runAutomaticReminders(executor, {
  now = new Date(),
  actorSicil = null,
  legacyCandidates = null,
  expectedSettingsVersion,
  recovery = null,
  signal = null,
  send = sendMail,
  // Yapılandırma denetimi YALNIZCA gerçek posta hizmeti için anlamlıdır;
  // enjekte edilen bir taşıyıcı tanımı gereği hazırdır.
  mailConfigured = send === sendMail ? isSmtpConfigured() : true
} = {}) {
  let settings = await loadReminderSettings(signal ? boundedExecutor(executor, signal) : executor);
  if (expectedSettingsVersion !== undefined && expectedSettingsVersion !== (settings.rowVersion ?? null)) {
    return reminderRunOutcome({
      ok: false, reason: 'SETTINGS_CHANGED', enabled: settings.automaticEnabled || settings.overdueEnabled,
      evaluated: 0,
      ...(recovery ? { deferred: legacyCandidates.reduce((count, task) => count + (task.associations ?? 0), 0),
        legacyDeferredUnknown: legacyCandidates.filter((task) => task.associations == null).length } : {})
    });
  }
  if (settings.consolidationReady && !legacyCandidates) {
    return deliverConsolidatedReminders(executor, settings, {
      now, actorSicil, send, signal, trigger: actorSicil == null ? 'SCHEDULER' : 'ADMIN',
      recoverLegacy: (bounded, candidates, execution) => runAutomaticReminders(bounded, {
        actorSicil, send, mailConfigured, legacyCandidates: candidates,
        expectedSettingsVersion: settings.rowVersion, recovery: execution
      })
    });
  }
  const execution = signal ? { signal, pool: executor } : null;
  if (execution) executor = boundedExecutor(executor, signal);
  if (!settings.automaticEnabled) {
    return { ok: true, enabled: false, evaluated: 0, sent: 0, skipped: 0, failed: 0, partial: 0, results: [] };
  }
  if (!mailConfigured && !recovery) {
    // Aralık SAHİPLENİLMEZ. SMTP yapılandırılmadan iddia edilen aralık kalıcı
    // olarak tüketilir; yapılandırma sonradan tamamlandığında o hatırlatma bir
    // daha gönderilemez ve uzun sıklıkta görev termine kadar hiç posta almaz.
    return {
      ok: false,
      enabled: true,
      reason: 'SMTP_NOT_CONFIGURED',
      evaluated: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      partial: 0,
      results: []
    };
  }

  const horizonDays = Math.ceil(settings.windowMinutes / 1440) + 1;
  const candidates = legacyCandidates || await loadReminderCandidates(executor, horizonDays, now);
  const results = [];
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let partial = 0;
  let deferred = 0, legacyDeferredUnknown = 0, auditFailures = 0, temporaryRejections = 0, reason = null;
  const deferFrom = (index) => {
    if (!recovery) return;
    for (const task of candidates.slice(index)) {
      if (task.associations == null) legacyDeferredUnknown += 1;
      else deferred += task.associations;
    }
  };
  const evaluate = recovery ? evaluateConsolidatedReminder : evaluateReminderEligibility;

  let settingsReadAt = Date.now();

  for (const [index, candidate] of candidates.entries()) {
    if (signal?.aborted) {
      reason = 'REMINDER_RUN_TIMEOUT';
      break;
    }
    if (recovery && recovery.signal.aborted) {
      reason = 'REMINDER_RUN_TIMEOUT';
      deferFrom(index);
      break;
    }
    // Yapılandırma ARALIKLA yeniden okunur: uzun bir tur sürerken yönetici
    // otomatik gönderimi kapatabilir ve belgelenen durdurma anahtarı ancak
    // böyle gerçekten durdurur. Her aday için yeniden okumak, yüzlerce adaylı
    // bir turda aynı sayıda gereksiz SQL gidiş-dönüşü demekti.
    if (Date.now() - settingsReadAt >= SETTINGS_REFRESH_MS) {
      try {
        settings = await loadReminderSettings(executor);
      } catch {
        reason = recovery?.signal.aborted ? 'REMINDER_RUN_TIMEOUT' : 'DATABASE_QUERY_FAILED';
        deferFrom(index);
        break;
      }
      settingsReadAt = Date.now();
      if (expectedSettingsVersion !== undefined && settings.rowVersion !== expectedSettingsVersion) {
        reason = 'SETTINGS_CHANGED';
        deferFrom(index);
        break;
      }
    }
    if (!settings.automaticEnabled) {
      skipped += 1;
      results.push({ taskId: candidate.id, status: 'SKIPPED', reason: 'AUTOMATIC_DISABLED' });
      continue;
    }

    const evaluation = evaluate(candidate, settings, recovery ? recovery.clockNow() : now);
    const slotChanged = recovery && evaluation.eligible && evaluation.slotKey !== candidate.slotKey;
    if (!evaluation.eligible || slotChanged) {
      skipped += 1;
      results.push({ taskId: candidate.id, status: 'SKIPPED', reason: slotChanged ? 'SLOT_CHANGED' : evaluation.reason });
      continue;
    }

    // Sahiplenilen kayıt catch bloğundan da GÖRÜNÜR olmalıdır: beklenmedik bir
    // hata satırı `PENDING` bırakırsa benzersiz aralık kısıtı, sorun giderilse
    // bile o aralığı sonsuza dek gönderilmiş sayar.
    let claimedLogId = null, reclaimed = false;
    const slotKey = candidate.recoverySlotKey || evaluation.slotKey;
    // SQL sonucu kaybolursa yalnız bu isteğin henüz SMTP'ye ulaşmamış sahipliği bırakılır.
    const claimCode = `ABANDONED:${randomUUID()}`;
    try {
      // Aralık ÖNCE sahiplenilir: aynı aralık için ikinci bir gönderim, tur
      // saatte bir çalışsa ya da ikinci bir uygulama örneği aynı anda başlasa
      // bile oluşamaz.
      const claim = await claimAutomaticReminder(executor, {
        taskId: candidate.id,
        projectId: candidate.projectId,
        slotKey,
        reclaimOnly: legacyCandidates != null,
        claimCode,
        expectedSettingsVersion,
        actorSicil
      });
      if (claim == null) {
        if (expectedSettingsVersion !== undefined && (await loadReminderSettings(executor)).rowVersion !== expectedSettingsVersion) {
          reason = 'SETTINGS_CHANGED';
          deferFrom(index);
          break;
        }
        skipped += 1;
        results.push({ taskId: candidate.id, status: 'SKIPPED', reason: 'ALREADY_SENT' });
        continue;
      }
      const logId = claim.logId;
      claimedLogId = logId;
      reclaimed = claim.reclaimed;

      const task = await loadReminderTask(executor, candidate.id);
      const runSignal = recovery?.signal || signal;
      runSignal?.throwIfAborted();
      const finalizeClaim = (outcome) => finalizeTaskDelivery(executor, recovery || execution, logId, {
        ...outcome, claimCode, preserveRecipients: reclaimed
      });
      if (!task) {
        // Görev tur sırasında silinmiş YA DA projesi devre dışı bırakılmış
        // olabilir. İkisi de gönderimi durdurur; denetim kaydında tek bir
        // `TASK_NOT_FOUND` görmek, silinmemiş bir görevi araştıran yöneticiyi
        // yanlış yöne sürüklüyordu.
        const reason = await unloadableTaskReason(executor, candidate.id);
        runSignal?.throwIfAborted();
        if (!await finalizeClaim({ status: 'FAILED', failureCode: reason })) auditFailures += 1;
        failed += 1;
        results.push({ taskId: candidate.id, status: 'FAILED', reason });
        continue;
      }

      // Uygunluk YENİDEN değerlendirilir: aday listesi alındıktan sonra görev
      // tamamlanmış/iptal edilmiş ya da termini değişmiş olabilir. Aksi hâlde
      // belgelenen durma koşulları, sıralı turda önceki gönderimler sürerken
      // atlanıyordu.
      const deliveryTime = recovery ? recovery.clockNow() : now;
      const recheck = evaluate(task, settings, deliveryTime);
      if (!recheck.eligible || recheck.slotKey !== evaluation.slotKey) {
        const failureCode = recheck.eligible ? 'SLOT_CHANGED' : (recheck.reason || 'NOT_ELIGIBLE');
        if (!await finalizeClaim({ status: 'FAILED', failureCode })) auditFailures += 1;
        skipped += 1;
        results.push({
          taskId: candidate.id,
          status: 'SKIPPED',
          reason: recheck.eligible ? 'SLOT_CHANGED' : recheck.reason
        });
        continue;
      }

      const delivery = await deliverTaskReminder(executor, {
        task,
        settings,
        kind: 'AUTOMATIC',
        logId,
        reclaimed,
        claimCode,
        actorSicil,
        now: deliveryTime,
        send,
        execution,
        recovery: recovery ? { ...recovery, slotKey: evaluation.slotKey } : null
      });
      deferred += delivery.remainingRecipients || 0;
      temporaryRejections += delivery.temporaryRejections || 0;
      if (delivery.auditFailed) auditFailures += 1;
      if (delivery.ok) {
        sent += 1;
        if (delivery.partial) partial += 1;
        if (recovery && delivery.definitiveFailureCode) failed += 1;
        results.push({
          taskId: candidate.id,
          status: 'SENT',
          recipientCount: delivery.recipientCount,
          acceptedThisRun: delivery.acceptedThisRun,
          ...(recovery && delivery.definitiveFailureCode ? { definitiveFailureCode: delivery.definitiveFailureCode } : {}),
          // Kısmi alıcı çözümü özette KAYBOLMAZ: sahiplenilen aralık bir daha
          // denenmeyeceği için eksik sorumlu bilgisi burada görünmelidir.
          partial: Boolean(delivery.partial),
          warnings: delivery.warnings || []
        });
      } else {
        if (delivery.skipped) skipped += 1;
        else if (!delivery.retryable || delivery.deferredFailureCode) failed += 1;
        results.push({
          taskId: candidate.id,
          status: delivery.skipped ? 'SKIPPED' : delivery.retryable || delivery.deliveryMayHaveEscaped ? 'PENDING' : 'FAILED',
          reason: delivery.code,
          ...(delivery.deferredFailureCode ? { deferredFailureCode: delivery.deferredFailureCode } : {}),
          acceptedThisRun: delivery.acceptedThisRun,
          warnings: delivery.warnings || []
        });
      }
      if (delivery.recoveryReason) {
        reason = delivery.recoveryReason;
        deferFrom(index + 1);
        break;
      }
    } catch (error) {
      // Tek bir görevin hatası turu düşürmez; kayıt kodu tutulur, ayrıntı
      // (bağlantı dizesi, parola vb.) günlüğe yazılmaz.
      if (reclaimed || claimedLogId == null || signal?.aborted) {
        const cleanup = probeDeadline(5000);
        try {
          await releaseAutomaticReminder(boundedExecutor(recovery?.pool || execution?.pool || executor, cleanup.signal),
            { taskId: candidate.id, slotKey, claimCode });
        } catch {
          // Etkin kontrol noktası daha sonra kurtarılabilir.
        } finally {
          cleanup.close();
        }
        if (recovery || signal?.aborted) {
          reason = (recovery?.signal || signal).aborted ? 'REMINDER_RUN_TIMEOUT' : 'DATABASE_QUERY_FAILED';
          deferFrom(index);
          break;
        }
      } else await finalizeTaskDelivery(executor, execution, claimedLogId, {
        status: 'FAILED', failureCode: 'UNEXPECTED_ERROR', claimCode
      });
      failed += 1;
      results.push({ taskId: candidate.id, status: 'FAILED', reason: 'UNEXPECTED_ERROR' });
      console.error('[reminders] görev işlenemedi', { taskId: candidate.id, code: error?.code || error?.number || null });
    }
  }

  if (signal?.aborted) reason ||= 'REMINDER_RUN_TIMEOUT';
  const retryReason = temporaryRejections ? 'SMTP_TEMPORARY_REJECTION' : null;
  return reminderRunOutcome({
    enabled: true, evaluated: candidates.length, sent, skipped, failed, partial, results,
    ...(recovery ? { deferred, legacyDeferredUnknown, auditFailures, interrupted: reason != null } : {}),
    ...(retryReason ? { failureCodes: { [retryReason]: temporaryRejections } } : {}),
    ...(reason || retryReason ? { ok: false, reason: reason || retryReason } : {})
  });
}
