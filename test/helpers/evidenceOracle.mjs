/**
 * Bilgin ICE-3 — bağımsız kanıt kâhini (yalnızca sınama aracı; üretim kodu değildir).
 *
 * Kâhin üretim modüllerini KULLANMAZ: görünürlüğü, kapsamı, durum ve termin anlamlarını ve her ölçünün görev kümesini ham
 * sentetik satırlardan (görevler, atamalar, projeler, yönetim kapsamı, proje erişimi) kendi kurallarıyla hesaplar. Böylece aynı
 * büyüklükte iki farklı nüfusun karışması, daha geniş bir nüfusun yerine konması ya da kart satırlarının nüfusa ait olmaması
 * üretimin kendi hesabından bağımsız olarak yakalanır.
 *
 * Doğal dil yorumlanmaz: kâhin yanıt metnini okumaz. Girdileri araç çağrısının yapısal süzgeçleri, kanıt yükündeki alan yolları,
 * satır kimlikleri ve kart tanımlayıcısının yapısal alanlarıdır.
 *
 * Kapsanmayan alanlar (ör. saat bütçesi, gecikme yaşlandırma kovası, metin araması) "kapsam dışı" olarak AYRICA sayılır; doğru ya
 * da yanlış sayılmaz.
 */
const DAY_MS = 86400000;
const PREVIEW_PER_SET = 30;
const PREVIEW_TASK_BUDGET = 400;
const POPULATION_SET_LIMIT = 240;
const PEOPLE_PER_CARD = 30;
const ASSIGNEES_PER_ITEM = 4;
const TEXT_LIMIT = 160;
const assigneeNames = new Intl.Collator('tr-TR', { sensitivity: 'base' });
const statusOf = (status) => {
  if (status === 'done' || status === 'completed' || status === 'cancelled') return 'done';
  if (status === 'in_progress' || status === 'in-progress' || status === 'blocked') return 'in_progress';
  return 'todo';
};
const PRIORITY_LABELS = new Map([['critical', 'Kritik'], ['high', 'Yüksek'], ['medium', 'Orta'], ['low', 'Düşük']]);
function priorityOf(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return PRIORITY_LABELS.has(key) ? key : 'medium';
}
const day = (value) => (value ? String(value).slice(0, 10) : null);
const addDays = (value, days) => new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const progressOf = (value) => {
  if (value == null || value === '') return null;
  const percent = Number(value);
  return Number.isSafeInteger(percent) && percent >= 0 && percent <= 100 ? percent : null;
};
const lower = (value) => (value == null ? null : String(value).toLowerCase());
const isActive = (row) => row.IsActive === undefined || row.IsActive === true || row.IsActive === 1;
/** Türkiye günü (UTC+3; yaz saati uygulanmaz). */
const istanbulDay = (instant) => {
  const time = Date.parse(instant);
  return Number.isFinite(time) ? new Date(time + 3 * 3600000).toISOString().slice(0, 10) : null;
};

/** Kart metni için kâhinin kendi temizliği: denetim ve yön karakterleri boşluk olur, boşluklar daraltılır. */
export function oracleText(value, max = TEXT_LIMIT) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\p{Cc}\p{Bidi_Control}\p{Surrogate}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return clipText(text, max) || null;
}

function clipText(text, max) {
  if (text.length <= max) return text;
  let prefix = '';
  for (const point of text) {
    if (prefix.length + point.length >= max) break;
    prefix += point;
  }
  return `${prefix.trimEnd()}…`;
}

/**
 * Kullanıcının görebildiği görevler ve görev başına bağımsız olgular.
 * @returns {{ today, sicil, tasks: Map<string, object>, team: (level?: string) => Set<number>, managed: Set<number>, people: Map<number, object>, projects: Map<string, object> }}
 */
export function oracleView({ seed, sicil, today }) {
  const projects = new Map(seed.projects.map((project) => [lower(project.ProjectId), project]));
  const people = new Map((seed.people || []).map((person) => [person.Sicil, person]));
  const management = (seed.executiveScope || []).filter((row) => row.ManagerSicil === sicil && row.EmployeeSicil !== sicil);
  const managed = new Set(management.map((row) => row.EmployeeSicil));
  const assignments = new Map();
  for (const row of seed.taskAssignees || []) {
    const key = lower(row.TaskId);
    if (!assignments.has(key)) assignments.set(key, []);
    if (!assignments.get(key).includes(row.Sicil)) assignments.get(key).push(row.Sicil);
  }
  const grants = new Set((seed.projectAccess || []).filter((row) => isActive(row) && row.Sicil === sicil
    && ['FULL', 'READ'].includes(row.AccessLevel)).map((row) => lower(row.ProjectId)));
  const corporate = new Set((seed.corporateProjectAccess || []).filter((row) => row.Sicil === sicil).map((row) => row.ProjectCode));
  const canReadProject = (project) => Boolean(seed.systemAdminSicils?.includes(sicil) || grants.has(lower(project.ProjectId))
    || (project.SourceType === 'MANUAL' && project.LeadSicil === sicil)
    || (project.SourceType === 'CORPORATE' && corporate.has(project.ProjectCode)));
  const tasks = new Map();
  for (const task of seed.tasks) {
    const project = projects.get(lower(task.ProjectId));
    const assignees = assignments.get(lower(task.TaskId)) || [];
    const readable = Boolean(project && isActive(project) && canReadProject(project));
    if (!project || !isActive(project) || !(readable || task.CreatedBySicil === sicil
      || assignees.includes(sicil) || assignees.some((person) => managed.has(person)))) continue;
    const status = statusOf(task.Status);
    const due = day(task.TargetFinish);
    const open = status !== 'done';
    const overdue = open && Boolean(due) && due < today;
    tasks.set(lower(task.TaskId), Object.freeze({
      id: lower(task.TaskId), title: task.Title, projectId: lower(task.ProjectId), projectName: project.ProjectName, projectCode: project.ProjectCode,
      readable, identityBase: readable || task.CreatedBySicil === sicil, status, open, overdue, overdueDays: overdue ? daysBetween(due, today) : null, due,
      actualFinish: day(task.ActualFinish), finished: status === 'done' ? day(task.ActualFinish) : null,
      progress: progressOf(task.Progress), created: task.CreatedAt ? istanbulDay(task.CreatedAt) : null,
      milestone: Boolean(task.IsMilestone), priority: priorityOf(task.Priority), createdBy: task.CreatedBySicil ?? null,
      plannedHours: task.PlannedHours ?? null, spent: task.Spent ?? null, assignees: Object.freeze([...assignees])
    }));
  }
  const team = (level = null) => new Set(management.filter((row) => !level || (row.ScopeType || 'UNIT') === String(level).toUpperCase()).map((row) => row.EmployeeSicil));
  const visibleProjects = new Set([...projects].filter(([, project]) => isActive(project) && canReadProject(project)).map(([id]) => id));
  for (const task of tasks.values()) visibleProjects.add(task.projectId);
  return Object.freeze({ today, sicil, tasks, team, managed, people, projects, visibleProjects });
}

