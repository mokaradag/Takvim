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
import { canonicalStatus } from './aiToolSql.mjs';

const DAY_MS = 86400000;
const day = (value) => (value ? String(value).slice(0, 10) : null);
const addDays = (value, days) => new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const lower = (value) => (value == null ? null : String(value).toLowerCase());
const isActive = (row) => row.IsActive === undefined || row.IsActive === true || row.IsActive === 1;
/** Türkiye günü (UTC+3; yaz saati uygulanmaz). */
const istanbulDay = (instant) => {
  const time = Date.parse(instant);
  return Number.isFinite(time) ? new Date(time + 3 * 3600000).toISOString().slice(0, 10) : null;
};

/** Kart metni için kâhinin kendi temizliği: denetim ve yön karakterleri boşluk olur, boşluklar daraltılır. */
export function oracleText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text || null;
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
    const status = canonicalStatus(task.Status);
    const due = day(task.TargetFinish);
    const open = status !== 'done';
    const overdue = open && Boolean(due) && due < today;
    tasks.set(lower(task.TaskId), Object.freeze({
      id: lower(task.TaskId), title: task.Title, projectId: lower(task.ProjectId), projectName: project.ProjectName, projectCode: project.ProjectCode,
      readable, status, open, overdue, overdueDays: overdue ? daysBetween(due, today) : null, due,
      finished: status === 'done' ? day(task.ActualFinish) : null, created: task.CreatedAt ? istanbulDay(task.CreatedAt) : null,
      milestone: Boolean(task.IsMilestone), priority: task.Priority ?? null, createdBy: task.CreatedBySicil ?? null,
      plannedHours: task.PlannedHours ?? null, assignees: Object.freeze([...assignees])
    }));
  }
  const team = (level = null) => new Set(management.filter((row) => !level || (row.ScopeType || 'UNIT') === String(level).toUpperCase()).map((row) => row.EmployeeSicil));
  return Object.freeze({ today, sicil, tasks, team, managed, people, projects });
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
  openWithoutTargetFinish: (task) => task.open && !task.due,
  doneWithoutActualFinish: (task) => task.status === 'done' && !task.finished,
  milestonesOpen: (task) => task.open && task.milestone,
  tasksWithPlannedHours: (task) => task.plannedHours != null
});

export const ORACLE_METRICS = Object.freeze(Object.keys(METRICS));

