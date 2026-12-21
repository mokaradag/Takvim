'use client';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icons } from '../../../components/icons';
import { Spinner } from '../../../components/Loader';
import { useDataMode } from '../../../components/shell/DataModeContext.jsx';
import { DATA_MODES } from '../../../data/dataMode.js';
import { AI_CREDENTIAL_CHANGED_EVENT } from '../aiClient.js';
import { ASSISTANT_DEFAULT_TITLE } from '../../../domain/ai/assistantContract.js';
import { keyboardOwnedElsewhere, modalTrapDepth, useModalFocusTrap } from '../../../hooks/useModalFocusTrap.js';
import { useReducedMotion } from '../../../hooks/useReducedMotion.js';
import { appZoom } from '../../../lib/zoom.js';
import { HeptagonContour } from '../../../components/ui.jsx';
import { greetingForHour } from '../../../components/shell/welcomeGreeting.js';
import { AssistantMark, BilginWordmark } from './AssistantBrand.jsx';
import { EvidenceCardActionsContext } from './EvidenceCard.jsx';
import { AssistantComposer } from './AssistantComposer.jsx';
import { AssistantConversationList } from './AssistantConversationList.jsx';
import { AssistantThread, FAILURE_ACTION_LABELS } from './AssistantThread.jsx';
import { createAssistantController, retryableTurnKey } from './assistantController.js';
import { ASSISTANT_SHEET_QUERY, assistantEnabledInDocument } from './assistantInteraction.js';
import { assistantFailureView, DEMO_NOTICE, effectiveAssistantSource, readinessNotice, rotaDataAvailability } from './assistantPresentation.js';

/**
 * Bilgin (kod ve yapılandırmada Rota AI) — uygulama kabuğundaki genel yardımcı.
 *
 * Masaüstünde üst çubuğun altında, sağa yaslı ve KİPSİZ bir yardımcı paneldir
 * (`--z-assistant` katmanı): kullanıcı Rota'da çalışmayı sürdürür, odak
 * tuzağı yoktur, Esc paneli kapatır. Dar ekranda tam ekran bir sayfa olur ve
 * yalnızca o zaman kipli iletişim kutusu anlambilimi ve odak tuzağı taşır.
 *
 * Panel kapanınca durum KORUNUR: denetleyici kabukla birlikte yaşar; açık
 * konuşma, taslak ve süren yanıt kapanıp açılınca kaybolmaz. Demo Kipinde
 * hiçbir istek gönderilmez; yalnızca açıklama gösterilir.
 *
 * Masaüstünde kullanıcı paneli odak çalışma alanına genişletebilir: aynı
 * bileşen (yeniden kurulmadan) bütün görünümü kaplayan, kipli bir yüzey olur;
 * konuşma, taslak ve süren yanıt aynı kalır, istek yinelenmez. Esc önce odak
 * kipinden çıkar, ikinci Esc paneli kapatır. Dar ekranda zaten tam ekran
 * sayfa olduğu için ikinci bir tam ekran durumu yoktur.
 */

export const ROTA_ASSISTANT_PANEL_ID = 'rota-assistant-panel';

const HELD_DRAFT_NOTICE = Object.freeze({
  tone: 'muted',
  title: 'Gönderilemeyen ileti',
  message: 'Önceki iletiniz gönderilemedi. Yazdığınız taslak korunarak iletiyi geri alabilirsiniz.',
  action: null
});

const SUGGESTIONS = Object.freeze([
  'Bir toplantı gündemi taslağı hazırlamama yardım et.',
  'Bu metni daha resmî ve kısa bir dille yeniden yaz: ',
  'Bir Excel formülünün nasıl çalıştığını adım adım açıkla.'
]);
const DATA_SUGGESTIONS = Object.freeze([
  'Kaç gecikmiş görevim var ve hangileri?',
  'Projelerimdeki açık görevleri özetle.',
  'Bugün görevlerimde neler değişti?'
]);

/**
 * Yardımcının kabuk düzeyindeki durumu: denetleyici ve panel açıklığı. Veri
 * kipi değişince kabuk yeniden kurulur; bileşen kaldırılırken bütün istekler
 * kesilir.
 *
 * Kabuk denetleyicinin durumuna ABONE OLMAZ: akan her parça yalnızca paneli
 * (ve düğmenin "sürüyor" işaretini) yeniden çizer, uygulamanın geri kalanını
 * değil.
 */
