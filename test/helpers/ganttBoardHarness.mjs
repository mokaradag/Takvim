import assert from 'node:assert/strict';
import React from 'react';
import { button, click, columnFilter } from './clientDomHarness.mjs';
import { GANTT_COLUMNS } from '../../src/features/gantt/ganttTable.js';

const { GanttBoard } = await import('../../src/features/gantt/GanttBoard.jsx');
const { PeopleDirectoryProvider } = await import('../../src/components/PeopleDirectoryContext.jsx');

/** Bütün sütunları açık bir düzenin saklanan tercihi. */
export const allGanttColumns = (view) => `${view}=300:${GANTT_COLUMNS.map((column) => column.key).join(',')}`;

/** Gantt'ı tercihleri yazılabilir biçimde kurar; `view` ve `table` açılış tercihleridir. */
export function ganttScreen({ view: firstView = 'cetvel', table: firstTable = allGanttColumns(firstView), people = [], compact = false } = {}) {
  return function GanttScreen() {
    const [view, setView] = React.useState(firstView);
    const [table, setTable] = React.useState(firstTable);
    return React.createElement(PeopleDirectoryProvider, { people }, React.createElement(GanttBoard, {
      view, compact, onViewChange: setView, tablePreference: table, onTablePreference: setTable
    }));
  };
}

const rowsOf = (scope) => [...scope.querySelectorAll('.gantt-body .gantt-row')];
export const taskRows = (scope = document) => rowsOf(scope).filter((row) => !row.classList.contains('is-branch'));
export const branchRows = (scope = document) => rowsOf(scope).filter((row) => row.classList.contains('is-branch'));
export const rowName = (row) => row.querySelector('.gantt-name > span:last-child').textContent;
export const taskNames = (scope) => taskRows(scope).map(rowName);
export const taskRow = (name) => {
  const row = taskRows().find((item) => rowName(item) === name);
  assert.ok(row, `${name} satırı bulunmalıdır`);
  return row;
};

export function openGanttColumn(label, mode) {
  click(columnFilter(label, document.querySelector('.gantt-head')));
  if (mode) click(button(mode, document.querySelector('.col-filter-pop')));
}
export const columnFiltered = (label) => columnFilter(label, document.querySelector('.gantt-head')).classList.contains('has-filter');

/** Görünüm panelindeki bir seçimi yapıp paneli kapatır. */
export function chooseInViewMenu(label) {
  click(button('Görünüm', document.querySelector('.gantt-toolbar')));
  click(button(label, document.querySelector('.gantt-menu')));
  click(button('Görünüm', document.querySelector('.gantt-toolbar')));
  assert.equal(document.querySelector('.gantt-menu'), null, 'Görünüm paneli kapanmalıdır');
}
