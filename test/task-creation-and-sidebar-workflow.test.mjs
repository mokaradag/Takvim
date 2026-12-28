import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { mountComponent } from './helpers/clientComponentHarness.mjs';
import { createMockRepository } from '../src/data/mock/createMockRepository.js';

const providerUrl = new URL('../src/state/AppStateProvider.jsx', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === providerUrl) return { url: providerUrl, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});
const { AppStateProvider } = await import(providerUrl);

import {
  DEFAULT_SIDEBAR_PREFERENCE,
  SIDEBAR_PREFERENCE_KEY,
  readSidebarPreference,
  writeSidebarPreference
} from '../src/components/shell/sidebarPreference.js';
import { executeTaskCreation } from '../src/state/taskCreationPolicy.js';

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    value: (key) => values.get(key)
  };
}

test('kenar çubuğu ilk kullanımda sabit ve açık başlar, tercih güvenle saklanır', () => {
  assert.deepEqual(readSidebarPreference(memoryStorage()), DEFAULT_SIDEBAR_PREFERENCE);
  assert.deepEqual(readSidebarPreference(memoryStorage({ [SIDEBAR_PREFERENCE_KEY]: '{bozuk' })), {
    pinned: true,
    collapsed: false
  });

  const storage = memoryStorage();
  writeSidebarPreference({ pinned: false, collapsed: true }, storage);
  assert.deepEqual(JSON.parse(storage.value(SIDEBAR_PREFERENCE_KEY)), { pinned: false, collapsed: true });
  assert.deepEqual(readSidebarPreference(storage), { pinned: false, collapsed: true });
  assert.deepEqual(readSidebarPreference(memoryStorage({
    [SIDEBAR_PREFERENCE_KEY]: JSON.stringify({ pinned: true, collapsed: true })
  })), { pinned: true, collapsed: false });
});

