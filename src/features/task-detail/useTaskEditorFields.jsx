'use client';
import { useMemo, useState } from 'react';
import { Icons } from '../../components/icons';
import { Avatar } from '../../components/ui';
import { buildWbsTree, flattenWbsTree, formatWbsPath } from '../../domain/selectors/index.js';
import { isArchivedProject, projectTypeMeta, visibleProjects } from '../../domain/projectTypes';
import { normalizeProjectTags, projectTagCatalog, resolveTaskTagForProject } from '../../domain/tags';
import { useAppState } from '../../state/AppStateProvider';
import { defaultTaskAssignee } from '../../state/appState.js';
import { taskCreationScopeInProject } from '../../state/projectWritePolicy.js';
import { taskPersonnelScope } from '../../state/taskPersonnelScope.js';
import {
  useAllPeople,
  useAllProjects,
  useAllWbs,
  useAssignmentScopeProjects,
  useAssignmentScopeSicils,
  useTaskAssignableProjects
} from '../../state/hooks';
import { useAssignmentRequestDraft } from '../assignment-coordination/useAssignmentRequestDraft.js';
import { assigneeCandidates } from './assigneeSearch.js';
import {
  directoryPersonRecord,
  filterTaskAssigneeCandidates,
  resolveTaskAssigneeDisplayRecords,
  taskAssigneeMutationPatch,
  withDirectoryPeople
} from './taskAssigneeDisplay.js';
import { taskWbsAdvisoryRoot } from './taskWbsAdvisory.js';

function legacyProjectTags(projectId, tasks) {
  return Array.from(new Set(
    tasks
      .filter((item) => item.projectId === projectId && String(item.keyword || '').trim() && String(item.keyword).trim() !== 'Yeni')
      .map((item) => String(item.keyword).trim())
  )).sort((a, b) => a.localeCompare(b, 'tr'));
}

/**
 * Kanonik etiket kataloğu: `{name, color, icon}` üçlüleri.
 *
 * BOŞ katalog yetkilidir: projede bilinçli olarak etiket tanımlanmamış olabilir.
 * Yalnızca katalog alanı HİÇ yoksa (eski anlık görüntü) görev anahtar
 * sözcüklerinden türetilir.
 */
function tagsForProject(project, tasks) {
  if (!project) return [];
  const hasCatalog = Array.isArray(project.tagCatalog) || Array.isArray(project.tags);
  return hasCatalog ? projectTagCatalog(project) : normalizeProjectTags(legacyProjectTags(project.id, tasks));
}

export function projectLabel(project) {
  if (!project) return '';
  return project.code ? `${project.code} · ${project.name}` : project.name;
}

function personLabel(person) {
  const employeeNo = person.employeeNo || person.SicilNo || person.PersonelNo || person.CalisanNo;
  return employeeNo ? `${employeeNo} · ${person.name}` : person.name;
}

/** Kişinin sorumlu seçicisindeki satırı; görev penceresi ve Ekip sayfası aynısını kullanır. */
export function assigneeOption(person) {
  return {
    value: person.id,
    label: personLabel(person),
    description: person.role || null,
    group: [person.organization?.directorate, person.organization?.department, person.organization?.unit].filter(Boolean).join(' / '),
    keywords: [person.name, person.employeeNo, person.username, person.role, person.team],
    icon: <Avatar name={person.name} person={person} size="sm" />
  };
}

function projectOption(project) {
  const type = projectTypeMeta(project.projectTypeCode, project.projectTypeName);
  const ProjectIcon = Icons[type.icon] || Icons.Layers;
  return {
    value: project.id,
    label: projectLabel(project),
    group: `${type.code} · ${type.name}`,
    description: isArchivedProject(project) ? 'Tamamlanan / kapatılan' : null,
    keywords: [project.code, project.name, type.code, type.name],
    icon: <ProjectIcon size={13} />
  };
}

/**
 * Görev alanlarının ortak mantığı.
 *
 * Yeni görev penceresi ile görev çekmecesi aynı seçenekleri, aynı yetki
 * kapsamını ve aynı yama biçimini kullanır; hiçbir alan iki yerde ayrı kuralla
 * yazılmaz. Yazma kararı `onUpdate` üzerinden durum katmanındadır.
 */
