/**
 * Hatırlatma gönderiminin uçtan uca davranışı.
 *
 * Zincir gerçek kodla kurulur: hatırlatma hizmeti → kalıcı katman → bellek içi
 * SQL Server ikizi. Yalnızca SMTP taşıması enjekte edilir (gerçek bir posta
 * sunucusu gerektirmemek için); alıcı çözümü, şablon üretimi, aralık
 * sahiplenmesi ve gönderim geçmişi gerçek koddur.
 *
 * Sınanan davranışlar:
 *   - elle gönderim otomatik ayardan bağımsız çalışır,
 *   - alıcı çözülemediğinde "gönderildi" DENMEZ ve neden açıklanır,
 *   - zamanlayıcı defalarca çalışsa da aynı aralıkta ikinci ileti gitmez,
 *   - gönderim geçmişi KALICIDIR: uygulama yeniden başlasa bile kopya oluşmaz,
 *   - tek bir görevin hatası ötekileri engellemez,
 *   - tamamlanan/silinen görev ve termin sonrası gönderim durur.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

import { createFakeDatabase, createFakeSqlServerDriver } from './helpers/fakeSqlServer.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const PROJECT_ID = 'A1A1A1A1-1111-4111-8111-111111111111';
const ROOT_WBS_ID = 'B2B2B2B2-2222-4222-8222-222222222222';
const TASK_ID = 'C3C3C3C3-3333-4333-8333-333333333333';
const SECOND_TASK_ID = 'D4D4D4D4-4444-4444-8444-444444444444';
const CALENDAR_ID = 'E5E5E5E5-5555-4555-8555-555555555555';

function reminderSeed(overrides = {}) {
  return {
    calendars: [{ CalendarId: CALENDAR_ID, Name: 'Takvim', IsDefault: 1, IsActive: 1 }],
    people: [
      { Sicil: 900001, DisplayName: 'Ayşe Yılmaz', Username: 'ayilmaz' },
      { Sicil: 900002, DisplayName: 'Mehmet Demir', Username: 'mdemir' },
      { Sicil: 900003, DisplayName: 'Adressiz Kişi', Username: 'adressiz' }
    ],
    corporateUsers: [
      { Name: 'ayilmaz', EmailAddress: 'ayse.yilmaz@example.internal' },
      { Name: 'mdemir', EmailAddress: 'mehmet.demir@example.internal' },
      // Kullanıcı kaydı var, adresi YOK.
      { Name: 'adressiz', EmailAddress: '' }
    ],
    projects: [{
      ProjectId: PROJECT_ID,
      SourceType: 'CORPORATE',
      ProjectCode: 'P4417041',
      ProjectName: 'İHA Projesi',
      CalendarId: CALENDAR_ID,
      IsActive: 1
    }],
    wbs: [{ WbsId: ROOT_WBS_ID, ProjectId: PROJECT_ID, ParentWbsId: null, Code: 'P4417041', Name: 'Kök' }],
    tasks: [{
      TaskId: TASK_ID,
      ProjectId: PROJECT_ID,
      WbsId: ROOT_WBS_ID,
      Title: 'Teklif dosyasının hazırlanması',
      Keyword: 'Teklif',
      Status: 'in-progress',
      Priority: 'high',
      TargetFinish: '2026-08-20'
    }],
    taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }],
    reminderSettings: {
      AutomaticEnabled: 1,
      WindowValue: 7,
      WindowUnit: 'day',
      FrequencyValue: 2,
      FrequencyUnit: 'day',
      SubjectTemplate: 'Hatırlatma: {{task_name}} ({{remaining_duration}})',
      BodyTemplate: '<p>{{assignees}} · {{due_date}} · {{remaining_days}} gün</p>',
      UpdatedAt: '2026-08-01T00:00:00.000Z',
      UpdatedBySicil: 900001
    },
    ...overrides
  };
}

/** Gönderilen iletileri toplayan sahte posta taşıması. */
function recordingMailer({ failWith = null, failFor = null } = {}) {
  const sent = [];
  return {
    sent,
    async send(message) {
      if (failFor && failFor(message)) {
        return { ok: false, code: 'SMTP_SEND_FAILED', message: 'E-posta gönderilemedi.' };
      }
      if (failWith) return { ok: false, code: failWith, message: 'E-posta gönderilemedi.' };
      sent.push(message);
      return { ok: true, accepted: message.to, messageId: `id-${sent.length}` };
    }
  };
}

async function withReminderStack(seed, run, { sicil = 900001 } = {}) {
  process.env.MERGEN_ROTA_DB_SERVER = 'sqlserver.test.internal';
  process.env.MERGEN_ROTA_DB_DATABASE = 'MERGEN_Rota';
  // Kimlik: yerel geliştirme sağlayıcısı. Rota gövdeleri yetkiyi bu Sicil
  // üzerinden yeniden hesaplar.
  process.env.MERGEN_ROTA_AUTH_MODE = 'development';
  process.env.MERGEN_ROTA_DEV_IDENTITY_ENABLED = 'true';
  process.env.MERGEN_ROTA_DEV_SICIL = String(sicil);

  const db = createFakeDatabase(seed);
  const { setSqlDriverForTests, resetSqlPoolForTests, getSqlPool } = await import('../src/server/db/pool.js');
  const { setCurrentUserProvider } = await import('../src/server/identity/currentUserProvider.js');
  setCurrentUserProvider(null);
  setSqlDriverForTests(createFakeSqlServerDriver(db));
  resetSqlPoolForTests();
  try {
    const pool = await getSqlPool();
    return await run({ db, pool });
  } finally {
    setSqlDriverForTests(null);
    resetSqlPoolForTests();
  }
}

test('kesin SMTP reddi gönderim sonucuna ve kalıcı geçmişe başarısız olarak yazılır', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    let attempts = 0;
    const result = await sendManualReminder(pool, {
      taskId: TASK_ID, actorSicil: 900001,
      async send() {
        attempts += 1;
        return { ok: false, code: 'SMTP_SEND_FAILED', deliveryMayHaveEscaped: false };
      }
    });
    assert.equal(attempts, 1);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'SMTP_SEND_FAILED');
    assert.equal(db.taskReminderLog[0].Status, 'FAILED');
    assert.equal(db.taskReminderLog[0].FailureCode, 'SMTP_SEND_FAILED');
    assert.ok(db.taskReminderLog[0].CompletedAt);
  });
});

test('eski şemada görev okunurken kesilen yeni sahiplik aynı aralıkta yeniden alınabilir', async (t) => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_TASK_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const abort = new AbortController();
    const original = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const request = original(), query = request.query.bind(request);
      request.query = (statement) => {
        if (statement === REMINDER_TASK_SQL && !abort.signal.aborted) {
          assert.equal(db.taskReminderLog.length, 1);
          abort.abort();
        }
        return query(statement);
      };
      return request;
    });
    const mail = recordingMailer();
    const options = { now: at(2026, 8, 20), send: mail.send };
    const interrupted = await runAutomaticReminders(pool, { ...options, signal: abort.signal });
    assert.equal(interrupted.reason, 'REMINDER_RUN_TIMEOUT');
    assert.equal(mail.sent.length, 0);
    assert.equal(db.taskReminderLog.length, 0);
    const retried = await runAutomaticReminders(pool, options);
    assert.equal(retried.sent, 1);
    assert.equal(mail.sent.length, 1);
    assert.equal(db.taskReminderLog[0].Status, 'SENT');
  });
});

test('temizlenemeyen yeni sahiplik süresi dolduğunda belirsiz SMTP kaydı gibi değerlendirilmez', async () => {
  const now = at(2026, 8, 20);
  const taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, Status: 'PENDING',
    SlotKey: '2026-08-20|w10080|f2880|sdue', FailureCode: 'ABANDONED:onceki-isci:NEW',
    CreatedAt: new Date(Date.now() - 31 * 60000).toISOString() }];
  await withReminderStack(reminderSeed({ taskReminderLog }), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mail = recordingMailer();
    const outcome = await runAutomaticReminders(pool, { now, send: mail.send });
    assert.equal(outcome.sent, 1);
    assert.equal(mail.sent.length, 1);
    assert.equal(db.taskReminderLog[0].Status, 'SENT');
  });
});

test('geciken işçi yeni kurtarma sahibinin ilerlemesini değiştiremez veya sahipliğini bırakamaz', async () => {
  const slotKey = '2026-08-20|w10080|f2880|sdue';
  const past = new Date(Date.now() - 31 * 60000).toISOString();
  const digest = 'delivery1:' + 'a'.repeat(64) + ':20';
  const taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
    FailureCode: 'RECIPIENTS_PENDING', CreatedAt: past, CompletedAt: past, RecipientCount: 1, RecipientDigest: digest }];
  await withReminderStack(reminderSeed({ taskReminderLog }), async ({ db, pool }) => {
    const { claimAutomaticReminder, completeReminderLog, releaseAutomaticReminder } =
      await import('../src/server/reminders/reminderStore.js');
    const claim = { taskId: TASK_ID, projectId: PROJECT_ID, slotKey, reclaimOnly: true };
    const oldOwner = { ...claim, claimCode: 'ABANDONED:onceki-isci' };
    const newOwner = { ...claim, claimCode: 'ABANDONED:yeni-isci' };
    const { logId } = await claimAutomaticReminder(pool, oldOwner);
    db.taskReminderLog[0].CompletedAt = past;
    assert.equal((await claimAutomaticReminder(pool, newOwner)).logId, logId);
    const before = { ...db.taskReminderLog[0] };
    assert.equal(await completeReminderLog(pool, logId, { status: 'FAILED', claimCode: oldOwner.claimCode }), false);
    await releaseAutomaticReminder(pool, oldOwner);
    assert.deepEqual(db.taskReminderLog[0], before);
    await releaseAutomaticReminder(pool, newOwner);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
    assert.equal(db.taskReminderLog[0].RecipientDigest, digest);
  });
});

test('taklit SQL sunucusunda açık şema ayarı eski kayıt alanına üstün gelir', async () => {
  const seed = reminderSeed({ reminderConsolidationReady: false });
  seed.reminderSettings.ConsolidationReady = true;
  await withReminderStack(seed, async ({ pool }) => {
    const { loadReminderSettings, saveReminderSettings } = await import('../src/server/reminders/reminderStore.js');
    assert.equal((await loadReminderSettings(pool)).consolidationReady, false);
    await assert.rejects(saveReminderSettings(pool, 900001, { overdueEnabled: true }), { status: 503 });
  });
});

test('eski şemada onaylanan ayar sürümü değişirse tur önceki kabulü koruyarak durur', async () => {
  const seed = reminderSeed();
  const date = new Date(2026, 7, 20, 10);
  const secondId = 'a0000000-0000-4000-8000-000000000002';
  seed.tasks.push({ ...seed.tasks[0], TaskId: secondId, Title: 'İkinci görev' });
  seed.taskAssignees.push({ TaskId: secondId, Sicil: 900001 });
  seed.reminderSettings.RowVersion = Buffer.alloc(8, 1);
  await withReminderStack(seed, async ({ pool, db }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    let count = 0;
    const result = await runAutomaticReminders(pool, {
      now: date, expectedSettingsVersion: '0x0101010101010101',
      async send() {
        count += 1;
        db.reminderSettings.RowVersion = Buffer.alloc(8, 2);
        return { ok: true };
      }
    });
    assert.equal(count, 1);
    assert.equal(result.reason, 'SETTINGS_CHANGED');
    assert.equal(result.sent, 1);
    assert.equal(db.taskReminderLog.length, 1);
  });
});

test('eski kurtarmada periyodik ayar sorgusu hata verirse biriken sonuçlar döner', async (t) => {
  const { REMINDER_SETTINGS_SQL } = await import('../src/server/reminders/reminderQueries.js');
  const { orderAndFingerprintRecipients, writeRecipientProgress } = await import('../src/server/reminders/reminderRecipientProgress.js');
  const now = new Date('2026-08-20T07:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const seed = reminderSeed();
  const secondId = 'a0000000-0000-4000-8000-000000000002';
  seed.tasks.push({ ...seed.tasks[0], TaskId: secondId });
  seed.taskAssignees.push({ TaskId: secondId, Sicil: 900001 });
  seed.reminderSettings.RowVersion = Buffer.alloc(8, 1);
  seed.reminderSettings.ConsolidationReady = 1;
  const slotKey = '2026-08-20|w10080|f2880|sdue';
  const candidates = seed.tasks.map(({ TaskId }) => ({
    id: TaskId, projectId: PROJECT_ID, status: 'in-progress', targetFinish: '2026-08-20', slotKey, associations: 1
  }));
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(['ayse.yilmaz@example.internal']), ['0']);
  seed.taskReminderLog = candidates.map(({ id }, index) => ({
    TaskReminderLogId: index + 1, TaskId: id, ProjectId: PROJECT_ID, SlotKey: slotKey,
    ReminderKind: 'AUTOMATIC', Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
    RecipientDigest: digest, RecipientCount: 0, CreatedAt: '2026-08-20T06:55:00Z', CompletedAt: '2026-08-20T06:56:00Z'
  }));
  await withReminderStack(seed, async ({ pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    let deliveries = 0;
    const request = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = (statement) => statement === REMINDER_SETTINGS_SQL && deliveries
        ? Promise.reject(new Error('Sentetik ayar sorgusu hatası')) : query(statement);
      return value;
    });
    const recovered = await runAutomaticReminders(pool, {
      now, expectedSettingsVersion: '0x0101010101010101', legacyCandidates: candidates,
      recovery: { pool, signal: new AbortController().signal, budget: { remaining: 2 }, clockNow: () => now },
      async send() {
        deliveries += 1;
        t.mock.timers.tick(31000);
        return { ok: true, acceptedAt: now };
      }
    });
    assert.equal(deliveries, 1);
    assert.equal(recovered.reason, 'DATABASE_QUERY_FAILED');
    assert.equal(recovered.deferred, 1);
    assert.equal(recovered.results[0].acceptedThisRun, 1);
  });
});

