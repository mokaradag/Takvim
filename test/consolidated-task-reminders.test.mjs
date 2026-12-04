import test from 'node:test';
import net from 'node:net';
import assert from 'node:assert/strict';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { deliveryFixture, reminderOccurrenceKey } from './helpers/consolidatedReminderFixture.mjs';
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
  const body = '<p>{{recipient_name}}</p><script>alert(1)</script><a href="javascript:1">Güvensiz</a>'
    + '<p><a href="https://example.test/kilavuz?bolum=1&amp;sayfa=2"><b>Rehber</b></a></p>';
  const message = renderConsolidatedReminder({ body }, {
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
  assert.match(message.html, /https:\/\/example\.test\/kilavuz\?bolum=1&amp;sayfa=2/);
  assert.match(message.text, /Rehber \(https:\/\/example\.test\/kilavuz\?bolum=1&sayfa=2\)/);
  assert.doesNotMatch(message.text, /javascript:/);
  assert.match(message.text, /30\.11\.2026/);
  assert.ok(message.text.includes(`https://rota.example.test/rota/?gorunum=gorevler&gorev=${id(4)}`));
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
const { orderAndFingerprintRecipients, writeRecipientProgress } = await import('../src/server/reminders/reminderRecipientProgress.js');
const { deliveryRunMessage } = await import('../src/features/reminders/deliveryRunPresentation.js');
const NOW = new Date('2026-12-03T08:00:00Z');
const activeSettings = {
  ...normalizeReminderSettings({ automaticEnabled: true, overdueEnabled: true }),
  consolidationReady: true, rowVersion: '0x0000000000000001'
};

test('altı binden fazla işlenmiş görev yeni gecikmeyi veya yaklaşan görevi engellemez', async () => {
  const previous = Array.from({ length: 6001 }, (_, i) => task(i + 1));
  const fresh = task(6002, '2026-11-29');
  const dueToday = task(6003, '2026-12-03');
  const fixture = deliveryFixture({
    upcoming: [dueToday], overdue: [...previous, fresh], processed: new Set(previous.map((item) =>
      reminderOccurrenceKey(item.id, 1, evaluateConsolidatedReminder(item, activeSettings, NOW).slotKey))),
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
  assert.match(message.text, /Bekleme süresi dolunca/);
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


test('yaklaşan bir saatlik pencere Türkiye gece yarısından önce açılır ve termin aralığı sonra başlar', () => {
  const settings = normalizeReminderSettings({ automaticEnabled: true, windowValue: 1, windowUnit: 'hour' });
  const due = task(1, '2026-12-04');
  const evaluate = (time) => evaluateConsolidatedReminder(due, settings, new Date(`2026-12-03T${time}Z`));
  assert.equal(evaluate('19:59:00').eligible, false);
  assert.equal(evaluate('20:00:00').slotKey, '2026-12-04|w60|f2880|s0');
  assert.equal(evaluate('20:59:59').category, 'UPCOMING');
  assert.equal(evaluate('21:00:00').slotKey, '2026-12-04|w60|f2880|sdue');
});

function runOptions(fixture, options = {}) {
  return { now: NOW, clockNow: () => NOW, send: fixture.send, ...options };
}

test('sorumlusu olmayan seçili görev, kabul edilen diğer görevin sonucunda görünür', async () => {
  const tasks = [task(1), task(2)];
  const fixture = deliveryFixture({ overdue: tasks, recipients: [member(tasks[0], 1)] });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    trigger: 'BULK', selectedIds: tasks.map(({ id }) => id)
  }));
  assert.equal(result.emailsSent, 1);
  assert.equal(result.partial, 1);
  assert.match(deliveryRunMessage(result).text, /1 görevin sorumlusu yok/);
});

test('adres doğrulaması hiç SMTP kabulü sağlayamazsa otomatik tur bunu bildirir', async () => {
  const item = task(1);
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1, 'bozuk')] });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'NO_RECIPIENTS');
  assert.equal(result.missingRecipients, 1);
  assert.deepEqual(fixture.claims, []);
});

