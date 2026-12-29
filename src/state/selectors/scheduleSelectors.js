import { calculateCpm } from '../../scheduling/cpm/index.js';
import { normalizeDependency } from '../../scheduling/dependencies/index.js';

function serializeScheduleError(error) {
  return {
    code: error?.code || 'CPM_CALCULATION_FAILED',
    message: error?.message || 'CPM calculation failed.',
    details: error?.details || {}
  };
}

/**
 * Proje kimliğinin KARŞILAŞTIRMA anahtarı.
 *
 * `Map` anahtarları katı eşitlikle çözülür: `project.id` sayı, `task.projectId`
 * metin olduğunda (ya da tersi) arama ıskalıyor, projenin BÜTÜN görevleri
 * `UNKNOWN_PROJECT` uyarısına düşüyor ve proje zamanlaması `empty` kalıyordu —
 * arayüzde ne tarih ne kritik yol görünüyordu. Durum katmanının geri kalanı
 * karışık kimlik türlerini gerçek bir durum sayar ve `String()` ile
 * normalleştirir (bkz. projectWritePolicy.js, appState.js).
 */
function projectKey(value) {
  return value == null || value === '' ? null : String(value);
}

/**
 * Görev kimliğinin KARŞILAŞTIRMA anahtarı.
 *
 * `projectKey` ile aynı gerekçe, bu kez görevler için: `task.id` sayı,
 * `dependency.predecessorId` metin olduğunda (ya da tersi) `tasksById` araması
 * ıskalıyordu. Iskalanan öncül SESSİZCE atlandığı için proje dışına uzanan
 * bağımlılık `CROSS_PROJECT_DEPENDENCY` denetimine hiç takılmıyor, ardından
 * `calculateCpm` çözümlenmemiş öncüllü bir ağı zamanlıyordu.
 */
function taskKey(value) {
  return value == null || value === '' ? null : String(value);
}

function findCrossProjectDependencies(project, projectTasks, tasksById) {
  const unsupported = [];
  const ownProjectKey = projectKey(project.id);
  for (const task of projectTasks) {
    for (const rawDependency of task.deps || []) {
      const dependency = normalizeDependency(rawDependency);
      const predecessor = tasksById.get(taskKey(dependency.predecessorId));
      if (!predecessor || projectKey(predecessor.projectId) === ownProjectKey) continue;
      unsupported.push({
        taskId: task.id,
        predecessorId: dependency.predecessorId,
        predecessorProjectId: predecessor.projectId || null,
        type: dependency.type,
        lagDays: dependency.lagDays
      });
    }
  }
  return unsupported;
}

/** Vurgulanan oklar, sınırlı yol listesinden değil TAM kritik ilişki kümesinden türetilir. */
function criticalDependencyKeys(criticalDependencies) {
  return [...new Set((criticalDependencies || []).map(([predecessorId, successorId]) => `${predecessorId}::${successorId}`))];
}

function scheduleShape(projectId, status, error = null) {
  return {
    projectId,
    projectStart: null,
    projectFinish: null,
    criticalTaskIds: [],
    criticalPaths: [],
    criticalPathsTruncated: false,
    criticalDependencyKeys: [],
    tasks: {},
    status,
    error
  };
}
function emptyProjectSchedule(projectId) { return scheduleShape(projectId, 'empty'); }
function invalidProjectSchedule(projectId, error) { return scheduleShape(projectId, 'invalid', error); }
function suppressedProjectSchedule(projectId) {
  return scheduleShape(projectId, 'suppressed-partial', {
    code: 'PARTIAL_PROJECT_NETWORK',
    message: 'Complete-project CPM is unavailable because this user can see only an authorized subset of the Project network.',
    details: { projectId }
  });
}
function isPartialProject(project) {
  return project?.accessLevel === 'PARTIAL' || project?.schedulingCapability === 'SUPPRESSED_PARTIAL';
}

// Her sağlayıcı yalnızca son portföyün başarılı hesaplarını tutar. Erişim,
// eksik geçmiş ve projeler arası ilişkiler her çağrıda yeniden denetlenir.
export function createPortfolioScheduleSelector() {
  let previous = new Map();
  return (input) => {
    const next = new Map();
    const schedule = portfolioSchedule(input, { previous, next });
    previous = next;
    return schedule;
  };
}

export function buildPortfolioSchedule(input) {
  return portfolioSchedule(input);
}

