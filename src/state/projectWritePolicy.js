import { actualIdComparisonKey, sameActualId } from '../domain/identity/actualId.js';
import { CORPORATE_WBS_READ_ONLY_MESSAGE, supportsManualWbsEditing } from '../domain/projectTypes.js';

export { CORPORATE_WBS_READ_ONLY_MESSAGE };

function isActualDataMode(state = {}) {
  return String(state.session?.dataMode || '').toLowerCase() === 'actual';
}

function projectId(value) {
  return value == null || value === '' ? null : String(value);
}

function findProject(projects = [], value = null) {
  const id = projectId(value);
  return id ? (projects || []).find((project) => sameActualId(project.id, id)) || null : null;
}

function findProjectByName(projects = [], value = '') {
  const name = String(value || '');
  return name ? (projects || []).find((project) => project.name === name) || null : null;
}

export function canWriteProject(project) {
  if (!project) return false;
  return !project.accessLevel || project.accessLevel === 'FULL';
}

export function writableProjects(projects = []) {
  return (projects || []).filter(canWriteProject);
}

/**
 * Kullanıcının kalıcı sorumluluğundan doğan DAR görev oluşturma projeleri.
 *
 * Bu küme yalnızca sunucunun yetkili snapshot'ta `isCurrentUserAssignee`
 * işaretiyle döndürdüğü görevlerden türetilir. Projeyi FULL yapmaz ve mevcut
 * görevlerde atama/yapı yönetimi yetkisi vermez.
 */
export function assigneeTaskCreateProjects(state = {}) {
  const projectIds = new Set((state.tasks || [])
    .filter((task) => task?.isCurrentUserAssignee && task.projectId != null)
    .map((task) => actualIdComparisonKey(task.projectId)).filter((id) => id !== null));
  return (state.projects || []).filter((project) => projectIds.has(actualIdComparisonKey(project.id)));
}

/**
 * Görev TANIMLARKEN seçilebilen projeler.
 *
 * Sıradan kullanıcı için bu küme, "corporateprojectaccess" ile tam yetki
 * aldığı projelerle birlikte yetkili sorumlusu olduğu en az bir görev bulunan
 * görünür projelerdir. Direktör/müdür/birim yöneticisi için ek olarak bütün
 * etkin CN43N projeleri gelir; sunucu her kapsamı yeniden doğrular.
 *
 * Kapsam YALNIZCA görev yazmasıdır: proje üst verisi, iş dağılım ağacı ve
 * görev görünürlüğü etkilenmez.
 */
export function taskAssignableProjects(state = {}) {
  const known = new Set();
  return [
    ...writableProjects(state.projects || []),
    ...(state.assignableProjects || []),
    ...assigneeTaskCreateProjects(state)
  ].filter((project) => {
    const id = actualIdComparisonKey(project?.id);
    if (id === null || known.has(id)) return false;
    known.add(id);
    return true;
  });
}

/**
 * Görev OLUŞTURMA kapsamı. `ASSIGNEE_CREATE`, mevcut görevleri yönetme veya
 * sorumlu listesini değiştirme hakkı değildir.
 */
export function taskCreationScopeInProject(state = {}, value = null) {
  const id = projectId(value);
  if (!id) return null;
  const visible = findProject(state.projects, id);
  if (canWriteProject(visible)) return 'FULL';
  if ((state.assignableProjects || []).some((project) => sameActualId(project.id, id))) return 'ASSIGNMENT';
  if (assigneeTaskCreateProjects(state).some((project) => sameActualId(project.id, id))) return 'ASSIGNEE_CREATE';
  return null;
}

export function canCreateTasksInProject(state = {}, value = null) {
  return taskCreationScopeInProject(state, value) !== null;
}

/** Bu projeye görev yazılabilir mi? (tam yetki ya da görev atama kapsamı) */
export function canAssignTasksInProject(state = {}, projectId = null) {
  const id = projectId == null || projectId === '' ? null : String(projectId);
  if (!id) return false;
  const visible = findProject(state.projects, id);
  if (canWriteProject(visible)) return true;
  return (state.assignableProjects || []).some((project) => sameActualId(project.id, id));
}

