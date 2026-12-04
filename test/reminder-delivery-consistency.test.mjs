import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { deliveryFixture, reminderOccurrenceKey } from './helpers/consolidatedReminderFixture.mjs';
import { evaluateConsolidatedReminder, normalizeReminderSettings } from '../src/domain/reminders/reminderPolicy.js';
import { renderConsolidatedReminder } from '../src/domain/reminders/consolidatedReminderTemplate.js';
import { renderReminderPreview } from '../src/domain/reminders/reminderPreview.js';
import { deliveryRunMessage } from '../src/features/reminders/deliveryRunPresentation.js';

const { deliverConsolidatedReminders, simulateReminderRun } = await import('../src/server/reminders/consolidatedReminderService.js');
const { orderAndFingerprintRecipients, writeRecipientProgress } = await import('../src/server/reminders/reminderRecipientProgress.js');
const now = new Date('2026-12-03T08:00:00Z');
const settings = {
  ...normalizeReminderSettings({ automaticEnabled: true, overdueEnabled: true, frequencyValue: 1, frequencyUnit: 'hour' }),
  consolidationReady: true, rowVersion: '0x0000000000000001'
};
const run = { now, clockNow: () => now };

function candidate(number, targetFinish = '2026-12-02') {
  return { id: `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`, task: `Deneme görevi ${number}`,
    status: 'in-progress', targetFinish };
}

function recipient(task, sicil, name = 'Deniz') {
  return { taskId: task.id, sicil, name, username: String(sicil), email: `${sicil}@example.test` };
}

test('STARTTLS hatası DATA öncesi sahipliği bırakır ve sonraki tur aynı aralığı gönderir', async () => {
  const task = candidate(1);
  const fixture = deliveryFixture({ overdue: [task], recipients: [recipient(task, 1)] });
  const first = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, send: async () => ({ ok: false, code: 'SMTP_TLS_FAILED', deliveryMayHaveEscaped: false })
  });
  assert.equal(first.reason, 'SMTP_TLS_FAILED');
  assert.equal(first.deferred, 1);
  assert.equal(fixture.released.length, 1);
  assert.deepEqual(fixture.finalizations, []);
  const second = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.equal(second.emailsSent, 1);
});

test('alıcı yanıtı zaman aşımında deneme sırası saklanır ve diğer alıcı gönderilir', async () => {
  const task = candidate(1);
  const fixture = deliveryFixture({ overdue: [task], recipients: [recipient(task, 1), recipient(task, 2)] });
  const result = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, async send(message) {
      return message.to[0] === '1@example.test'
        ? { ok: false, code: 'SMTP_TIMEOUT', recipientTimeout: true, deliveryMayHaveEscaped: false }
        : fixture.send(message);
    }
  });
  assert.deepEqual(fixture.claims, [1, 2]);
  assert.equal(fixture.released[0].attempted, true);
  assert.equal(result.deferred, 1);
  assert.equal(result.emailsSent, 1);
});

test('eski kaydın saat dilimi farkı iki ardışık İstanbul aralığını kapatmaz', async () => {
  const task = candidate(1, '2026-12-04');
  const fixture = deliveryFixture({ upcoming: [task], recipients: [recipient(task, 1)], legacy: new Map([[task.id, {
    LegacyStatus: 'SENT', LegacySlotKey: '2026-12-04|w10080|f60|s166', LegacyCreatedAt: '2026-12-03T18:10:00Z'
  }]]) });
  const accepted = [];
  for (const instant of ['2026-12-03T18:30:00Z', '2026-12-03T19:30:00Z']) {
    const clock = new Date(instant);
    const result = await deliverConsolidatedReminders(fixture.pool, settings, { now: clock, clockNow: () => clock, send: fixture.send });
    accepted.push(result.emailsSent);
  }
  assert.deepEqual(accepted, [0, 1]);
});

for (const phase of ['tarama', 'sahiplik', 'termin değişikliği']) {
  test(`gece yarısından önce eski termin kabulü ${phase} aşamasında doğru yorumlanır`, async () => {
    const task = candidate(1, '2026-12-04');
    const record = { LegacyStatus: phase === 'termin değişikliği' ? 'FAILED' : 'SENT',
      LegacySlotKey: '2026-12-04|w10080|f60|sdue', LegacyCreatedAt: '2026-12-03T20:59:30Z',
      ...(phase === 'termin değişikliği' ? { LegacyFailureCode: 'SLOT_CHANGED' } : {}) };
    const legacy = new Map(phase === 'sahiplik' ? [] : [[task.id, record]]);
    const fixture = deliveryFixture({ upcoming: [task], recipients: [recipient(task, 1)], legacy,
      onClaim() { if (phase === 'sahiplik') legacy.set(task.id, record); } });
    const clock = new Date('2026-12-03T21:05:00Z');
    const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { now: clock, clockNow: () => clock, send: fixture.send });
    assert.equal(outcome.emailsSent, phase === 'termin değişikliği' ? 1 : 0);
    if (phase === 'sahiplik') assert.equal(outcome.claimSkippedReasons.ALREADY_SENT, 1);
  });
}

