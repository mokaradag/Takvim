/**
 * Kritik yol hesabı ile ekranda görülenin aynı olduğunu sınar: Gantt sütunları
 * motorun sonucunu değiştirmeden yazar, bağımlılık uyarısı da motorun sınırıyla
 * aynı yerde başlar.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/clientDomHarness.mjs';
import { allGanttColumns, taskRow } from './helpers/ganttBoardHarness.mjs';
import { PROJECT, openGantt } from './helpers/ganttProjectFixture.mjs';
import { addWorkingDays, resolveTaskCalendar } from '../src/scheduling/calendars/index.js';
import { calculateCpm } from '../src/scheduling/cpm/engine.js';
import { fmt, fmtISO } from '../src/scheduling/dates/index.js';
import { dependencyBreach } from '../src/scheduling/dependencies/index.js';

const CALENDAR = { id: 'k', workingDays: [1, 2, 3, 4, 5], holidays: [{ date: '2026-07-15', name: 'Tatil' }, { date: '2026-08-31', name: 'İdari izin' }] };
const task = (id, start, finish, duration, deps = [], fields = {}) => ({
  id, task: `İş ${id}`, projectId: 'p1', proje: 'Aviyonik', calendarId: 'k', status: 'todo', priority: 'medium', assigneeIds: [], sorumlu: [],
  plannedStart: start, plannedFinish: finish, plannedDurationDays: duration, deps: deps.map(([predecessorId, type, lagDays]) => ({ predecessorId, type, lagDays })), ...fields
});

/** Dört ilişki türü, gecikme ve öne alma, kilometre taşı, yan kol ve tatili aşan süreler. */
const NETWORK = [
  task('a', '2026-07-06', '2026-07-10', 5),
  task('b', '2026-07-13', '2026-07-17', 4, [['a', 'FS', 0]]),
  task('c', '2026-07-08', '2026-07-14', 5, [['a', 'SS', 2]]),
  task('d', '2026-07-13', '2026-07-22', 7, [['b', 'FF', 1], ['c', 'FS', -1]]),
  task('e', '2026-07-06', '2026-07-08', 3, [['d', 'SF', 0]]),
  task('f', '2026-07-23', '2026-07-23', 0, [['d', 'FS', 0], ['e', 'FS', 0]], { milestone: true, isMilestone: true }),
  task('g', '2026-07-06', '2026-07-07', 2)
];

test('Gantt sütunları kritik yol motorunun sonucunu değiştirmeden gösterir', (t) => {
  const result = calculateCpm(NETWORK, { calendars: [CALENDAR], calendar: CALENDAR });
  openGantt(t, { tasks: NETWORK, project: { ...PROJECT, calendarId: 'k' }, layout: 'cetvel', table: allGanttColumns('cetvel'), extra: { calendars: [CALENDAR], schedule: { projects: { p1: { status: 'valid', ...result } }, tasks: result.tasks, warnings: [] } } });
  const labels = [...document.querySelectorAll('.gantt-head .col-th-btn')].map((node) => node.textContent.trim());
  for (const item of NETWORK) {
    const cells = [...taskRow(item.task).querySelectorAll('.gantt-table > [role="gridcell"]')].map((node) => node.textContent.trim());
    const read = (label) => cells[labels.indexOf(label)];
    const expected = result.tasks[item.id];
    for (const [label, key] of [['En erken başlangıç', 'earlyStart'], ['En erken bitiş', 'earlyFinish'], ['En geç başlangıç', 'lateStart'], ['En geç bitiş', 'lateFinish']]) {
      assert.equal(read(label), fmt(expected[key], 'dd MMM yyyy'), `${item.id} ${label}`);
    }
    assert.equal(read('Bolluk'), `${expected.totalFloatDays} g`, item.id);
    assert.equal(read('Serbest bolluk'), `${expected.freeFloatDays} g`, item.id);
    assert.equal(taskRow(item.task).querySelectorAll('.is-critical').length > 0, expected.isCritical, `${item.id} kritik işareti`);
  }
});

for (const type of ['FS', 'SS', 'FF', 'SF']) {
  for (const lag of [-2, 0, 3]) {
    test(`${type} ilişkisi ${lag} gün farkla: uyarı, motorun en erken tarihinin bir iş günü öncesinde başlar`, () => {
      const pair = [task('a', '2026-07-06', '2026-07-14', 7), task('b', '2026-07-06', '2026-07-08', 3, [['a', type, lag]])];
      const { tasks } = calculateCpm(pair, { calendars: [CALENDAR], calendar: CALENDAR });
      const calendar = resolveTaskCalendar(pair[1], [{ id: 'p1', calendarId: 'k' }], [CALENDAR]);
      const at = (row) => ({ plannedStart: fmtISO(row.earlyStart), plannedFinish: fmtISO(row.earlyFinish) });
      const [dependency] = pair[1].deps;
      const early = at(tasks.b);
      assert.equal(dependencyBreach(dependency, at(tasks.a), early, calendar), false, 'motorun tarihi sınırı aşmaz');

      const before = (value) => fmtISO(addWorkingDays(value, -1, calendar));
      const moved = { plannedStart: before(early.plannedStart), plannedFinish: before(early.plannedFinish) };
      // Proje başlangıcı ilişkiden daha geç bir sınır koyuyorsa bir gün öncesi de serbesttir.
      const boundByStart = early.plannedStart === '2026-07-06';
      if (!boundByStart) assert.equal(dependencyBreach(dependency, at(tasks.a), moved, calendar), true, 'bir iş günü öncesi sınırı aşar');
      assert.equal(dependencyBreach(dependency, { ...at(tasks.a), plannedFinish: null, plannedStart: null }, early, calendar), null);
    });
  }
}