for (const [trigger, reason] of [
  ['BULK', 'MANUAL_REMINDER_RATE_LIMITED'], ['SCHEDULER', 'ALREADY_SENT'],
  ['BULK', 'TASK_CHANGED'], ['BULK', 'TASK_ACCESS_CHANGED']
]) {
  test(`${trigger} bir eşleşme engellendiğinde aynı alıcının diğer görevini gönderir`, async () => {
    const tasks = [task(1), task(2)];
    const rejected = new Map([[1, (group) => group.some((item) => item.id === tasks[0].id)
      ? { Reason: reason, Blocked: [{ TaskId: tasks[0].id }] } : null]]);
    const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item) => member(item, 1)), rejected });
    const selectedIds = trigger === 'BULK' ? tasks.map(({ id }) => id) : null;
    const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, { trigger, selectedIds }));
    assert.equal(result.emailsSent, 1);
    assert.equal(result.tasksSent, 1);
    assert.equal(result.claimSkippedReasons[reason], 1);
    assert.match(fixture.captured[0].text, /Deneme görevi 2/);
    assert.doesNotMatch(fixture.captured[0].text, /Deneme görevi 1/);
  });
}

test('toplu plan 200 alıcıyı aştığında hiçbir ileti sahiplenmeden daha küçük seçim ister', async () => {
  const tasks = [task(1), task(2)];
  const recipients = Array.from({ length: 201 }, (_, i) => member(tasks[i % 2], i + 1));
  const fixture = deliveryFixture({ overdue: tasks, recipients });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    trigger: 'BULK', selectedIds: tasks.map(({ id }) => id)
  }));
  assert.equal(result.reason, 'BULK_RECIPIENT_LIMIT');
  assert.equal(result.deferred, 201);
  assert.deepEqual(fixture.claims, []);
  assert.match(deliveryRunMessage(result).text, /daha küçük gruplar/);
  assert.doesNotMatch(deliveryRunMessage(result).text, /sonraki turlarda/);
});

for (const phase of ['claim', 'start']) {
  test(`SMTP başlamadan ${phase} aşamasında kesilen sahiplik uzlaştırılır`, async () => {
    const timer = new AbortController();
    const item = task(1);
    const fixture = deliveryFixture({
      overdue: [item], recipients: [member(item, 1)],
      ...(phase === 'claim' ? { onClaim: () => timer.abort() } : { onStart: () => timer.abort() })
    });
    const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, { signal: timer.signal }));
    assert.equal(result.reason, 'REMINDER_RUN_TIMEOUT');
    assert.equal(result.deferred, 1);
    assert.equal(result.emailsSent, 0);
    assert.equal(fixture.released.length, 1);
    assert.equal(fixture.released[0].runId, result.runId);
    assert.deepEqual(fixture.captured, []);
  });
}

test('SMTP kabulü SQL sonuçlandırması başarısızken tur sayacında kalır', async () => {
  const item = task(1);
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)], failFinalization: true });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.reason, 'REMINDER_AUDIT_FAILED');
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 1);
  assert.equal(result.auditFailures, 1);
  assert.equal(result.results[0].status, 'SENT');
  assert.deepEqual(fixture.released, []);
});

test('SMTP AUTH reddi ilk aralığı bırakır ve diğer alıcılara kimlik doğrulama denemesi yapmaz', async (t) => {
  const before = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  });
  const commands = [];
  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.write('220 test SMTP\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const [verb] = buffer.slice(0, end).split(' ');
        buffer = buffer.slice(end + 2);
        commands.push(verb);
        if (verb === 'EHLO') socket.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (verb === 'AUTH') socket.write('535 test rejection\r\n');
        else if (verb === 'QUIT') socket.end('221 bye\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), SMTP_FROM: 'rota@example.test',
    SMTP_TIMEOUT_MS: '1000', SMTP_USE_STARTTLS: 'false', SMTP_ALLOW_INSECURE_AUTH: 'true',
    SMTP_USERNAME: 'synthetic-test', SMTP_PASSWORD: 'synthetic-test'
  });
  const tasks = [task(1), task(2)];
  const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item, index) => member(item, index + 1)) });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, { now: NOW, clockNow: () => NOW });
  assert.deepEqual(commands, ['EHLO', 'QUIT', 'EHLO', 'AUTH']);
  assert.equal(result.reason, 'SMTP_AUTH_FAILED');
  assert.equal(result.deferred, 2);
  assert.deepEqual(fixture.claims, [1]);
  assert.equal(fixture.released.length, 1);
});

