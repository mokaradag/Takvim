import { createUuidV4 } from '../../../data/clientEntityId.js';
import {
  ASSISTANT_DEFAULT_TITLE,
  ASSISTANT_LIMITS,
  ASSISTANT_MODES,
  ASSISTANT_STREAM_EVENTS,
  ASSISTANT_STREAM_PHASES,
  normalizeAssistantMessage
} from '../../../domain/ai/assistantContract.js';
import * as assistantApi from './assistantClient.js';
import { assistantFailureView, effectiveAssistantSource, finishReasonNote, isSessionFailure } from './assistantPresentation.js';
import { DEFAULT_ANSWER_DETAIL, normalizeAnswerDetail } from '../../../domain/ai/answerDetail.js';
import { EVIDENCE_CARD_LIMITS, evidenceCardsExpired, normalizeEvidenceCards } from '../../../domain/ai/evidenceCards.js';

/**
 * Rota AI'nin durum makinesi — React'ten bağımsız, saf JavaScript.
 *
 * Bayat sonuç koruması açık kimliklerle yapılır:
 * - Her üretimin (`run`) kendi belirteci vardır. Durdurulan, yerine yenisi
 *   başlatılan ya da oturumu kapanan üretimin geç gelen olayı ve sonucu hiçbir
 *   yere uygulanmaz.
 * - Bir üretim yalnızca KENDİ konuşmasının ve kendi turunun görünümünü
 *   günceller; kullanıcı başka konuşmaya geçtiyse metin görünmez ama üretim
 *   sürer (yanıt sunucuda kaydedilir). Konuşmaya geri dönülünce süren metin
 *   yeniden bağlanır.
 * - Konuşma açma ve liste okumaları kendi belirteçleriyle korunur: geç gelen
 *   eski konuşma, sonradan seçilen konuşmanın yerine geçmez.
 * - `dispose()` (veri kipi değişimi, bileşenin kapanması, oturumun bitmesi)
 *   bütün istekleri keser ve oturum belirtecini ilerletir.
 *
 * Akış parçaları küçük aralıklarla birleştirilerek duruma yazılır: ilk parça
 * beklemeden görünür, sonrakiler her karakterde yeniden çizim yaptırmaz.
 */

export const ASSISTANT_FLUSH_INTERVAL_MS = 40;

/**
 * SQL Server `uniqueidentifier` sıralama anahtarı (SqlGuid karşılaştırması:
 * kanonik metindeki 10–15, 8–9, 6–7, 4–5, 0–3. baytlar). Liste sunucuda
 * `UpdatedAt DESC, ConversationId DESC` ile sıralanır; eşit zamanlı
 * konuşmalar istemcide de aynı sırada kalır.
 */
function guidSortKey(id) {
  const hex = String(id || '').replace(/-/g, '').toLowerCase();
  if (hex.length !== 32) return hex;
  return [10, 11, 12, 13, 14, 15, 8, 9, 6, 7, 4, 5, 0, 1, 2, 3].map((index) => hex.slice(index * 2, index * 2 + 2)).join('');
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortConversations(items) {
  return items.sort((a, b) => compareText(b.updatedAt || '', a.updatedAt || '')
    || (a.updatedAt && b.updatedAt ? compareText(guidSortKey(b.id), guidSortKey(a.id)) : 0));
}

const RETRYABLE_STATUSES = new Set(['failed', 'interrupted', 'stopped', 'unanswered']);

/**
 * Kabulden önce, sunucu kullanıcı iletisini YAZMADAN verdiği kesin retler.
 * Bunların dışındaki kabul öncesi hata (ör. akış kurulamadı, beklenmeyen 5xx)
 * iletinin kaydedilip kaydedilmediğini söylemez: tur aynı kimlikle yeniden
 * denenebilir kalır, atılmaz.
 */
const PRE_PERSISTENCE_REJECTIONS = new Set([
  'UNAUTHORIZED',
  'SESSION_REQUIRED',
  'FORBIDDEN',
  'AI_REQUEST_INVALID',
  'AI_DISABLED',
  'AI_CONFIGURATION_ERROR',
  'AI_KEY_MISSING',
  'CONFLICT',
  'NOT_FOUND'
]);

/** Konuşmanın artık kullanılamadığını söyleyen ret: silinmiş ya da azami uzunlukta. */
function closesConversation(result) {
  return result.code === 'NOT_FOUND' || (result.code === 'CONFLICT' && result.reason === 'CONVERSATION_FULL');
}

/** Anahtar sorunu giderilince (hazırlık yeniden kullanılabilir) tur yeniden denenebilir olur. */
function reviveCredentialFailures(active) {
  if (!active?.turns?.length) return active;
  let changed = false;
  const turns = active.turns.map((turn) => {
    const error = turn.answer?.error;
    if (!error?.credential || error.retryable !== false) return turn;
    changed = true;
    return { ...turn, answer: { ...turn.answer, error: { ...error, retryable: true, action: null } } };
  });
  return changed ? { ...active, turns } : active;
}

function defaultSchedule(callback, delayMs) {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}

function emptyList() {
  return { items: [], nextCursor: null, scanCursor: null, boundary: null, loaded: false, loading: false, loadingMore: false, error: null };
}

function initialState() {
  return {
    status: 'idle',
    readiness: null,
    refreshing: false,
    failure: null,
    mode: ASSISTANT_MODES.STANDARD,
    source: 'rota',
    // Kayıtlı serbest metin (açıklama, ileti, değişiklik metni) yalnızca kullanıcı açıkça isterse okunur.
    includeText: false,
    list: emptyList(),
    active: null,
    running: {},
    // Başarıyla tamamlanan yanıtların sayısı; kapalı Bilgin'in düğmesi görülmemiş yanıtı bundan bilir.
    completions: 0,
    unread: {},
    announcement: null,
    deleting: {},
    reconciling: {}
  };
}

/**
 * Geçici kanıt kartlarının (ICE) sınırlı yaşam döngüsü: yalnızca en yeni `maxLiveAnswers` yanıt ve süresi dolmamış kartlar
 * tutulur. Kartlar yalnızca bellekteki tur nesnesindedir; kayıtlı iletiden kurulan turlar (konuşma açma, uzlaştırma)
 * hiçbir zaman kart taşımaz.
 */
export function pruneEvidenceCards(turns = [], now = Date.now(), elapsed = globalThis.performance.now()) {
  let completed = 0;
  let next = turns;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.answer?.status === 'complete') completed += 1;
    const cards = turn.answer?.evidenceCards;
    if (!cards || (completed <= EVIDENCE_CARD_LIMITS.maxLiveAnswers
      && !evidenceCardsExpired(cards.receivedAt, now, cards.expiresAt, elapsed))) continue;
    if (next === turns) next = [...turns];
    const { evidenceCards: _dropped, ...answer } = turn.answer;
    next[index] = { ...turn, answer };
  }
  return next;
}