/** Ölçü yüklemleri (bağımsız tanımlar). */
const METRICS = Object.freeze({
  total: () => true,
  count: () => true,
  tasks: () => true,
  todo: (task) => task.status === 'todo',
  inProgress: (task) => task.status === 'in_progress',
  done: (task) => task.status === 'done',
  open: (task) => task.open,
  openTasks: (task) => task.open,
  overdue: (task) => task.overdue,
  dueToday: (task, view) => task.open && task.due === view.today,
  dueNext7Days: (task, view) => task.open && Boolean(task.due) && task.due >= view.today && task.due <= addDays(view.today, 6),
  dueNext30Days: (task, view) => task.open && Boolean(task.due) && task.due >= view.today && task.due <= addDays(view.today, 29),
  openWithoutTargetFinish: (task) => task.open && !task.due,
  doneWithoutActualFinish: (task) => task.status === 'done' && !task.finished,
  milestonesOpen: (task) => task.open && task.milestone,
  tasksWithPlannedHours: (task) => task.plannedHours != null,
  unassigned: (task) => task.assignees.length === 0
});

export const ORACLE_METRICS = Object.freeze(Object.keys(METRICS));
const metricFor = (key) => Object.hasOwn(METRICS, key) ? METRICS[key] : null;
const DEADLINES = new Map([
  ['overdue', METRICS.overdue],
  ['due_today', METRICS.dueToday],
  ['due_next_7_days', METRICS.dueNext7Days],
  ['due_next_30_days', METRICS.dueNext30Days],
  ['no_target_finish', METRICS.openWithoutTargetFinish]
]);
const DATE_FIELDS = new Map([['targetFinish', 'due'], ['actualFinish', 'actualFinish'], ['createdAt', 'created']]);

function disclosedAssignees(task, view) {
  return task.assignees.filter(sicil => task.identityBase || sicil === view.sicil || view.managed.has(sicil));
}

export function knownAssignees(task, view) {
  const people = disclosedAssignees(task, view).flatMap(sicil => {
    const raw = view.people.get(sicil)?.DisplayName?.trim();
    if (raw === String(sicil)) return [];
    const name = oracleText(raw);
    return name ? [{ sicil, name, raw }] : [];
  });
  return people.sort((a, b) => assigneeNames.compare(a.raw, b.raw) || a.sicil - b.sicil);
}

/** Distinct identities with at least one visible open assignment, excluding undisclosed co-assignees. */
export function oraclePeopleCount(view) {
  return new Set([...view.tasks.values()].filter(task => task.open).flatMap(task => knownAssignees(task, view).map(person => person.sicil))).size;
}

/** Yapısal süzgeç ve ölçüden bağımsız görev kimliği kümesi; kâhinin kapsamadığı süzgeçte `null`. */
export function oraclePopulation(view, filters, metric) {
  const scope = oracleScope(view, filters);
  const predicate = metricFor(metric);
  return scope && predicate ? ids(scope.filter((task) => predicate(task, view))) : null;
}

/**
 * Araç süzgeçlerinin bağımsız kapsamı (görev araması, görev özeti ve iş yükü süzgeç adlarıyla).
 * `null`: kâhinin kapsamadığı bir süzgeç (metin araması, İKY düğümü, önceki sonuç, açıklama) var.
 */
export function oracleScope(view, filters = {}) {
  if ((filters.text && String(filters.text).trim()) || filters.wbsId || filters.previousResult || filters.hasDescription) return null;
  const team = view.team(filters.teamLevel || null);
  const assignee = filters.assignee || 'any';
  const statuses = filters.statuses?.length ? filters.statuses : filters.status?.length ? filters.status : null;
  const priorities = filters.priorities ?? filters.priority;
  const dateField = DATE_FIELDS.get(filters.dateField ?? (filters.dateFrom || filters.dateTo ? 'targetFinish' : null));
  const deadline = DEADLINES.get(filters.deadline);
  if ((filters.dateField && !dateField) || (filters.deadline && !deadline)) return null;
  return [...view.tasks.values()].filter((task) => {
    if (filters.projectId && task.projectId !== lower(filters.projectId)) return false;
    if (filters.createdByMe && task.createdBy !== view.sicil) return false;
    if (filters.milestone != null && task.milestone !== Boolean(filters.milestone)) return false;
    if (priorities?.length && !priorities.includes(task.priority)) return false;
    if (assignee === 'me' && !task.assignees.includes(view.sicil)) return false;
    if (assignee === 'team' && !task.assignees.some((person) => team.has(person))) return false;
    if (assignee === 'unassigned' && task.assignees.length) return false;
    if (filters.personSicil != null) {
      if (!task.assignees.includes(filters.personSicil)) return false;
      if (!(task.readable || task.createdBy === view.sicil || filters.personSicil === view.sicil || view.managed.has(filters.personSicil))) return false;
    }
    if (statuses && !statuses.includes(task.status)) return false;
    if (deadline && !deadline(task, view)) return false;
    if (dateField) {
      const value = task[dateField];
      if (!value || (dateField === 'actualFinish' && value > view.today)
        || (filters.dateFrom && value < filters.dateFrom) || (filters.dateTo && value > filters.dateTo)) return false;
    }
    return true;
  });
}

const ids = (tasks) => new Set(tasks.map((task) => task.id));

const EXCLUSIVE = Object.freeze({
  status: (task, value) => task.status === value,
  project: (task, value) => task.projectId === lower(value),
  priority: (task, value) => task.priority === value
});

/**
 * Grup satırının bağımsız üyelik yüklemi (yalnızca birbirini dışlayan ya da kimliği açık gruplamalar). Kesik listenin "diğer"
 * satırı birbirini dışlayan gruplamada listelenen grupların dışında kalan görevlerdir; örtüşen gruplamada kapsam dışıdır.
 */
function groupPredicate(groupBy, key, groups, view, filters) {
  const value = String(key);
  const isMember = Object.hasOwn(EXCLUSIVE, groupBy) ? EXCLUSIVE[groupBy] : null;
  if (isMember) {
    if (value !== 'other') return (task) => isMember(task, value);
    const listed = groups.filter((group) => String(group.key) !== 'other').map((group) => String(group.key));
    return (task) => !listed.some((item) => isMember(task, item));
  }
  const team = filters.assignee === 'team' ? view.team(filters.teamLevel || null) : null;
  if (groupBy === 'assignee') {
    const match = /^sicil:(\d+)$/.exec(value);
    if (match) {
      const sicil = Number(match[1]);
      return (task) => (!team || team.has(sicil)) && knownAssignees(task, view).some(person => person.sicil === sicil);
    }
    if (Object.hasOwn(ASSIGNMENT_LABELS, value)) return task => assigneeGroupKeys(task, view, team).some(([key]) => key === value);
  }
  if (['unit', 'department'].includes(groupBy) && value.startsWith('org:')) {
    return (task) => knownAssignees(task, view).some(({ sicil }) => (!team || team.has(sicil))
      && organizationKey(view.people.get(sicil), groupBy) === value);
  }
  return null;
}

