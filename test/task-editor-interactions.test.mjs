import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { createTaskEditorDraftRegistry, unsavedTaskEditorResult } from '../src/state/taskEditorDrafts.js';
import { setAppDateDisplayFormat } from '../src/scheduling/dates/index.js';
const { useTweaks } = await import('../src/hooks/useTweaks.js');
const { useApplyTweaks } = await import('../src/hooks/useApplyTweaks.js');
const { SearchableSelect } = await import('../src/components/SearchableSelect.jsx');
const { DataModeContext } = await import('../src/components/shell/DataModeContext.jsx');
const { DataModeIndicator } = await import('../src/components/shell/DataModeIndicator.jsx');
const { UnsavedChangesGuard } = await import('../src/components/shell/UnsavedChangesGuard.jsx');
const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');
const { ScheduleRequestCenter } = await import('../src/features/schedule-change/ScheduleRequestCenter.jsx');
const { RequestTask } = await import('../src/features/schedule-change/requestParts.jsx');

function fixture() {
  const task = { id: 't1', version: 'v1', task: 'Başlangıç', projectId: 'p1', wbsId: 'w1', assigneeIds: ['100'], sorumlu: ['Aynı Ad'], status: 'todo', priority: 'medium', description: 'Not', deps: [] };
  return { selectedTask: task, tasks: [task], projects: [{ id: 'p1', name: 'Proje', accessLevel: 'FULL', tags: [] }], people: [{ id: '100', employeeNo: '100', name: 'Aynı Ad' }, { id: '200', employeeNo: '200', name: 'Aynı Ad' }],
    currentUser: { id: '1' }, assignmentScopeSicils: [], assignableProjects: [], wbs: [{ id: 'w1', projectId: 'p1', name: 'Kök', code: '1', parentId: null }], calendars: [], baselines: [], taskBaselineSnapshots: [], scheduleRequests: [], actions: {} };
}
/** Kayıtlı görevin penceresi ya da taslakta yeni görev penceresi. */
function editorFor(planDetailsOpen) {
  const outer = mountComponent(TaskDetailOverlay, { planDetailsOpen });
  const editor = mountComponent(outer.output.type, outer.output.props);
  const drawer = mountComponent(editor.output.type, editor.output.props);
  return { editor, drawer, sync() { editor.render(); drawer.render(editor.output.props); }, close() { drawer.unmount(); editor.unmount(); outer.unmount(); } };
}
/** Kaydet düğmesi sözü beklemez; kayıt ve kapanış sonraki turda tamamlanır. */
const settle = () => new Promise((resolve) => setImmediate(resolve));
function input(tree, predicate) {
  const element = findElement(tree, predicate);
  assert.ok(element, 'İstenen denetim bulunmalıdır.');
  return element;
}
/** İlişki düzenleyicisi iki pencerede de aynı plan bölümünün içindedir; yetki yoksa `null`. */
function relationEditor(tree) {
  const editor = findElement(tree, (node) => node.props?.onUpdateTask);
  if (editor) return editor;
  // Yeni görev penceresi alanlarını düzene `fields` ile verir; kapalı görünümde plan alanı verilmez.
  const body = findElement(tree, (node) => node.type?.name === 'ComposerBody');
  const section = findElement(body?.props.detailed ? body.props.fields.relations : tree, (node) => typeof node.type === 'function' && node.props?.onUpdateRelatedTask);
  return section ? relationEditor(section.type(section.props)) : null;
}

