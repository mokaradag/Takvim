import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_STATE, findElement, mountComponent } from './helpers/clientComponentHarness.mjs';
import { taskTableMatches } from '../src/features/tasks/taskTableFacets.js';
import { effectiveTaskDate, taskSortValue } from '../src/features/tasks/taskDisplayValues.js';
import { selectStatusDistribution } from '../src/features/dashboard/statusDistribution.js';
import { navigationAccess, navigationItems } from '../src/components/shell/navigation.js';
const { TaskDate } = await import('../src/features/tasks/TaskDate.jsx');
const { TaskTablePagination } = await import('../src/features/tasks/TaskTablePagination.jsx');
const { KpiTaskModal, filterKpiTasks } = await import('../src/features/dashboard/KpiTaskModal.jsx');
const { NumberCards } = await import('../src/features/dashboard/widgets/lists.jsx');
const { HomeProvider } = await import('../src/features/dashboard/widgets/parts.jsx');
const { numberCards } = await import('../src/features/dashboard/homeMetrics.js');
const { CommandPalette } = await import('../src/components/shell/CommandPalette.jsx');
const { ScheduleRequestCenter } = await import('../src/features/schedule-change/ScheduleRequestCenter.jsx');
const { ScheduleRequestsView } = await import('../src/features/schedule-change/ScheduleRequestsView.jsx');

const day = new Date(2026, 8, 8);
const tasks = [
  { id: 'todo', status: 'todo', targetFinish: '2026-09-09' },
  { id: 'late-todo', status: 'todo', targetFinish: '2026-09-07' },
  { id: 'progress', status: 'in_progress', targetFinish: '2026-09-08' },
  { id: 'late-progress', status: 'in_progress', targetFinish: '2026-09-07' },
  { id: 'done', status: 'done', targetFinish: '2026-09-07' }
];

test('Liste durumları birbirini dışlar, çoklu seçim birleşimdir ve Özetle aynıdır', () => {
  const expected = { todo: ['todo'], in_progress: ['progress'], overdue: ['late-todo', 'late-progress'], done: ['done'] };
  const distribution = selectStatusDistribution(tasks, day);
  for (const [status, ids] of Object.entries(expected)) {
    const found = tasks.filter((task) => taskTableMatches(task, { filters: { status: [status] } }, null, day));
    assert.deepEqual(found.map((task) => task.id), ids);
    assert.equal(found.length, distribution.segments.find((segment) => segment.id === status).value);
  }
  assert.deepEqual(tasks.filter((task) => taskTableMatches(task, { filters: { status: ['todo', 'overdue'] } }, null, day)).map((task) => task.id), ['todo', 'late-todo', 'late-progress']);
});

for (const [planned, actual, label] of [['plannedStart', 'actualStart', 'Gerçekleşen başlangıç'], ['plannedFinish', 'actualFinish', 'Gerçekleşen bitiş']]) {
  test(`${planned}: hücre, süzgeç ve sıralama aynı gerçekleşen tarihi kullanır`, () => {
    const task = { [planned]: '2026-09-01', [actual]: '2026-09-08' };
    assert.equal(effectiveTaskDate(task, planned), '2026-09-08');
    assert.equal(taskSortValue(task, planned, 'effective'), '2026-09-08');
    assert.equal(taskSortValue({ [planned]: '2026-09-01' }, planned, 'effective'), '2026-09-01');
    assert.equal(taskTableMatches(task, { filters: { [planned]: { mode: 'range', from: '2026-09-08', to: '2026-09-08' } }, dateMode: 'effective' }), true);
    assert.equal(taskTableMatches(task, { filters: { [planned]: { mode: 'before', to: '2026-09-07' } }, dateMode: 'effective' }), false);
    const rows = [task, { [planned]: '2026-09-05' }].sort((a, b) => taskSortValue(a, planned, 'effective').localeCompare(taskSortValue(b, planned, 'effective')));
    assert.equal(rows[1], task);
    const rendered = TaskDate({ task, field: planned });
    assert.ok(findElement(rendered, (node) => node.props?.title === label && node.props?.['aria-label'] === label));
    assert.equal(findElement(TaskDate({ task: { [planned]: '2026-09-01' }, field: planned }), (node) => node.props?.role === 'img'), null);
  });
}