function findAssignableProject(state = {}, value = null) {
  const id = projectId(value);
  if (!id) return null;
  return taskAssignableProjects(state).find((project) => sameActualId(project.id, id)) || null;
}

export function resolveTaskCreationProject(state = {}, requestedProjectId = null) {
  const selectable = taskAssignableProjects(state);
  if (requestedProjectId != null && requestedProjectId !== '') {
    return findAssignableProject(state, requestedProjectId);
  }
  if (state.workspaceMode === 'project') {
    // Seçili proje GÖREV ATAMA kapsamıyla da yazılabilir olabilir: yönetici,
    // astına atanmış bir görev üzerinden PARTIAL görünen bir CN43N projesini
    // açmış olabilir. Yalnızca görünür FULL proje aranırsa "Yeni görev" düğmesi
    // etkin görünüyor ama oluşturma daha panel açılmadan reddediliyordu.
    return findAssignableProject(state, state.selectedProjectId);
  }
  return selectable[0] || null;
}

export function resolveTaskCreationAccess(state = {}, requestedProjectId = null) {
  const project = resolveTaskCreationProject(state, requestedProjectId);
  const scope = project ? taskCreationScopeInProject(state, project.id) : null;
  return project && scope ? { ok: true, project, scope } : {
    ok: false,
    project: null,
    scope: null,
    code: 'PROJECT_WRITE_FORBIDDEN',
    field: 'projectId',
    message: 'Görev eklemek için yetkili olduğunuz bir proje gerekir.'
  };
}

export function resolveTaskMutationAccess(state = {}, taskId, patch = {}) {
  const task = (state.tasks || []).find((item) => String(item.id) === String(taskId)) || null;
  return mutationAccess(state, task, patch, (id) => (state.tasks || []).some((item) => String(item?.recurrenceParentId || '') === id));
}

/** Aynı veri kesitindeki çok sayıda okuma için görevler ve tekrar ilişkileri bir kez dizinlenir. */
export function indexedTaskAccess(state) {
  const byId = new Map();
  const parents = new Set();
  for (const task of state.tasks || []) {
    if (!byId.has(String(task.id))) byId.set(String(task.id), task);
    parents.add(String(task.recurrenceParentId || ''));
  }
  return (id) => mutationAccess(state, byId.get(String(id)), {}, (key) => parents.has(key));
}

