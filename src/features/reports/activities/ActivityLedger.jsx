import { ColumnHeadRow, useColumnOrder } from '../../../components/ColumnOrder.jsx';
import { ColumnHead } from '../../../components/useTableColumns.jsx';
import { ACTIVITY_KINDS, activityStamp } from './activityModel.js';
import { ActivityTaskName } from './ActivityTaskName.jsx';

const NO_PART = [{ label: '—', before: null, after: null }];
// Sabit künye sütunları; görev, önceki ve sonraki değer kalan genişliği paylaşır.
const WIDTHS = { period: 156, person: 142, projectId: 118, kind: 126 };
const PART_WIDTHS = [138, undefined, undefined];
const Empty = () => <span className="activity-empty">—</span>;

/** İşlemin künyesi: o işlemin bütün satırlarının paylaştığı hücreler. */
const CELLS = {
  period: ({ item }) => <time dateTime={item.occurredAt}>{activityStamp(item.occurredAt)}</time>,
  person: ({ item }) => item.actorName,
  projectId: ({ item }) => <span title={item.projectName}>{item.projectCode || item.projectName}</span>,
  taskText: ({ item, onOpenHistory }) => (
    <>
      <ActivityTaskName item={item} onOpen={onOpenHistory} />
      {item.detailsLimited && <p className="activity-note">Ayrıntıların bir bölümü gösteriliyor.</p>}
    </>
  ),
  kind: ({ item }) => {
    const { Icon, label } = ACTIVITY_KINDS[item.kind] || ACTIVITY_KINDS.updated;
    return <span className={`activity-kind is-${item.kind}`}><Icon size={13} aria-hidden="true" /> {label}</span>;
  }
};

/** Defter: değişen her alan ayrı satırdadır; aynı işlemin satırları ortak künyeyi paylaşır. */
export function ActivityLedger({ items, columns: definitions, onOpenHistory }) {
  const order = useColumnOrder('hareketler', definitions);
  const { columns } = order;
  const identity = (item, rows) => columns.map(({ key }) => {
    const Cell = CELLS[key];
    return <td key={key} rowSpan={rows}><Cell item={item} onOpenHistory={onOpenHistory} /></td>;
  });
  return (
    <table className="table activity-ledger enterprise-table">
      <caption className="sr-only">Görev hareketleri, Türkiye saati</caption>
      <colgroup>{[...columns.map(({ key }) => WIDTHS[key]), ...PART_WIDTHS].map((width, index) => <col key={index} width={width} />)}</colgroup>
      <thead>
        <ColumnHeadRow order={order}>
          {columns.map((column) => <ColumnHead key={column.key} column={column} />)}
          <th scope="col">Alan</th><th scope="col">Önce</th><th scope="col">Sonra</th>
        </ColumnHeadRow>
      </thead>
      {items.map((item) => {
        if (!Array.isArray(item.parts)) {
          const legacy = Array.isArray(item.changes) && item.changes.length ? item.changes : ['—'];
          return (
            <tbody key={item.id}>
              {legacy.map((line, index) => (
                <tr key={index}>
                  {index === 0 && identity(item, legacy.length)}
                  <td colSpan={3}>{line}</td>
                </tr>
              ))}
            </tbody>
          );
        }
        const parts = item.parts.length ? item.parts : NO_PART;
        return (
          <tbody key={item.id}>
            {parts.map((part, index) => (
              <tr key={index}>
                {index === 0 && identity(item, parts.length)}
                <td>{part.label}{part.truncated && <p className="activity-note">Bu alanın en az bir değeri kısaltıldı.</p>}</td>
                <td>{part.before === null ? <Empty /> : <del>{part.before}</del>}</td>
                <td>
                  {part.after === null ? <Empty /> : <ins>{part.after}</ins>}
                </td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}
