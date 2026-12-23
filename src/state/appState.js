import { meterCalendarScans } from '../scheduling/calendars/index.js';
import { taskPersonnelScope } from './taskPersonnelScope.js';
import { normalizeTaskLifecycle, requiresActualDateReset, ACTUAL_DATE_RESET_MESSAGE } from '../domain/taskLifecycle.js';
import { businessDate } from '../domain/calendar/businessDate.js';
import { taskCreationDates } from '../domain/calendar/taskCreationDates.js';
import { normalizeTaskRecord } from '../data/normalizeTaskRecord.js';
import { TASK_STATUSES } from '../domain/constants/index.js';
import { compareWbsNodes, selectDefaultProjectWbs, selectWbsDescendantIds } from '../domain/selectors/index.js';
import {
  prepareTaskReferenceContext,
  validateTaskWbsMove,
  validateWbsDeletion,
  validateWbsReparent,
  validateWbsStructure
} from '../domain/validation/index.js';
import { resolveTaskCalendar } from '../scheduling/calendars/index.js';
import { reconcileSnapshotCollection, reuseSnapshotValue } from './snapshotStructuralSharing.js';
import {
  WORKSPACE_MODE_PORTFOLIO,
  WORKSPACE_MODE_PROJECT,
  normalizeWorkspaceSelection
} from './selectors/workspaceSelectors.js';

/**
 * Görev tanımlarken seçilebilen, GÖRÜNÜR olmayan projeler.
 *
 * Yöneticinin görev atama kapsamı, kendisine "corporateprojectaccess"
 * verilmemiş CN43N projelerini de seçilebilir kılar. Bu kayıtlar bilinçli
 * olarak `state.projects` dışında tutulur: çalışma alanı seçicisi, süzgeçler,
 * raporlar ve görev görünürlüğü DEĞİŞMEZ.
 */
export function selectAssignableProjects(state = {}) {
  const visible = new Set((state.projects || []).map((project) => String(project.id)));
  return (state.assignableProjects || []).filter((project) => project && !visible.has(String(project.id)));
}

/**
 * Görev normalleştirmesinin bağlamı.
 *
 * Seçilebilir projeler ve kök dağılım düğümleri bu bağlama EKLENİR — ama
 * yalnızca buraya. Aksi hâlde yönetici bu projelerden birine görev tanımladığında
 * proje adı çözülemez ve kök düğüm bilinmediği için `wbsId` boşaltılırdı.
 */
function taskContext(state) {
  const assignable = selectAssignableProjects(state);
  return prepareTaskReferenceContext({
    projects: [...(state.projects || []), ...assignable],
    people: state.people || [],
    wbs: [
      ...(state.wbs || []),
      ...assignable
        .filter((project) => project.rootWbsId)
        .map((project) => ({
          id: project.rootWbsId,
          projectId: project.id,
          parentId: null,
          code: project.code || '',
          name: project.name,
          sortOrder: 0
        }))
    ],
    calendars: state.calendars || []
  });
}

function workspaceState(state, selection) {
  const normalized = normalizeWorkspaceSelection(selection, state.projects || []);
  const selectedTask = (state.tasks || []).find((task) => task.id === state.selectedTaskId) || null;
  const selectedTaskId = normalized.workspaceMode === WORKSPACE_MODE_PROJECT
    && selectedTask
    && selectedTask.projectId !== normalized.selectedProjectId
    ? null
    : state.selectedTaskId;

  return { ...normalized, selectedTaskId };
}

function wbsMessage(code) {
  const messages = {
    WBS_PARENT_NOT_FOUND: 'Üst WBS düğümü bulunamadı.',
    WBS_NODE_NOT_FOUND: 'Taşınacak WBS düğümü bulunamadı.',
    WBS_NAME_REQUIRED: 'WBS adı boş bırakılamaz.',
    WBS_HAS_CHILDREN: 'Alt WBS düğümleri bulunan bir WBS silinemez.',
    WBS_HAS_TASKS: 'Doğrudan görev atanmış bir WBS silinemez.',
    WBS_ROOT_DELETE_FORBIDDEN: 'Proje kök WBS düğümü silinemez.',
    WBS_ROOT_REPARENT_FORBIDDEN: 'Proje kök WBS düğümü başka bir WBS altına taşınamaz.',
    WBS_REPARENT_TO_DESCENDANT: 'Bir WBS kendi alt düğümlerinden birinin altına taşınamaz.',
    WBS_SELF_PARENT: 'Bir WBS kendi üst düğümü olamaz.',
    CROSS_PROJECT_WBS_PARENT: 'WBS düğümleri farklı projeler arasında taşınamaz.',
    TASK_MOVE_SELECTION_EMPTY: 'Taşınacak en az bir görev seçilmelidir.',
    WBS_TARGET_NOT_FOUND: 'Hedef WBS düğümü bulunamadı.',
    TASK_NOT_FOUND: 'Taşınacak görevlerden biri bulunamadı.',
    CROSS_PROJECT_TASK_WBS_MOVE: 'Görevler yalnızca kendi projelerindeki WBS düğümlerine taşınabilir.'
  };
  return messages[code] || 'WBS işlemi doğrulama nedeniyle tamamlanamadı.';
}

