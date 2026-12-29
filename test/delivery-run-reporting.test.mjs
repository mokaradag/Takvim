import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setImmediate as immediate } from 'node:timers/promises';
import { createFakeDatabase, createFakeSqlServerDriver } from './helpers/fakeSqlServer.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { requestJson } from '../src/features/shared/jsonRequest.js';
import { deliveryRunMessage } from '../src/features/reminders/deliveryRunPresentation.js';

registerServerOnlyShim();
const { ReminderSettingsView } = await import('../src/features/reminders/ReminderSettingsView.jsx');
const { BulkReminderAction } = await import('../src/features/reminders/BulkReminderAction.jsx');
const { DataModeContext, useDataModeTransition } = await import('../src/components/shell/DataModeContext.jsx');
const { AdminRefreshContext } = await import('../src/features/system-admin/AdminRefreshContext.js');
const { DEFAULT_REMINDER_SETTINGS } = await import('../src/domain/reminders/reminderPolicy.js');
const { GET: loadAdminReminderSettings, POST: adminReminderAction, PUT: saveReminderSettings } = await import('../src/app/api/mergen-rota/admin/reminder-settings/route.js');
const { POST, GET } = await import('../src/app/api/mergen-rota/reminders/run/route.js');
const { GET: bulkReminderAvailability } = await import('../src/app/api/mergen-rota/reminders/bulk/route.js');
const { addTaskToOutlook } = await import('../src/server/outlook/outlookCalendarService.js');
const poolApi = await import('../src/server/db/pool.js');
const TASK = 'C3C3C3C3-3333-4333-8333-333333333333';
const PROJECT = 'A1A1A1A1-1111-4111-8111-111111111111';
const SICIL = 900001;

async function stack(t, admin = true) {
  const previous = { ...process.env };
  Object.assign(process.env, {
    MERGEN_ROTA_DB_SERVER: 'sql.test.internal', MERGEN_ROTA_DB_DATABASE: 'MERGEN_Rota',
    MERGEN_ROTA_AUTH_MODE: 'development', MERGEN_ROTA_DEV_IDENTITY_ENABLED: 'true',
    MERGEN_ROTA_DEV_SICIL: String(SICIL), MERGEN_ROTA_OUTLOOK_CALENDAR_ENABLED: 'true',
    MERGEN_ROTA_OUTLOOK_MAX_ATTEMPTS: '6',
    SMTP_HOST: '127.0.0.1', SMTP_FROM: 'rota@example.internal', SMTP_USE_STARTTLS: 'false',
    SMTP_USERNAME: '', SMTP_PASSWORD: '', SMTP_TLS_REJECT_UNAUTHORIZED: 'true'
  });
  const db = createFakeDatabase({
    systemAdminSicils: admin ? [SICIL] : [],
    people: [{ Sicil: SICIL, DisplayName: 'Test Kullanıcı', Username: 'tester' }],
    corporateUsers: [{ Name: 'tester', EmailAddress: 'tester@example.internal' }],
    projects: [{ ProjectId: PROJECT, SourceType: 'CORPORATE', ProjectCode: 'P100', ProjectName: 'Proje', IsActive: 1 }],
    corporateProjectAccess: [{ ProjectCode: 'P100', Sicil: SICIL, RoleCode: 'PROJECT_MANAGER' }],
    tasks: [{ TaskId: TASK, ProjectId: PROJECT, Title: 'Görev', Status: 'todo', TargetFinish: '2026-09-15' }]
  });
  poolApi.setSqlDriverForTests(createFakeSqlServerDriver(db));
  poolApi.resetSqlPoolForTests();
  const pool = await poolApi.getSqlPool();
  t.after(() => {
    poolApi.setSqlDriverForTests(null);
    poolApi.resetSqlPoolForTests();
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  });
  return { db, pool };
}

async function smtpServer(t, reject = false) {
  const sockets = new Set();
  const messages = [];
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('220 test SMTP\r\n');
    let buffer = '';
    let message = null;
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message) {
          if (line === '.') {
            messages.push(message.join('\r\n'));
            message = null;
            socket.write(reject ? '451 temporary failure\r\n' : '250 accepted\r\n');
          } else message.push(line);
        } else if (line.startsWith('EHLO')) socket.write('250 test\r\n');
        else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) socket.write('250 ok\r\n');
        else if (line === 'DATA') { message = []; socket.write('354 continue\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_PORT = String(server.address().port);
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise((resolve) => server.close(resolve)); });
  return messages;
}

for (const reject of [false, true]) {
  test(`yönetici turu gerçek SMTP sonucunu hatırlatma kapalıyken ayrı bildirir (ret: ${reject})`, async (t) => {
    const { pool, db } = await stack(t);
    const messages = await smtpServer(t, reject);
    await addTaskToOutlook(pool, { taskId: TASK, sicil: SICIL, queueOnly: true });
    const response = await POST(new Request('http://localhost/reminders/run', { method: 'POST', headers: {
      'x-mergen-rota-confirm-delivery': '1', 'x-mergen-rota-settings-version': 'null'
    } }));
    const body = await response.json();
    assert.equal(response.status, reject ? 503 : 200);
    assert.equal(body.reminders.enabled, false);
    assert.equal(body.reminders.sent, 0);
    assert.equal(body.outlook.claimed, 1);
    assert.equal(body.outlook.sent, reject ? 0 : 1);
    assert.equal(body.outlook.failed, reject ? 1 : 0);
    assert.equal(messages.length, 1);
    const message = deliveryRunMessage(body);
    assert.match(message.text, /Otomatik hatırlatma: kapalı/);
    assert.doesNotMatch(message.text, /hiçbir ileti|İşlem tamamlanamadı/);
    if (reject) {
      assert.equal(body.error.code, 'SMTP_SEND_FAILED');
      assert.match(message.text, /SMTP_SEND_FAILED/);
      assert.equal(db.taskOutlookSubscriptions[0].LastFailureCode, 'SMTP_SEND_FAILED');
    } else assert.match(message.text, /Outlook: 1 iş alındı, 1 gönderildi/);
  });
}

test('yalnız Outlook başarısızsa HTTP istemcisi başarıyı ve iki özeti kaybetmez', async (t) => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  const body = {
    ok: false, reminders: { ok: true, enabled: true, sent: 3, skipped: 2, failed: 0 },
    outlook: { ok: false, enabled: true, claimed: 2, sent: 1, unchanged: 0, failed: 1, reason: 'SMTP_SEND_FAILED', failureCodes: { SMTP_SEND_FAILED: 1 } },
    error: { code: 'SMTP_SEND_FAILED', message: 'SMTP_SEND_FAILED: E-posta gönderilemedi.' }
  };
  globalThis.fetch = async () => Response.json(body, { status: 503 });
  const result = await requestJson('/test', { method: 'POST' });
  assert.equal(result.code, 'SMTP_SEND_FAILED');
  const message = deliveryRunMessage(result);
  assert.equal(message.type, 'error');
  assert.match(message.text, /Hatırlatmalar: 3 gönderildi, 2 atlandı/);
  assert.match(message.text, /Outlook: 2 iş alındı, 1 gönderildi/);
  assert.match(message.text, /SMTP_SEND_FAILED/);
});

test('başarılı HTTP turunda başarısız hatırlatma hata olarak gösterilir', () => {
  const reminders = { ok: true, enabled: true, sent: 2, skipped: 0, failed: 1 };
  for (const response of [reminders, { ok: true, reminders, outlook: { ok: true, enabled: false } }]) {
    const message = deliveryRunMessage(response);
    assert.equal(message.type, 'error');
    assert.match(message.text, /2 gönderildi, 0 atlandı, 1 başarısız/);
  }
  assert.equal(deliveryRunMessage({ ...reminders, failed: 0 }).type, 'success');
});