for (const [lag, accepted, description] of [
  [250, 2, 'ilk ilke bütçenin yarısını aşınca iki ilke de tamamlanır'],
  [650, 1, 'ortak süreyi aşan ilke diğer ilkenin tamamlanan sayfasını engellemez']
]) {
  test(description, async (t) => {
    const original = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback, ms === 25000 ? 450 : ms, ...args));
    const overdue = candidate(1), upcoming = candidate(2, '2026-12-04');
    const phases = [];
    const fixture = deliveryFixture({ overdue: [overdue], upcoming: [upcoming],
      recipients: [recipient(overdue, 1), recipient(upcoming, 2)], async onCandidates(late) {
        phases.push(late);
        if (!late) await wait(lag);
      } });
    const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
    assert.deepEqual(phases, [false, true]);
    assert.equal(outcome.emailsSent, accepted);
    assert.equal(outcome.scanIncomplete, accepted === 1);
    if (accepted === 1) assert.equal(outcome.reason, 'REMINDER_SCAN_TIMEOUT');
  });
}

test('bekleyen ilke diğer ilkenin sonraki sayfalarını durdurmaz', async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback, ms === 25000 ? 400 : ms, ...args));
  const overdue = Array.from({ length: 501 }, (_, i) => candidate(i + 1));
  const fixture = deliveryFixture({ overdue, recipients: [recipient(overdue[500], 1)], async onCandidates(late) {
    if (!late) await wait(600);
  } });
  const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.equal(outcome.reason, 'REMINDER_SCAN_TIMEOUT');
  assert.equal(outcome.evaluated, 501);
  assert.equal(outcome.emailsSent, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 501/);
});

test('tek boş SQL bağlantısında ilk ilke süreyi paylaşır ve kalan sürede devam eder', async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback,
    ms === 25000 ? 800 : ms === 12500 ? 400 : ms, ...args));
  const overdue = candidate(1), upcoming = candidate(2, '2026-12-04');
  const phases = [];
  const fixture = deliveryFixture({ overdue: [overdue], upcoming: [upcoming],
    recipients: [recipient(overdue, 1), recipient(upcoming, 2)], async onCandidates(late) {
      phases.push(late);
      if (!late) await wait(phases.length === 1 ? 1100 : 50);
    } });
  const pool = { ...fixture.pool, borrowed: 9, pending: 0, config: { pool: { max: 10 } } };
  const outcome = await deliverConsolidatedReminders(pool, settings, { ...run, send: fixture.send });
  assert.deepEqual(phases, [false, true, false]);
  assert.equal(outcome.emailsSent, 2);
  assert.equal(outcome.scanIncomplete, false);
});

test('sonraki SQL sayfası hata verirse ilk sayfanın adayları ve gönderimi korunur', async () => {
  const upcoming = Array.from({ length: 510 }, (_, i) => candidate(i + 1, '2026-12-04'));
  const [task] = upcoming;
  const fixture = deliveryFixture({ upcoming, recipients: [recipient(task, 1)], onCandidates(overdue, params) {
    if (!overdue && params.cursorId) throw new Error('Sentetik aday sorgusu hatası');
  } });
  const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.equal(outcome.reason, 'DATABASE_QUERY_FAILED');
  assert.equal(outcome.scanIncomplete, true);
  assert.equal(outcome.evaluated, 500);
  assert.equal(outcome.emailsSent, 1);
});

test('ilke sırası değiştiğinde SQL hatası ve tarama zaman aşımı birlikte raporlanır', async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback, [10000, 25000].includes(ms) ? 90 : ms, ...args));
  for (const failingPhase of [false, true]) {
    const phases = [];
    const fixture = deliveryFixture({ async onCandidates(overdue) {
      phases.push(overdue);
      if (overdue === failingPhase) throw new Error('Sentetik ilke sorgusu hatası');
      await wait(170);
    } });
    const delivered = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
    const simulated = await simulateReminderRun(fixture.pool, settings, now);
    assert.deepEqual(phases, [false, true, false, true]);
    for (const outcome of [delivered, simulated]) {
      assert.equal(outcome.reason, 'DATABASE_QUERY_FAILED');
      assert.equal(outcome.scanIncomplete, true);
      assert.deepEqual(outcome.failureCodes, { DATABASE_QUERY_FAILED: 1, REMINDER_SCAN_TIMEOUT: 1 });
    }
  }
});

