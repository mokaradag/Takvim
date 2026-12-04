import 'server-only';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { normalizePriorityId } from '../../domain/constants/index.js';
import {
  MAX_REMINDER_TEMPLATE_CHARS,
  DEFAULT_REMINDER_BODY,
  DEFAULT_REMINDER_SUBJECT,
  sanitizeReminderFragment, sanitizeReminderHtml
} from '../../domain/reminders/reminderTemplate.js';
import { DEFAULT_CONSOLIDATED_BODY, DEFAULT_CONSOLIDATED_SUBJECT } from '../../domain/reminders/consolidatedReminderTemplate.js';
import { DEFAULT_REMINDER_SETTINGS, normalizeReminderSettings } from '../../domain/reminders/reminderPolicy.js';
import { sql } from '../db/pool.js';
import { ServerPersistenceError } from '../errors.js';
import {
  CONSOLIDATED_SETTINGS_UPSERT_SQL,
  REMINDER_PROGRESS_SQL, resumeManualReminderSql, REMINDER_DEFER_SQL, REMINDER_RELEASE_AUTOMATIC_SQL,
  REMINDER_CANDIDATES_SQL,
  REMINDER_CLAIM_SQL,
  REMINDER_COMPLETE_SQL,
  REMINDER_HISTORY_SQL,
  REMINDER_LAST_MANUAL_SQL,
  REMINDER_MANUAL_LOG_SQL,
  REMINDER_MODERN_LAST_MANUAL_SQL,
  REMINDER_MODERN_MANUAL_LOG_SQL,
  REMINDER_SETTINGS_SQL,
  REMINDER_SETTINGS_UPSERT_SQL,
  REMINDER_TASK_PROJECT_STATE_SQL,
  REMINDER_TASK_SQL,
  reminderRecipientsSql
} from './reminderQueries.js';

/**
 * Hatırlatma verisinin kalıcı katmanı.
 *
 * Gönderim geçmişi VERİTABANINDA tutulur; bellek içi bir küme uygulama ya da
 * sunucu yeniden başladığında sıfırlanır ve aynı aralık için ikinci bir ileti
 * gönderilirdi.
 */

function id(value) {
  return value == null ? null : (canonicalActualId(value) ?? String(value));
}

