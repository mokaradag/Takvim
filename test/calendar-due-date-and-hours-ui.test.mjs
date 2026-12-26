import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { taskCalendarDate } from '../src/domain/calendar/taskCalendarDate.js';
import { calendarSpans } from '../src/features/calendar/calendarLayout.js';
import { ganttTaskOrder } from '../src/features/gantt/ganttRows.js';
import { taskProgressValue, taskSortValue } from '../src/features/tasks/taskDisplayValues.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Takvim termin düzeninde her görevi yalnızca hedef bitiş gününde gösterir', () => {
  const advanced = {
    id: 'advanced', plannedStart: '2026-08-01', plannedFinish: '2026-08-20', targetFinish: '2026-08-24'
  };
  const simple = {
    id: 'simple', plannedStart: '2026-08-12', plannedFinish: '2026-08-12', targetFinish: '2026-08-12'
  };
  const { spans, undated } = calendarSpans([advanced, simple]);
  assert.deepEqual(spans.map(({ task, start, finish }) => [task.id, start, finish]), [['advanced', '2026-08-24', '2026-08-24'], ['simple', '2026-08-12', '2026-08-12']]);
  assert.equal(undated, 0);
  assert.equal(taskCalendarDate(simple), '2026-08-12');
});

test('hedef bitişi olmayan eski görev planlanan bitişe güvenli biçimde düşer', () => {
  const legacy = { id: 'legacy', plannedStart: '2026-07-01', plannedFinish: '2026-07-31', targetFinish: null };
  assert.equal(taskCalendarDate(legacy), '2026-07-31');
  assert.equal(calendarSpans([legacy]).spans[0].start, '2026-07-31');
});

test('tamamlanan görev açık ilerleme yüzdesi yokken görünüm ve süzgeçte yüzde yüzdür', () => {
  assert.equal(taskProgressValue({ status: 'done', progress: null }), 100);
  assert.equal(taskProgressValue({ status: 'in_progress', progress: null }), 0);
  assert.equal(taskProgressValue({ status: 'done', progress: 35 }), 35);
});

test('ilerleme sıralaması hücrede gösterilen türetilmiş yüzdeyi kullanır', () => {
  const tasks = [
    { id: 'done', status: 'done', progress: null },
    { id: 'explicit', status: 'in_progress', progress: 35 },
    { id: 'todo', status: 'todo', progress: null }
  ];

  tasks.sort((left, right) => taskSortValue(left, 'progress') - taskSortValue(right, 'progress'));
  assert.deepEqual(tasks.map((task) => task.id), ['todo', 'explicit', 'done']);
});

test('Görevler gerçekleşen tarihi, Gantt planlanan tarihi sıralama anlamı olarak korur', () => {
  const task = {
    plannedStart: '2026-08-01', actualStart: '2026-08-09',
    plannedFinish: '2026-08-10', actualFinish: '2026-08-12'
  };
  assert.equal(taskSortValue(task, 'plannedStart'), '2026-08-01');
  assert.equal(taskSortValue(task, 'plannedFinish'), '2026-08-10');
  assert.equal(taskSortValue(task, 'plannedStart', 'effective'), '2026-08-09');
  assert.equal(taskSortValue(task, 'plannedFinish', 'effective'), '2026-08-12');

  const tasksView = read('src/features/tasks/TasksView.jsx');
  assert.match(tasksView, /dateMode: 'effective'/);
  assert.match(tasksView, /taskSortValue\(a, sort\.key, 'effective'\)/);
  // Gantt planı çizer: gerçekleşen tarihi geç olan görev, planı erkense öndedir.
  const later = { id: 'sonra', task: 'Sonra', plannedStart: '2026-08-02', actualStart: '2026-08-02' };
  const byPlan = ganttTaskOrder({ sort: { key: 'plannedStart', dir: 'asc' } });
  assert.deepEqual([later, { ...task, id: 'once', task: 'Önce' }].sort(byPlan).map((item) => item.id), ['once', 'sonra']);
});

test('normal kullanıcı görünümleri efor saati alanlarını sunmaz, kalıcı model uyumluluğu korunur', () => {
  const visibleFiles = [
    'src/features/tasks/TasksView.jsx',
    'src/features/gantt/GanttRow.jsx',
    'src/features/kanban/KanbanCard.jsx',
    'src/features/dashboard/DashboardView.jsx',
    'src/features/reports/reportViews.jsx',
    'src/features/reports/reportMetrics.js',
    'src/features/task-detail/TaskDrawer.jsx',
    'src/features/task-detail/TaskComposer.jsx'
  ];
  for (const path of visibleFiles) {
    assert.doesNotMatch(read(path), /plannedHours|actualHours|Saat \(P\)|Kalan saat|Planlanan saatler/);
  }

  const repository = read('src/server/repository/sqlAppRepository.js');
  assert.match(repository, /PlannedHours, ActualHours/);
  assert.match(repository, /plannedHours: nullableNumber\(row\.PlannedHours\)/);
  assert.match(repository, /actualHours: nullableNumber\(row\.ActualHours\)/);
});
