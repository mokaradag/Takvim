import 'server-only';
import { randomUUID } from 'node:crypto';
import { isValidEmailAddress } from '../../domain/reminders/emailAddress.js';
import {
  evaluateConsolidatedReminder, isClosedTaskStatus, OVERDUE_DELIVERY_HOUR, reminderBusinessClock, reminderCalendarTiming
} from '../../domain/reminders/reminderPolicy.js';
import { resolveReminderRecipients } from '../../domain/reminders/reminderRecipients.js';
import {
  MAX_CONSOLIDATED_EMAIL_TASKS, renderConsolidatedReminder
} from '../../domain/reminders/consolidatedReminderTemplate.js';
import { reminderRunOutcome, safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import { renderReminderPreview } from '../../domain/reminders/reminderPreview.js';
import { ServerPersistenceError } from '../errors.js';
import { sendMail, verifyMailConnection } from '../mail/mailService.js';
import { smtpConfigurationProblem } from '../mail/smtpConfig.js';
import { boundedExecutor, probeDeadline } from '../observability/boundedExecution.js';
import { outlookApplicationLink } from '../outlook/outlookConfig.js';
import { assertTaskReminderAccess } from './reminderAccess.js';
import { orderAndFingerprintRecipients, readRecipientProgress } from './reminderRecipientProgress.js';
import { ABANDONED_CLAIM_MINUTES, loadReminderSettings } from './reminderStore.js';
import {
  CONSOLIDATED_RUN_LIMITS, REMINDER_CANDIDATE_PAGE_SIZE, claimConsolidatedMessage, finishConsolidatedMessage, loadConsolidatedCandidates,
  loadConsolidatedRecipientRows, loadRecordedOccurrences, loadReminderTestRecipient, loadSelectedReminderTasks,
  releaseConsolidatedClaims, reserveReminderTest, startConsolidatedMessage
} from './consolidatedReminderStore.js';

function add(counts, reason, n = 1) {
  counts[reason] = (counts[reason] || 0) + n;
}

const slotRef = (id, sicil) => `${id}:${sicil}`;
const MAX_LEGACY_RECOVERIES = 20;
const emptyPlan = () => ({
  groups: [], legacy: [], summary: {
    evaluated: 0, eligibleTasks: 0, deliverableTasks: 0, recipients: 0, expectedEmails: 0, associations: 0,
    alreadyProcessed: 0, missingRecipients: 0, deferred: 0, legacyDeferred: 0, legacyDeferredUnknown: 0,
    categories: {}, skippedReasons: {}
  }
});

function recipientIssue(row) {
  if (!row.username) return 'NO_USERNAME';
  if (!row.email) return 'NO_EMAIL';
  if (!isValidEmailAddress(String(row.email).trim())) return 'INVALID_EMAIL';
  if (row.sharedAddress) return 'SHARED_MAILBOX';
  return null;
}

function sharedMailboxes(rows) {
  const owners = new Map();
  const shared = new Set();
  for (const row of rows) {
    if (recipientIssue(row)) continue;
    const address = row.email.trim().toLowerCase();
    if (owners.has(address) && owners.get(address) !== row.sicil) shared.add(address);
    else owners.set(address, row.sicil);
  }
  return shared;
}

function groupRecipientTasks(tasks, rows, recorded, summary, now) {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const previousBySlot = new Map(recorded.map((row) => [slotRef(row.id, row.sicil), row]));
  const legacyById = new Map(recorded.filter((row) => row.legacyStatus).map((row) => [row.id, row]));
  const groups = new Map();
  const eligible = new Set();
  const legacyRecipients = new Map();
  const assigned = new Set();
  const shared = sharedMailboxes(rows);
  for (const row of rows) {
    const task = taskById.get(row.taskId);
    if (!task) continue;
    assigned.add(task.id);
    const previous = previousBySlot.get(slotRef(task.id, row.sicil));
    const legacy = legacyById.get(task.id);
    if (previous?.recorded || legacy) {
      if (legacy && legacyCanResume(legacy, now)) {
        if (!legacyRecipients.has(task.id)) legacyRecipients.set(task.id, []);
        legacyRecipients.get(task.id).push(row);
      } else summary.alreadyProcessed += 1;
      continue;
    }
    const email = String(row.email || '').trim();
    const reason = recipientIssue(row) || (shared.has(email.toLowerCase()) ? 'SHARED_MAILBOX' : null);
    if (reason) {
      add(summary.skippedReasons, reason);
      summary.missingRecipients += 1;
      continue;
    }
    if (!groups.has(row.sicil)) groups.set(row.sicil, { sicil: row.sicil, email, name: row.name, tasks: [] });
    groups.get(row.sicil).tasks.push({ ...task, lastAttemptAt: previous?.lastAttemptAt || '' });
    eligible.add(task.id);
    summary.associations += 1;
  }
  summary.deliverableTasks = eligible.size;
  return { groups, assigned, legacyById, legacyRecipients };
}

function legacyCanResume(row, now) {
  if (row.legacyStatus !== 'PENDING') return false;
  if (row.legacyFailureCode === 'RECIPIENTS_PENDING') return true;
  const active = !row.legacyCompletedAt || ['ABANDONED', 'DELIVERY_IN_PROGRESS'].includes(row.legacyFailureCode);
  return active && Date.parse(row.legacyCompletedAt || row.legacyCreatedAt) < now.getTime() - ABANDONED_CLAIM_MINUTES * 60000;
}

function remainingLegacyRecipients(legacy, rows) {
  const progress = readRecipientProgress(legacy.legacyRecipientDigest);
  if (!progress) return null;
  const { recipients } = resolveReminderRecipients(rows);
  if (progress.states.every((state) => state === '0')) return recipients.length;
  if (progress.states.length !== recipients.length || progress.fingerprint !== orderAndFingerprintRecipients(recipients)) return null;
  return progress.states.filter((state) => state === '0').length;
}

function deferLegacy(tasks, summary, field = 'deferred') {
  for (const task of tasks) {
    if (task.associations == null) summary.legacyDeferredUnknown += 1;
    else summary[field] += task.associations;
  }
}

function legacyMessageAllowance(groupCount) {
  return Math.max(1, CONSOLIDATED_RUN_LIMITS.messages - groupCount);
}

function availableGroupMessages(plan) {
  const allowance = legacyMessageAllowance(plan.groups.length);
  const legacyAttempts = plan.legacy.reduce((total, task) => total + (task.associations ?? 1), 0);
  return CONSOLIDATED_RUN_LIMITS.messages - Math.min(allowance, legacyAttempts);
}

function plannedEmailCount(plan, groups) {
  for (const group of groups.values()) {
    group.tasks.sort((a, b) => a.lastAttemptAt.localeCompare(b.lastAttemptAt));
  }
  plan.groups = [...groups.values()].sort((a, b) =>
    a.tasks[0].lastAttemptAt.localeCompare(b.tasks[0].lastAttemptAt) || a.sicil - b.sicil);
  plan.summary.recipients = groups.size;
  plan.summary.deferred += plan.summary.legacyDeferred;
  const messageLimit = availableGroupMessages(plan);
  plan.summary.expectedEmails = Math.min(messageLimit, groups.size);
  for (const [i, group] of plan.groups.entries()) {
    plan.summary.deferred += i >= messageLimit
      ? group.tasks.length : Math.max(0, group.tasks.length - MAX_CONSOLIDATED_EMAIL_TASKS);
  }
  return plan;
}

/** Simülasyon ve gönderim aynı görevleri, Sicilleri ve kayıtlı aralıkları değerlendirir. */
export function planRecipientReminders(tasks, rows, recorded, { automatic = true, now = new Date() } = {}) {
  const plan = emptyPlan();
  const { summary } = plan;
  const { groups, assigned, legacyById, legacyRecipients } = groupRecipientTasks(tasks, rows, automatic ? recorded : [], summary, now);
  for (const task of tasks) {
    if (!assigned.has(task.id)) add(summary.skippedReasons, 'NO_ASSIGNEES');
    add(summary.categories, task.category);
    if (legacyRecipients.has(task.id)) {
      const legacy = legacyById.get(task.id);
      plan.legacy.push({ ...task, recoverySlotKey: legacy.legacySlotKey, associations: remainingLegacyRecipients(legacy, legacyRecipients.get(task.id)) });
    }
  }
  summary.eligibleTasks = tasks.length;
  if (summary.alreadyProcessed) add(summary.skippedReasons, 'ALREADY_SENT', summary.alreadyProcessed);
  return plannedEmailCount(plan, groups);
}

function legacyOverlap(result, settings, now, clock) {
  if (result.category === 'OVERDUE') return {};
  const elapsed = result.dueDay ? clock.minuteOfDay
    : settings.windowMinutes - result.remainingMinutes - result.slotIndex * settings.frequencyMinutes;
  const start = Math.floor(now.getTime() / 60000) * 60000 - elapsed * 60000;
  const remaining = result.dueDay ? 1440 - elapsed : Math.min(settings.frequencyMinutes - elapsed, result.remainingMinutes);
  const end = Math.floor(now.getTime() / 60000) * 60000 + remaining * 60000;
  return { legacySeries: result.slotKey.slice(0, result.slotKey.lastIndexOf('|s')),
    slotStart: new Date(start).toISOString().slice(0, -1), slotEnd: new Date(end).toISOString().slice(0, -1) };
}

function evaluateCandidates(candidates, settings, now, clock, automatic) {
  const skipped = {};
  const tasks = [];
  for (const candidate of candidates) {
    const result = automatic ? evaluateConsolidatedReminder(candidate, settings, now, clock)
      : { ...reminderCalendarTiming(candidate.targetFinish, clock.today),
        eligible: !isClosedTaskStatus(candidate.status), reason: 'TASK_CLOSED' };
    if (result.eligible) tasks.push({
      ...candidate, category: result.category, slotKey: result.slotKey || null,
      ...(automatic ? legacyOverlap(result, settings, now, clock) : {})
    });
    else add(skipped, result.reason);
  }
  return { tasks, skipped };
}

function mergeCounts(target, counts) {
  for (const [code, count] of Object.entries(counts)) add(target, code, count);
}

async function planCandidatePage(executor, candidates, settings, now, clock, automatic) {
  const { tasks, skipped } = evaluateCandidates(candidates, settings, now, clock, automatic);
  const recipients = await loadConsolidatedRecipientRows(executor, tasks.map(({ id }) => id));
  if (recipients.length > CONSOLIDATED_RUN_LIMITS.associations) return { error: 'REMINDER_RUN_LIMIT' };
  const slots = new Map(tasks.map(({ id, slotKey, legacySeries, slotStart, slotEnd }) => [id, { id, slotKey, legacySeries, slotStart, slotEnd }]));
  const recorded = automatic ? await loadRecordedOccurrences(executor, recipients.map(({ taskId, sicil }) => ({
    ...slots.get(taskId), sicil
  }))) : [];
  const plan = planRecipientReminders(tasks, recipients, recorded, { automatic, now });
  plan.summary.evaluated = candidates.length;
  mergeCounts(plan.summary.skippedReasons, skipped);
  return plan;
}

function mergePage(plan, groups, page) {
  const { summary } = plan;
  const report = page.summary;
  for (const name of ['evaluated', 'eligibleTasks', 'deliverableTasks', 'associations', 'alreadyProcessed', 'missingRecipients']) {
    summary[name] += report[name];
  }
  mergeCounts(summary.categories, report.categories);
  mergeCounts(summary.skippedReasons, report.skippedReasons);
  plan.renderFailures = (plan.renderFailures || 0) + (page.renderFailures || 0);
  const available = MAX_LEGACY_RECOVERIES - plan.legacy.length;
  plan.legacy.push(...page.legacy.slice(0, available));
  deferLegacy(page.legacy.slice(available), summary, 'legacyDeferred');
  for (const incoming of page.groups) {
    const group = groups.get(incoming.sicil);
    if (!group) {
      groups.set(incoming.sicil, incoming);
      continue;
    }
    const existing = new Set(group.tasks.map(({ id }) => id));
    group.tasks.push(...incoming.tasks.filter(({ id }) => !existing.has(id)));
  }
}

function pageCapacity(summary, policyCount) {
  const { tasks, associations } = CONSOLIDATED_RUN_LIMITS;
  return {
    tasks: Math.min(tasks - summary.deliverableTasks, Math.floor(tasks / policyCount)),
    associations: Math.min(associations - summary.associations, Math.floor(associations / policyCount))
  };
}

async function boundedCandidatePage(executor, candidates, { settings, now, clock, capacity }) {
  for (let count = candidates.length; count > 0; count = Math.floor(count / 2)) {
    const page = await planCandidatePage(executor, candidates.slice(0, count), settings, now, clock, true);
    if (!page.error) excludeUnrenderableGroups(page, settings, clock.today);
    if (!page.error && page.summary.deliverableTasks <= capacity.tasks && page.summary.associations <= capacity.associations) {
      return { page, count };
    }
  }
  return null;
}

async function advanceCandidatePhase(executor, plan, groups, phase, context) {
  const { settings, now, capacity } = context;
  const candidates = await loadConsolidatedCandidates(executor, settings, now, phase.overdue, phase.cursor);
  if (!candidates.length) return 'complete';
  const result = await boundedCandidatePage(executor, candidates, context);
  if (!result) return 'REMINDER_RUN_LIMIT';
  mergePage(plan, groups, result.page);
  phase.cursor = candidates[result.count - 1];
  return result.count === candidates.length && candidates.length < REMINDER_CANDIDATE_PAGE_SIZE ? 'complete' : null;
}

async function scanCandidatePage(pool, plan, groups, phase, context, initialPhaseMs) {
  // İlk sayfaya pay ayırmak, yavaş bir ilkenin diğerini her turda engellemesini önler.
  const firstPage = !phase.cursor && initialPhaseMs ? probeDeadline(initialPhaseMs) : null;
  const { scanSignal } = context;
  const signal = firstPage ? AbortSignal.any([scanSignal, firstPage.signal]) : scanSignal;
  try {
    return await advanceCandidatePhase(boundedExecutor(pool, signal), plan, groups, phase, context);
  } catch (error) {
    if (signal.aborted) return 'REMINDER_SCAN_TIMEOUT';
    console.error('[reminders] aday taraması kesildi', { code: error?.code || error?.number || null });
    return 'DATABASE_QUERY_FAILED';
  } finally {
    firstPage?.close();
  }
}

async function scanCandidatePhases(pool, plan, groups, context) {
  const { settings, clock, scanSignal, scanMs } = context;
  const phases = [];
  if (settings.automaticEnabled) phases.push({ overdue: false });
  if (settings.overdueEnabled) {
    if (clock.hour >= OVERDUE_DELIVERY_HOUR) phases.push({ overdue: true });
    else plan.summary.overdueWaiting = true;
  }
  const initialPhaseMs = phases.length > 1 ? Math.floor(scanMs / phases.length) : 0;
  while (phases.length && !scanSignal.aborted) {
    const phase = phases.shift();
    const capacity = pageCapacity(plan.summary, phases.length + 1);
    const result = await scanCandidatePage(pool, plan, groups, phase, { ...context, capacity }, initialPhaseMs);
    if (!result) phases.push(phase);
    else if (result === 'REMINDER_RUN_LIMIT') plan.incomplete ||= result;
    else if (result !== 'complete') plan.incomplete = result;
  }
  if (scanSignal.aborted && plan.incomplete !== 'DATABASE_QUERY_FAILED') plan.incomplete = 'REMINDER_SCAN_TIMEOUT';
}

async function loadAutomaticPlan(pool, settings, now, signal, scanMs) {
  const plan = emptyPlan();
  const groups = new Map();
  const clock = reminderBusinessClock(now);
  const scan = probeDeadline(scanMs);
  try {
    await scanCandidatePhases(pool, plan, groups, { settings, now, clock, scanSignal: AbortSignal.any([signal, scan.signal]), scanMs });
  } finally {
    scan.close();
  }
  return plannedEmailCount(plan, groups);
}

async function loadSelectedPlan(executor, settings, now, selectedIds) {
  const candidates = await loadSelectedReminderTasks(executor, selectedIds);
  if (candidates.length !== selectedIds.length) return { error: 'TASK_CHANGED' };
  return planCandidatePage(executor, candidates, settings, now, reminderBusinessClock(now), false);
}

function unavailableSchema() {
  return new ServerPersistenceError('MUTATION_FAILED', 'Birleştirilmiş gönderim için 0021 veritabanı yükseltmesini uygulayın.', { status: 503 });
}

export async function simulateReminderRun(pool, settings, now = new Date()) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const plan = await loadAutomaticPlan(pool, settings, now, new AbortController().signal, 10000);
  const { today } = reminderBusinessClock(now);
  const link = outlookApplicationLink();
  const limit = availableGroupMessages(plan);
  plan.summary.deferred = plan.summary.legacyDeferred;
  plan.summary.legacyDeferredUnknown += plan.legacy.filter(({ associations }) => associations == null).length;
  plan.summary.expectedEmails = 0;
  for (const group of plan.groups) {
    if (plan.summary.expectedEmails >= limit) {
      plan.summary.deferred += group.tasks.length;
      continue;
    }
    const tasks = group.tasks.slice(0, MAX_CONSOLIDATED_EMAIL_TASKS);
    const rendered = renderGroup(group, tasks, settings, today, link, true);
    plan.summary.deferred += group.tasks.length - tasks.length + rendered.deferred;
    if (!rendered.message.ok) {
      add(plan.summary.skippedReasons, rendered.message.code);
    } else plan.summary.expectedEmails += 1;
  }
  return { ...plan.summary, ok: !plan.incomplete, reason: plan.incomplete || null, scanIncomplete: Boolean(plan.incomplete),
    settingsVersion: settings.rowVersion ?? null, legacyResumable: plan.legacy.length };
}

