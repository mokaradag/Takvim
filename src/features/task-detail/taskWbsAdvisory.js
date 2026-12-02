export function needsTaskWbsAdvisory({ task, savedTask, selectedProject, projectWbsTree, canChooseWbs }) {
  if (!canChooseWbs || !selectedProject || selectedProject.id !== task.projectId) return false;

  // Yalnızca seçicideki, gerçek proje köküne bağlı düğümler dikkate alınır.
  // Yetki nedeniyle eksik gelen ağaç tek başına bir seçenek olduğunu göstermez.
  const roots = projectWbsTree.filter((node) => node.parentId == null);
  if (roots.length !== 1 || !roots[0].children.length) return false;
  const rootId = roots[0].id;
  if (task.wbsId && task.wbsId !== rootId) return false;
  return !savedTask || savedTask.projectId !== task.projectId
    || Boolean(savedTask.wbsId && savedTask.wbsId !== rootId);
}
