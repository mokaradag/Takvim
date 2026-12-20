'use client';
import { SIMPLE_LANDING_VIEW, SIMPLE_NAV_IDS, navigationItems, consumeReminderNavigation, reminderNavigation } from './navigation.js';
import { useDataModeTransition } from './DataModeContext.jsx';
import { ScheduleRequestsView } from '../../features/schedule-change/ScheduleRequestsView.jsx';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { Icons } from '../icons';
import { HeptagonContour } from '../ui';
import { InfoButton } from '../ui-extras';
import { PeopleDirectoryProvider } from '../PeopleDirectoryContext.jsx';
import { SearchableSelect } from '../SearchableSelect';
import { DashboardView } from '../../features/dashboard/DashboardView';
import { TasksView } from '../../features/tasks/TasksView';
import { SimpleTasksView } from '../../features/tasks/SimpleTasksView';
import { SystemAdministrationView } from '../../features/system-admin/SystemAdministrationView';
import { ProjectWorkspaceView } from '../../features/project/ProjectWorkspaceView';
import { CalendarView } from '../../features/calendar/CalendarView';
import { WorkspaceGanttView } from '../../features/gantt/WorkspaceGanttView';
import { KanbanView } from '../../features/kanban/KanbanView';
import { ReportsView } from '../../features/reports/ReportsView';
import { TeamView } from '../../features/team/TeamView';
import { HelpView } from '../../features/help/HelpView';
import { SettingsView } from '../../features/settings/SettingsView';
import { SimpleModePanel } from '../../features/simple/SimpleModePanel';
import { TaskDetailOverlay } from '../../features/task-detail/TaskDetailOverlay';
import { ScheduleRequestCenter } from '../../features/schedule-change/ScheduleRequestCenter.jsx';
import {
  useAllPeople,
  useAllProjects,
  useAllTasks,
  useCurrentUser,
  usePeople,
  useTaskActions,
  useTasks,
  usePortfolioTaskStats,
  useTaskStats,
  useWbs,
  useWorkspace
} from '../../state/hooks';
import { projectTypeMeta, visibleProjects, isArchivedProject } from '../../domain/projectTypes';
import { useAppState } from '../../state/AppStateProvider';
import { useTweaks } from '../../hooks/useTweaks';
import { useApplyTweaks } from '../../hooks/useApplyTweaks';
import { usePresenceHeartbeat } from '../../hooks/usePresenceHeartbeat.js';
import { TWEAK_DEFAULTS } from '../../lib/tweaks-defaults';
import { TaskOrganizationFilterProvider } from '../../features/tasks/TaskOrganizationFilterContext.jsx';
import { AppLogo } from './AppLogo';
import { CompanyLogo, useCompanyLogo } from './CompanyLogo.jsx';
import { hasBlockingModal } from '../../hooks/useModalFocusTrap.js';
import { CommandPalette } from './CommandPalette';
import { ModeChooser } from './ModeChooser';
import { DataRefreshControl } from './DataRefreshControl';
import {
  ADMIN_NAV_IDS,
  GLOBAL_NAV_IDS,
  PAGE_META,
  contentClassName,
  initialLandingView,
  nextSimpleCalendarTab,
  simpleCalendarPanelId,
  simpleCalendarTabForIntent,
  simpleCalendarTabId
} from './navigation';
import { ProjectExportMenu } from './ProjectExportMenu';
import { SidebarUserPanel } from './SidebarUserPanel';
import { readSidebarPreference, writeSidebarPreference } from './sidebarPreference.js';
import { WelcomeScreen } from './WelcomeScreen';
import { useSignOut } from './useSignOut.js';
import { resolveActualTaskId } from '../../data/api/activeActualIdAliases.js';
import { assistantEnabledInDocument } from '../../lib/runtimeFeatures.js';

// Temel Kip, Kapsamlı Kip ile aynı Gantt görünümünü paylaşır: hızlı görev
// tanımı yapan kullanıcı da planı zaman çizelgesinde görebilmelidir.
//
// Görevler sayfası da Temel Kipte bulunur; ancak Kapsamlı Kipin tam tablosu
// DEĞİL, Hızlı Görev Tanımı'yla toplanan alanları listeleyen sade sürümü
// gösterilir (bkz. features/tasks/SimpleTasksView.jsx).
//
// Özet, Temel Kipin açılış sayfasıdır ve aynı panoyu sade profille çizer
// (bkz. features/dashboard/dashboardVariant.js).
const MODE_STORAGE_KEY = 'mergen_rota_mode_selected_v1';

