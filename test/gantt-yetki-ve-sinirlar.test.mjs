/**
 * Gantt'ın sunduğu eylemler var olan yetki kurallarını izler. Gizlenen düğme
 * güvenlik sınırı değildir; sunucunun reddi burada da kullanıcıya yazılır.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import test from 'node:test';
import { button, click, enter } from './helpers/clientDomHarness.mjs';
import { taskRow } from './helpers/ganttBoardHarness.mjs';
import { NODES, PROJECT, TASKS, openGantt } from './helpers/ganttProjectFixture.mjs';

const { ganttWarnings } = await import('../src/features/gantt/ganttWarnings.js');

const openMenu = (name) => {
  click(taskRow(name).querySelector('[data-menu]'));
  return document.querySelector('[role="menu"]');
};
const items = (menu) => [...menu.querySelectorAll('[role="menuitem"]')].map((node) => [node.querySelector('span').firstChild.textContent, node.getAttribute('aria-disabled') === 'true']);
const reason = (menu, label) => [...menu.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.includes(label)).querySelector('small').textContent;
const press = (menu, label) => click([...menu.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.includes(label)));

/** Projede yazma yetkisi olmayan, ama bir görevin sorumlusu olan çalışan. */
const ASSIGNEE = {
  project: { ...PROJECT, accessLevel: 'PARTIAL' },
  currentUser: { id: '1001', employeeNo: '1001' },
  dataMode: 'actual',
  wbs: NODES,
  tasks: TASKS.map((task) => (task.id === 'cizim' ? { ...task, isCurrentUserAssignee: true, createdBySicil: '5000' } : task))
};

test('salt okunur projede görev açılır ama değiştirilemez; nedeni menüde yazar', (t) => {
  const { calls } = openGantt(t, { project: { ...PROJECT, accessLevel: 'READ' }, currentUser: { id: '4000' }, wbs: NODES, dataMode: 'actual' });
  click(taskRow('Kart çizimi').querySelector('.gantt-name'));
  assert.equal(document.querySelectorAll('[data-grip]').length, 0);
  const menu = openMenu('Kart çizimi');
  assert.deepEqual(items(menu), [['Görevi aç', false], ['Tarihleri değiştir', true], ['Başka düğüme taşı', true], ['Zinciri öne çıkar', false]]);
  assert.equal(reason(menu, 'Tarihleri değiştir'), 'Bu görev salt okunur');
  press(menu, 'Tarihleri değiştir');
  assert.equal(document.querySelector('.plan-editor'), null);
  press(menu, 'Görevi aç');
  assert.deepEqual(calls.map(([name]) => name), ['openTask']);
});

test('sorumlu kendi plan tarihini değiştirir; termini yalnızca istek yoluyla ister, yapıyı taşıyamaz', async (t) => {
  const { calls } = openGantt(t, ASSIGNEE);
  let menu = openMenu('Kart çizimi');
  assert.deepEqual(items(menu), [
    ['Görevi aç', false], ['Tarihleri değiştir', false], ['Termin değişikliği iste', false], ['Başka düğüme taşı', true], ['Zinciri öne çıkar', false]
  ]);
  press(menu, 'Termin değişikliği iste');
  const dialog = document.querySelector('.schedule-modal-layer [role="dialog"], .schedule-modal-layer');
  const dates = [...dialog.querySelectorAll('.date-input-shell input')];
  assert.equal(dates.length, 1, 'istek yalnızca termini sorar');
  enter(dates[0], '20/07/2026');
  act(() => dates[0].blur());
  enter(dialog.querySelector('textarea'), 'Tedarik gecikti');
  await act(async () => { dialog.querySelector('form')?.requestSubmit(); });
  const request = calls.find(([name]) => name === 'submitScheduleChange');
  assert.ok(request, 'istek var olan istek yolundan gider');
  assert.equal(calls.some(([name]) => name === 'saveTaskEdits'), false, 'termin doğrudan yazılmaz');
  assert.match(document.querySelector('.action-notice').textContent, /isteği gönderildi/);

  // Başkasının görevi, aynı projede bile değiştirilemez.
  menu = openMenu('Kart üretimi');
  assert.equal(items(menu)[1][1], true);
  assert.equal(items(menu).some(([label]) => label === 'Termin değişikliği iste'), false);
});

test('Demo verisinde termin isteği sunulmaz', (t) => {
  openGantt(t, { ...ASSIGNEE, dataMode: 'demo' });
  assert.equal(items(openMenu('Kart çizimi')).some(([label]) => label === 'Termin değişikliği iste'), false);
});

test('tekrarlayan ve plansız görev çizelgeden kaydırılmaz; nedeni yazar', (t) => {
  openGantt(t, { tasks: [{ ...TASKS[0], recurrence: { frequency: 'weekly', interval: 1 } }, { ...TASKS[2], plannedStart: null, plannedFinish: null }] });
  assert.equal(reason(openMenu('Kart çizimi'), 'Tarihleri değiştir'), 'Tekrarlayan görev, görev penceresinden değiştirilir');
  assert.equal(reason(openMenu('Sürücü'), 'Tarihleri değiştir'), 'Plan tarihi yok; görev penceresinden girilir');
  assert.equal(document.querySelectorAll('[data-grip]').length, 0);
});

