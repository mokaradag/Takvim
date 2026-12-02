import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  filterTaskAssigneeCandidates,
  resolveTaskAssigneeDisplayRecords,
  taskAssigneeMutationPatch
} from '../src/features/task-detail/taskAssigneeDisplay.js';
import { commitTaskEditorEdits } from '../src/state/taskEditorCommit.js';
import { resolveTaskMutationAccess } from '../src/state/projectWritePolicy.js';
import { createActualStack, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';
import { resolveAvatarEntries } from '../src/components/avatarIdentity.js';
import { personPhotoUrl } from '../src/lib/userPhoto.js';

const PROJECT_ID = '71111111-1111-4111-8111-111111111111';
const WBS_ID = '72222222-2222-4222-8222-222222222222';
const TASK_ID = '73333333-3333-4333-8333-333333333333';
const OWNER = 920001;
const CURRENT_ASSIGNEE = 920002;
const CO_ASSIGNEE = 920003;
const HIDDEN_CREATOR = 920004;
const PHOTO_BASE = 'https://fotograf.test.internal/kurumsal/personel';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

function seed() {
  return {
    calendars: [{ CalendarId: DEFAULT_CALENDAR_ID, Name: 'Takvim', IsDefault: 1, IsActive: 1 }],
    people: [
      { Sicil: OWNER, DisplayName: 'Proje Sahibi', Username: 'projesahibi' },
      { Sicil: CURRENT_ASSIGNEE, DisplayName: 'Ayşe Görevli', Username: 'aysegorevli' },
      { Sicil: CO_ASSIGNEE, DisplayName: 'Mehmet Görevli', Username: 'mehmetgorevli' }
    ],
    projects: [{
      ProjectId: PROJECT_ID,
      SourceType: 'MANUAL',
      ProjectCode: 'ORTAK',
      ProjectName: 'Ortak Görev Projesi',
      LeadSicil: OWNER,
      CalendarId: DEFAULT_CALENDAR_ID,
      IsActive: 1
    }],
    projectAccess: [{ ProjectId: PROJECT_ID, Sicil: OWNER, AccessLevel: 'FULL', GrantSource: 'OWNER' }],
    wbs: [{ WbsId: WBS_ID, ProjectId: PROJECT_ID, ParentWbsId: null, Code: '1', Name: 'Ortak Görev Projesi' }],
    tasks: [{
      TaskId: TASK_ID,
      ProjectId: PROJECT_ID,
      WbsId: WBS_ID,
      Title: 'Birlikte yürütülen görev',
      Status: 'todo',
      Priority: 'medium',
      TargetFinish: '2026-09-10'
    }],
    taskAssignees: [
      { TaskId: TASK_ID, Sicil: CURRENT_ASSIGNEE },
      { TaskId: TASK_ID, Sicil: CO_ASSIGNEE }
    ]
  };
}

test('göreve atanmış kullanıcı tüm eş sorumlu adlarını görev kapsamında ve salt okunur görür', async () => {
  const stack = await createActualStack(seed(), { sicil: CURRENT_ASSIGNEE, corporateWbsSource: false });
  try {
    const task = stack.state.tasks[0];
    assert.deepEqual(task.assigneeIds, [String(CURRENT_ASSIGNEE)]);
    assert.deepEqual(task.assigneeDisplayNames, ['Ayşe Görevli', 'Mehmet Görevli']);
    assert.deepEqual(task.sorumlu, ['Ayşe Görevli', 'Mehmet Görevli']);
    assert.deepEqual(task.assigneeAvatarIdentities, [
      { name: 'Ayşe Görevli', employeeNo: String(CURRENT_ASSIGNEE) },
      { name: 'Mehmet Görevli', employeeNo: String(CO_ASSIGNEE) }
    ]);
    assert.equal(stack.state.people.some((person) => person.id === String(CO_ASSIGNEE)), false);

    const avatarEntries = resolveAvatarEntries({ people: task.assigneeAvatarIdentities });
    assert.equal(
      personPhotoUrl(avatarEntries[1].person, PHOTO_BASE),
      `${PHOTO_BASE}/${CO_ASSIGNEE}.jpg`
    );

    const records = resolveTaskAssigneeDisplayRecords(task, stack.state.people, true);
    assert.deepEqual(records.map((record) => record.name), ['Ayşe Görevli', 'Mehmet Görevli']);
    assert.equal(records[1].id, null);
    assert.deepEqual(records[1].person, {
      name: 'Mehmet Görevli',
      employeeNo: String(CO_ASSIGNEE)
    });

    const contentAccess = resolveTaskMutationAccess(stack.state, task.id, { task: 'Güncel başlık' });
    assert.equal(contentAccess.ok, true);
    assert.equal(contentAccess.scope, 'ASSIGNEE');
    assert.equal(contentAccess.canManageAssignees, false);

    const assigneeAccess = resolveTaskMutationAccess(stack.state, task.id, {
      assigneeIds: [String(CURRENT_ASSIGNEE), String(CO_ASSIGNEE)]
    });
    assert.equal(assigneeAccess.ok, false);
    assert.equal(assigneeAccess.code, 'TASK_ASSIGNEE_FIELD_FORBIDDEN');
  } finally {
    await stack.dispose();
  }
});

test('sorumlu düzenlemesi rehberde çözülemeyen kimlik ve adları korur', () => {
  const people = [
    { id: '1001', name: 'Ayşe Görevli' },
    { id: '1003', name: 'Yeni Görevli' }
  ];
  const task = {
    assigneeIds: ['1001', '1002'],
    assigneeAvatarIdentities: [{ name: 'Rehber Dışı Görevli', employeeNo: '1002' }],
    assigneeDisplayNames: ['Ayşe Görevli', 'Rehber Dışı Görevli'],
    sorumlu: ['Ayşe Görevli', 'Rehber Dışı Görevli']
  };

  const added = taskAssigneeMutationPatch(task, people, [...task.assigneeIds, '1003']);
  assert.deepEqual(added.assigneeIds, ['1001', '1002', '1003']);
  assert.deepEqual(added.sorumlu, ['Ayşe Görevli', 'Rehber Dışı Görevli', 'Yeni Görevli']);

  const removed = taskAssigneeMutationPatch(task, people, ['1002']);
  assert.deepEqual(removed.assigneeIds, ['1002']);
  assert.deepEqual(removed.sorumlu, ['Rehber Dışı Görevli']);
});

test('yinelenen Sicil aynı adlı maskeli sorumlunun fotoğraf kaydını tüketmez', () => {
  const task = {
    assigneeIds: [1001, '1001'],
    assigneeCount: 2,
    assigneeDisplayNames: ['Aynı Ad', 'Aynı Ad'],
    assigneeAvatarIdentities: [
      { employeeNo: '1001', name: 'Aynı Ad' },
      { employeeNo: '1002', name: 'Aynı Ad' }
    ]
  };
  const records = resolveTaskAssigneeDisplayRecords(task, [], true);
  assert.deepEqual(records.map(({ id, person }) => [id == null ? null : String(id), person?.employeeNo]),
    [['1001', '1001'], [null, '1002']]);
});

test('fotoğraf kimliği olmayan görünür sorumlular bir kez gösterilir ve Sicil ile kaldırılır', () => {
  const people = [{ id: '1001', name: 'Ayşe Görevli' }];
  const names = ['Ayşe Görevli', 'Rehber Dışı Görevli', 'Diğer Görevli'];
  const task = { assigneeIds: ['1001', '1002', '1003'], assigneeCount: 3, assigneeDisplayNames: names, sorumlu: names };

  for (const readOnly of [false, true]) {
    const records = resolveTaskAssigneeDisplayRecords(task, people, readOnly);
    assert.deepEqual(records.map(({ id, name }) => [id, name]),
      [['1001', names[0]], ['1002', names[1]], ['1003', names[2]]]);
  }
  const patch = taskAssigneeMutationPatch(task, people, ['1001', '1003']);
  assert.deepEqual(patch.assigneeDisplayNames, [names[0], names[2]]);
  assert.deepEqual(patch.sorumlu, [names[0], names[2]]);

  const partial = { assigneeIds: ['1001', '1002'], assigneeCount: 3, assigneeDisplayNames: [names[0], 'Maskeli Ad'] };
  const records = resolveTaskAssigneeDisplayRecords(partial, people, true);
  assert.deepEqual(records.map(({ id, name }) => [id, name]),
    [['1001', names[0]], ['1002', '1002'], [null, 'Maskeli Ad']]);
});

test('çözülemeyen sorumlu adıyla çakışan rehber kişisi yeniden aday gösterilmez', () => {
  const people = [
    { id: '2001', name: '  Rehber Dışı Görevli  ' },
    { id: '2002', name: 'Başka Görevli' }
  ];
  const task = {
    assigneeIds: [],
    sorumlu: ['Rehber Dışı Görevli']
  };

  const selected = resolveTaskAssigneeDisplayRecords(task, people, false);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, null);

  const candidates = filterTaskAssigneeCandidates(people, selected);
  assert.deepEqual(candidates.map((person) => person.id), ['2002']);
});