test('bağımlılık seçenekleri aynı adlı görevleri WBS ve tarihle ayırır; eksik bağlam boş ayırıcı üretmez', () => {
  const state = fixture();
  state.tasks.push(
    { id: 't2', task: 'Malzeme Siparişi', projectId: 'p1', wbsId: 'w2', plannedStart: '2026-10-12', plannedFinish: '2026-10-24' },
    { id: 't3', task: 'Malzeme Siparişi', projectId: 'p1', wbsId: 'w1', plannedFinish: '2026-11-02' },
    { id: 't4', task: 'Malzeme Siparişi', projectId: 'p1' },
    { id: 't5', task: 'Başka proje', projectId: 'p2' }
  );
  state.wbs.push({ id: 'w2', projectId: 'p1', code: '2.3.1', name: 'Satınalma', parentId: 'w1' });
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  let relations;
  let select;
  try {
    const element = relationEditor(view.drawer.output);
    relations = mountComponent(element.type, element.props);
    let picker = input(relations.output, (node) => node.props?.placeholder === '+ Öncül görev seçin...');
    assert.deepEqual(picker.props.options.map((option) => option.value), ['t2', 't3', 't4']);
    assert.deepEqual(picker.props.options.map((option) => option.description), [
      '2.3.1 Satınalma · 12 Eki 2026 → 24 Eki 2026', '1 Kök · 02 Kas 2026', null
    ]);
    assert.ok(picker.props.options.every((option) => option.label === 'Malzeme Siparişi'));
    const typeControl = input(relations.output, (node) => node.props?.['aria-label'] === 'Eklenecek öncül ilişki türü');
    assert.equal(typeControl.props.value, 'FS');
    assert.deepEqual(typeControl.props.children.map((option) => option.props.value), ['FS', 'SS', 'FF', 'SF']);
    typeControl.props.onChange({ target: { value: 'SS' } });
    relations.render();
    picker = input(relations.output, (node) => node.props?.placeholder === '+ Öncül görev seçin...');

    globalThis.window = { innerWidth: 1280, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
    globalThis.document = { body: { nodeType: 1, style: { getPropertyValue: () => '' } }, addEventListener() {}, removeEventListener() {} };
    select = mountComponent(SearchableSelect, picker.props);
    const trigger = input(select.output, (node) => node.props?.['aria-haspopup'] === 'listbox');
    trigger.ref.current = { getBoundingClientRect: () => ({ top: 100, bottom: 134, left: 600, width: 420 }), focus() {} };
    trigger.props.onClick();
    select.render();
    const panel = () => select.output.props.children.find((child) => child?.children?.props?.role === 'listbox').children;
    for (const query of ['2.3.1', 'satınalma', 'MALZEME']) {
      input(panel(), (node) => node.type === 'input').props.onChange({ target: { value: query } });
      select.render();
      assert.ok(findElement(panel(), (node) => node.props?.role === 'option'));
      if (query !== 'MALZEME') {
        const list = input(panel(), (node) => node.props?.className === 'searchable-select-list');
        assert.equal(list.props.children[0].length, 1);
        assert.equal(findElement(panel(), (node) => node.props?.className === 'muted searchable-select-option-meta').props.children, '2.3.1 Satınalma · 12 Eki 2026 → 24 Eki 2026');
      }
    }
    input(panel(), (node) => node.props?.role === 'option').props.onClick();
    view.sync();
    assert.equal(view.editor.output.props.task.deps[0].predecessorId, 't2');
    assert.equal(view.editor.output.props.task.deps[0].type, 'SS');
  } finally {
    setAppDateDisplayFormat('pattern');
    select?.unmount(); relations?.unmount(); view.close();
    delete globalThis.window; delete globalThis.document; delete globalThis[CLIENT_STATE];
  }
});

test('açık öncül ve ardıl seçicileri gerçek tarih tercihi değişimini aynı görev/WBS referanslarıyla izler', () => {
  const state = fixture();
  state.tasks.push({ id: 't2', task: 'Aday', projectId: 'p1', plannedStart: '2026-10-12', plannedFinish: '2026-10-24' });
  globalThis[CLIENT_STATE] = state;
  const style = { setProperty() {}, removeProperty() {} };
  globalThis.document = { body: { style, classList: { toggle() {} } }, documentElement: { style }, addEventListener() {}, removeEventListener() {} };
  const view = editorFor(true);
  let relations;
  let setPreference;
  try {
    const element = relationEditor(view.drawer.output);
    relations = mountComponent(() => {
      const [preferences, setTweak] = useTweaks({ dateFormat: 'pattern', accent: '#3b82f6' });
      setPreference = setTweak;
      useApplyTweaks(preferences);
      return element.type(element.props);
    }, {});
    const picker = () => input(relations.output, (node) => /\+ (Öncül|Ardıl) görev seçin/.test(node.props?.placeholder));
    assert.equal(picker().props.options[0].description, '12 Eki 2026 → 24 Eki 2026');
    const changeTab = (label) => {
      input(relations.output, (node) => node.props?.role === 'tab' && String(node.props.children).includes(label)).props.onClick();
      relations.render();
    };
    changeTab('Ardıllar');
    assert.equal(picker().props.options[0].description, '12 Eki 2026 → 24 Eki 2026');
    setPreference('dateFormat', 'dd/mm/yyyy');
    relations.render();
    assert.equal(picker().props.options[0].description, '12/10/2026 → 24/10/2026');
    changeTab('Öncüller');
    assert.equal(picker().props.options[0].description, '12/10/2026 → 24/10/2026');
    setPreference('dateFormat', 'pattern');
    relations.render();
    assert.equal(picker().props.options[0].description, '12 Eki 2026 → 24 Eki 2026');
  } finally {
    relations?.unmount(); view.close(); setAppDateDisplayFormat('pattern');
    delete globalThis.document; delete globalThis[CLIENT_STATE];
  }
});

test('PARTIAL sorumlu main gibi bağımlılık düzenleyicisini açamaz', () => {
  const state = fixture();
  state.currentUser = { id: '100' };
  state.projects[0].accessLevel = 'PARTIAL';
  state.selectedTask.isCurrentUserAssignee = true;
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  try {
    assert.equal(view.editor.output.props.canManageStructure, false);
    assert.equal(findElement(view.drawer.output, (node) => typeof node.type === 'function' && node.props?.onUpdateTask), null);
  } finally { view.close(); delete globalThis[CLIENT_STATE]; }
});
for (const planDetailsOpen of [false, true]) {
  test(`plan ayrıntıları ${planDetailsOpen ? 'açıkken' : 'kapalıyken'} alan ve sorumlu düzenlemeleri yalnızca Kaydet ile gönderilir`, async () => {
    const state = fixture();
    const calls = [];
    let finish;
    let closeCalls = 0;
    state.actions = { saveTaskEdits: (edits) => { calls.push(edits); return new Promise((resolve) => { finish = resolve; }); }, closeTask: () => { closeCalls++; return { ok: true }; } };
    globalThis[CLIENT_STATE] = state;
    const view = editorFor(planDetailsOpen);
    try {
      input(view.drawer.output, (node) => ['input', 'textarea'].includes(node.type) && node.props.value === 'Başlangıç').props.onChange({ target: { value: 'Düzenlenmiş başlık' } });
      view.sync();
      const selector = input(view.drawer.output, (node) => node.props?.ariaLabel === 'Sorumlu ekle');
      assert.ok(selector.props.options.some((option) => option.value === '200'));
      selector.props.onChange('200');
      view.sync();
      assert.equal(calls.length, 0);
      assert.equal(state.tasks[0].task, 'Başlangıç');
      const save = input(view.drawer.output, (node) => node.type === 'button' && node.props.className === 'btn primary');
      const first = save.props.onClick();
      const repeated = save.props.onClick();
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0][0].patch.assigneeIds, ['100', '200']);
      assert.equal(calls[0][0].patch.task, 'Düzenlenmiş başlık');
      view.sync();
      assert.equal(input(view.drawer.output, (node) => node.type === 'fieldset').props.disabled, true);
      assert.equal(closeCalls, 0);
      finish({ ok: true });
      await Promise.all([first, repeated]);
      await settle();
      assert.equal(closeCalls, 1);
    } finally { view.close(); delete globalThis[CLIENT_STATE]; }
  });

  test(`plan ayrıntıları ${planDetailsOpen ? 'açıkken' : 'kapalıyken'} kapanış ve boş başlık kalıcı yazma başlatmaz`, async () => {
    const state = fixture();
    let saves = 0;
    let closes = 0;
    state.actions = { saveTaskEdits: () => { saves++; }, closeTask: () => { closes++; } };
    globalThis[CLIENT_STATE] = state;
    const view = editorFor(planDetailsOpen);
    try {
      input(view.drawer.output, (node) => ['input', 'textarea'].includes(node.type) && node.props.value === 'Başlangıç').props.onChange({ target: { value: ' ' } });
      view.sync();
      assert.equal(input(view.drawer.output, (node) => node.type === 'button' && node.props.className === 'btn primary').props.disabled, true);
      const dismiss = input(view.drawer.output, (node) => node.props?.onDismiss).props.onDismiss;
      const previous = globalThis.window;
      try {
        globalThis.window = { confirm: () => false };
        await dismiss();
        assert.equal(closes, 0);
        globalThis.window.confirm = () => true;
        await dismiss();
      } finally {
        if (previous === undefined) delete globalThis.window;
        else globalThis.window = previous;
      }
      assert.equal(closes, 1);
      assert.equal(saves, 0);
      assert.equal(state.tasks[0].task, 'Başlangıç');
    } finally { view.close(); delete globalThis[CLIENT_STATE]; }
  });
}