const SMTP_CONFIGURATION_FAILURES = new Set([
  'SMTP_AUTH_FAILED', 'SMTP_AUTH_UNSUPPORTED', 'SMTP_INSECURE_AUTH', 'SMTP_NOT_CONFIGURED', 'SMTP_CONFIG_INVALID', 'SMTP_TLS_FAILED'
]);

async function transmitMessage(email, message, send, signal) {
  try { return await send({ ...message, to: [email], signal }); }
  catch { return { ok: false, deliveryMayHaveEscaped: true }; }
}

async function finalizeConsolidatedDelivery(pool, id, status, reason, acceptedAt = null) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const finish = probeDeadline(5000);
    try {
      await finishConsolidatedMessage(boundedExecutor(pool, finish.signal), id, status, reason, acceptedAt);
      return { status, reason };
    } catch (error) {
      if (attempt === 1) console.error('[reminders] ileti denetimi tamamlanamadı', { code: error?.code || error?.number || null });
    } finally {
      finish.close();
    }
  }
  return { status, reason, auditFailed: true };
}

async function abandonUnsentClaim(pool, claim) {
  const cleanup = probeDeadline(5000);
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await releaseConsolidatedClaims(boundedExecutor(pool, cleanup.signal), claim);
        return true;
      } catch (error) {
        if (attempt === 1 || cleanup.signal.aborted) {
          console.error('[reminders] gönderilmemiş sahiplik bırakılamadı', { code: error?.code || error?.number || null });
          return false;
        }
      }
    }
  } finally {
    cleanup.close();
  }
}

