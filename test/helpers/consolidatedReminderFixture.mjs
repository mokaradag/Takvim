import assert from 'node:assert/strict';
import { registerServerOnlyShim } from './serverOnlyShim.mjs';

registerServerOnlyShim();
const { OVERDUE_REMINDER_PAGE_SQL, UPCOMING_REMINDER_PAGE_SQL, SELECTED_REMINDER_TASKS_SQL,
  startConsolidatedMessageSql, RELEASE_CONSOLIDATED_CLAIMS_SQL } =
  await import('../../src/server/reminders/consolidatedReminderQueries.js');

export function deliveryFixture({
  upcoming = [], overdue = [], recipients, processed = new Set(), rejected = new Map(),
  prior = new Map(), taskAttempts = new Map(), legacy = new Map(), onClaim, onStart, onRelease, onCandidates, onFinalize, failFinalization = false
}) {
  const candidates = [...upcoming, ...overdue];
  const claims = [];
  const finalizations = [];
  const captured = [];
  const released = [];
  const acceptanceTimes = [];
  const legacyQueries = [];
  const candidateRow = ({ id: taskId, task: title, targetFinish, status, priority, projectCode, projectName }) => ({
    TaskId: taskId, ProjectId: 'a0000000-0000-4000-8000-000000099999', Title: title, TargetFinish: targetFinish, Status: status, Priority: priority,
    ProjectCode: projectCode, ProjectName: projectName, TaskVersion: '0x0000000000000001', ProjectVersion: '0x0000000000000001',
    LastTaskAttemptAt: taskAttempts.get(taskId) || '1970-01-01T00:00:00.000Z'
  });
  function candidatePage(late, params) {
    const phase = [...(late ? overdue : upcoming)];
    if (taskAttempts.size) phase.sort((a, b) =>
      (taskAttempts.get(a.id) || '').localeCompare(taskAttempts.get(b.id) || '')
      || (late ? b.targetFinish.localeCompare(a.targetFinish) : a.targetFinish.localeCompare(b.targetFinish))
      || a.id.localeCompare(b.id));
    const offset = params.cursorId ? phase.findIndex(({ id: taskId }) => taskId === params.cursorId) + 1 : 0;
    return phase.slice(offset, offset + params.limit).map(candidateRow);
  }
  function resultRows(statement, params) {
    if (statement === UPCOMING_REMINDER_PAGE_SQL) return candidatePage(false, params);
    if (statement === OVERDUE_REMINDER_PAGE_SQL) return candidatePage(true, params);
    if (statement === SELECTED_REMINDER_TASKS_SQL) {
      const ids = JSON.parse(params.ids);
      return candidates.filter(({ id: taskId }) => ids.includes(taskId)).map(candidateRow);
    }
    if (params.occurrences) {
      return JSON.parse(params.occurrences).flatMap(({ id: taskId, sicil, slotKey, legacySeries, slotStart, slotEnd }) => {
        const previous = prior.get(`${taskId}:${sicil}`);
        const row = legacy.get(taskId);
        const createdAt = Date.parse(row?.LegacyCreatedAt);
        const historic = row && (!row.LegacySlotKey || (legacySeries
          ? row.LegacySlotKey.startsWith(`${legacySeries}|s`) && row.LegacyFailureCode !== 'SLOT_CHANGED'
            && createdAt >= Date.parse(`${slotStart}Z`) && createdAt < Date.parse(`${slotEnd}Z`)
          : row.LegacySlotKey === slotKey)) ? row : null;
        if (row?.LegacySlotKey) legacyQueries.push({ slotKey, legacySeries, slotStart });
        if (!processed.has(taskId) && !previous && !historic) return [];
        return [{ TaskId: taskId, Sicil: sicil, Recorded: processed.has(taskId) ? 1 : null, LastAttemptAt: previous, ...historic }];
      });
    }
    if (params.ids) {
      const ids = new Set(JSON.parse(params.ids));
      return recipients.filter(({ taskId }) => ids.has(taskId)).slice(0, params.limit).map(({ taskId, sicil, name, username, email }) => ({
        TaskId: taskId, Sicil: sicil, Name: name, Username: username, Email: email
      }));
    }
    if (statement === startConsolidatedMessageSql()) {
      return [onStart?.(params) || { MessageId: params.messageId }];
    }
    if (statement === RELEASE_CONSOLIDATED_CLAIMS_SQL) {
      released.push(params);
      onRelease?.(params);
      return [];
    }
    if (params.tasks) {
      claims.push(params.sicil);
      onClaim?.(params);
      const rejection = rejected.get(params.sicil);
      if (typeof rejection === 'function') return [rejection(JSON.parse(params.tasks)) || { MessageId: claims.length }];
      return [rejection ? { Reason: rejection } : { MessageId: claims.length }];
    }
    if (failFinalization) throw new Error('test SQL finalization unavailable');
    assert.ok(params.messageId, 'Sahiplenilen ileti kapatılmalı');
    onFinalize?.(params);
    finalizations.push({ id: params.messageId, status: params.status });
    acceptanceTimes.push(params.acceptedAt);
    return [];
  }
  return {
    claims, finalizations, captured, released, acceptanceTimes, legacyQueries,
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
