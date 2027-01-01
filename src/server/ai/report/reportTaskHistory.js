import 'server-only';
import { businessDate } from '../../../domain/calendar/businessDate.js';
import { addDays } from '../tools/rota/taskFacts.js';
import { detectNoteDuplicatesAndContradictions } from './reportNotes.js';

/** Denetim zamanının (ISO, UTC) Rota takvimindeki günü. Takvimin saat farkı tam saattir: aynı saatteki kayıtların günü bir kez hesaplanır. */
function auditDayReader() {
  const days = new Map();
  return (at) => {
    if (!at) return null;
    const hour = at.slice(0, 13);
    if (!days.has(hour)) days.set(hour, businessDate(new Date(at)));
    return days.get(hour);
  };
}

/** Görevin denetim geçişlerinden geçmiş bir günün durumunu ve eğrinin çizilen günlerindeki payını hesaplayan işlevler. */
export function reportTaskHistory({ baslangic, days, snapshotDay }) {
  const yesterday = addDays(snapshotDay, -1);
  const auditDay = auditDayReader();
  /** `completed` görevin kayıtlı bitiş günüdür. Şimdi açık olan görev yeniden açıldıysa, son kapanışıyla açılışı arasındaki günlerde kapalıydı. */
  const historyOf = (task, completed, entry) => {
    const { lastCompletedAuditAt: completedAt, lastReopenAt: reopenedAt, targetFinishHistory = [] } = entry ?? {};
    const done = task.status === 'done';
    const between = !done && completedAt && reopenedAt && Date.parse(completedAt) < Date.parse(reopenedAt);
    return {
      finished: done ? completed ?? auditDay(completedAt) : null,
      closed: between ? auditDay(completedAt) : null,
      reopened: between ? auditDay(reopenedAt) : null,
      changes: targetFinishHistory.map(({ at, before }) => ({ changedDay: auditDay(at), before }))
    };
  };
  const openOn = (task, { finished, closed, reopened }, day) => (task.status === 'done' ? finished > day : !closed || day < closed || day >= reopened);
  /** Görev o günün sonunda açık mıydı, açıksa gecikmiş miydi? */
  const stateOn = (task, history, day) => {
    if (task.createdDay > day || !openOn(task, history, day)) return [0, 0];
    const next = history.changes.find(({ changedDay }) => changedDay > day);
    const target = next ? next.before : task.targetFinish;
    return [1, target && target <= (day < yesterday ? day : yesterday) ? 1 : 0];
  };
  /** Bitiş günü bilinmeyen görev son değişikliğinden sonra bitmiş olamaz; ilk günden önce değiştiyse her günde kapalıdır. */
  const finishKnown = (task, { finished }) => task.status !== 'done' || Boolean(finished) || auditDay(task.updatedAt) <= days[0];
  /**
   * Terminin ilk geldiği gün. Termini bir kez gelen görev sonradan ertelense de gelmiş kalır; birikimli eğri geriye düşmez.
   * Her hedef yalnızca geçerli olduğu günlerde (önceki değişiklikten sonrakine kadar) gelebilir.
   */
  const dueDay = (task, { changes }) => {
    let from = task.createdDay > baslangic ? task.createdDay : baslangic;
    for (const { changedDay, before } of [...changes, { changedDay: null, before: task.targetFinish }]) {
      const day = before > from ? before : from;
      if (before >= baslangic && day <= days.at(-1) && (!changedDay || day < changedDay)) return day;
      if (changedDay > from) from = changedDay;
    }
    return null;
  };
  return { historyOf, stateOn, finishKnown, dueDay };
}

/** Sıralı denetim kayıtlarının özeti (`readTaskFacts` · `taskAuditTransitions` ile aynı alanlar). */
function summarize(records) {
  const completed = records.findLast(({ completion }) => completion);
  const reopened = records.findLast(({ reopen }) => reopen);
  const changes = records.filter(({ target }) => target);
  return {
    lastCompletedAuditAt: completed?.at ?? null,
    lastReopenAt: reopened?.at ?? null, lastReopenAuditId: reopened?.auditId ?? null,
    lastTargetFinishChangeAt: changes.at(-1)?.at ?? null, lastTargetFinishChangeAuditId: changes.at(-1)?.auditId ?? null,
    targetFinishHistory: changes
  };
}

const auditEvent = (taskId, occurredAt, auditId) => new Map(occurredAt ? [[taskId, { occurredAt, auditId }]] : []);

/**
 * Hangi projeler çıkarılırsa çıkarılsın sonucu belirleyebilecek kayıtlar: her projenin son kapanışı, son açılışı, son hedef
 * değişikliği ve eğri çiziliyorsa dönem başından sonraki her günün ilk hedef değişikliği.
 */