export function useRotaAssistant() {
  const { dataMode } = useDataMode();
  const actual = dataMode === DATA_MODES.ACTUAL;
  const [enabled] = useState(() => assistantEnabledInDocument());
  const [controller] = useState(() => createAssistantController());
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const launcherRef = useRef(null);

  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => {
    if (open && actual) controller.activate({ refresh: true });
  }, [open, actual, controller]);

  useEffect(() => {
    if (!open || !actual) return undefined;
    const refresh = () => controller.activate({ refresh: true });
    let channel;
    try {
      const Channel = globalThis.window?.BroadcastChannel;
      if (Channel) { channel = new Channel(AI_CREDENTIAL_CHANGED_EVENT); channel.onmessage = () => refresh(); }
    } catch { /* Sekmeler arası bildirim desteklenmeyebilir. */ }
    globalThis.window?.addEventListener?.(AI_CREDENTIAL_CHANGED_EVENT, refresh);
    return () => {
      globalThis.window?.removeEventListener?.(AI_CREDENTIAL_CHANGED_EVENT, refresh);
      channel?.close();
    };
  }, [open, actual, controller]);

  const openPanel = useCallback(() => {
    if (!enabled) return;
    setOpen(true);
    setFocusRequest((value) => value + 1);
  }, [enabled]);
  const toggle = useCallback(() => {
    if (!enabled) return;
    setOpen((value) => !value);
    setFocused(false);
  }, [enabled]);
  const close = useCallback(({ restoreFocus = true } = {}) => {
    setOpen(false);
    setFocused(false);
    if (restoreFocus) (globalThis.requestAnimationFrame || setTimeout)(() => launcherRef.current?.focus?.());
  }, []);

  return useMemo(() => ({
    controller, enabled, open, actual, focusRequest, launcherRef, openPanel, toggle, close, focused, setFocused
  }), [controller, enabled, open, actual, focusRequest, openPanel, toggle, close, focused]);
}

const hasRunningGeneration = (state) => Object.keys(state.running).length > 0;

/** Denetleyicinin anlık durumu; yalnızca onu kullanan bileşeni yeniden çizdirir. */
export function useAssistantState(controller) {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}

/**
 * Üst çubuktaki düğme. İmin küçük yıldızı arada bir (dikkat çekmeden) parlar;
 * panel kapalıyken yanıt sürüyorsa sürekli parlar. "Hareketi azalt" tercihinde
 * parlamanın yerini durağan bir nokta alır (CSS).
 */
export function RotaAssistantLauncher({ assistant }) {
  const { controller, open, toggle, launcherRef } = assistant;
  // Yalnızca "yanıt sürüyor mu" değiştiğinde yeniden çizilir (her parçada değil).
  const readGenerating = () => hasRunningGeneration(controller.getState());
  const generating = useSyncExternalStore(controller.subscribe, readGenerating, readGenerating);
  if (assistant.enabled === false) return null;
  return (
    <button
      ref={launcherRef}
      type="button"
      className={`topbar-tool rota-assistant-launcher${open ? ' is-open' : ''}${generating && !open ? ' is-generating' : ''}`}
      aria-expanded={open}
      aria-controls={open ? ROTA_ASSISTANT_PANEL_ID : undefined}
      onClick={toggle}
      title="Bilgin"
    >
      <AssistantMark />
      <span className="topbar-tool-label rota-assistant-launcher-label">Bilgin</span>
      {generating && !open && (
        <>
          <span className="rota-assistant-launcher-dot" aria-hidden="true" />
          <span className="sr-only"> (yanıt hazırlanıyor)</span>
        </>
      )}
    </button>
  );
}

function useSheetLayout() {
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const media = globalThis.window?.matchMedia?.(ASSISTANT_SHEET_QUERY);
    if (!media) return undefined;
    const read = () => setSheet(media.matches);
    read();
    media.addEventListener?.('change', read);
    return () => media.removeEventListener?.('change', read);
  }, []);
  return sheet;
}

/**
 * Dar ekranda ekran klavyesi açılınca görünür alan küçülür; sayfa yüksekliği
 * görünür alana eşitlenir ki yazma alanı klavyenin altında kalmasın.
 */