test('hatırlatma hata kodları korunur ve Outlook kodlarına karışmaz', () => {
  for (const reason of ['TASK_NOT_FOUND', 'PROJECT_INACTIVE', 'NO_RECIPIENTS', 'SMTP_SEND_FAILED']) {
    const message = deliveryRunMessage({
      ok: true,
      reminders: { ok: true, enabled: true, failed: 1, results: [{ status: 'FAILED', reason }] },
      outlook: { ok: true, enabled: true, sent: 1 }
    });
    assert.equal(message.type, 'error');
    assert.ok(message.text.includes(`${reason}:`));
    assert.doesNotMatch(message.text, /UNEXPECTED_ERROR/);
    assert.match(message.text, /Outlook: 0 iş alındı, 1 gönderildi/);
  }
  const unknown = deliveryRunMessage({ reminders: {
    ok: false, enabled: true, reason: 'password=secret; SELECT *',
    results: [{ status: 'FAILED', code: 'toString' }]
  } });
  assert.match(unknown.text, /UNEXPECTED_ERROR/);
  assert.doesNotMatch(unknown.text, /password|secret|SELECT|toString/);
  assert.match(deliveryRunMessage({ outlook: { ok: false, reason: 'TASK_NOT_FOUND' } }).text, /UNEXPECTED_ERROR/);
});

test('eski 503 özetindeki güvenli neden korunur; bilinmeyen hata metni sızmaz', async (t) => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  globalThis.fetch = async () => Response.json({ outlook: { ok: false, reason: 'SMTP_CONFIG_INVALID' } }, { status: 503 });
  const safe = await requestJson('/test', { method: 'POST' });
  assert.equal(safe.code, 'SMTP_CONFIG_INVALID');
  assert.match(safe.message, /SMTP_CONFIG_INVALID/);
  assert.doesNotMatch(deliveryRunMessage({ outlook: { ok: false, reason: 'password=secret; SELECT *' } }).text, /password|secret|SELECT/);
});

test('istemci süre aşımı başarısız teslimat diye bildirilmez', async (t) => {
  const old = globalThis.fetch;
  t.after(() => { globalThis.fetch = old; });
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const result = await requestJson('/test', { method: 'POST' }, { timeoutMs: 10 });
  assert.equal(result.code, 'REQUEST_TIMEOUT');
  assert.match(result.message, /henüz doğrulanmadı/);
});

test('yönetici görünümü onaydan sonra bağımsız hatırlatma özetini gösterir', async (t) => {
  const oldFetch = globalThis.fetch;
  const oldContext = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldContext; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  const actions = [];
  globalThis.fetch = async (url, options) => {
    if (options.method === 'GET') {
      return Response.json({
        settings: { ...DEFAULT_REMINDER_SETTINGS, automaticEnabled: true, subject: 'Konu', body: 'Metin' },
        smtpConfigured: true, consolidationReady: true
      });
    }
    actions.push([String(url), JSON.parse(options.body)]);
    return Response.json({
      ok: false, reminders: { ok: false, enabled: true, sent: 2, failed: 1, reason: 'SMTP_SEND_FAILED' }
    }, { status: 503 });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate();
  view.render();
  const operations = findElement(view.output, (node) => node.type?.name === 'Operations');
  const button = findElement(operations.type(operations.props), (node) =>
    node.type === 'button' && JSON.stringify(node.props.children).includes('Gerçek gönderimi başlat'));
  button.props.onClick();
  view.render();
  assert.deepEqual(actions, []);
  const dialog = findElement(view.output, (node) => node.type?.name === 'TaskActionDialog');
  assert.match(dialog.props.title, /Gerçek gönderim/);
  await dialog.props.primary.onClick();
  view.render();
  assert.equal(actions.length, 1);
  assert.match(actions[0][0], /admin\/reminder-settings$/);
  assert.deepEqual(actions[0][1], { action: 'deliver', confirmDelivery: true, settingsVersion: null });
  const status = findElement(view.output, (node) => node.props?.role === 'status');
  assert.match(status.props.children, /2 gönderildi/);
  assert.match(status.props.children, /SMTP_SEND_FAILED/);
  assert.doesNotMatch(status.props.children, /Outlook/);
});

test('onaysız yönetici çağrıları iki uçta da posta göndermeden reddedilir', async (t) => {
  const { pool } = await stack(t);
  const messages = await smtpServer(t);
  await addTaskToOutlook(pool, { taskId: TASK, sicil: SICIL, queueOnly: true });
  const old = await POST(new Request('http://localhost/reminders/run', { method: 'POST' }));
  const current = await adminReminderAction(new Request('http://localhost/admin/reminder-settings', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'deliver' })
  }));
  assert.equal(old.status, 400);
  assert.equal(current.status, 400);
  assert.equal(messages.length, 0);
});

test("hatırlatma geçmişi boş devamı etkin ve son teslimden ayırır", async (t) => {
  const oldFetch = globalThis.fetch, oldContext = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldContext; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  const history = [
    ['PENDING', 'RECIPIENTS_PENDING', 'Devam bekliyor'],
    ['PENDING', 'DELIVERY_IN_PROGRESS', 'İşleniyor'],
    ['PENDING', 'MAIL_DELIVERY_UNCERTAIN', 'Teslimat belirsiz'],
    ['SENT', null, 'SMTP kabul etti'],
    ['FAILED', 'SMTP_SEND_FAILED', 'Başarısız']
  ];
  globalThis.fetch = async (url) => Response.json(String(url).endsWith('/admin/reminder-settings')
    ? { settings: DEFAULT_REMINDER_SETTINGS, history: history.map(([status, failureCode], id) => ({
      id, status, failureCode, kind: 'MANUAL', recipientCount: 0, completedAt: '2020-01-01T00:00:00Z'
    })) } : { outlook: { enabled: false } });
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate(); view.render();
  const historyView = findElement(view.output, (node) => node.type?.name === 'History');
  const table = findElement(historyView.type(historyView.props), (node) => node.type === 'table' && node.props['aria-label'] === 'Gönderim geçmişi');
  history.forEach(([, , label], id) => {
    const row = findElement(table, (node) => node.type === 'tr' && node.key === String(id));
    const strong = findElement(row, (node) => node.type === 'strong');
    assert.equal(strong.props.children, label);
  });
});

test('kuyruk durumu kalıcı ortak sayıları döndürür ve sır içermez', async (t) => {
  const { pool, db } = await stack(t);
  await addTaskToOutlook(pool, { taskId: TASK, sicil: SICIL, queueOnly: true });
  db.taskOutlookSubscriptions[0].AttemptCount = 7;
  db.taskOutlookSubscriptions[0].LastFailureCode = 'SMTP_SEND_FAILED';
  const response = await GET();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.outlook.queue, { pending: 1, failed: 1, exhausted: 1, inFlight: 0, due: 0 });
  assert.equal(result.outlook.automatic, false);
  assert.doesNotMatch(JSON.stringify(result), /@example|password|CalendarUid|SELECT/);
});

test('normal kullanıcı tanı turunu ve kuyruk durumunu çalıştıramaz', async (t) => {
  await stack(t, false);
  const response = await POST(new Request('http://localhost/reminders/run', { method: 'POST', headers: { 'x-mergen-rota-confirm-delivery': '1' } }));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error.code, 'FORBIDDEN');
  assert.equal((await GET()).status, 403);
});

test('kuyruk sorgusu hatası hatırlatma ayarlarını düşürmeden güvenli tanı verir', async (t) => {
  const { pool } = await stack(t);
  const request = pool.request.bind(pool);
  pool.request = () => {
    const value = request();
    const query = value.query.bind(value);
    value.query = (sql) => sql.includes('COUNT_BIG(*) AS Pending')
      ? Promise.reject(Object.assign(new Error('SELECT secret password'), { code: 'EREQUEST' })) : query(sql);
    return value;
  };
  const body = await (await GET()).json();
  assert.equal(body.outlook.reason, 'DATABASE_QUERY_FAILED');
  assert.doesNotMatch(JSON.stringify(body), /SELECT|secret|password/);
});

