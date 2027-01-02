'use client';
import { useContext, useState } from 'react';
import { PopoversSuspended } from '../hooks/useModalFocusTrap.js';
import { Icons } from './icons.jsx';

/** Askıda yalnız taslak kalır. Açıkça kapatınca taslak da kaldırılır. */
export function useColumnFilterState(filter) {
  const suspended = useContext(PopoversSuspended);
  const [state, setState] = useState('closed');
  if (suspended && state === 'open') setState({ filter });
  if (typeof state === 'object' && state.filter !== filter) setState('closed');
  const open = !suspended && state === 'open';
  const close = () => setState('closed');
  return { open, mounted: state !== 'closed', close, toggle: open ? close : () => setState('open') };
}

/**
 * Tablo sütununun başlığı: ada basmak sıralar, huni süzgeci açar.
 * Bütün tablolar bu başlığı kullanır; `onSort` yoksa ad düz metindir.
 */
export function ColumnHeading({ label, title, sort, firstSort = 'asc', onSort, filtered, open, onToggle, anchorRef, shortcuts }) {
  const name = title || label;
  return (
    <span className="col-th">
      {onSort ? (
        <button type="button" data-tour="sutun.sirala" className={`col-th-btn${sort ? ' is-sorted' : ''}`} title={title} aria-keyshortcuts={shortcuts} onClick={() => onSort(sort ? (sort === 'asc' ? 'desc' : 'asc') : firstSort)}>
          <span>{label}</span>
          {sort === 'asc' && <Icons.ChevronUp size={12} aria-hidden="true" />}
          {sort === 'desc' && <Icons.ChevronDown size={12} aria-hidden="true" />}
        </button>
      ) : <span className="col-th-btn" title={title}>{label}</span>}
      {onToggle && (
        <button
          type="button"
          ref={anchorRef}
          data-tour="sutun.suz"
          className={`col-th-filter${filtered ? ' has-filter' : ''}`}
          aria-haspopup="dialog"
          aria-keyshortcuts={onSort ? undefined : shortcuts}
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