test('beklemiş görev ve alıcılar yeni aralıkta önce seçilir', async () => {
  const tasks = Array.from({ length: 151 }, (_, i) => task(i + 1));
  const recent = Array.from({ length: 200 }, (_, i) => member(tasks[0], i + 1));
  const waitingTask = member(tasks.at(-1), 201);
  const old = '2026-12-02T08:00:00Z';
  const prior = new Map(recent.map(({ taskId, sicil }) => [`${taskId}:${sicil}`, old]));
  const recipients = [...recent, ...tasks.slice(1).map((item) => member(item, 1)), waitingTask];
  for (const item of tasks.slice(1, -1)) prior.set(`${item.id}:1`, old);
  const fixture = deliveryFixture({ overdue: tasks, recipients, prior });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.emailsSent, 200);
  assert.equal(result.deferred, 2);
  assert.deepEqual(fixture.claims.slice(0, 2), [1, 201]);
  assert.match(fixture.captured[0].text, /Deneme görevi 151/);
});

test('yoğun atamalı aday sayfası bölünür ve iki otomatik ilke kapasiteyi paylaşır', async () => {
  const upcoming = Array.from({ length: 500 }, (_, i) => task(i + 1, '2026-12-04'));
  const late = task(501);
  const recipients = upcoming.flatMap((item) => Array.from({ length: 50 }, (_, i) => member(item, i + 1)));
  recipients.push(member(late, 90));
  const fixture = deliveryFixture({ upcoming, overdue: [late], recipients });
  const result = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  assert.equal(result.scanIncomplete, true);
  assert.ok(result.evaluated > 1);
  assert.equal(result.categories.OVERDUE, 1);
  assert.ok(result.associations <= 24000);
});

test('benzetim ve çalışma ileti boyutu sınırında aynı eşleşmeleri erteler', async () => {
  const tasks = Array.from({ length: 150 }, (_, i) => ({ ...task(i + 1), task: '&'.repeat(1000), projectName: '“&'.repeat(500) }));
  const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item) => member(item, 1)) });
  const simulated = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.ok(simulated.deferred > 0);
  assert.equal(simulated.deferred, result.deferred);
  assert.equal(simulated.expectedEmails, result.emailsSent);
});

test('eski kurtarmada yalnız bu turdaki SMTP kabulleri sayılır, kısmi sonuç ve bütçe korunur', async () => {
  const tasks = Array.from({ length: 22 }, (_, i) => task(i + 1, '2026-12-04'));
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const legacy = new Map(tasks.map(({ id }) => [id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest
  }]));
  const fixture = deliveryFixture({ upcoming: tasks, recipients: tasks.map((item) => member(item, 1)), legacy });
  const simulation = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  assert.equal(simulation.legacyResumable, 20);
  assert.equal(simulation.deferred, 2);
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    async recoverLegacy(_executor, pending, { budget, signal, clockNow }) {
      assert.equal(pending.length, 20);
      assert.equal(budget.remaining, 200);
      assert.equal(signal.aborted, false);
      assert.equal(clockNow(), NOW);
      return { sent: 2, partial: 1, deferred: 1, results: [
        { taskId: tasks[0].id, status: 'SENT', recipientCount: 3, acceptedThisRun: 1 },
        { taskId: tasks[1].id, status: 'SENT', recipientCount: 2, acceptedThisRun: 0 }
      ] };
    }
  }));
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 1);
  assert.equal(result.partial, 1);
  assert.equal(result.deferred, 3);
});

test('gönderim ön kontrolü SMTP el sıkışmasına sabit sekiz saniyelik ek süre dayatmaz', async (t) => {
  const deadlines = [];
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (duration) => {
    deadlines.push(duration);
    return timeout(duration);
  });
  const item = task(1);
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)] });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    verify: async ({ signal }) => ({ ok: !signal.aborted })
  }));
  assert.equal(result.emailsSent, 1);
  assert.ok(!deadlines.includes(8000));
});

test('büyük ileti küçültüldükten sonra sahiplik hatası her eşleşmeyi yalnız bir kez erteler', async () => {
  const tasks = Array.from({ length: 150 }, (_, i) => ({ ...task(i + 1), task: '&'.repeat(1000), projectName: '“&'.repeat(500) }));
  const fixture = deliveryFixture({
    overdue: tasks, recipients: tasks.map((item) => member(item, 1)), onClaim: () => { throw new Error('test query error'); }
  });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.deferred, tasks.length);
  assert.equal(result.emailsSent, 0);
});

test('otomatik ilkeler kapalıyken mevcut değerlendirilen aday sayısı alanı korunur', async () => {
  const fixture = deliveryFixture({ recipients: [] });
  const result = await deliverConsolidatedReminders(fixture.pool, { ...activeSettings, automaticEnabled: false, overdueEnabled: false }, runOptions(fixture));
  assert.equal(result.enabled, false);
  assert.equal(result.evaluated, 0);
  assert.equal(result.ok, true);
});

