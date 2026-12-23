'use client';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars/index.js';
import { TaskDate } from './TaskDate.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { DateFilterableTH } from '../../components/DateFilterableTH';
import { Icons } from '../../components/icons';
import {
  TASK_PRIORITY_FILTER_OPTIONS,
  TASK_STATUS_FILTER_OPTIONS,
  resolvePriority
} from '../../domain/constants';
import { fmt, diffDays, parseDate } from '../../scheduling/dates';
import { describeRecurrenceRule } from '../../scheduling/recurrence';
import { projectColorVar } from '../../lib/colors';
import { Avatar, AvatarStack, PriorityIcon, PriorityLabel, StatusPill, StatusIcon } from '../../components/ui';
import { TaskKeyword } from '../../components/TaskKeyword';
import { InfoButton, FilterableTH } from '../../components/ui-extras';
import { TaskReminderButton } from '../reminders/TaskReminderButton';
import { NewTaskButton } from '../task-detail/NewTaskButton.jsx';
import { useAppState } from '../../state/AppStateProvider';
import { useTasks, useProjects, usePeople, useSelectedTask, useTaskActions, useTaskAssignmentScope } from '../../state/hooks';
import { resolveTaskDeleteAccess } from '../../state/projectWritePolicy.js';
import { taskProgressValue, taskSortValue, compareAssigneesBySicil } from './taskDisplayValues.js';
import { usePersonLookup } from '../../components/PeopleDirectoryContext.jsx';
import { ganttAssigneeGroup } from '../gantt/ganttAssignees.js';
import { TASK_TABLE_FACET_KEYS, taskTableFacetValues, taskTableMatches } from './taskTableFacets.js';
import { TASK_TABLE_PAGE_SIZE, TaskTablePagination, useTaskTablePagination } from './TaskTablePagination.jsx';
import { createEmptyOrgFilter, hasOrgSelection } from '../../domain/organization/organizationHierarchy.js';
import { TaskColumnMenu } from './TaskColumnMenu.jsx';
import { COMPACT_COLUMNS, TASK_COLUMNS, isFilterActive, parseHiddenColumns, visibleTaskColumns } from './taskColumns.js';
import { EMPTY_TASK_FILTERS, isQuickFilterActive, quickFilterCount, taskQuickFilters, toggleQuickFilter } from './taskQuickFilters.js';
import { TaskOrganizationFilterControls } from './TaskOrganizationFilterControls.jsx';
import { useSharedTaskOrganizationFilter, useTaskAssigneeIntent } from './TaskOrganizationFilterContext.jsx';
import { useTaskOrganizationFilter } from './useTaskOrganizationFilter.js';
import { taskSelectionScope } from '../../state/taskDeletion.js';
import { PageSelectionCheckbox, RowSelectionCheckbox } from './TaskTableSelectionCheckboxes.jsx';
import { TaskBulkActions } from './TaskBulkActions.jsx';
import { useTaskTableSelection } from './useTaskTableSelection.js';

function projectLabel(project) {
  if (!project) return '';
  return project.code ? `${project.code} · ${project.name}` : project.name;
}

/**
 * Liste: görev tablosunu hızlı süzgeçler, sıralama ve sütun filtreleriyle gösterir.
 * Sorumlular Sicile göre sayısal sıralanır; filtre seçeneklerinin sırası korunur.
 */