/** Yapısal süzgeç ve ölçüden bağımsız görev kimliği kümesi; kâhinin kapsamadığı süzgeçte `null`. */
export function oraclePopulation(view, filters, metric) {
  const scope = oracleScope(view, filters);
  if (!scope || !METRICS[metric]) return null;
  return ids(scope.filter((task) => METRICS[metric](task, view)));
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
  const dateField = { targetFinish: 'due', actualFinish: 'finished', createdAt: 'created' }[filters.dateField] || null;
  if (filters.dateField && !dateField) return null;
  return [...view.tasks.values()].filter((task) => {
    if (filters.projectId && task.projectId !== lower(filters.projectId)) return false;
    if (filters.createdByMe && task.createdBy !== view.sicil) return false;
    if (filters.milestone != null && task.milestone !== Boolean(filters.milestone)) return false;
    if (filters.priorities?.length && !filters.priorities.includes(task.priority)) return false;
    if (assignee === 'me' && !task.assignees.includes(view.sicil)) return false;
    if (assignee === 'team' && !task.assignees.some((person) => team.has(person))) return false;
    if (assignee === 'unassigned' && task.assignees.length) return false;
    if (filters.personSicil != null) {
      if (!task.assignees.includes(filters.personSicil)) return false;
      if (!(task.readable || task.createdBy === view.sicil || filters.personSicil === view.sicil || view.managed.has(filters.personSicil))) return false;
    }
    if (statuses && !statuses.includes(task.status)) return false;
    if (filters.deadline === 'overdue' && !task.overdue) return false;
    if (filters.deadline === 'due_today' && !METRICS.dueToday(task, view)) return false;
    if (filters.deadline === 'due_next_7_days' && !METRICS.dueNext7Days(task, view)) return false;
    if (filters.deadline && !['overdue', 'due_today', 'due_next_7_days'].includes(filters.deadline)) return false;
    if (dateField) {
      const value = task[dateField];
      if (!value || (dateField === 'finished' && value > view.today)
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
function groupPredicate(groupBy, key, groups) {
  const value = String(key);
  if (EXCLUSIVE[groupBy]) {
    if (value !== 'other') return (task) => EXCLUSIVE[groupBy](task, value);
    const listed = groups.filter((group) => String(group.key) !== 'other').map((group) => String(group.key));
    return (task) => !listed.some((item) => EXCLUSIVE[groupBy](task, item));
  }
  if (groupBy === 'assignee') {
    const match = /^sicil:(\d+)$/.exec(value);
    if (match) return (task) => task.assignees.includes(Number(match[1]));
    if (value === 'unassigned') return (task) => !task.assignees.length;
  }
  return null;
}

/**
 * Kayıtlı alanın beklenen görev kümesi. `{ ids: Set }` ya da `{ uncovered: neden }`.
 * `entry`: kanıt defteri girdisi (araç, yük, kayıt); `view`: bağımsız görünüm.
 */
export function expectedPopulation(entry, field, view) {
  const payload = entry.payload;
  const tool = entry.tool;
  const data = payload?.data || {};
  if (tool === 'rota_task_analytics') {
    const base = oracleScope(view, data.filters || {});
    if (!base) return { uncovered: 'süzgeç' };
    if (field === 'totalCount' || field === 'data.totals.total') return { ids: ids(base) };
    let match = /^data\.totals\.([A-Za-z0-9]+)$/.exec(field);
    if (match && METRICS[match[1]]) return { ids: ids(base.filter((task) => METRICS[match[1]](task, view))) };
    match = /^data\.groups\.(\d+)\.(count|open|overdue|done)$/.exec(field);
    if (match) {
      const group = data.groups?.[Number(match[1])];
      const inGroup = group ? groupPredicate(data.groupBy, group.key, data.groups) : null;
      if (!inGroup) return { uncovered: `grup:${data.groupBy}` };
      return { ids: ids(base.filter((task) => inGroup(task) && METRICS[match[2]](task, view))) };
    }
    return { uncovered: field.replace(/\.\d+/g, '.*') };
  }
  if (tool === 'rota_workload_summary') {
    const filters = data.filters || {};
    const team = filters.assignee === 'team';
    const base = oracleScope(view, { ...filters, statuses: ['todo', 'in_progress'] });
    if (!base) return { uncovered: 'süzgeç' };
    if (field === 'data.openTaskCount') return { ids: ids(base) };
    if (field === 'data.unassignedOpenTasks') return { ids: ids(base.filter((task) => !task.assignees.length)) };
    const match = /^data\.people\.(\d+)\.([A-Za-z0-9]+)$/.exec(field);
    const person = match ? data.people?.[Number(match[1])] : null;
    if (person && METRICS[match[2]]) {
      const members = team ? view.team(filters.teamLevel || null) : null;
      if (members && !members.has(person.sicil)) return { ids: new Set() };
      return { ids: ids(base.filter((task) => task.assignees.includes(person.sicil) && METRICS[match[2]](task, view))) };
    }
    return { uncovered: field.replace(/\.\d+/g, '.*') };
  }
  if (tool === 'rota_portfolio_summary') {
    const rows = data.projects || [];
    let match = /^data\.projects\.(\d+)\.tasks\.([A-Za-z0-9]+)$/.exec(field);
    if (match) {
      const project = rows[Number(match[1])];
      if (!project || !METRICS[match[2]]) return { uncovered: field.replace(/\.\d+/g, '.*') };
      return { ids: ids([...view.tasks.values()].filter((task) => task.projectId === lower(project.projectId) && METRICS[match[2]](task, view))) };
    }
    // Portföy toplamları sayfadaki projelerin değil, kaynağa uyan BÜTÜN görünür projelerin toplamıdır.
    match = /^data\.totals\.([A-Za-z0-9]+)$/.exec(field);
    const source = data.filters?.source || 'all';
    if (match && METRICS[match[1]] && ['all', 'manual', 'corporate'].includes(source)) {
      return { ids: ids([...view.tasks.values()].filter((task) => (source === 'all' || view.projects.get(task.projectId)?.SourceType === source.toUpperCase())
        && METRICS[match[1]](task, view))) };
    }
    return { uncovered: field.replace(/\.\d+/g, '.*') };
  }
  return { uncovered: tool };
}

/**
 * Canlı nüfus kaydının bağımsız denetimi. Her kayıtlı küme için: büyüklük = beklenen kümenin büyüklüğü, önizleme kimlikleri
 * beklenen kümenin alt kümesi ve tam nüfus gösteriliyorsa birebir aynı. Döner: `{ checked, uncovered: Map, problems: [] }`.
 */
export function registryProblems(entry, view) {
  const problems = [];
  const uncovered = new Map();
  let checked = 0;
  const population = entry.cardPopulation;
  if (!population) return { checked, uncovered, problems };
  for (const [field, set] of population.sets) {
    const expected = expectedPopulation(entry, field, view);
    if (expected.uncovered) { uncovered.set(expected.uncovered, (uncovered.get(expected.uncovered) || 0) + 1); continue; }
    checked += 1;
    const shown = set.ids.map(lower);
    if (set.size !== expected.ids.size) problems.push(`${field}: kayıt ${set.size}, bağımsız nüfus ${expected.ids.size}`);
    const foreign = shown.filter((id) => !expected.ids.has(id));
    if (foreign.length) problems.push(`${field}: nüfusa ait olmayan önizleme satırı ${foreign.length}`);
    if (new Set(shown).size !== shown.length) problems.push(`${field}: yinelenen önizleme satırı`);
    if (set.size <= shown.length && shown.length !== expected.ids.size) problems.push(`${field}: tam önizleme nüfusu kapsamıyor`);
    for (const id of shown) {
      const row = population.rows.get(id) || population.rows.get(id.toUpperCase());
      if (!row) problems.push(`${field}: önizleme satırı kayıtta yok`);
    }
  }
  return { checked, uncovered, problems };
}

/** Görev satırının (kart öğesi) bağımsız doğruluğu: görünürlük, başlık, proje, durum, gecikme, tarihler ve sorumlular. */
export function itemProblems(item, view) {
  const task = view.tasks.get(lower(item.id));
  if (!task) return ['görünür olmayan ya da var olmayan görev'];
  const problems = [];
  const title = oracleText(task.title);
  if (item.title !== title && !(title.length > 160 && item.title.endsWith('…') && title.startsWith(item.title.slice(0, -1).trimEnd()))) problems.push('başlık');
  if (item.project != null && item.project !== oracleText(task.projectName)) problems.push('proje');
  if (item.status !== task.status) problems.push(`durum ${item.status} ≠ ${task.status}`);
  if (item.overdue !== task.overdue) problems.push('gecikme bayrağı');
  if (item.overdueDays != null && item.overdueDays !== task.overdueDays) problems.push(`gecikme günü ${item.overdueDays} ≠ ${task.overdueDays}`);
  if ((item.due ?? null) !== task.due) problems.push('termin');
  if (item.finished != null && item.finished !== task.finished) problems.push('tamamlanma günü');
  const names = new Set(task.assignees.map((sicil) => oracleText(view.people.get(sicil)?.DisplayName)).filter(Boolean));
  if (item.assignees.some((name) => !names.has(name))) problems.push('görevde olmayan sorumlu adı');
  if (item.assignees.length + (item.hiddenAssignees || 0) + (item.unresolvedAssignees || 0) > task.assignees.length) problems.push('sorumlu sayısı görevi aşıyor');
  if (item.assignment === 'unassigned' && task.assignees.length) problems.push('sorumlusu olan görev sorumlusuz gösterildi');
  if (item.assignment !== 'unassigned' && !task.assignees.length) problems.push('sorumlusuz görev atanmış gösterildi');
  return problems;
}

/** Kart tonunun bağımsız ölçü sınıfı (sunucunun denetimli sözlüğü; doğal dil değildir). */
const TONE_METRICS = Object.freeze({ overdue: ['overdue'], done: ['done'], progress: ['inProgress'], due: ['dueNext7Days', 'dueToday'], unassigned: ['open'] });

/**
 * Kart tanımlayıcısının bağımsız denetimi. Her görev öğesi bağımsız görünümle karşılaştırılır; görev koleksiyonu kartında
 * tondan çıkan ölçü bütün satırlarda geçerli olmalıdır; tekil görev kartı tek görevdir; varlık koleksiyonu satır adları
 * görünür varlıklardan gelir. Döner: `{ items, problems: [] }`.
 */
export function descriptorOracleProblems(descriptor, view) {
  const problems = [];
  let items = 0;
  const entityNames = new Set([
    ...[...view.people.values()].map((person) => oracleText(person.DisplayName)),
    ...[...view.projects.values()].flatMap((project) => [oracleText(project.ProjectName), oracleText(`${project.ProjectCode} · ${project.ProjectName}`)]),
    ...[...view.people.values()].flatMap((person) => [person.Unit, person.Department, person.Directorate].map(oracleText))
  ].filter(Boolean));
  for (const card of descriptor?.cards || []) {
    for (const item of card.items || []) {
      items += 1;
      for (const problem of itemProblems(item, view)) problems.push(`${card.id} ${card.kind} "${card.title}" · ${item.title}: ${problem}`);
    }
    if (card.kind === 'tasks' && TONE_METRICS[card.tone]) {
      const allowed = TONE_METRICS[card.tone];
      const wrong = card.items.filter((item) => {
        const task = view.tasks.get(lower(item.id));
        return task && !allowed.some((metric) => METRICS[metric](task, view));
      });
      if (wrong.length && card.tone !== 'unassigned') problems.push(`${card.id} "${card.title}": ${card.tone} tonlu kartta ölçüye uymayan ${wrong.length} satır`);
    }
    if (card.kind === 'tasks' && card.items.length === card.total && card.unassigned !== card.items.filter((item) => item.assignment === 'unassigned').length) {
      problems.push(`${card.id}: sorumlusuz sayısı satırlarla uyuşmuyor`);
    }
    for (const row of card.rows || []) {
      if (!entityNames.has(row.name)) problems.push(`${card.id} ${card.kind}: bilinmeyen varlık adı "${row.name}"`);
    }
    if (['person', 'project', 'unit'].includes(card.kind) && !entityNames.has(card.title)) problems.push(`${card.id} ${card.kind}: bilinmeyen varlık "${card.title}"`);
  }
  return { items, problems };
}
