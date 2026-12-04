import 'server-only';
import { randomUUID } from 'node:crypto';
import { isValidEmailAddress } from '../../domain/reminders/emailAddress.js';
import {
  evaluateConsolidatedReminder, isClosedTaskStatus, OVERDUE_DELIVERY_HOUR, reminderBusinessClock, reminderCalendarTiming,
  singleAutomaticReminderCategory
} from '../../domain/reminders/reminderPolicy.js';
import {
  consolidatedTemplateCanFit, MAX_CONSOLIDATED_EMAIL_TASKS, renderConsolidatedReminderBatch
} from '../../domain/reminders/consolidatedReminderTemplate.js';
import { finishConsolidatedReminderRun as finishRun, retryableSmtpReason, safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import { renderReminderPreview } from '../../domain/reminders/reminderPreview.js';
import { ServerPersistenceError } from '../errors.js';
import { sendMail, verifyMailConnection } from '../mail/mailService.js';
import { smtpConfigurationProblem } from '../mail/smtpConfig.js';
import { availableSqlConnections, boundedExecutor, probeDeadline } from '../observability/boundedExecution.js';
import { outlookApplicationLink } from '../outlook/outlookConfig.js';
import { assertTaskReminderAccess } from './reminderAccess.js';
import { countRemainingReminderRecipients, fullyAcceptedRecipientProgress, readRecipientProgress } from './reminderRecipientProgress.js';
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
const SCAN_ISSUES = ['REMINDER_RUN_LIMIT', 'REMINDER_SCAN_TIMEOUT', 'DATABASE_QUERY_FAILED'];
const emptyPlan = () => ({
  groups: [], legacy: [], unrenderableRecipients: new Set(), scanFailureCodes: {}, summary: {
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
  const active = !row.legacyCompletedAt || ['ABANDONED', 'DELIVERY_IN_PROGRESS'].includes(row.legacyFailureCode)
    || row.legacyFailureCode?.startsWith('ABANDONED:');
  return active && Date.parse(row.legacyCompletedAt || row.legacyCreatedAt) < now.getTime() - ABANDONED_CLAIM_MINUTES * 60000;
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
  for (const sicil of groups.keys()) plan.unrenderableRecipients.delete(sicil);
  plan.renderFailures = plan.unrenderableRecipients.size;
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
    const legacy = legacyById.get(task.id);
    if (!legacy) continue;
    const saved = legacyRecipients.get(task.id);
    const { legacyRecipientDigest: digest, legacyRecipientCount: count } = legacy;
    if (!saved && (assigned.has(task.id) || !legacyCanResume(legacy, now)
      || !fullyAcceptedRecipientProgress(readRecipientProgress(digest, count), count))) continue;
    plan.legacy.push({ ...task, recoverySlotKey: legacy.legacySlotKey, recoveryLastAt: legacy.legacyCompletedAt || '',
      associations: saved ? countRemainingReminderRecipients(digest, count, saved) : 0 });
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
  const recorded = automatic ? await loadRecordedOccurrences(executor, tasks, recipients) : [];
  const plan = planRecipientReminders(tasks, recipients, recorded, { automatic, now });
  plan.summary.evaluated = candidates.length;
  mergeCounts(plan.summary.skippedReasons, skipped);
  return plan;
}

function mergePage(plan, groups, page) {
  const { summary } = plan;
  const report = page.summary;
  for (const name of ['evaluated', 'eligibleTasks', 'deliverableTasks', 'associations', 'alreadyProcessed', 'missingRecipients',
    'legacyDeferred', 'legacyDeferredUnknown']) {
    summary[name] += report[name];
  }
  mergeCounts(summary.categories, report.categories);
  mergeCounts(summary.skippedReasons, report.skippedReasons);
  for (const sicil of page.unrenderableRecipients) plan.unrenderableRecipients.add(sicil);
  const legacy = [...plan.legacy, ...page.legacy].sort((a, b) => a.recoveryLastAt.localeCompare(b.recoveryLastAt) || a.id.localeCompare(b.id));
  plan.legacy = legacy.slice(0, MAX_LEGACY_RECOVERIES);
  deferLegacy(legacy.slice(MAX_LEGACY_RECOVERIES), summary, 'legacyDeferred');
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

function policyCapacity(policyCount, index) {
  const { tasks, associations } = CONSOLIDATED_RUN_LIMITS;
  return {
    tasks: Math.floor((tasks + index) / policyCount),
    associations: Math.floor((associations + index) / policyCount)
  };
}

async function boundedCandidatePage(executor, candidates, { settings, now, clock, capacity, singleCategory }) {
  for (let count = candidates.length; count > 0; count = Math.floor(count / 2)) {
    const page = await planCandidatePage(executor, candidates.slice(0, count), settings, now, clock, true);
    if (!page.error) excludeUnrenderableGroups(page, settings, singleCategory);
    if (!page.error && page.summary.deliverableTasks <= capacity.tasks && page.summary.associations <= capacity.associations) {
      return { page, count };
    }
  }
  return null;
}

async function scanCandidatePage(pool, phase, context) {
  const { settings, now, capacity } = context;
  const { scanSignal } = context;
  const seen = phase.seen || new Set();
  const executor = boundedExecutor(pool, scanSignal);
  try {
    const candidates = await loadConsolidatedCandidates(executor, settings, now, phase.overdue, phase.cursor);
    if (!candidates.length) return {};
    const fresh = candidates.filter(({ id }) => !seen.has(id));
    if (!fresh.length) {
      return { next: candidates.length < REMINDER_CANDIDATE_PAGE_SIZE ? null : { ...phase, seen, cursor: candidates.at(-1) } };
    }
    const result = await boundedCandidatePage(executor, fresh, { ...context, capacity });
    if (!result) return { reason: 'REMINDER_RUN_LIMIT' };
    for (const { id } of fresh.slice(0, result.count)) seen.add(id);
    const consumed = result.count === fresh.length;
    const complete = consumed && candidates.length < REMINDER_CANDIDATE_PAGE_SIZE;
    return { page: result.page, next: complete ? null : { ...phase, seen, cursor: consumed ? candidates.at(-1) : fresh[result.count - 1] } };
  } catch (error) {
    if (scanSignal.aborted) return { reason: 'REMINDER_SCAN_TIMEOUT' };
    console.error('[reminders] aday taraması kesildi', { code: error?.code || error?.number || null });
    return { reason: 'DATABASE_QUERY_FAILED' };
  }
}

function candidatePhases(settings, clock, summary) {
  const phases = [];
  if (settings.automaticEnabled) phases.push({ overdue: false });
  if (settings.overdueEnabled) {
    if (clock.hour >= OVERDUE_DELIVERY_HOUR) phases.push({ overdue: true });
    else summary.overdueWaiting = true;
  }
  return phases;
}

function recordScanIssue(plan, reason) {
  add(plan.scanFailureCodes, reason);
  if (SCAN_ISSUES.indexOf(reason) > SCAN_ISSUES.indexOf(plan.incomplete)) plan.incomplete = reason;
}

async function scanPolicy(pool, plan, groups, phase, context, limit) {
  const { scanSignal } = context;
  while (phase && !scanSignal.aborted) {
    const capacity = { tasks: limit.tasks - plan.summary.deliverableTasks, associations: limit.associations - plan.summary.associations };
    const { page, next, reason } = await scanCandidatePage(pool, phase, { ...context, capacity });
    if (reason) return { phase, reason };
    if (page) mergePage(plan, groups, page);
    phase = next;
  }
  return phase ? { phase, reason: 'REMINDER_SCAN_TIMEOUT' } : {};
}

async function collectPolicyPages(pool, phase, context, limit) {
  const plan = emptyPlan();
  const groups = new Map();
  const outcome = await scanPolicy(pool, plan, groups, phase, context, limit);
  plan.groups = [...groups.values()];
  return { plan, ...outcome };
}

async function scanPolicies(pool, phases, context) {
  const scan = (phase, index, options = context) => collectPolicyPages(pool, phase, options, policyCapacity(phases.length, index));
  if (phases.length < 2 || availableSqlConnections(pool) >= 2) return Promise.all(phases.map((phase, index) => scan(phase, index)));
  // Tek bağlantıda ilk ilke süreyi paylaşır. Diğer ilke ilerledikten sonra kalan süre kullanılabilir.
  const slice = probeDeadline(Math.floor(context.scanMs / phases.length));
  const scanSignal = AbortSignal.any([context.scanSignal, slice.signal]);
  const first = await scan(phases[0], 0, { ...context, scanSignal }).finally(slice.close);
  first.yielded = slice.signal.aborted && first.reason === 'REMINDER_SCAN_TIMEOUT';
  return [first, await scan(phases[1], 1)];
}

async function scanCandidatePhases(pool, plan, groups, context) {
  const { settings, clock, scanSignal } = context;
  const phases = candidatePhases(settings, clock, plan.summary);
  // İlkeler sayfalarını ortak sürede bağımsız ilerletir. Sonuçlar ilke sırasıyla birleştirilir.
  const scans = await scanPolicies(pool, phases, context);
  for (const scan of scans) mergePage(plan, groups, scan.plan);
  for (const scan of scans) {
    let { reason } = scan;
    const canResume = scan.yielded || (reason === 'REMINDER_RUN_LIMIT' && phases.length > 1);
    if (canResume && !scanSignal.aborted) {
      ({ reason } = await scanPolicy(pool, plan, groups, scan.phase, context, CONSOLIDATED_RUN_LIMITS));
    }
    if (reason) recordScanIssue(plan, reason);
  }
  if (scanSignal.aborted && !plan.scanFailureCodes.REMINDER_SCAN_TIMEOUT) recordScanIssue(plan, 'REMINDER_SCAN_TIMEOUT');
}

async function loadAutomaticPlan(pool, settings, now, signal, scanMs) {
  const plan = emptyPlan();
  const groups = new Map();
  const clock = reminderBusinessClock(now);
  const scan = probeDeadline(scanMs);
  try {
    await scanCandidatePhases(pool, plan, groups, {
      settings, now, clock, scanMs, singleCategory: singleAutomaticReminderCategory(settings, clock),
      scanSignal: AbortSignal.any([signal, scan.signal])
    });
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

export async function simulateReminderRun(pool, settings, now = new Date(), signal = new AbortController().signal) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const plan = await loadAutomaticPlan(pool, settings, now, signal, 10000);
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
    const rendered = renderGroup(group, group.tasks, settings, today, link, true);
    plan.summary.deferred += rendered.deferred;
    if (!rendered.message.ok) {
      add(plan.summary.skippedReasons, rendered.message.code);
    } else plan.summary.expectedEmails += 1;
  }
  return { ...plan.summary, ok: !plan.incomplete, reason: plan.incomplete || null, scanIncomplete: Boolean(plan.incomplete),
    failureCodes: plan.scanFailureCodes, settingsVersion: settings.rowVersion ?? null, legacyResumable: plan.legacy.length };
}

async function transmitMessage(email, message, send, signal) {
  try { return await send({ ...message, to: [email], signal, waitForClose: true }); }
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
  return renderConsolidatedReminderBatch({ subject: settings.consolidatedSubject, body: settings.consolidatedBody },
    { tasks, recipientName: group.name, today, link, automatic });
}

function excludeUnrenderableGroups(page, settings, singleCategory) {
  const tasks = new Set();
  const unrenderable = page.unrenderableRecipients;
  const template = { subject: settings.consolidatedSubject, body: settings.consolidatedBody };
  page.groups = page.groups.filter((group) => {
    if (!consolidatedTemplateCanFit(template, group.name, singleCategory)) {
      unrenderable.add(group.sicil);
      page.summary.associations -= group.tasks.length;
      add(page.summary.skippedReasons, 'REMINDER_RENDER_TOO_LARGE', group.tasks.length);
      return false;
    }
    for (const task of group.tasks) tasks.add(task.id);
    return true;
  });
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

async function deliverGroupTasks(group, remaining, context, report, pending) {
  const { pool, settings, clockNow, automatic, trigger, actorSicil, link, send, signal } = context;
  let today = context.clock.today;
  let dateRetried = false;
  while (remaining.length) {
    const { tasks, message, deferred } = renderGroup(group, remaining, settings, today, link, automatic);
    const finish = (outcome) => {
      report.deferred += deferred;
      return { ...outcome, tasks };
    };
    if (!message.ok) return finish({ status: 'FAILED', reason: message.code });
    const values = {
      runId: report.runId, trigger, actorSicil, sicil: group.sicil, email: group.email,
      settingsVersion: settings.rowVersion, tasks, categoryMask: message.categoryMask
    };
    const claim = await claimForDelivery(context, values);
    if (claim.id) {
      const now = clockNow();
      const currentClock = reminderBusinessClock(now);
      const current = currentGroupTasks({ tasks }, settings, now, currentClock, automatic);
      const dateChanged = today !== currentClock.today;
      if (current.length !== tasks.length || dateChanged) {
        if (!await abandonUnsentClaim(pool, { ...values, messageId: claim.id })) {
          return finish({ status: 'FAILED', stop: true, reason: 'REMINDER_CLAIM_RELEASE_FAILED' });
        }
        if (signal.aborted) return finish({ deferred: true, stop: true, reason: 'REMINDER_RUN_TIMEOUT' });
        if (dateChanged && dateRetried) return finish({ deferred: true, reason: 'SLOT_CHANGED' });
        dateRetried ||= dateChanged;
        today = currentClock.today;
        const valid = currentGroupTasks({ tasks: remaining }, settings, now, currentClock, automatic);
        recordGroupSkip(report, 'SLOT_CHANGED', remaining.length - valid.length);
        remaining = valid;
        pending.count = remaining.length;
        continue;
      }
      if (!signal.aborted) report.smtpAttempts += 1;
      const outcome = await sendClaimedMessage(pool, claim.id, group.email, message, send, signal, values);
      return finish(outcome);
    }
    if (claim.reason === 'REMINDER_CLAIM_RELEASE_FAILED') {
      return finish({ status: 'FAILED', stop: true, reason: claim.reason });
    }
    if (claim.reason === 'REMINDER_RUN_TIMEOUT' || claim.reason === 'SETTINGS_CHANGED') {
      return finish({ deferred: true, stop: true, reason: claim.reason });
    }
    if (claim.retryAfterSeconds > 0) report.retryUntil = Math.max(report.retryUntil || 0, Date.now() + claim.retryAfterSeconds * 1000);
    if (!claim.blocked?.length) return finish({ skipped: claim.reason || 'UNEXPECTED_ERROR' });
    const blocked = new Set(claim.blocked);
    const valid = remaining.filter(({ id }) => !blocked.has(id));
    if (valid.length === remaining.length) return finish({ skipped: claim.reason || 'UNEXPECTED_ERROR' });
    recordGroupSkip(report, claim.reason, remaining.length - valid.length);
    remaining = valid;
    pending.count = remaining.length;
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
  pending.count = current.length;
  if (!current.length) return null;
  return deliverGroupTasks(group, current, { ...context, clock }, report, pending);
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
    if (!stop) {
      report.retryReason = reason;
      add(report.failureCodes, reason);
    }
    return;
  }
  if (skipped) {
    recordGroupSkip(report, skipped, tasks.length);
    return;
  }
  report.results.push({ status, reason, taskCount: tasks.length });
  if (status !== 'SENT') {
    report.failed += 1;
    add(report.failureCodes, safeReminderFailureCode(reason));
    return;
  }
  report.emailsSent += 1;
  for (const task of tasks) uniqueTasks.add(task.id);
  report.tasksSent = uniqueTasks.size;
}

function countUnattempted(groups, start) {
  return groups.slice(start).reduce((sum, { tasks }) => sum + tasks.length, 0);
}

async function deliverGroups(groups, context, report, messageLimit, start = 0) {
  const uniqueTasks = context.deliveredTasks;
  let index = start;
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
      report.deferred += pending.count;
      if (context.signal.aborted && error === context.signal.reason) return index + 1;
      report.deferred += countUnattempted(groups, index + 1);
      throw error;
    }
  }
  return index;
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
  recordLegacyRecovery(report, recovered, context.deliveredTasks);
}

function recordLegacyRecovery(report, {
  results = [], failed = 0, deferred = 0, legacyDeferredUnknown = 0, skipped = 0, partial = 0, auditFailures = 0, failureCodes, reason, interrupted
}, deliveredTasks) {
  for (const result of results) {
    const accepted = result.acceptedThisRun || 0;
    report.emailsSent += accepted;
    if (accepted) {
      deliveredTasks.add(result.taskId);
      report.tasksSent = deliveredTasks.size;
    }
    if (result.status === 'SKIPPED') add(report.legacySkippedReasons, result.reason);
    report.results.push(result);
  }
  report.failed += failed;
  report.auditFailures += auditFailures;
  report.deferred += deferred;
  report.legacyDeferredUnknown += legacyDeferredUnknown;
  report.legacySkipped = skipped;
  report.legacyPartial = partial;
  mergeCounts(report.failureCodes, failureCodes ?? {});
  if (failureCodes?.SMTP_TEMPORARY_REJECTION) {
    report.retryReason = 'SMTP_TEMPORARY_REJECTION';
  }
  if (interrupted || ['SETTINGS_CHANGED', 'DATABASE_QUERY_FAILED', 'REMINDER_RUN_TIMEOUT', 'SMTP_NOT_CONFIGURED'].includes(reason)) {
    report.stopReason = reason;
  }
}

function manualSkipReason(report) {
  return ['MANUAL_REMINDER_RATE_LIMITED', 'TASK_CHANGED', 'TASK_ACCESS_CHANGED', 'RECIPIENT_CHANGED', 'ALREADY_SENT']
    .find((reason) => report.claimSkippedReasons[reason]) || (report.skippedReasons.TASK_CLOSED ? 'TASK_CLOSED' : 'NO_RECIPIENTS');
}

function finishDeliveryPlan(report, plan, { automatic, signal }) {
  if (report.stopReason === 'REMINDER_CLAIM_RELEASE_FAILED') return finishRun(report);
  const workIncomplete = [plan.incomplete, report.deferred, report.legacyDeferredUnknown, report.auditFailures].some(Boolean);
  if (signal.aborted && workIncomplete) return finishRun(report, 'REMINDER_RUN_TIMEOUT');
  if (report.stopReason) return finishRun(report);
  const reason = plan.incomplete || report.retryReason;
  if (reason) return finishRun(report, reason);
  if (!automatic && !report.tasksSent && !report.failed) return finishRun(report, manualSkipReason(report));
  if (plan.renderFailures) return finishRun(report, 'REMINDER_RENDER_TOO_LARGE');
  if ([report.emailsSent, report.smtpAttempts, report.failed].some(Boolean) ||
    report.results.some(({ status }) => status === 'SENT')) return finishRun(report);
  if (report.missingRecipients || report.skippedReasons.NO_ASSIGNEES) return finishRun(report, 'NO_RECIPIENTS');
  return finishRun(report, report.skippedReasons.REMINDER_RENDER_TOO_LARGE ? 'REMINDER_RENDER_TOO_LARGE' : null);
}

async function withDeliveryTimeShare(context, work) {
  const { pool, signal, report, startedAt } = context;
  const remainingMs = CONSOLIDATED_RUN_LIMITS.runMs - (performance.now() - startedAt);
  const share = probeDeadline(Math.max(250, Math.floor(remainingMs / 2)));
  const deferredBefore = report.deferred + report.legacyDeferredUnknown;
  const sharedSignal = AbortSignal.any([signal, share.signal]);
  try {
    return await work({ ...context, signal: sharedSignal, executor: boundedExecutor(pool, sharedSignal) });
  } catch (error) {
    if (!share.signal.aborted || signal.aborted || error !== share.signal.reason) throw error;
  } finally {
    if (share.signal.aborted && !signal.aborted) {
      if (report.stopReason === 'REMINDER_RUN_TIMEOUT') report.stopReason = null;
      if (report.deferred + report.legacyDeferredUnknown > deferredBefore) report.retryReason ||= 'REMINDER_RUN_TIMEOUT';
    }
    share.close();
  }
}

async function sendPlannedReminders(pool, settings, plan, context) {
  const { report, signal, verify } = context;
  const { groups } = plan;
  report.deferred = plan.summary.legacyDeferred;
  const readyToClose = plan.legacy.filter(({ associations }) => associations === 0);
  const needsSmtp = groups.length > 0 || readyToClose.length < plan.legacy.length;
  const delivery = { ...context, pool, settings, link: outlookApplicationLink(), deliveredTasks: new Set() };
  if (verify && needsSmtp) {
    const connection = await verify({ signal });
    if (!connection.ok) {
      report.deferred += countUnattempted(groups, 0);
      deferLegacy(plan.legacy.filter(({ associations }) => associations !== 0), report);
      await recoverLegacyProgress(readyToClose, delivery, report, 0);
      return finishRun(report, signal.aborted ? 'REMINDER_RUN_TIMEOUT' : connection.code);
    }
  }
  const limit = CONSOLIDATED_RUN_LIMITS.messages;
  const legacyAttempts = plan.legacy.reduce((total, task) => total + (task.associations ?? 1), 0);
  const shareTime = Boolean(context.recoverLegacy && groups.length && legacyAttempts);
  let nextGroup = 0;
  // Yeni gruplar kotayı doldurabilecekse eski kurtarmaya en az bir deneme ve süre ayır.
  // SQL veya oluşturma aşamasında elenen gruplar eski kurtarmanın kotasını tüketmez.
  const groupsFirst = shareTime && groups.length + legacyAttempts > limit;
  if (groupsFirst) {
    nextGroup = await withDeliveryTimeShare(delivery, (slice) => deliverGroups(groups, slice, report, limit - 1));
  }
  const recover = (slice) => recoverLegacyProgress(plan.legacy, slice, report, legacyAttempts ? limit - report.smtpAttempts : 0);
  try {
    if (shareTime && !groupsFirst) await withDeliveryTimeShare(delivery, recover);
    else await recover(delivery);
  } catch (error) {
    report.deferred += countUnattempted(groups, nextGroup);
    throw error;
  }
  if (!report.stopReason) nextGroup = await deliverGroups(groups, delivery, report, limit, nextGroup);
  report.deferred += countUnattempted(groups, nextGroup);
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
    scanIncomplete: Boolean(plan.incomplete),
    failureCodes: plan.scanFailureCodes
  });
  if (plan.renderFailures) {
    report.failed += plan.renderFailures;
    report.failureCodes.REMINDER_RENDER_TOO_LARGE = plan.renderFailures;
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
  const { report, signal } = context;
  try {
    if (!report.enabled) return finishRun(report);
    return await executeReminderPlan(pool, settings, context);
  } catch (error) {
    return failedReminderRun(report, signal, error);
  }
}

export async function deliverConsolidatedReminders(pool, settings, options = {}) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const startedAt = performance.now();
  const execution = probeDeadline(CONSOLIDATED_RUN_LIMITS.runMs);
  try {
    const signal = options.signal ? AbortSignal.any([execution.signal, options.signal]) : execution.signal;
    const delivery = deliveryOptions(options);
    const report = createRunReport(settings, delivery.automatic);
    const executor = boundedExecutor(pool, signal);
    return await runConfiguredReminderPlan(pool, settings, { ...delivery, report, executor, signal, startedAt });
  } finally {
    execution.close();
  }
}

export async function sendSelectedReminders(pool, actor, ids, { signal } = {}) {
  const settings = await loadReminderSettings(signal ? boundedExecutor(pool, signal) : pool);
  return deliverConsolidatedReminders(pool, settings, { actor, selectedIds: ids, trigger: 'BULK', signal });
}

export async function sendReminderSelfTest(pool, actor, settings, signal = new AbortController().signal) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const problem = smtpConfigurationProblem();
  if (problem) return { ok: false, reason: problem };
  const execution = probeDeadline(30000);
  const actionSignal = AbortSignal.any([signal, execution.signal]);
  try {
    const executor = boundedExecutor(pool, actionSignal);
    const row = await loadReminderTestRecipient(executor, actor.sicil);
    const email = String(row?.Email || '').trim();
    if (Number(row?.Sicil) !== actor.sicil || !isValidEmailAddress(email)) return { ok: false, reason: 'NO_RECIPIENTS' };
    const rendered = renderReminderPreview(settings, { link: outlookApplicationLink() });
    if (!rendered.ok) return { ok: false, reason: rendered.code };
    const id = await reserveReminderTest(executor, randomUUID(), actor.sicil, email);
    if (id == null) return { ok: false, reason: 'SELF_TEST_BLOCKED' };
    const result = await sendClaimedMessage(pool, id, email, {
      ...rendered, subject: `[Deneme] ${rendered.subject}`
    }, sendMail, actionSignal);
    return { ok: result.status === 'SENT' && !result.auditFailed,
      reason: result.auditFailed ? 'REMINDER_AUDIT_FAILED' : result.reason, status: result.status };
  } finally {
    execution.close();
  }
}
