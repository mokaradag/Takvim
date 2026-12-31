import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import test from 'node:test';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { taskWbsAdvisoryRoot } from '../src/features/task-detail/taskWbsAdvisory.js';
import { buildWbsTree } from '../src/domain/selectors/wbsSelectors.js';
import { TASK_TABLE_PAGE_SIZE } from '../src/features/tasks/taskTablePagination.js';

const { TasksView } = await import('../src/features/tasks/TasksView.jsx');
const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { TaskDrawer } = await import('../src/features/task-detail/TaskDrawer.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

function mountTasks(View, state) {
  return mountDom(() => createElement(TaskOrganizationFilterProvider, null, createElement(View)), {}, state);
}

const project = { id: 'proje', name: 'Kurumsal dönüşüm', accessLevel: 'FULL', tags: [] };
const other = { id: 'diger', name: 'İkinci proje', accessLevel: 'FULL', tags: [] };
const root = { id: 'kok', projectId: project.id, parentId: null, name: 'Kök', code: '1' };
const child = { id: 'paket', projectId: project.id, parentId: root.id, name: 'İş paketi', code: '1.1' };
const grandchild = { id: 'alt-paket', projectId: project.id, parentId: child.id, name: 'Alt iş paketi', code: '1.1.1' };
const otherRoot = { id: 'diger-kok', projectId: other.id, parentId: null, name: 'İkinci proje kökü', code: '1' };
const task = {
  id: 'gorev', task: 'İş kapsamını doğrula', status: 'todo', priority: 'medium', version: 'sürüm-1',
  projectId: project.id, wbsId: root.id, deps: [], assigneeIds: [],
  plannedStart: '2026-12-02', plannedFinish: '2026-12-02', targetFinish: '2026-12-02'
};

function durum(tasks, overrides = {}) {
  return {
    people: [], calendars: [], projects: [project, other], tasks, wbs: [root, child, grandchild, otherRoot],
    workspace: { mode: 'portfolio', tasks, projects: [project, other], people: [] },
    workspaceMode: 'portfolio', currentUser: { id: '101' }, session: { dataMode: 'demo' },
    assignableProjects: [], assignmentScopeSicils: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [],
    actions: {}, ...overrides
  };
}

const dialog = () => document.querySelector('[role="alertdialog"]');
const wbsDialog = () => [...document.querySelectorAll('[role="dialog"]')]
  .find((node) => node.querySelector('h2')?.textContent === 'İş Dağılım Ağacı (WBS) Seçimi');
const checkbox = (name, scope = document) => scope.querySelector(`input[type="checkbox"][aria-label="${name}"]`);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

test('hatırlatma hedefi portföyde oturum sahibinin farklı projelerdeki görevlerini gösterir', (t) => {
  const mine = [
    { ...task, id: 'benim-bir', task: 'Portföydeki birinci görevim', assigneeIds: ['101'] },
    { ...task, id: 'benim-iki', task: 'Portföydeki ikinci görevim', projectId: other.id, assigneeIds: ['101'] }
  ];
  const tasks = [...mine, { ...task, id: 'baska', task: 'Başka sorumlunun görevi', assigneeIds: ['102'] }];
  const state = durum(tasks);
  const view = mountDom(({ assigneeId }) => createElement(TaskOrganizationFilterProvider, { assigneeId },
    createElement(TasksView)), {}, state);
  t.after(() => view.unmount());
  const table = view.host.querySelector('tbody');
  assert.equal(table.querySelectorAll('tr[data-task-id]').length, 3);
  view.render({ assigneeId: state.currentUser.id });
  assert.equal(view.host.querySelector('tbody'), table);
  const displayed = [...table.querySelectorAll('tr[data-task-id]')].map(({ dataset }) => dataset.taskId).sort();
  assert.deepEqual(displayed, mine.map(({ id }) => id).sort());
});

test('seçim, sayfa kapsamı, karma durum ve çalışma alanı geçişi doğru işlenir', (t) => {
  const tasks = Array.from({ length: TASK_TABLE_PAGE_SIZE + 1 }, (_, index) => ({
    ...task, id: String(index), task: index === 0 ? 'Öncelikli iş' : `İş ${index}`
  }));
  const state = durum(tasks, { actions: { openTask: () => assert.fail('Seçim görev penceresini açmamalıdır.') } });
  const view = mountTasks(TasksView, state);
  t.after(() => view.unmount());
  click(checkbox('Öncelikli iş görevini seç'));
  assert.equal(checkbox('Sayfadaki görevleri seç').indeterminate, true);
  assert.match(view.host.querySelector('.tasks-bulk-count').textContent, /^1 görev/);
  click(button('Sonraki görev sayfası'));
  assert.equal(checkbox('Sayfadaki görevleri seç').checked, false);
  click(checkbox('Sayfadaki görevleri seç'));
  assert.equal(checkbox('Sayfadaki görevleri seç').checked, true);
  assert.match(view.host.querySelector('.tasks-bulk-count').textContent, /^2 görev/);
  click(checkbox('Sayfadaki görevleri seç'));
  assert.match(view.host.querySelector('.tasks-bulk-count').textContent, /^1 görev/);
  click(checkbox('Sayfadaki görevleri seç'));
  const search = view.host.querySelector('input[aria-label="Görev ara"]');
  enter(search, 'Öncelikli');
  assert.match(view.host.querySelector('.tasks-bulk-count').textContent, /^1 görev/);
  enter(search, '');
  assert.match(view.host.querySelector('.tasks-bulk-count').textContent, /^1 görev/);
  state.workspaceMode = 'project';
  state.selectedProjectId = project.id;
  view.render();
  assert.equal(view.host.querySelector('.tasks-bulk-bar'), null);
  assert.equal(checkbox('Öncelikli iş görevini seç').checked, false);
});

test('silme onayı güvenli odağa döner ve yanıt gelene kadar ikinci istek göndermez', async (t) => {
  const tasks = [task, { ...task, id: '2', task: 'İkinci görev' }];
  const requests = [];
  let respond;
  const state = durum(tasks, {
    actions: { deleteTasks: (...args) => {
      requests.push(args);
      return new Promise((resolve) => { respond = resolve; });
    } }
  });
  const view = mountTasks(TasksView, state);
  t.after(() => view.unmount());
  click(checkbox('Sayfadaki görevleri seç'));
  const opener = button('Seçili görevleri sil');
  click(opener);
  assert.ok(document.activeElement === button('Vazgeç', dialog()), 'Odağın ilgili denetime dönmesi gerekir.');
  assert.equal(key('Tab', document.activeElement, { shiftKey: true }).defaultPrevented, true);
  assert.ok(document.activeElement === button('2 Görevi Sil', dialog()), 'Odağın ilgili denetime dönmesi gerekir.');
  key('Escape');
  await nextFrame();
  assert.equal(dialog(), null);
  assert.equal(requests.length, 0);
  assert.ok(document.activeElement === opener, 'Odağın ilgili denetime dönmesi gerekir.');
  click(opener);
  click(button('2 Görevi Sil', dialog()));
  assert.equal(button('Görevler siliniyor…', dialog()).disabled, true);
  click(button('Görevler siliniyor…', dialog()));
  key('Escape');
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0].length, 2);
  assert.ok(requests[0][0].every((entry) => entry.version === 'sürüm-1'));
  assert.ok(dialog());
  await act(async () => respond({ ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Bağlantı kesildi.' } }));
  assert.match(dialog().querySelector('[role="alert"]').textContent, /Bağlantı kesildi/);
  assert.equal(view.host.querySelector('.tasks-bulk-result'), null);
  click(button('2 Görevi Sil', dialog()));
  await act(async () => respond({ ok: true }));
  assert.equal(dialog(), null);
  assert.equal(requests.length, 2);
  assert.match(view.host.querySelector('.tasks-bulk-result').textContent, /2 görev silindi/);
  const survivor = { ...task, id: '3', task: 'Kalan görev' };
  state.workspace = { ...state.workspace, tasks: [survivor] };
  view.render();
  click(checkbox('Kalan görev görevini seç'));
  click(button('Seçimi temizle'));
  assert.equal(view.host.querySelector('.tasks-bulk-result'), null);
  assert.ok(checkbox('Kalan görev görevini seç'));
  assert.equal(requests.length, 2);
});

test('silme onayı açıkken sürüm veya yetki değişirse hiçbir görev silinmez', (t) => {
  const state = durum([task], { actions: { deleteTasks: () => assert.fail('Değişen seçim gönderilmemelidir.') } });
  const view = mountTasks(TasksView, state);
  t.after(() => view.unmount());
  click(checkbox('Sayfadaki görevleri seç'));
  click(button('Seçili görevleri sil'));
  state.workspace = { ...state.workspace, tasks: [{ ...task, version: 'sürüm-2' }] };
  view.render();
  assert.equal(button('1 Görevi Sil', dialog()).disabled, true);
  assert.match(dialog().querySelector('[role="alert"]').textContent, /durumu değişti/);
  click(button('Vazgeç', dialog()));
  state.workspace = { ...state.workspace, projects: [{ ...project, accessLevel: 'PARTIAL' }, other] };
  view.render();
  assert.equal(button('Seçili görevleri sil').disabled, true);
  assert.match(view.host.querySelector('.tasks-bulk-hint').textContent, /tam proje yetkiniz yok/);
});

test('WBS uyarısı projeye, erişilebilir alt kırılımlara ve önceki atamaya göre karar verir', () => {
  const input = { task, selectedProject: project, projectWbsTree: buildWbsTree([root, child, grandchild]), hasSelectedWbs: true, canChooseWbs: true };
  assert.equal(taskWbsAdvisoryRoot(input), root.id);
  assert.equal(taskWbsAdvisoryRoot({ ...input, task: { ...task, wbsId: null }, hasSelectedWbs: false }), root.id);
  assert.equal(taskWbsAdvisoryRoot({ ...input, task: { ...task, wbsId: grandchild.id } }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, canChooseWbs: false }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, projectWbsTree: [] }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, projectWbsTree: buildWbsTree([root]) }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, projectWbsTree: buildWbsTree([child, grandchild]) }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, selectedProject: other }), null);
  assert.equal(taskWbsAdvisoryRoot({ ...input, savedTask: task }), null);
  assert.equal(taskWbsAdvisoryRoot({
    ...input, task: { ...task, wbsId: 'silinen' }, savedTask: { ...task, wbsId: child.id }, hasSelectedWbs: false
  }), root.id);
  assert.equal(taskWbsAdvisoryRoot({ ...input, savedTask: { ...task, wbsId: child.id } }), root.id);
  assert.equal(taskWbsAdvisoryRoot({ ...input, savedTask: { ...task, projectId: other.id, wbsId: otherRoot.id } }), root.id);
});