export function TasksView({ hiddenColumns = '', onHiddenColumnsChange, openOnly = false, newTask = null, sequence = null, compact = false }) {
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

  // Seçenek listesi GÖRÜNÜR değerlerle HÂLEN SEÇİLİ değerlerin BİRLEŞİMİDİR.
  //
  // Yalnızca görünür değerler listelenseydi, kurumsal seçim ya da otomatik
  // yenileme süzülen satırları kaldırdığında etkin seçenek menüden kayboluyor;
  // kullanıcı o değeri işaretten çıkaramıyor ve tabloyu geri getiremiyordu.
  // Geride, sütunu ya da tümünü temizlemeden kurtulunamayan GİZLİ bir süzgeç
  // kalıyor, sıradan bir süzgeç değişikliği açıklanamaz biçimde boş tablo
  // üretiyordu.
  const withSelected = useCallback((visible, selected) => {
    if (!selected?.length) return visible;
    const values = new Set(visible);
    for (const value of selected) values.add(String(value));
    return values;
  }, []);

  const projectOptionIds = useMemo(
    () => withSelected(facetValues.proje, colFilter.proje),
    [facetValues, colFilter.proje, withSelected]
  );
  const assigneeOptionIds = useMemo(
    () => withSelected(facetValues.sorumlu, colFilter.sorumlu),
    [facetValues, colFilter.sorumlu, withSelected]
  );
  const statusOptionValues = useMemo(
    () => withSelected(facetValues.status, colFilter.status),
    [facetValues, colFilter.status, withSelected]
  );
  const priorityOptionValues = useMemo(
    () => withSelected(facetValues.priority, colFilter.priority),
    [facetValues, colFilter.priority, withSelected]
  );

  const projOpts = useMemo(() => projects
    .filter(p => projectOptionIds.has(String(p.id)))
    .sort((a, b) => projectLabel(a).localeCompare(projectLabel(b), 'tr'))
    // Süzgeç listesindeki canlı arama proje kodunu ve türünü de tarar.
    .map(p => ({
      value: p.id,
      label: projectLabel(p),
      keywords: [p.code, p.name, p.projectTypeCode, p.projectTypeName],
      icon: <span style={{ width: 8, height: 8, borderRadius: 2, background: projectColorVar(p.name) }} />
    })), [projects, projectOptionIds]);
  const kwOpts = useMemo(() => Array.from(withSelected(facetValues.keyword, colFilter.keyword))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'tr'))
    .map(k => ({ value: k, label: k })), [facetValues, colFilter.keyword, withSelected]);
  const personLookup = usePersonLookup();
  const sorumluOpts = useMemo(() => people
    .filter(p => assigneeOptionIds.has(String(p.id)))
    .sort(compareAssigneesBySicil)
    // Sicil, unvan ve birim de aranabilir: binlerce kişilik dizinde ad tek
    // başına yeterli bir arama anahtarı değildir.
    .map(p => ({
      value: String(p.id),
      label: p.employeeNo ? `${p.employeeNo} · ${p.name}` : p.name,
      keywords: [p.name, p.employeeNo, p.username, p.role, p.team, p.organization?.department, p.organization?.unit],
      icon: <Avatar name={p.name} person={p} size="sm" />
    })), [people, assigneeOptionIds]);
  const statusOpts = useMemo(() => TASK_STATUS_FILTER_OPTIONS
    .filter((status) => statusOptionValues.has(String(status.value)))
    .map((status) => ({
      ...status,
      icon: <StatusIcon id={status.value} size={11} />
    })), [statusOptionValues]);
  const priorityOpts = useMemo(() => TASK_PRIORITY_FILTER_OPTIONS
    .filter((priority) => priorityOptionValues.has(String(priority.id)))
    .map((priority) => ({
      value: priority.id,
      label: priority.label,
      icon: <PriorityIcon id={priority.id} size={11} />
    })), [priorityOptionValues]);

  const filtered = useMemo(() => {
    const today_ = parseDate(todayKey);
    // `filteredTasks`, yetkili çalışma alanı kümesinin kurumsal kapsamla
    // daraltılmış hâlidir; arama ve tablo süzgeçleri bundan sonra gelir. Satır
    // süzmesi ile faset hesabı AYNI yüklemi kullanır: iki ayrı kopya, birinde
    // düzeltilen bir kural ötekinde kalıyordu.
    const out = organization.filteredTasks
      .filter((task) => taskTableMatches(task, { search, filters: colFilter, dateMode: 'effective' }, null, today_));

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
  const columns = visibleTaskColumns(hidden, colFilter, compact ? COMPACT_COLUMNS : null);
  const quickFilters = useMemo(() => taskQuickFilters(currentUser?.id).map((quick) => ({
    ...quick,
    count: quickFilterCount(quick, organization.filteredTasks, { search, filters: colFilter, dateMode: 'effective' }, parseDate(todayKey))
  })), [currentUser?.id, organization.filteredTasks, search, colFilter, todayKey]);

  const setSortFor = (key) => (dir) => setSort({ key, dir });
  const sortDirFor = (key) => sort.key === key ? sort.dir : null;
  // Sıralanan sütun gizliyken sıra başlıktan okunamaz; araç çubuğunda yazar.
  const hiddenSort = columns.has(sort.key) ? null : TASK_COLUMNS.find((column) => column.id === sort.key).label;

  const clearAll = () => {
    setRestoreOpen(false);
    setSearch('');
    setColFilter({ ...EMPTY_TASK_FILTERS });
    onOrganizationFilterChange(createEmptyOrgFilter());
  };
  const hasAnyFilter = hasOrgSelection(organization.selection) || search || Object.values(colFilter).some(isFilterActive);

  return (
    <div className="tasks-page col">
      <div className="tasks-toolbar">
        <div className="row tasks-toolbar-row">
          <div className="topbar-search tasks-toolbar-search">
            <Icons.Search size={14} />
            <input ref={searchRef} aria-label="Görev ara" placeholder="Görev, proje, sorumlu, etiket..." value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setSearch('')}><Icons.Close size={12} /></button>}
          </div>
          <TaskOrganizationFilterControls organization={organization} compact={compact} />
          <InfoButton title="Görevler tablosu" icon={<Icons.Table size={12} />}>
            <p>Tüm görevlerin tek bakışta listesi.</p>
            <div className="rt-sep" />
            <div className="rt-row"><Icons.Search size={12} className="rt-ico" /><span>Üstteki arama: tüm sütunlarda arar</span></div>
            <div className="rt-row"><Icons.Filter size={12} className="rt-ico" /><span>Sütun başlığına tıkla: filtrele/sırala</span></div>
            <div className="rt-row"><Icons.Calendar size={12} className="rt-ico" /><span>Tarih sütunları: Hızlı önayar veya aralık</span></div>
            <div className="rt-row"><Icons.Edit size={12} className="rt-ico" /><span>Satıra tıkla: detay panelini aç</span></div>
          </InfoButton>
          {hasAnyFilter && (
            <button className="btn ghost sm" onClick={clearAll}>
              <Icons.Close size={12} /> Filtreleri temizle
            </button>
          )}
        </div>
        <div className="row tasks-quick-row">
          <div className="quick-filters" role="group" aria-label="Hızlı süzgeçler">
            {quickFilters.map((quick) => {
              const active = isQuickFilterActive(quick, colFilter);
              return (
                <button
                  key={quick.id}
                  type="button"
                  className="quick-filter"
                  aria-pressed={active}
                  disabled={!active && quick.count === 0}
                  onClick={() => setColFilter((current) => toggleQuickFilter(quick, current, restoreOpen))}
                >
                  {quick.label} <span className="tabular">{quick.count}</span>
                </button>
              );
            })}
          </div>
          <span className="muted tabular tasks-count" role="status">{filtered.length} / {tasks.length} görev</span>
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
          <TaskColumnMenu compact={compact} columns={columns} filters={colFilter} hidden={hidden} onChange={onHiddenColumnsChange} />
          {newTask && <NewTaskButton newTask={newTask} labelled />}
        </div>
      </div>

      <TaskBulkActions
        selection={taskSelection}
        projects={projects}
        onDelete={deleteTasks}
        actualDataMode={appState.session?.dataMode === 'actual'}
        restoreFocusRef={searchRef}
      />

      <div className="tasks-table-card">
        <div className="tasks-table-scroll">
          <table className="tbl tasks-table" aria-label="Görevler">
            <thead>
              <tr>
                <th className="tasks-select-col">
                  <PageSelectionCheckbox selection={taskSelection} rowCount={paged.rows.length} />
                </th>
                <th className="tasks-index-col" style={{ textAlign: 'center' }}>#</th>
                {columns.has('proje') && <FilterableTH label="Proje" style={{ minWidth: 132 }}
                  sortKey={sortDirFor('proje')} onSort={setSortFor('proje')}
                  filter={colFilter.proje} onFilter={v => setCF('proje', v)}
                  filterType="multi" filterOptions={projOpts}
                />}
                <FilterableTH label="Görev" style={{ minWidth: 176 }}
                  sortKey={sortDirFor('task')} onSort={setSortFor('task')}
                  filter={colFilter.task} onFilter={v => setCF('task', v)}
                  filterType="text"
                />
                {columns.has('keyword') && <FilterableTH label="Etiket" style={{ minWidth: 84 }}
                  sortKey={sortDirFor('keyword')} onSort={setSortFor('keyword')}
                  filter={colFilter.keyword} onFilter={v => setCF('keyword', v)}
                  filterType="multi" filterOptions={kwOpts}
                />}
                {columns.has('sorumlu') && <FilterableTH label="Sorumlu" style={{ minWidth: 80 }}
                  sortKey={sortDirFor('sorumlu')} onSort={setSortFor('sorumlu')}
                  filter={colFilter.sorumlu} onFilter={v => setCF('sorumlu', v)}
                  filterType="multi" filterOptions={sorumluOpts} preserveOptionOrder
                />}
                {columns.has('status') && <FilterableTH label="Durum" style={{ minWidth: 112 }}
                  sortKey={sortDirFor('status')} onSort={setSortFor('status')}
                  filter={colFilter.status} onFilter={v => setCF('status', v)}
                  filterType="multi" filterOptions={statusOpts}
                />}
                {columns.has('priority') && <FilterableTH label="Öncelik" style={{ minWidth: 72 }}
                  sortKey={sortDirFor('priority')} onSort={setSortFor('priority')}
                  filter={colFilter.priority} onFilter={v => setCF('priority', v)}
                  filterType="multi" filterOptions={priorityOpts}
                />}
                {columns.has('progress') && <FilterableTH label="İlerleme" style={{ minWidth: 84 }}
                  sortKey={sortDirFor('progress')} onSort={setSortFor('progress')}
                  filter={colFilter.progress} onFilter={v => setCF('progress', v)}
                  filterType="number" numericMin={0} numericMax={100} numericUnit="%"
                />}
                {columns.has('plannedStart') && <DateFilterableTH label="Başlangıç" style={{ minWidth: 96 }}
                  sortKey={sortDirFor('plannedStart')} onSort={setSortFor('plannedStart')}
                  filter={colFilter.plannedStart} onFilter={v => setCF('plannedStart', v)}
                />}
                {columns.has('plannedFinish') && <DateFilterableTH label="Bitiş" style={{ minWidth: 88 }}
                  sortKey={sortDirFor('plannedFinish')} onSort={setSortFor('plannedFinish')}
                  filter={colFilter.plannedFinish} onFilter={v => setCF('plannedFinish', v)}
                />}
                {columns.has('targetFinish') && <DateFilterableTH label="Termin" style={{ minWidth: 86 }}
                  sortKey={sortDirFor('targetFinish')} onSort={setSortFor('targetFinish')}
                  filter={colFilter.targetFinish} onFilter={v => setCF('targetFinish', v)}
                />}
                {!compact && <th className="tasks-actions-col" aria-label="İşlemler" />}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={columns.size + 3} className="empty">Eşleşen görev bulunamadı.</td></tr>
              )}
              {paged.rows.map((t, idx) => {
                const today_ = parseDate(todayKey);
                const overdue = t.status !== 'done' && t.targetFinish && diffDays(t.targetFinish, today_) < 0;
                const prog = taskProgressValue(t);
                const deleteAccess = resolveTaskDeleteAccess(taskMutationState, t.id);
                return (
                  <tr key={t.id} data-task-id={t.id} aria-current={t.id === openTaskId ? 'true' : undefined} onClick={() => onOpenTask(t)} style={{ cursor: 'pointer' }}>
                    {/* Seçim kutusu satır tıklamasını YUTAR: kutuyu işaretlemek
                        görev panelini açmaz. */}
                    <td className="tasks-select-cell" onClick={(e) => e.stopPropagation()}>
                      <RowSelectionCheckbox task={t} selection={taskSelection} />
                    </td>
                    <td className="muted tabular tasks-index-cell">{paged.start + idx + 1}</td>
                    {columns.has('proje') && (
                      <td>
                        <div className="tasks-project">
                          <i style={{ background: projectColorVar(t.proje) }} aria-hidden="true" />
                          <span>{t.proje}</span>
                          {t.projectCode && <small>{t.projectCode}</small>}
                        </div>
                      </td>
                    )}
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {t.milestone && <Icons.Diamond size={10} style={{ color: projectColorVar(t.proje) }} />}
                        {/* Başlık odaklanabilir bir düğmedir: görev, satıra tıklamadan
                            klavyeyle de açılır. */}
                        <button type="button" className="tasks-open" onClick={(e) => { e.stopPropagation(); onOpenTask(t); }}>{t.task}</button>
                        {/* Seri şablonu kuralı taşır; yinelemeler şablona bağlıdır. */}
                        {t.recurrence && (
                          <span className="recurrence-badge" title={describeRecurrenceRule(t.recurrence)}>
                            <Icons.Clock size={9} /> Seri
                          </span>
                        )}
                        {t.recurrenceParentId && (
                          <span className="recurrence-badge" title="Tekrar serisinden üretilmiş yineleme">
                            <Icons.Clock size={9} /> Tekrar
                          </span>
                        )}
                      </div>
                      {compact && !columns.has('proje') && (
                        <small className="tasks-open-project"><i style={{ background: projectColorVar(t.proje) }} aria-hidden="true" />{t.proje}</small>
                      )}
                    </td>
                    {columns.has('keyword') && <td><TaskKeyword task={t} /></td>}
                    {columns.has('sorumlu') && <td><AvatarStack names={t.sorumlu || []} personIds={t.assigneeIds} people={t.assigneeAvatarIdentities} max={3} size="sm" /></td>}
                    {columns.has('status') && <td><StatusPill task={t} referenceDay={today_} /></td>}
                    {columns.has('priority') && <td><PriorityLabel value={t.priority} /></td>}
                    {columns.has('progress') && (
                      <td>
                        <div className="row" style={{ gap: 6, minWidth: 70 }}>
                          <div className="bar-track" style={{ flex: 1, height: 4 }}>
                            <div className="bar-fill" style={{ width: `${prog}%`, background: prog === 100 ? 'var(--status-done)' : projectColorVar(t.proje) }} />
                          </div>
                          <span className="tabular" style={{ fontSize: 11, minWidth: 28, textAlign: 'right', color: 'var(--text-muted)' }}>{prog}%</span>
                        </div>
                      </td>
                    )}
                    {columns.has('plannedStart') && <td className="muted tabular tasks-date-cell"><TaskDate task={t} field="plannedStart" /></td>}
                    {columns.has('plannedFinish') && <td className="muted tabular tasks-date-cell"><TaskDate task={t} field="plannedFinish" /></td>}
                    {columns.has('targetFinish') && <td className="tabular tasks-date-cell" style={{ color: overdue ? 'var(--status-overdue-ink)' : 'var(--text-muted)', fontWeight: overdue ? 600 : 500 }}>{fmt(t.targetFinish)}</td>}
                    {/* Eylem sütunu sağa YAPIŞIKTIR: yazı tipi büyütülüp tablo
                        yatay kaydırmaya girdiğinde bile posta ve silme düğmeleri
                        görünür kalır. */}
                    {!compact && <td className="tasks-actions-cell">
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
      </div>
      <TaskTablePagination showDateLegend page={paged.page} pageCount={paged.pageCount} setPage={paged.setPage} />
    </div>
  );
}
