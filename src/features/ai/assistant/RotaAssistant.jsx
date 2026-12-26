'use client';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icons } from '../../../components/icons';
import { Spinner } from '../../../components/Loader';
import { useDataMode } from '../../../components/shell/DataModeContext.jsx';
import { DATA_MODES } from '../../../data/dataMode.js';
import { AI_CREDENTIAL_CHANGED_EVENT } from '../aiClient.js';
import { ASSISTANT_DEFAULT_TITLE } from '../../../domain/ai/assistantContract.js';
import { keyboardOwnedElsewhere, modalTrapDepth } from '../../../hooks/useModalFocusTrap.js';
import { useReducedMotion } from '../../../hooks/useReducedMotion.js';
import { appZoom } from '../../../lib/zoom.js';
import { greetingForHour } from '../../../components/shell/welcomeGreeting.js';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { EvidenceCardActionsContext } from './EvidenceCard.jsx';
import { AssistantComposer } from './AssistantComposer.jsx';
import { AssistantConversationList } from './AssistantConversationList.jsx';
import { AssistantThread, FAILURE_ACTION_LABELS } from './AssistantThread.jsx';
import { createAssistantController, retryableTurnKey } from './assistantController.js';
import { assistantEnabledInDocument } from './assistantInteraction.js';
import { assistantFailureView, DEMO_NOTICE, effectiveAssistantSource, readinessNotice, rotaDataAvailability } from './assistantPresentation.js';

/**
 * Bilgin (kod ve yapılandırmada Rota AI) — uygulama kabuğundaki genel yardımcı.
 *
 * İki yeri vardır: bütün çalışma alanını kaplayan SAYFA ve çalışılan sayfanın
 * yanındaki DOK. Yeri kabuk belirler (`page`); ikisi aynı bileşendir ve yeniden
 * kurulmaz, bu yüzden konuşma, taslak ve süren yanıt yer değişince korunur, istek
 * yinelenmez. İkisi de kipsizdir: gezinme, arama ve görev penceresi açık kalır.
 * Dokta Esc kapatır; sayfa, kenar çubuğundaki düğmeyle ya da gezinmeyle bırakılır.
 *
 * Kapanınca durum KORUNUR: denetleyici kabukla birlikte yaşar. Demo Kipinde
 * hiçbir istek gönderilmez; yalnızca açıklama gösterilir.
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
 * Yardımcının kabuk düzeyindeki durumu. Açıklığı ve yeri kabuk tutar; denetleyici
 * burada yaşar. Veri kipi değişince kabuk yeniden kurulur; bileşen kaldırılırken
 * bütün istekler kesilir.
 *
 * Kabuk denetleyicinin durumuna ABONE OLMAZ: akan her parça yalnızca paneli
 * (ve düğmenin işaretini) yeniden çizer, uygulamanın geri kalanını değil.
 *
 * @param {boolean} options.open Bilgin görünüyor mu
 * @param {boolean} [options.page] sayfa mı, dok mu
 * @param {boolean} [options.dockable] ekranda doka yer var mı; yoksa Bilgin her zaman sayfadır
 * @param {number} [options.focusRequest] açma isteklerinin sayısı; her yeni istek odağı yazma alanına verir
 * @param {string} [options.requestedDraft] istekle gelen soru; yazma alanına konur, gönderilmez
 * @param {() => void} [options.onDraftTaken] sorunun yazma alanına alındığını bildirir
 * @param {(open: boolean) => void} options.onOpenChange açma ya da kapatma isteği
 * @param {(page: boolean) => void} [options.onPageChange] sayfa ile dok arasında geçiş
 */
