import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { milestonePatch, movePlan, stripFrame, stripPlace, stripTicks } from '../src/features/task-detail/taskDateStrip.js';
import { createTaskSequence } from '../src/features/task-detail/taskSequence.js';
import { TASK_WINDOWS, taskWindowLayout } from '../src/features/task-detail/taskWindowLayout.js';
import { COMPACT_COLUMNS, visibleTaskColumns } from '../src/features/tasks/taskColumns.js';
import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { NewTaskButton } = await import('../src/features/task-detail/NewTaskButton.jsx');

const people = [{ id: '100', employeeNo: '100', name: 'Ayşe Işık' }];
const project = { id: 'p1', code: 'P-1', name: 'Test Projesi', accessLevel: 'FULL', tags: [] };
const wbs = [{ id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' }, { id: 'paket', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'İş paketi' }];
const makeTask = (id, patch = {}) => ({
  id, version: 'v1', task: `Görev ${id}`, projectId: 'p1', proje: 'Test Projesi', wbsId: 'paket', assigneeIds: ['100'], sorumlu: ['Ayşe Işık'],
  status: 'todo', priority: 'medium', progress: 0, description: '', deps: [],
  plannedStart: '2026-12-21', plannedFinish: '2026-12-24', targetFinish: '2026-12-28', ...patch
});
const LISTE = [makeTask('a'), makeTask('b'), makeTask('c')];

function openTask(t, { props = {}, tasks = LISTE, selected = tasks[1], actions = {}, projects = [project], state: extra = {} } = {}) {
  const calls = { saved: [], opened: [], closed: 0 };
  const state = {
    selectedTask: selected, taskCreationDraft: null, tasks, projects, people, wbs, calendars: [], baselines: [], taskBaselineSnapshots: [],
    scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: people[0],
    actions: {
      saveTaskEdits: async (edits) => { calls.saved.push(edits); return { ok: true }; },
      openTask: async (id) => { calls.opened.push(id?.id || id); return { ok: true }; },
      closeTask: async () => { calls.closed += 1; return { ok: true }; },
      ...actions
    },
    ...extra
  };
  const view = mountDom(TaskDetailOverlay, { planDetailsOpen: true, ...props }, state);
  t.after(() => view.unmount());
  return { view, calls, state, windowNode: () => view.host.querySelector('.task-window') };
}

/** Tarayıcıdaki gibi önce odaklanır, sonra tuşa basar. */
function press(node, name) {
  act(() => { node.focus(); node.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
}

test('görev penceresi varsayılan olarak yan sayfadır; bölünmüş biçim yalnızca geniş Plan ekranında açılır', () => {
  assert.equal(TWEAK_DEFAULTS.taskWindow, 'yan');
  assert.deepEqual(TASK_WINDOWS.map(({ id }) => id), ['yan', 'orta', 'bolunmus']);
  const plan = { plan: true, wide: true };
  assert.equal(taskWindowLayout('bolunmus', plan), 'bolunmus');
  assert.equal(taskWindowLayout('bolunmus', { ...plan, creating: true }), 'yan');
  assert.equal(taskWindowLayout('bolunmus', { plan: false, wide: true }), 'yan');
  assert.equal(taskWindowLayout('bolunmus', { plan: true, wide: false }), 'yan');
  assert.equal(taskWindowLayout('orta'), 'orta');
  assert.equal(taskWindowLayout('tanimsiz', plan), 'yan');
});

test('liste daralınca kişinin sütun seçimi korunur ve süzgeçli sütun görünür kalır', () => {
  assert.deepEqual([...visibleTaskColumns(new Set(), {}, COMPACT_COLUMNS)], ['task', 'status', 'targetFinish']);
  assert.deepEqual([...visibleTaskColumns(new Set(['status']), { proje: ['Test Projesi'] }, COMPACT_COLUMNS)], ['proje', 'task', 'targetFinish']);
});

test('plan kaydırması yalnızca planlanan tarihleri değiştirir ve uçlar birbirini aşmaz', () => {
  const plan = { plannedStart: '2026-12-21', plannedFinish: '2026-12-24' };
  assert.deepEqual(movePlan(plan, 'whole', 3), { plannedStart: '2026-12-24', plannedFinish: '2026-12-29' });
  assert.deepEqual(movePlan(plan, 'start', 9), { plannedStart: '2026-12-24' });
  assert.deepEqual(movePlan(plan, 'finish', -9), { plannedFinish: '2026-12-21' });
  assert.deepEqual(movePlan({ ...plan, milestone: true }, 'whole', 1), milestonePatch('2026-12-22'));
});

test('şerit çerçevesi küçük kaydırmada oynamaz, dışarı taşınca genişler', () => {
  const frame = stripFrame(['2026-12-21', null, '2026-12-24']);
  assert.equal(frame.days, 21);
  assert.equal(stripFrame(['2026-12-22', '2026-12-25'], frame), frame);
  assert.notEqual(stripFrame(['2026-12-22', '2027-03-01'], frame), frame);
  assert.ok(stripTicks(stripFrame(['2026-01-01', '2026-12-31'])).length <= 6);
  assert.equal(stripPlace(frame, '2020-01-01'), 0);
  assert.equal(stripPlace(frame, '2030-01-01'), 100);
});

for (const [layout, role, modal] of [['yan', 'dialog', 'true'], ['orta', 'dialog', 'true'], ['bolunmus', 'region', null]]) {
  test(`${layout} biçimi doğru role sahiptir ve aynı kaydı üretir`, async (t) => {
    const { view, calls, windowNode } = openTask(t, { props: { windowPreference: layout, windowPlace: { plan: true, wide: true } } });
    const node = windowNode();
    assert.ok(node.classList.contains(`is-${layout}`));
    assert.equal(node.getAttribute('role'), role);
    assert.equal(node.getAttribute('aria-modal'), modal);
    assert.equal(Boolean(view.host.querySelector('.drawer-backdrop')), layout !== 'bolunmus');
    enter(node.querySelector('[aria-label="Görev başlığı"]'), 'Yeni ad');
    await act(async () => click(button('Kaydet', node)));
    assert.deepEqual(calls.saved, [[{ id: 'b', version: 'v1', patch: { task: 'Yeni ad' } }]]);
  });
}

test('perdeye tıklamak kipli pencereyi yazmadan kapatır', (t) => {
  const { view, calls } = openTask(t);
  click(view.host.querySelector('.drawer-backdrop'));
  assert.equal(calls.closed, 1);
  assert.equal(calls.saved.length, 0);
});

test('bölünmüş pencere listeyi kilitlemez; Esc yalnızca odak pencerenin içindeyken kapatır', (t) => {
  const outside = document.body.appendChild(document.createElement('button'));
  t.after(() => outside.remove());
  outside.focus();
  const { calls, windowNode } = openTask(t, { props: { windowPreference: 'bolunmus', windowPlace: { plan: true, wide: true } } });
  press(outside, 'Escape');
  assert.equal(calls.closed, 0);
  press(button('Kaydet', windowNode()), 'Escape');
  assert.equal(calls.closed, 1);
});

test('ortadaki pencere bölümleri sekmelere ayırır; plan alanları her zaman erişilebilir', (t) => {
  const { windowNode } = openTask(t, { props: { windowPreference: 'orta', planDetailsOpen: false } });
  assert.equal(windowNode().querySelector('.plan-details-toggle'), null);
  assert.equal(windowNode().querySelector('.date-strip'), null);
  click(button('Tarihler', windowNode()));
  assert.equal(button('Tarihler', windowNode()).getAttribute('aria-current'), 'true');
  assert.ok(windowNode().querySelector('.date-strip'));
  click(button('İlişkiler', windowNode()));
  assert.ok(windowNode().querySelector('.rel-editor'));
});

test('önceki ve sonraki düğmeleri açık listenin sırasını izler', async (t) => {
  const sequence = createTaskSequence();
  const { calls, windowNode } = openTask(t, { props: { sequence } });
  assert.equal(windowNode().querySelector('[data-step]'), null, 'görev listede değilse düğme çizilmez');
  act(() => sequence.set(['a', 'b']));
  assert.equal(button('Sonraki görev', windowNode()).disabled, true);
  await act(async () => click(button('Önceki görev', windowNode())));
  assert.deepEqual(calls.opened, ['a']);
});

test('değişiklikleri geri al kayıtlı değere döner ve hiçbir şey yazmaz', async (t) => {
  const { calls, windowNode } = openTask(t);
  const revert = () => [...windowNode().querySelectorAll('button')].find((node) => node.textContent.trim() === 'Değişiklikleri geri al');
  assert.equal(revert(), undefined);
  enter(windowNode().querySelector('[aria-label="Görev başlığı"]'), 'Vazgeçilen ad');
  click(button('Tamamlandı', windowNode()));
  click(revert());
  assert.equal(windowNode().querySelector('[aria-label="Görev başlığı"]').value, 'Görev b');
  assert.equal(button('Yapılacak', windowNode()).getAttribute('aria-pressed'), 'true');
  assert.equal(revert(), undefined);
  await act(async () => click(button('Kaydet', windowNode())));
  assert.deepEqual(calls.saved.flat().map((edit) => edit.patch), [{}], 'geri alınan alanlar kayda girmez');
});

test('ok tuşu planı bir gün kaydırır; termin ve gerçekleşen tarihler yerinde kalır', async (t) => {
  const { calls, windowNode } = openTask(t);
  press(windowNode().querySelector('.date-strip-bar.is-plan'), 'ArrowRight');
  press(windowNode().querySelector('.date-strip-end.is-finish'), 'ArrowRight');
  await act(async () => click(button('Kaydet', windowNode())));
  const { patch } = calls.saved[0][0];
  assert.equal(patch.plannedStart, '2026-12-22');
  assert.equal(patch.plannedFinish, '2026-12-26');
  for (const field of ['targetFinish', 'actualStart', 'actualFinish']) assert.equal(field in patch, false, field);
});

test('kilometre taşı baz plan, plan ve gerçekleşen satırlarında aynı karoyla çizilir', (t) => {
  const stone = makeTask('tas', { milestone: true, plannedFinish: '2026-12-21', actualFinish: '2026-12-22', status: 'done' });
  const { view, state, windowNode } = openTask(t, { tasks: [stone], selected: stone });
  state.baselines = [{ id: 'bz', projectId: 'p1', name: 'İlk plan', isPrimary: true }];
  state.taskBaselineSnapshots = [{ baselineId: 'bz', taskId: 'tas', plannedStart: '2026-12-18', plannedFinish: '2026-12-18' }];
  view.render();
  const tiles = [...windowNode().querySelectorAll('.date-strip-tile')];
  assert.ok(tiles.length >= 2);
  assert.equal(windowNode().querySelector('.date-strip-bar'), null);
  assert.equal(tiles.filter((node) => node.tagName === 'BUTTON').length, 1, 'yalnızca plan karosu kaydırılır');
});

test('salt okunur görev aynı pencerede düzenlenemeyen şeritle açılır', (t) => {
  const { view, calls, windowNode } = openTask(t, { projects: [{ ...project, accessLevel: 'READ' }] });
  assert.equal(windowNode().getAttribute('aria-label'), 'Salt okunur görev ayrıntısı');
  assert.equal(windowNode().querySelector('.date-strip-bar.is-plan').tagName, 'I', 'plan çubuğu düğme değildir');
  assert.equal(windowNode().querySelector('.date-strip button'), null);
  assert.equal(windowNode().querySelector('input, select, textarea'), null);
  assert.equal([...windowNode().querySelectorAll('button')].some((node) => node.textContent.trim() === 'Kaydet'), false);
  key('Escape');
  assert.equal(calls.closed, 1);
  assert.ok(view);
});

test('Yeni görev düğmesi yetki yokken açılmaz ve nedenini söyler', (t) => {
  let opened = 0;
  const newTask = { available: false, unavailableReason: 'Görev ekleyebileceğiniz proje yok.', open: () => { opened += 1; } };
  const view = mountDom(NewTaskButton, { newTask }, {});
  t.after(() => view.unmount());
  const plus = button('Yeni görev', view.host);
  assert.equal(plus.className, 'icon-btn');
  click(plus);
  assert.equal(opened, 0);
  assert.equal(view.host.querySelector('.task-restriction').textContent, newTask.unavailableReason);
  view.render({ newTask: { ...newTask, available: true }, labelled: true });
  assert.equal(button('Yeni görev', view.host).textContent.trim(), 'Yeni görev');
  click(button('Yeni görev', view.host));
  assert.equal(opened, 1);
});

test('açılamayan taslağın nedeni düğmenin yanında okunur, bekleyen seçim hata sayılmaz', async (t) => {
  let result = { ok: false, error: { message: 'Önce açık görev penceresini kapatın.' } };
  const view = mountDom(NewTaskButton, { newTask: { available: true, open: async () => result } }, {});
  t.after(() => view.unmount());
  await act(async () => click(button('Yeni görev', view.host)));
  assert.equal(view.host.querySelector('[role="alert"]').textContent, 'Önce açık görev penceresini kapatın.');
  result = { ok: false, pending: true };
  await act(async () => click(button('Yeni görev', view.host)));
  assert.equal(view.host.querySelector('[role="alert"]'), null);
});

test('bekleyen atama talebi kaydedilmemiş değişikliktir ve geri alınır', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ items: [{ sicil: '900', name: 'Deniz Kaya' }] });
  t.after(() => { globalThis.fetch = originalFetch; });
  let unsaved = null;
  const { windowNode, calls } = openTask(t, { state: { isExecutive: true, assignmentScopeSicils: ['100'] }, actions: { registerTaskEditorDraft: (reader) => { unsaved = reader; return () => {}; } } });
  const revert = () => [...windowNode().querySelectorAll('button')].find((node) => node.textContent.trim() === 'Değişiklikleri geri al');
  assert.equal(unsaved('b'), false);
  click([...windowNode().querySelectorAll('.external-assignee input')][0]);
  enter(windowNode().querySelector('[aria-label="Diğer birimlerden personel ara"]'), 'Deniz');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
  await act(async () => click([...document.querySelectorAll('button, [role="option"]')].find((node) => node.textContent.includes('Deniz Kaya'))));
  assert.ok(windowNode().querySelector('.external-assignee-pending'));
  assert.equal(unsaved('b'), true);
  click(revert());
  assert.equal(windowNode().querySelector('.external-assignee-pending'), null);
  assert.equal(unsaved('b'), false);
  assert.equal(revert(), undefined);
  assert.equal(calls.saved.length, 0);
});

test('planın tamamı taşınırken tatiller ve hafta sonları iş günü süresini değiştirmez', () => {
  const plan = { plannedStart: '2026-01-05', plannedFinish: '2026-01-09' };
  assert.deepEqual(movePlan(plan, 'whole', 1), { plannedStart: '2026-01-06', plannedFinish: '2026-01-12' });
  assert.deepEqual(movePlan(plan, 'whole', -1), { plannedStart: '2026-01-02', plannedFinish: '2026-01-08' });
  const calendar = { workingDays: [1, 3], holidays: [{ date: '2026-01-07' }] };
  assert.deepEqual(movePlan({ ...plan, plannedFinish: plan.plannedStart }, 'whole', 1, calendar),
    { plannedStart: '2026-01-12', plannedFinish: '2026-01-12' });
});