test('toplu hatırlatma tamamlanmış ve iptal edilmiş görevleri iletiden çıkarır', async () => {
  const open = task(1);
  const tasks = [open, { ...task(2), status: 'done' }, { ...task(3), status: 'cancelled' }];
  const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item) => member(item, 1)) });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    trigger: 'BULK', selectedIds: tasks.map(({ id }) => id)
  }));
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 1);
  assert.equal(result.partial, 1);
  assert.equal(result.skippedReasons.TASK_CLOSED, 2);
  assert.doesNotMatch(fixture.captured[0].text, /Deneme görevi [23]/);
});

test('Türkiye saatiyle dokuzdan önce geciken adaylar taranmaz', async () => {
  const item = task(1);
  const scans = [];
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)], onCandidates: (late) => scans.push(late) });
  const settings = { ...activeSettings, automaticEnabled: false };
  const before = new Date('2026-12-03T05:59:59Z');
  const simulated = await simulateReminderRun(fixture.pool, settings, before);
  assert.equal(simulated.overdueWaiting, true);
  const report = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture, { now: before, clockNow: () => before }));
  assert.equal(report.ok, true);
  assert.equal(report.evaluated, 0);
  assert.deepEqual(scans, []);
  const at = new Date('2026-12-03T06:00:00Z');
  assert.equal((await simulateReminderRun(fixture.pool, settings, at)).expectedEmails, 1);
  assert.deepEqual(scans, [true]);
});

test('altı bin aday sınırında daha önce denenmemiş görev sonraki aralıkta gönderilir', async () => {
  const tasks = Array.from({ length: 6001 }, (_, i) => task(i + 1, '2026-12-04'));
  const recipients = tasks.map((item, i) => member(item, Math.floor(i / 150) + 1));
  const taskAttempts = new Map();
  const fixture = deliveryFixture({ upcoming: tasks, recipients, taskAttempts });
  const settings = { ...activeSettings, ...normalizeReminderSettings({
    automaticEnabled: true, frequencyValue: 1, frequencyUnit: 'hour'
  }) };
  const first = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture));
  assert.equal(first.tasksSent, 6000);
  assert.ok(!fixture.claims.includes(41));
  for (const { id } of tasks.slice(0, 6000)) taskAttempts.set(id, NOW.toISOString());
  fixture.claims.length = 0;
  const next = new Date(NOW.getTime() + 3600000);
  const result = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture, { now: next, clockNow: () => next }));
  assert.ok(fixture.claims.includes(41));
  assert.ok(fixture.captured.at(-1).text.includes('Deneme görevi 6001'));
  assert.ok(result.tasksSent <= 6000);
});

test('oluşturulamayan ilk iki yüz ileti sonraki geçerli alıcının deneme hakkını tüketmez', async () => {
  const item = task(1);
  const recipients = Array.from({ length: 201 }, (_, i) => ({
    ...member(item, i + 1), name: i < 200 ? 'Uzun alıcı adı '.repeat(5) : 'Deniz'
  }));
  const fixture = deliveryFixture({ overdue: [item], recipients });
  const settings = { ...activeSettings, consolidatedSubject: '{{recipient_name}}'.repeat(22) };
  const simulated = await simulateReminderRun(fixture.pool, settings, NOW);
  const result = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture));
  assert.equal(simulated.expectedEmails, 1);
  assert.deepEqual(fixture.claims, [201]);
  assert.equal(result.emailsSent, 1);
  assert.equal(result.failed, 200);
});

test('SMTP başlamadan ayar sürümü değişirse sahiplik bırakılır ve ileti sonraki turda işlenir', async () => {
  const item = task(1);
  let changed = true;
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)], onStart: () => changed
    ? { Reason: 'SETTINGS_CHANGED' } : null });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(result.deferred, 1);
  assert.equal(fixture.released.length, 1);
  assert.equal(fixture.captured.length, 0);
  changed = false;
  assert.equal((await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture))).emailsSent, 1);
});

test('başlatma sırasında erişimi değişen görev SMTP içeriğinden çıkarılır ve kalan görev gönderilir', async () => {
  const tasks = [task(1), task(2)];
  const fixture = deliveryFixture({
    overdue: tasks, recipients: tasks.map((item) => member(item, 1)),
    onStart: ({ tasks: payload }) => JSON.parse(payload).some(({ id }) => id === tasks[0].id)
      ? { Reason: 'TASK_ACCESS_CHANGED', Blocked: [{ TaskId: tasks[0].id }] } : null
  });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    trigger: 'BULK', selectedIds: tasks.map(({ id }) => id)
  }));
  assert.equal(fixture.released.length, 1);
  assert.equal(result.emailsSent, 1);
  assert.equal(result.claimSkippedReasons.TASK_ACCESS_CHANGED, 1);
  assert.doesNotMatch(fixture.captured[0].text, /Deneme görevi 1/);
  assert.match(fixture.captured[0].text, /Deneme görevi 2/);
});

