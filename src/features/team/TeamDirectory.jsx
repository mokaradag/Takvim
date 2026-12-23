'use client';
import { useMemo } from 'react';
import { EmptyRow, useTableColumns } from '../../components/useTableColumns.jsx';
import { UNASSIGNED_DIRECTORATE, directorateKey, organizationValue, unitKey } from '../../domain/organization/organizationHierarchy.js';
import { TaskMark } from '../dashboard/widgets/parts.jsx';

const count = (key, label, value, title) => ({ key, label, title, type: 'number', align: 'number', firstSort: 'desc', value });
const COLUMNS = [
  { key: 'name', label: 'Direktörlük', type: 'text', value: (row) => row.name },
  count('departments', 'Müdürlük', (row) => row.departments),
  count('units', 'Birim', (row) => row.units),
  count('people', 'Personel', (row) => row.people),
  count('open', 'Açık', (row) => row.open.length, 'Açık iş'),
  count('active', 'Devam', (row) => row.active.length, 'Devam eden iş'),
  count('late', 'Geciken', (row) => row.late.length, 'Geciken iş')
];

/** Birden çok kişinin üzerindeki iş direktörlükte bir kez sayılır. */
const distinctTasks = (members, field) => [...new Set(members.flatMap((member) => member[field]))];

/** Kapsam seçilmediğinde direktörlükler; direktörlüğü tanımsız kişiler de kendi satırıyla görünür. */
export function directorateSummaries(rows, options) {
  const groups = new Map(options.map((option) => [option.value, []]));
  for (const row of rows) groups.get(directorateKey(row.person) || UNASSIGNED_DIRECTORATE)?.push(row);
  const distinct = (members, level) => new Set(members.map(({ person }) => level === 'unit' ? unitKey(person) || organizationValue(person, level) : organizationValue(person, level)).filter(Boolean)).size;
  return options.map((option) => {
    const members = groups.get(option.value);
    return {
      key: option.value,
      name: option.label,
      people: members.length,
      departments: distinct(members, 'department'),
      units: distinct(members, 'unit'),
      open: distinctTasks(members, 'open'),
      active: distinctTasks(members, 'active'),
      late: distinctTasks(members, 'late')
    };
  });
}

export function useDirectoryTable(rows, options) {
  const summaries = useMemo(() => directorateSummaries(rows, options), [rows, options]);
  return useTableColumns(summaries, COLUMNS);
}

export function TeamDirectory({ table, onSelect }) {
  return (
    <table className="widget-table team-directory">
      <caption className="sr-only">Direktörlükler</caption>
      <thead><tr>{COLUMNS.map((column) => table.heading(column.key))}</tr></thead>
      <tbody>
        {table.rows.map((summary) => (
          <tr key={summary.key}>
            <td>
              <button type="button" className="table-name" onClick={() => onSelect(summary.key)}>
                <span><b>{summary.name}</b>{summary.key === UNASSIGNED_DIRECTORATE && <small>Yalnızca yönetici bilgisi tanımlı personel</small>}</span>
              </button>
            </td>
            <td data-align="number">{summary.departments}</td>
            <td data-align="number">{summary.units}</td>
            <td data-align="number">{summary.people}</td>
            {['open', 'active', 'late'].map((field) => (
              <td key={field} data-align="number">
                {summary[field].length
                  ? <TaskMark className={field === 'late' ? 'is-count' : 'is-plain'} title={`${summary.name}: ${COLUMNS.find((column) => column.key === field).title.toLocaleLowerCase('tr-TR')}`} items={summary[field]} find={(team) => distinctTasks(team.rows.filter(({ person }) => directorateKey(person) === summary.key), field)} label={`${summary.name}: ${summary[field].length} ${COLUMNS.find((column) => column.key === field).title.toLocaleLowerCase('tr-TR')}`}>{summary[field].length}</TaskMark>
                  : <span className="is-quiet">0</span>}
              </td>
            ))}
          </tr>
        ))}
        {!table.rows.length && <EmptyRow table={table} columns={COLUMNS.length}>Kurumsal organizasyon bilgisi bulunamadı.</EmptyRow>}
      </tbody>
    </table>
  );
}