/** Etkin konuşmadaki canlı kanıt kartlarının en erken süre sonu (ms) ya da `null`. */
function earliestEvidenceDeadline(turns = []) {
  let earliest = Infinity;
  for (const turn of turns) earliest = Math.min(earliest, turn.answer?.evidenceCards?.expiresAt ?? Infinity);
  return Number.isFinite(earliest) ? earliest : null;
}

function completedAnswer(message, mode = null) {
  return {
    id: message.id,
    content: message.content,
    status: 'complete',
    mode: message.mode || mode,
    finishReason: message.finishReason || null,
    ...(message.source === 'general' ? { source: 'general' } : {}),
    createdAt: message.createdAt,
    evidence: Array.isArray(message.evidence) ? message.evidence : null,
    ...(message.rotaData === true && Array.isArray(message.sourceLinks) ? { sourceLinks: message.sourceLinks } : {}),
    rotaData: message.rotaData === true,
    error: null
  };
}

/** Kayıtlı iletileri turlara çevirir; yanıtı olmayan kullanıcı iletisi yanıtsız turdur. */
export function turnsFromMessages(messages = []) {
  const turns = [];
  const byUserMessage = new Map();
  for (const message of [...messages].sort((left, right) => left.sequence - right.sequence)) {
    if (message.role === 'user') {
      const turn = {
        key: message.turnId || message.id,
        turnId: message.turnId || null,
        user: { id: message.id, content: message.content, createdAt: message.createdAt, pending: false },
        answer: null,
        contextTrimmed: false
      };
      turns.push(turn);
      byUserMessage.set(message.id, turn);
    } else {
      const turn = byUserMessage.get(message.replyToId);
      if (turn) {
        turn.answer = completedAnswer(message);
        turn.contextTrimmed = Boolean(message.contextTrimmed);
      }
    }
  }
  return turns.map((turn) => (turn.answer ? turn : { ...turn, answer: { status: 'unanswered', content: '', error: null } }));
}

/** Yalnızca tarayıcının bildiği evreler; sunucunun yaptığı iş sayılmaz. */
const LOCAL_PHASES = new Set(['sending', 'streaming', 'stopping']);

/**
 * Yeni evre gelince geride kalan adımlar, sunucunun bildirdiği sırayla; yinelenen iş bir kez yazılır. Bir turda okunan
 * veriler birlikte okunabildiği için o turun adımları (`reading`) ancak okuma bitince tamamlanmış sayılır. Adımlar yalnızca bu
 * oturumda tutulur, kaydedilmez.
 */
function advanceSteps({ phase, topic = null, steps = [], reading = [] }, next = {}) {
  if (!phase || LOCAL_PHASES.has(phase) || (phase === next.phase && topic === (next.topic ?? null))) return { steps, reading };
  const add = (list, step) => (list.some((item) => item.phase === step.phase && item.topic === step.topic) ? list : [...list, step]);
  const step = { phase, topic };
  if (phase === ASSISTANT_STREAM_PHASES.TOOLS && next.phase === phase) return { steps, reading: add(reading, step) };
  return { steps: [...reading, step].reduce(add, steps), reading: [] };
}

/** Yeniden denenebilecek tek tur: son tur, yanıtı tamamlanmamışsa. */
export function retryableTurnKey(turns = []) {
  const last = turns[turns.length - 1];
  return last && last.turnId && RETRYABLE_STATUSES.has(last.answer?.status) ? last.key : null;
}

