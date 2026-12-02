import assert from 'node:assert/strict';
import test from 'node:test';
import { taskCreationDates, normalizeTaskFinishOffset } from '../src/domain/calendar/taskCreationDates.js';
import { createInitialState, createNewTask } from '../src/state/appState.js';
import { executeTaskCreation } from '../src/state/taskCreationPolicy.js';
import { buildPortfolioSchedule } from '../src/state/selectors/scheduleSelectors.js';
import { createRecurringTasks } from '../src/state/recurringTaskCreation.js';
import { readTaskFinishOffset, subscribeToTaskFinishOffset, taskCreationPreferenceKey, writeTaskFinishOffset } from '../src/state/taskCreationPreference.js';
import { memoryStorage } from './helpers/actualStack.mjs';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';

const { SimpleModePanel } = await import('../src/features/simple/SimpleModePanel.jsx');

const projects = [
  { id: 'proje', name: 'Proje A', calendarId: 'takvim', accessLevel: 'FULL' },
  { id: 'diger', name: 'Proje B', accessLevel: 'FULL' }
];
const calendar = {
  id: 'takvim', timezone: 'America/Los_Angeles', workingDays: [2, 4],
  holidays: [{ date: '2026-12-01', name: 'Özel tatil' }]
};
const people = [{ id: '10', employeeNo: '10', name: 'Ayşe Yılmaz' }];
const wbs = projects.map((project) => ({ id: `kok-${project.id}`, projectId: project.id, parentId: null, code: '1', name: 'Kök' }));