function mutationAccess(state, task, patch, hasChildren) {
  if (!task) {
    return { ok: false, code: 'TASK_NOT_FOUND', field: 'taskId', message: 'Güncellenecek görev bulunamadı.' };
  }

  // Kaynak proje görev atama kapsamında da olabilir: yönetici, kendi
  // personeline tanımladığı görevi düzenleyebilmelidir. Görevin kalıcı
  // sorumlusu ise yalnızca bu görev için dar bir içerik/ilerleme hakkı alır.
  const visibleSourceProject = findProject(state.projects, task.projectId);
  const sourceProject = visibleSourceProject || findAssignableProject(state, task.projectId);
  const hasFullSourceProject = canWriteProject(visibleSourceProject);
  const hasProjectTaskWrite = canAssignTasksInProject(state, task.projectId);
  const hasHiddenAssignees = Number(task.assigneeCount ?? (task.assigneeIds || []).length)
    > (task.assigneeIds || []).length;
  const currentUserId = state.currentUser?.id == null ? null : String(state.currentUser.id);
  const isTaskCreator = Boolean(task.isCurrentUserCreator)
    || Boolean(currentUserId && String(task.createdBySicil || '') === currentUserId);
  const selfRecurrence = !task.recurrenceParentId && !hasHiddenAssignees
    && (task.assigneeIds || []).length === 1
    && String(task.assigneeIds[0]) === currentUserId
    && (isTaskCreator || Boolean(task.isCurrentUserAssignee))
    && canCreateTasksInProject(state, task.projectId);
  const hasRecurrenceChildren = hasChildren(String(task.id));
  const canEditSelfRecurrence = selfRecurrence && !hasRecurrenceChildren;
  const limitedCreator = isTaskCreator && !hasFullSourceProject;
  // Görevde görünen bir Sicil yöneticinin personel atama kapsamı dışında kalabilir.
  const assignmentScope = !hasFullSourceProject && hasProjectTaskWrite
    ? new Set(Array.from(state.assignmentScopeSicils || [], String)) : null;
  const inAssignmentScope = (id) => assignmentScope?.has(String(id));
  const hasOutOfScopeAssignees = !hasFullSourceProject && (hasHiddenAssignees
    || (hasProjectTaskWrite && !(task.assigneeIds || []).every(inAssignmentScope)));
  const creatorCanAssign = limitedCreator && hasProjectTaskWrite && !hasOutOfScopeAssignees;
  const assigneeWorkOnly = Boolean(task.isCurrentUserAssignee) && !limitedCreator
    && (!hasProjectTaskWrite || hasOutOfScopeAssignees);
  const canManageRecurrence = hasFullSourceProject || selfRecurrence;
  if (canManageRecurrence && hasRecurrenceChildren && Object.prototype.hasOwnProperty.call(patch || {}, 'recurrence')) {
    return {
      ok: false,
      code: 'TASK_RECURRENCE_LOCKED',
      field: 'recurrence',
      projectId: task.projectId,
      message: 'Yinelemeler üretildikten sonra tekrar kuralı değiştirilemez; eksik yinelemeler mevcut kuralla üretilebilir.'
    };
  }
  if (hasOutOfScopeAssignees && !task.isCurrentUserAssignee && !limitedCreator) {
    return {
      ok: false,
      code: 'TASK_HIDDEN_ASSIGNEES_FORBIDDEN',
      field: 'assigneeIds',
      projectId: task.projectId,
      message: 'Görevin kapsam dışı sorumluları bulunduğu için bu görev yalnızca tam proje yetkisiyle değiştirilebilir.'
    };
  }
  if (!hasProjectTaskWrite && !assigneeWorkOnly && !limitedCreator) {
    return {
      ok: false,
      code: 'PROJECT_WRITE_FORBIDDEN',
      field: 'projectId',
      projectId: task.projectId,
      message: 'Bu görev salt okunur bir projede bulunduğu için değiştirilemez.'
    };
  }

  if (limitedCreator) {
    const protectedFields = new Set([
      'projectId', 'proje', 'calendarId', 'assigneeIds', 'deps',
      'isMilestone', 'milestone', 'recurrence', 'recurrenceParentId',
      'recurrenceOccurrenceDate', 'sortOrder',
      // GERÇEKLEŞEN tarihler oluşturucuya açıktır: görevi açan kişi çoğunlukla
      // onu yürüten kişidir (bkz. assertLimitedCreatorFieldsOnly).
      'plannedHours', 'actualHours', 'budget', 'spent'
    ]);
    if (canEditSelfRecurrence) protectedFields.delete('recurrence');
    if (creatorCanAssign && (!Object.hasOwn(patch || {}, 'assigneeIds')
      || (Array.isArray(patch.assigneeIds) && patch.assigneeIds.length && patch.assigneeIds.every(inAssignmentScope)))) {
      protectedFields.delete('assigneeIds');
    }
    const field = Object.keys(patch || {}).find((key) => protectedFields.has(key));
    if (field) {
      return {
        ok: false,
        code: 'TASK_CREATOR_FIELD_FORBIDDEN',
        field,
        projectId: task.projectId,
        message: 'Görev oluşturucusu tarih ve mevcut WBS seçimini yönetebilir; proje, sorumlu ve genel proje yapısını yönetemez.'
      };
    }
    return {
      ok: true,
      task,
      sourceProject,
      destinationProject: sourceProject,
      scope: 'CREATOR',
      // `canManageRecurrence` tekrar bölümünü/generasyonu açık tutar. Kural
      // düzenleme yetkisi ayrı bayraktır; çocuklar üretildikten sonra kapanır.
      canManageStructure: false,
      canManageRecurrence: selfRecurrence,
      canEditRecurrenceRule: canEditSelfRecurrence,
      canGenerateRecurrence: selfRecurrence,
      canChooseWbs: true,
      canManageAssignees: creatorCanAssign,
      canControlSchedule: true,
      // Görevi kendisi oluşturduğu için HEDEF bitişi de belirleyebilir.
      canEditTargetFinish: true,
      canProposeSchedule: false,
      canDelete: false,
      deleteReason: 'Görev silme işlemi tam proje yetkisi gerektirir.'
    };
  }


  if (assigneeWorkOnly) {
    const protectedFields = new Set([
      'projectId', 'proje', 'wbsId', 'calendarId', 'assigneeIds', 'deps',
      'isMilestone', 'milestone', 'recurrence', 'recurrenceParentId',
      'recurrenceOccurrenceDate', 'sortOrder',
      // Sorumlu KENDİ plan tarihlerini (`plannedStart` / `plannedFinish`) ve
      // gerçekleşen tarihlerini yönetir; işi yapan kişidir. Yalnızca HEDEF
      // bitiş bir taahhüt olduğu için kapalıdır ve tarih değişikliği talebiyle
      // değişir (bkz. ASSIGNEE_BLOCKED_SCHEDULE_FIELDS).
      'targetFinish',
      // Saat alanları veri uyumluluğu için taşınır ama ürün yüzeyinden ve dar
      // sorumlu yetkisinden çıkarılmıştır. Finansal alanlar da görev yönetimidir.
      'plannedHours', 'actualHours', 'budget', 'spent'
    ]);
    if (canEditSelfRecurrence) protectedFields.delete('recurrence');
    const field = Object.keys(patch || {}).find((key) => protectedFields.has(key));
    if (field) {
      return {
        ok: false,
        code: 'TASK_ASSIGNEE_FIELD_FORBIDDEN',
        field,
        projectId: task.projectId,
        message: 'Görev sorumlusu içerik ve ilerleme alanlarını düzenleyebilir; proje yapısı ve sorumlu listesi tam proje yetkisi gerektirir.'
      };
    }
    return {
      ok: true,
      task,
      sourceProject,
      destinationProject: sourceProject,
      scope: 'ASSIGNEE',
      canManageStructure: false,
      canManageRecurrence: selfRecurrence,
      canEditRecurrenceRule: canEditSelfRecurrence,
      canGenerateRecurrence: selfRecurrence,
      canChooseWbs: false,
      canManageAssignees: false,
      // Sorumlu kendi PLAN tarihlerini doğrudan düzenler; HEDEF bitiş ayrı
      // yetkiyle korunur.
      canControlSchedule: true,
      canEditTargetFinish: false,
      canProposeSchedule: !isTaskCreator,
      canDelete: false,
      deleteReason: 'Görev silme işlemi tam proje yetkisi gerektirir.'
    };
  }

  let destinationProject = sourceProject;
  if (Object.prototype.hasOwnProperty.call(patch || {}, 'projectId')) {
    destinationProject = findProject(state.projects, patch.projectId) || findAssignableProject(state, patch.projectId);
  } else if (Object.prototype.hasOwnProperty.call(patch || {}, 'proje')) {
    destinationProject = findProjectByName(state.projects, patch.proje)
      || findProjectByName(state.assignableProjects, patch.proje);
  }

  if (!hasFullSourceProject && destinationProject && !sameActualId(destinationProject.id, task.projectId)) {
    return {
      ok: false,
      code: 'PROJECT_WRITE_FORBIDDEN',
      field: 'projectId',
      projectId: destinationProject.id,
      message: 'Görev yalnızca kaynak projede tam proje yetkisiyle başka projeye taşınabilir.'
    };
  }

  if (!canAssignTasksInProject(state, destinationProject?.id)) {
    return {
      ok: false,
      code: 'PROJECT_WRITE_FORBIDDEN',
      field: 'projectId',
      projectId: destinationProject?.id || null,
      message: 'Görev yalnızca tam yazma yetkiniz bulunan bir projeye taşınabilir.'
    };
  }

  // Atama kataloğu kaydı accessLevel taşımayabilir; bu, Demo projesi gibi FULL
  // sayılacağı anlamına gelmez. Tam yetki yalnızca görünür proje kümesindeki
  // kaynak ve hedef kayıtlarından türetilir.
  const visibleDestinationProject = findProject(state.projects, destinationProject?.id);
  const full = hasFullSourceProject && canWriteProject(visibleDestinationProject);
  if (!hasFullSourceProject && Object.hasOwn(patch || {}, 'assigneeIds')
    && (!Array.isArray(patch.assigneeIds) || !patch.assigneeIds.length || !patch.assigneeIds.every(inAssignmentScope))) {
    return {
      ok: false,
      code: 'TASK_ASSIGNEE_SCOPE_FORBIDDEN',
      field: 'assigneeIds',
      projectId: task.projectId,
      message: 'Görev yalnızca kendi personelinize atanabilir; görevin en az bir sorumlusu olmalıdır.'
    };
  }
  // Görevin SORUMLUSU, atama kapsamı da taşısa, kendi plan ve gerçekleşen
  // tarihlerini doğrudan yönetir: işi yapan kişidir ve sunucu da aynı kararı
  // verir (bkz. assigneeWorkOnly / ASSIGNEE_BLOCKED_SCHEDULE_FIELDS). Bayrak
  // yalnızca `full` değerine bakınca, kendisine atanmış bir görevi atama
  // kapsamındaki projede açan kullanıcı "Güncel plan" kartını salt okunur
  // görüyor, sunucunun kabul edeceği bir düzenlemeyi hiç deneyemiyordu.
  const schedulesOwnWork = full || Boolean(task.isCurrentUserAssignee);
  const recurrenceAccess = full || selfRecurrence;
  return {
    ok: true,
    task,
    sourceProject,
    destinationProject,
    scope: full ? 'FULL' : 'ASSIGNMENT',
    canManageStructure: full,
    canManageRecurrence: recurrenceAccess,
    canEditRecurrenceRule: recurrenceAccess && !hasRecurrenceChildren,
    canGenerateRecurrence: recurrenceAccess,
    canChooseWbs: full,
    canManageAssignees: !hasHiddenAssignees,
    canControlSchedule: schedulesOwnWork,
    // HEDEF bitiş bir taahhüttür: yalnızca tam proje yetkisiyle değişir,
    // sorumlu bunun için tarih değişikliği talebi gönderir.
    canEditTargetFinish: full,
    canProposeSchedule: !full && Boolean(task.isCurrentUserAssignee) && !isTaskCreator,
    canDelete: full,
    deleteReason: full ? null : 'Bu görevi silmek için proje yetkisi gerekir.'
  };
}