function isoDate(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

const MISSING_TABLE_CODES = new Set([208, 2812]);

function isMissingReminderSchema(error) {
  // Yükseltme betiği henüz çalıştırılmamış olabilir: yapılandırma okunamadığında
  // uygulama çökmez, VARSAYILAN şablonla ve kapalı otomatik gönderimle sürer.
  return MISSING_TABLE_CODES.has(Number(error?.number)) || /Invalid object name/i.test(String(error?.message || ''));
}

/** Yönetici ayarları + şablon. Kayıt yoksa belgelenen varsayılanlar döner. */
export async function loadReminderSettings(executor) {
  let row = null;
  try {
    const result = await executor.request().query(REMINDER_SETTINGS_SQL);
    row = result.recordset?.[0] || null;
  } catch (error) {
    if (!isMissingReminderSchema(error)) throw error;
    return {
      ...normalizeReminderSettings(DEFAULT_REMINDER_SETTINGS),
      subject: DEFAULT_REMINDER_SUBJECT,
      body: DEFAULT_REMINDER_BODY,
      updatedAt: null,
      updatedBySicil: null,
      rowVersion: null,
      schemaReady: false
    };
  }

  return reminderSettingsFromRow(row);
}

function reminderSettingsFromRow(row) {
  const settings = normalizeReminderSettings(row?.SettingsId != null ? {
    automaticEnabled: Boolean(row.AutomaticEnabled),
    windowValue: row.WindowValue,
    windowUnit: row.WindowUnit,
    frequencyValue: row.FrequencyValue,
    frequencyUnit: row.FrequencyUnit,
    overdueEnabled: Boolean(row.OverdueEnabled),
    overdueFrequencyDays: row.OverdueFrequencyDays
  } : DEFAULT_REMINDER_SETTINGS);

  return {
    ...settings,
    consolidationReady: Boolean(row?.ConsolidationReady),
    consolidatedSubject: row?.ConsolidatedSubjectTemplate || DEFAULT_CONSOLIDATED_SUBJECT,
    consolidatedBody: sanitizeReminderFragment(row?.ConsolidatedBodyTemplate || DEFAULT_CONSOLIDATED_BODY) ?? DEFAULT_CONSOLIDATED_BODY,
    subject: row?.SubjectTemplate || DEFAULT_REMINDER_SUBJECT,
    // Saklanan gövde okunurken DE temizlenir: kayıt eski bir sürümde ya da
    // doğrudan veritabanından yazılmış olabilir.
    body: sanitizeReminderHtml(row?.BodyTemplate || DEFAULT_REMINDER_BODY) ?? DEFAULT_REMINDER_BODY,
    updatedAt: row?.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : null,
    updatedBySicil: row?.UpdatedBySicil == null ? null : Number(row.UpdatedBySicil),
    // Satır sürümü İSTEMCİYE kadar taşınır: yönetici ekranı düzenlediği sürümü
    // geri gönderir ve arada yapılan başka bir kayıt sessizce ezilmez.
    rowVersion: encodeRowVersion(row?.RowVersion),
    schemaReady: true
  };
}

/** `rowversion` ikili değerini taşınabilir onaltılık metne çevirir. */
export function encodeRowVersion(value) {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return `0x${value.toString('hex').toUpperCase()}`;
  const text = String(value).trim();
  return /^0x[0-9a-f]+$/i.test(text) ? `0x${text.slice(2).toUpperCase()}` : null;
}

/** Onaltılık satır sürümünü SQL parametresi için ikiliye çevirir. */
export function decodeRowVersion(value) {
  if (value == null || value === '') return null;
  if (Buffer.isBuffer(value)) return value;
  const text = String(value).trim();
  // "Yok" ile "BOZUK" ayrılır. Çözülemeyen belirteç `null` bağlandığında
  // yükseltme sorgusu bunu "koşulsuz güncelle" olarak yorumluyor ve iyimser
  // kilit sessizce devre dışı kalıyordu: kırpılmış bir belirteç gönderen
  // istemci, beklenen 409 yerine eşzamanlı değişikliği eziyordu.
  if (!/^0x[0-9a-f]+$/i.test(text)) {
    throw new ServerPersistenceError(
      'MUTATION_FAILED',
      'Geçersiz satır sürümü gönderildi. Sayfayı yenileyip yeniden deneyin.',
      { status: 400 }
    );
  }
  return Buffer.from(text.slice(2), 'hex');
}

export function confirmedReminderSettingsVersion(value) {
  if (value === null) return null;
  if (typeof value === 'string' && value.length === 18 && value.trim() === value) {
    const version = decodeRowVersion(value);
    if (version?.length === 8) return encodeRowVersion(version);
  }
  throw new ServerPersistenceError('MUTATION_FAILED', 'Gerçek gönderim için onaylanan ayar sürümünü gönderin.', { status: 400 });
}

/**
 * Ayarları yazar. Şablon gövdesi yazmadan ÖNCE temizlenir.
 *
 * `input.rowVersion` verildiğinde yazma İYİMSER KİLİTLİDİR: satır arada
 * değiştiyse hiçbir alan güncellenmez ve çakışma bildirilir.
 */
export async function saveReminderSettings(executor, actorSicil, input = {}) {
  const settings = normalizeReminderSettings(input);
  const subject = String(input.subject || DEFAULT_REMINDER_SUBJECT).replace(/[\r\n]+/g, ' ').trim().slice(0, 400);
  if (String(input.body || '').length > MAX_REMINDER_TEMPLATE_CHARS) {
    throw new ServerPersistenceError('MUTATION_FAILED', 'Hatırlatma şablonu en fazla 65536 karakter olabilir.');
  }
  const body = sanitizeReminderHtml(input.body || DEFAULT_REMINDER_BODY);
  if (body == null) {
    throw new ServerPersistenceError('MUTATION_FAILED', 'Temizlenmiş hatırlatma şablonu en fazla 65536 karakter olabilir.');
  }

  const request = executor.request();
  request.input('automaticEnabled', sql.Bit, settings.automaticEnabled);
  request.input('windowValue', sql.Int, settings.windowValue);
  request.input('windowUnit', sql.VarChar(10), settings.windowUnit);
  request.input('frequencyValue', sql.Int, settings.frequencyValue);
  request.input('frequencyUnit', sql.VarChar(10), settings.frequencyUnit);
  request.input('subjectTemplate', sql.NVarChar(400), subject);
  request.input('bodyTemplate', sql.NVarChar(sql.MAX), body);
  request.input('actorSicil', sql.Int, actorSicil);
  const checkRowVersion = Object.hasOwn(input, 'rowVersion');
  request.input('checkRowVersion', sql.Bit, checkRowVersion);
  const rowVersion = decodeRowVersion(input.rowVersion);
  if (checkRowVersion && input.rowVersion !== null && (rowVersion?.length !== 8 || String(input.rowVersion).trim().length !== 18)) {
    throw new ServerPersistenceError('MUTATION_FAILED', 'Geçersiz satır sürümü gönderildi. Ayarları yeniden yükleyin.', { status: 400 });
  }
  request.input('rowVersion', sql.VarBinary(8), rowVersion);
  const modern = ['overdueEnabled', 'overdueFrequencyDays', 'consolidatedSubject', 'consolidatedBody']
    .some((field) => Object.hasOwn(input, field));
  const { consolidationReady } = await loadReminderSettings(executor);
  if (modern && !consolidationReady) {
    throw new ServerPersistenceError('MUTATION_FAILED', 'Birleştirilmiş hatırlatma ayarları için 0021 veritabanı yükseltmesini uygulayın.', { status: 503 });
  }
  if (consolidationReady) {
    const consolidatedBody = input.consolidatedBody == null ? null : sanitizeReminderFragment(input.consolidatedBody || DEFAULT_CONSOLIDATED_BODY);
    if (input.consolidatedBody != null && consolidatedBody == null) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Birleştirilmiş e-posta şablonu en fazla 65.536 karakter olabilir.');
    }
    request.input('overdueEnabled', sql.Bit, input.overdueEnabled == null ? null : settings.overdueEnabled);
    request.input('overdueFrequencyDays', sql.Int, input.overdueFrequencyDays == null ? null : settings.overdueFrequencyDays);
    request.input('consolidatedSubject', sql.NVarChar(400), input.consolidatedSubject == null
      ? null : (String(input.consolidatedSubject).replace(/[\r\n]+/g, ' ').trim().slice(0, 400) || DEFAULT_CONSOLIDATED_SUBJECT));
    request.input('consolidatedBody', sql.NVarChar(sql.MAX), consolidatedBody);
  }
  const result = await request.query(consolidationReady ? CONSOLIDATED_SETTINGS_UPSERT_SQL : REMINDER_SETTINGS_UPSERT_SQL);
  const saved = result?.recordset?.[0];
  if (!saved) {
    throw new ServerPersistenceError(
      'VERSION_CONFLICT',
      'Hatırlatma yapılandırması başka bir yönetici tarafından güncellendi. Sayfayı yenileyip değişikliğinizi yeniden uygulayın.',
      { status: 409 }
    );
  }

  return reminderSettingsFromRow(saved);
}

