'use client';
import { watchLayoutFallback } from '../../lib/zoom.js';
import { useDataModeTransition } from './DataModeContext.jsx';
import { ScheduleRequestsView } from '../../features/schedule-change/ScheduleRequestsView.jsx';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AssistantMark } from '../AssistantMark.jsx';
import { Icons } from '../icons';
import { HeptagonContour } from '../ui';
import { ColumnOrderProvider } from '../ColumnOrder.jsx';
import { PeopleDirectoryProvider } from '../PeopleDirectoryContext.jsx';
import { SearchableSelect } from '../SearchableSelect';
import { DashboardView } from '../../features/dashboard/DashboardView';
import { TasksView } from '../../features/tasks/TasksView';
import { SystemAdministrationView } from '../../features/system-admin/SystemAdministrationView';
import { ProjectWorkspaceView } from '../../features/project/ProjectWorkspaceView';
import { CalendarView } from '../../features/calendar/CalendarView';
import { WorkspaceGanttView } from '../../features/gantt/WorkspaceGanttView';
import { KanbanView } from '../../features/kanban/KanbanView';
import { ReportsView } from '../../features/reports/ReportsView';
import { ExecutiveReportPage } from '../../features/reports/ExecutiveReportPage.jsx';
import { DecisionView } from '../../features/decision/DecisionView.jsx';
import { TeamView } from '../../features/team/TeamView';
import { GuidePanel, HelpView } from '../../features/help/HelpView';
import { PageHelp } from '../../features/help/GuideParts.jsx';
import dynamicDeneme from 'next/dynamic';
const OgrenmeMerkeziDeneme = dynamicDeneme(() => import('../../features/help/deneme/OgrenmeMerkeziDeneme.jsx'), { ssr: false });
const OgrenmeDeneme = dynamicDeneme(() => import('../../features/help/deneme/OgrenmeDeneme.jsx'), { ssr: false });
import { resolveGuideLayout } from '../../features/help/guideLayouts.js';
import { guideTopics, topicOfView } from '../../features/help/guideTopics.js';
import { SettingsView } from '../../features/settings/SettingsView';
import { NewTaskButton } from '../../features/task-detail/NewTaskButton.jsx';
import { TaskDetailOverlay } from '../../features/task-detail/TaskDetailOverlay';
import { createTaskSequence } from '../../features/task-detail/taskSequence.js';
import { SPLIT_WINDOW_QUERY, taskWindowLayout } from '../../features/task-detail/taskWindowLayout.js';
import { useNewTask } from '../../features/task-detail/useNewTask.jsx';
import { ScheduleRequestCenter } from '../../features/schedule-change/ScheduleRequestCenter.jsx';
import {
  useAllPeople,
  useAllProjects,
  useAllTasks,
  useCurrentUser,
  usePeople,
  useTaskActions,
  useTasks,
  useUnloadedTasks, useTaskCreationDraft,
  useWbs,
  useWorkspace
} from '../../state/hooks';
import { createEmptyOrgFilter } from '../../domain/organization/organizationHierarchy.js';
import { projectTypeMeta, visibleProjects, isArchivedProject } from '../../domain/projectTypes';
import { useAppState } from '../../state/AppStateProvider';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useTweaks } from '../../hooks/useTweaks';
import { useApplyTweaks } from '../../hooks/useApplyTweaks';
import { usePresenceHeartbeat } from '../../hooks/usePresenceHeartbeat.js';
import { TWEAK_DEFAULTS } from '../../lib/tweaks-defaults';
import { TaskOrganizationFilterProvider } from '../../features/tasks/TaskOrganizationFilterContext.jsx';
import { AppLogo } from './AppLogo';
import { CompanyLogo, useCompanyLogo } from './CompanyLogo.jsx';
import { useArrival } from './useArrival.js';
import { PopoversSuspended, hasBlockingModal } from '../../hooks/useModalFocusTrap.js';
import { CommandPalette } from './CommandPalette';
import { ASSISTANT_PAGE_ONLY_QUERY, resolveAssistantPlace } from './assistantPlace.js';
import {
  ASSISTANT_PAGE_META,
  DECISION_VIEW,
  EXECUTIVE_REPORT_VIEW,
  GLOBAL_NAV_IDS,
  PAGE_META,
  PLAN_NAV_ID,
  accountNavigationItems,
  canOpenView,
  consumeReminderNavigation,
  contentClassName,
  initialLandingView,
  isPlanView,
  navigationAccess,
  navigationGroups,
  navigationItems,
  reminderNavigation
} from './navigation';
import { PlanViewTabs } from './PlanViewTabs';
import { OldTasksNotice } from './OldTasksNotice';
import { ProjectExportMenu } from './ProjectExportMenu';
import { ScreenExitButton } from './ScreenExitButton.jsx';
import { SidebarUserPanel } from './SidebarUserPanel';
import { readSidebarPreference, writeSidebarPreference } from './sidebarPreference.js';
import { WelcomeFlow } from './WelcomeFlow';
import { completeWelcome, readWelcomeState } from './welcomeState.js';
import { useScreenView } from './useScreenView.js';
import { DailyBrief } from '../../features/daily-brief/DailyBrief.jsx';
import { markDailyBriefShown } from '../../features/daily-brief/dailyBrief.js';
import { useDailyBrief } from '../../features/daily-brief/useDailyBrief.js';
import { businessDate } from '../../domain/calendar/businessDate.js';
import { sameActualId } from '../../domain/identity/actualId.js';
import { useSignOut } from './useSignOut.js';
import { resolveActualTaskId } from '../../data/api/activeActualIdAliases.js';
import { assistantEnabledInDocument, studioEnabledInDocument } from '../../lib/runtimeFeatures.js';

function projectDisplayName(project) {
  if (!project) return '';
  return project.code ? `${project.code} · ${project.name}` : project.name;
}

const COMPACT_SIDEBAR_QUERY = '(max-width: 640px)';

const SIDEBAR_LOGO_QUERY = '(max-width: 760px)';

/** Kullanıcı başka sayfadayken Yönetici Raporu öğesinde görünen üretim durumu. */
const STUDIO_RUN = Object.freeze({
  running: { label: 'Rapor oluşturuluyor', className: 'is-running', Icon: Icons.Refresh },
  ready: { label: 'Rapor taslağı hazır', className: 'is-ready', Icon: Icons.Check },
  failed: { label: 'Rapor oluşturulamadı', className: 'is-failed', Icon: Icons.Alert }
});

