// MERGEN Rota · Görev penceresinin kapanışı, proje uygunluğu ve proje renkleri: gerçek durum sağlayıcısıyla.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { act, createElement } from 'react';
import test from 'node:test';

import { mountDom } from './helpers/clientDomHarness.mjs';

// Ortak düzenek sağlayıcının yerine sahte durum koyar; burada gerçeği ayrı adla yüklenir.
registerHooks({
  resolve: (specifier, context, nextResolve) => (specifier === 'gercek-saglayici'
    ? { url: new URL('../src/state/AppStateProvider.jsx', import.meta.url).href, shortCircuit: true }
    : nextResolve(specifier, context))
});
const { AppStateProvider, useAppState } = await import('gercek-saglayici');
const { useTaskAssignableProjects } = await import('../src/state/hooks/index.js');
const { projectColorVar, setProjectColorOverrides } = await import('../src/lib/colors.js');

const task = (id) => ({ id, version: 'v1', task: `Görev ${id}`, projectId: 'p1', wbsId: 'kok', status: 'todo', priority: 'medium', progress: 0, assigneeIds: ['1'], deps: [] });
const SNAPSHOT = {
  projects: [{ id: 'p1', name: 'Proje', code: 'P', calendarId: null }], wbs: [{ id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' }],
  tasks: [task('a'), task('b')], people: [{ id: '1', name: 'Ayşe' }], calendars: [], baselines: [], taskBaselineSnapshots: []
};

test('yazma sürerken açılan görev, önceki pencerenin kapanışıyla kapanmaz', async (t) => {
  let release;
  const commit = new Promise((resolve) => { release = resolve; });
  const repository = {
    kind: 'demo',
    loadSessionContext: async () => ({ dataMode: 'demo', authenticated: true, currentUser: { id: '1', name: 'Ayşe' } }),
    loadSnapshot: async () => structuredClone(SNAPSHOT),
    commitChanges: async (changes) => { await commit; return { ...changes }; },
    flush: async () => {}
  };
  let app;
  function Probe() { app = useAppState(); return null; }
  const view = mountDom(() => createElement(AppStateProvider, { repository }, createElement(Probe)));
  t.after(() => view.unmount());
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await settle();
  assert.equal(app.tasks.length, 2);

  await act(async () => { await app.actions.openTask('a'); });
  let saving;
  act(() => { saving = app.actions.updateTask('a', { task: 'Yeni ad' }); });
  let closing;
  act(() => { closing = app.actions.closeTask(); });
  await act(async () => { await app.actions.openTask('b'); });
  assert.equal(app.selectedTask.id, 'b');
  release();
  await act(async () => { await Promise.allSettled([saving, closing]); });
  assert.equal(app.selectedTask?.id, 'b');

  await act(async () => { await app.actions.closeTask(); });
  assert.equal(app.selectedTask ?? null, null);
});

test('yalnızca kendine görev açabildiği proje kısmi erişimde de listede kalır', (t) => {
  const state = {
    projects: [{ id: 'p1', name: 'Tam', accessLevel: 'FULL' }, { id: 'p2', name: 'Kısmi', accessLevel: 'PARTIAL' }],
    assignableProjects: [], people: [], tasks: [{ id: 'a', projectId: 'p2', isCurrentUserAssignee: true }],
    session: { dataMode: 'actual' }, currentUser: { id: '1', name: 'Ayşe' }, isExecutive: false, isSystemAdmin: false, assignmentScopeSicils: []
  };
  const seen = [];
  const Probe = () => { seen.push(useTaskAssignableProjects().map((project) => project.id)); return null; };
  const view = mountDom(Probe, {}, state);
  t.after(() => view.unmount());
  assert.ok(seen.at(-1).includes('p2'));
});

test('proje, veri gelince çizilen ilk ekranda kayıttaki rengiyle görünür', async (t) => {
  const project = { ...SNAPSHOT.projects[0], name: 'Serbest Proje', color: 'rose' };
  const repository = {
    kind: 'demo',
    loadSessionContext: async () => ({ dataMode: 'demo', authenticated: true, currentUser: { id: '1', name: 'Ayşe' } }),
    loadSnapshot: async () => ({ ...structuredClone(SNAPSHOT), projects: [project] }),
    flush: async () => {}
  };
  const drawn = [];
  function Probe() {
    const { projects } = useAppState();
    if (projects.length) drawn.push(projectColorVar(projects[0].name));
    return null;
  }
  t.after(() => setProjectColorOverrides([]));
  assert.notEqual(projectColorVar(project.name), 'var(--c-rose)');
  const view = mountDom(() => createElement(AppStateProvider, { repository }, createElement(Probe)));
  t.after(() => view.unmount());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.ok(drawn.length > 0);
  assert.deepEqual([...new Set(drawn)], ['var(--c-rose)']);
});
