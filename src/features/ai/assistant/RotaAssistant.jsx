'use client';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icons } from '../../../components/icons';
import { Spinner } from '../../../components/Loader';
import { useDataMode } from '../../../components/shell/DataModeContext.jsx';
import { DATA_MODES } from '../../../data/dataMode.js';
import { AI_CREDENTIAL_CHANGED_EVENT } from '../aiClient.js';
import { ASSISTANT_DEFAULT_TITLE } from '../../../domain/ai/assistantContract.js';
import { keyboardOwnedElsewhere, modalTrapDepth, PopoversSuspended } from '../../../hooks/useModalFocusTrap.js';
import { useReducedMotion } from '../../../hooks/useReducedMotion.js';
import { appZoom } from '../../../lib/zoom.js';
import { AnchoredPopover } from '../../../components/AnchoredPopover.jsx';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { EvidenceCardActionsContext } from './EvidenceCard.jsx';
import { AssistantComposer } from './AssistantComposer.jsx';
import { ConversationExport } from './ConversationExport.jsx';
import { AssistantConversationList } from './AssistantConversationList.jsx';
import { AssistantThread, FAILURE_ACTION_LABELS } from './AssistantThread.jsx';
import { AssistantQuestions, AssistantWelcome, useAssistantWelcome } from './AssistantWelcome.jsx';
import { resolveAssistantAppearance } from './assistantAppearance.js';
import { speechTimeoutMs, transcribeSpeechRequest } from './assistantClient.js';
import { createAssistantController, retryableTurnKey } from './assistantController.js';
import { assistantEnabledInDocument } from './assistantInteraction.js';
import { useDockClearance } from './useDockClearance.js';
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
  title: 'Geri alınabilir metin',
  message: 'Korunan metni yazma alanına geri alabilirsiniz.',
  action: null
});

/** Yan sütunun sığdığı en küçük Bilgin genişliği; altında geçmiş başlığın altında, kaynaklar yanıtın künyesinde açılır. */
const HISTORY_COLUMN_FROM = 880;
const SOURCE_COLUMN_FROM = 1000;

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

/** Yazma alanı bu durumda açılmayacaksa bekleyen odak da beklemez. */
const composerSettled = (status, readiness, actual) => status === 'error' || (status === 'ready' && !readiness?.available) || !actual;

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
  const readCompletions = () => controller.getState().unread;
  const generating = useSyncExternalStore(controller.subscribe, readGenerating, readGenerating);
  const completions = useSyncExternalStore(controller.subscribe, readCompletions, readCompletions);
  if (assistant.enabled === false) return null;
  const ready = !open && !generating && Object.keys(completions || {}).length > 0;
  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        data-tour="bilgin.ac"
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

/**
 * Yan sütunun yeri var mı? Ölçü panelin kendi genişliğidir: kenar çubuğu, yazı boyutu ve yakınlaştırma hesaba katılır.
 * `pickerRef` verilirse sütun geçmişi taşır; sütun gelip gidince geçmişteki odak karşılığına taşınır.
 */
