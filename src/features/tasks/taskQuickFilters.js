import { createTaskTableMatcher } from './taskTableFacets.js';

export const EMPTY_TASK_FILTERS = Object.freeze({
  proje: [],
  task: '',
  keyword: [],
  sorumlu: [],
  status: [],
  priority: [],
  plannedStart: null,
  plannedFinish: null,
  targetFinish: null,
  progress: null
});

const THIS_WEEK = Object.freeze({ mode: 'preset', preset: 'thisWeek' });

/**
 * Hızlı süzgeçler.
 *
 * Ayrı bir süzgeç durumu tutmazlar: her biri ilgili sütunun süzgecine bir değer
 * ekler ya da çıkarır. Böylece hızlı süzgeç ile sütun başlığı aynı sonucu
 * gösterir ve birinden açılan süzgeç ötekinden kapatılabilir.
 */
export function taskQuickFilters(currentUserId) {
  return [
    ...(currentUserId == null ? [] : [{ id: 'mine', label: 'Bana atanan', icon: 'User', key: 'sorumlu', value: String(currentUserId) }]),
    { id: 'overdue', label: 'Geciken', icon: 'Alert', key: 'status', value: 'overdue' },
    { id: 'week', label: 'Bu hafta', icon: 'CalendarWeek', key: 'targetFinish', value: THIS_WEEK },
    { id: 'in_progress', label: 'Devam eden', icon: 'Activity', key: 'status', value: 'in_progress' },
    { id: 'high', label: 'Yüksek öncelik', icon: 'Flag', key: 'priority', value: 'high' }
  ];
}

const OPEN_STATUSES = ['todo', 'in_progress', 'overdue'];

function allOpen(quick, current) {
  return quick.key === 'status' && current.length === OPEN_STATUSES.length && OPEN_STATUSES.every((value) => current.includes(value));
}

export function isQuickFilterActive(quick, filters) {
  const current = filters[quick.key];
  return Array.isArray(current) ? !allOpen(quick, current) && current.includes(quick.value) : current?.preset === quick.value.preset;
}

export function toggleQuickFilter(quick, filters, openOnly = false) {
  const active = isQuickFilterActive(quick, filters);
  const current = filters[quick.key];
  if (!Array.isArray(current)) return { ...filters, [quick.key]: active ? null : quick.value };
  if (openOnly && active && quick.key === 'status' && current.length === 1) return { ...filters, status: [...OPEN_STATUSES] };
  return {
    ...filters,
    [quick.key]: active ? current.filter((value) => value !== quick.value) : allOpen(quick, current) ? [quick.value] : [...current, quick.value]
  };
}

/** Süzgecin, diğer süzgeçler sabitken tek başına kaç görev göstereceği. */
export function quickFilterCount(quick, tasks, { search, filters, dateMode }, referenceDay) {
  const value = Array.isArray(filters[quick.key]) ? [quick.value] : quick.value;
  const state = { search, filters: { ...filters, [quick.key]: value }, dateMode };
  const matches = createTaskTableMatcher(state, null, referenceDay);
  return tasks.reduce((count, task) => count + (matches(task) ? 1 : 0), 0);
}
