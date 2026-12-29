'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createEmptyOrgFilter } from '../../domain/organization/organizationHierarchy.js';

const TaskOrganizationFilterContext = createContext(null);

/** Kipler ve görünüm yeniden montajları arasında yaşayan oturumluk görev kapsamı. */
export function TaskOrganizationFilterProvider({ children, initialSelection = null, assigneeId = null }) {
  const [selection, setSelection] = useState(
    () => initialSelection ? { ...initialSelection } : createEmptyOrgFilter()
  );
  const value = useMemo(() => ({ selection, setSelection, assigneeId }), [selection, assigneeId]);
  return (
    <TaskOrganizationFilterContext.Provider value={value}>
      {children}
    </TaskOrganizationFilterContext.Provider>
  );
}

export function useSharedTaskOrganizationFilter() {
  const value = useContext(TaskOrganizationFilterContext);
  if (!value) throw new Error('Görev kurumsal süzgeç sağlayıcısı bulunamadı.');
  return value;
}

export function useTaskAssigneeIntent(assigneeId, setFilters) {
  useEffect(() => {
    if (assigneeId == null) return;
    const id = String(assigneeId);
    setFilters((current) => current.sorumlu.length === 1 && current.sorumlu[0] === id
      ? current : { ...current, sorumlu: [id] });
  }, [assigneeId, setFilters]);
}

export function useTaskOrganizationSetter() {
  return useContext(TaskOrganizationFilterContext)?.setSelection;
}

export function useTaskOrganizationSelection() {
  return useContext(TaskOrganizationFilterContext)?.selection;
}
