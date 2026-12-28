/**
 * Uzun süre önce bitmiş görevler açılışta ayrılır, istenince yüklenir.
 *
 * Ayırma yetki kararından SONRA yapılır, sayısı bildirilir ve bütün geçmişe
 * dayanan işlemler (rapor, proje sayfaları, dışa aktarma) eksik listeyle çalışmaz.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import test from 'node:test';

import { button, click, enter, mountDom } from './helpers/clientDomHarness.mjs';
import { createActualStack, DEFAULT_CALENDAR_ID } from './helpers/actualStack.mjs';
import { businessDate } from '../src/domain/calendar/businessDate.js';
import { appStateReducer, createLoadingState } from '../src/state/appState.js';
import { createDataReloadOperation, dataReloadSingleFlightOptions } from '../src/state/dataReloadLifecycle.js';
import { createDataRefreshRequestGuard } from '../src/state/dataRefreshSafety.js';

const { OldTasksNotice } = await import('../src/components/shell/OldTasksNotice.jsx');
const { ProjectExportMenu } = await import('../src/components/shell/ProjectExportMenu.jsx');
const { CommandPalette } = await import('../src/components/shell/CommandPalette.jsx');

const ACTOR = 910001;
const OTHER = 910002;
const id = (number) => `c0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const dayAgo = (count) => new Date(Date.parse(`${businessDate()}T00:00:00Z`) - count * 86400000).toISOString().slice(0, 10);
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });

/** Eski bitmiş `count` görev ile her biri başka nedenle yüklü kalması gereken görevler. */
function seed(count, access = 'FULL') {
  const old = { Status: 'done', ActualFinish: dayAgo(400), Progress: 100 };
  const task = (number, fields) => ({ TaskId: id(number), ProjectId: id(1), WbsId: id(5), Title: `Görev ${number}`, CreatedBySicil: OTHER, ...fields });
  return {
    calendars: [{ CalendarId: DEFAULT_CALENDAR_ID, Name: 'Takvim', IsDefault: 1, IsActive: 1 }],
    people: [ACTOR, OTHER].map((Sicil) => ({ Sicil, DisplayName: `Kişi ${Sicil}` })),
    projects: [{ ProjectId: id(1), ProjectName: 'Uzun proje', SourceType: 'MANUAL', LeadSicil: OTHER, CalendarId: DEFAULT_CALENDAR_ID }],
    projectAccess: access ? [{ ProjectId: id(1), Sicil: ACTOR, AccessLevel: access }] : [],
    wbs: [{ WbsId: id(5), ProjectId: id(1), Code: '1', Name: 'Kök' }],
    tasks: [
      ...Array.from({ length: count }, (_, index) => task(1000 + index, old)),
      task(10, { Status: 'planned' }),
      task(11, { ...old, ActualFinish: dayAgo(365) }),
      task(12, { ...old, ActualFinish: null }),
      task(13, { ...old, Status: 'in-progress' }),
      task(14, { ...old, RecurrenceRule: 'weekly' }),
      task(15, { ...old, RecurrenceParentTaskId: id(14) }),
      task(16, old),
      task(17, old)
    ],
    taskDependencies: [{ ProjectId: id(1), TaskId: id(17), PredecessorTaskId: id(16) }]
  };
}

async function snapshot(headers = {}) {
  const { GET } = await import('../src/app/api/mergen-rota/snapshot/route.js');
  const response = await GET(new Request('http://localhost/api/mergen-rota/snapshot', { headers }));
  assert.equal(response.status, 200);
  return response.json();
}
const RECENT = { 'x-mergen-rota-finished-tasks': 'recent' };
const KEPT = [10, 11, 12, 13, 14, 15, 16, 17].map(id);

test('istenince eski bitmiş görevler ayrılır; süren, yinelenen ve bağlı görevler kalır', async () => {
  const stack = await createActualStack(seed(500), { sicil: ACTOR, corporateWbsSource: false });
  try {
    const recent = await snapshot(RECENT);
    assert.deepEqual(recent.tasks.map((task) => task.id).sort(), KEPT);
    assert.deepEqual(recent.unloadedTasks, { finishedBefore: dayAgo(365), projects: [{ projectId: id(1), count: 500 }] });

    // Başlığı göndermeyen istemci eksik liste almaz.
    const full = await snapshot();
    assert.equal(full.tasks.length, 508);
    assert.equal(full.unloadedTasks, undefined);
    const byId = new Map(full.tasks.map((task) => [task.id, task]));
    for (const task of recent.tasks) assert.deepEqual(task, byId.get(task.id));
    for (const key of ['projects', 'wbs', 'people']) assert.deepEqual(recent[key], full[key], key);
  } finally { await stack.dispose(); }
});

