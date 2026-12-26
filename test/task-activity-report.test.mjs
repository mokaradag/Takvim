import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createActualStack, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { activityDateRange } from '../src/server/reports/activityDates.js';
import { taskActivityChanges } from '../src/server/reports/taskActivityChanges.js';
import { fetchTaskActivities } from '../src/data/api/taskActivityClient.js';
registerServerOnlyShim();
const { TASK_ACTIVITY_SQL, normalizeActivityQuery, readTaskActivityReport } = await import('../src/server/reports/taskActivityReport.js');
const PROJECT = '11111111-1111-4111-8111-888888888881';
const PRIVATE = '11111111-1111-4111-8111-888888888882';
const TASK = '33333333-3333-4333-8333-888888888881';
const OTHER = '33333333-3333-4333-8333-888888888882';
const DELETED = '33333333-3333-4333-8333-888888888883';
const manager = 950001, employee = 950002, outsider = 950003;
const range = { period: 'custom', from: '2026-09-08', to: '2026-09-08' };
function event(id, overrides = {}) {
  return { AuditId: id, OccurredAt: '2026-09-08T10:00:00Z', ActorSicil: employee, ActorDisplayName: 'Ayşe Demir',
    EntityType: 'TASK', EntityId: TASK, ProjectId: PROJECT, ActionCode: 'UPDATE', CorrelationId: `action-${id}`,
    BeforeJson: JSON.stringify({ Title: 'Radar testleri', Status: 'todo', Progress: 20 }),
    AfterJson: JSON.stringify({ Title: 'Radar testleri', Status: 'in_progress', Progress: 50 }), ...overrides };
}
function seed(overrides = {}) {
  return { calendars: [{ CalendarId: DEFAULT_CALENDAR_ID, Name: 'Takvim', IsDefault: 1, IsActive: 1 }], people: [
    { Sicil: manager, DisplayName: 'Yönetici' },
    { Sicil: employee, DisplayName: 'Ayşe Yeni Soyadı', Directorate: 'D', Department: 'M', Unit: 'B' },
    { Sicil: outsider, DisplayName: 'Kapsam dışı', Directorate: 'D2', Department: 'M', Unit: 'B' }
  ], executiveScope: [{ ManagerSicil: manager, EmployeeSicil: employee }],
  projects: [
    { ProjectId: PROJECT, SourceType: 'CORPORATE', ProjectCode: 'PRJ-123', ProjectName: 'Radar' },
    { ProjectId: PRIVATE, SourceType: 'CORPORATE', ProjectCode: 'PRJ-456', ProjectName: 'Gizli' }
  ], tasks: [{ TaskId: TASK, ProjectId: PROJECT, Title: 'Yeni görev adı', Status: 'in_progress', CreatedBySicil: outsider },
    { TaskId: OTHER, ProjectId: PRIVATE, Title: 'Görünmemeli', Status: 'todo', CreatedBySicil: outsider }],
  taskAssignees: [{ TaskId: TASK, Sicil: employee }, { TaskId: OTHER, Sicil: outsider }],
  auditLog: [event(1)], ...overrides };
}

test('Bugün ve Dün, UTC gece yarısını değil İstanbul takvim gününü kapsar', () => {
  const today = activityDateRange({}, new Date('2026-09-07T21:15:00Z'));
  assert.equal(today.from, '2026-09-08');
  assert.equal(today.startUtc.toISOString(), '2026-09-07T21:00:00.000Z');
  assert.equal(today.endUtc.toISOString(), '2026-09-08T21:00:00.000Z');
  const yesterday = activityDateRange({ period: 'yesterday' }, new Date('2026-09-07T21:15:00Z'));
  assert.equal(yesterday.startUtc.toISOString(), '2026-09-06T21:00:00.000Z');
  assert.equal(yesterday.endUtc.toISOString(), today.startUtc.toISOString());
  const week = activityDateRange({ period: 'week' }, new Date('2026-09-07T21:15:00Z'));
  assert.equal(week.from, '2026-09-02');
  assert.equal(week.to, '2026-09-08');
  const historical = activityDateRange({ period: 'custom', from: '2015-01-08', to: '2015-01-08' });
  assert.equal(historical.startUtc.toISOString(), '2015-01-07T22:00:00.000Z');
});

