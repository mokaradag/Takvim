'use client';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { ColumnHeadRow, useColumnOrder } from '../../components/ColumnOrder.jsx';
import { DateFilterableTH } from '../../components/DateFilterableTH';
import { Icons } from '../../components/icons';
import { OptionIcon } from '../../components/Segmented.jsx';
import {
  TASK_STATUS_FILTER_OPTIONS,
  resolvePriority
} from '../../domain/constants';
import { parseDate } from '../../scheduling/dates';
import { FilterableTH } from '../../components/ui-extras';
import { TaskReminderButton } from '../reminders/TaskReminderButton';
import { NewTaskButton } from '../task-detail/NewTaskButton.jsx';
import { useAppState } from '../../state/AppStateProvider';
import { useTasks, useProjects, usePeople, useSelectedTask, useTaskActions, useTaskAssignmentScope } from '../../state/hooks';
import { resolveTaskDeleteAccess } from '../../state/projectWritePolicy.js';
import { taskSortValue, compareAssigneesBySicil } from './taskDisplayValues.js';
import { usePersonLookup } from '../../components/PeopleDirectoryContext.jsx';
import { ganttAssigneeGroup } from '../gantt/ganttAssignees.js';
import { TASK_CELLS } from './taskCells.jsx';
import { taskColumnOptions } from './taskColumnOptions.jsx';
import { TASK_TABLE_FACET_KEYS, taskTableFacetValues, createTaskTableMatcher } from './taskTableFacets.js';
import { TASK_TABLE_PAGE_SIZE, TaskTablePagination, useTaskTablePagination } from './TaskTablePagination.jsx';
import { createEmptyOrgFilter, hasOrgSelection } from '../../domain/organization/organizationHierarchy.js';
import { PopoversSuspended } from '../../hooks/useModalFocusTrap.js';
import { TaskColumnMenu } from './TaskColumnMenu.jsx';
import { COMPACT_COLUMNS, TASK_COLUMNS, isFilterActive, parseHiddenColumns, visibleTaskColumns } from './taskColumns.js';
import { EMPTY_TASK_FILTERS, isQuickFilterActive, quickFilterCount, taskQuickFilters, toggleQuickFilter } from './taskQuickFilters.js';
import { TaskOrganizationFilterControls } from './TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter, useTaskAssigneeIntent } from './TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from './useTaskOrganizationFilter.js';
import { taskSelectionScope } from '../../state/taskDeletion.js';
import { PageSelectionCheckbox, RowSelectionCheckbox } from './TaskTableSelectionCheckboxes.jsx';
import { TaskBulkActions } from './TaskBulkActions.jsx';
import { appZoom } from '../../lib/zoom.js';
import { resolveBulkPlacement } from './bulkPlacement.js';
import { useTaskTableSelection } from './useTaskTableSelection.js';

/**
 * Liste: görev tablosunu hızlı süzgeçler, sıralama ve sütun filtreleriyle gösterir.
 * Sorumlular Sicile göre sayısal sıralanır; filtre seçeneklerinin sırası korunur.
 */
