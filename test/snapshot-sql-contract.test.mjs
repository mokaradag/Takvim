import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sql from 'mssql';
import { createActualStack, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';

const ACTOR = 810001;
const EMPLOYEE = 810002;
const OUTSIDER = 810003;
const OWNER = 810004;
const MISSING = 810005;
const OTHER_MANAGER = 810006;
const id = (number) => `b0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const sortedIds = (rows) => rows.map((row) => row.id).sort();

function seed(mode) {
  return {
    calendars: [{ CalendarId: DEFAULT_CALENDAR_ID, Name: 'Takvim', IsDefault: 1, IsActive: 1 }],
    people: [ACTOR, EMPLOYEE, OUTSIDER, OWNER, OTHER_MANAGER].map((Sicil) => ({
      Sicil, DisplayName: [EMPLOYEE, OUTSIDER].includes(Sicil) ? 'Aynı Ad Soyad' : `Kişi ${Sicil}`
    })),
    systemAdminSicils: mode === 'admin' ? [ACTOR] : [],
    projects: [
      { ProjectId: id(1), ProjectName: 'Etkin', SourceType: mode === 'corporate' ? 'CORPORATE' : 'MANUAL',
        ProjectCode: 'P1', LeadSicil: mode === 'lead' ? ACTOR : OWNER, CalendarId: DEFAULT_CALENDAR_ID },
      { ProjectId: id(2), ProjectName: 'Atanabilir', SourceType: 'CORPORATE', ProjectCode: 'P2', CalendarId: DEFAULT_CALENDAR_ID },
      { ProjectId: id(3), ProjectName: 'Kapalı', IsActive: 0, LeadSicil: ACTOR }
    ],
    corporateProjectAccess: mode === 'corporate' ? [{ ProjectCode: 'P1', Sicil: ACTOR }] : [],
    projectAccess: ['full', 'read'].includes(mode)
      ? [{ ProjectId: id(1), Sicil: ACTOR, AccessLevel: mode.toUpperCase() }] : [],
    executiveScope: [
      { ManagerSicil: OTHER_MANAGER, EmployeeSicil: OUTSIDER },
      ...(['executive', 'assignment-only'].includes(mode) ? [
        { ManagerSicil: ACTOR, EmployeeSicil: EMPLOYEE, ScopeType: 'UNIT' },
        { ManagerSicil: ACTOR, EmployeeSicil: EMPLOYEE, ScopeType: 'DEPARTMENT' }
      ] : [])
    ],
    wbs: [
      { WbsId: id(21), ProjectId: id(1), Code: '1', Name: 'Kök' },
      { WbsId: id(22), ProjectId: id(1), ParentWbsId: id(21), Code: '1.1', Name: 'Görev düğümü' },
      { WbsId: id(23), ProjectId: id(1), ParentWbsId: id(21), Code: '1.2', Name: 'Diğer düğüm' },
      { WbsId: id(24), ProjectId: id(2), Code: '1', Name: 'Atama kökü' },
      { WbsId: id(25), ProjectId: id(3), Code: '1', Name: 'Kapalı kök' }
    ],
    tasks: [11, 12, 13, 14, 15, 16].map((number) => ({
      TaskId: id(number), ProjectId: id(number === 16 ? 3 : 1), WbsId: id(number === 16 ? 25 : 22),
      Title: `Görev ${number}`, CreatedBySicil: mode === 'creator' && number === 13 ? ACTOR : OWNER
    })),
    taskAssignees: [
      { TaskId: id(11), Sicil: mode === 'own' ? ACTOR : OWNER },
      { TaskId: id(11), Sicil: OUTSIDER },
      { TaskId: id(11), Sicil: MISSING },
      { TaskId: id(12), Sicil: mode === 'assignment-only' ? OWNER : EMPLOYEE },
      { TaskId: id(12), Sicil: OUTSIDER },
      { TaskId: id(13), Sicil: OUTSIDER },
      { TaskId: id(14), Sicil: OUTSIDER },
      { TaskId: id(16), Sicil: ACTOR }
    ],
    taskDependencies: [{ ProjectId: id(1), TaskId: id(12), PredecessorTaskId: id(14) }],
    baselines: [{ BaselineId: id(31), ProjectId: id(1), Name: 'Plan', CreatedAt: '2026-09-01', IsPrimary: 1 }],
    taskBaselineSnapshots: [{ BaselineId: id(31), TaskId: id(12) }]
  };
}

async function payload() {
  const { GET } = await import('../src/app/api/mergen-rota/snapshot/route.js');
  const response = await GET(new Request('http://localhost/api/mergen-rota/snapshot', {
    headers: { 'x-mergen-rota-refresh-mode': 'automatic' }
  }));
  assert.equal(response.status, 200);
  return response.json();
}

for (const mode of ['admin', 'lead', 'corporate', 'full', 'read', 'creator', 'own', 'executive', 'assignment-only', 'none']) {
  test(`birleşik snapshot SQL: ${mode} yetki ve API yükü korunur`, async () => {
    const stack = await createActualStack(seed(mode), { sicil: ACTOR, corporateWbsSource: false });
    try {
      stack.db.statements.length = 0;
      stack.db.transactions.length = 0;
      const body = await payload();
      const full = ['admin', 'lead', 'corporate', 'full'].includes(mode);
      const broad = full || mode === 'read';
      const expectedTasks = broad ? [11, 12, 13, 14, 15]
        : ({ creator: [13], own: [11], executive: [12] }[mode] || []);
      assert.deepEqual(sortedIds(body.tasks), expectedTasks.map(id));
      assert.deepEqual(sortedIds(body.projects), (mode === 'admin' ? [1, 2] : expectedTasks.length ? [1] : []).map(id));
      if (body.projects.length) assert.equal(body.projects[0].accessLevel, full ? 'FULL' : 'PARTIAL');
      assert.deepEqual(sortedIds(body.wbs), (mode === 'admin' ? [21, 22, 23, 24]
        : broad || ['creator', 'own'].includes(mode) ? [21, 22, 23]
          : mode === 'executive' ? [21, 22] : []).map(id));
      assert.equal(body.tasks.reduce((count, task) => count + task.deps.length, 0), full ? 1 : 0);
      assert.equal(body.baselines.length, full ? 1 : 0);
      assert.equal(body.taskBaselineSnapshots.length, full ? 1 : 0);
      assert.equal(body.session.currentUser.employeeNo, String(ACTOR));
      assert.equal(body.session.isSystemAdmin, mode === 'admin');
      assert.deepEqual(body.assignmentScopeSicils, ['executive', 'assignment-only'].includes(mode) ? [String(EMPLOYEE)] : []);
      assert.deepEqual(body.managementLevels, ['executive', 'assignment-only'].includes(mode) ? ['department', 'unit'] : []);
      assert.deepEqual(sortedIds(body.assignableProjects), mode === 'admin' || ['executive', 'assignment-only'].includes(mode) ? [id(2)] : []);
      for (const task of body.tasks) {
        const stored = stack.db.tasks.find((row) => row.TaskId.toLowerCase() === task.id);
        assert.equal(task.version, stored.RowVersion.toString('base64'));
        assert.equal(task.assigneeIds.includes('null'), false);
      }
      if (mode === 'own') {
        const task = body.tasks[0];
        assert.deepEqual(task.assigneeIds, [String(ACTOR)]);
        assert.deepEqual(task.assigneeDisplayNames, [`Kişi ${ACTOR}`, 'Aynı Ad Soyad']);
        assert.deepEqual(task.assigneeAvatarIdentities, [
          { name: `Kişi ${ACTOR}`, employeeNo: String(ACTOR) },
          { name: 'Aynı Ad Soyad', employeeNo: String(OUTSIDER) }
        ]);
        assert.equal(body.people.some((person) => person.id === String(OUTSIDER)), false);
        assert.equal(JSON.stringify(body).includes(String(MISSING)), false);
        assert.equal(task.assigneeCount, 3);
      }
      if (mode === 'executive') {
        assert.deepEqual(body.tasks[0].assigneeIds, [String(EMPLOYEE)]);
        assert.equal(JSON.stringify(body).includes(String(OUTSIDER)), false);
        assert.equal(body.tasks[0].createdBySicil, null);
        assert.equal(body.tasks[0].createdByName, null);
      }
      if (broad) {
        const task = body.tasks.find((row) => row.id === id(12));
        assert.deepEqual(task.assigneeIds, [String(EMPLOYEE), String(OUTSIDER)]);
        assert.deepEqual(task.assigneeDisplayNames, ['Aynı Ad Soyad', 'Aynı Ad Soyad']);
        assert.deepEqual(task.assigneeAvatarIdentities.map((person) => person.employeeNo), [String(EMPLOYEE), String(OUTSIDER)]);
      }
      const batches = stack.db.statements.filter((entry) => entry.sql.includes('CREATE TABLE #VisibleProjects'));
      assert.equal(batches.length, 1);
      assert.equal(stack.db.statements.some((entry) => entry.sql.includes('STRING_SPLIT(@taskIds')), false);
      // Pahalı kurumsal görünümler toplu işte BİR KEZ okunur.
      assert.equal((batches[0].sql.match(/FROM dbo\.MR_V_ExecutiveScope\b/g) || []).length, 1);
      assert.equal((batches[0].sql.match(/dbo\.MR_V_CorporateProjectAccess\b/g) || []).length, 1);
      assert.equal((batches[0].sql.match(/dbo\.MR_V_PeopleDirectory\b/g) || []).length, 1);
      assert.match(batches[0].sql, /SELECT EmployeeSicil,[^;]+?FROM dbo\.MR_V_ExecutiveScope\s+WHERE ManagerSicil = @sicil\s+GROUP BY EmployeeSicil;/);
      assert.match(batches[0].sql, /JOIN #VisibleTasks visible ON visible\.TaskId = t\.TaskId/);
      assert.match(batches[0].sql, /JOIN #VisibleTasks visible ON visible\.TaskId = ta\.TaskId/);
      // Sorumlu sayımı satır başına değil tek toplamada ve yalnızca GÖRÜNÜR
      // görevler için çözülür.
      assert.equal((batches[0].sql.match(/SELECT COUNT\(\*\) FROM dbo\.MR_TaskAssignees/g) || []).length, 0);
      assert.match(batches[0].sql, /INSERT #TaskAssigneeFacts\(TaskId, AssigneeCount\)\s+SELECT ta\.TaskId, COUNT\(\*\)\s+FROM dbo\.MR_TaskAssignees ta\s+JOIN #VisibleTasks visible ON visible\.TaskId = ta\.TaskId/);
      assert.equal(stack.db.transactions.filter((entry) => entry.isolationLevel === sql.ISOLATION_LEVEL.SERIALIZABLE).length, 1);
    } finally { await stack.dispose(); }
  });
}

test('yönetilen kademeler kapsam görünümünden gelir; çalışan bir kez sayılır, kişinin kendisi ekibi değildir', async () => {
  const kademeler = async (rows) => {
    const stack = await createActualStack({ ...seed('executive'), executiveScope: rows.map(([EmployeeSicil, ScopeType]) => ({ ManagerSicil: ACTOR, EmployeeSicil, ScopeType })) },
      { sicil: ACTOR, corporateWbsSource: false });
    try {
      const body = await payload();
      return [body.managementLevels, body.assignmentScopeSicils];
    } finally { await stack.dispose(); }
  };
  assert.deepEqual(await kademeler([[EMPLOYEE, 'UNIT'], [EMPLOYEE, 'DEPARTMENT'], [EMPLOYEE, 'DIRECTORATE']]), [['directorate', 'department', 'unit'], [String(EMPLOYEE)]]);
  assert.deepEqual(await kademeler([[EMPLOYEE, 'DEPARTMENT']]), [['department'], [String(EMPLOYEE)]]);
  assert.deepEqual(await kademeler([[ACTOR, 'DIRECTORATE'], [EMPLOYEE, 'UNIT']]), [['unit'], [ACTOR, EMPLOYEE].sort((a, b) => a - b).map(String)]);
});

test('her yönetim kademesi İK kaydının kendi yönetici sütunundan gelir', () => {
  const kurulum = fs.readFileSync(new URL('../database/MR_Create_Durable_Persistence.sql', import.meta.url), 'utf8');
  const bas = kurulum.indexOf('CREATE VIEW dbo.MR_V_ExecutiveScope');
  const gorunum = kurulum.slice(bas, kurulum.indexOf(';\');', bas));
  const kademeler = gorunum.split('UNION').map((dal) => [
    /SELECT DISTINCT (\w+)/.exec(dal)[1], /CAST\(''(\w+)''/.exec(dal)[1], /WHERE (\w+) IS NOT NULL/.exec(dal)[1]
  ]);
  assert.deepEqual(kademeler, [
    ['direktorluk_yonetici_sicil', 'DIRECTORATE', 'direktorluk_yonetici_sicil'],
    ['mudurluk_yonetici_sicil', 'DEPARTMENT', 'mudurluk_yonetici_sicil'],
    ['birim_yonetici_sicil', 'UNIT', 'birim_yonetici_sicil']
  ]);
});

test('gerçek anlık görüntü isteği SQL ve izdüşüm alt fazlarını ayrı ayrı bildirir', async () => {
  const { resetTelemetryRegistryForTests, snapshotOperations } =
    await import('../src/server/observability/telemetryRegistry.js');
  const stack = await createActualStack(seed('read'), { sicil: ACTOR, corporateWbsSource: false });
  try {
    resetTelemetryRegistryForTests();
    await payload();
    const names = new Set(snapshotOperations().map((entry) => entry.operation));
    // Var olan üretim ölçümleri KORUNUR; yeni adlar onların altındadır.
    for (const operation of [
      'api.snapshot',
      'phase.snapshot.transaction',
      'phase.snapshot.main-query',
      'phase.snapshot.main-query.sql',
      'phase.snapshot.main-query.projection',
      'phase.snapshot.main-query.sql.scope',
      'phase.snapshot.main-query.sql.task-scope',
      'phase.snapshot.main-query.sql.directory',
      'phase.snapshot.main-query.sql.result-sets',
      'phase.snapshot.authorization',
      'phase.snapshot.response'
    ]) {
      assert.ok(names.has(operation), operation);
    }
    for (const entry of snapshotOperations()) {
      if (entry.operation.startsWith('phase.snapshot.main-query')) assert.equal(entry.errorCount, 0);
    }
  } finally {
    resetTelemetryRegistryForTests();
    await stack.dispose();
  }
});

test('yönetici kapsamı her snapshot içinde yeniden okunur', async () => {
  const stack = await createActualStack(seed('executive'), { sicil: ACTOR, corporateWbsSource: false });
  try {
    assert.equal((await payload()).tasks.length, 1);
    stack.db.executiveScope = [];
    const revoked = await payload();
    assert.deepEqual(revoked.tasks, []);
    assert.deepEqual(revoked.projects, []);
    assert.deepEqual(revoked.assignmentScopeSicils, []);
    assert.deepEqual(revoked.assignableProjects, []);
  } finally { await stack.dispose(); }
});

test('sorumlu SQL işi ana faza taşınır; ölçüm sınırları ve hata anlamı korunur', () => {
  const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
  const main = read('../src/server/repository/sqlAppRepository.js');
  const projected = read('../src/server/repository/projectedSqlAppRepository.js');
  const route = read('../src/app/api/mergen-rota/snapshot/route.js');
  assert.match(main, /observePhase\('phase.snapshot.main-query', \(\) => loadSnapshotFrom\(connection, auth, options\)\)/);
  assert.match(main, /observePhase\('phase.snapshot.authorization'/);
  for (const phase of ['transaction', 'default-calendar', 'schedule-inbox', 'session', 'catalog']) {
    assert.ok(projected.includes(`phase.snapshot.${phase}`));
  }
  assert.match(route, /phase.snapshot.response/);
  assert.match(route, /withRouteObservability\('api.snapshot'/);
  assert.doesNotMatch(projected, /phase.snapshot.assignees|STRING_SPLIT|taskIds/);

  // Yeni alt ölçümler var olan ana ölçümün İÇİNDE kalır: SQL beklemesi ile
  // JavaScript izdüşümü ayrı görülebilir, `phase.snapshot.main-query` adı ve
  // kapsamı değişmez.
  assert.match(main, /observePhase\('phase.snapshot.main-query.sql', \(\) => req.query\(/);
  assert.match(main, /'phase.snapshot.main-query.projection',\s+async \(\) => projectSnapshotRecordsets\(/);
  const loadBody = main.split('async function loadSnapshotFrom(')[1].split('function projectSnapshotRecordsets(')[0];
  assert.ok(
    loadBody.indexOf("observePhase('phase.snapshot.main-query.sql'")
      < loadBody.indexOf("'phase.snapshot.main-query.projection'"),
    'SQL ölçümü izdüşüm ölçümünden önce kapanmalıdır'
  );
});

test('tam projedeki tekil haklar yalnız kayıt ve anlık görüntüde elenir, kanıt kapsamı eksilmez', async () => {
  const data = seed('lead');
  data.tasks[2].CreatedBySicil = ACTOR;
  data.tasks.push({ ...data.tasks[0], TaskId: id(17), ProjectId: id(2), WbsId: id(24), CreatedBySicil: ACTOR });
  data.taskAssignees.push({ TaskId: id(11), Sicil: ACTOR });
  const stack = await createActualStack(data, { sicil: ACTOR, corporateWbsSource: false });
  try {
    const { loadAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const full = await loadAuthorizationContext();
    const { loadTransactionAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
    const { withSqlTransaction } = await import('../src/server/db/pool.js');
    const { createSqlAppRepository } = await import('../src/server/repository/sqlAppRepository.js');
    const { auth } = await createSqlAppRepository().readSnapshotWithAuthorization();
    const write = await withSqlTransaction((transaction) => loadTransactionAuthorizationContext(transaction));
    assert.deepEqual([...full.effective.partialTaskIds].sort(), [11, 13, 17].map(id));
    for (const compact of [auth, write]) {
      assert.deepEqual(compact.effective.access, full.effective.access);
      assert.deepEqual([...compact.effective.partialTaskIds], [id(17)]);
      assert.equal(compact.effective.access.get(id(2)).accessLevel, 'PARTIAL');
    }
    const evidence = await loadAuthorizationContext(null, { includeScopeIdentities: true, omitFullProjectTasks: true });
    assert.deepEqual(evidence.effective.partialTaskIds, full.effective.partialTaskIds);
    assert.ok(evidence.scopeTaskRights.some((row) => row.taskId === id(11)));
    assert.ok(!evidence.scopeTaskRights.some((row) => row.taskId === id(16)));
    const bounded = await loadAuthorizationContext(null, { maxScopeRows: 3, omitFullProjectTasks: true });
    assert.deepEqual(bounded.effective.partialTaskIds, full.effective.partialTaskIds);
    await assert.rejects(loadAuthorizationContext(null, { maxScopeRows: 2, omitFullProjectTasks: true }),
      { code: 'AI_SCOPE_LIMIT_EXCEEDED' });
  } finally { await stack.dispose(); }
});

test('anlık görüntü kilitlenince yetkiyi yeniden okur ve yalnız bir kez tekrarlar', async () => {
  const stack = await createActualStack(seed('lead'), { sicil: ACTOR, corporateWbsSource: false });
  try {
    const { createProjectedSqlAppRepository } = await import('../src/server/repository/projectedSqlAppRepository.js');
    const repository = createProjectedSqlAppRepository();
    const load = () => repository.loadSnapshot({ catalogSync: 'skip' });
    let failures = 1;
    let attempts = 0;
    let number = 1205;
    stack.db.queryBarrier = {
      match(statement) {
        if (!statement.includes('CREATE TABLE #VisibleProjects')) return false;
        attempts += 1;
        if (failures-- > 0) throw Object.assign(new Error('Okuma kesildi'), { number });
        return false;
      }
    };
    stack.db.statements.length = 0;
    assert.deepEqual(sortedIds((await load()).tasks), [11, 12, 13, 14, 15].map(id));
    assert.equal(attempts, 2);
    assert.equal(stack.db.statements.filter(({ sql }) => sql.includes('FROM dbo.MR_V_PeopleDirectory WHERE Sicil = @sicil')).length, 2);
    failures = 2;
    await assert.rejects(load(), { code: 'DATABASE_UNAVAILABLE' });
    assert.equal(attempts, 4);
    number = 2627;
    failures = 1;
    await assert.rejects(load(), { number: 2627 });
    assert.equal(attempts, 5);
  } finally { await stack.dispose(); }
});

for (const level of ['FULL', 'READ', 'FULL ', 'full']) {
  test(`izin değeri «${level}» için atama, oluşturma ve yönetici kapsamı iki okuma yolunda eşdeğerdir`, async () => {
    const data = seed('executive');
    data.projectAccess = [{ ProjectId: id(1), Sicil: ACTOR, AccessLevel: level, GrantSource: 'MANUAL_GRANT' }];
    data.tasks[2].CreatedBySicil = ACTOR;
    data.taskAssignees.push({ TaskId: id(11), Sicil: ACTOR });
    const stack = await createActualStack(data, { sicil: ACTOR, corporateWbsSource: false });
    try {
      const { loadAuthorizationContext, loadTransactionAuthorizationContext } = await import('../src/server/authorization/loadAuthorizationContext.js');
      const { withSqlTransaction } = await import('../src/server/db/pool.js');
      const full = await loadAuthorizationContext(null, { includeScopeIdentities: true });
      const compact = await withSqlTransaction((transaction) => loadTransactionAuthorizationContext(transaction));
      assert.deepEqual(compact.effective.access, full.effective.access);
      assert.deepEqual(full.scopeTaskRights.map((row) => row.reason).sort(), ['ASSIGNEE', 'EXECUTIVE_SCOPE', 'TASK_CREATOR']);
      const expected = level === 'FULL' ? [] : [11, 12, 13].map(id);
      assert.deepEqual([...compact.effective.partialTaskIds].sort(), expected);
      const body = await payload();
      assert.equal(body.projects[0].accessLevel, level === 'FULL' ? 'FULL' : 'PARTIAL');
      assert.deepEqual(sortedIds(body.tasks), (['FULL', 'READ'].includes(level) ? [11, 12, 13, 14, 15] : [11, 12, 13]).map(id));
      if (level === 'FULL ' || level === 'full') {
        const own = stack.state.tasks.find((task) => task.id === id(11));
        assert.deepEqual(own.assigneeIds, [String(ACTOR)]);
        const saved = await stack.repository.commitChanges({ taskUpserts: [{ ...own, description: 'Not', dependencyMutation: false }] });
        assert.equal(saved.taskUpserts[0].description, 'Not');
        assert.deepEqual(saved.taskUpserts[0].assigneeIds, own.assigneeIds);
      }
      const batch = stack.db.statements.find(({ sql }) => sql.includes('DECLARE @ProjectGrants')).sql;
      assert.equal(batch.match(/DATALENGTH\(g.AccessLevel\) = 4 AND g.AccessLevel COLLATE Latin1_General_100_BIN2 = 'FULL'/g)?.length, 2);
    } finally { await stack.dispose(); }
  });
}

test('istek geri alma, bekleme veya işlem sonu sırasında iptal edilirse yeni okuma ve katalog işi başlamaz', async () => {
  const { loadSnapshotForRequest } = await import('../src/app/api/mergen-rota/snapshot/route.js');
  const { createProjectedSqlAppRepository } = await import('../src/server/repository/projectedSqlAppRepository.js');
  for (const phase of ['rollback', 'wait', 'commit']) {
    const stack = await createActualStack(seed('lead'), { sicil: ACTOR, corporateWbsSource: false });
    try {
      const controller = new AbortController();
      const request = new Request('http://localhost/snapshot', {
        signal: controller.signal, headers: { 'x-mergen-rota-refresh-mode': 'automatic' }
      });
      stack.db.transactions.length = 0;
      stack.db.statements.length = 0;
      if (phase === 'commit') stack.db.commitHook = () => controller.abort();
      else {
        stack.db.queryBarrier = { match(statement) {
          if (statement.includes('CREATE TABLE #VisibleProjects')) throw Object.assign(new Error('Kilitlenme'), { number: 1205 });
          return false;
        } };
        stack.db.rollbackHook = () => {
          if (phase === 'wait') setImmediate(() => controller.abort());
          else controller.abort();
        };
      }
      await assert.rejects(loadSnapshotForRequest(request, createProjectedSqlAppRepository()), { name: 'AbortError' });
      assert.equal(stack.db.transactions.length, 1);
      assert.ok(stack.db.transactions[0][phase === 'commit' ? 'commitStatementIndex' : 'rollbackStatementIndex'] > 0);
      assert.equal(stack.db.statements.filter(({ sql }) => sql.includes('FROM dbo.MR_V_PeopleDirectory WHERE Sicil = @sicil')).length, 1);
    } finally { await stack.dispose(); }
  }
});

test('aynı adlı takvimlerde iş günü ve ilk tatil sırası korunur, etkin varsayılan her zaman öne geçer', async () => {
  const { prepareProjectCreation } = await import('../src/state/projectCreation.js');
  const holiday = (date) => ({ date, name: 'Tatil', short: 'T' });
  const data = seed('lead');
  data.calendars = [
    { CalendarId: id(43), IsDefault: 1, Name: 'A', WorkingDays: [2, 4], Holidays: [holiday('2027-01-01'), holiday('2027-01-02')] },
    { CalendarId: id(42), Name: 'A', WorkingDays: [1, 3], Holidays: [holiday('2027-02-01')] },
    { CalendarId: DEFAULT_CALENDAR_ID, Name: 'A', WorkingDays: [1, 5] },
    { CalendarId: id(45), Name: 'B', WorkingDays: [], Holidays: [holiday('2027-03-01')] },
    { CalendarId: id(44), Name: 'B', WorkingDays: [] },
    { CalendarId: id(46), Name: 'C', WorkingDays: [0] },
    { CalendarId: id(47), Name: '0', WorkingDays: [], IsDefault: 1, IsActive: 0 }
  ];
  const stack = await createActualStack(data, { sicil: ACTOR, corporateWbsSource: false });
  try {
    stack.db.calendars[0].IsDefault = 0;
    stack.db.statements.length = 0;
    let rows;
    stack.db.onSnapshotCalendars = (records) => { rows = records; };
    const selected = (body) => prepareProjectCreation({ name: 'Yeni', color: 'blue', leadId: String(ACTOR) }, body).project.calendarId;
    const body = await payload();
    assert.equal(selected(body), DEFAULT_CALENDAR_ID.toLowerCase());
    assert.deepEqual(body.calendars.map((calendar) => calendar.workingDays), [[1, 5], [1, 3], [2, 4], [], [], [0]]);
    assert.deepEqual(body.calendars.map((calendar) => calendar.holidays.length), [0, 1, 2, 0, 1, 0]);
    const batch = stack.db.statements.find(({ sql }) => sql.includes('CREATE TABLE #VisibleProjects'));
    assert.equal(rows.length, 12);
    assert.ok(rows.every((row) => row.Weekday == null || row.HolidayDate == null));
    assert.match(batch.sql, /ORDER BY c.Name, MIN\(dates.Weekday\) OVER [^;]+MIN\(dates.HolidayDate\) OVER [^;]+c.CalendarId,/);
    stack.db.calendars[0].IsDefault = 1;
    assert.equal(selected(await payload()), id(43));
  } finally { await stack.dispose(); }
});

test('iptal etkin sorguyu durdurur, sürücü bitmeden geri almaz ve geri alma bitmeden dönmez', async () => {
  const stack = await createActualStack(seed('lead'), { sicil: ACTOR, corporateWbsSource: false });
  const started = Promise.withResolvers();
  const drained = Promise.withResolvers();
  const rollback = Promise.withResolvers();
  try {
    const { createProjectedSqlAppRepository } = await import('../src/server/repository/projectedSqlAppRepository.js');
    const controller = new AbortController();
    const events = [];
    stack.db.beginHook = (transaction) => {
      const request = transaction.request.bind(transaction);
      transaction.request = () => {
        const req = request();
        req.cancel = () => events.push('iptal');
        req.query = async () => {
          events.push('sorgu');
          started.resolve();
          await drained.promise;
          throw Object.assign(new Error('Sürücü iptali'), { code: 'ECANCEL' });
        };
        return req;
      };
    };
    stack.db.rollbackHook = async () => { events.push('geri alma'); await rollback.promise; };
    stack.db.commitHook = () => events.push('kayıt');
    const result = createProjectedSqlAppRepository().loadSnapshot({ signal: controller.signal, catalogSync: 'skip' })
      .finally(() => events.push('dönüş'));
    const settled = result.catch((error) => error);
    await started.promise;
    controller.abort();
    await new Promise(setImmediate);
    const beforeDrain = [...events];
    drained.resolve();
    await new Promise(setImmediate);
    const beforeRollback = [...events];
    rollback.resolve();
    assert.equal(await settled, controller.signal.reason);
    assert.deepEqual(beforeDrain, ['sorgu', 'iptal']);
    assert.deepEqual(beforeRollback, ['sorgu', 'iptal', 'geri alma']);
    assert.deepEqual(events, ['sorgu', 'iptal', 'geri alma', 'dönüş']);
  } finally {
    drained.resolve();
    rollback.resolve();
    await stack.dispose();
  }
});

test('ilk katalog eşitlemesini bekleyen istek iptal edilince diğer istek aynı işi tamamlar', async () => {
  const stack = await createActualStack(seed('lead'), { sicil: ACTOR, corporateWbsSource: false });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  try {
    const { createProjectedSqlAppRepository } = await import('../src/server/repository/projectedSqlAppRepository.js');
    const { resetCorporateWbsSyncScheduleForTests } = await import('../src/server/repository/corporateWbsSyncSchedule.js');
    resetCorporateWbsSyncScheduleForTests();
    const repository = createProjectedSqlAppRepository();
    const controller = new AbortController();
    stack.db.statements.length = 0;
    stack.db.queryBarrier = {
      entered: 0, released: release.promise,
      match(sql) {
        if (!sql.includes('FROM dbo.MR_V_PeopleDirectory WHERE Sicil = @sicil') || sql.includes('@ProjectGrants')) return false;
        entered.resolve();
        return true;
      }
    };
    let ended = false;
    const cancelled = assert.rejects(repository.loadSnapshot({ signal: controller.signal }), { name: 'AbortError' })
      .then(() => { ended = true; });
    await entered.promise;
    const other = repository.loadSnapshot();
    controller.abort();
    await new Promise(setImmediate);
    const endedBeforeRelease = ended;
    release.resolve();
    const [snapshot] = await Promise.all([other, cancelled]);
    assert.equal(endedBeforeRelease, true);
    assert.equal(stack.db.queryBarrier.entered, 1);
    assert.equal(stack.db.statements.filter(({ sql }) => sql.includes('CREATE TABLE #VisibleProjects')).length, 1);
    assert.deepEqual(sortedIds(snapshot.tasks), [11, 12, 13, 14, 15].map(id));
  } finally {
    release.resolve();
    await stack.dispose();
  }
});