export function useRotaAssistant({ open = false, page = false, dockable = true, focusRequest = 0, requestedDraft = '', onDraftTaken, onOpenChange, onPageChange } = {}) {
  const { dataMode } = useDataMode();
  const actual = dataMode === DATA_MODES.ACTUAL;
  const [enabled] = useState(() => assistantEnabledInDocument());
  const [controller] = useState(() => createAssistantController());
  const launcherRef = useRef(null);
  const visible = enabled && open;

  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => {
    if (visible && actual) controller.activate({ refresh: true });
  }, [visible, actual, controller]);

  useEffect(() => {
    if (!visible || !actual) return undefined;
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
  }, [visible, actual, controller]);

  const toggle = useCallback(() => { if (enabled) onOpenChange?.(!visible); }, [enabled, visible, onOpenChange]);
  const close = useCallback(({ restoreFocus = true } = {}) => {
    onOpenChange?.(false);
    if (restoreFocus) (globalThis.requestAnimationFrame || setTimeout)(() => launcherRef.current?.focus?.());
  }, [onOpenChange]);

  return useMemo(() => ({
    controller, enabled, open: visible, page, dockable, actual, focusRequest, requestedDraft, launcherRef, toggle, close, onDraftTaken, onPageChange
  }), [controller, enabled, visible, page, dockable, actual, focusRequest, requestedDraft, toggle, close, onDraftTaken, onPageChange]);
}

const hasRunningGeneration = (state) => Object.keys(state.running).length > 0;

/** Denetleyicinin anlık durumu; yalnızca onu kullanan bileşeni yeniden çizdirir. */
export function useAssistantState(controller) {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}

/**
 * Kenar çubuğundaki düğme. Yanıt sürerken im çalışır; Bilgin kapalıyken biten
 * yanıtı görülene kadar "Yanıt hazır" bildirir. Yarıda kalan ya da durdurulan
 * yanıt hazır sayılmaz.
 */
export function RotaAssistantLauncher({ assistant }) {
  const { controller, open, toggle, launcherRef } = assistant;
  // Yalnızca "yanıt sürüyor mu" ve biten yanıt sayısı değişince yeniden çizilir (her parçada değil).
  const readGenerating = () => hasRunningGeneration(controller.getState());
  const readCompletions = () => controller.getState().completions;
  const generating = useSyncExternalStore(controller.subscribe, readGenerating, readGenerating);
  const completions = useSyncExternalStore(controller.subscribe, readCompletions, readCompletions);
  const [seen, setSeen] = useState(completions);
  useEffect(() => { if (open) setSeen(completions); }, [open, completions]);
  if (assistant.enabled === false) return null;
  const ready = !open && !generating && completions !== seen;
  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        className={`assistant-launcher rota-assistant-launcher${open ? ' is-open' : ''}${ready ? ' is-ready' : ''}`}
        aria-expanded={open}
        aria-controls={open ? ROTA_ASSISTANT_PANEL_ID : undefined}
        aria-label={ready ? 'Bilgin, yanıt hazır' : generating && !open ? 'Bilgin, yanıt hazırlanıyor' : 'Bilgin'}
        onClick={toggle}
        title="Bilgin"
      >
        <AssistantMark size={20} working={generating && !open} />
        <span className="assistant-launcher-label">{ready ? 'Yanıt hazır' : 'Bilgin'}</span>
      </button>
      <span className="sr-only" role="status">{ready ? 'Bilgin yanıtı hazır.' : ''}</span>
    </>
  );
}

/**
 * Ekran klavyesi düzen alanını küçültmeyen tarayıcılarda (iOS, Android) yazma
 * alanının önüne gelir. Klavyenin örttüğü yükseklik ölçülür ve panel o kadar
 * kısalır. Sayfa parmakla yakınlaştırıldığında ölçü klavyeyi göstermez.
 */
