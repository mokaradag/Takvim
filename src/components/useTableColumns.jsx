'use client';
import { useMemo, useState } from 'react';
import { today } from '../scheduling/dates/index.js';
import { ariaSort, ColumnHeading } from './ColumnHeading.jsx';
import { DateFilterableTH } from './DateFilterableTH.jsx';
import { FilterableTH } from './ui-extras.jsx';
import { columnOptions, matchesColumns, sortByColumn } from './tableColumns.js';
import { ColumnMoveButtons } from './ColumnOrder.jsx';
import { Icons } from './icons.jsx';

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
    return (
      <ColumnHead
        key={key}
        column={column}
        sort={sort?.key === key ? sort.dir : null}
        onSort={(dir) => setSort({ key, dir })}
        filter={filters[key]}
        onFilter={(value) => setFilters((current) => ({ ...current, [key]: value }))}
        options={column.type === 'multi' ? columnOptions(rows, columns, filters, key, referenceDay) : undefined}
      />
    );
  };
  return { rows: visible, heading, active, filters, setFilter: (key, value) => setFilters((current) => ({ ...current, [key]: value })), clear: () => setFilters({}) };
}

/**
 * Sütun tanımından başlık hücresi. `column.control` süzgeci tablonun dışında tutar
 * (araç çubuğundaki kurumsal düzey, sunucuda süzülen talepler) ve aynı durumu paylaşır.
 */
export function ColumnHead({ column, sort = null, onSort, filter, onFilter, options }) {
  const { control } = column;
  const type = control ? control.type || 'single' : column.type;
  const shared = {
    columnId: column.key,
    label: column.label,
    title: column.title,
    align: column.align,
    sortKey: sort,
    firstSort: column.firstSort,
    onSort,
    filter: control ? control.value : filter,
    onFilter: control ? control.onChange : onFilter
  };
  if (!type) return <th scope="col" data-column={column.key} data-align={column.align} aria-sort={ariaSort(sort)}><ColumnHeading label={column.label} title={column.title} sort={sort} onSort={onSort} /><ColumnMoveButtons id={column.key} /></th>;
  if (type === 'date') return <DateFilterableTH {...shared} presets={column.presets ?? control?.presets} />;
  return (
    <FilterableTH
      {...shared}
      filterType={type}
      filterOptions={control ? control.options : options}
      preserveOptionOrder={Boolean(column.order)}
      numericUnit={column.unit}
    />
  );
}

const isFiltered = (value) => (Array.isArray(value) || typeof value === 'string' ? value.length > 0 : Boolean(value));

/** Süzgeçler hiçbir satır bırakmadığında çıkış yolunu da gösteren boş satır. */
export function EmptyRow({ table, columns, children = 'Kayıt yok.' }) {
  return (
    <tr className="table-empty">
      <td colSpan={columns}>
        {table.active ? <>Süzgeçlerle eşleşen satır yok. <button type="button" className="btn ghost sm" onClick={(event) => {
          const owner = event.currentTarget.closest('table');
          const heading = owner?.querySelector('thead button:not(:disabled)');
          if (heading) heading.focus();
          else if (owner) { owner.tabIndex = -1; owner.focus(); }
          table.clear();
        }}><Icons.Close size={13} aria-hidden="true" /> Süzgeçleri temizle</button></> : children}
      </td>
    </tr>
  );
}
