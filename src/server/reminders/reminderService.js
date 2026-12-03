import { reminderRunOutcome } from '../../domain/reminders/reminderRunOutcome.js';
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
import { orderAndFingerprintRecipients, readRecipientProgress, writeRecipientProgress } from './reminderRecipientProgress.js';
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
    await completeReminderLog(executor, logId, outcome);
    return true;
  } catch (error) {
    console.error('[reminders] gönderim kaydı güncellenemedi', {
      logId,
      code: error?.code || error?.number || null
    });
    return false;
  }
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
  previousAt = null,
  now = new Date(),
  recovery = null,
  // Posta hizmeti ENJEKTE EDİLEBİLİR: testler SMTP sunucusu olmadan da
  // başarı/başarısızlık yollarını sınayabilir. Üretimde varsayılan kullanılır.
  send = sendMail
}) {
  const rows = await loadReminderRecipientRows(executor, task.id);
  const { recipients, problems } = resolveReminderRecipients(rows);
  // Uyarılar KİMLİK TAŞIMAZ: kapsam dışı bir eş sorumlunun adı yanıtla dışarı
  // sızmamalıdır (ayrıntılı `problems` sunucuda kalır).
  const warnings = summarizeRecipientProblems(problems);

  if (!recipients.length) {
    await finalizeLog(executor, logId, { status: 'FAILED', recipients: [], failureCode: 'NO_RECIPIENTS', preserveRecipients: reclaimed });
    return {
      ok: false,
      code: 'NO_RECIPIENTS',
      message: describeRecipientProblems(problems),
      problems,
      warnings
    };
  }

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
  const values = buildReminderValues(task, {
    assigneeNames,
    now
  });
  const rendered = renderReminderEmail({ subject: settings.subject, body: settings.body }, values);
  if (rendered.ok === false) {
    await finalizeLog(executor, logId, { status: 'FAILED', recipients: [], failureCode: rendered.code, preserveRecipients: reclaimed });
    return { ok: false, code: rendered.code, message: rendered.message, problems, warnings };
  }
  // Sınırlı ilerleme zarfı adres içermez. Konumlar tam alıcı kümesine bağlanır;
  // böylece dizin veya atama değişimi konumları yeniden oynatamaz.
  // başka kişilere oynatılamaz. 0 denenmemiş, 1 belirsiz, 2 gönderilmiş, 3 kesin hatadır.
  const fingerprint = orderAndFingerprintRecipients(recipients);
  const savedProgress = await loadReminderProgress(executor, logId);
  const previous = readRecipientProgress(savedProgress);
  const checkpointExists = reclaimed || savedProgress?.startsWith('delivery1:') || savedProgress?.startsWith('delivery2:');
  const unattempted = previous?.states.every((state) => state === '0');
  const matches = previous?.fingerprint === fingerprint && previous.states.length === recipients.length;
  if ((checkpointExists && !previous) || (previous && !unattempted && !matches)) {
    await finalizeLog(executor, logId, { status: 'PENDING', failureCode: 'MAIL_DELIVERY_UNCERTAIN', preserveRecipients: true });
    return { ok: false, code: 'MAIL_DELIVERY_UNCERTAIN', deliveryMayHaveEscaped: true, problems,
      message: 'Önceki teslimat ilerlemesi doğrulanamadı; yinelenen posta riskine karşı yeniden gönderilmeyecek.',
      warnings: [...warnings, 'Önceki alıcı ilerlemesi güncel listeyle doğrulanamadı; teslimatlar otomatik yinelenmeyecek.'] };
  }
  const states = matches ? previous.states : recipients.map(() => '0');
  if (states.length > 325) {
    const code = 'RECIPIENT_PROGRESS_LIMIT';
    const message = 'Hatırlatma alıcı sayısı gönderim ilerlemesi sınırını aşıyor.';
    await finalizeLog(executor, logId, { status: 'FAILED', failureCode: code, preserveRecipients: true });
    return { ok: false, code, message, problems, warnings };
  }
  const delivered = recipients.filter((_email, index) => states[index] === '2');
  const previouslyAccepted = delivered.length;
  const daily = settings.consolidationReady
    ? previous?.daily || { day: previousAt ? businessDate(new Date(previousAt)) : '', accepted: previousAt ? previouslyAccepted : 0 }
    : null;
  const progress = () => writeRecipientProgress(fingerprint, states, daily);
  let failed = states.includes('3') ? { code: 'SMTP_SEND_FAILED' } : null;
  let checkpointFailed = false, failedThisRun = false;
  let uncertain = states.includes('1'), uncertainThisRun = false, attempted = states.filter((state) => state !== '0').length;
  const checkpoint = () => completeReminderLog(executor, logId, { status: 'PENDING', recipients: delivered,
    failureCode: 'DELIVERY_IN_PROGRESS', progress: progress(), active: true });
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
  const signal = recovery ? AbortSignal.any([controller.signal, recovery.signal]) : controller.signal;
  const exhausted = () => signal.aborted || Date.now() >= deadline || recovery?.budget.remaining === 0;
  const timer = setTimeout(() => controller.abort(), hardBudgetMs);
  try {
    for (const [index, email] of recipients.entries()) {
      if (states[index] !== '0') continue;
      if (exhausted()) break;
      // Son belirsizlik taşımadan önce saklanır; süreç kaybı kabul edilmiş olabilecek iletiyi
      // otomatik yeniden gönderime dönüştüremez.
      states[index] = '1';
      try { await checkpoint(); } catch {
        states[index] = '0';
        checkpointFailed = true;
        failed = { code: 'UNEXPECTED_ERROR', message: 'Gönderim ilerlemesi kaydedilemedi.' };
        break;
      }
      if (exhausted()) {
        states[index] = '0';
        break;
      }
      attempted += 1;
      if (recovery) recovery.budget.remaining -= 1;
      let sent;
      try {
        sent = await send({ to: [email], subject: rendered.subject, html: rendered.html, text: rendered.text, signal });
      } catch {
        sent = { ok: false, code: 'SMTP_SEND_FAILED', deliveryMayHaveEscaped: true };
      }
      if (sent.ok) {
        delivered.push(email);
        states[index] = '2';
        if (daily) recordDailyAcceptance(daily, sent.acceptedAt || new Date());
      } else if (sent.deliveryMayHaveEscaped) { uncertain = true; uncertainThisRun = true; }
      else { failed = sent; failedThisRun = true; states[index] = '3'; }
      if (recovery?.signal.aborted) break;
      try { await checkpoint(); } catch { checkpointFailed = true; uncertain = true; uncertainThisRun = true; break; }
    }
  } finally {
    clearTimeout(timer);
  }
  if (attempted < recipients.length) {
    warnings.push(checkpointFailed
      ? 'Gönderim ilerlemesi kaydedilemediği için kalan sorumlulara gönderim denenmedi.'
      : 'Gönderim süresi dolduğu için kalan sorumlulara gönderim denenmedi.');
  }
  const remainingRecipients = states.filter((state) => state === '0').length;
  const acceptedThisRun = delivered.length - previouslyAccepted;
  const finalize = (outcome) => finalizeTaskDelivery(executor, recovery, logId, outcome);
  if (remainingRecipients) {
    const recorded = await finalize({ status: 'PENDING', recipients: delivered,
      failureCode: 'RECIPIENTS_PENDING', progress: progress() });
    const code = uncertainThisRun ? 'MAIL_DELIVERY_UNCERTAIN' : !recorded || checkpointFailed ? 'UNEXPECTED_ERROR' : failedThisRun ? failed.code : 'RECIPIENTS_PENDING';
    return { ok: false, code, retryable: recorded && !uncertainThisRun && !failedThisRun && !checkpointFailed,
      message: uncertainThisRun ? 'Bazı teslimatların sonucu belirsiz.' : code === 'RECIPIENTS_PENDING'
        ? 'Denenmeyen alıcılara gönderim sonraki çalıştırmada devam edecek.' : failed?.message || 'Gönderim ilerlemesi kaydedilemedi.', deliveryMayHaveEscaped: uncertainThisRun, recipientCount: delivered.length, acceptedThisRun, remainingRecipients, problems,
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
      ok: false, code, message, deliveryMayHaveEscaped: true, recipientCount: delivered.length,
      acceptedThisRun, remainingRecipients, problems, warnings: [...warnings, message]
    };
    return result;
  }
  if (!delivered.length) {
    await finalize({ status: 'FAILED', recipients: recipients.slice(0, attempted), failureCode: failed?.code });
    return { ok: false, code: failed?.code, message: failed?.message, problems, warnings };
  }
  if (failed) warnings.push('Bazı sorumlulara hatırlatma iletilemedi.');

  // Kısmi alıcı çözümü geçmişte de GÖRÜNÜR kalır: durum SENT'tir ama neden
  // alanı eksik sorumlu olduğunu söyler.
  const audited = await finalize({
    status: 'SENT',
    recipients: delivered,
    failureCode: problems.length || failed ? 'PARTIAL_RECIPIENTS' : null,
    progress: daily ? progress() : null
  });
  return {
    ok: true,
    recipientCount: delivered.length,
    acceptedThisRun,
    // Adresler istemciye DÖNMEZ: kişisel veri gereksiz yere tarayıcıya taşınmaz.
    message: `Hatırlatma e-postası ${delivered.length} sorumluya gönderildi.`,
    problems,
    partial: problems.length > 0 || Boolean(failed),
    warnings: audited
      ? warnings
      : [...warnings, 'Hatırlatma gönderildi; gönderim geçmişi kaydı güncellenemedi.']
  };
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
    const lastAt = await loadLastManualReminderAt(executor, task.id, actorSicil);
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

  const lastManualAt = resumedLogId == null ? await loadLastManualReminderAt(executor, task.id, actorSicil) : null;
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
    intervalStart: minIntervalMs > 0 ? new Date(now.getTime() - minIntervalMs) : null
  });
  // Sahiplenme başarısız: aralık henüz dolmamış ya da eşzamanlı bir istek
  // hakkı az önce almış. Hiçbir posta gönderilmez.
  if (logId == null && minIntervalMs > 0) return rateLimited();

  try {
    return await deliverTaskReminder(executor, { task, settings, kind: 'MANUAL', logId, actorSicil, reclaimed: resumedLogId != null, previousAt: resumed?.previousAt, now, send });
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
  send = sendMail,
  // Yapılandırma denetimi YALNIZCA gerçek posta hizmeti için anlamlıdır;
  // enjekte edilen bir taşıyıcı tanımı gereği hazırdır.
  mailConfigured = send === sendMail ? isSmtpConfigured() : true
} = {}) {
  let settings = await loadReminderSettings(executor);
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
      now, actorSicil, send, trigger: actorSicil == null ? 'SCHEDULER' : 'ADMIN',
      recoverLegacy: (bounded, candidates, execution) => runAutomaticReminders(bounded, {
        actorSicil, send, mailConfigured, legacyCandidates: candidates,
        expectedSettingsVersion: settings.rowVersion, recovery: execution
      })
    });
  }
  if (!settings.automaticEnabled) {
    return { ok: true, enabled: false, evaluated: 0, sent: 0, skipped: 0, failed: 0, partial: 0, results: [] };
  }
  if (!mailConfigured) {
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
  let deferred = 0, legacyDeferredUnknown = 0, reason = null;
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
    if (recovery && (recovery.signal.aborted || recovery.budget.remaining === 0)) {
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
    try {
      // Aralık ÖNCE sahiplenilir: aynı aralık için ikinci bir gönderim, tur
      // saatte bir çalışsa ya da ikinci bir uygulama örneği aynı anda başlasa
      // bile oluşamaz.
      const claim = await claimAutomaticReminder(executor, {
        taskId: candidate.id,
        projectId: candidate.projectId,
        slotKey: candidate.recoverySlotKey || evaluation.slotKey,
        reclaimOnly: legacyCandidates != null,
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
      if (!task) {
        // Görev tur sırasında silinmiş YA DA projesi devre dışı bırakılmış
        // olabilir. İkisi de gönderimi durdurur; denetim kaydında tek bir
        // `TASK_NOT_FOUND` görmek, silinmemiş bir görevi araştıran yöneticiyi
        // yanlış yöne sürüklüyordu.
        const reason = await unloadableTaskReason(executor, candidate.id);
        await finalizeLog(executor, logId, { status: 'FAILED', recipients: [], failureCode: reason, preserveRecipients: reclaimed });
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
        await finalizeLog(executor, logId, {
          status: 'FAILED',
          recipients: [],
          failureCode: recheck.eligible ? 'SLOT_CHANGED' : (recheck.reason || 'NOT_ELIGIBLE'),
          preserveRecipients: reclaimed
        });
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
        previousAt: claim.previousAt,
        actorSicil,
        now: deliveryTime,
        send,
        recovery
      });
      deferred += delivery.remainingRecipients || 0;
      if (delivery.ok) {
        sent += 1;
        if (delivery.partial) partial += 1;
        results.push({
          taskId: candidate.id,
          status: 'SENT',
          recipientCount: delivery.recipientCount,
          acceptedThisRun: delivery.acceptedThisRun,
          // Kısmi alıcı çözümü özette KAYBOLMAZ: sahiplenilen aralık bir daha
          // denenmeyeceği için eksik sorumlu bilgisi burada görünmelidir.
          partial: Boolean(delivery.partial),
          warnings: delivery.warnings || []
        });
      } else {
        if (!delivery.retryable) failed += 1;
        results.push({
          taskId: candidate.id,
          status: delivery.retryable || delivery.deliveryMayHaveEscaped ? 'PENDING' : 'FAILED',
          reason: delivery.code,
          acceptedThisRun: delivery.acceptedThisRun,
          warnings: delivery.warnings || []
        });
      }
    } catch (error) {
      // Tek bir görevin hatası turu düşürmez; kayıt kodu tutulur, ayrıntı
      // (bağlantı dizesi, parola vb.) günlüğe yazılmaz.
      if (reclaimed) {
        try { await deferReminderLog(executor, claimedLogId); }
        catch { /** Erteleme de kullanılamıyorsa eski sahiplik kurtarması için etkin kontrol noktası korunur. */ }
      } else await finalizeLog(executor, claimedLogId, {
        status: 'FAILED',
        recipients: [],
        failureCode: 'UNEXPECTED_ERROR'
      });
      failed += 1;
      results.push({ taskId: candidate.id, status: 'FAILED', reason: 'UNEXPECTED_ERROR' });
      console.error('[reminders] görev işlenemedi', { taskId: candidate.id, code: error?.code || error?.number || null });
    }
  }

  return reminderRunOutcome({
    enabled: true, evaluated: candidates.length, sent, skipped, failed, partial, results,
    ...(recovery ? { deferred, legacyDeferredUnknown } : {}), ...(reason ? { ok: false, reason } : {})
  });
}