/** Hatırlatma için gereken görev alanları. */
export async function loadReminderTask(executor, taskId) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  const result = await request.query(REMINDER_TASK_SQL);
  const row = result.recordset?.[0];
  if (!row) return null;
  return {
    id: id(row.TaskId),
    projectId: id(row.ProjectId),
    task: row.Title,
    description: row.Description || '',
    keyword: row.Keyword || '',
    status: row.Status,
    priority: normalizePriorityId(row.Priority),
    targetFinish: isoDate(row.TargetFinish),
    plannedStart: isoDate(row.PlannedStart),
    plannedFinish: isoDate(row.PlannedFinish),
    projectCode: row.ProjectCode || '',
    projectName: row.ProjectName || ''
  };
}

/**
 * `loadReminderTask` boş döndüğünde NEDENİ ayırt eder.
 *
 * Yalnızca RAPORLAMA içindir: görev gerçekten yoksa `{ exists: false }`,
 * görev duruyor ama projesi devre dışı ise `{ exists: true, projectActive:
 * false }` döner. Çağıran her iki durumda da gönderimi iptal eder.
 */
export async function loadReminderTaskProjectState(executor, taskId) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  const result = await request.query(REMINDER_TASK_PROJECT_STATE_SQL);
  const row = result.recordset?.[0];
  if (!row) return { exists: false, projectActive: false };
  return { exists: true, projectActive: Number(row.IsActive) === 1 };
}

