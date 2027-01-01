import { resolvePriority } from '../../domain/constants/index.js';
import { taskRollup } from '../../domain/selectors/wbsSelectors.js';
import { compareAssigneesBySicil, taskSortValue } from '../tasks/taskDisplayValues.js';
import { GANTT_CPM_DATE_KEYS, GANTT_NUMERIC_KEYS, ganttColumnValue } from './ganttColumnFilters.js';

/** Satırların gruplanışı. `yapi` yalnızca İş Dağılım Ağacı olan projede sunulur. */
export const GANTT_GROUPINGS = Object.freeze([
  Object.freeze({ id: 'yapi', label: 'Yapı', icon: 'Hierarchy' }),
  Object.freeze({ id: 'proje', label: 'Proje', icon: 'Briefcase' }),
  Object.freeze({ id: 'sorumlu', label: 'Sorumlu', icon: 'User' })
]);

/**
 * Sayılar kümenin bütün görevlerini anlatır. Çubuk ise yalnız iki plan tarihi olan
 * işlerden çizilir: kapladığı günlerin ne kadarının bittiğini gösterir.
 */
function groupNodes(groups, schedules) {
  return groups.map((group) => {
    const summary = taskRollup(group.tasks, schedules);
    const plan = taskRollup(group.tasks.filter((task) => !task.milestone && !task.isMilestone && task.plannedStart && task.plannedFinish), schedules);
    return {
      ...group, children: [],
      summary: {
        start: plan.plannedStart, finish: plan.plannedFinish, progress: summary.progress, fill: plan.progress,
        total: summary.taskCount, done: summary.completedTaskCount, critical: summary.openCriticalTaskCount
      }
    };
  });
}

function bucketBy(tasks, keyOf) {
  const buckets = new Map();
  for (const task of tasks) {
    const key = keyOf(task);
    if (buckets.has(key)) buckets.get(key).push(task);
    else buckets.set(key, [task]);
  }
  return buckets;
}

/**
 * Çizelgenin dalları: `{ id, kind, name, code, tasks, children, summary }`.
 *
 * Özetler süzgeçten bağımsızdır; satırlar süzülünce dalın toplamı değişmez.
 * @param {Map} rollups düğüm kimliği → `selectWbsRollupIndex` toplamı
 * @param {(task: object) => {key: string, name: string}} assigneeOf görevin ilk sorumlusu
 */
export function ganttOutline({ grouping, tasks, schedules = {}, tree = [], rollups = new Map(), projects = [], assigneeOf }) {
  if (grouping === 'yapi') {
    const direct = bucketBy(tasks, (task) => task.wbsId ?? null);
    const known = new Set();
    const node = (item) => {
      known.add(item.id);
      const rollup = rollups.get(item.id);
      return {
        id: `dal:${item.id}`, kind: 'wbs', wbsId: item.id, code: item.code, name: item.name,
        tasks: direct.get(item.id) || [],
        children: (item.children || []).filter((child) => !child.cycle).map(node),
        summary: {
          start: rollup?.plannedStart ?? null, finish: rollup?.plannedFinish ?? null, progress: rollup?.progress ?? null,
          total: rollup?.taskCount ?? 0, done: rollup?.completedTaskCount ?? 0, critical: rollup?.openCriticalTaskCount ?? 0
        }
      };
    };
    const branches = tree.map(node);
    const loose = tasks.filter((task) => task.wbsId == null || !known.has(task.wbsId));
    return loose.length
      ? [...branches, ...groupNodes([{ id: 'dal:', kind: 'loose', name: 'Düğüme bağlı olmayan', tasks: loose }], schedules)]
      : branches;
  }

  if (grouping === 'sorumlu') {
    const people = new Map();
    const buckets = bucketBy(tasks, (task) => {
      const person = assigneeOf(task);
      if (!people.has(person.key)) people.set(person.key, person);
      return person.key;
    });
    return groupNodes([...buckets]
      .map(([key, items]) => ({ id: `kisi:${key}`, kind: 'person', assignee: people.get(key), name: people.get(key).name, tasks: items })), schedules);
  }

  const names = new Map(projects.map((project) => [String(project.id), project]));
  return groupNodes([...bucketBy(tasks, (task) => String(task.projectId ?? ''))].map(([id, items]) => ({
    id: `proje:${id}`, kind: 'project', projectId: id, code: names.get(id)?.code, name: names.get(id)?.name || items[0].proje || 'Projesiz', tasks: items
  })), schedules);
}

const missing = (value) => value == null || value === '';
const byStart = (a, b) => (missing(a.plannedStart) || missing(b.plannedStart)
  ? Number(missing(a.plannedStart)) - Number(missing(b.plannedStart))
  : a.plannedStart < b.plannedStart ? -1 : a.plannedStart > b.plannedStart ? 1 : a.task.localeCompare(b.task, 'tr'));