function indexPortfolio(tasks, projects, unloadedTasks) {
  const missing = new Set(unloadedTasks?.projects?.map((entry) => projectKey(entry.projectId)));
  const tasksById = new Map(tasks.filter((task) => task?.id).map((task) => [taskKey(task.id), task]));
  const tasksByProjectId = new Map(projects.map((project) => [projectKey(project.id), []]));
  const warnings = [];

  for (const task of tasks) {
    const taskProjectKey = projectKey(task?.projectId);
    if (!taskProjectKey || !tasksByProjectId.has(taskProjectKey)) {
      warnings.push({
        scope: 'task',
        taskId: task?.id || null,
        projectId: task?.projectId || null,
        code: 'UNKNOWN_PROJECT',
        message: `Task ${task?.id || '(unknown)'} cannot be scheduled because its project is missing.`,
        details: { taskId: task?.id || null, projectId: task?.projectId || null }
      });
      continue;
    }
    tasksByProjectId.get(taskProjectKey).push(task);
  }

  return { missing, tasksById, tasksByProjectId, warnings };
}

function scheduleForProject(project, projectTasks, calendars, memo) {
  const prior = memo?.previous.get(project);
  const unchanged = prior && calendars === prior.calendars && projectTasks.length === prior.tasks.length
    && projectTasks.every((task, index) => task === prior.tasks[index]);
  const result = unchanged ? prior.result : calculateProjectSchedule(project, projectTasks, calendars);
  memo?.next.set(project, { calendars, tasks: projectTasks, result });
  return result;
}

function portfolioSchedule({ tasks = [], projects = [], calendars = [], unloadedTasks } = {}, memo) {
  const { missing, tasksById, tasksByProjectId, warnings } = indexPortfolio(tasks, projects, unloadedTasks);
  const projectSchedules = {};
  const taskSchedules = {};
  const allCriticalTaskIds = [];

  for (const project of projects) {
    const projectTasks = tasksByProjectId.get(projectKey(project.id)) || [];
    if (isPartialProject(project) || missing.has(projectKey(project.id))) {
      const suppressed = suppressedProjectSchedule(project.id);
      if (!isPartialProject(project)) suppressed.error = {
        code: 'HISTORY_REQUIRED', message: 'Kritik yol için eski tamamlanmış görevleri yükleyin.'
      };
      projectSchedules[project.id] = suppressed;
      warnings.push({ scope: 'project', projectId: project.id, ...suppressed.error });
      continue;
    }
    if (!projectTasks.length) {
      projectSchedules[project.id] = emptyProjectSchedule(project.id);
      continue;
    }

    const crossProjectDependencies = findCrossProjectDependencies(project, projectTasks, tasksById);
    if (crossProjectDependencies.length) {
      const error = {
        code: 'CROSS_PROJECT_DEPENDENCY',
        message: `Project ${project.id} contains ${crossProjectDependencies.length} cross-project dependency relationship(s), which are not supported by project-scoped CPM.`,
        details: { projectId: project.id, dependencies: crossProjectDependencies }
      };
      projectSchedules[project.id] = invalidProjectSchedule(project.id, error);
      warnings.push({ scope: 'project', projectId: project.id, ...error });
      continue;
    }

    try {
      const result = scheduleForProject(project, projectTasks, calendars, memo);
      projectSchedules[project.id] = result;
      Object.assign(taskSchedules, result.tasks);
      allCriticalTaskIds.push(...result.criticalTaskIds);
    } catch (rawError) {
      const error = serializeScheduleError(rawError);
      projectSchedules[project.id] = invalidProjectSchedule(project.id, error);
      warnings.push({ scope: 'project', projectId: project.id, ...error });
    }
  }

  return {
    projects: projectSchedules,
    tasks: taskSchedules,
    criticalTaskIds: allCriticalTaskIds,
    warnings,
    status: warnings.length ? 'warning' : 'valid'
  };
}

function calculateProjectSchedule(project, projectTasks, calendars) {
  const cpm = calculateCpm(projectTasks, { projects: [project], calendars });
  const projectedTasks = Object.fromEntries(
    Object.entries(cpm.tasks).map(([taskId, taskSchedule]) => [taskId, { ...taskSchedule, projectId: project.id }])
  );
  return {
    projectId: project.id,
    projectStart: cpm.projectStart,
    projectFinish: cpm.projectFinish,
    criticalTaskIds: [...cpm.criticalTaskIds],
    criticalPaths: cpm.criticalPaths.map((path) => [...path]),
    // Yol sayımı üst sınırda kesildiyse arayüz "tam liste" iddia etmemelidir.
    criticalPathsTruncated: Boolean(cpm.criticalPathsTruncated),
    criticalDependencyKeys: criticalDependencyKeys(cpm.criticalDependencies),
    tasks: projectedTasks,
    status: 'valid',
    error: null
  };
}

export function selectProjectSchedule(schedule, projectId) {
  return schedule?.projects?.[projectId] || null;
}
export function selectTaskSchedule(schedule, taskId) {
  return schedule?.tasks?.[taskId] || null;
}
