/**
 * Gantt çizelgesinin görünüm durumu: düzenler, sütunlar, dallar, aralık,
 * klavye ve gezinme. Saf modüller ile gerçek bileşen birlikte sınanır.
 */
import assert from 'node:assert/strict';
import { act } from 'react';
import test from 'node:test';
import { button, click, columnFilter, enter, key, mountDom } from './helpers/clientDomHarness.mjs';
import { branchRows, chooseInViewMenu, rowName, taskNames, taskRow } from './helpers/ganttBoardHarness.mjs';
import { NODES, PROJECT, TASKS, openGantt } from './helpers/ganttProjectFixture.mjs';

const { readGanttTable, resizeGanttTable, toggleGanttColumn, writeGanttTable } = await import('../src/features/gantt/ganttTable.js');
const { ganttAxis, dueLine, overdueSpan, taskMark } = await import('../src/features/gantt/ganttTimeline.js');
const { successorIndex, taskChain } = await import('../src/features/gantt/ganttLinks.js');
const { baselineSnapshots, planTotals, taskFigures } = await import('../src/features/gantt/ganttFigures.js');
const { WorkspaceGanttView } = await import('../src/features/gantt/WorkspaceGanttView.jsx');
const { MAX_GANTT_RANGE_DAYS } = await import('../src/scheduling/metrics/index.js');

const headings = () => [...document.querySelectorAll('.gantt-head .col-th-btn')].map((node) => node.textContent.trim());
const branches = () => branchRows().map(rowName);
const foldOf = (name) => branchRows().find((row) => rowName(row) === name).querySelector('.plan-fold');
const replaceTasks = ({ state, view }, tasks) => {
  state.tasks = tasks;
  state.workspace = { ...state.workspace, tasks };
  view.render();
};

test('üç düzen aynı satırları çizer; açılış sütunları ve görünen bilgi düzene göre değişir', (t) => {
  openGantt(t, { wbs: NODES });
  assert.deepEqual(headings(), ['Görev'], 'Çizelge sade açılır: yalnızca görev adı');
  const rows = taskNames();
  click(button('Cetvel'));
  assert.deepEqual(headings(), ['Görev', 'Süre', 'Başlangıç', 'Bitiş', 'Bolluk', 'İlerleme']);
  assert.deepEqual(taskNames(), rows);
  assert.match(document.querySelector('.plan-footline').textContent, /Görev 3/);
  click(button('Odak'));
  assert.deepEqual(headings(), ['Görev', 'Bitiş']);
  assert.deepEqual(taskNames(), rows);
  assert.ok(document.querySelector('.gantt-dock'));
  click(button('Çizelge'));
  assert.deepEqual(headings(), ['Görev']);
});

test('sütun seçimi düzen başına saklanır, bozuk kayıt açılış hâliyle açılır', () => {
  assert.deepEqual(readGanttTable('', 'cizelge'), { name: 262, columns: [] });
  assert.deepEqual(readGanttTable('cizelge=abc:status', 'cizelge'), { name: 262, columns: [] });
  assert.deepEqual(readGanttTable('cizelge=300:status,yok,duration', 'cizelge'), { name: 300, columns: ['duration', 'status'] });
  assert.equal(readGanttTable('cizelge=99999:', 'cizelge').name, 640);

  const saved = writeGanttTable('cetvel=250:duration', 'cizelge', { name: 300, columns: toggleGanttColumn([], 'status') });
  assert.equal(saved, 'cizelge=300:status;cetvel=250:duration');
  assert.equal(writeGanttTable(saved, 'cizelge', { name: 262, columns: [] }), 'cetvel=250:duration', 'açılış hâli saklanmaz');
});

test('bölme çizgisi genişledikçe sütun açar, daraldıkça kapatır; geri itilince eski hâline döner', () => {
  const start = { name: 262, columns: [] };
  const wide = resizeGanttTable(start, 260);
  assert.ok(wide.columns.length >= 2);
  assert.deepEqual(resizeGanttTable(start, 0), start);
  assert.deepEqual(resizeGanttTable({ name: 200, columns: ['duration'] }, -60).columns, []);
  assert.equal(resizeGanttTable(start, -900).name, 190);
});