test('hazırlanamayan altı bin görev sonraki geçerli alıcının görev kotasını tüketmez', async () => {
  const overdue = Array.from({ length: 6001 }, (_, i) => candidate(i + 1));
  const recipients = overdue.map((task, i) => recipient(task, i < 6000 ? 1 : 2, i < 6000 ? 'Uzun alıcı adı '.repeat(6) : 'Deniz'));
  const fixture = deliveryFixture({ overdue, recipients });
  const outcome = await deliverConsolidatedReminders(fixture.pool, { ...settings, consolidatedSubject: '{{recipient_name}}'.repeat(22) },
    { ...run, send: fixture.send });
  assert.deepEqual(fixture.claims, [2]);
  assert.equal(outcome.evaluated, 6001);
  assert.equal(outcome.deliverableTasks, 1);
  assert.equal(outcome.emailsSent, 1);
});

test('aynı alıcının hazırlanamadığı sayfalar tek başarısız ileti sayılır', async () => {
  const overdue = Array.from({ length: 1001 }, (_, i) => candidate(i + 1));
  const recipients = overdue.map((task) => recipient(task, 1, 'Uzun alıcı adı '.repeat(6)));
  const fixture = deliveryFixture({ overdue, recipients });
  const result = await deliverConsolidatedReminders(fixture.pool, { ...settings, consolidatedSubject: '{{recipient_name}}'.repeat(22) },
    { ...run, send: fixture.send });
  assert.equal(result.failed, 1);
  assert.equal(result.failureCodes.REMINDER_RENDER_TOO_LARGE, 1);
  assert.equal(result.skippedReasons.REMINDER_RENDER_TOO_LARGE, 1001);
});

for (const [phase, due, policy, repetitions, description] of [
  ['overdue', '2026-12-02', { automaticEnabled: false }, 27, 'yalnız gecikme ilkesi açıkken uzun özet kotayı tüketmez'],
  ['upcoming', '2026-12-03', { overdueEnabled: false, windowValue: 1, windowUnit: 'hour', windowMinutes: 60 }, 23,
    'dar yaklaşma penceresinde yalnız bugün terminli görevlerin uzun özeti kotayı tüketmez']
]) {
  test(description, async () => {
    const tasks = Array.from({ length: 6001 }, (_, i) => candidate(i + 1, due));
    const recipients = tasks.map((task, i) => i < 6000 ? recipient(task, 1, 'Uzun bir alıcı adı '.repeat(10)) : recipient(task, 2));
    const fixture = deliveryFixture({ [phase]: tasks, recipients });
    const configured = { ...settings, ...policy, consolidatedSubject: '{{summary}}'.repeat(repetitions) + '{{recipient_name}}' };
    const simulated = await simulateReminderRun(fixture.pool, configured, now);
    const delivered = await deliverConsolidatedReminders(fixture.pool, configured, { ...run, send: fixture.send });
    assert.deepEqual(fixture.claims, [2]);
    assert.equal(simulated.expectedEmails, 1);
    for (const result of [simulated, delivered]) {
      assert.equal(result.evaluated, 6001);
      assert.equal(result.deliverableTasks, 1);
      assert.equal(result.skippedReasons.REMINDER_RENDER_TOO_LARGE, 6000);
      assert.equal(result.scanIncomplete, false);
    }
    assert.equal(delivered.emailsSent, 1);
    assert.equal(delivered.failureCodes.REMINDER_RENDER_TOO_LARGE, 1);
  });
}

test('tek başına taşan görev karma kategorili birleşik iletiye dahil edilir', async () => {
  const earlier = candidate(1, '2026-12-04'), later = candidate(2);
  const fixture = deliveryFixture({ upcoming: [earlier], overdue: [later], recipients: [recipient(earlier, 1), recipient(later, 1)] });
  const longSubject = '{{summary}}'.repeat(26);
  assert.equal(renderConsolidatedReminder({ subject: longSubject }, { tasks: [earlier], today: '2026-12-03' }).ok, false);
  const configured = { ...settings, consolidatedSubject: longSubject };
  const simulated = await simulateReminderRun(fixture.pool, configured, now);
  const result = await deliverConsolidatedReminders(fixture.pool, configured, { ...run, send: fixture.send });
  assert.equal(simulated.expectedEmails, 1);
  assert.equal(simulated.associations, 2);
  assert.equal(result.emailsSent, 1);
  assert.equal(result.associations, 2);
  assert.equal(result.failed, 0);
  assert.equal(result.skippedReasons.REMINDER_RENDER_TOO_LARGE, undefined);
  assert.match(fixture.captured[0].text, /Deneme görevi 1/);
  assert.match(fixture.captured[0].text, /Deneme görevi 2/);
});

