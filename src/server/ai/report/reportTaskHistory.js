import 'server-only';
import { businessDate } from '../../../domain/calendar/businessDate.js';
import { addDays } from '../tools/rota/taskFacts.js';
import { detectNoteDuplicatesAndContradictions } from './reportNotes.js';

/** Görevin denetim geçişlerinden geçmiş bir günün durumunu ve eğrinin çizilen günlerindeki payını hesaplayan işlevler. */
export function reportTaskHistory({ baslangic, days, snapshotDay }) {
  const yesterday = addDays(snapshotDay, -1);
  const auditDays = new Map();
  const auditDay = (at) => {
    if (at && !auditDays.has(at)) auditDays.set(at, businessDate(new Date(at)));
    return at ? auditDays.get(at) : null;
  };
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
 * Raporun, görevler başka projedeyken yazılmış kayıtlara bağı. Hangi projenin gerektiği önceden kestirilmez: `dependsOn`,
 * verilen projelerin kayıtları olmadan rapora giren bir sonucun (tamamlanma sayımı, not çelişkisi, çizilen eğri)
 * değişip değişmediğini o anda hesaplar. Yalnızca aşağıda verilen görevleri tutar.
 *
 * @param {object} input
 * @param {object[]} input.tasks - `{ task, completed, records, counted, notes, evidenceId }`; `counted`, kapanış kaydı
 *   olmasaydı görevin gerçekleşen bitişiyle sayılacağı dönemleri bildirir.
 * @param {{ stock: boolean, due: boolean }} input.charts - Pakete giren eğriler.
 */
export function formerProjectRecords({ tasks, charts, baslangic, days, snapshotDay, period }) {
  const { historyOf, stateOn, finishKnown, dueDay } = reportTaskHistory({ baslangic, days, snapshotDay });
  const outcome = ({ task, completed, counted, notes, evidenceId }, records) => {
    const entry = summarize(records);
    const history = historyOf(task, completed, entry);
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
  return Object.freeze({
    projectIds: Object.freeze([...new Set(tasks.flatMap(({ records }) => records.map(({ formerProjectId }) => formerProjectId)).filter(Boolean))]),
    dependsOn: (projectIds) => tasks.some((item) => {
      const rest = item.records.filter(({ formerProjectId }) => !projectIds.has(formerProjectId));
      return rest.length < item.records.length && outcome(item, rest) !== outcome(item, item.records);
    })
  });
}
