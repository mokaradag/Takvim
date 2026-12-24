import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, columnFilter, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { catalogEntries, catalogRenames, catalogTags, catalogUsage, sortCatalogEntries } from '../src/features/project/projectTagCatalog.js';
import { criticalGap, projectRows, spanTicks } from '../src/features/project/projectRows.js';
import { buildPortfolioSchedule } from '../src/state/selectors/scheduleSelectors.js';

const { ProjectWorkspaceView } = await import('../src/features/project/ProjectWorkspaceView.jsx');

const PEOPLE = [
  { id: '1001', employeeNo: '1001', name: 'Ayşe Ak', role: 'Mühendis', organization: {} },
  { id: '1002', employeeNo: '1002', name: 'Can Işık', role: 'Yönetici', organization: {} }
];
const project = (id, code, name, fields) => ({ id, code, name, accessLevel: 'FULL', source: 'manual', leadId: '1002', color: 'blue', ...fields });
const PROJECTS = [
  project('p1', 'AV-10', 'Aviyonik', { projectTypeCode: 'GP', tagCatalog: [{ name: 'Analiz', color: 'blue', icon: 'Flag' }, { name: 'Bakım' }] }),
  project('p2', 'GV-20', 'Gövde', { projectTypeCode: 'SP', leadId: '1001' }),
  project('p3', 'KP-30', 'Kapanan', { projectTypeCode: 'KP' })
];
const WBS = [
  { id: 'kok', projectId: 'p1', parentId: null, code: '1', name: 'Aviyonik', sortOrder: 1, version: '1' },
  { id: 'dal', projectId: 'p1', parentId: 'kok', code: '1.1', name: 'Donanım', sortOrder: 1, version: '1' },
  { id: 'yaprak', projectId: 'p1', parentId: 'dal', code: '1.1.1', name: 'Kart', sortOrder: 1, version: '1' }
];
const task = (id, name, fields) => ({
  id, task: name, projectId: 'p1', status: 'todo', progress: 0, priority: 'medium', version: `s-${id}`, wbsId: 'yaprak',
  assigneeIds: ['1001'], sorumlu: ['Ayşe Ak'], deps: [], plannedDurationDays: 5, ...fields
});
const TASKS = [
  task('eski', 'Geciken iş', { plannedStart: '2020-07-06', plannedFinish: '2020-07-10', targetFinish: '2020-07-13', keyword: 'Analiz' }),
  task('biten', 'Biten iş', { status: 'done', progress: 100, plannedStart: '2020-07-01', plannedFinish: '2020-07-03' }),
  task('kritik', 'Ardıl iş', { plannedStart: '2020-07-13', plannedFinish: '2020-07-17', targetFinish: '2099-01-01', deps: [{ id: 'eski', type: 'FS', lag: 0 }] }),
  task('baska', 'Gövde işi', { projectId: 'p2', wbsId: null, assigneeIds: ['1002'], sorumlu: ['Can Işık'], plannedStart: '2020-07-06', plannedFinish: '2020-07-10' })
];