function at(year, month, day, hour = 9) {
  return new Date(year, month - 1, day, hour, 0, 0);
}

test("arındırılmış genişleme yüklenemeyen şablonu saklayamaz; eski büyük ayar güvenle yüklenir", async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { loadReminderSettings, saveReminderSettings } = await import('../src/server/reminders/reminderStore.js');
    const before = JSON.stringify(db.reminderSettings);
    await assert.rejects(saveReminderSettings(pool, 900001, { body: '&'.repeat(14000) }), { code: 'MUTATION_FAILED' });
    assert.equal(JSON.stringify(db.reminderSettings), before);
    db.reminderSettings.BodyTemplate = 'a'.repeat(65537);
    const { DEFAULT_REMINDER_BODY } = await import('../src/domain/reminders/reminderTemplate.js');
    assert.equal((await loadReminderSettings(pool)).body, DEFAULT_REMINDER_BODY);
    db.tasks[0].Description = '&'.repeat(14000);
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    assert.equal((await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send })).ok, true);
    assert.match(mailer.sent[0].html, /(?:&amp;){14000}/);
  });
});

test("karışık kabul ve belirsiz alıcılar son belirsizlikte kalır ve geri alınmaz", async () => {
  await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const messages = [];
    const send = async (message) => { messages.push(message); return messages.length === 1
      ? { ok: false, code: 'SMTP_CONNECTION_FAILED', deliveryMayHaveEscaped: true }
      : { ok: true, accepted: message.to }; };
    const result = await runAutomaticReminders(pool, { now: at(2026, 8, 17), send });
    assert.equal(result.ok, false); assert.equal(result.reason, 'MAIL_DELIVERY_UNCERTAIN');
    assert.equal(result.sent, 0); assert.equal(result.results[0].status, 'PENDING');
    assert.equal(db.taskReminderLog[0].Status, 'PENDING');
    assert.equal(db.taskReminderLog[0].FailureCode, 'MAIL_DELIVERY_UNCERTAIN');
    assert.equal(db.taskReminderLog[0].RecipientCount, 1); assert.ok(db.taskReminderLog[0].CompletedAt);
    assert.deepEqual(messages.map((message) => message.to), [['ayse.yilmaz@example.internal'], ['mehmet.demir@example.internal']]);
    db.taskReminderLog[0].CreatedAt = '2000-01-01T00:00:00.000Z';
    const next = await runAutomaticReminders(pool, { now: at(2026, 8, 17), send });
    assert.equal(next.skipped, 1); assert.equal(messages.length, 2);
  });
});

test("duraklayan gerçek SMTP sunucusu çok sayıda yalıtılmış alıcı için sınırlı sıralı kabul kullanır", async () => {
  const sockets = new Set(); let connections = 0;
  const server = net.createServer((socket) => { connections += 1; sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), SMTP_FROM: 'rota@example.internal', SMTP_TIMEOUT_MS: '80', SMTP_USERNAME: '', SMTP_PASSWORD: '' };
  const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]])); Object.assign(process.env, env);
  try {
    const people = Array.from({ length: 200 }, (_, index) => ({ Sicil: 900001 + index, DisplayName: `Person ${index}`, Username: `person${index}` }));
    await withReminderStack(reminderSeed({ people, corporateUsers: people.map((person) => ({ Name: person.Username, EmailAddress: `${person.Username}@example.internal` })),
      taskAssignees: people.map((person) => ({ TaskId: TASK_ID, Sicil: person.Sicil })) }), async ({ db, pool }) => {
      const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
      const started = performance.now();
      const result = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001 });
      assert.equal(result.ok, false); assert.ok(performance.now() - started < 1500);
      assert.ok(connections > 1 && connections <= 6); assert.equal(db.taskReminderLog[0].RecipientCount, 0);
      assert.equal(db.taskReminderLog[0].Status, 'PENDING');
      assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1).split('').filter((state) => state === '3').length, connections);
      assert.match(result.warnings.join(' '), /kalan sorumlulara gönderim denenmedi/);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

/* ── Elle gönderim ──────────────────────────────────────────────── */

test('elle gönderim sorumluların DC01_userr adreslerine ulaşır', async () => {
  await withReminderStack(reminderSeed({
    taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }]
  }), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const result = await sendManualReminder(pool, {
      taskId: TASK_ID,
      actorSicil: 900001,
      now: at(2026, 8, 17),
      send: mailer.send
    });

    assert.equal(result.ok, true);
    assert.equal(result.recipientCount, 2);
    assert.deepEqual(mailer.sent.map((message) => message.to), [['ayse.yilmaz@example.internal'], ['mehmet.demir@example.internal']]);
    assert.match(mailer.sent[0].text, /Mehmet Demir/);
    assert.match(mailer.sent[1].text, /Ayşe Yılmaz/);
    assert.match(mailer.sent[0].subject, /Teklif dosyasının hazırlanması/);
    // Kalan süre gönderim anında hesaplanır.
    assert.match(mailer.sent[0].subject, /3 gün kaldı/);
    // Kalıcı kayıt yazılır ve alıcılar MASKELENİR.
    const log = db.taskReminderLog.at(-1);
    assert.equal(log.ReminderKind, 'MANUAL');
    assert.equal(log.Status, 'SENT');
    assert.equal(log.RecipientCount, 2);
    assert.equal(log.RecipientDigest.includes('ayse.yilmaz'), false);
    assert.match(log.RecipientDigest, /a\*\*\*@example\.internal/);
  });
});

test('elle gönderim otomatik hatırlatma KAPALIYKEN de çalışır', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.AutomaticEnabled = 0;
  await withReminderStack(seed, async ({ pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const result = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(result.ok, true);
    assert.equal(mailer.sent.length, 1);
  });
});

test('adresi çözülemeyen görevde gönderim YAPILMAZ ve neden açıklanır', async () => {
  await withReminderStack(reminderSeed({
    taskAssignees: [{ TaskId: TASK_ID, Sicil: 900003 }]
  }), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const result = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });

    assert.equal(result.ok, false);
    assert.equal(result.code, 'NO_RECIPIENTS');
    assert.match(result.message, /e-posta adresi yok/);
    assert.equal(mailer.sent.length, 0);
    assert.equal(db.taskReminderLog.at(-1).Status, 'FAILED');
    assert.equal(db.taskReminderLog.at(-1).FailureCode, 'NO_RECIPIENTS');
  });
});

test('SMTP hatası "gönderildi" olarak raporlanmaz', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer({ failWith: 'SMTP_AUTH_FAILED' });
    const result = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'SMTP_AUTH_FAILED');
    assert.equal(db.taskReminderLog.at(-1).Status, 'FAILED');
    assert.equal(db.taskReminderLog.at(-1).FailureCode, 'SMTP_AUTH_FAILED');
  });
});

test('bulunamayan görev için gönderim denenmez', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const result = await sendManualReminder(pool, {
      taskId: 'FFFFFFFF-0000-4000-8000-000000000000',
      actorSicil: 900001,
      send: mailer.send
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'TASK_NOT_FOUND');
    assert.equal(mailer.sent.length, 0);
  });
});

/* ── Otomatik tur ───────────────────────────────────────────────── */

test('otomatik tur kapalıyken hiçbir ileti göndermez', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.AutomaticEnabled = 0;
  await withReminderStack(seed, async ({ pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const summary = await runAutomaticReminders(pool, { now: at(2026, 8, 15), send: mailer.send });
    assert.equal(summary.enabled, false);
    assert.equal(summary.sent, 0);
    assert.equal(mailer.sent.length, 0);
  });
});

test('zamanlayıcı defalarca çalışsa da aynı aralıkta ikinci ileti gitmez', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();

    // Saatte bir çalışan zamanlayıcı: aynı gün içinde beş tur.
    for (const hour of [0, 4, 8, 13, 22]) {
      await runAutomaticReminders(pool, { now: at(2026, 8, 15, hour), send: mailer.send });
    }
    assert.equal(mailer.sent.length, 1, 'aynı aralık için tek ileti gönderilmelidir');

    // Bir sonraki aralık (2 günde bir) yeni bir ileti üretir.
    await runAutomaticReminders(pool, { now: at(2026, 8, 17, 9), send: mailer.send });
    assert.equal(mailer.sent.length, 2);

    // Kalıcı geçmiş iki SAHİPLENİLMİŞ aralık taşır.
    const automatic = db.taskReminderLog.filter((entry) => entry.ReminderKind === 'AUTOMATIC');
    assert.equal(automatic.length, 2);
    assert.equal(new Set(automatic.map((entry) => entry.SlotKey)).size, 2);
  });
});

test('uygulama yeniden başlasa da geçmiş korunur ve kopya gönderilmez', async () => {
  const seed = reminderSeed();
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    await runAutomaticReminders(pool, { now: at(2026, 8, 15, 9), send: mailer.send });
    assert.equal(mailer.sent.length, 1);

    // Yeniden başlatma taklidi: yeni bir uygulama örneği, AYNI veritabanı.
    const persistedLog = db.taskReminderLog.map((entry) => ({ ...entry }));
    await withReminderStack({ ...seed, taskReminderLog: persistedLog }, async ({ pool: restartedPool }) => {
      const restartedMailer = recordingMailer();
      const summary = await runAutomaticReminders(restartedPool, { now: at(2026, 8, 15, 18), send: restartedMailer.send });
      assert.equal(restartedMailer.sent.length, 0, 'yeniden başlatma kopya ileti üretmemelidir');
      assert.equal(summary.skipped, 1);
      assert.equal(summary.results[0].reason, 'ALREADY_SENT');
    });
  });
});

test('pencere dışındaki görev turda atlanır, pencereye girince gönderilir', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();

    // Termine 12 gün: aday sorgusu bile getirmez.
    const early = await runAutomaticReminders(pool, { now: at(2026, 8, 8), send: mailer.send });
    assert.equal(early.sent, 0);
    assert.equal(mailer.sent.length, 0);

    // Pencereye girdiği gün gönderilir.
    const inWindow = await runAutomaticReminders(pool, { now: at(2026, 8, 13, 0), send: mailer.send });
    assert.equal(inWindow.sent, 1);
  });
});

test('tamamlanan görev sonraki hatırlatmayı almaz', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    await runAutomaticReminders(pool, { now: at(2026, 8, 15, 9), send: mailer.send });
    assert.equal(mailer.sent.length, 1);

    // Görev tamamlandı: bir sonraki aralıkta ileti gitmez.
    db.tasks[0].Status = 'done';
    const summary = await runAutomaticReminders(pool, { now: at(2026, 8, 17, 9), send: mailer.send });
    assert.equal(summary.sent, 0);
    assert.equal(mailer.sent.length, 1);
  });
});

test('silinen görev turu düşürmez', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    db.tasks.length = 0;
    const summary = await runAutomaticReminders(pool, { now: at(2026, 8, 15), send: mailer.send });
    assert.equal(summary.ok, true);
    assert.equal(summary.evaluated, 0);
    assert.equal(mailer.sent.length, 0);
  });
});

test('termin gününden sonra otomatik hatırlatma durur', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    const summary = await runAutomaticReminders(pool, { now: at(2026, 8, 22), send: mailer.send });
    assert.equal(summary.sent, 0);
    assert.equal(mailer.sent.length, 0);
  });
});

test('bir görevin gönderim hatası ötekileri engellemez', async () => {
  const seed = reminderSeed();
  seed.tasks.push({
    TaskId: SECOND_TASK_ID,
    ProjectId: PROJECT_ID,
    WbsId: ROOT_WBS_ID,
    Title: 'İkinci görev',
    Status: 'planned',
    Priority: 'medium',
    TargetFinish: '2026-08-19'
  });
  seed.taskAssignees.push({ TaskId: SECOND_TASK_ID, Sicil: 900002 });

  await withReminderStack(seed, async ({ pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    // İlk görevin alıcısı için gönderim başarısız olur.
    const mailer = recordingMailer({ failFor: (message) => message.to.includes('ayse.yilmaz@example.internal') });
    const summary = await runAutomaticReminders(pool, { now: at(2026, 8, 15, 9), send: mailer.send });

    assert.equal(summary.failed, 1);
    assert.equal(summary.sent, 1);
    assert.deepEqual(mailer.sent.map((message) => message.to), [['mehmet.demir@example.internal']]);
  });
});

test('yönetici sıklığı değiştirince yeni aralık dizisi başlar', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    await runAutomaticReminders(pool, { now: at(2026, 8, 15, 9), send: mailer.send });
    assert.equal(mailer.sent.length, 1);

    // Aynı an, DEĞİŞTİRİLMİŞ sıklık: yeni anahtar üretilir ve gönderim yapılır.
    db.reminderSettings.FrequencyValue = 1;
    await runAutomaticReminders(pool, { now: at(2026, 8, 15, 10), send: mailer.send });
    assert.equal(mailer.sent.length, 2);
  });
});

