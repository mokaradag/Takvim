'use client';
import { useCallback } from 'react';

export function PageSelectionCheckbox({ selection, rowCount }) {
  const applyMixedState = useCallback((input) => {
    if (input) input.indeterminate = selection.pagePartlySelected;
  }, [selection.pagePartlySelected]);
  return (
    <label className="tasks-select-hit">
      <input
        ref={applyMixedState}
        type="checkbox"
        className="tasks-select-box"
        checked={selection.pageAllSelected}
        onChange={selection.togglePage}
        disabled={rowCount === 0}
        aria-label="Sayfadaki görevleri seç"
      />
    </label>
  );
}

export function RowSelectionCheckbox({ task, selection }) {
  return (
    <label className="tasks-select-hit">
      <input
        type="checkbox"
        className="tasks-select-box"
        data-tour="satir.sec"
        data-tour-open=""
        checked={selection.selectedIds.has(String(task.id))}
        onChange={() => selection.toggleRow(task.id)}
        aria-label={`${task.task} görevini seç`}
      />
    </label>
  );
}
