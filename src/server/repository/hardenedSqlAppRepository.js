import 'server-only';
import { canonicalActualId } from '../../domain/identity/actualId.js';
import { ServerPersistenceError } from '../errors.js';
import { loadTransactionAuthorizationContext } from '../authorization/loadAuthorizationContext.js';
import { ACCESS_REASONS } from '../authorization/authorization.js';
import { observePhase } from '../observability/observeOperation.js';
import { sql, withSqlTransaction } from '../db/pool.js';
import { sqlIdentifier } from '../db/sqlIdentifier.js';
import { findDependencyCycle } from './dependencyGraphValidation.js';
import {
  findFinalTaskReferenceIssue,
  orderTaskUpsertsByDependencies
} from './taskCommitPlanning.js';
import { createSqlAppRepository as createBaseSqlAppRepository } from './sqlAppRepository.js';
import { hasVersion } from './upsertIntentPolicy.js';

const DEPENDENCY_PLANNING_VERIFIED = Symbol.for('mergen-rota.dependency-planning-verified');

// Kimlikler kanonik (küçük harf) biçime indirilir: SQL Server satırlarından okunan
// büyük harfli GUID'ler ile istemciden gelen değerler aynı anahtar uzayında karşılaştırılır.
function uuid(value, label = 'Kimlik') {
  const normalized = canonicalActualId(value);
  if (!normalized) {
    throw new ServerPersistenceError('MUTATION_FAILED', `${label} geçerli UUID olmalıdır.`);
  }
  return normalized;
}

function rowId(value) {
  return value == null ? null : (canonicalActualId(value) ?? String(value));
}

function normalizeDelete(value) {
  return typeof value === 'string' ? { id: value, version: null } : value;
}

function normalizeChanges(changes = {}) {
  return {
    projectUpserts: changes.projectUpserts || [],
    projectDeletes: (changes.projectDeletes || []).map(normalizeDelete),
    wbsUpserts: changes.wbsUpserts || [],
    wbsDeletes: (changes.wbsDeletes || []).map(normalizeDelete),
    taskUpserts: changes.taskUpserts || [],
    taskDeletes: (changes.taskDeletes || []).map(normalizeDelete)
  };
}

function request(executor) {
  return executor.request();
}

async function rowForUpdate(executor, table, idColumn, value, label) {
  const entityId = uuid(value, label);
  const safeTable = sqlIdentifier(table, 'table');
  const safeColumn = sqlIdentifier(idColumn, 'column');
  const req = request(executor);
  req.input('entityId', sql.UniqueIdentifier, entityId);
  const result = await req.query(`
    SELECT TOP (1) *
    FROM dbo.${safeTable} WITH (UPDLOCK, HOLDLOCK)
    WHERE ${safeColumn} = @entityId;
  `);
  return result.recordset[0] || null;
}

async function assertActiveProjectMutationTargets(executor, changes) {
  const lockedTaskProjects = new Map();
  const projectRows = new Map();
  const newProjectIds = new Set();

  async function loadProject(projectId) {
    if (!projectRows.has(projectId)) {
      projectRows.set(
        projectId,
        await rowForUpdate(executor, 'MR_Projects', 'ProjectId', projectId, 'Proje kimliği')
      );
    }
    return projectRows.get(projectId);
  }

  async function requireActiveProject(value) {
    const projectId = uuid(value, 'Proje kimliği');
    if (newProjectIds.has(projectId)) return projectId;
    const row = await loadProject(projectId);
    if (!row || !Boolean(row.IsActive)) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Hedef proje bulunamadı veya etkin değil.', {
        details: { projectId }
      });
    }
    return projectId;
  }

  for (const project of changes.projectUpserts) {
    const projectId = uuid(project.id, 'Proje kimliği');
    if (!hasVersion(project.version)) { newProjectIds.add(projectId); continue; }
    const row = await loadProject(projectId);
    if (!row) {
      newProjectIds.add(projectId);
    } else if (!Boolean(row.IsActive)) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Etkin olmayan proje değiştirilemez.', {
        details: { projectId }
      });
    }
  }
  for (const entry of changes.projectDeletes) {
    const projectId = uuid(entry.id, 'Proje kimliği');
    const row = await loadProject(projectId);
    // Pasifleştirme yanıtı istemciye ulaşmadıysa aynı silme yeniden gelebilir.
    // Etkin olmayan satır tamamlanmış işlem sayılır; temel depo idempotent boş
    // yanıt üretir. Etkin ve eksik hedeflerin mevcut doğrulaması korunur.
    if (row && !Boolean(row.IsActive)) continue;
    await requireActiveProject(projectId);
  }

  for (const node of changes.wbsUpserts) {
    await requireActiveProject(node.projectId);
    const before = hasVersion(node.version) ? await rowForUpdate(executor, 'MR_WBS', 'WbsId', node.id, 'WBS kimliği') : null;
    if (before) await requireActiveProject(rowId(before.ProjectId));
  }
  for (const entry of changes.wbsDeletes) {
    const before = await rowForUpdate(executor, 'MR_WBS', 'WbsId', entry.id, 'WBS kimliği');
    if (before) await requireActiveProject(rowId(before.ProjectId));
  }

  for (const task of changes.taskUpserts) {
    await requireActiveProject(task.projectId);
    const before = hasVersion(task.version) ? await rowForUpdate(executor, 'MR_Tasks', 'TaskId', task.id, 'Görev kimliği') : null;
    if (before) {
      const projectId = await requireActiveProject(rowId(before.ProjectId));
      lockedTaskProjects.set(rowId(before.TaskId), projectId);
    }
  }
  return lockedTaskProjects;
}