test('rapor girdileri sınırlandırılır; yetkisiz ekip seçimi ve bozuk aralık reddedilir', () => {
  const actor = { isExecutive: false, isSystemAdmin: false };
  assert.throws(() => normalizeActivityQuery({ ...range, scope: 'team' }, actor), /yönetici kapsamı/);
  for (const input of [{ pageSize: 51 }, { page: -1 }, { person: '1 OR 1=1' }, { projectId: 'secret' }, { kind: 'UPDATE' },
    { period: 'custom', from: '2026-02-30' }, { period: 'custom', from: '2024-01-01', to: '2026-01-01' }]) {
    assert.throws(() => normalizeActivityQuery({ ...range, ...input }, actor));
  }
  assert.equal(normalizeActivityQuery(range, { isExecutive: true }).scope, 'team');
});

test('alan farkları Türkçe iş diline çevrilir; tek kaydetmedeki tekrarlar net farkta birleşir', () => {
  const first = event(1, { BeforeJson: JSON.stringify({ Status: 'todo', Progress: 20, Priority: 'medium', TargetFinish: '2026-09-10', assigneeIds: [1] }),
    AfterJson: JSON.stringify({ status: 'in_progress', progress: 50, priority: 'high', targetFinish: '2026-09-12', assigneeIds: [2] }) });
  const second = event(2, { BeforeJson: JSON.stringify({ progress: 50 }), AfterJson: JSON.stringify({ progress: 70 }) });
  const result = taskActivityChanges([first, second], new Map([['1', 'Mehmet'], ['2', 'Ahmet']]));
  assert.ok(result.changes.includes('Durum: Yapılacak → Devam ediyor'));
  assert.ok(result.changes.includes('İlerleme: %20 → %70'));
  assert.ok(result.changes.includes('Öncelik: Orta → Yüksek'));
  assert.ok(result.changes.some((line) => line.startsWith('Termin: 10 Eyl 2026 → 12 Eyl 2026')));
  assert.ok(result.changes.includes('Sorumlu çıkarıldı: Mehmet'));
  assert.ok(result.changes.includes('Sorumlu eklendi: Ahmet'));
  assert.equal(result.changes.some((line) => line.includes('Progress') || line.includes('UPDATE')), false);
  assert.equal(taskActivityChanges([event(3, { BeforeJson: '{broken', AfterJson: '{}' })]).changes[0], 'Görev güncellendi');
});

test('alan parçaları önceki ve sonraki değeri ayrı taşır; yalnız istendiğinde üretilir', () => {
  const people = new Map([['1', 'Mehmet'], ['2', 'Ahmet']]);
  const parts = (events, options = {}) => taskActivityChanges(events, people, { includeFieldParts: true, ...options }).parts
    .map(({ field, label, before, after }) => [field, label, before, after]);
  const update = event(1, { BeforeJson: JSON.stringify({ Priority: 'medium', TargetFinish: '2026-09-10', Description: null, assigneeIds: [1], RecurrenceRule: 'a' }),
    AfterJson: JSON.stringify({ priority: 'medium', targetFinish: null, description: 'Yeni', assigneeIds: [2], RecurrenceRule: 'b' }) });
  assert.deepEqual(parts([update]).sort(), [
    ['assigneeIds', 'Sorumlu çıkarıldı', 'Mehmet', null],
    ['assigneeIds', 'Sorumlu eklendi', null, 'Ahmet'],
    ['description', 'Notlar', null, 'Yeni'],
    ['recurrenceRule', 'Yineleme', 'Önceki düzen', 'Yeni düzen'],
    ['targetFinish', 'Termin', '10 Eyl 2026', null]
  ].sort());
  const created = event(2, { ActionCode: 'CREATE', BeforeJson: null, AfterJson: JSON.stringify({ Title: 'Yeni', Priority: 'high', TargetFinish: '2026-09-30', assigneeIds: [1] }) });
  assert.deepEqual(parts([created]), [
    ['priority', 'Öncelik', null, 'Yüksek'], ['targetFinish', 'Termin', null, '30 Eyl 2026'], ['assigneeIds', 'Sorumlu', null, 'Mehmet']
  ]);
  assert.equal('parts' in taskActivityChanges([update], people), false);
});