test('başarısız Kaydet taslağı açık tutar; yeniden deneme aynı değişikliği gönderir', async () => {
  const state = fixture();
  const calls = [];
  let closes = 0;
  state.actions = { saveTaskEdits: async (edits) => { calls.push(edits); return calls.length === 1 ? { ok: false, error: { message: 'Kayıt reddedildi' } } : { ok: true }; }, closeTask: () => { closes++; } };
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(false);
  try {
    input(view.drawer.output, (node) => ['input', 'textarea'].includes(node.type) && node.props.value === 'Başlangıç').props.onChange({ target: { value: 'Taslağım' } });
    view.sync();
    await input(view.drawer.output, (node) => node.type === 'button' && node.props.className === 'btn primary').props.onClick();
    await settle();
    view.sync();
    assert.equal(closes, 0);
    assert.equal(view.editor.output.props.saveError, 'Kayıt reddedildi');
    assert.equal(view.editor.output.props.task.task, 'Taslağım');
    await input(view.drawer.output, (node) => node.type === 'button' && node.props.className === 'btn primary').props.onClick();
    await settle();
    assert.deepEqual(calls[1], calls[0]);
    assert.equal(closes, 1);
  } finally { view.close(); delete globalThis[CLIENT_STATE]; }
});

test('bildirim ayrıntısındaki Görevi aç doğru kimliği çağırır ve erişim hatasını gösterir', async () => {
  const state = fixture();
  state.scheduleRequests = [{ id: 'r1', taskId: 't1', status: 'ACCEPTED', taskTitle: 'Başlangıç' }];
  const opened = [];
  state.actions = { openTask: async (id) => { opened.push(id); return { ok: false, error: { message: 'Görev artık bulunamıyor' } }; } };
  globalThis[CLIENT_STATE] = state;
  const center = mountComponent(ScheduleRequestCenter, {});
  let details;
  try {
    input(center.output, (node) => node.props?.className === 'icon-btn schedule-request-toggle').props.onClick();
    // Açılan menünün belge dinleyicileri test belgesinde karşılanır.
    globalThis.document = { addEventListener() {}, removeEventListener() {}, activeElement: null };
    center.render();
    input(center.output, (node) => node.props?.className === 'schedule-request-card').props.onClick();
    center.render();
    const selected = input(center.output, (node) => typeof node.type === 'function' && node.props?.request);
    details = mountComponent(selected.type, selected.props);
    await input(details.output, (node) => node.type === RequestTask).props.onOpen();
    details.render();
    assert.deepEqual(opened, ['t1']);
    assert.ok(findElement(details.output, (node) => node.props?.role === 'alert'));
  } finally { details?.unmount(); center.unmount(); delete globalThis.document; delete globalThis[CLIENT_STATE]; }
});


