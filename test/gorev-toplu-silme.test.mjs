import assert from 'node:assert/strict';
import test from 'node:test';
import { commitTaskDeletions, matchesTaskDeletionTarget, taskDeletionTarget, taskSelectionScope } from '../src/state/taskDeletion.js';
import { corporateSeed, createActualStack, CORPORATE_PROJECT_ID, CORPORATE_ROOT_WBS_ID, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';

const SABLON = '10000000-1111-4111-8111-000000000001';
const YINELEME = '20000000-1111-4111-8111-000000000002';
const KALAN = '30000000-1111-4111-8111-000000000003';
const DIGER = '40000000-1111-4111-8111-000000000004';
const DIGER_PROJE = '60000000-1111-4111-8111-000000000006';
const EKSIK = '70000000-1111-4111-8111-000000000007';
const SURUM = 'AAAAAAAAAAA=';

function gorev(TaskId, fields = {}) {
  return {
    TaskId, ProjectId: CORPORATE_PROJECT_ID, WbsId: CORPORATE_ROOT_WBS_ID,
    Title: `Görev ${TaskId[0]}`, Status: 'planned',
    PlannedStart: '2026-12-02', PlannedFinish: '2026-12-02', TargetFinish: '2026-12-02',
    PlannedDurationDays: 1, CreatedBySicil: 900010, ...fields
  };
}

function tohum() {
  const seed = corporateSeed();
  seed.projects.push({
    ProjectId: DIGER_PROJE, ProjectCode: 'TEST-B', ProjectName: 'İkinci test projesi',
    SourceType: 'MANUAL', LeadSicil: 900001, CalendarId: DEFAULT_CALENDAR_ID
  });
  seed.tasks = [
    gorev(SABLON, { RecurrenceRule: 'FREQ=DAILY;COUNT=5' }),
    gorev(YINELEME, { RecurrenceParentTaskId: SABLON, RecurrenceOccurrenceDate: '2026-12-03' }),
    gorev(KALAN, { RecurrenceParentTaskId: SABLON, RecurrenceOccurrenceDate: '2026-12-04' }),
    gorev(DIGER, { ProjectId: DIGER_PROJE, WbsId: null, CreatedBySicil: 900001 })
  ];
  seed.taskDependencies = [
    { ProjectId: CORPORATE_PROJECT_ID, TaskId: YINELEME, PredecessorTaskId: SABLON, DependencyType: 'FS' },
    { ProjectId: CORPORATE_PROJECT_ID, TaskId: KALAN, PredecessorTaskId: YINELEME, DependencyType: 'FS' }
  ];
  seed.taskAssignees = seed.tasks.map(({ TaskId }) => ({ TaskId, Sicil: 900010 }));
  seed.taskScheduleChangeRequests = [{
    RequestId: EKSIK, TaskId: SABLON, ProjectId: CORPORATE_PROJECT_ID, Status: 'PENDING',
    RequesterSicil: 900010, DecisionOwnerSicil: 900001
  }];
  seed.taskOutlookSubscriptions = [SABLON, YINELEME, KALAN].map((TaskId) => ({
    TaskId, ProjectId: CORPORATE_PROJECT_ID, UserSicil: 900010,
    CalendarUid: `${TaskId}@rota.test`, DeliveredSequence: 0, DeliveredSummary: 'Deneme görevi'
  }));
  seed.taskReminderLog = [{ TaskId: SABLON, ProjectId: CORPORATE_PROJECT_ID, Status: 'SENT', SlotKey: 'deneme' }];
  return seed;
}

function hedefler(stack, ids) {
  return ids.map((id) => taskDeletionTarget(stack.state.tasks.find((task) => task.id === id)));
}

test('şablon, seçili yineleme ve başka projedeki görev tek işlemde silinir ve kalan yineleme korunur', async (t) => {
  const stack = await createActualStack(tohum(), { corporateWbsSource: false });
  t.after(() => stack.dispose());
  const remainingBefore = stack.state.tasks.find(({ id }) => id === KALAN);
  const targets = hedefler(stack, [SABLON, YINELEME, DIGER]);
  const start = stack.db.statements.length;
  const result = await commitTaskDeletions(stack.persistence, targets);
  assert.equal(result.ok, true, result.error?.message);
  assert.deepEqual([...result.value.taskDeletes].sort(), [SABLON, YINELEME, DIGER]);
  assert.deepEqual(stack.db.tasks.map(({ TaskId }) => TaskId.toLowerCase()), [KALAN]);
  const kept = stack.state.tasks[0];
  assert.equal(kept.id, KALAN);
  assert.deepEqual(kept.deps, []);
  assert.equal(kept.recurrenceParentId, null);
  assert.equal(kept.recurrenceOccurrenceDate, null);
  assert.notEqual(kept.version, remainingBefore.version);
  assert.equal(kept.task, remainingBefore.task);
  assert.deepEqual(stack.db.taskAssignees.map(({ TaskId }) => TaskId.toLowerCase()), [KALAN]);
  assert.equal(stack.db.taskDependencies.length, 0);
  assert.equal(stack.db.taskScheduleChangeRequests[0].Status, 'STALE');
  assert.equal(stack.db.taskReminderLog.length, 1);
  assert.equal(stack.db.taskReminderLog[0].Status, 'SENT');
  const deletedAudit = stack.db.auditLog.filter(({ ActionCode }) => ActionCode === 'DELETE');
  assert.equal(deletedAudit.length, 3);
  assert.equal(new Set(deletedAudit.map(({ CorrelationId }) => CorrelationId)).size, 1);
  assert.equal(stack.db.taskOutlookSubscriptions[0].PendingMethod, 'CANCEL');
  assert.equal(stack.db.taskOutlookSubscriptions[1].PendingMethod, 'CANCEL');
  assert.equal(stack.db.taskOutlookSubscriptions[2].PendingMethod, null);
  const statements = stack.db.statements.slice(start);
  assert.equal(statements.some(({ sql }) => /UPDATE dbo\.MR_Tasks\s+SET ProjectId/.test(sql)), false);
  const deletes = statements.filter(({ sql }) => sql.includes('DELETE t FROM dbo.MR_Tasks t'));
  assert.equal(deletes.length, 1);
  assert.deepEqual(JSON.parse(deletes[0].params.taskDeletionVersions).map(({ taskId }) => taskId), [SABLON, YINELEME, DIGER]);
  assert.deepEqual(JSON.parse(deletedAudit.find(({ EntityId }) => EntityId === SABLON).BeforeJson).assigneeIds, [900010]);
});

test('seçili yinelemenin eski sürümü bütün silmeleri reddeder, doğru sürümle tekli silme çalışır', async (t) => {
  const stack = await createActualStack(tohum(), { corporateWbsSource: false });
  t.after(() => stack.dispose());
  const targets = hedefler(stack, [SABLON, YINELEME]);
  const successorBefore = hedefler(stack, [KALAN])[0];
  const changed = stack.db.tasks.find(({ TaskId }) => TaskId.toLowerCase() === YINELEME);
  changed.RowVersion = Buffer.from('1111111111111111', 'hex');
  await assert.rejects(stack.repository.commitChanges({ taskDeletes: targets }), { code: 'CONFLICT' });
  assert.equal(stack.db.tasks.length, 4);
  assert.equal(stack.db.taskDependencies.length, 2);
  assert.equal(stack.db.auditLog.length, 0);
  assert.equal(stack.db.taskOutlookSubscriptions[0].PendingMethod, null);
  await stack.reload();
  const result = await commitTaskDeletions(stack.persistence, hedefler(stack, [YINELEME]));
  assert.equal(result.ok, true, result.error?.message);
  assert.equal(stack.state.tasks.some(({ id }) => id === SABLON), true);
  assert.equal(stack.state.tasks.find(({ id }) => id === KALAN).recurrenceParentId, SABLON);
  const successor = stack.state.tasks.find(({ id }) => id === KALAN);
  assert.equal(successor.deps.length, 0);
  assert.notEqual(successor.version, successorBefore.version);
  assert.equal(result.value.taskUpserts.find(({ id }) => id === KALAN).version, successor.version);
  await assert.rejects(stack.repository.commitChanges({ taskDeletes: [successorBefore] }), { code: 'CONFLICT' });
  assert.ok(stack.db.tasks.some(({ TaskId }) => TaskId.toLowerCase() === KALAN));
});

test('karma yetki, eksik kayıt, eksik sürüm ve aynı kimliğin yinelenmesi partinin tamamını reddeder', async (t) => {
  const stack = await createActualStack(tohum(), { sicil: 900010, corporateWbsSource: false });
  t.after(() => stack.dispose());
  const [first, second] = hedefler(stack, [SABLON, DIGER]);
  for (const [entries, expected] of [
    [[first, second], 'FORBIDDEN'],
    [[first, { id: EKSIK, version: SURUM }], 'CONFLICT'],
    [[first, { id: YINELEME, version: null }], 'CONFLICT'],
    [[first, { ...first, id: first.id.toUpperCase() }], 'MUTATION_FAILED']
  ]) {
    await assert.rejects(stack.repository.commitChanges({ taskDeletes: entries }), { code: expected });
    assert.equal(stack.db.tasks.length, 4);
    assert.equal(stack.db.auditLog.length, 0);
  }
});

test('silme sonrası işlem hatası görevleri, ilişkileri, talepleri, denetim kayıtlarını ve Outlook kuyruğunu geri alır', async (t) => {
  const stack = await createActualStack(tohum(), { corporateWbsSource: false });
  t.after(() => stack.dispose());
  const targets = hedefler(stack, [SABLON, YINELEME]);
  const once = () => {
    stack.db.commitHook = null;
    throw new Error('Sentetik işlem sonu hatası');
  };
  const start = stack.db.statements.length;
  stack.db.commitHook = once;
  const failure = await commitTaskDeletions(stack.persistence, targets);
  assert.equal(failure.ok, false);
  assert.equal(stack.db.statements.slice(start).filter(({ sql }) => sql.includes('DELETE t FROM dbo.MR_Tasks t')).length, 1);
  assert.equal(stack.db.tasks.length, 4);
  assert.equal(stack.state.tasks.length, 4);
  assert.equal(stack.db.taskDependencies.length, 2);
  assert.equal(stack.db.taskScheduleChangeRequests[0].Status, 'PENDING');
  assert.equal(stack.db.taskOutlookSubscriptions[0].PendingMethod, null);
  assert.equal(stack.db.auditLog.length, 0);
  const retry = await commitTaskDeletions(stack.persistence, targets);
  assert.equal(retry.ok, true, retry.error?.message);
  assert.equal(stack.state.saveError, null);
  const repeat = await commitTaskDeletions(stack.persistence, targets);
  assert.equal(repeat.ok, false);
  assert.equal(repeat.error.code, 'CONFLICT');
  assert.equal(stack.db.auditLog.filter(({ ActionCode }) => ActionCode === 'DELETE').length, 2);
});

test('açık düzenleyici, bekleyen yama ve değişen çalışma alanı silmeden önce denetlenir', async (t) => {
  const stack = await createActualStack(tohum(), { corporateWbsSource: false });
  t.after(() => stack.dispose());
  const targets = hedefler(stack, [SABLON, YINELEME]);
  const draft = await commitTaskDeletions(stack.persistence, targets, { hasEditorDraft: (id) => id === YINELEME });
  assert.equal(draft.error.code, 'UNSAVED_TASK_EDITOR');
  const change = stack.persistence.updateTask(YINELEME, { description: 'Bekleyen not' });
  const pending = await commitTaskDeletions(stack.persistence, targets);
  assert.equal(pending.error.code, 'UNSAVED_TASK_CHANGES');
  assert.equal((await change).ok, true);
  const scope = taskSelectionScope(stack.state);
  stack.applyStateAction({ type: 'workspace/select', workspaceMode: 'project', selectedProjectId: CORPORATE_PROJECT_ID.toLowerCase() });
  const outside = await commitTaskDeletions(stack.persistence, hedefler(stack, [SABLON, YINELEME]), { scope });
  assert.equal(outside.error.code, 'CONFLICT');
  assert.equal(stack.db.tasks.length, 4);
  assert.equal(stack.db.auditLog.some(({ ActionCode }) => ActionCode === 'DELETE'), false);
});

test('silme onayı proje kimliğinin harf büyüklüğünden etkilenmez', () => {
  const target = { id: SABLON, projectId: CORPORATE_PROJECT_ID.toLowerCase(), version: SURUM };
  assert.equal(matchesTaskDeletionTarget({ ...target, projectId: target.projectId.toUpperCase() }, target), true);
  assert.equal(matchesTaskDeletionTarget({ ...target, projectId: DIGER_PROJE }, target), false);
  assert.equal(matchesTaskDeletionTarget({ ...target, version: 'başka sürüm' }, target), false);
});

test('bin görev için görev, sorumlu, proje, silme, denetim ve Outlook işlemleri kümeler halinde çalışır', async (t) => {
  const seed = tohum();
  seed.tasks = Array.from({ length: 1000 }, (_, index) => gorev(
    `10000000-2222-4222-8222-${String(index).padStart(12, '0')}`
  ));
  seed.taskAssignees = seed.tasks.map(({ TaskId }) => ({ TaskId, Sicil: 900010 }));
  seed.taskDependencies = [];
  const stack = await createActualStack(seed, { corporateWbsSource: false });
  t.after(() => stack.dispose());
  const start = stack.db.statements.length;
  const result = await commitTaskDeletions(stack.persistence, stack.state.tasks.map(taskDeletionTarget));
  assert.equal(result.ok, true, result.error?.message);
  assert.equal(result.value.taskDeletes.length, 1000);
  assert.equal(stack.db.tasks.length, 0);
  assert.equal(stack.db.taskAssignees.length, 0);
  assert.equal(stack.db.auditLog.length, 1000);
  const statements = stack.db.statements.slice(start);
  assert.ok(statements.length < 40, `Silme için ${statements.length} SQL isteği gönderildi.`);
  for (const param of ['taskDeleteIntentIds', 'taskDeletionIds', 'taskDeletionVersions', 'taskDeletionAudit', 'cancelledTaskIds']) {
    assert.equal(statements.filter(({ params }) => Object.hasOwn(params, param)).length, 1);
  }
});
