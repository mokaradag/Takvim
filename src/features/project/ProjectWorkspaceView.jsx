'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../components/icons';
import { ProjectCreateDialog } from '../../components/shell/ProjectCreateDialog';
import { compareProjects } from '../../domain/projectTypes';
import { useTodayKey } from '../../hooks/useTodayKey.js';
import { DEFAULT_CALENDAR } from '../../scheduling/calendars';
import { parseDate } from '../../scheduling/dates';
import { useAppState } from '../../state/AppStateProvider';
import { useAllPeople, useAllTasks, usePortfolioSchedule, useTaskActions, useWorkspace } from '../../state/hooks';
import { TaskListHost } from '../dashboard/TaskListHost.jsx';
import { WbsView } from '../wbs/WbsView';
import { ProjectDefinition } from './ProjectDefinition.jsx';
import { ProjectList } from './ProjectList.jsx';
import { ProjectPage } from './ProjectPage.jsx';
import { projectRows } from './projectRows.js';

/**
 * Projeler sayfası ve Plan · Yapı görünümü.
 *
 * İkisi de seçili projeyi gösterir; proje seçilmemişse aynı proje listesi
 * açılır. Boş bir sayfa hiçbir yoldan görünmez.
 *
 * @param {object} props
 * @param {boolean} [props.tree] Yapı görünümü
 * @param {string} [props.view] ağacın düzeni, `listView`: proje listesinin düzeni
 * @param {string} [props.nodeId] Yapı açılınca seçilecek düğüm
 */
export function ProjectWorkspaceView({ tree = false, ...props }) {
  const { selectedProject } = useWorkspace();
  if (tree && selectedProject) return <WbsView view={props.view} onViewChange={props.onViewChange} nodeId={props.nodeId} />;
  return <Projects tree={tree} {...props} />;
}

function Projects({ tree, listView, onListViewChange, onNavigate }) {
  const { projects, tasks: projectTasks, selectedProject: project, selectWorkspace } = useWorkspace();
  const { baselines, taskBaselineSnapshots, calendars, canCreateProjects, isSystemAdmin } = useAppState();
  const people = useAllPeople();
  const tasks = useAllTasks();
  const schedule = usePortfolioSchedule();
  const { addProject, updateProject, deleteProject, openTask } = useTaskActions();
  const todayKey = useTodayKey(DEFAULT_CALENDAR.timezone);
  const [creating, setCreating] = useState(false);
  const today = useMemo(() => parseDate(todayKey), [todayKey]);
  // Tek proje açıkken satırı yalnız kendi görevlerinden okunur; portföyün geri kalanı taranmaz.
  const rowTasks = project ? projectTasks : tasks;
  const rows = useMemo(
    () => projectRows({ projects: [...projects].sort(compareProjects), tasks: rowTasks, people, schedule, baselines, snapshots: taskBaselineSnapshots, calendars, todayKey }),
    [projects, rowTasks, people, schedule, baselines, taskBaselineSnapshots, calendars, todayKey]
  );
  const row = (id) => rows.find((item) => item.project.id === id);

  // Yeni proje çalışma alanını kendisi seçer; sayfası Projeler'de açılır.
  const createProject = async (input) => {
    const result = await addProject(input);
    if (result?.ok && result.focused && tree) onNavigate('wbs');
    return result;
  };
  const openNode = (projectId, nodeId) => {
    selectWorkspace(projectId);
    onNavigate('yapi', { nodeId });
  };

  return (
    <TaskListHost today={today} tasks={tasks} model={{ row, tasks, today, schedules: schedule?.tasks }} onOpenTask={openTask}>
      {project ? (
        <ProjectPage
          key={project.id}
          row={row(project.id)}
          todayKey={todayKey}
          definition={<ProjectDefinition project={project} people={people} tasks={tasks} onSave={(form) => updateProject(project.id, form)} onDelete={deleteProject} isSystemAdmin={isSystemAdmin} />}
          onBack={() => selectWorkspace(null)}
          onOpenView={(view, intent) => onNavigate(view, { focusPlan: true, ...intent })}
        />
      ) : (
        <ProjectList
          rows={rows}
          todayKey={todayKey}
          view={listView}
          onViewChange={onListViewChange}
          onOpen={selectWorkspace}
          onOpenNode={openNode}
          action={(
            <button type="button" className="btn primary" data-tour="proje.yeni" onClick={() => setCreating(true)} disabled={!canCreateProjects} title={canCreateProjects ? 'Kurumsal listede olmayan bir proje tanımlayın' : 'Bu oturumda proje oluşturma yetkiniz bulunmuyor.'}>
              <Icons.Plus size={14} aria-hidden="true" /> Yeni proje
            </button>
          )}
        />
      )}
      <ProjectCreateDialog open={creating} people={people} onCreate={createProject} onClose={() => setCreating(false)} />
    </TaskListHost>
  );
}