test('yeni görevde Ardıllar etkin; ekleme, gecikme ve kaldırma Kaydet öncesinde yalnızca taslaktır', async () => {
  const state = fixture();
  const draft = { ...state.selectedTask, id: 'new', version: undefined, task: 'Yeni görev' };
  state.selectedTask = draft;
  state.taskCreationDraft = { task: draft, scope: 'FULL', createdAt: '2026-09-07' };
  const saved = [];
  let cancelled = 0;
  state.actions = { saveTaskDraft: async (...args) => { saved.push(args); return { ok: true }; }, cancelTaskDraft: () => { cancelled++; }, closeTask: () => {} };
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  let relations;
  try {
    const relationElement = relationEditor(view.drawer.output);
    relations = mountComponent(relationElement.type, relationElement.props);
    const successorTab = input(relations.output, (node) => node.props?.role === 'tab' && String(node.props.children).includes('Ardıllar'));
    assert.equal(successorTab.props.disabled, false);
    successorTab.props.onClick();
    relations.render();
    const add = () => input(relations.output, (node) => node.props?.placeholder === '+ Ardıl görev seçin...').props.onChange('t1');
    add();
    relations.render();
    input(relations.output, (node) => node.type === 'input' && node.props.type === 'number').props.onChange({ target: { value: '3' } });
    relations.render();
    assert.equal(saved.length, 0);
    assert.deepEqual(state.tasks[0].deps, []);
    input(relations.output, (node) => node.props?.['aria-label'] === 'İlişkiyi kaldır').props.onClick();
    relations.render();
    assert.ok(input(relations.output, (node) => node.props?.placeholder === '+ Ardıl görev seçin...').props.options.some((option) => option.value === 't1'));
    add();
    relations.render();
    input(relations.output, (node) => node.props?.className === 'input rel-type-select').props.onChange({ target: { value: 'SS' } });
    view.sync();
    relations.unmount();
    view.drawer.render({ ...view.editor.output.props, planDetailsOpen: false });
    assert.equal(relationEditor(view.drawer.output), null);
    view.sync();
    const reopened = relationEditor(view.drawer.output);
    relations = mountComponent(reopened.type, reopened.props);
    input(relations.output, (node) => node.props?.role === 'tab' && String(node.props.children).includes('Ardıllar')).props.onClick();
    relations.render();
    assert.equal(input(relations.output, (node) => node.props?.className === 'input rel-type-select').props.value, 'SS');
    input(relations.output, (node) => node.type === 'input' && node.props.type === 'number').props.onChange({ target: { value: '3' } });
    view.sync();
    await input(view.drawer.output, (node) => node.type === 'button' && node.props.className === 'btn primary').props.onClick();
    await settle();
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0].id, 'new');
    assert.equal(saved[0][1].relatedEdits[0].id, 't1');
    assert.equal(saved[0][1].relatedEdits[0].patch.deps[0].predecessorId, 'new');
    assert.equal(saved[0][1].relatedEdits[0].patch.deps[0].type, 'SS');
    assert.equal(saved[0][1].relatedEdits[0].patch.deps[0].lagValue, 3);
    assert.equal(cancelled, 0);
  } finally { relations?.unmount(); view.close(); delete globalThis[CLIENT_STATE]; }
});


