'use client';
import { useCallback, useRef, useState } from 'react';
import { ProjectCreateDialog } from '../../components/shell/ProjectCreateDialog';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useTaskActions, useTaskAssignableProjects } from '../../state/hooks';
import { resolveTaskCalendar } from '../../scheduling/calendars/index.js';
import { taskCreationPreview } from '../../state/taskCreationPolicy.js';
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
  const projects = useTaskAssignableProjects();
  const { beginTaskDraft, addProject } = useTaskActions();
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const lastProjectId = useRef(null);
  // Açık bir görev taslağı varken oluşturulan proje o taslağa seçilir.
  const onProjectCreated = useRef(null);

  const pendingInput = useRef(null);
  const [createdId, setCreatedId] = useState(null);
  const canCreateProjects = Boolean(appState.canCreateProjects);
  const workspaceProjectId = appState.workspaceMode === 'project' ? appState.selectedProjectId : null;

  const openProject = useCallback((onCreated = null) => {
    onProjectCreated.current = onCreated;
    setProjectDialogOpen(true);
  }, []);

  const defaultProject = useCallback(() => newTaskProjectId(projects, { workspaceProjectId, lastProjectId: lastProjectId.current }), [projects, workspaceProjectId]);
  const open = useCallback(async (input = null) => {
    if (!projects.length) {
      if (canCreateProjects) {
        pendingInput.current = input;
        openProject();
        return { ok: false, pending: true };
      }
      return { ok: false };
    }
    const projectId = input?.projectId || defaultProject();
    // Başlık boş açılır: varsayılan bir ad, yazılmadan kaydedilebilirdi.
    return beginTaskDraft({ task: '', ...input, projectId });
  }, [beginTaskDraft, canCreateProjects, openProject, projects, defaultProject]);

  const remember = useCallback((projectId) => { lastProjectId.current = projectId; }, []);

  const createProject = async (input) => {
    // Çalışma alanı değiştirilmez: kullanıcı bulunduğu sayfada kalır, yeni proje
    // yalnızca görev taslağında seçilir.
    let projectId = createdId;
    if (!projectId) {
      const result = await addProject(input, { focusWorkspace: false });
      if (!result?.ok) return result;
      projectId = result.value.id;
      if (onProjectCreated.current) {
        onProjectCreated.current(projectId);
        return result;
      }
      // Proje kalıcıdır. Yeniden deneme yalnızca bekleyen görev içindir.
      setCreatedId(projectId);
    }
    const draft = await beginTaskDraft({ task: '', ...pendingInput.current, projectId });
    return draft?.ok ? draft : { ok: false, error: { message: draft?.error?.message || 'Proje oluşturuldu. Görev taslağını yeniden açmayı deneyin.' } };
  };

  return {
    open,
    openProject,
    previewTimezone: () => resolveTaskCalendar({ projectId: defaultProject() }, projects, appState.calendars).timezone,
    preview: (day) => taskCreationPreview(appState, defaultProject(), day),
    projectDialogOpen,
    remember,
    canCreateProjects,
    available: projects.length > 0 || canCreateProjects,
    unavailableReason: 'Görev eklemek için yazabileceğiniz bir proje ve atayabileceğiniz bir sorumlu gerekir.',
    projectDialog: (
      <ProjectCreateDialog
        open={projectDialogOpen}
        people={people}
        onCreate={createProject}
        projectCreated={Boolean(createdId)}
        onClose={() => {
          pendingInput.current = null;
          setCreatedId(null);
          setProjectDialogOpen(false);
        }}
      />
    )
  };
}
