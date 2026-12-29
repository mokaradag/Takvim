'use client';
import { selectSuccessors } from './taskSuccessorPolicy.js';
import { prepareTaskLifecycleIntent } from '../../state/appState.js';
import { fetchAssignmentCoordinations, submitAssignmentCoordination } from '../../data/api/assignmentCoordinationClient.js';
import { NO_ASSIGNMENT_REQUEST } from '../assignment-coordination/useAssignmentRequestDraft.js';
import { scheduleRequestItems } from '../schedule-change/scheduleRequestQueryState.js';
import { useScheduleRequestQuery } from '../schedule-change/useScheduleRequestQuery.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  useAllPeople, useAllProjects, useAllTasks, useAssignmentScopeSicils, useCalendars, useTaskAssignmentScope, useCurrentUser,
  useScheduleRequests, useSelectedTask, useTaskCreationDraft, useTaskActions
} from '../../state/hooks';
import { projectWriteFailure, resolveTaskMutationAccess, taskCreationScopeInProject } from '../../state/projectWritePolicy.js';
import { resolveTaskEditorAccess, taskEditorPatch } from '../../state/taskEditorCommit.js';
import { resolveTaskCalendar } from '../../scheduling/calendars';
import { ReadOnlyTaskDrawer } from './ReadOnlyTaskDrawer';
import { TaskComposer } from './TaskComposer';
import { TaskDrawer } from './TaskDrawer';
import { taskWindowLayout } from './taskWindowLayout.js';
import { normalizeTaskAssigneePatch } from './taskAssigneePatch.js';

