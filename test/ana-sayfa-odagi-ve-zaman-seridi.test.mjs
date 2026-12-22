import assert from 'node:assert/strict';
import { createElement } from 'react';
import test from 'node:test';

import {
  dueCounts, focusTasks, homeHeadline, homeTeamIds, resolveHomeFocus
} from '../src/features/dashboard/homeFocus.js';
import {
  clipToFrame, dailyLoad, dueGroups, horizonFrame, personRows, projectRows, taskSpan
} from '../src/features/dashboard/horizon.js';
import { fmtISO } from '../src/scheduling/dates/index.js';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { filterState } from './helpers/columnFilterFixtures.mjs';

const { DashboardView } = await import('../src/features/dashboard/DashboardView.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

// 16 Eylül 2026 Çarşamba.
const TODAY = new Date(2026, 8, 16);
const people = [
  { id: '1', name: 'Ada', organization: { unit: 'Yazılım' } },
  { id: '2', name: 'Bora', organization: { unit: 'Yazılım' } },
  { id: '3', name: 'Cem', organization: { unit: 'Test' } }
];
const tasks = [
  { id: 'geciken', projectId: 'p1', proje: 'Proje 1', assigneeIds: ['1'], status: 'todo', plannedStart: '2026-09-07', plannedFinish: '2026-09-11', targetFinish: '2026-09-11' },
  { id: 'bugun', projectId: 'p1', proje: 'Proje 1', assigneeIds: ['2'], status: 'in_progress', plannedStart: '2026-09-14', plannedFinish: '2026-09-16', targetFinish: '2026-09-16', progress: 60 },
  { id: 'cuma', projectId: 'p2', proje: 'Proje 2', assigneeIds: ['1', '3'], status: 'todo', targetFinish: '2026-09-18' },
  { id: 'terminsiz', projectId: 'p2', proje: 'Proje 2', assigneeIds: ['3'], status: 'todo' },
  { id: 'biten', projectId: 'p2', proje: 'Proje 2', assigneeIds: ['1'], status: 'done', targetFinish: '2026-09-01' }
];
const ids = (list) => list.map((task) => task.id);

test('açılış odağı kayıtlı seçimdir; seçim yoksa kurum kaydındaki role göre önerilir', () => {
  assert.equal(resolveHomeFocus('projects', { isExecutive: true }), 'projects');
  assert.equal(resolveHomeFocus('auto', { isExecutive: true }), 'team');
  assert.equal(resolveHomeFocus('auto', { isExecutive: false }), 'mine');
  assert.equal(resolveHomeFocus('bilinmeyen'), 'mine');
});

test('odak yalnızca verilen yetkili kümeyi daraltır, hiçbir görev eklemez', () => {
  assert.deepEqual(ids(focusTasks(tasks, 'mine', { currentUserId: 1 })), ['geciken', 'cuma', 'biten']);
  assert.deepEqual(ids(focusTasks(tasks, 'team', { teamIds: new Set(['3']) })), ['cuma', 'terminsiz']);
  assert.equal(focusTasks(tasks, 'team', { teamIds: null }), tasks);
  assert.equal(focusTasks(tasks, 'projects'), tasks);
  assert.deepEqual(focusTasks(tasks, 'mine', { currentUserId: null }), []);
});

test('ekip önce kurumsal kapsamdan, o yoksa kişinin kendi biriminden belirlenir', () => {
  const currentUser = { id: '1' };
  assert.deepEqual([...homeTeamIds({ currentUser, people, assignmentScopeSicils: ['2', '3'] })], ['2', '3']);
  // Kapsam yalnızca kişinin kendisiyse ekip sayılmaz.
  assert.deepEqual([...homeTeamIds({ currentUser, people, assignmentScopeSicils: ['1'] })], ['1', '2']);
  assert.equal(homeTeamIds({ currentUser: { id: '9' }, people, assignmentScopeSicils: [] }), null);
});

test('durum cümlesi önce gecikeni, sonra bugünü söyler', () => {
  assert.deepEqual(dueCounts(tasks, TODAY), { open: 4, overdue: 1, today: 1, week: 1 });
  assert.equal(homeHeadline('mine', tasks, TODAY), 'Üzerinizde 1 geciken ve bugün teslim edilecek 1 iş var.');
  assert.equal(homeHeadline('team', [tasks[2]], TODAY), 'Ekibinizde geciken iş yok; bu hafta 1 teslim var.');
  assert.equal(homeHeadline('mine', [tasks[4]], TODAY), 'Üzerinizde açık iş yok.');
  assert.equal(homeHeadline('projects', tasks, TODAY), '2 projenin 1 tanesinde geciken iş var.');
  assert.equal(homeHeadline('projects', [tasks[0]], TODAY), 'Projede geciken iş var.');
  assert.equal(homeHeadline('projects', [], TODAY), 'Gösterilecek proje yok.');
});

test('zaman şeridi geçen haftanın pazartesisinden beş hafta sürer', () => {
  const frame = horizonFrame(TODAY);
  assert.equal(fmtISO(frame.start), '2026-09-07');
  assert.equal(frame.days, 35);
  assert.equal(frame.today, 9);
  assert.deepEqual(frame.weeks.map((week) => week.label), ['7–13 Eyl', 'Bu hafta', '21–27 Eyl', '28 Eyl–4 Eki', '5–11 Eki']);
  // Bitiş günü dahildir: çubuk ertesi günün sınırında biter.
  assert.deepEqual(taskSpan(tasks[0], frame), { done: false, from: 0, to: 5, due: 5, lateDays: 5, progress: 0 });
  assert.deepEqual(taskSpan(tasks[4], frame), { done: true, from: null, to: null, due: -5, lateDays: 0, progress: 0 });
  // Şeridin dışına taşan bölüm kırpılır; tamamen dışarıdaki çubuk genişlik almaz.
  assert.deepEqual(clipToFrame(-10, 7, frame), { left: 0, width: 20 });
  assert.equal(clipToFrame(40, 50, frame).width, 0);
});

test('açık işler termine göre gruplanır; tamamlananlar listelenmez', () => {
  assert.deepEqual(dueGroups(tasks, TODAY).map((group) => [group.id, ids(group.tasks)]), [
    ['overdue', ['geciken']], ['today', ['bugun']], ['week', ['cuma']], ['none', ['terminsiz']]
  ]);
  assert.deepEqual(dueGroups(tasks, TODAY, 2).flatMap((group) => ids(group.tasks)), ['geciken', 'bugun']);
});

test('kişi satırları gecikeni olandan başlar ve yalnızca ekiptekileri gösterir', () => {
  const rows = personRows(tasks, people, TODAY);
  assert.deepEqual(rows.map((row) => [row.name, row.tasks.length, row.overdue]), [['Ada', 2, 1], ['Cem', 2, 0], ['Bora', 1, 0]]);
  assert.deepEqual(personRows(tasks, people, TODAY, new Set(['2'])).map((row) => row.name), ['Bora']);
  // Dizinde bulunmayan kimlik adsız bir satır üretmez.
  assert.deepEqual(personRows([{ ...tasks[0], assigneeIds: ['kayip'] }], people, TODAY), []);
});

test('proje satırı kendi süresini ve gecikmesini görevlerinden alır', () => {
  const [first, second] = projectRows(tasks, TODAY);
  assert.deepEqual([first.name, first.start, first.finish, first.total, first.done, first.overdue], ['Proje 1', '2026-09-07', '2026-09-16', 2, 0, 1]);
  assert.deepEqual([second.name, second.start, second.done], ['Proje 2', null, 1]);
});

test('günlük yük hafta sonunu saymaz; planı olmayan görev termin gününde sayılır', () => {
  const frame = horizonFrame(TODAY);
  const load = dailyLoad([{ plannedStart: '2026-09-11', plannedFinish: '2026-09-14', status: 'todo' }, tasks[2]], frame);
  assert.deepEqual(load.slice(4, 12), [1, 0, 0, 1, 0, 0, 0, 1]);
});

test('ana sayfa odağı düğmeyle değişir ve özet seçilen kümeden hesaplanır', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 16, 12) });
  const state = { ...filterState(tasks.map((task) => ({ sorumlu: [], ...task }))), people, currentUser: { id: '1' }, assignmentScopeSicils: ['2', '3'] };
  state.workspace = { ...state.workspace, people };
  let focus = 'mine';
  const props = () => ({ focusPreference: focus, onFocusChange: (next) => { focus = next; }, onNavigate() {} });
  const Screen = (screenProps) => createElement(TaskOrganizationFilterProvider, null, createElement(DashboardView, screenProps));
  const view = mountDom(Screen, props(), state);
  const headline = () => view.host.querySelector('.home-head h2').textContent;
  try {
    assert.equal(headline(), 'Üzerinizde 1 geciken iş var.');
    assert.equal(button('İşlerim', view.host).getAttribute('aria-pressed'), 'true');
    click(button('Projeler', view.host.querySelector('[aria-label="Ana sayfa odağı"]')));
    assert.equal(focus, 'projects');
    view.render(props());
    assert.equal(headline(), '2 projenin 1 tanesinde geciken iş var.');
  } finally { view.unmount(); }
});

test('durum dağılımı satırı tek düğmedir; seçimi yapar ve görev kartını açar', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 8, 16, 12) });
  const state = { ...filterState(tasks.map((task) => ({ sorumlu: [], ...task }))), people, currentUser: { id: '1' } };
  const Screen = () => createElement(TaskOrganizationFilterProvider, null, createElement(DashboardView, { focusPreference: 'projects', onFocusChange() {}, onNavigate() {} }));
  const view = mountDom(Screen, {}, state);
  try {
    const legend = view.host.querySelector('.dashboard-status-legend');
    assert.equal(legend.querySelectorAll('[role="button"], [tabindex]').length, 0, 'Düğme başka bir düğmenin içinde olmamalıdır.');
    const row = [...legend.querySelectorAll('button')].find((item) => item.textContent.includes('Geciken'));
    click(row);
    assert.equal(row.getAttribute('aria-pressed'), 'true');
    assert.match(document.querySelector('.rich-tip').textContent, /Geciken/);
  } finally { view.unmount(); }
});
