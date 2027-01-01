'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useAppState } from '../../state/AppStateProvider';
import { useTaskActions } from '../../state/hooks';
import { indexedTaskAccess, resolveTaskMutationAccess } from '../../state/projectWritePolicy.js';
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
  const running = useRef(false);
  const access = useMemo(
    () => ({ tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars }),
    [tasks, projects, assignableProjects, assignmentScopeSicils, currentUser, calendars]
  );
  const lookup = useMemo(() => indexedTaskAccess(access), [access]);
  const canAssign = useCallback((task) => {
    const result = lookup(task.id);
    return Boolean(result.ok && result.canManageAssignees
      && ((task.assigneeIds || []).length || (!task.assigneeCount && !task.sorumlu?.length)));
  }, [lookup]);

  // Aday kümesi yalnızca kapsamlı ve kapsamsız iki türdür; her satır için yeniden kurulmaz.
  const scopeFor = useCallback((task) => {
    const project = [...(projects || []), ...(assignableProjects || [])].find((item) => String(item.id) === String(task.projectId));
    return taskPersonnelScope({ project, isExecutive, isSystemAdmin, assignmentScopeSicils });
  }, [projects, assignableProjects, isExecutive, isSystemAdmin, assignmentScopeSicils]);
  const candidateOptions = useMemo(() => {
    const cache = new Map();
    return (task) => {
      const scope = scopeFor(task);
      const key = scope ? 'kapsam' : 'rehber';
      if (!cache.has(key)) {
        cache.set(key, assigneeCandidates(people, scope).slice()
          .sort((left, right) => left.name.localeCompare(right.name, 'tr')).map(assigneeOption));
      }
      return cache.get(key);
    };
  }, [people, scopeFor]);
  const optionsFor = useCallback((task) => {
    const assigned = new Set((task.assigneeIds || []).map(String));
    return candidateOptions(task)
      .filter((option) => !assigned.has(String(option.value)));
  }, [candidateOptions]);

  const permitted = (task, ids) => {
    const scope = scopeFor(task);
    return canAssign(task) && (!scope || (ids.length > 0 && ids.every((id) => scope.has(id))))
      && resolveTaskMutationAccess(access, task.id, { assigneeIds: ids }).ok;
  };
  /** Kayıt gerçekten yapıldıysa `true`, yapılmadıysa `false`, yapılıp yapılmadığı bilinmiyorsa `null` döner. */
  const save = async (taskId, expected, assigneeIds, message, allowUndo = false) => {
    const task = tasks.find((item) => item.id === taskId);
    if (running.current) return false;
    const current = (task?.assigneeIds || []).map(String);
    if (!task || current.length !== expected.length || !current.every((id) => expected.includes(id))
      || !permitted(task, assigneeIds)) {
      setNotice({ text: 'Sorumlular veya atama yetkisi değişti. Güncel görevi kontrol edin.', failed: true });
      return false;
    }
    const patch = taskEditorPatch(task, taskAssigneeMutationPatch(task, people, assigneeIds));
    if (!patch.assigneeIds) {
      setNotice({ text: 'Sorumlu değişikliği doğrulanamadı.', failed: true });
      return false;
    }
    running.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await saveTaskEdits([{ id: task.id, version: task.version, patch }], { taskId: task.id, external: true });
      setNotice(result?.ok
        ? { text: message, taskId, expected: assigneeIds, previous: allowUndo ? current : null }
        : { text: result?.error?.message || 'Sorumlu değişikliği kaydedilemedi.', failed: true });
      return result?.error?.code === 'DATABASE_UNAVAILABLE' ? null : Boolean(result?.ok);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const changed = notice?.previous && tasks.find((task) => task.id === notice.taskId);
  const undo = changed && changed.assigneeIds?.length === notice.expected.length
    && changed.assigneeIds.every((id) => notice.expected.includes(String(id))) && permitted(changed, notice.previous)
    ? () => save(changed.id, notice.expected, notice.previous, 'Önceki sorumlular geri yüklendi.')
    : null;

  /** `fromId` verilirse iş o kişiden devredilir; verilmezse kişi sorumlulara eklenir. */
  const assign = (task, personId, fromId = null) => {
    const current = (task.assigneeIds || []).map(String);
    const next = fromId == null ? [...current, String(personId)] : current.map((id) => (id === String(fromId) ? String(personId) : id));
    const label = people.find((person) => String(person.id) === String(personId))?.name || personId;
    const name = people.filter((person) => person.name === label).length > 1 ? `${label} (${personId})` : label;
    return save(task.id, current, next, `“${task.task}” ${name} üzerine ${fromId == null ? 'atandı' : 'devredildi'}.`, true);
  };

  return { canAssign, optionsFor, candidatesFor: candidateOptions, assign, busy, notice: notice && { ...notice, undo }, dismiss: () => setNotice(null) };
}
