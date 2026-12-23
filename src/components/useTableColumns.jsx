'use client';
import { useMemo, useState } from 'react';
import { today } from '../scheduling/dates/index.js';
import { ariaSort, ColumnHeading } from './ColumnHeading.jsx';
import { DateFilterableTH } from './DateFilterableTH.jsx';
import { FilterableTH } from './ui-extras.jsx';
import { columnOptions, matchesColumns, sortByColumn } from './tableColumns.js';

/**
 * Küçük tabloların ortak sıralama ve sütun süzgeci. Sütun tanımı için bkz. `tableColumns.js`.
 * Görev tabloları bunun yerine `taskTableFacets.js` kurallarını kullanır.
 */
export function useTableColumns(rows, columns, { initialSort = null, referenceDay = today() } = {}) {
  const [sort, setSort] = useState(initialSort);
  const [filters, setFilters] = useState({});
  const visible = useMemo(
    () => sortByColumn(rows.filter((row) => matchesColumns(row, columns, filters, null, referenceDay)), columns, sort),
    [rows, columns, filters, sort, referenceDay]
  );
  const active = columns.filter((column) => isFiltered(filters[column.key])).length;
  const heading = (key) => {
    const column = columns.find((item) => item.key === key);
    const shared = {
      label: column.label,
      title: column.title,
      align: column.align,
      sortKey: sort?.key === key ? sort.dir : null,
      firstSort: column.firstSort,
      onSort: (dir) => setSort({ key, dir }),
      filter: filters[key],
      onFilter: (value) => setFilters((current) => ({ ...current, [key]: value }))
    };
    // Süzgeci tablonun dışında tutulan sütun (ör. araç çubuğundaki kurumsal düzey) aynı durumu paylaşır.
    if (column.control) return <FilterableTH key={key} {...shared} filterType="single" filter={column.control.value} onFilter={column.control.onChange} filterOptions={column.control.options} />;
    if (!column.type) return <th key={key} scope="col" data-align={column.align} aria-sort={ariaSort(shared.sortKey)}><ColumnHeading label={column.label} title={column.title} sort={shared.sortKey} onSort={shared.onSort} /></th>;
    if (column.type === 'date') return <DateFilterableTH key={key} {...shared} />;
    return (
      <FilterableTH
        key={key}
        {...shared}
        filterType={column.type}
        filterOptions={column.type === 'multi' ? columnOptions(rows, columns, filters, key, referenceDay) : undefined}
        preserveOptionOrder={Boolean(column.order)}
        numericUnit={column.unit}
      />
    );
  };
  return { rows: visible, heading, active, filters, setFilter: (key, value) => setFilters((current) => ({ ...current, [key]: value })), clear: () => setFilters({}) };
}

const isFiltered = (value) => (Array.isArray(value) || typeof value === 'string' ? value.length > 0 : Boolean(value));

/** Süzgeçler hiçbir satır bırakmadığında çıkış yolunu da gösteren boş satır. */
export function EmptyRow({ table, columns, children = 'Kayıt yok.' }) {
  return (
    <tr className="table-empty">
      <td colSpan={columns}>
        {table.active ? <>Süzgeçlerle eşleşen satır yok. <button type="button" className="btn ghost sm" onClick={table.clear}>Süzgeçleri temizle</button></> : children}
      </td>
    </tr>
  );
}