async function assertActiveCalendarReferences(executor, changes) {
  const calendarIds = new Set();
  for (const project of changes.projectUpserts) {
    if (!project.calendarId) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Proje için etkin bir çalışma takvimi seçilmelidir.');
    }
    calendarIds.add(uuid(project.calendarId, 'Takvim kimliği'));
  }
  for (const task of changes.taskUpserts) {
    if (task.calendarId) calendarIds.add(uuid(task.calendarId, 'Takvim kimliği'));
  }

  for (const calendarId of [...calendarIds].sort()) {
    const req = request(executor);
    req.input('calendarId', sql.UniqueIdentifier, calendarId);
    const result = await req.query(`
      SELECT TOP (1) CalendarId
      FROM dbo.MR_Calendars WITH (UPDLOCK, HOLDLOCK)
      WHERE CalendarId = @calendarId AND IsActive = 1;
    `);
    if (!result.recordset.length) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Seçilen çalışma takvimi bulunamadı veya etkin değil.');
    }
  }
}

async function loadWbsRowsForUpdate(executor, projectId) {
  const req = request(executor);
  req.input('projectId', sql.UniqueIdentifier, projectId);
  return (await req.query(`
    SELECT WbsId, ProjectId, ParentWbsId
    FROM dbo.MR_WBS WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @projectId
    ORDER BY WbsId;
  `)).recordset;
}

async function assertSingleRootWbs(executor, changes) {
  const changedWbsRows = new Map();
  const affectedProjectIds = new Set(changes.projectUpserts.map((project) => uuid(project.id, 'Proje kimliği')));

  for (const node of changes.wbsUpserts) {
    const wbsId = uuid(node.id, 'WBS kimliği');
    const projectId = uuid(node.projectId, 'Proje kimliği');
    affectedProjectIds.add(projectId);
    changedWbsRows.set(wbsId, { ...node, id: wbsId, projectId });
  }

  for (const entry of changes.wbsDeletes) {
    const row = await rowForUpdate(executor, 'MR_WBS', 'WbsId', entry.id, 'WBS kimliği');
    if (row) affectedProjectIds.add(rowId(row.ProjectId));
  }

  const newProjectIds = new Set();
  for (const project of changes.projectUpserts) {
    const projectId = uuid(project.id, 'Proje kimliği');
    if (!hasVersion(project.version)) { newProjectIds.add(projectId); continue; }
    const existing = await rowForUpdate(executor, 'MR_Projects', 'ProjectId', projectId, 'Proje kimliği');
    if (!existing) newProjectIds.add(projectId);
  }

  for (const projectId of [...affectedProjectIds].sort()) {
    const rows = newProjectIds.has(projectId) ? [] : await loadWbsRowsForUpdate(executor, projectId);
    const existingRoots = rows.filter((row) => row.ParentWbsId == null).map((row) => rowId(row.WbsId));
    if (existingRoots.length > 1) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Projede birden fazla kök WBS düğümü bulundu.');
    }

    const candidate = new Map(rows.map((row) => [rowId(row.WbsId), {
      id: rowId(row.WbsId),
      projectId: rowId(row.ProjectId),
      parentId: row.ParentWbsId == null ? null : rowId(row.ParentWbsId)
    }]));

    for (const entry of changes.wbsDeletes) candidate.delete(uuid(entry.id, 'WBS kimliği'));
    for (const node of changedWbsRows.values()) {
      if (node.projectId !== projectId) continue;
      const before = candidate.get(node.id);
      if (before && before.projectId !== projectId) {
        throw new ServerPersistenceError('MUTATION_FAILED', 'WBS kaydı farklı bir projeye taşınamaz.');
      }
      candidate.set(node.id, {
        id: node.id,
        projectId,
        parentId: node.parentId == null ? null : uuid(node.parentId, 'Üst WBS kimliği')
      });
    }

    let roots = [...candidate.values()].filter((node) => node.parentId == null);
    if (newProjectIds.has(projectId) && roots.length === 0) {
      roots = [{ id: `implicit-root:${projectId}`, projectId, parentId: null }];
    }
    if (roots.length !== 1) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Bir projede yalnızca bir kök WBS düğümü bulunabilir.');
    }
    if (existingRoots.length === 1 && roots[0].id !== existingRoots[0]) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Proje kök WBS düğümü değiştirilemez veya başka bir WBS altına taşınamaz.');
    }
  }
}

