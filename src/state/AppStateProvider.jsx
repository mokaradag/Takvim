'use client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { getAppRepository } from '../data';
import { createClientEntityId } from '../data/clientEntityId.js';
import { setProjectColorOverrides } from '../lib/colors';
import { resolveProjectCalendar } from '../scheduling/calendars';
import { selectTaskStats } from '../scheduling/metrics';
import { normalizeRecurrenceRule } from '../scheduling/recurrence';
import { appStateReducer, createLoadingState, normalizeStateTask, withCompletionStamp, prepareTaskLifecycleIntent } from './appState';
import { createStateMutationOrchestrator } from './persistence';
import { prepareProjectCreation, prepareProjectUpdateChanges } from './projectCreation';
import {
  projectWriteFailure,
  resolveTaskCreationAccess,
  resolveTaskMutationAccess,
  resolveTaskWbsMoveAccess,
  resolveWbsMutationAccess
} from './projectWritePolicy.js';
import { reconcileProjectMutationAccess } from './projectMutationReconciliation.js';
import { createRecurringTasks } from './recurringTaskCreation.js';
import { executeTaskCreation } from './taskCreationPolicy.js';
import { commitTaskDeletions, taskDeletionTarget } from './taskDeletion.js';
import { normalizeTaskFinishOffset } from '../domain/calendar/taskCreationDates.js';
import { readTaskFinishOffset, subscribeToTaskFinishOffset, taskCreationPreferenceKey, writeTaskFinishOffset } from './taskCreationPreference.js';
import { rebasePlanningIntent } from './planningIntent.js';
import { commitTaskEditorEdits, prepareTaskCreationCommit, taskEditorPatch } from './taskEditorCommit.js';
import { recentTaskCutoff } from '../domain/calendar/businessDate.js';
import { createTaskEditorDraftRegistry, unsavedTaskEditorResult } from './taskEditorDrafts.js';
import { sameActualReference } from '../domain/identity/actualId.js';
import {
  createDataRefreshRequestGuard,
  createDataRefreshSingleFlight
} from './dataRefreshSafety.js';
import {
  createDataReloadOperation,
  dataReloadSingleFlightOptions
} from './dataReloadLifecycle.js';
import {
  automaticDataRefreshInterval, refreshAccessLost,
  createAutomaticDataRefreshController,
  supportsAutomaticDataRefresh
} from './automaticDataRefresh.js';
import { createPortfolioScheduleSelector } from './selectors/scheduleSelectors';
import { selectWorkspaceContext, WORKSPACE_MODE_PROJECT } from './selectors/workspaceSelectors';
import { readWorkspacePreference, writeWorkspacePreference } from './workspacePreference';
import { createNotificationActions } from './notificationActions.js';
import {
  decideAssignmentCoordinationRequest,
  fetchAssignmentCoordination,
  markNotificationItems
} from '../data/api/assignmentCoordinationClient.js';
import {
  decideScheduleChangeRequest,
  submitScheduleChangeRequest
} from '../data/api/scheduleChangeClient.js';

const AppStateContext = createContext(null);
const DataLifecycleContext = createContext(null);
function firstFailedResult(results = []) {
  return results.find((result) => result && !result.ok) || null;
}

function rejectedWrite(operation, issue) {
  return Promise.resolve(projectWriteFailure(operation, issue));
}

