import 'server-only';
import { randomUUID } from 'node:crypto';
import { isValidEmailAddress } from '../../domain/reminders/emailAddress.js';
import {
  evaluateConsolidatedReminder, reminderBusinessClock, reminderCalendarTiming
} from '../../domain/reminders/reminderPolicy.js';
import {
  MAX_CONSOLIDATED_EMAIL_TASKS, renderConsolidatedReminder
} from '../../domain/reminders/consolidatedReminderTemplate.js';
import { reminderRunOutcome, safeReminderFailureCode } from '../../domain/reminders/reminderRunOutcome.js';
import { renderReminderPreview } from '../../domain/reminders/reminderPreview.js';
import { ServerPersistenceError } from '../errors.js';
import { sendMail, verifyMailConnection } from '../mail/mailService.js';
import { smtpConfigurationProblem } from '../mail/smtpConfig.js';
import { corporateUserEmailSql } from '../identity/corporateDirectory.js';
import { sql } from '../db/pool.js';
import { boundedExecutor, probeDeadline } from '../observability/boundedExecution.js';
import { outlookApplicationLink } from '../outlook/outlookConfig.js';
import { assertTaskReminderAccess } from './reminderAccess.js';
import { loadReminderSettings } from './reminderStore.js';
import {
  CONSOLIDATED_RUN_LIMITS, REMINDER_CANDIDATE_PAGE_SIZE, claimConsolidatedMessage, finishConsolidatedMessage, loadConsolidatedCandidates,
  loadConsolidatedRecipientRows, loadRecordedOccurrences, loadSelectedReminderTasks, reserveReminderTest
} from './consolidatedReminderStore.js';

function add(counts, reason, n = 1) {
  counts[reason] = (counts[reason] || 0) + n;
}

