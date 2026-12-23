import 'server-only';
import { ServerPersistenceError } from '../errors.js';
import { snapshotOperations } from '../observability/telemetryRegistry.js';
import { sql } from '../db/pool.js';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { parseCountRange } from '../../domain/numbers/countRange.js';
import { REMINDER_CATEGORY_BITS } from '../../domain/reminders/consolidatedReminderTemplate.js';
import { REMINDER_HISTORY_RESULTS } from '../../domain/reminders/reminderHistoryResult.js';
import { safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import { normalizeReminderSettings, reminderBusinessClock } from '../../domain/reminders/reminderPolicy.js';
import { decodeRowVersion } from './reminderStore.js';
import { readRecipientProgress } from './reminderRecipientProgress.js';
import {
  reminderCandidatePageSql, SELECTED_REMINDER_TASKS_SQL, RECORDED_REMINDER_OCCURRENCES_SQL,
  FINISH_CONSOLIDATED_MESSAGE_SQL, RELEASE_CONSOLIDATED_CLAIMS_SQL, REMINDER_OPERATIONS_SQL, REMINDER_SCHEDULER_COLUMNS, consolidatedRecipientRowsSql,
  claimConsolidatedMessageSql, reminderTestRecipientSql, reserveReminderTestSql, startConsolidatedMessageSql
} from './consolidatedReminderQueries.js';

export const CONSOLIDATED_RUN_LIMITS = Object.freeze({ tasks: 6000, associations: 24000, messages: 200, runMs: 90000 });
export const REMINDER_CANDIDATE_PAGE_SIZE = 500;
const SCHEDULER_OBSERVATIONS_SQL = ['SELECT', REMINDER_SCHEDULER_COLUMNS, ';'].join(' ');

function date(value) {
  return value ? new Date(value).toISOString() : null;
}

function task(row) {
  return {
    id: canonicalActualId(row.TaskId),
    projectId: canonicalActualId(row.ProjectId),
    task: row.Title,
    status: row.Status,
    priority: row.Priority,
    targetFinish: date(row.TargetFinish)?.slice(0, 10) || null,
    projectCode: row.ProjectCode,
    projectName: row.ProjectName,
    taskVersion: row.TaskVersion,
    projectVersion: row.ProjectVersion,
    lastTaskAttemptAt: date(row.LastTaskAttemptAt)
  };
}

function json(request, name, value) {
  request.input(name, sql.NVarChar(sql.MAX), JSON.stringify(value));
  return request;
}

async function rows(request, statement) {
  return (await request.query(statement)).recordset || [];
}

export async function loadConsolidatedCandidates(executor, settings, now, overdue, cursor) {
  const request = executor.request();
  request.input('limit', sql.Int, REMINDER_CANDIDATE_PAGE_SIZE);
  const clock = reminderBusinessClock(now);
  request.input('businessDate', sql.Date, clock.today);
  request.input('horizonDays', sql.Int, Math.floor((settings.windowMinutes + clock.minuteOfDay) / 1440));
  request.input('asOf', sql.DateTime2(3), now);
  request.input('cursorDate', sql.Date, cursor?.targetFinish ?? null);
  request.input('cursorId', sql.UniqueIdentifier, cursor?.id ?? null);
  request.input('cursorAttempt', sql.DateTime2(3), cursor?.lastTaskAttemptAt ? new Date(cursor.lastTaskAttemptAt) : null);
  return (await rows(request, reminderCandidatePageSql(overdue))).map(task);
}

export async function loadSelectedReminderTasks(executor, ids) {
  return (await rows(json(executor.request(), 'ids', ids), SELECTED_REMINDER_TASKS_SQL)).map(task);
}

export async function loadConsolidatedRecipientRows(executor, ids, limit = CONSOLIDATED_RUN_LIMITS.associations + 1) {
  if (!ids.length) return [];
  const request = json(executor.request(), 'ids', ids);
  request.input('limit', sql.Int, limit);
  return (await rows(request, consolidatedRecipientRowsSql())).map((row) => ({
    taskId: canonicalActualId(row.TaskId),
    sicil: Number(row.Sicil),
    name: row.Name,
    username: row.Username,
    email: row.Email,
    sharedAddress: Boolean(row.SharedAddress)
  }));
}

export async function loadRecordedOccurrences(executor, tasks, recipients) {
  if (!tasks.length) return [];
  const slots = new Map(tasks.map(({ id, slotKey, legacySeries, slotStart, slotEnd }) =>
    [id, { id, slotKey, legacySeries, slotStart, slotEnd }]));
  const assigned = new Set(recipients.map(({ taskId }) => taskId));
  const occurrences = [
    ...recipients.map(({ taskId, sicil }) => ({ ...slots.get(taskId), sicil })),
    ...[...slots.values()].filter(({ id }) => !assigned.has(id))
  ];
  return (await rows(json(executor.request(), 'occurrences', occurrences), RECORDED_REMINDER_OCCURRENCES_SQL)).map((row) => ({
    id: canonicalActualId(row.TaskId), sicil: Number(row.Sicil),
    recorded: row.Recorded != null, lastAttemptAt: date(row.LastAttemptAt),
    legacyStatus: row.LegacyStatus,
    legacyFailureCode: row.LegacyFailureCode,
    legacyCreatedAt: date(row.LegacyCreatedAt),
    legacyCompletedAt: date(row.LegacyCompletedAt),
    legacySlotKey: row.LegacySlotKey,
    legacyRecipientDigest: row.LegacyRecipientDigest,
    legacyRecipientCount: Number(row.LegacyRecipientCount) || 0
  }));
}

function messageRequest(executor, values) {
  const request = json(executor.request(), 'tasks', values.tasks);
  request.input('settingsVersion', sql.VarBinary(8), decodeRowVersion(values.settingsVersion));
  request.input('trigger', sql.VarChar(12), values.trigger);
  request.input('sicil', sql.Int, values.sicil);
  request.input('actorSicil', sql.Int, values.actorSicil);
  request.input('email', sql.NVarChar(254), values.email);
  return request;
}

function messageClaim(result) {
  const row = result.recordset?.[0];
  const blocked = (result.recordsets?.[1] || []).map(({ TaskId }) => canonicalActualId(TaskId));
  return {
    id: row?.MessageId ?? null,
    reason: row?.Reason ?? null,
    blocked,
    retryAfterSeconds: row?.RetryAfterSeconds
  };
}

export async function claimConsolidatedMessage(executor, values) {
  const request = messageRequest(executor, values);
  request.input('runId', sql.UniqueIdentifier, values.runId);
  request.input('categoryMask', sql.TinyInt, values.categoryMask);
  try {
    return messageClaim(await request.query(claimConsolidatedMessageSql()));
  } catch (error) {
    // Yarışı kaybeden işlem, ileti ve görev kayıtlarının tamamını geri alır.
    if ([2601, 2627].includes(Number(error?.number))) return { id: null, reason: 'ALREADY_SENT' };
    throw error;
  }
}

export async function startConsolidatedMessage(executor, messageId, values) {
  const request = messageRequest(executor, values);
  request.input('messageId', sql.BigInt, messageId);
  return messageClaim(await request.query(startConsolidatedMessageSql()));
}

export async function releaseConsolidatedClaims(executor, { runId, trigger, sicil, messageId = null, attempted = false }) {
  const request = executor.request();
  request.input('runId', sql.UniqueIdentifier, runId);
  request.input('trigger', sql.VarChar(12), trigger);
  request.input('sicil', sql.Int, sicil);
  request.input('messageId', sql.BigInt, messageId);
  request.input('attempted', sql.Bit, attempted);
  await request.query(RELEASE_CONSOLIDATED_CLAIMS_SQL);
}

export async function finishConsolidatedMessage(executor, messageId, status, code = null, acceptedAt = null) {
  const request = executor.request();
  request.input('messageId', sql.BigInt, messageId);
  request.input('status', sql.VarChar(12), status);
  request.input('code', sql.VarChar(60), code == null ? null : safeReminderFailureCode(code));
  request.input('acceptedAt', sql.DateTime2(3), status === 'SENT' ? acceptedAt : null);
  await request.query(FINISH_CONSOLIDATED_MESSAGE_SQL);
}

export async function reserveReminderTest(executor, runId, sicil, email) {
  const request = executor.request();
  request.input('runId', sql.UniqueIdentifier, runId);
  request.input('sicil', sql.Int, sicil);
  request.input('email', sql.NVarChar(254), email);
  return (await rows(request, reserveReminderTestSql()))[0]?.MessageId ?? null;
}

export async function loadReminderTestRecipient(executor, sicil) {
  const request = executor.request();
  request.input('sicil', sql.Int, sicil);
  return (await rows(request, reminderTestRecipientSql()))[0] || null;
}

function schedulerObservations(stats) {
  let success = stats?.SchedulerSuccessBucket ? new Date(stats.SchedulerSuccessBucket).getTime() : 0;
  let failure = stats?.SchedulerFailureBucket ? new Date(stats.SchedulerFailureBucket).getTime() : 0;
  let failureCode = stats?.SchedulerFailureCode ?? null;
  for (const bucket of snapshotOperations()) {
    if (bucket.operation !== 'background.reminders.delivery') continue;
    if (bucket.count > bucket.errorCount) success = Math.max(success, bucket.bucketStart);
    if (!bucket.errorCount || bucket.bucketStart < failure) continue;
    if (bucket.bucketStart > failure || failureCode == null) failureCode = bucket.topFailureCode;
    failure = bucket.bucketStart;
  }
  return { schedulerSuccessBucket: date(success), schedulerFailureBucket: date(failure),
    schedulerFailureCode: failureCode ? safeReminderFailureCode(failureCode) : null };
}

export async function loadReminderSchedulerObservations(executor) {
  const [stats] = await rows(executor.request(), SCHEDULER_OBSERVATIONS_SQL);
  return schedulerObservations(stats);
}

const HISTORY_TRIGGERS = ['SCHEDULER', 'ADMIN', 'BULK', 'INDIVIDUAL', 'LEGACY'];
const HISTORY_PAGE_SIZE = 20;
const HISTORY_PAGE_LIMIT = 50;

function historyCursor(value, selected) {
  if (!value || value.length > 128) return null;
  try {
    const [at, trigger, id] = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    const entryId = BigInt(id);
    if (date(at) !== at || !HISTORY_TRIGGERS.includes(trigger) || (selected && selected !== trigger)
      || entryId < 1n || entryId > 9223372036854775807n) return null;
    return { at: new Date(at), trigger, id: String(entryId) };
  } catch {
    return null;
  }
}

function historyEntry(row) {
  const recipientCount = Number(row.RecipientCount) || 0;
  const progress = readRecipientProgress(row.RecipientDigest, recipientCount);
  const recordedAcceptances = row.Status === 'FAILED' && row.FailureCode !== 'RECIPIENTS_EXPIRED' && !progress?.daily
    ? 0 : recipientCount;
  const legacy = row.TriggerCode === 'INDIVIDUAL' || row.TriggerCode === 'LEGACY';
  const acceptedCount = Math.max(recordedAcceptances, progress?.states.filter((state) => state === '2').length || 0);
  const entryId = row.CursorEntryId ?? row.EntryId;
  return {
    id: `${row.TriggerCode}:${entryId}`, trigger: row.TriggerCode, status: row.Status,
    taskCount: Number(row.TaskCount), recipientCount, categoryMask: Number(row.CategoryMask),
    acceptedCount: legacy ? acceptedCount : row.Status === 'SENT' ? 1 : 0,
    failureCode: row.FailureCode, createdAt: date(row.CreatedAt), completedAt: date(row.CompletedAt)
  };
}

function reminderHistoryPage(entries, page) {
  const hasMore = page < HISTORY_PAGE_LIMIT && entries.length > HISTORY_PAGE_SIZE;
  const last = entries[HISTORY_PAGE_SIZE - 1];
  const nextCursor = hasMore
    ? Buffer.from(JSON.stringify([date(last.HistoryAt || last.CompletedAt || last.CreatedAt), last.TriggerCode,
      String(last.CursorEntryId ?? last.EntryId)])).toString('base64url')
    : null;
  return { page, hasMore, nextCursor, history: entries.slice(0, HISTORY_PAGE_SIZE).map(historyEntry) };
}

function operationCounts(stats = {}) {
  return {
    emailsToday: Number(stats.EmailsToday) || 0,
    tasksToday: Number(stats.TasksToday) || 0,
    pending: Number(stats.Pending) || 0,
    unsuccessful: Number(stats.Unsuccessful) || 0,
    ...schedulerObservations(stats)
  };
}

const HISTORY_COUNTS = ['emails', 'tasks', 'recipients'];
const MAX_INT = 2147483647;

/** Adresten gelen süzgeçler; tanınmayan değer süzgeç sayılmaz. */
function historyFilters({ from, to, category, result, ...counts } = {}) {
  const day = (value) => {
    if (!value) return null;
    const parsed = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== value) return null;
    if (value < '0001-01-02' || value > '9999-12-30') {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Gönderim geçmişi için geçerli bir tarih girin.');
    }
    return value;
  };
  return {
    firstDay: day(from), lastDay: day(to),
    categoryMask: REMINDER_CATEGORY_BITS.get(category) ?? null,
    result: REMINDER_HISTORY_RESULTS.has(result) ? result : null,
    ...Object.fromEntries(HISTORY_COUNTS.flatMap((name) => {
      const { min, max } = parseCountRange(counts[name]);
      return [[`${name}Min`, min], [`${name}Max`, max]];
    }))
  };
}

