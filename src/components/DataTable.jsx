'use client';
import { ColumnHeadRow, useColumnOrder } from './ColumnOrder.jsx';
import { EmptyRow, useTableColumns } from './useTableColumns.jsx';

/**
 * Bütün satırları elde olan küçük tablo: her sütunda sıralama ve süzgeç.
 *
 * Sütun tanımı `tableColumns.js` ile aynıdır; `render(row)` hücrenin içeriğini,
 * `className` hücrenin biçimini verir. Sunucuda sayfalanan tablolar bunu
 * kullanmaz: yalnızca o sayfayı süzmek eksik sonucu tam gösterirdi.
 * `tableId` verilen tablonun sütun sırası kişiye göre saklanır.
 */
export function DataTable({ tableId, rows, columns: definitions, rowKey, rowClass, initialSort, referenceDay, children, ...table }) {
  const order = useColumnOrder(tableId, definitions);
  const { columns } = order;
  const view = useTableColumns(rows, definitions, { initialSort, referenceDay });
  return (
    <table {...table}>
      {children}
      <thead><ColumnHeadRow order={order}>{columns.map((column) => view.heading(column.key))}</ColumnHeadRow></thead>
      <tbody>
        {view.rows.map((row, index) => (
          <tr key={rowKey ? rowKey(row) : index} className={rowClass?.(row)}>
            {columns.map((column) => (
              <td key={column.key} data-column={column.key} data-align={column.align} className={column.className}>{column.render ? column.render(row) : column.value(row)}</td>
            ))}
          </tr>
        ))}
        {!view.rows.length && <EmptyRow table={view} columns={columns.length} />}
      </tbody>
    </table>
  );
}