test('WBS seçimine dönmek taslağı ve bildirim tercihini korur, kökte kaydetme bir kez gönderilir', async (t) => {
  const suffix = 'Türkçe açıklama, değişen hedef ve tekrar kuralı';
  // Başka projeden taşınan görev yeni projenin kökünde kalır.
  const saved = { ...task, projectId: other.id, wbsId: otherRoot.id, version: 'sürüm-1' };
  const moved = {
    projectId: project.id, wbsId: root.id, description: suffix, targetFinish: '2026-12-07',
    recurrence: 'FREQ=WEEKLY;BYDAY=WE;COUNT=3'
  };
  const requests = [];
  const props = {
    task: { ...saved, ...moved }, savedTask: saved, tasks: [saved], onClose: () => {},
    onSave(input, options) {
      requests.push({ input, options });
      view.render({ ...props, isSaving: true });
    }
  };
  const view = mountDom(TaskDrawer, props, durum([saved]));
  t.after(() => view.unmount());
  const form = view.host.querySelector('.task-window');
  const notify = form.querySelector('.assignee-mail-toggle input');
  click(notify);
  const save = button('Kaydet', form);
  click(save);
  assert.ok(document.activeElement === button('İDA Seç', wbsDialog()), 'Odağın ilgili denetime dönmesi gerekir.');
  key('Escape');
  await nextFrame();
  assert.ok(document.activeElement === save, 'Odağın ilgili denetime dönmesi gerekir.');
  click(save);
  click(button('İDA Seç', wbsDialog()));
  await nextFrame();
  assert.equal(requests.length, 0);
  assert.ok(document.activeElement === button('İş dağılım ağacı (WBS)', form), 'Odağın ilgili denetime dönmesi gerekir.');
  assert.equal(notify.checked, true);
  click(save);
  click(button('Bu Şekilde Kaydet', wbsDialog()));
  assert.equal(wbsDialog(), undefined);
  assert.equal(button('Kaydediliyor…', form).disabled, true);
  click(button('Kaydediliyor…', form));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].input.description, suffix);
  assert.equal(requests[0].input.targetFinish, '2026-12-07');
  assert.equal(requests[0].input.recurrence, moved.recurrence);
  assert.equal(requests[0].input.wbsId, root.id);
  assert.equal(requests[0].options.notifyAssignees, true);
});