/**
 * Kayıtlı alanın beklenen görev kümesi. `{ ids: Set }` ya da `{ uncovered: neden }`.
 * `entry`: kanıt defteri girdisi (araç, yük, kayıt); `view`: bağımsız görünüm.
 */
export function expectedPopulation(entry, field, view, args) {
  const data = entry.payload?.data || {};
  const filters = args ?? data.filters ?? {};
  const path = field.replace(/\.\d+/g, '.*');
  switch (entry.tool) {
    case 'rota_task_analytics':
      return analyticsPopulation(field, data, view, filters, args ? args.groupBy : data.groupBy) || { uncovered: path };
    case 'rota_workload_summary':
      return workloadPopulation(field, data, view, filters) || { uncovered: path };
    case 'rota_portfolio_summary':
      return portfolioPopulation(field, data, view, filters) || { uncovered: path };
    default: return { uncovered: entry.tool };
  }
}

function analyticsPopulation(field, data, view, filters, groupBy) {
  const base = oracleScope(view, filters);
  if (!base) return { uncovered: 'süzgeç' };
  if (field === 'totalCount' || field === 'data.totals.total') return { ids: ids(base) };
  let match = /^data\.totals\.([A-Za-z0-9]+)$/.exec(field);
  if (match && metricFor(match[1])) return { ids: ids(base.filter((task) => metricFor(match[1])(task, view))) };
  match = /^data\.groups\.(\d+)\.(count|open|overdue|done)$/.exec(field);
  if (match) {
    const group = data.groups?.[Number(match[1])];
    if (groupBy === 'date_month' && group && /^\d{4}-\d{2}$/u.test(group.key)) {
      const field = DATE_FIELDS.get(filters.dateField || 'targetFinish');
      return { ids: ids(base.filter(task => task[field]?.slice(0, 7) === group.key && metricFor(match[2])(task, view))) };
    }
    const inGroup = group ? groupPredicate(groupBy, group.key, data.groups, view, filters) : null;
    if (!inGroup) return { uncovered: `grup:${groupBy}` };
    return { ids: ids(base.filter((task) => inGroup(task) && metricFor(match[2])(task, view))) };
  }
}

function workloadPopulation(field, data, view, filters) {
  const team = filters.assignee === 'team';
  const base = oracleScope(view, { ...filters, statuses: ['todo', 'in_progress'] });
  if (!base) return { uncovered: 'süzgeç' };
  if (field === 'data.openTaskCount') return { ids: ids(base) };
  if (field === 'data.unassignedOpenTasks') return { ids: ids(base.filter((task) => !task.assignees.length)) };
  const match = /^data\.people\.(\d+)\.([A-Za-z0-9]+)$/.exec(field);
  const person = match ? data.people?.[Number(match[1])] : null;
  if (person && metricFor(match[2])) {
    const members = team ? view.team(filters.teamLevel || null) : null;
    if (members && !members.has(person.sicil) || filters.personSicil != null && filters.personSicil !== person.sicil) return { invalid: 'kapsam dışı kişi' };
    return { ids: ids(base.filter((task) => knownAssignees(task, view).some(assignee => assignee.sicil === person.sicil) && metricFor(match[2])(task, view))) };
  }
}

function portfolioPopulation(field, data, view, filters) {
  const rows = data.projects || [];
  const eligible = portfolioProjectIds(view, filters);
  let match = /^data\.projects\.(\d+)\.tasks\.([A-Za-z0-9]+)$/.exec(field);
  if (match) {
    const project = rows[Number(match[1])];
    if (!project || !metricFor(match[2])) return { uncovered: field.replace(/\.\d+/g, '.*') };
    if (!eligible.has(lower(project.projectId))) return { invalid: 'kapsam dışı proje' };
    return { ids: ids([...view.tasks.values()].filter((task) => task.projectId === lower(project.projectId) && metricFor(match[2])(task, view))) };
  }
  // Portföy toplamları sayfadaki projelerin değil, kaynağa uyan BÜTÜN görünür projelerin toplamıdır.
  match = /^data\.totals\.([A-Za-z0-9]+)$/.exec(field);
  if (match && metricFor(match[1])) {
    return { ids: ids([...view.tasks.values()].filter((task) => eligible.has(task.projectId)
      && metricFor(match[1])(task, view))) };
  }
}


/**
 * Canlı nüfus kaydının bağımsız denetimi. Her kayıtlı küme için: büyüklük = beklenen kümenin büyüklüğü, önizleme kimlikleri
 * beklenen kümenin alt kümesi ve tam nüfus gösteriliyorsa birebir aynı. Döner: `{ checked, uncovered: Map, problems: [] }`.
 */
const ANALYTICS_TOTALS = ['total', 'todo', 'inProgress', 'done', 'open', 'overdue', 'dueToday', 'dueNext7Days',
  'openWithoutTargetFinish', 'doneWithoutActualFinish', 'milestonesOpen'];
const WORKLOAD_FIELDS = ['openTasks', 'inProgress', 'overdue', 'dueNext7Days', 'tasksWithPlannedHours'];
const PORTFOLIO_FIELDS = ['total', 'todo', 'inProgress', 'done', 'open', 'overdue', 'dueNext7Days', 'openWithoutTargetFinish', 'milestonesOpen'];
const GROUP_FIELDS = ['count', 'open', 'overdue', 'done'];

function populationFields(entry) {
  const data = entry.payload?.data || {};
  switch (entry.tool) {
    case 'rota_task_analytics':
      return ['totalCount', ...ANALYTICS_TOTALS.map(field => `data.totals.${field}`),
        ...(data.groups || []).flatMap((_, index) => GROUP_FIELDS.map(field => `data.groups.${index}.${field}`))];
    case 'rota_workload_summary':
      return ['data.openTaskCount', 'data.unassignedOpenTasks',
        ...(data.people || []).flatMap((_, index) => WORKLOAD_FIELDS.map(field => `data.people.${index}.${field}`))];
    case 'rota_portfolio_summary':
      return [...['tasks', 'open', 'done', 'overdue', 'dueNext7Days', 'openWithoutTargetFinish'].map(field => `data.totals.${field}`),
        ...(data.projects || []).flatMap((_, index) => PORTFOLIO_FIELDS.map(field => `data.projects.${index}.tasks.${field}`))];
    default: return [];
  }
}