function retryableSmtpReason(delivery, reason, signal, trigger) {
  if (delivery.ok || delivery.deliveryMayHaveEscaped !== false) return null;
  if (signal.aborted || reason === 'REMINDER_RUN_TIMEOUT') return 'REMINDER_RUN_TIMEOUT';
  if (delivery.recipientTimeout) return trigger === 'BULK' ? null : 'SMTP_TEMPORARY_REJECTION';
  const connectionInterrupted = delivery.temporaryRejection !== false && ['SMTP_CONNECTION_FAILED', 'SMTP_TIMEOUT'].includes(reason);
  if (connectionInterrupted || SMTP_CONFIGURATION_FAILURES.has(reason)) return reason;
  return trigger !== 'BULK' && delivery.temporaryRejection === true ? 'SMTP_TEMPORARY_REJECTION' : null;
}

async function sendClaimedMessage(pool, id, email, message, send, signal, claim = null) {
  const delivery = signal.aborted
    ? { ok: false, code: 'REMINDER_RUN_TIMEOUT', deliveryMayHaveEscaped: false }
    : await transmitMessage(email, message, send, signal);
  const reason = safeReminderFailureCode(delivery.code);
  const retry = claim && retryableSmtpReason(delivery, reason, signal, claim.trigger);
  if (retry) {
    const released = await abandonUnsentClaim(pool, { ...claim, messageId: id, attempted: retry === 'SMTP_TEMPORARY_REJECTION' });
    if (!released) return { status: 'FAILED', stop: true, reason: 'REMINDER_CLAIM_RELEASE_FAILED' };
    return { deferred: true, stop: retry !== 'SMTP_TEMPORARY_REJECTION', reason: retry };
  }
  if (delivery.ok) return finalizeConsolidatedDelivery(pool, id, 'SENT', null, delivery.acceptedAt);
  return delivery.deliveryMayHaveEscaped
    ? finalizeConsolidatedDelivery(pool, id, 'UNCERTAIN', 'MAIL_DELIVERY_UNCERTAIN')
    : finalizeConsolidatedDelivery(pool, id, 'FAILED', reason);
}

