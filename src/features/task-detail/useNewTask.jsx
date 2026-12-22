'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ProjectCreateDialog } from '../../components/shell/ProjectCreateDialog';
import { canResolveTaskAssignee } from '../../state/appState.js';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useTaskActions, useTaskAssignableProjects } from '../../state/hooks';
import { newTaskProjectId } from './newTaskProject.js';

/**
 * "Yeni görev" eyleminin tek yolu.
 *
 * Üst çubuk, komut paleti ve karşılama aynı taslağı açar; yetki ve varsayılanlar
 * durum katmanındadır (bkz. state/taskCreationPolicy.js). Yazabileceği proje
 * olmayan ama proje açabilen kullanıcı önce projeyi oluşturur, ardından görev
 * taslağı o projede açılır.
 */
export function useNewTask() {
  const appState = useAppState();
  const people = useAllPeople();
  const assignable = useTaskAssignableProjects();
  const { beginTaskDraft, addProject } = useTaskActions();
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const lastProjectId = useRef(null);
  // Açık bir görev taslağı varken oluşturulan proje o taslağa seçilir.
  const onProjectCreated = useRef(null);

  // Eylem, isteğin KABUL EDİLEBİLİR bir sorumluyla gidebildiği en az bir proje
  // varken açıktır. Atama kapsamındaki projede varsayılan sorumlu oturum sahibi
  // olduğunda istek panel açılmadan reddedilirdi.
  const projects = useMemo(
    () => assignable.filter((project) => canResolveTaskAssignee(appState, project)),
    [assignable, appState]
  );
  const canCreateProjects = Boolean(appState.canCreateProjects);
  const workspaceProjectId = appState.workspaceMode === 'project' ? appState.selectedProjectId : null;

  const openProject = useCallback((onCreated = null) => {
    onProjectCreated.current = onCreated;
    setProjectDialogOpen(true);
  }, []);

  const open = useCallback(async (input = null) => {
    if (!projects.length) {
      if (canCreateProjects) openProject();
      return { ok: false };
    }
    const projectId = input?.projectId
      || newTaskProjectId(projects, { workspaceProjectId, lastProjectId: lastProjectId.current });
    // Başlık boş açılır: varsayılan bir ad, yazılmadan kaydedilebilirdi.
    return beginTaskDraft({ task: '', ...input, projectId });
  }, [beginTaskDraft, canCreateProjects, openProject, projects, workspaceProjectId]);

  const remember = useCallback((projectId) => { lastProjectId.current = projectId; }, []);

  const createProject = async (input) => {
    // Çalışma alanı değiştirilmez: kullanıcı bulunduğu sayfada kalır, yeni proje
    // yalnızca görev taslağında seçilir.
    const result = await addProject(input, { focusWorkspace: false });
    if (result?.ok) {
      if (onProjectCreated.current) onProjectCreated.current(result.value.id);
      else await beginTaskDraft({ task: '', projectId: result.value.id });
    }
    return result;
  };

  return {
    open,
    openProject,
    remember,
    canCreateProjects,
    available: projects.length > 0 || canCreateProjects,
    unavailableReason: 'Görev eklemek için yazabileceğiniz bir proje ve atayabileceğiniz bir sorumlu gerekir.',
    projectDialog: (
      <ProjectCreateDialog
        open={projectDialogOpen}
        people={people}
        onCreate={createProject}
        onClose={() => setProjectDialogOpen(false)}
      />
    )
  };
}