test('yapılandırma kaydedilirken şablon temizlenir', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { loadReminderSettings, saveReminderSettings } = await import('../src/server/reminders/reminderStore.js');
    await saveReminderSettings(pool, 900001, {
      automaticEnabled: true,
      windowValue: 5,
      windowUnit: 'day',
      frequencyValue: 1,
      frequencyUnit: 'day',
      subject: 'Konu\r\nBcc: kotu@example.internal',
      body: '<p onclick="x()">Gövde</p><script>evil()</script>'
    });

    const stored = await loadReminderSettings(pool);
    assert.equal(stored.windowValue, 5);
    // Konu satırına satır sonu enjekte edilemez.
    assert.equal(stored.subject.includes('\n'), false);
    // Gövdedeki betik ve olay işleyicisi kalıcı kayda GİRMEZ.
    assert.equal(db.reminderSettings.BodyTemplate.includes('script'), false);
    assert.equal(db.reminderSettings.BodyTemplate.includes('onclick'), false);
    assert.equal(stored.body, '<p>Gövde</p>');
  });
});

test('hatırlatma tabloları yokken uygulama varsayılanla sürer', async () => {
  await withReminderStack(reminderSeed({ reminderSchemaMissing: true }), async ({ pool }) => {
    const { loadReminderSettings, loadReminderHistory } = await import('../src/server/reminders/reminderStore.js');
    const settings = await loadReminderSettings(pool);
    assert.equal(settings.schemaReady, false);
    assert.equal(settings.automaticEnabled, false);
    assert.match(settings.subject, /Görev hatırlatması/);
    assert.deepEqual(await loadReminderHistory(pool), []);
  });
});

/* ── Uç yetkilendirmesi ─────────────────────────────────────────── */

test('göremediği görev için hatırlatma gönderilemez', async () => {
  // 900002 görevin sorumlusu değildir, projeye kurumsal erişimi de yoktur.
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { assertTaskReminderAccess } = await import('../src/server/reminders/reminderAccess.js');
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const actor = await loadAuthorizationContext(pool);
    await assert.rejects(
      assertTaskReminderAccess(pool, actor, TASK_ID),
      /hatırlatma gönderme yetkiniz yok/
    );
  }, { sicil: 900002 });
});

test('görevin sorumlusu kendi görevine hatırlatma gönderebilir', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { assertTaskReminderAccess } = await import('../src/server/reminders/reminderAccess.js');
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const actor = await loadAuthorizationContext(pool);
    await assert.doesNotReject(assertTaskReminderAccess(pool, actor, TASK_ID));
  }, { sicil: 900001 });
});

test('yönetici, astına atanmış görev için hatırlatma gönderebilir', async () => {
  const seed = reminderSeed({ executiveScope: [{ ManagerSicil: 900002, EmployeeSicil: 900001, ScopeType: 'UNIT' }] });
  await withReminderStack(seed, async ({ pool }) => {
    const { assertTaskReminderAccess } = await import('../src/server/reminders/reminderAccess.js');
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const actor = await loadAuthorizationContext(pool);
    await assert.doesNotReject(assertTaskReminderAccess(pool, actor, TASK_ID));
  }, { sicil: 900002 });
});

test('yapılandırma ucu sistem yöneticisi olmayana kapalıdır', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { assertReminderAdmin } = await import('../src/server/reminders/reminderAccess.js');
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const actor = await loadAuthorizationContext(pool);
    assert.equal(actor.isSystemAdmin, false);
    assert.throws(() => assertReminderAdmin(actor), /yalnızca sistem yöneticileri/);
    // Sistem yöneticisi için geçer.
    assert.doesNotThrow(() => assertReminderAdmin({ ...actor, isSystemAdmin: true }));
  }, { sicil: 900001 });
});

test('zamanlayıcı anahtarı yapılandırılmadan kimliksiz erişim açılmaz', async () => {
  const { hasReminderSchedulerKey } = await import('../src/server/reminders/reminderAccess.js');
  const previous = process.env.MERGEN_ROTA_REMINDER_CRON_SECRET;
  try {
    delete process.env.MERGEN_ROTA_REMINDER_CRON_SECRET;
    assert.equal(hasReminderSchedulerKey({ headers: new Headers({ 'x-mergen-rota-reminder-key': 'x' }) }), false);

    process.env.MERGEN_ROTA_REMINDER_CRON_SECRET = 'dogru-anahtar';
    assert.equal(hasReminderSchedulerKey({ headers: new Headers({ 'x-mergen-rota-reminder-key': 'yanlis' }) }), false);
    assert.equal(hasReminderSchedulerKey({ headers: new Headers({ 'x-mergen-rota-reminder-key': 'dogru-anahtar' }) }), true);
    // Başlık hiç gönderilmediğinde de kapalıdır.
    assert.equal(hasReminderSchedulerKey({ headers: new Headers() }), false);
  } finally {
    if (previous === undefined) delete process.env.MERGEN_ROTA_REMINDER_CRON_SECRET;
    else process.env.MERGEN_ROTA_REMINDER_CRON_SECRET = previous;
  }
});

/* ── Elle gönderim: en küçük aralık ─────────────────────────────── */

test('aynı kullanıcı aynı göreve arka arkaya elle hatırlatma gönderemez', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();

    const first = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(first.ok, true);
    assert.equal(mailer.sent.length, 1);

    const second = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(second.ok, false);
    assert.equal(second.code, 'MANUAL_REMINDER_RATE_LIMITED');
    assert.ok(second.retryAfterSeconds > 0);
    assert.equal(mailer.sent.length, 1, 'sınıra takılan istek ileti üretmemelidir');
    // Reddedilen istek gönderim kaydı da AÇMAZ.
    assert.equal(db.taskReminderLog.filter((entry) => entry.ReminderKind === 'MANUAL').length, 1);

    // Aralık dolduğunda yeniden gönderilebilir.
    const later = await sendManualReminder(pool, {
      taskId: TASK_ID,
      actorSicil: 900001,
      now: new Date(Date.now() + (6 * 60 * 1000)),
      send: mailer.send
    });
    assert.equal(later.ok, true);
    assert.equal(mailer.sent.length, 2);
  });
});

test('en küçük aralık kullanıcı başınadır', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    assert.equal((await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send })).ok, true);
    // Başka bir yönetici aynı görev için kendi hatırlatmasını gönderebilir.
    assert.equal((await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900002, send: mailer.send })).ok, true);
    assert.equal(mailer.sent.length, 2);
  });
});

/* ── Terk edilmiş aralığın kurtarılması ─────────────────────────── */

test("eski PENDING kurtarma protokol ilerlemesi olmadan göndermek yerine belirsiz kalır", async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { claimAutomaticReminder, ABANDONED_CLAIM_MINUTES } = await import('../src/server/reminders/reminderStore.js');
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();

    // Turun ortasında sonlanan bir süreç taklidi: aralık sahiplenildi, gönderim
    // hiç tamamlanmadı.
    const { evaluateReminderEligibility } = await import('../src/domain/reminders/reminderPolicy.js');
    const { loadReminderSettings } = await import('../src/server/reminders/reminderStore.js');
    const settings = await loadReminderSettings(pool);
    const now = at(2026, 8, 15, 9);
    const slotKey = evaluateReminderEligibility(
      { id: TASK_ID, status: 'in-progress', targetFinish: '2026-08-20' },
      settings,
      now
    ).slotKey;
    const { logId } = await claimAutomaticReminder(pool, {
      taskId: TASK_ID,
      projectId: PROJECT_ID,
      slotKey,
      actorSicil: 900001
    });
    assert.ok(logId);

    // Eşik dolmadan tur hiçbir şey göndermez.
    const early = await runAutomaticReminders(pool, { now, send: mailer.send });
    assert.equal(early.sent, 0);
    assert.equal(early.results[0].reason, 'ALREADY_SENT');

    // Kayıt eskitilir: terk edilmiş sayılır ve aralık yeniden sahiplenilir.
    const stale = db.taskReminderLog.find((entry) => entry.TaskReminderLogId === logId);
    stale.CreatedAt = new Date(Date.now() - ((ABANDONED_CLAIM_MINUTES + 5) * 60000)).toISOString();

    const recovered = await runAutomaticReminders(pool, { now, send: mailer.send });
    assert.equal(recovered.sent, 0);
    assert.equal(recovered.reason, 'MAIL_DELIVERY_UNCERTAIN');
    assert.equal(mailer.sent.length, 0, 'an absent legacy checkpoint cannot prove no SMTP delivery escaped');
    // İkinci satır AÇILMAZ: benzersiz dizin korunur, kayıt yerinde güncellenir.
    assert.equal(db.taskReminderLog.filter((entry) => entry.ReminderKind === 'AUTOMATIC').length, 1);
    assert.equal(db.taskReminderLog[0].Status, 'PENDING');
    assert.ok(db.taskReminderLog[0].CompletedAt);
  });
});

/* ── İnceleme bulguları: yetki ve gönderim sınırı ────────────────── */

test('MANUEL projede kurumsal rol satırı hatırlatma yetkisi VERMEZ', async () => {
  // İki görünüm ayrı kurumsal kaynaklardan beslenir: `MR_V_CorporateProjectAccess`
  // HR09'dan, `MR_V_CorporateProjects` A01'den. Kodu yalnızca HR09'da bulunan bir
  // kod, manuel proje kodu olarak kullanılabilir; kaynak türü süzgeci olmadan o
  // koddaki rol sahibi, hiç göremediği bir projeye posta gönderebiliyordu.
  const seed = reminderSeed({
    projects: [{
      ProjectId: PROJECT_ID,
      SourceType: 'MANUAL',
      ProjectCode: 'P4417041',
      ProjectName: 'Elle açılmış proje',
      LeadSicil: 900002,
      CalendarId: CALENDAR_ID,
      IsActive: 1
    }],
    corporateProjectAccess: [{ ProjectCode: 'P4417041', Sicil: 700111, RoleCode: 'PROJECT_MANAGER' }]
  });

  await withReminderStack(seed, async ({ pool }) => {
    const { assertTaskReminderAccess } = await import('../src/server/reminders/reminderAccess.js');
    await assert.rejects(
      assertTaskReminderAccess(pool, { sicil: 700111, isSystemAdmin: false }, TASK_ID),
      (error) => error.code === 'FORBIDDEN'
    );
  }, { sicil: 700111 });
});

test('görevi OLUŞTURAN kullanıcı hatırlatma gönderebilir', async () => {
  // Anlık görüntü görünürlüğü oluşturucuyu kapsar; hatırlatma yükleminde eksik
  // olduğu için kullanıcı kendi görevi için FORBIDDEN alıyordu.
  const seed = reminderSeed();
  seed.tasks[0].CreatedBySicil = 900002;

  await withReminderStack(seed, async ({ pool }) => {
    const { assertTaskReminderAccess } = await import('../src/server/reminders/reminderAccess.js');
    await assertTaskReminderAccess(pool, { sicil: 900002, isSystemAdmin: false }, TASK_ID);
  }, { sicil: 900002 });
});

test('devre dışı bırakılan projenin görevine otomatik hatırlatma gitmez', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();

    // Proje, aday seçimi TAMAMLANDIKTAN SONRA devre dışı bırakılır. Devre dışı
    // bırakma önce yapılsaydı aday sorgusu görevi zaten elerdi ve sınama, asıl
    // güvenceyi — gönderim öncesi yeniden yüklemedeki `p.IsActive = 1` yüklemini
    // — hiç çalıştırmadan geçerdi.
    let candidates = 0;
    db.onCandidatesSelected = (rows) => {
      candidates = rows.length;
      db.projects[0].IsActive = 0;
    };

    const result = await runAutomaticReminders(pool, { now: at(2026, 8, 18), send: mailer.send });
    assert.ok(candidates > 0, 'aday seçimi görevi bulmalıdır; aksi hâlde sınama yüklemi denemez');
    assert.equal(mailer.sent.length, 0, 'etkin olmayan projenin sorumlularına posta gitmemelidir');
    assert.equal(result.sent, 0);
    // Denetim kaydı NEDENİ ayırt etmelidir: görev silinmedi, projesi devre dışı
    // bırakıldı. Tek bir `TASK_NOT_FOUND`, duran bir görevi araştıran yöneticiyi
    // yanlış yöne sürüklüyordu.
    assert.equal(result.results[0].reason, 'PROJECT_INACTIVE');
    assert.equal(db.taskReminderLog.at(-1).FailureCode, 'PROJECT_INACTIVE');
  });
});

