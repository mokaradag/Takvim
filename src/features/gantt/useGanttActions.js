'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useAppState } from '../../state/AppStateProvider';
import { useTaskActions } from '../../state/hooks';
import { resolveTaskMutationAccess } from '../../state/projectWritePolicy.js';
import { taskEditorPatch } from '../../state/taskEditorCommit.js';
import { fmt } from '../../scheduling/dates/index.js';
import { planChangeBlock } from './ganttPlanChange.js';

const holds = (task, values) => Object.entries(values).every(([key, value]) => (task[key] ?? null) === (value ?? null));

/**
 * Çizelgeden yapılan değişiklikler: plan tarihi, dağılım düğümü ve geri alma.
 *
 * Yeni bir yazma ya da yetki yolu açmaz: karar görev penceresinin kullandığı
 * ilkedendir, kayıt sürüm denetimli görev kaydından geçer. Sunucu her değişikliği
 * ayrıca doğrular.
 */
export function useGanttActions() {
  const state = useAppState();
  const { tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars } = state;
  const { saveTaskEdits, moveTaskToWbs } = useTaskActions();
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const scope = useMemo(
    () => ({ tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars }),
    [tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars]
  );
  const accessTo = useCallback((task) => resolveTaskMutationAccess(scope, task.id, {}), [scope]);

  /** Aynı anda tek kayıt; ikinci basış yeni istek üretmez. */
  const run = async (write, done) => {
    if (running.current) return { ok: false, busy: true };
    running.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await write();
      if (result?.ok) setNotice(done);
      return result;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  /** `version`: değişikliğin dayandığı görev sürümü. Görev o sırada değiştiyse kayıt çakışma döner. */
  const savePlan = (task, change, version, undone = false) => run(
    () => saveTaskEdits([{ id: task.id, version, patch: taskEditorPatch(task, change) }], { taskId: task.id, external: true }),
    {
      text: undone
        ? `“${task.task}” önceki tarihlerine döndü.`
        : `“${task.task}” ${fmt(change.plannedStart ?? task.plannedStart)} – ${fmt(change.plannedFinish ?? task.plannedFinish)} olarak kaydedildi.`,
      revert: undone ? null : {
        kind: 'plan', id: task.id, now: change,
        before: Object.fromEntries(Object.keys(change).map((key) => [key, task[key] ?? null]))
      }
    }
  );
  const moveTo = (task, node, undone = false) => run(
    () => moveTaskToWbs(task.id, node.id),
    {
      text: undone ? `“${task.task}” önceki düğümüne döndü.` : `“${task.task}” ${node.name} altına taşındı.`,
      revert: undone || !task.wbsId ? null : { kind: 'wbs', id: task.id, now: { wbsId: node.id }, before: { wbsId: task.wbsId } }
    }
  );

  // Görev bu arada yeniden değiştiyse geri alma sunulmaz: başkasının değişikliği ezilmez.
  const { revert, ...message } = notice || {};
  const changed = revert && tasks.find((task) => task.id === revert.id);
  const undoable = changed && holds(changed, revert.now)
    && (revert.kind === 'wbs' ? accessTo(changed).canChooseWbs : !planChangeBlock(changed, accessTo(changed)));
  const undo = undoable
    ? async () => {
      const result = revert.kind === 'wbs'
        ? await moveTo(changed, { id: revert.before.wbsId }, true)
        : await savePlan(changed, revert.before, changed.version, true);
      if (!result.ok && !result.busy) setNotice({ text: result.error?.message || 'Değişiklik geri alınamadı.', failed: true });
    }
    : null;

  return { accessTo, savePlan, moveTo, busy, notice: notice && { ...message, undo }, notify: setNotice, dismiss: () => setNotice(null) };
}