function useSideColumn(panelRef, enabled, pickerRef, from) {
  const moved = useRef(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const node = panelRef.current;
    if (!enabled || !node || typeof ResizeObserver === 'undefined') { setFits(false); return undefined; }
    const apply = () => {
      const next = node.clientWidth >= from;
      const focused = document.activeElement;
      if (!next && fits && node.contains(focused) && focused.closest?.('.is-sources')) {
        node.querySelector('.rota-assistant-thread')?.focus({ preventScroll: true });
      }
      if (next !== fits && pickerRef && (focused === pickerRef.current || focused?.closest?.('.rota-assistant-side, .rota-assistant-picker, .rota-assistant-head > button, [aria-label="Yeni konuşma"]'))) {
        moved.current = focused?.dataset?.conversation || true;
      }
      setFits(next);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, [panelRef, enabled, fits, pickerRef, from]);
  useEffect(() => {
    if (!moved.current || !enabled) return;
    const side = panelRef.current?.querySelector('.rota-assistant-side');
    const row = side && [...side.querySelectorAll('[data-conversation]')].find((node) => node.dataset.conversation === moved.current);
    (row || side?.querySelector('.rota-assistant-history-open, button') || pickerRef.current)?.focus();
    moved.current = null;
  }, [fits, enabled, panelRef, pickerRef]);
  return fits;
}

/** Taslak ve geri alınabilir ileti, konuşmanın sunucu kimliği değişse de aynı görünümde kalır. */
function useConversationDrafts({ controller, open, actual, requestedDraft, onDraftTaken }, state) {
  const { active } = state;
  const draftKey = active.viewKey || active.key;
  const [drafts, setDrafts] = useState({});
  const [heldDrafts, setHeldDrafts] = useState({});
  const released = active.releasedKey;
  if (released && (drafts[released] || heldDrafts[released])) {
    const visible = drafts.unassigned || drafts[released] || '';
    const recovery = [heldDrafts[released]?.text, drafts.unassigned && drafts[released]].filter(Boolean).join('\n\n');
    setDrafts({ ...drafts, [released]: '', [draftKey]: visible, unassigned: '' });
    setHeldDrafts({ ...heldDrafts, [released]: null, [draftKey]: recovery ? { text: recovery } : null });
  }
  // Silme de yeni, boş bir konuşma açabilir. Ayrı tutulan metin burada da erişilebilir.
  if (!active.id && !drafts[released] && !heldDrafts[released] && drafts.unassigned && !drafts[draftKey]) {
    setDrafts({ ...drafts, unassigned: '', [draftKey]: drafts.unassigned });
  }
  const draft = drafts[draftKey] || '';
  const setDraftState = ({ key, text }) => setDrafts((current) => ({ ...current, [key]: text }));
  const setDraft = (text) => setDraftState({ key: draftKey, text });
  const { recoveredDraft } = active;
  const draftTextRef = useRef(draft);
  useEffect(() => { draftTextRef.current = draft; }, [draft]);
  // Yazma alanında yeni bir taslak varken reddedilen ileti kaybolmaz: geri alınabilir bildirim olarak tutulur.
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
  // Palet sorusu ilk görünümüne aittir. Başka bir konuşma açılırsa ayrı tutulur.
  const transfer = useRef(null);
  useEffect(() => {
    if (!requestedDraft) { transfer.current = null; return; }
    if (!actual) return;
    if (transfer.current?.text !== requestedDraft) transfer.current = { text: requestedDraft, owner: draftKey };
    if (transfer.current.taken) return;
    const { owner } = transfer.current;
    if (open && owner === draftKey && state.deleting[active.id]) return;
    if (!open || active.closed || active.failure || (owner !== draftKey && owner !== released)) {
      if (drafts.unassigned) setHeldDrafts(current => ({ ...current, unassigned: { text: [current.unassigned?.text, requestedDraft].filter(Boolean).join('\n\n') } }));
      else setDraftState({ key: 'unassigned', text: requestedDraft });
    } else {
      if (active.loading || state.refreshing || (state.status !== 'ready' && state.status !== 'error')) return;
      controller.setIncludeText(false);
      setDrafts(current => ({ ...current, [draftKey]: [current[draftKey], requestedDraft].filter(Boolean).join('\n\n') }));
    }
    transfer.current.taken = true;
    onDraftTaken?.();
  }, [open, actual, requestedDraft, draftKey, released, drafts.unassigned, state.deleting, active, state.status, state.refreshing, onDraftTaken, controller]);

  // Silme onayı başka bir görünümde geldiğinde o görünümün metnine dokunma.
  const latest = useRef({ drafts, heldDrafts });
  useLayoutEffect(() => { latest.current = { drafts, heldDrafts }; }, [drafts, heldDrafts]);
  const releaseDraft = useCallback((key) => {
    const text = [latest.current.heldDrafts[key]?.text, latest.current.drafts[key]].filter(Boolean).join('\n\n');
    if (!text) return;
    setDrafts(current => ({ ...current, [key]: '' }));
    setHeldDrafts(current => ({ ...current, [key]: null, unassigned: { text: [current.unassigned?.text, text].filter(Boolean).join('\n\n') } }));
  }, []);
  useLayoutEffect(() => {
    state.list.releasedKeys?.forEach(releaseDraft);
  }, [state.list.releasedKeys, releaseDraft]);
  const openConversation = (id) => {
    if (state.deleting[id]) return false;
    const pending = controller.openConversation(id);
    const next = controller.getState().active;
    if (next.id !== id || next === active) return pending;
    const targetKey = next.viewKey || next.key;
    if (!active.id && draft) {
      if (drafts[targetKey] && drafts.unassigned) {
        setHeldDrafts(current => ({ ...current, unassigned: { text: [current.unassigned?.text, drafts.unassigned].filter(Boolean).join('\n\n') } }));
      }
      setDrafts(current => ({ ...current, [draftKey]: '', [current[targetKey] ? 'unassigned' : targetKey]: draft }));
    }
    if (!active.id && held) {
      setHeldDrafts(current => ({ ...current, [draftKey]: null, [targetKey]: { text: [current[targetKey]?.text, held.text].filter(Boolean).join('\n\n') } }));
    } else if (active.closed && targetKey !== draftKey) releaseDraft(draftKey);
    return pending;
  };

  function newConversation(blocked) {
    if (controller.newConversation() === false) return false;
    const next = controller.getState().active;
    const nextKey = next.viewKey || next.key;
    const carry = !active.id || active.closed || blocked;
    const visible = drafts.unassigned || (carry ? draft : '');
    const recovery = [heldDrafts.unassigned?.text, carry && held?.text, carry && drafts.unassigned && draft].filter(Boolean).join('\n\n');
    setDrafts(current => ({ ...current, ...(carry && { [draftKey]: '' }), unassigned: '', [nextKey]: visible }));
    setHeldDrafts(current => ({ ...current, ...(carry && { [draftKey]: null }), unassigned: null, [nextKey]: recovery ? { text: recovery } : null }));
    return true;
  }

  return { draftKey, draft, setDraft, held, setHeldDraft, openConversation, newConversation, releaseDraft, unassigned: drafts.unassigned || heldDrafts.unassigned };
}

/** Panel. Kabukta her zaman monte edilir; kapalıyken hiçbir şey çizmez ama durumunu korur. */
export function RotaAssistantPanel({ assistant, onOpenSettings, openEvidenceTask, firstName = '', asker = null, workspace = null, tweaks = null }) {
  const { controller, open, page = false, dockable = true, actual, focusRequest, launcherRef, close, onPageChange } = assistant;
  const state = useAssistantState(controller);
  const reducedMotion = useReducedMotion();
  const appearance = useMemo(() => resolveAssistantAppearance(tweaks), [tweaks]);
  const [headSlot, setHeadSlot] = useState(null);
  const [sourceSlot, setSourceSlot] = useState(null);
  const titleId = useId();
  const panelRef = useRef(null);
  const headingRef = useRef(null);
  const failureRef = useRef(null);
  const inputRef = useRef(null);
  const [picker, setPicker] = useState(null);
  const suspended = useContext(PopoversSuspended);
  const yielding = useDockClearance(panelRef, open && !page);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const { active, unread, status } = state;
    if (!open || picker || suspended || yielding || !actual || status !== 'ready' || active.loading || active.failure) return;
    const id = unread?.[active.key];
    const index = id ? active.turns.findIndex(turn => turn.answer?.id === id) : active.turns.length - 1;
    if (index < 0 || active.turns[index].answer?.status !== 'complete') return;
    const panel = panelRef.current;
    const answer = panel?.querySelectorAll?.('.rota-assistant-turn .rota-assistant-answer')[index];
    const messageId = active.turns[index].answer.id;
    let visible = typeof IntersectionObserver !== 'function';
    const read = () => {
      if (visible && !globalThis.document?.hidden && !panel?.hasAttribute('data-yielding')) controller.markRead(active.key, messageId);
    };
    if (!id && !state.running[active.key] && !state.reconciling[active.key]) return;
    const observer = !visible && answer ? new IntersectionObserver(([entry]) => {
      if (visible === null) return;
      visible = entry.isIntersecting && entry.intersectionRect.height > 0 && entry.intersectionRect.width !== 0;
      read();
    }, { threshold: [0, Number.EPSILON] }) : null;
    observer?.observe(answer);
    globalThis.document?.addEventListener?.('visibilitychange', read);
    read();
    return () => {
      visible = null;
      observer?.disconnect();
      globalThis.document?.removeEventListener?.('visibilitychange', read);
    };
  }, [open, actual, picker, suspended, yielding, state, controller]);
  const { draftKey, draft, setDraft, held, setHeldDraft, openConversation, newConversation, releaseDraft, unassigned } = useConversationDrafts(assistant, state);
  const taskOpenRequest = useRef(null);
  const [taskOpenFailed, setTaskOpenFailed] = useState(false);
  useLayoutEffect(() => {
    setTaskOpenFailed(false);
    return () => { taskOpenRequest.current = null; };
  }, [controller, open, actual, draftKey, state.status, state.active.loading]);
  const cardActions = useMemo(() => ({ openTask: openEvidenceTask ? async (taskId) => {
    const panel = panelRef.current;
    const request = {};
    taskOpenRequest.current = request;
    const isCurrent = () => {
      const current = controller.getState();
      return taskOpenRequest.current === request && panel && panelRef.current === panel && panel.isConnected
        && current.status === 'ready' && !current.active.loading && !current.active.closed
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
  const drafting = localDraft && !state.readiness
    && (state.status === 'idle' || state.status === 'loading' || (state.status === 'error' && state.failure?.retryable));
  const composerAvailable = drafting || (actual && state.status === 'ready' && !state.refreshing && !state.active.loading && state.readiness?.available
    && !state.active.failure);
  const pendingFocusRef = useRef(false);
  const composerNodeRef = useRef(null);
  const composerRef = useCallback((form) => {
    const focused = globalThis.document?.activeElement;
    if (!form && (composerNodeRef.current?.contains(focused) || focused?.closest?.('.rota-composer-menu, .voice-window'))) pendingFocusRef.current = true;
    composerNodeRef.current = form;
  }, []);
  const noticeRef = useCallback((node) => {
    if (!node && failureRef.current?.contains(globalThis.document?.activeElement)) pendingFocusRef.current = true;
    failureRef.current = node;
  }, []);
  // Açma isteği odağı nerede olursa olsun yazma alanına çağırır; sonrasında kullanıcının taşıdığı odak geri alınmaz.
  const claimFocusRef = useRef(false);
  const lastLayout = useRef({ page, dockable });
  useLayoutEffect(() => {
    const previous = lastLayout.current;
    lastLayout.current = { page, dockable };
    if (!globalThis.document || !open || (page === previous.page && dockable === previous.dockable)) return;
    const focused = document.activeElement;
    if ((focused === document.body || (page && focused?.closest?.('[inert]'))) && !keyboardOwnedElsewhere(panelRef.current)) {
      focusTargetRef.current?.focus?.();
    }
  }, [page, dockable, open, focusTargetRef]);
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
    if ((target && (target === inputRef.current || composerAvailable)) || composerSettled(state.status, state.readiness, actual)) pendingFocusRef.current = false;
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

  const pickerRef = useRef(null);
  const { layout } = appearance;
  const sideFits = useSideColumn(panelRef, open && page && actual && layout !== 'odak', layout === 'masa' ? pickerRef : null, layout === 'kaynak' ? SOURCE_COLUMN_FROM : HISTORY_COLUMN_FROM);
  const historyFits = sideFits && layout === 'masa';
  const [historyShown, setHistoryShown] = useState(true);
  useEffect(() => { setPicker(null); }, [open, page, historyFits, state.status, focusRequest]);
  // Karşılamanın sayıları yalnız karşılama görünürken hesaplanır.
  const welcoming = actual && !state.active.turns.length && !state.active.loading && !state.active.failure
    && (drafting ? state.status !== 'error' : state.status === 'ready');
  const welcome = useAssistantWelcome(open && welcoming ? workspace : null);
  // Örnek soru yarım kalmış taslağı silmez: önce eklenen örneğin yerini alır, yazılanın altına gelir.
  const suggested = useRef({ base: '', text: null });

  if (!open) return null;

  const { readiness, active, list } = state;
  const ready = actual && state.status === 'ready';
  const available = ready && !state.refreshing && !state.failure && Boolean(readiness?.available);
  const running = state.running[active.key] || null;
  const generating = Boolean(running);
  const rotaData = rotaDataAvailability(readiness, state.mode);
  const speechTimeout = speechTimeoutMs(readiness);
  const voice = speechTimeout && {
    window: appearance.voiceWindow, feedback: appearance.voiceFeedback, entry: appearance.voiceEntry,
    transcribe: (wav, { signal }) => transcribeSpeechRequest(wav, { signal, timeoutMs: speechTimeout })
  };
  const canCompose = drafting || (ready && Boolean(readiness?.available) && !active.failure);
  const copyDraft = actual && draft && !canCompose && !generating
    && (state.status === 'error' || active.failure || (ready && !readiness?.available));
  const retryKey = available && !generating && !active.loading && !active.closed
    && !state.deleting[active.id] ? retryableTurnKey(active.turns) : null;
  const capacityFull = (active.messageCount || 0) > (readiness?.limits?.maxConversationMessages || controller.limits.maxConversationMessages) - 2;
  const capacityNotice = capacityFull ? assistantFailureView({ code: 'CONFLICT', reason: 'CONVERSATION_FULL' }) : null;
  const title = active.id ? active.title : ASSISTANT_DEFAULT_TITLE;
  const historyColumn = ready && historyFits && historyShown;
  // Bilgin hazırlanırken sütunun yeri boş durur: hazır olunca karşılama yana kaymaz.
  const historyPlace = drafting && state.status !== 'error' && historyFits && historyShown;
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
      if (!newConversation(capacityFull || retryKey)) return;
      focusInput();
    } else if (action === 'refresh-conversation') {
      if (active.id) controller.openConversation(active.id);
    } else if (action === 'reload') {
      globalThis.location?.reload();
    }
  };

  const send = (text) => {
    const result = controller.send(text);
    if (result.ok) setDraft('');
    return result;
  };

  // Dar yerde geçmiş açılır listededir: seçimden sonra liste kapanır ve yazma alanı hazır olunca odağı alır.
  const pickConversation = (id) => {
    openConversation(id);
    if (controller.getState().active.id !== id) return;
    setPicker(null);
    pendingFocusRef.current = !globalThis.window?.matchMedia?.('(pointer: coarse)')?.matches;
  };
  const history = (onOpen) => (
    <AssistantConversationList
      list={list}
      activeId={active.id}
      running={state.running}
      unread={state.unread}
      search={search}
      onSearch={setSearch}
      deleting={state.deleting}
      onOpen={onOpen}
      onDelete={(id) => controller.deleteConversation(id, releaseDraft)}
      onLoadMore={controller.loadMore}
      onReload={controller.refreshList}
    />
  );
  const source = effectiveAssistantSource(readiness, state.mode, state.source);
  const welcomeProps = {
    content: welcome,
    pending: drafting,
    rotaSelected: drafting || source === 'rota',
    dataReady: rotaData.available,
    onPick: (text) => {
      if (readiness?.rotaData?.enabled === true && !rotaData.available && state.source !== 'general') {
        if (draft.trim()) { focusInput(); return; }
        controller.setSource('general');
      }
      const base = draftKey === suggested.current.key && draft === suggested.current.text ? suggested.current.base : draft.trim();
      const next = [base, text].filter(Boolean).join('\n\n');
      suggested.current = { base, text: next, key: draftKey };
      controller.setIncludeText(false);
      setDraft(next);
      focusInput();
    }
  };

  const retryReadiness = state.failure && state.failure.action !== 'reload' && (
    <button type="button" className="btn ghost sm" onClick={() => { pendingFocusRef.current = true; controller.activate(); }}>
      <Icons.Refresh size={12} aria-hidden="true" /> Yeniden dene
    </button>
  );
  let body;
  let reading = false;
  if (!actual) {
    body = <div className="rota-assistant-scroll" data-tour="sayfa.kapali"><Notice notice={DEMO_NOTICE} onAction={runAction} /></div>;
  } else if (!drafting && (state.status === 'idle' || state.status === 'loading')) {
    body = <p className="rota-assistant-state"><Spinner size={14} /> Bilgin hazırlanıyor…</p>;
  } else if (state.status === 'error') {
    body = (
      <div className="rota-assistant-scroll" role="alert" tabIndex={-1} ref={noticeRef}>
        <Notice notice={state.failure} onAction={runAction}>
          {retryReadiness}
        </Notice>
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
  } else if (welcoming) {
    const notice = drafting ? null : readinessNotice(readiness);
    body = notice
      ? <div className="rota-assistant-scroll"><div role="alert" tabIndex={-1} ref={noticeRef}><Notice notice={notice} onAction={runAction} /></div></div>
      : <AssistantWelcome {...welcomeProps} reducedMotion={reducedMotion} firstName={firstName} />;
  } else {
    reading = true;
    body = (
      <AssistantThread
        conversationKey={draftKey}
        turns={active.turns}
        asker={tweaks?.assistantPhoto === false ? null : asker}
        progress={running}
        appearance={appearance}
        headSlot={headSlot}
        sourceSlot={sourceSlot}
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

  const landing = welcoming && canCompose;
  // Karşılamada başlığın söyleyeceği yoktur; geçmiş açık sütundayken konuşmanın adı başlıkta düz yazıdır.
  const titleHidden = historyPlace || (historyColumn && !reading);
  return (
    <div
      ref={panelRef}
      id={ROTA_ASSISTANT_PANEL_ID}
      className={`rota-assistant ${page ? 'is-page' : 'is-dock'}${landing ? ' is-landing' : ''}`}
      role={page ? 'main' : 'complementary'}
      aria-labelledby={titleId}
      data-layout={layout}
      data-messages={appearance.messages}
      data-navigation={appearance.navigation}
    >
      {historyPlace && <div className="rota-assistant-side" aria-hidden="true" />}
      {historyColumn && (
        <aside className="rota-assistant-side" data-tour="bilgin.gecmis" aria-label="Geçmiş konuşmalar">
          <button type="button" className="rota-assistant-new" data-tour="bilgin.yeni" onClick={() => runAction('new-conversation')}>
            <Icons.MessagePlus size={16} aria-hidden="true" /> Yeni konuşma
          </button>
          {history(openConversation)}
        </aside>
      )}
      <div className="rota-assistant-main">
        <header className="rota-assistant-head">
          {ready && historyFits && (
            <button
              type="button"
              className="icon-btn"
              aria-expanded={historyShown}
              aria-label={historyShown ? 'Geçmişi gizle' : 'Geçmişi göster'}
              title={historyShown ? 'Geçmişi gizle' : 'Geçmişi göster'}
              onClick={() => setHistoryShown((shown) => !shown)}
            >
              <Icons.PanelLeft size={17} aria-hidden="true" />
            </button>
          )}
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className={titleHidden ? 'sr-only' : undefined}>
            <span className="sr-only">Bilgin{actual ? ': ' : ''}</span>
            {ready && !historyColumn ? (
              <button
                ref={pickerRef}
                type="button"
                className="rota-assistant-title"
                data-tour="bilgin.konusmalar"
                aria-haspopup="dialog"
                aria-expanded={Boolean(picker)}
                title={active.id ? `${title} · Geçmiş konuşmalar` : 'Geçmiş konuşmalar'}
                onClick={() => setPicker((current) => (current ? null : pickerRef.current))}
              >
                <Icons.History size={16} aria-hidden="true" />
                <span>{title}</span>
                <Icons.ChevronDown size={15} aria-hidden="true" />
              </button>
            ) : actual ? <span className="rota-assistant-name" title={title}>{title}</span> : <span aria-hidden="true">Bilgin</span>}
          </h2>
          <div className="rota-assistant-head-actions">
            <span ref={setHeadSlot} className="rota-assistant-head-slot" />
            {ready && !historyColumn && (
              <button type="button" className="icon-btn" aria-label="Yeni konuşma" title="Yeni konuşma" onClick={() => runAction('new-conversation')}>
                <Icons.MessagePlus size={16} aria-hidden="true" />
              </button>
            )}
            {ready && !state.failure && !active.failure && !active.closed && !active.loading && !welcoming && !state.deleting[active.id]
              && <ConversationExport key={active.key} title={title} turns={active.turns} reconciling={Boolean(state.reconciling[active.key])} />}
            {dockable && (
              <button
                type="button"
                className="icon-btn"
                data-tour="bilgin.yer"
                aria-label={page ? 'Yanda tut' : 'Tam sayfada aç'}
                title={page ? 'Yanda tut' : 'Tam sayfada aç'}
                onClick={() => onPageChange?.(!page)}
              >
                {page ? <Icons.PanelRight size={17} aria-hidden="true" /> : <Icons.Maximize size={15} aria-hidden="true" />}
              </button>
            )}
            {(!page || !dockable) && (
              <button type="button" className="icon-btn" aria-label="Bilgin’i kapat" title={page ? 'Kapat' : 'Kapat (Esc)'} onClick={() => close()}>
                <Icons.Close size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </header>
        <PopoversSuspended.Provider value={suspended || yielding}>
        {picker && ready && !historyColumn && (
          <AnchoredPopover anchor={picker} label="Geçmiş konuşmalar" className="rota-assistant-picker" onClose={() => setPicker(null)} restoreFocusRef={pickerRef}>
            {history(pickConversation)}
          </AnchoredPopover>
        )}
        <div className="rota-assistant-body">
          {ready && state.failure && (
            <div role="alert"><Notice notice={state.failure} onAction={runAction}>{retryReadiness}</Notice></div>
          )}
          {!active.notice?.readiness && (active.notice || capacityNotice) && <Notice notice={active.notice || capacityNotice} onAction={runAction} />}
          {taskOpenFailed && (
            <div role="alert"><Notice notice={{ tone: 'error', title: 'Görev açılamadı',
              message: 'Görev bulunamadı veya görüntülenemiyor.' }} /></div>
          )}
          {assistant.requestedDraft && (active.failure || active.closed) && (
            <Notice notice={{ tone: 'muted', title: 'Sorunuz bekliyor', message: 'Bilgin’e sorduğunuz soruyu yeni konuşmada açabilirsiniz.', action: 'new-conversation' }} onAction={runAction} />
          )}
          {unassigned && (
            <Notice notice={{ tone: 'muted', title: 'İki ayrı taslak var',
              message: 'Bu konuşmanın taslağı korundu. Diğer metni yeni konuşmada açabilirsiniz.',
              action: 'new-conversation' }} onAction={runAction} />
          )}
          {held && (
            <Notice notice={HELD_DRAFT_NOTICE} onAction={runAction}>
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  controller.setIncludeText(false);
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
            onChange={(text) => {
              suggested.current = {};
              if (!text.trim() && state.includeText) controller.setIncludeText(false);
              setDraft(text);
            }}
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
            source={source || 'rota'}
            dataEnabled={state.readiness?.rotaData?.enabled === true}
            dataAvailable={rotaData.available}
            dataUnavailableMessage={rotaData.message}
            onSourceChange={(source) => controller.setSource(source)}
            includeText={state.includeText === true}
            onIncludeTextChange={(value) => controller.setIncludeText(value)}
            placeholder={landing && (drafting || source === 'rota') ? 'Görev, proje veya ekip hakkında sorun' : undefined}
            maxChars={readiness?.limits?.maxMessageChars || controller.limits.maxMessageChars}
            formRef={composerRef}
            inputRef={inputRef}
            draftKey={draftKey}
            voice={voice}
          />
        )}
        {landing && <AssistantQuestions {...welcomeProps} />}
        </PopoversSuspended.Provider>
      </div>
      {sideFits && layout === 'kaynak' && reading && <aside ref={setSourceSlot} tabIndex={0} className="rota-assistant-side is-sources" aria-label="Okunan yanıtın kaynakları" />}
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
    </div>
  );
}