test('Türkiye gece yarısındaki SQL kapanışı SMTP kabul anını değiştirmez', async () => {
  const acceptedAt = new Date('2026-12-03T20:59:59.950Z');
  const item = task(1);
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)] });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    send: async () => ({ ok: true, acceptedAt })
  }));
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(fixture.acceptanceTimes, [acceptedAt]);
});

test('eski saat diliminde aynı aralıkta kabul edilen yaklaşan görev tekrar gönderilmez', async () => {
  const item = task(1, '2026-12-04');
  const settings = { ...activeSettings, ...normalizeReminderSettings({
    automaticEnabled: true, frequencyValue: 1, frequencyUnit: 'hour'
  }) };
  const fixture = deliveryFixture({
    upcoming: [item], recipients: [member(item, 1)], legacy: new Map([[item.id, {
      LegacyStatus: 'SENT', LegacySlotKey: '2026-12-04|w10080|f60|s164', LegacyCreatedAt: '2026-12-03T20:05:00Z'
    }]])
  });
  const now = new Date('2026-12-03T20:30:00Z');
  const result = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture, { now, clockNow: () => now }));
  assert.deepEqual(fixture.legacyQueries, [{
    slotKey: '2026-12-04|w10080|f60|s167', legacySeries: '2026-12-04|w10080|f60', slotStart: '2026-12-03T20:00:00.000'
  }]);
  assert.equal(result.alreadyProcessed, 1);
  assert.equal(result.emailsSent, 0);
});

for (const [reply, phase, reason, deferred] of [
  [421, 'greeting', 'SMTP_CONNECTION_FAILED', 1],
  [450, 'recipient', 'SMTP_TEMPORARY_REJECTION', 1],
  [550, 'recipient', 'SMTP_NO_RECIPIENTS', 0]
]) {
  test(`SMTP ${reply} yanıtında yalnız geçici retler aynı aralık için bırakılır`, async (t) => {
    const priorEnv = { ...process.env };
    t.after(() => {
      for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key];
      Object.assign(process.env, priorEnv);
    });
    let connections = 0;
    let submissions = 0;
    const server = net.createServer((socket) => {
      const reject = ++connections === 2;
      socket.setEncoding('utf8');
      socket.on('error', () => {});
      if (reject && phase === 'greeting') {
        socket.end(`${reply} test\r\n`);
        return;
      }
      socket.write('220 test SMTP\r\n');
      let buffer = '', submitting = false;
      socket.on('data', (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, end);
          const [verb] = line.split(' ');
          buffer = buffer.slice(end + 2);
          if (submitting && line === '.') {
            submitting = false;
            submissions += 1;
            socket.write('250 accepted\r\n');
          } else if (!submitting) {
            if (verb === 'EHLO' || verb === 'MAIL') socket.write('250 ok\r\n');
            else if (verb === 'RCPT') socket.write(reject && phase === 'recipient' ? `${reply} test\r\n` : '250 ok\r\n');
            else if (verb === 'DATA') { submitting = true; socket.write('354 continue\r\n'); }
            else if (verb === 'QUIT') socket.end('221 bye\r\n');
          }
        }
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    Object.assign(process.env, {
      SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), SMTP_FROM: 'rota@example.test',
      SMTP_TIMEOUT_MS: '1000', SMTP_USE_STARTTLS: 'false', SMTP_USERNAME: '', SMTP_PASSWORD: ''
    });
    const item = task(1), processed = new Set();
    const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)], processed });
    const run = () => deliverConsolidatedReminders(fixture.pool, activeSettings, { now: NOW, clockNow: () => NOW });
    const first = await run();
    assert.equal(first.reason, reason);
    assert.equal(first.deferred, deferred);
    assert.equal(fixture.released.length, deferred);
    assert.equal(submissions, 0);
    if (fixture.finalizations.some(({ status }) => status === 'FAILED')) processed.add(item.id);
    assert.equal((await run()).emailsSent, deferred);
    assert.equal(submissions, deferred);
  });
}

