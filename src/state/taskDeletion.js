import { AppRepositoryError, MAX_COMMIT_COLLECTION_ENTRIES } from '../data/contracts/appRepository.js';
import { actualIdComparisonKey } from '../domain/identity/actualId.js';
import { canWriteProject } from './projectWritePolicy.js';
import { unsavedTaskEditorResult } from './taskEditorDrafts.js';

export function taskSelectionScope({ session, currentUser, workspaceMode, selectedProjectId } = {}) {
  return JSON.stringify([session?.dataMode, currentUser?.id, workspaceMode, selectedProjectId]);
}

export function taskDeletionTarget({ id, projectId, version }) {
  return { id: String(id), projectId, version: version ?? null };
}

export function matchesTaskDeletionTarget(task, target) {
  return Boolean(task) && actualIdComparisonKey(task.projectId) === actualIdComparisonKey(target.projectId) && (task.version ?? null) === target.version;
}

export function taskDeletionAccessIssue(tasks, projects) {
  if (!tasks.length) return null;
  const allowedProjects = new Set(projects.filter(canWriteProject).map((project) => actualIdComparisonKey(project.id)));
  if (tasks.some((task) => !allowedProjects.has(actualIdComparisonKey(task.projectId)))) {
    return 'Seçili görevlerden en az birini silmek için tam proje yetkiniz yok.';
  }
  if (tasks.length > MAX_COMMIT_COLLECTION_ENTRIES) {
    return `Tek seferde en fazla ${MAX_COMMIT_COLLECTION_ENTRIES} görev silinebilir. Seçimi daraltın.`;
  }
  return null;
}

export function commitTaskDeletions(persistence, targets, { hasEditorDraft, scope = null } = {}) {
  return persistence.commitChanges('task/delete', (current) => {
    const reject = (code, message) => { throw new AppRepositoryError({ code, message, operation: 'task/delete' }); };
    const ids = Array.isArray(targets) ? targets.map((target) => target?.id) : [];
    if (!ids.length || ids.some((id) => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
      reject('TASK_DELETE_SELECTION_INVALID', 'Silmek için geçerli ve benzersiz görevler seçin.');
    }
    const tasksById = new Map(current.tasks.map((task) => [String(task.id), task]));
    const tasks = ids.map((id) => tasksById.get(id));
    if ((scope !== null && taskSelectionScope(current) !== scope)
      || targets.some((target, index) => !matchesTaskDeletionTarget(tasks[index], target))) {
      reject('CONFLICT', 'Seçili görevler artık aynı durumda değil. Listeyi yenileyip görevleri yeniden seçin.');
    }
    const blocked = taskDeletionAccessIssue(tasks, current.projects);
    if (blocked) reject('TASK_DELETE_SELECTION_BLOCKED', blocked);
    if (ids.some((id) => hasEditorDraft?.(id))) {
      const { error } = unsavedTaskEditorResult();
      reject(error.code, error.message);
    }
    if (persistence.hasPendingChanges(ids)) {
      reject('UNSAVED_TASK_CHANGES', 'Seçili görevlerin bekleyen değişiklikleri var. Kaydı tamamlayıp görevleri yeniden seçin.');
    }
    if (current.session?.dataMode === 'actual' && targets.some((task) => !task.version)) {
      reject('CONFLICT', 'Seçili görevlerin kayıt sürümü eksik. Listeyi yenileyip görevleri yeniden seçin.');
    }
    const changes = { taskDeletes: targets.map(({ id, version }) => ({ id, version })) };
    return changes;
  });
}