test('tek alt satırdaki İlk/Önceki/Sonraki/Son ve uç sayfa kilitleri', () => {
  let page = 0;
  const setPage = (value) => { page = typeof value === 'function' ? value(page) : value; };
  const render = () => TaskTablePagination({ page, pageCount: 3, setPage, showDateLegend: true });
  const button = (name) => findElement(render(), (node) => node.type === 'button' && node.props['aria-label'] === name);
  assert.equal(button('İlk sayfa').props.disabled, true);
  assert.equal(button('Önceki görev sayfası').props.disabled, true);
  button('Son sayfa').props.onClick(); assert.equal(page, 2);
  assert.equal(button('Son sayfa').props.disabled, true);
  assert.equal(button('Sonraki görev sayfası').props.disabled, true);
  button('Önceki görev sayfası').props.onClick(); assert.equal(page, 1);
  button('Sonraki görev sayfası').props.onClick(); assert.equal(page, 2);
  button('İlk sayfa').props.onClick(); assert.equal(page, 0);
  assert.ok(findElement(render(), (node) => node.props?.className === 'task-date-legend'));
  // Tek sayfada gidilecek yer yoktur: devre dışı düğmeler yerine şerit çizilmez.
  assert.equal(TaskTablePagination({ page: 0, pageCount: 1, setPage }), null);
  const legendOnly = TaskTablePagination({ page: 0, pageCount: 1, setPage, showDateLegend: true });
  assert.ok(findElement(legendOnly, (node) => node.props?.className === 'task-date-legend'));
  assert.equal(findElement(legendOnly, (node) => node.type === 'button'), null);
});

test('komut paleti plan görünümlerini adıyla bulur; yönetim sayfası yalnızca yöneticide görünür', () => {
  assert.deepEqual(navigationItems(navigationAccess()).map((item) => item.id), [
    'ozet', 'veri', 'gantt', 'kanban', 'takvim', 'yapi', 'talepler', 'rapor', 'karar', 'kisi', 'wbs', 'ayarlar', 'yardim'
  ]);
  assert.ok(navigationItems(navigationAccess({ isSystemAdmin: true })).some((item) => item.id === 'sistem'));
  const listeners = new Map();
  globalThis.window = { addEventListener: (type, handler) => listeners.set(type, handler), removeEventListener() {} };
  const view = mountComponent(CommandPalette, { navItems: navigationItems(navigationAccess()), tasks: [], onClose() {}, onNavigate() {}, onSetTheme() {} });
  try {
    const search = findElement(view.output, (node) => node.type === 'input');
    const result = () => findElement(view.output, (node) => node.props?.role === 'option');
    search.props.onChange({ target: { value: 'Gantt' } }); view.render();
    assert.equal(findElement(result(), node => node.type?.name === 'Matched').props.text, 'Plan · Gantt');
    search.props.onChange({ target: { value: 'Sistem Yönetimi' } }); view.render();
    assert.equal(result(), null);
    search.props.onChange({ target: { value: 'Talepler' } }); view.render();
    assert.equal(findElement(result(), node => node.type?.name === 'Matched').props.text, 'Talepler');
  } finally { view.unmount(); delete globalThis.window; }
});

test('KPI zengin kartı korunur; detay eylemi aynı görev kümesini ve başlığı açar', () => {
  const opened = [];
  const context = HomeProvider._context;
  const previous = context._currentValue;
  context._currentValue = { openDetail: (title, items, _opener, pick) => opened.push([title, items, pick({ tasks, today: day })]) };
  const view = mountComponent(NumberCards, { model: { cards: numberCards({ tasks, today: day }) } });
  try {
    const card = findElement(view.output, (node) => node.props?.title === 'Geciken');
    assert.deepEqual(card.props.items, tasks.filter((task) => task.id.startsWith('late')));
    assert.equal(typeof card.props.renderItem, 'function');
    // Karta basmak ve ipucundaki bağlantı aynı pencereyi açar; küme gün değişince yeniden kurulur.
    card.props.onActivate();
    card.props.onViewAll();
    for (const [title, items, live] of opened) {
      assert.equal(title, 'Geciken');
      assert.deepEqual(items, card.props.items);
      assert.deepEqual(live, items);
    }
    assert.equal(opened.length, 2);
  } finally { view.unmount(); context._currentValue = previous; }
});

