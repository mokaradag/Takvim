import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';

import { activeTitleToken, removeTitleToken, titleTokenSuggestions } from '../src/features/task-detail/taskTitleTokens.js';
import { planDetailsSummary } from '../src/features/task-detail/planDetailsSummary.js';
import { fmt, setAppDateDisplayFormat } from '../src/scheduling/dates/index.js';
import { button, click, enter, key, mountDom } from './helpers/clientDomHarness.mjs';

const { TaskDetailOverlay } = await import('../src/features/task-detail/TaskDetailOverlay.jsx');

const people = [
  { id: '100', employeeNo: '100', name: 'Ayşe Işık', role: 'Mühendis' },
  { id: '200', employeeNo: '200', name: 'Bora Kaya', role: 'Tekniker' }
];
const project = { id: 'p1', code: 'P-1', name: 'Test Projesi', accessLevel: 'FULL', tags: [{ name: 'Analiz', color: 'blue' }] };
const root = { id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Kök' };
const child = { id: 'paket', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'İş paketi' };
const draft = {
  id: 'yeni', task: '', projectId: 'p1', wbsId: 'kok', assigneeIds: ['100'], sorumlu: ['Ayşe Işık'], keyword: '',
  status: 'todo', priority: 'medium', deps: [], plannedStart: '2026-12-22', plannedFinish: '2026-12-24', targetFinish: '2026-12-24'
};

/** Taslak, uygulamadaki gibi durum katmanında tutulur; her değişiklik yeniden çizilir. */
function openNewTask(t, { task = draft, projects = [project], tasks = [], actions = {}, creating = true } = {}) {
  const saved = [];
  const state = {
    selectedTask: task, taskCreationDraft: creating ? { task } : null, tasks, projects, people, wbs: [root, child], calendars: [], baselines: [],
    taskBaselineSnapshots: [], scheduleRequests: [], assignableProjects: [], assignmentScopeSicils: [], currentUser: people[0],
    actions: {
      updateTaskDraft: (_id, patch) => {
        state.selectedTask = { ...state.selectedTask, ...patch };
        state.taskCreationDraft = { task: state.selectedTask };
        view.render();
        return { ok: true };
      },
      saveTaskDraft: async (input, options) => { saved.push([input, options]); return { ok: true, value: input }; },
      closeTask: async () => ({ ok: true }),
      ...actions
    }
  };
  const view = mountDom(TaskDetailOverlay, { planDetailsOpen: false }, state);
  t.after(() => view.unmount());
  return { view, saved, title: () => view.host.querySelector('input[aria-label="Görev başlığı"]') };
}

test('başlık kısayolu yalnızca boşluktan sonra ve imlecin bulunduğu sözcükte açılır', () => {
  assert.deepEqual(activeTitleToken('Rapor @ay'), { kind: 'person', query: 'ay', start: 6, end: 9 });
  assert.equal(activeTitleToken('#test').kind, 'project');
  assert.equal(activeTitleToken('Acil !').kind, 'priority');
  for (const text of ['ayse@kurum.com', 'C# eğitimi', 'Bitti!', '@ayşe tamam']) assert.equal(activeTitleToken(text), null, text);
  const text = 'Rapor @ay hazırla';
  assert.deepEqual(removeTitleToken(text, activeTitleToken(text, 9)), { text: 'Rapor hazırla', caret: 6 });
});

test('kısayol yalnızca var olan ve seçilebilen değerleri önerir', () => {
  const context = { people, projectOptions: [{ value: 'p1', label: 'P-1 Test Projesi', keywords: ['P-1'] }] };
  const labels = (text, extra = {}) => titleTokenSuggestions(activeTitleToken(text), { ...context, ...extra }).map((item) => item.label);
  assert.deepEqual(labels('@IŞIK'), ['Ayşe Işık']);
  assert.deepEqual(labels('@200'), ['Bora Kaya']);
  assert.deepEqual(labels('#test'), ['P-1 Test Projesi']);
  assert.deepEqual(labels('!yük'), ['Yüksek']);
  assert.deepEqual(labels('@bilinmeyen'), []);
  // Sorumlu seçme yetkisi yoksa kısayol da kişi önermez.
  assert.deepEqual(labels('@ay', { canManageAssignees: false }), []);
  assert.deepEqual(titleTokenSuggestions(null, context), []);
});

test('kapalı plan bölümü görevin taşıdığı bilgiyi özetler', () => {
  setAppDateDisplayFormat('pattern');
  const range = `${fmt('2026-12-22', 'dd MMM')} – ${fmt('2026-12-24', 'dd MMM yyyy')}`;
  assert.equal(planDetailsSummary(draft, [root, child]), range);
  assert.equal(planDetailsSummary({ ...draft, wbsId: 'paket', progress: 40, deps: [{}, {}] }, [root, child]), `${range} · 1.1 İş paketi · %40 · 2 öncül`);
  assert.equal(planDetailsSummary({ plannedStart: '2026-12-22', plannedFinish: '2026-12-22', milestone: true, progress: 10 }), `${fmt('2026-12-22', 'dd MMM yyyy')} · Kilometre taşı`);
  assert.equal(planDetailsSummary({}), 'Plan tarihi yok');
});

test('kısayolla seçilen kişi ve öncelik ilgili alana yazılır, metinden çıkar', async (t) => {
  const { saved, title } = openNewTask(t);
  enter(title(), 'Raporu gönder @bo');
  assert.equal(title().getAttribute('aria-expanded'), 'true');
  key('Enter', title());
  assert.equal(title().value, 'Raporu gönder ');
  enter(title(), 'Raporu gönder !kri');
  key('Enter', title());
  assert.equal(saved.length, 0, 'Öneri seçmek kaydetmemelidir.');
  await act(async () => { key('Enter', title()); });
  await act(async () => { click(button('Bu Şekilde Kaydet')); });
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0].task, 'Raporu gönder');
  assert.deepEqual(saved[0][0].assigneeIds, ['100', '200']);
  assert.equal(saved[0][0].priority, 'critical');
  // Görünmeyen plan alanları varsayılan taslaktaki değeriyle gider.
  assert.deepEqual([saved[0][0].plannedStart, saved[0][0].plannedFinish, saved[0][0].wbsId], ['2026-12-22', '2026-12-24', 'kok']);
});