test('takvim günü farkı hafta sonunu, ayı, yılı ve artık günü doğru geçer', () => {
  assert.throws(() => taskCreationDates({ offset: 3 }), /referenceDate/);
  for (const [referenceDate, offset, finish] of [
    ['2026-12-02', undefined, '2026-12-02'],
    ['2026-12-02', 3, '2026-12-05'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-02-29', 7, '2028-03-07']
  ]) {
    assert.deepEqual(taskCreationDates({ referenceDate, offset }), {
      plannedStart: referenceDate, plannedFinish: finish, targetFinish: finish
    });
  }
});

test('gece yarısında proje ve göreve özel takvimin günü uygulanır, tatildeki normal görev bir gün sürer', () => {
  const state = createInitialState({ projects, calendars: [calendar], people, wbs, tasks: [] });
  const instant = new Date('2026-12-01T21:20:00Z');
  const defaultZone = createNewTask(state, instant, 'varsayilan', projects[1]);
  const projectTask = createNewTask(state, instant, 'tatil', projects[0]);
  const customZone = createNewTask(state, instant, 'özel', projects[1], { calendarId: calendar.id, offset: 1 });
  assert.equal(defaultZone.plannedStart, '2026-12-02');
  assert.equal(projectTask.plannedStart, '2026-12-01');
  assert.equal(projectTask.plannedFinish, '2026-12-01');
  assert.equal(projectTask.targetFinish, '2026-12-01');
  assert.equal(projectTask.plannedDurationDays, 1);
  assert.equal(Boolean(projectTask.milestone), false);
  assert.deepEqual([customZone.plannedStart, customZone.plannedFinish], ['2026-12-01', '2026-12-02']);
  const schedule = buildPortfolioSchedule({ ...state, tasks: [projectTask] });
  assert.equal(schedule.tasks.tatil.durationDays, 1);
  assert.equal(projectTask.plannedStart, '2026-12-01');
});

test('bitiş farkı hesaplara ve veri kipine göre ayrılır, sıfırlama ve bozuk değerler güvenlidir', () => {
  const storage = memoryStorage();
  const key = (id, dataMode) => taskCreationPreferenceKey({ currentUser: { id }, session: { dataMode } });
  const actual = key('10', 'actual');
  const other = key('20', 'actual');
  const demo = key('10', 'demo');
  assert.equal(readTaskFinishOffset(actual, storage), 0);
  writeTaskFinishOffset(actual, 7, storage);
  assert.equal(readTaskFinishOffset(actual, storage), 7);
  assert.equal(readTaskFinishOffset(other, storage), 0);
  assert.equal(readTaskFinishOffset(demo, storage), 0);
  assert.equal(readTaskFinishOffset(null, storage), 0);
  writeTaskFinishOffset(actual, 0, storage);
  assert.equal(readTaskFinishOffset(actual, storage), 0);
  for (const raw of ['-1', '2.5', '31', '1e999', 'null', '"7"', '[7]', '{']) {
    storage.setItem(actual, raw);
    assert.equal(readTaskFinishOffset(actual, storage), 0);
  }
  assert.equal(normalizeTaskFinishOffset(Infinity), 0);
  assert.equal(normalizeTaskFinishOffset(30), 30);
});

test('diğer sekmeler yalnızca etkin hesap ve kipin bitiş tercihini günceller', () => {
  const browser = Object.assign(new EventTarget(), { localStorage: memoryStorage() });
  const key = taskCreationPreferenceKey({ currentUser: people[0], session: { dataMode: 'actual' } });
  const unrelated = taskCreationPreferenceKey({ currentUser: people[0], session: { dataMode: 'demo' } });
  const readings = [];
  const sendStorageEvent = (changedKey, storageArea = browser.localStorage) => {
    browser.dispatchEvent(Object.assign(new Event('storage'), { key: changedKey, storageArea }));
  };
  writeTaskFinishOffset(key, 7, browser.localStorage);
  const unsubscribe = subscribeToTaskFinishOffset(key, (offset) => readings.push(offset), browser);
  sendStorageEvent(unrelated);
  sendStorageEvent(key, memoryStorage());
  writeTaskFinishOffset(key, 0, browser.localStorage);
  sendStorageEvent(key);
  writeTaskFinishOffset(key, 3, browser.localStorage);
  sendStorageEvent(key);
  browser.localStorage.removeItem(key);
  sendStorageEvent(key);
  writeTaskFinishOffset(key, 4, browser.localStorage);
  sendStorageEvent(key);
  browser.localStorage.removeItem(key);
  sendStorageEvent(null);
  unsubscribe();
  sendStorageEvent(key);
  assert.deepEqual(readings, [7, 0, 3, 0, 4, 0]);
});

test('takvimden verilen tarihler, açık bırakılan alanlar ve kilometre taşı tercih yüzünden değişmez', async () => {
  const state = createInitialState({ projects, calendars: [calendar], people, wbs, tasks: [] });
  const input = {
    projectId: 'proje', task: 'Takvimden açılan görev', plannedStart: '2026-12-05',
    plannedFinish: '2026-12-05', targetFinish: null, milestone: true
  };
  const { created } = await executeTaskCreation({
    state, input, id: 'yeni', offset: 7,
    mutate: async (_operation, action) => ({ ok: true, value: { taskUpserts: [action().task] } })
  });
  assert.deepEqual([created.plannedStart, created.plannedFinish, created.targetFinish, created.milestone],
    ['2026-12-05', '2026-12-05', null, true]);
  const { created: withOffset } = await executeTaskCreation({
    state, input: { projectId: 'proje', plannedStart: '2026-12-05' }, id: 'yeni', offset: 3,
    mutate: async (_operation, action) => ({ ok: true, value: { taskUpserts: [action().task] } })
  });
  assert.equal(withOffset.plannedFinish, '2026-12-08');
  assert.equal(created.plannedDurationDays, 0);
});

test('dar sorumlu kapsamı açık tarihleri korur ve eksik tarihleri proje takviminden tamamlar', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T21:20:00Z') });
  const { created, scope } = await executeTaskCreation({
    state: {
      projects: [{ ...projects[0], accessLevel: 'PARTIAL' }], calendars: [calendar], wbs,
      tasks: [{ projectId: 'proje', isCurrentUserAssignee: true }], currentUser: people[0]
    },
    input: { projectId: 'proje', plannedStart: null, plannedFinish: '2026-12-07', targetFinish: null },
    id: 'yeni', offset: 3,
    mutate: async (_operation, action) => ({ ok: true, value: { taskUpserts: [action().task] } })
  });
  assert.equal(scope, 'ASSIGNEE_CREATE');
  assert.deepEqual([created.plannedStart, created.plannedFinish, created.targetFinish],
    ['2026-12-01', '2026-12-07', '2026-12-04']);
});