test('birikim azken görev ayrılmaz; yetkisiz kullanıcıya sayı da sızmaz', async () => {
  let stack = await createActualStack(seed(499), { sicil: ACTOR, corporateWbsSource: false });
  try {
    const body = await snapshot(RECENT);
    assert.equal(body.tasks.length, 507);
    assert.equal(body.unloadedTasks, undefined);
  } finally { await stack.dispose(); }

  stack = await createActualStack(seed(500, null), { sicil: ACTOR, corporateWbsSource: false });
  try {
    const body = await snapshot(RECENT);
    assert.deepEqual(body.tasks, []);
    assert.equal(body.unloadedTasks, undefined);
  } finally { await stack.dispose(); }
});

test('ayırma, yetki ve rehber kararlarından sonra çalışır', () => {
  const source = readFileSync(new URL('../src/server/repository/sqlAppRepository.js', import.meta.url), 'utf8');
  const query = source.split('async function loadSnapshotFrom(')[1].split('function projectSnapshotRecordsets(')[0];
  const separated = query.indexOf('INSERT #OldTasks(');
  assert.ok(separated > query.indexOf('INSERT #RequiredPartialWbs'));
  assert.ok(separated > query.indexOf('IX_Directory_Sicil ON #Directory'));
  assert.match(query, /INSERT #OldTasks\(TaskId, ProjectId\)[^;]+JOIN #VisibleTasks visible ON visible\.TaskId = t\.TaskId/);
});

test('yenileme isteği kapsamı taşır; bütün görevler gelince bildirim durumu temizlenir', async () => {
  const seen = [];
  let state = createLoadingState();
  const run = createDataReloadOperation({
    repository: { async loadSnapshot(options) {
      seen.push(options);
      return { tasks: [], session: {}, ...(options.recentTasksOnly ? { unloadedTasks: { finishedBefore: '2025-01-01', projects: [] } } : {}) };
    } },
    persistence: { flush: async () => ({ ok: true }), runSerialized: (operation) => operation() },
    getState: () => state,
    applyStateAction: (action) => { state = appStateReducer(state, action); },
    requestGuard: createDataRefreshRequestGuard()
  });
  await run({ refreshMode: 'initial', recentTasksOnly: true });
  assert.equal(state.unloadedTasks.finishedBefore, '2025-01-01');
  await run({ refreshMode: 'manual' });
  assert.equal(state.unloadedTasks, null);
  assert.deepEqual(seen, [{ refreshMode: 'initial', recentTasksOnly: true }, { refreshMode: 'manual' }]);
  // Geniş istek, süren dar yenilemeyle birleştirilip yutulmaz.
  assert.notEqual(dataReloadSingleFlightOptions('manual', { recentTasksOnly: true }).requestKey, dataReloadSingleFlightOptions('manual').requestKey);
});

const state = (load, mode = 'portfolio') => ({
  unloadedTasks: { finishedBefore: '2025-01-01', projects: [{ projectId: 'a', count: 1200 }, { projectId: 'b', count: 34 }] },
  workspace: { mode, selectedProjectId: mode === 'project' ? 'b' : null },
  actions: { loadOldTasks: load }
});

test('bildirim eksik sayıyı söyler ve istenince yükler; hata sessiz kalmaz', async (t) => {
  let calls = 0;
  const view = mountDom(OldTasksNotice, { view: 'ozet' }, state(async () => { calls += 1; return { ok: false }; }));
  t.after(view.unmount);
  assert.match(view.host.textContent, /tamamlanmış 1\.234 görev yüklenmedi; sayılara dahil değil/);
  assert.equal(calls, 0);
  click(button('Yükle'));
  assert.match(view.host.textContent, /yükleniyor/);
  await settle();
  assert.equal(calls, 1);
  assert.match(view.host.textContent, /yüklenemedi/);
  assert.ok(button('Yeniden dene'));
  view.render({ view: 'ayarlar' });
  assert.equal(view.host.textContent, '');
});

test('seçili projenin sayısı gösterilir; rapor ve proje sayfaları kendiliğinden yükler', async (t) => {
  let calls = 0;
  const view = mountDom(OldTasksNotice, { view: 'veri' }, state(async () => { calls += 1; return { ok: true }; }, 'project'));
  t.after(view.unmount);
  assert.match(view.host.textContent, /tamamlanmış 34 görev/);
  for (const page of ['rapor', 'wbs', 'yapi']) {
    calls = 0;
    view.render({ view: 'veri' });
    view.render({ view: page });
    await settle();
    assert.ok(calls >= 1, page);
  }
});

test('dışa aktarma eski görevler gelmeden dosya üretmez', async (t) => {
  const saved = [];
  const blob = globalThis.Blob;
  const { createObjectURL, revokeObjectURL } = URL;
  globalThis.Blob = class { constructor(parts) { saved.push(String(parts[0])); } };
  URL.createObjectURL = () => 'blob:sinama';
  URL.revokeObjectURL = () => undefined;
  t.after(() => { globalThis.Blob = blob; Object.assign(URL, { createObjectURL, revokeObjectURL }); });
  const task = (name) => ({ id: name, task: name, projectId: 'a', assigneeIds: [], tags: [], deps: [], status: 'done' });
  let finish;
  const load = () => new Promise((resolve) => { finish = resolve; });
  const props = { projects: [{ id: 'a', name: 'Proje' }], tasks: [task('Yeni iş')], oldTasks: { count: 1, load } };
  const view = mountDom(ProjectExportMenu, props);
  t.after(view.unmount);
  const csv = [...view.host.querySelectorAll('button')].find((node) => node.textContent.includes('Görev listesi'));

  click(csv);
  await settle();
  assert.deepEqual(saved, []);
  finish({ ok: false });
  await settle();
  assert.deepEqual(saved, []);
  assert.match(view.host.querySelector('[role="alert"]').textContent, /dosya hazırlanmadı/);

  click(csv);
  view.render({ ...props, hidden: true });
  assert.equal(view.host.querySelector('details').hidden, true);
  finish({ ok: true });
  view.render({ ...props, hidden: true, tasks: [task('Yeni iş'), task('Eski iş')], oldTasks: { count: 0, load } });
  await settle();
  assert.equal(saved.length, 1);
  assert.match(saved[0], /Eski iş/);
});

test('hızlı arama eski görevlerde aramayı önerir', (t) => {
  let calls = 0;
  const view = mountDom(CommandPalette, { onClose() {}, tasks: [], oldTasks: { count: 1200, load: () => { calls += 1; } } });
  t.after(view.unmount);
  const offer = () => [...document.querySelectorAll('.cmd-row')].find((node) => node.textContent.includes('eski tamamlanmış görevlerde de ara'));
  assert.equal(offer(), undefined);
  enter(document.querySelector('.cmd-input'), 'kayıp görev');
  assert.match(offer().textContent, /1\.200 görev/);
  click(offer());
  assert.equal(calls, 1);
});

test('geçmiş ayrıldığında kendi atamasından doğan oluşturma hakkı ve yalnız yetkili görevler korunur', async () => {
  const { taskCreationScopeInProject } = await import('../src/state/projectWritePolicy.js');
  const data = seed(502, null);
  data.taskAssignees = data.tasks.slice(0, 501).map(({ TaskId }) => ({ TaskId, Sicil: ACTOR }));
  const stack = await createActualStack(data, { sicil: ACTOR, corporateWbsSource: false });
  try {
    const recent = await snapshot(RECENT);
    assert.equal(recent.tasks.length, 1);
    assert.equal(recent.unloadedTasks.projects[0].count, 500);
    assert.equal(recent.tasks[0].isCurrentUserAssignee, true);
    assert.equal(taskCreationScopeInProject(recent, id(1)), 'ASSIGNEE_CREATE');
    assert.equal((await snapshot()).tasks.length, 501);
  } finally { await stack.dispose(); }
});

test('dar okuma sırasında seçilen görev yalnız tam yetkili yanıttan alınır', async () => {
  for (const visible of [true, false]) {
    const state = { selectedTaskId: null };
    const reads = [];
    const actions = [];
    const run = createDataReloadOperation({
      repository: { async loadSnapshot(options) {
        reads.push(Boolean(options.recentTasksOnly));
        if (options.recentTasksOnly) {
          state.selectedTaskId = 'eski';
          return { tasks: [], unloadedTasks: { projects: [{ projectId: 'a', count: 500 }] }, session: {} };
        }
        return { tasks: visible ? [{ id: 'eski' }] : [], session: {} };
      } },
      persistence: { flush: async () => ({ ok: true }), runSerialized: (work) => work() },
      getState: () => state, applyStateAction: (action) => actions.push(action), requestGuard: createDataRefreshRequestGuard()
    });
    await run({ recentTasksOnly: true });
    assert.deepEqual(reads, [true, false]);
    assert.deepEqual(actions.filter((action) => action.snapshot).map((action) => action.snapshot.tasks), [visible ? [{ id: 'eski' }] : []]);
  }
});

test('saklanan yama dar yanıt üzerinde yeniden temellendirilmez', async () => {
  const run = createDataReloadOperation({
    repository: { async loadSnapshot(options) { return { tasks: options.recentTasksOnly ? [] : [{ id: 'eski' }], session: {} }; } },
    persistence: {
      flush: async () => ({ ok: true }), runSerialized: (work) => work(), hasFailedTaskUpdates: () => true,
      rebaseFailedTaskUpdates: (snapshot) => ({ snapshot, missingTaskIds: snapshot.tasks.length ? [] : ['eski'] })
    },
    getState: () => ({}), applyStateAction() {}, requestGuard: createDataRefreshRequestGuard()
  });
  assert.equal((await run({ recentTasksOnly: true, preserveFailedTaskUpdates: true })).ok, true);
});
