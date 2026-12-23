'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useAppState } from '../../state/AppStateProvider';
import { useTaskActions } from '../../state/hooks';
import { resolveTaskMutationAccess } from '../../state/projectWritePolicy.js';
import { taskEditorPatch } from '../../state/taskEditorCommit.js';
import { taskPersonnelScope } from '../../state/taskPersonnelScope.js';
import { assigneeCandidates } from '../task-detail/assigneeSearch.js';
import { taskAssigneeMutationPatch } from '../task-detail/taskAssigneeDisplay.js';
import { assigneeOption } from '../task-detail/useTaskEditorFields.jsx';

/**
 * Ekip sayfasından sorumlu atama ve devretme.
 *
 * Görev penceresiyle AYNI yazma yetkisini, aynı aday kapsamını ve aynı sürüm
 * denetimli kaydı kullanır; yeni bir yetki yolu açmaz. Yetki yoksa seçici
 * gösterilmez, başka birimden kişi talebi görev penceresinden yapılır.
 */
export function useQuickAssign() {
  const {
    tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars, people, isExecutive, isSystemAdmin
  } = useAppState();
  const { saveTaskEdits } = useTaskActions();
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const latestTasks = useRef(tasks);
  latestTasks.current = tasks;

  const access = useMemo(
    () => ({ tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars }),
    [tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars]
  );
  const canAssign = useCallback((task) => {
    const result = resolveTaskMutationAccess(access, task.id, {});
    return Boolean(result.ok && result.canManageAssignees);
  }, [access]);

  // Aday kümesi yalnızca kapsamlı ve kapsamsız iki türdür; her satır için yeniden kurulmaz.
  const candidateOptions = useMemo(() => {
    const cache = new Map();
    return (scope) => {
      const key = scope ? 'kapsam' : 'rehber';
      if (!cache.has(key)) {
        cache.set(key, assigneeCandidates(people, scope).slice()
          .sort((left, right) => left.name.localeCompare(right.name, 'tr')).map(assigneeOption));
      }
      return cache.get(key);
    };
  }, [people]);
  const optionsFor = useCallback((task) => {
    const project = [...(projects || []), ...(assignableProjects || [])].find((item) => String(item.id) === String(task.projectId));
    const assigned = new Set((task.assigneeIds || []).map(String));
    return candidateOptions(taskPersonnelScope({ project, isExecutive, isSystemAdmin, assignmentScopeSicils }))
      .filter((option) => !assigned.has(String(option.value)));
  }, [projects, assignableProjects, candidateOptions, isExecutive, isSystemAdmin, assignmentScopeSicils]);

  const save = async (taskId, assigneeIds, message, undoIds = null) => {
    const task = latestTasks.current.find((item) => item.id === taskId);
    if (!task || busy) return;
    setBusy(true);
    setNotice(null);
    const patch = taskEditorPatch(task, taskAssigneeMutationPatch(task, people, assigneeIds));
    const result = await saveTaskEdits([{ id: task.id, version: task.version, patch }], { taskId: task.id });
    setBusy(false);
    setNotice(result?.ok
      ? { text: message, undo: undoIds && (() => save(taskId, undoIds, `“${task.task}” önceki sorumlularına döndü.`)) }
      : { text: result?.error?.message || 'Sorumlu değişikliği kaydedilemedi.', failed: true });
  };

  /** `fromId` verilirse iş o kişiden devredilir; verilmezse kişi sorumlulara eklenir. */
  const assign = (task, personId, fromId = null) => {
    const current = (task.assigneeIds || []).map(String);
    const next = fromId == null ? [...current, String(personId)] : current.map((id) => (id === String(fromId) ? String(personId) : id));
    const name = people.find((person) => String(person.id) === String(personId))?.name || personId;
    return save(task.id, next, `“${task.task}” ${name} üzerine ${fromId == null ? 'atandı' : 'devredildi'}.`, current);
  };

  return { canAssign, optionsFor, assign, busy, notice, dismiss: () => setNotice(null) };
}
