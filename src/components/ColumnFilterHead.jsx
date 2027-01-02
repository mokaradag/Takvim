import { ColumnMoveButtons } from './ColumnOrder.jsx';
import { Icons } from './icons.jsx';

const DIRECTIONS = [
  { dir: 'asc', label: 'Artan', Icon: Icons.ChevronUp, hint: { date: 'Eskiden yeniye', number: 'Küçükten büyüğe', text: 'A’dan Z’ye' } },
  { dir: 'desc', label: 'Azalan', Icon: Icons.ChevronDown, hint: { date: 'Yeniden eskiye', number: 'Büyükten küçüğe', text: 'Z’den A’ya' } }
];

/** Süzgeç kutusunun başı: sütunun adı, sıralama yönü ve sütunun yeri. */
export function ColumnFilterHead({ label, type, sort, onSort, columnId }) {
  return (
    <>
      <div className="col-filter-head">
        <strong>{label}</strong>
        {!onSort && <ColumnMoveButtons id={columnId} />}
      </div>
      {onSort && (
        <div className="col-filter-sort" data-tour="suzgec.sirala">
          {DIRECTIONS.map(({ dir, label: name, Icon, hint }) => (
            <button key={dir} type="button" className={sort === dir ? 'active' : ''} aria-pressed={sort === dir} title={hint[type] ?? hint.text} onClick={() => onSort(dir)}>
              <Icon size={12} aria-hidden="true" /> {name}
            </button>
          ))}
          <ColumnMoveButtons id={columnId} />
        </div>
      )}
    </>
  );
}