test('KPI detay listesi arama ve Sicil süzgeciyle daralır, yüzlük sayfalanır, görevi açar', async () => {
  const list = Array.from({ length: 125 }, (_, id) => ({ id: String(id), task: `Görev ${id}`, proje: 'Proje', projectId: 'p1', sorumlu: ['Aynı Ad'], assigneeIds: [id % 2 ? '100' : '200'], status: 'todo' }));
  assert.equal(filterKpiTasks(list, { assignee: '100' }).length, 62);
  assert.equal(filterKpiTasks(list, { search: 'GÖREV 124', project: 'p1', assignee: '200' }).length, 1);
  globalThis[CLIENT_STATE] = { selectedTask: null, people: [{ id: '100', name: 'Aynı Ad' }, { id: '200', name: 'Aynı Ad' }] };
  let opened;
  const view = mountComponent(KpiTaskModal, { title: 'Toplam görev', tasks: list, onClose() {}, onOpenTask: (task) => { opened = task; } });
  try {
    const pagination = findElement(view.output, (node) => node.type === TaskTablePagination);
    assert.equal(pagination.props.pageCount, 2);
    const body = findElement(view.output, (node) => node.type === 'tbody');
    assert.equal(body.props.children.length, 100);
    pagination.props.setPage(1); view.render();
    assert.equal(findElement(view.output, (node) => node.type === 'tbody').props.children.length, 25);
    await findElement(view.output, (node) => node.props?.className === 'detail-task-link').props.onClick();
    assert.equal(opened.id, '100');
    findElement(view.output, (node) => node.type === 'input').props.onChange({ target: { value: 'Görev 124' } }); view.render();
    assert.equal(findElement(view.output, (node) => node.type === 'tbody').props.children.length, 1);
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});

test('zil en fazla sekiz kart gösterir, kalıcı geçmişe yönlendirir ve açık talebi ayırt eder', () => {
  const requests = Array.from({ length: 20 }, (_, id) => ({ id, status: 'PENDING', isDecisionOwner: true, taskTitle: `Görev ${id}`, unread: true }));
  globalThis[CLIENT_STATE] = { scheduleRequests: requests, scheduleRequestSummary: { unreadCount: 20, pendingCount: 20 }, actions: {} };
  let destination;
  const view = mountComponent(ScheduleRequestCenter, { onNavigate: (id) => { destination = id; } });
  globalThis.document = { addEventListener() {}, removeEventListener() {}, activeElement: null };
  try {
    findElement(view.output, (node) => node.props?.className === 'icon-btn schedule-request-toggle').props.onClick(); view.render();
    assert.equal(findElement(view.output, (node) => node.props?.className === 'schedule-request-list').props.children.length, 8);
    const actions = findElement(view.output, (node) => node.props?.className === 'schedule-inbox-actions');
    actions.props.children[2].props.onClick(); assert.equal(destination, 'talepler');
    assert.equal(requests.length, 20);
  } finally { view.unmount(); delete globalThis.document; delete globalThis[CLIENT_STATE]; }
});

test('Talepler tek sayfada dört erişilebilir sekme sunar ve ok tuşlarıyla gezinir', () => {
  globalThis[CLIENT_STATE] = { projects: [], actions: {}, session: { dataMode: 'demo' } };
  const view = mountComponent(ScheduleRequestsView, {});
  try {
    const tabs = findElement(view.output, (node) => node.props?.role === 'tablist').props.children;
    // Atama Koordinasyonu birinci sınıf sekmedir; ayrı bir kenar çubuğu sayfası
    // açılmaz ve var olan üç sekme korunur.
    assert.equal(tabs.length, 4);
    assert.deepEqual(tabs.map((tab) => tab.props.id), [
      'requests-pending-tab', 'requests-sent-tab', 'requests-history-tab', 'requests-coordination-tab'
    ]);
    assert.equal(tabs[0].props['aria-selected'], true);
    tabs[0].props.onKeyDown({ key: 'ArrowRight', preventDefault() {} }); view.render();
    assert.equal(findElement(view.output, (node) => node.props?.id === 'requests-sent-tab').props['aria-selected'], true);
    assert.equal(findElement(view.output, (node) => node.props?.role === 'tabpanel').props['aria-labelledby'], 'requests-sent-tab');
  } finally { view.unmount(); delete globalThis[CLIENT_STATE]; }
});