function withWbsError(state, code, nodeId = null, details = {}) {
  return {
    ...state,
    wbsActionError: { code, nodeId, details, message: wbsMessage(code) }
  };
}

function nextChildDefinition(state, parent) {
  const siblings = (state.wbs || []).filter((node) => node.parentId === parent.id);
  const maxOrder = siblings.reduce((max, node) => Math.max(max, Number.isFinite(node.sortOrder) ? node.sortOrder : 0), 0);
  const maxSegment = siblings.reduce((max, node) => {
    const segment = Number.parseInt(String(node.code || '').split('.').at(-1), 10);
    return Number.isFinite(segment) ? Math.max(max, segment) : max;
  }, 0);
  const next = Math.max(maxOrder, maxSegment, siblings.length) + 1;
  return { code: `${parent.code}.${next}`, sortOrder: next };
}

function moveTasksToWbs(state, taskIds, targetWbsId) {
  const issues = validateTaskWbsMove(state.tasks, state.wbs, taskIds, targetWbsId);
  if (issues.length) {
    const first = issues[0];
    return withWbsError(state, first.code, first.nodeId, first.details);
  }

  const selectedIds = new Set(taskIds);
  return {
    ...state,
    tasks: state.tasks.map((task) => (selectedIds.has(task.id) ? { ...task, wbsId: targetWbsId } : task)),
    wbsActionError: null
  };
}

function rebaseWbsCode(code, oldPrefix, newPrefix) {
  const value = String(code || '');
  const previous = String(oldPrefix || '');
  if (!previous) return value;
  if (value === previous) return newPrefix;
  if (value.startsWith(`${previous}.`)) return `${newPrefix}${value.slice(previous.length)}`;
  return value;
}

/**
 * Kardeşleri verilen sıraya göre yeniden numaralandırır.
 *
 * Yalnızca `sortOrder` değeri gerçekten değişen düğümler yeni nesneye
 * dönüştürülür; değişmeyenler aynı referansta kalır. Kalıcılaştırma katmanı
 * değişiklik kümesini referans karşılaştırmasıyla ürettiği için bu, gereksiz
 * kayıt güncellemelerini (ve sürüm çakışması riskini) engeller.
 */
function withSiblingOrder(wbs, orderedIds) {
  const orderById = new Map(orderedIds.map((id, index) => [id, index + 1]));
  return wbs.map((node) => {
    const sortOrder = orderById.get(node.id);
    if (sortOrder == null || node.sortOrder === sortOrder) return node;
    return { ...node, sortOrder };
  });
}

/**
 * Sürükle-bırak taşıması: üst düğüm değişikliği ve kardeşler arası sıralama.
 *
 * Üst düğüm değişiyorsa mevcut `wbs/reparent` davranışı aynen uygulanır (kod
 * yeniden türetilir, alt ağaç kodları yeniden temellendirilir). Ardından düğüm
 * hedef sıraya yerleştirilir. Kodlar sıralamayla birlikte yeniden yazılmaz:
 * ağaç önce `sortOrder` ile sıralandığı için görüntü doğru kalır ve tek bir
 * sürükleme yüzlerce kaydı güncellemez.
 */
function moveWbsNode(state, nodeId, targetParentId, index) {
  const node = (state.wbs || []).find((item) => item.id === nodeId) || null;
  if (!node) return withWbsError(state, 'WBS_NODE_NOT_FOUND', nodeId);
  const target = (state.wbs || []).find((item) => item.id === targetParentId) || null;
  if (!target) return withWbsError(state, 'WBS_PARENT_NOT_FOUND', targetParentId);

  // Yalnızca BU geçişin ürettiği hata döndürülür. Ebeveyn değişmediğinde eski
  // bir `wbsActionError` hâlâ duruyorsa sıralama sessizce düşüyor, indirgeyici
  // aynı durumu döndürdüğü için kalıcılaştırma boş bir değişiklik kümesi
  // üretiyordu.
  const reparented = node.parentId === target.id
    ? { ...state, wbsActionError: null }
    : reparentWbs(state, nodeId, targetParentId);
  if (reparented.wbsActionError) return reparented;

  const siblings = (reparented.wbs || [])
    .filter((item) => item.parentId === target.id && item.id !== nodeId)
    .sort(compareWbsNodes)
    .map((item) => item.id);
  const position = Math.max(0, Math.min(Number.isFinite(index) ? index : siblings.length, siblings.length));
  siblings.splice(position, 0, nodeId);

  return { ...reparented, wbs: withSiblingOrder(reparented.wbs, siblings), wbsActionError: null };
}