/** Projeler'i açar; proje seçimi ve gezinme `calls` içinde izlenir. */
function openProjects(t, { selected = null, projects = PROJECTS, tasks = TASKS, props = {}, extra = {}, answers = {} } = {}) {
  const calls = [];
  const state = {
    tasks, projects, wbs: WBS, people: PEOPLE, calendars: [], baselines: [], taskBaselineSnapshots: [],
    canCreateProjects: true, isSystemAdmin: false, currentUser: { id: '9001', employeeNo: '9001', role: 'admin', accessLevel: 'ADMIN' }, session: { dataMode: 'demo' },
    workspace: { mode: 'portfolio', projects, tasks, wbs: WBS, people: PEOPLE, selectedProject: null },
    schedule: buildPortfolioSchedule({ tasks, projects }),
    actions: Object.fromEntries(['openTask', 'addProject', 'updateProject', 'deleteProject'].map((name) => [name, async (...input) => { calls.push([name, ...input]); return answers[name]?.(...input) || { ok: true }; }])),
    ...extra
  };
  const select = (id) => {
    const found = projects.find((item) => item.id === id) || null;
    state.workspace = { ...state.workspace, mode: found ? 'project' : 'portfolio', selectedProject: found, tasks: found ? tasks.filter((item) => item.projectId === id) : tasks };
  };
  state.actions.selectWorkspace = (id) => { calls.push(['selectWorkspace', id]); select(id); act(() => rerender((value) => value + 1)); };
  let rerender = () => {};
  select(selected);
  function Screen() {
    rerender = React.useState(0)[1];
    const [listView, setListView] = React.useState('cizelge');
    return React.createElement(ProjectWorkspaceView, { listView, onListViewChange: setListView, onNavigate: (...input) => calls.push(['onNavigate', ...input]), ...props });
  }
  const view = mountDom(Screen, {}, state);
  t.after(() => view.unmount());
  return { view, host: view.host, state, calls };
}
const names = (host) => [...host.querySelectorAll('.project-row .project-name b')].map((node) => node.textContent);
const figures = (host) => [...host.querySelectorAll('.plan-footline > span')].map((node) => node.textContent);
const tab = (host, label) => [...host.querySelectorAll('[role="tab"]')].find((node) => node.textContent.trim() === label);
const panel = (host) => host.querySelector('[role="tabpanel"]:not([hidden])');

test('proje satırı toplamlarını görevlerinden okur; kapalı işler açık ve kritik sayılmaz', () => {
  const [first, second, empty] = projectRows({ projects: PROJECTS, tasks: TASKS, people: PEOPLE, schedule: buildPortfolioSchedule({ tasks: TASKS, projects: PROJECTS }), baselines: [], snapshots: [], calendars: [], todayKey: '2026-12-23' });
  assert.deepEqual([first.total, first.open, first.done, first.late], [3, 2, 1, 1]);
  assert.equal(first.critical, 2, 'zincirin iki açık işi kritiktir');
  assert.deepEqual([first.start, first.finish], ['2020-07-01', '2020-07-17']);
  assert.equal(second.lead.name, 'Ayşe Ak');
  assert.equal(empty.archived, true);
  assert.deepEqual([empty.total, empty.critical, empty.progress], [0, null, null], 'görevi olmayan projede sayı uydurulmaz');
});

test('bütün görevleri görünmeyen projede kritik yol sayısı boş kalır', () => {
  const projects = [{ ...PROJECTS[0], accessLevel: 'PARTIAL' }];
  const [row] = projectRows({ projects, tasks: TASKS, people: [], schedule: { tasks: {}, projects: { p1: { error: 'PROJECT_NETWORK_INCOMPLETE' } } }, baselines: [], snapshots: [], calendars: [], todayKey: '2026-12-23' });
  assert.equal(row.critical, null);
  assert.equal(row.partial, true);
});

test('zaman ölçeğinde etiketler birbirine ve kenara değmez', () => {
  assert.deepEqual(spanTicks(null), []);
  for (const [start, finish, days] of [['2026-04-07', '2027-03-24', 352], ['2026-04-20', '2027-02-03', 290], ['2026-01-01', '2026-02-10', 41], ['2015-03-01', '2032-01-01', 6150]]) {
    const ticks = spanTicks({ start, finish, days });
    assert.ok(ticks.length >= 1 && ticks.length <= 5, `${start}: ${ticks.length}`);
    assert.ok(ticks.every(({ left }) => left >= 0 && left <= 80));
    assert.ok(ticks.every(({ left }, index) => !index || left - ticks[index - 1].left >= 20), `${start}: etiketler sıkışık`);
  }
});