function removeTaskEdges(edges, taskId, { incoming = true, outgoing = true } = {}) {
  return edges.filter((edge) => (
    (!outgoing || edge.taskId !== taskId)
    && (!incoming || edge.predecessorId !== taskId)
  ));
}

async function loadProjectDependencyEdgesForUpdate(executor, projectId) {
  const req = request(executor);
  req.input('projectId', sql.UniqueIdentifier, projectId);
  const result = await req.query(`
    SELECT TaskId, PredecessorTaskId
    FROM dbo.MR_TaskDependencies WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @projectId
    ORDER BY TaskId, PredecessorTaskId;
  `);
  return (result.recordset || []).map((row) => ({
    taskId: rowId(row.TaskId),
    predecessorId: rowId(row.PredecessorTaskId)
  }));
}

async function loadTaskDependenciesForUpdate(executor, projectId, taskId) {
  const req = request(executor);
  req.input('projectId', sql.UniqueIdentifier, projectId);
  req.input('taskId', sql.UniqueIdentifier, taskId);
  const result = await req.query(`
    SELECT TaskId, PredecessorTaskId, DependencyType, LagDays, LagValue, LagUnit
    FROM dbo.MR_TaskDependencies WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @projectId AND TaskId = @taskId
    ORDER BY TaskId, PredecessorTaskId;
  `);
  return (result.recordset || [])
    .filter((row) => rowId(row.TaskId) === taskId)
    .map((row) => ({
      predecessorId: rowId(row.PredecessorTaskId),
      type: row.DependencyType,
      lagDays: row.LagDays,
      lagValue: row.LagValue,
      lagUnit: row.LagUnit
    }));
}

function dependencySignature(dependency) {
  return JSON.stringify([
    uuid(dependency?.predecessorId, 'Öncül görev kimliği'),
    dependency?.type,
    Number(dependency?.lagDays || 0),
    dependency?.lagValue == null ? null : Number(dependency.lagValue),
    dependency?.lagUnit || null
  ]);
}

