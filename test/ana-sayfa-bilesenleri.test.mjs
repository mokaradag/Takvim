// MERGEN Rota · Ana sayfa bileşenleri: katalog, düzen kaydı, hesaplar, sütun süzgeci ve yerinde düzenleme.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import test from 'node:test';

import { button, click, columnFilter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { CLIENT_STATE } from './helpers/clientComponentHarness.mjs';
import { filterState } from './helpers/columnFilterFixtures.mjs';
import { columnOptions, matchesColumn, matchesColumns, sortByColumn } from '../src/components/tableColumns.js';
import { HOME_CATALOG } from '../src/features/dashboard/homeLayout.js';
import { READY_LAYOUTS, moveWidget, removeWidget } from '../src/features/dashboard/widgetCatalog.js';
import {
  availablePeople, baselineSlips, dependencyRisks, deliveryDensity, floatRanking, healthLevel, labelBreakdown, monthGrid, nextRecurrences, numberCards,
  onTimeDelivery, openMilestones, planCurve, planStanding, projectHealth, startingSoon, teamLoad, todayPlan, unitLoad, urgencyMatrix, weeklyDeliveries
} from '../src/features/dashboard/homeMetrics.js';
import { WIDGET_STYLES, resolveWidgetStyle } from '../src/features/dashboard/widgetStyles.js';
import { TWEAK_DEFAULTS, mergeTweakPreferences } from '../src/lib/tweaks-defaults.js';

const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
const { TaskBreakdown } = await import('../src/features/dashboard/TaskBreakdown.jsx');
const { HOME_VIEWS } = await import('../src/features/dashboard/widgets/index.jsx');
const { OUTLOOK_WIDGETS } = await import('../src/features/decision/outlookWidgets.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const {
  groups: WIDGET_GROUPS, widgets: HOME_WIDGETS, addWidget, available: widgetAvailable, layoutFor: homeLayoutFor, matchReadyLayout, readyLayout,
  resizeWidget, storeLayout: storeHomeLayout, widgetById
} = HOME_CATALOG;
const FOCUSES = ['mine', 'team', 'projects'];
// 16 Eylül 2026, çarşamba.
const TODAY = new Date(2026, 8, 16);
const ids = (items) => items.map((item) => item.id);

/* ── Katalog ve düzen ────────────────────────────────────────── */

test('katalogdaki her bileşenin görünümü, grubu ve geçerli boyları vardır', () => {
  const groups = new Set(ids(WIDGET_GROUPS));
  assert.equal(new Set(ids(HOME_WIDGETS)).size, HOME_WIDGETS.length);
  assert.deepEqual([...Object.keys(HOME_VIEWS), ...Object.keys(OUTLOOK_WIDGETS)].sort(), ids(HOME_WIDGETS).sort());
  for (const item of HOME_WIDGETS) {
    assert.ok(groups.has(item.group), item.id);
    assert.ok(item.sizes.length, item.id);
    for (const size of item.sizes) assert.match(size, /^(?:[3-9]|1[0-2])x[2-6]$/, `${item.id} ${size}`);
  }
});

test('hazır düzenler yalnızca katalogdaki bileşenleri kullanır ve varsayılan, kataloğun tamamını dökmez', () => {
  for (const focus of FOCUSES) {
    const counts = READY_LAYOUTS.map(({ id }) => readyLayout(focus, id).length);
    assert.ok(counts[0] < counts[1] && counts[1] < counts[2], `${focus}: ${counts}`);
    assert.ok(counts[1] < HOME_WIDGETS.length / 2, `${focus} varsayılanı kalabalık olmamalıdır`);
    assert.equal(readyLayout(focus)[0].id, 'counts');
    for (const { id } of READY_LAYOUTS) {
      const items = readyLayout(focus, id);
      assert.equal(new Set(ids(items)).size, items.length);
      assert.equal(matchReadyLayout(items, focus), id);
    }
  }
});

test('düzen kaydı odağa özeldir; varsayılana dönen odak kayıttan silinir', () => {
  const edited = resizeWidget(removeWidget(readyLayout('mine'), 'trend'), 'horizon', '12x5');
  const stored = storeHomeLayout('', 'mine', edited);
  assert.match(stored, /^mine:counts,horizon\.12x5,/);
  assert.deepEqual(homeLayoutFor(stored, 'mine'), edited);
  assert.deepEqual(homeLayoutFor(stored, 'team'), readyLayout('team'));
  assert.equal(matchReadyLayout(edited, 'mine'), null);
  const both = storeHomeLayout(stored, 'team', readyLayout('team', 'plain'));
  assert.deepEqual(homeLayoutFor(both, 'mine'), edited);
  assert.equal(storeHomeLayout(storeHomeLayout(both, 'team', readyLayout('team')), 'mine', readyLayout('mine')), '');
});

test('bozuk düzen kaydı sayfayı bozmaz; bilinmeyen bileşen ve boy ayıklanır', () => {
  assert.deepEqual(homeLayoutFor('mine:counts,yok,horizon.99x9,counts;baska:trend;;:', 'mine'), [
    { id: 'counts', size: '12x2' }, { id: 'horizon', size: '8x5' }
  ]);
  for (const value of [undefined, null, 'rastgele', '<b>']) assert.deepEqual(homeLayoutFor(value, 'projects'), readyLayout('projects'));
  // Bütün bileşenler kaldırılmışsa bu da kullanıcının seçimidir.
  assert.deepEqual(homeLayoutFor('mine:', 'mine'), []);
});

test('taşıma, boyutlandırma, ekleme ve kaldırma yeni liste döndürür', () => {
  const items = readyLayout('mine', 'plain');
  assert.deepEqual(ids(moveWidget(items, 'upcoming', 0)), ['upcoming', 'counts', 'horizon']);
  assert.deepEqual(ids(removeWidget(items, 'horizon')), ['counts', 'upcoming']);
  assert.deepEqual(ids(addWidget(items, 'status')), ['counts', 'horizon', 'upcoming', 'status']);
  assert.deepEqual(addWidget(items, 'counts'), items);
  assert.deepEqual(resizeWidget(items, 'upcoming', '99x9'), items);
  assert.deepEqual(ids(items), ['counts', 'horizon', 'upcoming']);
});

test('kişi kırılımı kendi işlerinde sunulmaz; plan bileşenleri görev penceresinin tercihinden bağımsızdır', () => {
  assert.equal(widgetAvailable(widgetById('workload'), 'mine'), false);
  assert.equal(widgetAvailable(widgetById('workload'), 'team'), true);
  for (const focus of FOCUSES) assert.equal(widgetAvailable(widgetById('dependencies'), focus), true);
  assert.doesNotMatch(read('src/features/dashboard/DashboardView.jsx'), /planDetails/);
});

test('bileşen biçimi Levha ile açılır; tanınmayan tercih Levha sayılır', () => {
  assert.equal(TWEAK_DEFAULTS.widgetStyle, 'levha');
  assert.deepEqual(ids(WIDGET_STYLES), ['levha', 'karo', 'sayfa']);
  assert.equal(resolveWidgetStyle('karo'), 'karo');
  assert.equal(resolveWidgetStyle('başka'), 'levha');
  // Yeni tercihler metindir: türü değişmiş eski kayıt birleştirmede ayıklanır.
  assert.equal(mergeTweakPreferences(TWEAK_DEFAULTS, { homeLayout: ['counts'], widgetStyle: 3 }).homeLayout, '');
});

/* ── Hesaplar ────────────────────────────────────────────────── */

const work = (id, fields) => ({ id, task: `Görev ${id}`, proje: 'Proje', projectId: 'p', status: 'todo', priority: 'medium', deps: [], ...fields });

test('durum kartları birbirini dışlar ve toplamları görev sayısıdır', () => {
  const tasks = [
    work('gec', { targetFinish: '2026-09-10' }),
    work('suren', { status: 'in_progress', targetFinish: '2026-09-16' }),
    work('bekleyen', { plannedStart: '2026-09-18', targetFinish: '2026-09-30' }),
    work('biten', { status: 'done', targetFinish: '2026-09-01', actualFinish: '2026-09-14' })
  ];
  const cards = Object.fromEntries(numberCards({ tasks, today: TODAY }).map((card) => [card.id, card]));
  assert.equal(cards.overdue.items.length + cards.in_progress.items.length + cards.todo.items.length + cards.done.items.length, cards.all.items.length);
  assert.equal(cards.overdue.note, 'En eskisi 6 gün');
  assert.equal(cards.in_progress.note, '1 tanesi bugün teslim');
  assert.equal(cards.todo.note, '1 tanesi yedi gün içinde başlıyor');
  assert.equal(cards.done.note, 'Son 7 günde 1');
});

test('haftalık teslimde tamamlanma gerçekleşen bitişe, beklenen termine yazılır', () => {
  const weeks = weeklyDeliveries([
    work('a', { status: 'done', actualFinish: '2026-09-16', targetFinish: '2026-09-09' }),
    work('b', { status: 'done', plannedFinish: '2026-09-15' }),
    work('c', { status: 'done', actualFinish: '2026-09-17' })
  ], TODAY, 3);
  assert.deepEqual(weeks.map((week) => ids(week.done)), [[], [], ['a']]);
  assert.deepEqual(weeks.map((week) => ids(week.due)), [[], ['a'], []]);
});

test('proje sağlığı gecikme payından, ilerlemenin karşılığı plandan gelir', () => {
  assert.deepEqual([healthLevel(4, 10), healthLevel(2, 10), healthLevel(1, 10), healthLevel(0, 0)], ['risk', 'watch', 'good', 'good']);
  const [row] = projectHealth([
    work('a', { status: 'done', plannedFinish: '2026-09-10' }),
    work('b', { plannedFinish: '2026-09-15', targetFinish: '2026-09-15' }),
    work('c', { plannedFinish: '2026-10-15' }),
    work('d', {})
  ], TODAY);
  assert.deepEqual([row.progress, row.expected, row.health, row.finish], [25, 50, 'watch', '2026-10-15']);
});

test('bağımlılık payı planlanan başlangıca kadar kalan gündür; geçmiş plan bugünden sayılır', () => {
  const tasks = [
    work('öncül', { plannedFinish: '2026-09-20' }),
    work('gecikmiş', { plannedFinish: '2026-09-01' }),
    work('x', { plannedStart: '2026-09-24', deps: [{ id: 'öncül', type: 'FS' }] }),
    work('y', { plannedStart: '2026-09-18', deps: [{ id: 'gecikmiş', type: 'FS' }] }),
    work('z', { plannedStart: '2026-09-24', deps: [{ id: 'öncül', type: 'SS' }] })
  ];
  assert.deepEqual(dependencyRisks(tasks, tasks, TODAY).map((risk) => [risk.task.id, risk.gapDays]), [['y', 1], ['x', 3], ['z', null]]);
});

test('bugünün işi tek grupta görünür; geciken iş bugünün planına karışmaz', () => {
  const groups = todayPlan([
    work('teslim', { targetFinish: '2026-09-16', plannedStart: '2026-09-16', plannedFinish: '2026-09-16' }),
    work('başlayan', { plannedStart: '2026-09-16', plannedFinish: '2026-09-18' }),
    work('süren', { plannedStart: '2026-09-14', plannedFinish: '2026-09-18' }),
    work('geciken', { plannedStart: '2026-09-14', plannedFinish: '2026-09-18', targetFinish: '2026-09-15' })
  ], TODAY);
  assert.deepEqual(groups.map((group) => [group.id, ids(group.tasks)]), [['due', ['teslim']], ['starting', ['başlayan']], ['running', ['süren']]]);
});

test('başlamak üzere olanlar yalnızca başlamamış ve yedi gün içindeki işlerdir', () => {
  assert.deepEqual(ids(startingSoon([
    work('b', { plannedStart: '2026-09-22' }), work('a', { plannedStart: '2026-09-16' }), work('uzak', { plannedStart: '2026-09-23' }),
    work('başlamış', { plannedStart: '2026-09-17', actualStart: '2026-09-15' }), work('dün', { plannedStart: '2026-09-15' })
  ], TODAY)), ['a', 'b']);
});

test('ay ızgarası tam haftalardan oluşur ve teslimi kendi gününe yazar', () => {
  const grid = monthGrid([work('a', { targetFinish: '2026-09-10', milestone: true })], TODAY, TODAY);
  assert.equal(grid.length % 7, 0);
  assert.equal(grid[0].key, '2026-08-31');
  const cell = grid.find((day) => day.key === '2026-09-10');
  assert.deepEqual([ids(cell.items), cell.late, cell.milestone, cell.inMonth], [['a'], true, true, true]);
  assert.equal(grid.filter((day) => day.today).length, 1);
});

test('tekrar serisinin yalnızca sıradaki açık yinelemesi gösterilir', () => {
  const series = nextRecurrences([
    work('kök', { status: 'done', recurrence: { freq: 'WEEKLY', interval: 1 }, targetFinish: '2026-09-07' }),
    work('iki', { recurrenceParentId: 'kök', targetFinish: '2026-09-21' }),
    work('bir', { recurrenceParentId: 'kök', targetFinish: '2026-09-14' })
  ]);
  assert.deepEqual(series.map((item) => [item.task.id, item.open, item.total]), [['bir', 2, 3]]);
});

test('plan eğrisi gelecekte gerçekleşen değer uydurmaz', () => {
  const tasks = [
    work('a', { status: 'done', plannedFinish: '2026-09-10', actualFinish: '2026-09-11' }),
    work('b', { plannedFinish: '2026-10-10' }),
    work('c', {})
  ];
  const curve = planCurve(tasks, TODAY);
  assert.equal(planStanding(tasks, TODAY).unplanned, 1);
  assert.equal(curve.points.at(-1).planned, 2);
  assert.equal(curve.points.at(-1).actual, null);
  assert.equal(curve.points.find((point) => point.offset === curve.todayOffset).actual, 1);
  assert.equal(planCurve([work('tek', { plannedFinish: '2026-09-10' })], TODAY), null);
});

test('zamanında teslim yalnızca termini ve gerçekleşen bitişi bilinen işlerden hesaplanır', () => {
  const delivery = onTimeDelivery([
    work('zamanında', { status: 'done', targetFinish: '2026-09-10', actualFinish: '2026-09-10' }),
    work('geç', { status: 'done', targetFinish: '2026-08-10', actualFinish: '2026-08-12' }),
    work('terminsiz', { status: 'done', actualFinish: '2026-09-10' }),
    work('bitişsiz', { status: 'done', targetFinish: '2026-09-10' })
  ], TODAY);
  assert.deepEqual([delivery.total, delivery.onTime, ids(delivery.late)], [2, 1, ['geç']]);
});

test('öncelik ve aciliyet tablosu her açık işi bir kez sayar', () => {
  const tasks = [
    work('a', { priority: 'critical', targetFinish: '2026-09-10' }), work('b', { priority: 'low', targetFinish: '2026-09-20' }),
    work('c', { priority: 'low', targetFinish: '2026-09-21' }), work('d', { targetFinish: '2026-12-01' }), work('e', {}), work('f', { status: 'done' })
  ];
  const rows = urgencyMatrix(tasks, TODAY);
  assert.deepEqual(rows.map((row) => row.priority.id), ['critical', 'high', 'medium', 'low']);
  assert.deepEqual(rows[0].cells.map((cell) => ids(cell.items)), [['a'], [], [], [], []]);
  assert.deepEqual(rows[3].cells.map((cell) => ids(cell.items)), [[], ['b'], ['c'], [], []]);
  assert.equal(rows.flatMap((row) => row.cells).reduce((sum, cell) => sum + cell.items.length, 0), 5);
});

test('teslim yoğunluğu iş günlerini gösterir, hafta sonuna düşen teslimi de saklamaz', () => {
  const days = deliveryDensity([work('cumartesi', { targetFinish: '2026-09-19' })], TODAY);
  assert.equal(days.filter((day) => !day.working).length, 1);
  assert.deepEqual(ids(days.find((day) => !day.working).items), ['cumartesi']);
});

test('baz plan sapması yalnızca birincil baz planla karşılaştırır', () => {
  const slips = baselineSlips(
    [work('a', { plannedFinish: '2026-09-20' }), work('b', { plannedFinish: '2026-09-10' })],
    [{ id: 'esas', projectId: 'p', isPrimary: true }, { id: 'eski', projectId: 'p' }],
    [{ taskId: 'a', baselineId: 'esas', plannedFinish: '2026-09-15' }, { taskId: 'b', baselineId: 'eski', plannedFinish: '2026-09-01' }]
  );
  assert.deepEqual(slips.map((row) => [row.task.id, row.slipDays]), [['a', 5]]);
});

test('kritik işler hesabı olmayan görevi listeye almaz', () => {
  const rows = floatRanking([work('a'), work('b'), work('c')], { tasks: { a: { totalFloatDays: 3 }, b: { totalFloatDays: 0 } } });
  assert.deepEqual(rows.map((row) => [row.task.id, row.critical]), [['b', true], ['a', false]]);
});

test('kişi yükü geciken, bu hafta ve sonrası olarak bölünür; işi olmayan ekip üyesi de görünür', () => {
  const people = [
    { id: '1', name: 'Ada', organization: { directorate: 'D', department: 'M', unit: 'B1' } },
    { id: '2', name: 'Bora', organization: { directorate: 'D', department: 'M', unit: 'B1' } }
  ];
  const mine = { sorumlu: ['Ada'], assigneeIds: ['1'] };
  const load = teamLoad([
    work('gec', { ...mine, targetFinish: '2026-09-10' }), work('hafta', { ...mine, targetFinish: '2026-09-18' }), work('sonra', { ...mine, targetFinish: '2026-10-18' })
  ], people, TODAY, new Set(['1', '2']));
  assert.deepEqual(load.map((row) => [row.name, row.late.length, row.week.length, row.rest.length]), [['Ada', 1, 1, 1], ['Bora', 0, 0, 0]]);
  const [unit] = unitLoad(load);
  assert.deepEqual([unit.people, unit.items.length], [2, 3]);
});

test('müsait kişiler araya tatil girse de on iş gününü sayar', () => {
  // 26 Ekim 2026 pazartesi: aynı hafta 29 Ekim resmî tatildir.
  const [row] = availablePeople([{ name: 'Ayşe', items: [] }], new Date(2026, 9, 26), [], []);
  assert.equal(row.freeDays, 10);
  assert.ok(row.daily.length > 12);
});

test('müdürlüğü tanımsız iki kişinin aynı adlı birimleri direktörlükle ayrılır', () => {
  const row = (id, directorate) => ({ person: { id, organization: { directorate, unit: 'Test' } }, items: [work(id)], late: [], week: [], rest: [] });
  const units = unitLoad([row('a', 'Hava'), row('b', 'Kara')]);
  assert.deepEqual(units.map((unit) => [unit.name, unit.people]), [['Test', 1], ['Test', 1]]);
  assert.notEqual(units[0].id, units[1].id);
});

test('etiketi olmayan iş kaybolmaz; kilometre taşları plan bitişiyle sıralanır', () => {
  assert.deepEqual(labelBreakdown([work('a', { keyword: 'Test' }), work('b', { keyword: ' ' })], TODAY).map((row) => row.label), ['Etiketsiz', 'Test']);
  assert.deepEqual(openMilestones([
    work('b', { milestone: true, plannedFinish: '2026-10-01' }), work('a', { milestone: true, targetFinish: '2026-09-20', plannedFinish: '2026-11-01' }),
    work('c', { milestone: true }), work('d', { milestone: true, status: 'done', targetFinish: '2026-09-01' })
  ]).map((row) => row.task.id), ['b', 'a']);
});

/* ── Sütun süzgeci ───────────────────────────────────────────── */

const COLUMNS = [
  { key: 'name', label: 'Ad', type: 'text', value: (row) => row.name },
  { key: 'level', label: 'Düzey', type: 'multi', value: (row) => row.level, order: ['yüksek', 'düşük'], options: (value) => ({ label: value.toUpperCase() }) },
  { key: 'count', label: 'Sayı', type: 'number', value: (row) => row.count },
  { key: 'day', label: 'Gün', type: 'date', value: (row) => row.day }
];
const ROWS = [
  { name: 'İzmir', level: 'düşük', count: 3, day: '2026-09-10' },
  { name: 'Ankara', level: 'yüksek', count: 12, day: null },
  { name: 'ıspanak', level: 'düşük', count: null, day: '2026-09-20' }
];
const names = (rows) => rows.map((row) => row.name);

test('sütun süzgeçleri birlikte uygulanır ve Türkçe harfi doğru karşılaştırır', () => {
  const by = (filters) => names(ROWS.filter((row) => matchesColumns(row, COLUMNS, filters, null, TODAY)));
  assert.ok(matchesColumn({ name: 'KPI raporu' }, COLUMNS[0], 'kpi', TODAY));
  assert.ok(matchesColumn({ name: 'API entegrasyonu' }, COLUMNS[0], 'api', TODAY));
  assert.deepEqual(by({ name: 'i' }), ['İzmir']);
  assert.deepEqual(by({ name: 'I' }), ['ıspanak']);
  assert.deepEqual(by({ level: ['düşük'], day: { mode: 'before', to: '2026-09-15' } }), ['İzmir']);
  assert.deepEqual(by({ level: [], name: '' }), names(ROWS));
  assert.equal(matchesColumn(ROWS[1], COLUMNS[3], { mode: 'preset', preset: 'none' }, TODAY), true);
});

test('seçenekler öteki süzgeçlerden sayılır; seçili değer listeden düşmez', () => {
  const options = columnOptions(ROWS, COLUMNS, { name: 'ankara', level: ['düşük'] }, 'level', TODAY);
  assert.deepEqual(options.map(({ value, count, label }) => [value, count, label]), [['yüksek', 1, 'YÜKSEK'], ['düşük', 0, 'DÜŞÜK']]);
});

test('sıralamada değeri olmayan satır iki yönde de sondadır', () => {
  assert.deepEqual(names(sortByColumn(ROWS, COLUMNS, { key: 'count', dir: 'asc' })), ['İzmir', 'Ankara', 'ıspanak']);
  assert.deepEqual(names(sortByColumn(ROWS, COLUMNS, { key: 'count', dir: 'desc' })), ['Ankara', 'İzmir', 'ıspanak']);
  assert.deepEqual(names(sortByColumn(ROWS, COLUMNS, { key: 'level', dir: 'asc' })), ['Ankara', 'İzmir', 'ıspanak']);
});

/* ── Sayfa davranışı ─────────────────────────────────────────── */

function mountHome({ layout: initialLayout = '', focus = 'projects', ...props } = {}) {
  let layout = initialLayout;
  let style = 'levha';
  const saved = [];
  const next = () => ({
    focusPreference: focus, layout, widgetStyle: style, onFocusChange() {}, onNavigate() {},
    onLayoutChange(value) { layout = value; saved.push(value); },
    onWidgetStyleChange(value) { style = value; },
    ...props
  });
  const Screen = (screenProps) => createElement(TaskOrganizationFilterProvider, null, createElement(DashboardView, screenProps));
  const view = mountDom(Screen, next(), filterState());
  return { ...view, saved, load: (state) => { globalThis[CLIENT_STATE] = state; view.render(next()); }, refresh: () => view.render(next()), order: () => [...view.host.querySelectorAll('[data-widget]')].map((node) => node.dataset.widget) };
}

test('yerinde düzenleme: ok tuşu taşır, boyut ve kaldırma kaydedilir, geri al son adımı döndürür', () => {
  const home = mountHome({ layout: 'projects:counts,status,trend' });
  try {
    click(button('Düzenle', home.host));
    key('ArrowLeft', home.host.querySelector('[data-widget="trend"] .widget-grip'));
    assert.equal(home.saved.at(-1), 'projects:counts,trend,status');
    home.refresh();
    assert.deepEqual(home.order(), ['counts', 'trend', 'status']);
    assert.match(home.host.querySelector('[role="status"]').textContent, /Tamamlanma eğilimi 2\. sıraya taşındı/);

    click(button('8 sütun, 4 satır', home.host.querySelector('[data-widget="trend"]')));
    home.refresh();
    assert.equal(home.saved.at(-1), 'projects:counts,trend.8x4,status');

    click(button('Durum dağılımı: kaldır', home.host));
    home.refresh();
    assert.deepEqual(home.order(), ['counts', 'trend']);
    click(button('Geri al', home.host));
    home.refresh();
    assert.deepEqual(home.order(), ['counts', 'trend', 'status']);
  } finally { home.unmount(); }
});

test('düzenleme panelinden hazır düzen, biçim ve bileşen seçilir; düzenlerken içerik tıklanamaz', () => {
  const home = mountHome({ layout: 'projects:counts' });
  try {
    click(button('Düzenle', home.host));
    assert.equal(home.host.querySelector('[data-widget="counts"] .widget-body').hasAttribute('inert'), true);
    const panel = home.host.querySelector('.widget-catalog');
    click(button('Plan eğrisi', panel));
    home.refresh();
    assert.equal(home.saved.at(-1), 'projects:counts,curve');
    click(button('Karo', panel));
    home.refresh();
    assert.equal(home.host.querySelector('.widget-board').dataset.widgetStyle, 'karo');
    click(button('Sade', panel));
    home.refresh();
    assert.deepEqual(home.order(), ids(readyLayout('projects', 'plain')));
    assert.equal(button('Sade', panel).getAttribute('aria-pressed'), 'true');
  } finally { home.unmount(); }
});

test('bileşen tablosunun her sütunu süzülür ve süzgeç boş sonuçta temizlenebilir', () => {
  const home = mountHome({ layout: 'projects:projects' });
  try {
    const headings = [...home.host.querySelectorAll('.widget-table th')];
    assert.ok(headings.length >= 5);
    for (const heading of headings) assert.ok(heading.querySelector('.col-th-filter'), heading.textContent);
    click(columnFilter('Durum', home.host));
    assert.ok(document.querySelector('.col-filter-pop'), 'Süzgeç açılmalıdır');
  } finally { home.unmount(); }
});

test('sayı kartı ayrıntı penceresini, grafik düğmesi aynı sayıların tablosunu açar', () => {
  const home = mountHome({ layout: 'projects:counts,status' });
  try {
    click(button('Durum dağılımı: tabloyu göster', home.host));
    const values = [...home.host.querySelectorAll('[data-widget="status"] tbody tr')].map((row) => Number(row.children[1].textContent));
    assert.equal(values.reduce((sum, value) => sum + value, 0), 5, 'Tablo bütün görevleri saymalıdır');
    click(button('Durum dağılımı: grafiği göster', home.host));
    click(home.host.querySelector('.number-card.is-all'));
    const dialog = document.querySelector('.kpi-task-modal');
    assert.match(dialog.textContent, /Toplam görev/);
    assert.ok(dialog.querySelector('.task-breakdown'));
  } finally { home.unmount(); }
});

test('açık ayrıntı listesi kaydedilen görevle birlikte yenilenir', () => {
  const home = mountHome({ layout: 'projects:status' });
  try {
    click([...home.host.querySelectorAll('.viz-legend-list button')].find((node) => node.textContent.includes('Geciken')));
    click(document.querySelector('.rich-tip.interactive .hover-list-all'));
    const text = () => document.querySelector('.kpi-task-modal').textContent;
    assert.match(text(), /Alfa görevi/);
    // Bütün işler tamamlanır: küme boşalır, eski üyeler listede kalmaz.
    const state = filterState();
    const done = (tasks) => tasks.map((task) => ({ ...task, status: 'done', actualFinish: '2026-09-16' }));
    home.load({ ...state, tasks: done(state.tasks), workspace: { ...state.workspace, tasks: done(state.workspace.tasks) } });
    assert.doesNotMatch(text(), /görevi/);
  } finally { home.unmount(); }
});

test('son bileşen kaldırılınca odak boş sayfanın açıklamasına geçer', async () => {
  const home = mountHome({ layout: 'projects:status' });
  try {
    click(button('Düzenle', home.host));
    click(button('Durum dağılımı: kaldır', home.host));
    home.refresh();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    assert.equal(document.activeElement, home.host.querySelector('.widget-board-empty'));
  } finally { home.unmount(); }
});

test('sürükleme tutamaç yer değiştirse de belgede biter ve dinleyici bırakmaz', () => {
  const home = mountHome({ layout: 'projects:counts,status' });
  const event = (type, fields = {}) => Object.assign(new MouseEvent(type, { bubbles: true, clientX: 10, clientY: 10 }), { pointerId: 7, ...fields });
  const { elementsFromPoint } = document;
  try {
    click(button('Düzenle', home.host));
    const grip = home.host.querySelector('[data-widget="status"] .widget-grip');
    grip.setPointerCapture = () => {};
    document.elementsFromPoint = () => [home.host.querySelector('[data-widget="counts"]')];
    act(() => grip.dispatchEvent(event('pointerdown')));
    assert.ok(home.host.querySelector('[data-widget="status"].is-dragging'));
    // Bırakma olayı artık tutamağa değil belgeye gelir; başka parmağın olayı sürüklemeyi bitirmez.
    act(() => document.dispatchEvent(event('pointerup', { pointerId: 8 })));
    assert.ok(home.host.querySelector('.is-dragging'));
    act(() => document.dispatchEvent(event('pointerup')));
    assert.equal(home.host.querySelector('.is-dragging'), null);
    const { length } = home.saved;
    act(() => document.dispatchEvent(event('pointermove')));
    assert.equal(home.saved.length, length);
    act(() => grip.dispatchEvent(event('pointerdown')));
    assert.ok(home.host.querySelector('.is-dragging'));
    click(button('Bitti', home.host));
    act(() => document.dispatchEvent(event('pointermove')));
    act(() => document.dispatchEvent(event('pointerup')));
    assert.equal(home.saved.length, length);
    assert.equal(home.host.querySelector('.is-dragging'), null);
  } finally { document.elementsFromPoint = elementsFromPoint; home.unmount(); }
});

test('kırılım satırı süzer, ikinci basış kaldırır; uzun kırılım kısaltılmış açılır', () => {
  const calls = [];
  const rows = Array.from({ length: 11 }, (_, index) => ({ value: `v${index}`, label: `Satır ${index}`, count: 11 - index }));
  const props = (value) => ({ groups: [{ id: 'g', label: 'Proje', value, rows, onChange: (next) => calls.push(next) }, { id: 'boş', label: 'Boş', value: '', rows: [], onChange() {} }] });
  const view = mountDom(TaskBreakdown, props(''));
  try {
    assert.equal(view.host.querySelectorAll('section').length, 1);
    assert.equal(view.host.querySelectorAll('li').length, 8);
    click(view.host.querySelector('li button'));
    view.render(props('v0'));
    assert.equal(view.host.querySelector('li button').getAttribute('aria-pressed'), 'true');
    click(view.host.querySelector('li button'));
    assert.deepEqual(calls, ['v0', '']);
    click(button('3 tane daha', view.host));
    assert.equal(view.host.querySelectorAll('li').length, 11);
  } finally { view.unmount(); }
});

/* ── Çizgi dili ──────────────────────────────────────────────── */

test('bugün ve termin çizgileri bir piksel ince ve sık aralıklıdır; her şerit aynı belirteci kullanır', () => {
  const tokens = read('src/app/globals.css');
  assert.match(tokens, /--line-today:[^;]*var\(--brand-orange\) 0 3px, transparent 3px 5px/);
  assert.match(tokens, /--line-due:[^;]*0 1px, transparent 1px 2px/);
  assert.match(tokens, /--line-due-late:[^;]*var\(--status-overdue\) 0 1px, transparent 1px 2px/);
  const horizon = read('src/app/styles/dashboard.css');
  assert.match(horizon, /\.horizon-grid b \{[^}]*background: var\(--line-today\);/s);
  assert.match(horizon, /\.horizon-due \{[^}]*width: 1px;[^}]*background: var\(--line-due\);/s);
});