test('kişinin eklediği sütun başlığından sıralanır ve süzülür', (t) => {
  openGantt(t);
  click(button('Görünüm'));
  click(button('SütunlarYalnız görev adı'));
  click([...document.querySelectorAll('.gantt-menu-columns label')].find((node) => node.textContent === 'Durum').querySelector('input'));
  click(button('Görünüm'));
  assert.deepEqual(headings(), ['Görev', 'Durum']);
});

test('kapatılan dal yenilemede kapalı kalır, yeni düğüm açık gelir', (t) => {
  const screen = openGantt(t, { wbs: NODES });
  click(foldOf('Donanım'));
  assert.deepEqual(taskNames(), ['Sürücü']);
  // Otomatik yenileme yeni nesneler getirir; kişinin kapattığı dal açılmaz.
  screen.state.wbs = [...NODES.map((node) => ({ ...node })), { id: 'test', projectId: 'p1', parentId: null, code: '3', name: 'Test', sortOrder: 3 }];
  screen.state.workspace = { ...screen.state.workspace, wbs: screen.state.wbs };
  replaceTasks(screen, [...TASKS.map((task) => ({ ...task })), { ...TASKS[2], id: 'deneme', task: 'Deneme', wbsId: 'test' }]);
  assert.deepEqual(branches(), ['Donanım', 'Yazılım', 'Test']);
  assert.deepEqual(taskNames(), ['Sürücü', 'Deneme']);
});

test('arama kapalı daldaki görevi bulur; arama silinince dallar önceki hâline döner', (t) => {
  openGantt(t, { wbs: NODES });
  click(foldOf('Donanım'));
  const search = document.querySelector('.topbar-search input');
  enter(search, 'üretim');
  assert.deepEqual(branches(), ['Donanım'], 'görevin projedeki yeri süzerken de görünür');
  assert.deepEqual(taskNames(), ['Kart üretimi']);
  assert.equal(document.querySelector('.plan-count').textContent, '1 / 3 görev');
  click(button('Süzgeçleri temizle'));
  assert.deepEqual(taskNames(), ['Sürücü']);
});

test('açık düzey seçimi dalları ve görevleri kademeyle açar', (t) => {
  const wbs = [...NODES, { id: 'kart', projectId: 'p1', parentId: 'donanim', code: '1.1', name: 'Kart', sortOrder: 1 }];
  openGantt(t, { wbs, tasks: TASKS.map((task) => (task.id === 'uretim' ? { ...task, wbsId: 'kart' } : task)) });
  chooseInViewMenu('1');
  assert.deepEqual([branches(), taskNames()], [['Donanım', 'Yazılım'], []]);
  chooseInViewMenu('2');
  assert.deepEqual([branches(), taskNames()], [['Donanım', 'Kart', 'Yazılım'], ['Kart çizimi', 'Sürücü']]);
  chooseInViewMenu('Görevler');
  assert.deepEqual(taskNames(), ['Kart çizimi', 'Kart üretimi', 'Sürücü']);
});

test('seçilen görüntü aralığı veri yenilenince korunur, kısaltılınca kutulara geri yazılır', (t) => {
  const screen = openGantt(t);
  const width = () => parseFloat(document.querySelector('.gantt-row .gantt-time').style.width) / 28;
  const automatic = width();
  click(button('Görünüm'));
  click(button('Görüntü aralığıOtomatik'));
  const inputs = () => [...document.querySelectorAll('.gantt-range input')];
  enter(inputs()[0], '01/07/2026');
  key('Enter');
  enter(inputs()[1], '31/12/2040');
  key('Enter');
  click(button('Uygula'));
  assert.equal(width(), MAX_GANTT_RANGE_DAYS);
  assert.match(document.querySelector('.gantt-menu-note').textContent, /en fazla 3660 gün/);
  assert.notEqual(inputs()[1].value, '31/12/2040');

  replaceTasks(screen, TASKS.map((task) => ({ ...task, plannedFinish: task.id === 'surucu' ? '2026-08-20' : task.plannedFinish })));
  assert.equal(width(), MAX_GANTT_RANGE_DAYS);
  click(button('Otomatik aralık'));
  assert.ok(width() < 200 && width() > automatic);
});