function decisiveRecords(records, { drawn, baslangic, auditDay }) {
  const [completed, reopened, changed, changedDays] = [new Map(), new Map(), new Map(), new Map()];
  const kept = new Set();
  for (const record of records) {
    const { formerProjectId } = record;
    if (record.completion) completed.set(formerProjectId, record);
    if (record.reopen) reopened.set(formerProjectId, record);
    if (!record.target) continue;
    changed.set(formerProjectId, record);
    const day = drawn ? auditDay(record.at) : baslangic;
    if (day <= baslangic || changedDays.get(formerProjectId) === day) continue;
    changedDays.set(formerProjectId, day);
    kept.add(record);
  }
  for (const last of [completed, reopened, changed]) for (const record of last.values()) kept.add(record);
  return records.filter((record) => kept.has(record));
}

/** Taslak bir saat saklandığından kayıtlar görev başına tek metinde tutulur; proje, `projectIds` içindeki sırasıyla (`order`) yazılır. */
const packRecords = (records, order) => JSON.stringify(records.map(({ at, auditId, formerProjectId, completion, reopen, target, before }) =>
  [Date.parse(at), auditId, order.get(formerProjectId) ?? -1, Number(completion), Number(reopen), Number(target), before]));
const unpackRecords = (packed, projectIds) => JSON.parse(packed).map(([at, auditId, project, completion, reopen, target, before]) =>
  ({ at: new Date(at).toISOString(), auditId, formerProjectId: projectIds[project] ?? null, completion, reopen, target, before }));

/**
 * Raporun, görevler başka projedeyken yazılmış kayıtlara bağı. Hangi projenin gerektiği önceden kestirilmez: `dependsOn`,
 * verilen projelerin kayıtları olmadan rapora giren bir sonucun (tamamlanma sayımı, not çelişkisi, çizilen eğri)
 * değişip değişmediğini o anda hesaplar. Yalnızca sonucu değiştirebilecek görevleri ve kayıtları tutar.
 *
 * @param {object} input
 * @param {object[]} input.tasks - `{ task, completed, records, counted, notes, evidenceId }`; `counted`, kapanış kaydı
 *   olmasaydı görevin gerçekleşen bitişiyle sayılacağı dönemleri bildirir.
 * @param {{ stock: boolean, due: boolean }} input.charts - Pakete giren eğriler.
 */
export function formerProjectRecords({ tasks, charts, baslangic, days, snapshotDay, period }) {
  const auditDay = auditDayReader();
  const drawn = charts.stock || charts.due;
  const projectIds = [...new Set(tasks.flatMap(({ records }) => records.map(({ formerProjectId }) => formerProjectId)).filter(Boolean))];
  const order = new Map(projectIds.map((projectId, index) => [projectId, index]));
  const items = tasks.filter(({ counted, notes }) => drawn || notes.length || counted.some(Boolean)).map(({ task, records, ...item }) => {
    const { id, status, createdDay, targetFinish, updatedAt } = task;
    const decisive = decisiveRecords(records, { drawn, baslangic, auditDay });
    return {
      ...item, task: item.notes.length ? task : { id, status, createdDay, targetFinish, updatedAt },
      projects: [...new Set(decisive.map(({ formerProjectId }) => formerProjectId).filter(Boolean))],
      records: packRecords(decisive, order)
    };
  }).filter(({ projects }) => projects.length);
  const outcome = ({ task, completed, counted, notes, evidenceId }, records, { historyOf, stateOn, finishKnown, dueDay }) => {
    const entry = summarize(records);
    const history = drawn ? historyOf(task, completed, entry) : null;
    const due = charts.due ? dueDay(task, history) : null;
    return JSON.stringify([
      counted.map((value) => value && !entry.lastCompletedAuditAt),
      notes.length ? detectNoteDuplicatesAndContradictions({
        noteEntries: notes, taskById: new Map([[task.id, task]]), taskEvidenceIdByTaskId: new Map([[task.id, evidenceId]]), today: snapshotDay, period,
        lastReopenAtByTaskId: auditEvent(task.id, entry.lastReopenAt, entry.lastReopenAuditId),
        lastTargetFinishChangeByTaskId: auditEvent(task.id, entry.lastTargetFinishChangeAt, entry.lastTargetFinishChangeAuditId)
      }) : [],
      charts.stock ? [finishKnown(task, history), ...[...days, snapshotDay].map((day) => stateOn(task, history, day))] : [],
      due && days.findIndex((day) => day >= due)
    ]);
  };
  // Aynı projeler kapalı kaldıkça önizleme ve indirme hesabı yinelemez.
  let last = null;
  return Object.freeze({
    projectIds: Object.freeze([...new Set(items.flatMap(({ projects }) => projects))]),
    dependsOn(closed) {
      const key = [...closed].sort().join();
      if (last?.key !== key) {
        const history = reportTaskHistory({ baslangic, days, snapshotDay });
        const depends = items.some((item) => {
          if (!item.projects.some((projectId) => closed.has(projectId))) return false;
          const records = unpackRecords(item.records, projectIds);
          return outcome(item, records.filter(({ formerProjectId }) => !closed.has(formerProjectId)), history) !== outcome(item, records, history);
        });
        last = { key, depends };
      }
      return last.depends;
    }
  });
}