function reparentWbs(state, nodeId, targetParentId) {
  const issues = validateWbsReparent(state.wbs, nodeId, targetParentId);
  if (issues.length) {
    const first = issues[0];
    return withWbsError(state, first.code, first.nodeId, first.details);
  }

  const node = state.wbs.find((item) => item.id === nodeId);
  const target = state.wbs.find((item) => item.id === targetParentId);
  if (node.parentId === target.id) return { ...state, wbsActionError: null };

  const stateWithoutSourceSibling = {
    ...state,
    wbs: state.wbs.filter((item) => item.id !== node.id)
  };
  const ordering = nextChildDefinition(stateWithoutSourceSibling, target);
  const descendants = new Set(selectWbsDescendantIds(state.wbs, node.id));
  const nextWbs = state.wbs.map((item) => {
    if (item.id === node.id) {
      return {
        ...item,
        parentId: target.id,
        code: ordering.code,
        sortOrder: ordering.sortOrder
      };
    }
    if (descendants.has(item.id)) {
      return { ...item, code: rebaseWbsCode(item.code, node.code, ordering.code) };
    }
    return item;
  });

  const structureIssues = validateWbsStructure(nextWbs);
  if (structureIssues.length) {
    const first = structureIssues[0];
    return withWbsError(state, first.code, first.nodeId, first.details);
  }

  return { ...state, wbs: nextWbs, wbsActionError: null };
}

function emptyApplicationData() {
  return {
    calendars: [],
    projects: [],
    people: [],
    wbs: [],
    tasks: [],
    baselines: [],
    taskBaselineSnapshots: [],
    // Yanıta alınmayan uzun süre önce bitmiş görevlerin proje başına sayısı; hepsi yüklüyse `null`.
    unloadedTasks: null,
    scheduleRequests: [],
    scheduleRequestSummary: { unreadCount: 0, pendingCount: 0 },
    // Zil merkezinin öteki iki kaynağı. Her ikisi de yalnızca SINIRLI önizleme
    // taşır; geçmiş Talepler sayfasında ayrıca sayfalanır.
    assignmentCoordinations: [],
    taskNotifications: [],
    notificationSummary: { unreadCount: 0, pendingCount: 0 },
    // Görev atama kapsamındaki (görünür OLMAYAN) kurumsal projeler.
    assignableProjects: [],
    assignmentScopeSicils: [],
    session: null,
    currentUser: null,
    isSystemAdmin: false,
    isExecutive: false,
    canCreateProjects: false,
    projectAccess: []
  };
}

export function createLoadingState() {
  return {
    ...emptyApplicationData(),
    selectedTaskId: null,
    workspaceMode: WORKSPACE_MODE_PORTFOLIO,
    selectedProjectId: null,
    wbsActionError: null,
    dataStatus: 'loading',
    // İlk yükleme tamamlandıktan sonra yeniden yüklemeler uygulama kabuğunu
    // söktürmez; aksi hâlde her kayıttan sonra karşılama ekranı yeniden açılıyor
    // ve kullanıcı uygulamayı ilk kez açmış gibi baştan başlıyordu.
    hasLoadedOnce: false,
    loadError: null,
    pendingMutationCount: 0,
    saveError: null,
    lastSavedAt: null,
    lastRefreshedAt: null
  };
}