test('görülemeyen sorumlunun adı ve sicili alan parçalarına girmez', () => {
  const people = new Map([['1', 'Mehmet']]);
  const read = (overrides) => taskActivityChanges([event(1, overrides)], people, { includeFieldParts: true, restrictAssignees: true }).parts.filter((part) => part.field === 'assigneeIds');
  const update = read({ BeforeJson: JSON.stringify({ assigneeIds: [1] }), AfterJson: JSON.stringify({ assigneeIds: [950999] }) });
  assert.deepEqual(update.map((part) => part.before ?? part.after), ['Mehmet', 'Gizli sorumlu bilgisi değişti']);
  const created = read({ ActionCode: 'CREATE', BeforeJson: null, AfterJson: JSON.stringify({ assigneeIds: [1, 950999] }) });
  // CREATE kaydı, görünmeyen sorumlunun varlığını ifşa etmez (ana dal sınırı korunur).
  assert.deepEqual(created.map((part) => part.after), ['Mehmet']);
  assert.doesNotMatch(JSON.stringify([update, created]), /950999|Gizli sorumlu bilgisi var/);
});

test('aynı kanonik duruma geçiş yapılandırılmış değişiklik üretmez', () => {
  const transition = event(4, {
    BeforeJson: JSON.stringify({ Title: 'Radar testleri', Status: 'blocked' }),
    AfterJson: JSON.stringify({ Title: 'Radar testleri', Status: 'in_progress' })
  });
  const result = taskActivityChanges([transition], new Map(), { includeStructuredChanges: true });
  assert.deepEqual(result.structuredChanges, [], 'aynı kanonik durum doğrulanabilir bir değişiklik değildir');
  assert.deepEqual(result.changes, ['Görev güncellendi']);
});

test('görev adı araması bütün dönemi ve eski adları tarar; yetki kapsamını genişletmez', async () => {
  const renamed = event(2, { BeforeJson: JSON.stringify({ Title: 'ISPARTA kulesi API' }), AfterJson: JSON.stringify({ Title: 'Radar testleri' }) });
  const stack = await createActualStack(seed({ auditLog: [event(1), renamed, event(3, { EntityId: OTHER, ProjectId: PRIVATE, ActorSicil: outsider })] }), { sicil: manager, corporateWbsSource: false });
  try {
    const total = async (taskText) => (await fetchTaskActivities({ ...range, taskText })).value.total;
    assert.equal(await total(''), 2);
    assert.equal(await total('radar'), 2);
    assert.equal(await total('ısparta'), 1);
    assert.equal(await total('api'), 1);
    assert.equal(await total('%'), 0);
  } finally { await stack.dispose(); }
  assert.equal(normalizeActivityQuery({ ...range, taskText: 'a'.repeat(200) }, { isExecutive: false }).taskText.length, 200);
  assert.throws(() => normalizeActivityQuery({ ...range, taskText: 'a'.repeat(201) }, { isExecutive: false }), /200 karakter/);
});

