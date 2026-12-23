'use client';
import { Icons } from './icons.jsx';

/**
 * Tablo sütununun başlığı: ada basmak sıralar, huni süzgeci açar.
 * Bütün tablolar bu başlığı kullanır; `onSort` yoksa ad düz metindir.
 */
export function ColumnHeading({ label, title, sort, firstSort = 'asc', onSort, filtered, open, onToggle, anchorRef }) {
  const name = title || label;
  return (
    <span className="col-th">
      {onSort ? (
        <button type="button" className={`col-th-btn${sort ? ' is-sorted' : ''}`} title={title} onClick={() => onSort(sort ? (sort === 'asc' ? 'desc' : 'asc') : firstSort)}>
          <span>{label}</span>
          {sort === 'asc' && <Icons.ChevronUp size={12} aria-hidden="true" />}
          {sort === 'desc' && <Icons.ChevronDown size={12} aria-hidden="true" />}
        </button>
      ) : <span className="col-th-btn" title={title}>{label}</span>}
      {onToggle && (
        <button
          type="button"
          ref={anchorRef}
          className={`col-th-filter${filtered ? ' has-filter' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${name} sütununu süz${filtered ? ', süzgeç etkin' : ''}`}
          title="Süz"
          onClick={onToggle}
        >
          <Icons.Filter size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

/** Sıralı sütunun `aria-sort` değeri. */
export const ariaSort = (sort) => (sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined);