function fieldValue(payload, path) {
  return path.split('.').reduce((value, key) => value != null && Object.hasOwn(value, key) ? value[key] : undefined, payload);
}

function previewProblems(ids, expectedIds, rows) {
  const problems = [];
  const shown = ids.map(lower);
  const foreign = shown.filter((id) => !expectedIds.has(id));
  if (foreign.length) problems.push(`nüfusa ait olmayan önizleme satırı ${foreign.length}`);
  if (new Set(shown).size !== shown.length) problems.push(`yinelenen önizleme satırı`);
  // The global task budget can shorten even a small preview when many sets compete for rows.
  const previewSize = Math.min(PREVIEW_PER_SET, expectedIds.size);
  const retained = rows.size < PREVIEW_TASK_BUDGET ? previewSize
    : Math.min(previewSize, [...expectedIds].filter(id => rows.has(id) || rows.has(id.toUpperCase())).length);
  if (!shown.length || shown.length > previewSize || shown.length < retained) {
    problems.push(`tam önizleme nüfusu kapsamıyor`);
  }
  for (const id of shown) {
    const row = rows.get(id) || rows.get(id.toUpperCase());
    if (!row) problems.push(`önizleme satırı kayıtta yok`);
    else if (lower(row.taskId) !== id) problems.push(`önizleme anahtarı görev kimliğiyle uyuşmuyor`);
  }
  return problems;
}

function portfolioProjectIds(view, filters = {}) {
  const source = filters.source || 'all';
  const nonempty = filters.includeEmpty === false ? new Set([...view.tasks.values()].map(task => task.projectId)) : null;
  return new Set([...view.visibleProjects].filter(id => (!nonempty || nonempty.has(id))
    && (source === 'all' || view.projects.get(id).SourceType === source.toUpperCase())));
}

const STATUS_LABELS = { todo: 'Yapılacak', in_progress: 'Devam ediyor', done: 'Tamamlandı' };
const ASSIGNMENT_LABELS = { unassigned: 'Sorumlusuz', unresolved: 'Sorumlu kaydı çözülemiyor', undisclosed: 'Sorumlu bilgisi gösterilemiyor' };

function assigneeGroupKeys(task, view, team) {
  const visible = disclosedAssignees(task, view);
  const selected = knownAssignees(task, view).filter(person => !team || team.has(person.sicil));
  if (selected.length) return selected.map(person => ['sicil:' + person.sicil, person.name]);
  if (!task.assignees.length) return [['unassigned', ASSIGNMENT_LABELS.unassigned]];
  const unresolved = visible.some(sicil => !team || team.has(sicil));
  const key = unresolved ? 'unresolved' : 'undisclosed';
  return [[key, ASSIGNMENT_LABELS[key]]];
}

function partitionRows(tasks, groupBy, view, filters) {
  const team = filters.assignee === 'team' ? view.team(filters.teamLevel) : null;
  const partitions = new Map();
  for (const task of tasks) {
    const project = view.projects.get(task.projectId);
    const keys = groupBy === 'assignee' ? assigneeGroupKeys(task, view, team)
      : groupBy === 'status' ? [[task.status, STATUS_LABELS[task.status]]]
      : groupBy === 'priority' ? [[task.priority, PRIORITY_LABELS.get(task.priority)]]
      : [[task.projectId, oracleText(project.ProjectCode ? `${project.ProjectCode} · ${project.ProjectName}` : project.ProjectName)]];
    for (const [key, label] of keys) {
      if (!partitions.has(key)) partitions.set(key, { key, label, count: 0, open: 0, overdue: 0, done: 0 });
      const row = partitions.get(key);
      row.count += 1;
      row.open += Number(task.open);
      row.overdue += Number(task.overdue);
      row.done += Number(!task.open);
    }
  }
  return [...partitions.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'tr'));
}

// Read membership and ordering from the seed. Only a fully usable bounded team roster supplies zero rows.
function workload(view, filters) {
  const tasks = oracleScope(view, { ...filters, statuses: ['todo', 'in_progress'] });
  if (!tasks) return null;
  const team = filters.assignee === 'team' ? view.team(filters.teamLevel) : null;
  const name = sicil => {
    const raw = view.people.get(sicil)?.DisplayName?.trim();
    return raw === String(sicil) ? null : oracleText(raw, 120);
  };
  const people = new Map();
  for (const task of tasks) {
    for (const { sicil } of knownAssignees(task, view)) {
      if (team && !team.has(sicil) || filters.personSicil != null && sicil !== filters.personSicil) continue;
      if (!people.has(sicil)) people.set(sicil, { sicil, name: name(sicil), open: 0, overdue: 0, dueNext7Days: 0 });
      const person = people.get(sicil);
      person.open += 1;
      person.overdue += Number(task.overdue);
      person.dueNext7Days += Number(METRICS.dueNext7Days(task, view));
    }
  }
  const rosterComplete = !team || team.size <= 5000 && [...team].every(name);
  if (team && rosterComplete) {
    for (const sicil of team) if (!people.has(sicil)) people.set(sicil, { sicil, name: name(sicil), open: 0, overdue: 0, dueNext7Days: 0 });
  }
  const rows = [...people.values()].sort((a, b) => b.open - a.open || b.overdue - a.overdue
    || a.name.localeCompare(b.name, 'tr') || a.sicil - b.sicil);
  const complete = rosterComplete && tasks.every(task => (team || task.identityBase)
    && (!task.assignees.length || task.assignees.filter(sicil => (!team || team.has(sicil))
      && (filters.personSicil == null || sicil === filters.personSicil)).every(sicil => name(sicil))));
  return { rows, complete };
}

export function oracleWorkload(view, filters) {
  return workload(view, filters)?.rows ?? null;
}

export function oracleWorkloadComplete(view, filters) {
  return workload(view, filters)?.complete === true;
}

