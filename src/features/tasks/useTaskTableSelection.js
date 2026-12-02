'use client';
import { useEffect, useMemo, useState } from 'react';

const EMPTY = new Set();

export function useTaskTableSelection(tasks, pageRows, scope) {
  const [selection, setSelection] = useState(() => ({ scope, ids: EMPTY }));
  const visibleIds = useMemo(() => new Set(tasks.map((task) => String(task.id))), [tasks]);
  const selectedIds = selection.scope === scope ? selection.ids : EMPTY;
  const selectedTasks = useMemo(
    () => selectedIds.size ? tasks.filter((task) => selectedIds.has(String(task.id))) : [],
    [selectedIds, tasks]
  );
  useEffect(() => {
    setSelection((current) => {
      if (current.scope !== scope) return { scope, ids: EMPTY };
      const kept = new Set([...current.ids].filter((id) => visibleIds.has(id)));
      return kept.size === current.ids.size ? current : { scope, ids: kept };
    });
  }, [scope, visibleIds]);

  const pageIds = pageRows.map((task) => String(task.id));
  const pageSelectedCount = pageIds.filter((id) => selectedIds.has(id)).length;
  const pageAllSelected = pageIds.length > 0 && pageSelectedCount === pageIds.length;
  const changeSelection = (update) => setSelection((current) => {
    const ids = new Set(current.scope === scope ? current.ids : EMPTY);
    update(ids);
    return { scope, ids };
  });

  const tableSelection = {
    scope,
    selectedIds,
    selectedTasks,
    pageAllSelected,
    pagePartlySelected: pageSelectedCount > 0 && !pageAllSelected,
    toggleRow(taskId) {
      const id = String(taskId);
      changeSelection((ids) => {
        if (ids.has(id)) ids.delete(id);
        else if (visibleIds.has(id)) ids.add(id);
      });
    },
    togglePage() {
      changeSelection((ids) => {
        const pageSelectionComplete = pageIds.every((id) => ids.has(id));
        for (const id of pageIds) {
          if (pageSelectionComplete) ids.delete(id);
          else ids.add(id);
        }
      });
    },
    clear() { setSelection({ scope, ids: EMPTY }); },
    clearIfUnchanged() {
      setSelection((current) => current === selection ? { scope, ids: EMPTY } : current);
    }
  };
  return tableSelection;
}