test('devre dışı projede ELLE gönderim "bulunamadı" demez', async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    db.projects[0].IsActive = 0;

    const result = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(result.ok, false);
    // Görev DURUYOR; engelleyen şey projenin durumudur. 404 anlamına gelen
    // `TASK_NOT_FOUND`, kullanıcıya ekranındaki kaydın yok olduğunu söylerdi.
    assert.equal(result.code, 'PROJECT_INACTIVE');
    assert.match(result.message, /devre dışı/);
    assert.equal(mailer.sent.length, 0);
  });
});

test('başarısız elle gönderim beş dakikalık aralığı TUTMAZ', async () => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const failing = recordingMailer({ failWith: 'SMTP_SEND_FAILED' });

    const first = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: failing.send });
    assert.equal(first.ok, false);

    // Gönderilemeyen bir hatırlatma yeniden denemeyi engellememelidir.
    const mailer = recordingMailer();
    const retry = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send });
    assert.equal(retry.ok, true);
    assert.equal(mailer.sent.length, 1);
  });
});

test("hatırlatma başlığı adresi yalıtır; kullanıcı adına dönmeden yetkili görev adlarını korur", async () => {
  const seed = reminderSeed({ executiveScope: [{ ManagerSicil: 900001, EmployeeSicil: 900002 }],
    taskAssignees: [900001, 900002, 900003].map(Sicil => ({ TaskId: TASK_ID, Sicil })),
    corporateUsers: [{ Name: 'ayilmaz', EmailAddress: 'manager@example.internal' }, { Name: 'mdemir', EmailAddress: 'member@example.internal' }, { Name: 'adressiz', EmailAddress: 'outsider@example.internal' }] });
  await withReminderStack(seed, async ({ pool, db }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const mailer = recordingMailer();
    assert.equal((await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send })).ok, true);
    const manager = mailer.sent.find(message => message.to[0] === 'manager@example.internal');
    assert.match(manager.text, /Ayşe Yılmaz/); assert.match(manager.text, /Mehmet Demir/); assert.match(manager.text, /Adressiz Kişi/);
    assert.doesNotMatch(manager.text, /900003|adressiz/);
    for (const message of mailer.sent) assert.equal(message.to.length, 1);
    assert.match(mailer.sent.find(message => message.to[0] === 'member@example.internal').text, /Ayşe Yılmaz/);
    db.people.find(person => person.Sicil === 900003).DisplayName = '';
    db.people.find(person => person.Sicil === 900003).Username = 'secret_username';
    db.corporateUsers.find(person => person.Name === 'adressiz').Name = 'secret_username';
    db.projectAccess.push({ ProjectId: PROJECT_ID, Sicil: 900001, AccessLevel: 'FULL', IsActive: 1 });
    const full = recordingMailer();
    await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: full.send, minIntervalMs: 0 });
    assert.doesNotMatch(full.sent.find(message => message.to[0] === 'manager@example.internal').text, /secret_username|900003/);
  });
});

test("çakışan elle hatırlatma tek yapan ve görev penceresini atomik ayırır", async () => {
  await withReminderStack(reminderSeed(), async ({ pool, db }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    let release; const entered = new Promise(resolve => { release = resolve; });
    let finish; const held = new Promise(resolve => { finish = resolve; });
    let sends = 0;
    const send = async () => { sends += 1; release(); await held; return { ok: true }; };
    const first = sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send });
    await entered;
    try {
      const second = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send });
      assert.equal(second.code, 'MANUAL_REMINDER_RATE_LIMITED'); assert.equal(sends, 1); assert.equal(db.taskReminderLog.length, 1);
    } finally { finish(); }
    assert.equal((await first).ok, true);
  });
});

test("boş bekleme süresini okuyan iki istek birlikte teslim sahipliği alamaz", async (t) => {
  await withReminderStack(reminderSeed(), async ({ pool, db }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_LAST_MANUAL_SQL } = await import('../src/server/reminders/reminderQueries.js');
    let arrived = 0, release; const together = new Promise(resolve => { release = resolve; });
    const request = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (statement) => {
        const result = await query(statement);
        if (statement === REMINDER_LAST_MANUAL_SQL && arrived < 2) { arrived += 1; if (arrived === 2) release(); await together; }
        return result;
      };
      return value;
    });
    const mailer = recordingMailer();
    const outcomes = await Promise.all([1, 2].map(() => sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send })));
    assert.equal(arrived, 2, 'both preliminary reads must reach the overlap barrier');
    assert.equal(outcomes.filter(result => result.ok).length, 1);
    assert.equal(outcomes.filter(result => result.code === 'MANUAL_REMINDER_RATE_LIMITED').length, 1);
    assert.equal(mailer.sent.length, 1); assert.equal(db.taskReminderLog.length, 1);
  });
});

test("sağlıklı yavaş yerel SMTP sınırlı otomatik koşularda üç alıcıyı tam bir kez sürdürür", async () => {
  const sockets = new Set(), messages = [];
  const server = net.createServer((socket) => {
    sockets.add(socket); socket.setEncoding('utf8'); socket.on('error', () => {});
    const timers = new Set();
    const reply = (line) => {
      const timer = setTimeout(() => { timers.delete(timer); if (!socket.destroyed) socket.write(line + '\r\n'); }, 600);
      timers.add(timer);
    };
    socket.on('close', () => { sockets.delete(socket); for (const timer of timers) clearTimeout(timer); });
    reply('220 relay');
    let buffer = '', data = null;
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (;;) {
        const end = buffer.indexOf('\r\n'); if (end < 0) break;
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (data) {
          if (line === '.') { messages.push(data.join('\r\n')); data = null; reply('250 accepted'); }
          else data.push(line);
        } else if (line.startsWith('EHLO') || line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) reply('250 OK');
        else if (line === 'DATA') { data = []; reply('354 proceed'); }
        else if (line === 'QUIT') reply('221 bye');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), SMTP_FROM: 'rota@example.internal',
    SMTP_TIMEOUT_MS: '2000', SMTP_USERNAME: '', SMTP_PASSWORD: '', SMTP_USE_STARTTLS: 'false' };
  const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]])); Object.assign(process.env, env);
  try {
    const seed = reminderSeed({ taskAssignees: [900001, 900002, 900003].map((Sicil) => ({ TaskId: TASK_ID, Sicil })) });
    seed.corporateUsers[2].EmailAddress = 'third@example.internal';
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const options = { now: at(2026, 8, 17) };
      const first = await runAutomaticReminders(pool, options);
      assert.equal(first.failed, 0); assert.equal(first.ok, true);
      assert.equal(first.results[0].status, 'PENDING'); assert.equal(first.results[0].reason, 'RECIPIENTS_PENDING');
      assert.equal(db.taskReminderLog[0].Status, 'PENDING');
      assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
      for (let run = 0; run < 3 && db.taskReminderLog[0].FailureCode === 'RECIPIENTS_PENDING'; run += 1) {
        await runAutomaticReminders(pool, options);
      }
      assert.equal(db.taskReminderLog[0].Status, 'SENT');
      assert.equal(db.taskReminderLog[0].RecipientCount, 3);
      assert.equal(messages.length, 3);
      for (const message of messages) assert.equal(message.match(/^To: /gm)?.length, 1);
      for (const email of ['ayse.yilmaz@example.internal', 'mehmet.demir@example.internal', 'third@example.internal']) {
        assert.equal(messages.filter((message) => message.includes(`To: ${email}\r\n`)).length, 1);
      }
      assert.equal((await runAutomaticReminders(pool, options)).results[0].reason, 'ALREADY_SENT');
      assert.equal(messages.length, 3);
      assert.equal(db.taskReminderLog.length, 1);
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

for (const timeoutMs of [80, 300000]) test(`son teslim süresi duraklayan oturumu sahiplik içinde sınırlar (${timeoutMs})`, async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-08-17T09:00:00Z') });
  const env = { SMTP_HOST: 'relay.example.internal', SMTP_FROM: 'rota@example.internal', SMTP_TIMEOUT_MS: String(timeoutMs) };
  const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]])); Object.assign(process.env, env);
  try {
    await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
      const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
      let enter, signal, attempts = 0;
      const entered = new Promise((resolve) => { enter = resolve; });
      const pending = sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send(message) {
        attempts += 1; signal = message.signal; enter();
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: false }), { once: true }));
      } });
      await entered;
      t.mock.timers.tick(timeoutMs); assert.equal(signal.aborted, false, 'one command timeout is not a complete-message deadline');
      t.mock.timers.tick(timeoutMs === 80 ? 1200 : 600000);
      assert.equal(signal.aborted, true, 'the largest supported timeout cannot outlive the existing claim lease');
      const result = await pending;
      assert.equal(signal.aborted, true); assert.equal(attempts, 1);
      assert.equal(result.ok, false); assert.equal(result.code, 'SMTP_TIMEOUT');
      assert.equal(db.taskReminderLog[0].Status, 'PENDING'); assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), '30');
      assert.match(result.warnings.join(' '), /kalan sorumlulara gönderim denenmedi/);
    });
  } finally {
    for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

for (const failures of [1, 2]) {
  test(`belirsiz teslim yeniden göndermeden geçmiş sonuçlandırmayı bir kez dener (${failures} hata)`, async (t) => {
    await withReminderStack(reminderSeed(), async ({ pool, db }) => {
      const { deliverTaskReminder } = await import('../src/server/reminders/reminderService.js');
      const { claimAutomaticReminder, loadReminderTask, loadReminderSettings } = await import('../src/server/reminders/reminderStore.js');
      const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
      const { logId } = await claimAutomaticReminder(pool, { taskId: TASK_ID, projectId: PROJECT_ID, slotKey: 'uncertain-retry', actorSicil: 900001 });
      const request = pool.request.bind(pool);
      const attempts = [];
      t.mock.method(pool, 'request', () => {
        const value = request(), query = value.query.bind(value), input = value.input.bind(value);
        let active = false;
        value.input = (...args) => { if (args[0] === 'active') active = args[2]; return input(...args); };
        value.query = async (sql) => {
          if (sql === REMINDER_COMPLETE_SQL && !active) {
            attempts.push(sql);
            if (attempts.length <= failures) throw Object.assign(new Error('history unavailable'), { code: 'ETIMEOUT' });
          }
          return query(sql);
        };
        return value;
      });
      let sends = 0;
      const result = await deliverTaskReminder(pool, { task: await loadReminderTask(pool, TASK_ID), settings: await loadReminderSettings(pool),
        kind: 'AUTOMATIC', logId, send: async () => { sends += 1; return { ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: true }; } });
      assert.equal(sends, 1); assert.equal(attempts.length, 2);
      assert.equal(result.ok, false); assert.equal(result.code, 'MAIL_DELIVERY_UNCERTAIN');
      assert.equal(result.deliveryMayHaveEscaped, true);
      assert.equal(result.warnings.some((warning) => warning.includes('geçmişi')), failures === 2);
      if (failures === 1) {
        assert.equal(db.taskReminderLog[0].FailureCode, 'MAIL_DELIVERY_UNCERTAIN');
        assert.ok(db.taskReminderLog[0].CompletedAt);
        // Son belirsiz satır kira süresi dolsa da geri alınamaz.
        db.taskReminderLog[0].CreatedAt = '2000-01-01T00:00:00.000Z';
        assert.equal(await claimAutomaticReminder(pool, { taskId: TASK_ID, projectId: PROJECT_ID, slotKey: 'uncertain-retry', actorSicil: 900001 }), null);
      } else assert.equal(db.taskReminderLog[0].CompletedAt, null);
    });
  });
}

for (const uncertainFirst of [false, true]) {
  test(`sağlıklı çok komutlu alıcı oturumu yinelenen veya belirsiz deneme olmadan sürer (${uncertainFirst})`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
    const env = { SMTP_HOST: 'relay.example.internal', SMTP_FROM: 'rota@example.internal', SMTP_TIMEOUT_MS: '200' };
    const prior = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]])); Object.assign(process.env, env);
    try {
      const seed = reminderSeed({ taskAssignees: [900001, 900002, 900003].map((Sicil) => ({ TaskId: TASK_ID, Sicil })) });
      seed.corporateUsers[2].EmailAddress = 'third@example.internal';
      await withReminderStack(seed, async ({ db, pool }) => {
        const { runAutomaticReminders, sendManualReminder } = await import('../src/server/reminders/reminderService.js');
        const sent = [];
        const send = async ({ to }) => {
          sent.push(to[0]);
          t.mock.timers.tick(7 * 60);
          return uncertainFirst && sent.length === 1 ? { ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: true } : { ok: true };
        };
        const options = { now: at(2026, 8, 17), send };
        const first = await runAutomaticReminders(pool, options);
        assert.equal(first.failed, uncertainFirst ? 1 : 0); assert.equal(first.ok, !uncertainFirst); assert.equal(sent.length, 2);
        assert.equal(db.taskReminderLog[0].Status, 'PENDING'); assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
        await runAutomaticReminders(pool, options);
        assert.equal(sent.length, 3); assert.equal(new Set(sent).size, 3);
        assert.equal(db.taskReminderLog[0].FailureCode, uncertainFirst ? 'MAIL_DELIVERY_UNCERTAIN' : null);
        db.taskReminderLog[0].CreatedAt = '2000-01-01T00:00:00Z';
        assert.equal((await runAutomaticReminders(pool, options)).results[0].reason, 'ALREADY_SENT');
        assert.equal(sent.length, 3);
        // Elle devam aynı kalıcı alıcı durumunu ve sahipliği paylaşır.
        sent.length = 0;
        const manual = { ...options, taskId: TASK_ID, actorSicil: 900001 };
        await sendManualReminder(pool, manual);
        assert.equal(sent.length, 2);
        await sendManualReminder(pool, manual);
        assert.equal(sent.length, 3); assert.equal(new Set(sent).size, 3);
        assert.equal(db.taskReminderLog.filter((row) => row.ReminderKind === 'MANUAL').length, 1);
      });
    } finally {
      for (const [key, value] of Object.entries(prior)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });
}