/** Liste eylemlerinde sunucunun görev silme sınırını aynı kararla uygular. */
export function canDeleteTask(state = {}, taskId = null) {
  const access = resolveTaskMutationAccess(state, taskId, {});
  return Boolean(access.ok && access.canDelete);
}

/** Liste ve panel için tek yetki kararı ile açıklayıcı silme nedenini döndürür. */
export function resolveTaskDeleteAccess(state = {}, taskId = null) {
  const access = resolveTaskMutationAccess(state, taskId, {});
  if (!access.ok) return { canDelete: false, reason: access.message || 'Bu görevi silmek için proje yetkisi gerekir.' };
  return {
    canDelete: Boolean(access.canDelete),
    reason: access.canDelete ? null : (access.deleteReason || 'Bu görevi silmek için proje yetkisi gerekir.')
  };
}

export function resolveWbsMutationAccess(state = {}, nodeId, targetNodeId = null) {
  const nodes = state.wbs || [];
  const node = nodes.find((item) => String(item.id) === String(nodeId)) || null;
  if (!node) {
    return { ok: false, code: 'WBS_NODE_NOT_FOUND', field: 'wbsId', message: 'İşlem yapılacak WBS düğümü bulunamadı.' };
  }

  const sourceProject = findProject(state.projects, node.projectId);
  if (!canWriteProject(sourceProject)) {
    return {
      ok: false,
      code: 'PROJECT_WRITE_FORBIDDEN',
      field: 'projectId',
      projectId: node.projectId,
      message: 'Bu projenin iş dağılım ağacı salt okunur görünürlükle açıldı.'
    };
  }

  // Kurumsal projelerin dağılım ağacı yalnızca CN43N eşitlemesiyle yazılır.
  // Kural Gerçek Sistem'e özgüdür: Demo kipinde kurumsal kaynak bulunmadığı için
  // örnek projelerin ağacı serbestçe denenebilir.
  if (isActualDataMode(state) && !supportsManualWbsEditing(sourceProject)) {
    return {
      ok: false,
      code: 'CORPORATE_WBS_READ_ONLY',
      field: 'projectId',
      projectId: node.projectId,
      message: CORPORATE_WBS_READ_ONLY_MESSAGE
    };
  }

  if (targetNodeId != null) {
    const targetNode = nodes.find((item) => String(item.id) === String(targetNodeId)) || null;
    const targetProject = targetNode ? findProject(state.projects, targetNode.projectId) : null;
    // Proje eşitliği ortak kimlik sözleşmesini izler: GUID harf biçimi ve
    // sayısal/metin gösterimi aynı projeyi çapraz proje yapmaz.
    if (!targetNode || !canWriteProject(targetProject)
      || !sameActualId(targetNode.projectId, node.projectId)) {
      return {
        ok: false,
        code: 'PROJECT_WRITE_FORBIDDEN',
        field: 'projectId',
        projectId: targetNode?.projectId || null,
        message: 'WBS düğümü yalnızca aynı yazılabilir proje içinde taşınabilir.'
      };
    }
  }

  return { ok: true, node, sourceProject };
}

