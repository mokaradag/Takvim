import { flowOutlook } from '../../scheduling/flow/outlook.js';

const PARTIAL = (project) => project.accessLevel === 'PARTIAL' || project.schedulingCapability === 'SUPPRESSED_PARTIAL';

/** Son hesaplar kümenin ilk görevinde saklanır; görevler bellekten düşünce sonuçları da düşer. */
const known = new WeakMap();
/** Aynı görevle başlayan kapsam ve süre seçenekleri kadar. */
const KEPT = 4;
const NONE = Object.freeze([]);
const sameTasks = (left, right) => left === right || (left.length === right.length && left.every((task, index) => task === right[index]));

/**
 * Bir görev kümesinin öngörüsü. Aynı görevler, gün, takvim ve süre için hesap bir kez
 * yapılır; Ana sayfa, Karar Destek ve öteki sayfalar aynı sonucu okur. Her sayfa kümeyi
 * kendi süzgeciyle kurduğu için diziler değil içindeki görevler karşılaştırılır.
 */
export function sharedOutlook({ tasks, projects = NONE, today, calendar, horizon = 8 }) {
  const kept = known.get(tasks[0]) ?? [];
  const found = kept.find((entry) => entry.today.getTime() === today.getTime() && entry.calendar === calendar && entry.projects === projects && entry.horizon === horizon && sameTasks(entry.tasks, tasks));
  if (found) return found.outlook;
  const used = new Set(tasks.map((task) => String(task.projectId)));
  const partial = projects.filter((project) => used.has(String(project.id)) && PARTIAL(project)).length;
  const outlook = flowOutlook({ tasks, today, calendar, horizon, partial });
  if (tasks.length) known.set(tasks[0], [...kept.slice(1 - KEPT), { tasks, today, calendar, projects, horizon, outlook }]);
  return outlook;
}