test('kabulleri tamamlanmış eski kayıt benzetimde birleştirilmiş ileti hakkı tüketmez', async () => {
  const newer = candidate(1);
  const older = candidate(2, '2026-12-04');
  const legacyAddress = '201@example.test';
  const fixture = deliveryFixture({ overdue: [newer], upcoming: [older], recipients: [
    ...Array.from({ length: 200 }, (_, i) => recipient(newer, i + 1)), recipient(older, 201)
  ], legacy: new Map([[older.id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING',
    LegacyRecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients([legacyAddress]), ['2']) }]]) });
  const simulated = await simulateReminderRun(fixture.pool, settings, now);
  assert.equal(simulated.settingsVersion, settings.rowVersion);
  assert.equal(simulated.legacyResumable, 1);
  assert.equal(simulated.expectedEmails, 200);
  assert.equal(simulated.deferred, 0);
});

for (const pending of [false, true]) {
  test(pending ? 'bağlantı yoklaması yalnız SMTP gereken kayıtları erteler' : 'yalnız eski kabul kapanışı varsa bağlantı yoklanmaz', async () => {
    const tasks = [candidate(1, '2026-12-04'), ...(pending ? [candidate(2, '2026-12-04'), candidate(3, '2026-12-04')] : [])];
    const [completed, waiting, unknown] = tasks;
    const legacyRow = (digest) => ({ LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest });
    const digest = (sicil, state) => writeRecipientProgress(orderAndFingerprintRecipients([`${sicil}@example.test`]), [state]);
    const legacy = new Map([[completed.id, legacyRow(digest(1, '2'))]]);
    if (pending) {
      legacy.set(waiting.id, legacyRow(digest(2, '0')));
      legacy.set(unknown.id, legacyRow(null));
    }
    const fixture = deliveryFixture({ upcoming: tasks, recipients: tasks.map((task, i) => recipient(task, i + 1)), legacy });
    let probes = 0;
    const closed = [];
    const result = await deliverConsolidatedReminders(fixture.pool, settings, {
      ...run, send: fixture.send,
      async verify() {
        probes += 1;
        return { ok: false, code: 'SMTP_CONNECTION_FAILED' };
      },
      async recoverLegacy(_executor, records, { budget }) {
        assert.equal(budget.remaining, 0);
        closed.push(...records.map(({ id }) => id));
        return { results: [{ taskId: completed.id, status: 'SENT', acceptedThisRun: 0 }] };
      }
    });
    assert.deepEqual(closed, [completed.id]);
    assert.equal(probes, pending ? 1 : 0);
    assert.equal(result.ok, !pending);
    assert.equal(result.reason, pending ? 'SMTP_CONNECTION_FAILED' : undefined);
    assert.equal(result.deferred, pending ? 1 : 0);
    assert.equal(result.legacyDeferredUnknown, pending ? 1 : 0);
    assert.equal(result.emailsSent, 0);
    assert.deepEqual(fixture.captured, []);
  });
}

test('eski kurtarma ayrılan süreyi doldursa da yeni alıcıya aynı turda sıra gelir', async (t) => {
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) =>
    timer(callback, ms > 30000 && ms <= 45000 ? 5 : ms, ...args));
  const old = candidate(1, '2026-12-04'), fresh = candidate(2);
  const legacy = new Map([[old.id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING',
    LegacyRecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']) }]]);
  const fixture = deliveryFixture({ upcoming: [old], overdue: [fresh], recipients: [recipient(old, 1), recipient(fresh, 2)], legacy });
  const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send,
    async recoverLegacy(_executor, pending, { signal, budget }) {
      assert.deepEqual(pending.map(({ id }) => id), [old.id]);
      budget.remaining -= 1;
      await wait(20);
      assert.equal(signal.aborted, true);
      return { reason: 'REMINDER_RUN_TIMEOUT', interrupted: true, deferred: 1 };
    }
  });
  assert.equal(outcome.reason, 'REMINDER_RUN_TIMEOUT');
  assert.equal(outcome.emailsSent, 1);
  assert.equal(outcome.deferred, 1);
  assert.deepEqual(fixture.captured.map(({ to }) => to[0]), ['2@example.test']);
});

