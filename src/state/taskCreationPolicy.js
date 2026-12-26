import { createNewTask } from './appState.js';
import { calculatePlannedDurationDays } from '../scheduling/plans/index.js';
import { projectWriteFailure, resolveTaskCreationAccess } from './projectWritePolicy.js';
import { WORKSPACE_MODE_PROJECT } from './selectors/workspaceSelectors.js';

const ASSIGNEE_TASK_CREATE_FIELDS = new Set([
  'task', 'title', 'description', 'keyword', 'status', 'priority', 'progress',
  'wbsId', 'plannedStart', 'plannedFinish', 'targetFinish', 'recurrence', 'actualStart', 'actualFinish'
]);

function resolveCreation(state, input) {
  // Null girdi çalışma alanındaki varsayılan projeyi kullanır. Açıkça
  // temizlenen proje alanı için kullanıcıdan yeni bir seçim gerekir.
  if (input && Object.hasOwn(input, 'projectId') && (input.projectId == null || input.projectId === '')) {
    return { code: 'PROJECT_REQUIRED', field: 'projectId', message: 'Görevi kaydetmek için bir proje seçin.' };
  }
  return resolveTaskCreationAccess(state, input?.projectId);
}

function createBaseTask(state, input, project, id, offset) {
  return createNewTask({
    ...state,
    workspaceMode: WORKSPACE_MODE_PROJECT,
    selectedProjectId: project.id
  }, input.plannedStart || undefined, id, project, { offset, calendarId: input.calendarId });
}

function assigneeTaskPlacement(state, project, wbsId, fallback) {
  const node = (state.wbs || []).find((entry) => String(entry.id) === String(wbsId)
    && String(entry.projectId) === String(project.id));
  return node?.id || fallback;
}

function assigneeTaskDates(input, baseTask) {
  return {
    plannedStart: input.plannedStart ?? baseTask.plannedStart,
    plannedFinish: input.plannedFinish ?? baseTask.plannedFinish,
    plannedDurationDays: null,
    targetFinish: input.targetFinish ?? baseTask.targetFinish,
    actualStart: input.actualStart || null,
    actualFinish: input.actualFinish || null
  };
}

function assigneeTaskFields(state, input, baseTask, project) {
  const user = state.currentUser;
  const userId = user?.id == null ? null : String(user.id);
  const userName = String(user?.name || '').trim();
  return {
    ...input,
    wbsId: assigneeTaskPlacement(state, project, input.wbsId, baseTask.wbsId),
    calendarId: null,
    assigneeIds: userId ? [userId] : [],
    sorumlu: userId && userName ? [userName] : [],
    deps: [],
    recurrence: input.recurrence || null,
    recurrenceParentId: null,
    recurrenceOccurrenceDate: null,
    milestone: false,
    isMilestone: false,
    sortOrder: null,
    ...assigneeTaskDates(input, baseTask),
    remainingDurationDays: null,
    plannedHours: null,
    actualHours: null,
    budget: null,
    spent: null
  };
}

function buildTask(state, input, id, project, scope, offset) {
  const assigneeOnly = scope === 'ASSIGNEE_CREATE';
  const scopedInput = assigneeOnly
    ? Object.fromEntries(Object.entries(input).filter(([key]) => ASSIGNEE_TASK_CREATE_FIELDS.has(key)))
    : input;
  const baseTask = createBaseTask(state, scopedInput, project, id, offset);
  const fields = assigneeOnly ? assigneeTaskFields(state, scopedInput, baseTask, project) : scopedInput;
  const task = {
    ...baseTask,
    ...fields,
    id,
    projectId: project.id,
    projectCode: fields.projectCode ?? project.code ?? '',
    proje: fields.proje ?? project.name ?? '',
    color: fields.color ?? project.color ?? baseTask.color
  };
  if (!Object.hasOwn(fields, 'plannedDurationDays')) {
    task.plannedDurationDays = calculatePlannedDurationDays(
      { ...task, milestone: Boolean(task.milestone || task.isMilestone) },
      { projects: [project], calendars: state.calendars }
    );
  }
  return task;
}

export function taskCreationPreview(state, projectId, referenceDate) {
  if (!projectId) return null;
  const access = resolveCreation(state, { projectId });
  return access.ok ? buildTask(state, { plannedStart: referenceDate }, 'ornek', access.project, access.scope, state.defaultTaskFinishOffset) : null;
}

/**
 * Görev oluşturma yetkisini ve dar sorumlu yükünü tek davranış sınırında uygular.
 * Sunucu aynı kapsamı SQL işlemi içinde yeniden doğrular.
 */
export async function executeTaskCreation({ state = {}, input = null, id, offset, mutate }) {
  if (typeof mutate !== 'function') throw new TypeError('mutate must be a function');

  const creation = resolveCreation(state, input);
  if (!creation.ok) {
    const failedCreation = { result: projectWriteFailure('task/create', creation), created: null, scope: null };
    return failedCreation;
  }

  const { project, scope } = creation;
  const task = buildTask(state, input || {}, id, project, scope, offset);
  const result = await mutate('task/create', () => ({ type: 'task/add', task }));
  const created = result.ok ? result.value?.taskUpserts?.find((task) => String(task.id) === String(id)) || null : null;
  return { result, created, scope };
}