test('proje listesi türlerine göre kümelenir, tamamlananlar istenince görünür', (t) => {
  const { host } = openProjects(t);
  assert.deepEqual(names(host), ['Aviyonik', 'Gövde']);
  assert.deepEqual([...host.querySelectorAll('.project-type th')].map((node) => node.textContent), ['Geliştirme projesi1 proje', 'Sözleşmeli proje1 proje']);
  assert.deepEqual(figures(host), ['2 proje', '3 açık görev', '1 geciken']);
  click(button('Tamamlananlar 1', host));
  assert.deepEqual(names(host), ['Aviyonik', 'Gövde', 'Kapanan']);
});

test('arama ada, koda ve sorumluya bakar; toplam görünen projelerindir', (t) => {
  const { host } = openProjects(t);
  const search = host.querySelector('[aria-label="Proje ara"]');
  enter(search, 'gv-20');
  assert.deepEqual(names(host), ['Gövde']);
  enter(search, 'IŞIK');
  assert.deepEqual(names(host), ['Aviyonik'], 'sorumlunun adı Türkçe küçük harfle eşleşir');
  assert.deepEqual(figures(host), ['1 proje', '2 açık görev', '1 geciken']);
  enter(search, 'bulunmaz');
  assert.match(host.querySelector('.project-table').textContent, /Aramayla eşleşen proje bulunamadı/);
});

test('hiç proje yokken boş liste aramayı suçlamaz', (t) => {
  const { host } = openProjects(t, { projects: [], tasks: [] });
  assert.match(host.querySelector('.project-table').textContent, /Gösterilecek proje yok/);
  assert.doesNotMatch(host.querySelector('.project-table').textContent, /Aramayla/);
});

test('sütunlar sıralanır ve süzülür; tür süzgeci araç çubuğuyla ortaktır', (t) => {
  const { host } = openProjects(t);
  click(button('Cetvel', host));
  click(button('Tamamlananlar 1', host));
  click([...host.querySelectorAll('.col-th-btn')].find((node) => node.textContent.trim() === 'Proje'));
  assert.deepEqual(names(host), ['Aviyonik', 'Gövde', 'Kapanan']);
  click([...host.querySelectorAll('.col-th-btn')].find((node) => node.textContent.trim() === 'Proje'));
  assert.deepEqual(names(host), ['Kapanan', 'Gövde', 'Aviyonik']);
  click(columnFilter('Tür', host));
  click([...document.querySelectorAll('.col-filter-opt')].find((node) => node.textContent.includes('SP · Sözleşmeli proje')).querySelector('input'));
  assert.deepEqual(names(host), ['Gövde']);
  assert.match(host.querySelector('.project-type-select').textContent, /SP · Sözleşmeli proje/);
});

test('satır projeyi seçer; proje sayfası Özet ile açılır ve listeye dönülür', (t) => {
  const { host, calls } = openProjects(t);
  click(host.querySelector('.project-row td'));
  assert.deepEqual(calls.at(-1), ['selectWorkspace', 'p1']);
  assert.equal(tab(host, 'Özet').getAttribute('aria-selected'), 'true');
  assert.match(panel(host).querySelector('dl').textContent, /Açık2Geciken1Kritik yolda2/);
  assert.match(panel(host).querySelector('.project-branches').textContent, /1\.1Donanım1 geciken2 açık/);
  click(button('Projeler', host));
  assert.deepEqual(calls.at(-1), ['selectWorkspace', null]);
  assert.deepEqual(names(host), ['Aviyonik', 'Gövde']);
});

test('ana dal Yapı görünümünü o düğümle, Gantt düğmesi çizelgeyi açar', (t) => {
  const { host, calls } = openProjects(t, { selected: 'p1' });
  click(host.querySelector('.project-branches button'));
  assert.deepEqual(calls.at(-1), ['onNavigate', 'yapi', { focusPlan: true, nodeId: 'dal' }]);
  click(button('Gantt', host));
  assert.deepEqual(calls.at(-1), ['onNavigate', 'gantt', { focusPlan: true }]);
});