for (const attempted of [false, true]) test(`alıcı değişimi yalnızca hiç denenmemiş kalıcı ilerlemeyi yeniden bağlar (denenmiş=${attempted})`, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
  await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const request = pool.request.bind(pool);
    let firstCheckpoint = true;
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => {
        const result = await query(sql);
        if (!attempted && firstCheckpoint && sql === REMINDER_COMPLETE_SQL) { firstCheckpoint = false; t.mock.timers.tick(40001); }
        return result;
      }; return value;
    });
    const sends = [];
    const options = { now: at(2026, 8, 17), send: async ({ to }) => { sends.push(to[0]); if (sends.length === 1) t.mock.timers.tick(40001); return { ok: true }; } };
    const first = await runAutomaticReminders(pool, options);
    assert.equal(first.ok, true); assert.equal(first.failed, 0); assert.equal(first.results[0].reason, 'RECIPIENTS_PENDING');
    assert.equal(sends.length, attempted ? 1 : 0);
    assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), attempted ? '20' : '00');
    db.corporateUsers[0].EmailAddress = 'changed@example.internal';
    const second = await runAutomaticReminders(pool, { ...options, send: async ({ to }) => { sends.push(to[0]); return { ok: true }; } });
    if (attempted) {
      assert.equal(second.ok, false); assert.equal(second.reason, 'MAIL_DELIVERY_UNCERTAIN');
      assert.equal(sends.length, 1); assert.equal(db.taskReminderLog[0].FailureCode, 'MAIL_DELIVERY_UNCERTAIN');
      assert.equal(db.taskReminderLog[0].RecipientCount, 1);
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), '20', 'recipient changes retain the previous audit');
    } else {
      assert.equal(second.ok, true); assert.equal(second.sent, 1); assert.equal(sends.length, 2);
      assert.ok(sends.includes('changed@example.internal')); assert.equal(db.taskReminderLog[0].Status, 'SENT');
    }
    assert.equal(db.taskReminderLog.length, 1);
  });
});

for (const failingRead of ['recipients', 'progress']) test(`elle devam ${failingRead} okuması hata verince onaylı gönderimi kaybetmeden sahipliği bırakır`, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
  await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_PROGRESS_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const sends = [], options = { taskId: TASK_ID, actorSicil: 900001, send: async ({ to }) => {
      sends.push(to[0]); if (sends.length === 1) t.mock.timers.tick(40001); return { ok: true };
    } };
    await sendManualReminder(pool, options);
    const digest = db.taskReminderLog[0].RecipientDigest;
    assert.equal(digest.split(':').at(-1), '20');
    const request = pool.request.bind(pool); let fail = true;
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => {
        if (fail && (failingRead === 'progress' ? sql === REMINDER_PROGRESS_SQL : sql.includes('SELECT ta.Sicil'))) {
          fail = false; throw new Error('transient read failure');
        }
        return query(sql);
      }; return value;
    });
    await assert.rejects(sendManualReminder(pool, options), /transient read failure/);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING'); assert.ok(db.taskReminderLog[0].CompletedAt);
    assert.equal(db.taskReminderLog[0].RecipientDigest, digest);
    assert.equal((await sendManualReminder(pool, options)).ok, true);
    assert.equal(sends.length, 2); assert.equal(new Set(sends).size, 2); assert.equal(db.taskReminderLog.length, 1);
  });
});

for (const checkpoint of ['pre', 'post']) test(`${checkpoint} gönderimli kontrol noktası hatası kalıcılık atfını korur`, async (t) => {
  await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const request = pool.request.bind(pool); let checkpoints = 0, sends = 0;
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => {
        if (sql === REMINDER_COMPLETE_SQL && ++checkpoints === (checkpoint === 'pre' ? 1 : 2)) throw new Error('checkpoint failed');
        return query(sql);
      }; return value;
    });
    const outcome = await runAutomaticReminders(pool, { now: at(2026, 8, 17), send: async () => { sends += 1; return { ok: true }; } });
    assert.equal(sends, checkpoint === 'pre' ? 0 : 1); assert.equal(outcome.ok, false); assert.equal(outcome.failed, 1);
    assert.equal(outcome.results[0].reason, checkpoint === 'pre' ? 'UNEXPECTED_ERROR' : 'MAIL_DELIVERY_UNCERTAIN');
    assert.match(outcome.results[0].warnings.join(' '), /ilerlemesi kaydedilemedi/);
    assert.doesNotMatch(outcome.results[0].warnings.join(' '), /süresi doldu/);
    assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), checkpoint === 'pre' ? '00' : '20');
  });
});

test("elle devam SQL eski ilerlemeye sahip olmadan bağlı devam penceresini uygular", async () => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { resumeManualReminder, ABANDONED_CLAIM_MINUTES } = await import('../src/server/reminders/reminderStore.js');
    const { resumeManualReminderSql } = await import('../src/server/reminders/reminderQueries.js');
    assert.match(resumeManualReminderSql(false), /CompletedAt >= DATEADD\(minute, -@resumeWindowMinutes, SYSUTCDATETIME\(\)\)/);
    db.taskReminderLog.push({ TaskReminderLogId: 123, TaskId: TASK_ID, RequestedBySicil: 900001, ReminderKind: 'MANUAL', Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CompletedAt: new Date(Date.now() - (ABANDONED_CLAIM_MINUTES + 1) * 60000).toISOString(), RecipientDigest: 'unchanged' });
    assert.equal(await resumeManualReminder(pool, TASK_ID, 900001), null);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING'); assert.equal(db.taskReminderLog[0].RecipientDigest, 'unchanged');
    db.taskReminderLog[0].CompletedAt = new Date().toISOString();
    assert.equal((await resumeManualReminder(pool, TASK_ID, 900001)).logId, 123);
  });
});

test("sorumlu adları sicil tekilleştirmesini paylaşır ve adsız kimlik satırını korur", async (t) => {
  await withReminderStack(reminderSeed(), async ({ pool }) => {
    const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    const request = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => sql.includes('SELECT ta.Sicil') ? { recordset: [
        { Sicil: 900001, Name: 'First name', Username: 'first', Email: 'first@example.internal' },
        { Sicil: ' 900001 ', Name: 'Duplicate name', Username: 'other', Email: 'other@example.internal' },
        { Sicil: null, Name: 'No identifier', Username: '', Email: '' },
        { Sicil: '', Name: 'Second no identifier', Username: '', Email: '' },
        { Sicil: 900002, Name: '   ', Username: '', Email: '' }
      ] } : query(sql);
      return value;
    });
    const mailer = recordingMailer();
    assert.equal((await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: mailer.send })).ok, true);
    assert.equal(mailer.sent.length, 1);
    assert.match(mailer.sent[0].text, /First name, No identifier, Second no identifier/);
    assert.doesNotMatch(mailer.sent[0].text, /Duplicate name/);
  });
});

for (const failingRead of ['task', 'recipients', 'progress']) test(`otomatik devam ${failingRead} okuma hatasından sonra kontrol noktasını korur`, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
  await withReminderStack(reminderSeed({ taskAssignees: [{ TaskId: TASK_ID, Sicil: 900001 }, { TaskId: TASK_ID, Sicil: 900002 }] }), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_PROGRESS_SQL, REMINDER_TASK_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const sends = [], options = { now: at(2026, 8, 17), send: async ({ to }) => {
      sends.push(to[0]); if (sends.length === 1) t.mock.timers.tick(40001); return { ok: true };
    } };
    await runAutomaticReminders(pool, options);
    const digest = db.taskReminderLog[0].RecipientDigest;
    assert.equal(digest.split(':').at(-1), '20');
    const request = pool.request.bind(pool); let fail = true;
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => {
        if (fail && (failingRead === 'progress' ? sql === REMINDER_PROGRESS_SQL
          : failingRead === 'task' ? sql === REMINDER_TASK_SQL : sql.includes('SELECT ta.Sicil'))) {
          fail = false; throw new Error('transient continuation read failure');
        }
        return query(sql);
      }; return value;
    });
    const failed = await runAutomaticReminders(pool, options);
    assert.equal(failed.failed, 1);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
    assert.ok(db.taskReminderLog[0].CompletedAt);
    assert.equal(db.taskReminderLog[0].RecipientDigest, digest); assert.equal(db.taskReminderLog[0].RecipientCount, 1);
    assert.equal((await runAutomaticReminders(pool, options)).sent, 1);
    assert.equal(sends.length, 2); assert.equal(new Set(sends).size, 2); assert.equal(db.taskReminderLog.length, 1);
  });
});

test("kesin hata yalnızca kendi koşusunda sayılır; sonraki sınırlı devam beklemede kalır", async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
  await withReminderStack(reminderSeed({ taskAssignees: [900001, 900002, 900003].map((Sicil) => ({ TaskId: TASK_ID, Sicil })) }), async ({ db, pool }) => {
    const { runAutomaticReminders, sendManualReminder } = await import('../src/server/reminders/reminderService.js');
    db.corporateUsers.find((row) => row.Name === 'adressiz').EmailAddress = 'z@example.internal';
    let attempts = 0;
    const send = async () => { attempts += 1; t.mock.timers.tick(60001); return attempts === 1
      ? { ok: false, code: 'SMTP_SEND_FAILED', message: 'rejected' } : { ok: true }; };
    const options = { now: at(2026, 8, 17), send };
    const first = await runAutomaticReminders(pool, options);
    assert.equal(first.failed, 1);
    const second = await runAutomaticReminders(pool, options);
    assert.equal(second.failed, 0); assert.equal(second.ok, true); assert.equal(second.results[0].reason, 'RECIPIENTS_PENDING');
    const third = await runAutomaticReminders(pool, options);
    assert.equal(third.sent, 1); assert.equal(third.partial, 1); assert.equal(attempts, 3);
    assert.equal(db.taskReminderLog[0].FailureCode, 'PARTIAL_RECIPIENTS');
    const manual = await sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, send: async () => { t.mock.timers.tick(60001); return { ok: true }; } });
    assert.equal(manual.code, 'RECIPIENTS_PENDING'); assert.ok(manual.message);
  });
});

test("büyük alıcı ilerlemesi SMTP veya sonsuz bekleyen kurtarma olmadan sahipliği sonuçlandırır", async (t) => {
  await withReminderStack(reminderSeed(), async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const request = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const value = request(), query = value.query.bind(value);
      value.query = async (sql) => sql.includes('SELECT ta.Sicil') ? { recordset: Array.from({ length: 330 }, (_, i) =>
        ({ Sicil: 900000 + i, Name: `Person ${i}`, Username: `person${i}`, Email: `person${i}@example.internal` })) } : query(sql);
      return value;
    });
    let sends = 0;
    const options = { now: at(2026, 8, 17), send: async () => { sends += 1; return { ok: true }; } };
    const result = await runAutomaticReminders(pool, options);
    assert.equal(result.results[0].reason, 'RECIPIENT_PROGRESS_LIMIT'); assert.equal(result.failed, 1);
    assert.equal(db.taskReminderLog[0].Status, 'FAILED'); assert.ok(db.taskReminderLog[0].CompletedAt);
    assert.equal((await runAutomaticReminders(pool, options)).results[0].reason, 'ALREADY_SENT');
    assert.equal(sends, 0);
  });
});