function projectDisplayName(project) {
  if (!project) return '';
  return project.code ? `${project.code} · ${project.name}` : project.name;
}

function SimpleCalendarTabs({ active, onChange }) {
  const onKeyDown = (event) => {
    const next = nextSimpleCalendarTab(active, event.key);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(next);
    requestAnimationFrame(() => document.getElementById(simpleCalendarTabId(next))?.focus());
  };

  return (
    <div className="simple-calendar-tabs seg" role="tablist" aria-label="Temel Kip Takvim görünümü">
      <button
        type="button"
        id={simpleCalendarTabId('calendar')}
        role="tab"
        aria-selected={active === 'calendar'}
        aria-controls={simpleCalendarPanelId('calendar')}
        tabIndex={active === 'calendar' ? 0 : -1}
        className={active === 'calendar' ? 'active' : ''}
        onClick={() => onChange('calendar')}
        onKeyDown={onKeyDown}
      >
        <Icons.Calendar size={13} /> Takvim
      </button>
      <button
        type="button"
        id={simpleCalendarTabId('entry')}
        role="tab"
        aria-selected={active === 'entry'}
        aria-controls={simpleCalendarPanelId('entry')}
        tabIndex={active === 'entry' ? 0 : -1}
        className={active === 'entry' ? 'active' : ''}
        onClick={() => onChange('entry')}
        onKeyDown={onKeyDown}
      >
        <Icons.Plus size={13} /> Hızlı Görev Tanımı
      </button>
    </div>
  );
}

const COMPACT_SIDEBAR_QUERY = '(max-width: 640px)';