test('düzenleme sırasında kaldırılan hedef WBS köke uygulanmadan önce onay ister', async (t) => {
  const removed = { ...child, id: 'kaldirilan', code: '1.2', name: 'Kaldırılan iş paketi' };
  const saved = { ...task, wbsId: child.id, description: 'Korunan açıklama' };
  const requests = [];
  const state = durum([saved], {
    selectedTask: saved, wbs: [root, child, removed],
    actions: {
      saveTaskEdits: async (edits) => { requests.push(edits); return { ok: true, value: saved }; }
    }
  });
  const view = mountDom(TaskDetailOverlay, {}, state);
  t.after(() => view.unmount());
  click(button('İş dağılım ağacı (WBS)', view.host));
  const option = [...document.querySelectorAll('[role="option"]')]
    .find((entry) => entry.textContent.includes(removed.name));
  click(option);
  assert.match(button('İş dağılım ağacı (WBS)', view.host).textContent, /Kaldırılan iş paketi/);

  state.wbs = [root, child];
  state.selectedTask = { ...saved };
  view.render();
  click(button('Kaydet', view.host));
  assert.ok(wbsDialog());
  assert.equal(requests.length, 0);
  await act(async () => click(button('Bu Şekilde Kaydet', wbsDialog())));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], [{ id: saved.id, version: saved.version, patch: { wbsId: root.id } }]);
});