test("karışık hatırlatma hatası belirsizliği ve mevcut işletmen hata sayısını korur", async () => {
  const { reminderRunOutcome } = await import('../src/domain/reminders/reminderRunOutcome.js');
  const summary = { enabled: true, failureCodes: { SMTP_SEND_FAILED: 4, NO_RECIPIENTS: 2 }, results: [
    { status: 'FAILED', reason: 'SMTP_SEND_FAILED' },
    { status: 'PENDING', reason: 'MAIL_DELIVERY_UNCERTAIN' },
    { status: 'PENDING', reason: 'MAIL_DELIVERY_UNCERTAIN' }
  ] };
  const result = reminderRunOutcome(summary);
  assert.equal(result.failed, 3);
  assert.deepEqual(result.failureCodes, { SMTP_SEND_FAILED: 4, NO_RECIPIENTS: 2, MAIL_DELIVERY_UNCERTAIN: 2 });
  assert.match(deliveryRunMessage({ reminders: result }).text, /MAIL_DELIVERY_UNCERTAIN.*otomatik yeniden gönderilmeyecek/);
  assert.match(deliveryRunMessage({ reminders: result }).text, /SMTP_SEND_FAILED/);
});

for (const summary of [
  { ok: true, failed: 2 },
  { ok: true, results: [{ status: 'FAILED', reason: 'PROJECT_INACTIVE' }] },
  { ok: true, failed: 0, results: [{ status: 'FAILED', reason: 'SMTP_SEND_FAILED' }] },
  { ok: false, failed: 0, reason: 'SMTP_NOT_CONFIGURED' }
]) {
  test(`hatırlatma başarısızlığının tüm gösterimleri tutarlı sonuç üretir: ${JSON.stringify(summary)}`, async () => {
    const { reminderRunOutcome } = await import('../src/domain/reminders/reminderRunOutcome.js');
    const result = reminderRunOutcome(summary);
    assert.equal(result.ok, false);
    assert.equal(result.failed, Math.max(summary.failed || 0, summary.results?.length || 0));
    const message = deliveryRunMessage({ ok: true, reminders: { ...summary, enabled: true }, outlook: { ok: true, sent: 1 } });
    assert.equal(message.type, 'error');
    assert.match(message.text, /Outlook: 0 iş alındı, 1 gönderildi/);
    if (result.failed) assert.ok(message.text.includes(`${result.failed} başarısız`));
  });
}

test('gerçek hatırlatma SMTP reddi Outlook başarılıyken servis, HTTP ve arayüzde başarısızdır', async (t) => {
  const { db } = await stack(t);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-10T12:00:00Z') });
  await smtpServer(t, true);
  const now = new Date();
  db.tasks[0].TargetFinish = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  db.reminderSettings = { AutomaticEnabled: 1, WindowValue: 7, WindowUnit: 'day', FrequencyValue: 1, FrequencyUnit: 'day', RowVersion: Buffer.alloc(8, 1) };
  db.taskAssignees = [{ TaskId: TASK, Sicil: SICIL }];
  const response = await POST(new Request('http://localhost/reminders/run', { method: 'POST', headers: {
    'x-mergen-rota-confirm-delivery': '1', 'x-mergen-rota-settings-version': '0x0101010101010101'
  } }));
  const body = await response.json();
  assert.equal(body.reminders.failed, 1);
  assert.equal(body.reminders.results[0].status, 'FAILED');
  assert.equal(body.reminders.ok, false);
  assert.equal(body.outlook.ok, true);
  assert.equal(body.ok, false);
  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'SMTP_SEND_FAILED');
  assert.equal(deliveryRunMessage(body).type, 'error');
});

for (const reject of [false, true]) {
  test(`zamanlayıcı turu Outlook teslimat sonucunu arka plan ölçümüne yansıtır (ret: ${reject})`, async (t) => {
    const { pool } = await stack(t);
    await smtpServer(t, reject);
    const { resetTelemetryRegistryForTests, snapshotOperations } = await import('../src/server/observability/telemetryRegistry.js');
    process.env.MERGEN_ROTA_TELEMETRY_ENABLED = 'true';
    process.env.MERGEN_ROTA_REMINDER_CRON_SECRET = 'test-scheduler-secret';
    resetTelemetryRegistryForTests();
    t.after(resetTelemetryRegistryForTests);
    await addTaskToOutlook(pool, { taskId: TASK, sicil: SICIL, queueOnly: true });
    const response = await POST(new Request('http://localhost/reminders/run', {
      method: 'POST', headers: { 'x-mergen-rota-reminder-key': 'test-scheduler-secret' }
    }));
    assert.equal(response.status, reject ? 503 : 200);
    const operation = snapshotOperations().find((row) => row.operation === 'background.reminders.run');
    assert.ok(operation);
    assert.equal(operation.count, 1);
    assert.equal(operation.errorCount, reject ? 1 : 0);
    assert.equal(operation.topFailureCode, reject ? 'SMTP_SEND_FAILED' : null);
  });
}

test('geç geçmiş yanıtı güncel filtreyi ezmez ve yeni ayar sürümü açık onayı geçersiz kılar', async (t) => {
  const oldFetch = globalThis.fetch;
  const oldContext = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldContext; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  let releaseOld;
  let statusVersion = 'v1';
  globalThis.fetch = async (input) => {
    const url = new URL(input, 'http://localhost');
    if (!url.searchParams.has('durum')) return Response.json({
      settings: { ...DEFAULT_REMINDER_SETTINGS, automaticEnabled: true, rowVersion: 'v1' },
      smtpConfigured: true, consolidationReady: true, operations: { history: [] }
    });
    const trigger = url.searchParams.get('tetikleyici');
    if (!trigger) return new Promise((resolve) => { releaseOld = resolve; });
    return Response.json({
      smtpConfigured: true, consolidationReady: true, policies: { automaticEnabled: true, overdueEnabled: false, rowVersion: statusVersion },
      operations: { history: [{ id: trigger }], page: 1 }
    });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate();
  view.render();
  const history = () => findElement(view.output, (node) => node.type?.name === 'History');
  const operations = () => findElement(view.output, (node) => node.type?.name === 'Operations');
  operations().props.run('confirm');
  view.render();
  const oldResponse = releaseOld;
  statusVersion = 'v2';
  history().props.setQuery({ trigger: 'BULK', page: 1 });
  view.render();
  await immediate();
  view.render();
  assert.equal(history().props.status.operations.history[0].id, 'BULK');
  assert.equal(findElement(view.output, (node) => node.type?.name === 'TaskActionDialog').props.primary.disabled, true);
  oldResponse(Response.json({ consolidationReady: true, operations: { history: [{ id: 'old' }] } }));
  await immediate();
  view.render();
  assert.equal(history().props.status.operations.history[0].id, 'BULK');
});

test('güncel ayar sürümüyle eşleşmeyen onay hiç aday taramadan reddedilir', async (t) => {
  const { db } = await stack(t);
  db.reminderSettings = { AutomaticEnabled: 1, RowVersion: Buffer.alloc(8, 2) };
  db.reminderConsolidationReady = true;
  const response = await adminReminderAction(new Request('http://localhost/settings', {
    method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'deliver', confirmDelivery: true, settingsVersion: '0x0101010101010101' })
  }));
  const result = await response.json();
  assert.equal(response.status, 409);
  assert.equal(result.reason, 'SETTINGS_CHANGED');
  assert.equal(result.evaluated, 0);
  assert.ok(db.statements.every(({ sql }) => !sql.includes('TargetFinish >= @businessDate')));
});

test('tarayıcıdan gelen iki gerçek gönderim yolu onaylanan sürüm olmadan çalışmaz', async (t) => {
  const { db } = await stack(t);
  db.reminderSettings = { AutomaticEnabled: 1, RowVersion: Buffer.alloc(8, 2) };
  const admin = await adminReminderAction(new Request('http://localhost/settings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'deliver', confirmDelivery: true })
  }));
  assert.equal(admin.status, 400);
  for (const [version, status] of [[undefined, 400], ['0x0101010101010101', 409]]) {
    const headers = { 'x-mergen-rota-confirm-delivery': '1' };
    if (version) headers['x-mergen-rota-settings-version'] = version;
    const response = await POST(new Request('http://localhost/reminders/run', { method: 'POST', headers }));
    assert.equal(response.status, status);
    if (status === 409) assert.equal((await response.json()).error.code, 'SETTINGS_CHANGED');
  }
  assert.ok(db.statements.every(({ sql }) => !sql.includes('TargetFinish >= @businessDate') && !sql.includes('TargetFinish >= @today')));
});