async function assertSelectedAccess(executor, actor, ids) {
  if (!actor || !ids) return;
  for (const id of ids) await assertTaskReminderAccess(executor, actor, id, { currentRole: true });
}

function currentGroupTasks(group, settings, now, clock, automatic) {
  if (!automatic) return group.tasks;
  return group.tasks.filter((task) => {
    const result = evaluateConsolidatedReminder(task, settings, now, clock);
    return result.eligible && result.slotKey === task.slotKey;
  });
}

function renderGroup(group, tasks, settings, today, link, automatic) {
  const template = { subject: settings.consolidatedSubject, body: settings.consolidatedBody };
  const taskCount = tasks.length;
  for (;;) {
    const message = renderConsolidatedReminder(template, { tasks, recipientName: group.name, today, link });
    if (message.ok || tasks.length < 2 || !automatic) {
      return { message, tasks, deferred: taskCount - tasks.length };
    }
    tasks = tasks.slice(0, Math.ceil(tasks.length / 2));
  }
}

function excludeUnrenderableGroups(page, settings, today) {
  const tasks = new Set();
  const link = outlookApplicationLink();
  const unrenderable = new Set();
  for (const group of page.groups) {
    // İlk eşleşme tek başına hazırlanamıyorsa gönderimde aynı grubu durdurur.
    const retained = group.tasks.findIndex((task) => renderGroup(group, [task], settings, today, link, true).message.ok);
    const skipped = retained < 0 ? group.tasks.length : retained;
    if (skipped) {
      page.summary.associations -= skipped;
      add(page.summary.skippedReasons, 'REMINDER_RENDER_TOO_LARGE', skipped);
      group.tasks = group.tasks.slice(skipped);
    }
    if (!group.tasks.length) unrenderable.add(group.sicil);
    for (const task of group.tasks) tasks.add(task.id);
  }
  if (unrenderable.size) page.groups = page.groups.filter((group) => !unrenderable.has(group.sicil));
  page.renderFailures = unrenderable.size;
  page.summary.deliverableTasks = tasks.size;
}

