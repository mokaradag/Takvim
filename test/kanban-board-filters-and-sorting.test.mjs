import assert from 'node:assert/strict';
import test from 'node:test';

import {
  KANBAN_BOARD_IDS,
  KANBAN_SORT_LABELS,
  createKanbanSortState,
  kanbanAssigneeOptions,
  matchesKanbanAssignee,
  sortKanbanTasks,
  taskAssigneeSicils,
  toggleKanbanSort
} from '../src/features/kanban/kanbanBoardPolicy.js';

const people = [
  { id: '100', name: 'Aynı Ad', employeeNo: '100', organization: { directorate: 'D1', department: 'M1', unit: 'B1' } },
  { id: '200', name: 'Aynı Ad', employeeNo: '200', organization: { directorate: 'D2', department: 'M2', unit: 'B2' } },
  { id: '300', name: 'Üçüncü Kişi', employeeNo: '300', organization: { directorate: 'D1', department: 'M1', unit: 'B1' } }
];

const tasks = [
  { id: 'a', task: 'Alfa', proje: 'Proje', projectId: 'p1', status: 'todo', priority: 'normal', targetFinish: '2026-10-20', sorumlu: ['Aynı Ad'], assigneeIds: ['100'] },
  { id: 'b', task: 'Beta', proje: 'Proje', projectId: 'p1', status: 'todo', priority: 'normal', targetFinish: '2026-10-05', sorumlu: ['Aynı Ad'], assigneeIds: ['200'] },
  { id: 'c', task: 'Gama', proje: 'Proje', projectId: 'p1', status: 'todo', priority: 'normal', sorumlu: ['Aynı Ad', 'Üçüncü Kişi'], assigneeIds: ['100', '300'] },
  { id: 'd', task: 'Delta', proje: 'Proje', projectId: 'p1', status: 'in_progress', priority: 'normal', targetFinish: '2026-09-30', sorumlu: ['Üçüncü Kişi'], assigneeIds: ['300'] },
  { id: 'e', task: 'Epsilon', proje: 'Proje', projectId: 'p1', status: 'done', priority: 'normal', targetFinish: '2026-08-01', sorumlu: ['Aynı Ad'], assigneeIds: ['100'] }
];

/* ── Saf kurallar ────────────────────────────────────────────── */

test('pano sıralaması hedefe göre eskiden yeniye varsayılanla başlar ve tarihsizi sona koyar', () => {
  const state = createKanbanSortState();
  assert.deepEqual(Object.keys(state).sort(), [...KANBAN_BOARD_IDS].sort());
  assert.deepEqual(state, { todo: 'asc', in_progress: 'asc', done: 'desc' }, 'açık işler en yakın terminden, bitenler en son bitenden başlar');

  const column = [
    { id: '1', task: 'Bir', targetFinish: '2026-10-20' },
    { id: '2', task: 'İki' },
    { id: '3', task: 'Üç', targetFinish: '2026-09-01' }
  ];
  assert.deepEqual(sortKanbanTasks(column, 'asc').map((task) => task.id), ['3', '1', '2']);
  // Ters yönde de tarihsiz görev EN ALTTA kalır.
  assert.deepEqual(sortKanbanTasks(column, 'desc').map((task) => task.id), ['1', '3', '2']);
  // Kaynak dizi DEĞİŞTİRİLMEZ.
  assert.deepEqual(column.map((task) => task.id), ['1', '2', '3']);
});

test('eşit hedefli görevlerde sıralama kararlı bir ayraçla belirlenir', () => {
  const column = [
    { id: '2', task: 'Beta', targetFinish: '2026-10-01' },
    { id: '1', task: 'Alfa', targetFinish: '2026-10-01' }
  ];
  assert.deepEqual(sortKanbanTasks(column, 'asc').map((task) => task.id), ['1', '2']);
  assert.deepEqual(sortKanbanTasks(column, 'desc').map((task) => task.id), ['1', '2']);
});

test('sıralama yönü pano BAŞINA değişir', () => {
  let state = createKanbanSortState();
  state = toggleKanbanSort(state, 'todo');
  assert.equal(state.todo, 'desc');
  assert.equal(state.in_progress, 'asc');
  assert.equal(state.done, 'desc');
  state = toggleKanbanSort(state, 'todo');
  assert.equal(state.todo, 'asc');
  assert.deepEqual(Object.keys(KANBAN_SORT_LABELS).sort(), ['asc', 'desc']);
});

test('sorumlu eşleşmesi Sicil ile yapılır ve çok sorumlu görevleri kapsar', () => {
  assert.deepEqual(taskAssigneeSicils(tasks[2]), ['100', '300']);
  assert.equal(matchesKanbanAssignee(tasks[2], '300'), true);
  assert.equal(matchesKanbanAssignee(tasks[2], '200'), false);
  // Süzgeç seçilmemişse bütün görevler geçer.
  assert.equal(matchesKanbanAssignee(tasks[0], ''), true);
  // Aynı adlı iki kişi ayrı seçenektir; ad eşleşmesi kullanılmaz.
  const options = kanbanAssigneeOptions(tasks, people);
  assert.deepEqual(options.map((option) => option.value), ['100', '200', '300']);
  assert.equal(options.filter((option) => option.label === 'Aynı Ad').length, 2);
});

test('seçenekler yalnızca süzülmüş görev kümesinden türetilir', () => {
  const narrowed = kanbanAssigneeOptions([tasks[3]], people);
  assert.deepEqual(narrowed.map((option) => option.value), ['300']);
});