test('yazının ortasında seçilen kısayoldan sonra imleç yerinde kalır', (t) => {
  const { title } = openNewTask(t);
  enter(title(), 'Rapor !kri hazırla');
  title().setSelectionRange(10, 10);
  click(title());
  key('Enter', title());
  assert.deepEqual([title().value, title().selectionStart], ['Rapor hazırla', 6]);
});

test('dışarı tıklamak boş pencereyi kapatır, yazılmış notu silmez', (t) => {
  let closed = 0;
  const { view } = openNewTask(t, { actions: { cancelTaskDraft: () => { closed += 1; } } });
  const note = view.host.querySelector('#yeni-gorev-not');
  const outside = view.host.querySelector('.composer-backdrop');
  enter(note, 'Toplantı notu');
  click(outside);
  assert.equal(closed, 0);
  enter(note, '');
  click(outside);
  assert.equal(closed, 1);
});

test('boş başlık kaydedilmez; neden alanın yanında açıklanır', async (t) => {
  const { view, saved, title } = openNewTask(t);
  await act(async () => { click(button('Oluştur', view.host)); });
  assert.equal(saved.length, 0);
  assert.equal(title().getAttribute('aria-invalid'), 'true');
  assert.match(view.host.querySelector('.composer-hint').textContent, /görev başlığı girin/);
  assert.equal(document.activeElement, title());
});