function TaskEditor({
  task, creationDraft, tasks, projects, assignableProjects, people, currentUser, scheduleRequests,
  planDetailsOpen, onPlanDetailsChange, planOpen, setPlanOpen, nextDraftPlanRef, newTask, composerLayout, windowPreference, windowPlace, sequence, openerRef, stepFocusRef, commandOpener
}) {
  const { openTask, closeTask, saveTaskEdits, deleteTask, submitScheduleChange, updateTaskDraft, cancelTaskDraft, saveTaskDraft, registerTaskEditorDraft, reloadData } = useTaskActions();
  // Pencerenin içinden başka göreve geçildiğinde kapanış odağı ilk açan öğede kalır.
  const [restoreFocusRef] = useState(() => {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    if (!active?.closest?.('.task-window')) openerRef.current = commandOpener?.current || active;
    return {
      get current() {
        const opener = openerRef.current;
        if (opener?.isConnected && !opener.closest?.('[hidden], [inert]') && opener !== document.body) return opener;
        return document.querySelector('.app.is-focus-view .hero-title') ?? opener;
      }
    };
  });
  const [displayTask, setDisplayTask] = useState(task);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const pendingRef = useRef(new Map());
  const seriesRef = useRef(false);
  const [generateSeries, setGenerateSeries] = useState(false);
  // Bekleyen atama talebi de kaydedilmemiş değişikliktir: göreve geçiş ve sayfa
  // yenilemesi onu sormadan atmaz.
  const [requestDraft, setRequestDraft] = useState(NO_ASSIGNMENT_REQUEST);
  const requestPending = requestDraft.requested.length > 0;
  const requestRef = useRef(false);
  const uncertainRequests = useRef([]);
  useEffect(() => { requestRef.current = requestPending; }, [requestPending]);
  const [edits, setEdits] = useState(pendingRef.current);
  const replaceEdits = (next) => {
    pendingRef.current = next;
    setEdits(next);
  };
  const editedTasks = useMemo(() => edits.size ? tasks.map((item) => {
    const edit = edits.get(item.id);
    return edit ? { ...item, ...edit.patch } : item;
  }) : tasks, [tasks, edits]);
  const draftOpen = Boolean(creationDraft);
  const successorCount = useMemo(() => draftOpen ? selectSuccessors(task.id, editedTasks).length : 0, [draftOpen, task.id, editedTasks]);
  const saveRef = useRef(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => registerTaskEditorDraft?.((id) => (
    id == null || id === task.id
      ? pendingRef.current.size > 0 || seriesRef.current || requestRef.current
      : pendingRef.current.has(id)
  )), [registerTaskEditorDraft, task.id]);
  const isCreating = creationDraft?.task?.id === task.id;
  // İlk oluşturma isteği sürerken pencere değişmez; atama talebi başarısız olup görev
  // TaskDrawer'a geçtikten sonraki yeniden denemelerde oluşturma yüzeyi geri gelmez.
  const [inInitialCreation, setInInitialCreation] = useState(isCreating);
  useEffect(() => {
    if (!isCreating && !saving) setInInitialCreation(false);
  }, [isCreating, saving]);
  const composing = isCreating || (inInitialCreation && saving);
  // Pencerede açılıp kapanan plan bölümü yalnızca bu taslağı etkiler; varsayılan
  // ancak açıkça istenince yazılır.
  const [draftPlanOpen, setDraftPlanOpen] = useState(nextDraftPlanRef.current ?? planDetailsOpen);
  const draftPlanOpenRef = useRef(draftPlanOpen);
  draftPlanOpenRef.current = draftPlanOpen;
  useEffect(() => { nextDraftPlanRef.current = null; }, [nextDraftPlanRef]);
  const calendars = useCalendars();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const writeState = { projects, tasks, assignableProjects, assignmentScopeSicils, currentUser, calendars };

  useEffect(() => {
    setDisplayTask({ ...task, ...pendingRef.current.get(task.id)?.patch });
  }, [task]);

  const creationConflict = (projectId, changing) => {
    const scope = taskCreationScopeInProject(writeState, projectId);
    if (changing || scope !== 'FULL') {
      if (task.deps?.length || pendingRef.current.size) return 'Öncül ve ardıl bağlantılarını kaldırın veya uygun projeyi seçin.';
      if (scope !== 'FULL' && (task.milestone || task.isMilestone)) return 'Bu projede kilometre taşı oluşturamazsınız. Önce kilometre taşı seçimini kaldırın.';
    }
    return scope === 'ASSIGNEE_CREATE' && !task.targetFinish ? 'Bu proje için termin seçin.' : null;
  };
  const onUpdate = (taskId, patch) => {
    if (saveRef.current) return Promise.resolve({ ok: false, error: { message: 'Kayıt işlemi sürüyor.' } });
    if (isCreating && taskId === task.id) {
      if (patch.projectId && patch.projectId !== task.projectId) {
        const reason = creationConflict(patch.projectId, true);
        if (reason) {
          setSaveError(reason);
          return Promise.resolve({ ok: false, error: { message: reason } });
        }
      }
      return Promise.resolve(updateTaskDraft(taskId, patch)).then((result) => {
        if (!result?.cancelled) setSaveError(result?.ok ? null : result?.error?.message || 'Görev değişikliği uygulanamadı.');
        if (result?.ok && Object.hasOwn(patch, 'recurrence') && !patch.recurrence) {
          seriesRef.current = false;
          setGenerateSeries(false);
        }
        return result;
      });
    }
    const previousTask = { ...tasks.find((item) => item.id === taskId), ...pendingRef.current.get(taskId)?.patch };
    try {
      patch = prepareTaskLifecycleIntent({ ...writeState, tasks: [previousTask] }, taskId, patch, (message) => window.confirm(message));
    } catch (error) {
      setSaveError(error.message);
      return Promise.resolve({ ok: false, error });
    }
    if (!patch) return Promise.resolve({ ok: false, cancelled: true });
    const normalized = normalizeTaskAssigneePatch(patch, people);
    const previous = pendingRef.current.get(taskId);
    const combined = { ...previous?.patch, ...patch, ...normalized.patch };
    const access = normalized.ok ? resolveTaskEditorAccess(writeState, taskId, combined) : normalized.error;
    if (!normalized.ok || !access.ok) {
      setSaveError(access.message);
      return Promise.resolve(projectWriteFailure('task/update', access));
    }
    const next = new Map(pendingRef.current);
    if (taskId === task.id && patch.projectId && patch.projectId !== displayTask.projectId) {
      for (const id of next.keys()) if (id !== task.id) next.delete(id);
    }
    const original = tasks.find((item) => item.id === taskId);
    const entry = { id: taskId, version: previous?.version || original?.version, patch: combined };
    if (Object.keys(taskEditorPatch(original, combined)).length) next.set(taskId, entry);
    else next.delete(taskId);
    replaceEdits(next);
    if (taskId === task.id) setDisplayTask((current) => ({ ...current, ...entry.patch }));
    setSaveError(null);
    return Promise.resolve({ ok: true, value: entry, staged: true });
  };

  /**
   * Kaydetmeden SONRA gönderilen atama talebi.
   *
   * Talep edilen kişi görev yazmasına hiç girmez: görev kalıcılaştıktan sonra
   * ayrı ve yetkisi sunucuda yeniden doğrulanan bir uç çağrılır. Talep
   * gönderilemezse görev kaydı korunur, panel açık kalır ve hata gösterilir.
   */
  const submitAssignmentRequest = async (taskId, request) => {
    if (!request?.assigneeSicils?.length) return { ok: true };
    // Kaydın kimliği alınamadıysa talep SESSİZCE atlanmaz: panel kapanıyor,
    // kullanıcı talebin gittiğini sanıyordu.
    if (!taskId) {
      const message = 'Görev kimliği alınamadığı için atama talebi gönderilemedi.';
      setSaveError(message);
      return { ok: false, message };
    }
    // Sunucu aynı görev ve alıcı için açık talebi kapatır. Ayrık alıcıların gönderimi bağımsızdır.
    let original = uncertainRequests.current.find((item) => item.taskId === taskId
      && request.assigneeSicils.some((id) => item.request.assigneeSicils.includes(id)));
    if (!original) {
      const result = await submitAssignmentCoordination({ taskId, ...request });
      if (result.ok && (result.value?.id || result.value?.ok && Array.isArray(result.value.items))) return result;
      if (!result.ok && !result.uncertain && !['NETWORK', 'INVALID_RESPONSE'].includes(result.code)) {
        setSaveError(result.message || 'Atama talebi gönderilemedi.');
        return result;
      }
      original = { taskId, request, newTask: isCreating };
      uncertainRequests.current.push(original);
    }
    // Yeni görevin önceki bir talebi olamaz. Eski görevde aynı içerik tek başına gönderimi kanıtlamaz.
    const sent = await fetchAssignmentCoordinations({ tab: 'sent', taskId, pageSize: 100 });
    if (original.newTask && sent.ok && request.message === original.request.message
      && request.assigneeSicils.length === original.request.assigneeSicils.length
      && request.assigneeSicils.every((id) => original.request.assigneeSicils.includes(id)
        && sent.value.items.some((item) => item?.isRequester && item.mode === 'REQUEST' && item.taskId === taskId
          && Number(item.assigneeSicil) === id && item.requesterMessage === request.message))) {
      uncertainRequests.current = uncertainRequests.current.filter((item) => item !== original);
      return { ok: true };
    }
    const message = 'Atama talebinin sonucu doğrulanamadı. Tekrar gönderilmedi. Talepler › Gönderdiklerim bölümünü kontrol edin.';
    setSaveError(message);
    return { ok: false, message };
  };

  const onSave = (input, options = {}) => {
    if (saveRef.current) return saveRef.current;
    setSaving(true);
    setSaveError(null);
    const { assignmentRequest = null, ...saveOptions } = options;
    const pending = (async () => {
      let result;
      if (isCreating) {
        const reason = creationConflict(input.projectId, false);
        if (reason) {
          setSaveError(reason);
          return { ok: false, error: { message: reason } };
        }
        result = await saveTaskDraft(input, { generateSeries: seriesRef.current, ...saveOptions, syncKeywordCatalog: true, relatedEdits: [...pendingRef.current.values()] });
      } else {
        const previous = pendingRef.current.get(task.id);
        const edits = new Map(pendingRef.current);
        edits.set(task.id, { id: task.id, version: previous?.version || task.version, patch: taskEditorPatch(task, input) });
        result = await saveTaskEdits([...edits.values()], {
          generateSeries: seriesRef.current, ...saveOptions, taskId: task.id, syncKeywordCatalog: true,
          onRebase: (rebased) => {
            for (const edit of rebased) {
              const staged = pendingRef.current.get(edit.id);
              if (staged) pendingRef.current.set(edit.id, { ...staged, version: edit.version });
            }
          }
        });
      }
      if (result?.ok) {
        replaceEdits(new Map());
        seriesRef.current = false;
        setGenerateSeries(false);
        const requestResult = await submitAssignmentRequest(
          isCreating ? result.value?.id : task.id,
          assignmentRequest
        );
        if (!requestResult.ok) return { ok: false, error: { message: requestResult.message } };
        if (assignmentRequest) {
          requestRef.current = false;
          setRequestDraft(NO_ASSIGNMENT_REQUEST);
          await reloadData?.({ preserveFailedTaskUpdates: true });
        }
        if (isCreating) newTask?.remember(input.projectId);
        if (mountedRef.current) await closeTask();
      } else {
        setSaveError(result?.error?.message || 'Görev kaydedilemedi.');
      }
      return result;
    })().catch((error) => {
      setSaveError(error.message || 'Görev kaydedilemedi.');
      return { ok: false, error };
    }).finally(() => { saveRef.current = null; setSaving(false); });
    saveRef.current = pending;
    return pending;
  };

  const onDelete = async (id) => {
    if (saveRef.current) return;
    setSaveError(null);
    setSaving(true);
    const pending = Promise.resolve().then(() => deleteTask(id));
    saveRef.current = pending;
    try {
      const result = await pending;
      if (!result?.ok) setSaveError(result?.error?.message || 'Görev silinemedi.');
    } catch {
      setSaveError('Görevin silinme sonucu alınamadı. Sayfayı yenileyin.');
    } finally {
      saveRef.current = null;
      if (mountedRef.current) setSaving(false);
    }
  };

  const common = {
    restoreFocusRef,
    onUpdate,
    onSave,
    isSaving: saving,
    hasUnsavedChanges: edits.size > 0 || generateSeries || requestPending,
    saveError,
    // Bekleyen ilişki düzenlemeleri kaydedilmeden önce de listede görünür.
    tasks: editedTasks,
    requestDraft,
    onRequestDraftChange: setRequestDraft,
    onUpdateRelatedTask: onUpdate,
    onPrepareSeries: () => { seriesRef.current = true; setGenerateSeries(true); return { ok: true, staged: true }; }
  };
  const close = (leave) => () => {
    if (saveRef.current) return;
    pendingRef.current = new Map();
    seriesRef.current = false;
    requestRef.current = false;
    return leave();
  };
  if (composing) {
    const creationScope = taskCreationScopeInProject(writeState, task.projectId);
    const canManageDraft = creationScope === 'FULL' || creationScope === 'ASSIGNMENT';
    return (
      <TaskComposer
        {...common}
        task={task}
        successorCount={successorCount}
        generateSeries={generateSeries}
        onClose={close(cancelTaskDraft)}
        layout={composerLayout}
        creator={{ ...currentUser, createdAt: creationDraft?.createdAt }}
        selfOnly={creationScope === 'ASSIGNEE_CREATE'}
        canManageAssignees={canManageDraft}
        canChooseWbs={Boolean(creationScope) && creationScope !== 'ASSIGNMENT'}
        canManageStructure={creationScope === 'FULL'}
        canManageRecurrence={Boolean(creationScope)}
        planDetailsOpen={draftPlanOpen}
        defaultPlanDetailsOpen={planDetailsOpen}
        onPlanDetailsChange={setDraftPlanOpen}
        onDefaultPlanDetailsChange={onPlanDetailsChange}
        onCreateNext={async (input, options) => {
          const result = await onSave(input, options);
          // Aynı projede ardışık görev girişi: yalnızca proje, sorumlular ve pencerenin görünümü sürer.
          if (result?.ok) {
            nextDraftPlanRef.current = draftPlanOpenRef.current;
            const next = await newTask?.open({ projectId: input.projectId, assigneeIds: input.assigneeIds, sorumlu: input.sorumlu });
            if (next?.ok === false && !next.pending) {
              nextDraftPlanRef.current = null;
              window.alert('Görev kaydedildi. ' + (next.error?.message || 'Yeni taslak açılamadı.'));
            }
          }
          return result;
        }}
      />
    );
  }

  const windowProps = {
    layout: taskWindowLayout(windowPreference, windowPlace),
    sequence,
    stepFocusRef,
    onStep: async (id, step) => {
      stepFocusRef.current = step;
      const result = await openTask(id);
      if (!result?.ok) stepFocusRef.current = null;
    }
  };
  if (!resolveTaskMutationAccess(writeState, task.id, {}).ok) return <ReadOnlyTaskDrawer task={task} calendar={resolveTaskCalendar(task, projects, calendars)} onClose={closeTask} restoreFocusRef={restoreFocusRef} {...windowProps} />;
  const draftAccess = resolveTaskEditorAccess(writeState, task.id, pendingRef.current.get(task.id)?.patch);
  return (
    <TaskDrawer
      {...common}
      {...windowProps}
      task={displayTask}
      savedTask={task}
      onClose={close(closeTask)}
      onDelete={onDelete}
      canManageAssignees={draftAccess.canManageAssignees}
      canControlSchedule={draftAccess.canControlSchedule}
      canEditTargetFinish={draftAccess.canEditTargetFinish}
      canProposeSchedule={draftAccess.canProposeSchedule}
      canDelete={draftAccess.canDelete}
      canManageRecurrence={draftAccess.canManageRecurrence}
      canManageStructure={draftAccess.canManageStructure}
      canChooseWbs={draftAccess.canChooseWbs}
      scheduleRequests={scheduleRequests.filter((request) => String(request.taskId) === String(task.id))}
      onProposeSchedule={submitScheduleChange}
      onOpenTask={openTask}
      onRevert={() => {
        replaceEdits(new Map());
        seriesRef.current = false;
        setGenerateSeries(false);
        setRequestDraft(NO_ASSIGNMENT_REQUEST);
        setSaveError(null);
        setDisplayTask(task);
      }}
      generateSeries={generateSeries}
      planDetailsOpen={planOpen}
      onPlanDetailsChange={setPlanOpen}
    />
  );
}