test('yönetici ekip aktörünü görür; çalışanın ilgisiz görevi ve başka aktör kapsamı açmaz', async () => {
  const stack = await createActualStack(seed({ auditLog: [event(1), event(2, { EntityId: OTHER, ProjectId: PRIVATE }), event(3, { ActorSicil: outsider })] }), { sicil: manager, corporateWbsSource: false });
  try {
    const report = await fetchTaskActivities(range);
    assert.equal(report.ok, true); assert.equal(report.value.total, 1);
    assert.equal(report.value.items[0].actorName, 'Ayşe Demir');
    assert.equal(report.value.items[0].taskTitle, 'Radar testleri');
    assert.equal(report.value.items[0].actorId, String(employee));
    assert.deepEqual(report.value.filters.people.map((person) => person.id), [String(employee)]);
    assert.deepEqual(report.value.filters.projects.map((project) => project.id), [PROJECT]);
    for (const manipulated of [{ person: outsider }, { projectId: PRIVATE }, { person: employee, projectId: PRIVATE, scope: 'visible', isAdmin: 'true', sicil: outsider }]) {
      assert.equal((await fetchTaskActivities({ ...range, ...manipulated })).value.total, 0);
    }
    const visible = await fetchTaskActivities({ ...range, scope: 'visible' });
    assert.equal(visible.value.total, 2);
    assert.equal(visible.value.items.some((row) => row.actorId === String(outsider)), true, 'aktör mevcut sorumludan türetilmez');
    const response = await fetch(`/api/mergen-rota/reports/task-activities?${new URLSearchParams(range)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(JSON.stringify(await response.json()), /BeforeJson|AfterJson|ActorSicil|CorrelationId|RowVersion/);
  } finally { await stack.dispose(); }
});

for (const permission of ['SYSTEM_ADMIN', 'FULL', 'READ']) {
  test(`${permission}: mevcut geniş görünürlük kuralları korunur`, async () => {
    const stack = await createActualStack(seed({
      ...(permission === 'SYSTEM_ADMIN' ? { systemAdminSicils: [manager] } : { projectAccess: [{ ProjectId: PRIVATE, Sicil: manager, AccessLevel: permission }] }),
      auditLog: [event(1), event(2, { EntityId: OTHER, ProjectId: PRIVATE })]
    }), { sicil: manager, corporateWbsSource: false });
    try { assert.equal((await fetchTaskActivities(range)).value.total, 2); }
    finally { await stack.dispose(); }
  });
}

test('ilişkili çoklu alan değişiklikleri tek satır, özet ve tamamlanma olarak sayılır', async () => {
  const stack = await createActualStack(seed({ auditLog: [event(1, { CorrelationId: 'save' }), event(2, { CorrelationId: 'save',
    BeforeJson: JSON.stringify({ Status: 'in_progress', Progress: 50 }), AfterJson: JSON.stringify({ Status: 'done', Progress: 100 }) }),
    event(3, { EntityType: 'TASK_SCHEDULE_REQUEST' })] }), { sicil: manager, corporateWbsSource: false });
  try {
    const { value } = await fetchTaskActivities({ ...range, kind: 'completed' });
    assert.equal(value.total, 1); assert.deepEqual(value.summary, { tasks: 1, people: 1, completed: 1 });
    assert.ok(value.items[0].changes.includes('İlerleme: %20 → %100'));
    assert.ok(value.items[0].changes.includes('Tamamlandı'));
    assert.equal((await fetchTaskActivities({ ...range, kind: 'updated' })).value.total, 0);
  } finally { await stack.dispose(); }
});

test('silinen görev son yetkili atama künyesinden görünür; eksik eski kayıt güvenle korunur', async () => {
  const deletion = event(2, { EntityId: DELETED, ActionCode: 'DELETE', BeforeJson: JSON.stringify({ Title: 'Silinen radar testi', assigneeIds: [employee], CreatedBySicil: outsider }), AfterJson: null });
  const hiddenDeletion = event(3, { EntityId: OTHER, ProjectId: PRIVATE, ActionCode: 'DELETE', BeforeJson: JSON.stringify({ Title: 'Gizli silinen', assigneeIds: [outsider] }), AfterJson: null });
  const stack = await createActualStack(seed({ tasks: [], taskAssignees: [], auditLog: [deletion, hiddenDeletion] }), { sicil: manager, corporateWbsSource: false });
  try {
    const { value } = await fetchTaskActivities(range);
    assert.equal(value.total, 1); assert.equal(value.items[0].taskTitle, 'Silinen radar testi');
    assert.equal(value.items[0].taskAvailable, false); assert.deepEqual(value.items[0].changes, ['Görev silindi']);
  } finally { await stack.dispose(); }
});

test('tarih, kişi, proje, hareket türü ve tam kurumsal yol sunucuda süzülür; sayfa büyüklüğü sınırlıdır', async () => {
  const events = Array.from({ length: 61 }, (_, index) => event(index + 1));
  events.push(event(62, { OccurredAt: '2026-09-07T20:59:59Z' }), event(63, { OccurredAt: '2026-09-08T21:00:00Z' }),
    event(64, { OccurredAt: '2026-09-07T21:00:00Z' }));
  const stack = await createActualStack(seed({ auditLog: events }), { sicil: manager, corporateWbsSource: false });
  try {
    const { value } = await fetchTaskActivities({ ...range, person: employee, projectId: PROJECT, kind: 'updated', directorate: 'D', department: 'D\u001fM', unit: 'D\u001fM\u001fB' });
    assert.equal(value.total, 62); assert.equal(value.items.length, 25); assert.equal(value.items[0].id, '61');
    const last = (await fetchTaskActivities({ ...range, page: 999 })).value;
    assert.equal(last.page, 2); assert.equal(last.items.length, 12); assert.equal(last.items.at(-1).id, '64');
    assert.equal((await fetchTaskActivities({ ...range, department: 'D2\u001fM' })).value.total, 0);
    assert.equal((await fetchTaskActivities({ ...range, period: 'custom', from: '2026-09-09', to: '2026-09-09' })).value.total, 1);
    assert.equal((await fetchTaskActivities({ ...range, pageSize: 51 })).ok, false);
  } finally { await stack.dispose(); }
});

test('sorgu güvenlik sınırı ve dizin sözleşmesi; ham geçmiş genel anlık görüntüye eklenmez', () => {
  assert.match(TASK_ACTIVITY_SQL, /a\.OccurredAt >= @startUtc AND a\.OccurredAt < @endUtc/);
  assert.match(TASK_ACTIVITY_SQL, /es\.EmployeeSicil = a\.ActorSicil/);
  assert.match(TASK_ACTIVITY_SQL, /t\.ProjectId = a\.ProjectId AND EXISTS/);
  assert.match(TASK_ACTIVITY_SQL, /@partialTasks/);
  // Denetim kaydı kimliği büyük ya da küçük harfle yazılmış olabilir; ikili harmanlamada da eşleşir ve dizin kullanılabilir kalır.
  assert.match(TASK_ACTIVITY_SQL, /@taskIdText IS NULL OR a\.EntityId IN \(@taskIdText, UPPER\(@taskIdText\)\)/);
  assert.doesNotMatch(TASK_ACTIVITY_SQL, /TRY_CONVERT\(uniqueidentifier, a\.EntityId\) = @taskId/);
  assert.doesNotMatch(TASK_ACTIVITY_SQL, /EntityId = @taskIdText/);
  assert.match(TASK_ACTIVITY_SQL, /GROUP BY ActionGroup, EntityId, ActorSicil, ProjectId/);
  assert.match(TASK_ACTIVITY_SQL, /OFFSET \(@safePage \* @pageSize\) ROWS FETCH NEXT @pageSize/);
  assert.doesNotMatch(TASK_ACTIVITY_SQL, /CAST\(.*OccurredAt AS date\)|GETUTCDATE|NOLOCK/);
  assert.match(readFileSync(new URL('../database/MR_Upgrade_0009_Task_Activity_Report.sql', import.meta.url), 'utf8'), /EntityType, OccurredAt DESC, AuditId DESC/);
  assert.doesNotMatch(readFileSync(new URL('../src/server/repository/projectedSqlAppRepository.js', import.meta.url), 'utf8'), /MR_AuditLog|queryTaskActivities/);
});

test('kaydedilen görev denetimi kalıcı değerleri ve atamaları taşır; dar yazma sahte fark üretmez', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-07-25T09:00:00.000Z') });
  const stack = await createActualStack(seed({ auditLog: [] }), { sicil: employee, corporateWbsSource: false });
  try {
    const saved = await stack.persistence.updateTask(TASK, { description: 'Yeni not', progress: 70 });
    assert.equal(saved.ok, true);
    assert.equal((await stack.persistence.flush()).ok, true);
    const audit = stack.db.auditLog.find((row) => row.EntityType === 'TASK');
    assert.ok(audit);
    const before = JSON.parse(audit.BeforeJson), after = JSON.parse(audit.AfterJson);
    assert.deepEqual(before.assigneeIds, [employee]); assert.deepEqual(after.assigneeIds, [employee]);
    assert.equal(after.Title, stack.db.tasks[0].Title);
    assert.equal(after.Progress, stack.db.tasks[0].Progress);
    assert.equal(after.PlannedStart, stack.db.tasks[0].PlannedStart);
    assert.equal(audit.ActorSicil, employee);
    const changes = taskActivityChanges([audit]).changes;
    assert.deepEqual(changes.slice(0, 2), ['Notlar: — → Yeni not', 'İlerleme: — → %70']);
    const expectedActualStart = '2026-07-25';
    assert.equal(after.ActualStart, expectedActualStart);
    const expectedActualStartLabel = new Intl.DateTimeFormat('tr-TR', {
      day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(expectedActualStart));
    assert.equal(changes[2], `Gerçekleşen başlangıç: — → ${expectedActualStartLabel}`);
    assert.equal(changes.length, 3);
  } finally { await stack.dispose(); }
});

for (const permission of ['PARTIAL', 'FULL', 'READ']) {
  test(`geçmiş atama kimlikleri kanonik personel kapsamını kullanır (${permission})`, async () => {
    const history = event(1, { BeforeJson: JSON.stringify({ assigneeIds: [employee, outsider, 950099] }), AfterJson: JSON.stringify({ assigneeIds: [employee] }) });
    const stack = await createActualStack(seed({ auditLog: [history], ...(permission !== 'PARTIAL' ? { projectAccess: [{ ProjectId: PROJECT, Sicil: manager, AccessLevel: permission }] } : {}) }), { sicil: manager, corporateWbsSource: false });
    try {
      const { value } = await fetchTaskActivities(range);
      const serialized = JSON.stringify(value.items);
      if (permission === 'PARTIAL') { assert.equal(value.items.length, 1); assert.doesNotMatch(serialized, /Kapsam dışı|950003|950099/); assert.deepEqual(value.items[0].changes, ['Gizli sorumlu bilgisi değişti.']); }
      else { assert.match(serialized, /Kapsam dışı/); assert.match(serialized, /Çalışan 950099/, 'authorized unresolved identities retain their fallback'); }
    } finally { await stack.dispose(); }
  });
}

for (const scenario of ['inactive-admin', 'deleted-creator', 'direct-assignee', 'deleted-assignee']) {
  test(`geçmiş görünüm adı politikası kararlı kimlik vermeden ${scenario} değerini korur`, async () => {
    const history = event(1, { BeforeJson: JSON.stringify({ assigneeIds: [employee, outsider, 950099] }), AfterJson: JSON.stringify({ assigneeIds: [employee] }) });
    const data = seed({ executiveScope: [], auditLog: [history] });
    let sicil = employee;
    if (scenario === 'inactive-admin') { sicil = manager; data.systemAdminSicils = [manager]; data.projects[0].IsActive = 0; }
    if (scenario === 'deleted-creator' || scenario === 'deleted-assignee') {
      data.tasks = []; data.taskAssignees = [];
      data.auditLog.push(event(2, { ActionCode: 'DELETE', BeforeJson: JSON.stringify({ CreatedBySicil: scenario === 'deleted-creator' ? employee : outsider, assigneeIds: [employee, outsider] }), AfterJson: null }));
    }
    const stack = await createActualStack(data, { sicil, corporateWbsSource: false });
    try {
      const { value } = await fetchTaskActivities({ ...range, scope: 'visible' });
      assert.ok(value.items.length > 0);
      const changes = value.items.flatMap((item) => item.changes).join('\n');
      assert.match(changes, /Sorumlu çıkarıldı: Kapsam dışı/);
      if (scenario !== 'inactive-admin') {
        assert.doesNotMatch(changes, /950099/);
        assert.equal(value.items.flatMap((item) => item.changes).filter((line) => line === 'Gizli sorumlu bilgisi değişti.').length, 1);
      }
      if (scenario === 'direct-assignee') {
        const { getSqlPool } = await import('../src/server/db/pool.js');
        const pool = await getSqlPool();
        const request = pool.request(); request.input('taskId', TASK); request.input('sicil', employee);
        const { taskIdentityVisibleSql } = await import('../src/server/authorization/taskIdentityVisibility.js');
        const statement = `SELECT ta.Sicil FROM dbo.MR_TaskAssignees ta JOIN dbo.MR_Tasks t ON t.TaskId = ta.TaskId JOIN dbo.MR_Projects p ON p.ProjectId = t.ProjectId AND p.IsActive = 1 WHERE ta.TaskId = @taskId AND (${taskIdentityVisibleSql('ta.Sicil')});`;
        const ids = await request.query(statement);
        const generated = stack.db.statements.at(-1).sql;
        assert.equal(generated, statement);
        assert.match(generated, /OR ta\.Sicil = @sicil/);
        assert.match(generated, /es\.ManagerSicil = @sicil AND es\.EmployeeSicil = ta\.Sicil/);
        assert.doesNotMatch(generated, /own\.TaskId|OPENJSON|deleted\.BeforeJson/, 'display-only allowances never enter the stable-ID/write predicate');
        assert.deepEqual(ids.recordset.map((row) => row.Sicil), [employee]);
      }
      if (scenario.startsWith('deleted-')) {
        const lookup = stack.db.statements.findLast(({ sql }) => sql.includes('OUTER APPLY (SELECT TOP (1) d.BeforeJson')).sql;
        assert.match(lookup, /d\.EntityId IN \(LOWER\(CONVERT\(nvarchar\(36\), candidate\.TaskId\)\), UPPER\(CONVERT\(nvarchar\(36\), candidate\.TaskId\)\)\)/);
        assert.doesNotMatch(lookup, /TRY_CONVERT\(uniqueidentifier, d\.EntityId\)/, 'the indexed history key is not transformed');
      }
      if (scenario === 'deleted-assignee') {
        stack.db.auditLog.at(-1).BeforeJson = JSON.stringify({ CreatedBySicil: outsider, assigneeIds: [outsider] });
        assert.equal((await fetchTaskActivities({ ...range, scope: 'visible' })).value.items.length, 0, 'historical name permission cannot grant report-row visibility');
      }
    } finally { await stack.dispose(); }
  });
}

test("gizli geçmiş kimliği yetkili kanıt kişi sınırını tüketmez", async () => {
  const hidden = Array.from({ length: 2001 }, (_, index) => 960000 + index);
  const stack = await createActualStack(seed({ auditLog: [event(1, {
    BeforeJson: JSON.stringify({ assigneeIds: [employee, ...hidden] }), AfterJson: JSON.stringify({ assigneeIds: [employee] })
  })] }), { sicil: manager, corporateWbsSource: false });
  try {
    const { getSqlPool } = await import('../src/server/db/pool.js');
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const { readTaskActivityReport } = await import('../src/server/reports/taskActivityReport.js');
    const pool = await getSqlPool(), actor = await loadAuthorizationContext(pool);
    const report = await readTaskActivityReport(pool, actor, range, undefined, { maxEvidencePeople: 1 });
    assert.equal(report.items.length, 1); assert.deepEqual(report.items[0].changes, ['Gizli sorumlu bilgisi değişti.']);
    stack.db.projectAccess.push({ ProjectId: PROJECT, Sicil: manager, AccessLevel: 'FULL', IsActive: 1 });
    await assert.rejects(readTaskActivityReport(pool, actor, range, undefined, { maxEvidencePeople: 1 }), { number: 51001 });
  } finally { await stack.dispose(); }
});

test('iptal edilen hareket okuması sunucu hatası üretmez, geçersiz sorgu hata döndürür', async (t) => {
  const stack = await createActualStack(seed(), { sicil: manager, corporateWbsSource: false });
  try {
    const { GET } = await import('../src/app/api/mergen-rota/reports/task-activities/route.js');
    const url = 'http://localhost/api/mergen-rota/reports/task-activities';
    const errors = t.mock.method(console, 'error', () => {});
    const response = await GET(new Request(url, { signal: AbortSignal.abort() }));
    assert.equal(errors.mock.callCount(), 0);
    assert.equal(response.status, 499);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
    assert.equal((await GET(new Request(url + '?page=-2'))).status, 400);
    assert.equal(errors.mock.callCount(), 1);
  } finally { await stack.dispose(); }
});

test('süren ODBC sorgusunda yalnız doğrulanmış sürücü iptali istemci iptaline çevrilir', async () => {
  const actor = { sicil: manager, isExecutive: true, effective: { fullProjectIds: [], partialTaskIds: [], access: new Map() } };
  const run = async (abort, state, message, expected) => {
    const controller = new AbortController();
    const error = Object.assign(new Error(message), { code: 'EREQUEST', state });
    const request = { input() {}, query() { if (abort) controller.abort(); throw error; } };
    await assert.rejects(readTaskActivityReport({ request: () => request }, actor, range, undefined,
      { signal: controller.signal }), (failure) => failure === (expected ? controller.signal.reason : error));
  };
  await run(true, 'U00000', '[Microsoft] Operation canceled', true);
  await run(false, 'U00000', '[Microsoft] Operation canceled', false);
  await run(true, '42000', 'Yetki reddedildi', false);
  await run(true, 'U00000', 'Bağlantı hatası', false);
});

test('virgül içeren görünen ad iki ayrı sorumlu ile karışmaz', () => {
  const people = new Map([['1', 'Ayşe, Ali'], ['2', 'Ayşe'], ['3', 'Ali']]);
  const names = (assigneeIds) => taskActivityChanges([event(1, { BeforeJson: null, ActionCode: 'CREATE',
    AfterJson: JSON.stringify({ assigneeIds }) })], people, { includeFieldParts: true, restrictAssignees: true }).parts;
  assert.notDeepEqual(names([1]), names([2, 3]));
  assert.deepEqual(names([1, 4]), names([1]));
});