test('proje değişince görünüm sıfırlanır; aynı projede kalan seçim korunur', (t) => {
  const { state, view } = openGantt(t);
  view.unmount();
  const page = mountDom(WorkspaceGanttView, { view: 'cizelge' }, state);
  t.after(() => page.unmount());
  enter(document.querySelector('.topbar-search input'), 'sürücü');
  page.render();
  assert.deepEqual(taskNames(), ['Sürücü']);
  state.workspace = { ...state.workspace, selectedProjectId: 'p2', activeProjectId: 'p2' };
  page.render();
  assert.equal(document.querySelector('.topbar-search input').value, '');
});

test('klavye: satırlar arasında gezinir, dalı açıp kapatır, görevi açar, seçimi bırakır', (t) => {
  const { calls } = openGantt(t, { wbs: NODES });
  const tree = document.querySelector('[role="treegrid"]');
  act(() => tree.focus());
  const active = () => document.getElementById(tree.getAttribute('aria-activedescendant'));
  key('ArrowDown', tree);
  assert.equal(rowName(active()), 'Donanım');
  key('ArrowLeft', tree);
  assert.equal(active().getAttribute('aria-expanded'), 'false');
  key('ArrowRight', tree);
  assert.equal(active().getAttribute('aria-expanded'), 'true');
  key('ArrowDown', tree);
  assert.equal(rowName(active()), 'Kart çizimi');
  assert.equal(active().getAttribute('aria-selected'), 'true');
  key('Enter', tree);
  assert.deepEqual(calls.map(([name, task]) => [name, task.id]), [['openTask', 'cizim']]);
  key('ArrowLeft', tree);
  assert.equal(rowName(active()), 'Donanım', 'sol ok üst dala çıkar');
  key('End', tree);
  assert.equal(rowName(active()), 'Sürücü');
  key('Escape', tree);
  assert.equal(tree.hasAttribute('aria-activedescendant'), false);
});

test('ilk tıklama seçer, seçili görevin ikinci tıklaması açar', (t) => {
  const { calls } = openGantt(t);
  click(taskRow('Sürücü').querySelector('.gantt-name'));
  assert.equal(calls.length, 0);
  assert.equal(taskRow('Sürücü').getAttribute('aria-selected'), 'true');
  click(taskRow('Sürücü').querySelector('.gantt-name'));
  assert.equal(calls[0][0], 'openTask');
});