test('yineleme üretimi şablon tarihlerini kullanır ve görev tercihinden bağımsızdır', () => {
  const template = {
    id: 'sablon', task: 'Günlük kontrol', projectId: 'diger', wbsId: 'kok-diger',
    plannedStart: '2026-12-01', plannedFinish: '2026-12-01', targetFinish: '2026-12-01',
    plannedDurationDays: 1, recurrence: 'FREQ=DAILY;COUNT=3'
  };
  const state = createInitialState({ projects, calendars: [calendar], people, wbs, tasks: [template] });
  const occurrences = createRecurringTasks({ ...state, defaultTaskFinishOffset: 30 }, template);
  assert.deepEqual(occurrences.map(({ plannedStart, plannedFinish, targetFinish }) => [plannedStart, plannedFinish, targetFinish]), [
    ['2026-12-02', '2026-12-02', '2026-12-02'],
    ['2026-12-03', '2026-12-03', '2026-12-03']
  ]);
});

test('Temel Kip önceden gösterilen planı ve elle değiştirilen termini proje değişiminden sonra korur', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T21:20:00Z') });
  const writes = [];
  const state = {
    projects, calendars: [calendar], people, wbs, tasks: [], currentUser: people[0],
    canCreateProjects: false, defaultTaskFinishOffset: 3,
    actions: {
      addTask: async (input) => { writes.push(input); return { ok: true, value: { id: 'yeni' } }; },
      closeTask: async () => ({ ok: true })
    }
  };
  globalThis[CLIENT_STATE] = state;
  const view = mountComponent(SimpleModePanel, {});
  t.after(() => { view.unmount(); delete globalThis[CLIENT_STATE]; });
  const control = (match) => {
    const element = findElement(view.output, match);
    assert.ok(element, 'İlgili hızlı giriş alanı bulunmalıdır.');
    return element;
  };
  const due = () => control((node) => node.type?.name === 'DateInput');
  assert.equal(due().props.value, '2026-12-04');
  due().props.onChange('2026-12-06');
  control((node) => node.props?.searchPlaceholder === 'Proje kodu, adı veya türüyle ara').props.onChange('diger');
  control((node) => node.props?.placeholder === 'Yapılacak işi yazın').props.onChange({ target: { value: 'Deneme görevi' } });
  control((node) => node.props?.['aria-label'] === 'Sorumlu ara').props.onChange({ target: { value: 'Ayşe' } });
  view.render();
  control((node) => node.type?.name === 'PersonChoice').props.onToggle(people[0].id);
  view.render();
  assert.equal(due().props.value, '2026-12-06');
  await control((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].projectId, 'diger');
  assert.deepEqual([writes[0].plannedStart, writes[0].plannedFinish, writes[0].targetFinish],
    ['2026-12-01', '2026-12-04', '2026-12-06']);
});

test('Temel Kip elle düzenlenmeyen planı proje, takvim ve iş günü değiştiğinde tazeler', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date('2026-12-01T21:20:00Z') });
  const originalDocument = globalThis.document;
  globalThis.document = new EventTarget();
  globalThis[CLIENT_STATE] = {
    projects, calendars: [calendar], people, wbs, tasks: [], currentUser: people[0],
    canCreateProjects: false, defaultTaskFinishOffset: 3, actions: {}
  };
  const view = mountComponent(SimpleModePanel, {});
  t.after(() => {
    view.unmount();
    globalThis.document = originalDocument;
    delete globalThis[CLIENT_STATE];
  });
  const due = () => findElement(view.output, (node) => node.type?.name === 'DateInput').props.value;
  const select = () => findElement(view.output, (node) => node.props?.searchPlaceholder === 'Proje kodu, adı veya türüyle ara').props.onChange;

  assert.equal(due(), '2026-12-04');
  select()('diger');
  view.render();
  assert.equal(due(), '2026-12-05');
  globalThis[CLIENT_STATE].projects = [projects[0], { ...projects[1], calendarId: calendar.id }];
  view.render();
  assert.equal(due(), '2026-12-04');
  t.mock.timers.tick(11 * 60 * 60 * 1000);
  view.render();
  assert.equal(due(), '2026-12-05');
});