function useVisualViewportFit(panelRef, enabled) {
  useEffect(() => {
    const viewport = globalThis.window?.visualViewport;
    const node = panelRef.current;
    if (!enabled || !viewport || !node) return undefined;
    const apply = () => {
      const scale = appZoom();
      node.style.setProperty('--assistant-sheet-h', `${viewport.height / scale}px`);
      node.style.setProperty('--assistant-sheet-top', `${viewport.offsetTop / scale}px`);
    };
    apply();
    viewport.addEventListener('resize', apply);
    viewport.addEventListener('scroll', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      viewport.removeEventListener('scroll', apply);
      node.style.removeProperty('--assistant-sheet-h');
      node.style.removeProperty('--assistant-sheet-top');
    };
  }, [panelRef, enabled]);
}

function Notice({ notice, onAction, children = null }) {
  return (
    <div className={`rota-assistant-notice is-${notice.tone}`}>
      <Icons.Info size={14} aria-hidden="true" />
      <div className="rota-assistant-notice-copy">
        <strong>{notice.title}</strong>
        <p>{notice.message}</p>
      </div>
      {(notice.action || children) && (
        <div className="rota-assistant-notice-actions">
          {notice.action && (
            <button type="button" className="btn sm" onClick={() => onAction(notice.action)}>{FAILURE_ACTION_LABELS[notice.action]}</button>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

/** Karşılama ekranındaki örnek sorular; simge yalnız süstür, düğme metni soru metnidir. */
const SUGGESTION_ICONS = Object.freeze([Icons.Notes, Icons.Edit, Icons.Lightbulb]);
const DATA_SUGGESTION_ICONS = Object.freeze([Icons.Alert, Icons.Briefcase, Icons.Activity]);

/** Karşılamadaki selamlama: saate göre selam ve (varsa) kullanıcının ilk adı. */
function welcomeGreeting(firstName) {
  const greeting = greetingForHour(new Date().getHours());
  return firstName ? `${greeting}, ${firstName}.` : `${greeting}.`;
}

function Welcome({ readiness, mode, source = null, onSuggest, recent, firstName = '' }) {
  const notice = readinessNotice(readiness);
  const dataReady = rotaDataAvailability(readiness, mode).available;
  const rotaSelected = source === 'rota';
  const dataAvailable = rotaSelected && dataReady;
  return (
    <div className="rota-assistant-welcome">
      <h3>{welcomeGreeting(firstName)}</h3>
      <p className="rota-assistant-welcome-sub">Bugün neyi netleştirelim?</p>
      <p className="rota-assistant-scope">
        <Icons.Database size={14} aria-hidden="true" />
        <span className="rota-assistant-scope-key">Kapsam</span>
        {dataAvailable
          ? <span><strong>Rota verisi</strong> · görüntüleme yetkiniz olan görev, proje ve ekip verileri</span>
          : rotaSelected
            ? <span><strong>Rota verisi</strong> · şu anda kullanılamıyor; genel sorular için yazma alanından Genel sohbet’i seçebilirsiniz</span>
            : dataReady
              ? <span><strong>Genel sohbet</strong> · Rota verisi okunmaz; yazma alanındaki kaynak seçiminden Rota verisine geçebilirsiniz</span>
              : <span><strong>Genel sohbet</strong> · Rota’daki verilerinize erişim yok; bilgileri sorunuzda paylaşabilirsiniz</span>}
      </p>
      {!notice && (
        <div className="rota-assistant-suggestions" role="group" aria-label={rotaSelected && !dataReady ? 'Genel sohbet örnekleri' : 'Örnek sorular'}>
          <h4 className="rota-assistant-section-label" aria-hidden="true">{rotaSelected && !dataReady ? 'Genel sohbet örnekleri' : 'Başlamak için'}</h4>
          {(dataAvailable ? DATA_SUGGESTIONS : SUGGESTIONS).map((text, index) => {
            const Glyph = (dataAvailable ? DATA_SUGGESTION_ICONS : SUGGESTION_ICONS)[index] || Icons.ArrowRight;
            return (
              <button key={text} type="button" className="rota-assistant-suggestion" onClick={() => onSuggest(text)}>
                <Glyph size={16} aria-hidden="true" />
                <span className="rota-assistant-suggestion-text">{text}</span>
                <Icons.ChevronRight size={15} aria-hidden="true" className="rota-assistant-suggestion-go" />
              </button>
            );
          })}
        </div>
      )}
      {recent}
    </div>
  );
}

/** Panel. Kabukta her zaman monte edilir; kapalıyken hiçbir şey çizmez ama durumunu korur. */
export function RotaAssistantPanel({ assistant, onOpenSettings, openEvidenceTask, firstName = '' }) {
  const { controller, open, actual, focusRequest, launcherRef, close } = assistant;
  const state = useAssistantState(controller);
  const sheet = useSheetLayout();
  // Odak kipi yalnızca masaüstündedir; dar ekranda panel zaten tam ekran sayfadır.
  const focused = Boolean(assistant.focused) && !sheet;
  const setFocused = assistant.setFocused;
  const modal = sheet || focused;
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const panelRef = useRef(null);
  const headingRef = useRef(null);
  const failureRef = useRef(null);
  const inputRef = useRef(null);
  const draftKey = state.active.viewKey || state.active.key;
  const [drafts, setDrafts] = useState({});
  const draft = drafts[draftKey] || '';
  const setDraftState = ({ key, text }) => setDrafts((current) => ({ ...current, [key]: text }));
  const setDraft = (text) => setDraftState({ key: draftKey, text });
  const recoveredDraft = state.active.recoveredDraft;
  const draftTextRef = useRef(draft);
  useEffect(() => { draftTextRef.current = draft; }, [draft]);
  // Yazma alanında yeni bir taslak varken reddedilen ileti kaybolmaz: geri alınabilir bildirim olarak tutulur.
  const [heldDrafts, setHeldDrafts] = useState({});
  const setHeldDraft = (value) => setHeldDrafts((current) => ({ ...current, [draftKey]: value }));
  const recoveredTokens = useRef(new Set());
  useEffect(() => {
    if (!recoveredDraft || recoveredTokens.current.has(recoveredDraft.token)) return;
    recoveredTokens.current.add(recoveredDraft.token);
    const current = draftTextRef.current;
    if (!current || current === recoveredDraft.text) setDraftState({ key: draftKey, text: recoveredDraft.text });
    else setHeldDrafts((currentHeld) => ({ ...currentHeld, [draftKey]: { key: draftKey, token: recoveredDraft.token, text: [currentHeld[draftKey]?.text, recoveredDraft.text].filter(Boolean).join('\n\n') } }));
  }, [draftKey, recoveredDraft]);
  const held = heldDrafts[draftKey] || null;
  const restoreFocusEnabledRef = useRef(true);
  useEffect(() => { if (open) restoreFocusEnabledRef.current = modal; }, [open, modal]);
  const taskOpenRequest = useRef(null);
  const [taskOpenFailed, setTaskOpenFailed] = useState(false);
  useLayoutEffect(() => {
    setTaskOpenFailed(false);
    return () => { taskOpenRequest.current = null; };
  }, [controller, open, actual, draftKey, state.view, state.status, state.active.loading]);
  const cardActions = useMemo(() => ({ openTask: openEvidenceTask ? async (taskId) => {
    const panel = panelRef.current;
    const request = {};
    taskOpenRequest.current = request;
    const isCurrent = () => {
      const current = controller.getState();
      return taskOpenRequest.current === request && panel && panelRef.current === panel && panel.isConnected
        && current.status === 'ready' && current.view === 'chat' && !current.active.loading && !current.active.closed
        && (current.active.viewKey || current.active.key) === draftKey;
    };
    setTaskOpenFailed(false);
    let result;
    try {
      result = await openEvidenceTask(taskId, { isCurrent });
    } catch {
      if (isCurrent()) setTaskOpenFailed(true);
      return;
    }
    if (!isCurrent()) return;
    if (!result?.ok) setTaskOpenFailed(true);
    else if (panel.getAttribute('aria-modal') === 'true') {
      // Görev seçildiyse kipli panel çekmeceye yer açar; taslak ve konuşma bellekte kalır.
      restoreFocusEnabledRef.current = false;
      close({ restoreFocus: false });
    }
  } : null }), [controller, draftKey, openEvidenceTask, close]);
  const focusTargetRef = useMemo(() => ({
    get current() {
      return inputRef.current && !inputRef.current.disabled ? inputRef.current : failureRef.current || headingRef.current;
    }
  }), []);

  // Esc odak kipinden çıkar; aynı paneldeki geçerli odak ve yazma konumu korunur.
  // Kipli panel çekmece katmanında (`--z-drawer`) çizilir; tuzak önceliği de bu
  // katmandır. Böylece dar ekrana geçişte etkinleşen panel, üstte açık duran
  // kipli pencerenin (ör. bildirim penceresi) odağını ve Tab/Esc sahipliğini almaz.
  // Kısayol engeli katmandan bağımsızdır: tam ekran panel açıkken komut paleti
  // açılmaz; paletten seçilen görevin çekmecesi panelin arkasında kalırdı.
  const exitFocus = useCallback(() => setFocused?.(false), [setFocused]);
  useModalFocusTrap({ containerRef: panelRef, initialFocusRef: focusTargetRef, restoreFocusRef: launcherRef, restoreFocusEnabledRef,
    onClose: focused ? exitFocus : close, enabled: open && modal, priority: 310, blocksCommandPalette: true });
  useVisualViewportFit(panelRef, open && sheet);

  // İlk açılışta yalnızca yerel taslağa izin ver. Kaynak ve gönderim hazırlık sonucunu bekler.
  // Geçmiş isteği oturumu reddettiğinde hazırlık yanıtı daha önce veya daha sonra gelebilir.
  const localDraft = actual && !state.active.id && !state.active.turns.length && !state.active.failure;
  const drafting = localDraft && state.view === 'chat' && !state.readiness
    && (state.status === 'idle' || state.status === 'loading' || (state.status === 'error' && state.failure?.retryable));
  const composerAvailable = drafting || (actual && state.status === 'ready' && !state.refreshing && !state.active.loading && state.readiness?.available
    && state.view !== 'history' && !state.active.failure);
  const pendingFocusRef = useRef(false);
  const composerNodeRef = useRef(null);
  const composerRef = useCallback((form) => {
    if (!form && composerNodeRef.current?.contains(globalThis.document?.activeElement)) pendingFocusRef.current = true;
    composerNodeRef.current = form;
  }, []);
  const noticeRef = useCallback((node) => {
    if (!node && failureRef.current?.contains(globalThis.document?.activeElement)) pendingFocusRef.current = true;
    failureRef.current = node;
  }, []);
  useEffect(() => { pendingFocusRef.current = open; }, [open, focusRequest]);
  useEffect(() => {
    if (!open || !pendingFocusRef.current) return;
    // Üstte açık bir kipli pencere klavyenin sahibiyse (panelin kendi tuzağı
    // değilse) bekleyen odak iptal edilir; yazma alanı o pencerenin arkasında
    // odak almaz. Etkin öge gövdede kalsa bile sahiplik tuzaklardan okunur.
    if (keyboardOwnedElsewhere(panelRef.current)) {
      pendingFocusRef.current = false;
      return;
    }
    const focused = globalThis.document?.activeElement;
    if (focused && focused !== globalThis.document?.body && focused !== launcherRef.current
      && !panelRef.current?.contains?.(focused)) {
      pendingFocusRef.current = false;
      return;
    }
    const target = focusTargetRef.current;
    target?.focus?.();
    if ((target && (target === inputRef.current || composerAvailable)) || state.status === 'error' || (state.status === 'ready' && !state.readiness?.available) || !actual) pendingFocusRef.current = false;
  }, [open, focusRequest, focusTargetRef, composerAvailable, state.status, state.readiness, actual, launcherRef]);

  useEffect(() => {
    if (!open || modal) return undefined;
    const onKeyDown = (event) => {
      if (modalTrapDepth() > 0) return;
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      // Odak panelin dışındaysa (kullanıcı Rota'da çalışıyorsa) yerinde kalır; başlatıcıya taşınmaz.
      const focused = globalThis.document?.activeElement;
      close({ restoreFocus: Boolean(focused && panelRef.current?.contains?.(focused)) });
    };
    globalThis.window?.addEventListener?.('keydown', onKeyDown);
    return () => globalThis.window?.removeEventListener?.('keydown', onKeyDown);
  }, [open, modal, close]);

  if (!open) return null;

  const { readiness, active, list } = state;
  const ready = actual && state.status === 'ready';
  const available = ready && !state.refreshing && !state.failure && Boolean(readiness?.available);
  const running = state.running[active.key] || null;
  const generating = Boolean(running);
  const rotaData = rotaDataAvailability(readiness, state.mode);
  const historyView = ready && state.view === 'history';
  // Karşılama (boş konuşma) durumu: yalnız bu durumda yedigen kesiti ve ortam ışığı çizilir.
  const welcoming = !state.failure && (drafting || (ready && readiness?.available && !historyView && !active.loading && !active.failure && !active.turns.length));
  const canCompose = drafting || (ready && Boolean(readiness?.available) && !historyView && !active.failure);
  const copyDraft = actual && draft && !canCompose && !generating
    && (state.status === 'error' || (!historyView && (active.failure || (ready && !readiness?.available))));
  const retryKey = available && !generating && !active.loading && !active.closed
    && !state.deleting[active.id] ? retryableTurnKey(active.turns) : null;
  const capacityFull = (active.messageCount || 0) > (readiness?.limits?.maxConversationMessages || controller.limits.maxConversationMessages) - 2;
  const capacityNotice = capacityFull ? assistantFailureView({ code: 'CONFLICT', reason: 'CONVERSATION_FULL' }) : null;
  const title = historyView ? 'Geçmiş konuşmalar' : (active.id ? active.title : ASSISTANT_DEFAULT_TITLE);
  const announcement = state.announcement ? `${state.announcement.text}${state.announcement.id % 2 ? '\u200b' : ''}` : '';

  const focusInput = () => {
    const source = globalThis.document?.activeElement;
    (globalThis.requestAnimationFrame || setTimeout)(() => {
      const current = globalThis.document?.activeElement;
      if (current !== source && current !== globalThis.document?.body) return;
      if (!keyboardOwnedElsewhere(panelRef.current)) inputRef.current?.focus?.();
    });
  };

  const runAction = (action) => {
    if (action === 'settings') {
      restoreFocusEnabledRef.current = false;
      close({ restoreFocus: false });
      onOpenSettings?.();
    } else if (action === 'new-conversation') {
      // Kapanmış/dolmuş, yanıtsız son turla kilitlenmiş konuşmanın ya da geri alınmayı bekleyen iletinin metni taşınır.
      const carry = Boolean(!active.id || active.closed || active.failure?.action === 'new-conversation' || held || capacityFull || retryKey);
      const carried = carry ? [held?.text, draft].filter(Boolean).join('\n\n') : '';
      const sourceKey = draftKey;
      if (controller.newConversation() === false) return;
      if (carry) {
        setHeldDrafts((current) => ({ ...current, [sourceKey]: null }));
        setDrafts((current) => ({ ...current, [sourceKey]: '' }));
      }
      if (carried) {
        const next = controller.getState().active;
        setDraftState({ key: next.viewKey || next.key, text: carried });
      }
      focusInput();
    } else if (action === 'refresh-conversation') {
      if (active.id) controller.openConversation(active.id);
    } else if (action === 'reload') {
      globalThis.location?.reload();
    }
  };

  const openConversation = (id) => {
    const carried = !active.id ? [held?.text, draft].filter(Boolean).join('\n\n') : '';
    const pending = controller.openConversation(id);
    const next = controller.getState().active;
    if (carried && next.id === id) {
      const targetKey = next.viewKey || next.key;
      setDrafts((current) => ({ ...current, [draftKey]: '', [targetKey]: [current[targetKey], carried].filter(Boolean).join('\n\n') }));
      setHeldDrafts((current) => ({ ...current, [draftKey]: null }));
    }
    return pending;
  };

  const send = (text) => {
    const result = controller.send(text);
    if (result.ok) setDraft('');
    return result;
  };

  const recent = ready && !active.turns.length ? (
    <div className="rota-assistant-recent">
      <div className="rota-assistant-recent-head">
        <h4>Son konuşmalar</h4>
        <button type="button" className="btn ghost sm" onClick={() => controller.setView('history')}>Tümü</button>
      </div>
      <AssistantConversationList
        list={list}
        limit={4}
        activeId={active.id}
        running={state.running}
        deleting={state.deleting}
        onOpen={openConversation}
        onDelete={(id) => controller.deleteConversation(id)}
        onLoadMore={controller.loadMore}
        onReload={controller.refreshList}
      />
    </div>
  ) : null;

  const retryReadiness = state.failure && state.failure.action !== 'reload' && (
    <button type="button" className="btn ghost sm" onClick={() => { pendingFocusRef.current = true; controller.activate(); }}>
      <Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene
    </button>
  );
  let body;
  if (!actual) {
    body = <div className="rota-assistant-scroll"><Notice notice={DEMO_NOTICE} onAction={runAction} /></div>;
  } else if (drafting && state.status !== 'error') {
    body = (
      <div className="rota-assistant-scroll">
        <div className="rota-assistant-welcome">
          <h3>{welcomeGreeting(firstName)}</h3>
          <p className="rota-assistant-welcome-sub" role="status">
            <Spinner size={14} /> Bilgin hazırlanırken sorunuzu yazabilirsiniz.
          </p>
        </div>
      </div>
    );
  } else if (state.status === 'idle' || state.status === 'loading') {
    body = <p className="rota-assistant-state"><Spinner size={14} /> Bilgin hazırlanıyor…</p>;
  } else if (state.status === 'error') {
    body = (
      <div className="rota-assistant-scroll" role="alert" tabIndex={-1} ref={noticeRef}>
        <Notice notice={state.failure} onAction={runAction}>
          {retryReadiness}
        </Notice>
      </div>
    );
  } else if (historyView) {
    body = (
      <div className="rota-assistant-scroll">
        <AssistantConversationList
          list={list}
          activeId={active.id}
          running={state.running}
          deleting={state.deleting}
          onOpen={openConversation}
          onDelete={(id) => controller.deleteConversation(id)}
          onLoadMore={controller.loadMore}
          onReload={controller.refreshList}
        />
      </div>
    );
  } else if (active.loading) {
    body = <p className="rota-assistant-state"><Spinner size={14} /> Konuşma yükleniyor…</p>;
  } else if (active.failure) {
    body = (
      <div className="rota-assistant-scroll">
        <Notice notice={active.failure} onAction={runAction}>
          {active.failure.retryable && active.id && (
            <button type="button" className="btn ghost sm" onClick={() => controller.openConversation(active.id)}>
              <Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene
            </button>
          )}
        </Notice>
      </div>
    );
  } else if (!active.turns.length) {
    const notice = readinessNotice(readiness);
    body = (
      <div className="rota-assistant-scroll">
        {notice && <div role="alert" tabIndex={-1} ref={noticeRef}><Notice notice={notice} onAction={runAction} /></div>}
        <Welcome
          readiness={readiness}
          mode={state.mode}
          source={effectiveAssistantSource(readiness, state.mode, state.source)}
          recent={recent}
          firstName={firstName}
          onSuggest={(text) => {
            if (state.readiness?.rotaData?.enabled === true && !rotaData.available) {
              controller.setSource('general');
            }
            setDraft(text);
            focusInput();
          }}
        />
      </div>
    );
  } else {
    body = (
      <AssistantThread
        conversationKey={active.key}
        turns={active.turns}
        phase={running?.phase || null}
        topic={running?.topic || null}
        retryKey={retryKey}
        reconciling={Boolean(state.reconciling[active.key])}
        reducedMotion={reducedMotion}
        onRetry={(key) => {
          controller.retry(key);
          focusInput();
        }}
        onAction={runAction}
      >
        {!available && readinessNotice(readiness) && <div role="alert" tabIndex={-1} ref={noticeRef}><Notice notice={readinessNotice(readiness)} onAction={runAction} /></div>}
      </AssistantThread>
    );
  }

  return (
    <aside
      ref={panelRef}
      id={ROTA_ASSISTANT_PANEL_ID}
      className={`rota-assistant${sheet ? ' is-sheet' : ''}${focused ? ' is-focused' : ''}${generating ? ' is-thinking' : ''}${welcoming ? ' is-welcome' : ''}`}
      role={modal ? 'dialog' : 'complementary'}
      aria-modal={modal ? 'true' : undefined}
      aria-labelledby={titleId}
    >
      {welcoming && <HeptagonContour variant="assistant" className="rota-assistant-motif" />}
      <header className="rota-assistant-head">
        <div className="rota-assistant-heading">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            <AssistantMark size={18} />
            <BilginWordmark />
          </h2>
          {actual && <p className="rota-assistant-subtitle" title={title}>{title}</p>}
        </div>
        <div className="rota-assistant-head-actions">
          {ready && (
            <button
              type="button"
              className={`icon-btn${historyView ? ' is-active' : ''}`}
              aria-pressed={historyView}
              aria-label="Geçmiş konuşmalar"
              title="Geçmiş konuşmalar"
              onClick={() => controller.setView(historyView ? 'chat' : 'history')}
            >
              <Icons.History size={15} aria-hidden="true" />
            </button>
          )}
          {ready && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Yeni konuşma"
              title="Yeni konuşma"
              onClick={() => runAction('new-conversation')}
            >
              <Icons.MessagePlus size={15} aria-hidden="true" />
            </button>
          )}
          {!sheet && (
            <button
              type="button"
              className={`icon-btn rota-assistant-focus-toggle${focused ? ' is-active' : ''}`}
              aria-pressed={focused}
              aria-label="Odak görünümü"
              title={focused ? 'Odak görünümünden çık (Esc)' : 'Odak görünümü'}
              onClick={() => setFocused?.(!focused)}
            >
              {focused ? <Icons.Minimize size={15} aria-hidden="true" /> : <Icons.Maximize size={15} aria-hidden="true" />}
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Bilgin’i kapat" title={focused ? 'Kapat' : 'Kapat (Esc)'} onClick={() => close()}>
            <Icons.Close size={15} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="rota-assistant-body">
        {ready && state.failure && (
          <div role="alert"><Notice notice={state.failure} onAction={runAction}>{retryReadiness}</Notice></div>
        )}
        {!active.notice?.readiness && (active.notice || capacityNotice) && <Notice notice={active.notice || capacityNotice} onAction={runAction} />}
        {taskOpenFailed && (
          <div role="alert"><Notice notice={{ tone: 'error', title: 'Görev açılamadı',
            message: 'Görev bulunamadı veya görüntülenemiyor.' }} /></div>
        )}
        {held && (
          <Notice notice={HELD_DRAFT_NOTICE} onAction={runAction}>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setDraft(draft ? `${held.text}\n\n${draft}` : held.text);
                setHeldDraft(null);
                focusInput();
              }}
            >
              İletiyi geri al
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setHeldDraft(null)}>Kapat</button>
          </Notice>
        )}
        <EvidenceCardActionsContext.Provider value={cardActions}>{body}</EvidenceCardActionsContext.Provider>
        {copyDraft && (
          <label ref={composerRef} className="rota-assistant-composer">Taslağınızı kopyalayabilirsiniz.
            <span className="rota-assistant-composer-box">
              <textarea className="rota-assistant-input" readOnly value={draft} rows={4} />
            </span>
          </label>
        )}
      </div>
      {(canCompose || (actual && generating)) && (
        <AssistantComposer
          value={draft}
          onChange={setDraft}
          onSubmit={send}
          onStop={() => {
            controller.stop();
            focusInput();
          }}
          generating={generating}
          submitDisabled={!available || Boolean(state.reconciling[active.key]) || Boolean(retryableTurnKey(active.turns))}
          disabled={!canCompose || capacityFull || active.loading || Boolean(active.closed)
            || Boolean(state.deleting[active.id])}
          mode={state.mode}
          modes={readiness?.modes || []}
          onModeChange={(mode) => controller.setMode(mode)}
          source={effectiveAssistantSource(readiness, state.mode, state.source) || 'rota'}
          dataEnabled={state.readiness?.rotaData?.enabled === true}
          dataAvailable={rotaData.available}
          dataUnavailableMessage={rotaData.message}
          onSourceChange={(source) => controller.setSource(source)}
          includeText={state.includeText === true}
          onIncludeTextChange={(value) => controller.setIncludeText(value)}
          maxChars={readiness?.limits?.maxMessageChars || controller.limits.maxMessageChars}
          formRef={composerRef}
          inputRef={inputRef}
        />
      )}
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
    </aside>
  );
}
