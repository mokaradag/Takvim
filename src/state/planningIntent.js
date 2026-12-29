import { resolveTaskWbsMoveAccess, resolveWbsMutationAccess } from './projectWritePolicy.js';

// Gerçek sistemde satır sürümü, sürümsüz Demo'da aynı değişmez kaydın kimliği.
export function sameRecord(before, current) {
  return Boolean(before && current && before.id === current.id && (before.version
    ? before.version === current.version : before === current));
}

export function sameRecords(expected, records) {
  if (!expected.length) return true;
  const byId = new Map(records.map((item) => [item.id, item]));
  return expected.every((item) => sameRecord(item, byId.get(item.id)));
}

export function samePlacement({ nodes = [], parentIds = [] }, wbs) {
  if (!sameRecords(nodes, wbs)) return false;
  if (!parentIds.length) return true;
  const expected = new Set(nodes.map((node) => node.id));
  const parents = new Set(parentIds);
  // Kaydı olmayan eski üst düğüm (kopuk bağlantı) taşımayı engellemez; bu arada ortaya çıkarsa çakışmadır.
  const missing = new Set(parentIds.filter((id) => !expected.has(id)));
  if (missing.size && wbs.some((node) => missing.has(node.id))) return false;
  const siblings = (items) => items.filter((node) => parents.has(node.parentId)).length;
  return siblings(nodes) === siblings(wbs);
}

export const stalePlan = () => ({ ok: false, error: { code: 'CONFLICT', message: 'Kayıt veya konum değişti. Güncel veriden yeniden seçin.' } });

// Kuyruk önceki yazmaları bitirdikten sonra, değişiklik kümesi türetilmeden hemen önce çalışır.
export function checkPlanningIntent(state, action, intent) {
  const { tasks = [], nodes = [] } = intent;
  const actual = state.session?.dataMode?.toLowerCase() === 'actual';
  if (actual && [...tasks, ...nodes].some((item) => !item.version)) return stalePlan();
  if (tasks.length && !sameRecords(tasks, state.tasks)) return stalePlan();
  if (!samePlacement(intent, state.wbs)) return stalePlan();
  if (action.type === 'task/save-draft') return null;
  const access = tasks.length
    ? resolveTaskWbsMoveAccess(state, tasks.map((task) => task.id), action.wbsId)
    : resolveWbsMutationAccess(state, action.type === 'wbs/add-child' ? action.parentId : action.id, action.type === 'wbs/move' ? action.parentId : null);
  return access.ok ? null : { ok: false, error: access };
}

export const uncertainPlan = () => ({
  ok: false, uncertain: true,
  error: { code: 'DATABASE_UNAVAILABLE', message: 'Kayıt sonucu doğrulanamadı. Yeni işlemden önce güncel verileri kontrol edin.' }
});

// Geri alma yalnızca bu yanıtla yazılan kayıtların doğrulanmış sürümlerine bağlanır.
export function confirmedIntent(state, intent, committed, changes) {
  const capture = (items, current, updates, writes) => {
    if (!items?.length) return [];
    const byId = new Map(current.map((item) => [item.id, item]));
    const changed = new Map(updates.map((item) => [item.id, item]));
    const written = new Set(writes.map((item) => item.id));
    return items.map((item) => {
      const saved = changed.get(item.id);
      const record = byId.get(item.id);
      if (!written.has(item.id)) {
        if (!sameRecord(item, record) || (saved && item.version && !sameRecord(item, saved))) return null;
        return record;
      }
      if (!saved) return null;
      if (!record || (item.version && (!saved.version || saved.version === item.version || saved.version !== record.version))) return null;
      return record;
    });
  };
  const tasks = capture(intent.tasks, state.tasks, committed.taskUpserts || [], changes.taskUpserts || []);
  const nodes = capture(intent.nodes, state.wbs, committed.wbsUpserts || [], changes.wbsUpserts || []);
  return tasks.includes(null) || nodes.includes(null) ? null : { tasks, nodes, parentIds: intent.parentIds };
}

const planFields = ['projectId', 'wbsId', 'plannedStart', 'plannedFinish', 'plannedDuration', 'plannedDurationDays', 'calendarId', 'targetFinish', 'status', 'progress', 'actualStart', 'actualFinish', 'isMilestone', 'milestone'];

/** Art arda yazılan iki yerel yamanın uçları; araya başka yazma girdiyse yalnız sonuncusu. */
export const chainLocalWrites = (first, next) => (first && next && sameRecord(first.after, next.before)
  ? { before: first.before, after: next.after } : next);

// Sadece kesintisiz yerel yama zincirinin iki ucunu eşleştir. Kuyruk başında sürüm yeniden denetlenir.
export function rebasePlanningIntent(intent, results) {
  if (!intent?.tasks?.length) return intent;
  const writes = new Map();
  for (const { ok, localWrite } of results || []) {
    if (ok && localWrite) writes.set(localWrite.before.id, chainLocalWrites(writes.get(localWrite.before.id), localWrite));
  }
  const tasks = intent.tasks.map((task) => {
    const write = writes.get(task.id);
    if (!write || !sameRecord(task, write.before)) return task;
    const { after } = write;
    if (after.id !== task.id || (task.version && (!after.version || after.version === task.version))) return task;
    if (planFields.some((key) => task[key] !== after[key])) return task;
    if (JSON.stringify(task.deps) !== JSON.stringify(after.deps)) return task;
    return after;
  });
  return { ...intent, tasks };
}