for (const invalidBody of [false, true]) {
  test(`durum yenilemesinde ${invalidBody ? 'HTML yanıtı' : 'HTTP hatası'} önceki geçmişi yeni filtreye taşımaz`, async (t) => {
    const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
    t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; });
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    DataModeContext._currentValue = { dataMode: 'actual' };
    const pending = [];
    globalThis.fetch = async (input) => {
      const url = new URL(input, 'http://localhost');
      if (!url.searchParams.has('durum')) return Response.json({
        settings: DEFAULT_REMINDER_SETTINGS, consolidationReady: true, operations: { history: [] }
      });
      if (url.searchParams.has('tetikleyici')) return invalidBody
        ? new Response('<html>Oturum açın</html>', { headers: { 'content-type': 'text/html' } })
        : Response.json({}, { status: 503 });
      return new Promise((resolve) => pending.push(resolve));
    };
    const view = mountComponent(ReminderSettingsView, {});
    t.after(() => view.unmount());
    await immediate(); view.render();
    assert.equal(pending.length, 1);
    t.mock.timers.tick(16000);
    assert.equal(pending.length, 1);
    pending[0](Response.json({ consolidationReady: true, operations: {
      page: 1, hasMore: true, nextCursor: 'ikinci-sayfa', history: [{ id: 'unfiltered', trigger: 'ADMIN', status: 'SENT' }]
    } }));
    await immediate(); view.render();
    const history = () => findElement(view.output, (node) => node.type?.name === 'History');
    const table = () => {
      const section = history();
      return findElement(section.type(section.props), (node) => node.type === 'table');
    };
    assert.ok(table());
    history().props.setQuery({ ...history().props.query, trigger: 'BULK' });
    view.render(); await immediate(); view.render();
    assert.equal(table(), null);
    const section = history();
    assert.ok(section.props.error);
    assert.equal(findElement(section.type(section.props), (node) => node.props?.children === 'Sonraki').props.disabled, true);
    const action = (label) => findElement(section.type(section.props), (node) => node.props?.children === label);
    assert.ok(action('Yeniden dene'));
    action('Süzgeçleri temizle').props.onClick();
    view.render(); await immediate();
    pending.at(-1)(Response.json({ consolidationReady: true, operations: { page: 1, history: [] } }));
    await immediate(); view.render();
    assert.ok(table());
  });
}

test('durumdan yeni ilke sürümü gelirse yönetici formu yeniden yükleyip onaylar', async (t) => {
  const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  let reads = 0, submitted = null;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input, 'http://localhost');
    if (options.method === 'POST') {
      submitted = JSON.parse(options.body);
      return Response.json({ ok: true, enabled: true });
    }
    if (url.searchParams.has('durum')) return Response.json({
      smtpConfigured: true, consolidationReady: true, policies: { automaticEnabled: true, rowVersion: 'v2' }, operations: { history: [] }
    });
    return Response.json({
      settings: { ...DEFAULT_REMINDER_SETTINGS, automaticEnabled: true, rowVersion: ++reads === 1 ? 'v1' : 'v2' },
      smtpConfigured: true, consolidationReady: true, operations: { history: [] }
    });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate(); view.render(); await immediate(); view.render();
  const operations = () => findElement(view.output, (node) => node.type?.name === 'Operations');
  assert.equal(operations().props.canDeliver, false);
  await operations().props.run('confirm');
  assert.equal(submitted, null);
  const reload = findElement(view.output, (node) => node.props?.children === 'Ayarları yeniden yükle');
  reload.props.onClick();
  await immediate(); view.render(); await immediate(); view.render();
  assert.equal(operations().props.canDeliver, true);
  await operations().props.run('confirm');
  view.render();
  await findElement(view.output, (node) => node.type?.name === 'TaskActionDialog').props.primary.onClick();
  assert.equal(submitted.settingsVersion, 'v2');
});

for (const persisted of [true, false]) {
  test(`toplu gönderim seçili görev kaydını bekler ve sonucu denetler (${persisted})`, async (t) => {
    const oldFetch = globalThis.fetch, oldState = globalThis[CLIENT_STATE];
    t.after(() => { globalThis.fetch = oldFetch; globalThis[CLIENT_STATE] = oldState; });
    let settle, calls = 0;
    globalThis[CLIENT_STATE] = { actions: {
      flushTaskEdits: () => new Promise((resolve) => { settle = resolve; })
    } };
    globalThis.fetch = async (_input, { method }) => {
      if (method === 'GET') return Response.json({ consolidationReady: true });
      calls += 1;
      return Response.json({ ok: true, enabled: true, emailsSent: 1, tasksSent: 1 });
    };
    const view = mountComponent(BulkReminderAction, { tasks: [{ id: TASK }] });
    t.after(() => view.unmount());
    await immediate();
    view.render();
    findElement(view.output, (node) => node.type === 'button').props.onClick();
    view.render();
    const delivery = findElement(view.output, (node) => node.type?.name === 'TaskActionDialog').props.primary.onClick();
    assert.equal(calls, 0);
    settle({ ok: persisted });
    await delivery;
    view.render();
    assert.equal(calls, persisted ? 1 : 0);
    assert.equal(findElement(view.output, (node) => node.type === 'button').props.disabled, false);
    const result = findElement(view.output, (node) => node.type?.name === 'BulkNotice');
    assert.match(result.props.text, persisted ? /1 e-posta SMTP/ : /Görev değişiklikleri kaydedilemedi/);
  });
}

test('eski biçimdeki kısmi teslimat uyarı olarak gösterilir', () => {
  const message = deliveryRunMessage({ enabled: true, sent: 1, skipped: 0, failed: 0, partial: 1 });
  assert.equal(message.type, 'warning');
  assert.match(message.text, /kısmi alıcı teslimatı/);
});

test('ortak JSON okuyucu gövdesiz ve geçersiz boş istekleri ayırır', async () => {
  const { readBoundedJsonBody } = await import('../src/server/http/boundedJsonBody.js');
  const opts = { maxBytes: 20, sizeMessage: 'Boyut sınırı', invalidMessage: 'JSON geçersiz' };
  assert.equal(await readBoundedJsonBody({}, opts), null);
  const payload = new Response('{"ok":true}').body;
  assert.deepEqual(await readBoundedJsonBody({ body: payload }, opts), { ok: true });
  await assert.rejects(() => readBoundedJsonBody({ body: new Response('').body }, opts), { status: 400 });
});

test('bilinen sahiplik çakışması ve atlama adetleri hata özetinde korunur', () => {
  const result = deliveryRunMessage({ ok: false, enabled: true, reason: 'ALREADY_SENT', emailsSent: 0,
    claimSkippedReasons: { ALREADY_SENT: 2 }, legacySkippedReasons: { ALREADY_SENT: 1 } });
  assert.match(result.text, /2 görev–alıcı eşleşmesi atlandı/);
  assert.match(result.text, /1 eski görev atlandı/);
  assert.doesNotMatch(result.text, /UNEXPECTED_ERROR/);
  assert.equal(result.text.split('\n').length, 3);
});

test('eski atlama nedeni bir kez, toplu bekleme ise güncel süreyle gösterilir', () => {
  const legacy = deliveryRunMessage({ ok: false, enabled: true, reason: 'OVERDUE_DISABLED', emailsSent: 0,
    legacySkippedReasons: { OVERDUE_DISABLED: 1 } });
  assert.equal(legacy.text.match(/Gecikme ilkesi kapalı/g)?.length, 1);
  assert.doesNotMatch(legacy.text, /UNEXPECTED_ERROR/);
  const bulk = deliveryRunMessage({ enabled: true, trigger: 'BULK', emailsSent: 1, partial: 1, retryAfterSeconds: 23,
    claimSkippedReasons: { MANUAL_REMINDER_RATE_LIMITED: 1, TASK_CHANGED: 1 } });
  assert.match(bulk.text, /23 saniye sonra/);
  assert.match(bulk.text, /güncel seçimi yeniden onaylayın/);
  assert.doesNotMatch(bulk.text, /sonraki turda/);
});