export function AppStateProvider({ children, repository = getAppRepository() }) {
  const [state, setState] = useState(createLoadingState);
  const [taskCreationDraft, setTaskCreationDraft] = useState(null);
  const stateRef = useRef(state);
  const [taskFinishPreference, setTaskFinishPreference] = useState(null);
  const taskPreferenceKey = taskCreationPreferenceKey(state);
  const storedTaskFinishOffset = useMemo(() => readTaskFinishOffset(taskPreferenceKey), [taskPreferenceKey]);
  useEffect(() => {
    setTaskFinishPreference((current) => current?.key === taskPreferenceKey ? current : null);
    if (!taskPreferenceKey) return undefined;
    return subscribeToTaskFinishOffset(taskPreferenceKey, (offset) => {
      setTaskFinishPreference({ key: taskPreferenceKey, offset });
    });
  }, [taskPreferenceKey]);
  const defaultTaskFinishOffset = taskFinishPreference?.key === taskPreferenceKey
    ? taskFinishPreference.offset : storedTaskFinishOffset;
  const taskFinishOffsetFor = useCallback((current) => {
    const key = taskCreationPreferenceKey(current);
    return key === taskPreferenceKey ? defaultTaskFinishOffset : readTaskFinishOffset(key);
  }, [defaultTaskFinishOffset, taskPreferenceKey]);
  const setDefaultTaskFinishOffset = useCallback((value) => {
    if (!taskPreferenceKey || taskPreferenceKey !== taskCreationPreferenceKey(stateRef.current)) return;
    const offset = normalizeTaskFinishOffset(value);
    writeTaskFinishOffset(taskPreferenceKey, offset);
    setTaskFinishPreference({ key: taskPreferenceKey, offset });
  }, [taskPreferenceKey]);
  const taskCreationDraftRef = useRef(null);
  const editorDraftsRef = useRef(createTaskEditorDraftRegistry());
  const taskOpeningRef = useRef(0);
  // Eski bitmiş görevler bir kez istenince oturum boyunca yenilemelere de katılır.
  const allTasksRef = useRef(false);
  const historyLoad = useRef(null);
  const loadRequestGuardRef = useRef(createDataRefreshRequestGuard());
  const loadSingleFlightRef = useRef(createDataRefreshSingleFlight());
  // Zil kutusu okumalarının gönderim sırası (bkz. appState ·
  // notifications/inbox-refreshed).
  const inboxSequenceRef = useRef(0);
  const initialLoadStartedRef = useRef(false);
  const workspacePreferenceRef = useRef(null);
  const workspaceRestoredRef = useRef(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceWriteReady, setWorkspaceWriteReady] = useState(false);

  // `stateRef` RENDER SIRASINDA yazılmaz.
  //
  // `applyStateAction` her eylemi indirgeyiciden geçirip `stateRef` değerini
  // iyimser biçimde ilerletir; kalıcılık katmanı da değişiklik kümesini bu
  // referanstan türetir. Render içinde `stateRef.current = state` yapmak,
  // React'in yarıda kesip attığı ya da yeniden oynattığı bir render'da
  // referansı DAHA ESKİ bir indirgeyici durumuna geri alabiliyordu; sonraki
  // `createPersistenceChangeSet` çağrısı bu bayat durumu "önce" olarak okuyup
  // bekleyen değişiklikleri atlayabiliyor ya da yanlış anlık görüntüden
  // türetebiliyordu (React kuralı: render saf kalmalıdır).

  const applyStateAction = useCallback((action) => {
    // Sonraki durum bir kez hesaplanır: aynı eylem ayrıca React'in indirgeyicisine
    // verildiğinde büyük portföyün yüklenmesi ve her düzenleme iki kez işleniyordu.
    const { projects } = stateRef.current;
    stateRef.current = appStateReducer(stateRef.current, action);
    setState(stateRef.current);
    // Proje renkleri modül düzeyindeki bir eşlemede durur. Render içinde yazmak
    // yarıda kesilen çizimin değerini bırakır, çizimden sonra yazmak ilk
    // görünen ekranı eski renklerle çizer. Çizim bu işlev bitince başladığı
    // için eşleme burada, yeni ekrandan önce güncellenir.
    if (stateRef.current.projects !== projects) setProjectColorOverrides(stateRef.current.projects);
    return stateRef.current;
  }, []);

  const persistence = useMemo(() => createStateMutationOrchestrator({
    repository,
    getState: () => stateRef.current,
    applyStateAction
  }), [repository, applyStateAction]);

  // Sökülmede bekleyen yamalar reddedilir. Yeniden bağlanmada kuyruk yeniden
  // açılır: React 18 `StrictMode` geliştirmede etkileri bir kez söküp yeniden
  // bağladığı için, `useMemo` ile üretilen aynı kuyruk kapalı kalıyor ve
  // geliştirme sunucusunda hiçbir görev düzenlemesi kaydedilmiyordu.
  useEffect(() => {
    persistence.revive();
    return () => persistence.dispose();
  }, [persistence]);

  const refreshMark = useRef(null);
  const runDataReload = useMemo(() => createDataReloadOperation({
    refreshMark,
    repository,
    persistence,
    getState: () => stateRef.current,
    applyStateAction,
    requestGuard: loadRequestGuardRef.current,
    beginInboxRead: () => ++inboxSequenceRef.current
  }), [applyStateAction, persistence, repository]);

  const reloadData = useCallback((options = {}) => {
    const refreshMode = options.refreshMode || 'manual';
    // Açık görev ayrılan aralığa düşüyorsa hepsi istenir; yenileme pencereyi kapatmamalıdır.
    const { selectedTaskId, tasks } = stateRef.current;
    const selected = selectedTaskId && tasks.find((task) => task.id === selectedTaskId);
    const keepSelection = selected?.status === 'done' && selected.actualFinish &&
      selected.actualFinish < recentTaskCutoff();
    const request = { ...options, refreshMode, recentTasksOnly: !allTasksRef.current && !keepSelection && !options.requireHistory };
    return loadSingleFlightRef.current.run(
      () => runDataReload(request),
      dataReloadSingleFlightOptions(refreshMode, request)
    );
  }, [runDataReload]);

  /** Açılışta ayrılan, uzun süre önce bitmiş görevleri de yükler. */
  const loadOldTasks = useCallback(async () => {
    if (!stateRef.current.unloadedTasks) return { ok: true };
    if (!historyLoad.current) {
      allTasksRef.current = true;
      historyLoad.current = Promise.resolve().then(() => reloadData({ refreshMode: 'manual', preserveFailedTaskUpdates: true }))
        .then((result) => !stateRef.current.unloadedTasks || result?.ok === false ? result
          : { ok: false, error: { message: 'Eski görevler yüklenemedi.' } })
        .catch(() => ({ ok: false, error: { message: 'Eski görevler yüklenemedi.' } }))
        .finally(() => {
          allTasksRef.current = !stateRef.current.unloadedTasks;
          historyLoad.current = null;
        });
    }
    return historyLoad.current;
  }, [reloadData]);

  useEffect(() => {
    if (initialLoadStartedRef.current) return;
    initialLoadStartedRef.current = true;
    reloadData({ refreshMode: 'initial' });
  }, [reloadData]);

  useEffect(() => {
    if (!supportsAutomaticDataRefresh(repository)) return undefined;
    const controller = createAutomaticDataRefreshController({
      intervalMs: automaticDataRefreshInterval(),
      getLastRefreshedAt: () => stateRef.current.lastRefreshedAt,
      refresh: () => reloadData({ refreshMode: 'automatic' })
    });
    controller.start();
    return () => controller.stop();
  }, [reloadData, repository]);

  useEffect(() => {
    workspacePreferenceRef.current = readWorkspacePreference();
    setWorkspaceReady(true);
  }, []);

  useEffect(() => {
    if (!workspaceReady || workspaceRestoredRef.current || state.dataStatus !== 'ready') return;
    const preference = workspacePreferenceRef.current;
    applyStateAction({
      type: 'workspace/restore',
      workspaceMode: preference?.workspaceMode,
      selectedProjectId: preference?.selectedProjectId
    });
    workspaceRestoredRef.current = true;
    setWorkspaceWriteReady(true);
  }, [applyStateAction, state.dataStatus, workspaceReady]);

  useEffect(() => {
    const retained = state.hasLoadedOnce && state.dataStatus === 'error' && !refreshAccessLost(state.loadError);
    if (!workspaceReady || !workspaceWriteReady || (state.dataStatus !== 'ready' && !retained)) return;
    writeWorkspacePreference({
      workspaceMode: state.workspaceMode,
      selectedProjectId: state.selectedProjectId
    });
  }, [workspaceReady, workspaceWriteReady, state.dataStatus, state.hasLoadedOnce, state.loadError, state.workspaceMode, state.selectedProjectId]);

  /**
   * Açık görevin taslağı bırakılacaksa kullanıcıya sorar.
   *
   * Kipli pencere açıkken başka göreve ya da projeye geçilemezdi. Önceki /
   * sonraki düğmesi ve bölünmüş pencere bunu mümkün kılar; taslak sorulmadan
   * düşmez.
   */
  const confirmTaskLeave = useCallback(() => (!taskCreationDraftRef.current && !editorDraftsRef.current.hasPendingChanges())
    || window.confirm('Görevde kaydedilmemiş değişiklikler var. Vazgeçip devam edilsin mi?'), []);

  const openTask = useCallback(async (taskOrId, { isCurrent } = {}) => {
    const opening = ++taskOpeningRef.current;
    const rawId = typeof taskOrId === 'string' ? taskOrId : taskOrId?.id;
    const findTask = () => stateRef.current.tasks.find((item) => sameActualReference(item.id, rawId));
    let task = findTask();
    if (!task) {
      const refreshed = await (stateRef.current.unloadedTasks ? loadOldTasks() : reloadData({ refreshMode: 'manual', requireHistory: true }));
      if (refreshed?.ok === false || refreshed?.superseded) return { ...refreshed, ok: false, readFailed: true };
      task = findTask();
    }
    if (opening !== taskOpeningRef.current || (isCurrent && !isCurrent())) return { ok: false, cancelled: true };
    if (!task) return { ok: false, error: { message: 'Görev bulunamadı veya artık görüntüleme yetkiniz yok.' } };
    if (taskCreationDraftRef.current) return { ok: false, error: { message: 'Önce açık görev taslağını tamamlayın.' } };
    if (stateRef.current.selectedTaskId !== task.id && !confirmTaskLeave()) return { ok: false, cancelled: true };
    if (stateRef.current.workspaceMode === 'project' && stateRef.current.selectedProjectId !== task.projectId) {
      applyStateAction({ type: 'workspace/select', selectedProjectId: task.projectId, workspaceMode: 'project' });
    }
    applyStateAction({ type: 'task/select', id: task.id });
    return { ok: true, value: task };
  }, [applyStateAction, confirmTaskLeave, loadOldTasks, reloadData]);

  /**
   * Görev panelini kapatır.
   *
   * Bekleyen düzenlemeler önce sunucuya yazılır. Yazma BAŞARISIZ olsa bile
   * panel kapanır: daha önce başarısız kayıt paneli açık tutuyordu ve
   * kullanıcı hiçbir düğmeyle çıkamıyordu (uygulama donmuş görünüyordu).
   *
   * Düzenleme yine de kaybolmaz. Reddedilen yama birleştirme kuyruğunda
   * saklanır (bkz. createTaskPatchCoalescer): panel kapansa ve taslak sökülse
   * bile alan değerleri durur, kullanıcı yazmaya devam ederse üzerine birleşir
   * ve kalıcılaştırma şeridindeki "Yeniden dene" ile gönderilebilir. Vazgeçme
   * yalnızca açık bir "Verileri yeniden yükle" kararıyla olur.
   */
  const closeTask = useCallback(async ({ keepOnFailure = false, isCurrent = null } = {}) => {
    if (taskCreationDraftRef.current) {
      if (keepOnFailure && !confirmTaskLeave()) return { ok: false, cancelled: true };
      taskCreationDraftRef.current = null;
      setTaskCreationDraft(null);
      return { ok: true, value: null };
    }
    const selectedTaskId = stateRef.current.selectedTaskId;
    const opening = ++taskOpeningRef.current;
    const failedFlush = selectedTaskId
      ? firstFailedResult(await persistence.flushTaskUpdates([selectedTaskId]))
      : null;
    if (keepOnFailure && failedFlush) return failedFlush;
    if ((isCurrent && !isCurrent()) || (keepOnFailure && (opening !== taskOpeningRef.current || selectedTaskId !== stateRef.current.selectedTaskId || taskCreationDraftRef.current))) return { ok: false, cancelled: true };
    if (keepOnFailure && selectedTaskId && !confirmTaskLeave()) return { ok: false, cancelled: true };
    // Kapanış kendi açtığı göreve aittir: yazma sürerken açılan başka bir görevi
    // ve oradaki taslağı kapatmaz.
    if (opening === taskOpeningRef.current && stateRef.current.selectedTaskId === selectedTaskId) {
      applyStateAction({ type: 'task/select', id: null });
    }
    return failedFlush || { ok: true, value: null };
  }, [applyStateAction, persistence, confirmTaskLeave]);

  const updateTask = useCallback((id, patch) => {
    if (editorDraftsRef.current.hasPendingChanges(id)) return Promise.resolve(unsavedTaskEditorResult());
    let stamped;
    try {
      stamped = prepareTaskLifecycleIntent(stateRef.current, id, patch, (message) => window.confirm(message));
    } catch (error) {
      return Promise.resolve({ ok: false, error });
    }
    if (!stamped) return Promise.resolve({ ok: false, cancelled: true });
    const access = resolveTaskMutationAccess(stateRef.current, id, stamped);
    if (!access.ok) return rejectedWrite('task/update', access);
    return persistence.updateTask(id, stamped);
  }, [persistence]);
  const saveTaskEdits = useCallback((edits, options = {}) => (
    options.external && edits.some(({ id }) => editorDraftsRef.current.hasPendingChanges(id))
      ? Promise.resolve(unsavedTaskEditorResult()) :
    commitTaskEditorEdits(persistence, () => stateRef.current, edits, options)
      .catch((error) => ({ ok: false, error: { code: error.code || 'MUTATION_FAILED', message: error.message } }))
  ), [persistence]);
  const registerTaskEditorDraft = useCallback((reader) => editorDraftsRef.current.register(reader), []);
  const flushPendingChanges = useCallback(async (options = {}) => {
    const result = await persistence.flush(options);
    if (!result.ok) return result;
    return taskCreationDraftRef.current || editorDraftsRef.current.hasPendingChanges()
      ? unsavedTaskEditorResult() : result;
  }, [persistence]);
  /**
   * TEK bir görevin bekleyen düzenlemelerini sunucuya yazar.
   *
   * Alan düzenlemeleri gecikmeli birleştirilir; sunucu tarafında görevi yeniden
   * okuyan eylemler (hatırlatma gönderimi gibi) bu kuyruk boşaltılmadan
   * çalıştırılırsa ESKİ başlık, termin ve sorumlularla iş görür.
   */
  const flushTaskEdits = useCallback(async (id) => {
    if (!id) return { ok: true, value: null };
    if (editorDraftsRef.current.hasPendingChanges(id)) return unsavedTaskEditorResult();
    const results = await persistence.flushTaskUpdates([id]);
    const failed = firstFailedResult(results);
    if (failed) return failed;
    return editorDraftsRef.current.hasPendingChanges(id) ? unsavedTaskEditorResult() : { ok: true, value: null, results };
  }, [persistence]);
  const hasPendingChanges = useCallback(() => Boolean(taskCreationDraftRef.current)
    || editorDraftsRef.current.hasPendingChanges() || persistence.hasPendingChanges(), [persistence]);
  // Reddedilen yamalar saklanır; kullanıcı kalıcılaştırma şeridinden yeniden
  // deneyebilir, böylece kaybedilen tek kopya diye bir durum oluşmaz.
  const retryFailedChanges = useCallback(() => persistence.retryFailedTaskUpdates(), [persistence]);
  // Arayüz bir alanı geçersiz kıldığında (örneğin başlık silindiğinde) o alanın
  // kuyrukta bekleyen önceki değeri de düşürülür.
  const cancelTaskFieldUpdates = useCallback(
    (id, fields) => persistence.cancelTaskFieldUpdates(id, fields),
    [persistence]
  );

  const moveTaskToWbs = useCallback(async (id, wbsId, intent) => {
    const access = resolveTaskWbsMoveAccess(stateRef.current, [id], wbsId);
    if (!access.ok) return projectWriteFailure('task/move-wbs', access);
    const flushed = await flushTaskEdits(id);
    if (!flushed.ok) return flushed;
    return persistence.mutate('task/move-wbs', { type: 'task/move-wbs', id, wbsId }, { intent: rebasePlanningIntent(intent, flushed.results) });
  }, [flushTaskEdits, persistence]);

  const moveTasksToWbs = useCallback(async (ids, wbsId, intent) => {
    const access = resolveTaskWbsMoveAccess(stateRef.current, ids, wbsId);
    if (!access.ok) return projectWriteFailure('task/bulk-move-wbs', access);
    const pending = () => ids.some((id) => editorDraftsRef.current.hasPendingChanges(id));
    if (pending()) return unsavedTaskEditorResult();
    const results = await persistence.flushTaskUpdates(ids);
    const failedFlush = firstFailedResult(results);
    if (failedFlush) return failedFlush;
    if (pending()) return unsavedTaskEditorResult();
    return persistence.mutate('task/bulk-move-wbs', { type: 'task/bulk-move-wbs', ids, wbsId }, { intent: rebasePlanningIntent(intent, results) });
  }, [persistence]);

  const deleteTasks = useCallback((targets, scope) => commitTaskDeletions(persistence, targets, {
    hasEditorDraft: (id) => editorDraftsRef.current.hasPendingChanges(id),
    scope
  }), [persistence]);
  const deleteTask = useCallback((id) => {
    const task = stateRef.current.tasks.find((item) => String(item.id) === String(id));
    if (!task) return rejectedWrite('task/delete', {
      code: 'TASK_NOT_FOUND',
      message: 'Silinecek görev artık bulunamadı. Sayfayı yenileyin.'
    });
    return deleteTasks([taskDeletionTarget(task)]);
  }, [deleteTasks]);

  const submitScheduleChange = useCallback(async (input) => {
    if (String(stateRef.current.session?.dataMode || '').toLowerCase() !== 'actual') {
      return projectWriteFailure('schedule-change/create', {
        code: 'ACTUAL_MODE_REQUIRED',
        message: 'Tarih değişikliği talepleri yalnızca Gerçek Sistem kipinde kullanılabilir.'
      });
    }
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;
    const result = await submitScheduleChangeRequest(input);
    if (!result.ok) {
      const details = result.error && typeof result.error === 'object' ? result.error : result;
      return { ok: false, error: { kind: 'persistence', ...details } };
    }
    const reloadResult = await reloadData({ preserveFailedTaskUpdates: true });
    return reloadResult.ok ? result : { ...result, refreshError: reloadResult.error || reloadResult };
  }, [persistence, reloadData]);

  const decideScheduleChange = useCallback(async (requestId, decision, message = '') => {
    if (String(stateRef.current.session?.dataMode || '').toLowerCase() !== 'actual') {
      return projectWriteFailure('schedule-change/decide', {
        code: 'ACTUAL_MODE_REQUIRED',
        message: 'Tarih değişikliği talepleri yalnızca Gerçek Sistem kipinde kullanılabilir.'
      });
    }
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;
    const result = await decideScheduleChangeRequest(requestId, decision, message);
    if (!result.ok) {
      const details = result.error && typeof result.error === 'object' ? result.error : result;
      return { ok: false, error: { kind: 'persistence', ...details } };
    }
    const reloadResult = await reloadData({ preserveFailedTaskUpdates: true });
    return reloadResult.ok ? result : { ...result, refreshError: reloadResult.error || reloadResult };
  }, [persistence, reloadData]);

  const { markNotifications, decideAssignmentCoordination } = useMemo(() => createNotificationActions({
    isActualMode: () => String(stateRef.current.session?.dataMode || '').toLowerCase() === 'actual',
    flush: () => persistence.flush(),
    reloadData,
    applyStateAction,
    beginInboxRead: () => ++inboxSequenceRef.current,
    getInboxSequence: () => inboxSequenceRef.current,
    markItems: markNotificationItems,
    decideCoordination: decideAssignmentCoordinationRequest,
    readCoordination: fetchAssignmentCoordination
  }), [applyStateAction, persistence, reloadData]);

  const addTask = useCallback(async (input = null) => {
    const current = stateRef.current;
    const id = createClientEntityId('task');
    const { result, created } = await executeTaskCreation({
      state: current,
      input,
      id,
      offset: taskFinishOffsetFor(current),
      mutate: (operation, action) => persistence.mutate(operation, action)
    });
    if (created) applyStateAction({ type: 'task/select', id: created.id });
    return result.ok ? { ...result, value: created } : result;
  }, [applyStateAction, persistence, taskFinishOffsetFor]);

  const beginTaskDraft = useCallback(async (input = null) => {
    const current = stateRef.current;
    const id = createClientEntityId('task');
    const { result, created, scope } = await executeTaskCreation({
      state: current,
      input,
      id,
      offset: taskFinishOffsetFor(current),
      mutate: async (_operation, createAction) => {
        const action = createAction();
        const task = normalizeStateTask(action.task, current);
        return { ok: true, value: { taskUpserts: [task] } };
      }
    });
    if (!result.ok || !created) return result;
    if (taskCreationDraftRef.current || editorDraftsRef.current.hasPendingChanges() || stateRef.current.selectedTaskId !== current.selectedTaskId) {
      return { ok: false, error: { message: 'Önce açık görev penceresini kapatın.' } };
    }
    const draft = { task: created, scope, createdAt: new Date().toISOString() };
    taskCreationDraftRef.current = draft;
    setTaskCreationDraft(draft);
    applyStateAction({ type: 'task/select', id: null });
    return { ok: true, value: created };
  }, [applyStateAction, taskFinishOffsetFor]);

  const updateTaskDraft = useCallback((id, patch = {}) => {
    const current = taskCreationDraftRef.current;
    if (!current || String(current.task.id) !== String(id)) {
      return rejectedWrite('task/draft-update', {
        code: 'TASK_DRAFT_NOT_FOUND',
        field: 'taskId',
        message: 'Görev taslağı bulunamadı.'
      });
    }
    const draftState = {
      ...stateRef.current,
      tasks: [...(stateRef.current.tasks || []), current.task]
    };
    let stampedPatch;
    try {
      stampedPatch = prepareTaskLifecycleIntent(draftState, id, patch, (message) => window.confirm(message));
    } catch (error) {
      return Promise.resolve({ ok: false, error });
    }
    if (!stampedPatch) return Promise.resolve({ ok: false, cancelled: true });
    const task = normalizeStateTask({ ...current.task, ...stampedPatch }, stateRef.current);
    // Silinmiş pakete ilişkin kök onayını ilgisiz bir alan değişikliği atlamasın.
    if (!Object.hasOwn(stampedPatch, 'wbsId') && current.task.projectId === task.projectId) task.wbsId = current.task.wbsId;
    // Normalleştirme yeni dizi üretir. İçerik aynıysa ilişki düzenleyicisinin ağını koru.
    if (current.task.deps && !taskEditorPatch(current.task, { deps: task.deps }).deps) task.deps = current.task.deps;
    // Proje değişince taslak yetkileri de HEDEF projenin kapsamına geçer.
    // Kaydetme aynı kapsamı yeniden doğrular; panel eski FULL projenin
    // sorumlu/yapı denetimlerini yeni dar projede açık bırakmaz.
    const creation = resolveTaskCreationAccess(stateRef.current, task.projectId);
    const next = { ...current, task, scope: creation.ok ? creation.scope : null };
    taskCreationDraftRef.current = next;
    setTaskCreationDraft(next);
    return Promise.resolve({ ok: true, value: { taskUpserts: [task] } });
  }, []);

  const cancelTaskDraft = useCallback(() => {
    taskCreationDraftRef.current = null;
    setTaskCreationDraft(null);
    return Promise.resolve({ ok: true, value: null });
  }, []);

  const saveTaskDraft = useCallback(async (input = null, options = {}) => {
    const draft = taskCreationDraftRef.current;
    if (!draft) {
      return projectWriteFailure('task/create', {
        code: 'TASK_DRAFT_NOT_FOUND',
        field: 'taskId',
        message: 'Kaydedilecek görev taslağı bulunamadı.'
      });
    }
    const draftState = {
      ...stateRef.current,
      tasks: [...(stateRef.current.tasks || []), draft.task]
    };
    const taskInput = withCompletionStamp(draftState, draft.task.id, { ...draft.task, ...input });
    const { result, created } = await executeTaskCreation({
      state: stateRef.current,
      input: taskInput,
      id: draft.task.id,
      // E-posta tercihi işlem başınadır; kalıcı bir kullanıcı ayarı olarak
      // saklanmaz (bkz. data/api/createApiRepository.js · notifyAssignees).
      mutate: (operation, action) => persistence.mutate(operation, (current) => {
        return prepareTaskCreationCommit(current, action(current), options);
      }, { notifyAssignees: options.notifyAssignees === true })
    });
    if (!result.ok || !created) return result;
    // Yavaş kayıt sürerken kullanıcı A taslağını kapatıp B taslağını açmış
    // olabilir. A'nın yanıtı B'yi temizlememeli veya seçimi A'ya çevirmemeli.
    if (String(taskCreationDraftRef.current?.task?.id || '') !== String(draft.task.id)) {
      return { ...result, value: created };
    }
    taskCreationDraftRef.current = null;
    setTaskCreationDraft(null);
    applyStateAction({ type: 'task/select', id: created.id });
    return { ...result, value: created };
  }, [applyStateAction, persistence]);

  /**
   * Tekrarlayan görev serisini somut görevlere açar.
   *
   * Şablon görev kuralı taşır (`recurrence`); burada üretilen her yineleme
   * gerçek bir görevdir ve `recurrenceParentId` ile şablona bağlanır. Böylece
   * yinelemeler Gantt, Kanban ve Takvim'de sıradan görevler gibi görünür,
   * tek tek ilerletilebilir ve gerektiğinde ayrı ayrı düzenlenebilir.
   *
   * Zaten üretilmiş yinelemelerin tarihleri tekrar üretilmez: düğmeye ikinci
   * kez basmak kopya görev oluşturmaz, yalnızca eksik kalan günleri tamamlar.
   */
  const generateTaskSeries = useCallback(async (taskId, { limit = 60 } = {}) => {
    // Kuyruktaki bütün yazmalar önce tamamlanır: kullanıcı kuralı veya tarihi
    // değiştirip hemen bu düğmeye bastığında şablon henüz eski durumda olurdu
    // ve yinelemeler kaydedilmiş şablonla çelişen tarihlerle oluşurdu.
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;

    const current = stateRef.current;
    const template = current.tasks.find((task) => task.id === taskId) || null;
    if (!template) {
      return projectWriteFailure('task/series', {
        code: 'TASK_NOT_FOUND', field: 'taskId', message: 'Tekrar şablonu bulunamadı.'
      });
    }
    const access = resolveTaskMutationAccess(current, taskId);
    if (!access.ok) return projectWriteFailure('task/series', access);
    if (!access.canManageRecurrence) {
      return projectWriteFailure('task/series', {
        ...access,
        code: 'FORBIDDEN',
        message: 'Tekrar oluşturma yetkiniz yok.'
      });
    }
    const rule = normalizeRecurrenceRule(template.recurrence);
    if (!rule) {
      return projectWriteFailure('task/series', {
        code: 'RECURRENCE_RULE_INVALID', field: 'recurrence', message: 'Geçerli bir tekrar kuralı tanımlanmalıdır.'
      });
    }

    const tasks = createRecurringTasks(current, template, { limit });
    if (!tasks.length) return { ok: true, value: [] };

    return persistence.mutate('task/series', { type: 'task/add-many', tasks });
  }, [persistence]);

  // `focusWorkspace` yeni projeyi etkin çalışma alanı yapar. Görev penceresinden
  // açılan yeni proje bunu kapatır: çalışma alanı değişimi içerik alanını yeniden
  // bağlar ve kullanıcı yazdığı görevden koparılırdı.
  const addProject = useCallback(async (input, { focusWorkspace = true } = {}) => {
    if (focusWorkspace && !confirmTaskLeave()) return { ok: false, cancelled: true };
    const opening = taskOpeningRef.current;
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;

    const current = stateRef.current;
    const prepared = prepareProjectCreation(input, {
      projects: current.projects,
      people: current.people,
      calendars: current.calendars,
      canCreateProjects: current.canCreateProjects,
      wbs: current.wbs
    }, {
      projectId: createClientEntityId('project'),
      rootWbsId: createClientEntityId('wbs')
    });
    if (!prepared.ok) return prepared;

    const result = await persistence.commitChanges('project/create', prepared.changes);
    if (!result.ok) return result;

    const committedProject = result.value?.projectUpserts?.find((projectValue) => projectValue.id === prepared.project.id) || null;
    if (!committedProject) {
      // Depo yeni projeyi yankılamadıysa yerel kayıtta sürüm anahtarı bulunmaz.
      // Sürümsüz bir kaydı durumda tutmak, sonraki her güncellemenin sunucu
      // tarafında "oluşturma" sanılmasına ve çakışmayla reddedilmesine yol açar.
      const reloadResult = await reloadData({ preserveFailedTaskUpdates: true });
      if (!reloadResult.ok) return reloadResult;
    } else if (!stateRef.current.projects.some((projectValue) => projectValue.id === committedProject.id)) {
      applyStateAction({ type: 'data/apply-changes', changes: { projectUpserts: [committedProject] } });
    }

    const latest = stateRef.current;
    const storedProject = latest.projects.find((projectValue) => projectValue.id === prepared.project.id)
      || committedProject
      || prepared.project;
    const rootWbs = latest.wbs.find(
      (node) => node.projectId === storedProject.id && node.parentId == null
    ) || result.value?.wbsUpserts?.find(
      (node) => node.projectId === storedProject.id && node.parentId == null
    ) || null;

    const focused = focusWorkspace && opening === taskOpeningRef.current && !taskCreationDraftRef.current;
    if (focused) {
      taskOpeningRef.current += 1;
      applyStateAction({
        type: 'workspace/select',
        workspaceMode: WORKSPACE_MODE_PROJECT,
        selectedProjectId: storedProject.id
      });
    }

    return { ok: true, value: storedProject, rootWbs, focused, changes: result.value };
  }, [applyStateAction, confirmTaskLeave, persistence, reloadData]);

  const updateProject = useCallback(async (projectId, input) => {
    const version = stateRef.current.projects.find((item) => item.id === projectId)?.version;
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;

    const current = stateRef.current;
    if (current.unloadedTasks?.projects.some((entry) => entry.projectId === projectId)
      || current.projects.find((item) => item.id === projectId)?.version !== version) {
      return { ok: false, error: { message: 'Proje değişti veya geçmiş eksik. Güncel veriyi kontrol edin.' } };
    }
    const prepared = prepareProjectUpdateChanges(projectId, input, {
      projects: current.projects,
      people: current.people,
      calendars: current.calendars,
      tasks: current.tasks,
      wbs: current.wbs
    });
    if (!prepared.ok) return prepared;

    const changes = prepared.changes;
    const result = await persistence.commitChanges('project/update', changes);
    if (!result.ok) return result;

    const committed = result.value || {};
    const committedProject = committed.projectUpserts?.find((projectValue) => projectValue.id === projectId) || null;
    if (!committedProject || committedProject.accessLevel !== 'FULL') {
      // Sunucu güncellenen projeyi yankılamadıysa elimizdeki sürüm anahtarı artık
      // eskimiştir. FULL erişim lead devriyle PARTIAL'a düştüyse de önceki tam
      // görev/WBS ağı güvenli alt küme değildir. Her iki durumda yetkili anlık
      // görüntü yeniden yüklenir.
      const reloadResult = await reconcileProjectMutationAccess(
        committedProject,
        () => reloadData({ preserveFailedTaskUpdates: true })
      );
      if (!reloadResult?.ok) return reloadResult;
    }
    // Etiket yeniden adlandırması görev anahtar sözcüklerine KALICI KATMANDA,
    // katalog yazmasıyla aynı işlemde uygulanır (bkz. planProjectTagPropagation)
    // ve etkilenen görevler `committed.taskUpserts` içinde geri döner; bu
    // yankı `persistence/success` ile duruma zaten işlenir. Yerel bir hizalama
    // dalı yoktu: `prepareProjectUpdateChanges` her zaman boş `taskUpserts`
    // ürettiği için o dal hiç çalışmıyordu.

    const latest = stateRef.current;
    return {
      ok: true,
      value: latest.projects.find((projectValue) => projectValue.id === projectId) || prepared.project,
      changes: committed
    };
  }, [persistence, reloadData]);

  const deleteProject = useCallback(async (projectId) => {
    const flushResult = await persistence.flush();
    if (!flushResult.ok) return flushResult;
    const current = stateRef.current;
    const project = current.projects.find((item) => String(item.id) === String(projectId));
    if (!project) {
      return projectWriteFailure('project/delete', {
        code: 'PROJECT_NOT_FOUND', field: 'projectId', message: 'Silinecek proje bulunamadı.'
      });
    }
    if (!current.isSystemAdmin) {
      return projectWriteFailure('project/delete', {
        code: 'PROJECT_DELETE_FORBIDDEN', field: 'projectId', message: 'Projeyi yalnızca sistem yöneticisi silebilir.'
      });
    }
    if (String(project.source || '').toLowerCase() !== 'manual') {
      return projectWriteFailure('project/delete', {
        code: 'CORPORATE_PROJECT_DELETE_FORBIDDEN', field: 'projectId', message: 'Kurumsal/CN43N projeleri uygulamadan silinemez.'
      });
    }
    if (current.unloadedTasks?.projects.some((entry) => entry.projectId === projectId)) {
      return { ok: false, error: { message: 'Geçmiş yüklenmeden proje silinemez.' } };
    }
    const taskCount = current.tasks.filter((task) => String(task.projectId) === String(projectId)).length;
    if (taskCount > 0) {
      return projectWriteFailure('project/delete', {
        code: 'PROJECT_NOT_EMPTY', field: 'projectId',
        message: `Bu manuel proje ${taskCount} görev içerdiği için silinemez.`
      });
    }
    const result = await persistence.commitChanges('project/delete', {
      projectUpserts: [], projectDeletes: [{ id: project.id, version: project.version }],
      wbsUpserts: [], wbsDeletes: [], taskUpserts: [], taskDeletes: []
    });
    if (result.ok && String(stateRef.current.selectedProjectId) === String(projectId)) {
      applyStateAction({ type: 'workspace/select', workspaceMode: 'portfolio', selectedProjectId: null });
    }
    return result;
  }, [applyStateAction, persistence]);

  const selectWorkspace = useCallback((projectId) => {
    const selected = projectId && stateRef.current.tasks.find((task) => task.id === stateRef.current.selectedTaskId);
    if (selected && selected.projectId !== projectId && !confirmTaskLeave()) return;
    taskOpeningRef.current += 1;
    applyStateAction({
      type: 'workspace/select',
      workspaceMode: projectId ? WORKSPACE_MODE_PROJECT : 'portfolio',
      selectedProjectId: projectId || null
    });
  }, [applyStateAction, confirmTaskLeave]);

  const addWbsChild = useCallback((parentId, name, intent) => {
    const access = resolveWbsMutationAccess(stateRef.current, parentId);
    if (!access.ok) return rejectedWrite('wbs/create', access);
    const id = createClientEntityId('wbs');
    return persistence.mutate('wbs/create', { type: 'wbs/add-child', id, parentId, name }, { intent });
  }, [persistence]);
  const renameWbs = useCallback((id, name, intent) => {
    const access = resolveWbsMutationAccess(stateRef.current, id);
    if (!access.ok) return rejectedWrite('wbs/update', access);
    return persistence.mutate('wbs/update', { type: 'wbs/rename', id, name }, { intent });
  }, [persistence]);
  // Sürükle-bırak taşıması: üst düğüm değişimi + kardeşler arası sıralama.
  const moveWbsNode = useCallback((id, parentId, index, intent) => {
    const access = resolveWbsMutationAccess(stateRef.current, id, parentId);
    if (!access.ok) return rejectedWrite('wbs/move', access);
    return persistence.mutate('wbs/move', { type: 'wbs/move', id, parentId, index }, { intent });
  }, [persistence]);
  const deleteWbs = useCallback((id, intent) => {
    const access = resolveWbsMutationAccess(stateRef.current, id);
    if (!access.ok) return rejectedWrite('wbs/delete', access);
    return persistence.mutate('wbs/delete', { type: 'wbs/delete', id }, { intent });
  }, [persistence]);
  const clearPersistenceError = useCallback(() => applyStateAction({ type: 'persistence/clear-error' }), [applyStateAction]);

  const selectedTask = useMemo(
    () => taskCreationDraft?.task || state.tasks.find((task) => task.id === state.selectedTaskId) || null,
    [state.tasks, state.selectedTaskId, taskCreationDraft]
  );
  const workspace = useMemo(() => selectWorkspaceContext({
    workspaceMode: state.workspaceMode,
    selectedProjectId: state.selectedProjectId,
    projects: state.projects,
    tasks: state.tasks,
    wbs: state.wbs,
    people: state.people
  }), [
    state.workspaceMode,
    state.selectedProjectId,
    state.projects,
    state.tasks,
    state.wbs,
    state.people
  ]);
  const taskStats = useMemo(() => selectTaskStats(workspace.tasks), [workspace.tasks]);
  // Karşılama ekranı portföyün TAMAMINI özetlediğini söyler; çalışma alanı
  // ölçümleri son seçilen projeye daralmış olabilir, ikisi ayrı tutulur.
  const portfolioTaskStats = useMemo(() => selectTaskStats(state.tasks), [state.tasks]);
  const buildPortfolioSchedule = useMemo(createPortfolioScheduleSelector, []);
  const schedule = useMemo(
    () => buildPortfolioSchedule({ tasks: state.tasks, projects: state.projects, calendars: state.calendars, unloadedTasks: state.unloadedTasks }),
    [buildPortfolioSchedule, state.tasks, state.projects, state.calendars, state.unloadedTasks]
  );
  const actions = useMemo(() => ({
    openTask,
    closeTask,
    confirmTaskLeave,
    updateTask,
    saveTaskEdits,
    registerTaskEditorDraft,
    flushPendingChanges,
    flushTaskEdits,
    hasPendingChanges,
    retryFailedChanges,
    cancelTaskFieldUpdates,
    moveTaskToWbs,
    moveTasksToWbs,
    deleteTask,
    deleteTasks,
    submitScheduleChange,
    decideScheduleChange,
    markNotifications,
    decideAssignmentCoordination,
    addTask,
    beginTaskDraft,
    updateTaskDraft,
    cancelTaskDraft,
    saveTaskDraft,
    generateTaskSeries,
    addProject,
    updateProject,
    deleteProject,
    selectWorkspace,
    addWbsChild,
    renameWbs,
    moveWbsNode,
    deleteWbs,
    clearPersistenceError,
    loadOldTasks,
    reloadData
  }), [
    confirmTaskLeave,
    openTask,
    closeTask,
    updateTask,
    saveTaskEdits,
    registerTaskEditorDraft,
    flushPendingChanges,
    flushTaskEdits,
    hasPendingChanges,
    retryFailedChanges,
    cancelTaskFieldUpdates,
    moveTaskToWbs,
    moveTasksToWbs,
    deleteTask,
    deleteTasks,
    submitScheduleChange,
    decideScheduleChange,
    markNotifications,
    decideAssignmentCoordination,
    addTask,
    beginTaskDraft,
    updateTaskDraft,
    cancelTaskDraft,
    saveTaskDraft,
    generateTaskSeries,
    addProject,
    updateProject,
    deleteProject,
    selectWorkspace,
    addWbsChild,
    renameWbs,
    moveWbsNode,
    deleteWbs,
    clearPersistenceError,
    loadOldTasks,
    reloadData
  ]);
  // Yenileme durumunu büyük uygulama bağlamından ayırır. `data/load-start`
  // yalnızca üst çubuktaki yaşam döngüsü tüketicilerini günceller; binlerce
  // görev satırı ve portföy görünümleri aynı iş verisiyle yeniden render olmaz.
  const value = useMemo(() => {
    const applicationState = {
      calendars: state.calendars,
      projects: state.projects,
      assignableProjects: state.assignableProjects,
      assignmentScopeSicils: state.assignmentScopeSicils,
      managementLevels: state.managementLevels,
      people: state.people,
      wbs: state.wbs,
      tasks: state.tasks,
      baselines: state.baselines,
      taskBaselineSnapshots: state.taskBaselineSnapshots,
      unloadedTasks: state.unloadedTasks,
      scheduleRequests: state.scheduleRequests,
      scheduleRequestSummary: state.scheduleRequestSummary,
      // Zilin öteki iki kaynağı ve birleşik sayaç da bağlama TAŞINIR. Alanlar
      // burada sayılmadığında `useAssignmentCoordinations`, `useTaskNotifications`
      // ve `useNotificationSummary` her zaman boş yedeğe düşüyor, birleşik zil
      // yalnızca tarih taleplerini gösteriyordu (bkz. state/hooks/index.js).
      assignmentCoordinations: state.assignmentCoordinations,
      taskNotifications: state.taskNotifications,
      notificationSummary: state.notificationSummary,
      session: state.session,
      currentUser: state.currentUser,
      isSystemAdmin: state.isSystemAdmin,
      isExecutive: state.isExecutive,
      canCreateProjects: state.canCreateProjects,
      projectAccess: state.projectAccess,
      selectedTaskId: state.selectedTaskId,
      taskCreationDraft,
      defaultTaskFinishOffset,
      setDefaultTaskFinishOffset,
      workspaceMode: state.workspaceMode,
      workspaceRestored: workspaceWriteReady,
      selectedProjectId: state.selectedProjectId,
      pendingMutationCount: state.pendingMutationCount,
      saveError: state.saveError,
      lastSavedAt: state.lastSavedAt
    };
    return { ...applicationState, selectedTask, taskStats, portfolioTaskStats, schedule, workspace, actions };
  }, [
    state.calendars,
    state.projects,
    state.assignableProjects,
    state.assignmentScopeSicils,
    state.managementLevels,
    state.people,
    state.wbs,
    state.tasks,
    state.baselines,
    state.taskBaselineSnapshots,
    state.unloadedTasks,
    state.scheduleRequests,
    state.scheduleRequestSummary,
    state.assignmentCoordinations,
    state.taskNotifications,
    state.notificationSummary,
    state.session,
    state.currentUser,
    state.isSystemAdmin,
    state.isExecutive,
    state.canCreateProjects,
    state.projectAccess,
    state.selectedTaskId,
    taskCreationDraft,
    defaultTaskFinishOffset,
    setDefaultTaskFinishOffset,
    workspaceWriteReady,
    state.workspaceMode,
    state.selectedProjectId,
    state.pendingMutationCount,
    state.saveError,
    state.lastSavedAt,
    selectedTask,
    taskStats,
    portfolioTaskStats,
    schedule,
    workspace,
    actions
  ]);
  const dataLifecycle = useMemo(() => ({
    dataStatus: state.dataStatus,
    hasLoadedOnce: Boolean(state.hasLoadedOnce),
    loadError: state.loadError,
    pendingMutationCount: state.pendingMutationCount,
    isSaving: state.pendingMutationCount > 0,
    saveError: state.saveError,
    lastSavedAt: state.lastSavedAt,
    lastRefreshedAt: state.lastRefreshedAt,
    lastReadStartedAt: state.lastReadStartedAt,
    refreshMark,
    reloadData,
    retryFailedChanges,
    hasPendingChanges,
    clearPersistenceError
  }), [
    state.dataStatus,
    state.hasLoadedOnce,
    state.loadError,
    state.pendingMutationCount,
    state.saveError,
    state.lastSavedAt,
    state.lastRefreshedAt,
    state.lastReadStartedAt,
    reloadData,
    retryFailedChanges,
    hasPendingChanges,
    clearPersistenceError
  ]);

  return (
    <AppStateContext.Provider value={value}>
      <DataLifecycleContext.Provider value={dataLifecycle}>{children}</DataLifecycleContext.Provider>
    </AppStateContext.Provider>
  );
}

export function useAppState() {
  const value = useContext(AppStateContext);
  if (!value) throw new Error('useAppState must be used inside AppStateProvider.');
  return value;
}

export function useDataLifecycleState() {
  const value = useContext(DataLifecycleContext);
  if (!value) throw new Error('useDataLifecycleState must be used inside AppStateProvider.');
  return value;
}
