import assert from 'node:assert/strict';
import test from 'node:test';
import { createPersistenceChangeSet, createStateMutationOrchestrator, hydrateKnownVersions } from '../src/state/persistence.js';
import { createMockRepository } from '../src/data/mock/createMockRepository.js';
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
  const cached = select(changed);
  assert.equal(cached.projects.b.status, 'valid');
  assert.equal(select(changed).projects.b, cached.projects.b);
  assert.equal(select({ ...changed, unloadedTasks: { projects: [{ projectId: 'b' }] } }).projects.b.error.code, 'HISTORY_REQUIRED');
  assert.deepEqual(select(changed), buildPortfolioSchedule(changed));
  input.projects[1].accessLevel = 'PARTIAL';
  assert.equal(select(changed).tasks['2'], undefined);
});

test('sabit görev dizisi dışarıdan gelen öncülün proje denetimini atlatamaz', () => {
  const select = createPortfolioScheduleSelector();
  const input = { projects: [project('a'), project('b')], calendars: [], tasks: [
    task('2', 'a'), { ...task('1', 'a'), deps: [{ predecessorId: '2', type: 'FS', lagDays: 0 }] }
  ] };
  const initial = select(input);
  assert.equal(initial.projects.a.status, 'valid');
  assert.equal(select(input).projects.a, initial.projects.a);
  const result = select({ ...input, tasks: [...input.tasks, task(2, 'b')] });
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

test('portföy hesabı doğrudan dizi eşlemesine verildiğinde sıra numarasından etkilenmez', () => {
  const input = { projects: [project('a')], tasks: [task('1', 'a')] };
  const expected = buildPortfolioSchedule(input);
  assert.equal(expected.projects.a.status, 'valid');
  assert.deepEqual([input, input].map(buildPortfolioSchedule), [expected, expected]);
});

test('proje takvimi değişince, görev eklenince veya son görev silinince bitiş yeniden hesaplanır', () => {
  const calendars = [
    { id: 'hafta-ici', workingDays: [1, 2, 3, 4, 5], holidays: [] },
    { id: 'her-gun', workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] }
  ];
  const input = { calendars, projects: [{ ...project('a'), calendarId: 'hafta-ici' }], tasks: [
    task('1', 'a'), { ...task('2', 'a'), plannedStart: '2026-12-31', plannedFinish: '2027-01-04',
      deps: [{ predecessorId: '1', type: 'FS', lagDays: 0 }] }
  ] };
  const fewer = { ...input, tasks: input.tasks.slice(0, 1) };
  const different = { ...input, projects: [{ ...input.projects[0], calendarId: 'her-gun' }] };
  for (const [before, after] of [[input, different], [input, fewer], [fewer, input]]) {
    const select = createPortfolioScheduleSelector();
    const cached = select(before).projects.a;
    assert.equal(cached.status, 'valid');
    assert.equal(select(before).projects.a, cached);
    const expected = buildPortfolioSchedule(after);
    assert.notEqual(expected.projects.a.projectFinish, cached.projectFinish);
    assert.deepEqual(select(after), expected);
  }
});

test('Demo kaydında metin kimliği silinip sayısal kimlik eklenince geçerli öncül ve erken başlangıç korunur', async () => {
  const repository = createMockRepository({ projects: [project('a'), project('b')], tasks: [task('7', 'a')] });
  let state = createInitialState(await repository.loadSnapshot());
  const persistence = createStateMutationOrchestrator({
    repository, getState: () => state,
    applyStateAction(action) { state = appStateReducer(state, action); return state; }
  });
  const result = await persistence.commitChanges('task/save-draft', {
    taskDeletes: ['7'], taskUpserts: [task(7, 'b'), {
      ...task(8, 'b'), deps: [{ predecessorId: 7, type: 'FS', lagDays: 0 }]
    }]
  });
  assert.equal(result.ok, true, result.error?.message);
  const reloaded = createInitialState(await repository.loadSnapshot());
  assert.equal(state.tasks.find((item) => item.id === 8).deps[0].predecessorId, 7);
  assert.equal(buildPortfolioSchedule(state).tasks[8].earlyStart, '2026-12-31');
  assert.deepEqual(buildPortfolioSchedule(state), buildPortfolioSchedule(reloaded));
});

test('başka projeye taşınan görevin eski ardılından yalnız geçersiz bağ kaldırılır', () => {
  const state = createInitialState({ projects: [project('a'), project('b')], tasks: [
    task('1', 'a'), task('3', 'a'), { ...task('2', 'a'), deps: ['1', '3'].map((predecessorId) => ({ predecessorId, type: 'FS', lagDays: 0 })) }
  ] });
  const next = appStateReducer(state, { type: 'data/apply-changes',
    changes: { taskUpserts: [{ ...state.tasks[0], projectId: 'b' }] } });
  assert.deepEqual(next.tasks.find((item) => item.id === '2').deps.map((dep) => dep.predecessorId), ['3']);
  assert.equal(buildPortfolioSchedule(next).projects.a.status, 'valid');
});

test('sayısal görev taşınınca eski bağ silinir ve yalnız kendi fotoğraf kimliği korunur', () => {
  const avatar = { name: 'Deniz Kaya', employeeNo: '401' };
  const before = createInitialState({ projects: [project('a'), project('b')], tasks: [
    { ...task(7, 'a'), assigneeAvatarIdentities: [avatar] },
    { ...task(8, 'a'), deps: [{ predecessorId: 7, type: 'FS', lagDays: 0 }] }
  ] });
  const move = (id) => appStateReducer(before, { type: 'data/apply-changes', changes: {
    taskUpserts: [{ ...task(id, 'b'), assigneeDisplayNames: [avatar.name] }]
  } });
  const moved = move(7);
  assert.deepEqual(moved.tasks.find((item) => item.id === 8).deps, []);
  assert.deepEqual(moved.tasks.find((item) => item.id === 7).assigneeAvatarIdentities, [avatar]);
  const added = move('7');
  assert.equal(added.tasks.find((item) => item.id === 8).deps[0].predecessorId, 7);
  assert.equal(added.tasks.find((item) => item.id === '7').assigneeAvatarIdentities, undefined);
});