function createStateFromSnapshot(snapshot = {}, previous = createLoadingState()) {
  const hasSession = Object.prototype.hasOwnProperty.call(snapshot, 'session');
  const session = hasSession ? reuseSnapshotValue(previous.session, snapshot.session) : previous.session;
  const sessionState = hasSession
    ? {
        session: session || null,
        currentUser: session?.currentUser || null,
        isSystemAdmin: Boolean(session?.isSystemAdmin),
        isExecutive: Boolean(session?.isExecutive),
        canCreateProjects: Boolean(session?.canCreateProjects),
        projectAccess: session?.projectAccess || []
      }
    : {
        session: previous.session || null,
        currentUser: previous.currentUser || null,
        isSystemAdmin: Boolean(previous.isSystemAdmin),
        isExecutive: Boolean(previous.isExecutive),
        canCreateProjects: Boolean(previous.canCreateProjects),
        projectAccess: previous.projectAccess || []
      };
  const base = {
    ...sessionState,
    calendars: reconcileSnapshotCollection(previous.calendars, snapshot.calendars),
    projects: reconcileSnapshotCollection(previous.projects, snapshot.projects),
    assignableProjects: reconcileSnapshotCollection(previous.assignableProjects, snapshot.assignableProjects),
    assignmentScopeSicils: reconcileSnapshotCollection(
      previous.assignmentScopeSicils,
      snapshot.assignmentScopeSicils,
      (value) => value
    ),
    people: reconcileSnapshotCollection(previous.people, snapshot.people),
    wbs: reconcileSnapshotCollection(previous.wbs, snapshot.wbs),
    baselines: reconcileSnapshotCollection(previous.baselines, snapshot.baselines),
    taskBaselineSnapshots: reconcileSnapshotCollection(
      previous.taskBaselineSnapshots,
      snapshot.taskBaselineSnapshots,
      (value) => value?.id || `${value?.baselineId || ''}:${value?.taskId || ''}`
    ),
    unloadedTasks: reuseSnapshotValue(previous.unloadedTasks, snapshot.unloadedTasks || null),
    scheduleRequestSummary: snapshot.scheduleRequestSummary || { unreadCount: 0, pendingCount: 0 },
    scheduleRequests: reconcileSnapshotCollection(previous.scheduleRequests, snapshot.scheduleRequests),
    // Kimlik, sayaçlar değişmedikçe korunur: `useAssignmentCoordinationQuery`
    // özeti etki bağımlılığı olarak izler ve her otomatik yenilemede sayfayı
    // sunucudan yeniden çekip "Kayıtlar yükleniyor…" gösteriyordu.
    notificationSummary: reuseSnapshotValue(
      previous.notificationSummary,
      snapshot.notificationSummary || { unreadCount: 0, pendingCount: 0 }
    ),
    assignmentCoordinations: reconcileSnapshotCollection(
      previous.assignmentCoordinations,
      snapshot.assignmentCoordinations
    ),
    taskNotifications: reconcileSnapshotCollection(previous.taskNotifications, snapshot.taskNotifications)
  };
  // Bağlam görev BAŞINA değil, bir kez kurulur: birleştirilmiş `projects`,
  // `wbs` ve `people` dizileri her görev için yeniden ayrılınca maliyet
  // görev × (proje + wbs) kadar büyüyordu.
  const context = taskContext(base);
  const previousTasks = new Map((previous.tasks || []).map((task) => [task.id, task]));
  const tasks = reconcileSnapshotCollection(
    previous.tasks,
    meterCalendarScans({ remainingDays: 5_000_000, weeklyArithmetic: true }, () => (Array.isArray(snapshot.tasks) ? snapshot.tasks : []).map((task) => {
      const previousTask = previousTasks.get(task.id);
      return normalizeTaskRecord(task, { ...context, taskScopedAssigneeIds: task.assigneeIds, countByWeeks: true, previousTask,
        previousCalendar: previousTask ? resolveTaskCalendar(previousTask, previous.projects, previous.calendars) : null });
    }))
  );
  const nextBase = { ...previous, ...base, tasks };
  const selection = workspaceState(nextBase, previous);
  const selectedTaskId = tasks.some((task) => task.id === selection.selectedTaskId)
    ? selection.selectedTaskId
    : null;

  return {
    ...nextBase,
    ...selection,
    selectedTaskId,
    wbsActionError: null,
    dataStatus: 'ready',
    hasLoadedOnce: true,
    loadError: null,
    pendingMutationCount: previous.pendingMutationCount || 0,
    saveError: null,
    lastSavedAt: previous.lastSavedAt || null,
    lastRefreshedAt: previous.lastRefreshedAt || null
  };
}

export function createInitialState(snapshot = {}) {
  return createStateFromSnapshot(snapshot, createLoadingState());
}

export function withCompletionStamp(state, taskId, patch, referenceDate = new Date()) {
  if (!patch) return patch;
  const task = (state?.tasks || []).find((item) => String(item.id) === String(taskId));
  if (!task) return patch;
  const calendarTask = { ...task, ...patch };
  if (Object.prototype.hasOwnProperty.call(patch, 'proje')
    && !Object.prototype.hasOwnProperty.call(patch, 'projectId')) delete calendarTask.projectId;
  const calendar = resolveTaskCalendar(calendarTask, [...(state.projects || []), ...(state.assignableProjects || [])], state.calendars);
  const lifecycleTask = { ...task, milestone: calendarTask.milestone, isMilestone: calendarTask.isMilestone };
  return normalizeTaskLifecycle(lifecycleTask, patch, businessDate(referenceDate, calendar.timezone));
}

export function prepareTaskLifecycleIntent(state, taskId, patch, confirmReset) {
  const task = state.tasks.find((item) => String(item.id) === String(taskId));
  if (requiresActualDateReset(task, patch) && patch.resetActualDates !== true) {
    if (!confirmReset?.(ACTUAL_DATE_RESET_MESSAGE)) return null;
    patch = { ...patch, resetActualDates: true };
  }
  return withCompletionStamp(state, taskId, patch);
}

function withInitialLifecycle(state, task) {
  const context = { ...state, tasks: [{ id: task.id, status: 'todo' }] };
  return withCompletionStamp(context, task.id, task);
}

export function normalizeStateTask(task, state, taskScopedAssigneeIds, assigneeDisplaySource) {
  const persistentTask = { ...task };
  delete persistentTask.assigneeMutation;
  delete persistentTask.resetActualDates;
  return normalizeTaskRecord(persistentTask, { ...taskContext(state), taskScopedAssigneeIds, assigneeDisplaySource });
}

function deleteId(value) {
  return typeof value === 'string' ? value : value?.id;
}

function removePredecessorReferences(tasks, predecessorIds) {
  if (!predecessorIds.size) return tasks;
  return tasks.map((task) => {
    const dependencies = task.deps || [];
    const filtered = dependencies.filter((dependency) => !predecessorIds.has(dependency.predecessorId));
    return filtered.length === dependencies.length ? task : { ...task, deps: filtered };
  });
}

function invalidatedPredecessorIds(beforeTasks, upserts, deletes) {
  const invalidated = new Set((deletes || []).map(deleteId).filter(Boolean));
  const beforeById = new Map((beforeTasks || []).map((task) => [task.id, task]));
  for (const task of upserts || []) {
    const before = beforeById.get(task.id);
    if (before && before.projectId !== task.projectId) invalidated.add(task.id);
  }
  return invalidated;
}

