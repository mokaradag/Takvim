import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/clientDomHarness.mjs';

import {
  TASK_PRIORITY_FILTER_OPTIONS,
  TASK_STATUS_FILTER_OPTIONS
} from '../src/domain/constants/index.js';
import { taskTableFacetValues, taskTableMatches } from '../src/features/tasks/taskTableFacets.js';

const referenceDay = new Date(2026, 7, 27);
const tasks = [
  {
    id: 'alpha', projectId: 'project-a', task: 'Alpha', proje: 'A', projectCode: 'A', keyword: 'Teklif',
    assigneeIds: ['ayse'], sorumlu: ['Ayşe'], priority: 'high', status: 'todo', targetFinish: '2026-08-20'
  },
  {
    id: 'beta', projectId: 'project-a', task: 'Beta', proje: 'A', projectCode: 'A', keyword: 'Onay',
    assigneeIds: ['mehmet'], sorumlu: ['Mehmet'], priority: 'medium', status: 'done', targetFinish: '2026-08-29'
  },
  {
    id: 'gamma', projectId: 'project-b', task: 'Gamma', proje: 'B', projectCode: 'B', keyword: 'Teslim',
    assigneeIds: ['can'], sorumlu: ['Can'], priority: 'low', status: 'in_progress', targetFinish: '2026-09-10'
  }
];

const { taskColumnOptions } = await import('../src/features/tasks/taskColumnOptions.jsx');
const { PriorityIcon, StatusIcon } = await import('../src/components/ui.jsx');

test('Liste sorumlu seçeneklerini ilgili görev satırlarından üretir', () => {
  const state = { search: '', filters: { proje: ['project-a'], sorumlu: ['ayse'] } };
  const values = taskTableFacetValues(tasks, state, 'sorumlu', referenceDay);

  assert.deepEqual([...values].sort(), ['ayse', 'mehmet']);
  assert.equal(values.has('unrelated-directory-user'), false);
});

test('sorumlu faseti kendi seçimini yok sayar, diğer süzgeçlerle daralır', () => {
  const state = {
    search: '',
    filters: { proje: ['project-a'], sorumlu: ['ayse'], status: ['done'] }
  };
  const values = taskTableFacetValues(tasks, state, 'sorumlu', referenceDay);

  assert.deepEqual([...values], ['mehmet']);
  assert.equal(taskTableMatches(tasks[1], state, 'sorumlu', referenceDay), true);
  assert.equal(taskTableMatches(tasks[0], state, 'sorumlu', referenceDay), false);
});

test('etiket faseti seçenek ve satır eşlemesinde aynı kırpmayı kullanır', () => {
  const spaced = { ...tasks[0], keyword: '  Teklif  ' };
  const state = { search: '', filters: { keyword: ['Teklif'] } };
  assert.equal(taskTableMatches(spaced, state, null, referenceDay), true);
  assert.deepEqual([...taskTableFacetValues([spaced], { filters: {} }, 'keyword', referenceDay)], ['Teklif']);
});

test('öncelik seçenekleri ortak renk ve simge üst verisini kullanır', () => {
  assert.deepEqual(TASK_PRIORITY_FILTER_OPTIONS.map(({ id, label }) => ({ id, label })), [
    { id: 'critical', label: 'Kritik' },
    { id: 'high', label: 'Yüksek' },
    { id: 'medium', label: 'Orta' },
    { id: 'low', label: 'Düşük' }
  ]);
  assert.ok(TASK_PRIORITY_FILTER_OPTIONS.every((option) => option.color));
  const options = taskColumnOptions('priority', ['low', 'critical']);
  assert.deepEqual(options.map(({ value, label }) => [value, label]), [['critical', 'Kritik'], ['low', 'Düşük']]);
  assert.deepEqual(options.map(({ icon }) => [icon.type, icon.props.id]), [[PriorityIcon, 'critical'], [PriorityIcon, 'low']]);
});

test('durum süzgeci mevcut ortak durum simgesi anlamlarını korur', () => {
  assert.deepEqual(TASK_STATUS_FILTER_OPTIONS, [
    { value: 'todo', label: 'Yapılacak' },
    { value: 'in_progress', label: 'Devam ediyor' },
    { value: 'done', label: 'Tamamlandı' },
    { value: 'overdue', label: 'Geciken' }
  ]);
  const options = taskColumnOptions('status', ['overdue', 'todo']);
  assert.deepEqual(options.map(({ value, icon }) => [value, icon.type, icon.props.id]), [['todo', StatusIcon, 'todo'], ['overdue', StatusIcon, 'overdue']]);
  assert.deepEqual([...taskTableFacetValues(tasks, { filters: {} }, 'status', referenceDay)].sort(), [
    'done', 'in_progress', 'overdue'
  ]);
});