test('müsait kişiler ve yaklaşan teslimler pencereye değil kartın genişliğine uyar; adlar ezilmez', () => {
  const css = read('src/app/styles/widgets.css');
  assert.match(css, /\.free-list \{\s+container: bos-gunler \/ inline-size;/);
  assert.match(css, /@container bos-gunler \(width <= 320px\) \{\s+\.free-list li \{ grid-template-columns: minmax\(0, 1fr\) 78px; \}\s+\.free-days \{ display: none; \}/);
  assert.match(css, /@container yaklasan \(width <= 260px\) \{\s+\.agenda \.task-line :is\(\.avatar-stack, em\) \{ display: none; \}/);
});

test('kurumun varsayılan tatili ve farklı çalışma haftası boş gün sayılmaz', () => {
  const institution = { id: 'kurum', isDefault: true, workingDays: [1, 2, 3, 4, 5], holidays: [{ date: '2026-12-07' }] };
  const other = { id: 'diğer', workingDays: [0, 1, 2, 3, 4], holidays: [] };
  const [row] = availablePeople([{ items: [{ calendarId: other.id, plannedStart: '2026-12-06', plannedFinish: '2026-12-21' }] }],
    new Date(2026, 11, 6), [], [other, institution]);
  assert.equal(row.daily.length, 16);
  assert.equal(row.freeDays, 0);
});

test('bağımlılık payında hafta sonu boşluk ve çakışma üretmez', () => {
  const gap = (finish, start) => {
    const tasks = [work('a', { plannedFinish: finish }), work('b', { plannedStart: start, deps: [{ id: 'a', type: 'FS' }] })];
    return dependencyRisks(tasks, tasks, TODAY)[0].gapDays;
  };
  assert.equal(gap('2026-12-24', '2026-12-29'), 2);
  assert.equal(gap('2026-12-25', '2026-12-26'), 0);
});

test('eksik geçmişte kritik kart sıfır kritik iş ilan etmez', () => {
  const card = HOME_VIEWS.critical;
  assert.match(card.finding(card.select({ tasks: [], historyMissing: true })), /eski görevleri yükleyin/);
});

test('en erken başlangıçtan önceki pazar sıfır iş günü farkında da ihlaldir', () => {
  const tasks = [work('a', { plannedFinish: '2026-12-18' }), work('b', { plannedStart: '2026-12-20', deps: [{ id: 'a', type: 'FS' }] })];
  const risks = dependencyRisks(tasks, tasks, new Date(2026, 11, 17));
  assert.equal(risks[0].gapDays, 0);
  assert.equal(risks[0].early, true);
  assert.match(HOME_VIEWS.dependencies.finding({ risks }), /1 işte çakışan bağımlılık var/);
});

test('çerçeve dışındaki görev müsait günleri azaltmaz ve aynı görev iki defa sayılmaz', () => {
  const today = new Date(2026, 0, 5);
  const task = { id: 'g', assigneeIds: ['1'], sorumlu: ['Ada'], calendarId: 'dar', plannedStart: '2027-01-05', plannedFinish: '2027-01-06' };
  const rows = teamLoad([task, task], [{ id: '1', name: 'Ada' }], today);
  assert.deepEqual(rows[0].rest, [task]);
  const calendars = [{ id: 'ana', isDefault: true, workingDays: [1, 2, 3, 4, 5] }, { id: 'dar', workingDays: [1] }];
  assert.equal(availablePeople(rows, today, [], calendars)[0].freeDays, 10);
});

test('proje toplamı yalnız geçmişi ertelenen proje için kısmi gösterilir', async () => {
  const { projectRows } = await import('../src/features/dashboard/horizon.js');
  const rows = [{ projectId: 'a', status: 'done' }, { projectId: 'b', status: 'todo' }];
  const visible = projectRows(rows, TODAY, { projects: [{ projectId: 'b', count: 500 }] });
  assert.deepEqual(visible.map((row) => [row.id, row.partial]), [['a', false], ['b', true]]);
  assert.ok(projectRows(rows, TODAY).every((row) => !row.partial));
});

test('grafik ayrıntısı açıldığı projeleri ve tarih aralığını, plan eğrisi seçilen günü izler', async (t) => {
  const { HomeProvider } = await import('../src/features/dashboard/widgets/parts.jsx');
  const { CurveChart, HealthChart, TrendChart } = await import('../src/features/dashboard/widgets/charts.jsx');
  const previous = globalThis.ResizeObserver;
  t.after(() => { if (previous) globalThis.ResizeObserver = previous; else delete globalThis.ResizeObserver; });
  globalThis.ResizeObserver = class {
    constructor(change) { this.change = change; }
    observe(node) {
      Object.defineProperties(node, { clientWidth: { value: 330 }, clientHeight: { value: 220 } });
      this.change();
    }
    disconnect() {}
  };
  let pick;
  const home = { today: TODAY, openDetail: (_title, _tasks, _opener, select) => { pick = select; } };
  const Screen = ({ chart, model }) => createElement(HomeProvider, { value: home }, createElement(chart, { model }));
  const project = (id, progress) => {
    const items = [{ id, task: id, status: 'todo' }];
    return { id, name: id, items, open: items, overdue: [], progress, expected: 40, health: 'good' };
  };
  const view = mountDom(Screen, { chart: HealthChart, model: { rows: [project('a', 10), project('b', 10)] } });
  t.after(view.unmount);
  const open = () => {
    pick = null;
    key('Enter', view.host.querySelector('.viz-mark button'));
    click(document.querySelector('.hover-list-all'));
    assert.equal(typeof pick, 'function');
  };
  open();
  assert.deepEqual(ids(pick({ rows: [project('a', 20), project('b', 30), project('c', 20)] })), ['a', 'b']);
  assert.deepEqual(pick({ rows: [project('c', 10)] }), []);
  const done = (day) => ({ id: day, task: day, status: 'done', actualFinish: '2026-09-' + day });
  view.render({ chart: TrendChart, model: { weeks: weeklyDeliveries([done('10')], TODAY, 1) } });
  open();
  assert.deepEqual(ids(pick({ today: new Date(2026, 8, 17), tasks: [done('10'), done('16'), done('17')] })), ['10', '16']);
  const curve = (last) => view.render({ chart: CurveChart, model: { curve: planCurve([{ plannedFinish: '2026-09-16' }, { plannedFinish: last }], TODAY) } });
  curve('2026-09-30');
  const slider = view.host.querySelector('[role="slider"]');
  for (let n = 0; n < 8; n += 1) key('ArrowRight', slider);
  curve('2026-09-17');
  assert.ok(Number(slider.getAttribute('aria-valuenow')) <= Number(slider.getAttribute('aria-valuemax')));
  assert.equal(slider.getAttribute('aria-valuetext'), 'Gün seçilmedi');
  key('ArrowLeft', slider);
  assert.match(slider.getAttribute('aria-valuetext'), /planlanan/);
});

test('kabuk yeniden çizilince verisi değişmeyen kart yeniden hesaplanmaz; veri değişince günceldir', async () => {
  const { WidgetCard } = await import('../src/features/dashboard/widgets/WidgetCard.jsx');
  const { HomeProvider } = await import('../src/features/dashboard/widgets/parts.jsx');
  const count = { finding: 0, body: 0 };
  const view = {
    select: (home) => ({ total: home.tasks.length }),
    finding: (model) => { count.finding += 1; return `${model.total} iş`; },
    View: ({ model }) => { count.body += 1; return createElement('p', { className: 'deneme' }, model.total); }
  };
  const Page = ({ home }) => createElement(HomeProvider, { value: home },
    createElement(WidgetCard, { widget: { id: 'deneme', name: 'Deneme' }, view, size: '2x2' }));
  const home = { tasks: [1, 2], today: TODAY };
  const page = mountDom(Page, { home }, { selectedTask: null });
  try {
    const first = { ...count };
    page.render({ home });
    assert.deepEqual(count, first);
    page.render({ home: { ...home, tasks: [1, 2, 3] } });
    assert.equal(page.host.querySelector('.deneme').textContent, '3');
    assert.match(page.host.textContent, /3 iş/);
  } finally {
    page.unmount();
  }
});