/**
 * Seçili görevin ya da yeni görev taslağının penceresi.
 *
 * @param {object} props
 * @param {boolean} [props.planDetailsOpen] plan alanları varsayılan olarak açık mı (kalıcı tercih)
 * @param {(open: boolean) => void} [props.onPlanDetailsChange] varsayılanı kaydeder
 * @param {object} [props.newTask] bkz. useNewTask.jsx
 * @param {string} [props.composerLayout] genis | bolumlu | akilli (bkz. composerLayout.js)
 * @param {string} [props.windowPreference] yan | orta | bolunmus (bkz. taskWindowLayout.js)
 * @param {{plan: boolean, wide: boolean}} [props.windowPlace] bölünmüş biçime yer var mı
 * @param {object} [props.sequence] açık listedeki görev sırası (bkz. taskSequence.js)
 */
export function TaskDetailOverlay({
  planDetailsOpen = true, onPlanDetailsChange = null, newTask = null, composerLayout, windowPreference = 'yan', windowPlace, sequence = null, commandOpener = null
}) {
  const openerRef = useRef(null);
  const stepFocusRef = useRef(null);
  // Kayıtlı görevde açılıp kapatılan bölüm sonraki görevlerde de öyle kalır, ama
  // varsayılan tercih değiştiğinde eski yerel seçim sıfırlanır.
  const [planChoice, setPlanChoice] = useState(null);
  const prevPlanDetailsOpen = useRef(planDetailsOpen);
  useEffect(() => {
    if (prevPlanDetailsOpen.current !== planDetailsOpen) {
      prevPlanDetailsOpen.current = planDetailsOpen;
      setPlanChoice(null);
    }
  }, [planDetailsOpen]);
  const planOpen = planChoice?.preference === planDetailsOpen ? planChoice.open : planDetailsOpen;
  const setPlanOpen = (open) => setPlanChoice({ preference: planDetailsOpen, open });
  const nextDraftPlanRef = useRef(null);
  const task = useSelectedTask();
  const creationDraft = useTaskCreationDraft();
  const tasks = useAllTasks();
  const projects = useAllProjects();
  const assignableProjects = useTaskAssignmentScope();
  const people = useAllPeople();
  const currentUser = useCurrentUser();
  const previewRequests = useScheduleRequests();
  const requestQuery = useScheduleRequestQuery({ tab: 'sent', status: 'PENDING', taskId: task?.id }, Boolean(task?.id && creationDraft?.task?.id !== task.id));
  const scheduleRequests = scheduleRequestItems(previewRequests, requestQuery);
  if (!task) return null;
  return <TaskEditor key={task.id} {...{
    task, creationDraft, tasks, projects, assignableProjects, people, currentUser, scheduleRequests,
    planDetailsOpen, onPlanDetailsChange, planOpen, setPlanOpen, nextDraftPlanRef,
    newTask, composerLayout, windowPreference, windowPlace, sequence, openerRef, stepFocusRef, commandOpener
  }} />;
}