function applyUpserts(items, upserts, deletes, normalize, { prependNew = false } = {}) {
  const deleted = new Set((deletes || []).map(deleteId).filter(Boolean));
  const currentIds = new Set(items.map((item) => item.id));
  const byId = new Map((upserts || []).map((item) => [item.id, item]));
  const updated = items
    .filter((item) => !deleted.has(item.id))
    .map((item) => (byId.has(item.id) ? normalize(byId.get(item.id)) : item));
  const additions = (upserts || [])
    .filter((item) => !currentIds.has(item.id) && !deleted.has(item.id))
    .map(normalize);
  return prependNew ? [...additions, ...updated] : [...updated, ...additions];
}

/**
 * Dar görev görünümündeki fotoğraf kimliği yalnızca yetkili snapshot'ta gelir.
 * Mutasyon yanıtı gizli eş sorumlunun Sicilini yeniden açmaz; buna karşılık
 * aynı sorumlu adı yetkili yanıtta hâlâ bulunuyorsa daha önce görev kapsamında
 * alınmış fotoğraf kimliği korunur. Ad yanıttan kalktığında kimlik de kalkar.
 */
function preserveTaskScopedAvatarIdentities(previousTask, committedTask) {
  if (Array.isArray(committedTask?.assigneeAvatarIdentities)) return committedTask;
  const previous = Array.isArray(previousTask?.assigneeAvatarIdentities)
    ? previousTask.assigneeAvatarIdentities
    : [];
  if (!previous.length) return committedTask;

  const names = (Array.isArray(committedTask?.assigneeDisplayNames)
    ? committedTask.assigneeDisplayNames
    : (committedTask?.sorumlu || []))
    .map((name) => String(name ?? '').trim())
    .filter(Boolean);
  if (!names.length) return { ...committedTask, assigneeAvatarIdentities: [] };

  const queueByName = (identities) => {
    const queues = new Map();
    for (const identity of identities || []) {
      const name = String(identity?.name ?? '').trim();
      if (!name) continue;
      if (!queues.has(name)) queues.set(name, []);
      queues.get(name).push(identity);
    }
    return queues;
  };
  const freshQueues = queueByName(committedTask.assigneeAvatarIdentities || []);
  const previousQueues = queueByName(previous);
  const merged = [];

  for (const name of names) {
    const fresh = freshQueues.get(name)?.shift() || null;
    const oldQueue = previousQueues.get(name) || [];
    if (fresh) {
      const employeeNo = String(fresh.employeeNo ?? '');
      const matchingOld = oldQueue.findIndex((identity) => String(identity?.employeeNo ?? '') === employeeNo);
      if (matchingOld >= 0) oldQueue.splice(matchingOld, 1);
      else oldQueue.shift();
      merged.push(fresh);
      continue;
    }
    const old = oldQueue.shift() || null;
    if (old) merged.push(old);
  }

  return { ...committedTask, assigneeAvatarIdentities: merged };
}

function applyCommittedChanges(state, changes = {}) {
  const deletedProjectIds = new Set((changes.projectDeletes || []).map(deleteId).filter(Boolean));
  // FULL erişimin PARTIAL'a düşmesi (manuel lead devri gibi) daha önce görünür
  // olan tam görev/WBS ağını istemcide bırakamaz. Güvenli alt küme bir sonraki
  // yetkili snapshot ile yüklenene kadar proje bağlamı boşaltılır.
  const downgradedProjectIds = new Set((changes.projectUpserts || [])
    .filter((project) => {
      const before = state.projects.find((entry) => entry.id === project.id);
      return before?.accessLevel === 'FULL' && project.accessLevel !== 'FULL';
    })
    .map((project) => project.id));
  const scrubbedProjectIds = new Set([...deletedProjectIds, ...downgradedProjectIds]);
  // Sunucunun yetkili yanıtı projelere de uygulanır. Aksi hâlde proje kayıtları
  // eski (veya eksik) sürüm anahtarıyla kalır ve bir sonraki güncelleme
  // "Kayıt kimliği zaten kullanılıyor" çakışmasıyla reddedilir.
  const projects = applyUpserts(
    state.projects,
    changes.projectUpserts || [],
    changes.projectDeletes || [],
    (project) => ({ ...project })
  );
  const wbs = applyUpserts(
    state.wbs.filter((node) => !scrubbedProjectIds.has(node.projectId)),
    (changes.wbsUpserts || []).filter((node) => !scrubbedProjectIds.has(node.projectId)),
    changes.wbsDeletes || [],
    (node) => ({ ...node })
  );
  const taskState = { ...state, projects, wbs };
  const previousTasksById = new Map(state.tasks.map((task) => [String(task.id), task]));
  const taskUpserts = (changes.taskUpserts || []).map((task) => (
    preserveTaskScopedAvatarIdentities(previousTasksById.get(String(task.id)) || null, task)
  ));
  const invalidated = invalidatedPredecessorIds(
    state.tasks,
    taskUpserts.filter((task) => !scrubbedProjectIds.has(task.projectId)),
    [
      ...(changes.taskDeletes || []),
      ...state.tasks.filter((task) => scrubbedProjectIds.has(task.projectId)).map((task) => task.id)
    ]
  );
  const appliedTasks = applyUpserts(
    state.tasks.filter((task) => !scrubbedProjectIds.has(task.projectId)),
    taskUpserts.filter((task) => !scrubbedProjectIds.has(task.projectId)),
    changes.taskDeletes || [],
    (task) => normalizeStateTask(task, taskState, task.assigneeIds),
    { prependNew: true }
  );
  const tasks = removePredecessorReferences(appliedTasks, invalidated);
  const baselines = (state.baselines || []).filter((baseline) => !scrubbedProjectIds.has(baseline.projectId));
  const baselineIds = new Set(baselines.map((baseline) => baseline.id));
  const taskIds = new Set(tasks.map((task) => task.id));
  const taskBaselineSnapshots = (state.taskBaselineSnapshots || [])
    .filter((snapshot) => baselineIds.has(snapshot.baselineId) && taskIds.has(snapshot.taskId));
  const selectedTaskId = tasks.some((task) => task.id === state.selectedTaskId)
    ? state.selectedTaskId
    : null;
  const next = { ...state, projects, wbs, tasks, baselines, taskBaselineSnapshots, selectedTaskId };
  return { ...next, ...workspaceState(next, next) };
}

