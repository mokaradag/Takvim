import 'server-only';
import { snapshotOperations } from '../observability/telemetryRegistry.js';
import { sql } from '../db/pool.js';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { businessDate } from '../../domain/calendar/businessDate.js';
import { safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import { decodeRowVersion } from './reminderStore.js';
import {
  UPCOMING_REMINDER_PAGE_SQL, OVERDUE_REMINDER_PAGE_SQL, SELECTED_REMINDER_TASKS_SQL, RECORDED_REMINDER_OCCURRENCES_SQL,
  FINISH_CONSOLIDATED_MESSAGE_SQL, RELEASE_CONSOLIDATED_CLAIMS_SQL, START_CONSOLIDATED_MESSAGE_SQL, REMINDER_OPERATIONS_SQL, REMINDER_SCHEDULER_COLUMNS, consolidatedRecipientRowsSql,
  claimConsolidatedMessageSql, reserveReminderTestSql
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
    projectVersion: row.ProjectVersion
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
  request.input('businessDate', sql.Date, businessDate(now));
  request.input('horizonDays', sql.Int, Math.ceil(settings.windowMinutes / 1440) + 1);
  request.input('cursorDate', sql.Date, cursor?.targetFinish ?? null);
  request.input('cursorId', sql.UniqueIdentifier, cursor?.id ?? null);
  const statement = overdue ? OVERDUE_REMINDER_PAGE_SQL : UPCOMING_REMINDER_PAGE_SQL;
  return (await rows(request, statement)).map(task);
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

export async function loadRecordedOccurrences(executor, occurrences) {
  if (!occurrences.length) return [];
  return (await rows(json(executor.request(), 'occurrences', occurrences), RECORDED_REMINDER_OCCURRENCES_SQL)).map((row) => ({
    id: canonicalActualId(row.TaskId), sicil: Number(row.Sicil),
    recorded: row.Recorded != null, lastAttemptAt: date(row.LastAttemptAt),
    legacyStatus: row.LegacyStatus,
    legacyFailureCode: row.LegacyFailureCode,
    legacyCreatedAt: date(row.LegacyCreatedAt),
    legacyCompletedAt: date(row.LegacyCompletedAt)
  }));
}

export async function claimConsolidatedMessage(executor, values) {
  const request = json(executor.request(), 'tasks', values.tasks);
  request.input('settingsVersion', sql.VarBinary(8), decodeRowVersion(values.settingsVersion));
  request.input('runId', sql.UniqueIdentifier, values.runId);
  request.input('trigger', sql.VarChar(12), values.trigger);
  request.input('sicil', sql.Int, values.sicil);
  request.input('actorSicil', sql.Int, values.actorSicil);
  request.input('email', sql.NVarChar(254), values.email);
  request.input('categoryMask', sql.TinyInt, values.categoryMask);
  try {
    const result = await request.query(claimConsolidatedMessageSql());
    const row = result.recordset?.[0];
    const blocked = (result.recordsets?.[1] || []).map(({ TaskId }) => canonicalActualId(TaskId));
    return { id: row?.MessageId ?? null, reason: row?.Reason || null, blocked };
  } catch (error) {
    // Yarışı kaybeden işlem, ileti ve görev kayıtlarının tamamını geri alır.
    if ([2601, 2627].includes(Number(error?.number))) return { id: null, reason: 'ALREADY_SENT' };
    throw error;
  }
}

export async function startConsolidatedMessage(executor, messageId) {
  const request = executor.request();
  request.input('messageId', sql.BigInt, messageId);
  return (await rows(request, START_CONSOLIDATED_MESSAGE_SQL)).length > 0;
}

export async function releaseConsolidatedClaims(executor, { runId, trigger, sicil }, reason) {
  const request = executor.request();
  request.input('runId', sql.UniqueIdentifier, runId);
  request.input('trigger', sql.VarChar(12), trigger);
  request.input('sicil', sql.Int, sicil);
  request.input('code', sql.VarChar(60), safeReminderFailureCode(reason));
  await request.query(RELEASE_CONSOLIDATED_CLAIMS_SQL);
}

export async function finishConsolidatedMessage(executor, messageId, status, code = null) {
  const request = executor.request();
  request.input('messageId', sql.BigInt, messageId);
  request.input('status', sql.VarChar(12), status);
  request.input('code', sql.VarChar(60), code == null ? null : safeReminderFailureCode(code));
  await request.query(FINISH_CONSOLIDATED_MESSAGE_SQL);
}

export async function reserveReminderTest(executor, runId, sicil, email) {
  const request = executor.request();
  request.input('runId', sql.UniqueIdentifier, runId);
  request.input('sicil', sql.Int, sicil);
  request.input('email', sql.NVarChar(254), email);
  return (await rows(request, reserveReminderTestSql()))[0]?.MessageId ?? null;
}

function schedulerObservations(stats) {
  let success = stats?.SchedulerSuccessBucket ? new Date(stats.SchedulerSuccessBucket).getTime() : 0;
  let failure = stats?.SchedulerFailureBucket ? new Date(stats.SchedulerFailureBucket).getTime() : 0;
  for (const bucket of snapshotOperations()) {
    if (bucket.operation !== 'background.reminders.delivery') continue;
    if (bucket.count > bucket.errorCount) success = Math.max(success, bucket.bucketStart);
    if (bucket.errorCount > 0) failure = Math.max(failure, bucket.bucketStart);
  }
  const observations = { schedulerSuccessBucket: date(success), schedulerFailureBucket: date(failure) };
  return observations;
}

export async function loadReminderSchedulerObservations(executor) {
  const [stats] = await rows(executor.request(), SCHEDULER_OBSERVATIONS_SQL);
  return schedulerObservations(stats);
}

const HISTORY_TRIGGERS = ['SCHEDULER', 'ADMIN', 'BULK', 'INDIVIDUAL', 'LEGACY'];
const HISTORY_PAGE_SIZE = 20;
const HISTORY_PAGE_LIMIT = 50;

export async function loadReminderOperations(executor, { page = 1, trigger = null } = {}) {
  const currentPage = Math.max(1, Math.min(HISTORY_PAGE_LIMIT, Math.trunc(Number(page) || 1)));
  const selected = HISTORY_TRIGGERS.includes(trigger) ? trigger : null;
  const offset = (currentPage - 1) * HISTORY_PAGE_SIZE;
  const request = executor.request();
  request.input('trigger', sql.VarChar(12), selected);
  request.input('offset', sql.Int, offset);
  request.input('take', sql.Int, HISTORY_PAGE_SIZE + 1);
  request.input('historyBound', sql.Int, offset + HISTORY_PAGE_SIZE + 1);
  const result = await request.query(REMINDER_OPERATIONS_SQL);
  const [entries = [], totals = []] = result.recordsets || [];
  const stats = totals[0] || {};
  const history = entries.slice(0, HISTORY_PAGE_SIZE).map((row) => ({
    id: `${row.TriggerCode}:${row.EntryId}`, trigger: row.TriggerCode, status: row.Status,
    taskCount: Number(row.TaskCount), recipientCount: Number(row.RecipientCount), categoryMask: Number(row.CategoryMask),
    failureCode: row.FailureCode, createdAt: date(row.CreatedAt), completedAt: date(row.CompletedAt)
  }));
  const operations = {
    page: currentPage, hasMore: currentPage < HISTORY_PAGE_LIMIT && entries.length > HISTORY_PAGE_SIZE, history,
    stats: {
      emailsToday: Number(stats.EmailsToday) || 0, tasksToday: Number(stats.TasksToday) || 0,
      pending: Number(stats.Pending) || 0, unsuccessful: Number(stats.Unsuccessful) || 0,
      ...schedulerObservations(stats)
    }
  };
  return operations;
}