test('SQL aşamasında elenen yeni grupların deneme kotası eski alıcılara kalır', async () => {
  const old = candidate(1, '2026-12-04');
  const fresh = Array.from({ length: 200 }, (_, index) => candidate(index + 2));
  const legacyAddresses = ['1@example.test', '501@example.test'];
  const legacy = new Map([[old.id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING',
    LegacyRecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(legacyAddresses), ['0', '0']) }]]);
  const fixture = deliveryFixture({ upcoming: [old], overdue: fresh, legacy,
    recipients: [recipient(old, 1), recipient(old, 501), ...fresh.map((item, index) => recipient(item, index + 2))],
    rejected: new Map(fresh.map((_item, index) => [index + 2, 'TASK_CHANGED']))
  });
  const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send,
    async recoverLegacy(_executor, pending, { budget }) {
      assert.deepEqual(pending.map(({ associations }) => associations), [2]);
      assert.equal(budget.remaining, 200);
      budget.remaining -= 2;
      return { results: [{ taskId: old.id, status: 'SENT', acceptedThisRun: 2 }] };
    }
  });
  assert.equal(fixture.claims.length, 200);
  assert.equal(outcome.emailsSent, 2);
  assert.equal(outcome.tasksSent, 1);
  assert.equal(outcome.deferred, 0);
});

test('eski alıcının geçici SMTP reddi birleşik yönetim sonucunda görünür', async () => {
  const task = candidate(1, '2026-12-04');
  const fixture = deliveryFixture({ upcoming: [task], recipients: [recipient(task, 1)], legacy: new Map([[task.id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING'
  }]]) });
  const result = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, send: fixture.send, recoverLegacy: async () => ({
      deferred: 1, failed: 0, interrupted: false, reason: 'SMTP_TEMPORARY_REJECTION',
      failureCodes: { SMTP_TEMPORARY_REJECTION: 1 },
      results: [{ taskId: task.id, status: 'PENDING', reason: 'SMTP_TEMPORARY_REJECTION', acceptedThisRun: 0 }]
    })
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'SMTP_TEMPORARY_REJECTION');
  assert.equal(result.failureCodes.SMTP_TEMPORARY_REJECTION, 1);
  assert.equal(result.emailsSent, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.deferred, 1);
  assert.equal(deliveryRunMessage(result).type, 'error');
});

test('geçici ret alan ilk yirmi eski görev sonraki sayfadaki bekleyen görevi engellemez', async () => {
  const upcoming = Array.from({ length: 501 }, (_, i) => candidate(i + 1, '2026-12-04'));
  const [healthy] = upcoming.slice(-1);
  const tasks = [...upcoming.slice(0, 20), healthy];
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const legacy = new Map(tasks.map(({ id }) => [id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING',
    LegacyCompletedAt: '2026-12-03T07:30:00Z', LegacyRecipientDigest: digest }]));
  const fixture = deliveryFixture({ upcoming, recipients: tasks.map((task) => recipient(task, 1)), legacy });
  const turns = [];
  const recoverLegacy = async (_executor, entries, { budget }) => {
    const accepted = entries.some(({ id }) => id === healthy.id);
    turns.push(entries.map(({ id }) => id));
    budget.remaining -= entries.length;
    for (const { id } of entries) legacy.get(id).LegacyCompletedAt = '2026-12-03T08:00:00Z';
    return { deferred: entries.length - Number(accepted),
      results: accepted ? [{ taskId: healthy.id, status: 'SENT', acceptedThisRun: 1 }] : [] };
  };
  const first = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send, recoverLegacy });
  const second = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send, recoverLegacy });
  assert.equal(first.evaluated, 501);
  assert.deepEqual(turns.map((entries) => entries.length), [20, 20]);
  assert.equal(turns[0].includes(healthy.id), false);
  assert.equal(turns[1][0], healthy.id);
  assert.equal(first.emailsSent, 0);
  assert.equal(second.emailsSent, 1);
  assert.equal(first.deferred, 21);
  assert.equal(second.deferred, 20);
});

test('MIME bölümleri aynı güncelleme talimatını içerir ve Unicode konu sağlam kalır', () => {
  const letter = 'a'.repeat(380);
  const options = { tasks: [candidate(1)], today: '2026-12-03', recipientName: 'b'.repeat(19) + '🌱' };
  const rendered = renderConsolidatedReminder({ subject: letter + '{{recipient_name}}' }, options);
  assert.equal(rendered.subject, letter + 'b'.repeat(19));
  for (const part of [rendered.html, rendered.text]) assert.match(part, /gerekli güncellemeleri MERGEN Rota üzerinden yapmanızı/);
  const preview = renderReminderPreview({ subject: '{{remaining_days}}' }, { mode: 'individual', scenario: 'today', now });
  assert.equal(preview.subject, '0');
});

test('tur sonundaki süre aşımı daha önceki kesin kabulün denetim hatasını saklar', async () => {
  const task = candidate(1);
  const fixture = deliveryFixture({ overdue: [task], recipients: [recipient(task, 1), recipient(task, 2)], failFinalization: true });
  const deadline = new AbortController();
  const result = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, signal: deadline.signal,
    async send({ to: [email] }) {
      if (email === '1@example.test') return { ok: true };
      deadline.abort();
      return { ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: false };
    }
  });
  assert.equal(result.reason, 'REMINDER_RUN_TIMEOUT');
  assert.equal(result.auditFailures, 1);
  assert.equal(result.failureCodes.REMINDER_AUDIT_FAILED, 1);
  assert.equal(result.emailsSent, 1);
});