test('toplu kullanılabilirlik geçici hatadan sonra seçim korunarak yeniden denetlenir', async (t) => {
  const oldFetch = globalThis.fetch, oldState = globalThis[CLIENT_STATE];
  t.after(() => { globalThis.fetch = oldFetch; globalThis[CLIENT_STATE] = oldState; });
  globalThis[CLIENT_STATE] = { actions: {} };
  let attempts = 0;
  globalThis.fetch = async () => ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ consolidationReady: true });
  const view = mountComponent(BulkReminderAction, { tasks: [{ id: TASK }] });
  t.after(() => view.unmount());
  await immediate(); view.render();
  assert.equal(findElement(view.output, (node) => node.type === 'button').props.disabled, true);
  findElement(view.output, (node) => node.props?.['aria-label'] === 'Hatırlatma kullanılabilirliğini yeniden denetle').props.onClick();
  view.render(); await immediate(); view.render();
  const button = findElement(view.output, (node) => node.type === 'button');
  assert.equal(button.props.disabled, false);
  button.props.onClick(); view.render();
  const dialog = findElement(view.output, (node) => node.type?.name === 'TaskActionDialog');
  assert.ok(dialog);
  assert.equal(attempts, 2);
});

test('0021 yokken toplu eylem kapalı kalır ve modern ayarlar sessizce atılmaz', async (t) => {
  const { db } = await stack(t);
  const availability = await bulkReminderAvailability(new Request('http://localhost/reminders/bulk'));
  assert.deepEqual(await availability.json(), { consolidationReady: false });
  const prevFetch = globalThis.fetch, prevState = globalThis[CLIENT_STATE];
  t.after(() => { globalThis.fetch = prevFetch; globalThis[CLIENT_STATE] = prevState; });
  globalThis.fetch = async () => new Response(JSON.stringify({ consolidationReady: false }));
  globalThis[CLIENT_STATE] = { actions: { flushTaskEdits: () => assert.fail('Görev kaydedilmemeli') } };
  const view = mountComponent(BulkReminderAction, { tasks: [{ id: TASK }] });
  t.after(() => view.unmount());
  await immediate();
  view.render();
  assert.equal(findElement(view.output, (node) => node.type === 'button').props.disabled, true);
  assert.match(findElement(view.output, (node) => node.props?.role === 'status').props.children, /bu kurulumda henüz açık değil/);

  const before = db.reminderSettings;
  const request = (body) => new Request('http://localhost/reminder-settings', {
    method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body)
  });
  const modern = await saveReminderSettings(request({ automaticEnabled: true, overdueEnabled: true }));
  assert.equal(modern.status, 503);
  assert.equal(db.reminderSettings, before);
  const legacy = await saveReminderSettings(request({ automaticEnabled: true }));
  assert.equal(legacy.status, 200);
});

test('ayar çakışmasında taslak yalnız onaylı başarılı yenilemede bırakılır', async (t) => {
  const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  let version = 'v1', rejectReload = false;
  globalThis.fetch = async (input, { method }) => {
    if (method === 'POST') return Response.json({ expectedEmails: 3, settingsVersion: version });
    if (method === 'PUT') return Response.json({ error: { code: 'VERSION_CONFLICT', message: 'Çakışma' } }, { status: 409 });
    const policies = { automaticEnabled: true, rowVersion: version };
    const operations = { history: [] };
    if (new URL(input, 'http://localhost').searchParams.has('durum')) return Response.json({ consolidationReady: true, policies, operations });
    if (rejectReload) return Response.json({ message: 'Geçici yükleme hatası' }, { status: 503 });
    return Response.json({ settings: { ...DEFAULT_REMINDER_SETTINGS, ...policies, consolidatedSubject: version },
      policies, smtpConfigured: true, consolidationReady: true, operations });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  const settle = async () => { await immediate(); view.render(); await immediate(); view.render(); };
  await settle();
  const find = (predicate) => findElement(view.output, predicate);
  const subject = () => find((node) => node.type === 'input' && node.props?.maxLength === 400);
  await find((node) => node.type?.name === 'Operations').props.run('simulate');
  await settle();
  assert.equal(find((node) => node.type?.name === 'SimulationResults').props.result.expectedEmails, 3);
  subject().props.onChange({ target: { value: 'Taslak' } });
  view.render();
  version = 'v2';
  await find((node) => node.props?.children === 'Ayarları kaydet').props.onClick();
  view.render();
  const reload = () => find((node) => node.props?.children === 'Ayarları yeniden yükle').props.onClick();
  const dialog = () => find((node) => node.type?.name === 'TaskActionDialog');
  reload(); view.render();
  dialog().props.secondary.onClick(); view.render();
  assert.equal(subject().props.value, 'Taslak');
  rejectReload = true;
  reload(); view.render(); dialog().props.primary.onClick();
  await settle();
  assert.equal(find((node) => node.props?.role === 'alert').props.children, 'Geçici yükleme hatası');
  assert.equal(subject().props.value, 'Taslak');
  rejectReload = false;
  reload(); view.render(); dialog().props.primary.onClick();
  await settle();
  assert.equal(subject().props.value, 'v2');
  assert.equal(find((node) => node.type?.name === 'SimulationResults').props.result, null);
  assert.equal(find((node) => node.props?.role === 'alert'), null);
  assert.equal(find((node) => node.props?.children === 'Çakışma'), null);
});

test('başarısız durum yenilemesinde farklı ayar sürümünün benzetimi gizlenir', async (t) => {
  const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  globalThis.fetch = async (input, { method }) => {
    if (method === 'POST') return Response.json({ expectedEmails: 42, settingsVersion: 'v2' });
    if (new URL(input, 'http://localhost').searchParams.has('durum')) return new Response(null, { status: 503 });
    return Response.json({ settings: { ...DEFAULT_REMINDER_SETTINGS, rowVersion: 'v1' }, consolidationReady: true });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate(); view.render();
  await findElement(view.output, (node) => node.type?.name === 'Operations').props.run('simulate');
  view.render();
  assert.equal(findElement(view.output, (node) => node.type?.name === 'SimulationResults').props.result, null);
  assert.ok(findElement(view.output, (node) => node.props?.children === 'Benzetim farklı bir kayıtlı ayar sürümüyle çalıştı. Ayarları yeniden yükleyin.'));
});

test('ayar isteği beklenmedik biçimde reddedilirse yükleme ve kaydetme yeniden denenebilir', async (t) => {
  const { activateActualIdAliases } = await import('../src/data/api/activeActualIdAliases.js');
  const oldMode = DataModeContext._currentValue;
  t.after(() => { DataModeContext._currentValue = oldMode; activateActualIdAliases(new Map()); });
  DataModeContext._currentValue = { dataMode: 'actual' };
  let reject = true;
  activateActualIdAliases(new Map(), () => {
    if (reject) throw new Error('Sentetik oturum okuma hatası');
    return 'sentetik-hesap';
  });
  t.mock.method(globalThis, 'fetch', async (input, { method }) => {
    if (new URL(input, 'http://localhost').searchParams.has('durum')) {
      return Response.json({ consolidationReady: false, history: [] });
    }
    return Response.json({ settings: { ...DEFAULT_REMINDER_SETTINGS, rowVersion: null }, saved: method === 'PUT' });
  });
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  const find = (predicate) => findElement(view.output, predicate);
  const settle = async () => { await immediate(); view.render(); await immediate(); view.render(); };
  await settle();
  assert.equal(view.output.props.loading, false);
  assert.equal(view.output.props.error, 'Hatırlatma ayarları alınamadı.');
  assert.equal(view.output.props.actions.props.disabled, false);
  reject = false;
  view.output.props.actions.props.onClick();
  await settle();
  const subject = find((node) => node.type === 'input' && node.props?.maxLength === 400);
  subject.props.onChange({ target: { value: 'Taslak konu' } });
  view.render();
  const save = () => find((node) => node.props?.children === 'Ayarları kaydet');
  reject = true;
  await save().props.onClick();
  view.render();
  assert.equal(save().props.disabled, false);
  assert.ok(find((node) => node.props?.children === 'Hatırlatma ayarlarının kaydedildiği doğrulanamadı.'));
  assert.equal(find((node) => node.type === 'input' && node.props?.maxLength === 400).props.value, 'Taslak konu');
  reject = false;
  await save().props.onClick();
  view.render();
  assert.ok(find((node) => node.props?.children === 'Hatırlatma ayarları kaydedildi.'));
});

test('0021 sonrasında durum yenilemesi açık taslağı ve modern işlemleri korur', async (t) => {
  const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; AdminRefreshContext._currentValue = 0; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  let migrated = false;
  globalThis.fetch = async (input) => {
    if (new URL(input, 'http://localhost').searchParams.has('durum')) {
      return Response.json({ schemaReady: true, consolidationReady: migrated, history: [], operations: migrated ? { history: [] } : null, policies: { rowVersion: null } });
    }
    return Response.json({ settings: DEFAULT_REMINDER_SETTINGS, schemaReady: true, consolidationReady: false });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate(); view.render(); await immediate(); view.render();
  const operations = () => findElement(view.output, (node) => node.type?.name === 'Operations');
  const subject = () => findElement(view.output, (node) => node.type === 'input' && node.props?.maxLength === 400);
  assert.equal(operations().props.modern, false);
  subject().props.onChange({ target: { value: 'Açık taslak' } });
  view.render();
  migrated = true;
  // Sayfanın tek Yenile düğmesi sayacı artırır; hatırlatma sekmesi de bu sayacı izler.
  AdminRefreshContext._currentValue += 1;
  view.render(); await immediate(); view.render();
  assert.equal(operations().props.modern, true);
  assert.equal(subject().props.value, 'Açık taslak');
});

test('onay denetiminden sonra ayar değişirse yönetici turu Outlook kuyruğunu başlatmaz', async (t) => {
  const { db, pool } = await stack(t);
  db.reminderSettings = { SettingsId: 1, RowVersion: Buffer.from('0101010101010101', 'hex') };
  const messages = await smtpServer(t);
  await addTaskToOutlook(pool, { taskId: TASK, sicil: SICIL, queueOnly: true });
  const request = pool.request.bind(pool);
  let settingsLoads = 0;
  t.mock.method(pool, 'request', () => {
    const req = request(), query = req.query.bind(req);
    req.query = (statement) => {
      if (statement.includes('OUTER APPLY (SELECT TOP (1) * FROM dbo.MR_ReminderSettings') && ++settingsLoads === 2) {
        db.reminderSettings.RowVersion = Buffer.from('0202020202020202', 'hex');
      }
      return query(statement);
    };
    return req;
  });
  const result = await POST(new Request('http://localhost/reminders/run', { method: 'POST', headers: {
    origin: 'http://localhost', 'x-mergen-rota-confirm-delivery': '1', 'x-mergen-rota-settings-version': '0x0101010101010101'
  } }));
  assert.equal(result.status, 409);
  assert.equal((await result.json()).outlook.skipped, true);
  assert.equal(messages.length, 0);
});

test('öz testte SMTP kabulünden sonra dolan istek süresi kalıcı başarıyı gizlemez', async (t) => {
  const { pool, db } = await stack(t);
  db.reminderConsolidationReady = true;
  const messages = await smtpServer(t);
  const timer = globalThis.setTimeout;
  let expireRequest;
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    if (delay === 90000) expireRequest = () => callback(...args);
    return timer(callback, delay, ...args);
  });
  const original = pool.request.bind(pool);
  let persisted = null;
  t.mock.method(pool, 'request', () => {
    const request = original(), query = request.query.bind(request), input = request.input.bind(request);
    const params = {};
    request.input = (name, type, value) => { params[name] = value; return input(name, type, value); };
    request.query = async (statement) => {
      if (statement.includes("SELECT @runId, 'TEST'")) return { recordset: [{ MessageId: 1 }] };
      if (statement.includes('DECLARE @finished')) {
        assert.equal(messages.length, 1);
        expireRequest();
        persisted = { id: params.messageId, status: params.status, acceptedAt: params.acceptedAt };
        return { recordset: [] };
      }
      return query(statement);
    };
    return request;
  });
  const response = await adminReminderAction(new Request('http://localhost/admin/reminder-settings', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ action: 'test-self' })
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, reason: null, status: 'SENT' });
  assert.equal(persisted.id, 1);
  assert.equal(persisted.status, 'SENT');
  assert.ok(persisted.acceptedAt instanceof Date);
});