test('eski kurtarma kabulü korunur ve sonradan SQL hatası alan yeni eşleşme ertelenir', async () => {
  const [a, b, legacyTask] = [task(1), task(2), task(3, '2026-12-04')];
  const legacy = new Map([[legacyTask.id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING',
    LegacyRecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(['3@example.test']), ['0'])
  }]]);
  const fixture = deliveryFixture({
    overdue: [a, b], upcoming: [legacyTask], recipients: [member(a, 1), member(b, 2), member(legacyTask, 3)], legacy,
    onClaim: ({ sicil }) => { if (sicil === 2) throw new Error('Sentetik SQL hatası'); }
  });
  let recovered = false;
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    recoverLegacy: async (_executor, _tasks, { budget }) => {
      recovered = true;
      budget.remaining -= 1;
      return { results: [{ taskId: legacyTask.id, status: 'SENT', acceptedThisRun: 1 }] };
    }
  }));
  assert.equal(result.reason, 'DATABASE_QUERY_FAILED');
  assert.equal(result.emailsSent, 2);
  assert.equal(result.tasksSent, 2);
  assert.equal(result.deferred, 1);
  assert.equal(recovered, true);
});

test('eski aralık değişikliği yeni kabulü korur ve kısmi sonuçta görev olarak görünür', async () => {
  const fresh = task(1), legacyTask = task(2, '2026-12-04');
  const legacy = new Map([[legacyTask.id, { LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING' }]]);
  const fixture = deliveryFixture({ overdue: [fresh], upcoming: [legacyTask], recipients: [member(fresh, 1), member(legacyTask, 2)], legacy });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    recoverLegacy: async () => ({ skipped: 1, results: [{ status: 'SKIPPED', reason: 'SLOT_CHANGED' }] })
  }));
  assert.equal(result.emailsSent, 1);
  assert.equal(result.partial, 1);
  assert.deepEqual(result.legacySkippedReasons, { SLOT_CHANGED: 1 });
  assert.match(deliveryRunMessage(result).text, /1 eski görev atlandı/);
});

test('eski kurtarma ayar okumasında kesilirse önceki SMTP kabulü özette kalır', async () => {
  const tasks = [task(1, '2026-12-04'), task(2, '2026-12-04')];
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const legacy = new Map(tasks.map(({ id }) => [id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest
  }]));
  const fixture = deliveryFixture({ upcoming: tasks, recipients: tasks.map((item) => member(item, 1)), legacy });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    recoverLegacy: async () => ({
      ok: false, reason: 'DATABASE_QUERY_FAILED', deferred: 1,
      results: [{ taskId: tasks[0].id, status: 'SENT', acceptedThisRun: 1 }]
    })
  }));
  assert.equal(result.reason, 'DATABASE_QUERY_FAILED');
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 1);
  assert.equal(result.deferred, 1);
});

test('eski kurtarma sınırının dışında yalnız denenmemiş alıcılar ertelenir', async () => {
  const tasks = Array.from({ length: 21 }, (_, i) => task(i + 1, '2026-12-04'));
  const pending = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const partial = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test', '2@example.test']), ['2', '0']);
  const legacy = new Map(tasks.map(({ id }, i) => [id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: i === 20 ? partial : pending
  }]));
  const fixture = deliveryFixture({ upcoming: tasks, recipients: [...tasks.map((item) => member(item, 1)), member(tasks.at(-1), 2)], legacy });
  const preview = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  assert.equal(preview.legacyResumable, 20);
  assert.equal(preview.deferred, 1);
  assert.equal(preview.legacyDeferredUnknown, 0);
});

test('SMTP başlamadan alıcı değişir veya aralık kapanırsa denenmemiş sahiplik bırakılır', async () => {
  const item = task(1, '2026-12-04');
  const recipients = [member(item, 1)];
  const before = new Date('2026-12-04T20:59:59Z');
  const after = new Date('2026-12-04T21:00:01Z');
  let clock = before, addressChanged = true, advanceClock = false;
  const fixture = deliveryFixture({ upcoming: [item], recipients, onStart: ({ email }) => {
    assert.equal(email, recipients[0].email);
    if (advanceClock) clock = after;
    if (addressChanged) return { Reason: 'RECIPIENT_CHANGED' };
  } });
  const settings = { ...activeSettings, overdueEnabled: false };
  const run = () => deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture, { now: before, clockNow: () => clock }));
  const changed = await run();
  assert.equal(changed.claimSkippedReasons.RECIPIENT_CHANGED, 1);
  addressChanged = false;
  advanceClock = true;
  const expired = await run();
  assert.equal(expired.claimSkippedReasons.SLOT_CHANGED, 1);
  assert.equal(fixture.captured.length, 0);
  assert.deepEqual(fixture.released.map(({ attempted }) => attempted), [false, false]);
  advanceClock = false;
  clock = before;
  assert.equal((await run()).emailsSent, 1);
});