test('sekmeler ok, Home ve End tuşlarıyla gezilir; odak seçili sekmededir', (t) => {
  const { host } = openProjects(t, { selected: 'p1' });
  const press = (key) => act(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  act(() => tab(host, 'Özet').focus());
  for (const [key, label] of [['ArrowLeft', 'Tanım'], ['ArrowRight', 'Özet'], ['ArrowRight', 'Ekip'], ['End', 'Tanım'], ['Home', 'Özet']]) {
    press(key);
    assert.equal(document.activeElement.textContent.trim(), label);
    assert.equal(tab(host, label).getAttribute('aria-selected'), 'true');
    assert.equal(host.querySelectorAll('[role="tab"][tabindex="0"]').length, 1);
  }
});

test('ekip sekmesi yalnız projede açık işi olanları gösterir; sayı bütün projelerin yüküdür', (t) => {
  const tasks = [...TASKS, task('ek', 'Gövde yükü', { projectId: 'p2', wbsId: null, plannedStart: '2020-07-06', plannedFinish: '2020-07-10' })];
  const { host } = openProjects(t, { selected: 'p1', tasks });
  click(tab(host, 'Ekip'));
  const rows = [...panel(host).querySelectorAll('tbody tr')];
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /Ayşe Ak/);
  const cell = rows[0].querySelector('.team-load button');
  assert.equal(cell.textContent.trim(), '3', 'üç açık iş aynı ilk iş gününe düşer');
  assert.match(cell.getAttribute('aria-label'), /Bu projede 2\./);
  assert.equal(cell.querySelector('.team-share').style.width, '66.66666666666666%');
});

test('tanım taslağı sekme değişince korunur ve yalnız değişince kaydedilir', async (t) => {
  const { host, calls } = openProjects(t, { selected: 'p1' });
  click(tab(host, 'Tanım'));
  const save = () => panel(host).querySelector('button[type="submit"]');
  assert.equal(save().disabled, true);
  enter(panel(host).querySelectorAll('.project-field > input')[1], 'Yeni ad');
  click(tab(host, 'Özet'));
  click(tab(host, 'Tanım'));
  assert.equal(panel(host).querySelectorAll('.project-field > input')[1].value, 'Yeni ad');
  await act(async () => { click(save()); });
  assert.equal(calls.at(-1)[0], 'updateProject');
  assert.equal(calls.at(-1)[2].name, 'Yeni ad');
  assert.equal(calls.at(-1)[2].dataDate, '');
});

test('kurumsal projede kod, ad ve sorumlu değişmez; nedeni yazılıdır', (t) => {
  const { host } = openProjects(t, { selected: 'p1', projects: [{ ...PROJECTS[0], source: 'corporate' }] });
  click(tab(host, 'Tanım'));
  assert.deepEqual([...panel(host).querySelectorAll('.project-field > input')].map((node) => node.disabled), [true, true]);
  assert.match(panel(host).querySelector('.project-field .project-lead').textContent, /Can Işık/);
  assert.equal(panel(host).querySelectorAll('[aria-label="Proje sorumlusu"] ').length, 0);
  assert.match(panel(host).textContent, /kodu, adı ve sorumlusu kaynak sistemden gelir/);
  assert.equal([...panel(host).querySelectorAll('button')].filter((node) => /Projeyi sil/.test(node.textContent)).length, 0);
});