test('öz test kesin SMTP kabulünde SQL sonuçlandırma doğrulanamazsa HTTP 503 döner', async (t) => {
  const { pool, db } = await stack(t);
  db.reminderSettings = { SettingsId: 1 };
  db.reminderConsolidationReady = true;
  const messages = await smtpServer(t);
  const originalRequest = pool.request.bind(pool);
  let finalizations = 0;
  t.mock.method(pool, 'request', () => {
    const request = originalRequest();
    const query = request.query.bind(request);
    request.query = (statement) => {
      if (statement.includes("SELECT @runId, 'TEST'")) return Promise.resolve({ recordset: [{ MessageId: 1 }] });
      if (statement.includes('DECLARE @finished')) {
        finalizations += 1;
        return Promise.reject(new Error('Sentetik SQL hatası'));
      }
      return query(statement);
    };
    return request;
  });
  const response = await adminReminderAction(new Request('http://localhost/admin/reminder-settings', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ action: 'test-self' })
  }));
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'REMINDER_AUDIT_FAILED');
  assert.equal(body.status, 'SENT');
  assert.equal(finalizations, 2);
  assert.equal(messages.length, 1);
});

test('bekleyen JSON gövdesi süre dolunca bırakılır ve BOM boyut sınırına dahildir', async () => {
  const { readBoundedJsonBody } = await import('../src/server/http/boundedJsonBody.js');
  const options = { maxBytes: 5, sizeMessage: 'Boyut sınırı', invalidMessage: 'JSON geçersiz' };
  const bytes = Uint8Array.of(239, 187, 191, 123, 125);
  assert.deepEqual(await readBoundedJsonBody(new Response(bytes), options), {});
  await assert.rejects(readBoundedJsonBody(new Response(bytes), { ...options, maxBytes: 4 }), { status: 413 });
  const controller = new AbortController();
  let cancelled = false;
  const body = new ReadableStream({
    start(stream) { stream.enqueue(Uint8Array.of(123)); },
    cancel() { cancelled = true; }
  });
  const read = readBoundedJsonBody({ body }, { ...options, signal: controller.signal });
  await immediate();
  controller.abort(new Error('Süre doldu'));
  await assert.rejects(read, /Süre doldu/);
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test('geçmiş sorgusu başarısızken yönetici ayarları yükleyebilir ve kaydedebilir', async (t) => {
  const { pool, db } = await stack(t);
  db.reminderConsolidationReady = true;
  const original = pool.request.bind(pool);
  let historyQueries = 0;
  t.mock.method(pool, 'request', () => {
    const request = original(), query = request.query.bind(request);
    request.query = async (statement) => {
      if (statement.includes('WITH RecentMessages AS')) {
        historyQueries += 1;
        throw Object.assign(new Error('Sentetik SQL zaman aşımı'), { code: 'ETIMEOUT' });
      }
      return query(statement);
    };
    return request;
  });
  const address = 'http://localhost/reminder-settings';
  const initial = await loadAdminReminderSettings(new Request(address));
  assert.equal(initial.status, 200);
  assert.equal((await initial.json()).settings.rowVersion, null);
  const activity = await loadAdminReminderSettings(new Request(address + '?durum=1'));
  assert.equal(activity.status, 500);
  const saved = await saveReminderSettings(new Request(address, { method: 'PUT',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ rowVersion: null, overdueEnabled: true, consolidatedSubject: 'Yeni konu' })
  }));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).settings.consolidatedSubject, 'Yeni konu');
  assert.equal(historyQueries, 1);
});

