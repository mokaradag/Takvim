'use client';
import { useMemo, useState } from 'react';
import { actualIdComparisonKey } from '../../domain/identity/actualId.js';
import { useAppState, useDataLifecycleState } from '../AppStateProvider';
import { canResolveTaskAssignee, selectAssignableProjects } from '../appState';
import { canWriteProject, taskAssignableProjects } from '../projectWritePolicy.js';
import { WORKSPACE_MODE_PROJECT } from '../selectors/workspaceSelectors.js';
import { selectPrimaryBaselineForProject, selectTaskBaselineSnapshot } from '../selectors/baselineSelectors';
import { selectProjectSchedule, selectTaskSchedule } from '../selectors/scheduleSelectors';

export function useTasks() { return useAppState().workspace.tasks; }
export function useAllTasks() { return useAppState().tasks; }
export function useProjects() { return useAppState().workspace.projects; }
export function useAllProjects() { return useAppState().projects; }
/**
 * Görev tanımlarken SEÇİLEBİLEN projeler.
 *
 * Sıradan kullanıcıda bu küme yazılabilir projeler ile sorumluluktan doğan dar
 * oluşturma projeleridir. Direktör/müdür/birim yöneticisinde ek olarak bütün
 * etkin CN43N projeleri gelir; görünürlük ve çalışma alanı seçicisi değişmez.
 */
export function useTaskAssignableProjects() {
  const { projects, assignableProjects, tasks, people, currentUser, session, isExecutive, isSystemAdmin, assignmentScopeSicils } = useAppState();
  return useMemo(() => {
    const assignable = new Set((assignableProjects || []).map((project) => actualIdComparisonKey(project?.id)));
    const state = { people, currentUser, session, isExecutive, isSystemAdmin, assignmentScopeSicils };
    // Kişi kapsamını projeden yalnız erişim düzeyi belirler (taskPersonnelScope).
    const eligibility = new Map();
    return taskAssignableProjects({ projects, assignableProjects, tasks }).filter((project) => {
      // Yalnızca kendine görev açabilen kullanıcıda sorumlu bellidir; kapsamda kişi aranmaz.
      if (!canWriteProject(project) && !assignable.has(actualIdComparisonKey(project.id))) return currentUser?.id != null;
      const level = project.accessLevel;
      if (!eligibility.has(level)) eligibility.set(level, canResolveTaskAssignee(state, project));
      return eligibility.get(level);
    });
  }, [projects, assignableProjects, tasks, people, currentUser, session, isExecutive, isSystemAdmin, assignmentScopeSicils]);
}
/** Yalnızca görev atama kapsamıyla gelen (görünür olmayan) projeler. */
export function useAssignmentScopeProjects() { return selectAssignableProjects(useAppState()); }
/**
 * Sunucunun bildirdiği HAM görev atama kapsamı.
 *
 * YAZMA kararları bu listeyi kullanmalıdır. `useAssignmentScopeProjects()`
 * görünür olanları süzer (seçici listesini tekrarlamamak için); yönetici bu
 * projede bir görev oluşturur oluşturmaz proje PARTIAL görünür hâle gelir,
 * süzülmüş liste kapsamı düşürür ve yöneticinin kendi görevi salt okunur
 * açılırdı.
 */
export function useTaskAssignmentScope() { return useAppState().assignableProjects || []; }
/**
 * Atama kapsamı projelerinde göreve ATANABİLECEK çalışanların Sicilleri.
 *
 * Sunucu, bu projelerde görevin bütün sorumlularının yöneticinin
 * `MR_V_ExecutiveScope` kapsamında olmasını şart koşar. Küme boşsa (sıradan
 * kullanıcı) kısıtlama yoktur; seçiciler bütün rehberi göstermeye devam eder.
 */
export function useAssignmentScopeSicils() { return useAppState().assignmentScopeSicils || []; }
export function usePeople() { return useAppState().workspace.people; }
export function useAllPeople() { return useAppState().people; }
export function useWbs() { return useAppState().workspace.wbs; }
export function useAllWbs() { return useAppState().wbs; }
export function useWorkspaceTasks() { return useAppState().workspace.tasks; }
export function useWorkspaceWbs() { return useAppState().workspace.wbs; }
export function useWorkspacePeople() { return useAppState().workspace.people; }
export function usePlanningBaselines() {
  const { baselines, taskBaselineSnapshots } = useAppState();
  return { baselines, taskBaselineSnapshots };
}
export function useCalendars() { return useAppState().calendars; }
/** Oturum kullanıcısının sınırlı bildirim önizlemesi. */
const EMPTY_SCHEDULE_SUMMARY = Object.freeze({ unreadCount: 0, pendingCount: 0 });
export function useScheduleRequestSummary() { return useAppState().scheduleRequestSummary || EMPTY_SCHEDULE_SUMMARY; }
export function useScheduleRequests() { return useAppState().scheduleRequests || []; }
/** Zilin öteki iki kaynağı: atama koordinasyonu ve görev bildirimi. */
export function useAssignmentCoordinations() { return useAppState().assignmentCoordinations || []; }
export function useTaskNotifications() { return useAppState().taskNotifications || []; }
export function useNotificationSummary() { return useAppState().notificationSummary || EMPTY_SCHEDULE_SUMMARY; }
/**
 * Oturum açmış kullanıcı. Gerçek Sistem'de sunucunun doğruladığı Keycloak
 * oturumundan gelir; tarayıcı bu değeri uyduramaz.
 */