/** Sorumlu → kullanıcı adı → DC01_userr adresi satırları. */
export async function loadReminderRecipientRows(executor, taskId) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  const result = await request.query(reminderRecipientsSql());
  return (result.recordset || []).map((row) => ({
    sicil: row.Sicil == null ? '' : String(row.Sicil),
    name: row.Name || '',
    username: row.Username || '',
    email: row.Email || ''
  }));
}

/** Turu çalıştıran sürecin İŞ GÜNÜ (yerel takvim günü). */
export function workerBusinessDate(now = new Date()) {
  const reference = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return `${reference.getFullYear()}-${String(reference.getMonth() + 1).padStart(2, '0')}-${String(reference.getDate()).padStart(2, '0')}`;
}

/**
 * Otomatik gönderim adayları (kapalı ve terminsiz görevler zaten elenir).
 *
 * İş günü, uygunluğu değerlendiren süreçten gelir; ön eleme ile ilke katmanı
 * böylece AYNI saati kullanır (bkz. REMINDER_CANDIDATES_SQL).
 */
export async function loadReminderCandidates(executor, horizonDays, now = new Date()) {
  const request = executor.request();
  request.input('horizonDays', sql.Int, Math.max(1, Math.min(Number(horizonDays) || 7, 365)));
  request.input('today', sql.Date, workerBusinessDate(now));
  const result = await request.query(REMINDER_CANDIDATES_SQL);
  return (result.recordset || []).map((row) => ({
    id: id(row.TaskId),
    projectId: id(row.ProjectId),
    task: row.Title,
    status: row.Status,
    targetFinish: isoDate(row.TargetFinish)
  }));
}

/**
 * Bir `PENDING` kaydın TERK EDİLMİŞ sayılması için geçmesi gereken süre.
 *
 * Gönderim `SMTP_TIMEOUT_MS` kadar sürebilir; eşik bunun çok üzerindedir ki
 * hâlâ süren bir gönderim yanlışlıkla ikinci kez sahiplenilmesin.
 */
export const ABANDONED_CLAIM_MINUTES = 30;

/**
 * Otomatik aralığı sahiplenir.
 *
 * @returns {Promise<{logId: number, reclaimed: boolean}|null>} sahiplenme; aralık zaten
 *   sahiplenilmişse `null` (bu turda gönderim YAPILMAZ). Süreç çökmesi yüzünden
 *   `PENDING` kalmış eski bir kayıt yeniden sahiplenilir.
 */
