'use client';
import { useRef } from 'react';
import { Icons } from '../../components/icons';
import { useDismissableMenu } from '../../hooks/useDismissableMenu.js';
import { TASK_COLUMNS, serializeHiddenColumns } from './taskColumns.js';

/** Listede hangi sütunların görüneceği. */
export function TaskColumnMenu({ hidden, onChange }) {
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  useDismissableMenu(menuRef, triggerRef);

  const toggle = (id) => {
    const next = new Set(hidden);
    if (!next.delete(id)) next.add(id);
    onChange(serializeHiddenColumns(next));
  };

  return (
    <details className="column-menu" ref={menuRef}>
      <summary ref={triggerRef} className="btn ghost sm">
        <Icons.Columns size={13} aria-hidden="true" /> Sütunlar
        {hidden.size > 0 && <span className="muted">{hidden.size} gizli</span>}
      </summary>
      <fieldset className="column-menu-pop">
        <legend className="sr-only">Görünen sütunlar</legend>
        {TASK_COLUMNS.filter((column) => !column.required).map((column) => (
          <label key={column.id}>
            <input type="checkbox" checked={!hidden.has(column.id)} onChange={() => toggle(column.id)} />
            {column.label}
          </label>
        ))}
        {hidden.size > 0 && <button type="button" className="btn ghost sm" onClick={() => onChange('')}>Tümünü göster</button>}
      </fieldset>
    </details>
  );
}