export function useTaskEditorFields({
  task,
  savedTask = task,
  tasks,
  onUpdate,
  isCreating = false,
  canManageAssignees = true,
  canChooseWbs = true
}) {
  const people = useAllPeople();
  const appState = useAppState();
  const { isExecutive, isSystemAdmin } = appState;
  const projects = useAllProjects();
  const allWbs = useAllWbs();
  const assignmentScopeProjects = useAssignmentScopeProjects();
  const assignmentScopeSicils = useAssignmentScopeSicils();
  const creatableProjects = useTaskAssignableProjects();

  const findProject = (projectId) => projects.find((item) => item.id === projectId)
    || assignmentScopeProjects.find((item) => item.id === projectId)
    || null;

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === task.projectId)
      || assignmentScopeProjects.find((project) => project.id === task.projectId)
      || null,
    [projects, assignmentScopeProjects, task.projectId]
  );
  const projectTags = useMemo(() => tagsForProject(selectedProject, tasks), [selectedProject, tasks]);

  const projectOptions = useMemo(() => {
    // Yeni görevde yalnızca görev AÇILABİLEN projeler listelenir. Tamamlanan ve
    // kapatılanlar sona alınır; aranarak bulunabilirler.
    if (isCreating) {
      return [
        ...visibleProjects(creatableProjects),
        ...creatableProjects.filter(isArchivedProject)
      ].map(projectOption);
    }
    // Görev PROJESİ seçicisi görev atama kapsamını kullanır: yönetici, kendi
    // personeline herhangi bir CN43N projesi altında iş tanımlayabilmelidir.
    // Görünür proje listesi ve görev görünürlüğü bundan etkilenmez.
    const listed = visibleProjects([
      ...projects,
      ...assignmentScopeProjects.filter((scoped) => !projects.some((project) => project.id === scoped.id))
    ]);
    if (selectedProject && !listed.some((project) => project.id === selectedProject.id)) listed.unshift(selectedProject);
    return [
      { value: '', label: 'Proje seçilmedi', icon: <Icons.Layers size={13} /> },
      ...listed.map(projectOption)
    ];
  }, [isCreating, creatableProjects, projects, assignmentScopeProjects, selectedProject]);

  const projectWbsTree = useMemo(
    () => buildWbsTree(allWbs.filter((node) => node.projectId === task.projectId)),
    [allWbs, task.projectId]
  );
  const projectWbsRows = useMemo(() => flattenWbsTree(projectWbsTree), [projectWbsTree]);
  // Büyük projelerde dağılım ağacı yüzlerce düğüm içerebilir; liste canlı aramayla sunulur.
  const wbsOptions = useMemo(() => projectWbsRows.map(({ node, depth }) => ({
    value: node.id,
    label: `${'— '.repeat(depth)}${node.code} · ${node.name}`,
    description: formatWbsPath(allWbs, node.id),
    keywords: [node.code, node.name]
  })), [projectWbsRows, allWbs]);
  // Alt kırılımı olan projede kök düzeyde kalacak kaydın kök düğümü; yoksa `null`.
  const wbsAdvisoryRoot = taskWbsAdvisoryRoot({
    task,
    savedTask: isCreating ? null : savedTask,
    selectedProject,
    projectWbsTree,
    hasSelectedWbs: projectWbsRows.some(({ node }) => node.id === task.wbsId),
    canChooseWbs
  });

  // Bu düzenlemede kurumsal dizinden DOĞRUDAN atanan kişiler. Anlık görüntü
  // rehberinde bulunmadıkları için adları ve fotoğraf kimlikleri buradan gelir.
  const [directoryPeople, setDirectoryPeople] = useState([]);
  const displayPeople = useMemo(() => withDirectoryPeople(people, directoryPeople), [people, directoryPeople]);

  const selectedAssignees = useMemo(() => {
    // Fotoğraf kimlikleri de taşınır: rehberde çözülemeyen eş sorumlular için
    // görev satırındaki `assigneeAvatarIdentities` tek fotoğraf kaynağıdır.
    // Kırpılmış nesne bu alanı dışarıda bıraktığı için kartta herkes baş harfe
    // düşüyordu (liste sütunu aynı veriyle fotoğrafı gösteriyordu).
    return resolveTaskAssigneeDisplayRecords({
      assigneeIds: task.assigneeIds,
      assigneeCount: task.assigneeCount,
      assigneeDisplayNames: task.assigneeDisplayNames,
      assigneeAvatarIdentities: task.assigneeAvatarIdentities,
      sorumlu: task.sorumlu
    }, displayPeople, !canManageAssignees);
  }, [
    displayPeople,
    task.assigneeIds,
    task.assigneeCount,
    task.assigneeDisplayNames,
    task.assigneeAvatarIdentities,
    task.sorumlu,
    canManageAssignees
  ]);
  const hiddenAssigneeCount = Math.max(
    0,
    Number(task.assigneeCount || 0) - selectedAssignees.length
  );

  // Görev ATAMA kapsamıyla açılan projede sunucu, sorumluların tamamının
  // yöneticinin kapsamında olmasını şart koşar. Seçici bütün rehberi
  // gösterseydi (yöneticinin bir FULL projesi varsa rehber eksiksiz gelir),
  // kapsam dışı bir kişi seçmek garanti reddedilen bir kayıt üretirdi.
  const assignmentScopeOnly = useMemo(() => taskPersonnelScope({
    project: selectedProject, isExecutive, isSystemAdmin, assignmentScopeSicils
  }), [selectedProject, isExecutive, isSystemAdmin, assignmentScopeSicils]);

  const candidatePeople = useMemo(
    () => assigneeCandidates(filterTaskAssigneeCandidates(people, selectedAssignees), assignmentScopeOnly)
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name, 'tr')),
    [people, selectedAssignees, assignmentScopeOnly]
  );
  const personOptions = useMemo(() => candidatePeople.map(assigneeOption), [candidatePeople]);

  const save = (patch) => onUpdate(task.id, patch);

  /**
   * Proje değişen TASLAĞIN sorumluları.
   *
   * Hedef projede kabul edilmeyecek bir sorumlu taslakta bırakılsaydı kayıt
   * sunucuda reddedilirdi. Yalnızca kendine görev açılabilen projede sorumlu
   * oturum sahibidir; atama kapsamında kapsam dışı kişiler düşer.
   */
  const draftAssigneesFor = (project) => {
    if (taskCreationScopeInProject(appState, project.id) === 'ASSIGNEE_CREATE') {
      const user = appState.currentUser;
      return user?.id == null ? null : taskAssigneeMutationPatch({}, [user], [user.id]);
    }
    const scoped = taskPersonnelScope({ project, isExecutive, isSystemAdmin, assignmentScopeSicils });
    if (!scoped) return null;
    const allowed = (task.assigneeIds || []).filter((id) => scoped.has(String(id)));
    if (allowed.length && allowed.length === (task.assigneeIds || []).length) return null;
    const fallback = allowed.length ? null : defaultTaskAssignee(appState, project);
    return taskAssigneeMutationPatch(
      { assigneeIds: allowed },
      displayPeople,
      allowed.length ? allowed : (fallback ? [fallback.id] : [])
    );
  };

  const changeProject = (projectId) => {
    if (String(projectId ?? '') === String(task.projectId ?? '')) return;
    const project = findProject(projectId) || creatableProjects.find((item) => item.id === projectId) || null;
    const tags = tagsForProject(project, tasks);
    const roots = allWbs.filter((node) => node.projectId === projectId && node.parentId == null);
    return save({
      projectId: projectId || null,
      projectCode: project?.code || '',
      proje: project?.name || '',
      color: project?.color || task.color,
      // Atama kapsamındaki projenin ağacı yüklenmez; kök düğüm kapsam kaydından gelir.
      wbsId: roots.length === 1 ? roots[0].id : (project?.rootWbsId || null),
      keyword: resolveTaskTagForProject(task.keyword, tags),
      ...(isCreating && project ? draftAssigneesFor(project) : null)
    });
  };

  /**
   * Sicil ile DOĞRUDAN ekleme.
   *
   * Kurum dışı kişi anlık görüntü dizininde bulunmaz (bkz. directoryClient.js:
   * "Dizin uygulama anlık görüntüsüne KONULMAZ"). Rehber aramasına düşen yol
   * kişiyi bulamayıp sessizce çıkıyor, kişi ne atanıyor ne de talep açılıyordu;
   * kullanıcı hiçbir geri bildirim almıyordu.
   */
  const addAssigneeSicil = (sicil, knownPeople = displayPeople) => {
    const assigneeIds = [...new Set([...(task.assigneeIds || []).map(String), String(sicil)])];
    save(taskAssigneeMutationPatch(task, knownPeople, assigneeIds));
  };

  /** Kurumsal dizinden doğrudan ekleme: kişinin görüntü kimliği de taşınır. */
  const addDirectoryAssignee = (person) => {
    const record = directoryPersonRecord(person);
    if (!record) return;
    setDirectoryPeople((current) => [...current.filter((entry) => entry.id !== record.id), record]);
    addAssigneeSicil(record.id, withDirectoryPeople(displayPeople, [record]));
  };

  /** Anlık görüntüdeki kişi seçicisinden ekleme: kimlik yine Sicil'dir. */
  const addAssignee = (personId) => {
    const person = people.find((item) => String(item.id) === String(personId));
    if (!person) return;
    addAssigneeSicil(person.id);
  };

  // Atama kapsamındaki görevde en az bir sorumlu kalmalıdır.
  const lastAssigneeLocked = Boolean(assignmentScopeOnly && (task.assigneeIds || []).length <= 1);
  const removeAssignee = (record) => {
    if (record.id == null || lastAssigneeLocked) return;
    const assigneeIds = (task.assigneeIds || []).filter((id) => String(id) !== String(record.id));
    save(taskAssigneeMutationPatch(task, displayPeople, assigneeIds));
  };

  // Kurum dışı personel seçimi bu kayıt işlemine aittir; kalıcı bir tercih oluşturmaz.
  const assignmentRequests = useAssignmentRequestDraft({ assignmentScopeOnly, canManageAssignees });

  return {
    people,
    allWbs,
    selectedProject,
    projectTags,
    projectOptions,
    wbsOptions,
    wbsAdvisoryRoot,
    selectedAssignees,
    hiddenAssigneeCount,
    candidatePeople,
    personOptions,
    lastAssigneeLocked,
    assignmentRequests,
    changeProject,
    addAssignee,
    addDirectoryAssignee,
    removeAssignee
  };
}