/** Zil kutusunun anlık görüntüde taşınan BÜTÜN alanları. */
export const NOTIFICATION_INBOX_FIELDS = Object.freeze([
  'scheduleRequests',
  'scheduleRequestSummary',
  'assignmentCoordinations',
  'taskNotifications',
  'notificationSummary'
]);

/**
 * Zil kutusu okuması, durumdaki okumadan ESKİ mi?
 *
 * Her okuma (anlık görüntü ya da okundu işaretinin yanıtı) gönderilmeden önce
 * artan bir sıra numarası alır. Daha önce gönderilmiş bir okumanın geç gelen
 * yanıtı, daha sonra gönderilmiş okumanın uyguladığı durumu geri almaz:
 * okundu işaretlenen bildirim, işaretten önce başlamış bir yenilemeyle yeniden
 * "Yeni" görünmez.
 */
function isOlderInboxRead(state, sequence) {
  return sequence != null && sequence < (state.notificationInboxSequence || 0);
}

function nextInboxSequence(state, sequence) {
  return sequence == null ? (state.notificationInboxSequence || 0) : sequence;
}

/**
 * Sunucunun döndürdüğü güncel zil kutusunu duruma uygular.
 *
 * Okundu/temizlendi işareti yalnızca bildirim durumunu değiştirir; görev ve
 * proje verisi için tam anlık görüntü yeniden okunmaz.
 */
function applyNotificationInbox(state, inbox = {}, sequence = null) {
  if (isOlderInboxRead(state, sequence)) return state;
  const empty = { unreadCount: 0, pendingCount: 0 };
  const has = (key) => Object.prototype.hasOwnProperty.call(inbox, key);
  return {
    ...state,
    ...(has('scheduleRequests')
      ? { scheduleRequests: reconcileSnapshotCollection(state.scheduleRequests, inbox.scheduleRequests) } : {}),
    ...(has('scheduleRequestSummary') ? { scheduleRequestSummary: inbox.scheduleRequestSummary || empty } : {}),
    ...(has('assignmentCoordinations')
      ? { assignmentCoordinations: reconcileSnapshotCollection(state.assignmentCoordinations, inbox.assignmentCoordinations) }
      : {}),
    ...(has('taskNotifications')
      ? { taskNotifications: reconcileSnapshotCollection(state.taskNotifications, inbox.taskNotifications) } : {}),
    ...(has('notificationSummary')
      ? { notificationSummary: reuseSnapshotValue(state.notificationSummary, inbox.notificationSummary || empty) } : {}),
    notificationInboxSequence: nextInboxSequence(state, sequence)
  };
}