export function TasksView({ hiddenColumns = '', onHiddenColumnsChange, openOnly = false, newTask = null, sequence = null, compact = false, bulkPlacement, onAssigneesChange }) {
  const tasks = useTasks();
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const projects = useProjects();
  const people = usePeople();
  const { openTask: onOpenTask, deleteTask: onDeleteTask, deleteTasks } = useTaskActions();
  const { selection: organizationFilter, setSelection: onOrganizationFilterChange, assigneeId } = useSharedTaskOrganizationFilter();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState(() => ({ key: parseHiddenColumns(hiddenColumns).has('plannedStart') ? 'targetFinish' : 'plannedStart', dir: 'asc' }));
  const [colFilter, setColFilter] = useState({
    ...EMPTY_TASK_FILTERS,
    ...(openOnly ? { status: TASK_STATUS_FILTER_OPTIONS.filter((option) => option.value !== 'done').map((option) => option.value) } : {}),
    sorumlu: assigneeId == null ? [] : [String(assigneeId)]
  });
  useTaskAssigneeIntent(assigneeId, setColFilter);
  useEffect(() => { onAssigneesChange?.(colFilter.sorumlu); }, [colFilter.sorumlu, onAssigneesChange]);
  const organization = useTaskOrganizationFilter(
    tasks,
    people,
    organizationFilter,
    onOrganizationFilterChange
  );

  const [restoreOpen, setRestoreOpen] = useState(openOnly);
  const setCF = (key, value) => {
    if (key === 'status') setRestoreOpen(false);
    setColFilter(f => ({ ...f, [key]: value }));
  };
  const appState = useAppState();
  // Görev yazma yetkisi görev ATAMA kapsamını da içerir; silme kararı ayrıca
  // görev oluşturucusu ve kalıcı sorumlu listesiyle sınırlandırılır.
  const assignableProjects = useTaskAssignmentScope();
  const { assignmentScopeSicils, currentUser } = appState;
  const taskMutationState = useMemo(
    () => ({ tasks, projects, assignableProjects, assignmentScopeSicils, currentUser }),
    [tasks, projects, assignableProjects, assignmentScopeSicils, currentUser]
  );
  // Süzgeç değeri KARARLI kimliktir, görünen ad değil. Ada göre süzülseydi aynı
  // ada sahip iki proje (ya da iki çalışan) tek bir seçenekte birleşir; kullanıcı
  // benzersiz kodu arayıp birini seçse bile sonuçta ikisi de listelenirdi.
  //
  // Seçenekler ÇAPRAZ süzülür: her sütunun listesi, ÖTEKİ sütun süzgeçlerinden
  // (ve aramadan, kurumsal seçimden) geçen satırlardan toplanır. Böylece bir
  // sütunda süzme yapıldığında öteki sütunlarda yalnızca hâlâ görünen değerler
  // kalır; sonucu kesinlikle boş olan bir seçenek listelenmez. Sütunun KENDİ
  // süzgeci hesap dışıdır, yoksa kullanıcı ikinci bir değer ekleyemezdi
  // (bkz. features/tasks/taskTableFacets.js).
  const facetValues = useMemo(() => Object.fromEntries(TASK_TABLE_FACET_KEYS.map((key) => [
    key,
    taskTableFacetValues(organization.filteredTasks, { search, filters: colFilter, dateMode: 'effective' }, key, parseDate(todayKey))
  ])), [organization.filteredTasks, search, colFilter, todayKey]);

  const columnOptions = useMemo(() => Object.fromEntries(TASK_TABLE_FACET_KEYS.map((key) => [
    key, taskColumnOptions(key, facetValues[key], colFilter[key], { projects, people })
  ])), [facetValues, colFilter, projects, people]);
  const personLookup = usePersonLookup();

  const filtered = useMemo(() => {
    const today_ = parseDate(todayKey);
    // `filteredTasks`, yetkili çalışma alanı kümesinin kurumsal kapsamla
    // daraltılmış hâlidir; arama ve tablo süzgeçleri bundan sonra gelir. Satır
    // süzmesi ile faset hesabı AYNI yüklemi kullanır: iki ayrı kopya, birinde
    // düzeltilen bir kural ötekinde kalıyordu.
    const out = organization.filteredTasks
      .filter(createTaskTableMatcher({ search, filters: colFilter, dateMode: 'effective' }, null, today_));

    // Sorumlu kimliği görev başına bir kez çözülür; sıralama Sicil ile yapılır.
    const byAssignee = sort.key === 'sorumlu'
      ? new Map(out.map((task) => [task.id, ganttAssigneeGroup(task, personLookup)])) : null;
    out.sort((a, b) => {
      if (byAssignee) return compareAssigneesBySicil(byAssignee.get(a.id), byAssignee.get(b.id), sort.dir);
      let va = taskSortValue(a, sort.key, 'effective'), vb = taskSortValue(b, sort.key, 'effective');
      if (sort.key === 'priority') { va = resolvePriority(a.priority).order; vb = resolvePriority(b.priority).order; }
      const aMissing = va == null || va === '';
      const bMissing = vb == null || vb === '';
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      if (va < vb) return sort.dir === 'asc' ? -1 : 1;
      if (va > vb) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
    return out;
  }, [organization.filteredTasks, search, sort, colFilter, todayKey, personLookup]);
  const paginationKey = `${JSON.stringify(organization.selection)}\u001f${search}\u001f${JSON.stringify(colFilter)}\u001f${sort.key}\u001f${sort.dir}`;
  const paged = useTaskTablePagination(filtered, paginationKey);
  const searchRef = useRef(null);
  const pageRef = useRef(null);
  const [deleted, setDeleted] = useState(null);
  const openTaskId = useSelectedTask()?.id;
  const previousTask = useRef(null);
  const { setPage } = paged;
  useEffect(() => {
    if (!compact || !openTaskId) { previousTask.current = null; return; }
    if (previousTask.current === openTaskId) return;
    const index = filtered.findIndex((task) => task.id === openTaskId);
    if (index < 0) return;
    const page = Math.floor(index / TASK_TABLE_PAGE_SIZE);
    if (page !== paged.page) { setPage(page); return; }
    previousTask.current = openTaskId;
    const frame = requestAnimationFrame(() => document.querySelector('.tasks-page tr[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [compact, openTaskId, filtered, setPage, paged.page]);
  useEffect(() => {
    sequence?.set(filtered.map((task) => task.id));
    return () => sequence?.set([]);
  }, [filtered, sequence]);
  const taskSelection = useTaskTableSelection(filtered, paged.rows, taskSelectionScope(appState));

  const hidden = useMemo(() => parseHiddenColumns(hiddenColumns), [hiddenColumns]);
  const order = useColumnOrder('liste', TASK_COLUMNS);
  const columns = visibleTaskColumns(hidden, colFilter, compact ? COMPACT_COLUMNS : null, order.columns);
  const cells = [...columns].map((id) => [id, TASK_CELLS[id]]);
  const quickFilters = useMemo(() => taskQuickFilters(currentUser?.id).map((quick) => ({
    ...quick,
    count: quickFilterCount(quick, organization.filteredTasks, { search, filters: colFilter, dateMode: 'effective' }, parseDate(todayKey))
  })), [currentUser?.id, organization.filteredTasks, search, colFilter, todayKey]);

  const heading = ({ id, label, width, type }) => {
    const shared = {
      columnId: id,
      label,
      style: { minWidth: width },
      sortKey: sort.key === id ? sort.dir : null,
      onSort: (dir) => setSort({ key: id, dir }),
      filter: colFilter[id],
      onFilter: (value) => setCF(id, value)
    };
    return type === 'date' ? <DateFilterableTH key={id} {...shared} /> : (
      <FilterableTH
        key={id}
        {...shared}
        filterType={type}
        filterOptions={columnOptions[id]}
        preserveOptionOrder={id === 'sorumlu'}
        {...(type === 'number' ? { numericMin: 0, numericMax: 100, numericUnit: '%' } : {})}
      />
    );
  };
  // Sıralanan sütun gizliyken sıra başlıktan okunamaz; araç çubuğunda yazar.
  const hiddenSort = columns.has(sort.key) ? null : TASK_COLUMNS.find((column) => column.id === sort.key).label;

  const clearAll = () => {
    setRestoreOpen(false);
    setSearch('');
    setColFilter({ ...EMPTY_TASK_FILTERS });
    onOrganizationFilterChange(createEmptyOrgFilter());
  };
  const hasAnyFilter = hasOrgSelection(organization.selection) || search || Object.values(colFilter).some(isFilterActive);

  const suspended = useContext(PopoversSuspended);
  const placement = resolveBulkPlacement(bulkPlacement);
  const selecting = taskSelection.selectedTasks.length > 0;
  const restoreSelection = useRef(false);
  useLayoutEffect(() => {
    if (selecting || !restoreSelection.current) return;
    restoreSelection.current = false;
    const control = pageRef.current?.querySelector('.tasks-select-col input');
    control?.focus({ preventScroll: true });
    control?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selecting]);
  if (deleted && (selecting || deleted.scope !== taskSelection.scope)) setDeleted(null);
  const revealAboveBar = event => {
    const scroller = event.currentTarget;
    if (!scroller.contains(event.target)) return;
    const bar = pageRef.current.querySelector('.tasks-bulk-bar');
    if (!bar) return;
    const overlap = event.target.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
    if (overlap >= 0) scroller.scrollTop += overlap / appZoom() + 6;
  };
  const bulkActions = (
    <TaskBulkActions
      selection={taskSelection}
      projects={projects}
      placement={placement}
      onDelete={deleteTasks}
      onDeleted={setDeleted}
      onCleared={() => { restoreSelection.current = true; }}
      actualDataMode={appState.session?.dataMode === 'actual'}
      restoreFocusRef={searchRef}
    />
  );

  return (
    <div className="tasks-page col" ref={pageRef} data-selecting={selecting ? placement : undefined}>
      <div className="tasks-toolbar">
        <div className="row tasks-toolbar-row">
          <div className="topbar-search tasks-toolbar-search" data-tour="liste.ara">
            <Icons.Search size={14} />
            <input ref={searchRef} aria-label="Görev ara" placeholder="Görev, proje, sorumlu, etiket..." value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setSearch('')}><Icons.Close size={12} /></button>}
          </div>
          <TaskOrganizationFilterControls organization={organization} compact={compact} />
          {hasAnyFilter && (
            <button className="btn ghost sm" onClick={clearAll}>
              <Icons.Close size={12} /> Filtreleri temizle
            </button>
          )}
        </div>
        <div className="row tasks-quick-row">
          <div className="quick-filters" data-tour="liste.hizli" role="group" aria-label="Hızlı süzgeçler">
            {quickFilters.map((quick) => {
              const active = isQuickFilterActive(quick, colFilter);
              return (
                <button
                  key={quick.id}
                  type="button"
                  className="quick-filter"
                  data-tour="hizli"
                  data-tour-key={quick.id}
                  aria-pressed={active}
                  disabled={!active && quick.count === 0}
                  onClick={() => setColFilter((current) => toggleQuickFilter(quick, current, restoreOpen))}
                >
                  <OptionIcon name={quick.icon} size={13} />{quick.label} <span className="tabular">{quick.count}</span>
                </button>
              );
            })}
          </div>
          <span className="muted tabular tasks-count" data-tour="liste.sayi" role="status">
            {filtered.length} / {tasks.length} görev
          </span>
          {hiddenSort && (
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Sıralama: ${hiddenSort}, ${sort.dir === 'asc' ? 'artan' : 'azalan'}. Yönü değiştir`}
              title="Sıralama yönünü değiştir"
              onClick={() => setSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
            >
              Sıralama: {hiddenSort} {sort.dir === 'asc' ? <Icons.ArrowUp size={12} aria-hidden="true" /> : <Icons.ArrowDown size={12} aria-hidden="true" />}
            </button>
          )}
          <TaskColumnMenu compact={compact} columns={columns} filters={colFilter} hidden={hidden} onChange={onHiddenColumnsChange} order={order} />
          {newTask && <NewTaskButton newTask={newTask} labelled />}
          {placement === 'suzgec' && bulkActions}
        </div>
        {deleted && <span role="status" className="tasks-bulk-result"><Icons.Check size={14} aria-hidden="true" />{deleted.message}</span>}
      </div>

      <div className="tasks-table-card" data-covered={placement === 'baslik' && selecting ? '' : undefined}>
        {placement === 'baslik' && bulkActions}
        <div className="tasks-table-scroll" onFocusCapture={selecting && placement === 'alt' ? revealAboveBar : undefined}>
          <table className="tbl tasks-table" data-tour="liste.tablo" aria-label="Görevler">
            <thead>
              <PopoversSuspended.Provider value={suspended || (placement === 'baslik' && selecting)}>
              <ColumnHeadRow order={order} visible={[...columns]}>
                <th className="tasks-select-col" data-tour="liste.sec" data-pinned="start">
                  <PageSelectionCheckbox selection={taskSelection} rowCount={paged.rows.length} />
                </th>
                <th className="tasks-index-col" style={{ textAlign: 'center' }}>#</th>
                {order.columns.filter((column) => columns.has(column.id)).map(heading)}
                {!compact && <th className="tasks-actions-col" data-pinned="end" aria-label="İşlemler" />}
              </ColumnHeadRow>
              </PopoversSuspended.Provider>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={columns.size + 3} className="empty">Eşleşen görev bulunamadı.</td></tr>
              )}
              {paged.rows.map((t, idx) => {
                const today_ = parseDate(todayKey);
                const deleteAccess = resolveTaskDeleteAccess(taskMutationState, t.id);
                return (
                  <tr key={t.id} data-tour="liste.satir" data-task-id={t.id} data-selected={taskSelection.selectedIds.has(String(t.id)) || undefined} aria-current={t.id === openTaskId ? 'true' : undefined} onClick={() => onOpenTask(t)} style={{ cursor: 'pointer' }}>
                    {/* Seçim kutusu satır tıklamasını YUTAR: kutuyu işaretlemek
                        görev panelini açmaz. */}
                    <td className="tasks-select-cell" onClick={(e) => e.stopPropagation()}>
                      <RowSelectionCheckbox task={t} selection={taskSelection} />
                    </td>
                    <td className="muted tabular tasks-index-cell">{paged.start + idx + 1}</td>
                    {cells.map(([id, Cell]) => <Cell key={id} task={t} today={today_} showProject={compact && !columns.has('proje')} onOpen={onOpenTask} />)}
                    {/* Eylem sütunu sağa YAPIŞIKTIR: yazı tipi büyütülüp tablo
                        yatay kaydırmaya girdiğinde bile posta ve silme düğmeleri
                        görünür kalır. */}
                    {!compact && <td className="tasks-actions-cell" data-tour="satir.islem">
                      <div className="row" style={{ gap: 4 }}>
                        <TaskReminderButton task={t} />
                        <button
                          className="icon-btn"
                          style={{ width: 26, height: 26 }}
                          disabled={!deleteAccess.canDelete}
                          title={deleteAccess.canDelete ? 'Görevi sil' : deleteAccess.reason}
                          aria-label="Görevi sil"
                          onClick={(e) => { e.stopPropagation(); if (confirm('Görev silinsin mi?')) onDeleteTask(t.id); }}
                        >
                          <Icons.Trash size={13} />
                        </button>
                      </div>
                    </td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {placement === 'alt' && bulkActions}
      </div>
      <TaskTablePagination showDateLegend page={paged.page} pageCount={paged.pageCount} setPage={paged.setPage} />
    </div>
  );
}