test('etiketin adı, rengi ve simgesi değişir; kullanılan etiket kaldırılamaz', async (t) => {
  const { host, calls } = openProjects(t, { selected: 'p1' });
  click(tab(host, 'Tanım'));
  const tag = (name) => [...panel(host).querySelectorAll('.project-tags li button')].find((node) => node.textContent.startsWith(name));
  const editor = () => document.querySelector('.tag-editor');
  assert.match(tag('Analiz').textContent, /1 görev/);
  click(tag('Analiz'));
  assert.equal(button('Kaldır', editor()).disabled, true);
  enter(editor().querySelector('input'), 'bakım');
  click(button('Tamam', editor()));
  assert.match(editor().querySelector('[role="alert"]').textContent, /katalogda zaten var/);
  enter(editor().querySelector('input'), 'Çözümleme');
  click(button('Mor', editor()));
  click(button('Hedef', editor()));
  click(button('Tamam', editor()));
  assert.equal(document.querySelectorAll('.tag-editor').length, 0);
  assert.match(tag('Çözümleme').textContent, /1 görev/, 'yeniden adlandırma kullanımı sıfırlamaz');
  click(tag('Bakım'));
  click(button('Kaldır', editor()));
  assert.equal(panel(host).querySelectorAll('.project-tags li').length, 1);
  await act(async () => { click(panel(host).querySelector('button[type="submit"]')); });
  const [, id, form] = calls.at(-1);
  assert.equal(id, 'p1');
  assert.deepEqual(form.tags, [{ name: 'Çözümleme', color: 'purple', icon: 'Target' }]);
  assert.deepEqual(form.tagRenames, [{ from: 'Analiz', to: 'Çözümleme' }]);
});

test('görevlerin tamamı görünmüyorsa etiket kullanımı doğrulanamaz ve kayıt kapalıdır', (t) => {
  const { host } = openProjects(t, { selected: 'p1', projects: [{ ...PROJECTS[0], accessLevel: 'PARTIAL' }] });
  click(tab(host, 'Tanım'));
  assert.equal(panel(host).querySelectorAll('.project-tags').length, 0);
  enter(panel(host).querySelectorAll('.project-field > input')[1], 'Yeni ad');
  assert.equal(panel(host).querySelector('button[type="submit"]').disabled, true);
  assert.match(panel(host).textContent, /etiket kullanımı doğrulanamıyor/);
});

test('yönetici boş serbest projeyi onayla siler; görevi olan proje silinemez', async (t) => {
  const extra = { isSystemAdmin: true };
  const full = openProjects(t, { selected: 'p1', extra });
  click(tab(full.host, 'Tanım'));
  assert.equal(button('Projeyi sil', full.host).disabled, true);
  full.view.unmount();
  const { host, calls } = openProjects(t, { selected: 'p3', extra, answers: { deleteProject: () => ({ ok: false, error: { message: 'Kayıt kullanımda.' } }) } });
  click(tab(host, 'Tanım'));
  click(button('Projeyi sil', host));
  assert.equal(calls.length, 0, 'onaydan önce silinmez');
  await act(async () => { click(button('Sil')); });
  assert.deepEqual(calls.at(-1), ['deleteProject', 'p3']);
  assert.match(document.querySelector('.plan-editor').textContent, /Kayıt kullanımda\./);
});

test('proje oluşturma yetkisi olmayan oturumda düğme kapalıdır', (t) => {
  const { host } = openProjects(t, { extra: { canCreateProjects: false } });
  const create = button('Yeni proje', host);
  assert.equal(create.disabled, true);
  assert.match(create.title, /yetkiniz bulunmuyor/);
});

test('odak düzeninde seçilen projenin özeti yanında açılır', (t) => {
  const { host, calls } = openProjects(t);
  click(button('Odak', host));
  const picks = [...host.querySelectorAll('.project-focus > ul button')];
  assert.deepEqual(picks.map((node) => node.querySelector('b').textContent), ['Aviyonik', 'Gövde']);
  click(picks[1]);
  assert.match(host.querySelector('.project-focus h2').textContent, /Gövde/);
  click(button('Projeyi aç', host));
  assert.deepEqual(calls.at(-1), ['selectWorkspace', 'p2']);
});

