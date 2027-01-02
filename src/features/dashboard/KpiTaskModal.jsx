'use client';
import { useMemo, useRef, useState } from 'react';
import { FilterableTH } from '../../components/ui-extras.jsx';
import { ColumnHeadRow, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { DateFilterableTH } from '../../components/DateFilterableTH.jsx';
import {
  TASK_PRIORITY_FILTER_OPTIONS,
  TASK_STATUS_FILTER_OPTIONS,
  resolvePriority
} from '../../domain/constants/index.js';
import { createEmptyOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { useTaskOrganizationFilter } from '../tasks/useTaskOrganizationFilter.js';
import { TaskOrganizationFilterControls } from '../tasks/TaskOrganizationFilterControls.jsx';
import { createTaskTableMatcher, taskTableFacetValues } from '../tasks/taskTableFacets.js';
import { taskSortValue } from '../tasks/taskDisplayValues.js';
import { getStatus } from '../../scheduling/metrics/index.js';
import { diffDays, today } from '../../scheduling/dates/index.js';
import { Icons } from '../../components/icons.jsx';
import { AvatarStack, PriorityLabel, StatusIcon, StatusPill } from '../../components/ui.jsx';
import { TaskKeyword } from '../../components/TaskKeyword.jsx';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { TaskDate } from '../tasks/TaskDate.jsx';
import { TaskTablePagination, useTaskTablePagination } from '../tasks/TaskTablePagination.jsx';
import { useSelectedTask, useAllPeople } from '../../state/hooks/index.js';
import { OVERDUE_AGING_BUCKETS } from './planHealth.js';
import { TaskBreakdown } from './TaskBreakdown.jsx';

/** Sorumlusu olmayan işlerin kırılımdaki değeri; sicil olamayacak bir metindir. */
const UNASSIGNED = 'sorumlusuz';
const isUnassigned = (task) => !Number(task.assigneeCount) && !(task.assigneeIds || []).length && !(task.sorumlu || []).length;
const matchesAssignee = (task, assignee) => (assignee === UNASSIGNED
  ? isUnassigned(task)
  : (task.assigneeIds || []).map(String).includes(assignee));

function agingBucket(task, referenceDay) {
  if (task.status === 'done' || !task.targetFinish) return null;
  const lateBy = -diffDays(task.targetFinish, referenceDay);
  return OVERDUE_AGING_BUCKETS.find((bucket) => lateBy >= bucket.min && lateBy <= bucket.max)?.id || null;
}

export function filterKpiTasks(tasks, { search = '', project = '', assignee = '', age = '', filters = {}, dateMode = 'effective' }, referenceDay = today()) {
  const matches = createTaskTableMatcher({ search, filters, dateMode }, null, referenceDay);
  return tasks.filter((task) => (!project || String(task.projectId) === project)
    && (!assignee || matchesAssignee(task, assignee))
    && (!age || agingBucket(task, referenceDay) === age)
    && matches(task));
}

/**
 * Varsayılan sıralama: termine göre ESKİDEN YENİYE. Termini olmayan görev her
 * yönde en altta kalır. Kullanıcı sıralamayı değiştirebilir.
 */
export const KPI_DEFAULT_SORT_KEY = 'targetFinish';

/** Tarih sütunları Liste ile aynıdır: gerçekleşen tarih varsa o gösterilir. */
const DATE_MODE = 'effective';

export const KPI_COLUMNS = Object.freeze([
  Object.freeze({ key: 'task', label: 'Görev', filterType: 'text' }),
  Object.freeze({ key: 'proje', label: 'Proje', filterType: 'multi' }),
  Object.freeze({ key: 'keyword', label: 'Etiket', filterType: 'multi' }),
  Object.freeze({ key: 'sorumlu', label: 'Sorumlu', filterType: 'multi' }),
  Object.freeze({ key: 'status', label: 'Durum', filterType: 'multi' }),
  Object.freeze({ key: 'priority', label: 'Öncelik', filterType: 'multi' }),
  Object.freeze({ key: 'plannedStart', label: 'Başlangıç', filterType: 'date' }),
  Object.freeze({ key: 'plannedFinish', label: 'Bitiş', filterType: 'date' }),
  Object.freeze({ key: 'targetFinish', label: 'Termin', filterType: 'date' })
]);
const EMPTY_FILTERS = Object.freeze({ search: '', project: '', assignee: '', age: '' });
const FACET_KEYS = KPI_COLUMNS.filter((column) => column.filterType === 'multi').map((column) => column.key);

export function KpiTaskModal({ title, tasks, onClose, onOpenTask, restoreFocusRef, referenceDay = today() }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [columnFilters, setColumnFilters] = useState({});
  const [organizationSelection, setOrganizationSelection] = useState(createEmptyOrgFilter);
  const [sort, setSort] = useState({ key: KPI_DEFAULT_SORT_KEY, dir: 'asc' });
  const order = useColumnOrder('gorevler', KPI_COLUMNS);
  const [error, setError] = useState(null);
  const resumeFocusRef = useRef(null);
  const selectedTask = useSelectedTask();
  const directory = useAllPeople();
  const organization = useTaskOrganizationFilter(tasks, directory, organizationSelection, setOrganizationSelection);
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  useModalFocusTrap({ resumeFocusRef, containerRef: dialogRef, initialFocusRef: searchRef, restoreFocusRef, onClose, enabled: !selectedTask });
  const projects = useMemo(() => [...new Map(tasks.map((task) => [String(task.projectId), task.proje || task.projectCode])).entries()], [tasks]);
  const people = useMemo(() => {
    const found = new Map();
    const byId = new Map(directory.map((person) => [String(person.id), person]));
    for (const task of tasks) for (const id of task.assigneeIds || []) {
      const person = byId.get(String(id));
      const identity = task.assigneeAvatarIdentities?.find((candidate) => String(candidate.employeeNo) === String(id));
      found.set(String(id), person?.name || identity?.name || String(id));
    }
    return [...found.entries()];
  }, [tasks, directory]);
  const candidates = useMemo(
    () => filterKpiTasks(organization.filteredTasks, { ...filters, dateMode: DATE_MODE }, referenceDay),
    [organization.filteredTasks, filters, referenceDay]
  );
  const facets = useMemo(() => {
    const state = { filters: columnFilters, dateMode: DATE_MODE };
    return Object.fromEntries(FACET_KEYS.map((key) => [key,
      new Set([...taskTableFacetValues(candidates, state, key, referenceDay), ...(columnFilters[key] || [])])
    ]));
  }, [candidates, columnFilters, referenceDay]);
  const filterOptions = (key) => {
    if (key === 'proje') return projects.filter(([id]) => facets.proje.has(id)).map(([id, label]) => ({ value: id, label }));
    if (key === 'sorumlu') return people.filter(([id]) => facets.sorumlu.has(id)).map(([id, name]) => ({ value: id, label: `${name} · ${id}` }));
    if (key === 'status') return TASK_STATUS_FILTER_OPTIONS.filter((option) => facets.status.has(option.value));
    if (key === 'priority') return TASK_PRIORITY_FILTER_OPTIONS
      .filter((priority) => facets.priority.has(priority.id))
      .map((priority) => ({ value: priority.id, label: priority.label }));
    if (key === 'keyword') return [...facets.keyword]
      .sort((left, right) => left.localeCompare(right, 'tr'))
      .map((value) => ({ value, label: value }));
    return [];
  };
  const filtered = useMemo(() => {
    const result = filterKpiTasks(candidates, { filters: columnFilters, dateMode: DATE_MODE }, referenceDay);
    const value = (task) => {
      if (sort.key === 'sorumlu') return (task.sorumlu || []).join(', ');
      if (sort.key === 'status') return getStatus(task, referenceDay).label;
      if (sort.key === 'priority') return resolvePriority(task.priority).order;
      return taskSortValue(task, sort.key, DATE_MODE);
    };
    // Sıralama KARARLIDIR: eşit değerler kaynak sıradaki (belirlenimci) yerini
    // korur, çünkü `Array.prototype.sort` ES2019'dan beri kararlıdır. Ek bir
    // ayraç anahtarı, eşit tarihli görevleri başlığa göre yeniden dizerdi.
    return result.sort((left, right) => {
      const a = value(left), b = value(right);
      // Değeri olmayan görev her iki yönde de EN ALTTA kalır.
      if (a == null || a === '') return b == null || b === '' ? 0 : 1;
      if (b == null || b === '') return -1;
      const delta = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'tr');
      return delta * (sort.dir === 'desc' ? -1 : 1);
    });
  }, [candidates, columnFilters, referenceDay, sort]);
  const paged = useTaskTablePagination(filtered, JSON.stringify([filters, columnFilters, organization.selection, sort]));
  const change = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const columnProps = (key) => ({
    sortKey: sort.key === key ? sort.dir : null,
    onSort: (dir) => setSort({ key, dir }),
    filter: columnFilters[key],
    onFilter: (value) => setColumnFilters((current) => ({ ...current, [key]: value }))
  });
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setColumnFilters({});
    setOrganizationSelection(createEmptyOrgFilter());
    setSort({ key: KPI_DEFAULT_SORT_KEY, dir: 'asc' });
  };
  const narrowed = Object.values(filters).some(Boolean)
    || Object.values(columnFilters).some((value) => (Array.isArray(value) ? value.length : value))
    || Boolean(organization.selection.directorate);
  const reordered = sort.key !== KPI_DEFAULT_SORT_KEY || sort.dir !== 'asc';
  // Kırılım, tablonun önündeki aynı süzgeçleri kullanır; sayılar kurumsal kapsamın bütünüdür.
  const breakdown = useMemo(() => {
    const scope = organization.filteredTasks;
    const byId = new Map(directory.map((person) => [String(person.id), person]));
    const count = (keysOf) => {
      const counts = new Map();
      for (const task of scope) for (const key of keysOf(task)) counts.set(key, (counts.get(key) || 0) + 1);
      return counts;
    };
    const ranked = (counts, row) => [...counts].map(([value, total]) => ({ value, count: total, ...row(value) }))
      .sort((left, right) => right.count - left.count || String(left.label).localeCompare(String(right.label), 'tr'));
    const projectNames = new Map(projects);
    const personNames = new Map(people);
    const statuses = count((task) => [getStatus(task, referenceDay).id]);
    const ages = count((task) => [agingBucket(task, referenceDay)].filter(Boolean));
    const onlyLate = scope.length > 0 && statuses.size === 1 && statuses.has('overdue');
    return {
      age: onlyLate ? OVERDUE_AGING_BUCKETS.filter((bucket) => ages.has(bucket.id)).map((bucket) => ({ value: bucket.id, label: bucket.label, count: ages.get(bucket.id) })) : [],
      status: statuses.size > 1 ? TASK_STATUS_FILTER_OPTIONS.filter((option) => statuses.has(option.value))
        .map((option) => ({ value: option.value, label: option.label, count: statuses.get(option.value), icon: <StatusIcon id={option.value} /> })) : [],
      project: ranked(count((task) => [String(task.projectId)]), (id) => ({ label: projectNames.get(id) || id })),
      assignee: ranked(count((task) => (isUnassigned(task) ? [UNASSIGNED] : [...new Set((task.assigneeIds || []).map(String))])), (id) => (id === UNASSIGNED
        ? { label: 'Sorumlusuz' }
        : { label: personNames.get(id) || id, person: byId.get(id) || { name: personNames.get(id), employeeNo: id } }))
    };
  }, [organization.filteredTasks, directory, projects, people, referenceDay]);
  const pickedStatus = columnFilters.status?.length === 1 ? columnFilters.status[0] : '';
  const groups = [
    { id: 'age', label: 'Gecikme', value: filters.age, onChange: (value) => change('age', value), rows: breakdown.age },
    { id: 'status', label: 'Durum', value: pickedStatus, onChange: (value) => setColumnFilters((current) => ({ ...current, status: value ? [value] : [] })), rows: breakdown.status },
    { id: 'project', label: 'Proje', value: filters.project, onChange: (value) => change('project', value), rows: breakdown.project },
    { id: 'assignee', label: 'Sorumlu', value: filters.assignee, onChange: (value) => change('assignee', value), rows: breakdown.assignee }
  ];
  const openTask = async (task) => {
    setError(null);
    try { const result = await onOpenTask(task); if (result?.ok === false) setError(result.error?.message || 'Görev açılamadı.'); }
    catch (openError) { setError(openError.message || 'Görev açılamadı.'); }
  };
  const cell = (key, task) => {
    if (key === 'task') return <button type="button" className="detail-task-link" onClick={() => openTask(task)}>{task.task}</button>;
    if (key === 'proje') return task.proje || task.projectCode;
    if (key === 'keyword') return task.keyword ? <TaskKeyword task={task} /> : '—';
    if (key === 'sorumlu') return <><AvatarStack names={task.sorumlu || []} personIds={task.assigneeIds} people={task.assigneeAvatarIdentities} max={3} /><span className="detail-assignee-names">{(task.sorumlu || []).join(', ') || '—'}</span></>;
    if (key === 'priority') return <PriorityLabel value={task.priority} />;
    if (key === 'status') return <StatusPill task={task} referenceDay={referenceDay} />;
    return <TaskDate task={task} field={key} />;
  };
  return (
    <div className="schedule-modal-layer kpi-modal-layer" hidden={Boolean(selectedTask)}>
      <button type="button" className="schedule-modal-backdrop" aria-label="Görev listesini kapat" tabIndex={-1} onClick={onClose} />
      <section onFocusCapture={(event) => { resumeFocusRef.current = event.target; }} ref={dialogRef} data-tour="pencere" className="kpi-task-modal" role="dialog" aria-modal="true" aria-labelledby="kpi-task-title" tabIndex={-1}>
        <header className="kpi-task-head">
          <h2 id="kpi-task-title">{title}</h2>
          <p role="status">{narrowed ? `${tasks.length} görevin ${filtered.length} tanesi` : `${tasks.length} görev`}</p>
          {(narrowed || reordered) && <button type="button" className="btn ghost sm" onClick={clearFilters}><Icons.Close size={12} aria-hidden="true" /> Filtreleri Temizle</button>}
          <label className="kpi-task-search" data-tour="pencere.ara">
            <Icons.Search size={15} aria-hidden="true" />
            <input ref={searchRef} type="search" aria-label="Görev ara" value={filters.search} onChange={(event) => change('search', event.target.value)} placeholder="Görev, proje, sorumlu, etiket" />
          </label>
          <button type="button" className="icon-btn" data-tour="pencere.kapat" aria-label="Kapat" onClick={onClose}><Icons.Close size={16} /></button>
        </header>
        <div className="kpi-task-body">
          <TaskBreakdown groups={groups} />
          <div className="kpi-task-list" data-tour="pencere.liste">
            <div className="kpi-organization-filters"><TaskOrganizationFilterControls organization={organization} /></div>
            {error && <p role="alert" className="schedule-modal-error">{error}</p>}
            <div className="detail-list-scroll">
              <table className="table detail-list-table kpi-task-table">
                <caption className="sr-only">{title} görevleri</caption>
                <thead><ColumnHeadRow order={order}>
                  {order.columns.map((column) => (column.filterType === 'date'
                    ? <DateFilterableTH key={column.key} columnId={column.key} label={column.label} {...columnProps(column.key)} />
                    : <FilterableTH key={column.key} columnId={column.key} label={column.label} {...columnProps(column.key)}
                        filterType={column.filterType} filterOptions={column.filterType === 'multi' ? filterOptions(column.key) : undefined} />))}
                </ColumnHeadRow></thead>
                <tbody>{paged.rows.map((task) => <tr key={task.id}>
                  {order.columns.map((column) => <td key={column.key} data-column={column.key} className={column.filterType === 'date' ? 'tabular' : undefined}>{cell(column.key, task)}</td>)}
                </tr>)}</tbody>
              </table>
              {!filtered.length && <p className="empty">Bu filtrelerle eşleşen görev yok.</p>}
            </div>
            <TaskTablePagination {...paged} showDateLegend />
          </div>
        </div>
      </section>
    </div>
  );
}