async function claimForDelivery(context, values) {
  const { executor, pool } = context;
  try {
    const claim = await claimConsolidatedMessage(executor, values);
    if (!claim.id) return claim;
    const started = await startConsolidatedMessage(executor, claim.id, values);
    if (started.id || await abandonUnsentClaim(pool, { ...values, messageId: claim.id })) return started;
  } catch (error) {
    if (await abandonUnsentClaim(pool, values)) throw error;
  }
  return { reason: 'REMINDER_CLAIM_RELEASE_FAILED' };
}

async function deliverGroupTasks(group, tasks, context, report, pending) {
  const { pool, settings, clock, clockNow, automatic, trigger, actorSicil, link, send, signal } = context;
  while (tasks.length) {
    const rendered = renderGroup(group, tasks, settings, clock.today, link, automatic);
    tasks = rendered.tasks;
    report.deferred += rendered.deferred;
    pending.count = tasks.length;
    if (!rendered.message.ok) return { status: 'FAILED', reason: rendered.message.code, tasks };
    const values = {
      runId: report.runId, trigger, actorSicil, sicil: group.sicil, email: group.email,
      settingsVersion: settings.rowVersion, tasks, categoryMask: rendered.message.categoryMask
    };
    const claim = await claimForDelivery(context, values);
    if (claim.id) {
      const now = clockNow();
      const current = currentGroupTasks({ tasks }, settings, now, reminderBusinessClock(now), automatic);
      if (current.length !== tasks.length) {
        if (!await abandonUnsentClaim(pool, { ...values, messageId: claim.id })) {
          return { status: 'FAILED', stop: true, reason: 'REMINDER_CLAIM_RELEASE_FAILED', tasks };
        }
        recordGroupSkip(report, 'SLOT_CHANGED', tasks.length - current.length);
        tasks = current;
        pending.count = tasks.length;
        continue;
      }
      if (!signal.aborted) report.smtpAttempts += 1;
      const outcome = await sendClaimedMessage(pool, claim.id, group.email, rendered.message, send, signal, values);
      return { ...outcome, tasks };
    }
    if (claim.reason === 'REMINDER_CLAIM_RELEASE_FAILED') {
      return { status: 'FAILED', stop: true, reason: claim.reason, tasks };
    }
    if (claim.reason === 'REMINDER_RUN_TIMEOUT' || claim.reason === 'SETTINGS_CHANGED') {
      return { deferred: true, stop: true, reason: claim.reason, tasks };
    }
    if (claim.retryAfterSeconds > 0) report.retryUntil = Math.max(report.retryUntil || 0, Date.now() + claim.retryAfterSeconds * 1000);
    if (!claim.blocked?.length) return { skipped: claim.reason || 'UNEXPECTED_ERROR', tasks };
    const blocked = new Set(claim.blocked);
    tasks = tasks.filter(({ id }) => !blocked.has(id));
    recordGroupSkip(report, claim.reason, pending.count - tasks.length);
    pending.count = tasks.length;
  }
  return null;
}