export function appStateReducer(state, action) {
  switch (action.type) {
    case 'data/load-start':
      return { ...state, dataStatus: 'loading', loadError: null };
    case 'data/load-success': {
      const loaded = createStateFromSnapshot(action.snapshot, state);
      // Daha yeni bir okundu işareti uygulanmışsa anlık görüntünün ESKİ zil
      // kutusu onu ezmez; görev ve proje verisi yine uygulanır.
      const inboxState = isOlderInboxRead(state, action.inboxSequence)
        ? Object.fromEntries(NOTIFICATION_INBOX_FIELDS.map((key) => [key, state[key]]))
        : { notificationInboxSequence: nextInboxSequence(state, action.inboxSequence) };
      return {
        ...loaded,
        ...inboxState,
        saveError: action.preserveSaveError ? state.saveError : loaded.saveError,
        lastRefreshedAt: action.refreshedAt || state.lastRefreshedAt || null
      };
    }
    case 'notifications/inbox-refreshed':
      return applyNotificationInbox(state, action.inbox, action.inboxSequence);
    case 'data/load-error':
      return { ...state, dataStatus: 'error', loadError: action.error };
    case 'persistence/start':
      return {
        ...state,
        pendingMutationCount: state.pendingMutationCount + 1
      };
    // Sayaçlara dokunmadan yetkili değişiklik kümesini duruma uygular.
    case 'data/apply-changes':
      return applyCommittedChanges(state, action.changes || {});
    case 'persistence/success': {
      const committed = applyCommittedChanges(state, action.changes);
      return {
        ...committed,
        pendingMutationCount: Math.max(0, state.pendingMutationCount - 1),
        saveError: state.saveError,
        lastSavedAt: action.savedAt || state.lastSavedAt,
        wbsActionError: action.clearWbsError ? null : committed.wbsActionError
      };
    }
    case 'persistence/failure':
      return {
        ...state,
        pendingMutationCount: Math.max(0, state.pendingMutationCount - 1),
        saveError: action.error
      };
    case 'persistence/clear-error':
      return { ...state, saveError: null };
    case 'task/add':
      return { ...state, tasks: [withInitialLifecycle(state, action.task), ...state.tasks], selectedTaskId: action.task.id };
    case 'task/add-many':
      // Seri yinelemeleri tek işlemde eklenir; seçili görev şablonda kalır.
      return { ...state, tasks: [...(action.tasks || []).map((task) => withInitialLifecycle(state, task)), ...state.tasks] };
    case 'task/save-draft': {
      let next = { ...state, tasks: [...(action.tasks || []).map((task) => withInitialLifecycle(state, task)), ...state.tasks] };
      for (const update of action.updates || []) next = appStateReducer(next, { type: 'task/update', ...update });
      const projectsById = new Map((action.projectUpdates || []).map((project) => [project.id, project]));
      return { ...next, projects: next.projects.map((project) => projectsById.get(project.id) || project) };
    }
    case 'task/update': {
      const previousTask = state.tasks.find((task) => task.id === action.id) || null;
      let updatedTask = null;
      let tasks = state.tasks.map((task) => {
        if (task.id !== action.id) return task;
        const next = { ...task, ...withCompletionStamp(state, task.id, action.patch) };
        const patchHasAssigneeIds = Object.prototype.hasOwnProperty.call(action.patch, 'assigneeIds');
        // Yalnızca ad listesi gönderildiğinde kimlikler adlardan yeniden türetilir.
        // Yama açıkça Sicil kimliklerini taşıyorsa bunlar kesin kaynaktır: binlerce
        // çalışan arasında aynı ada sahip kişiler ad eşlemesinde eleniyor ve görev
        // ataması sessizce kayboluyordu.
        const patchHasAssigneeNames = Object.prototype.hasOwnProperty.call(action.patch, 'sorumlu');
        if (patchHasAssigneeNames && !patchHasAssigneeIds) delete next.assigneeIds;
        if (patchHasAssigneeIds || patchHasAssigneeNames) next.assigneeIdsCanonical = true;
        if (Object.prototype.hasOwnProperty.call(action.patch, 'proje')
          && !Object.prototype.hasOwnProperty.call(action.patch, 'projectId')) {
          delete next.projectId;
          delete next.wbsId;
        }
        updatedTask = normalizeStateTask(next, state, task.assigneeIds, task);
        return updatedTask;
      });
      const projectChanged = Boolean(updatedTask && previousTask && updatedTask.projectId !== previousTask.projectId);
      if (projectChanged) {
        tasks = tasks.map((task) => (task.id === action.id ? { ...task, deps: [] } : task));
        tasks = removePredecessorReferences(tasks, new Set([action.id]));
        updatedTask = tasks.find((task) => task.id === action.id) || updatedTask;
      }
      const selectedTaskId = state.workspaceMode === WORKSPACE_MODE_PROJECT
        && state.selectedTaskId === action.id
        && updatedTask
        && updatedTask.projectId !== state.selectedProjectId
        ? null
        : state.selectedTaskId;
      return { ...state, tasks, selectedTaskId };
    }
    case 'task/move-wbs':
      return moveTasksToWbs(state, [action.id], action.wbsId);
    case 'task/bulk-move-wbs':
      return moveTasksToWbs(state, action.ids || [], action.wbsId);
    case 'task/delete': {
      const tasks = removePredecessorReferences(
        state.tasks.filter((task) => task.id !== action.id),
        new Set([action.id])
      );
      return {
        ...state,
        tasks,
        selectedTaskId: state.selectedTaskId === action.id ? null : state.selectedTaskId
      };
    }
    case 'task/select':
      return { ...state, selectedTaskId: action.id || null };
    case 'workspace/select':
    case 'workspace/restore':
      return { ...state, ...workspaceState(state, action) };
    case 'wbs/add-child': {
      const parent = state.wbs.find((node) => node.id === action.parentId) || null;
      if (!parent) return withWbsError(state, 'WBS_PARENT_NOT_FOUND', action.parentId);
      const name = String(action.name || '').trim();
      if (!name) return withWbsError(state, 'WBS_NAME_REQUIRED', parent.id);
      const ordering = nextChildDefinition(state, parent);
      const node = {
        id: action.id,
        projectId: parent.projectId,
        parentId: parent.id,
        code: action.code || ordering.code,
        name,
        sortOrder: Number.isFinite(action.sortOrder) ? action.sortOrder : ordering.sortOrder
      };
      const nextWbs = [...state.wbs, node];
      const issues = validateWbsStructure(nextWbs);
      if (issues.length) {
        const first = issues[0];
        return withWbsError(state, first.code, first.nodeId, first.details);
      }
      return { ...state, wbs: nextWbs, wbsActionError: null };
    }
    case 'wbs/rename': {
      const name = String(action.name || '').trim();
      if (!name) return withWbsError(state, 'WBS_NAME_REQUIRED', action.id);
      return {
        ...state,
        wbs: state.wbs.map((node) => (node.id === action.id ? { ...node, name } : node)),
        wbsActionError: null
      };
    }
    case 'wbs/reparent':
      return reparentWbs(state, action.id, action.parentId);
    case 'wbs/move':
      return moveWbsNode(state, action.id, action.parentId, action.index);
    case 'wbs/delete': {
      const issues = validateWbsDeletion(state.wbs, state.tasks, action.id);
      if (issues.length) {
        const first = issues[0];
        return withWbsError(state, first.code, first.nodeId, first.details);
      }
      return {
        ...state,
        wbs: state.wbs.filter((node) => node.id !== action.id),
        wbsActionError: null
      };
    }
    case 'wbs/clear-error':
      return { ...state, wbsActionError: null };
    default:
      return state;
  }
}