function sameDependencies(left = [], right = []) {
  const a = left.map(dependencySignature).sort();
  const b = right.map(dependencySignature).sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function taskReferenceMessage(issue) {
  const messages = {
    TASK_IDENTITY_REQUIRED: 'Görev ve proje kimlikleri zorunludur.',
    DUPLICATE_TASK_UPSERT: 'Aynı görev bir değişiklik kümesinde birden fazla kez güncellenemez.',
    TASK_UPSERT_DELETE_CONFLICT: 'Aynı görev tek değişiklik kümesinde hem güncellenip hem silinemez.',
    DEPENDENCY_PREDECESSOR_REQUIRED: 'Bağımlılık için öncül görev seçilmelidir.',
    DUPLICATE_DEPENDENCY: 'Aynı öncül görev bağımlılığı birden fazla kez eklenemez.',
    SELF_DEPENDENCY: 'Bir görev kendisine bağımlı olamaz.',
    DEPENDENCY_TARGET_DELETED: 'Silinen görev aynı değişiklik kümesinde öncül olarak kullanılamaz.',
    DEPENDENCY_TARGET_NOT_FOUND: 'Öncül görev bulunamadı.',
    CROSS_PROJECT_DEPENDENCY: 'Bağımlılık görevleri son durumda aynı projede olmalıdır.'
  };
  return messages[issue.code] || 'Görev bağımlılıkları geçerli değildir.';
}

async function planTaskCommits(executor, changes, existingTaskProjects) {
  if (!changes.taskUpserts.length) return changes;
  const actor = await loadTransactionAuthorizationContext(executor);
  const normalizedUpserts = changes.taskUpserts.map((task) => ({
    ...task,
    id: uuid(task.id, 'Görev kimliği'),
    projectId: uuid(task.projectId, 'Proje kimliği'),
    recurrenceParentId: task.recurrenceParentId
      ? uuid(task.recurrenceParentId, 'Tekrar şablonu kimliği')
      : task.recurrenceParentId,
    deps: (task.deps || []).map((dependency) => ({
      ...dependency,
      predecessorId: uuid(dependency?.predecessorId, 'Öncül görev kimliği')
    }))
  }));
  const taskDeletes = changes.taskDeletes.map((entry) => ({
    ...entry,
    id: uuid(entry.id, 'Görev kimliği')
  }));
  const referencedTaskIds = new Set([
    ...normalizedUpserts.map((task) => task.id),
    ...taskDeletes.map((entry) => entry.id),
    ...normalizedUpserts
      .filter((task) => task.recurrenceParentId)
      .map((task) => task.recurrenceParentId)
  ]);

  const creatingTaskIds = new Set(normalizedUpserts.filter((task) => !hasVersion(task.version)).map((task) => task.id));

  for (const taskId of [...referencedTaskIds].sort()) {
    if (creatingTaskIds.has(taskId) || existingTaskProjects.has(taskId)) continue;
    const row = await rowForUpdate(executor, 'MR_Tasks', 'TaskId', taskId, 'Görev kimliği');
    if (row) existingTaskProjects.set(taskId, rowId(row.ProjectId));
  }

  const taskUpserts = [];
  for (const task of normalizedUpserts) {
    const exists = existingTaskProjects.has(task.id);
    const moved = exists && existingTaskProjects.get(task.id) !== task.projectId;
    let dependencyMutation = !exists || task.dependencyMutation !== false || moved;
    if (!dependencyMutation) {
      dependencyMutation = !sameDependencies(
        await loadTaskDependenciesForUpdate(executor, task.projectId, task.id),
        task.deps
      );
    }
    taskUpserts.push({ ...task, dependencyMutation });
  }
  const validatedUpserts = taskUpserts.map((task) => (
    task.dependencyMutation === false ? { ...task, deps: [] } : task
  ));

  for (const predecessorId of [...new Set(validatedUpserts
    .flatMap((task) => task.deps.map((dependency) => dependency.predecessorId)))].sort()) {
    if (creatingTaskIds.has(predecessorId)) continue;
    if (existingTaskProjects.has(predecessorId)) continue;
    const row = await rowForUpdate(executor, 'MR_Tasks', 'TaskId', predecessorId, 'Görev kimliği');
    if (row) existingTaskProjects.set(predecessorId, rowId(row.ProjectId));
  }

  const observableTaskProjects = new Map([...existingTaskProjects].filter(([taskId, projectId]) => {
    const access = actor.effective.access.get(projectId);
    return actor.isSystemAdmin || access?.accessLevel === 'FULL'
      || access?.reasons?.includes(ACCESS_REASONS.MANUAL_GRANT)
      || actor.effective.partialTaskIds.has(taskId);
  }));
  const issue = findFinalTaskReferenceIssue({
    existingTaskProjects: observableTaskProjects,
    taskUpserts: validatedUpserts,
    taskDeletes
  });
  if (issue) {
    // Öncülün projesi aktöre görünmeyebilir; yanıt yalnızca gönderilen kimlikleri taşır.
    const details = { ...issue };
    delete details.predecessorProjectId;
    throw new ServerPersistenceError('MUTATION_FAILED', taskReferenceMessage(issue), { details });
  }

  return {
    ...changes,
    taskUpserts: orderTaskUpsertsByDependencies(taskUpserts),
    taskDeletes
  };
}

async function assertAcyclicTaskDependencies(executor, changes) {
  const dependencyUpserts = changes.taskUpserts.filter((task) => task.dependencyMutation !== false);
  if (!dependencyUpserts.length) return;

  const changedTaskRows = new Map();
  const affectedProjectIds = new Set();
  const changedIds = new Set([
    ...dependencyUpserts.map((task) => uuid(task.id, 'Görev kimliği')),
    ...changes.taskDeletes.map((entry) => uuid(entry.id, 'Görev kimliği'))
  ]);
  const creatingTaskIds = new Set(dependencyUpserts.filter((task) => !hasVersion(task.version)).map((task) => uuid(task.id, 'Görev kimliği')));

  for (const taskId of [...changedIds].sort()) {
    if (creatingTaskIds.has(taskId)) continue;
    const row = await rowForUpdate(executor, 'MR_Tasks', 'TaskId', taskId, 'Görev kimliği');
    if (row) {
      changedTaskRows.set(taskId, row);
      affectedProjectIds.add(rowId(row.ProjectId));
    }
  }
  for (const task of dependencyUpserts) affectedProjectIds.add(uuid(task.projectId, 'Proje kimliği'));

  const projectEdges = new Map();
  const newProjectIds = new Set(changes.projectUpserts.filter((project) => !hasVersion(project.version)).map((project) => uuid(project.id, 'Proje kimliği')));
  for (const projectId of [...affectedProjectIds].sort()) {
    projectEdges.set(projectId, newProjectIds.has(projectId) ? [] : await loadProjectDependencyEdgesForUpdate(executor, projectId));
  }

  for (const task of dependencyUpserts) {
    const taskId = uuid(task.id, 'Görev kimliği');
    const nextProjectId = uuid(task.projectId, 'Proje kimliği');
    const previousProjectId = changedTaskRows.has(taskId) ? rowId(changedTaskRows.get(taskId).ProjectId) : null;

    if (previousProjectId && previousProjectId !== nextProjectId) {
      projectEdges.set(previousProjectId, removeTaskEdges(projectEdges.get(previousProjectId) || [], taskId));
      projectEdges.set(nextProjectId, removeTaskEdges(projectEdges.get(nextProjectId) || [], taskId));
    } else {
      projectEdges.set(nextProjectId, removeTaskEdges(
        projectEdges.get(nextProjectId) || [],
        taskId,
        { incoming: false }
      ));
    }
  }

  for (const entry of changes.taskDeletes) {
    const taskId = uuid(entry.id, 'Görev kimliği');
    const row = changedTaskRows.get(taskId);
    if (!row) continue;
    const projectId = rowId(row.ProjectId);
    projectEdges.set(projectId, removeTaskEdges(projectEdges.get(projectId) || [], taskId));
  }

  for (const task of dependencyUpserts) {
    const taskId = uuid(task.id, 'Görev kimliği');
    const projectId = uuid(task.projectId, 'Proje kimliği');
    const nextEdges = projectEdges.get(projectId) || [];
    for (const dependency of task.deps || []) {
      nextEdges.push({
        taskId,
        predecessorId: uuid(dependency.predecessorId, 'Öncül görev kimliği')
      });
    }
    projectEdges.set(projectId, nextEdges);
  }

  for (const projectId of [...affectedProjectIds].sort()) {
    const cycleTaskIds = findDependencyCycle(projectEdges.get(projectId) || []);
    if (cycleTaskIds.length) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Görev bağımlılıkları döngü oluşturamaz.', {
        details: { projectId, taskIds: cycleTaskIds }
      });
    }
  }
}