test('etiket kimliği ada değil girdiye bağlıdır; boş katalog yetkilidir', () => {
  const [entry] = catalogEntries({ id: 'p1', tagCatalog: [{ name: 'A' }] }, []);
  const added = { name: 'C', entryId: 'yeni', origin: null };
  assert.deepEqual(catalogRenames([{ ...entry, name: 'B' }, added]), [{ from: 'A', to: 'B' }], 'yeni girdi eski adı taşımaz');
  assert.equal(catalogUsage([{ projectId: 'p1', keyword: 'A' }], 'p1')({ ...entry, name: 'B' }), 1);
  assert.deepEqual(catalogEntries({ id: 'p1', tagCatalog: [] }, [{ projectId: 'p1', keyword: 'Eski' }]), []);
  assert.deepEqual(catalogEntries({ id: 'p1', tags: [] }, [{ projectId: 'p1', keyword: 'Eski' }]), []);
  assert.deepEqual(catalogEntries({ id: 'p1' }, [{ projectId: 'p1', keyword: 'Eski' }, { projectId: 'p1', keyword: 'Yeni' }]).map(({ name }) => name), ['Eski']);
  const sorted = sortCatalogEntries([{ name: ' ılık ' }, { name: 'Çelik' }, { name: 'çelik' }, { name: '' }]);
  assert.deepEqual(sorted.map(({ name }) => name), ['Çelik', 'ılık']);
  assert.deepEqual(Object.keys(catalogTags(sorted)[0]).sort(), ['color', 'icon', 'name']);
});

test('etiket taslağından Escape ile çıkmak adı değiştirmez ve açık renk seçimini korur', (t) => {
  const { host } = openProjects(t, { selected: 'p1' });
  click(tab(host, 'Tanım'));
  const tag = () => panel(host).querySelector('.project-tags li button');
  click(tag());
  enter(document.querySelector('.tag-editor input'), 'Geçici ad');
  click(button('Mor', document.querySelector('.tag-editor')));
  key('Escape');
  assert.equal(document.querySelector('.tag-editor'), null);
  assert.match(tag().textContent, /Analiz/);
  click(tag());
  assert.equal(button('Mor', document.querySelector('.tag-editor')).getAttribute('aria-pressed'), 'true');
});

test('katalog sırası değişse de açık etiket korunur, dışarıdan yeniden adlandırılınca eski değer yazılmaz', async (t) => {
  const { ProjectTags } = await import('../src/features/project/ProjectTags.jsx');
  const changes = [];
  const props = { values: catalogEntries(PROJECTS[0], []), usageOf: () => 0, onChange: (value) => changes.push(value) };
  const view = mountDom(ProjectTags, props);
  t.after(view.unmount);
  click(view.host.querySelector('li button'));
  view.render({ ...props, values: [...props.values].reverse() });
  assert.equal(document.querySelector('.tag-editor input').value, 'Analiz');
  view.render({ ...props, values: props.values.map((tag) => tag.name === 'Analiz' ? { ...tag, name: 'Yeni' } : tag) });
  assert.equal(document.querySelector('.tag-editor'), null);
  assert.equal(changes.length, 0);
});

test('portföy odağında görev açılamazsa liste kalır, iş tamamlanınca güncel listeden düşer', async (t) => {
  const { host, state, view } = openProjects(t, { answers: { openTask: () => ({ ok: false, error: { message: 'Görev artık görünür değil.' } }) } });
  click(button('Odak', host));
  click(button('Açık: 2 görev', host));
  click(document.querySelector('.hover-list-all'));
  const links = () => [...document.querySelectorAll('.detail-task-link')];
  assert.equal(links().length, 2);
  await act(async () => click(links()[0]));
  assert.equal(links().length, 2);
  assert.match(document.body.textContent, /Görev artık görünür değil/);
  state.tasks = state.tasks.map((task) => task.id === 'kritik' ? { ...task, status: 'done' } : task);
  view.render();
  assert.equal(links().length, 1);
});