for (const hasRemainingRecipient of [false, true]) {
  test(hasRemainingRecipient ? 'sonuç yazılırken süre dolduğunda ikinci alıcı ertelenir'
    : 'son kabul kaydedilirken süre dolduğunda tamamlanan toplu gönderim başarılı kalır', async () => {
    const task = candidate(1);
    const deadline = new AbortController();
    const recipients = [recipient(task, 1), ...(hasRemainingRecipient ? [recipient(task, 2)] : [])];
    const fixture = deliveryFixture({ overdue: [task], recipients, onFinalize: () => deadline.abort() });
    const result = await deliverConsolidatedReminders(fixture.pool, settings, {
      ...run, send: fixture.send, signal: deadline.signal, selectedIds: [task.id], trigger: 'BULK'
    });
    assert.deepEqual(fixture.claims, [1]);
    assert.equal(fixture.finalizations[0].status, 'SENT');
    assert.equal(result.emailsSent, 1);
    assert.equal(result.tasksSent, 1);
    assert.equal(result.failed, 0);
    assert.equal(result.auditFailures, 0);
    assert.equal(result.ok, !hasRemainingRecipient);
    assert.equal(result.deferred, Number(hasRemainingRecipient));
    assert.equal(result.partial, Number(hasRemainingRecipient));
    assert.equal(result.reason, hasRemainingRecipient ? 'REMINDER_RUN_TIMEOUT' : undefined);
    assert.equal(deliveryRunMessage(result).type, hasRemainingRecipient ? 'error' : 'success');
  });
}

test('toplu hız sınırının kalan süresi başka alıcılar işlendikten sonra hesaplanır', async (t) => {
  let wallClock = now.getTime();
  t.mock.method(Date, 'now', () => wallClock);
  const task = candidate(1);
  const fixture = deliveryFixture({ overdue: [task], recipients: [recipient(task, 1), recipient(task, 2)],
    rejected: new Map([[1, () => ({ Reason: 'MANUAL_REMINDER_RATE_LIMITED', RetryAfterSeconds: 300 })]]) });
  const result = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, selectedIds: [task.id], trigger: 'BULK', async send(message) {
      wallClock += 82000;
      return fixture.send(message);
    }
  });
  assert.equal(result.retryAfterSeconds, 218);
  assert.equal(result.emailsSent, 1);
});

test('birleşik tur birden çok kısmi eski teslimatın sayısını korur', async () => {
  const upcoming = [candidate(1, '2026-12-04'), candidate(2, '2026-12-04')];
  const fixture = deliveryFixture({ upcoming, recipients: upcoming.map((task) => recipient(task, 1)), legacy: new Map(upcoming.map((task) => [
    task.id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING' }
  ])) });
  const result = await deliverConsolidatedReminders(fixture.pool, settings, {
    ...run, send: fixture.send, recoverLegacy: async () => ({
      partial: 2, results: upcoming.map((task) => ({ status: 'SENT', taskId: task.id, acceptedThisRun: 1 }))
    })
  });
  assert.equal(result.partial, 2);
  assert.equal(result.tasksSent, 2);
});

const scheduledDeliverySettings = {
  ...normalizeReminderSettings({ automaticEnabled: true, overdueEnabled: true }),
  consolidationReady: true, rowVersion: settings.rowVersion
};

test('150 görev sınırında karma özete sığan görevler birlikte gönderilir', async () => {
  const upcoming = Array.from({ length: 150 }, (_, index) => candidate(index + 1, '2026-12-04'));
  const overdue = candidate(151);
  const fixture = deliveryFixture({
    upcoming, overdue: [overdue], recipients: [...upcoming, overdue].map((item) => recipient(item, 1))
  });
  const settings = { ...scheduledDeliverySettings, consolidatedSubject: '{{summary}}'.repeat(26) };
  const simulation = await simulateReminderRun(fixture.pool, settings, now);
  assert.equal(simulation.expectedEmails, 1);
  assert.equal(simulation.deferred, 1);
  const result = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 150);
  assert.equal(result.deferred, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 151/);
});

