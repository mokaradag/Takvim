import assert from 'node:assert/strict';
import { registerServerOnlyShim } from './serverOnlyShim.mjs';

registerServerOnlyShim();
const { reminderCandidatePageSql, SELECTED_REMINDER_TASKS_SQL,
  startConsolidatedMessageSql, RELEASE_CONSOLIDATED_CLAIMS_SQL } =
  await import('../../src/server/reminders/consolidatedReminderQueries.js');
const UPCOMING_REMINDER_PAGE_SQL = reminderCandidatePageSql(false);
const OVERDUE_REMINDER_PAGE_SQL = reminderCandidatePageSql(true);

export const reminderOccurrenceKey = (taskId, sicil, slotKey) => `${taskId}:${sicil}:${slotKey}`;

export function deliveryFixture({
  upcoming = [], overdue = [], recipients = [], processed = new Set(), rejected = new Map(),
  prior = new Map(), taskAttempts = new Map(), legacy = new Map(), onClaim, onStart, onRelease, onCandidates, onFinalize, failFinalization = false
}) {
  const candidates = [...upcoming, ...overdue];
  const claims = [];
  const finalizations = [];
  const captured = [];
  const released = [];
  const acceptanceTimes = [];
  const legacyQueries = [];
  const ownership = new Map();
  const addressableIds = new Set(recipients.filter(({ email, username }) => email?.trim() && username).map(({ taskId }) => taskId));
  function attemptAt(id) {
    if (!addressableIds.has(id)) return '9999-12-31T00:00:00.000Z';
    const row = legacy.get(id);
    const legacyAttempt = ['SENT', 'FAILED'].includes(row?.LegacyStatus) || row?.LegacyFailureCode === 'MAIL_DELIVERY_UNCERTAIN'
      ? row.LegacyCreatedAt : null;
    return [taskAttempts.get(id), legacyAttempt, '1970-01-01T00:00:00.000Z'].filter(Boolean).sort().at(-1);
  }
  const candidateRow = ({ id: taskId, task: title, targetFinish, status, priority, projectCode, projectName }) => ({
    TaskId: taskId, ProjectId: 'a0000000-0000-4000-8000-000000099999', Title: title, TargetFinish: targetFinish, Status: status, Priority: priority,
    ProjectCode: projectCode, ProjectName: projectName, TaskVersion: '0x0000000000000001', ProjectVersion: '0x0000000000000001',
    LastTaskAttemptAt: attemptAt(taskId)
  });
  function candidatePage(late, params) {
    const attempt = ({ id }) => attemptAt(id);
    const compare = (a, b) => attempt(a).localeCompare(b.lastTaskAttemptAt || attempt(b))
      || (late ? b.targetFinish.localeCompare(a.targetFinish) : a.targetFinish.localeCompare(b.targetFinish))
      || a.id.localeCompare(b.id);
    const source = late ? overdue : upcoming;
    const end = new Date(params.businessDate);
    end.setUTCDate(end.getUTCDate() + params.horizonDays);
    const lastDate = end.toISOString().slice(0, 10);
    const phase = source.filter(({ targetFinish }) => late ? targetFinish < params.businessDate
      : targetFinish >= params.businessDate && targetFinish <= lastDate);
    const cursor = params.cursorId ? { id: params.cursorId, targetFinish: params.cursorDate,
      lastTaskAttemptAt: params.cursorAttempt.toISOString() } : null;
    return phase.sort(compare).filter((item) => !cursor || compare(item, cursor) > 0).slice(0, params.limit).map(candidateRow);
  }
  function matchingLegacy({ id, slotKey, legacySeries, slotStart, slotEnd }) {
    const row = legacy.get(id);
    if (!row?.LegacySlotKey) return row;
    if (!legacySeries) return row.LegacySlotKey === slotKey ? row : null;
    if (row.LegacyFailureCode === 'SLOT_CHANGED') return null;
    if (slotKey === `${legacySeries}|sdue` && row.LegacySlotKey === slotKey) return row;
    const createdAt = Date.parse(row.LegacyCreatedAt);
    return row.LegacySlotKey.startsWith(`${legacySeries}|s`)
      && createdAt >= Date.parse(`${slotStart}Z`) && createdAt < Date.parse(`${slotEnd}Z`) ? row : null;
  }
  function claimRows(params) {
    claims.push(params.sicil);
    onClaim?.(params);
    const rejection = rejected.get(params.sicil);
    const tasks = JSON.parse(params.tasks);
    const result = typeof rejection === 'function' ? rejection(tasks) : rejection ? { Reason: rejection } : null;
    if (result) return [result];
    const keys = tasks.map(({ id, slotKey }) => reminderOccurrenceKey(id, params.sicil, slotKey));
    const blocked = tasks.filter((task, index) => ownership.has(keys[index]) || matchingLegacy(task));
    if (params.trigger !== 'BULK' && blocked.length) {
      return [{ Reason: 'ALREADY_SENT', Blocked: blocked.map(({ id }) => ({ TaskId: id })) }];
    }
    const messageId = claims.length;
    if (params.trigger !== 'BULK') {
      for (const key of keys) ownership.set(key, { ...params, messageId });
    }
    return [{ MessageId: messageId }];
  }
  function recordedRows(occurrences) {
    return JSON.parse(occurrences).flatMap(({ id: taskId, sicil, slotKey, legacySeries, slotStart, slotEnd }) => {
      const previous = prior.get(`${taskId}:${sicil}`);
      const historic = matchingLegacy({ id: taskId, slotKey, legacySeries, slotStart, slotEnd });
      if (legacy.get(taskId)?.LegacySlotKey) legacyQueries.push({ slotKey, legacySeries, slotStart });
      const key = reminderOccurrenceKey(taskId, sicil, slotKey);
      const sent = processed.has(key) || ownership.has(key);
      if (!sent && !previous && !historic) return [];
      return [{ TaskId: taskId, Sicil: sicil, Recorded: sent ? 1 : null, LastAttemptAt: previous, ...historic }];
    });
  }
  function releaseRows(params) {
    released.push(params);
    onRelease?.(params);
    for (const [key, claim] of ownership) {
      if (claim.runId === params.runId && claim.sicil === params.sicil
        && (params.messageId == null || claim.messageId === params.messageId)) ownership.delete(key);
    }
    return [];
  }
  function resultRows(statement, params) {
    if (statement === UPCOMING_REMINDER_PAGE_SQL) return candidatePage(false, params);
    if (statement === OVERDUE_REMINDER_PAGE_SQL) return candidatePage(true, params);
    if (statement === SELECTED_REMINDER_TASKS_SQL) {
      const ids = JSON.parse(params.ids);
      return candidates.filter(({ id: taskId }) => ids.includes(taskId)).map(candidateRow);
    }
    if (params.occurrences) return recordedRows(params.occurrences);
    if (params.ids) {
      const ids = new Set(JSON.parse(params.ids));
      return recipients.filter(({ taskId }) => ids.has(taskId)).slice(0, params.limit).map(({ taskId, sicil, name, username, email }) => ({
        TaskId: taskId, Sicil: sicil, Name: name, Username: username, Email: email
      }));
    }
    if (statement === startConsolidatedMessageSql()) {
      return [onStart?.(params) || { MessageId: params.messageId }];
    }
    if (statement === RELEASE_CONSOLIDATED_CLAIMS_SQL) return releaseRows(params);
    if (params.tasks) return claimRows(params);
    if (failFinalization) throw new Error('test SQL finalization unavailable');
    assert.ok(params.messageId, 'Sahiplenilen ileti kapatılmalı');
    onFinalize?.(params);
    finalizations.push({ id: params.messageId, status: params.status });
    acceptanceTimes.push(params.acceptedAt);
    return [];
  }
  return {
    claims, finalizations, captured, released, acceptanceTimes, legacyQueries, ownership,
    pool: {
      request() {
        const params = {};
        return {
          input(name, type, value) { params[name] = value; },
          async query(statement) {
            if (statement === UPCOMING_REMINDER_PAGE_SQL || statement === OVERDUE_REMINDER_PAGE_SQL) {
              await onCandidates?.(statement === OVERDUE_REMINDER_PAGE_SQL, params);
            }
            const recordset = resultRows(statement, params);
            return { recordset, recordsets: [recordset, recordset[0]?.Blocked || []] };
          }
        };
      }
    },
    async send(message) {
      captured.push(message);
      return { ok: true };
    }
  };
}