test('etiket katalogdan seçilen açılır listedir; kayıtlı eski etiket sessizce silinmez', (t) => {
  const { view } = openNewTask(t, { task: { ...draft, keyword: 'Eski etiket' } });
  const trigger = view.host.querySelector('[aria-label="Etiket"]');
  assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
  assert.match(trigger.textContent, /Eski etiket/);
  assert.equal(view.host.querySelector('input[aria-label="Etiket"]'), null);
  trigger.getBoundingClientRect = () => new window.DOMRect(120, 80, 240, 30);
  click(trigger);
  const options = [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
  assert.ok(options.some((text) => text.includes('Eski etiket') && text.includes('Katalogda yok')));
  assert.ok(options.some((text) => text.includes('Analiz')));
});

test('yalnızca kendine görev açabilen kişiye sorumlu seçici sunulmaz', (t) => {
  const { view } = openNewTask(t, {
    projects: [{ ...project, accessLevel: 'PARTIAL' }],
    tasks: [{ id: 'kendi', projectId: 'p1', assigneeIds: ['100'], isCurrentUserAssignee: true }]
  });
  assert.equal(view.host.querySelector('[aria-label="Sorumlu ekle"]'), null);
  assert.equal(view.host.querySelector('[aria-label="Ayşe Işık kaldır"]'), null);
  assert.match(view.host.textContent, /yalnızca kendinize görev açabilirsiniz/);
});

test('taslak yalnızca kendine görev açılabilen projeye taşınınca sorumlu oturum sahibi olur', async (t) => {
  const { view, saved, title } = openNewTask(t, {
    task: { ...draft, assigneeIds: ['200'], sorumlu: ['Bora Kaya'] },
    projects: [project, { ...project, id: 'p2', code: 'P-2', name: 'Dar Proje', accessLevel: 'PARTIAL' }],
    tasks: [{ id: 'kendi', projectId: 'p2', assigneeIds: ['100'], isCurrentUserAssignee: true }]
  });
  enter(title(), 'Taşınan iş #dar');
  key('Enter', title());
  assert.equal(view.host.querySelector('[aria-label="Sorumlu ekle"]'), null);
  await act(async () => { click(button('Oluştur', view.host)); });
  const [kayit] = saved[0];
  assert.deepEqual([kayit.task, kayit.projectId, kayit.assigneeIds], ['Taşınan iş', 'p2', ['100']]);
});

test('Ayrıntılı görünüm aynı taslağı aynı pencerede sürdürür', async (t) => {
  const { view, saved, title } = openNewTask(t, { task: { ...draft, wbsId: 'paket' } });
  enter(title(), 'Taşınan başlık');
  click(button('Ayrıntılı', view.host));
  const composer = view.host.querySelector('.task-composer');
  assert.ok(composer);
  assert.equal(view.host.querySelector('.task-window'), null, 'İkinci bir pencere açılmaz.');
  assert.equal(title().value, 'Taşınan başlık');
  const status = composer.querySelector('[aria-label="Görev durumu"]');
  assert.deepEqual([...status.querySelectorAll('button')].map((item) => item.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  await act(async () => { click(button('Oluştur', composer)); });
  assert.equal(saved[0][0].task, 'Taşınan başlık');
});

test('plan ayrıntıları kapalıyken kaydedilen mevcut görevin planı değişmez', async (t) => {
  const existing = {
    ...draft, id: 'eski', version: 'v1', task: 'Mevcut görev', wbsId: 'paket', progress: 40, recurrence: 'FREQ=WEEKLY;COUNT=3',
    actualStart: '2026-12-22', deps: [{ predecessorId: 'x', type: 'FS', lagDays: 0 }]
  };
  const edits = [];
  const { view } = openNewTask(t, {
    task: existing, tasks: [existing], creating: false,
    actions: { saveTaskEdits: async (batch) => { edits.push(batch); return { ok: true, value: existing }; } }
  });
  assert.equal(view.host.querySelector('.task-composer'), null, 'Mevcut görev çekmecede açılır.');
  click([...view.host.querySelectorAll('[aria-label="Görev önceliği"] button')].find((node) => node.textContent.includes('Yüksek')));
  await act(async () => { click(button('Kaydet', view.host)); });
  assert.deepEqual(edits, [[{ id: 'eski', version: 'v1', patch: { priority: 'high' } }]]);
});

test('imleç ortadayken tüm kısayol çıkar, aynı adlı adaylar sicilleriyle ayrılır', () => {
  const text = 'Rapor @ayşe bugün';
  const token = activeTitleToken(text, 9);
  assert.equal(token.query, 'ay');
  assert.equal(removeTitleToken(text, token).text, 'Rapor bugün');
  const matches = titleTokenSuggestions(token, { people: [people[0], { ...people[0], id: '210', employeeNo: '210' }] });
  assert.deepEqual(matches.map((item) => item.description), ['Mühendis · 100', 'Mühendis · 210']);
});

test('öneride bileşim, sağ tık, ters sekme ve basılı Enter görev kaydetmez', (t) => {
  const { title, saved, view } = openNewTask(t);
  enter(title(), 'Rapor !');
  key('ArrowUp', title());
  assert.equal(view.host.querySelector('[role="option"]:last-child').getAttribute('aria-selected'), 'true');
  enter(title(), 'Rapor !kri');
  key('Enter', title(), { isComposing: true });
  key('Tab', title(), { shiftKey: true });
  act(() => view.host.querySelector('[role="option"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 })));
  assert.equal(title().value, 'Rapor !kri');
  key('Enter', title());
  assert.equal(title().value, 'Rapor ');
  key('Enter', title(), { repeat: true });
  assert.equal(saved.length, 0);
});

test('geçersiz termin kayıt, ardışık kayıt ve görünüm değişimini engeller', (t) => {
  const { view, title, saved } = openNewTask(t);
  enter(title(), 'Rapor');
  const date = view.host.querySelector('input[aria-label="Termin"]');
  enter(date, '31/02/2026');
  for (const action of [button('Oluştur'), button('Oluştur ve yenisine geç'), button('Ayrıntılı')]) {
    click(action);
    assert.equal(document.activeElement, date);
  }
  key('Enter', title());
  assert.equal(saved.length, 0);
  assert.equal(view.host.querySelector('.composer-layer.is-detailed'), null);
});

test('aynı projeyi başlıktan seçmek etiketi ve alt iş paketini sıfırlamaz', async (t) => {
  const { title, saved } = openNewTask(t, { task: { ...draft, keyword: 'Analiz', wbsId: 'paket' } });
  enter(title(), 'İş #test');
  key('Enter', title());
  await act(async () => { key('Enter', title()); });
  assert.equal(saved[0][0].keyword, 'Analiz');
  assert.equal(saved[0][0].wbsId, 'paket');
});

test('başlıksız görevde termin değişikliği dış tıklamayla kaybolmaz', (t) => {
  let cancelled = false;
  const { view } = openNewTask(t, { actions: { cancelTaskDraft: () => { cancelled = true; } } });
  click(button('Haftaya'));
  click(view.host.querySelector('.composer-backdrop'));
  assert.equal(cancelled, false);
});

test('yıl aşan kapalı plan iki yılı da gösterir', () => {
  setAppDateDisplayFormat('pattern');
  assert.match(planDetailsSummary({ plannedStart: '2026-12-30', plannedFinish: '2027-01-04' }), /2026.*2027/);
});

test('eski etiket yinelenmez ve arama temizleme tuşu yeni etiket seçmez', (t) => {
  const { view } = openNewTask(t, { task: { ...draft, keyword: 'Eski etiket' } });
  const trigger = view.host.querySelector('[aria-label="Etiket"]');
  trigger.getBoundingClientRect = () => new window.DOMRect(120, 80, 240, 30);
  click(trigger);
  const input = document.querySelector('.searchable-select-search input');
  enter(input, 'eski etiket');
  assert.equal(document.querySelectorAll('[role="option"]').length, 1);
  enter(input, 'Yeni etiket');
  const clear = document.querySelector('[aria-label="Aramayı temizle"]');
  clear.focus();
  key('Enter', clear);
  assert.match(trigger.textContent, /Eski etiket/);
  click(clear);
  assert.equal(input.value, '');
  assert.equal(document.activeElement, input);
});

test('İstanbul gece yarısını geçtiğinde termin kısayolları takvim gününü izler', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T21:15:00Z') });
  const { saved, title } = openNewTask(t, { task: { ...draft, wbsId: 'paket' } });
  enter(title(), 'Yeni yıl');
  for (const [label, date] of [['Bugün', '2027-01-01'], ['Yarın', '2027-01-02'], ['Haftaya', '2027-01-08']]) {
    click(button(label));
    await act(async () => { key('Enter', title()); });
    assert.equal(saved.at(-1)[0].targetFinish, date);
  }
});

test('görev kaydı proje taslağını korur, proje kaydı etiket düzenlemesini tamamlar', async (t) => {
  const { ProjectWorkspaceView } = await import('../src/features/project/ProjectWorkspaceView.jsx');
  const state = {
    workspace: { selectedProject: { ...project, source: 'manual' }, projects: [{ ...project, source: 'manual' }], tasks: [] }, people, tasks: [], wbs: [], schedule: null, calendars: [], baselines: [], taskBaselineSnapshots: [],
    actions: { updateProject: async (id, form) => {
      state.workspace.selectedProject = { ...state.workspace.selectedProject, name: form.name, tags: form.tags };
      return { ok: true, value: state.workspace.selectedProject };
    } }
  };
  const view = mountDom(ProjectWorkspaceView, {}, state);
  t.after(() => view.unmount());
  click(view.host.querySelector('#project-tab-tanim'));
  const name = view.host.querySelectorAll('form input')[1];
  enter(name, 'Bekleyen ad');
  enter(view.host.querySelector('[placeholder="Yeni etiket adı"]'), 'Yönetim');
  click(button('Etiket ekle'));
  state.tasks = [draft];
  view.render();
  assert.equal(name.value, 'Bekleyen ad');
  const save = view.host.querySelector('form button[type="submit"]');
  assert.equal(save.disabled, false);
  await act(async () => { click(save); });
  view.render();
  assert.ok(state.workspace.selectedProject.tags.some((tag) => tag.name === 'Yönetim'));
  assert.equal(save.disabled, true);
});

test('proje kodunda ASCII harfleri eşleşir, kişi adında Türkçe ayrımı korunur', () => {
  const context = { people: [{ id: '1', name: 'Işık' }], projectOptions: [{ value: 'p', label: 'API · Ağ', keywords: ['API'] }] };
  assert.equal(titleTokenSuggestions(activeTitleToken('#api'), context)[0].value, 'p');
  assert.equal(titleTokenSuggestions(activeTitleToken('#i'), context)[0].value, 'p');
  assert.deepEqual(titleTokenSuggestions(activeTitleToken('#p'), { projectOptions: [{ value: 'p', label: 'Ağ' }] }), []);
  assert.deepEqual(titleTokenSuggestions(activeTitleToken('@i'), context), []);
  assert.equal(titleTokenSuggestions(activeTitleToken('@ı'), context)[0].value, '1');
});