test('geçici SMTP retleri sonraki turda denenmemiş alıcıya öncelik verir', async () => {
  const tasks = Array.from({ length: 201 }, (_, index) => task(index + 1));
  const prior = new Map(), taskAttempts = new Map();
  const attemptedAt = '2026-12-04T07:01:00.000Z';
  const fixture = deliveryFixture({ overdue: tasks, recipients: tasks.map((item, i) => member(item, i + 1)),
    prior, taskAttempts, onRelease: ({ sicil, attempted }) => {
      assert.equal(attempted, true);
      const { id: taskId } = tasks[sicil - 1];
      prior.set(`${taskId}:${sicil}`, attemptedAt);
      taskAttempts.set(taskId, attemptedAt);
    } });
  const send = async (message) => message.to[0] === '201@example.test' ? fixture.send(message)
    : { ok: false, code: 'SMTP_NO_RECIPIENTS', temporaryRejection: true, deliveryMayHaveEscaped: false };
  const run = () => deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, { send }));
  assert.equal((await run()).deferred, 201);
  assert.equal(fixture.claims.length, 200);
  assert.equal((await run()).emailsSent, 1);
  assert.equal(fixture.claims[200], 201);
  assert.equal(fixture.claims.length, 400);
});

test('SQL bırakma yeniden denenir ve doğrulanamayan sahiplik ertelenmiş sayılmaz', async () => {
  const item = task(1);
  let failures = 1;
  const fixture = deliveryFixture({ overdue: [item], recipients: [member(item, 1)],
    onRelease() { if (failures-- > 0) throw new Error('Sentetik SQL hatası'); } });
  const send = async () => ({ ok: false, code: 'SMTP_AUTH_FAILED', deliveryMayHaveEscaped: false });
  const run = () => deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, { send }));
  const recovered = await run();
  assert.equal(recovered.deferred, 1);
  assert.equal(fixture.released.length, 2);
  failures = 2;
  const blocked = await run();
  assert.equal(blocked.reason, 'REMINDER_CLAIM_RELEASE_FAILED');
  assert.equal(blocked.deferred, 0);
  assert.equal(blocked.failed, 1);
});

test('birleştirilmiş girişin bozuk tablo etiketleri üretilen görev tablosuna taşmaz', async () => {
  const { JSDOM } = await import('jsdom');
  const rendered = renderConsolidatedReminder({
    body: '</td></tr></table><table><tr><td>Giriş hücresi<td>İkinci hücre'
  }, { tasks: [task(1)], today: '2026-12-04', recipientName: 'Deneme' });
  assert.equal(rendered.ok, true);
  const { document } = new JSDOM(rendered.html).window;
  const intro = [...document.querySelectorAll('table')].find((element) =>
    element.rows.length === 1 && element.rows[0].cells[0]?.textContent === 'Giriş hücresi');
  assert.equal(intro.rows[0].cells[1].textContent, 'İkinci hücre');
  assert.doesNotMatch(intro.textContent, /Deneme görevi/);
  assert.match(document.body.textContent, /Deneme görevi 1/);
});

test('150 görev sınırında karma özete sığan görevler birlikte gönderilir', async () => {
  const upcoming = Array.from({ length: 150 }, (_, index) => task(index + 1, '2026-12-04'));
  const overdue = task(151);
  const fixture = deliveryFixture({
    upcoming, overdue: [overdue], recipients: [...upcoming, overdue].map((item) => member(item, 1))
  });
  const settings = { ...activeSettings, consolidatedSubject: '{{summary}}'.repeat(26) };
  const simulation = await simulateReminderRun(fixture.pool, settings, NOW);
  assert.equal(simulation.expectedEmails, 1);
  assert.equal(simulation.deferred, 1);
  const result = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture));
  assert.equal(result.emailsSent, 1);
  assert.equal(result.tasksSent, 150);
  assert.equal(result.deferred, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 151/);
});

test('bir saatlik pencere İstanbul öğleninde yarını sorgulamadan termin gününü tarar', async () => {
  const sameDay = task(1, '2026-12-03');
  const nextDay = task(2, '2026-12-04');
  const fixture = deliveryFixture({
    upcoming: [nextDay, sameDay], recipients: [member(nextDay, 1), member(sameDay, 1)]
  });
  const settings = { ...activeSettings, ...normalizeReminderSettings({ automaticEnabled: true, windowValue: 1, windowUnit: 'hour' }) };
  const result = await simulateReminderRun(fixture.pool, settings, new Date('2026-12-03T08:00:00Z'));
  assert.equal(result.evaluated, 1);
  assert.equal(result.eligibleTasks, 1);
  assert.equal(result.expectedEmails, 1);
});