test('proje türü sıfır arama sonucunda ve düzen değişiminde genişlemez', (t) => {
  const { host } = openProjects(t);
  click(button('Cetvel', host));
  click(columnFilter('Tür', host));
  click([...document.querySelectorAll('.col-filter-opt')].find((node) => node.textContent.includes('SP · Sözleşmeli proje')).querySelector('input'));
  enter(host.querySelector('[aria-label="Proje ara"]'), 'Aviyonik');
  assert.deepEqual(names(host), []);
  click(button('Çizelge', host));
  assert.deepEqual(names(host), []);
  enter(host.querySelector('[aria-label="Proje ara"]'), '');
  assert.deepEqual(names(host), ['Gövde']);
});

test('plan şeridi bozuk veya ters aralığı reddeder, binlerce yılı sınırlı sayıda gösterir', () => {
  const span = { start: '2026-01-01', finish: '2026-01-02', days: 2 };
  for (const change of [{ start: 'bozuk' }, { finish: '2026-02-31' }, { start: null }, { days: NaN }, { days: Infinity }, { days: 0 }, { finish: '2025-12-01' }]) {
    assert.deepEqual(spanTicks({ ...span, ...change }), []);
  }
  const ticks = spanTicks({ start: '1000-01-01', finish: '9999-12-31', days: 3287182 });
  assert.ok(ticks.length > 0 && ticks.length <= 5);
});

/* ── Sekme değişimi, süzgeç ve eksik kapsam ───────────────────── */

const refresh = ({ state, view }, { tasks = state.tasks, projects = state.projects } = {}) => {
  const { selectedProject, mode } = state.workspace;
  const selected = selectedProject && projects.find((item) => item.id === selectedProject.id);
  Object.assign(state, { tasks, projects, schedule: buildPortfolioSchedule({ tasks, projects }) });
  state.workspace = { ...state.workspace, mode, projects, selectedProject: selected || null, tasks: selected ? tasks.filter((item) => item.projectId === selected.id) : tasks };
  view.render();
};

test('ekip sıralaması ve eklenmemiş etiket taslağı sekme değişince korunur', (t) => {
  const { host } = openProjects(t, { selected: 'p1', tasks: [...TASKS, task('can', 'Can işi', { assigneeIds: ['1002'], sorumlu: ['Can Işık'] })] });
  click(tab(host, 'Ekip'));
  const heading = () => [...panel(host).querySelectorAll('th')].find((node) => /Personel/.test(node.textContent));
  click(heading().querySelector('.col-th-btn'));
  click(heading().querySelector('.col-th-btn'));
  const chosen = heading().getAttribute('aria-sort');
  assert.ok(chosen && chosen !== 'none');
  click(tab(host, 'Tanım'));
  enter(panel(host).querySelector('[placeholder="Yeni etiket adı"]'), 'Kaydedilmemiş etiket');
  click(tab(host, 'Ekip'));
  assert.equal(heading().getAttribute('aria-sort'), chosen);
  click(tab(host, 'Tanım'));
  assert.equal(panel(host).querySelector('[placeholder="Yeni etiket adı"]').value, 'Kaydedilmemiş etiket');
});

test('sorumlusu gizli iş görünen ekiple karışınca da bildirilir', (t) => {
  const hidden = task('gizli', 'Gizli sorumlulu iş', { assigneeIds: [], sorumlu: [], assigneeCount: 1 });
  const { host } = openProjects(t, { selected: 'p1', projects: [{ ...PROJECTS[0], accessLevel: 'PARTIAL' }], tasks: [...TASKS.filter((item) => item.projectId === 'p1'), hidden] });
  click(tab(host, 'Ekip'));
  assert.match(panel(host).textContent, /Ayşe Ak/);
  assert.match(panel(host).textContent, /1 .*sorumlu/);
});

