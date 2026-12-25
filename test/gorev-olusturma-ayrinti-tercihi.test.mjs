import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { TWEAK_DEFAULTS } from '../src/lib/tweaks-defaults.js';
import { button, click, enter, mountDom } from './helpers/clientDomHarness.mjs';

const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { SettingsView } = await import('../src/features/settings/SettingsView.jsx');
const { WelcomeFlow } = await import('../src/components/shell/WelcomeFlow.jsx');

const people = [{ id: '100', employeeNo: '100', name: 'Ayşe Işık' }];
const project = { id: 'p1', code: 'P-1', name: 'Test Projesi', accessLevel: 'FULL', tags: [] };
const wbs = [
  { id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' },
  { id: 'paket', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'İş paketi' }
];
const draft = {
  id: 'yeni', task: 'Rapor', projectId: 'p1', wbsId: 'kok', assigneeIds: ['100'], sorumlu: ['Ayşe Işık'], keyword: '',
  status: 'todo', priority: 'medium', deps: [], plannedStart: '2026-12-22', plannedFinish: '2026-12-24', targetFinish: '2026-12-24'
};

/** Taslak ve tercih, uygulamadaki gibi pencerenin dışında tutulur. */
function openWindow(t, { planDetails = true, task = draft, creating = true, access = {}, tasks = [], newTask = null } = {}) {
  const saved = [];
  const defaults = [];
  let preference = planDetails;
  const props = () => ({
    planDetailsOpen: preference,
    onPlanDetailsChange: (open) => { defaults.push(open); preference = open; render(); },
    newTask: newTask?.(state) ?? null
  });
  const state = {
    selectedTask: task, taskCreationDraft: creating ? { task } : null, tasks, projects: [{ ...project, ...access }], people, wbs,
    calendars: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: people[0],
    actions: {
      updateTaskDraft: (_id, patch) => {
        state.selectedTask = { ...state.selectedTask, ...patch };
        state.taskCreationDraft = { task: state.selectedTask };
        render();
        return { ok: true };
      },
      saveTaskDraft: async (input) => { saved.push(input); return { ok: true, value: input }; },
      closeTask: async () => ({ ok: true })
    }
  };
  const view = mountDom(TaskDetailOverlay, props(), state);
  const render = () => view.render(props());
  t.after(() => view.unmount());
  return {
    view, state, saved, defaults, render,
    field: (label) => view.host.querySelector(`[aria-label="${label}"]`),
    toggle: () => view.host.querySelector('.plan-details-toggle'),
    active: () => view.host.querySelector('[aria-label="Görev penceresi görünümü"] [aria-pressed="true"]').textContent
  };
}

test('Ayrıntılı görünüm plan alanlarını yeni görev penceresinde açar; Sade özetini gösterir', (t) => {
  const detailed = openWindow(t);
  assert.equal(detailed.active(), 'Ayrıntılı');
  for (const label of ['Planlanan başlangıç', 'Planlanan bitiş', 'İş paketi (WBS)', 'Kilometre taşı']) assert.ok(detailed.field(label), label);
  assert.match(detailed.view.host.querySelector('.composer-duration').textContent, /^3 çalışma günü$/);
  detailed.view.unmount();

  const simple = openWindow(t, { planDetails: false });
  assert.equal(simple.active(), 'Sade');
  assert.equal(simple.toggle().getAttribute('aria-expanded'), 'false');
  assert.match(simple.toggle().textContent, /Plan ayrıntıları.*2026/);
  assert.equal(simple.field('Planlanan başlangıç'), null);
  // Görevi açmak için gereken alanlar iki görünümde de durur.
  for (const label of ['Görev başlığı', 'Proje', 'Termin', 'Sorumlu ekle', 'Görev önceliği', 'Etiket']) assert.ok(simple.field(label), label);
});

test('görünümü değiştirmek taslağı silmez, varsayılanı da yazmaz', async (t) => {
  const flow = openWindow(t, { planDetails: false });
  click(button('Ayrıntılı', flow.view.host));
  enter(flow.field('Planlanan bitiş'), '26/12/2026');
  enter(flow.view.host.querySelector('#yeni-gorev-not'), 'Toplantı notu');
  click(flow.toggle());
  assert.equal(flow.active(), 'Sade');
  assert.equal(flow.field('Planlanan bitiş'), null);
  click(button('Ayrıntılı', flow.view.host));
  assert.match(flow.field('Planlanan bitiş').value, /26/);
  click(button('Sade', flow.view.host));
  await act(async () => { click(button('Oluştur', flow.view.host)); });
  assert.deepEqual([flow.saved[0].plannedStart, flow.saved[0].plannedFinish, flow.saved[0].description], ['2026-12-22', '2026-12-26', 'Toplantı notu']);
  assert.deepEqual(flow.defaults, []);
});

test('varsayılan yalnızca açıkça istenince yazılır; odak seçili görünümde kalır', (t) => {
  const flow = openWindow(t, { planDetails: false });
  const offered = () => flow.view.host.querySelector('.composer-view').textContent.includes('Varsayılan yap');
  assert.equal(offered(), false);
  click(button('Ayrıntılı', flow.view.host));
  click(button('Varsayılan yap', flow.view.host));
  assert.deepEqual(flow.defaults, [true]);
  assert.equal(offered(), false);
  assert.equal(document.activeElement.textContent, 'Ayrıntılı');
  assert.match(flow.view.host.querySelector('.composer-view [role="status"]').textContent, /Varsayılan görünüm/);
  click(button('Sade', flow.view.host));
  assert.equal(flow.view.host.querySelector('.composer-view [role="status"]').textContent, '');
});

test('yarım yazılmış plan tarihi görünüm değiştirilerek gizlenemez', (t) => {
  const flow = openWindow(t);
  const start = flow.field('Planlanan başlangıç');
  enter(start, '31/02/2026');
  click(button('Sade', flow.view.host));
  assert.equal(flow.active(), 'Ayrıntılı');
  assert.equal(document.activeElement, start);
});

test('kilometre taşı çekmecedeki kuralla tek güne iner, kapatınca tarih kalır', (t) => {
  const flow = openWindow(t);
  click(flow.field('Kilometre taşı'));
  assert.deepEqual([flow.state.selectedTask.milestone, flow.state.selectedTask.plannedStart, flow.state.selectedTask.plannedFinish], [true, '2026-12-22', '2026-12-22']);
  assert.ok(flow.field('Kilometre taşı tarihi'));
  assert.equal(flow.field('Planlanan bitiş'), null);
  click(flow.field('Kilometre taşı'));
  assert.deepEqual([flow.state.selectedTask.milestone, flow.state.selectedTask.plannedStart], [false, '2026-12-22']);
});

test('Ayrıntılı görünüm yetki vermez: yapı yetkisi olmayana iş paketi ve kilometre taşı sunulmaz', (t) => {
  const own = { id: 'kendi', projectId: 'p1', assigneeIds: ['100'], isCurrentUserAssignee: true };
  const flow = openWindow(t, { access: { accessLevel: 'PARTIAL' }, tasks: [own] });
  assert.ok(flow.field('Planlanan başlangıç'));
  assert.equal(flow.field('Kilometre taşı'), null);
});

test('ardışık girişte açık görünüm sonraki taslağa taşınır, daha sonraki göreve sızmaz', async (t) => {
  const flow = openWindow(t, {
    planDetails: false,
    newTask: (state) => ({
      open: async () => {
        state.selectedTask = { ...draft, id: `yeni-${Math.random()}`, task: '' };
        state.taskCreationDraft = { task: state.selectedTask };
        flow.render();
        return { ok: true };
      }
    })
  });
  click(button('Ayrıntılı', flow.view.host));
  await act(async () => { click(button('Oluştur ve yenisine geç', flow.view.host)); });
  assert.equal(flow.saved.length, 1);
  assert.equal(flow.active(), 'Ayrıntılı');
  flow.state.selectedTask = { ...draft, id: 'baska' };
  flow.state.taskCreationDraft = { task: flow.state.selectedTask };
  flow.render();
  assert.equal(flow.active(), 'Sade');
  assert.deepEqual(flow.defaults, []);
});

test('kayıtlı görevde bölümü kapatmak sonraki görevde sürer, yeni görevin varsayılanını değiştirmez', (t) => {
  const first = { ...draft, id: 'g1', version: 'v1' };
  const second = { ...draft, id: 'g2', version: 'v1' };
  const flow = openWindow(t, { task: first, tasks: [first, second], creating: false });
  assert.equal(flow.toggle().getAttribute('aria-expanded'), 'true');
  click(flow.toggle());
  flow.state.selectedTask = second;
  flow.render();
  assert.equal(flow.toggle().getAttribute('aria-expanded'), 'false');
  assert.deepEqual(flow.defaults, []);
  flow.state.selectedTask = draft;
  flow.state.taskCreationDraft = { task: draft };
  flow.render();
  assert.equal(flow.active(), 'Ayrıntılı');
});

test('Ayarlar ve Karşılama aynı tercihi yazar; seçim yapmayan kullanıcıda açık gelir', (t) => {
  assert.equal(TWEAK_DEFAULTS.planDetails, true);
  const written = [];
  const setTweak = (name, value) => written.push([name, value]);
  const settings = mountDom(SettingsView, { t: TWEAK_DEFAULTS, setTweak, access: {}, initialSection: 'gorev' }, { actions: {} });
  const group = document.querySelector('[aria-labelledby="ayar-gorev-gorunumu"]');
  assert.equal(group.querySelector('[aria-pressed="true"]').textContent, 'Ayrıntılı');
  click(button('Sade', group));
  settings.unmount();

  const welcome = mountDom(WelcomeFlow, {
    t: TWEAK_DEFAULTS, setTweak, currentUser: people[0], onClose() {}, newTask: { available: true, open: async () => ({ ok: true }) }
  }, { tasks: [], projects: [], people, currentUser: people[0], assignmentScopeSicils: [], actions: {} });
  t.after(() => welcome.unmount());
  for (let step = 0; step < 3; step += 1) click(button('Devam'));
  const options = welcome.host.querySelectorAll('[name="gorev-penceresi-gorunumu"]');
  assert.deepEqual([...options].map((option) => option.checked), [false, true]);
  const preview = welcome.host.querySelector('.stage-task-preview');
  assert.match(preview.textContent, /İş paketi/);
  enter(welcome.host.querySelector('.stage-task'), 'Saha raporu');
  assert.equal(preview.querySelector('b').textContent, 'Saha raporu');
  click(options[0]);
  assert.deepEqual(written, [['planDetails', false], ['planDetails', false]]);
});
