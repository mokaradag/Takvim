import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { deliveryFixture } from './helpers/consolidatedReminderFixture.mjs';
import { normalizeReminderSettings } from '../src/domain/reminders/reminderPolicy.js';
import { renderConsolidatedReminder } from '../src/domain/reminders/consolidatedReminderTemplate.js';
import { renderReminderPreview } from '../src/domain/reminders/reminderPreview.js';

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

test('yaklaşan tarama süresini tükettiğinde geciken ilke aynı bütçe içinde ilerler', async (t) => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback, ms === 12500 ? 15 : ms, ...args));
  const task = candidate(1);
  const phases = [];
  const fixture = deliveryFixture({ overdue: [task], recipients: [recipient(task, 1)], async onCandidates(overdue) {
    phases.push(overdue);
    if (!overdue) await wait(250);
  } });
  const outcome = await deliverConsolidatedReminders(fixture.pool, settings, { ...run, send: fixture.send });
  assert.deepEqual(phases, [false, true]);
  assert.equal(outcome.reason, 'REMINDER_SCAN_TIMEOUT');
  assert.equal(outcome.emailsSent, 1);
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

test('MIME bölümleri aynı güncelleme talimatını içerir ve Unicode konu sağlam kalır', () => {
  const letter = 'a'.repeat(380);
  const options = { tasks: [candidate(1)], today: '2026-12-03', recipientName: 'b'.repeat(19) + '🌱' };
  const rendered = renderConsolidatedReminder({ subject: `${letter}{{recipient_name}}` }, options);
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
