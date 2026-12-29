import assert from 'node:assert/strict';
import test from 'node:test';
import { createPersistenceChangeSet, hydrateKnownVersions } from '../src/state/persistence.js';
import { appStateReducer, createInitialState } from '../src/state/appState.js';
import { buildPortfolioSchedule, createPortfolioScheduleSelector } from '../src/state/selectors/scheduleSelectors.js';

test('on bin görevde tek değişiklik mevcut sürümü korur, silme ve ekleme atlanmaz', () => {
  const tasks = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), version: 'v' + i }));
  const updated = tasks.with(5000, { ...tasks[5000], task: 'Değişti' });
  const changes = createPersistenceChangeSet({ tasks }, { tasks: updated });
  assert.deepEqual(changes.taskUpserts, [updated[5000]]);
  assert.deepEqual(changes.taskDeletes, []);
  const untouched = { [Symbol.iterator]() { assert.fail('Sürüm varken dizin kurulmamalı'); } };
  assert.deepEqual(hydrateKnownVersions(changes, { tasks: untouched }).taskUpserts, changes.taskUpserts);
  const mixed = createPersistenceChangeSet({ tasks }, { tasks: updated.with(1, { id: 'yeni' }).reverse() });
  assert.deepEqual(mixed.taskDeletes, [{ id: '1', version: 'v1' }]);
  assert.deepEqual(mixed.taskUpserts, [updated[5000], { id: 'yeni' }]);
  const hydrated = hydrateKnownVersions({ taskUpserts: [{ id: '2' }, { id: '3', version: 'eski' }], taskDeletes: ['4'] }, { tasks });
  assert.deepEqual(hydrated.taskUpserts, [tasks[2], { id: '3', version: 'eski' }]);
  assert.deepEqual(hydrated.taskDeletes, [tasks[4]]);
});

const project = (id) => ({ id, name: id, accessLevel: 'FULL' });
const task = (id, projectId) => ({
  id, projectId, task: id, plannedStart: '2026-12-28', plannedFinish: '2026-12-30', plannedDurationDays: 3, deps: []
});

test('tek görev değişince diğer projenin çizelgesi korunur, takvim ve erişim değişince yeniden değerlendirilir', () => {
  const select = createPortfolioScheduleSelector();
  const input = { projects: [project('a'), project('b')], tasks: [task('1', 'a'), task('2', 'b')], calendars: [] };
  const initial = select(input);
  assert.equal(initial.projects.b.status, 'valid');
  const changed = { ...input, tasks: [{ ...input.tasks[0], plannedDurationDays: 4 }, input.tasks[1]] };
  const next = select(changed);
  assert.deepEqual(next, buildPortfolioSchedule(changed));
  assert.notEqual(next.projects.a, initial.projects.a);
  assert.equal(next.projects.b, initial.projects.b);
  assert.notEqual(select({ ...changed, calendars: [] }).projects.b, next.projects.b);
  const partial = { ...changed, projects: [input.projects[0], { ...input.projects[1], accessLevel: 'PARTIAL' }] };
  assert.equal(select(partial).tasks['2'], undefined);
  assert.equal(select({ ...changed, unloadedTasks: { projects: [{ projectId: 'b' }] } }).projects.b.error.code, 'HISTORY_REQUIRED');
  assert.deepEqual(select(changed), buildPortfolioSchedule(changed));
});

test('sabit görev dizisi dışarıdan gelen öncülün proje denetimini atlatamaz', () => {
  const select = createPortfolioScheduleSelector();
  const input = { projects: [project('a'), project('b')], calendars: [], tasks: [
    { ...task('1', 'a'), deps: [{ predecessorId: '2', type: 'FS', lagDays: 0 }] }
  ] };
  select(input);
  const result = select({ ...input, tasks: [...input.tasks, task('2', 'b')] });
  assert.equal(result.projects.a.error.code, 'CROSS_PROJECT_DEPENDENCY');
});

test('yetki azalınca görev, öncül, temel plan ve seçim birlikte temizlenir', () => {
  const state = createInitialState({ projects: [project('a'), project('b')], tasks: [task('1', 'a'), task('2', 'b')] });
  const before = { ...state, selectedTaskId: '1', baselines: [{ id: 'x', projectId: 'a' }],
    taskBaselineSnapshots: [{ baselineId: 'x', taskId: '1' }],
    tasks: [state.tasks[0], { ...state.tasks[1], deps: [{ predecessorId: '1' }] }] };
  const next = appStateReducer(before, { type: 'data/apply-changes', changes: {
    projectUpserts: [{ ...project('a'), accessLevel: 'PARTIAL' }], taskUpserts: [state.tasks[0]]
  } });
  assert.deepEqual(next.tasks.map((t) => t.id), ['2']);
  assert.deepEqual(next.tasks[0].deps, []);
  assert.deepEqual(next.taskBaselineSnapshots, []);
  assert.equal(next.selectedTaskId, null);
});

test('liste taramasında Türkçe arama bir kez hazırlanır ve her sütun kendi süzgecini dışarıda bırakır', async () => {
  const { createTaskTableMatcher, taskTableFacetValues } = await import('../src/features/tasks/taskTableFacets.js');
  const { quickFilterCount } = await import('../src/features/tasks/taskQuickFilters.js');
  let reads = 0;
  const state = {
    search: { toString() { reads += 1; return '  IŞIK  '; } },
    filters: { task: 'İŞ', proje: ['a'], priority: [] }
  };
  const tasks = [
    { task: 'Işık işi', projectId: 'a', priority: 'high' },
    { task: 'Işık işi', projectId: 'b', priority: 'high' },
    { task: 'Işık', projectId: 'a', priority: 'high' },
    { task: 'İş', projectId: 'a', priority: 'high' }
  ];
  assert.deepEqual(tasks.filter(createTaskTableMatcher(state)), [tasks[0]]);
  assert.equal(reads, 1);
  assert.deepEqual([...taskTableFacetValues(tasks, state, 'proje')], ['a', 'b']);
  assert.equal(reads, 2);
  assert.equal(quickFilterCount({ key: 'priority', value: 'high' }, tasks, state), 1);
  assert.equal(reads, 3);
  assert.deepEqual(tasks.filter(createTaskTableMatcher(state, 'task')), [tasks[0], tasks[2]]);
  assert.deepEqual(tasks.filter(createTaskTableMatcher({ search: 'iş', filters: { proje: ['b'] } })), [tasks[1]]);
});