test('iki görev çekmecesinin ortak kaydı rehberden ayrılan sorumluyu Sicil ile değiştirir', async () => {
  const data = seed();
  data.people = data.people.filter((person) => person.Sicil !== CO_ASSIGNEE);
  const stack = await createActualStack(data, { sicil: OWNER, corporateWbsSource: false });
  try {
    const current = () => stack.state.tasks[0];
    const save = (patch) => commitTaskEditorEdits(stack.persistence, () => stack.state,
      [{ id: TASK_ID, version: current().version, patch }]);
    assert.equal(resolveTaskMutationAccess(stack.state, TASK_ID).canManageAssignees, true);
    assert.equal((await save({ task: 'Yalnızca başlık güncellendi' })).ok, true);
    assert.ok(current().assigneeIds.includes(String(CO_ASSIGNEE)));
    const records = resolveTaskAssigneeDisplayRecords(current(), stack.state.people, false);
    assert.deepEqual(records.filter((record) => record.name === String(CO_ASSIGNEE)), [
      { key: `person:${CO_ASSIGNEE}`, id: String(CO_ASSIGNEE), name: String(CO_ASSIGNEE), person: null }
    ]);
    const ids = records.filter((record) => record.id !== String(CO_ASSIGNEE)).map((record) => record.id);
    const patch = taskAssigneeMutationPatch(current(), stack.state.people, [...ids, String(OWNER)]);
    const result = await save(patch);
    assert.equal(result.ok, true, result.error?.message);
    assert.deepEqual(new Set(current().assigneeIds), new Set([String(OWNER), String(CURRENT_ASSIGNEE)]));
    assert.deepEqual(stack.db.taskAssignees.map((row) => row.Sicil).sort(), [OWNER, CURRENT_ASSIGNEE]);
  } finally { await stack.dispose(); }
});

