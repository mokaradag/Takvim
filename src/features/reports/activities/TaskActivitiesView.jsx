'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../components/icons.jsx';
import { DateInput } from '../../../components/DateInput.jsx';
import { SearchableSelect } from '../../../components/SearchableSelect.jsx';
import { useTodayKey } from '../../../hooks/useTodayKey.js';
import { DEFAULT_CALENDAR } from '../../../scheduling/calendars/index.js';
import { useReportDetailRevision, useReportScope, useAllTasks, useTaskActions } from '../../../state/hooks/index.js';
import { applyOrgSelection, createEmptyOrgFilter, orgLevelOptions } from '../../../domain/organization/organizationHierarchy.js';
import { TaskOrganizationFilterControls } from '../../tasks/TaskOrganizationFilterControls.jsx';
import { TaskTablePagination } from '../../tasks/TaskTablePagination.jsx';
import { ActivityFlow } from './ActivityFlow.jsx';
import { ActivityLedger } from './ActivityLedger.jsx';
import { ACTIVITY_KINDS } from './activityModel.js';
import { TaskHistoryPanel } from './TaskHistoryPanel.jsx';
import { useTaskActivities } from './useTaskActivities.js';

const INITIAL = { period: 'today', scope: '', from: '', to: '', person: '', projectId: '', taskText: '', kind: '', page: 0, ...createEmptyOrgFilter() };
const PERIODS = [{ value: 'today', label: 'Bugün' }, { value: 'yesterday', label: 'Dün' }, { value: 'week', label: 'Son 7 gün' }, { value: 'custom', label: 'Özel tarih/aralık' }];
const KINDS = [{ value: '', label: 'Tümü', Icon: Icons.List }, ...Object.entries(ACTIVITY_KINDS).map(([value, kind]) => ({ value, label: kind.filter, Icon: kind.Icon }))];
const TASK_TEXT_LIMIT = 200;
const OPEN_FAILED = 'Görev açılamadı. Bir süre sonra görevi açmayı yeniden deneyin.';

function FilterSelect({ label, icon: Icon, value, onChange, children }) {
  return (
    <label className="activity-select">
      <Icon size={14} aria-hidden="true" />
      <select className="input" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
    </label>
  );
}

/**
 * Görev Hareketleri: kim, neyi, ne zaman değiştirdi. `view` Akış ya da Defter'dir; ikisi de aynı sorguyu
 * çizer. Süzgeçler `filterSlot` verilince Raporlar şeridinde, sekmelerin yanında durur.
 */
export function TaskActivitiesView(props) {
  const { owner, key } = useReportScope();
  const region = useRef(null);
  return <ActivityScope key={owner} accessKey={key} region={region} {...props} />;
}

function ActivityScope({ region, accessKey, ...props }) {
  const tasks = useAllTasks();
  const [history, setHistory] = useState(null);
  const revision = useReportDetailRevision(history && new Set([history.task.taskId]));
  const [query, setQuery] = useState(INITIAL);
  const [lastRevision, setLastRevision] = useState(revision);
  if (lastRevision !== revision) {
    setLastRevision(revision);
    setHistory(null);
    setQuery({ ...query, person: '', projectId: '', ...createEmptyOrgFilter(), page: 0 });
  }
  return <ActivityResults key={revision} {...props} region={region} history={history} setHistory={setHistory}
    refreshKey={`${accessKey}:${tasks?.length}`} query={query} setQuery={setQuery} />;
}

