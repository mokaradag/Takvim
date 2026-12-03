import test from 'node:test';
import assert from 'node:assert/strict';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import {
  evaluateConsolidatedReminder, normalizeReminderSettings, reminderCalendarTiming
} from '../src/domain/reminders/reminderPolicy.js';
import {
  MAX_CONSOLIDATED_EMAIL_TASKS, renderConsolidatedReminder
} from '../src/domain/reminders/consolidatedReminderTemplate.js';
import { renderReminderPreview } from '../src/domain/reminders/reminderPreview.js';

registerServerOnlyShim();
const { planRecipientReminders } = await import('../src/server/reminders/consolidatedReminderService.js');
const id = (index) => `a0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const task = (index, targetFinish = '2026-12-02', priority = 'medium') => ({
  id: id(index), task: `Deneme görevi ${index}`, targetFinish, projectCode: 'MR-23', projectName: 'Kalite',
  priority, status: 'in-progress', category: 'OVERDUE', slotKey: `${targetFinish}|o1|s0`
});
const member = (item, sicil, address = `${sicil}@example.test`) => ({
  taskId: item.id, sicil, name: `Deneme ${sicil}`, username: String(sicil), email: address
});

test('gecikme sabah başlar, Türkiye takvim gününü esas alır ve yükseltmede kapalıdır', () => {
  const overdue = task(1);
  const before = new Date('2026-12-03T05:59:59Z');
  const after = new Date('2026-12-03T06:00:00Z');
  const defaults = normalizeReminderSettings({ automaticEnabled: true });
  const active = normalizeReminderSettings({ overdueEnabled: true });
  assert.equal(evaluateConsolidatedReminder(overdue, defaults, after).reason, 'OVERDUE_DISABLED');
  assert.equal(evaluateConsolidatedReminder(overdue, active, before).reason, 'BEFORE_OVERDUE_TIME');
  assert.equal(evaluateConsolidatedReminder(overdue, active, after).slotKey, '2026-12-02|o1|s0');
  assert.equal(evaluateConsolidatedReminder(overdue, active, new Date('2026-12-03T18:45:00Z')).slotKey, '2026-12-02|o1|s0');
  assert.equal(evaluateConsolidatedReminder(task(2, '2026-12-03'), active, new Date('2026-12-02T21:30:00Z')).category, 'TODAY');
  assert.equal(evaluateConsolidatedReminder(task(2, '2026-12-03'), active, after).eligible, false);
  assert.deepEqual(reminderCalendarTiming('2026-02-30', '2026-03-03'), { category: 'UNDATED', daysLate: null });
});

test('gecikme aralığı yeni terminle değişir, tamamlanan ve iptal edilen görevler elenir', () => {
  const settings = normalizeReminderSettings({ overdueEnabled: true, overdueFrequencyDays: 3 });
  const runs = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map((day) => new Date(`${day}T06:00Z`));
  assert.deepEqual(runs.map((now) => evaluateConsolidatedReminder(task(1), settings, now).slotKey),
    ['2026-12-02|o3|s0', '2026-12-02|o3|s0', '2026-12-02|o3|s0', '2026-12-02|o3|s1']);
  for (const status of ['done', 'cancelled']) {
    assert.equal(evaluateConsolidatedReminder({ ...task(1), status }, settings, runs[0]).eligible, false);
  }
  assert.equal(evaluateConsolidatedReminder(task(1, '2026-12-09'), settings, runs[0]).eligible, false);
  assert.notEqual(evaluateConsolidatedReminder(task(1, '2026-11-30'), settings, runs[0]).slotKey, '2026-12-02|o3|s0');
});

test('yirmi beş eşleşme beş ayrı kimliğe ve yalnızca kendi görevlerine ayrılır', () => {
  const tasks = [], recipients = [];
  let next = 1;
  for (const [index, count] of [8, 6, 5, 4, 2].entries()) {
    for (let i = 0; i < count; i += 1) {
      const item = task(next++);
      tasks.push(item);
      recipients.push(member(item, index + 1));
    }
  }
  const plan = planRecipientReminders(tasks, recipients, []);
  assert.equal(plan.summary.expectedEmails, 5);
  assert.equal(plan.summary.associations, 25);
  assert.deepEqual(plan.groups.map((group) => group.tasks.length), [8, 6, 5, 4, 2]);
  for (const group of plan.groups) assert.deepEqual(group.tasks.map((item) => item.id),
    recipients.filter((item) => item.sicil === group.sicil).map((item) => item.taskId));
});

test('ortak posta kutusu engellenir; işlenmiş aralık farklı sorumlunun görevini susturmaz', () => {
  const [a, b, c] = [task(1), task(2), task(3)];
  const plan = planRecipientReminders([a, b, c], [
    member(a, 1, 'ortak@example.test'), member(b, 2, 'ORTAK@example.test'),
    member(c, 3), member(c, 4), member(b, 5, 'bozuk-adres')
  ], [{ id: c.id, sicil: 3, recorded: true }]);
  assert.deepEqual(plan.groups.map((group) => group.sicil), [4]);
  assert.equal(plan.summary.alreadyProcessed, 1);
  assert.equal(plan.summary.skippedReasons.SHARED_MAILBOX, 2);
  assert.equal(plan.summary.skippedReasons.INVALID_EMAIL, 1);
});

test('eski kalıcı ilerleme, birleştirilmiş sıfırdan gönderim yerine korunur', () => {
  const a = task(1), b = task(2);
  const plan = planRecipientReminders([a, b], [member(a, 1), member(a, 2), member(b, 1)], [
    { id: a.id, sicil: 1, legacyStatus: 'PENDING', legacyFailureCode: 'RECIPIENTS_PENDING' },
    { id: a.id, sicil: 2, legacyStatus: 'PENDING', legacyFailureCode: 'RECIPIENTS_PENDING' }
  ]);
  assert.deepEqual(plan.groups[0].tasks.map((item) => item.id), [b.id]);
  assert.deepEqual(plan.legacy.map((item) => item.id), [a.id]);
});

test('karma ileti tarih ve öncelik sırasını, güvenli bağlantıları ve düz metni korur', () => {
  const tasks = [task(4, '2026-12-08'), task(3, '2026-12-03'), task(2, '2026-12-01', 'critical'),
    { ...task(1, '2026-11-30'), task: '<b>Uzun görev adı</b>' }, task(5, '2026-12-01', 'low')];
  const message = renderConsolidatedReminder({ body: '<p>{{recipient_name}}</p><script>alert(1)</script><a href="javascript:1">Rehber</a>' }, {
    tasks, recipientName: 'Deniz <script>', today: '2026-12-03', link: 'https://rota.example.test/rota/'
  });
  assert.equal(message.ok, true);
  assert.equal(message.categoryMask, 7);
  assert.match(message.html, /Geciken Görevler/);
  assert.match(message.html, /Bugün Terminli Görevler/);
  assert.match(message.html, /Termini Yaklaşan Görevler/);
  assert.match(message.html, /&lt;b&gt;Uzun görev adı&lt;\/b&gt;/);
  assert.doesNotMatch(message.html, /<script|javascript:/i);
  assert.match(message.html, /gorunum=gorevler&amp;gorev=a0000000/);
  assert.match(message.text, /30\.11\.2026/);
  assert.ok(message.text.indexOf('Uzun görev adı') < message.text.indexOf('Deneme görevi 2'));
  assert.ok(message.text.indexOf('Deneme görevi 2') < message.text.indexOf('Deneme görevi 5'));
  assert.equal((message.html.match(/Deneme görevi 4/g) || []).length, 1);
});

test('hacim sınırında kalan görevler belirtilir ve şablon tanınmayan yer tutucuları gösterir', () => {
  const tasks = Array.from({ length: MAX_CONSOLIDATED_EMAIL_TASKS + 1 }, (_, index) => task(index + 1));
  const plan = planRecipientReminders(tasks, tasks.map((item) => member(item, 1)), []);
  assert.equal(plan.summary.deferred, 1);
  assert.equal(plan.summary.expectedEmails, 1);
  assert.equal(renderConsolidatedReminder({}, { tasks, today: '2026-12-03' }).ok, false);
  const sample = renderReminderPreview({ consolidatedBody: '<p>{{bilinmeyen}} {{overdue_count}}</p>' }, {
    now: new Date('2026-12-03T10:00Z'), scenario: 'mixed'
  });
  assert.deepEqual(sample.unknownPlaceholders, ['bilinmeyen']);
  for (const section of ['Geciken Görevler', 'Bugün Terminli Görevler', 'Termini Yaklaşan Görevler']) {
    assert.ok(sample.text.includes(section));
  }
});

const { deliverConsolidatedReminders, simulateReminderRun } = await import('../src/server/reminders/consolidatedReminderService.js');
const { loadReminderSettings } = await import('../src/server/reminders/reminderStore.js');
const { OVERDUE_REMINDER_PAGE_SQL, UPCOMING_REMINDER_PAGE_SQL, SELECTED_REMINDER_TASKS_SQL } =
  await import('../src/server/reminders/consolidatedReminderQueries.js');
const { deliveryRunMessage } = await import('../src/features/reminders/deliveryRunPresentation.js');
const NOW = new Date('2026-12-03T08:00:00Z');
const activeSettings = {
  ...normalizeReminderSettings({ automaticEnabled: true, overdueEnabled: true }),
  consolidationReady: true, rowVersion: '0x0000000000000001'
};

function deliveryFixture({ upcoming = [], overdue = [], recipients, processed = new Set(), rejected = new Map() }) {
  const candidates = [...upcoming, ...overdue];
  const claims = [];
  const finalizations = [];
  const captured = [];
  const candidateRow = ({ id: taskId, task: title, targetFinish, status, priority, projectCode, projectName }) => ({
    TaskId: taskId, ProjectId: id(99999), Title: title, TargetFinish: targetFinish, Status: status, Priority: priority,
    ProjectCode: projectCode, ProjectName: projectName, TaskVersion: '0x0000000000000001', ProjectVersion: '0x0000000000000001'
  });
  function resultRows(statement, params) {
    if (statement === UPCOMING_REMINDER_PAGE_SQL || statement === OVERDUE_REMINDER_PAGE_SQL) {
      const phase = statement === UPCOMING_REMINDER_PAGE_SQL ? upcoming : overdue;
      const offset = params.cursorId ? phase.findIndex(({ id: taskId }) => taskId === params.cursorId) + 1 : 0;
      return phase.slice(offset, offset + params.limit).map(candidateRow);
    }
    if (statement === SELECTED_REMINDER_TASKS_SQL) {
      const ids = JSON.parse(params.ids);
      return candidates.filter(({ id: taskId }) => ids.includes(taskId)).map(candidateRow);
    }
    if (params.occurrences) {
      return JSON.parse(params.occurrences).filter(({ id: taskId }) => processed.has(taskId))
        .map(({ id: taskId, sicil }) => ({ TaskId: taskId, Sicil: sicil, Recorded: 1 }));
    }
    if (params.ids) {
      const ids = new Set(JSON.parse(params.ids));
      return recipients.filter(({ taskId }) => ids.has(taskId)).map(({ taskId, sicil, name, username, email }) => ({
        TaskId: taskId, Sicil: sicil, Name: name, Username: username, Email: email
      }));
    }
    if (params.tasks) {
      claims.push(params.sicil);
      const reason = rejected.get(params.sicil);
      return [reason ? { Reason: reason } : { MessageId: claims.length }];
    }
    assert.ok(params.messageId, 'Sahiplenilen ileti kapatılmalı');
    finalizations.push({ id: params.messageId, status: params.status });
    return [];
  }
  return {
    claims, finalizations, captured,
    pool: {
      request() {
        const params = {};
        return {
          input(name, type, value) { params[name] = value; },
          async query(statement) { return { recordset: resultRows(statement, params) }; }
        };
      }
    },
    async send(message) {
      captured.push(message);
      return { ok: true };
    }
  };
}

test('altı binden fazla işlenmiş görev yeni gecikmeyi veya yaklaşan görevi engellemez', async () => {
  const previous = Array.from({ length: 6001 }, (_, i) => task(i + 1));
  const fresh = task(6002, '2026-11-29');
  const dueToday = task(6003, '2026-12-03');
  const fixture = deliveryFixture({
    upcoming: [dueToday], overdue: [...previous, fresh], processed: new Set(previous.map(({ id: taskId }) => taskId)),
    recipients: [...previous, fresh, dueToday].map((item) => member(item, 1))
  });
  const plan = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  assert.equal(plan.ok, true);
  assert.equal(plan.evaluated, 6003);
  assert.equal(plan.alreadyProcessed, 6001);
  assert.equal(plan.expectedEmails, 1);
  assert.deepEqual(fixture.claims, []);
  assert.deepEqual(fixture.captured, []);
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, { now: NOW, clockNow: () => NOW, send: fixture.send });
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 2);
  assert.deepEqual(fixture.claims, [1]);
  assert.match(fixture.captured[0].text, /Deneme görevi 6002/);
  assert.match(fixture.captured[0].text, /Deneme görevi 6003/);
  assert.doesNotMatch(fixture.captured[0].text, /Deneme görevi 6001/);
});

test('ilk ileti kabul edildikten sonra süre dolarsa sonraki eşleşme ertelenir ve tur başarısızdır', async () => {
  const tasks = [task(1), task(2)];
  const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item, i) => member(item, i + 1)) });
  const timer = new AbortController();
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, {
    now: NOW, clockNow: () => NOW, signal: timer.signal,
    async send(message) {
      const sent = await fixture.send(message);
      timer.abort();
      return sent;
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'REMINDER_RUN_TIMEOUT');
  assert.equal(result.emailsSent, 1);
  assert.equal(result.sent, 1);
  assert.equal(result.deferred, 1);
  assert.equal(result.partial, 1);
  assert.deepEqual(fixture.claims, [1]);
  assert.deepEqual(fixture.finalizations, [{ id: 1, status: 'SENT' }]);
});

test('toplu gönderimde hız sınırı ve alıcı değişikliği kısmi sonuca gerekçeleriyle yansır', async () => {
  const tasks = [task(1), task(2), task(3)];
  const fixture = deliveryFixture({
    overdue: tasks, recipients: tasks.map((item, i) => member(item, i + 1)),
    rejected: new Map([[2, 'MANUAL_REMINDER_RATE_LIMITED'], [3, 'RECIPIENT_CHANGED']])
  });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, {
    now: NOW, clockNow: () => NOW, trigger: 'BULK', selectedIds: tasks.map(({ id: taskId }) => taskId), send: fixture.send
  });
  assert.equal(result.emailsSent, 1);
  assert.equal(result.partial, 1);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.claimSkippedReasons, { MANUAL_REMINDER_RATE_LIMITED: 1, RECIPIENT_CHANGED: 1 });
  const message = deliveryRunMessage(result);
  assert.equal(message.type, 'warning');
  assert.match(message.text, /Tur kısmen tamamlandı/);
  assert.match(message.text, /Beş dakika sonra/);
  assert.match(message.text, /Alıcı bilgisi gönderimden önce değişti/);
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['1@example.test']]);
});

test('ayar satırı yoksa kapalı varsayılanlar ve yükseltilmiş şema bilgisi döner', async () => {
  const settings = await loadReminderSettings({
    request: () => ({ query: async () => ({ recordset: [{ SettingsId: null, ConsolidationReady: true }] }) })
  });
  assert.equal(settings.consolidationReady, true);
  assert.equal(settings.automaticEnabled, false);
  assert.equal(settings.overdueEnabled, false);
  assert.equal(settings.windowValue, 7);
  assert.equal(settings.frequencyValue, 2);
  assert.equal(settings.rowVersion, null);
  assert.match(settings.consolidatedSubject, /\{\{summary\}\}/);
});

test('dizin ve görev değerleri tabloya metin olarak eklenir, güvensiz bağlantı kaldırılır', () => {
  const value = '<img src=x onerror="saldırı">';
  const item = { ...task(1), task: value, projectCode: value, projectName: 'Ar-Ge & İşletim' };
  const rendered = renderConsolidatedReminder({}, {
    tasks: [item], recipientName: value, today: '2026-12-03', link: 'https://gizli:parola@rota.example.test/'
  });
  assert.equal(rendered.ok, true);
  assert.doesNotMatch(rendered.html, /<img|href=|<script/);
  assert.match(rendered.html, /&lt;img src=x onerror=&quot;saldırı&quot;&gt;/);
  assert.match(rendered.html, /Ar-Ge &amp; İşletim/);
  assert.match(rendered.text, /Ar-Ge & İşletim/);
});