/** Dalın içindeki sıra. Değeri olmayan görev iki yönde de sondadır; eşitlikte başlangıç sırası korunur. */
export function ganttTaskOrder({ sort, schedules = {}, assigneeOf, projectName = (task) => task.proje }) {
  if (!sort?.key) return byStart;
  const { key, dir } = sort;
  if (key === 'sorumlu') return (a, b) => compareAssigneesBySicil(assigneeOf(a), assigneeOf(b), dir) || byStart(a, b);
  const derived = GANTT_CPM_DATE_KEYS.includes(key) || GANTT_NUMERIC_KEYS.includes(key);
  const read = (task) => {
    if (derived) {
      const value = ganttColumnValue(task, key, schedules[task.id]);
      return value instanceof Date ? value.getTime() : value;
    }
    if (key === 'priority') return resolvePriority(task.priority).order;
    if (key === 'proje') return projectName(task);
    return taskSortValue(task, key);
  };
  const direction = dir === 'desc' ? -1 : 1;
  return (a, b) => {
    const left = read(a);
    const right = read(b);
    if (missing(left) || missing(right)) return Number(missing(left)) - Number(missing(right)) || byStart(a, b);
    const order = typeof left === 'string' && typeof right === 'string'
      ? left.localeCompare(right, 'tr', { numeric: true })
      : left < right ? -1 : left > right ? 1 : 0;
    return order * direction || byStart(a, b);
  };
}

/** Dalların sırası: ağaç kendi sırasını, kişiler Sicil sırasını, projeler ad sırasını izler. */
function orderBranches(branches, sort) {
  if (branches[0]?.kind === 'project') return [...branches].sort((a, b) => (sort?.key === 'proje' && sort.dir === 'desc' ? -1 : 1) * a.name.localeCompare(b.name, 'tr'));
  if (branches[0]?.kind === 'person') {
    return [...branches].sort((a, b) => compareAssigneesBySicil(a.assignee, b.assignee, sort?.key === 'sorumlu' ? sort.dir : 'asc')
      || a.name.localeCompare(b.name, 'tr'));
  }
  return branches;
}

/**
 * Çizilecek satırlar. `matches` verilirse yalnızca eşleşen görevler ve onların
 * üstündeki dallar kalır: kullanıcı görevin projedeki yerini süzerken de görür.
 * @param {((task: object) => boolean) | null} matches süzgeç yoksa `null`; boş dallar da gösterilir
 * @param {Set<string>} closed kapalı dallar; yeni gelen dal bu yüzden açık başlar
 * @returns `rows`: satırlar, `total`: süzgeçten geçen bütün görevlerin sayısı
 */
export function ganttRows(outline, { matches = null, closed = new Set(), order = byStart, sort = null } = {}) {
  const shown = new Map();
  const count = (branch) => {
    const own = matches ? branch.tasks.filter(matches) : branch.tasks;
    const total = branch.children.reduce((sum, child) => sum + count(child), own.length);
    shown.set(branch.id, { own, total });
    return total;
  };
  const rows = [];
  const visit = (branch, depth, parent) => {
    const { own, total } = shown.get(branch.id);
    if (matches && !total) return;
    const open = !closed.has(branch.id);
    rows.push({ type: 'branch', id: branch.id, branch, depth, parent, open, leaf: !own.length && !branch.children.length });
    if (!open) return;
    for (const task of [...own].sort(order)) rows.push({ type: 'task', id: task.id, task, depth: depth + 1, parent: branch.id });
    for (const child of branch.children) visit(child, depth + 1, branch.id);
  };
  const total = outline.reduce((sum, branch) => sum + count(branch), 0);
  for (const branch of orderBranches(outline, sort)) visit(branch, 0, null);
  return { rows, total };
}

/** Alt dallar dâhil bütün dal kimlikleri. */
export function branchIds(outline) {
  const ids = [];
  const visit = (branch) => {
    ids.push(branch.id);
    branch.children.forEach(visit);
  };
  outline.forEach(visit);
  return ids;
}

/** Dalların en derin düzeyi; kökler 1. düzeydir. */
export function outlineDepth(outline) {
  return outline.reduce((deepest, branch) => Math.max(deepest, 1 + outlineDepth(branch.children)), 0);
}

/** `level` düzeyine kadar açık çizelgenin kapalı dalları; en derin düzeyden sonrası bütün görevleri gösterir. */
export function closedAtLevel(outline, level) {
  const closed = new Set();
  const visit = (branches, depth) => {
    for (const branch of branches) {
      if (depth >= level) closed.add(branch.id);
      visit(branch.children, depth + 1);
    }
  };
  visit(outline, 1);
  return closed;
}

/** Açık dalların karşılığı olan düzey; dallar tek tek açıldıysa `null`. */
export function levelOfClosed(outline, closed) {
  let deepestOpen = 0;
  let firstClosed = Infinity;
  const visit = (branches, depth) => {
    for (const branch of branches) {
      if (closed.has(branch.id)) firstClosed = Math.min(firstClosed, depth);
      else deepestOpen = Math.max(deepestOpen, depth);
      visit(branch.children, depth + 1);
    }
  };
  visit(outline, 1);
  return deepestOpen < firstClosed ? deepestOpen + 1 : null;
}
