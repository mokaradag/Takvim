import { isArchivedProject } from '../../domain/projectTypes.js';

/**
 * Yeni görevin açılacağı proje.
 *
 * Seçili çalışma alanı önceliklidir. Portföy görünümünde, bu oturumda en son
 * görev açılan proje sürer: çok projeli kullanıcı her görevde listenin ilk
 * projesine düşüp yanlış projeye kayıt açmaz.
 */
export function newTaskProjectId(projects = [], { workspaceProjectId = null, lastProjectId = null } = {}) {
  const has = (id) => id != null && projects.some((project) => String(project.id) === String(id));
  if (has(workspaceProjectId)) return workspaceProjectId;
  if (lastProjectId != null && projects.some((project) => String(project.id) === String(lastProjectId) && !isArchivedProject(project))) return lastProjectId;
  return (projects.find((project) => !isArchivedProject(project)) || projects[0])?.id ?? null;
}