for (const kind of ['automatic', 'manual']) {
  test(`eski belirsizlik ara devamda yeni ${kind} hatası sayılmaz`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-17T09:00:00Z') });
    await withReminderStack(reminderSeed({ taskAssignees: [900001, 900002, 900003].map((Sicil) => ({ TaskId: TASK_ID, Sicil })) }), async ({ db, pool }) => {
      const { runAutomaticReminders, sendManualReminder } = await import('../src/server/reminders/reminderService.js');
      db.corporateUsers.find((row) => row.Name === 'adressiz').EmailAddress = 'z@example.internal';
      const recipients = [];
      const send = async ({ to }) => {
        recipients.push(to[0]); t.mock.timers.tick(60001);
        return recipients.length === 1 ? { ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: true } : { ok: true };
      };
      const run = () => kind === 'automatic'
        ? runAutomaticReminders(pool, { now: at(2026, 8, 17), send })
        : sendManualReminder(pool, { taskId: TASK_ID, actorSicil: 900001, now: at(2026, 8, 17), send });
      const first = await run();
      assert.equal(kind === 'automatic' ? first.reason : first.code, 'MAIL_DELIVERY_UNCERTAIN');
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), '100');
      const second = await run();
      if (kind === 'automatic') {
        assert.equal(second.ok, true); assert.equal(second.failed, 0); assert.equal(second.results[0].reason, 'RECIPIENTS_PENDING');
      } else {
        assert.equal(second.code, 'RECIPIENTS_PENDING'); assert.equal(second.retryable, true);
        assert.equal(second.deliveryMayHaveEscaped, false);
      }
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), '120');
      const last = await run();
      assert.equal(kind === 'automatic' ? last.reason : last.code, 'MAIL_DELIVERY_UNCERTAIN');
      assert.equal(db.taskReminderLog[0].RecipientDigest.split(':').at(-1), '122');
      assert.equal(recipients.length, 3); assert.equal(new Set(recipients).size, 3, 'uncertain recipients are never resent');
      assert.equal(db.taskReminderLog[0].FailureCode, 'MAIL_DELIVERY_UNCERTAIN'); assert.ok(db.taskReminderLog[0].CompletedAt);
    });
  });
}

for (const failingRead of ['recipients', 'progress']) {
  test(`yeni elle ${failingRead} okuma hatası eski belirsiz devam yerine yeniden denemeye izin verir`, async (t) => {
    await withReminderStack(reminderSeed(), async ({ db, pool }) => {
      const { sendManualReminder } = await import('../src/server/reminders/reminderService.js');
      const { REMINDER_PROGRESS_SQL } = await import('../src/server/reminders/reminderQueries.js');
      const request = pool.request.bind(pool); let fail = true, sends = 0;
      t.mock.method(pool, 'request', () => {
        const value = request(), query = value.query.bind(value);
        value.query = async (sql) => {
          if (fail && (failingRead === 'progress' ? sql === REMINDER_PROGRESS_SQL : sql.includes('SELECT ta.Sicil'))) {
            fail = false; throw new Error('fresh pre-send read failure');
          }
          return query(sql);
        }; return value;
      });
      const options = { taskId: TASK_ID, actorSicil: 900001, send: async () => { sends += 1; return { ok: true }; } };
      await assert.rejects(sendManualReminder(pool, options), /fresh pre-send read failure/);
      assert.equal(sends, 0); assert.equal(db.taskReminderLog[0].Status, 'FAILED');
      assert.equal(db.taskReminderLog[0].FailureCode, 'UNEXPECTED_ERROR');
      assert.equal(db.taskReminderLog[0].RecipientDigest, null); assert.ok(db.taskReminderLog[0].CompletedAt);
      assert.equal((await sendManualReminder(pool, options)).ok, true);
      assert.equal(sends, 1); assert.equal(db.taskReminderLog.length, 2); assert.equal(db.taskReminderLog[1].Status, 'SENT');
    });
  });
}

test('tekli devam başarısız toplu kaydı atlar, yakın tarihli başarılı toplu kaydın hız sınırını korur', async () => {
  const log = { TaskId: TASK_ID, ProjectId: PROJECT_ID, ReminderKind: 'MANUAL', RequestedBySicil: 900001, CreatedAt: new Date().toISOString() };
  const pending = { ...log, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING', CompletedAt: log.CreatedAt };
  const taskReminderLog = [pending, { ...log, Status: 'SENT', ReminderMessageId: 21 },
    { ...pending, ReminderMessageId: 22 }];
  await withReminderStack(reminderSeed({ taskReminderLog }), async ({ db, pool }) => {
    const { resumeManualReminder } = await import('../src/server/reminders/reminderStore.js');
    db.taskReminderLog[2].CreatedAt = '2026-01-01T00:00:00.000Z';
    assert.equal(await resumeManualReminder(pool, TASK_ID, 900001, true), null);
    db.taskReminderLog[1].Status = 'FAILED';
    assert.equal((await resumeManualReminder(pool, TASK_ID, 900001, true)).logId, 1);
  });
});

test('Türkiye gece yarısını geçen tekli devam önceki günün kabullerini günlük sayaca taşımaz', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.people.push({ Sicil: 900002, DisplayName: 'Deneme Kullanıcı', Username: 'test-user' });
  seed.corporateUsers.push({ Name: 'test-user', EmailAddress: 'test-user@example.test' });
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  await withReminderStack(seed, async ({ db, pool }) => {
    const { deliverTaskReminder } = await import('../src/server/reminders/reminderService.js');
    const { loadReminderSettings, loadReminderTask, logManualReminder } = await import('../src/server/reminders/reminderStore.js');
    const { readRecipientProgress } = await import('../src/server/reminders/reminderRecipientProgress.js');
    const settings = await loadReminderSettings(pool);
    const task = await loadReminderTask(pool, TASK_ID);
    const logId = await logManualReminder(pool, { taskId: task.id, projectId: task.projectId, actorSicil: 900001, slotKey: 'manual:daily' });
    const abort = new AbortController();
    const first = await deliverTaskReminder(pool, {
      task, settings, kind: 'MANUAL', logId, recovery: { pool, signal: abort.signal, budget: { remaining: 1 } },
      async send() {
        abort.abort();
        return { ok: true, acceptedAt: new Date('2026-12-03T20:59:59Z') };
      }
    });
    assert.equal(first.acceptedThisRun, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).daily, { day: '2026-12-03', accepted: 1 });

    const accepted = [];
    const resumed = await deliverTaskReminder(pool, {
      task, settings, kind: 'MANUAL', logId, reclaimed: true,
      async send({ to }) {
        accepted.push(to);
        return { ok: true, acceptedAt: new Date('2026-12-03T21:00:00Z') };
      }
    });
    assert.equal(accepted.length, 1);
    assert.equal(resumed.recipientCount, 2);
    assert.equal(resumed.acceptedThisRun, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).daily, { day: '2026-12-04', accepted: 1 });
  });
});

test('eski otomatik devam aralık tarihini ve kesin kabulü korur, DATA öncesi kesileni yeniden dener', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  seed.tasks[0].TargetFinish = '2026-12-04';
  const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  const slotKey = '2026-12-04|w10080|f2880|sdue';
  const now = new Date('2026-12-04T10:00:00Z');
  const originalClaim = '2026-12-04T09:55:00.000Z';
  const digest = writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0']);
  seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey,
    CreatedAt: originalClaim, CompletedAt: '2026-12-04T09:56:00.000Z',
    Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING', RecipientCount: 1, RecipientDigest: digest }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { claimAutomaticReminder, loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
    const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
    const abort = new AbortController();
    const run = (signal, send) => runAutomaticReminders(pool, {
      now, expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
      recovery: { pool, signal, clockNow: () => now, budget: { remaining: 1 } }, send
    });
    let attempts = 0;
    const first = await run(abort.signal, async ({ to }) => {
      attempts += 1;
      assert.deepEqual(to, [addresses[1]]);
      assert.equal(db.taskReminderLog[0].CreatedAt, originalClaim);
      assert.equal(await claimAutomaticReminder(pool, { taskId: task.id, projectId: task.projectId, slotKey, reclaimOnly: true }), null);
      abort.abort();
      return { ok: false, code: 'SMTP_TIMEOUT', deliveryMayHaveEscaped: false };
    });
    assert.equal(attempts, 1);
    assert.equal(first.deferred, 1);
    assert.equal(first.results[0].acceptedThisRun, 0);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    const second = await run(new AbortController().signal, async ({ to }) => {
      attempts += 1;
      assert.deepEqual(to, [addresses[1]]);
      return { ok: true, acceptedAt: now };
    });
    assert.equal(attempts, 2);
    assert.equal(second.results[0].acceptedThisRun, 1);
    assert.equal(second.results[0].recipientCount, 2);
    assert.equal(db.taskReminderLog[0].Status, 'SENT');
    assert.equal(db.taskReminderLog[0].CreatedAt, originalClaim);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).daily, { day: '2026-12-04', accepted: 1 });
  });
});

for (const [change, reason] of [
  ['ayar sürümü', 'SETTINGS_CHANGED'], ['İstanbul aralığı', 'SLOT_CHANGED'], ['son SQL yazımında İstanbul aralığı', 'SLOT_CHANGED']
]) {
  test('eski kurtarma sırasında ' + change + ' değişince sonraki alıcıya gönderim durur', async (t) => {
      const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const firstClock = new Date('2026-12-03T20:59:59Z');
    const afterMidnight = new Date('2026-12-03T21:00:00Z');
    const duringCheckpoint = change === 'son SQL yazımında İstanbul aralığı';
    const key = '2026-12-03|w10080|f2880|sdue';
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: key, Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CreatedAt: firstClock.toISOString(), CompletedAt: firstClock.toISOString(),
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), [duringCheckpoint ? '2' : '0', '0']) }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const settings = await loadReminderSettings(pool);
      const task = await loadReminderTask(pool, TASK_ID);
      const sent = [];
      let clock = firstClock;
      if (duringCheckpoint) {
        const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
        const request = pool.request.bind(pool);
        t.mock.method(pool, 'request', () => {
          const req = request(), query = req.query.bind(req);
          req.query = async (sql) => {
            const value = await query(sql);
            if (sql === REMINDER_COMPLETE_SQL) clock = afterMidnight;
            return value;
          };
          return req;
        });
      }
      const result = await runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey: key, associations: 2 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => clock, budget: { remaining: 2 } },
        async send({ to: [email] }) {
          sent.push(email);
          if (change === 'ayar sürümü') db.reminderSettings.RowVersion = Buffer.from('00000000000000ff', 'hex');
          if (change === 'İstanbul aralığı') clock = afterMidnight;
          return { ok: true, acceptedAt: firstClock };
        }
      });
      assert.deepEqual(sent, duringCheckpoint ? [] : [addresses[0]]);
      assert.equal(result.results[0].acceptedThisRun, duringCheckpoint ? 0 : 1);
      assert.equal(result.results[0].reason, reason);
      assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    });
  });
}

test('SMTP öncesi kaybolan SQL yanıtından sonra ilk bırakma hatası kesin kabulü kaybettirmez', async (t) => {
  const seed = reminderSeed({ reminderConsolidationReady: true });
  seed.tasks[0].TargetFinish = '2026-12-04';
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  const now = new Date('2026-12-04T10:00:00Z');
  const slotKey = '2026-12-04|w10080|f2880|sdue';
  const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
    FailureCode: 'RECIPIENTS_PENDING', CreatedAt: now.toISOString(), CompletedAt: now.toISOString(), RecipientCount: 1,
    RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0']) }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
    const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
    const original = pool.request.bind(pool);
    let writes = 0;
    t.mock.method(pool, 'request', () => {
      const request = original(), query = request.query.bind(request);
      request.query = async (statement) => {
        if (statement === REMINDER_COMPLETE_SQL) {
          writes += 1;
          if (writes === 1) {
            await query(statement);
            assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '1']);
            throw new Error('Sentetik SQL yanıt kaybı');
          }
          if (writes === 2) throw new Error('Sentetik geçici SQL kesintisi');
        }
        return query(statement);
      };
      return request;
    });
    const mail = recordingMailer();
    const run = () => runAutomaticReminders(pool, {
      now, expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
      recovery: { pool, signal: new AbortController().signal, clockNow: () => now, budget: { remaining: 1 } },
      send: mail.send
    });
    assert.equal((await run()).deferred, 1);
    assert.equal(writes, 3);
    assert.deepEqual(mail.sent, []);
    assert.equal(db.taskReminderLog[0].RecipientCount, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    assert.equal((await run()).sent, 1);
    assert.deepEqual(mail.sent.map(({ to }) => to[0]), [addresses[1]]);
    assert.equal(db.taskReminderLog[0].RecipientCount, 2);
  });
});