async function deliverGroup(group, context, report, pending) {
  const { settings, clockNow, automatic } = context;
  const now = clockNow();
  const clock = reminderBusinessClock(now);
  const current = currentGroupTasks(group, settings, now, clock, automatic);
  const changes = group.tasks.length - current.length;
  if (changes) recordGroupSkip(report, 'SLOT_CHANGED', changes);
  const tasks = current.slice(0, MAX_CONSOLIDATED_EMAIL_TASKS);
  report.deferred += current.length - tasks.length;
  pending.count = tasks.length;
  if (!tasks.length) return null;
  return deliverGroupTasks(group, tasks, { ...context, clock }, report, pending);
}

function recordGroupSkip(report, reason, count) {
  add(report.skippedReasons, reason, count);
  add(report.claimSkippedReasons, reason, count);
  report.skipped += count;
}

function recordGroupOutcome(report, uniqueTasks, outcome) {
  if (!outcome) return;
  const { tasks, status, reason, skipped, deferred, stop, auditFailed } = outcome;
  if (auditFailed) report.auditFailures += 1;
  if (stop) report.stopReason = reason;
  if (deferred) {
    report.deferred += tasks.length;
    if (!stop) report.retryReason = reason;
    return;
  }
  if (skipped) {
    recordGroupSkip(report, skipped, tasks.length);
    return;
  }
  report.results.push({ status, reason, taskCount: tasks.length });
  if (status !== 'SENT') {
    report.failed += 1;
    return;
  }
  report.emailsSent += 1;
  for (const task of tasks) uniqueTasks.add(task.id);
  report.tasksSent = uniqueTasks.size;
}

function countUnattempted(groups, start) {
  return groups.slice(start).reduce((sum, { tasks }) => sum + tasks.length, 0);
}

async function deliverGroups(groups, context, report, messageLimit) {
  const uniqueTasks = new Set(report.results.filter(({ acceptedThisRun }) => acceptedThisRun > 0).map(({ taskId }) => taskId));
  let index = 0;
  for (; index < groups.length && report.smtpAttempts < messageLimit && !context.signal.aborted; index += 1) {
    const pending = { count: groups[index].tasks.length };
    try {
      const outcome = await deliverGroup(groups[index], context, report, pending);
      recordGroupOutcome(report, uniqueTasks, outcome);
      if (report.stopReason) {
        index += 1;
        break;
      }
    } catch (error) {
      report.deferred += pending.count + countUnattempted(groups, index + 1);
      throw error;
    }
  }
  report.deferred += countUnattempted(groups, index);
}

async function recoverLegacyProgress(tasks, context, report, allowance) {
  const { recoverLegacy, pool, executor, signal, clockNow } = context;
  if (!recoverLegacy || !tasks.length) return;
  if (signal.aborted || report.stopReason) {
    deferLegacy(tasks, report);
    return;
  }
  const budget = { remaining: allowance };
  let recovered;
  try {
    recovered = await recoverLegacy(executor, tasks, { pool, clockNow, signal, budget });
  } catch (error) {
    deferLegacy(tasks, report);
    throw error;
  }
  report.smtpAttempts += allowance - budget.remaining;
  recordLegacyRecovery(report, recovered);
}