for (const planDetailsOpen of [false, true]) {
  test(`plan ayrıntıları ${planDetailsOpen ? 'açıkken' : 'kapalıyken'} son kapsam içi sorumlu kaldırılamaz`, async () => {
    const state = fixture();
    state.isExecutive = true;
    state.assignmentScopeSicils = ['100', '200'];
    globalThis[CLIENT_STATE] = state;
    const view = editorFor(planDetailsOpen);
    try {
      const remove = input(view.drawer.output, (node) => node.type === 'button' &&
        (node.props['aria-label']?.endsWith(' kaldır') || node.props.style?.width === 18));
      assert.equal(remove.props.disabled, true);
      remove.props.onClick();
      view.sync();
      assert.deepEqual(view.editor.output.props.task.assigneeIds, ['100']);
    } finally { view.close(); delete globalThis[CLIENT_STATE]; }
  });

  test(`plan ayrıntıları ${planDetailsOpen ? 'açıkken' : 'kapalıyken'} taslak hatırlatma, veri kipi ve sekme kapanışını korur`, async () => {
    const state = fixture();
    const registry = createTaskEditorDraftRegistry();
    let saves = 0;
    let switches = 0;
    state.actions = { registerTaskEditorDraft: registry.register, hasPendingChanges: registry.hasPendingChanges,
      flushPendingChanges: async () => registry.hasPendingChanges() ? unsavedTaskEditorResult() : { ok: true },
      closeTask: async () => ({ ok: true }), saveTaskEdits: async () => { saves++; return { ok: false, error: { message: 'Kayıt reddedildi' } }; } };
    globalThis[CLIENT_STATE] = state;
    const previousMode = DataModeContext._currentValue;
    DataModeContext._currentValue = { dataMode: 'actual', setDataMode: async () => { switches++; } };
    const listeners = new Map();
    globalThis.window = { addEventListener: (type, handler) => listeners.set(type, handler), removeEventListener: (type) => listeners.delete(type) };
    globalThis.document = { ...globalThis.window, visibilityState: 'visible' };
    const view = editorFor(planDetailsOpen);
    const guard = mountComponent(UnsavedChangesGuard, {});
    const indicator = mountComponent(DataModeIndicator, {});
    let reminder;
    try {
      assert.equal(registry.hasPendingChanges(), false);
      await view.editor.output.props.onUpdate('t1', { task: 'Kaydedilmeyen başlık' });
      assert.equal(registry.hasPendingChanges(), true);
      view.sync();
      const reminderElement = input(view.drawer.output, (node) => node.props?.size === 30 && node.props?.task);
      reminder = mountComponent(reminderElement.type, reminderElement.props);
      const mail = input(reminder.output, (node) => node.type === 'button');
      assert.equal(mail.props.disabled, true);
      let sent = 0;
      const previousFetch = globalThis.fetch;
      globalThis.fetch = async () => { sent++; throw new Error('Gönderilmemeli'); };
      try { await mail.props.onClick({ stopPropagation() {}, preventDefault() {} }); }
      finally { globalThis.fetch = previousFetch; }
      assert.equal(sent, 0);
      let prevented = false;
      listeners.get('beforeunload')({ preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
      await input(indicator.output, (node) => node.type === 'button').props.onClick();
      indicator.render();
      assert.equal(switches, 0);
      assert.ok(findElement(indicator.output, (node) => node.props?.role === 'alert'));
      assert.equal(saves, 0);
      await view.editor.output.props.onSave(view.editor.output.props.task);
      assert.equal(registry.hasPendingChanges(), true);
      await view.editor.output.props.onClose();
      assert.equal(registry.hasPendingChanges(), false);
      await input(indicator.output, (node) => node.type === 'button').props.onClick();
      assert.equal(switches, 1);
    } finally {
      reminder?.unmount(); guard.unmount(); indicator.unmount(); view.close();
      assert.equal(registry.hasPendingChanges(), false);
      DataModeContext._currentValue = previousMode;
      delete globalThis.window; delete globalThis.document; delete globalThis[CLIENT_STATE];
    }
  });
}

test('birikmiş proje taşıması tarih ve bağımlılık yetkilerini hemen daraltır', async () => {
  const state = fixture();
  state.projects.push({ id: 'p2', name: 'Atama projesi', accessLevel: 'PARTIAL' });
  state.assignableProjects = [{ id: 'p2', name: 'Atama projesi' }];
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  try {
    assert.equal(view.editor.output.props.canManageStructure, true);
    assert.equal((await view.editor.output.props.onUpdate('t1', { projectId: 'p2', wbsId: null })).ok, true);
    view.sync();
    assert.equal(view.editor.output.props.task.projectId, 'p2');
    assert.equal(view.editor.output.props.canManageStructure, false);
    assert.equal(view.editor.output.props.canEditTargetFinish, false);
    assert.equal(view.editor.output.props.canControlSchedule, false);
    for (const patch of [{ targetFinish: '2026-09-30' }, { deps: [{ id: 'other', type: 'FS' }] }]) {
      assert.equal((await view.editor.output.props.onUpdate('t1', patch)).ok, false);
      view.sync();
    }
    assert.equal(view.editor.output.props.task.targetFinish, undefined);
    assert.deepEqual(view.editor.output.props.task.deps, []);
    assert.equal((await view.editor.output.props.onUpdate('t1', { description: 'İzin verilen not' })).ok, true);
    view.sync();
    assert.equal(view.editor.output.props.task.description, 'İzin verilen not');
    assert.equal(view.editor.output.props.task.projectId, 'p2');
  } finally { view.close(); delete globalThis[CLIENT_STATE]; }
});

test('yalnızca tekrar üretimi ve ardıl düzenlemesi de kaydedilmemiş taslak sayılır', async () => {
  const state = fixture();
  state.tasks.push({ ...state.tasks[0], id: 't2' });
  const registry = createTaskEditorDraftRegistry();
  state.actions.registerTaskEditorDraft = registry.register;
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  try {
    await view.editor.output.props.onUpdateRelatedTask('t2', { deps: [{ id: 't1', type: 'FS', lagDays: 0 }] });
    assert.equal(registry.hasPendingChanges('t1'), true);
    assert.equal(registry.hasPendingChanges('t2'), true);
    assert.equal(registry.hasPendingChanges('t3'), false);
    await view.editor.output.props.onUpdateRelatedTask('t2', { deps: [] });
    assert.equal(registry.hasPendingChanges(), false);
    view.editor.output.props.onPrepareSeries();
    assert.equal(registry.hasPendingChanges(), true);
    view.sync();
    assert.equal(view.editor.output.props.hasUnsavedChanges, true);
  } finally { view.close(); delete globalThis[CLIENT_STATE]; }
  assert.equal(registry.hasPendingChanges(), false);
});

/** Not alanı kendi bileşenindedir ve değeri doğrudan bildirir. */
const holdsText = (value) => (node) => (['input', 'textarea'].includes(node.type) || node.type?.name === 'TaskNoteInput') && node.props.value === value;

for (const planDetailsOpen of [false, true]) {
  for (const field of ['task', 'description']) {
    test(`plan ayrıntıları ${planDetailsOpen ? 'açıkken' : 'kapalıyken'} ${field}: ortada yazarken hiçbir çizim eski kontrollü değeri geri vermez`, () => {
      const state = fixture();
      const original = 'Başlangıç ve sonuç';
      state.selectedTask[field] = original;
      globalThis[CLIENT_STATE] = state;
      const view = editorFor(planDetailsOpen);
      try {
        let value = original;
        let caret = 9;
        for (const typed of ['ı', 'ş', 'ğ', 'İ', 'ö']) {
          const control = input(view.drawer.output, holdsText(value));
          value = value.slice(0, caret) + typed + value.slice(caret);
          caret++;
          const frameCount = view.drawer.frames.length;
          control.props.onChange(typeof control.type === 'function' ? value : { target: { value, selectionStart: caret, selectionEnd: caret } });
          view.sync();
          for (const frame of view.drawer.frames.slice(frameCount)) {
            assert.ok(findElement(frame, holdsText(value)), 'Etki beklenmeden yeni değer çizilmelidir; eski değerin geri yazılması imleci taşır.');
          }
          assert.equal(view.editor.output.props.task[field], value);
        }
        assert.equal(state.tasks[0][field], original, 'Kaydet öncesinde kalıcı veri değişmemelidir.');
      } finally { view.close(); delete globalThis[CLIENT_STATE]; }
    });
  }
}

test('dış görev güncellemesi dokunulmamış alanı yeniler; başlık taslağı ve ilk sürüm korunur', async () => {
  const state = fixture();
  let saved;
  state.actions.saveTaskEdits = async (edits) => { saved = edits; return { ok: false, error: { message: 'Sürüm çakışması' } }; };
  globalThis[CLIENT_STATE] = state;
  const view = editorFor(true);
  try {
    await view.editor.output.props.onUpdate('t1', { task: 'Başlığa ekledim' });
    view.sync();
    const external = { ...state.selectedTask, version: 'v2', description: 'Dışarıdan gelen not' };
    state.tasks = [external];
    view.editor.render({ ...view.editor.output.props, task: external, tasks: [external], projects: state.projects,
      assignableProjects: [], people: state.people, currentUser: state.currentUser, scheduleRequests: [], nextDraftPlanRef: { current: null } });
    view.drawer.render(view.editor.output.props);
    assert.equal(view.editor.output.props.task.task, 'Başlığa ekledim');
    assert.equal(view.editor.output.props.task.description, 'Dışarıdan gelen not');
    await view.editor.output.props.onSave(view.editor.output.props.task);
    assert.equal(saved[0].version, 'v1');
    view.sync();
    assert.equal(view.editor.output.props.task.task, 'Başlığa ekledim');
  } finally { view.close(); delete globalThis[CLIENT_STATE]; }
});