function subscribeCompactSidebar(onChange) {
  const media = globalThis.window?.matchMedia?.(COMPACT_SIDEBAR_QUERY);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

function compactSidebar() {
  return globalThis.window?.matchMedia?.(COMPACT_SIDEBAR_QUERY)?.matches ?? false;
}

const SIDEBAR_LOGO_QUERY = '(max-width: 760px)';

function subscribeSidebarLogo(onChange) {
  const media = globalThis.window?.matchMedia?.(SIDEBAR_LOGO_QUERY);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

function sidebarHasLogo() {
  return globalThis.window?.matchMedia?.(SIDEBAR_LOGO_QUERY)?.matches ?? false;
}

const AssistantShell = dynamic(() => import('./AssistantShell.jsx'), { ssr: false });

export default function AppShell() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
  useApplyTweaks(t);
  const tasks = useTasks();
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
  const stats = useTaskStats();
  const portfolioStats = usePortfolioTaskStats();
  const currentUser = useCurrentUser();
  const { isSystemAdmin, session, workspaceRestored, defaultTaskFinishOffset, setDefaultTaskFinishOffset,
    actions: { flushPendingChanges } } = useAppState();
  const reminderMode = useDataModeTransition(flushPendingChanges);
  // Nabız YALNIZCA Gerçek Sistem kipinde ve uygulama açıkken gönderilir; olağan
  // API istekleri varlık yazmaz (bkz. hooks/usePresenceHeartbeat.js).
  usePresenceHeartbeat(String(session?.dataMode || '').toLowerCase() === 'actual');
  const { openTask, closeTask } = useTaskActions();
  const signOutState = useSignOut();
  const [assistant] = useState(() => ({ enabled: assistantEnabledInDocument() }));
  const [assistantActions, setAssistantActions] = useState({ enabled: false });
  // Komut paletinin öğe listesi bu geri çağrının kimliğine bakar; her çizimde yenisi üretilmez.
  const openAssistantPanel = useCallback(async () => {
    await closeTask();
    assistantActions.openPanel?.();
  }, [closeTask, assistantActions]);
  const simpleMode = t.appMode === 'simple';
  const [sidebarPreference, setSidebarPreference] = useState(readSidebarPreference);
  const [sidebarKeyboardOpen, setSidebarKeyboardOpen] = useState(false);
  const compactMenuRef = useRef(null);
  const workspacePickerRef = useRef(null);
  const compactMenuLabel = sidebarKeyboardOpen ? 'Kenar çubuğunu daralt' : 'Kenar çubuğunu genişlet';
  const narrowSidebar = useSyncExternalStore(subscribeCompactSidebar, compactSidebar, () => false);
  const logoInSidebar = useSyncExternalStore(subscribeSidebarLogo, sidebarHasLogo, () => false);
  const companyLogo = useCompanyLogo();
  const sidebarPinned = narrowSidebar || sidebarPreference.pinned;
  const sidebarCollapsed = narrowSidebar ? !sidebarKeyboardOpen : sidebarPreference.collapsed;

  // Açılış sayfası SAKLANAN tercihten gelir. `TWEAK_DEFAULTS` okunduğunda
  // kullanıcının Ayarlar seçimi her yenilemede yok sayılıyor ve uygulama her
  // zaman Özet ile açılıyordu (bkz. navigation.js · initialLandingView).
  const [reminderUnavailable, setReminderUnavailable] = useState(false);
  const [demoReminderLink, setDemoReminderLink] = useState(false);
  const [view, setView] = useState(() => initialLandingView(t));
  // Gezinme niyeti: bir sayfanın hangi alt görünümle açılacağını taşır.
  const [viewIntent, setViewIntent] = useState(null);
  const navigate = useCallback((nextView, intent = null) => {
    setViewIntent(intent);
    setView(nextView);
    if (narrowSidebar) setSidebarKeyboardOpen(false);
  }, [narrowSidebar]);
  const [simpleCalendarTab, setSimpleCalendarTab] = useState('calendar');
  const [simpleCalendarMonth, setSimpleCalendarMonth] = useState(() => {
    const current = new Date();
    return new Date(current.getFullYear(), current.getMonth(), 1);
  });
  const [cmdOpen, setCmdOpen] = useState(false);
  const showArchivedProjects = Boolean(t.showArchivedProjects);
  const [modePickerOpen, setModePickerOpen] = useState(() => {
    try { return localStorage.getItem(MODE_STORAGE_KEY) !== '1'; }
    catch { return false; }
  });
  const [welcomeOpen, setWelcomeOpen] = useState(() => {
    try { return localStorage.getItem('mp_seen_welcome_v2') !== '1'; }
    catch { return true; }
  });
  const [hideWelcome, setHideWelcome] = useState(() => {
    try { return localStorage.getItem('mp_seen_welcome_v2') === '1'; }
    catch { return false; }
  });

  const closeWelcome = () => {
    setWelcomeOpen(false);
    try { if (hideWelcome) localStorage.setItem('mp_seen_welcome_v2', '1'); }
    catch {}
  };

  const chooseMode = (mode) => {
    setTweak('appMode', mode);
    try { localStorage.setItem(MODE_STORAGE_KEY, '1'); } catch {}
    setModePickerOpen(false);
    if (mode === 'simple') {
      setSimpleCalendarTab('calendar');
      navigate(SIMPLE_LANDING_VIEW);
    }
  };

  const welcomeVisible = welcomeOpen && !simpleMode;
  useEffect(() => {
    setDemoReminderLink(session?.dataMode === 'demo' && Boolean(reminderNavigation(window.location.search)));
    if (session?.dataMode !== 'actual' || !workspaceRestored || modePickerOpen || welcomeVisible) return;
    const destination = consumeReminderNavigation(window.location, window.history, { canOpenTaskList: currentUser?.id != null });
    if (!destination) return;
    if (!destination.hasTask) {
      selectWorkspace(null);
      navigate('veri', { assigneeId: currentUser.id });
      return;
    }
    navigate('veri');
    // Görev bağlantısı yalnızca yetkili anlık görüntüde bulunan satırı açabilir.
    const task = destination.taskId && allTasks.find((item) => resolveActualTaskId(item.id) === destination.taskId);
    if (task) openTask(task);
    else setReminderUnavailable(true);
  }, [allTasks, currentUser?.id, modePickerOpen, navigate, openTask, selectWorkspace, session?.dataMode, welcomeVisible, workspaceRestored]);

  const toggleSidebarPin = () => {
    setSidebarPreference((current) => current.pinned
      ? { pinned: false, collapsed: true }
      : { pinned: true, collapsed: false });
  };

  useEffect(() => {
    writeSidebarPreference(sidebarPreference);
  }, [sidebarPreference]);

  useEffect(() => {
    if (!simpleMode) return;
    // Rol kapılı yönetici sayfaları Temel Kip yönlendirmesinden MUAFTIR:
    // yalnızca sistem yöneticisine açılan yapılandırma ekranı, kullanıcı Temel
    // Kipte diye ulaşılamaz olmamalıdır.
    if (!SIMPLE_NAV_IDS.has(view) && !ADMIN_NAV_IDS.has(view)) navigate(SIMPLE_LANDING_VIEW);
  }, [navigate, simpleMode, view]);

  // Yönetici sayfasında yetki kaybı (oturum tazelenmesi, rol kaldırılması)
  // kullanıcıyı boş bir ekranda bırakmaz.
  useEffect(() => {
    if (ADMIN_NAV_IDS.has(view) && !isSystemAdmin) navigate('ozet');
  }, [isSystemAdmin, navigate, view]);

  useEffect(() => {
    if (simpleMode && view === 'takvim') {
      setSimpleCalendarTab(simpleCalendarTabForIntent(viewIntent));
    }
  }, [simpleMode, view, viewIntent]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key?.toLowerCase() === 'k') {
        event.preventDefault();
        if (!hasBlockingModal()) setCmdOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [simpleMode]);

  const workspaceProjectOptions = useMemo(() => {
    const listed = visibleProjects(projects, { showArchived: showArchivedProjects });
    if (selectedProject && !listed.some((project) => project.id === selectedProject.id)) listed.unshift(selectedProject);
    return [
      {
        value: '',
        label: 'Portföy · Tüm Projeler',
        description: `${projects.length} proje`,
        icon: <Icons.Layers size={13} />,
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
          icon: <ProjectIcon size={13} />,
          keywords: [project.code, project.name, type.code, type.name]
        };
      })
    ];
  }, [projects, selectedProject, showArchivedProjects]);

  const totalsByView = useMemo(() => ({
    ozet: tasks.length,
    veri: tasks.length,
    wbs: workspaceMode === 'project' ? wbs.length : projects.length,
    takvim: null,
    gantt: tasks.length,
    kanban: tasks.length,
    rapor: null,
    kisi: people.length,
    yardim: null,
    ayarlar: null,
    sistem: null
  }), [tasks.length, wbs.length, projects.length, people.length, workspaceMode]);

  const visibleNavItems = navigationItems(simpleMode, isSystemAdmin);

  const renderView = () => {
    if (simpleMode && !SIMPLE_NAV_IDS.has(view) && !ADMIN_NAV_IDS.has(view)) return null;
    switch (view) {
      case 'talepler': return <ScheduleRequestsView key={currentUser?.employeeNo ?? currentUser?.id} />;
      case 'ozet': return <DashboardView variant={simpleMode ? 'simple' : 'advanced'} onNavigate={navigate} />;
      case 'veri': return simpleMode
        ? <SimpleTasksView onNewTask={() => navigate('takvim', 'entry')} />
        : <TasksView />;
      // Sekme niyeti anahtar olarak taşınır: karşılama kısayolu ağacı açar,
      // sıradan gezinme Proje Tanımı ile başlar.
      case 'wbs': return <ProjectWorkspaceView key={`wbs:${viewIntent || 'definition'}`} initialTab={viewIntent} />;
      case 'takvim': return simpleMode ? (
        <div className="simple-calendar-workspace">
          {simpleCalendarTab === 'calendar' ? (
            <CalendarView
              t={t}
              setTweak={setTweak}
              month={simpleCalendarMonth}
              onMonthChange={setSimpleCalendarMonth}
              panelId={simpleCalendarPanelId('calendar')}
              panelLabelledBy={simpleCalendarTabId('calendar')}
              leadingControls={<SimpleCalendarTabs active={simpleCalendarTab} onChange={setSimpleCalendarTab} />}
            />
          ) : (
            <div
              id={simpleCalendarPanelId('entry')}
              className="simple-calendar-tab-panel"
              role="tabpanel"
              aria-labelledby={simpleCalendarTabId('entry')}
            >
              <SimpleCalendarTabs active={simpleCalendarTab} onChange={setSimpleCalendarTab} />
              <SimpleModePanel />
            </div>
          )}
        </div>
      ) : <CalendarView t={t} setTweak={setTweak} />;
      case 'gantt': return simpleMode ? null : <WorkspaceGanttView />;
      case 'kanban': return <KanbanView />;
      case 'rapor': return <ReportsView />;
      case 'kisi': return <TeamView />;
      case 'yardim': return <HelpView />;
      case 'ayarlar': return (
        <SettingsView
          t={t}
          setTweak={setTweak}
          defaultTaskFinishOffset={defaultTaskFinishOffset}
          onDefaultTaskFinishOffsetChange={setDefaultTaskFinishOffset}
        />
      );
      // Yönetici sayfası: gezinme öğesi gizlense bile doğrudan geçiş
      // denendiğinde de yalnızca yönetici görebilir. Sunucu ayrıca denetler.
      case 'sistem': return isSystemAdmin ? <SystemAdministrationView /> : null;
      default: return null;
    }
  };

  const meta = PAGE_META[view] || PAGE_META.ozet;
  const workspaceKey = `${workspaceMode}:${selectedProjectId || 'all'}:${simpleMode ? 'simple' : 'advanced'}`;
  // Genel (proje kapsamı olmayan) sayfalarda proje künyesi ve dışa aktarma
  // GÖSTERİLMEZ: Sistem Yönetimi bütün sisteme aittir, seçili projeye değil.
  const globalPage = GLOBAL_NAV_IDS.has(view);
  const projectContextVisible = !simpleMode && selectedProject && !globalPage;
  const exportVisible = !simpleMode && !globalPage;
  const calendarContentActive = view === 'takvim' && (!simpleMode || simpleCalendarTab === 'calendar');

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
  }, [modePickerOpen, welcomeOpen, simpleMode]);

  // İlk açılış akışlarında ana uygulama hiç render edilmez. Böylece Özet üst çubuğu,
  // sidebar veya başka bir sayfa parçası karşılama/kip seçim ekranının arkasından görünmez.
  if (modePickerOpen) return <ModeChooser onChoose={chooseMode} />;

  if (welcomeOpen && !simpleMode) {
    return (
      <WelcomeScreen
        stats={portfolioStats}
        currentUser={currentUser}
        onClose={closeWelcome}
        onNavigate={navigate}
        showAgain={!hideWelcome}
        onShowAgainChange={(show) => setHideWelcome(!show)}
      />
    );
  }

  return (
    <div className={`app app-mode-${simpleMode ? 'simple' : 'advanced'} sidebar-is-${sidebarPinned ? 'pinned' : 'unpinned'} sidebar-is-${sidebarCollapsed ? 'collapsed' : 'expanded'}${narrowSidebar ? ' sidebar-is-mobile' : ''}`} data-view={view}>
      {/* Kişi dizini bağlamı DOM düğümü üretmez: ızgara çocukları değişmez. */}
      <PeopleDirectoryProvider people={directoryPeople}>
      <aside
        className="sidebar"
        data-keyboard-open={sidebarKeyboardOpen}
        onFocusCapture={(event) => {
          if (!narrowSidebar && event.target.matches(':focus-visible')) setSidebarKeyboardOpen(true);
        }}
        onKeyDownCapture={() => { if (!narrowSidebar) setSidebarKeyboardOpen(true); }}
        onKeyDown={(event) => {
          if (!narrowSidebar || !sidebarKeyboardOpen || event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          compactMenuRef.current?.focus();
          setSidebarKeyboardOpen(false);
        }}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          if (event.currentTarget.contains(next) || workspacePickerRef.current?.contains(next)) return;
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
            <div className="brand-sub">Görev Yönetimi</div>
          </div>
        </div>
        {/* Dar ekranda kurum logosu üst çubuktan açılan gezinme menüsüne taşınır. */}
        {logoInSidebar && <CompanyLogo className="sidebar-company-logo" {...companyLogo} />}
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

        <button type="button" className="cmd-trigger" aria-label="Ara veya komut çalıştır (Ctrl K)" onClick={() => { if (!hasBlockingModal()) setCmdOpen(true); }}>
          <Icons.Search size={14} />
          <span className="cmd-trigger-label">Ara veya komut çalıştır...</span>
          <span className="kbd" aria-hidden="true">Ctrl K</span>
        </button>

        <nav className="nav">
          {visibleNavItems.map((item) => {
            const Icon = Icons[item.icon];
            const count = totalsByView[item.id];
            const countId = count == null ? undefined : `nav-count-${item.id}`;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-describedby={countId}
                aria-current={view === item.id ? 'page' : undefined}
                className={`nav-item${view === item.id ? ' active' : ''}`}
                onClick={() => {
                  if (simpleMode && item.id === 'takvim') setSimpleCalendarTab('calendar');
                  navigate(item.id);
                }}
              >
                <Icon className="nav-icon" size={18} />
                <span className="nav-label">{item.label}</span>
                {countId && <span className="nav-count" id={countId}><span className="sr-only">Toplam </span>{count}</span>}
              </button>
            );
          })}
        </nav>

        {/* Kullanıcı, görünüm ve oturum kontrolleri tek alt araç alanında yaşar. */}
        <div className="sidebar-footer">
          <SidebarUserPanel
            theme={t.theme}
            onToggleTheme={() => setTweak('theme', t.theme === 'light' ? 'dark' : 'light')}
            simpleMode={simpleMode}
            onChooseMode={chooseMode}
            sidebarPinned={sidebarPreference.pinned}
            showSidebarPin={!narrowSidebar}
            onToggleSidebarPin={toggleSidebarPin}
            signOutState={signOutState}
          />
        </div>
      </aside>

      <div className="main" onPointerDownCapture={() => { if (narrowSidebar && sidebarKeyboardOpen) setSidebarKeyboardOpen(false); }}>
        <header className="topbar" ref={topbarRef}>
          <div className="topbar-emblem-clip"><HeptagonContour variant="masthead" /></div>
          <div className="topbar-page-copy col" style={{ gap: 2 }}>
            <h1 className="hero-title">{meta.title}</h1>
            <div className="sub">{meta.sub}</div>
          </div>
          {projectContextVisible && (
            <div className="topbar-project-context" aria-label={`Seçili proje: ${projectDisplayName(selectedProject)}`}>
              {selectedProject.code && <span className="topbar-project-code">{selectedProject.code}</span>}
              {selectedProject.code && <span className="topbar-project-separator">·</span>}
              <strong className="topbar-project-name">{selectedProject.name}</strong>
            </div>
          )}
          <div className="topbar-actions">
            {assistant.enabled && <AssistantShell key={`bilgin:${currentUser?.employeeNo ?? currentUser?.id}`} onChange={setAssistantActions} onOpenSettings={() => navigate('ayarlar')} answerDetail={t.assistantDetail} />}
            <ScheduleRequestCenter key={currentUser?.employeeNo ?? currentUser?.id} onNavigate={navigate} />
            <DataRefreshControl />
            {exportVisible && (
              <ProjectExportMenu
                project={selectedProject}
                projects={projects}
                tasks={tasks}
                wbs={wbs}
                people={directoryPeople}
              />
            )}
            {view === 'veri' && (
              <InfoButton title="Görevler" icon={<Icons.Table size={12} />}>
                <p>Görevleri listele, filtrele ve düzenle. Proje çalışma alanında liste seçili proje ile otomatik olarak sınırlandırılır.</p>
              </InfoButton>
            )}
            {!logoInSidebar && <CompanyLogo className="topbar-company-logo" {...companyLogo} />}
          </div>
        </header>
        {/* Sağlayıcı anahtar verilen içerik alanının DIŞINDADIR: çalışma alanı veya
            kip değişse de geçerli kurumsal görev kapsamı yeniden kurulmaz. */}
        <TaskOrganizationFilterProvider assigneeId={view === 'veri' ? viewIntent?.assigneeId : undefined}>
          {/* GENEL sayfalar çalışma alanı anahtarına bağlanmaz: proje ya da kip
              değişimi Sistem Yönetimi'ni yeniden bağlayıp açık sekmeyi, çekmeceyi
              ve süren isteği düşürürdü. */}
          <main
            key={globalPage ? `global:${view}` : workspaceKey}
            className={contentClassName(view, { calendarActive: calendarContentActive })}
          >
            {demoReminderLink && <div className="card" role="status">
              Hatırlatma bağlantısını açmak için Gerçek Sistem kipine geçin.
              {' '}<button type="button" className="btn sm" disabled={reminderMode.switching} onClick={() => reminderMode.switchMode('actual')}>
                {reminderMode.switching ? 'Geçiliyor…' : 'Gerçek Sistem kipine geç'}
              </button>
              {reminderMode.switchError && <span role="alert">{reminderMode.switchError}</span>}
            </div>}
            {view === 'veri' && reminderUnavailable && <div className="card" role="status">
              Bağlantıdaki görev görüntülenemiyor.{' '}
              <button type="button" className="btn sm" onClick={() => setReminderUnavailable(false)}>Kapat</button>
            </div>}
            {renderView()}
          </main>
        </TaskOrganizationFilterProvider>
      </div>

      <TaskDetailOverlay simple={simpleMode} />
      {cmdOpen && (
        <CommandPalette
          navItems={visibleNavItems}
          onClose={() => setCmdOpen(false)}
          onNavigate={navigate}
          onOpenTask={openTask}
          onSetTheme={(theme) => setTweak('theme', theme)}
          onOpenAssistant={assistantActions.enabled ? openAssistantPanel : null}
          tasks={tasks}
        />
      )}
      </PeopleDirectoryProvider>
    </div>
  );
}