export function createAssistantController({
  api = assistantApi,
  createId = createUuidV4,
  schedule = defaultSchedule,
  monotonicNow = () => globalThis.performance.now(),
  flushIntervalMs = ASSISTANT_FLUSH_INTERVAL_MS,
  reconciliationDelaysMs = [250, 500, 1000, 2000, 4000, 8000, 10000]
} = {}) {
  let state = initialState();
  const listeners = new Set();
  const runs = new Map();
  let session = 0;
  let viewToken = 0;
  let listToken = 0;
  let readinessToken = 0;
  let readinessLoad = null;
  let runCounter = 0;
  let announcementCounter = 0;
  let viewLoad = null;
  let listLoad = null;
  const loads = new Set();
  const completedVersions = new Map();
  const reconciliations = new Map();
  const viewKeys = new Map();
  const listMutations = new Map();
  let mutationVersion = 0;
  let cancelEvidenceExpiry = null;
  let evidenceExpiryDeadline = null;
  let evidenceExpiryView = null;
  // Ayarlar'daki yanıt ayrıntısı (kabuk bildirir); yalnızca sunum tercihidir, çizim durumunu değiştirmez.
  let answerDetail = DEFAULT_ANSWER_DETAIL;

  const draft = () => {
    const key = `draft:${createId()}`;
    return { key, viewKey: key, id: null, title: ASSISTANT_DEFAULT_TITLE, loading: false, failure: null, turns: [] };
  };
  state.active = draft();

  function clearEvidenceExpiry() {
    cancelEvidenceExpiry?.();
    cancelEvidenceExpiry = null;
    evidenceExpiryDeadline = null;
    evidenceExpiryView = null;
  }

  function pruneActiveEvidenceCards(now = Date.now()) {
    const turns = state.active?.turns;
    if (!turns?.length) return;
    const pruned = pruneEvidenceCards(turns, now, monotonicNow());
    if (pruned === turns) {
      syncEvidenceExpiry();
      return;
    }
    update((current) => (current.active?.turns === turns ? { ...current, active: { ...current.active, turns: pruned } } : current));
  }

  /** En erken kanıt kartı süre sonuna tek zamanlayıcı kurar; kart yoksa veya konuşma değiştiyse iptal eder. */
  function syncEvidenceExpiry() {
    const deadline = earliestEvidenceDeadline(state.active?.turns);
    const view = state.active?.viewKey ?? null;
    if (deadline == null) {
      clearEvidenceExpiry();
      return;
    }
    if (cancelEvidenceExpiry && evidenceExpiryDeadline === deadline && evidenceExpiryView === view) return;
    clearEvidenceExpiry();
    const ownSession = session;
    const ownView = view;
    evidenceExpiryDeadline = deadline;
    evidenceExpiryView = ownView;
    const hostDocument = globalThis.document;
    const hostWindow = globalThis.window;
    const check = () => pruneActiveEvidenceCards();
    const cancelTimer = schedule(() => {
      clearEvidenceExpiry();
      if (ownSession !== session || state.active?.viewKey !== ownView) return;
      check();
    }, Math.ceil(Math.max(0, deadline - monotonicNow())));
    hostDocument?.addEventListener('visibilitychange', check);
    hostWindow?.addEventListener('pageshow', check);
    hostWindow?.addEventListener('focus', check);
    cancelEvidenceExpiry = () => {
      cancelTimer();
      hostDocument?.removeEventListener('visibilitychange', check);
      hostWindow?.removeEventListener('pageshow', check);
      hostWindow?.removeEventListener('focus', check);
    };
  }

  function emit() {
    for (const listener of [...listeners]) listener();
  }

  function update(recipe) {
    const next = recipe(state);
    // Panel düzeyindeki hata yalnızca oturum hatasıdır: gözlenen oturum/yetki geçersizliği geçici kartları hemen siler.
    const changedDraft = next.active?.viewKey !== state.active?.viewKey || next.active?.closed || next.active?.failure || next.status === 'error';
    state = next.includeText && changedDraft ? { ...next, includeText: false } : next;
    if (next.active && (cancelEvidenceExpiry || next.status === 'error')) {
      const turns = pruneEvidenceCards(next.active.turns, next.status === 'error' ? Infinity : Date.now(), monotonicNow());
      if (turns !== next.active.turns) state = { ...state, active: { ...next.active, turns } };
    }
    syncEvidenceExpiry();
    emit();
  }

  function announce(text) {
    announcementCounter += 1;
    return { id: announcementCounter, text };
  }

  function trackLoad() {
    const controller = new AbortController();
    loads.add(controller);
    return {
      signal: controller.signal,
      abort: () => controller.abort(),
      done: () => loads.delete(controller)
    };
  }

  const alive = (run) => runs.get(run.token) === run && run.session === session;

  function withListConversation(current, conversation) {
    if (!conversation?.id) return current;
    listMutations.set(conversation.id, ++mutationVersion);
    const others = current.items.filter((item) => item.id !== conversation.id);
    return { ...current, items: sortConversations([conversation, ...others]) };
  }

  /** Yalnızca üretimin kendi konuşması açıksa onun turunu günceller. */
  function patchTurn(current, run, recipe) {
    if (current.active?.key !== run.key) return current.active;
    return {
      ...current.active,
      messageCount: run.messageCount ?? current.active.messageCount,
      turns: current.active.turns.map((turn) => (turn.key === run.turnKey && turn.answer?.status !== 'complete' ? recipe(turn) : turn))
    };
  }

  function setRunning(current, key, value) {
    const running = { ...current.running };
    if (value) running[key] = value;
    else delete running[key];
    return running;
  }

  function flushText(run) {
    run.cancelFlush?.();
    run.cancelFlush = null;
    const text = run.text;
    update((current) => ({
      ...current,
      active: patchTurn(current, run, (turn) => ({ ...turn, answer: { ...turn.answer, content: text } }))
    }));
  }

  function scheduleFlush(run) {
    if (run.cancelFlush) return;
    run.cancelFlush = schedule(() => {
      run.cancelFlush = null;
      if (alive(run)) flushText(run);
    }, flushIntervalMs);
  }

  function setPhase(run, phase, topic = null) {
    run.phase = phase;
    update((current) => ({
      ...current,
      running: current.running[run.key]?.token === run.token
        ? { ...current.running, [run.key]: { ...current.running[run.key], phase, topic, ...advanceSteps(current.running[run.key], { phase, topic }) } }
        : current.running,
      active: patchTurn(current, run, (turn) => ({ ...turn, answer: { ...turn.answer, status: phase === 'streaming' ? 'streaming' : 'waiting' } }))
    }));
  }

  /** Yeni konuşmanın geçici anahtarı, sunucunun verdiği konuşma kimliğiyle değişir. */
  function rekey(run, conversation) {
    const from = run.key;
    run.key = conversation.id;
    run.conversationId = conversation.id;
    viewKeys.set(conversation.id, run.viewKey);
    update((current) => {
      const running = setRunning(current, from, null);
      running[conversation.id] = { ...current.running[from], token: run.token };
      const active = current.active?.key === from
        ? { ...current.active, key: conversation.id, id: conversation.id, title: conversation.title }
        : current.active;
      return { ...current, running, active };
    });
  }

  function onRunEvent(run, event) {
    if (alive(run) && event.type === ASSISTANT_STREAM_EVENTS.REVISE) {
      // Gösterilen taslak geçersiz (araç çağrısına dönüştü ya da doğrulanamadı):
      // metin kaldırılır, sonraki evre ve metin yeni yanıtın başlangıcıdır.
      run.text = '';
      if (run.stopping) {
        run.stoppedText = '';
        flushText(run);
        return;
      }
      run.cancelFlush?.();
      run.cancelFlush = null;
      setPhase(run, ASSISTANT_STREAM_PHASES.GENERATING);
      flushText(run);
      return;
    }
    if (!alive(run) || (run.stopping && event.type !== ASSISTANT_STREAM_EVENTS.ACCEPTED && event.type !== ASSISTANT_STREAM_EVENTS.DELTA)) return;
    if (event.type === ASSISTANT_STREAM_EVENTS.ACCEPTED) {
      const { conversation, userMessage, context } = event.data;
      run.accepted = true;
      run.rotaData = event.data.rotaData === true;
      run.mode = event.data.mode || run.mode;
      run.messageCount = conversation.messageCount;
      run.userMessageId = userMessage.id;
      run.contextTrimmed = Boolean(context?.trimmed);
      if (run.key !== conversation.id) rekey(run, conversation);
      update((current) => ({
        ...current,
        list: withListConversation(current.list, conversation),
        active: patchTurn(current, run, (turn) => ({
          ...turn,
          user: { id: userMessage.id, content: userMessage.content, createdAt: userMessage.createdAt, pending: false },
          answer: { ...turn.answer, mode: run.mode, rotaData: run.rotaData },
          contextTrimmed: Boolean(context?.trimmed)
        }))
      }));
      if (!run.stopping) setPhase(run, 'accepted');
    } else if (event.type === ASSISTANT_STREAM_EVENTS.STATUS) {
      if (run.phase !== 'streaming') setPhase(run, event.data.phase, event.data.topic || null);
    } else if (event.type === ASSISTANT_STREAM_EVENTS.DELTA) {
      run.text += event.data.text;
      if (run.stopping) return;
      if (run.phase !== 'streaming') {
        setPhase(run, 'streaming');
        flushText(run);
      } else {
        scheduleFlush(run);
      }
    }
  }

  // Kesin silmeden sonra eski akış ve kayıt okuması listeyi yeniden oluşturamaz.
  function invalidateConversations(current, ids) {
    const unread = { ...current.unread };
    const reconciling = { ...current.reconciling };
    const running = { ...current.running };
    for (const id of ids) {
      reconciliations.get(id)?.abort();
      reconciliations.delete(id);
      const run = runs.get(running[id]?.token);
      if (run) {
        runs.delete(run.token);
        run.cancelFlush?.();
        run.controller.abort();
      }
      if (current.active.id === id) cancelViewLoad();
      listMutations.set(id, ++mutationVersion);
      completedVersions.delete(id);
      viewKeys.delete(id);
      delete unread[id];
      delete reconciling[id];
      delete running[id];
    }
    return { unread, reconciling, running };
  }

  function withoutConversation(current, id, local = false) {
    const { list } = current;
    const key = viewKeys.get(id) || id;
    const release = !local && current.active.id !== id;
    return {
      ...invalidateConversations(current, [id]),
      list: { ...list, items: list.items.filter(item => item.id !== id),
        ...(release && { releasedKeys: [...new Set([...(list.releasedKeys || []), key])] }) }
    };
  }

  // Doğrudan bitiş ve kayıt uzlaştırması aynı bildirimi üretir.
  function completion(current, key, message, text) {
    if (current.unread[key] === message.id && message.id) return {};
    const note = finishReasonNote(message.finishReason);
    const announcement = current.active?.key === key ? announce(note || text) : current.announcement;
    if (!message.id || note) return { announcement };
    return {
      completions: current.completions + 1,
      unread: { ...current.unread, [key]: message.id },
      announcement
    };
  }

  function finishRun(run, result) {
    if (!alive(run)) return;
    runs.delete(run.token);
    run.cancelFlush?.();
    const text = run.stopping && !result.ok ? run.stoppedText : run.text;
    completedVersions.set(run.key, (completedVersions.get(run.key) || 0) + 1);
    if (run.stopping && !result.ok) result = { ok: false, code: 'REQUEST_CANCELLED', cancelled: true };
    if (result.ok) {
      const { assistantMessage, conversation } = result.done;
      run.messageCount = conversation.messageCount;
      // ICE: yalnızca bu üretimin doğrulanmış Rota yanıtının geçici kartları; kayıtlı iletiye ya da tarayıcı deposuna yazılmaz.
      const cards = assistantMessage.rotaData === true && !result.done.replayed && !result.done.reconciled
        ? normalizeEvidenceCards(result.done.evidenceCards) : null;
      const receivedAt = Date.now();
      const elapsed = monotonicNow();
      update((current) => {
        const entry = current.running[run.key];
        const active = patchTurn(current, run, (turn) => ({
          ...turn,
          user: { ...turn.user, pending: false },
          answer: {
            ...completedAnswer(assistantMessage, run.mode),
            ...(entry?.token === run.token && { steps: advanceSteps(entry).steps, durationMs: Math.max(0, elapsed - entry.startedTick) }),
            // Sunucunun kayıtlı metni (uzlaştırma ya da kanıta dayalı yanıt) esastır.
            content: typeof assistantMessage.content === 'string' ? assistantMessage.content : text.trim(),
            ...(cards ? { evidenceCards: { value: cards, receivedAt, expiresAt: elapsed + EVIDENCE_CARD_LIMITS.ttlMs } } : {})
          }
        }));
        return {
          ...current,
          running: setRunning(current, run.key, null),
          ...(run.observed && run.observed === assistantMessage.id ? {} : completion(current, run.key, assistantMessage, 'Yanıt tamamlandı.')),
          list: withListConversation(current.list, conversation),
          active: active === current.active ? active : { ...active, turns: pruneEvidenceCards(active.turns, receivedAt, elapsed) }
        };
      });
      return;
    }
    const failure = assistantFailureView(result);
    const sessionFailure = isSessionFailure(result);
    const unaccepted = result.phase === 'request' && !run.accepted;
    const closed = unaccepted && Boolean(run.conversationId) && closesConversation(result);
    const missing = closed && result.code === 'NOT_FOUND';
    if (unaccepted && !failure.retryable && !run.userMessageId && PRE_PERSISTENCE_REJECTIONS.has(String(result.code)) && (run.newTurn || closed)) {
      // Sunucu iletiyi yazmadan reddetti: yerel tur atılır, metin taslağa döner.
      update((current) => ({
        ...current,
        running: setRunning(current, run.key, null),
        status: sessionFailure ? 'error' : current.status,
        failure: sessionFailure ? failure : current.failure,
        ...(missing && withoutConversation(current, run.conversationId)),
        active: current.active?.key === run.key ? {
          ...current.active,
          turns: current.active.turns.filter((turn) => turn.key !== run.turnKey || turn.user.id),
          recoveredDraft: { token: run.token, text: run.content },
          // Oturum hatası panel düzeyinde bir kez gösterilir.
          notice: sessionFailure ? null : failure,
          closed: closed || current.active.closed
        } : current.active,
        announcement: current.active?.key === run.key ? announce(failure.title) : current.announcement
      }));
      return;
    }
    const status = result.cancelled ? 'stopped' : result.partial ? 'interrupted' : 'failed';
    // Yeniden denemenin yeni metin üretmeden biten sonucu önceki kısmi yanıtı silmez.
    const previous = !text && run.previousAnswer?.content ? run.previousAnswer.content : null;
    // Kabul edilmiş ama `done` almadan biten üretimin yanıtı sunucuda yazılmış olabilir:
    // sonraki tur, konuşma sunucuyla uzlaştırılana kadar başlatılmaz.
    const reconcile = Boolean(run.userMessageId) && !sessionFailure && !closed;
    update((current) => ({
      ...current,
      running: setRunning(current, run.key, null),
      reconciling: reconcile ? { ...current.reconciling, [run.key]: run.token } : current.reconciling,
      failure: sessionFailure ? failure : current.failure,
      status: sessionFailure ? 'error' : current.status,
      ...(missing && withoutConversation(current, run.conversationId)),
      active: (() => {
        const active = patchTurn(current, run, (turn) => ({
          ...turn,
          user: { ...turn.user, pending: false },
          answer: {
            ...turn.answer,
            content: previous ?? text,
            rotaData: previous != null ? run.previousAnswer.rotaData === true : (run.stopping ? run.stoppedRotaData : run.rotaData) === true,
            status,
            // Kaydı doğrulanmamış tur (kimliksiz kullanıcı iletisi) her zaman aynı kimlikle yeniden denenebilir.
            error: !turn.user.id && !closed && !sessionFailure ? { ...failure, retryable: true } : failure,
            mode: run.mode
          }
        }));
        return closed && current.active?.key === run.key ? { ...active, closed: true } : active;
      })(),
      announcement: current.active?.key === run.key ? announce(failure.title) : current.announcement
    }));
    if (reconcile) reconcileRun(run, { settled: result.settled === true });
  }

  /**
   * Durdurulan ya da `done` almadan kesilen üretimin sonucunu sunucudan okur:
   * sağlayıcı yanıtı tamamlamış ve sunucu onu kaydetmişse tur tamamlanmış
   * gösterilir. Okuma bitene kadar bu konuşmada yeni tur başlatılmaz. Sunucu
   * turu kendi hata olayıyla bitirdiyse (`settled`) karar verilmiştir: tek başarılı
   * doğrulama okuması yeterlidir, gecikmeli yeniden okuma yalnızca okuma başarısızsa sürer.
   */
  async function reconcileRun(run, { settled = false } = {}) {
    const ownSession = session;
    const key = run.key;
    const load = trackLoad();
    reconciliations.get(key)?.abort();
    const pending = { abort: () => load.abort(), observed: run.observed, userId: run.userMessageId };
    reconciliations.set(key, pending);
    let result = null;
    try {
      for (let attempt = 0; ; attempt += 1) {
        result = await api.loadAssistantConversationRequest(run.conversationId, { signal: load.signal });
        if (ownSession !== session || load.signal.aborted) break;
        const found = result?.ok && result.messages.some((message) => message.role === 'assistant' && message.replyToId === run.userMessageId);
        // Sunucu kararı (settled) tek BAŞARILI okumayla doğrulanır; geçici okuma hatası kayıtlı yanıtı gizlemez.
        if (found || (settled && result?.ok) || result?.code === 'NOT_FOUND' || isSessionFailure(result || {}) || attempt >= reconciliationDelaysMs.length) break;
        await new Promise((resolve) => {
          const finish = () => { clearTimeout(timer); load.signal.removeEventListener('abort', finish); resolve(); };
          const timer = setTimeout(finish, reconciliationDelaysMs[attempt]);
          load.signal.addEventListener('abort', finish, { once: true });
        });
        if (load.signal.aborted) break;
      }
    } catch {
      result = null;
    }
    load.done();
    if (reconciliations.get(key) === pending) reconciliations.delete(key);
    if (ownSession !== session || load.signal.aborted || state.reconciling[key] !== run.token) return;
    const answer = result?.ok
      ? result.messages.find((message) => message.role === 'assistant' && message.replyToId === run.userMessageId)
      : null;
    if (answer) completedVersions.set(key, (completedVersions.get(key) || 0) + 1);
    update((current) => {
      if (current.reconciling[key] !== run.token) return current;
      const reconciling = { ...current.reconciling };
      delete reconciling[key];
      if (!answer) {
        const missing = result?.code === 'NOT_FOUND';
        const sessionFailure = isSessionFailure(result || {});
        if (!missing && !sessionFailure) return { ...current, reconciling };
        const failure = assistantFailureView(result);
        return {
          ...current, reconciling,
          status: sessionFailure ? 'error' : current.status,
          failure: sessionFailure ? failure : current.failure,
          ...(missing && withoutConversation(current, run.conversationId)),
          active: missing && current.active?.key === key ? { ...current.active, loading: false, closed: true, failure } : current.active
        };
      }
      const list = result.conversation ? withListConversation(current.list, result.conversation) : current.list;
      const completed = pending.observed && pending.observed === answer.id ? {} : completion(current, key, answer, 'Yanıt tamamlanmış ve kaydedilmiş.');
      if (current.active?.key !== key) return { ...current, reconciling, list, ...completed };
      return {
        ...current,
        reconciling,
        list,
        active: {
          ...current.active,
          messageCount: result.conversation?.messageCount ?? current.active.messageCount,
          turns: current.active.turns.map((turn) => (turn.key === run.turnKey && turn.answer?.status !== 'complete' ? {
            ...turn,
            answer: completedAnswer(answer, run.mode)
          } : turn))
        },
        ...completed
      };
    });
  }

  function startRun({ content, turnId }) {
    const active = state.active;
    reconciliations.get(active.key)?.abort();
    reconciliations.delete(active.key);
    const existing = active.turns.find((turn) => turn.key === turnId);
    runCounter += 1;
    const run = {
      token: runCounter,
      session,
      key: active.key,
      viewKey: active.viewKey || active.key,
      conversationId: active.id,
      turnId,
      turnKey: turnId,
      newTurn: !existing,
      userMessageId: existing?.user.id || null,
      // Yeniden denemede önceki kısmi yanıt, yeni metin gelene kadar geri alınabilir kalır.
      previousAnswer: existing?.answer?.content ? existing.answer : null,
      content,
      mode: state.mode,
      source: effectiveAssistantSource(state.readiness, state.mode, state.source),
      includeText: state.includeText === true,
      detail: answerDetail,
      controller: new AbortController(),
      text: '',
      phase: 'sending',
      cancelFlush: null
    };
    runs.set(run.token, run);
    update((current) => {
      const exists = current.active.turns.some((turn) => turn.key === turnId);
      const placeholder = { status: 'waiting', content: '', error: null, mode: run.mode };
      const turns = exists
        ? current.active.turns.map((turn) => (turn.key === turnId
          ? { ...turn, user: { ...turn.user, pending: true }, answer: placeholder }
          : turn))
        : [...current.active.turns, {
          key: turnId,
          turnId,
          user: { id: null, content, createdAt: null, pending: true },
          answer: placeholder,
          contextTrimmed: false
        }];
      return {
        ...current,
        // Serbest metin onayı yalnızca bu turundur: gönderimle tüketilir, sonraki tur güvenli varsayılana döner.
        includeText: false,
        running: setRunning(current, run.key, { token: run.token, turnKey: turnId, phase: 'sending', startedAt: Date.now(), startedTick: monotonicNow(), grounded: run.source === 'rota' }),
        reconciling: { ...current.reconciling, [run.key]: undefined },
        active: { ...current.active, turns, recoveredDraft: null, notice: null },
        announcement: announce('İleti gönderildi, yanıt hazırlanıyor.')
      };
    });
    Promise.resolve(api.streamAssistantTurnRequest({
      conversationId: run.conversationId,
      turnId,
      message: content,
      mode: run.mode,
      ...(run.source === 'general' ? { source: run.source } : {}),
      ...(run.source === 'rota' && run.includeText ? { includeText: true } : {}),
      // Yanıt ayrıntısı yalnızca varsayılandan farklıysa gönderilir (sunucu varsayılanı dengeli).
      ...(run.source === 'rota' && run.detail !== DEFAULT_ANSWER_DETAIL ? { detail: run.detail } : {}),
      expectedSequence: active.messageCount || 0,
      signal: run.controller.signal,
      onEvent: (event) => onRunEvent(run, event)
    })).catch(() => ({ ok: false, code: 'PROTOCOL_ERROR', partial: Boolean(run.text) }))
      .then((result) => finishRun(run, result));
    return run;
  }

  /* ── Dışa açık işlemler ─────────────────────────────────────── */

  function canSend({ retry = false } = {}) {
    return state.status === 'ready' && !state.refreshing && !state.failure && Boolean(state.readiness?.available)
      && (retry || (state.active.messageCount || 0) <= (state.readiness?.limits?.maxConversationMessages || ASSISTANT_LIMITS.maxConversationMessages) - 2)
      && !state.active.loading && !state.active.failure && !state.active.closed && !state.running[state.active.key]
      && (retry || !retryableTurnKey(state.active.turns))
      && (retry || !state.reconciling[state.active.key]) && !state.deleting[state.active.id];
  }

  /** Yeni ileti; boş/yalnızca boşluk ve sınırı aşan ileti gönderilmez, çift gönderim engellenir. */
  function send(rawText) {
    const normalized = normalizeAssistantMessage(rawText);
    if (!normalized.ok) return { ok: false, reason: normalized.reason, message: normalized.message };
    if (!canSend()) return { ok: false, reason: 'NOT_READY', message: null };
    if (state.active.turns.some((turn) => !turn.user.id)) {
      return { ok: false, reason: 'TURN_UNCONFIRMED', message: 'Önce son iletiyi yeniden deneyin veya yeni bir konuşma başlatın.' };
    }
    startRun({ content: normalized.value, turnId: createId() });
    return { ok: true };
  }

  /** Yanıtı tamamlanmamış SON turu aynı tur kimliği ve içerikle yeniden dener; ikinci kullanıcı iletisi oluşmaz. */
  function retry(turnKey) {
    if (!canSend({ retry: true }) || retryableTurnKey(state.active.turns) !== turnKey) return { ok: false };
    const turn = state.active.turns.find((item) => item.key === turnKey);
    if (turn.answer?.error?.retryAt > Date.now()) return { ok: false };
    startRun({ content: turn.user.content, turnId: turn.turnId });
    return { ok: true };
  }

  /** Açık konuşmadaki üretimi durdurur; kısmi metin görünür kalır ama kaydedilmez. */
  function stop(key = state.active.key) {
    const entry = state.running[key];
    const run = entry ? runs.get(entry.token) : null;
    if (!run || run.stopping) return false;
    run.stopping = true;
    // Yeni metin gelmeden durdurulan yeniden deneme önceki kısmi yanıtı korur.
    run.stoppedText = run.text || run.previousAnswer?.content || '';
    run.stoppedRotaData = run.text ? run.rotaData === true : run.previousAnswer?.rotaData === true;
    run.cancelFlush?.();
    run.controller.abort();
    const text = run.stoppedText;
    const failure = assistantFailureView({ code: 'REQUEST_CANCELLED' });
    update((current) => ({
      ...current,
      running: setRunning(current, key, { ...current.running[key], phase: 'stopping' }),
      active: patchTurn(current, run, (turn) => ({
        ...turn,
        user: { ...turn.user, pending: false },
        answer: { ...turn.answer, content: text, rotaData: run.stoppedRotaData, status: 'stopped', error: failure, mode: run.mode }
      })),
      announcement: current.active?.key === run.key ? announce('Yanıt durduruldu.') : current.announcement
    }));
    return true;
  }

  function setSource(source) {
    if (!['rota', 'general'].includes(source)) return;
    update((current) => ({ ...current, source, includeText: current.source === source ? current.includeText : false }));
  }

  function setIncludeText(includeText) {
    update((current) => ({ ...current, includeText: includeText === true }));
  }

  function setMode(mode) {
    const available = state.readiness?.modes?.find((item) => item.id === mode)?.available;
    if (!available) return false;
    update((current) => ({ ...current, mode }));
    return true;
  }

  function cancelViewLoad() {
    viewToken += 1;
    viewLoad?.abort();
    viewLoad = null;
  }

  function awaitingAcceptance() {
    return [...runs.values()].some((run) => run.key === state.active.key && !run.accepted);
  }

  function newConversation() {
    if (awaitingAcceptance()) return false;
    cancelViewLoad();
    update((current) => ({ ...current, includeText: false, active: draft() }));
    return true;
  }

  /** Süren üretimin metnini yeniden açılan konuşmanın turuna bağlar. */
  function attachLiveRun(key, turns) {
    const entry = state.running[key];
    const run = entry ? runs.get(entry.token) : null;
    if (!run) return turns;
    const status = run.stopping ? 'stopped' : run.phase === 'streaming' ? 'streaming' : 'waiting';
    const exists = turns.some((turn) => turn.key === run.turnKey);
    const live = (turn) => ({ ...turn, contextTrimmed: Boolean(run.contextTrimmed), answer: turn.answer?.status === 'complete'
      ? turn.answer : { status, content: run.text, rotaData: run.rotaData === true, error: null, mode: run.mode } });
    return exists
      ? turns.map((turn) => (turn.key === run.turnKey ? live(turn) : turn))
      : [...turns, live({ key: run.turnKey, turnId: run.turnId, user: { id: null, content: run.content, createdAt: null, pending: false }, contextTrimmed: false })];
  }

  async function openConversation(conversationId) {
    if (state.deleting[conversationId] || awaitingAcceptance()) return false;
    cancelViewLoad();
    const token = viewToken;
    const ownSession = session;
    const viewKey = viewKeys.get(conversationId) || conversationId;
    const known = state.list.items.find((item) => item.id === conversationId);
    viewKeys.set(conversationId, viewKey);
    update((current) => ({
      ...current,
      includeText: false,
      active: { key: conversationId, viewKey, id: conversationId, title: known?.title || ASSISTANT_DEFAULT_TITLE, loading: true, failure: null, turns: [] }
    }));
    const load = trackLoad();
    viewLoad = load;
    let result;
    let version;
    do {
      version = completedVersions.get(conversationId) || 0;
      result = await api.loadAssistantConversationRequest(conversationId, { signal: load.signal });
      if (token !== viewToken || ownSession !== session) break;
    } while (result.ok && version !== (completedVersions.get(conversationId) || 0));
    load.done();
    if (token !== viewToken || ownSession !== session) return;
    viewLoad = null;
    if (!result.ok) {
      const failure = assistantFailureView(result);
      update((current) => ({
        ...current,
        status: isSessionFailure(result) ? 'error' : current.status,
        failure: isSessionFailure(result) ? failure : current.failure,
        ...(result.code === 'NOT_FOUND' && withoutConversation(current, conversationId)),
        active: { ...current.active, loading: false, failure, closed: result.code === 'NOT_FOUND' }
      }));
      return;
    }
    update((current) => ({
      ...current,
      active: {
        key: conversationId,
        viewKey,
        id: conversationId,
        title: result.conversation.title,
        messageCount: result.conversation.messageCount,
        loading: false,
        failure: null,
        turns: attachLiveRun(conversationId, turnsFromMessages(result.messages))
      }
    }));
  }

  /**
   * İlk sayfa son etkinliğe göre yenilenir. Sunucu `scanCursor` sağlıyorsa
   * "Daha eski" değişmez (CreatedAt, ConversationId) taramasından sürer;
   * böylece UpdatedAt sıçraması satır atlatmaz ve önceki sayfalar yeniden
   * oynatılmaz. Eski/fake istemcilerde scanCursor yoksa önceki köprü davranışı
   * geriye uyumluluk için korunur.
   */
  async function loadList({ more = false } = {}) {
    if (more && (!state.list.nextCursor || state.list.loadingMore)) return;
    listToken += 1;
    const token = listToken;
    const ownSession = session;
    const cursor = more ? state.list.nextCursor : null;
    const scanCursor = more ? state.list.scanCursor : null;
    const boundary = more ? state.list.boundary : null;
    const startedVersion = scanCursor ? state.list.scanVersion ?? mutationVersion : mutationVersion;
    const knownAtStart = new Set(state.list.items.map((item) => item.id));
    listLoad?.abort();
    update((current) => ({ ...current, list: { ...current.list, loading: !more, loadingMore: more, error: null } }));
    const load = trackLoad();
    listLoad = load;
    const current = () => token === listToken && ownSession === session;
    const head = await api.listAssistantConversationsRequest({ cursor: null, signal: load.signal });
    const refreshed = [...(head.conversations || [])];
    let page = head;
    let older = null;
    let nextScanCursor = scanCursor;
    let scanHighWater = more ? state.list.scanHighWater : null;
    const scanStart = head.scanCursor || state.list.scanStart;
    const visited = new Set();
    const freshHeadIds = new Set((head.conversations || []).map((item) => item.id));

    if (more && scanCursor && head.ok) {
      page = null;
      if (scanHighWater && scanStart) {
        const oldHighWater = scanHighWater;
        let newerCursor = scanStart;
        const newerVisited = new Set();
        while (newerCursor && current()) {
          if (newerVisited.has(newerCursor)) { page = { ok: false, code: 'INVALID_RESPONSE' }; break; }
          newerVisited.add(newerCursor);
          page = await api.listAssistantConversationsRequest({ cursor: newerCursor, signal: load.signal });
          if (!page.ok) break;
          const rows = page.conversations || [];
          if (newerCursor === scanStart && rows.length) scanHighWater = rows[0];
          refreshed.push(...rows);
          if (rows.some((item) => (compareText(item.createdAt || '', oldHighWater.createdAt || '')
            || compareText(guidSortKey(item.id), guidSortKey(oldHighWater.id))) <= 0)) break;
          newerCursor = page.nextCursor;
        }
      }
      while ((!page || page.ok) && nextScanCursor && current()) {
        if (visited.has(nextScanCursor)) {
          page = { ok: false, code: 'INVALID_RESPONSE' };
          break;
        }
        visited.add(nextScanCursor);
        page = await api.listAssistantConversationsRequest({ cursor: nextScanCursor, signal: load.signal });
        if (!page.ok) break;
        if (!scanHighWater && page.conversations?.length) scanHighWater = page.conversations[0];
        refreshed.push(...(page.conversations || []));
        const foundNew = page.conversations.some((item) => !knownAtStart.has(item.id) && !freshHeadIds.has(item.id));
        nextScanCursor = page.nextCursor;
        if (foundNew || !nextScanCursor) break;
      }
    } else if (more && boundary && head.ok) {
      const beforeBoundary = (item) => boundary && (compareText(item.updatedAt || '', boundary.updatedAt || '')
        || compareText(guidSortKey(item.id), guidSortKey(boundary.id))) <= 0;
      while (page.ok && page.nextCursor && current() && !page.conversations.some(beforeBoundary)) {
        if (visited.has(page.nextCursor)) {
          page = { ok: false, code: 'INVALID_RESPONSE' };
          break;
        }
        visited.add(page.nextCursor);
        page = await api.listAssistantConversationsRequest({ cursor: page.nextCursor, signal: load.signal });
        refreshed.push(...(page.conversations || []));
      }
      older = page.ok && current()
        ? await api.listAssistantConversationsRequest({ cursor, signal: load.signal })
        : null;
    }

    load.done();
    if (listLoad === load) listLoad = null;
    if (!current()) return;
    const failed = !head.ok ? head : page && !page.ok ? page : older && !older.ok ? older : null;
    if (failed) {
      update((state_) => ({ ...state_, status: isSessionFailure(failed) ? 'error' : state_.status, failure: isSessionFailure(failed) ? assistantFailureView(failed) : state_.failure, list: { ...state_.list, loading: false, loadingMore: false, error: assistantFailureView(failed) } }));
      return;
    }

    update((state_) => {
      const mutated = (id) => (listMutations.get(id) || 0) > startedVersion;
      // Yalnız kesinleşmiş yokluk taslağı serbest bırakır. Eski imleç köprüsü tam tarama değildir.
      const reconcile = (seen, complete) => {
        if (!complete) return { releasedKeys: [], changes: {} };
        const active = state_.active.id;
        const waiting = awaitingAcceptance();
        const known = new Set([...viewKeys.keys(), ...Object.keys(state_.unread), active]);
        const lost = [...known].filter(id => id && !seen.has(id) && !mutated(id)
          && !state_.deleting[id] && !(id === active && (waiting || state_.active.closed)));
        const releasedKeys = lost.filter(id => id !== active).map(id => viewKeys.get(id) || id);
        const changes = lost.length ? invalidateConversations(state_, lost) : {};
        if (lost.includes(active)) {
          changes.active = { ...state_.active, closed: true, loading: false, failure: assistantFailureView({ code: 'NOT_FOUND' }) };
        }
        return { releasedKeys, changes };
      };
      if (more && scanCursor) {
        // Baş sayfanın önbelleği tarama kanıtı değildir. Önceki tarama sayfaları ve taze baş yeterlidir.
        const scanned = new Set(state_.list.scanned);
        for (const item of refreshed.slice(head.conversations?.length ?? 0)) scanned.add(item.id);
        const seen = new Set([...scanned, ...freshHeadIds]);
        const merged = new Map(state_.list.items.filter(item => nextScanCursor || seen.has(item.id) || mutated(item.id))
          .map(item => [item.id, item]));
        for (const item of refreshed) {
          if (!mutated(item.id)) merged.set(item.id, item);
        }
        const { changes, releasedKeys } = reconcile(seen, !nextScanCursor);
        return {
          ...state_, ...changes,
          list: {
            releasedKeys, scanned: nextScanCursor ? [...scanned] : [], scanVersion: startedVersion,
            items: sortConversations([...merged.values()]),
            nextCursor: nextScanCursor,
            scanCursor: nextScanCursor,
            scanStart,
            scanHighWater,
            boundary: state_.list.boundary,
            loaded: true,
            loading: false,
            loadingMore: false,
            error: null
          }
        };
      }

      const beforeBoundary = (item) => boundary && (compareText(item.updatedAt || '', boundary.updatedAt || '')
        || compareText(guidSortKey(item.id), guidSortKey(boundary.id))) <= 0;
      const preserved = state_.list.items.filter((item) => mutated(item.id));
      const seen = new Set(preserved.map((item) => item.id));
      const merged = [...preserved];
      const add = (item) => {
        if (seen.has(item.id) || mutated(item.id)) return;
        seen.add(item.id);
        merged.push(item);
      };
      refreshed.forEach(add);
      if (more && older) {
        older.conversations.forEach(add);
        state_.list.items.filter((item) => beforeBoundary(item) && item.id !== boundary?.id).forEach(add);
      }
      const source = more && older ? older : head;
      const initialScan = !more && typeof head.scanCursor === 'string' ? head.scanCursor : null;
      const { changes, releasedKeys } = reconcile(seen, !more && !initialScan && !head.nextCursor);
      return {
        ...state_, ...changes,
        list: {
          releasedKeys, scanVersion: startedVersion,
          items: sortConversations(merged),
          nextCursor: more ? older?.nextCursor ?? null : initialScan || head.nextCursor,
          scanCursor: more ? null : initialScan,
          scanStart: initialScan,
          scanHighWater: null,
          boundary: source.conversations.at(-1) || state_.list.boundary,
          loaded: true,
          loading: false,
          loadingMore: false,
          error: null
        }
      };
    });
  }

  /**
   * Panel açılırken çağrılır. İlk açılışta hazırlık durumu ve konuşma listesi
   * okunur; Rota AI kullanılamıyorsa her açılışta hazırlık durumu yeniden
   * okunur (ör. kullanıcı Ayarlar'dan anahtar ekledi).
   */
  async function activate({ refresh = false } = {}) {
    // Panel yeniden açıldığında veya sekme uykudan döndüğünde süresi dolmuş kanıt kartları hemen temizlenir.
    pruneActiveEvidenceCards();
    if (!refresh && state.status === 'loading') return;
    if (!refresh && state.status === 'ready' && !state.failure && state.readiness?.available) return;
    const ownSession = session;
    const firstLoad = state.status !== 'ready';
    const token = ++readinessToken;
    readinessLoad?.abort();
    // Önceki oturum reddini yalnız başarılı hazırlık kaldırır. Bu sırada gelen yeni ret önceliklidir.
    const rejected = state.failure?.action === 'reload' ? state.failure : null;
    update((current) => ({ ...current, status: firstLoad && !rejected ? 'loading' : current.status, refreshing: true, failure: rejected }));
    const load = trackLoad();
    readinessLoad = load;
    const listing = (firstLoad || refresh) ? loadList() : Promise.resolve();
    const readiness = await api.loadAssistantReadinessRequest({ signal: load.signal });
    load.done();
    if (ownSession !== session || token !== readinessToken) return;
    readinessLoad = null;
    if (state.failure?.action === 'reload' && (state.failure !== rejected || !readiness.ok)) {
      update(current => ({ ...current, refreshing: false }));
      return;
    }
    if (!readiness.ok) {
      const failure = assistantFailureView(readiness);
      // Çalışan panelin yenilemesi geçici olarak başarısızsa açık konuşma ve
      // süren yanıt görünür kalır; hata bildirim olarak gösterilir. Panel düzeyi
      // hata yalnızca ilk yüklemede ya da oturum hatasında gösterilir.
      update((current) => (firstLoad || isSessionFailure(readiness)
        ? { ...current, status: 'error', refreshing: false, failure }
        : { ...current, refreshing: false, failure, active: { ...current.active, notice: { ...failure, readiness: true } } }));
      return;
    }
    const modes = readiness.assistant.modes;
    update((current) => ({
      ...current,
      status: 'ready',
      refreshing: false,
      failure: null,
      readiness: readiness.assistant,
      mode: modes.find((item) => item.id === current.mode)?.available ? current.mode : modes.find((item) => item.available)?.id || ASSISTANT_MODES.STANDARD,
      active: (() => {
        const notice = current.active.notice?.readiness ? null : current.active.notice;
        const active = notice === current.active.notice ? current.active : { ...current.active, notice };
        return readiness.assistant.available ? reviveCredentialFailures(active) : active;
      })()
    }));
    await listing;
  }

  async function deleteConversation(conversationId, onRelease) {
    if (state.deleting[conversationId] || (state.active.id === conversationId && awaitingAcceptance())) return { ok: false };
    const ownSession = session;
    update((current) => ({ ...current, deleting: { ...current.deleting, [conversationId]: true }, list: { ...current.list, error: null } }));
    const load = trackLoad();
    const result = await api.deleteAssistantConversationRequest(conversationId, { signal: load.signal });
    load.done();
    if (ownSession !== session) return { ok: false };
    const removed = result.ok || result.code === 'NOT_FOUND';
    const failure = removed ? null : assistantFailureView(result);
    const released = viewKeys.get(conversationId) || conversationId;
    // Açık konuşma silinince yerine taslak gelir; kullanıcı Geçmiş listesindeyse orada kalır.
    if (removed && state.active.id === conversationId) {
      cancelViewLoad();
      update((current) => ({ ...current, includeText: false, active: { ...draft(), releasedKey: current.active.viewKey } }));
    }
    update((current) => {
      const deleting = { ...current.deleting };
      delete deleting[conversationId];

      return {
        ...current,
        deleting,
        status: isSessionFailure(result) ? 'error' : current.status,
        failure: isSessionFailure(result) ? failure : current.failure,
        ...(removed ? withoutConversation(current, conversationId, true) : { list: { ...current.list, error: failure } }),
        announcement: removed ? announce('Konuşma silindi.') : announce(failure.title)
      };
    });
    if (removed && state.active.releasedKey !== released) onRelease?.(released);
    return removed ? { ok: true } : { ok: false, failure };
  }

  /** Bütün istekleri keser ve sonraki geç sonuçları geçersiz kılar. */
  function dispose() {
    session += 1;
    clearEvidenceExpiry();
    readinessToken += 1;
    readinessLoad = null;
    viewToken += 1;
    listToken += 1;
    listLoad = null;
    for (const run of runs.values()) {
      run.cancelFlush?.();
      run.controller.abort();
    }
    runs.clear();
    completedVersions.clear();
    viewKeys.clear();
    listMutations.clear();
    for (const controller of loads) controller.abort();
    loads.clear();
    reconciliations.clear();
    viewLoad = null;
    state = { ...initialState(), active: draft() };
    emit();
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    markRead(key, id) {
      if (state.active.key !== key) return;
      const seen = id && state.active.turns.find(turn => turn.answer?.id === id && turn.answer.status === 'complete');
      if (!seen) return;
      const running = runs.get(state.running[key]?.token);
      if (running?.userMessageId && running.userMessageId === seen.user.id) running.observed = id;
      const pending = reconciliations.get(key);
      if (pending && pending.userId === seen.user.id) pending.observed = id;
      if (state.unread[key] !== id) return;
      const unread = { ...state.unread };
      delete unread[key];
      update((current) => ({ ...current, unread }));
    },
    canSend,
    activate,
    send,
    retry,
    stop,
    setMode,
    setSource,
    setIncludeText,
    /** Ayarlar'daki Bilgin yanıt ayrıntısı; sonraki gönderimlerde kullanılır (sunucu ayrıca doğrular). */
    setAnswerDetail(value) { answerDetail = normalizeAnswerDetail(value); },
    newConversation,
    openConversation,
    loadMore: () => loadList({ more: true }),
    refreshList: () => loadList(),
    deleteConversation,
    dispose,
    limits: ASSISTANT_LIMITS
  };
}