for (const change of ['ayar', 'atama']) {
  test(`SMTP öncesi SQL yazımı sırasında ${change} değişirse eski kabul korunur ve yeni ileti gönderilmez`, async (t) => {
    const seed = reminderSeed({ reminderConsolidationReady: true });
    seed.tasks[0].TargetFinish = '2026-12-04';
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const now = new Date('2026-12-04T10:00:00Z');
    const slotKey = '2026-12-04|w10080|f2880|sdue';
    const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    const digest = writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0'], { day: '2026-12-04', accepted: 1 });
    seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CreatedAt: now.toISOString(), CompletedAt: now.toISOString(),
      RecipientDigest: digest, RecipientCount: 1 }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
      const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
      const original = pool.request.bind(pool);
      let atCheckpoint = true;
      t.mock.method(pool, 'request', () => {
        const request = original(), query = request.query.bind(request);
        request.query = async (statement) => {
          const result = await query(statement);
          if (atCheckpoint && statement === REMINDER_COMPLETE_SQL) {
            atCheckpoint = false;
            if (change === 'ayar') {
              db.reminderSettings.AutomaticEnabled = 0;
              db.reminderSettings.RowVersion = Buffer.alloc(8, 9);
            } else db.taskAssignees = db.taskAssignees.filter(({ Sicil }) => Sicil !== 900002);
          }
          return result;
        };
        return request;
      });
      const mail = recordingMailer();
      const result = await runAutomaticReminders(pool, {
        now, expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => now, budget: { remaining: 1 } },
        send: mail.send
      });
      assert.equal(atCheckpoint, false);
      assert.deepEqual(mail.sent, []);
      const record = db.taskReminderLog[0];
      assert.equal(record.RecipientCount, 1);
      const progress = readRecipientProgress(record.RecipientDigest, record.RecipientCount);
      assert.deepEqual(progress.daily, { day: '2026-12-04', accepted: 1 });
      if (change === 'ayar') {
        assert.equal(result.reason, 'SETTINGS_CHANGED');
        assert.equal(record.FailureCode, 'RECIPIENTS_PENDING');
        assert.deepEqual(progress.states, ['2', '0']);
      } else {
        assert.equal(record.Status, 'SENT');
        assert.equal(record.FailureCode, 'PARTIAL_RECIPIENTS');
        assert.deepEqual(progress.states, ['2']);
      }
    });
  });
}

test('eski kurtarma geçici reddi tekrar dener ve son SQL hatasında yeni kabulü sayar', async (t) => {
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.tasks[0].TargetFinish = '2026-12-03';
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  const date = new Date('2026-12-03T18:00:00Z');
  const key = '2026-12-03|w10080|f2880|sdue';
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: key, Status: 'PENDING',
    FailureCode: 'RECIPIENTS_PENDING', CreatedAt: date.toISOString(), CompletedAt: date.toISOString(), RecipientCount: 1,
    RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0']) }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { loadReminderTask, loadReminderSettings } = await import('../src/server/reminders/reminderStore.js');
    const task = await loadReminderTask(pool, TASK_ID);
    const settings = await loadReminderSettings(pool);
    const run = (send, remaining = 1) => runAutomaticReminders(pool, {
      expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey: key, associations: 1 }],
      recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining } }, send
    });
    const unattempted = await run(() => assert.fail('Bütçe tükendiğinde taşıyıcı çağrılmaz.'), 0);
    assert.equal(unattempted.ok, true);
    assert.equal(unattempted.deferred, 1);
    assert.deepEqual(unattempted.failureCodes, {});
    assert.equal(unattempted.results[0].reason, 'RECIPIENTS_PENDING');
    const first = await run(async ({ to }) => {
      assert.deepEqual(to, [addresses[1]]);
      return { ok: false, code: 'SMTP_NO_RECIPIENTS', temporaryRejection: true, deliveryMayHaveEscaped: false };
    });
    assert.equal(first.ok, false);
    assert.equal(first.reason, 'SMTP_TEMPORARY_REJECTION');
    assert.equal(first.failureCodes.SMTP_TEMPORARY_REJECTION, 1);
    assert.equal(first.interrupted, false);
    assert.equal(first.failed, 0);
    assert.equal(first.results[0].reason, 'SMTP_TEMPORARY_REJECTION');
    assert.equal(first.results[0].acceptedThisRun, 0);
    assert.equal(first.deferred, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    const tlsFailure = await run(async ({ to }) => {
      assert.deepEqual(to, [addresses[1]]);
      return { ok: false, code: 'SMTP_TLS_FAILED', deliveryMayHaveEscaped: false };
    });
    assert.equal(tlsFailure.reason, 'SMTP_TLS_FAILED');
    assert.equal(tlsFailure.interrupted, true);
    assert.equal(tlsFailure.deferred, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    const request = pool.request.bind(pool);
    t.mock.method(pool, 'request', () => {
      const req = request();
      const input = req.input.bind(req), query = req.query.bind(req);
      let status;
      req.input = (name, type, value) => { if (name === 'status') status = value; return input(name, type, value); };
      req.query = async (statement) => {
        if (status === 'SENT' && statement.includes('UPDATE dbo.MR_TaskReminderLog')) throw new Error('Sentetik kapanış hatası');
        return query(statement);
      };
      return req;
    });
    const second = await run(async ({ to }) => {
      assert.deepEqual(to, [addresses[1]]);
      return { ok: true, acceptedAt: date };
    });
    assert.equal(second.auditFailures, 1);
    assert.equal(second.results[0].acceptedThisRun, 1);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '2']);
  });
});

for (const interrupted of [false, true]) {
  const outcome = interrupted ? 'geçici kesintiden sonra yeniden denenir' : 'aynı turda gönderilir';
  test('eski kurtarmada çıkarılan sorumlu atlanır ve kalan sorumlu ' + outcome, async () => {
      const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.people.push({ Sicil: 900004, DisplayName: 'Son Sorumlu', Username: 'zson' });
    seed.corporateUsers.push({ Name: 'zson', EmailAddress: 'zson@example.test' });
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 }, { TaskId: TASK_ID, Sicil: 900004 });
    const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const date = new Date('2026-12-03T18:00:00Z');
    const key = '2026-12-03|w10080|f2880|sdue';
    const first = seed.corporateUsers[0].EmailAddress;
    const removed = seed.corporateUsers[1].EmailAddress;
    const last = 'zson@example.test';
    seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: key, Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CreatedAt: date.toISOString(), CompletedAt: date.toISOString(),
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients([first, removed, last]), ['0', '0', '0']) }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderTask, loadReminderSettings } = await import('../src/server/reminders/reminderStore.js');
      const task = await loadReminderTask(pool, TASK_ID);
      const settings = await loadReminderSettings(pool);
      const sent = [];
      const run = (send) => runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey: key, associations: 3 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining: 3 } }, send
      });
      const initial = await run(async ({ to: [email] }) => {
        sent.push(email);
        if (email === first) db.taskAssignees = db.taskAssignees.filter(({ Sicil }) => Sicil !== 900002);
        if (email === last && interrupted) return { ok: false, code: 'SMTP_TLS_FAILED', deliveryMayHaveEscaped: false };
        return { ok: true, acceptedAt: date };
      });
      assert.deepEqual(sent, [first, last]);
      const stored = readRecipientProgress(db.taskReminderLog[0].RecipientDigest);
      assert.equal(stored.fingerprint, orderAndFingerprintRecipients([first, last]));
      assert.deepEqual(stored.states, interrupted ? ['2', '0'] : ['2', '2']);
      assert.equal(initial.results[0].acceptedThisRun, interrupted ? 1 : 2);
      const resumed = await run(async ({ to: [email] }) => {
        sent.push(email);
        return { ok: true, acceptedAt: date };
      });
      assert.deepEqual(sent, interrupted ? [first, last, last] : [first, last]);
      assert.equal(resumed.results[0].status, interrupted ? 'SENT' : 'SKIPPED');
      assert.equal(db.taskReminderLog[0].RecipientCount, 2);
    });
  });
}

test('alıcı doğrulamasında kesilen süreç yeniden başladığında yalnız bekleyen alıcıya gönderilir', async (t) => {
  const now = new Date('2026-12-03T17:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.tasks[0].TargetFinish = '2026-12-03';
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  const slotKey = '2026-12-03|w10080|f2880|sdue';
  seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
    FailureCode: 'RECIPIENTS_PENDING', CreatedAt: now.toISOString(), CompletedAt: now.toISOString(), RecipientCount: 1,
    RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0']) }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { deliverTaskReminder } = await import('../src/server/reminders/reminderService.js');
    const { REMINDER_TASK_SQL } = await import('../src/server/reminders/reminderQueries.js');
    const { claimAutomaticReminder, loadReminderSettings, loadReminderTask, ABANDONED_CLAIM_MINUTES } =
      await import('../src/server/reminders/reminderStore.js');
    const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
    const claim = { taskId: TASK_ID, projectId: PROJECT_ID, slotKey, reclaimOnly: true };
    const firstClaim = await claimAutomaticReminder(pool, claim);
    const request = pool.request.bind(pool);
    let interrupted;
    t.mock.method(pool, 'request', () => {
      const req = request(), query = req.query.bind(req);
      req.query = async (sql) => {
        if (sql === REMINDER_TASK_SQL && !interrupted) {
          interrupted = { ...db.taskReminderLog[0] };
          throw new Error('Sentetik süreç kesintisi');
        }
        return query(sql);
      };
      return req;
    });
    const run = (send) => deliverTaskReminder(pool, {
      task, settings, kind: 'AUTOMATIC', logId: firstClaim.logId, reclaimed: true, now: new Date(), send,
      recovery: { pool, slotKey, signal: new AbortController().signal, clockNow: () => new Date(), budget: { remaining: 1 } }
    });
    const called = [];
    const send = async ({ to: [email] }) => { called.push(email); return { ok: true }; };
    await run(send);
    assert.deepEqual(called, []);
    assert.equal(interrupted.FailureCode, 'ABANDONED');
    assert.deepEqual(readRecipientProgress(interrupted.RecipientDigest).states, ['2', '0']);
    db.taskReminderLog[0] = interrupted;
    t.mock.timers.tick((ABANDONED_CLAIM_MINUTES + 1) * 60000);
    assert.equal((await claimAutomaticReminder(pool, claim)).logId, firstClaim.logId);
    assert.equal((await run(send)).acceptedThisRun, 1);
    assert.deepEqual(called, [addresses[1]]);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '2']);
  });
});

for (const reassigned of [false, true]) {
  test(reassigned ? 'çıkarılan kabul edilmiş alıcı geri atanırsa aynı aralık yeniden gönderilmez'
    : 'kabul edilen sorumlu çıkarılsa da geçici ret alan sorumlu sonraki turda gönderilir', async () => {
    const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    const firstAssignee = seed.taskAssignees[0];
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const now = new Date('2026-12-03T17:00:00Z');
    const slotKey = '2026-12-03|w10080|f2880|sdue';
    seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CreatedAt: now.toISOString(), CompletedAt: now.toISOString(), RecipientCount: 0,
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['0', '0']) }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
      const sent = [];
      const run = (send) => runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 2 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => now, budget: { remaining: 2 } }, send
      });
      const first = await run(async ({ to: [email] }) => {
        sent.push(email);
        if (email === addresses[1]) return { ok: false, code: 'SMTP_NO_RECIPIENTS', temporaryRejection: true, deliveryMayHaveEscaped: false };
        db.taskAssignees = db.taskAssignees.filter(({ Sicil }) => Sicil !== firstAssignee.Sicil);
        return { ok: true, acceptedAt: now };
      });
      assert.equal(first.results[0].acceptedThisRun, 1);
      assert.equal(first.reason, 'SMTP_TEMPORARY_REJECTION');
      const row = db.taskReminderLog[0];
      assert.equal(row.RecipientCount, 1);
      assert.deepEqual(readRecipientProgress(row.RecipientDigest, row.RecipientCount), {
        fingerprint: orderAndFingerprintRecipients([addresses[1]]), states: ['0'], daily: { day: '2026-12-03', accepted: 1 }
      });
      if (reassigned) db.taskAssignees.push(firstAssignee);
      const next = await run(async ({ to: [email] }) => { sent.push(email); return { ok: true, acceptedAt: now }; });
      assert.deepEqual(sent, reassigned ? addresses : [...addresses, addresses[1]]);
      assert.equal(row.RecipientCount, reassigned ? 1 : 2);
      assert.equal(row.Status, reassigned ? 'PENDING' : 'SENT');
      if (reassigned) assert.equal(next.reason, 'MAIL_DELIVERY_UNCERTAIN');
      else {
        assert.equal(next.results[0].acceptedThisRun, 1);
        assert.deepEqual(readRecipientProgress(row.RecipientDigest, row.RecipientCount).daily, { day: '2026-12-03', accepted: 2 });
      }
    });
  });
}

