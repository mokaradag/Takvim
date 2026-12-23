import { dateMatchesFilter } from './dateMatchesFilter.js';
import { numericMatchesFilter } from './numericMatchesFilter.js';

/**
 * Sütun tanımına göre süzme ve sıralama.
 *
 * Sütun: `{ key, label, type, value, options?, order?, sortValue?, firstSort?, align?, unit?, presets? }`.
 * `type`: text | multi | number | date. `value(row)` süzülen değerdir; çoklu
 * sütunda dizi de olabilir. `options` değerin görünen adı ve simgesidir,
 * `order` seçeneklerin sabit sırası (ör. durum sırası).
 * `control: { type?, value, onChange, options? }` süzgeci dışarıda tutulan sütundur (varsayılan: tek seçim);
 * satırlar tabloya zaten süzülmüş gelir.
 */
const list = (value) => (Array.isArray(value) ? value : [value ?? '']);
const lower = (value) => String(value ?? '').toLocaleLowerCase('tr-TR');

export function matchesColumn(row, column, filter, referenceDay) {
  if (filter == null || filter === '' || (Array.isArray(filter) && !filter.length)) return true;
  const value = column.value(row);
  if (column.type === 'text') return lower(value).includes(lower(filter));
  if (column.type === 'multi') return list(value).some((item) => filter.includes(item));
  if (column.type === 'number') return numericMatchesFilter(value, filter);
  if (column.type === 'date') return dateMatchesFilter(value, filter, referenceDay);
  return true;
}

export function matchesColumns(row, columns, filters, ignoredKey, referenceDay) {
  return columns.every((column) => column.key === ignoredKey || matchesColumn(row, column, filters[column.key], referenceDay));
}

/** Seçenekler öteki süzgeçlerden geçen satırlardan sayılır; seçili değer hiç kaybolmaz. */
export function columnOptions(rows, columns, filters, key, referenceDay) {
  const column = columns.find((item) => item.key === key);
  const counts = new Map((column.order || []).map((value) => [value, 0]));
  for (const row of rows) {
    if (!matchesColumns(row, columns, filters, key, referenceDay)) continue;
    for (const value of new Set(list(column.value(row)))) counts.set(value, (counts.get(value) || 0) + 1);
  }
  for (const value of filters[key] || []) if (!counts.has(value)) counts.set(value, 0);
  return [...counts].map(([value, count]) => ({ value, count, label: String(value || '—'), ...column.options?.(value) }));
}

const isBlank = (value) => value == null || value === '';

/** Kararlı sıralama; değeri olmayan satır iki yönde de en alttadır. */
export function sortByColumn(rows, columns, sort) {
  const column = sort && columns.find((item) => item.key === sort.key);
  if (!column) return rows;
  const read = column.sortValue || ((row) => {
    const value = list(column.value(row))[0];
    if (column.order) return column.order.indexOf(value);
    return column.options?.(value)?.label ?? value;
  });
  const direction = sort.dir === 'desc' ? -1 : 1;
  return [...rows].sort((left, right) => {
    const a = read(left);
    const b = read(right);
    if (isBlank(a) || isBlank(b)) return Number(isBlank(a)) - Number(isBlank(b));
    return (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'tr', { numeric: true })) * direction;
  });
}