test('localStorage özelliğine erişim reddedilirse varsayılan tercih güvenle döner', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Erişim reddedildi.', 'SecurityError');
    }
  });
  try {
    assert.deepEqual(readSidebarPreference(), DEFAULT_SIDEBAR_PREFERENCE);
    assert.doesNotThrow(() => writeSidebarPreference({ pinned: false, collapsed: true }));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('yeni görev düğmesi yalnızca taslak açar, kalıcı yazma Kaydet eylemine aittir', () => {
  const newTask = read('src/features/task-detail/useNewTask.jsx');
  const provider = read('src/state/AppStateProvider.jsx');
  const detailOverlay = read('src/features/task-detail/TaskDetailOverlay.jsx');
  const drawer = read('src/features/task-detail/TaskDrawer.jsx');
  const composer = read('src/features/task-detail/TaskComposer.jsx');

  // Başlık boş açılır: varsayılan bir ad, yazılmadan kaydedilebilirdi.
  assert.match(newTask, /return beginTaskDraft\(\{ task: '', \.\.\.input, projectId \}\);/);
  assert.doesNotMatch(newTask, /addTask\(/);

  const draftStart = provider.indexOf('const beginTaskDraft');
  const draftEnd = provider.indexOf('const updateTaskDraft', draftStart);
  const saveStart = provider.indexOf('const saveTaskDraft');
  const saveEnd = provider.indexOf('/**\n   * Tekrarlayan görev serisini', saveStart);
  assert.ok(draftStart >= 0 && draftEnd > draftStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart);
  assert.doesNotMatch(provider.slice(draftStart, draftEnd), /persistence\.mutate/);
  assert.match(provider.slice(saveStart, saveEnd), /persistence\.mutate/);
  assert.match(provider, /resolveTaskCreationAccess\(stateRef\.current, task\.projectId\)/);
  assert.match(provider, /creation\.ok \? creation\.scope : null/);
  assert.match(provider, /withCompletionStamp\(draftState, draft\.task\.id, \{ \.\.\.draft\.task, \.\.\.input \}\)/);
  const activeDraftCheck = provider.indexOf("String(taskCreationDraftRef.current?.task?.id || '') !== String(draft.task.id)", saveStart);
  const draftClear = provider.indexOf('taskCreationDraftRef.current = null;', activeDraftCheck);
  assert.ok(activeDraftCheck > saveStart && draftClear > activeDraftCheck);

  assert.match(detailOverlay, /const canManageDraft = creationScope === 'FULL' \|\| creationScope === 'ASSIGNMENT'/);
  assert.match(detailOverlay, /canChooseWbs=\{Boolean\(creationScope\) && creationScope !== 'ASSIGNMENT'\}/);

  assert.match(drawer, /const primaryAction = \(wbsId = local\.wbsId\) => onSave\?\.\(/);
  assert.match(drawer, /'Kaydet'/);
  assert.match(composer, /onClick=\{\(\) => submit\(onSave\)\}/);
  for (const source of [drawer, composer]) assert.doesNotMatch(source, /'Tamam'/);
});

test('taslak sıfırlama onayı reddedilince sağlayıcı görevi değiştirmez', async (t) => {
  const repository = createMockRepository({
    projects: [{ id: 'p1', name: 'Proje', accessLevel: 'FULL' }],
    tasks: [], wbs: [], people: [], calendars: [], baselines: [], taskBaselineSnapshots: []
  });
  let writes = 0;
  const commit = repository.commitChanges.bind(repository);
  repository.commitChanges = (...args) => { writes++; return commit(...args); };
  const previousWindow = globalThis.window;
  let confirmations = 0;
  globalThis.window = { confirm() { confirmations++; return false; } };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const view = mountComponent(AppStateProvider, { repository });
  t.after(() => view.unmount());
  await setImmediate();
  view.render();
  const created = await view.output.props.value.actions.beginTaskDraft({
    projectId: 'p1', task: 'Tamamlanmış taslak', status: 'done', progress: 100,
    actualStart: '2026-09-07', actualFinish: '2026-09-10'
  });
  assert.equal(created.ok, true, created.error?.message);
  view.render();
  const before = structuredClone(view.output.props.value.taskCreationDraft);
  const result = await view.output.props.value.actions.updateTaskDraft(created.value.id, { status: 'todo' });
  view.render();
  assert.deepEqual(result, { ok: false, cancelled: true });
  assert.equal(confirmations, 1);
  assert.deepEqual(view.output.props.value.taskCreationDraft, before);
  assert.equal(writes, 0);
});

test('kaydedilmemiş görev taslağı başka göreve ya da projeye geçerken sorulmadan düşmez', async (t) => {
  const repository = createMockRepository({
    projects: ['p1', 'p2'].map((id) => ({ id, name: id, accessLevel: 'FULL' })),
    tasks: ['a', 'b', 'c'].map((id) => ({ id, task: id, projectId: 'p1', status: 'todo', deps: [], assigneeIds: [] })),
    wbs: [], people: [], calendars: [], baselines: [], taskBaselineSnapshots: []
  });
  const previousWindow = globalThis.window;
  const answers = [false, true, false];
  let asked = 0;
  globalThis.window = { confirm() { asked += 1; return answers.shift(); } };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const view = mountComponent(AppStateProvider, { repository });
  t.after(() => view.unmount());
  await setImmediate();
  view.render();
  const value = () => { view.render(); return view.output.props.value; };
  await value().actions.openTask('a');
  await value().actions.openTask('b');
  assert.equal(value().selectedTaskId, 'b');
  assert.equal(asked, 0, 'taslak yokken soru sorulmaz');

  const release = value().actions.registerTaskEditorDraft(() => true);
  assert.deepEqual(await value().actions.openTask('c'), { ok: false, cancelled: true });
  assert.equal(value().selectedTaskId, 'b');
  assert.equal((await value().actions.openTask('b')).ok, true);
  assert.equal(asked, 1, 'aynı görev yeniden açılırken soru sorulmaz');
  assert.equal((await value().actions.openTask('c')).ok, true);
  value().actions.selectWorkspace('p2');
  assert.equal(value().selectedTaskId, 'c');
  assert.equal(value().workspaceMode, 'portfolio');
  release?.();
  value().actions.selectWorkspace('p2');
  assert.equal(value().workspaceMode, 'project');
  assert.equal(asked, 3);
});

test('Kapsamlı Kipte tercih ve proje sonradan değişse de Kaydet gösterilen ve düzenlenen tarihleri korur', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T09:00:00Z') });
  const storage = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => {
    if (storage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = storage;
  });
  const repository = createMockRepository({
    projects: [{ id: 'p1', name: 'Birinci proje' }, { id: 'p2', name: 'İkinci proje' }],
    tasks: [{ id: 'eski', projectId: 'p1', task: 'Önceki görev', plannedStart: '2026-10-14', plannedFinish: '2026-10-19', targetFinish: '2026-10-21' }],
    wbs: [], people: [], calendars: [], baselines: [], taskBaselineSnapshots: []
  });
  const view = mountComponent(AppStateProvider, { repository });
  t.after(() => view.unmount());
  await setImmediate();
  view.render();
  const state = () => view.output.props.value;
  assert.equal(state().defaultTaskFinishOffset, 0);
  state().setDefaultTaskFinishOffset(3);
  view.render();
  const draft = await state().actions.beginTaskDraft({ projectId: 'p1' });
  assert.deepEqual([draft.value.plannedStart, draft.value.plannedFinish, draft.value.targetFinish],
    ['2026-12-02', '2026-12-05', '2026-12-05']);
  await state().actions.updateTaskDraft(draft.value.id, { plannedFinish: '2026-12-04', targetFinish: '2026-12-08' });
  await state().actions.updateTaskDraft(draft.value.id, { projectId: 'p2' });
  state().setDefaultTaskFinishOffset(7);
  view.render();
  const saved = await state().actions.saveTaskDraft({ task: 'Kaydedilen taslak' });
  assert.equal(saved.ok, true, saved.error?.message);
  assert.equal(saved.value.projectId, 'p2');
  assert.deepEqual([saved.value.plannedStart, saved.value.plannedFinish, saved.value.targetFinish],
    ['2026-12-02', '2026-12-04', '2026-12-08']);
  const next = await state().actions.beginTaskDraft({ projectId: 'p2' });
  assert.equal(next.value.plannedFinish, '2026-12-09');
  view.render();
  assert.equal(state().tasks.find(({ id }) => id === 'eski').targetFinish, '2026-10-21');
});

test('açıkça temizlenen proje başka bir projeye düşmeden reddedilir', async () => {
  let mutateCalls = 0;
  const result = await executeTaskCreation({
    state: {
      projects: [{ id: 'p1', name: 'Proje', accessLevel: 'FULL' }],
      assignableProjects: [],
      tasks: [],
      wbs: [],
      calendars: [],
      people: [],
      workspaceMode: 'portfolio'
    },
    input: { projectId: null, task: 'Projesiz görev' },
    id: 'draft-explicitly-cleared',
    async mutate() {
      mutateCalls += 1;
      return { ok: true };
    }
  });

  assert.equal(result.result.ok, false);
  assert.equal(result.result.error.code, 'PROJECT_REQUIRED');
  assert.equal(result.result.error.field, 'projectId');
  assert.equal(mutateCalls, 0);
});

test('hesap menüsü sayfaları, temayı ve çıkışı sıralar; üst çubuk yinelenen denetimleri taşımaz', () => {
  const shell = read('src/components/shell/AppShell.jsx');
  const panel = read('src/components/shell/SidebarUserPanel.jsx');
  const css = read('src/app/styles/shell.css');
  const globals = read('src/app/globals.css');

  assert.doesNotMatch(shell, /QuickActions/);
  const order = ['...pages.map(', 'onSelect: onToggleTheme', 'onSelect: signOut'].map((part) => panel.indexOf(part));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
  assert.match(panel, /note="MERGEN Rota · Sürüm 1\.0"/);
  assert.doesNotMatch(panel, /Kapsamlı Kip<\/div>/);

  assert.match(shell, /sidebar-is-\$\{sidebarPinned \? 'pinned' : 'unpinned'\}/);
  // Daraltılmış ray genişliği tek belirteçten gelir; simge merkezi bu genişlikten hesaplanır.
  assert.match(globals, /--rail-w: 64px;/);
  assert.match(css, /\.app\.sidebar-is-collapsed,\n\.app\.sidebar-is-unpinned \{ grid-template-columns: var\(--rail-w\) minmax\(0, 1fr\); \}/);
  assert.match(css, /\.sidebar-is-unpinned \.sidebar:hover/);
  assert.match(panel, /sidebar-pin-button/);
  // Kenar çubuğu amblemi korunur ama dönmez: eski dönen .hept-sidebar katmanı yerine
  // statik kontur bileşeni aynı sol alt köşede durur.
  assert.doesNotMatch(globals + css, /\.hept-sidebar/);
  assert.match(shell, /<HeptagonContour variant="sidebar"/);
});

test('Bilgin açılışında kapanış beklerken yazılan taslak reddedilirse görev seçimi kalır', async t => {
  const repository = createMockRepository({
    projects: [{ id: 'p1', name: 'Proje', accessLevel: 'FULL' }],
    tasks: [{ id: 'a', task: 'İş', projectId: 'p1', status: 'todo', deps: [], assigneeIds: [] }],
    wbs: [], people: [], calendars: [], baselines: [], taskBaselineSnapshots: []
  });
  const eski = globalThis.window;
  let soruldu = 0;
  globalThis.window = { confirm() { soruldu++; return false; } };
  t.after(() => { if (eski) globalThis.window = eski; else delete globalThis.window; });
  const view = mountComponent(AppStateProvider, { repository });
  t.after(() => view.unmount());
  await setImmediate();
  const value = () => { view.render(); return view.output.props.value; };
  await value().actions.openTask('a');
  const { closeTask, registerTaskEditorDraft } = value().actions;
  const bekleyen = closeTask({ keepOnFailure: true, isCurrent: () => true });
  const birak = registerTaskEditorDraft(() => true);
  assert.deepEqual(await bekleyen, { ok: false, cancelled: true });
  assert.equal(value().selectedTaskId, 'a');
  assert.equal(soruldu, 1);
  birak();
  assert.equal((await closeTask({ keepOnFailure: true })).ok, true);
  assert.equal(value().selectedTaskId, null);
  const draft = await value().actions.beginTaskDraft({ projectId: 'p1' });
  await value().actions.updateTaskDraft(draft.value.id, { task: 'Korunacak çalışma' });
  assert.equal((await closeTask({ keepOnFailure: true })).cancelled, true);
  assert.equal(soruldu, 2);
  assert.equal(value().taskCreationDraft.task.task, 'Korunacak çalışma');
});