test('görev başka düğüme var olan taşıma yoluyla gider; sunucunun reddi panelde kalır', async (t) => {
  let answer = { ok: false, error: { code: 'WBS_NODE_NOT_FOUND', message: 'Hedef düğüm artık yok.' } };
  const { calls } = openGantt(t, { wbs: NODES, answers: { moveTaskToWbs: async () => answer } });
  press(openMenu('Kart çizimi'), 'Başka düğüme taşı');
  const panel = document.querySelector('.plan-editor');
  const move = [...panel.querySelectorAll('footer button')].at(-1);
  assert.equal(move.disabled, true, 'bulunduğu düğüme taşınmaz');
  click(panel.querySelector('[aria-label="Dağılım düğümü"], [aria-haspopup="listbox"]'));
  click([...document.querySelectorAll('[role="option"]')].find((node) => node.textContent.includes('Yazılım')));
  await act(async () => move.click());
  assert.deepEqual(calls.at(-1), ['moveTaskToWbs', 'cizim', 'yazilim', { tasks: [TASKS[0]], nodes: NODES }]);
  assert.match(panel.querySelector('[role="alert"]').textContent, /Hedef düğüm artık yok/);
  answer = { ok: true };
  await act(async () => move.click());
  assert.equal(document.querySelector('.plan-editor'), null);
  assert.match(document.querySelector('.action-notice').textContent, /Yazılım altına taşındı/);
});

test('görev penceresi yandayken çizelge sürüklenmez ve tıklama doğrudan görevi açar', (t) => {
  const { calls } = openGantt(t, { compact: true });
  click(taskRow('Sürücü').querySelector('.gantt-name'));
  assert.equal(calls[0][0], 'openTask');
  assert.equal(calls[0][1].id, 'surucu');
  assert.equal(document.querySelectorAll('[data-grip]').length, 0);
});

test('çizelge notları görülmeyen projeyi ve görevi ele vermez', () => {
  const warnings = [
    { code: 'DEPENDENCY_CYCLE', projectId: 'gizli', message: 'Gizli proje' },
    { code: 'MISSING_PREDECESSOR', taskId: 'gizli-gorev' },
    { code: 'PARTIAL_PROJECT_NETWORK', projectId: 'p1' },
    { code: 'PARTIAL_PROJECT_NETWORK', projectId: 'p1' }
  ];
  const shown = ganttWarnings({ warnings, projects: [PROJECT], tasks: TASKS });
  assert.deepEqual(shown.map(({ projects }) => projects), [['Aviyonik']]);
  assert.match(shown[0].text, /yetkili olduğunuz görevlerini/);
});

test('Gantt kendi yazma yolunu ya da yetki kuralını kurmaz', () => {
  const read = (name) => readFileSync(new URL(`../src/features/gantt/${name}`, import.meta.url), 'utf8');
  for (const name of ['GanttBoard.jsx', 'GanttPlanEditor.jsx', 'useGanttPlanDrag.js', 'useGanttActions.js', 'ganttPlanChange.js']) {
    assert.doesNotMatch(read(name), /\bfetch\(|accessLevel|dangerouslySetInnerHTML|\.innerHTML/, name);
  }
  assert.match(read('useGanttActions.js'), /resolveTaskMutationAccess/);
});

test('termin penceresi canlı görevle çalışır; yetki kalkınca kapanır', (t) => {
  const { state, view } = openGantt(t, ASSIGNEE);
  const replace = (fields) => {
    state.tasks = state.tasks.map((task) => (task.id === 'cizim' ? { ...task, version: 'yeni', ...fields } : task));
    state.workspace = { ...state.workspace, tasks: state.tasks };
    view.render();
  };
  const dialog = () => document.querySelector('.schedule-modal-layer');
  press(openMenu('Kart çizimi'), 'Termin değişikliği iste');
  assert.match(dialog().textContent, /13 Tem/);
  replace({ targetFinish: '2026-07-16' });
  assert.match(dialog().textContent, /16 Tem/);
  replace({ isCurrentUserAssignee: false, assigneeIds: ['1002'], sorumlu: ['Bora Bir'] });
  assert.ok(!dialog());
});

test('gönderilen termin isteği plan düzenleyiciyi eski taslakla geri açmaz', async (t) => {
  openGantt(t, ASSIGNEE);
  press(openMenu('Kart çizimi'), 'Tarihleri değiştir');
  click([...document.querySelectorAll('.plan-editor button')].find((node) => /Termin değişikliği iste/.test(node.textContent)));
  const dialog = document.querySelector('.schedule-modal-layer');
  const [date] = dialog.querySelectorAll('.date-input-shell input');
  enter(date, '20/07/2026');
  act(() => date.blur());
  enter(dialog.querySelector('textarea'), 'Tedarik gecikti');
  await act(async () => { dialog.querySelector('form')?.requestSubmit(); });
  assert.ok(!document.querySelector('.schedule-modal-layer'));
  assert.ok(!document.querySelector('.plan-editor'));
});