export async function claimAutomaticReminder(executor, {
  taskId,
  projectId,
  slotKey,
  actorSicil = null,
  staleMinutes = ABANDONED_CLAIM_MINUTES,
  expectedSettingsVersion,
  reclaimOnly = false,
  claimCode = null
}) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  request.input('projectId', sql.UniqueIdentifier, projectId || null);
  request.input('slotKey', sql.NVarChar(200), slotKey);
  request.input('actorSicil', sql.Int, actorSicil);
  request.input('reclaimOnly', sql.Bit, reclaimOnly);
  bindAutomaticClaim(request, claimCode);
  request.input('expectedSettingsVersion', sql.VarBinary(8), decodeRowVersion(expectedSettingsVersion));
  request.input('checkSettingsVersion', sql.Bit, expectedSettingsVersion !== undefined);
  request.input('staleMinutes', sql.Int, Math.max(1, Math.trunc(Number(staleMinutes) || ABANDONED_CLAIM_MINUTES)));
  try {
    const result = await request.query(REMINDER_CLAIM_SQL);
    const logId = result.recordset?.[0]?.TaskReminderLogId;
    return logId == null ? null : {
      logId: Number(logId), reclaimed: Boolean(result.recordset[0].Reclaimed)
    };
  } catch (error) {
    // Benzersiz dizin ihlali: aralığı başka bir çalıştırma (ya da başka bir
    // uygulama örneği) az önce sahiplendi.
    if (Number(error?.number) === 2601 || Number(error?.number) === 2627) return null;
    throw error;
  }
}

/**
 * Kullanıcının o göreve yaptığı SON elle gönderimin zamanı.
 *
 * @returns {Promise<Date|null>} kayıt yoksa (ya da şema henüz kurulmamışsa) `null`
 */
export async function loadLastManualReminderAt(executor, taskId, actorSicil, consolidationReady = false) {
  if (actorSicil == null) return null;
  try {
    const request = executor.request();
    request.input('taskId', sql.UniqueIdentifier, taskId);
    request.input('actorSicil', sql.Int, actorSicil);
    const result = await request.query(consolidationReady ? REMINDER_MODERN_LAST_MANUAL_SQL : REMINDER_LAST_MANUAL_SQL);
    const createdAt = result.recordset?.[0]?.CreatedAt;
    if (!createdAt) return null;
    const value = new Date(createdAt);
    return Number.isNaN(value.getTime()) ? null : value;
  } catch (error) {
    if (isMissingReminderSchema(error)) return null;
    throw error;
  }
}

/**
 * Elle gönderim hakkını sahiplenir ve kaydı açar.
 *
 * En küçük aralık denetimi ile kaydın açılması TEK SQL deyimidir: aralığı ayrı
 * bir okumada denetleyip sonra koşulsuz eklemek, aynı kullanıcının eşzamanlı
 * iki isteğinin de sınırı geçmesine izin veriyordu.
 *
 * @param {{intervalStart?: Date|null}} input `intervalStart` aralığın
 *   başlangıcıdır; bu andan sonra açılmış başarısız olmayan bir kayıt varsa
 *   sahiplenme reddedilir. `null` verilirse sınır uygulanmaz.
 * @returns {Promise<number|null>} kayıt kimliği; aralık henüz dolmadıysa `null`
 *   (bu durumda hiçbir posta gönderilmez).
 */
export async function logManualReminder(executor, {
  taskId,
  projectId,
  slotKey,
  actorSicil = null,
  intervalStart = null,
  consolidationReady = false
}) {
  const boundary = intervalStart instanceof Date && !Number.isNaN(intervalStart.getTime())
    ? intervalStart
    : null;
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  request.input('projectId', sql.UniqueIdentifier, projectId || null);
  request.input('slotKey', sql.NVarChar(200), slotKey);
  request.input('actorSicil', sql.Int, actorSicil);
  request.input('intervalStart', sql.DateTime2, boundary);
  const result = await request.query(consolidationReady ? REMINDER_MODERN_MANUAL_LOG_SQL : REMINDER_MANUAL_LOG_SQL);
  const logId = result.recordset?.[0]?.TaskReminderLogId;
  return logId == null ? null : Number(logId);
}

/**
 * Alıcı özeti; kişisel veri yığmamak için adresler MASKELENİR.
 * Sorun gidermeye yetecek kadar bilgi kalır, posta kutusu adresi kalmaz.
 */