export function resolveTaskWbsMoveAccess(state = {}, taskIds = [], targetWbsId = null) {
  const target = (state.wbs || []).find((node) => String(node.id) === String(targetWbsId)) || null;
  const targetProject = target ? findProject(state.projects, target.projectId) : null;
  if (!target) {
    return {
      ok: false,
      code: 'WBS_NODE_NOT_FOUND',
      field: 'wbsId',
      projectId: null,
      message: 'Seçilen WBS düğümü bulunamadı.'
    };
  }

  for (const id of [...new Set(taskIds || [])]) {
    const access = resolveTaskMutationAccess(state, id);
    if (!access.ok) return access;
    if (!access.canChooseWbs) {
      return {
        ok: false,
        code: 'TASK_WBS_FORBIDDEN',
        field: 'wbsId',
        projectId: target.projectId,
        message: 'Bu görev için WBS seçme yetkiniz bulunmuyor.'
      };
    }
    if (!sameActualId(access.task.projectId, target.projectId)) {
      return {
        ok: false,
        code: 'CROSS_PROJECT_TASK_WBS_MOVE',
        field: 'wbsId',
        projectId: target.projectId,
        message: 'Görevler yalnızca kendi projelerindeki WBS düğümlerine taşınabilir.'
      };
    }
  }

  return { ok: true, target, targetProject };
}

export function projectWriteFailure(operation, issue = {}) {
  return {
    ok: false,
    error: {
      kind: 'domain',
      code: issue.code || 'PROJECT_WRITE_FORBIDDEN',
      field: issue.field || 'projectId',
      message: issue.message || 'Bu işlem için tam proje yazma yetkisi gerekir.',
      operation,
      details: issue.projectId ? { projectId: issue.projectId } : null
    }
  };
}