export function useCurrentUser() { return useAppState().currentUser; }
/** Oturum ve sunucunun verdiği kapsam. Görünüm ve sıralama değişiklikleri yetki değildir. */
export function useReportScopeKey() {
  const { session, projects, assignmentScopeSicils } = useAppState();
  return useMemo(() => {
    if (!session) return '';
    return JSON.stringify([
      session.dataMode, session.currentUser?.id, session.currentUser?.employeeNo, session.sicil,
      session.isSystemAdmin, session.isExecutive,
      (session.projectAccess ?? []).map(({ projectId, accessLevel, reasons }) =>
        JSON.stringify([actualIdComparisonKey(projectId), accessLevel, [...(reasons ?? [])].sort()])).sort(),
      (projects ?? []).map(({ id, accessLevel, schedulingCapability }) =>
        JSON.stringify([actualIdComparisonKey(id), accessLevel, schedulingCapability === 'SUPPRESSED_PARTIAL'])).sort(),
      (assignmentScopeSicils ?? []).map(String).sort()
    ]);
  }, [session, projects, assignmentScopeSicils]);
}

// Anlık görüntünün mevcut dizilerini kullan. Yeni iş ve sıra değişikliği görünürlük kaybı değildir.
function lostReportAccess(previous, tasks, people) {
  if (previous.people !== people && previous.people?.length) {
    const visible = new Set((people ?? []).map((person) => actualIdComparisonKey(person.id)));
    if (previous.people.some((person) => !visible.has(actualIdComparisonKey(person.id)))) return true;
  }
  if (previous.tasks === tasks || !previous.tasks?.length) return false;
  if (!tasks || tasks.length < previous.tasks.length) return true;
  const current = new Map();
  for (const task of tasks) current.set(actualIdComparisonKey(task.id), task);
  return previous.tasks.some((task) => {
    const next = current.get(actualIdComparisonKey(task.id));
    if (next === task) return false;
    if (!next || actualIdComparisonKey(task.projectId) !== actualIdComparisonKey(next.projectId)) return true;
    if (task.assigneeIds === next.assigneeIds || !task.assigneeIds?.length) return false;
    const identities = new Set((next.assigneeIds ?? []).map(actualIdComparisonKey));
    return task.assigneeIds.some((id) => !identities.has(actualIdComparisonKey(id)));
  });
}

/** Yetki kaybında eski ayrıntıyı alt bileşenler çizilmeden düşür. */
export function useReportDetailRevision() {
  const { tasks, people } = useAppState();
  const [previous, setPrevious] = useState({ tasks, people, revision: 0 });
  if (previous.tasks !== tasks || previous.people !== people) {
    const lost = lostReportAccess(previous, tasks, people);
    setPrevious({ tasks, people, revision: previous.revision + Number(lost) });
  }
  return previous.revision;
}

export function useSessionContext() { return useAppState().session; }
export function useSelectedTask() { return useAppState().selectedTask; }
export function useTaskCreationDraft() { return useAppState().taskCreationDraft; }
export function useTaskStats() { return useAppState().taskStats; }
/** Portföyün tamamı için ölçümler (çalışma alanı seçiminden bağımsız). */
export function usePortfolioTaskStats() { return useAppState().portfolioTaskStats; }
export function usePortfolioSchedule() { return useAppState().schedule; }
export function useProjectSchedule(projectId) { return selectProjectSchedule(useAppState().schedule, projectId); }
export function useTaskSchedule(taskId) { return selectTaskSchedule(useAppState().schedule, taskId); }
export function useWorkspace() {
  const state = useAppState();
  return { ...state.workspace, selectWorkspace: state.actions.selectWorkspace };
}
export function useTaskPrimaryBaseline(taskId) {
  const state = useAppState();
  const task = state.tasks.find((item) => item.id === taskId) || null;
  const baseline = selectPrimaryBaselineForProject(state.baselines, task?.projectId);
  const snapshot = selectTaskBaselineSnapshot(state.taskBaselineSnapshots, taskId, baseline?.id);
  return { baseline, snapshot };
}
/** Seçili kapsamda yüklenmemiş eski bitmiş görevlerin sayısı ve yükleme eylemi. */
export function useUnloadedTasks() {
  const { unloadedTasks, workspace, actions } = useAppState();
  const projectId = workspace.mode === WORKSPACE_MODE_PROJECT ? workspace.selectedProjectId : null;
  const count = (unloadedTasks?.projects || [])
    .filter((entry) => !projectId || String(entry.projectId) === String(projectId))
    .reduce((total, entry) => total + entry.count, 0);
  return { count, load: actions.loadOldTasks };
}
export function useDataLifecycle() {
  return useDataLifecycleState();
}

export function normalizeTaskCreationInput(input) {
  if (!input || typeof input !== 'object') return input;
  const browserEvent = Boolean(input.nativeEvent)
    || (typeof input.preventDefault === 'function' && input.currentTarget && input.target);
  return browserEvent ? undefined : input;
}

export function useTaskActions() {
  const actions = useAppState().actions;
  return {
    ...actions,
    // Düğmenin tıklama olayı yanlışlıkla görev verisi olarak iletilse bile kayıt yüküne girmez.
    addTask: (input) => actions.addTask(normalizeTaskCreationInput(input)),
    beginTaskDraft: (input) => actions.beginTaskDraft(normalizeTaskCreationInput(input))
  };
}
export function useWbsActions() {
  const state = useAppState();
  return {
    addWbsChild: state.actions.addWbsChild,
    renameWbs: state.actions.renameWbs,
    moveWbsNode: state.actions.moveWbsNode,
    deleteWbs: state.actions.deleteWbs
  };
}