/**
 * Yeni görevin VARSAYILAN sorumlusu.
 *
 * Görev ATAMA kapsamıyla açılan bir projede sunucu, görevin bütün
 * sorumlularının yöneticinin `MR_V_ExecutiveScope` kapsamında olmasını şart
 * koşar. Varsayılan olarak oturum sahibini yazmak bu projelerde oluşturma
 * isteğini panel açılmadan reddettiriyor ve yönetici astını seçemiyordu; bu
 * yüzden kapsam dışı kalan varsayılan, kapsamdaki ilk çalışanla değiştirilir.
 * Kullanıcı paneli açar açmaz sorumluyu değiştirebilir.
 */
export function defaultTaskAssignee(state, project = null) {
  const fallback = state.session?.dataMode === 'actual'
    ? (() => {
      const currentUserId = state.currentUser?.id == null ? null : String(state.currentUser.id);
      if (!currentUserId) return null;
      return (state.people || []).find((person) => String(person.id) === currentUserId) || state.currentUser;
    })()
    : (state.people?.[0] || null);

  const scoped = taskPersonnelScope({ ...state, project });
  if (!scoped || (!state.isExecutive && !scoped.size)) return fallback;

  if (fallback && scoped.has(String(fallback.id))) return fallback;
  return (state.people || []).find((person) => scoped.has(String(person.id))) || null;
}

/** Bu projede oluşturma isteği KABUL EDİLEBİLİR bir sorumluyla gidebilir mi? */
export function canResolveTaskAssignee(state = {}, project = null) {
  return Boolean(defaultTaskAssignee(state, project));
}

function newTaskProject(state) {
  const projects = state.projects || [];
  if (state.workspaceMode !== WORKSPACE_MODE_PROJECT) return projects[0] || null;
  return [...projects, ...selectAssignableProjects(state)].find((project) => project.id === state.selectedProjectId)
    || projects[0] || null;
}

function newTaskWbsId(state, project) {
  // Görünür ağaç yoksa projenin kök düğümü atama kapsamı kaydından okunur.
  if (!project) return null;
  return selectDefaultProjectWbs(state.wbs, project.id)?.id || project.rootWbsId || null;
}

/**
 * @param {object} state uygulama durumu
 * @param {Date|string} [referenceDate]
 * @param {string} [id]
 * @param {object|null} [explicitProject] görev atama kapsamındaki bir proje
 *   görünür proje listesinde BULUNMAZ; çağıran çözdüğü projeyi burada verir,
 *   aksi hâlde yeni görev sessizce başka bir projeye düşerdi.
 * @param {object} [options] bitiş farkı ve varsa göreve özel takvim
 */
export function createNewTask(state, referenceDate = new Date(), id = `n-${Date.now()}`, explicitProject = null, { offset, calendarId } = {}) {
  const project = explicitProject || newTaskProject(state);
  const person = defaultTaskAssignee(state, project);
  const calendar = resolveTaskCalendar({ projectId: project?.id, calendarId }, project ? [project] : [], state.calendars);

  return normalizeStateTask({
    id,
    projectId: project?.id || null,
    wbsId: newTaskWbsId(state, project),
    proje: project?.name || '',
    task: 'Yeni görev',
    keyword: '',
    assigneeIds: person ? [person.id] : [],
    sorumlu: person ? [person.name] : [],
    status: 'todo',
    ...(calendarId ? { calendarId } : {}),
    ...taskCreationDates({ offset, calendar, referenceDate }),
    actualStart: null,
    actualFinish: null,
    remainingDurationDays: null,
    color: project?.color || 'blue',
    deps: []
  }, state);
}