test('WBS onayı açıkken seçilen proje değişirse yeni kök onayı gerekir', (t) => {
  const calls = [];
  const state = durum([task]);
  state.wbs.push({ ...child, id: 'diger-paket', projectId: other.id, parentId: otherRoot.id });
  const savedTask = { ...task, projectId: other.id, wbsId: 'eski-paket' };
  const props = { task, savedTask, tasks: [task], onSave: (...args) => calls.push(args), onClose: () => {} };
  const view = mountDom(TaskDrawer, props, state);
  t.after(() => view.unmount());
  click(button('Kaydet', view.host));
  view.render({ ...props, task: { ...task, projectId: other.id, wbsId: otherRoot.id, task: 'Güncel görev' } });
  click(button('Bu Şekilde Kaydet', wbsDialog()));
  assert.equal(calls.length, 0);
  click(button('Bu Şekilde Kaydet', wbsDialog()));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].projectId, other.id);
  assert.equal(calls[0][0].task, 'Güncel görev');
});

test('yeni görev kök düzeyde açılmadan önce iş paketi seçimi sorulur; onayla kökte kaydedilir', async (t) => {
  const calls = [];
  const state = durum([], {
    selectedTask: task, taskCreationDraft: { task, scope: 'FULL' },
    actions: { saveTaskDraft: (...args) => { calls.push(args); return Promise.resolve({ ok: true, value: task }); } }
  });
  for (const [kaynak, wbsId] of [['manual', root.id], ['corporate', null]]) {
    state.projects = [{ ...project, source: kaynak }, other];
    state.selectedTask = { ...task, wbsId };
    state.taskCreationDraft = { task: state.selectedTask, scope: 'FULL' };
    let planDetailsOpen = false;
    const props = () => ({ planDetailsOpen, onPlanDetailsChange: (open) => { planDetailsOpen = open; view.render(props()); } });
    const view = mountDom(TaskDetailOverlay, props(), state);
    try {
      calls.length = 0;
      await act(async () => click(button('Oluştur', view.host)));
      assert.equal(calls.length, 0, 'sorulmadan kaydedilmez');
      assert.equal(document.activeElement.textContent, 'İDA Seç', 'önerilen eylem seçimdir');
      assert.ok(wbsDialog().textContent.includes('Proje Sorumlusundan yeni bir iş paketi isteyebilirsiniz'));
      assert.equal(wbsDialog().textContent.includes('SAP’de ekler'), kaynak === 'corporate', 'SAP adımı yalnız kurumsal projede yazılır');
      click(button('İDA Seç', wbsDialog()));
      assert.ok(!wbsDialog());
      assert.equal(document.activeElement.getAttribute('aria-label'), 'İş dağılım ağacı (WBS)', 'Sade görünümden de seçim odağa gelir');
      await act(async () => click(button('Oluştur', view.host)));
      await act(async () => click(button('Bu Şekilde Kaydet', wbsDialog())));
      assert.deepEqual(calls.map(([input]) => input.wbsId), [root.id]);
    } finally {
      view.unmount();
    }
  }
});

test('iş paketi seçilmiş, iş paketi olmayan ve yalnız atama kapsamına düşen projede yeni görev sorusuz kaydedilir', async (t) => {
  const calls = [];
  const state = durum([], {
    actions: { saveTaskDraft: (...args) => { calls.push(args); return Promise.resolve({ ok: true, value: task }); } }
  });
  for (const [wbs, wbsId] of [[[root, child], child.id], [[root], root.id]]) {
    state.wbs = wbs;
    state.selectedTask = { ...task, wbsId };
    state.taskCreationDraft = { task: state.selectedTask, scope: 'FULL' };
    const view = mountDom(TaskDetailOverlay, {}, state);
    try {
      await act(async () => click(button('Oluştur', view.host)));
      assert.ok(!wbsDialog());
      assert.equal(calls.at(-1)?.[0].wbsId, wbsId);
    } finally {
      view.unmount();
    }
  }
  state.wbs = [root, child];
  state.selectedTask = task;
  state.taskCreationDraft = { task, scope: 'FULL' };
  state.projects = [{ ...project, accessLevel: 'PARTIAL' }, other];
  state.assignableProjects = [project];
  const assigned = mountDom(TaskDetailOverlay, {}, state);
  t.after(() => assigned.unmount());
  assert.equal(button('İş dağılım ağacı (WBS)', assigned.host).disabled, true);
  await act(async () => click(button('Oluştur', assigned.host)));
  assert.ok(!wbsDialog());
  assert.equal(calls.length, 3);
});