export function maskRecipients(recipients = []) {
  return recipients
    .map((address) => {
      const [local, domain] = String(address).split('@');
      if (!domain) return '***';
      const head = local.slice(0, 1);
      return `${head}***@${domain}`;
    })
    .join(', ')
    .slice(0, 400);
}

function bindAutomaticClaim(request, claimCode) {
  request.input('claimCode', sql.VarChar(60), claimCode);
  request.input('freshClaimCode', sql.VarChar(60), claimCode ? `${claimCode}:NEW` : null);
}

export async function completeReminderLog(executor, logId, {
  status, recipients = [], recipientCount = recipients.length, failureCode = null, progress = null,
  active = false, preserveRecipients = false, claimCode = null
}) {
  if (logId == null) return true;
  const request = executor.request();
  request.input('logId', sql.BigInt, logId);
  bindAutomaticClaim(request, claimCode);
  request.input('active', sql.Bit, active);
  request.input('preserveRecipients', sql.Bit, preserveRecipients);
  request.input('status', sql.VarChar(20), status);
  request.input('recipientCount', sql.Int, recipientCount);
  request.input('recipientDigest', sql.NVarChar(400), progress || maskRecipients(recipients) || null);
  request.input('failureCode', sql.VarChar(60), failureCode);
  const result = await request.query(REMINDER_COMPLETE_SQL);
  return claimCode == null || Boolean(result.recordset?.length);
}

/** Son gönderim kayıtları (yönetici ekranı için). */
export async function loadReminderHistory(executor, limit = 20) {
  try {
    const request = executor.request();
    request.input('limit', sql.Int, Math.max(1, Math.min(Number(limit) || 20, 100)));
    const result = await request.query(REMINDER_HISTORY_SQL);
    return (result.recordset || []).map((row) => ({
      id: Number(row.TaskReminderLogId),
      taskId: id(row.TaskId),
      kind: row.ReminderKind,
      slotKey: row.SlotKey,
      status: row.Status,
      recipientCount: Number(row.RecipientCount || 0),
      failureCode: row.FailureCode?.startsWith('ABANDONED:') ? 'ABANDONED' : row.FailureCode || null,
      createdAt: row.CreatedAt ? new Date(row.CreatedAt).toISOString() : null,
      completedAt: row.CompletedAt ? new Date(row.CompletedAt).toISOString() : null
    }));
  } catch (error) {
    if (isMissingReminderSchema(error)) return [];
    throw error;
  }
}

export async function loadReminderProgress(executor, logId) {
  if (logId == null) return { digest: null, recipientCount: 0 };
  const request = executor.request();
  request.input('logId', sql.BigInt, logId);
  const row = (await request.query(REMINDER_PROGRESS_SQL)).recordset?.[0];
  return { digest: row?.RecipientDigest || null, recipientCount: Number(row?.RecipientCount) || 0 };
}

export async function resumeManualReminder(executor, taskId, actorSicil, consolidationReady) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  request.input('actorSicil', sql.Int, actorSicil);
  request.input('resumeWindowMinutes', sql.Int, ABANDONED_CLAIM_MINUTES);
  const row = (await request.query(resumeManualReminderSql(consolidationReady))).recordset?.[0];
  return row ? { logId: row.TaskReminderLogId } : null;
}

export async function deferReminderLog(executor, logId) {
  const request = executor.request();
  request.input('logId', sql.BigInt, logId);
  await request.query(REMINDER_DEFER_SQL);
}

export async function releaseAutomaticReminder(executor, { taskId, slotKey, claimCode }) {
  const request = executor.request();
  request.input('taskId', sql.UniqueIdentifier, taskId);
  request.input('slotKey', sql.NVarChar(200), slotKey);
  bindAutomaticClaim(request, claimCode);
  await request.query(REMINDER_RELEASE_AUTOMATIC_SQL);
}