test('boş alanı basılı tutup çekmek görünen bölgeyi taşır; titreme ve gezinme seçim yapmaz', (t) => {
  const { calls } = openGantt(t);
  const pane = document.querySelector('.gantt-scroll');
  pane.scrollLeft = 200;
  pane.scrollTop = 40;
  const area = taskRow('Kart çizimi').querySelector('.gantt-time');
  const mouse = (target, type, x, y) => act(() => target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mousemove' ? 1 : 0, clientX: x, clientY: y })));
  mouse(area, 'mousedown', 300, 100);
  mouse(window, 'mousemove', 302, 101);
  assert.equal(pane.scrollLeft, 200, 'küçük titreme kaydırmaz');
  mouse(window, 'mousemove', 240, 120);
  assert.deepEqual([pane.scrollLeft, pane.scrollTop], [260, 20]);
  assert.ok(pane.classList.contains('is-panning'));
  mouse(window, 'mouseup', 240, 120);
  mouse(area, 'click', 240, 120);
  assert.equal(taskRow('Kart çizimi').getAttribute('aria-selected'), 'false');
  assert.equal(pane.classList.contains('is-panning'), false);
  assert.equal(calls.length, 0);
});

test('işaretler eksene kırpılır; termin gün sonunda, gecikme terminden bugüne çizilir', () => {
  const axis = ganttAxis({ start: new Date(2026, 6, 1), end: new Date(2026, 6, 31) }, 10);
  assert.equal(axis.width, 310);
  assert.deepEqual(taskMark(axis, { plannedStart: '2026-07-06', plannedFinish: '2026-07-10' }), { x: 50, w: 50 });
  assert.deepEqual(taskMark(axis, { plannedStart: '2026-06-20', plannedFinish: '2026-09-10' }), { x: 0, w: 310 });
  assert.equal(taskMark(axis, { plannedStart: '2026-09-01', plannedFinish: '2026-09-10' }).w, 0);
  assert.equal(taskMark(axis, { plannedStart: '2026-07-06', plannedFinish: null }), null);
  assert.deepEqual(taskMark(axis, { milestone: true, plannedStart: '2026-07-06', plannedFinish: '2026-07-06' }), { x: 55, w: 0, point: true });
  assert.equal(dueLine(axis, { targetFinish: '2026-07-10' }), 100);
  assert.equal(dueLine(axis, { targetFinish: '2026-08-10' }), null);
  assert.deepEqual(overdueSpan(axis, { targetFinish: '2026-07-12' }, { x: 50, w: 50 }, 205), { x: 120, w: 85 });
  assert.equal(overdueSpan(axis, { targetFinish: '2026-07-20' }, null, 200), null);
});

test('zincir öncülleri ve ardılları sonuna kadar izler; döngüde durur', () => {
  const make = (id, deps) => ({ id, deps: deps.map((item) => ({ predecessorId: item })) });
  const tasks = [make('a', ['d']), make('b', ['a']), make('c', ['b']), make('d', []), make('x', ['d']), make('y', ['yok'])];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  assert.deepEqual([...taskChain('b', byId, successorIndex(tasks))].sort(), ['a', 'b', 'c', 'd'], 'yan kol zincire katılmaz');
  const loop = [make('a', ['b']), make('b', ['a'])];
  assert.deepEqual([...taskChain('a', new Map(loop.map((task) => [task.id, task])), successorIndex(loop))].sort(), ['a', 'b']);
});

test('özet sayıları gösterilen bütün görevleri kapsar; baz plan yalnızca birincil olandır', () => {
  const baselines = [{ id: 'eski', projectId: 'p1' }, { id: 'ana', projectId: 'p1', isPrimary: true }];
  const snapshots = baselineSnapshots([PROJECT], baselines, [
    { baselineId: 'eski', taskId: 'cizim', plannedFinish: '2026-01-01' },
    { baselineId: 'ana', taskId: 'uretim', plannedStart: '2026-07-10', plannedFinish: '2026-07-14' }
  ]);
  assert.deepEqual([...snapshots.keys()], ['uretim']);
  const totals = planTotals(TASKS, { schedules: { cizim: { isCritical: true }, uretim: { isCritical: true } }, snapshots, todayKey: '2026-07-22' });
  assert.deepEqual([totals.total, totals.done, totals.late, totals.critical, totals.finish], [3, 0, 2, 2, '2026-07-17']);
  assert.match(totals.variance, /geç$/);

  const figures = taskFigures(TASKS[1], { schedule: { totalFloatDays: 0, isCritical: true }, snapshot: snapshots.get('uretim'), projects: [PROJECT], todayKey: '2026-07-22' });
  assert.equal(figures.float, 'Kritik yolda');
  assert.equal(figures.lateDays, 0, 'kritik görev gecikmiş sayılmaz');
  assert.equal(taskFigures(TASKS[0], { projects: [PROJECT], todayKey: '2026-07-22' }).float, null, 'hesaplanamayan bolluk sıfır gösterilmez');
});

test('boş proje, sonuçsuz süzgeç ve hesaplanamayan kritik yol ayrı ayrı söylenir', (t) => {
  const empty = openGantt(t, { tasks: [] });
  const message = () => document.querySelector('.plan-empty').firstChild.textContent;
  assert.equal(message(), 'Gösterilecek görev yok.');
  assert.equal(document.querySelectorAll('.plan-empty button').length, 0);
  empty.view.unmount();

  openGantt(t, { tasks: TASKS.map((task) => (task.id === 'cizim' ? { ...task, deps: [{ predecessorId: 'uretim', type: 'FS' }] } : task)) });
  enter(document.querySelector('.topbar-search input'), 'olmayan görev');
  assert.equal(message(), 'Bu süzgece uyan görev yok.');
  click(button('Süzgeçleri temizle', document.querySelector('.plan-empty')));
  assert.equal(taskNames().length, 3);
  click(button('Kritik'));
  assert.match(message(), /^Kritik yol hesaplanamadı/);
});

test('katlama ve bölme çizgisi klavye gezinmesini ve seçimi bozmaz', (t) => {
  openGantt(t, { wbs: NODES });
  const grid = document.querySelector('[role="treegrid"]');
  click(taskRow('Kart çizimi').querySelector('.gantt-name'));
  const active = grid.getAttribute('aria-activedescendant');
  click(document.querySelector('.gantt-divider'));
  assert.equal(grid.getAttribute('aria-activedescendant'), active, 'bölme çizgisi seçimi bırakmaz');
  act(() => foldOf('Yazılım').focus());
  click(foldOf('Yazılım'));
  assert.ok(document.activeElement === grid);
});

test('sütun süzgeci açılınca odak panele, kapanınca başlığa geçer', (t) => {
  openGantt(t, { layout: 'cetvel' });
  const filter = columnFilter('Bolluk', document.querySelector('.gantt-head'));
  act(() => filter.focus());
  click(filter);
  const panel = document.querySelector('.col-filter-pop');
  assert.ok(panel.contains(document.activeElement));
  key('Escape');
  assert.ok(!document.querySelector('.col-filter-pop'));
  assert.ok(document.activeElement === filter);
});

test('öne çıkarılan zincir göreve bağlıdır; başka görev seçilince satırlar solmaz', (t) => {
  openGantt(t);
  const choose = (name) => click(taskRow(name).querySelector('.gantt-name'));
  choose('Kart çizimi');
  click(taskRow('Kart çizimi').querySelector('[data-menu]'));
  click([...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.includes('Zinciri öne çıkar')));
  assert.equal(document.querySelectorAll('.gantt-row.is-dimmed').length, 1);
  choose('Sürücü');
  assert.equal(document.querySelectorAll('.gantt-row.is-dimmed').length, 0);
});

test('Odak başka projedeki ardılı yok saymaz', (t) => {
  const outside = { ...TASKS[1], id: 'dis', task: 'Diğer proje ardılı', projectId: 'p2', deps: [{ predecessorId: 'surucu', type: 'FS', lagDays: 0 }] };
  const { state, view } = openGantt(t, { layout: 'odak' });
  const dock = () => { click(taskRow('Sürücü').querySelector('.gantt-name')); return document.querySelector('.gantt-dock').textContent; };
  assert.match(dock(), /Bağlı görev yok/);
  click(document.querySelector('.gantt-dock [aria-label*="kapat" i], .gantt-dock [aria-label*="bırak" i]') || taskRow('Kart çizimi').querySelector('.gantt-name'));
  state.tasks = [...TASKS, outside];
  view.render();
  assert.doesNotMatch(dock(), /Bağlı görev yok/);
  assert.doesNotMatch(dock(), /Diğer proje ardılı/);
});

test('Odak kritik listesi doluyken de hesaplanamayan görevleri bildirir', (t) => {
  const { state, view } = openGantt(t, { layout: 'odak' });
  assert.doesNotMatch(document.querySelector('.gantt-dock').textContent, /liste eksik olabilir/);
  const { surucu, ...known } = state.schedule.tasks;
  state.schedule = { ...state.schedule, tasks: known };
  view.render();
  assert.ok(surucu);
  assert.match(document.querySelector('.gantt-dock').textContent, /liste eksik olabilir/);
});

test('dal çubuğunun dolgusu toplam ilerlemeden farklıysa ikisi adıyla yazılır', (t) => {
  const done = { ...TASKS[0], status: 'done', progress: 100, plannedFinish: '2026-07-06', plannedDurationDays: 1 };
  const unplanned = { ...TASKS[1], deps: [], plannedStart: '', plannedFinish: '', plannedDurationDays: 1 };
  const screen = openGantt(t, { tasks: [done, unplanned] });
  chooseInViewMenu('Sorumlu');
  click(branchRows()[0].querySelector('.plan-fold'));
  const cell = () => branchRows()[0].querySelector('.gantt-time');
  assert.equal(cell().querySelector('.plan-summary i').style.width, '100%');
  assert.match(cell().textContent, /2 görev, toplam %50; planlanan iş %100/);
  assert.equal(cell().getAttribute('aria-label'), '2 görev, toplam %50 tamamlandı; planlanan iş %100');

  replaceTasks(screen, [done]);
  assert.equal(cell().getAttribute('aria-label'), '1 görev, %100 tamamlandı');
});

test('askıya alınan ayırıcı sürüklemeyi iptal eder ve gizliyken tercih kaydetmez', async t => {
  const { createElement } = await import('react');
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  const { GanttDivider } = await import('../src/features/gantt/GanttDivider.jsx');
  const kayitlar = [];
  const genislikler = [];
  const Cizgi = ({ gizli }) => createElement(PopoversSuspended.Provider, { value: gizli },
    createElement(GanttDivider, { width: 480, height: 200, onResize: n => genislikler.push(n), onCommit: n => kayitlar.push(n) }));
  const view = mountDom(Cizgi, { gizli: false });
  t.after(view.unmount);
  const cizgi = view.host.querySelector('.gantt-divider');
  cizgi.setPointerCapture = () => {};
  const gonder = (type, clientX) => act(() => cizgi.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 })));
  gonder('pointerdown', 50);
  gonder('pointermove', 80);
  assert.deepEqual(genislikler, [30]);
  view.render({ gizli: true });
  gonder('pointerup', 90);
  key('ArrowRight', cizgi);
  assert.deepEqual(kayitlar, [0]);
  view.render({ gizli: false });
  act(() => cizgi.focus());
  key('ArrowRight');
  assert.deepEqual(kayitlar, [0, 16]);
});

