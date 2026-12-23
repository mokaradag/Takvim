import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { taskDurationDays, taskPlannedDurationDays } from '../src/scheduling/metrics/index.js';
import { buildPortfolioSchedule } from '../src/state/selectors/scheduleSelectors.js';
import { parseDate } from '../src/scheduling/dates/index.js';
import { criticalLinkSets, ganttLinks, successorIndex } from '../src/features/gantt/ganttLinks.js';
import { ganttAxis } from '../src/features/gantt/ganttTimeline.js';
import { click } from './helpers/clientDomHarness.mjs';
import { branchRows, rowName, taskNames, taskRow } from './helpers/ganttBoardHarness.mjs';
import { NODES, TASKS, openGantt } from './helpers/ganttProjectFixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test("eski Gantt süre dışa aktarımı çizelgeleme ölçüsüyle uyumludur", () => {
  const task = { plannedDurationDays: 7 };
  assert.equal(taskDurationDays(task), 7);
  assert.equal(taskDurationDays(task), taskPlannedDurationDays(task));
});

test("sunum düzenlemesi kullanıcı verisini veya duyarlı SVG oranını değiştirmez", () => {
  const source = read('src/components/shell/PresentationPolish.jsx');

  assert.doesNotMatch(source, /TEXT_REPLACEMENTS/);
  assert.doesNotMatch(source, /createTreeWalker/);
  assert.doesNotMatch(source, /setAttribute\(['"]preserveAspectRatio/);
  assert.doesNotMatch(source, /preserveAspectRatio\s*=\s*['"]xMidYMid meet/);
  assert.match(source, /vector-effect:\s*non-scaling-stroke/);
  assert.match(source, /shape-rendering:\s*geometricPrecision/);
});

test("dağılım ağacı sonradan gelince Gantt yapıya göre gruplar; kaydırma çalışmayı sürdürür", (t) => {
  const { state, view, host } = openGantt(t);
  assert.deepEqual(branchRows().map(rowName), ['Aviyonik']);
  state.wbs = NODES;
  state.workspace = { ...state.workspace, wbs: NODES };
  view.render();
  assert.deepEqual(branchRows().map(rowName), ['Donanım', 'Yazılım']);
  assert.ok(host.querySelector('.gantt-scroll').scrollLeft >= 0);
  assert.deepEqual(taskNames(), ['Kart çizimi', 'Kart üretimi', 'Sürücü']);
});

test("kritik yol yalnızca geçerli proje çizelgesinden çizilir; geçersizse nedeni yazılır", (t) => {
  const valid = openGantt(t);
  assert.equal(document.querySelectorAll('.gantt-bar.is-critical').length, 2);
  assert.equal(document.querySelectorAll('.gantt-links .is-critical').length, 1);
  assert.equal([...document.querySelectorAll('.gantt-toolbar button')].some((node) => /not$/.test(node.textContent)), false);
  valid.view.unmount();

  // Bağımlılık döngüsü: hiçbir görev kritik gösterilmez, sayfa çalışmayı sürdürür.
  openGantt(t, { tasks: TASKS.map((task) => (task.id === 'cizim' ? { ...task, deps: [{ predecessorId: 'uretim', type: 'FS' }] } : task)) });
  assert.equal(document.querySelectorAll('.gantt-bar').length, 3);
  assert.equal(document.querySelectorAll('.is-critical').length, 0);
  click([...document.querySelectorAll('.gantt-toolbar button')].find((node) => node.textContent.trim() === '1 not'));
  assert.match(document.querySelector('.gantt-notes').textContent, /Bağımlılıklar bir döngü oluşturuyor\./);
});

test("plan tarihi eksik görev bugüne çizilmez; ona bağlı ok da çizilmez", (t) => {
  openGantt(t, { tasks: TASKS.map((task) => (task.id === 'cizim' ? { ...task, plannedFinish: null } : task)) });
  assert.equal(document.querySelectorAll('.gantt-bar').length, 2);
  assert.equal(taskRow('Kart çizimi').querySelectorAll('.gantt-bar').length, 0);
  assert.equal(document.querySelectorAll('.gantt-links g').length, 0);
  assert.match(taskRow('Kart çizimi').querySelector('.gantt-time').getAttribute('aria-label'), /plan/);
});

test("projeler arası bağımlılık arayüzde kullanılamayan geçersiz proje çizelgesi üretir", () => {
  const schedule = buildPortfolioSchedule({
    projects: [
      { id: 'p-a', name: 'A' },
      { id: 'p-b', name: 'B' }
    ],
    tasks: [
      {
        id: 'a-1',
        projectId: 'p-a',
        plannedStart: '2026-07-01',
        plannedFinish: '2026-07-02',
        deps: [{ id: 'b-1', type: 'FS' }]
      },
      {
        id: 'b-1',
        projectId: 'p-b',
        plannedStart: '2026-07-01',
        plannedFinish: '2026-07-02',
        deps: []
      }
    ],
    calendars: []
  });

  assert.equal(schedule.projects['p-a'].status, 'invalid');
  assert.equal(schedule.projects['p-a'].error.code, 'CROSS_PROJECT_DEPENDENCY');
  assert.equal(schedule.tasks['a-1'], undefined);
  assert.equal(schedule.warnings.some((warning) => warning.code === 'CROSS_PROJECT_DEPENDENCY'), true);
});

test('proje dışı bağımlılık, görev kimliği SAYI iken de yakalanır', () => {
  // `tasksById` anahtarları ham `task.id` ile kurulduğunda sayısal kimlik,
  // metin gelen `predecessorId` ile eşleşmiyordu. Iskalanan öncül sessizce
  // atlandığı için denetim hiç çalışmıyor ve `calculateCpm` çözümlenmemiş
  // öncüllü bir ağı "geçerli" olarak zamanlıyordu.
  const schedule = buildPortfolioSchedule({
    projects: [
      { id: 'p-a', name: 'A' },
      { id: 'p-b', name: 'B' }
    ],
    tasks: [
      { id: 1, projectId: 'p-a', plannedStart: '2026-07-01', plannedFinish: '2026-07-02', deps: [{ id: '2', type: 'FS' }] },
      { id: 2, projectId: 'p-b', plannedStart: '2026-07-01', plannedFinish: '2026-07-02', deps: [] }
    ],
    calendars: []
  });

  assert.equal(schedule.projects['p-a'].status, 'invalid');
  assert.equal(schedule.projects['p-a'].error.code, 'CROSS_PROJECT_DEPENDENCY');
  assert.equal(schedule.projects['p-a'].error.details.dependencies[0].predecessorProjectId, 'p-b');
});

test('Gantt ok üretimi kalıtsal proje adlarında çökmez ve yalnızca o projenin kritik kenarını işaretler', () => {
  const task = (id, projectId, deps = []) => ({ id, projectId, deps, plannedStart: '2026-07-01', plannedFinish: '2026-07-02' });
  const list = [task('a', 'ordinary'), task('b', 'ordinary', ['a']), task('c', 'constructor', ['a']), task('d', 'ordinary', ['a']),
    task('e', 7, ['a']), task('f', '7', ['a'])];
  const rows = list.map((item) => ({ type: 'task', id: item.id, task: item }));
  const projects = { ordinary: { criticalDependencyKeys: ['a::b'] }, 7: { criticalDependencyKeys: ['a::e', 'a::f'] } };
  const render = () => ganttLinks({
    rows, range: [0, rows.length], rowIndex: new Map(rows.map((row, index) => [row.id, index])), rowHeight: 36,
    axis: ganttAxis({ start: parseDate('2026-06-28'), end: parseDate('2026-07-10') }, 28),
    successors: successorIndex(list), criticalSets: criticalLinkSets(projects), mode: 'all'
  }).map((link) => [link.id, link.critical]).sort();
  assert.deepEqual(render(), [['a-b-FS', true], ['a-c-FS', false], ['a-d-FS', false], ['a-e-FS', true], ['a-f-FS', true]]);
  projects.constructor = { criticalDependencyKeys: ['a::c'] };
  assert.deepEqual(render(), [['a-b-FS', true], ['a-c-FS', true], ['a-d-FS', false], ['a-e-FS', true], ['a-f-FS', true]]);
});