test('bir saatlik pencere İstanbul öğleninde yarını sorgulamadan termin gününü tarar', async () => {
  const sameDay = candidate(1, '2026-12-03');
  const nextDay = candidate(2, '2026-12-04');
  const fixture = deliveryFixture({
    upcoming: [nextDay, sameDay], recipients: [recipient(nextDay, 1), recipient(sameDay, 1)]
  });
  const settings = { ...scheduledDeliverySettings, ...normalizeReminderSettings({ automaticEnabled: true, windowValue: 1, windowUnit: 'hour' }) };
  const result = await simulateReminderRun(fixture.pool, settings, new Date('2026-12-03T08:00:00Z'));
  assert.equal(result.evaluated, 1);
  assert.equal(result.eligibleTasks, 1);
  assert.equal(result.expectedEmails, 1);
});

test('sayfalar arasında sırası değişen görev yalnız bir kez sayılır', async () => {
  const upcoming = Array.from({ length: 501 }, (_, index) => candidate(index + 1, '2026-12-04'));
  const taskAttempts = new Map();
  const fixture = deliveryFixture({
    upcoming, recipients: upcoming.map((item) => recipient(item, 1)), taskAttempts,
    onCandidates: (_late, { cursorId }) => {
      if (cursorId) taskAttempts.set(upcoming[0].id, '2026-12-03T01:00:00.000Z');
    }
  });
  const result = await simulateReminderRun(fixture.pool, scheduledDeliverySettings, now);
  assert.equal(result.evaluated, 501);
  assert.equal(result.eligibleTasks, 501);
  assert.equal(result.deliverableTasks, 501);
  assert.equal(result.associations, 501);
});

test('işlenmiş görev başka Sicile ait eşleşmeyi engellemez', async () => {
  const overdue = candidate(1);
  const slot = evaluateConsolidatedReminder(overdue, scheduledDeliverySettings, now).slotKey;
  const fixture = deliveryFixture({
    overdue: [overdue], recipients: [recipient(overdue, 1), recipient(overdue, 2)],
    processed: new Set([reminderOccurrenceKey(overdue.id, 1, slot)])
  });
  const result = await deliverConsolidatedReminders(fixture.pool, scheduledDeliverySettings, { ...run, send: fixture.send });
  assert.equal(result.alreadyProcessed, 1);
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['2@example.test']]);
});

test('ilk aday sayfası sorumlusuz ve tamamlanmış eski işlerden önce denenmemiş görevi içerir', async () => {
  const skipped = Array.from({ length: 1000 }, (_, index) => candidate(index + 1, '2026-12-03'));
  const fresh = candidate(1001, '2026-12-03');
  const legacy = new Map(skipped.slice(0, 500).map(({ id }) => [id, {
    LegacyStatus: 'SENT', LegacyCreatedAt: '2026-12-03T01:00:00.000Z', LegacyCompletedAt: '2026-12-03T01:00:01.000Z'
  }]));
  const fixture = deliveryFixture({
    upcoming: [...skipped, fresh], legacy,
    recipients: [...skipped.slice(0, 500), fresh].map((item) => recipient(item, 1)),
    onCandidates: (_late, { cursorId }) => { if (cursorId) throw new Error('Sonraki sayfa alınamadı.'); }
  });
  const settings = { ...scheduledDeliverySettings, overdueEnabled: false };
  const result = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.equal(result.scanIncomplete, true);
  assert.equal(result.emailsSent, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 1001/);
});

test('ertelenen eski görev diğer alıcıların gönderimini durdurmaz', async () => {
  const legacyTask = candidate(1, '2026-12-04');
  const fresh = candidate(2);
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const legacy = new Map([[legacyTask.id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest
  }]]);
  const fixture = deliveryFixture({
    upcoming: [legacyTask], overdue: [fresh], recipients: [recipient(legacyTask, 1), recipient(fresh, 2)], legacy
  });
  const result = await deliverConsolidatedReminders(fixture.pool, scheduledDeliverySettings, { ...run, send: fixture.send,
    recoverLegacy: async () => ({
      ok: false, reason: 'RECIPIENT_PROGRESS_LIMIT', deferred: 1, failed: 1,
      failureCodes: { RECIPIENT_PROGRESS_LIMIT: 1 },
      results: [{ taskId: legacyTask.id, status: 'PENDING', reason: 'RECIPIENT_PROGRESS_LIMIT',
        deferredFailureCode: 'RECIPIENT_PROGRESS_LIMIT' }]
    })
  });
  assert.equal(result.ok, false);
  assert.equal(result.failed, 1);
  assert.equal(result.deferred, 1);
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(result.failureCodes, { RECIPIENT_PROGRESS_LIMIT: 1 });
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['2@example.test']]);
});

