import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { appStateReducer } from '../src/state/appState.js';
import { normalizeTaskReferences } from '../src/domain/validation/index.js';
import { normalizeTaskAssigneePatch } from '../src/features/task-detail/taskAssigneePatch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

const people = [
  { id: '100', employeeNo: '100', name: 'Aynı Ad' },
  { id: '200', employeeNo: '200', name: 'Aynı Ad' },
  { id: '300', employeeNo: '300', name: 'Tekil Ad' }
];

const context = {
  projects: [{ id: 'project-1', name: 'Proje', code: 'P-1' }],
  people,
  wbs: []
};

test("görev sorumlu yaması belirsiz olmayan adı kararlı sicile çevirir", () => {
  const result = normalizeTaskAssigneePatch({ sorumlu: ['Tekil Ad'] }, people);

  assert.equal(result.ok, true);
  assert.deepEqual(result.patch.assigneeIds, ['300']);
  assert.equal(result.patch.assigneeIdsCanonical, true);
  assert.equal(Object.prototype.hasOwnProperty.call(result.patch, 'sorumlu'), false);
});

test("yinelenen görünüm adı keyfî sicil atamak yerine erişimi kapatır", () => {
  const result = normalizeTaskAssigneePatch({ sorumlu: ['Aynı Ad'] }, people);

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'TASK_ASSIGNEE_AMBIGUOUS');
  assert.match(result.error.message, /Sicil/);
});

test("yetkili sorumlu yaması eski görünüm adını geçersiz kılar ve tümünü temizlemeye izin verir", () => {
  const reassigned = normalizeTaskReferences({
    id: 'task-1',
    projectId: 'project-1',
    assigneeIds: ['300'],
    assigneeIdsCanonical: true,
    sorumlu: ['Aynı Ad']
  }, context);
  assert.deepEqual(reassigned.assigneeIds, ['300']);
  assert.deepEqual(reassigned.sorumlu, ['Tekil Ad']);
  assert.equal(Object.prototype.hasOwnProperty.call(reassigned, 'assigneeIdsCanonical'), false);

  const cleared = normalizeTaskReferences({
    id: 'task-1',
    projectId: 'project-1',
    assigneeIds: [],
    assigneeIdsCanonical: true,
    sorumlu: ['Tekil Ad']
  }, context);
  assert.deepEqual(cleared.assigneeIds, []);
  assert.deepEqual(cleared.sorumlu, []);
});

test("eski yinelenen ad başvurusu keyfî çalışana eşlenmez", () => {
  const normalized = normalizeTaskReferences({
    id: 'task-legacy',
    projectId: 'project-1',
    sorumlu: ['Aynı Ad']
  }, context);

  assert.deepEqual(normalized.assigneeIds, []);
  assert.deepEqual(normalized.sorumlu, []);
});

test('görev kapsamındaki Sicil korunur, yama yeni Sicili görünüm verileriyle yetkilendiremez', () => {
  const task = {
    assigneeIds: ['300', '401', '402', '0', '2147483648', 'hatalı'],
    assigneeIdsCanonical: true,
    assigneeCount: 2,
    assigneeDisplayNames: ['Tekil Ad', 'Rehber Dışı'],
    assigneeAvatarIdentities: [
      { name: 'Rehber Dışı', employeeNo: '401' },
      { name: 'Maskeli', employeeNo: '402' }
    ]
  };
  const scoped = { ...context, taskScopedAssigneeIds: [401, '0', '2147483648', 'hatalı'] };
  const result = normalizeTaskReferences(task, scoped);
  assert.deepEqual(result.assigneeIds, ['300', '401']);
  assert.deepEqual(result.sorumlu, ['Tekil Ad', 'Rehber Dışı']);
});

test('boş yetkili kimlik listesi yeniden normalleştirmede aynı adlı rehber kişisini atamaz', () => {
  const scoped = { ...context, taskScopedAssigneeIds: [] };
  const task = { assigneeIds: [], assigneeDisplayNames: ['Tekil Ad'], assigneeCount: 1 };
  const first = normalizeTaskReferences(task, scoped);
  assert.deepEqual(first.sorumlu, ['Tekil Ad']);
  assert.deepEqual(normalizeTaskReferences(first, scoped).assigneeIds, []);
});