function recordLegacyRecovery(report, {
  results = [], failed = 0, deferred = 0, legacyDeferredUnknown = 0, skipped = 0, partial = 0, auditFailures = 0, reason
}) {
  for (const result of results) {
    const accepted = result.acceptedThisRun || 0;
    report.emailsSent += accepted;
    if (accepted) report.tasksSent += 1;
    if (result.status === 'SKIPPED') add(report.legacySkippedReasons, result.reason);
    report.results.push(result);
  }
  report.failed += failed;
  report.auditFailures += auditFailures;
  report.deferred += deferred;
  report.legacyDeferredUnknown += legacyDeferredUnknown;
  report.legacySkipped = skipped;
  report.legacyPartial = partial;
  if (['SETTINGS_CHANGED', 'DATABASE_QUERY_FAILED', 'REMINDER_RUN_TIMEOUT', 'SMTP_NOT_CONFIGURED'].includes(reason)) {
    report.stopReason = reason;
  }
}

function finishRun(report, reason = report.stopReason) {
  reason ||= report.auditFailures ? 'REMINDER_AUDIT_FAILED' : null;
  const { stopReason: _stopReason, retryReason: _retryReason, smtpAttempts: _smtpAttempts, legacyPartial = 0, retryUntil, ...summary } = report;
  const incomplete = [
    report.failed, report.missingRecipients, report.skippedReasons.NO_ASSIGNEES, report.skippedReasons.TASK_CLOSED,
    report.deferred, report.legacyDeferredUnknown, report.legacySkipped, report.skippedReasons.REMINDER_RENDER_TOO_LARGE,
    Object.keys(report.claimSkippedReasons).length, reason
  ].some(Boolean);
  const failureCodes = { ...report.failureCodes };
  if (report.auditFailures) failureCodes.REMINDER_AUDIT_FAILED = report.auditFailures;
  return reminderRunOutcome({
    ...summary, sent: report.tasksSent, partial: legacyPartial || (report.emailsSent && incomplete ? 1 : 0),
    ...(retryUntil ? { retryAfterSeconds: Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000)) } : {}),
    failureCodes,
    ...(reason ? { ok: false, reason } : {})
  });
}

function manualSkipReason(report) {
  return ['MANUAL_REMINDER_RATE_LIMITED', 'TASK_CHANGED', 'TASK_ACCESS_CHANGED', 'RECIPIENT_CHANGED', 'ALREADY_SENT']
    .find((reason) => report.claimSkippedReasons[reason]) || (report.skippedReasons.TASK_CLOSED ? 'TASK_CLOSED' : 'NO_RECIPIENTS');
}

function finishDeliveryPlan(report, plan, { automatic, signal }) {
  if (report.stopReason === 'REMINDER_CLAIM_RELEASE_FAILED') return finishRun(report);
  if (signal.aborted) return finishRun(report, 'REMINDER_RUN_TIMEOUT');
  if (report.stopReason) return finishRun(report);
  if (!automatic && !report.tasksSent && !report.failed) return finishRun(report, manualSkipReason(report));
  const reason = plan.incomplete || report.retryReason;
  if (reason) return finishRun(report, reason);
  if (plan.renderFailures) return finishRun(report, 'REMINDER_RENDER_TOO_LARGE');
  if ([report.emailsSent, report.smtpAttempts, report.failed].some(Boolean)) return finishRun(report);
  if (report.missingRecipients || report.skippedReasons.NO_ASSIGNEES) return finishRun(report, 'NO_RECIPIENTS');
  return finishRun(report, report.skippedReasons.REMINDER_RENDER_TOO_LARGE ? 'REMINDER_RENDER_TOO_LARGE' : null);
}

async function sendPlannedReminders(pool, settings, plan, context) {
  const { report, signal, verify } = context;
  const { groups } = plan;
  report.deferred = plan.summary.legacyDeferred;
  if (verify && (groups.length || plan.legacy.length)) {
    const connection = await verify({ signal });
    if (!connection.ok) {
      report.deferred += countUnattempted(groups, 0);
      deferLegacy(plan.legacy, report);
      return finishRun(report, signal.aborted ? 'REMINDER_RUN_TIMEOUT' : connection.code);
    }
  }
  // Bekleyen eski alıcıya, yeni gruplar ortak süreyi doldurmadan önce sıra verilir.
  const allowance = legacyMessageAllowance(groups.length);
  try {
    await recoverLegacyProgress(plan.legacy, { ...context, pool }, report, allowance);
  } catch (error) {
    report.deferred += countUnattempted(groups, 0);
    throw error;
  }
  if (report.stopReason) report.deferred += countUnattempted(groups, 0);
  else await deliverGroups(groups, { ...context, pool, settings, link: outlookApplicationLink() }, report, CONSOLIDATED_RUN_LIMITS.messages);
  return finishDeliveryPlan(report, plan, context);
}