test('sayfalar arasında sırası değişen görev yalnız bir kez sayılır', async () => {
  const upcoming = Array.from({ length: 501 }, (_, index) => task(index + 1, '2026-12-04'));
  const taskAttempts = new Map();
  const fixture = deliveryFixture({
    upcoming, recipients: upcoming.map((item) => member(item, 1)), taskAttempts,
    onCandidates: (_late, { cursorId }) => {
      if (cursorId) taskAttempts.set(upcoming[0].id, '2026-12-03T01:00:00.000Z');
    }
  });
  const result = await simulateReminderRun(fixture.pool, activeSettings, NOW);
  assert.equal(result.evaluated, 501);
  assert.equal(result.eligibleTasks, 501);
  assert.equal(result.deliverableTasks, 501);
  assert.equal(result.associations, 501);
});

test('işlenmiş görev başka Sicile ait eşleşmeyi engellemez', async () => {
  const overdue = task(1);
  const slot = evaluateConsolidatedReminder(overdue, activeSettings, NOW).slotKey;
  const fixture = deliveryFixture({
    overdue: [overdue], recipients: [member(overdue, 1), member(overdue, 2)],
    processed: new Set([reminderOccurrenceKey(overdue.id, 1, slot)])
  });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture));
  assert.equal(result.alreadyProcessed, 1);
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['2@example.test']]);
});

test('ilk aday sayfası sorumlusuz ve tamamlanmış eski işlerden önce denenmemiş görevi içerir', async () => {
  const skipped = Array.from({ length: 1000 }, (_, index) => task(index + 1, '2026-12-03'));
  const fresh = task(1001, '2026-12-03');
  const legacy = new Map(skipped.slice(0, 500).map(({ id }) => [id, {
    LegacyStatus: 'SENT', LegacyCreatedAt: '2026-12-03T01:00:00.000Z', LegacyCompletedAt: '2026-12-03T01:00:01.000Z'
  }]));
  const fixture = deliveryFixture({
    upcoming: [...skipped, fresh], legacy,
    recipients: [...skipped.slice(0, 500), fresh].map((item) => member(item, 1)),
    onCandidates: (_late, { cursorId }) => { if (cursorId) throw new Error('Sonraki sayfa alınamadı.'); }
  });
  const settings = { ...activeSettings, overdueEnabled: false };
  const result = await deliverConsolidatedReminders(fixture.pool, settings, runOptions(fixture));
  assert.equal(result.scanIncomplete, true);
  assert.equal(result.emailsSent, 1);
  assert.match(fixture.captured[0].text, /Deneme görevi 1001/);
});

test('ertelenen eski görev diğer alıcıların gönderimini durdurmaz', async () => {
  const legacyTask = task(1, '2026-12-04');
  const fresh = task(2);
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['1@example.test']), ['0']);
  const legacy = new Map([[legacyTask.id, {
    LegacyStatus: 'PENDING', LegacyFailureCode: 'RECIPIENTS_PENDING', LegacyRecipientDigest: digest
  }]]);
  const fixture = deliveryFixture({
    upcoming: [legacyTask], overdue: [fresh], recipients: [member(legacyTask, 1), member(fresh, 2)], legacy
  });
  const result = await deliverConsolidatedReminders(fixture.pool, activeSettings, runOptions(fixture, {
    recoverLegacy: async () => ({
      ok: false, reason: 'RECIPIENT_PROGRESS_LIMIT', deferred: 1, failed: 1,
      failureCodes: { RECIPIENT_PROGRESS_LIMIT: 1 },
      results: [{ taskId: legacyTask.id, status: 'PENDING', reason: 'RECIPIENT_PROGRESS_LIMIT',
        deferredFailureCode: 'RECIPIENT_PROGRESS_LIMIT' }]
    })
  }));
  assert.equal(result.ok, false);
  assert.equal(result.failed, 1);
  assert.equal(result.deferred, 1);
  assert.equal(result.emailsSent, 1);
  assert.deepEqual(result.failureCodes, { RECIPIENT_PROGRESS_LIMIT: 1 });
  assert.deepEqual(fixture.captured.map(({ to }) => to), [['2@example.test']]);
});