function useKeyboardInset(panelRef, enabled) {
  useEffect(() => {
    const viewport = globalThis.window?.visualViewport;
    const node = panelRef.current;
    if (!enabled || !viewport || !node) return undefined;
    const apply = () => {
      const covered = viewport.scale > 1.01 ? 0 : globalThis.window.innerHeight - viewport.height - viewport.offsetTop;
      node.style.setProperty('--assistant-keyboard', `${Math.max(0, Math.round(covered / appZoom()))}px`);
    };
    apply();
    viewport.addEventListener('resize', apply);
    viewport.addEventListener('scroll', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      viewport.removeEventListener('scroll', apply);
      node.style.removeProperty('--assistant-keyboard');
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
      <AssistantMark size={72} />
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
  const { controller, open, page = false, dockable = true, actual, focusRequest, requestedDraft = '', launcherRef, close, onDraftTaken, onPageChange } = assistant;
  const state = useAssistantState(controller);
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
  // Aramadan gelen soru taslağa eklenir; yarım kalmış taslağın üzerine yazılmaz ve hiçbir şey gönderilmez.
  useEffect(() => {
    if (!open || !requestedDraft) return;
    if (controller.getState().view === 'history') controller.setView('chat');
    setDraftState({ key: draftKey, text: [draftTextRef.current, requestedDraft].filter(Boolean).join('\n\n') });
    onDraftTaken?.();
  }, [open, requestedDraft, draftKey, controller, onDraftTaken]);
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
  } : null }), [controller, draftKey, openEvidenceTask]);
  const focusTargetRef = useMemo(() => ({
    get current() {
      return inputRef.current && !inputRef.current.disabled ? inputRef.current : failureRef.current || headingRef.current;
    }
  }), []);

  useKeyboardInset(panelRef, open);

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
  // Açma isteği odağı nerede olursa olsun yazma alanına çağırır; sonrasında kullanıcının taşıdığı odak geri alınmaz.
  const claimFocusRef = useRef(false);
  useEffect(() => {
    pendingFocusRef.current = open;
    claimFocusRef.current = open;
  }, [open, focusRequest]);
  useEffect(() => {
    if (!open || !pendingFocusRef.current) return;
    // Üstte açık bir kipli pencere klavyenin sahibiyse bekleyen odak iptal
    // edilir; yazma alanı o pencerenin arkasında odak almaz. Etkin öge gövdede
    // kalsa bile sahiplik tuzaklardan okunur.
    if (keyboardOwnedElsewhere(panelRef.current)) {
      pendingFocusRef.current = false;
      return;
    }
    const focused = globalThis.document?.activeElement;
    if (!claimFocusRef.current && focused && focused !== globalThis.document?.body && focused !== launcherRef.current
      && !panelRef.current?.contains?.(focused)) {
      pendingFocusRef.current = false;
      return;
    }
    claimFocusRef.current = false;
    const target = focusTargetRef.current;
    target?.focus?.();
    if ((target && (target === inputRef.current || composerAvailable)) || state.status === 'error' || (state.status === 'ready' && !state.readiness?.available) || !actual) pendingFocusRef.current = false;
  }, [open, focusRequest, focusTargetRef, composerAvailable, state.status, state.readiness, actual, launcherRef]);

  useEffect(() => {
    if (!open || page) return undefined;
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
  }, [open, page, close]);

  if (!open) return null;

  const { readiness, active, list } = state;
  const ready = actual && state.status === 'ready';
  const available = ready && !state.refreshing && !state.failure && Boolean(readiness?.available);
  const running = state.running[active.key] || null;
  const generating = Boolean(running);
  const rotaData = rotaDataAvailability(readiness, state.mode);
  const historyView = ready && state.view === 'history';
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
          <AssistantMark size={72} />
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
    <div
      ref={panelRef}
      id={ROTA_ASSISTANT_PANEL_ID}
      className={`rota-assistant ${page ? 'is-page' : 'is-dock'}`}
      role={page ? 'main' : 'complementary'}
      aria-labelledby={titleId}
    >
      <header className="rota-assistant-head">
        {!page && <AssistantMark size={20} />}
        <h2 id={titleId} ref={headingRef} tabIndex={-1} title={actual ? title : undefined}>
          {actual ? <><span className="sr-only">Bilgin: </span>{title}</> : 'Bilgin'}
        </h2>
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
          {dockable && (
            <button
              type="button"
              className="icon-btn"
              aria-label={page ? 'Yanda tut' : 'Tam sayfada aç'}
              title={page ? 'Yanda tut' : 'Tam sayfada aç'}
              onClick={() => onPageChange?.(!page)}
            >
              {page ? <Icons.PanelRight size={16} aria-hidden="true" /> : <Icons.Maximize size={15} aria-hidden="true" />}
            </button>
          )}
          {(!page || !dockable) && (
            <button type="button" className="icon-btn" aria-label="Bilgin’i kapat" title={page ? 'Kapat' : 'Kapat (Esc)'} onClick={() => close()}>
              <Icons.Close size={15} aria-hidden="true" />
            </button>
          )}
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
    </div>
  );
}
