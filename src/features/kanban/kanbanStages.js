import { resolvePriority } from '../../domain/constants/index.js';
import { withCalendarIndex } from '../../scheduling/calendars/index.js';
import { diffDays } from '../../scheduling/dates/index.js';
import { dayKey } from '../calendar/calendarLayout.js';
import { depId, dependencyBreach, relTypeOf } from '../../scheduling/dependencies/index.js';

/**
 * Panonun sütunları.
 *
 * Kayıtta üç durum vardır. Akış panosunun ek sütunları saklanmaz; planlanan
 * başlangıç, öncül görevler ve ilerlemeden okunur. `status`, sütuna bırakılan
 * görevin alacağı durumdur.
 */
export const BOARD_STAGES = Object.freeze([
  Object.freeze({ id: 'todo', status: 'todo', title: 'Yapılacak' }),
  Object.freeze({ id: 'in_progress', status: 'in_progress', title: 'Devam ediyor' }),
  Object.freeze({ id: 'done', status: 'done', title: 'Tamamlandı' })
]);

export const NEAR_FINISH = 75;

export const FLOW_STAGES = Object.freeze([
  Object.freeze({ id: 'planli', status: 'todo', title: 'Planlandı', icon: 'Calendar', tone: 'violet', help: 'Planlanan başlangıç günü henüz gelmemiş işler. Günü gelen iş kendiliğinden Hazır ya da Öncül bekliyor sütununa geçer.' }),
  Object.freeze({ id: 'bekliyor', status: 'todo', title: 'Öncül bekliyor', icon: 'Link', tone: 'amber', help: 'Başlama günü gelmiş ama öncül koşulu sağlanmamış veya doğrulanamamış işler.' }),
  Object.freeze({ id: 'hazir', status: 'todo', title: 'Hazır', icon: 'Play', tone: 'blue', help: 'Başlanabilecek işler: günü gelmiş ve bekleyen öncülü yok.' }),
  Object.freeze({ id: 'suruyor', status: 'in_progress', title: 'Devam ediyor' }),
  Object.freeze({ id: 'son', status: 'in_progress', title: 'Son aşama', icon: 'TrendUp', tone: 'teal', help: `İlerlemesi %${NEAR_FINISH} ve üzerinde olan işler.` }),
  Object.freeze({ id: 'bitti', status: 'done', title: 'Tamamlandı' })
]);

/** Tanınmayan durum (eski kayıt, dış aktarım) Yapılacak sayılır; görev panodan düşmez. */
export const boardStatus = (task) => (task.status === 'in_progress' || task.status === 'done' ? task.status : 'todo');

/**
 * Görevin BAŞLAMASINI tutan öncüller. Bitiş ilişkileri (FF, SF) başlamayı
 * tutmaz; görünmeyen öncül hakkında bir şey söylenemez ve sayılmaz.
 */
export function startBlockers(task, taskById, todayKey, calendar) {
  return withCalendarIndex(() => (task.deps || []).flatMap((dependency) => {
    const other = taskById.get(String(depId(dependency)));
    const type = relTypeOf(dependency);
    if (!other || type[1] !== 'S') return [];
    if (type === 'FS' ? other.status !== 'done' : boardStatus(other) === 'todo') return [other];
    if (!todayKey) return [];
    const source = {
      plannedStart: other.actualStart,
      plannedFinish: other.actualFinish
    };
    return dependencyBreach(dependency, source, { plannedStart: todayKey }, calendar) === false ? [] : [other];
  }));
}

export function flowStage(task, taskById, todayKey, calendar) {
  const status = boardStatus(task);
  if (status === 'done') return 'bitti';
  if (status === 'in_progress') return (task.progress || 0) >= NEAR_FINISH ? 'son' : 'suruyor';
  // Bozuk başlangıç ne gerçek bir gün ne de boş plandır; koşul doğrulanamamış sayılır.
  if (task.plannedStart && !dayKey(task.plannedStart)) return 'bekliyor';
  if (task.plannedStart && diffDays(task.plannedStart, todayKey) > 0) return 'planli';
  const unknown = (task.deps || []).some((dep) => relTypeOf(dep)[1] === 'S' && !taskById.has(String(depId(dep))));
  return unknown || startBlockers(task, taskById, todayKey, calendar).length ? 'bekliyor' : 'hazir';
}

/** Görevleri sütunlarına dağıtır. */
export function groupByStage(tasks, stages, stageOf) {
  const groups = new Map(stages.map((stage) => [stage.id, []]));
  for (const task of tasks) groups.get(stageOf(task)).push(task);
  return groups;
}

/** Kişi başına devam eden iş; sınır denetimi süzgeçten etkilenmesin diye bütün görevlerle çağrılır. */
export function activeByPerson(tasks) {
  const counts = new Map();
  for (const task of tasks) {
    if (task.status !== 'in_progress') continue;
    for (const id of new Set((task.assigneeIds || []).map(String))) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

// Adı ya da kodu olmayan kulvar en sonda durur.
const LAST = '\uffff';
const byText = (left, right) => String(left).localeCompare(String(right), 'tr', { numeric: true });

/**
 * Kulvarlar. Birden çok sorumlusu olan iş, her sorumlunun kulvarında görünür;
 * sütun toplamları işi bir kez sayar.
 *
 * @param {{ people: Map, branchOf: Map }} context kişi dizini ve düğüm → ana dal eşlemesi
 */
export function buildLanes(tasks, lane, { people, branchOf }) {
  const lanes = new Map();
  const put = (id, fields, task) => {
    if (!lanes.has(id)) lanes.set(id, { id, ...fields, tasks: [] });
    lanes.get(id).tasks.push(task);
  };
  for (const task of tasks) {
    if (lane === 'kisi') {
      const ids = [...new Set((task.assigneeIds || []).map(String))];
      if (!ids.length && task.assigneeCount > 0) put('hidden', { title: 'Sorumlu bilgisi kısıtlı', order: LAST }, task);
      else if (!ids.length) put('-', { title: 'Sorumlusu yok', order: LAST }, task);
      ids.forEach((id) => {
        const title = people.get(id)?.name || task.assigneeAvatarIdentities?.find((person) => String(person.employeeNo) === id)?.name || id;
        put(id, { title, person: people.get(id) || { id, name: title }, order: title }, task);
      });
    } else if (lane === 'proje') {
      put(String(task.projectId), { title: task.proje || 'Projesiz', code: task.projectCode, project: task.proje, order: task.projectCode || task.proje }, task);
    } else if (lane === 'oncelik') {
      const priority = resolvePriority(task.priority);
      put(priority.id, { title: priority.label, priority: priority.id, order: String(priority.order) }, task);
    } else {
      const branch = branchOf.get(String(task.wbsId));
      put(branch?.id || '-', { title: branch?.name || 'Dalı yok', code: branch?.code, order: branch?.code || LAST }, task);
    }
  }
  return [...lanes.values()].sort((left, right) => byText(left.order, right.order) || byText(left.title, right.title) || byText(left.id, right.id));
}

/** Her düğümü, kökün altındaki ana dalına bağlar; tek kök varsa dallar onun çocuklarıdır. */
export function branchLookup(tree) {
  const branches = tree.length === 1 && tree[0].children.length ? tree[0].children : tree;
  const lookup = new Map();
  const visit = (node, branch) => {
    lookup.set(String(node.id), branch);
    node.children.forEach((child) => visit(child, branch));
  };
  if (tree.length === 1) lookup.set(String(tree[0].id), tree[0]);
  branches.forEach((branch) => visit(branch, branch));
  return lookup;
}