test('yerel sorumlu yamaları adları, sayıyı ve fotoğraf kimliklerini yeni listeyle eşler', () => {
  const avatar = { name: 'Rehber Dışı', employeeNo: '401' };
  const state = { ...context, tasks: [{
    id: 'task-1',
    projectId: 'project-1',
    assigneeIds: ['300', '401'],
    assigneeDisplayNames: ['Tekil Ad', avatar.name],
    assigneeAvatarIdentities: [avatar],
    assigneeCount: 2
  }] };
  const update = (assigneeIds) => appStateReducer(state, {
    type: 'task/update', id: 'task-1', patch: { assigneeIds }
  }).tasks[0];
  for (const [ids, names, avatars] of [
    [['300', '401', '200'], ['Tekil Ad', avatar.name, 'Aynı Ad'], [avatar]],
    [['300'], ['Tekil Ad'], []],
    [[], [], []]
  ]) {
    const task = update(ids);
    assert.deepEqual(task.assigneeIds, ids);
    assert.deepEqual(task.sorumlu, names);
    assert.deepEqual(task.assigneeDisplayNames, names);
    assert.equal(task.assigneeCount, ids.length);
    assert.deepEqual(task.assigneeAvatarIdentities, avatars);
  }
});

test('Sicil yaması fotoğrafsız görünür sorumlunun adını önceki görevden korur', () => {
  const state = { ...context, tasks: [{
    id: 'task-1',
    projectId: 'project-1',
    assigneeIds: ['300', '401', '402'],
    assigneeCount: 3,
    assigneeDisplayNames: ['Tekil Ad', 'Rehber Dışı', 'Diğer Görevli']
  }] };
  const task = appStateReducer(state, {
    type: 'task/update', id: 'task-1', patch: { assigneeIds: ['402', '300', '200'] }
  }).tasks[0];
  assert.deepEqual(task.assigneeIds, ['402', '300', '200']);
  assert.deepEqual(task.sorumlu, ['Diğer Görevli', 'Tekil Ad', 'Aynı Ad']);
  assert.deepEqual(task.assigneeDisplayNames, task.sorumlu);
});

test('adla yapılan yerel atama değişikliği eski sorumlu özetini ve fotoğrafları temizler', () => {
  const state = { ...context, tasks: [{
    id: 'task-1',
    projectId: 'project-1',
    assigneeIds: ['200', '401'],
    assigneeCount: 2,
    assigneeDisplayNames: ['Aynı Ad', 'Rehber Dışı'],
    assigneeAvatarIdentities: [{ employeeNo: '401', name: 'Rehber Dışı' }]
  }] };
  for (const [names, ids] of [[['Tekil Ad'], ['300']], [[], []]]) {
    const task = appStateReducer(state, {
      type: 'task/update', id: 'task-1', patch: { sorumlu: names }
    }).tasks[0];
    assert.deepEqual(task.assigneeIds, ids);
    assert.deepEqual(task.sorumlu, names);
    assert.deepEqual(task.assigneeDisplayNames, names);
    assert.equal(task.assigneeCount, ids.length);
    assert.deepEqual(task.assigneeAvatarIdentities, []);
  }
});

test("görev çekmecesi açık kayda kadar normal yamayı hazırlıkta tutar", () => {
  const source = read('src/features/task-detail/TaskDetailOverlay.jsx');

  assert.match(source, /normalizeTaskAssigneePatch\(patch, people\)/);
  assert.match(source, /const next = new Map\(pendingRef\.current\)/);
  assert.match(source, /next\.set\(taskId, entry\)/);
  assert.match(source, /replaceEdits\(next\)/);
  assert.match(source, /saveTaskEdits\(\[\.\.\.edits\.values\(\)\]/);
  assert.doesNotMatch(source, /updateTask\(taskId, patch\)/);
});