export async function loadReminderOperations(executor, { page = 1, trigger = null, cursor = null, filters = {}, settings } = {}) {
  const currentPage = Math.max(1, Math.min(HISTORY_PAGE_LIMIT, Math.trunc(Number(page) || 1)));
  const selected = HISTORY_TRIGGERS.includes(trigger) ? trigger : null;
  const before = currentPage > 1 ? historyCursor(cursor, selected) : null;
  const offset = before ? 0 : (currentPage - 1) * HISTORY_PAGE_SIZE;
  const request = executor.request();
  const policy = normalizeReminderSettings(settings);
  request.input('legacyWindowMinutes', sql.Int, policy.windowMinutes);
  request.input('legacyFrequencyMinutes', sql.BigInt, policy.frequencyMinutes);
  request.input('trigger', sql.VarChar(12), selected);
  request.input('offset', sql.Int, offset);
  request.input('take', sql.Int, HISTORY_PAGE_SIZE + 1);
  const narrowed = historyFilters(filters);
  // Süzgeç yokken her kaynaktan yalnızca sayfa kadar satır okunur; süzülen sonuç
  // hesaplanan alanlara bakar ve bütün geçmişi tarar.
  request.input('historyBound', sql.Int, Object.values(narrowed).some((value) => value != null) ? MAX_INT : offset + HISTORY_PAGE_SIZE + 1);
  for (const name of ['firstDay', 'lastDay']) request.input(name, sql.Date, narrowed[name]);
  request.input('categoryMask', sql.TinyInt, narrowed.categoryMask);
  request.input('result', sql.VarChar(20), narrowed.result);
  for (const name of HISTORY_COUNTS) for (const end of ['Min', 'Max']) request.input(name + end, sql.Int, narrowed[name + end]);
  request.input('beforeAt', sql.DateTime2(3), before?.at ?? null);
  request.input('beforeTrigger', sql.VarChar(12), before?.trigger ?? null);
  request.input('beforeId', sql.BigInt, before?.id ?? null);
  const result = await request.query(REMINDER_OPERATIONS_SQL);
  const [entries = [], totals = []] = result.recordsets || [];
  return { ...reminderHistoryPage(entries, currentPage), stats: operationCounts(totals[0]) };
}
