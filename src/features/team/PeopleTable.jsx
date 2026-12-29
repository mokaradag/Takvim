'use client';
import { ColumnHeadRow, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { EmptyRow } from '../../components/useTableColumns.jsx';
import { organizationValue } from '../../domain/organization/organizationHierarchy.js';
import { TaskMark, relativeDue, useHome } from '../dashboard/widgets/parts.jsx';
import { LateCount, PersonButton } from './LoadMap.jsx';

function LoadBars({ row, frame }) {
  return (
    <span className="team-bars">
      {row.weeks.map((week, index) => (
        <TaskMark
          key={+frame.weeks[index].start}
          title={`${row.person.name}, ${frame.weeks[index].title}`}
          items={week.items}
          find={(team) => team.row(row.person.id)?.weeks[team.frame.weeks.findIndex((entry) => +entry.start === +frame.weeks[index].start)]?.items || []}
          label={`${row.person.name}, ${frame.weeks[index].title}: aynı gün en çok ${week.peak} iş`}
          tabIndex={week.items.length ? 0 : -1}
          buttonStyle={{ '--share': Math.min(5, week.peak) / 5 }}
        />
      ))}
      <span className="sr-only">En dolu haftada aynı gün {row.peak} iş</span>
    </span>
  );
}

function UpcomingTasks({ row }) {
  const { openTask, today } = useHome();
  if (!row.open.length) return <span className="is-quiet">Açık görev yok</span>;
  return (
    <span className="team-upcoming">
      {row.open.slice(0, 2).map((task) => {
        const due = relativeDue(task, today);
        return <button type="button" key={task.id} title={task.task} onClick={() => openTask(task)}><em className={row.late.includes(task) ? 'is-late' : undefined}>{due}</em><span>{task.task}</span></button>;
      })}
      {row.open.length > 2 && (
        <TaskMark title={`${row.person.name}: açık işler`} items={row.open} find={(team) => team.row(row.person.id)?.open} label={`${row.person.name}: ${row.open.length - 2} görev daha`}>
          +{row.open.length - 2} görev daha
        </TaskMark>
      )}
    </span>
  );
}

const CELLS = {
  role: (row) => row.person.role || '—',
  directorate: (row) => organizationValue(row.person, 'directorate') || <span className="is-quiet">Tanımsız</span>,
  department: (row) => organizationValue(row.person, 'department') || '—',
  unit: (row) => organizationValue(row.person, 'unit') || row.person.team || '—',
  open: (row) => <b>{row.open.length}</b>,
  active: (row) => row.active.length,
  late: (row) => <LateCount row={row} />,
  total: (row) => row.total,
  upcoming: (row) => <UpcomingTasks row={row} />
};

/** Zengin tablo: kişinin kurumsal yeri, sayıları, sekiz haftalık yükü ve yakın görevleri. */
export function PeopleTable({ table, columns: definitions, frame, limit, openId, onOpen }) {
  const rows = table.rows.slice(0, limit);
  const order = useColumnOrder('ekip', definitions);
  const { columns } = order;
  return (
    <table className="widget-table team-table" data-pin-first={columns[0]?.key === 'name' || undefined}>
      <caption className="sr-only">Personel ve iş yükü</caption>
      <thead><ColumnHeadRow order={order}>{columns.map((column) => table.heading(column.key))}</ColumnHeadRow></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.person.id}>
            {columns.map((column) => (
              <td key={column.key} data-column={column.key} data-align={column.align}>
                {column.key === 'name'
                  ? <PersonButton row={row} note={row.person.employeeNo || row.person.id} open={openId === row.person.id} onOpen={onOpen} />
                  : column.key === 'peak' ? <LoadBars row={row} frame={frame} /> : CELLS[column.key](row)}
              </td>
            ))}
          </tr>
        ))}
        {!rows.length && <EmptyRow table={table} columns={columns.length}>Eşleşen personel bulunamadı.</EmptyRow>}
      </tbody>
    </table>
  );
}