const slotRef = (id, sicil) => `${id}:${sicil}`;
const MAX_LEGACY_RECOVERIES = 20;
const emptyPlan = () => ({
  groups: [], legacy: [], summary: {
    evaluated: 0, eligibleTasks: 0, deliverableTasks: 0, recipients: 0, expectedEmails: 0, associations: 0,
    alreadyProcessed: 0, missingRecipients: 0, deferred: 0, categories: {}, skippedReasons: {}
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

function groupRecipientTasks(tasks, rows, recorded, summary) {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const processed = new Set(recorded.map((row) => slotRef(row.id, row.sicil)));
  const legacyById = new Map(recorded.filter((row) => row.legacyStatus).map((row) => [row.id, row]));
  const groups = new Map();
  const eligible = new Set();
  const assigned = new Set();
  const shared = sharedMailboxes(rows);
  for (const row of rows) {
    const task = taskById.get(row.taskId);
    if (!task) continue;
    assigned.add(task.id);
    if (legacyById.has(task.id) || processed.has(slotRef(task.id, row.sicil))) {
      summary.alreadyProcessed += 1;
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
    groups.get(row.sicil).tasks.push(task);
    eligible.add(task.id);
    summary.associations += 1;
  }
  summary.deliverableTasks = eligible.size;
  return { groups, assigned, legacyById };
}

function legacyCanResume(row) {
  return row.legacyStatus === 'PENDING' && (row.legacyFailureCode === 'RECIPIENTS_PENDING' || !row.legacyCompletedAt);
}

function plannedEmailCount(plan, groups) {
  plan.groups = [...groups.values()].sort((a, b) => a.sicil - b.sicil);
  plan.summary.recipients = groups.size;
  plan.summary.expectedEmails = Math.min(CONSOLIDATED_RUN_LIMITS.messages, groups.size);
  for (const [i, group] of plan.groups.entries()) {
    plan.summary.deferred += i >= CONSOLIDATED_RUN_LIMITS.messages
      ? group.tasks.length : Math.max(0, group.tasks.length - MAX_CONSOLIDATED_EMAIL_TASKS);
  }
  return plan;
}

/** Simülasyon ve gönderim aynı görevleri, Sicilleri ve kayıtlı aralıkları değerlendirir. */
export function planRecipientReminders(tasks, rows, recorded, { automatic = true } = {}) {
  const plan = emptyPlan();
  const { summary } = plan;
  const { groups, assigned, legacyById } = groupRecipientTasks(tasks, rows, automatic ? recorded : [], summary);
  for (const task of tasks) {
    if (!assigned.has(task.id)) add(summary.skippedReasons, 'NO_ASSIGNEES');
    add(summary.categories, task.category);
    if (legacyById.has(task.id) && legacyCanResume(legacyById.get(task.id))) plan.legacy.push(task);
  }
  summary.eligibleTasks = tasks.length;
  if (summary.alreadyProcessed) add(summary.skippedReasons, 'ALREADY_SENT', summary.alreadyProcessed);
  return plannedEmailCount(plan, groups);
}

function evaluateCandidates(candidates, settings, now, clock, automatic) {
  const skipped = {};
  const tasks = [];
  for (const candidate of candidates) {
    const result = automatic ? evaluateConsolidatedReminder(candidate, settings, now, clock)
      : { ...reminderCalendarTiming(candidate.targetFinish, clock.today), eligible: true };
    if (result.eligible) tasks.push({ ...candidate, category: result.category, slotKey: result.slotKey || null });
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
  const slots = new Map(tasks.map(({ id, slotKey }) => [id, slotKey]));
  const recorded = automatic ? await loadRecordedOccurrences(executor, recipients.map(({ taskId, sicil }) => ({
    id: taskId, slotKey: slots.get(taskId), sicil
  }))) : [];
  const plan = planRecipientReminders(tasks, recipients, recorded, { automatic });
  plan.summary.evaluated = candidates.length;
  mergeCounts(plan.summary.skippedReasons, skipped);
  return plan;
}

function mergePage(plan, groups, page) {
  const { summary } = plan;
  const report = page.summary;
  const capacity = summary.deliverableTasks + report.deliverableTasks <= CONSOLIDATED_RUN_LIMITS.tasks
    && summary.associations + report.associations <= CONSOLIDATED_RUN_LIMITS.associations;
  if (!capacity) return false;
  for (const name of ['evaluated', 'eligibleTasks', 'deliverableTasks', 'associations', 'alreadyProcessed', 'missingRecipients']) {
    summary[name] += report[name];
  }
  mergeCounts(summary.categories, report.categories);
  mergeCounts(summary.skippedReasons, report.skippedReasons);
  plan.legacy.push(...page.legacy.filter((task) => !plan.legacy.some(({ id }) => id === task.id))
    .slice(0, MAX_LEGACY_RECOVERIES - plan.legacy.length));
  for (const incoming of page.groups) {
    const group = groups.get(incoming.sicil);
    if (!group) {
      groups.set(incoming.sicil, incoming);
      continue;
    }
    const existing = new Set(group.tasks.map(({ id }) => id));
    group.tasks.push(...incoming.tasks.filter(({ id }) => !existing.has(id)));
  }
  return true;
}

async function loadCandidatePhase(executor, plan, groups, { settings, now, clock, overdue }) {
  let cursor = null;
  for (;;) {
    const candidates = await loadConsolidatedCandidates(executor, settings, now, overdue, cursor);
    if (!candidates.length) return true;
    const page = await planCandidatePage(executor, candidates, settings, now, clock, true);
    if (page.error || !mergePage(plan, groups, page)) return false;
    if (candidates.length < REMINDER_CANDIDATE_PAGE_SIZE) return true;
    cursor = candidates.at(-1);
  }
}

async function loadAutomaticPlan(pool, settings, now, signal, scanMs) {
  const plan = emptyPlan();
  const groups = new Map();
  const clock = reminderBusinessClock(now);
  const scan = probeDeadline(scanMs);
  const executor = boundedExecutor(pool, AbortSignal.any([signal, scan.signal]));
  try {
    // İşlenmiş aralıklar kapasiteyi tüketmez. Yaklaşan görevleri önce tarayarak eski gecikmelerden bağımsız değerlendiririz.
    for (const [enabled, overdue] of [[settings.automaticEnabled, false], [settings.overdueEnabled, true]]) {
      if (enabled && !await loadCandidatePhase(executor, plan, groups, { settings, now, clock, overdue })) {
        plan.incomplete = 'REMINDER_RUN_LIMIT';
        break;
      }
    }
  } catch (error) {
    if (!scan.signal.aborted || signal.aborted) throw error;
    plan.incomplete = 'REMINDER_SCAN_TIMEOUT';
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
  return { ...plan.summary, ok: !plan.incomplete, reason: plan.incomplete || null, scanIncomplete: Boolean(plan.incomplete), legacyResumable: plan.legacy.length };
}

async function sendClaimedMessage(pool, id, email, message, send, signal) {
  let delivery;
  if (signal.aborted) delivery = { ok: false, code: 'REMINDER_RUN_TIMEOUT', deliveryMayHaveEscaped: false };
  else {
    try { delivery = await send({ ...message, to: [email], signal }); }
    catch { delivery = { ok: false, deliveryMayHaveEscaped: true }; }
  }
  const status = delivery.ok ? 'SENT' : delivery.deliveryMayHaveEscaped ? 'UNCERTAIN' : 'FAILED';
  const reason = status === 'UNCERTAIN' ? 'MAIL_DELIVERY_UNCERTAIN'
    : status === 'FAILED' ? safeReminderFailureCode(delivery.code) : null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const finish = probeDeadline(5000);
    try {
      await finishConsolidatedMessage(boundedExecutor(pool, finish.signal), id, status, reason);
      return { status, reason };
    } catch (error) {
      if (attempt === 1) console.error('[reminders] ileti denetimi tamamlanamadı', { code: error?.code || error?.number || null });
    } finally {
      finish.close();
    }
  }
  return { status: 'UNCERTAIN', reason: 'MAIL_DELIVERY_UNCERTAIN' };
}

async function assertSelectedAccess(executor, actor, ids) {
  if (!actor || !ids) return;
  for (const id of ids) await assertTaskReminderAccess(executor, actor, id);
}

function currentGroupTasks(group, settings, now, clock, automatic) {
  const tasks = group.tasks.slice(0, MAX_CONSOLIDATED_EMAIL_TASKS);
  if (!automatic) return tasks;
  return tasks.filter((task) => {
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

async function deliverGroup(group, context, report) {
  const { pool, executor, settings, clockNow, automatic, actor, trigger, actorSicil, link, send, signal } = context;
  const now = clockNow();
  const clock = reminderBusinessClock(now);
  const tasks = currentGroupTasks(group, settings, now, clock, automatic);
  const changes = Math.min(group.tasks.length, MAX_CONSOLIDATED_EMAIL_TASKS) - tasks.length;
  if (changes) recordGroupSkip(report, 'SLOT_CHANGED', changes);
  if (!tasks.length) return null;
  try {
    await assertSelectedAccess(executor, actor, automatic ? null : tasks.map(({ id }) => id));
  } catch (error) {
    if (error?.code !== 'FORBIDDEN') throw error;
    return { skipped: 'TASK_CHANGED', tasks };
  }
  const rendered = renderGroup(group, tasks, settings, clock.today, link, automatic);
  report.deferred += rendered.deferred;
  if (!rendered.message.ok) return { status: 'FAILED', reason: rendered.message.code, tasks: rendered.tasks };
  const claim = await claimConsolidatedMessage(executor, {
    runId: report.runId, trigger, actorSicil, sicil: group.sicil, email: group.email,
    settingsVersion: settings.rowVersion, tasks: rendered.tasks, categoryMask: rendered.message.categoryMask
  });
  if (!claim.id) return { skipped: claim.reason || 'UNEXPECTED_ERROR', tasks: rendered.tasks };
  const outcome = await sendClaimedMessage(pool, claim.id, group.email, rendered.message, send, signal);
  return { ...outcome, tasks: rendered.tasks };
}

function recordGroupSkip(report, reason, count) {
  add(report.skippedReasons, reason, count);
  add(report.claimSkippedReasons, reason, count);
  report.skipped += count;
}

function recordGroupOutcome(report, uniqueTasks, outcome) {
  if (!outcome) return;
  const { tasks, status, reason, skipped } = outcome;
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
  return groups.slice(start).reduce((sum, { tasks }) => sum + Math.min(tasks.length, MAX_CONSOLIDATED_EMAIL_TASKS), 0);
}

async function deliverGroups(groups, context, report) {
  const uniqueTasks = new Set();
  let index = 0;
  for (; index < groups.length && !context.signal.aborted; index += 1) {
    try {
      const outcome = await deliverGroup(groups[index], context, report);
      recordGroupOutcome(report, uniqueTasks, outcome);
      if (outcome?.skipped === 'SETTINGS_CHANGED') {
        report.deferred += outcome.tasks.length;
        index += 1;
        break;
      }
    } catch (error) {
      report.deferred += countUnattempted(groups, index);
      throw error;
    }
  }
  report.deferred += countUnattempted(groups, index);
}

async function recoverLegacyProgress(executor, tasks, recoverLegacy, report) {
  if (!recoverLegacy || !tasks.length) return;
  const recovered = await recoverLegacy(executor, tasks);
  const results = recovered.results || [];
  report.emailsSent += results.reduce((count, result) => count + (result.recipientCount || 0), 0);
  report.tasksSent += recovered.sent || 0;
  report.failed += recovered.failed || 0;
  report.results.push(...results);
}

function finishRun(report, reason) {
  const incomplete = report.failed || report.missingRecipients || report.deferred
    || Object.keys(report.claimSkippedReasons).length || reason;
  return reminderRunOutcome({
    ...report, sent: report.tasksSent, partial: report.emailsSent && incomplete ? 1 : 0,
    ...(reason ? { ok: false, reason } : {})
  });
}

function manualSkipReason(report) {
  return ['MANUAL_REMINDER_RATE_LIMITED', 'SETTINGS_CHANGED', 'TASK_CHANGED', 'RECIPIENT_CHANGED']
    .find((reason) => report.claimSkippedReasons[reason]) || 'NO_RECIPIENTS';
}

async function executeReminderPlan(pool, settings, { executor, signal, report, now, selectedIds, verify, recoverLegacy, ...delivery }) {
  await assertSelectedAccess(executor, delivery.actor, selectedIds);
  const plan = delivery.automatic ? await loadAutomaticPlan(pool, settings, now, signal, 25000)
    : await loadSelectedPlan(executor, settings, now, selectedIds);
  if (plan.error) return finishRun(report, plan.error);
  Object.assign(report, plan.summary, {
    skipped: Object.values(plan.summary.skippedReasons).reduce((a, b) => a + b, 0),
    scanIncomplete: Boolean(plan.incomplete)
  });
  const groups = plan.groups.slice(0, CONSOLIDATED_RUN_LIMITS.messages);
  if (verify && (plan.groups.length || plan.legacy.length)) {
    const connection = await verify({ signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    if (!connection.ok) {
      report.deferred += countUnattempted(groups, 0);
      return finishRun(report, signal.aborted ? 'REMINDER_RUN_TIMEOUT' : connection.code);
    }
  }
  await deliverGroups(groups, { ...delivery, pool, executor, settings, signal, link: outlookApplicationLink() }, report);
  if (!signal.aborted && !report.claimSkippedReasons.SETTINGS_CHANGED) {
    await recoverLegacyProgress(executor, plan.legacy, recoverLegacy, report);
  }
  if (signal.aborted) return finishRun(report, 'REMINDER_RUN_TIMEOUT');
  if (report.claimSkippedReasons.SETTINGS_CHANGED) return finishRun(report, 'SETTINGS_CHANGED');
  if (!delivery.automatic && !report.tasksSent && !report.failed) return finishRun(report, manualSkipReason(report));
  return finishRun(report, plan.incomplete);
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
    runId: randomUUID(), enabled, skipped: 0, failed: 0, tasksSent: 0, emailsSent: 0, results: [],
    skippedReasons: {}, claimSkippedReasons: {}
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

export async function sendSelectedReminders(pool, actor, ids) {
  const settings = await loadReminderSettings(pool);
  return deliverConsolidatedReminders(pool, settings, { actor, selectedIds: ids, trigger: 'BULK' });
}

export async function sendReminderSelfTest(pool, actor, settings) {
  if (!settings.consolidationReady) throw unavailableSchema();
  const problem = smtpConfigurationProblem();
  if (problem) return { ok: false, reason: problem };
  const execution = probeDeadline(30000);
  try {
    const executor = boundedExecutor(pool, execution.signal);
    const request = executor.request();
    request.input('sicil', sql.Int, actor.sicil);
    const row = (await request.query(corporateUserEmailSql())).recordset?.[0];
    const email = String(row?.Email || '').trim();
    if (Number(row?.Sicil) !== actor.sicil || !isValidEmailAddress(email)) return { ok: false, reason: 'NO_RECIPIENTS' };
    const rendered = renderReminderPreview(settings, { link: outlookApplicationLink() });
    if (!rendered.ok) return { ok: false, reason: rendered.code };
    const id = await reserveReminderTest(executor, randomUUID(), actor.sicil, email);
    if (id == null) return { ok: false, reason: 'SELF_TEST_BLOCKED' };
    const result = await sendClaimedMessage(pool, id, email, {
      ...rendered, subject: `[Deneme] ${rendered.subject}`
    }, sendMail, execution.signal);
    return { ok: result.status === 'SENT', reason: result.reason, status: result.status };
  } finally {
    execution.close();
  }
}