test('eşzamanlı yönetici kaydında yanıt yalnız kendi yazmasının sürümünü döndürür', async (t) => {
  const { pool, db } = await stack(t);
  db.reminderConsolidationReady = true;
  const original = pool.request.bind(pool);
  t.mock.method(pool, 'request', () => {
    const request = original(), query = request.query.bind(request);
    request.query = async (statement) => {
      const result = await query(statement);
      if (statement.includes('UPDATE dbo.MR_ReminderSettings') && db.reminderSettings?.ConsolidatedSubjectTemplate === 'İlk konu') {
        db.reminderSettings = { ...db.reminderSettings, ConsolidatedSubjectTemplate: 'Sonraki konu',
          AutomaticEnabled: true, RowVersion: Buffer.from('0101010101010101', 'hex') };
      }
      return result;
    };
    return request;
  });
  const send = (rowVersion) => saveReminderSettings(new Request('http://localhost/reminder-settings', {
    method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ rowVersion, automaticEnabled: false, consolidatedSubject: 'İlk konu' })
  }));
  const first = await send(null);
  assert.equal(first.status, 200);
  const { settings } = await first.json();
  assert.equal(settings.consolidatedSubject, 'İlk konu');
  assert.equal(settings.automaticEnabled, false);
  assert.notEqual(settings.rowVersion, '0x0101010101010101');
  assert.equal((await send(null)).status, 409);
  assert.equal(db.reminderSettings.ConsolidatedSubjectTemplate, 'Sonraki konu');
  db.reminderSettings = null;
  assert.equal((await send(settings.rowVersion)).status, 409);
  assert.equal(db.reminderSettings, null);
});

test('HTML başarı yanıtı açık taslağı veya öz test sonucunu değiştirmez', async (t) => {
  const oldFetch = globalThis.fetch, oldMode = DataModeContext._currentValue;
  t.after(() => { globalThis.fetch = oldFetch; DataModeContext._currentValue = oldMode; });
  DataModeContext._currentValue = { dataMode: 'actual' };
  globalThis.fetch = async (url, { method }) => {
    if (method !== 'GET') return new Response('<html>Oturum</html>');
    if (String(url).includes('durum=1')) return Response.json({ consolidationReady: true, operations: { history: [] } });
    return Response.json({ settings: { ...DEFAULT_REMINDER_SETTINGS, rowVersion: null }, consolidationReady: true });
  };
  const view = mountComponent(ReminderSettingsView, {});
  t.after(() => view.unmount());
  await immediate(); view.render();
  const find = (predicate) => findElement(view.output, predicate);
  const subject = () => find((node) => node.type === 'input' && node.props.maxLength === 400);
  subject().props.onChange({ target: { value: 'Kaydedilmemiş konu' } });
  view.render();
  await find((node) => node.props?.children === 'Ayarları kaydet').props.onClick();
  view.render();
  assert.equal(subject().props.value, 'Kaydedilmemiş konu');
  assert.ok(find((node) => node.props?.children === 'Sunucu yanıtı doğrulanamadı. İşlemin sonucunu yeniden denetleyin.'));
  await find((node) => node.type?.name === 'Operations').props.run('test-self');
  view.render();
  assert.ok(find((node) => node.props?.children === 'Sunucu yanıtı doğrulanamadı. İşlemin sonucunu yeniden denetleyin.'));
  assert.equal(find((node) => node.props?.children === 'Test e-postası, dizindeki kurumsal adresiniz için SMTP sunucusunca kabul edildi.'), null);
});

test('toplu seçim sınırı görünür ve kayıt beklerken seçim değişirse POST yapılmaz', async (t) => {
  const oldFetch = globalThis.fetch, oldState = globalThis[CLIENT_STATE];
  t.after(() => { globalThis.fetch = oldFetch; globalThis[CLIENT_STATE] = oldState; });
  let resolveEdits, requests = 0;
  const edits = new Promise((resolve) => { resolveEdits = resolve; });
  globalThis[CLIENT_STATE] = { actions: { flushTaskEdits: () => edits } };
  globalThis.fetch = async (_input, { method }) => {
    if (method === 'POST') requests += 1;
    return Response.json({ consolidationReady: true });
  };
  const tasks = Array.from({ length: 26 }, (_, index) => ({ id: String(index) }));
  const view = mountComponent(BulkReminderAction, { tasks });
  t.after(() => view.unmount());
  await immediate(); view.render();
  const find = (predicate) => findElement(view.output, predicate);
  const button = () => find((node) => node.type === 'button');
  assert.equal(button().props.disabled, true);
  assert.match(find((node) => node.props?.id === button().props['aria-describedby']).props.children, /En fazla 25 görev/);
  view.render({ tasks: tasks.slice(0, 25) });
  assert.equal(button().props.disabled, false);
  button().props.onClick(); view.render();
  const send = find((node) => node.type?.name === 'TaskActionDialog').props.primary.onClick();
  view.render({ tasks: tasks.slice(0, 24) });
  resolveEdits({ ok: true });
  await send;
  view.render();
  assert.equal(requests, 0);
  assert.match(find((node) => node.type?.name === 'BulkNotice').props.text, /güncel seçimi onaylayın/);
});

for (const initial of [new Response('<html>Oturum</html>'), Response.json({ consolidationReady: false })]) {
  test('toplu kullanılabilirlik açıklaması doğru ve güncel sonuç yeniden alınabilir', async (t) => {
    const oldFetch = globalThis.fetch, oldState = globalThis[CLIENT_STATE];
    t.after(() => { globalThis.fetch = oldFetch; globalThis[CLIENT_STATE] = oldState; });
    globalThis[CLIENT_STATE] = { actions: {} };
    let checks = 0;
    globalThis.fetch = async () => ++checks === 1 ? initial : Response.json({ consolidationReady: true });
    const view = mountComponent(BulkReminderAction, { tasks: [{ id: TASK }] });
    t.after(() => view.unmount());
    await immediate(); view.render();
    const find = (predicate) => findElement(view.output, predicate);
    assert.match(find((node) => node.props?.role === 'status').props.children,
      initial.headers.get('content-type').includes('json') ? /bu kurulumda henüz açık değil/ : /doğrulanamadı/);
    find((node) => node.props?.['aria-label'] === 'Hatırlatma kullanılabilirliğini yeniden denetle').props.onClick();
    view.render(); await immediate(); view.render();
    assert.equal(find((node) => node.type === 'button').props.disabled, false);
    assert.equal(checks, 2);
  });
}

for (const action of ['simulate', 'test-self']) {
  test(`yönetici ${action} işlemi geciken ayar sorgusunu iptal eder`, async (t) => {
    const { pool, db } = await stack(t);
    db.reminderConsolidationReady = true;
    const timer = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) =>
      timer(callback, delay === 90000 ? 35 : delay, ...args));
    const keepAlive = setTimeout(() => {}, 1000);
    t.after(() => clearTimeout(keepAlive));
    const original = pool.request.bind(pool);
    let cancelled = false;
    let prepareAction = false;
    t.mock.method(pool, 'request', () => {
      const request = original(), query = request.query.bind(request);
      request.cancel = () => { cancelled = true; };
      request.query = (statement) => {
        if (statement.includes('OUTER APPLY (SELECT TOP (1) * FROM dbo.MR_ReminderSettings')) return new Promise(() => {});
        if (statement.includes('SELECT @runId') || statement.includes('priority.LastTaskAttemptAt')) prepareAction = true;
        return query(statement);
      };
      return request;
    });
    const result = await adminReminderAction(new Request('http://localhost/reminder-settings', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ action })
    }));
    assert.equal(result.status, 503);
    assert.equal((await result.json()).error.code, 'REMINDER_RUN_TIMEOUT');
    assert.equal(cancelled, true);
    assert.equal(prepareAction, false);
  });
}

