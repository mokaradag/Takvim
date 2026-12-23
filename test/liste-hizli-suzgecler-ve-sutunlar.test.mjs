import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TASK_COLUMNS, isFilterActive, parseHiddenColumns, serializeHiddenColumns, visibleTaskColumns
} from '../src/features/tasks/taskColumns.js';
import {
  EMPTY_TASK_FILTERS, isQuickFilterActive, quickFilterCount, taskQuickFilters, toggleQuickFilter
} from '../src/features/tasks/taskQuickFilters.js';
import { taskTableMatches } from '../src/features/tasks/taskTableFacets.js';
import { today } from '../src/scheduling/dates/index.js';
import { click, mountDom } from './helpers/clientDomHarness.mjs';
import { filterState } from './helpers/columnFilterFixtures.mjs';
import { createElement } from 'react';

const { TasksView } = await import('../src/features/tasks/TasksView.jsx');
const { TaskOrganizationFilterProvider } = await import('../src/features/tasks/TaskOrganizationFilterContext.jsx');

const REFERENCE_DAY = new Date(2026, 8, 16);
const base = { search: '', dateMode: 'effective' };
const quick = (id) => taskQuickFilters('100').find((item) => item.id === id);
const tasks = [
  { id: 'a', assigneeIds: ['100'], status: 'todo', priority: 'high', targetFinish: '2026-09-10' },
  { id: 'b', assigneeIds: ['100', '200'], status: 'in_progress', priority: 'low', targetFinish: '2026-09-18' },
  { id: 'c', assigneeIds: ['200'], status: 'in_progress', priority: 'high', targetFinish: '2026-10-30' },
  { id: 'd', assigneeIds: ['200'], status: 'done', priority: 'medium', targetFinish: '2026-09-01' }
];
const matching = (filters) => tasks.filter((task) => taskTableMatches(task, { ...base, filters }, null, REFERENCE_DAY)).map((task) => task.id);

test('hızlı süzgeç sütun süzgecini kullanır; ikinci bir süzgeç durumu yoktur', () => {
  let filters = toggleQuickFilter(quick('mine'), EMPTY_TASK_FILTERS);
  assert.deepEqual(filters.sorumlu, ['100']);
  assert.deepEqual(matching(filters), ['a', 'b']);
  filters = toggleQuickFilter(quick('in_progress'), filters);
  assert.deepEqual(matching(filters), ['b']);
  assert.equal(isQuickFilterActive(quick('mine'), filters), true);
  // Aynı alandaki iki seçim birleşimdir; ikinci tıklama yalnızca kendi değerini kaldırır.
  filters = toggleQuickFilter(quick('overdue'), filters);
  assert.deepEqual(filters.status, ['in_progress', 'overdue']);
  assert.deepEqual(matching(filters), ['a', 'b']);
  filters = toggleQuickFilter(quick('in_progress'), filters);
  assert.deepEqual(filters.status, ['overdue']);
  assert.deepEqual(matching(toggleQuickFilter(quick('overdue'), toggleQuickFilter(quick('mine'), filters))), ['a', 'b', 'c', 'd']);
  // Başlangıç nesnesi paylaşılır; süzgeç onu değiştirmez.
  assert.deepEqual(EMPTY_TASK_FILTERS.sorumlu, []);
});

test('hızlı süzgeç sayısı diğer süzgeçleri uygular, kendi alanındaki seçimi yok sayar', () => {
  const mine = toggleQuickFilter(quick('mine'), EMPTY_TASK_FILTERS);
  assert.equal(quickFilterCount(quick('high'), tasks, { ...base, filters: EMPTY_TASK_FILTERS }, REFERENCE_DAY), 2);
  assert.equal(quickFilterCount(quick('high'), tasks, { ...base, filters: mine }, REFERENCE_DAY), 1);
  const overdue = toggleQuickFilter(quick('overdue'), EMPTY_TASK_FILTERS);
  assert.equal(quickFilterCount(quick('in_progress'), tasks, { ...base, filters: overdue }, REFERENCE_DAY), 2);
});

test('oturum kişisi bilinmiyorsa Bana atanan süzgeci sunulmaz', () => {
  assert.equal(taskQuickFilters(null).some((item) => item.id === 'mine'), false);
  assert.equal(taskQuickFilters(undefined).length, 4);
});

test('gizli sütun tercihi tanınmayan kimlikleri ve görev başlığını yok sayar', () => {
  assert.deepEqual([...parseHiddenColumns('progress, task,bilinmeyen,plannedStart')], ['progress', 'plannedStart']);
  assert.equal(parseHiddenColumns('').size, 0);
  assert.equal(serializeHiddenColumns(new Set(['progress', 'proje'])), 'proje,progress');
  for (const column of TASK_COLUMNS.filter((item) => !item.required)) {
    assert.deepEqual([...parseHiddenColumns(serializeHiddenColumns(new Set([column.id])))], [column.id]);
  }
});

test('süzgeci etkin olan gizli sütun görünür kalır', () => {
  const hidden = parseHiddenColumns('targetFinish,keyword');
  assert.equal(visibleTaskColumns(hidden, EMPTY_TASK_FILTERS).has('targetFinish'), false);
  const visible = visibleTaskColumns(hidden, { ...EMPTY_TASK_FILTERS, targetFinish: { mode: 'preset', preset: 'thisWeek' } });
  assert.equal(visible.has('targetFinish'), true);
  assert.equal(visible.has('keyword'), false);
  for (const empty of [[], '', null, undefined]) assert.equal(isFilterActive(empty), false);
});