test('kırpılmış görev kapsamı adı rehber kişisini ikinci kez göstermez', () => {
  const records = resolveTaskAssigneeDisplayRecords({
    assigneeIds: ['1001'],
    assigneeDisplayNames: ['Ayşe Görevli']
  }, [{ id: '1001', name: '  Ayşe Görevli  ' }], true);

  assert.equal(records.length, 1);
  assert.equal(records[0].id, '1001');
});

test('görev güncelleme yanıtı görev kapsamlı fotoğraf kimliklerini Sicil ile yeniler', async () => {
  const stack = await createActualStack(seed(), { sicil: CURRENT_ASSIGNEE, corporateWbsSource: false });
  try {
    const task = stack.state.tasks[0];
    const result = await stack.persistence.updateTask(task.id, { task: 'Güncellenen görev' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.taskUpserts[0].assigneeDisplayNames, ['Ayşe Görevli', 'Mehmet Görevli']);
    assert.deepEqual(result.value.taskUpserts[0].assigneeAvatarIdentities, [
      { name: 'Ayşe Görevli', employeeNo: String(CURRENT_ASSIGNEE) },
      { name: 'Mehmet Görevli', employeeNo: String(CO_ASSIGNEE) }
    ]);
    assert.deepEqual(result.value.taskUpserts[0].assigneeIds, [String(CURRENT_ASSIGNEE)]);
    assert.deepEqual(stack.state.tasks[0].assigneeDisplayNames, ['Ayşe Görevli', 'Mehmet Görevli']);
    assert.deepEqual(stack.state.tasks[0].assigneeAvatarIdentities, [
      { name: 'Ayşe Görevli', employeeNo: String(CURRENT_ASSIGNEE) },
      { name: 'Mehmet Görevli', employeeNo: String(CO_ASSIGNEE) }
    ]);
    assert.equal(
      personPhotoUrl(stack.state.tasks[0].assigneeAvatarIdentities[1], PHOTO_BASE),
      `${PHOTO_BASE}/${CO_ASSIGNEE}.jpg`
    );
    assert.deepEqual(stack.db.taskAssignees.map((entry) => entry.Sicil).sort(), [CURRENT_ASSIGNEE, CO_ASSIGNEE]);
  } finally {
    await stack.dispose();
  }
});

test('kısmi görev sorumlusu görevi tanımlayan kişinin kimlik, ad ve fotoğraf anahtarını görür', async () => {
  const data = seed();
  data.people.push({ Sicil: HIDDEN_CREATOR, DisplayName: 'Gizli Oluşturan', Username: 'gizliolusturan' });
  data.tasks[0].CreatedBySicil = HIDDEN_CREATOR;
  const stack = await createActualStack(data, { sicil: CURRENT_ASSIGNEE, corporateWbsSource: false });
  try {
    const task = stack.state.tasks[0];
    assert.equal(task.createdBySicil, String(HIDDEN_CREATOR));
    assert.equal(task.createdByName, 'Gizli Oluşturan');
    assert.equal(task.isCurrentUserCreator, false);
    assert.equal(stack.state.people.some((person) => person.id === String(HIDDEN_CREATOR)), false);
    assert.equal(JSON.stringify(task).includes(String(HIDDEN_CREATOR)), true);
    assert.equal(JSON.stringify(task).includes('Gizli Oluşturan'), true);

    const result = await stack.persistence.updateTask(task.id, { task: 'Kimlik sızdırmadan güncellendi' });
    assert.equal(result.ok, true);
    assert.equal(result.value.taskUpserts[0].createdBySicil, String(HIDDEN_CREATOR));
    assert.equal(result.value.taskUpserts[0].createdByName, 'Gizli Oluşturan');
  } finally {
    await stack.dispose();
  }
});

test('kendi oluşturduğu görevin yetkili künye kimliği snapshot ve mutasyon yanıtında korunur', async () => {
  const data = seed();
  data.tasks[0].CreatedBySicil = CURRENT_ASSIGNEE;
  const stack = await createActualStack(data, { sicil: CURRENT_ASSIGNEE, corporateWbsSource: false });
  try {
    const task = stack.state.tasks[0];
    assert.equal(task.createdBySicil, String(CURRENT_ASSIGNEE));
    assert.equal(task.createdByName, 'Ayşe Görevli');
    assert.equal(task.isCurrentUserCreator, true);

    const result = await stack.persistence.updateTask(task.id, { task: 'Künye korunarak güncellendi' });
    assert.equal(result.ok, true);
    assert.equal(result.value.taskUpserts[0].createdBySicil, String(CURRENT_ASSIGNEE));
    assert.equal(result.value.taskUpserts[0].createdByName, 'Ayşe Görevli');
  } finally {
    await stack.dispose();
  }
});

test('atamadan çıkarılan oluşturucu aynı adlı sorumluların Sicillerini korur', async () => {
  const data = seed();
  data.tasks[0].CreatedBySicil = CURRENT_ASSIGNEE;
  data.taskAssignees[0].Sicil = OWNER;
  data.people.find((person) => person.Sicil === CO_ASSIGNEE).DisplayName = 'Proje Sahibi';
  const stack = await createActualStack(data, { sicil: CURRENT_ASSIGNEE, corporateWbsSource: false });
  try {
    const task = stack.state.tasks[0];
    assert.equal(task.isCurrentUserAssignee, false);
    assert.equal(resolveTaskMutationAccess(stack.state, task.id).scope, 'CREATOR');
    assert.deepEqual(task.assigneeIds, [String(OWNER), String(CO_ASSIGNEE)]);
    assert.deepEqual(task.sorumlu, ['Proje Sahibi', 'Proje Sahibi']);
    assert.equal(stack.state.people.some((person) => person.id === String(CO_ASSIGNEE)), false);
    const incomplete = { ...task, assigneeIds: [String(OWNER)], assigneeMutation: false };
    await assert.rejects(stack.repository.commitChanges({ taskUpserts: [incomplete] }),
      (error) => error.code === 'FORBIDDEN');
    const visibilityQuery = stack.db.statements.find(({ sql }) => /SELECT ta\.Sicil\s+FROM dbo\.MR_TaskAssignees ta\s+JOIN/.test(sql)
      && sql.includes('WHERE ta.TaskId = @taskId'));
    assert.match(visibilityQuery?.sql || '', /OR t\.CreatedBySicil = @sicil/);
    const saved = await stack.persistence.updateTask(task.id, { targetFinish: '2026-09-14' });
    assert.equal(saved.ok, true, saved.error?.message);
    assert.deepEqual(stack.state.tasks[0].assigneeIds, task.assigneeIds);
    assert.deepEqual(stack.state.tasks[0].sorumlu, task.sorumlu);
  } finally { await stack.dispose(); }
});

test('rehber adı bulunmayan kapsam dışı eş sorumlunun Sicili ad yerine açığa çıkmaz', async () => {
  const missingDirectoryEntry = seed();
  missingDirectoryEntry.people = missingDirectoryEntry.people.filter((person) => person.Sicil !== CO_ASSIGNEE);
  const stack = await createActualStack(missingDirectoryEntry, {
    sicil: CURRENT_ASSIGNEE,
    corporateWbsSource: false
  });
  try {
    const task = stack.state.tasks[0];
    assert.deepEqual(task.assigneeIds, [String(CURRENT_ASSIGNEE)]);
    assert.deepEqual(task.assigneeDisplayNames, ['Ayşe Görevli']);
    assert.equal(JSON.stringify(task).includes(String(CO_ASSIGNEE)), false);
    assert.equal(task.assigneeCount, 2);
    for (const drawerPath of [
      'src/features/task-detail/TaskDrawer.jsx',
      'src/features/task-detail/SimpleTaskDrawer.jsx'
    ]) {
      const drawer = read(drawerPath);
      assert.match(drawer, /Number\(local\.assigneeCount \|\| 0\) - selectedAssignees\.length/);
      assert.match(drawer, /sorumlunun adı personel kaydında bulunamadığı için gösterilemiyor/);
    }
  } finally {
    await stack.dispose();
  }
});

test('genel personel sorgusu eş sorumluyu görev görünürlüğünden rehbere taşımaz', () => {
  const repositorySource = read('src/server/repository/sqlAppRepository.js');
  const projectionSource = read('src/server/repository/projectedSqlAppRepository.js');
  // Rehberde YAYINLANMA kararı sorumlu satırı başına verilir: READ hibesi,
  // kişinin kendisi ya da yönetim kapsamı. Kapsam dışı eş sorumlu yalnızca
  // ad çözümü için (IsPublished = 0) kümede kalır.
  assert.match(repositorySource, /OR ta\.Sicil = @sicil\s+OR EXISTS \(SELECT 1 FROM #ExecutiveScope es WHERE es\.EmployeeSicil = ta\.Sicil\)\s+THEN 1 ELSE 0 END/);
  assert.match(repositorySource, /ds\.Sicil = pd\.Sicil AND ds\.IsPublished = 1/);
  assert.doesNotMatch(repositorySource, /visibilityGate\.TaskId = visibleTask\.TaskId/);
  assert.match(repositorySource, /CASE WHEN auth\.IdentityVisible = 1 THEN ta\.Sicil ELSE NULL END AS Sicil/);
  assert.match(repositorySource, /WHEN NULLIF\(LTRIM\(RTRIM\(pd\.DisplayName\)\), ''\) IS NOT NULL\s+THEN ta\.Sicil/);
  assert.match(repositorySource, /END AS AvatarEmployeeNo/);
  assert.match(repositorySource, /JOIN #VisibleTasks visible ON visible\.TaskId = ta\.TaskId/);
  assert.doesNotMatch(projectionSource, /STRING_SPLIT/);
});

test("SQL ikizi etkin olmayan projenin sorumlularını izdüşürmez", () => {
  const fakeSql = read('test/helpers/fakeSqlServer.mjs');
  assert.match(fakeSql, /if \(!task \|\| !project\?\.IsActive\) return \[\];/);
  assert.match(fakeSql, /sqlText\.includes\('LEFT JOIN #DirectoryNames pd'\)/);
});
