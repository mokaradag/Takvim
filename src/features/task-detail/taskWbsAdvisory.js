export function taskWbsAdvisoryRoot({ task, savedTask, selectedProject, projectWbsTree, hasSelectedWbs, canChooseWbs }) {
  if (!canChooseWbs || !selectedProject || selectedProject.id !== task.projectId) return null;

  // Yalnızca seçicideki, gerçek proje köküne bağlı düğümler dikkate alınır.
  // Yetki nedeniyle eksik gelen ağaç tek başına bir seçenek olduğunu göstermez.
  const roots = projectWbsTree.filter((node) => node.parentId == null);
  if (roots.length !== 1 || !roots[0].children.length) return null;
  const rootId = roots[0].id;
  const requestedChild = task.wbsId && task.wbsId !== rootId;
  if (requestedChild) return hasSelectedWbs ? null : rootId;
  const movedToRoot = savedTask?.wbsId && savedTask.wbsId !== rootId;
  return !savedTask || savedTask.projectId !== task.projectId || movedToRoot ? rootId : null;
}