function ActivityResults({ active = true, view = 'akis', filterSlot = null, query, setQuery, region, history, setHistory, refreshKey }) {
  const [openError, setOpenError] = useState(null);
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const { openTask } = useTaskActions();
  const textTooLong = query.taskText.trim().length > TASK_TEXT_LIMIT;
  const rangeMissing = query.period === 'custom' && !(query.from && query.to);
  const { data, options, loading, loaded, error, actual, refresh, denied } = useTaskActivities(query, active && !textTooLong && !rangeMissing, { todayKey, refreshKey });
  useLayoutEffect(() => {
    if (denied) setHistory(null);
  }, [denied, setHistory]);
  useEffect(() => {
    if (denied) {
      setQuery(INITIAL);
    } else if (loaded) {
      const person = query.person && !options.people.some((p) => p.id === query.person);
      const project = query.projectId && !options.projects.some((p) => p.id === query.projectId);
      if (person || project) setQuery((old) => ({ ...old, person: person ? '' : old.person, projectId: project ? '' : old.projectId, page: 0 }));
    }
  }, [denied, loaded, options, query.person, query.projectId, setQuery]);
  const change = (key, value) => setQuery((current) => ({ ...current, [key]: value, page: 0 }));

  if (!actual) {
    return (
      <div className="activity-demo" data-tour="sayfa.kapali">
        <Icons.History size={22} aria-hidden="true" />
        <p>Görev hareketleri Gerçek Sistem verilerinden gösterilir.</p>
      </div>
    );
  }

  const organization = { selection: query,
    directorateOptions: orgLevelOptions(options.people, 'directorate', query),
    departmentOptions: orgLevelOptions(options.people, 'department', query),
    unitOptions: orgLevelOptions(options.people, 'unit', query),
    selectLevel: (level, value) => setQuery((current) => ({ ...current, ...applyOrgSelection(current, level, value), page: 0 })) };
  const scope = query.scope || data.scope || '';
  const team = scope === 'team';
  const changePeriod = (period) => setQuery((current) => ({
    ...current, period, page: 0, from: current.from || data.range?.from || todayKey, to: current.to || data.range?.to || todayKey
  }));
  const people = [{ value: '', label: 'Tüm kişiler', icon: <Icons.Users size={14} /> }, ...options.people.map((person) => ({ value: person.id, label: person.name, description: person.id }))];
  const projects = [{ value: '', label: 'Tüm projeler', icon: <Icons.Briefcase size={14} /> }, ...options.projects.map((project) => ({ value: project.id, label: project.name, description: project.code }))];
  const filtered = Object.keys(INITIAL).some((key) => key !== 'page' && query[key] !== INITIAL[key]);
  const openFromHistory = async (taskId) => {
    setOpenError(null);
    try {
      const result = await openTask(taskId);
      if (result?.ok !== false) return true;
      if (!result.cancelled) setOpenError(OPEN_FAILED);
    } catch { setOpenError(OPEN_FAILED); }
  };

  // Hareketler sunucuda sayfalanır: Defter başlıkları yukarıdaki süzgeçlerle aynı
  // sorguyu yazar. Görev adı görünen sayfada değil bütün dönemde aranır.
  const column = (key, label, choices) => ({ key, label, control: { value: query[key], options: choices, onChange: (value) => change(key, value || '') } });
  const columns = [
    {
      key: 'period', label: 'Tarih / Saat',
      // Varsayılan dönem süzgeç sayılmaz; "Temizle" ona döner.
      control: {
        value: query.period === INITIAL.period ? '' : query.period,
        options: PERIODS.map((item) => (item.value === INITIAL.period ? { ...item, value: '' } : item)),
        onChange: (value) => changePeriod(value || INITIAL.period)
      }
    },
    column('person', 'Güncelleyen', people),
    column('projectId', 'Proje', projects),
    { key: 'taskText', label: 'Görev', control: { type: 'text', value: query.taskText, onChange: (value) => change('taskText', value || '') } },
    column('kind', 'Tür', KINDS)
  ];

  const filters = (
    <div className="activity-filters" data-tour="hareket.suzgec">
      <FilterSelect label="Dönem" icon={Icons.Calendar} value={query.period} onChange={changePeriod}>
        {PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </FilterSelect>
      {query.period === 'custom' && (
        <div className="date-range-custom">
          <DateInput value={query.from} onChange={(value) => change('from', value)} ariaLabel="Hareket başlangıç tarihi" />
          <span className="date-range-dash">—</span>
          <DateInput value={query.to} onChange={(value) => change('to', value)} ariaLabel="Hareket bitiş tarihi" />
        </div>
      )}
      <FilterSelect label="Kapsam" icon={Icons.Layers} value={scope} onChange={(value) => change('scope', value)}>
        {!scope && <option value="">Yetkili kapsam</option>}
        {data.canViewTeam && <option value="team">Ekibim</option>}
        <option value="visible">Görünür görevler</option>
        <option value="mine">Benim hareketlerim</option>
      </FilterSelect>
      <label className="activity-select activity-search" data-tour="hareket.ara">
        <Icons.Search size={14} aria-hidden="true" />
        <input
          type="search"
          className="input"
          aria-label="Görev adına göre ara"
          placeholder="Görev ara…"
          value={query.taskText}
          onChange={(event) => change('taskText', event.target.value)}
        />
      </label>
      <SearchableSelect compact ariaLabel="Güncelleyen kişi" value={query.person} onChange={(value) => change('person', value)} searchPlaceholder="Kişi ara" options={people} />
      <SearchableSelect compact ariaLabel="Hareket projesi" value={query.projectId} onChange={(value) => change('projectId', value)} searchPlaceholder="Proje ara" options={projects} />
      <TaskOrganizationFilterControls organization={organization} compact />
    </div>
  );

  const { summary } = data;
  const state = loaded ? `${summary.tasks} görev, ${summary.people} ${team ? 'ekip üyesi' : 'kişi'}, ${summary.completed} tamamlanan görev`
    : error ? 'Hareketler okunamadı'
      : textTooLong ? 'Görev süzgeci çok uzun'
        : rangeMissing ? 'Başlangıç ve bitiş tarihini seçin' : 'Hareketler okunuyor';
  const openHistory = (task, anchor) => { setOpenError(null); setHistory({ task, anchor }); };
  return (
    <div className="task-activities-view">
      {filterSlot ? createPortal(filters, filterSlot) : filters}
      <div className="board-head">
        <div aria-live="polite" aria-busy={loading}>
          <h2>{loaded ? data.total : '—'} hareket</h2>
          <p>{state}. Saatler Türkiye saatidir.</p>
        </div>
        {filtered && (
          <button type="button" className="btn ghost sm" onClick={() => setQuery({ ...INITIAL })}>
            <Icons.Close size={12} aria-hidden="true" /> Filtreleri Temizle
          </button>
        )}
        <div className="seg" data-tour="hareket.tur" role="group" aria-label="Hareket türü">
          {KINDS.map(({ value, label, Icon }) => (
            <button key={value} type="button" className={query.kind === value ? 'active' : ''} aria-pressed={query.kind === value} onClick={() => change('kind', value)}>
              <Icon size={13} aria-hidden="true" />{label}
            </button>
          ))}
        </div>
        <button type="button" className="btn ghost sm" data-tour="hareket.yenile" onClick={refresh} disabled={loading}><Icons.Refresh size={13} aria-hidden="true" /> Yenile</button>
      </div>
      {textTooLong && <p role="alert">Görev süzgeci en fazla {TASK_TEXT_LIMIT} karakter olabilir.</p>}
      {(error || openError) && <p className="schedule-modal-error" role="alert">{error || openError}</p>}
      <div ref={region} className="activity-scroll" tabIndex={0} role="region" aria-label="Görev hareketleri" aria-busy={loading}>
        {view === 'defter'
          ? <ActivityLedger items={data.items} columns={columns} onOpenHistory={openHistory} />
          : <ActivityFlow items={data.items} todayKey={todayKey} onOpenHistory={openHistory} />}
        {loading && <p className="requests-empty" role="status">Görev hareketleri yükleniyor…</p>}
        {loaded && !data.items.length && <p className="requests-empty">{team ? 'Seçilen dönemde ekibiniz tarafından yapılan bir görev değişikliği bulunmuyor.' : 'Seçilen dönemde görünür görevlerinizde bir değişiklik bulunmuyor.'}</p>}
      </div>
      <TaskTablePagination page={data.page} pageCount={Math.max(1, Math.ceil(data.total / data.pageSize))} label="Hareket sayfaları"
        setPage={(update) => setQuery((current) => ({ ...current, page: typeof update === 'function' ? update(data.page) : update }))} />
      {history && <TaskHistoryPanel region={region} task={history.task} anchor={history.anchor} todayKey={todayKey} openError={openError} onOpenTask={openFromHistory} onClose={() => setHistory(null)} />}
    </div>
  );
}
