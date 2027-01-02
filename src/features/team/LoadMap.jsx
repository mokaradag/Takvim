'use client';
import { Avatar } from '../../components/ui';
import { EmptyRow } from '../../components/useTableColumns.jsx';
import { fmtAxisDate } from '../../scheduling/dates/index.js';
import { TaskMark } from '../dashboard/widgets/parts.jsx';
import { groupByUnit, unitWeeks } from './teamLoad.js';

export const loadLevel = (count) => Math.min(5, count);

/** Kişinin adı: ayrıntısını açar ya da kapatır. */
export function PersonButton({ row, note, open, onOpen }) {
  const { person } = row;
  return (
    <button type="button" className="table-name team-person-button" data-tour="ekip.kisi" aria-expanded={open} onClick={(event) => onOpen(person.id, event.currentTarget)}>
      <Avatar name={person.name} person={person} size="md" />
      <span><b>{person.name}</b><small>{note}</small></span>
    </button>
  );
}

/** Geciken sayısı; sıfırdan büyükse listesini açar. */
export function LateCount({ row }) {
  if (!row.late.length) return <span className="is-quiet">0</span>;
  return (
    <TaskMark className="is-count" title={`${row.person.name}: geciken`} items={row.late} find={(team) => team.projectLate ? team.projectLate(row.person.id) : team.row(row.person.id)?.late} label={`${row.person.name}: ${row.late.length} geciken görev`}>
      {row.late.length}
    </TaskMark>
  );
}

const weekItems = (load) => (load.clash ? [...new Set([...load.items, ...load.clashes.flatMap((clash) => clash.items)])] : load.items);

/** Haftanın yükü. `share`: yükün gösterilen projeye düşen payı; verilmezse yazılmaz. */
export function LoadCell({ row, week, share = null }) {
  const load = row.weeks[week.index];
  const items = weekItems(load);
  if (!items.length) return <td className="team-load"><span className="team-load-empty"><span className="sr-only">0</span></span></td>;
  const clash = load.clashes.map(({ date, items }) => `${fmtAxisDate(date)} günü ${items.length} teslim birden var.`).join(' ');
  return (
    <td className="team-load" data-tour="ekip.hucre" data-load={loadLevel(load.peak)}>
      <TaskMark
        title={`${row.person.name}, ${week.title}`}
        items={items}
        find={(team) => { const next = team.row(row.person.id); const index = team.frame.weeks.findIndex((item) => +item.start === +week.start); return next && index >= 0 ? weekItems(next.weeks[index]) : []; }}
        label={`${row.person.name}, ${week.title}: aynı gün en çok ${load.peak} iş. ${share == null ? '' : `Bu projede ${share}. `}${clash || ''}`}
        summary={<p>Aynı gün en çok {load.peak} iş{share == null ? '' : `, bu projede ${share}`}. {clash}</p>}
      >
        {load.peak}
        {share > 0 && <span className="team-share" style={{ width: `${(share / load.peak) * 100}%` }} aria-hidden="true" />}
        {clash && <i aria-hidden="true" />}
      </TaskMark>
    </td>
  );
}

/** Yük renklerinin anahtarı. */
export const LoadScale = () => (
  <span className="team-scale" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((level) => <i key={level} data-load={level}>{level === 5 ? '5+' : level}</i>)}</span>
);

/**
 * Yük haritası: satır kişi, sütun hafta. Hücredeki sayı o haftanın en dolu
 * gününde taşınan açık iştir; renk aynı sayıyı koyulukla anlatır.
 */
export function LoadMap({ table, frame, limit, ownUnit, openId, onOpen }) {
  let left = limit;
  const groups = groupByUnit(table.rows, ownUnit).flatMap((group) => {
    const rows = group.rows.slice(0, left);
    left -= rows.length;
    return rows.length ? [{ ...group, weeks: unitWeeks(group.rows), rows }] : [];
  });
  return (
    <>
      <table className="widget-table team-map" data-tour="ekip.harita">
        <caption className="sr-only">Kişilerin önümüzdeki sekiz haftadaki yükü</caption>
        <thead><tr>{['name', 'open', 'late', ...frame.weeks.map((week) => `week${week.index}`)].map(table.heading)}</tr></thead>
        {groups.map((group) => (
          <tbody key={group.id}>
            <tr className="team-unit">
              <th colSpan={3} scope="rowgroup">{group.name}{group.parent && <small>{group.parent}</small>}</th>
              {group.weeks.map((items, index) => <td key={frame.weeks[index].label} title={`${group.name}, ${frame.weeks[index].title}: ${items.length} iş sürüyor`}>{items.length || ''}</td>)}
            </tr>
            {group.rows.map((row) => (
              <tr key={row.person.id} aria-current={openId === row.person.id || undefined}>
                <td><PersonButton row={row} note={row.person.role || row.person.employeeNo || row.person.id} open={openId === row.person.id} onOpen={onOpen} /></td>
                <td data-align="number"><b>{row.open.length}</b></td>
                <td data-align="number"><LateCount row={row} /></td>
                {frame.weeks.map((week) => <LoadCell key={+week.start} row={row} week={week} />)}
              </tr>
            ))}
          </tbody>
        ))}
        {!groups.length && <tbody><EmptyRow table={table} columns={3 + frame.weeks.length}>Eşleşen personel bulunamadı.</EmptyRow></tbody>}
      </table>
      <div className="team-legend" data-tour="ekip.olcek">
        <span>Aynı gün taşınan en çok iş</span>
        <LoadScale />
        <span className="team-clash-key"><i aria-hidden="true" />Aynı güne birden çok teslim</span>
        <span>Birim satırı: o hafta süren iş</span>
      </div>
    </>
  );
}