test('adresi olmayan atanmış adaylar daha önce bildirilen gönderilebilir görevi ilk sayfadan çıkarmaz', async () => {
  const addressless = Array.from({ length: 501 }, (_, i) => candidate(i + 1, '2026-12-03'));
  const ready = candidate(502, '2026-12-03');
  const fixture = deliveryFixture({
    upcoming: [...addressless, ready],
    recipients: [...addressless.map((item) => ({ ...recipient(item, 1), email: '' })), recipient(ready, 2)],
    taskAttempts: new Map([[ready.id, '2026-12-02T14:00:00.000Z']]),
    onCandidates: (_late, { cursorId }) => { if (cursorId) throw new Error('Sonraki sayfa alınamadı.'); }
  });
  const result = await deliverConsolidatedReminders(fixture.pool, { ...scheduledDeliverySettings, overdueEnabled: false },
    { ...run, send: fixture.send });
  assert.equal(result.scanIncomplete, true);
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['2@example.test']]);
  assert.equal(result.skippedReasons.NO_EMAIL, 499);
});

test('ilk ileti bütçesindeki görevler değişirse sonraki uygun aday aynı turda gönderilir', async () => {
  const tasks = Array.from({ length: 151 }, (_, i) => candidate(i + 1, '2026-12-03'));
  const claims = [];
  const fixture = deliveryFixture({
    upcoming: tasks,
    recipients: tasks.map((item) => recipient(item, 1)),
    onClaim: ({ tasks: payload }) => claims.push(JSON.parse(payload)),
    rejected: new Map([[1, (batch) => claims.length === 1
      ? { Reason: 'TASK_CHANGED', Blocked: batch.map(({ id }) => ({ TaskId: id })) } : null]])
  });
  const result = await deliverConsolidatedReminders(fixture.pool, scheduledDeliverySettings, { ...run, send: fixture.send });
  assert.equal(claims[0].length, 150);
  assert.deepEqual(claims[1].map(({ id }) => id), [tasks.at(-1).id]);
  assert.equal(result.claimSkippedReasons.TASK_CHANGED, 150);
  assert.equal(result.deferred, 0);
  assert.equal(result.emailsSent, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 151/);
});

test('toplu gönderimin tek denemesi geçici SMTP kesintisinde doğru gerekçeyle ertelenir', async () => {
  const item = candidate(1);
  const fixture = deliveryFixture({ overdue: [item], recipients: [recipient(item, 1)] });
  const result = await deliverConsolidatedReminders(fixture.pool, scheduledDeliverySettings, {
    ...run, selectedIds: [item.id], trigger: 'BULK',
    send: async () => ({ ok: false, code: 'SMTP_CONNECTION_FAILED', recipientInterrupted: true, deliveryMayHaveEscaped: false })
  });
  assert.equal(result.reason, 'SMTP_TEMPORARY_REJECTION');
  assert.equal(result.deferred, 1);
  assert.equal(result.emailsSent, 0);
  assert.equal(result.failureCodes.SMTP_TEMPORARY_REJECTION, 1);
});

test('tarama ve son render farklı alıcılarda başarısızsa her ikisi hata kodunda sayılır', async () => {
  const scanFailure = candidate(1);
  const renderFailure = { ...candidate(2), task: 'A'.repeat(390000) };
  const ready = candidate(3);
  const fixture = deliveryFixture({
    overdue: [scanFailure, renderFailure, ready],
    recipients: [recipient(scanFailure, 1, 'Uzun alıcı adı '.repeat(6)), recipient(renderFailure, 2), recipient(ready, 3)]
  });
  const result = await deliverConsolidatedReminders(fixture.pool, {
    ...scheduledDeliverySettings, automaticEnabled: false, consolidatedSubject: '{{recipient_name}}'.repeat(22)
  }, { ...run, send: fixture.send });
  assert.equal(result.failed, 2);
  assert.equal(result.failureCodes.REMINDER_RENDER_TOO_LARGE, 2);
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['3@example.test']]);
});

test('atanan sorumlu kalmadığında kesin kabullü eski kayıt SMTP olmadan kurtarmaya alınır', async () => {
  const item = candidate(1, '2026-12-03');
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['a@example.test', 'b@example.test']), ['2', '2']);
  const fixture = deliveryFixture({ upcoming: [item], legacy: new Map([[item.id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest, LegacyRecipientCount: 2
  }]]) });
  const result = await deliverConsolidatedReminders(fixture.pool, scheduledDeliverySettings, {
    ...run, send: () => assert.fail('SMTP çağrılmamalıdır'), verify: () => assert.fail('SMTP doğrulaması gerekmemelidir'),
    recoverLegacy: async (_executor, tasks, { budget }) => {
      assert.deepEqual(tasks.map(({ id, associations }) => ({ id, associations })), [{ id: item.id, associations: 0 }]);
      assert.equal(budget.remaining, 0);
      return { results: [{ status: 'SENT', recipientCount: 2, acceptedThisRun: 0 }] };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.emailsSent, 0);
});