test('eski kurtarma hatasının geçmişi günlük kabulü korur, başarısız denemeyi kabul saymaz', async () => {
  const { loadReminderOperations } = await import('../src/server/reminders/consolidatedReminderStore.js');
  const { writeRecipientProgress, orderAndFingerprintRecipients } = await import('../src/server/reminders/reminderRecipientProgress.js');
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['kalan@example.test']),
    ['0'], { day: '2026-12-04', accepted: 1 });
  const rows = [
    { EntryId: 1, TriggerCode: 'LEGACY', Status: 'FAILED', FailureCode: 'PROJECT_INACTIVE', RecipientCount: 1, RecipientDigest: digest },
    { EntryId: 2, TriggerCode: 'LEGACY', Status: 'FAILED', FailureCode: 'SMTP_SEND_FAILED', RecipientCount: 1, RecipientDigest: 'k***@example.test' }
  ];
  const executor = { request: () => ({ input() {}, async query() {
    return { recordsets: [rows, [{ EmailsToday: 1 }]] };
  } }) };
  const { history, stats } = await loadReminderOperations(executor);
  assert.deepEqual(history.map(({ acceptedCount }) => acceptedCount), [1, 0]);
  assert.equal(stats.emailsToday, 1);
});

test('geçmiş sorgusunda değişkenler benzersizdir ve erken sınır yalnız kaynakta süzülebilen alanlara uygulanır', async () => {
  const { loadReminderOperations } = await import('../src/server/reminders/consolidatedReminderStore.js');
  const run = async (filters) => {
    const inputs = new Map();
    let statement = '';
    await loadReminderOperations({ request: () => ({
      input(name, _type, value) { inputs.set(name, value); },
      async query(text) { statement = text; return { recordsets: [] }; }
    }) }, { filters });
    return { inputs, statement };
  };
  const { inputs, statement } = await run({});
  // SQL Server değişken adında büyük/küçük harf ayırmaz: `@toDay` ile `@today` çakışır.
  const names = [...inputs.keys(), ...[...statement.matchAll(/DECLARE @(\w+)/g)].map(([, name]) => name)];
  const folded = names.map((name) => name.toLowerCase());
  assert.equal(new Set(folded).size, names.length);
  const used = new Set([...statement.matchAll(/@(\w+)/g)].map(([, name]) => name.toLowerCase()));
  assert.deepEqual([...used].filter((name) => !folded.includes(name)), []);
  assert.equal(inputs.get('historyBound'), 21);
  const narrowed = (await run({ from: '2026-12-01', to: '2026-02-30', category: 'TODAY', result: 'PARTIAL', emails: '2-', tasks: 'x' })).inputs;
  assert.deepEqual(['firstDay', 'lastDay', 'categoryMask', 'result', 'emailsMin', 'emailsMax', 'tasksMin'].map((name) => narrowed.get(name)),
    ['2026-12-01', null, 2, 'PARTIAL', 2, null, null]);
  assert.equal(narrowed.has('historyBound'), false);
  const computed = await run({ emails: '1-' });
  assert.doesNotMatch(computed.statement, /TOP \(@historyBound\)|ORDER BY occurrence.RecordedAt/);
  const dated = await run({ from: '2026-12-01', tasks: '1-' });
  assert.equal(dated.inputs.get('historyBound'), 21);
  assert.equal(dated.statement.match(/occurrence.RecordedAt >= CAST/g).length, 2);
  assert.equal((await run({ to: '9999-12-30' })).inputs.get('lastDay'), '9999-12-30');
  await assert.rejects(run({ to: '9999-12-31' }), /geçerli bir tarih/);
});

test('süresi dolan eski ilerlemede kesin SMTP kabulleri geçmişte korunur', async () => {
  const { loadReminderOperations } = await import('../src/server/reminders/consolidatedReminderStore.js');
  const { writeRecipientProgress, orderAndFingerprintRecipients } = await import('../src/server/reminders/reminderRecipientProgress.js');
  const fingerprint = orderAndFingerprintRecipients(['kalan@example.test']);
  const digest = writeRecipientProgress(fingerprint, ['0'], { day: '2026-12-03', accepted: 1 });
  const executor = { request: () => ({
    input() {},
    async query() {
      return { recordsets: [[{ EntryId: 1, TriggerCode: 'INDIVIDUAL', Status: 'FAILED',
        FailureCode: 'RECIPIENTS_EXPIRED', RecipientCount: 1, RecipientDigest: digest }], [{ Pending: 0, Unsuccessful: 1 }]] };
    }
  }) };
  const { history, stats } = await loadReminderOperations(executor);
  assert.equal(history[0].acceptedCount, 1);
  assert.equal(stats.pending, 0);
  assert.equal(stats.unsuccessful, 1);
});

test('gecikme ilkesi bekleme durumu yönetici gönderim özetinde görünür', () => {
  const result = deliveryRunMessage({ enabled: true, emailsSent: 0, tasksSent: 0, overdueWaiting: true });
  assert.match(result.text, /09\.00’ı bekliyor/);
});

test('hatırlatma bağlantısından veri kipi değişirken önce açık düzenlemeler kaydedilir', async (t) => {
  const previous = DataModeContext._currentValue;
  t.after(() => { DataModeContext._currentValue = previous; });
  let transition, canSave = false;
  const modes = [];
  DataModeContext._currentValue = { dataMode: 'demo', async setDataMode(mode) { modes.push(mode); } };
  const view = mountComponent(() => {
    transition = useDataModeTransition(async () => canSave
      ? { ok: true } : { ok: false, error: { message: 'Veri kaydedilemedi.' } });
    return null;
  }, {});
  t.after(() => view.unmount());
  await transition.switchMode('actual');
  view.render();
  assert.equal(transition.switchError, 'Veri kaydedilemedi.');
  assert.deepEqual(modes, []);
  canSave = true;
  await transition.switchMode('actual');
  view.render();
  assert.deepEqual(modes, ['actual']);
  assert.equal(transition.switchError, null);
});

for (const failure of ['kaydetme', 'geçiş']) {
  test(`veri kipi değişiminde ${failure} reddi ekranda gösterilir ve yeniden denemeye izin verir`, async (t) => {
    const previous = DataModeContext._currentValue;
    t.after(() => { DataModeContext._currentValue = previous; });
    let transition, attempted = 0;
    DataModeContext._currentValue = { dataMode: 'demo', async setDataMode() {
      attempted += 1;
      throw new Error('Sentetik kip hatası');
    } };
    const view = mountComponent(() => {
      transition = useDataModeTransition(async () => {
        if (failure === 'kaydetme') throw new Error('Sentetik yazma hatası');
        return { ok: true };
      });
      return null;
    }, {});
    t.after(() => view.unmount());
    await transition.switchMode('actual');
    view.render();
    assert.equal(transition.switching, false);
    assert.equal(transition.switchError, 'Veri kipi değiştirilemedi. Yeniden deneyin.');
    assert.equal(attempted, Number(failure === 'geçiş'));
  });
}

test('günlük hata sayacı eski otomatik teslimatın ilk aralık kapanışını kullanır', async () => {
  const { REMINDER_OPERATIONS_SQL } = await import('../src/server/reminders/consolidatedReminderQueries.js');
  const counts = REMINDER_OPERATIONS_SQL.slice(REMINDER_OPERATIONS_SQL.indexOf('AS Pending,'));
  assert.match(counts, /DATEDIFF_BIG\(minute, CreatedAt, dueClock\.Utc\)/);
  assert.match(counts, /FailureCode = 'RECIPIENTS_PENDING' AND ReminderKind = 'AUTOMATIC'\s+AND legacyWindow\.Expired = 1 AND legacyExpiry\.At >= @today AND legacyExpiry\.At <= @now/);
});

test('İstanbul günü değişince yalnız aralığı değişen geçmiş imleçleri sıfırlanır', async () => {
  const { currentHistoryQuery } = await import('../src/features/reminders/reminderClient.js');
  for (const preset of ['today', 'last7', 'last30', 'thisWeek', 'thisMonth']) {
    const initial = currentHistoryQuery({ filters: { at: { mode: 'preset', preset } } }, '2026-05-31');
    const page = { ...initial, page: 3, previous: [null, 'a'], cursor: 'b' };
    assert.equal(currentHistoryQuery(page, '2026-05-31'), page);
    const next = currentHistoryQuery(page, '2026-06-01');
    assert.deepEqual([next.page, next.previous, next.cursor], [1, [], null]);
    assert.notDeepEqual(next.days, initial.days);
  }
});