function sameOrder(actual, expected) {
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function portfolioPage(view, filters, sort) {
  const all = [...portfolioProjectIds(view, filters)].map(id => ({
    id, name: oracleText(view.projects.get(id).ProjectName), open: 0, overdue: 0, dueNext7Days: 0
  }));
  const byId = new Map(all.map(project => [project.id, project]));
  for (const task of view.tasks.values()) {
    const project = byId.get(task.projectId);
    if (!project) continue;
    for (const metric of ['open', 'overdue', 'dueNext7Days']) project[metric] += Number(METRICS[metric](task, view));
  }
  const metrics = {
    overdue_desc: ['overdue', 'open'], open_desc: ['open', 'overdue'], due_soon_desc: ['dueNext7Days', 'overdue'], name_asc: []
  }[sort];
  return all.sort((a, b) => {
    for (const metric of metrics) if (a[metric] !== b[metric]) return b[metric] - a[metric];
    return a.name.localeCompare(b.name, 'tr') || a.id.localeCompare(b.id);
  });
}

function pageMatches(payload, actual, expected, limit) {
  const page = expected.slice(0, limit);
  const clipped = page.length < expected.length;
  return sameOrder(actual, page) && payload.totalCount === expected.length && payload.returnedCount === page.length
    && payload.truncated === clipped && payload.complete === !clipped;
}

function groupShapeProblem(payload, view, filters, args) {
  const data = payload.data || {};
  const groupBy = args ? args.groupBy : data.groupBy;
  if (!['status', 'priority', 'project', 'assignee'].includes(groupBy)) return null;
  const tasks = oracleScope(view, filters);
  if (!tasks) return null;
  const rows = partitionRows(tasks, groupBy, view, filters);
  if (!Array.isArray(data.groups)) return 'grup bölümü eksik veya sırası yanlış';
  const limit = args ? args.limit ?? 10 : payload.truncated ? data.groups.length : rows.length;
  const clipped = rows.length > limit;
  const separate = groupBy === 'assignee';
  const shown = clipped ? (separate ? limit : limit - 1) : rows.length;
  const countsMatch = (actual, expected) => GROUP_FIELDS.every(field => actual?.[field] === expected[field]);
  const remaining = new Map(rows.map(row => [row.key, row]));
  const match = data.groups.length === (clipped ? limit : shown) && data.groups.slice(0, shown).every((group, index) => {
    const expected = remaining.get(group.key);
    const position = rows[index];
    return expected && expected.count === position.count && expected.label.localeCompare(position.label, 'tr') === 0
      && oracleText(group.label) === expected.label && countsMatch(group, expected) && remaining.delete(group.key);
  });
  const rest = [...remaining.values()];
  const tail = data.groups.at(-1);
  const otherMatches = !clipped || separate || tail?.key === 'other' && rest.length > 0
    && GROUP_FIELDS.every(field => tail[field] === rest.reduce((sum, row) => sum + row[field], 0));
  return match && otherMatches && data.groupCount === rows.length && payload.truncated === clipped && payload.complete === !clipped
    ? null : 'grup bölümü eksik veya sırası yanlış';
}

function workloadShapeProblem(payload, view, filters, args) {
  const expected = workload(view, filters);
  if (!expected) return null;
  const { rows: people, complete } = expected;
  const limit = args ? args.limit ?? 10 : payload.truncated ? payload.returnedCount : people.length;
  const actual = payload.data?.people;
  return Array.isArray(actual) && pageMatches(payload, actual.map(person => person.sicil), people.map(person => person.sicil), limit)
    && actual.every((person, index) => oracleText(person.name, 120) === people[index].name)
    && payload.data.populationComplete === (complete && people.length <= limit)
    ? null : 'iş yükü kişi sayfası, adları veya nüfus tamlığı yanlış';
}

function portfolioShapeProblem(payload, view, filters, args) {
  const data = payload.data || {};
  const sort = (args ? args.sort : data.sort) || 'overdue_desc';
  const projects = portfolioPage(view, filters, sort);
  const limit = args ? args.limit ?? 10 : payload.truncated ? payload.returnedCount : projects.length;
  const withOverdue = projects.filter(project => project.overdue > 0).length;
  return Array.isArray(data.projects) && data.sort === sort && data.totals?.projects === projects.length
    && data.totals.projectsWithOverdue === withOverdue
    && data.projects.every((project, index) => oracleText(project.name) === projects[index]?.name)
    && pageMatches(payload, data.projects.map(project => lower(project.projectId)), projects.map(project => project.id), limit)
    ? null : 'portföy proje sayfası eksik veya sırası yanlış';
}

const SHAPE_CHECKS = new Map([
  ['rota_task_analytics', groupShapeProblem],
  ['rota_workload_summary', workloadShapeProblem],
  ['rota_portfolio_summary', portfolioShapeProblem]
]);

export function registryProblems(entry, view, args) {
  const resultProblem = SHAPE_CHECKS.get(entry.tool)?.(entry.payload, view, args ?? entry.payload.data?.filters ?? {}, args);
  const problems = resultProblem ? [resultProblem] : [];
  const uncovered = new Map();
  let checked = 0;
  const population = entry.cardPopulation;
  const sets = population?.sets ?? new Map();
  if (args && entry.tool === 'rota_task_analytics' && (args.groupBy ?? null) !== (entry.payload.data?.groupBy ?? null)) {
    problems.push('istenen gruplama dönmedi');
  }
  for (const field of new Set([...populationFields(entry), ...sets.keys()])) {
    const set = sets.get(field);
    const expected = expectedPopulation(entry, field, view, args);
    if (expected.invalid) {
      problems.push(`${field}: ${expected.invalid}`);
      continue;
    }
    if (expected.uncovered) {
      if (set) uncovered.set(expected.uncovered, (uncovered.get(expected.uncovered) || 0) + 1);
      continue;
    }
    const value = fieldValue(entry.payload, field);
    if (value !== expected.ids.size) problems.push(`${field}: kanıt yükü bağımsız nüfusla uyuşmuyor`);
    if (!set) {
      if (sets.size < POPULATION_SET_LIMIT && expected.ids.size > 0) problems.push(`${field}: zorunlu nüfus kayıtlı değil`);
      continue;
    }
    checked += 1;
    const rowPath = /^data\.(?:groups|people|projects)\.\d+(?=\.)/.exec(field)?.[0];
    if (rowPath) {
      const row = fieldValue(entry.payload, rowPath);
      const key = row?.key ?? row?.sicil ?? row?.projectId;
      if (key == null || String(key) !== set.rowKey) problems.push(`${field}: küme kaynak satırının kimliğiyle uyuşmuyor`);
    }
    if (set.size !== expected.ids.size) problems.push(`${field}: kayıt ${set.size}, bağımsız nüfus ${expected.ids.size}`);
    for (const problem of previewProblems(set.ids, expected.ids, population.rows)) problems.push(`${field}: ${problem}`);
  }
  return { checked, uncovered, problems };
}

function multisetIncludes(available, shown) {
  const remaining = [...available];
  return shown.every((value) => {
    const index = remaining.indexOf(value);
    if (index < 0) return false;
    remaining.splice(index, 1);
    return true;
  });
}

function assignmentProblems(item, task, view, { raw, sourceNames }) {
  const problems = [];
  const known = knownAssignees(task, view);
  const disclosed = disclosedAssignees(task, view);
  const hidden = task.assignees.includes(view.sicil) ? task.assignees.length - disclosed.length : 0;
  const unresolved = disclosed.length - known.length;
  const state = known.length ? 'visible' : unresolved ? 'unresolved' : task.identityBase ? 'unassigned' : 'undisclosed';
  if (item.assignment !== state) problems.push('sorumlu durumu');
  const names = known.map(person => person.name);
  const shown = item.assignees;
  const expected = raw ? names : names.slice(0, Math.min(ASSIGNEES_PER_ITEM, sourceNames ?? Infinity));
  if (shown.some((name, index) => name !== expected[index])) problems.push('görevde olmayan sorumlu adı veya yanlış sıra');
  if ((item.hiddenAssignees ?? 0) !== hidden || (item.unresolvedAssignees ?? 0) !== unresolved
    || shown.length !== expected.length || Boolean(item.assigneesClipped) !== (known.length > expected.length)) {
    problems.push('sorumlu sayısı');
  }
  return problems;
}

/** Görev satırının bağımsız doğruluğu: görünürlük, kimlik, durum, tarihler ve sorumlular. */
export function itemProblems(item, view, options = {}) {
  const task = view.tasks.get(lower(item.id));
  if (!task) return ['görünür olmayan ya da var olmayan görev'];
  const problems = [];
  const toolTitle = task.title?.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ')
    .replace(/[【】]/gu, mark => mark === '【' ? '(' : ')').replace(/\[(\s*R\d{1,3}\s*)\]/giu, '($1)');
  const title = oracleText(clipText(toolTitle ?? '', TEXT_LIMIT));
  if (item.title !== title) problems.push('başlık');
  if ((item.project ?? null) !== oracleText(task.projectName)) problems.push('proje');
  if (item.status !== task.status) problems.push(`durum ${item.status} ≠ ${task.status}`);
  if (item.overdue !== task.overdue) problems.push('gecikme bayrağı');
  if ((item.overdueDays ?? null) !== task.overdueDays) problems.push(`gecikme günü ${item.overdueDays} ≠ ${task.overdueDays}`);
  if ((item.due ?? null) !== task.due) problems.push('termin');
  if ((item.finished ?? null) !== task.finished) problems.push('tamamlanma günü');
  if ((item.progress ?? null) !== task.progress) problems.push('ilerleme yüzdesi');
  return [...problems, ...assignmentProblems(item, task, view, options)];
}

function peopleProblems(card, view, shortened) {
  const tallies = new Map();
  let partial = false;
  for (const item of card.items) {
    const task = view.tasks.get(lower(item.id));
    if (!task) continue;
    const people = knownAssignees(task, view);
    const available = shortened.get(task.id) ?? people.length;
    partial ||= available < people.length;
    for (const { sicil, name } of people.slice(0, available)) {
      const tally = tallies.get(sicil) || { name, tasks: 0 };
      tally.tasks += 1;
      tallies.set(sicil, tally);
    }
  }
  const ranked = [...tallies.values()].sort((a, b) => b.tasks - a.tasks || assigneeNames.compare(a.name, b.name));
  const key = ({ name, tasks }) => JSON.stringify([name, tasks]);
  const shown = card.people.map(key);
  return shown.length === Math.min(PEOPLE_PER_CARD, ranked.length)
    && Boolean(card.peopleClipped) === (partial || ranked.length > PEOPLE_PER_CARD)
    && multisetIncludes(ranked.slice(0, PEOPLE_PER_CARD).map(key), shown)
    && card.people.every((person, index) => index === 0 || person.tasks <= card.people[index - 1].tasks)
    ? [] : ['kişi katkıları veya kırpılma'];
}

// A task-search payload can independently report transport clipping before a card is projected.
// Its remaining identities establish the prefix length. Their names still come from the seed.
function shortenedAssignees(source, view) {
  const shortened = new Map();
  if (source?.tool !== 'rota_task_search' || !source.truncated || !source.data?.sizeNote) return shortened;
  for (const row of source.data.tasks || []) {
    const id = lower(row.taskId);
    const task = view.tasks.get(id);
    if (!task || !Array.isArray(row.assignees)) continue;
    const known = knownAssignees(task, view);
    const retained = row.assignees.filter(person => !person.identityHidden && known.some(owner => owner.sicil === person.sicil));
    if (retained.length < known.length && retained.every((person, index) => person.sicil === known[index].sicil)) {
      shortened.set(id, retained.length);
    }
  }
  return shortened;
}

const EN_COLUMNS = new Map([['Açık', 'Open'], ['Devam', 'In progress'], ['Gecikmiş', 'Overdue'], ['7 gün', '7 days'], ['Görev', 'Tasks'], ['Tamam.', 'Done']]);
const ENTITY_METRICS = {
  openTasks: ['Açık görev', 'Open tasks'], inProgress: ['Devam eden', 'In progress'],
  overdue: ['Gecikmiş', 'Overdue'], dueNext7Days: ['7 gün içinde terminli', 'Due within 7 days'],
  count: ['Görev', 'Tasks'], open: ['Açık', 'Open'], done: ['Tamamlanan', 'Completed'],
  'tasks.total': ['Görev', 'Tasks'], 'tasks.open': ['Açık görev', 'Open tasks']
};
const SHARE_TONES = { inProgress: 'progress', overdue: 'overdue', dueNext7Days: 'due', done: 'done' };
const ENTITY_SOURCES = new Map([
  ['rota_workload_summary', { collection: 'people', fields: WORKLOAD_FIELDS.slice(0, 4), columns: ['Açık', 'Devam', 'Gecikmiş', '7 gün'],
    previews: [['overdue', 'Gecikmiş görevler', 'Overdue tasks'], ['openTasks', 'Açık görevler', 'Open tasks']] }],
  ['rota_task_analytics', { collection: 'groups', fields: GROUP_FIELDS, columns: ['Görev', 'Açık', 'Gecikmiş', 'Tamam.'],
    previews: [['overdue', 'Gecikmiş görevler', 'Overdue tasks'], ['open', 'Açık görevler', 'Open tasks'], ['count', 'Görevler', 'Tasks']] }],
  ['rota_portfolio_summary', { collection: 'projects', fields: ['tasks.open', 'tasks.overdue', 'tasks.dueNext7Days', 'tasks.done'],
    columns: ['Açık', 'Gecikmiş', '7 gün', 'Tamam.'], previews: [['tasks.overdue', 'Gecikmiş görevler', 'Overdue tasks'], ['tasks.open', 'Açık görevler', 'Open tasks']] }]
]);
const COLLECTION_GROUPS = new Map([['assignee', 'people'], ['project', 'projects'], ['unit', 'units'], ['department', 'units']]);
const SINGLE_ENTITIES = new Map([['person', 'people'], ['project', 'projects'], ['unit', 'units']]);

function entitySourceName(kind, collection, row, view, organizations) {
  if (kind === 'people') {
    const sicil = collection === 'groups' ? Number(/^sicil:(\d+)$/.exec(row.key)?.[1]) : row.sicil;
    return oracleText(view.people.get(sicil)?.DisplayName, collection === 'people' ? 120 : TEXT_LIMIT);
  }
  if (kind === 'projects') {
    const id = lower(collection === 'groups' ? row.key : row.projectId);
    const project = view.visibleProjects.has(id) && view.projects.get(id);
    if (!project) return null;
    return oracleText(project.ProjectCode ? `${project.ProjectCode} · ${project.ProjectName}` : project.ProjectName);
  }
  return organizations?.has(row.key) ? organizationSourceName(row) : null;
}

function organizationKey(person, groupBy) {
  const label = groupBy === 'unit' ? person?.Unit : person?.Department;
  if (!label) return null;
  const path = groupBy === 'unit' ? [person.Directorate, person.Department, label] : [person.Directorate, label];
  return `org:${JSON.stringify(path.map(name => String(name || '').normalize('NFC')))}`;
}

function organizationKeys(view, { groupBy, filters }) {
  const people = filters?.assignee === 'team' ? view.team(filters.teamLevel) : new Set([
    view.sicil, ...view.managed, ...[...view.tasks.values()].flatMap(task => knownAssignees(task, view).map(person => person.sicil))
  ]);
  return new Set([...people].map(sicil => organizationKey(view.people.get(sicil), groupBy)).filter(Boolean));
}

export function oracleOrganization(view, filters, groupBy) {
  const tasks = oracleScope(view, filters);
  if (!tasks) return [];
  const columns = ['open', 'overdue', 'done'];
  const keys = organizationKeys(view, { groupBy, filters });
  return [...keys].flatMap(key => {
    const member = groupPredicate(groupBy, key, [], view, filters);
    const selected = tasks.filter(member);
    if (!selected.length) return [];
    const labels = JSON.parse(key.slice(4)).filter(Boolean);
    return [{ key, names: [labels.at(-1), ...labels.slice(0, -1).map((_, index) => `${labels.at(-1)} · ${labels.slice(index, -1).join(' › ')}`)].map(label => oracleText(label)),
      values: Object.fromEntries(columns.map(metric => [metric, selected.filter(task => METRICS[metric](task, view)).length])) }];
  });
}

function organizationSourceName(row) {
  if (typeof row.key !== 'string' || !row.key.startsWith('org:')) return null;
  let path;
  try { path = JSON.parse(row.key.slice(4)); } catch { return null; }
  if (!Array.isArray(path) || !path.every(name => typeof name === 'string')) return null;
  const base = oracleText(path.at(-1));
  if (!base) return null;
  const label = oracleText(row.label);
  if (!label) return null;
  const qualified = path.slice(0, -1).map((name, index) => name || (index ? 'Bölümü belirtilmemiş' : 'Direktörlüğü belirtilmemiş'));
  const labels = [base, ...qualified.map((_, index) => oracleText(`${base} · ${qualified.slice(index).join(' › ')}`))];
  return labels.includes(label) || labels.some(value => label.startsWith(`${value} · `) && /^\d+$/.test(label.slice(value.length + 3))) ? label : null;
}

function entitySources(evidence, view) {
  return evidence.flatMap(payload => {
    const spec = ENTITY_SOURCES.get(payload.tool);
    if (!spec) return [];
    const { collection, fields, columns, previews } = spec;
    const kind = collection === 'groups' ? COLLECTION_GROUPS.get(payload.data?.groupBy) : collection;
    if (!kind) return [];
    const roster = collection === 'people' ? new Set((oracleWorkload(view, payload.data.filters || {}) || []).map(person => person.sicil)) : null;
    const organizations = kind === 'units' ? organizationKeys(view, payload.data) : null;
    const seen = new Set();
    const rows = (payload.data?.[collection] || []).flatMap((row, index) => {
      const identity = row.key ?? row.sicil ?? lower(row.projectId);
      if (identity == null || seen.has(identity)) return [];
      seen.add(identity);
      if (roster && (!roster.has(row.sicil) || payload.data.filters?.personSicil != null && row.sicil !== payload.data.filters.personSicil)) return [];
      if (collection === 'projects' && !portfolioProjectIds(view, payload.data.filters).has(lower(row.projectId))) return [];
      const name = entitySourceName(kind, collection, row, view, organizations);
      if (!name) return [];
      const population = (field) => expectedPopulation({ tool: payload.tool, payload }, `data.${collection}.${index}.${field}`, view).ids;
      const values = fields.map(field => population(field)?.size);
      const cardFields = collection === 'projects' ? ['tasks.total', ...fields] : fields;
      const metrics = cardFields.map(field => ({ field, labels: ENTITY_METRICS[field] ?? ENTITY_METRICS[field.split('.').at(-1)], count: population(field)?.size }));
      const preview = previews.map(([field, tr, en]) => ({ ids: population(field), tr, en })).find(result => result.ids?.size);
      return [{ name, values, metrics, preview }];
    });
    return [{ kind, columns, rows, evidenceId: payload.evidenceId }];
  });
}

function collectionMatches(card, source, selection) {
  const columns = card.locale === 'en' ? source.columns.map(label => EN_COLUMNS.get(label)) : source.columns;
  const keys = (row) => JSON.stringify([row.name, row.values]);
  const title = card.title?.toLocaleLowerCase(card.locale === 'en' ? 'en' : 'tr');
  const overdue = selection?.metric === 'overdue' || /^(?:gecikmiş görevi olan|people with overdue tasks|projects with overdue tasks)/u.test(title);
  const both = /^(?:hem gecikmiş hem yakın terminli|(?:projects|people) with both overdue and soon-due work)/u.test(title);
  const noOpen = /^(?:görünür açık görevi olmayan|people with no visible open task)/u.test(title);
  const delivery = /^(?:dönemde teslimatı olan projeler|projects with deliveries in the period)$/u.test(title);
  const samePattern = /^(?:aynı örüntüdeki diğer projeler|other projects with the same pattern)$/u.test(title);
  const value = (row, metric) => row.values[source.columns.indexOf(metric)];
  const rows = source.rows.filter(row => {
    const open = value(row, 'Açık');
    const done = value(row, 'Tamam.');
    const late = value(row, 'Gecikmiş');
    return (!(overdue || both || samePattern) || late > 0)
      && (!both || value(row, '7 gün') > 0) && (!noOpen || open === 0)
      && (!delivery || open > 0) && (!samePattern || open + done >= 4 && done >= open)
      && !selection?.excluded?.some(name => row.name === name || row.name.endsWith(' · ' + name));
  });
  return JSON.stringify(card.columns) === JSON.stringify(columns) && card.total === rows.length
    // The shared row budget guarantees the first five rows for every retained collection.
    && card.rows.length >= Math.min(card.total, 5) && multisetIncludes(rows.map(keys), card.rows.map(keys));
}

function entityMatches(card, row) {
  if (card.title !== row.name) return false;
  const localeIndex = Number(card.locale === 'en');
  const format = new Intl.NumberFormat(localeIndex ? 'en-US' : 'tr-TR');
  if (card.metrics?.length !== row.metrics.length || !card.metrics.every((metric, index) => {
    const expected = row.metrics[index];
    return expected.count != null && metric.label === expected.labels[localeIndex]
      && metric.value === format.format(expected.count) && (metric.n == null || metric.n === expected.count);
  })) return false;
  if (card.share) {
    const { base, parts, tones } = card.share;
    if (base !== 0 || parts.length !== row.metrics.length - 1 || parts.some((part, index) => part !== index + 1
      || tones[index] !== (SHARE_TONES[row.metrics[part].field.split('.').at(-1)] ?? 'neutral'))) return false;
  }
  if (!row.preview) return card.total === 0 && !card.items.length;
  if (card.items.length < Math.min(card.total, 5) || new Set(card.items.map(item => lower(item.id))).size !== card.items.length) return false;
  return row.preview?.ids.size === card.total && row.preview[localeIndex ? 'en' : 'tr'] === card.listLabel
    && card.items.every(item => row.preview.ids.has(lower(item.id)));
}

/** Kart tonunun bağımsız ölçü sınıfı (sunucunun denetimli sözlüğü; doğal dil değildir). */
const TONE_METRICS = Object.freeze({ overdue: ['overdue'], done: ['done'], progress: ['inProgress'], due: ['dueNext30Days'], unassigned: ['unassigned'] });

function taskCardProblems(card, view, shortened) {
  const problems = [];
  const allowed = TONE_METRICS[card.tone];
  const tasks = card.items.map(item => view.tasks.get(lower(item.id))).filter(Boolean);
  if (card.kind === 'tasks' && Array.isArray(allowed)
    && tasks.some(task => !allowed.some(metric => METRICS[metric](task, view)))) problems.push('ton ölçüsüne uymayan satır');
  if (card.breakdown) {
    const unique = [...new Set(tasks)];
    const metrics = ['todo', 'inProgress', 'done', 'overdue'];
    if (unique.length !== card.total || metrics.some(metric => card.breakdown[metric] !== unique.filter(task => METRICS[metric](task, view)).length)) {
      problems.push('durum dağılımı bağımsız nüfusla uyuşmuyor');
    }
  }
  for (const field of ['unassigned', 'undisclosed']) {
    if (card[field] !== card.items.filter(item => item.assignment === field).length) problems.push(field + ' sayısı satırlarla uyuşmuyor');
  }
  if (card.people) problems.push(...peopleProblems(card, view, shortened));
  return problems;
}

function taskCollectionMatches(card, source, view) {
  const shown = card.items.map(item => lower(item.id));
  if (!shown.length || shown.length > card.total || new Set(shown).size !== shown.length) return false;
  const contains = population => population && shown.every(id => population.has(id));
  if (source.tool === 'rota_task_search') {
    const tasks = new Set((source.data?.tasks || []).map(row => lower(row.taskId)));
    return contains(tasks) && (card.total <= tasks.size || card.total === source.totalCount);
  }
  const entry = { tool: source.tool, payload: source };
  if (populationFields(entry).some(field => {
    if (fieldValue(source, field) !== card.total) return false;
    const population = expectedPopulation(entry, field, view).ids;
    return population?.size === card.total && contains(population);
  })) return true;
  if (source.tool === 'rota_task_analytics' && source.data?.history?.undatedDone === card.total) {
    const filters = { ...source.data.filters, dateField: null, dateFrom: null, dateTo: null };
    const population = oraclePopulation(view, filters, 'doneWithoutActualFinish');
    return population?.size === card.total && contains(population);
  }
  return false;
}

function clippingForCard(cited, byRead) {
  const reads = [...(cited || [])].map(id => byRead.get(id) ?? new Map());
  return new Map([...(reads[0] || [])].filter(([id, length]) => reads.every(read => read.get(id) === length)));
}

/**
 * Kart tanımlayıcısının bağımsız denetimi. Her görev öğesi bağımsız görünümle karşılaştırılır; görev koleksiyonu kartında
 * tondan çıkan ölçü bütün satırlarda geçerli olmalıdır; tekil görev kartı tek görevdir; varlık koleksiyonu satır adları
 * görünür varlıklardan gelir. Döner: `{ items, problems: [] }`.
 */
export function descriptorOracleProblems(descriptor, view, evidence = [], cardCitations = new Map(), cardSelections = new Map()) {
  const problems = [];
  let items = 0;
  const sources = entitySources(evidence, view);
  const byRead = new Map(evidence.map(source => [source.evidenceId, shortenedAssignees(source, view)]));
  for (const card of descriptor?.cards || []) {
    const citations = cardCitations.get(card.id);
    const anchors = Array.isArray(citations) ? citations : [citations ?? new Set()];
    const matchesEveryAnchor = (candidates, matches) => anchors.length > 0 && anchors.every((ids, index) =>
      candidates.some(source => ids.has(source.evidenceId) && matches(source, index)));
    const shortened = clippingForCard(new Set(anchors.flatMap(ids => [...ids])), byRead);
    for (const item of card.items || []) {
      items += 1;
      for (const problem of itemProblems(item, view, { sourceNames: shortened.get(lower(item.id)) })) problems.push(`${card.id} ${card.kind} "${card.title}" · ${item.title}: ${problem}`);
    }
    if (card.kind === 'tasks' || card.kind === 'task') {
      problems.push(...taskCardProblems(card, view, shortened).map(problem => card.id + ': ' + problem));
    }
    if (card.kind === 'tasks' && !matchesEveryAnchor(evidence, source => taskCollectionMatches(card, source, view))) {
      problems.push(card.id + ': görev koleksiyonu atıf yapılan nüfusa ait değil');
    }
    if (card.kind === 'task' && !matchesEveryAnchor(evidence, source => source.tool === 'rota_task_search'
      && source.data?.tasks?.filter(row => lower(row.taskId) === lower(card.items[0]?.id)).length === 1)) {
      problems.push(`${card.id}: görev atıf yapılan arama sonucunda bulunamadı`);
    }
    if (card.rows && !matchesEveryAnchor(sources, (source, index) => source.kind === card.kind
      && collectionMatches(card, source, cardSelections.get(card.id)?.[index]))) {
      problems.push(`${card.id} ${card.kind}: sütunlar veya satır ölçüleri bağımsız kaynak koleksiyonuyla uyuşmuyor`);
    }
    const kind = SINGLE_ENTITIES.get(card.kind);
    if (kind && !matchesEveryAnchor(sources, source => source.kind === kind && source.rows.some(row => entityMatches(card, row)))) {
      problems.push(`${card.id} ${card.kind}: varlık veya görev önizlemesi bağımsız kaynakla uyuşmuyor`);
    }
  }
  return { items, problems };
}