test('sütun menüsü tercihi yazar; hızlı süzgeç satırları daraltır ve tekrar tıklanınca kalkar', () => {
  const rows = [
    { id: '1', task: 'Geciken iş', projectId: 'p1', proje: 'Proje', sorumlu: [], assigneeIds: [], status: 'todo', priority: 'medium', targetFinish: '2001-01-01' },
    { id: '2', task: 'Süren iş', projectId: 'p1', proje: 'Proje', sorumlu: [], assigneeIds: [], status: 'in_progress', priority: 'medium', targetFinish: `${today().getFullYear() + 5}-01-01` }
  ];
  let hidden = 'progress';
  const Screen = ({ value }) => createElement(TaskOrganizationFilterProvider, null,
    createElement(TasksView, { hiddenColumns: value, onHiddenColumnsChange: (next) => { hidden = next; } }));
  const view = mountDom(Screen, { value: hidden }, filterState(rows));
  const headers = () => [...view.host.querySelectorAll('thead th')].map((cell) => cell.textContent.trim());
  const bodyRows = () => [...view.host.querySelectorAll('tbody tr[data-task-id]')].map((row) => row.dataset.taskId).sort();
  try {
    assert.equal(headers().some((label) => label.includes('İlerleme')), false);
    click(view.host.querySelector('.column-menu summary'));
    const option = [...document.querySelectorAll('label')].find((label) => label.textContent.trim() === 'İlerleme');
    assert.ok(option, 'Sütun menüsü İlerleme seçeneğini taşımalıdır');
    click(option.querySelector('input'));
    assert.equal(hidden, '');
    view.render({ value: hidden });
    assert.equal(headers().some((label) => label.includes('İlerleme')), true);

    const chip = () => [...view.host.querySelectorAll('.quick-filters button')].find((node) => node.textContent.includes('Geciken'));
    assert.equal(chip().getAttribute('aria-pressed'), 'false');
    click(chip());
    assert.equal(chip().getAttribute('aria-pressed'), 'true');
    assert.deepEqual(bodyRows(), ['1']);
    click(chip());
    assert.deepEqual(bodyRows(), ['1', '2']);
  } finally { view.unmount(); }
});

test('sıralanan sütun gizliyken sıra araç çubuğunda yazar ve yönü oradan değişir', (t) => {
  const Screen = (props) => createElement(TaskOrganizationFilterProvider, null, createElement(TasksView, props));
  const props = { tweaks: {}, hiddenColumns: '', onHiddenColumnsChange() {} };
  const view = mountDom(Screen, props, filterState());
  t.after(() => view.unmount());
  const order = () => [...view.host.querySelectorAll('.tasks-quick-row button')].find((node) => node.textContent.includes('Sıralama:'));
  assert.equal(order(), undefined, 'görünen sütunun yönü başlıkta okunur');
  view.render({ ...props, hiddenColumns: 'plannedStart' });
  assert.match(order().getAttribute('aria-label'), /Başlangıç, artan/);
  click(order());
  assert.match(order().getAttribute('aria-label'), /Başlangıç, azalan/);
});

test('açık işlerim kapsamından gecikene geçiş gecikeni dışlamaz', () => {
  const filters = { ...EMPTY_TASK_FILTERS, status: ['todo', 'in_progress', 'overdue'] };
  assert.equal(isQuickFilterActive(quick('overdue'), filters), false);
  assert.deepEqual(toggleQuickFilter(quick('overdue'), filters).status, ['overdue']);
});

test('açık işlerde son durum çipi kapanınca bitenler listeye dönmez', () => {
  const open = { ...EMPTY_TASK_FILTERS, status: ['todo', 'in_progress', 'overdue'] };
  const narrowed = toggleQuickFilter(quick('overdue'), open, true);
  assert.deepEqual(matching(toggleQuickFilter(quick('overdue'), narrowed, true)), ['a', 'b', 'c']);
  assert.deepEqual(matching(toggleQuickFilter(quick('overdue'), narrowed)), ['a', 'b', 'c', 'd']);
});

test('sonraki otuz gün bugünle başlar, otuz birinci gün dışarıda kalır', async () => {
  const { dateMatchesFilter } = await import('../src/components/dateMatchesFilter.js');
  const matches = (date) => dateMatchesFilter(date, { mode: 'preset', preset: 'next30' }, new Date(2026, 11, 1));
  assert.ok(matches('2026-12-01') && matches('2026-12-30'));
  assert.equal(matches('2026-12-31'), false);
});

test('açık işlerimden gelince açık durumlar korunur, açıkça temizlenince geri gelmez', () => {
  const rows = tasks.map((task) => ({ ...task, task: task.id, projectId: 'p1', proje: 'Proje', sorumlu: [] }));
  const Screen = () => createElement(TaskOrganizationFilterProvider, null, createElement(TasksView, { openOnly: true }));
  const view = mountDom(Screen, {}, filterState(rows));
  const done = () => view.host.querySelector('tr[data-task-id="d"]');
  const toggle = () => click([...view.host.querySelectorAll('.quick-filters button')].find((node) => node.textContent.includes('Geciken')));
  try {
    assert.equal(done(), null);
    toggle(); toggle();
    assert.equal(done(), null);
    click([...view.host.querySelectorAll('button')].find((node) => node.textContent.includes('Filtreleri temizle')));
    assert.ok(done());
    toggle(); toggle();
    assert.ok(done());
  } finally { view.unmount(); }
});