/* Düğmenin yeri paketi inerken de ayrılır; arama alanı sonradan daralmaz. */
const AssistantShell = dynamic(() => import('./AssistantShell.jsx'), {
  ssr: false,
  loading: ({ error, retry }) => error ? <button type="button" className="assistant-launcher" onClick={retry}>Bilgin’i yeniden yükle</button> : (
    <span className="assistant-launcher" aria-hidden="true">
      <AssistantMark /><span className="assistant-launcher-label">Bilgin</span>
    </span>
  )
});

export default function AppShell() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
  useApplyTweaks(t);
  const tasks = useTasks();
  const oldTasks = useUnloadedTasks();
  const creationDraft = useTaskCreationDraft();
  const allTasks = useAllTasks();
  const people = usePeople();
  // Avatar fotoğrafı çözümü çalışma alanı kapsamına değil, tüm kişi dizinine
  // bakar: başka projede görünen bir sorumlunun fotoğrafı da bulunabilmelidir.
  const directoryPeople = useAllPeople();
  const wbs = useWbs();
  const projects = useAllProjects();
  const workspace = useWorkspace();
  const {
    mode: workspaceMode,
    selectedProjectId,
    selectedProject,
    selectWorkspace
  } = workspace;
  const currentUser = useCurrentUser();
  const { isExecutive, isSystemAdmin, session, workspaceRestored, selectedTask, defaultTaskFinishOffset, setDefaultTaskFinishOffset,
    actions: { flushPendingChanges } } = useAppState();
  const reminderMode = useDataModeTransition(flushPendingChanges);
  // Nabız YALNIZCA Gerçek Sistem kipinde ve uygulama açıkken gönderilir; olağan
  // API istekleri varlık yazmaz (bkz. hooks/usePresenceHeartbeat.js).
  usePresenceHeartbeat(String(session?.dataMode || '').toLowerCase() === 'actual');
  const { openTask, closeTask, confirmTaskLeave } = useTaskActions();
  const signOutState = useSignOut();
  const [sidebarKeyboardOpen, setSidebarKeyboardOpen] = useState(false);
  // Hesap menüsü kenar çubuğunun dışında çizilir; açıkken odak çıksa da çubuk daralmaz.
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  // Bilgin açıkken çalışılan sayfa yerinde kalır: tam sayfada gizlenir, dokta yanında durur.
  const [assistantEnabled] = useState(assistantEnabledInDocument);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [notificationDetail, setNotificationDetail] = useState(false);
  const [assistantRequest, setAssistantRequest] = useState({ id: 0, draft: '' });
  const [assistantHost, setAssistantHost] = useState(null);
  // Başka bir kullanıcı oturumu devralırsa Bilgin kapalı başlar; önceki kullanıcının sorusu taşınmaz.
  const assistantUser = JSON.stringify([session?.dataMode, session?.sessionId, session?.sicil, currentUser?.id, currentUser?.employeeNo]);
  const [assistantLoaded, setAssistantLoaded] = useState(false);
  const openIntent = useRef(0);
  useLayoutEffect(() => () => { openIntent.current += 1; }, [assistantUser, signOutState.signingOut]);
  const [assistantOwner, setAssistantOwner] = useState(assistantUser);
  if (assistantOwner !== assistantUser) {
    setAssistantOwner(assistantUser);
    setAssistantOpen(false);
    setAssistantRequest({ id: 0, draft: '' });
  }
  const dockable = !useMediaQuery(ASSISTANT_PAGE_ONLY_QUERY);
  const docks = dockable && resolveAssistantPlace(t.assistantPlace) === 'yan';
  const assistantDocked = assistantOpen && docks;
  const assistantPage = assistantOpen && !docks;
  // Komut paletinin öğe listesi bu geri çağrının kimliğine bakar; her çizimde yenisi üretilmez.
  const openAssistant = useCallback(async (draft = '', signal) => {
    if (!assistantLoaded || signOutState.signingOut || (draft && assistantRequest.draft)) return false;
    const intent = ++openIntent.current;
    try {
      const result = await closeTask({ keepOnFailure: true, isCurrent: () => !signal?.aborted && intent === openIntent.current });
      if (result?.ok === false || signal?.aborted || intent !== openIntent.current) return false;
    } catch { return false; }
    // Palet ve onun odak tuzağı Bilgin ile aynı çizimde yerini bırakır.
    if (signal) setCmdOpen(false);
    setAssistantOpen(true);
    setAssistantRequest((current) => ({ id: current.id + 1, draft: current.draft || draft, fromPalette: Boolean(signal) }));
    setSidebarKeyboardOpen(false);
    return true;
  }, [assistantLoaded, assistantRequest.draft, signOutState.signingOut, closeTask]);
  const resumeWorkspace = assistantDocked && assistantRequest.fromPalette && !cmdOpen
    ? () => setAssistantRequest(current => ({ ...current, fromPalette: false })) : undefined;
  const changeAssistantOpen = useCallback((open) => { if (open) openAssistant(); else { openIntent.current += 1; setAssistantOpen(false); } }, [openAssistant]);
  const changeColumnOrders = useCallback((value) => setTweak('columnOrders', value), [setTweak]);
  const changeAssistantPage = useCallback((page) => setTweak('assistantPlace', page ? 'sayfa' : 'yan'), [setTweak]);
  const takeAssistantDraft = useCallback(() => setAssistantRequest((current) => ({ ...current, draft: '' })), []);
  const [sidebarPreference, setSidebarPreference] = useState(readSidebarPreference);
  const compactMenuRef = useRef(null);
  const workspacePickerRef = useRef(null);
  // Portalda açılan proje seçicisi kenar çubuğunundur; React ağacında onun altında duran Bilgin ve hesap menüsü değildir.
  const sidebarOwns = ({ currentTarget, target }) => currentTarget.contains(target) || Boolean(workspacePickerRef.current?.contains(target));
  const compactMenuLabel = sidebarKeyboardOpen ? 'Kenar çubuğunu daralt' : 'Kenar çubuğunu genişlet';
  const narrowSidebar = useMediaQuery(COMPACT_SIDEBAR_QUERY);
  const logoInSidebar = useMediaQuery(SIDEBAR_LOGO_QUERY);
  const companyLogo = useCompanyLogo();
  const sidebarPinned = narrowSidebar || sidebarPreference.pinned;
  const sidebarCollapsed = narrowSidebar ? !sidebarKeyboardOpen : sidebarPreference.collapsed;

  // Açılış sayfası SAKLANAN tercihten gelir. `TWEAK_DEFAULTS` okunduğunda
  // kullanıcının Ayarlar seçimi her yenilemede yok sayılıyor ve uygulama her
  // zaman Özet ile açılıyordu (bkz. navigation.js · initialLandingView).
  const [reminderUnavailable, setReminderUnavailable] = useState(false);
  const [demoReminderLink, setDemoReminderLink] = useState(false);
  const studioEnabled = studioEnabledInDocument();
  const access = useMemo(() => navigationAccess({ isExecutive, isSystemAdmin }, studioEnabled), [isExecutive, isSystemAdmin, studioEnabled]);
  const [view, setView] = useState(() => initialLandingView(t, access));
  // Plan öğesi kullanıcıyı bu oturumda en son baktığı plan görünümüne götürür.
  const [planView, setPlanView] = useState(() => (isPlanView(view) ? view : 'veri'));
  // Gezinme niyeti: bir sayfanın hangi süzgeçle açılacağını taşır.
  const [viewIntent, setViewIntent] = useState(null);
  useEffect(() => {
    if (view === DECISION_VIEW && viewIntent) setViewIntent(null);
  }, [view, viewIntent]);
  // Açık listedeki görev sırası; görev penceresinin önceki / sonraki düğmeleri okur.
  const [taskSequence] = useState(createTaskSequence);
  const wideScreen = useMediaQuery(SPLIT_WINDOW_QUERY);
  // Bilgin'in dokuyla bölünmüş pencere aynı yeri ister: dok açıkken görev yan sayfada açılır.
  const windowPlace = { plan: isPlanView(view) && !assistantPage, wide: wideScreen && !assistantDocked };
  const taskDocked = Boolean(selectedTask) && taskWindowLayout(t.taskWindow, { ...windowPlace, creating: Boolean(creationDraft) }) === 'bolunmus';
  const pageHeading = useRef(null);
  /** Basılan düğme yeni sayfayla birlikte kalktıysa odak açılan sayfanın başlığına geçer. */
  const keepFocus = useCallback(() => requestAnimationFrame(() => {
    if (document.activeElement === document.body || document.activeElement?.closest('[hidden]')) pageHeading.current?.focus({ preventScroll: true });
  }), []);
  const navigate = useCallback((nextView, intent = null) => {
    // Bölünmüş pencere yalnızca Plan'da durur; başka sayfaya geçerken kapanır.
    if (taskDocked && !isPlanView(nextView)) {
      if (!confirmTaskLeave()) return;
      void closeTask();
    }
    openIntent.current += 1;
    if (!docks) setAssistantOpen(false);
    setViewIntent(intent);
    setView(nextView);
    if (isPlanView(nextView)) setPlanView(nextView);
    if (narrowSidebar) setSidebarKeyboardOpen(false);
    if (intent) keepFocus();
  }, [docks, closeTask, confirmTaskLeave, keepFocus, narrowSidebar, taskDocked]);
  // Listenin sorumlu süzgeci; yalnız kullanıcının işleri listeleniyorsa öngörü de onları sorar.
  const listedAssignees = useRef([]);
  const keepListedAssignees = useCallback((ids) => { listedAssignees.current = ids; }, []);
  const openPlanOutlook = () => {
    const [id, ...others] = view === 'veri' ? listedAssignees.current : [];
    const mine = id != null && !others.length && sameActualId(id, currentUser?.id);
    navigate(DECISION_VIEW, { question: 'outlook', focus: mine ? 'mine' : 'all' });
  };
  /** Raporun kapsamından Karar Destek'e geçiş; tek projenin raporu o projenin çalışma alanını açar. */
  const openReportOutlook = useCallback(({ projectId, focus }) => {
    const selected = projects.find((project) => sameActualId(project.id, projectId));
    if (projectId != null && !selected) return;
    selectWorkspace(selected?.id ?? null);
    navigate(DECISION_VIEW, { question: 'outlook', focus, organization: createEmptyOrgFilter() });
  }, [navigate, projects, selectWorkspace]);
  const commandOpener = useRef(null);
  const openCommands = useCallback(() => {
    const active = document.activeElement;
    const source = active?.closest?.('[data-hover-trigger]')?.getAttribute('data-hover-trigger');
    if (!active?.closest('.cmd-panel')) commandOpener.current = (source && document.getElementById(source))
      || (active === document.body ? document.querySelector('.cmd-trigger') : active);
    setCmdOpen(true);
  }, []);
  const showArchivedProjects = Boolean(t.showArchivedProjects);
  const newTask = useNewTask();
  // Karşılama bir kez açılır; Ayarlar ve Kullanım Rehberi'nden yeniden açılabilir.
  const [welcome, setWelcome] = useState(() => {
    const state = readWelcomeState();
    // Bağlantı bu açılışın sahibidir. Karşılama olağan ziyarete kalır.
    return session?.dataMode === 'actual' && reminderNavigation(window.location.search)
      ? { ...state, open: false } : state;
  });
  const calendarMonth = useRef(null);
  const welcomeOpener = useRef(null);
  const closeWelcome = useCallback(() => {
    completeWelcome();
    // Karşılamadan geçen kişiye aynı gün ikinci bir açılış sayfası gösterilmez.
    markDailyBriefShown(businessDate(), undefined, session?.dataMode);
    setWelcome((current) => ({ ...current, open: false }));
  }, [session?.dataMode]);
  const openWelcome = useCallback((event) => {
    welcomeOpener.current = event?.currentTarget?.id;
    setWelcome({ open: true, returning: false });
  }, []);
  useEffect(() => {
    if (welcome.open || !welcomeOpener.current) return;
    if (!selectedTask && !newTask.projectDialogOpen) {
      const opener = document.getElementById(welcomeOpener.current);
      const question = opener?.closest('details');
      if (question) question.open = true;
      opener?.focus();
    }
    welcomeOpener.current = null;
  }, [welcome.open, selectedTask, newTask.projectDialogOpen]);
  // Hatırlatma bağlantısıyla gelen kişi doğrudan görevine gider; özet araya girmez.
  const { brief, close: closeBrief } = useDailyBrief({
    enabled: t.dailyBrief && !welcome.open && !reminderNavigation(window.location.search)
  });
  const wasOpen = useRef(assistantOpen);
  useEffect(() => {
    if (wasOpen.current && !assistantOpen) keepFocus();
    wasOpen.current = assistantOpen;
  }, [assistantOpen, keepFocus]);
  const stageOpen = welcome.open || Boolean(brief);
  const arrival = useArrival(stageOpen, view);
  const screen = useScreenView({ preference: t.fullscreenView, openAtStart: t.fullscreenOnOpen, ready: !stageOpen && !signOutState.signingOut, headingRef: pageHeading });
  // Karşılama ve günün özeti bütün kabuğu kaldırır; dönüşte Bilgin kendiliğinden açılmaz.
  useEffect(() => { if (stageOpen || signOutState.signingOut) { openIntent.current += 1; setAssistantOpen(false); setCmdOpen(false); } }, [stageOpen, signOutState.signingOut]);

  const openingReminder = useRef(false);
  useEffect(() => {
    const destination = reminderNavigation(window.location.search);
    setDemoReminderLink(session?.dataMode === 'demo' && Boolean(destination));
    if (!destination || session?.dataMode !== 'actual' || !workspaceRestored || stageOpen
      || newTask.projectDialogOpen || reminderUnavailable) return;
    if (!new URLSearchParams(window.location.search).has('gorev')) {
      if (currentUser?.id == null || selectedTask) return;
      if (workspaceMode !== 'portfolio') selectWorkspace(null);
      if (view !== 'veri' || viewIntent?.assigneeId !== currentUser.id) navigate('veri', { assigneeId: currentUser.id });
      else if (workspaceMode === 'portfolio') consumeReminderNavigation(window.location, window.history);
      return;
    }
    if (selectedTask) {
      if (destination.taskId && resolveActualTaskId(selectedTask.id) === destination.taskId) {
        consumeReminderNavigation(window.location, window.history);
      }
      return;
    }
    if (openingReminder.current) return;
    const task = destination.taskId && allTasks.find((item) => resolveActualTaskId(item.id) === destination.taskId);
    navigate('veri');
    if (!task && !destination.taskId) { setReminderUnavailable(true); return; }
    openingReminder.current = true;
    // URL yalnızca seçili görev sonraki çizimde doğrulanınca temizlenir.
    Promise.resolve(openTask(task || destination.taskId)).then((result) => {
      if (!result?.ok && !result?.cancelled) setReminderUnavailable(result?.readFailed ? 'retry' : true);
    }).catch(() => setReminderUnavailable('retry')).finally(() => { openingReminder.current = false; });
  }, [allTasks, currentUser?.id, navigate, newTask.projectDialogOpen, openTask, reminderUnavailable, selectedTask,
    selectWorkspace, session?.dataMode, stageOpen, view, viewIntent, workspaceMode, workspaceRestored]);

  const toggleSidebarPin = () => {
    setSidebarPreference((current) => current.pinned
      ? { pinned: false, collapsed: true }
      : { pinned: true, collapsed: false });
  };

  useEffect(() => {
    writeSidebarPreference(sidebarPreference);
  }, [sidebarPreference]);

  // Yetki isteyen sayfada yetki kaybı (oturum tazelenmesi, rol kaldırılması)
  // kullanıcıyı boş bir ekranda bırakmaz.
  useEffect(() => {
    if (!canOpenView(view, access)) navigate('ozet');
  }, [access, navigate, view]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key?.toLowerCase() === 'k') {
        event.preventDefault();
        if (!stageOpen && !hasBlockingModal()) openCommands();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stageOpen, openCommands]);

  const workspaceProjectOptions = useMemo(() => {
    const listed = visibleProjects(projects, { showArchived: showArchivedProjects });
    if (selectedProject && !listed.some((project) => project.id === selectedProject.id)) listed.unshift(selectedProject);
    return [
      {
        value: '',
        label: 'Portföy · Tüm Projeler',
        description: `${projects.length} proje`,
        icon: <Icons.Layers size={14} />,
        keywords: ['portföy', 'tüm projeler']
      },
      ...listed.map((project) => {
        const type = projectTypeMeta(project.projectTypeCode, project.projectTypeName);
        const ProjectIcon = Icons[type.icon] || Icons.Layers;
        return {
          value: project.id,
          label: projectDisplayName(project),
          group: `${type.code} · ${type.name}`,
          description: isArchivedProject(project) ? 'Tamamlanan / kapatılan' : null,
          icon: <ProjectIcon size={14} />,
          keywords: [project.code, project.name, type.code, type.name]
        };
      })
    ];
  }, [projects, selectedProject, showArchivedProjects]);

  // Sayaç yalnızca listelenen kayıt sayısının bir anlam taşıdığı öğelerde durur.
  const totalsByNavItem = useMemo(() => ({
    [PLAN_NAV_ID]: tasks.length,
    kisi: people.length,
    wbs: projects.length
  }), [tasks.length, projects.length, people.length]);

  const navGroups = navigationGroups(access);
  const paletteItems = navigationItems(access);

  // Süren üretim, indirme ya da gönderilmemiş ek bilgi başka sayfaya geçince
  // kesilmez: Stüdyo, yetkili oturumda sonucu görülene veya işlem bitene kadar
  // arka planda bağlı kalır. Yetki kaybında hemen kaldırılır.
  const [studioRun, setStudioRun] = useState(null);
  const [studioRetained, setStudioRetained] = useState(false);
  const studioView = view === EXECUTIVE_REPORT_VIEW;
  const studioOpen = studioView && !assistantPage;
  const studioMounted = access[EXECUTIVE_REPORT_VIEW] && (studioView || studioRun !== null || studioRetained);
  const [studioAnnouncement, setStudioAnnouncement] = useState('');
  const previousStudioRun = useRef(studioRun);
  useEffect(() => {
    const previous = previousStudioRun.current;
    if (stageOpen && !studioOpen && (studioRun === 'ready' || studioRun === 'failed')) return;
    previousStudioRun.current = studioRun;
    if (!studioOpen && !stageOpen && previous !== studioRun && (studioRun === 'ready' || studioRun === 'failed')) {
      setStudioAnnouncement(STUDIO_RUN[studioRun].label);
    } else if (studioOpen || studioRun === 'running' || studioRun === null) {
      setStudioAnnouncement('');
    }
  }, [stageOpen, studioOpen, studioRun]);

  // Rehber: sayfanın yanında ya da kendi sayfasında açılır. Açılamayan sayfanın konusu gösterilmez.
  const canGuide = useCallback((id) => (id === 'bilgin' ? assistantEnabled : canOpenView(id, access)), [assistantEnabled, access]);
  const topics = useMemo(() => guideTopics(canGuide), [canGuide]);
  const [guideTarget, setGuideTarget] = useState(null);
  const [guidePanel, setGuidePanel] = useState(null);
  const [deneme, setDeneme] = useState(null);
  const guideLayout = resolveGuideLayout(t.guideLayout);
  const pageTopic = topicOfView(assistantPage ? 'bilgin' : view);
  const bodyRef = useRef(null);
  const [guideFits, setGuideFits] = useState(false);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (stageOpen || !body || guideLayout !== 'yanda') return undefined;
    // Rehber 348 px yer kaplar. Sayfaya en az dar görünümün genişliği kalır.
    const measure = () => setGuideFits(body.clientWidth >= 348 + 480);
    measure();
    if (typeof ResizeObserver !== 'function') {
      return watchLayoutFallback(body, measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [guideLayout, stageOpen, sidebarCollapsed, sidebarPinned, screen.focused]);
  const besidePage = guideLayout === 'yanda' && dockable && guideFits && view !== 'yardim' && !assistantPage && !taskDocked;
  useEffect(() => {
    if (guideLayout !== 'yanda' || view === 'yardim' || (selectedTask && (!dockable || !guideFits))) {
      if (guidePanel) setGuidePanel(null);
      return;
    }
    if (taskDocked && guidePanel && guidePanel.requested !== false) {
      setGuidePanel({ ...guidePanel, requested: false });
      return;
    }
    if (guidePanel && guidePanel.view !== view) {
      setGuidePanel({ view, topic: pageTopic?.id, part: null, requested: false });
      return;
    }
    if (guidePanel && view !== 'yardim' && (!dockable || !guideFits) && !stageOpen && !taskDocked && !assistantOpen) {
      setGuideTarget(guidePanel.view === view ? guidePanel : { topic: pageTopic?.id, part: null });
      setGuidePanel(null);
      navigate('yardim');
      keepFocus();
    }
  }, [guideLayout, guidePanel, selectedTask, view, pageTopic?.id, dockable, guideFits, stageOpen, taskDocked, assistantOpen, navigate, keepFocus]);
  const openGuide = (topic = null, part = null) => {
    if (!besidePage) {
      setGuideTarget(previous => topic ? { topic, part, revision: (previous?.revision ?? 0) + 1 } : null);
      navigate('yardim');
      keepFocus();
      return;
    }
    setAssistantOpen(false);
    setGuidePanel(previous => ({ view, topic: topic ?? pageTopic?.id, part, revision: (previous?.revision ?? 0) + 1 }));
  };
  const openPage = (next) => (next === 'yardim' ? openGuide() : navigate(next));
  const guideShown = guidePanel && besidePage && !assistantOpen
    ? topics.find(({ id }) => id === (guidePanel.view === view ? guidePanel.topic : pageTopic?.id)) ?? topics[0] : null;
  const guideActions = {
    can: ({ view: page, action }) => (page ? canOpenView(page, access) : action === 'welcome' || newTask.available),
    go: ({ view: page, action }, event) => {
      if (action === 'welcome') openWelcome(event);
      else if (!page) newTask.open();
      else {
        navigate(page);
        keepFocus();
      }
    }
  };

  const projectList = { listView: t.projectView, onListViewChange: (view) => setTweak('projectView', view) };

  const renderView = () => {
    // Geçici tasarım denemesi; seçimden sonra kaldırılır.
    if (view === 'yardim' && new URLSearchParams(window.location.search).get('rehber')) return <OgrenmeMerkeziDeneme secenek={new URLSearchParams(window.location.search).get('rehber')} basla={() => { navigate('veri'); setDeneme({ secenek: new URLSearchParams('yardim=1') }); }} />;
    switch (view) {
      case 'talepler': return <ScheduleRequestsView target={viewIntent?.request} key={currentUser?.employeeNo ?? currentUser?.id} view={t.requestsView} onViewChange={(view) => setTweak('requestsView', view)} grouping={t.requestGrouping} onGroupingChange={(value) => setTweak('requestGrouping', value)} />;
      case 'ozet': return (
        <DashboardView
          focusPreference={t.homeFocus}
          onFocusChange={(focus) => setTweak('homeFocus', focus)}
          onNavigate={navigate}
          layout={t.homeLayout}
          onLayoutChange={(layout) => setTweak('homeLayout', layout)}
          widgetStyle={t.widgetStyle}
          onWidgetStyleChange={(style) => setTweak('widgetStyle', style)}
          dataMode={session?.dataMode}
        />
      );
      case 'veri': return (
        <TasksView
          openOnly={viewIntent?.openOnly}
          hiddenColumns={t.hiddenTaskColumns}
          bulkPlacement={t.bulkActions}
          onHiddenColumnsChange={(value) => setTweak('hiddenTaskColumns', value)}
          newTask={newTask}
          compact={taskDocked || assistantDocked}
          sequence={taskSequence}
          onAssigneesChange={keepListedAssignees}
        />
      );
      case 'wbs': return <ProjectWorkspaceView key="wbs" {...projectList} onNavigate={navigate} />;
      case 'yapi': return <ProjectWorkspaceView key="yapi" tree view={t.planView} onViewChange={(view) => setTweak('planView', view)} nodeId={viewIntent?.nodeId} {...projectList} onNavigate={navigate} />;
      case 'takvim': return <CalendarView suspended={assistantPage} monthRef={calendarMonth} t={t} setTweak={setTweak} />;
      case 'gantt': return (
        <WorkspaceGanttView
          compact={taskDocked || assistantDocked}
          view={t.planView}
          onViewChange={(view) => setTweak('planView', view)}
          tablePreference={t.ganttColumns}
          onTablePreference={(value) => setTweak('ganttColumns', value)}
        />
      );
      case 'kanban': return <KanbanView view={t.kanbanView} onViewChange={(view) => setTweak('kanbanView', view)} flow={t.kanbanFlow} onFlowChange={(value) => setTweak('kanbanFlow', value)} />;
      case 'rapor': return (
        <ReportsView
          activityView={t.activityView}
          layout={t.reportLayout}
          onLayoutChange={(layout) => setTweak('reportLayout', layout)}
          widgetStyle={t.widgetStyle}
          onWidgetStyleChange={(style) => setTweak('widgetStyle', style)}
          onNavigate={navigate}
        />
      );
      case DECISION_VIEW: return (
        <DecisionView
          key={currentUser?.employeeNo ?? currentUser?.id}
          intent={viewIntent}
          view={t.decisionView}
          layout={t.decisionLayout}
          onLayoutChange={(layout) => setTweak('decisionLayout', layout)}
          lanes={t.decisionLanes}
          onLanesChange={(lanes) => setTweak('decisionLanes', lanes)}
          widgetStyle={t.widgetStyle}
          onWidgetStyleChange={(style) => setTweak('widgetStyle', style)}
          onAsk={assistantEnabled && session?.dataMode === 'actual' ? openAssistant : null}
        />
      );
      case 'kisi': return <TeamView view={t.teamView} onViewChange={(view) => setTweak('teamView', view)} onBalance={(organization) => navigate(DECISION_VIEW, { question: 'balance', focus: 'team', organization })} />;
      case 'yardim': return <HelpView topics={topics} layout={guideLayout === 'sorular' ? 'sorular' : 'konular'} target={guideTarget} onTarget={setGuideTarget} actions={guideActions} />;
      case 'ayarlar': return (
        <SettingsView
          initialSection={welcomeOpener.current === 'ayar-karsilama' ? 'baslangic' : undefined}
          t={t}
          setTweak={setTweak}
          access={access}
          defaultTaskFinishOffset={defaultTaskFinishOffset}
          onDefaultTaskFinishOffsetChange={setDefaultTaskFinishOffset}
          onOpenWelcome={openWelcome}
        />
      );
      // Sistem yönetimi: gezinme öğesi gizlense bile doğrudan geçiş
      // denendiğinde de yalnızca yönetici görebilir. Sunucu ayrıca denetler.
      case 'sistem': return isSystemAdmin ? <SystemAdministrationView /> : null;
      default: return null;
    }
  };

  const meta = assistantPage ? ASSISTANT_PAGE_META : PAGE_META[view] || PAGE_META.ozet;
  const workspaceKey = `${workspaceMode}:${selectedProjectId || 'all'}`;
  // Genel (proje kapsamı olmayan) sayfalarda proje künyesi ve dışa aktarma
  // GÖSTERİLMEZ: Sistem Yönetimi bütün sisteme aittir, seçili projeye değil.
  const globalPage = GLOBAL_NAV_IDS.has(view);
  const projectPage = !globalPage && !assistantPage;
  const projectContextVisible = selectedProject && projectPage;

  const topbarRef = useRef(null);
  useEffect(() => {
    const topbar = topbarRef.current;
    if (!topbar) return undefined;
    const style = document.documentElement.style;
    const olc = () => style.setProperty('--topbar-actual-h', `${topbar.offsetHeight}px`);
    olc();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(olc) : null;
    observer?.observe(topbar);
    return () => {
      observer?.disconnect();
      style.removeProperty('--topbar-actual-h');
    };
  }, [stageOpen]);

  // Karşılama ya da günün özeti açıkken ana uygulama hiç çizilmez: üst çubuk,
  // kenar çubuğu ya da başka bir sayfa parçası arkadan görünmez.
  const exitFocus = screen.focused ? screen.exit : null;
  const stage = welcome.open ? (
      <WelcomeFlow
        exitFocus={exitFocus}
        t={t}
        setTweak={setTweak}
        currentUser={currentUser}
        demoData={session?.dataMode === 'demo'}
        returning={welcome.returning}
        onClose={closeWelcome}
        newTask={newTask}
      />
    ) : brief ? (
      <DailyBrief
        exitFocus={exitFocus}
        brief={brief}
        currentUser={currentUser}
        onClose={closeBrief}
        onOpenTask={openTask}
        onOpenRequests={() => navigate('talepler')}
        onOpenPerson={(assigneeId) => { selectWorkspace(null); navigate('veri', { assigneeId }); }}
        onTurnOff={() => setTweak('dailyBrief', false)}
      />
    ) : null;

  const demoNotice = demoReminderLink && (
    <div className="card" role="status">
      Hatırlatma bağlantısını açmak için Gerçek Sistem kipine geçin.
      {' '}<button type="button" className="btn sm" disabled={reminderMode.switching} onClick={() => reminderMode.switchMode('actual')}>
        {reminderMode.switching ? 'Geçiliyor…' : 'Gerçek Sistem kipine geç'}
      </button>
      {reminderMode.switchError && <span role="alert">{reminderMode.switchError}</span>}
    </div>
  );

  return (
    <TaskOrganizationFilterProvider assigneeId={view === 'veri' ? viewIntent?.assigneeId : undefined}>
    {stage}
    {(!stage || studioMounted || assistantLoaded) && (
    <div className={`app sidebar-is-${sidebarPinned ? 'pinned' : 'unpinned'} sidebar-is-${sidebarCollapsed ? 'collapsed' : 'expanded'}${narrowSidebar ? ' sidebar-is-mobile' : ''}${screen.focused ? ' is-focus-view' : ''}${arrival}`} data-view={view} data-assistant={assistantPage ? 'sayfa' : assistantDocked ? 'yan' : undefined} hidden={Boolean(stage)}>
      {/* Kişi dizini bağlamı DOM düğümü üretmez: ızgara çocukları değişmez. */}
      <PeopleDirectoryProvider people={directoryPeople}>
      <ColumnOrderProvider stored={t.columnOrders} method={t.columnOrdering} onChange={changeColumnOrders}>
      {(!stage || assistantLoaded) && (
      <aside
        className="sidebar"
        hidden={Boolean(stage) || screen.focused || (narrowSidebar && assistantPage)}
        data-keyboard-open={sidebarKeyboardOpen || (accountMenuOpen && !narrowSidebar)}
        onFocusCapture={(event) => {
          if (!narrowSidebar && sidebarOwns(event) && event.target.matches(':focus-visible')) setSidebarKeyboardOpen(true);
        }}
        onKeyDownCapture={(event) => { if (!narrowSidebar && sidebarOwns(event)) setSidebarKeyboardOpen(true); }}
        onKeyDown={(event) => {
          if (!sidebarOwns(event) || accountMenuOpen || !narrowSidebar || !sidebarKeyboardOpen || event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          compactMenuRef.current?.focus();
          setSidebarKeyboardOpen(false);
        }}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          if (next?.closest?.('[aria-label="Hesap menüsü"]') || event.currentTarget.contains(next) || workspacePickerRef.current?.contains(next)) return;
          setSidebarKeyboardOpen(false);
        }}
      >
        {/* Özgün yedigen amblem sol alt köşede durağan durur; içerik onun üstünde çizilir. */}
        <div className="sidebar-emblem-clip"><HeptagonContour variant="sidebar" className="sidebar-emblem" /></div>
        {narrowSidebar && (
          <button
            type="button"
            ref={compactMenuRef}
            className={`sidebar-pin-button sidebar-compact-menu${sidebarKeyboardOpen ? ' active' : ''}`}
            onClick={() => setSidebarKeyboardOpen((open) => !open)}
            aria-expanded={sidebarKeyboardOpen}
            title={compactMenuLabel}
            aria-label={compactMenuLabel}
          >
            <Icons.Menu size={15} />
          </button>
        )}
        <div className="sidebar-header">
          <AppLogo size={34} />
          <div className="brand-copy col" style={{ gap: 0 }}>
            <div className="brand-name"><span>MERGEN</span><span className="brand-accent">Rota</span></div>
            <div className="brand-sub">Net Hedef, Tek Rota</div>
          </div>
        </div>
        {/* Dar ekranda kurum logosu üst çubuktan açılan gezinme menüsüne taşınır. */}
        {logoInSidebar && <CompanyLogo className="sidebar-company-logo" {...companyLogo} />}
        <PopoversSuspended.Provider value={Boolean(stage || screen.focused || cmdOpen || (narrowSidebar && assistantPage))}>
          <div className="sidebar-workspace-context col">
            <SearchableSelect
              value={selectedProjectId || ''}
              options={workspaceProjectOptions}
              onChange={(projectId) => selectWorkspace(projectId || null)}
              placeholder="Portföy veya proje seçin"
              searchPlaceholder="Proje kodu, adı veya türüyle ara"
              ariaLabel="Portföy veya proje çalışma alanı seç"
              popoverRef={workspacePickerRef}
              maxVisible={70}
              compact
              allowClear
              clearLabel="Portföye dön (tüm projeler)"
              style={{ width: '100%', fontSize: 12.5 }}
            />
            {/* Proje çalışma alanından portföye tek tıkla dönüş. */}
            {workspaceMode === 'project' && (
              <button type="button" className="btn ghost sm workspace-back-btn" onClick={() => selectWorkspace(null)}>
                <Icons.ArrowLeft size={12} /> Portföye dön
              </button>
            )}
            <div className="muted sidebar-workspace-meta">
              {workspaceMode === 'project' ? `${tasks.length} görev · ${wbs.length} dağılım düğümü` : `${projects.length} proje · ${tasks.length} görev`}
            </div>
          </div>
        </PopoversSuspended.Provider>
        {/* Arama yerel ve anlıktır; Bilgin'e soru sormak ayrı düğmedir. */}
        <div className="sidebar-ask">
          <button type="button" className="cmd-trigger" aria-label="Ara veya komut çalıştır (Ctrl K)" title="Ara veya komut çalıştır (Ctrl K)" onClick={() => { if (!hasBlockingModal()) openCommands(); }}>
            <Icons.Search size={14} />
            <span className="cmd-trigger-label">{assistantEnabled ? 'Ara' : 'Ara veya komut çalıştır'}</span>
            <span className="kbd" aria-hidden="true">Ctrl K</span>
          </button>
          <PopoversSuspended.Provider value={cmdOpen || notificationDetail || Boolean(stage) || newTask.projectDialogOpen || Boolean(selectedTask && !taskDocked)}>
            {assistantEnabled && (
              <AssistantShell
                key={`bilgin:${assistantUser}`}
                onLoaded={setAssistantLoaded}
                host={assistantHost}
                open={assistantOpen && !stage}
                page={assistantPage}
                dockable={dockable}
                focusRequest={assistantRequest.id}
                requestedDraft={assistantRequest.draft}
                onDraftTaken={takeAssistantDraft}
                onOpenChange={changeAssistantOpen}
                onPageChange={changeAssistantPage}
                onOpenSettings={() => {
                  navigate('ayarlar');
                  keepFocus();
                }}
                answerDetail={t.assistantDetail}
                tweaks={t}
                homeFocus={t.homeFocus}
              />
            )}
          </PopoversSuspended.Provider>
        </div>

        <nav className="nav" aria-label="Ana gezinme">
          {navGroups.map((group) => (
            <div className="nav-group" role="group" aria-label={group.label} key={group.id}>
              {!group.labelHidden && <div className="sidebar-section-title" aria-hidden="true">{group.label}</div>}
              {group.items.map((item) => {
                const Icon = Icons[item.icon];
                const active = !assistantPage && (item.id === PLAN_NAV_ID ? isPlanView(view) : view === item.id);
                const count = totalsByNavItem[item.id];
                const countId = count == null ? undefined : `nav-count-${item.id}`;
                const run = item.id === EXECUTIVE_REPORT_VIEW && !studioOpen ? STUDIO_RUN[studioRun] : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.label}
                    aria-describedby={run ? 'nav-studio-run' : countId}
                    aria-current={active ? 'page' : undefined}
                    className={`nav-item${active ? ' active' : ''}`}
                    onClick={() => navigate(item.id === PLAN_NAV_ID ? planView : item.id)}
                  >
                    <Icon className="nav-icon" size={18} />
                    <span className="nav-label">{item.label}</span>
                    {countId && <span className="nav-count" id={countId}><span className="sr-only">Toplam </span>{count}</span>}
                    {run && <span className={`nav-run ${run.className}`} id="nav-studio-run" title={run.label}><run.Icon size={13} aria-hidden="true" /><span className="sr-only">{run.label}</span></span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Kullanıcı, görünüm ve oturum kontrolleri tek alt araç alanında yaşar. */}
        <div className="sidebar-footer">
          <PopoversSuspended.Provider value={Boolean(stage || screen.focused || cmdOpen || (narrowSidebar && assistantPage))}>
            <SidebarUserPanel
              key={assistantUser}
              theme={t.theme}
              onToggleTheme={() => setTweak('theme', t.theme === 'light' ? 'dark' : 'light')}
              pages={accountNavigationItems(access)}
              activePage={assistantPage ? null : view}
              onNavigate={(nextView) => {
                openPage(nextView);
                if (assistantPage) keepFocus();
              }}
              onMenuChange={setAccountMenuOpen}
              sidebarPinned={sidebarPreference.pinned}
              showSidebarPin={!narrowSidebar}
              onToggleSidebarPin={toggleSidebarPin}
              signOutState={signOutState}
              screen={screen}
            />
          </PopoversSuspended.Provider>
        </div>
      </aside>
      )}

      <div className="main" onPointerDownCapture={() => { if (narrowSidebar && sidebarKeyboardOpen) setSidebarKeyboardOpen(false); }}>
        {!stage && <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{studioAnnouncement}</div>}
        {!stage && <div className="sr-only" role="status">{screen.announcement}</div>}
        {!stage && (
        <header className="topbar" ref={topbarRef}>
          <div className="topbar-emblem-clip"><HeptagonContour variant="masthead" /></div>
          {screen.focused && <AppLogo size={20} />}
          <div className="topbar-copy">
            <div className="topbar-title">
              <h1 tabIndex={-1} ref={pageHeading} className="hero-title">{meta.title}</h1>
              {pageTopic && !new URLSearchParams(window.location.search).get('yardim') && canGuide(pageTopic.view) && <PopoversSuspended.Provider value={cmdOpen}><PageHelp key={pageTopic.id} topic={pageTopic} onOpen={openGuide} /></PopoversSuspended.Provider>}
            </div>
            {projectContextVisible ? (
              <div className="topbar-line">
                <div key={`${view}:${selectedProject.id}`}>
                  <div className="sub topbar-turn" aria-hidden="true">{selectedProject.code || selectedProject.name}</div>
                  <div className="sub topbar-project" title={projectDisplayName(selectedProject)}>
                    <span className="sr-only">Seçili proje: </span>
                    {selectedProject.code && <b className="topbar-project-code">{selectedProject.code}</b>}
                    <span className="topbar-project-name">{selectedProject.name}</span>
                  </div>
                </div>
              </div>
            ) : <div className="sub">{screen.focused && projectPage ? 'Portföy · Tüm Projeler' : meta.sub}</div>}
          </div>
          {screen.active && <ScreenExitButton label={screen.focused ? 'Görünümden çık' : undefined} onExit={screen.exit} />}
          <div className="topbar-actions" hidden={screen.focused}>
            <NewTaskButton newTask={newTask} />
            <button type="button" className="icon-btn deneme-yardim" aria-label="Bu sayfayı öğren" title="Bu sayfayı öğren" onClick={(event) => setDeneme(deneme ? null : { secenek: new URLSearchParams(window.location.search), anchor: event.currentTarget })}><Icons.Help size={18} aria-hidden="true" /></button>
            <ScheduleRequestCenter hidden={screen.focused} onDetailChange={setNotificationDetail} key={currentUser?.employeeNo ?? currentUser?.id} onNavigate={navigate} />
            {!globalPage && (
              <ProjectExportMenu
                key={assistantUser}
                hidden={assistantPage}
                project={selectedProject}
                projects={projects}
                tasks={tasks}
                wbs={wbs}
                people={directoryPeople}
                oldTasks={oldTasks}
              />
            )}
            {!logoInSidebar && <CompanyLogo className="topbar-company-logo" {...companyLogo} />}
          </div>
        </header>
        )}
        {!stage && screen.refused && <div className="screen-notice" role="alert">
          <span>Tarayıcınız tam ekrana geçmeye izin vermedi.</span>
          <button type="button" onClick={() => screen.enter('odak')}>Odak görünümünü aç</button>
          <button type="button" onClick={() => { screen.dismiss(); keepFocus(); }}>Kapat</button>
        </div>}
        {!stage && !assistantPage && isPlanView(view) && <PlanViewTabs focusActive={viewIntent?.focusPlan} active={view} onSelect={navigate} onOutlook={openPlanOutlook} />}
        {!stage && <OldTasksNotice view={assistantPage ? null : view} />}
        {/* Sağlayıcı anahtar verilen içerik alanının DIŞINDADIR: çalışma alanı
            değişse de geçerli kurumsal görev kapsamı yeniden kurulmaz. */}
          {/* GENEL sayfalar çalışma alanı anahtarına bağlanmaz: proje
              değişimi Sistem Yönetimi'ni yeniden bağlayıp açık sekmeyi, çekmeceyi
              ve süren isteği düşürürdü. */}
          {/* Bölünmüş görev penceresi içerikle yan yana durur. */}
          <div ref={bodyRef} className={`main-body${taskDocked ? ' is-split' : ''}`}>
            {studioMounted && (
              <main key={EXECUTIVE_REPORT_VIEW} className={contentClassName(EXECUTIVE_REPORT_VIEW)} hidden={!studioView || Boolean(stage)}
                inert={assistantPage ? '' : undefined} aria-hidden={assistantPage || undefined}>
                {studioOpen && !stage && demoNotice}
                <PopoversSuspended.Provider value={assistantPage || cmdOpen || !studioOpen || Boolean(stage)}>
                  <ExecutiveReportPage active={studioOpen && !stage} onRunChange={setStudioRun} onRetainChange={setStudioRetained} studioView={t.studioView} progressLayout={t.studioProgress} reviewLayout={t.studioReview} onOutlook={openReportOutlook} />
                </PopoversSuspended.Provider>
              </main>
            )}
            {!stage && !studioView && (
              <main
                key={globalPage ? `global:${view}` : workspaceKey}
                className={contentClassName(view)}
                onFocusCapture={resumeWorkspace}
                onPointerMoveCapture={resumeWorkspace}
                onPointerDownCapture={resumeWorkspace}
                inert={assistantPage ? '' : undefined}
                aria-hidden={assistantPage || undefined}
              >
                {demoNotice}
                {session?.dataMode === 'actual' && view === 'veri' && reminderUnavailable && <div className="card" role="status">
                  {reminderUnavailable === 'retry' ? <>
                    Görevler yüklenemedi.{' '}
                    <button type="button" className="btn sm" onClick={() => setReminderUnavailable(false)}>Yeniden dene</button>
                  </> : 'Bağlantıdaki görev görüntülenemiyor.'}{' '}
                  <button type="button" className="btn sm" onClick={() => { consumeReminderNavigation(window.location, window.history); setReminderUnavailable(false); }}>Kapat</button>
                </div>}
                <PopoversSuspended.Provider value={assistantPage || cmdOpen || Boolean(resumeWorkspace)}>{renderView()}</PopoversSuspended.Provider>
              </main>
            )}
            <div className="assistant-host" ref={setAssistantHost} />
            {!stage && guideShown && (
              <GuidePanel key={view + ':' + guideShown.id + ':' + guidePanel.revision}
                topics={topics}
                topic={guideShown}
                part={guidePanel.view === view ? guidePanel.part : null}
                requested={guidePanel.view === view && guidePanel.requested !== false}
                actions={guideActions}
                onTarget={({ topic, part }) => setGuidePanel(previous => ({ view, topic, part, revision: (previous?.revision ?? 0) + 1 }))}
                onAll={() => { setGuidePanel(null); setGuideTarget({ topic: guideShown.id, part: guidePanel.view === view ? guidePanel.part : null }); navigate('yardim'); keepFocus(); }}
                onClose={() => { setGuidePanel(null); requestAnimationFrame(() => pageHeading.current?.focus({ preventScroll: true })); }}
              />
            )}
            {!stage && (
            <TaskDetailOverlay
              commandOpener={cmdOpen ? commandOpener : null}
              planDetailsOpen={t.planDetails}
              onPlanDetailsChange={(open) => setTweak('planDetails', open)}
              newTask={newTask}
              composerLayout={t.composerLayout}
              windowPreference={t.taskWindow}
              windowPlace={windowPlace}
              sequence={taskSequence}
            />
            )}
          </div>
      </div>

      {deneme && <OgrenmeDeneme {...deneme} view={view} navigate={navigate} onKapat={() => setDeneme(null)} />}
      {!stage && newTask.projectDialog}
      {!stage && cmdOpen && (
        <CommandPalette
          key={assistantUser}
          restoreFocusRef={commandOpener.current?.isConnected && commandOpener.current?.hasAttribute('data-hover-owner') ? commandOpener : pageHeading}
          navItems={paletteItems}
          onClose={() => setCmdOpen(false)}
          onNavigate={openPage}
          onOpenTask={openTask}
          onNewTask={newTask.available ? newTask.open : null}
          onSetTheme={(theme) => setTweak('theme', theme)}
          screenActive={screen.active}
          screenFocused={screen.focused}
          onToggleScreen={screen.active ? screen.exit : () => screen.enter()}
          onOpenAssistant={assistantEnabled && session?.dataMode === 'actual' ? openAssistant : null}
          tasks={tasks}
          oldTasks={oldTasks}
        />
      )}
      </ColumnOrderProvider>
      </PeopleDirectoryProvider>
    </div>
    )}
    </TaskOrganizationFilterProvider>
  );
}