test('kaybolan proje türü geri gelince süzgeç kendiliğinden kurulmaz', (t) => {
  const screen = openProjects(t);
  const { host } = screen;
  click(host.querySelector('[aria-label="Proje türü"]'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => /Geliştirme|GP/.test(node.textContent)));
  assert.deepEqual(names(host), ['Aviyonik']);
  refresh(screen, { projects: PROJECTS.slice(1) });
  assert.deepEqual(names(host), ['Gövde']);
  refresh(screen, { projects: PROJECTS });
  assert.deepEqual(names(host).sort(), ['Aviyonik', 'Gövde']);
});

test('kritik yolun neden boş kaldığı ayrı ayrı yazar', () => {
  const read = (project, schedule) => criticalGap(projectRows({ projects: [project], tasks: TASKS, schedule, todayKey: '2020-07-20' })[0]);
  const failed = (code) => ({ tasks: {}, projects: { p1: { error: { code } } } });
  assert.match(read({ ...PROJECTS[0], accessLevel: 'PARTIAL' }, failed('PARTIAL')), /görünmeyen/);
  assert.match(read(PROJECTS[0], failed('HISTORY_REQUIRED')), /eski tamamlanmış görevler yüklenmelidir/);
  assert.match(read(PROJECTS[0], failed('CYCLE')), /Çizelge hesaplanamadı/);
});

test('projede işi olmayan kişinin yükü kurulmaz; açık ayrıntı son iş taşınınca da dolu kalır', (t) => {
  let reads = 0;
  // `plannedStart` yalnız yük kurulurken okunur: proje satırı bu görevi hiç görmez.
  const outside = { ...TASKS[3], id: 'uzak' };
  Object.defineProperty(outside, 'plannedStart', { enumerable: true, get: () => { reads += 1; return '2020-07-06'; } });
  const screen = openProjects(t, { selected: 'p1', tasks: [...TASKS, outside] });
  reads = 0;
  click(tab(screen.host, 'Ekip'));
  assert.equal(panel(screen.host).querySelectorAll('.team-person-button').length, 1);
  assert.equal(reads, 0);

  click(panel(screen.host).querySelector('.team-person-button'));
  assert.match(document.querySelector('[role="dialog"]').textContent, /Geciken iş/);
  const moved = [...TASKS.map((item) => ({ ...item, projectId: 'p2', wbsId: null })), outside];
  screen.state.workspace = { ...screen.state.workspace, tasks: [] };
  screen.state.tasks = moved;
  screen.view.render();
  assert.equal(panel(screen.host).querySelectorAll('.team-map .team-person-button').length, 0);
  assert.match(document.querySelector('[role="dialog"]').textContent, /Geciken iş/);
});

test('son ekip bölümü yüklenince odak ilk yeni kişiye geçer; odak başka yerdeyse çalınmaz', (t) => {
  const people = Array.from({ length: 31 }, (_, index) => ({ id: `k${index}`, employeeNo: `k${index}`, name: `Kişi ${String(index).padStart(2, '0')}`, organization: {} }));
  const tasks = people.map((person) => task(`is-${person.id}`, `İş ${person.id}`, { assigneeIds: [person.id], sorumlu: [person.name] }));
  const load = (focusFirst) => {
    const { host, view } = openProjects(t, { selected: 'p1', tasks, extra: { people } });
    click(tab(host, 'Ekip'));
    const more = [...panel(host).querySelectorAll('button')].find((node) => /satırı yükle/.test(node.textContent));
    assert.match(more.textContent, /30 \/ 31/);
    if (focusFirst) click(more);
    else act(() => { tab(host, 'Ekip').focus(); more.click(); });
    const rows = panel(host).querySelectorAll('.team-person-button');
    assert.equal(rows.length, 31);
    const active = document.activeElement;
    const result = active === rows[30] ? 'yeni kişi' : active === tab(host, 'Ekip') ? 'sekme' : active?.tagName;
    view.unmount();
    return result;
  };
  assert.equal(load(true), 'yeni kişi');
  assert.equal(load(false), 'sekme');
});