for (const accepted of [true, false]) {
  test(accepted ? 'son SQL yazımı başarılıysa önceki ara yazım hatası kesin kabulü bozmaz'
    : 'son SQL yazımı başarılı olsa da gerçek SMTP belirsizliği korunur', async (t) => {
    const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    const { readRecipientProgress, writeRecipientProgress, orderAndFingerprintRecipients } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const now = new Date('2026-12-03T17:00:00Z');
    const slotKey = '2026-12-03|w10080|f2880|sdue';
    seed.taskReminderLog = [{ TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING',
      FailureCode: 'RECIPIENTS_PENDING', CreatedAt: now.toISOString(), CompletedAt: now.toISOString(), RecipientCount: 1,
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0']) }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { REMINDER_COMPLETE_SQL } = await import('../src/server/reminders/reminderQueries.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
      const request = pool.request.bind(pool);
      let writes = 0;
      t.mock.method(pool, 'request', () => {
        const req = request(), query = req.query.bind(req);
        req.query = async (sql) => {
          if (sql === REMINDER_COMPLETE_SQL && ++writes === 2) throw new Error('Sentetik ara yazım hatası');
          return query(sql);
        };
        return req;
      });
      const result = await runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => now, budget: { remaining: 1 } },
        async send({ to }) {
          assert.deepEqual(to, [addresses[1]]);
          return accepted ? { ok: true, acceptedAt: now } : { ok: false, code: 'SMTP_SEND_FAILED', deliveryMayHaveEscaped: true };
        }
      });
      assert.equal(writes, 3);
      assert.equal(result.ok, accepted);
      assert.equal(result.auditFailures, 0);
      assert.equal(result.results[0].acceptedThisRun, accepted ? 1 : 0);
      assert.equal(result.results[0].reason, accepted ? undefined : 'MAIL_DELIVERY_UNCERTAIN');
      const stored = db.taskReminderLog[0];
      assert.equal(stored.Status, accepted ? 'SENT' : 'PENDING');
      assert.equal(stored.RecipientCount, accepted ? 2 : 1);
      assert.equal(stored.FailureCode, accepted ? null : 'MAIL_DELIVERY_UNCERTAIN');
      assert.deepEqual(readRecipientProgress(stored.RecipientDigest).states, ['2', accepted ? '2' : '1']);
    });
  });
}

for (const rejectsSecond of [false, true]) {
  test(rejectsSecond ? 'önceki kabul bu turdaki kesin alıcı reddini gizlemez'
    : 'eski kurtarma sonraki alıcı için güncellenmiş görev başlığını kullanır', async () => {
    const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.reminderSettings.SubjectTemplate = '{{task_name}}';
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.tasks[0].Title = 'Önceki başlık';
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const { writeRecipientProgress, orderAndFingerprintRecipients } = await import('../src/server/reminders/reminderRecipientProgress.js');
    const date = new Date('2026-12-03T18:00:00Z');
    const slotKey = '2026-12-03|w10080|f2880|sdue';
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    seed.taskReminderLog = [{
      TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
      CreatedAt: date.toISOString(), CompletedAt: date.toISOString(), RecipientCount: Number(rejectsSecond),
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), [rejectsSecond ? '2' : '0', '0'])
    }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
      const messages = [];
      const result = await runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: rejectsSecond ? 1 : 2 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining: 2 } },
        async send(message) {
          messages.push(message);
          db.tasks[0].Title = 'Güncel başlık';
          return rejectsSecond ? { ok: false, code: 'SMTP_NO_RECIPIENTS', temporaryRejection: false, deliveryMayHaveEscaped: false }
            : { ok: true, acceptedAt: date };
        }
      });
      assert.equal(db.taskReminderLog[0].Status, 'SENT');
      if (rejectsSecond) {
        assert.deepEqual(messages.map(({ to }) => to), [[addresses[1]]]);
        assert.equal(result.ok, false);
        assert.equal(result.failed, 1);
        assert.equal(result.results[0].acceptedThisRun, 0);
        assert.deepEqual(result.failureCodes, { SMTP_NO_RECIPIENTS: 1 });
        assert.equal(db.taskReminderLog[0].RecipientCount, 1);
      } else {
        assert.deepEqual(messages.map(({ subject }) => subject), ['Önceki başlık', 'Güncel başlık']);
        assert.equal(db.taskReminderLog[0].RecipientCount, 2);
      }
    });
  });
}

for (const cutAt of ['sahiplikten önce', 'sahiplikten sonra', 'görev okunurken']) {
  test(`eski kurtarma ${cutAt} kesilirse denenmemiş alıcı sonraki tura kalır`, async (t) => {
    const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
    const date = new Date('2026-12-03T18:00:00Z');
    const slotKey = '2026-12-03|w10080|f2880|sdue';
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    const { writeRecipientProgress, orderAndFingerprintRecipients, readRecipientProgress } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    seed.taskReminderLog = [{
      TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
      CreatedAt: date.toISOString(), CompletedAt: date.toISOString(), RecipientCount: 1,
      RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0'])
    }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const { REMINDER_CLAIM_SQL, REMINDER_TASK_SQL } = await import('../src/server/reminders/reminderQueries.js');
      const settings = await loadReminderSettings(pool), task = await loadReminderTask(pool, TASK_ID);
      const original = pool.request.bind(pool);
      const controller = new AbortController();
      let cut = true;
      t.mock.method(pool, 'request', () => {
        const request = original(), query = request.query.bind(request);
        request.query = async (statement) => {
          if (cut && (cutAt === 'görev okunurken' ? statement === REMINDER_TASK_SQL : statement === REMINDER_CLAIM_SQL)) {
            cut = false;
            if (cutAt === 'sahiplikten sonra') await query(statement);
            controller.abort(new Error('Sentetik kesinti'));
            throw controller.signal.reason;
          }
          return query(statement);
        };
        return request;
      });
      const messages = [];
      const run = (signal) => runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
        recovery: { pool, signal, clockNow: () => date, budget: { remaining: 1 } },
        async send({ to: [address] }) { messages.push(address); return { ok: true, acceptedAt: date }; }
      });
      const interrupted = await run(controller.signal);
      assert.equal(interrupted.reason, 'REMINDER_RUN_TIMEOUT');
      assert.equal(interrupted.deferred, 1);
      assert.deepEqual(messages, []);
      assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
      assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
      const next = await run(new AbortController().signal);
      assert.deepEqual(messages, [addresses[1]]);
      assert.equal(next.results[0].acceptedThisRun, 1);
      assert.equal(db.taskReminderLog[0].RecipientCount, 2);
    });
  });
}

test('şablon boyutu geçici olarak aşıldığında eski teslimatın kalan alıcısı kurtarılabilir', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.reminderSettings.BodyTemplate = '<p>{{description}}</p>'.repeat(1000);
  seed.tasks[0].TargetFinish = '2026-12-03';
  seed.tasks[0].Description = 'A'.repeat(18000);
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  const date = new Date('2026-12-03T18:00:00Z');
  const slotKey = '2026-12-03|w10080|f2880|sdue';
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  const { writeRecipientProgress, orderAndFingerprintRecipients, readRecipientProgress } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  seed.taskReminderLog = [{
    TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
    CreatedAt: date.toISOString(), CompletedAt: date.toISOString(), RecipientCount: 1,
    RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['2', '0'])
  }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
    const task = await loadReminderTask(pool, TASK_ID);
    const sent = [];
    const run = async () => runAutomaticReminders(pool, {
      expectedSettingsVersion: (await loadReminderSettings(pool)).rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 1 }],
      recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining: 1 } },
      async send({ to: [address] }) { sent.push(address); return { ok: true, acceptedAt: date }; }
    });
    const first = await run();
    assert.equal(first.reason, 'REMINDER_RENDER_TOO_LARGE');
    assert.equal(first.deferred, 1);
    assert.deepEqual(sent, []);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    db.reminderSettings.BodyTemplate = '<p>Güncel ve kısa hatırlatma.</p>';
    const second = await run();
    assert.deepEqual(sent, [addresses[1]]);
    assert.equal(second.results[0].acceptedThisRun, 1);
    assert.equal(db.taskReminderLog[0].RecipientCount, 2);
  });
});

test('eski teslimat sırasında 325 alıcı sınırı aşılırsa kontrol noktası korunur', async () => {
  const seed = reminderSeed();
  seed.reminderSettings.ConsolidationReady = true;
  seed.tasks[0].TargetFinish = '2026-12-03';
  seed.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900002 });
  const date = new Date('2026-12-03T18:00:00Z');
  const slotKey = '2026-12-03|w10080|f2880|sdue';
  const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
  const { writeRecipientProgress, orderAndFingerprintRecipients, readRecipientProgress } =
    await import('../src/server/reminders/reminderRecipientProgress.js');
  seed.taskReminderLog = [{
    TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
    CreatedAt: date.toISOString(), CompletedAt: date.toISOString(),
    RecipientDigest: writeRecipientProgress(orderAndFingerprintRecipients(addresses), ['0', '0'])
  }];
  await withReminderStack(seed, async ({ db, pool }) => {
    const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
    const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
    const task = await loadReminderTask(pool, TASK_ID);
    const settings = await loadReminderSettings(pool);
    const sent = [];
    const extraAssignees = Array.from({ length: 324 }, (_, index) => {
      const sicil = 910000 + index;
      const username = `deneme${sicil}`;
      db.people.push({ Sicil: sicil, DisplayName: username, Username: username });
      db.corporateUsers.push({ Name: username, EmailAddress: `${username}@example.test` });
      return { TaskId: TASK_ID, Sicil: sicil };
    });
    const run = () => runAutomaticReminders(pool, {
      expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: 2 }],
      recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining: 2 } },
      async send({ to: [address] }) {
        sent.push(address);
        if (sent.length === 1) db.taskAssignees.push(...extraAssignees);
        return { ok: true, acceptedAt: date };
      }
    });
    const first = await run();
    assert.equal(first.reason, 'RECIPIENT_PROGRESS_LIMIT');
    assert.equal(first.interrupted, false);
    assert.deepEqual(sent, [addresses[0]]);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    const second = await run();
    assert.equal(second.reason, 'RECIPIENT_PROGRESS_LIMIT');
    assert.equal(second.interrupted, false);
    assert.equal(db.taskReminderLog[0].FailureCode, 'RECIPIENTS_PENDING');
    assert.deepEqual(sent, [addresses[0]]);
    assert.deepEqual(readRecipientProgress(db.taskReminderLog[0].RecipientDigest).states, ['2', '0']);
    db.taskAssignees = db.taskAssignees.filter(({ Sicil }) => Sicil < 910000);
    assert.equal((await run()).ok, true);
    assert.deepEqual(sent, addresses);
  });
});

for (const removedAll of [false, true]) {
  test(removedAll ? 'sorumlular kaldırıldığında önceki kesin kabuller SMTP olmadan kapatılır'
    : 'sonradan eklenen sorumluya gönderim yapılmadığı kısmi sonuçta görünür', async () => {
      const seed = reminderSeed();
    seed.reminderSettings.ConsolidationReady = true;
    seed.tasks[0].TargetFinish = '2026-12-03';
    seed.taskAssignees = removedAll ? [] : [...seed.taskAssignees, { TaskId: TASK_ID, Sicil: 900002 }];
    const date = new Date('2026-12-03T18:00:00Z');
    const slotKey = '2026-12-03|w10080|f2880|sdue';
    const addresses = seed.corporateUsers.slice(0, 2).map(({ EmailAddress }) => EmailAddress);
    const { writeRecipientProgress, orderAndFingerprintRecipients, readRecipientProgress } =
      await import('../src/server/reminders/reminderRecipientProgress.js');
    const initialProgress = writeRecipientProgress(orderAndFingerprintRecipients(addresses), removedAll ? ['2', '2'] : ['0', '0']);
    seed.taskReminderLog = [{
      TaskId: TASK_ID, ProjectId: PROJECT_ID, SlotKey: slotKey, Status: 'PENDING', FailureCode: 'RECIPIENTS_PENDING',
      CreatedAt: date.toISOString(), CompletedAt: date.toISOString(), RecipientCount: removedAll ? 2 : 0,
      RecipientDigest: initialProgress
    }];
    await withReminderStack(seed, async ({ db, pool }) => {
      const { runAutomaticReminders } = await import('../src/server/reminders/reminderService.js');
      const { loadReminderSettings, loadReminderTask } = await import('../src/server/reminders/reminderStore.js');
      const task = await loadReminderTask(pool, TASK_ID);
      const settings = await loadReminderSettings(pool);
      const sent = [];
      const result = await runAutomaticReminders(pool, {
        expectedSettingsVersion: settings.rowVersion, legacyCandidates: [{ ...task, slotKey, associations: removedAll ? 0 : 2 }],
        recovery: { pool, signal: new AbortController().signal, clockNow: () => date, budget: { remaining: removedAll ? 0 : 2 } },
        async send({ to: [address] }) {
          sent.push(address);
          if (sent.length === 1) {
            db.corporateUsers.find(({ Name }) => Name === 'adressiz').EmailAddress = 'eklenen@example.test';
            db.taskAssignees.push({ TaskId: TASK_ID, Sicil: 900003 });
          }
          return { ok: true, acceptedAt: date };
        }
      });
      const log = db.taskReminderLog[0];
      assert.equal(result.ok, true);
      assert.equal(log.Status, 'SENT');
      assert.equal(log.RecipientCount, 2);
      assert.deepEqual(sent, removedAll ? [] : addresses);
      if (removedAll) {
        assert.equal(log.RecipientDigest, initialProgress);
        assert.equal(result.results[0].acceptedThisRun, 0);
      } else {
        assert.equal(log.FailureCode, 'PARTIAL_RECIPIENTS');
        assert.equal(result.partial, 1);
        assert.match(result.results[0].warnings.join(' '), /sorumlular atlandı/);
        assert.equal(readRecipientProgress(log.RecipientDigest, 2).states.includes('3'), true);
      }
    });
  });
}