async function executeReminderPlan(pool, settings, context) {
  const { executor, signal, report, now, selectedIds, automatic, trigger, actor } = context;
  await assertSelectedAccess(executor, actor, selectedIds);
  const plan = automatic ? await loadAutomaticPlan(pool, settings, now, signal, 25000)
    : await loadSelectedPlan(executor, settings, now, selectedIds);
  if (plan.error) return finishRun(report, plan.error);
  Object.assign(report, plan.summary, {
    trigger,
    skipped: Object.values(plan.summary.skippedReasons).reduce((a, b) => a + b, 0),
    scanIncomplete: Boolean(plan.incomplete)
  });
  if (plan.renderFailures) {
    report.failed += plan.renderFailures;
    report.failureCodes = { REMINDER_RENDER_TOO_LARGE: plan.renderFailures };
  }
  if (!automatic && plan.groups.length > CONSOLIDATED_RUN_LIMITS.messages) {
    report.deferred = report.associations;
    return finishRun(report, 'BULK_RECIPIENT_LIMIT');
  }
  return sendPlannedReminders(pool, settings, plan, context);
}

const currentReminderTime = () => new Date();

function deliveryOptions(options) {
  const {
    now = currentReminderTime(), clockNow = currentReminderTime, actor = null, actorSicil = actor?.sicil || null,
    trigger = 'SCHEDULER', selectedIds = null, send = sendMail,
    verify = send === sendMail ? verifyMailConnection : null, recoverLegacy = null
  } = options;
  const delivery = { now, clockNow, actor, actorSicil, trigger, selectedIds, automatic: selectedIds == null, send, verify, recoverLegacy };
  return delivery;
}

function createRunReport(settings, automatic) {
  const enabled = !automatic || settings.automaticEnabled || settings.overdueEnabled;
  const report = {
    runId: randomUUID(), enabled, evaluated: 0, skipped: 0, failed: 0, tasksSent: 0, emailsSent: 0, smtpAttempts: 0, auditFailures: 0, results: [],
    skippedReasons: {}, claimSkippedReasons: {}, legacySkippedReasons: {}, legacyDeferredUnknown: 0
  };
  return report;
}

function failedReminderRun(report, signal, error) {
  if (error instanceof ServerPersistenceError) throw error;
  if (signal.aborted) return finishRun(report, 'REMINDER_RUN_TIMEOUT');
  console.error('[reminders] birleştirilmiş gönderim kesildi', { code: error?.code || error?.number || null });
  return finishRun(report, 'DATABASE_QUERY_FAILED');
}

async function runConfiguredReminderPlan(pool, settings, context) {
  const { report, send, signal } = context;
  try {
    if (!report.enabled) return finishRun(report);
    const smtpProblem = send === sendMail ? smtpConfigurationProblem() : null;
    if (smtpProblem) return finishRun(report, smtpProblem);
    return await executeReminderPlan(pool, settings, context);
  } catch (error) {
    return failedReminderRun(report, signal, error);
  }
}

export async function deliverConsolidatedReminders(pool, settings, options = {}) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const execution = probeDeadline(CONSOLIDATED_RUN_LIMITS.runMs);
  try {
    const signal = options.signal ? AbortSignal.any([execution.signal, options.signal]) : execution.signal;
    const delivery = deliveryOptions(options);
    const report = createRunReport(settings, delivery.automatic);
    const executor = boundedExecutor(pool, signal);
    return await runConfiguredReminderPlan(pool, settings, { ...delivery, report, executor, signal });
  } finally {
    execution.close();
  }
}

export async function sendSelectedReminders(pool, actor, ids, { signal } = {}) {
  const settings = await loadReminderSettings(signal ? boundedExecutor(pool, signal) : pool);
  return deliverConsolidatedReminders(pool, settings, { actor, selectedIds: ids, trigger: 'BULK', signal });
}

export async function sendReminderSelfTest(pool, actor, settings) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const problem = smtpConfigurationProblem();
  if (problem) return { ok: false, reason: problem };
  const execution = probeDeadline(30000);
  try {
    const executor = boundedExecutor(pool, execution.signal);
    const row = await loadReminderTestRecipient(executor, actor.sicil);
    const email = String(row?.Email || '').trim();
    if (Number(row?.Sicil) !== actor.sicil || !isValidEmailAddress(email)) return { ok: false, reason: 'NO_RECIPIENTS' };
    const rendered = renderReminderPreview(settings, { link: outlookApplicationLink() });
    if (!rendered.ok) return { ok: false, reason: rendered.code };
    const id = await reserveReminderTest(executor, randomUUID(), actor.sicil, email);
    if (id == null) return { ok: false, reason: 'SELF_TEST_BLOCKED' };
    const result = await sendClaimedMessage(pool, id, email, {
      ...rendered, subject: `[Deneme] ${rendered.subject}`
    }, sendMail, execution.signal);
    return { ok: result.status === 'SENT' && !result.auditFailed,
      reason: result.auditFailed ? 'REMINDER_AUDIT_FAILED' : result.reason, status: result.status };
  } finally {
    execution.close();
  }
}