test('askıya geçiş plan tarih şeridinde başlamış sürüklemeyi yazmadan iptal eder', async t => {
  const { createElement } = await import('react');
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  const { TaskDateStrip } = await import('../src/features/task-detail/TaskDateStrip.jsx');
  const degisiklikler = [];
  const task = { id: 'g', plannedStart: '2026-07-13', plannedFinish: '2026-07-17', status: 'planned' };
  const Serit = ({ gizli }) => createElement(PopoversSuspended.Provider, { value: gizli },
    createElement(TaskDateStrip, { task, referenceDay: task.plannedStart, onChange: patch => degisiklikler.push(patch) }));
  const view = mountDom(Serit, { gizli: false });
  t.after(view.unmount);
  const alan = view.host.querySelector('.date-strip');
  alan.getBoundingClientRect = () => ({ width: 200 });
  const surukle = gizle => {
    const cizgi = alan.querySelector('button.date-strip-bar');
    cizgi.setPointerCapture = () => {};
    const gonder = (type, clientX) => act(() => cizgi.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 })));
    gonder('pointerdown', 20); gonder('pointermove', 80);
    if (gizle) view.render({ gizli: true });
    gonder('pointerup', 80);
  };
  surukle(true);
  assert.deepEqual(degisiklikler, []);
  view.render({ gizli: false });
  surukle(false);
  assert.equal(degisiklikler.length, 1);
});

test('Gantt süzgeci askıdan dönerken kendiliğinden açılıp odağı almaz', async t => {
  const { createElement } = await import('react');
  const { ganttScreen } = await import('./helpers/ganttBoardHarness.mjs');
  const { PopoversSuspended } = await import('../src/hooks/useModalFocusTrap.js');
  const { state, view: { unmount } } = openGantt(t);
  unmount();
  const Ekran = ganttScreen();
  const Pano = ({ gizli }) => createElement(PopoversSuspended.Provider, { value: gizli }, createElement(Ekran));
  const view = mountDom(Pano, { gizli: false }, state);
  t.after(view.unmount);
  click(columnFilter('Görev'));
  assert.ok(document.querySelector('.col-filter-pop'));
  view.render({ gizli: true });
  view.render({ gizli: false });
  assert.equal(document.querySelector('.col-filter-pop'), null);
  click(columnFilter('Görev'));
  assert.ok(document.querySelector('.col-filter-pop'));
});
