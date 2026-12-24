import { depId, formatDependencyLag, relTypeOf } from '../../scheduling/dependencies/index.js';
import { taskMark } from './ganttTimeline.js';

/** Kilometre taşının okla arasındaki yarım genişlik. */
const POINT_REACH = 8;

/** Görevin ardılları: `Map(öncül kimliği → [{ task, dependency }])`. */
export function successorIndex(tasks) {
  const index = new Map();
  for (const task of tasks) {
    for (const dependency of task.deps || []) {
      const id = String(depId(dependency));
      if (!index.has(id)) index.set(id, []);
      index.get(id).push({ task, dependency });
    }
  }
  return index;
}

/** Görevin öncül ve ardıl zinciri; kendisi dâhil. */
export function taskChain(id, taskById, successors) {
  const chain = new Set([String(id)]);
  const walk = (next) => {
    const seen = new Set([String(id)]);
    const queue = [String(id)];
    while (queue.length) {
      for (const other of next(queue.pop())) {
        if (seen.has(other)) continue;
        seen.add(other);
        chain.add(other);
        queue.push(other);
      }
    }
  };
  walk((current) => (taskById.get(current)?.deps || []).map((dependency) => String(depId(dependency))).filter((other) => taskById.has(other)));
  walk((current) => (successors.get(current) || []).map(({ task }) => String(task.id)));
  return chain;
}

/** Proje kimliği → kritik ilişki anahtarları; satır başına doğrusal arama yapılmaz. */
export function criticalLinkSets(projects = {}) {
  return new Map(Object.entries(projects).map(([id, project]) => [id, new Set(project?.criticalDependencyKeys || [])]));
}

function endpoints(type, from, to) {
  const reach = (mark, side) => (mark.point ? mark.x + (side === 'R' ? POINT_REACH : -POINT_REACH) : side === 'R' ? mark.x + mark.w : mark.x);
  const fromSide = type[0] === 'S' ? 'L' : 'R';
  const toSide = type[1] === 'F' ? 'R' : 'L';
  return { fromX: reach(from, fromSide), toX: reach(to, toSide), fromSide, toSide };
}

/**
 * Çizilen satırlardan en az birine bağlı ilişkiler.
 *
 * İki ucu da ekrandan uzak olan ilişki hesaplanmaz: on bin görevlik ağda iş,
 * görünen satır sayısıyla sınırlı kalır.
 * @param {'critical'|'all'|'chain'} mode çizilen ilişkiler; seçili görevin ilişkileri her durumda çizilir
 * @param {Set<string>|null} chain öne çıkarılan zincir
 */
export function ganttLinks({ rows, range: [first, last], rowIndex, rowHeight, axis, successors, criticalSets, mode, selectedId = null, chain = null }) {
  const links = new Map();
  const add = (from, to, dependency) => {
    const fromIndex = rowIndex.get(String(from));
    const toIndex = rowIndex.get(String(to.id));
    if (fromIndex == null || toIndex == null) return;
    const type = relTypeOf(dependency);
    const id = `${from}-${to.id}-${type}`;
    if (links.has(id)) return;
    const critical = Boolean(criticalSets.get(String(to.projectId))?.has(`${from}::${to.id}`));
    const selected = chain ? chain.has(String(from)) && chain.has(String(to.id)) : selectedId != null && (from === String(selectedId) || String(to.id) === String(selectedId));
    if (!selected && (chain || (mode !== 'all' && !(mode === 'critical' && critical)))) return;
    const start = taskMark(axis, rows[fromIndex].task);
    const finish = taskMark(axis, to);
    if (!start || !finish) return;
    if (!start.w && !finish.w && start.x === finish.x && (start.x === 0 || start.x === axis.width)) return;
    links.set(id, {
      id, from: String(from), to: String(to.id), type, critical, selected,
      note: selected && (type !== 'FS' || dependency?.lagValue || dependency?.lagDays) ? [type, formatDependencyLag(dependency)].filter(Boolean).join(' ') : '',
      ...endpoints(type, start, finish),
      fromY: (fromIndex + 0.5) * rowHeight, toY: (toIndex + 0.5) * rowHeight
    });
  };
  for (let index = first; index < last; index += 1) {
    const task = rows[index]?.task;
    if (!task) continue;
    for (const dependency of task.deps || []) add(String(depId(dependency)), task, dependency);
    for (const { task: next, dependency } of successors.get(String(task.id)) || []) add(String(task.id), next, dependency);
  }
  return [...links.values()];
}

/** İşaretinin sağ ucundan ok çıkan ya da sağ ucuna ok giren görevler; adları okun dönüşünden sonra yazılır. */
export function rightLinkedTasks(links) {
  return new Set(links.flatMap(({ from, to, fromSide, toSide }) => [fromSide === 'R' ? from : null, toSide === 'R' ? to : null]).filter(Boolean));
}