async function planIntegrity(executor, changes) {
  return observePhase('phase.commit.integrity-planning', async () => {
    // Aynı işlemde UPDLOCK ve HOLDLOCK ile okunan görevlerin proje kimlikleri
    // ilk yazmaya kadar değişemez. Sürüm denetimi yazma sırasında yine yapılır.
    const lockedTaskProjects = await assertActiveProjectMutationTargets(executor, changes);
    await assertActiveCalendarReferences(executor, changes);
    await assertSingleRootWbs(executor, changes);
    const plannedChanges = await planTaskCommits(executor, changes, lockedTaskProjects);
    await assertAcyclicTaskDependencies(executor, plannedChanges);
    Object.defineProperty(plannedChanges, DEPENDENCY_PLANNING_VERIFIED, { value: true });
    return plannedChanges;
  });
}

export function createHardenedSqlAppRepository() {
  const baseRepository = createBaseSqlAppRepository();
  return {
    ...baseRepository,
    async commitChanges(input) {
      const changes = normalizeChanges(input);
      return withSqlTransaction(async (transaction) => {
        const plannedChanges = await planIntegrity(transaction, changes);
        // İşlem başına e-posta tercihi taşınır. Nesne KOPYALANMAZ: bağımlılık
        // planlama işareti sayılamayan (non-enumerable) bir simge olarak durur
        // ve yayılma (spread) onu düşürürdü.
        if (input?.notifyAssignees === true) plannedChanges.notifyAssignees = true;
        return baseRepository.commitChanges(plannedChanges);
      });
    }
  };
}
