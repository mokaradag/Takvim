import { ColumnHead } from '../../../components/useTableColumns.jsx';
import { ACTIVITY_KINDS, activityStamp } from './activityModel.js';
import { ActivityTaskName } from './ActivityTaskName.jsx';

const NO_PART = [{ label: '—', before: null, after: null }];
// Sabit künye sütunları; görev, önceki ve sonraki değer kalan genişliği paylaşır.
const WIDTHS = [156, 142, 118, undefined, 126, 138, undefined, undefined];
const Empty = () => <span className="activity-empty">—</span>;

/** Defter: değişen her alan ayrı satırdadır; aynı işlemin satırları ortak künyeyi paylaşır. */
export function ActivityLedger({ items, columns, onOpenHistory }) {
  return (
    <table className="table activity-ledger enterprise-table">
      <caption className="sr-only">Görev hareketleri, Türkiye saati</caption>
      <colgroup>{WIDTHS.map((width, index) => <col key={index} width={width} />)}</colgroup>
      <thead>
        <tr>
          {columns.map((column) => <ColumnHead key={column.key} column={column} />)}
          <th scope="col">Alan</th><th scope="col">Önce</th><th scope="col">Sonra</th>
        </tr>
      </thead>
      {items.map((item) => {
        const { Icon, label } = ACTIVITY_KINDS[item.kind] || ACTIVITY_KINDS.updated;
        if (!Array.isArray(item.parts)) {
          const legacy = Array.isArray(item.changes) && item.changes.length ? item.changes : ['—'];
          return (
            <tbody key={item.id}>
              {legacy.map((line, index) => (
                <tr key={index}>
                  {index === 0 && <>
                    <td rowSpan={legacy.length}><time dateTime={item.occurredAt}>{activityStamp(item.occurredAt)}</time></td>
                    <td rowSpan={legacy.length}>{item.actorName}</td>
                    <td rowSpan={legacy.length} title={item.projectName}>{item.projectCode || item.projectName}</td>
                    <td rowSpan={legacy.length}>
                      <ActivityTaskName item={item} onOpen={onOpenHistory} />
                      {item.detailsLimited && <p className="activity-note">Ayrıntıların bir bölümü gösteriliyor.</p>}
                    </td>
                    <td rowSpan={legacy.length}><span className={`activity-kind is-${item.kind}`}><Icon size={13} aria-hidden="true" /> {label}</span></td>
                  </>}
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
                {index === 0 && <>
                  <td rowSpan={parts.length}><time dateTime={item.occurredAt}>{activityStamp(item.occurredAt)}</time></td>
                  <td rowSpan={parts.length}>{item.actorName}</td>
                  <td rowSpan={parts.length} title={item.projectName}>{item.projectCode || item.projectName}</td>
                  <td rowSpan={parts.length}>
                    <ActivityTaskName item={item} onOpen={onOpenHistory} />
                    {item.detailsLimited && <p className="activity-note">Ayrıntıların bir bölümü gösteriliyor.</p>}
                  </td>
                  <td rowSpan={parts.length}><span className={`activity-kind is-${item.kind}`}><Icon size={13} aria-hidden="true" /> {label}</span></td>
                </>}
                <td>{part.label}</td>
                <td>{part.before === null ? <Empty /> : <del>{part.before}</del>}</td>
                <td>
                  {part.after === null ? <Empty /> : <ins>{part.after}</ins>}
                  {part.truncated && <p className="activity-note">500 karakterlik önizleme.</p>}
                </td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}
