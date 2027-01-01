import {
  ASSISTANT_LIMITS,
  ASSISTANT_MAX_NO_PROGRESS_MS,
  ASSISTANT_PROTOCOL_HEADER,
  ASSISTANT_PROTOCOL_VERSION,
  ASSISTANT_STREAM_EVENTS,
  ASSISTANT_STREAM_PHASES,
  ASSISTANT_TOOL_TOPICS,
  isAssistantId,
  isAssistantMode
} from '../../../domain/ai/assistantContract.js';
import { createEventStreamParser } from '../../../domain/ai/eventStreamParser.js';
import { normalizeEvidenceList } from '../../../domain/ai/evidenceContract.js';
import { normalizeEvidenceCards } from '../../../domain/ai/evidenceCards.js';
import { SPEECH_INPUT } from '../../../domain/ai/speechInput.js';
import { publicRotaPath } from '../../../lib/publicPath.js';
import { requestJson } from '../../shared/jsonRequest.js';

/**
 * Rota AI uçlarının istemci sarmalayıcısı.
 *
 * Tarayıcı yalnızca MERGEN Rota sunucusuyla konuşur ve yalnızca Rota akış
 * protokolünü çözer; sağlayıcının tel biçimini hiç görmez. Model adı, profil,
 * Sicil ya da anahtar gönderilmez: tur isteği yalnızca konuşma kimliği, tur
 * kimliği, ileti, kullanıcıya dönük kip ve son görülen ileti sırasını taşır.
 *
 * Her sonuç aynı biçimdedir: başarıda `{ ok: true, ... }`, aksi hâlde
 * `{ ok: false, code, message, reason, retryable, partial, cancelled, ... }`.
 * Beklenen biçimi taşımayan yanıt (ör. vekilin 200 dönen HTML sayfası) başarı
 * sayılmaz.
 */

const BASE = '/api/mergen-rota/ai/assistant';
/** Sunucu 15 sn'de bir canlı tutma gönderir; bu süre boyunca hiç bayt gelmezse bağlantı kopmuş sayılır. */
export const ASSISTANT_STREAM_INACTIVITY_MS = 45000;
/**
 * Üretim ilerleme sınırı: bu süre boyunca hiçbir protokol olayı (evre, metin,
 * `progress`) gelmezse tur takılmış sayılır. Canlı tutma yorumu ilerleme değildir;
 * desteklenen sunucu bütçelerinden uzundur; önce sunucunun hata olayı gelir.
 */
export const ASSISTANT_STREAM_PROGRESS_MS = ASSISTANT_MAX_NO_PROGRESS_MS;
/** Tek olayın istemci üst sınırı (kayıtlı yanıtın yeniden oynatılması tek olaydır). */
const MAX_STREAM_EVENT_CHARS = 1024 * 1024;
/** Sunucu işi kendi süre sınırıyla bitirir; tarayıcı ondan sonra vazgeçer. */
const CLIENT_MARGIN_MS = 5000;
export const ASSISTANT_INVALID_RESPONSE = 'INVALID_RESPONSE';

const KNOWN_EVENTS = new Set(Object.values(ASSISTANT_STREAM_EVENTS));
const KNOWN_PHASES = new Set(Object.values(ASSISTANT_STREAM_PHASES));

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function isConversation(value) {
  return isPlainObject(value) && isAssistantId(value.id) && typeof value.title === 'string'
    && Number.isSafeInteger(value.messageCount) && value.messageCount >= 0
    && isTimestamp(value.updatedAt) && (value.createdAt == null || isTimestamp(value.createdAt));
}

/**
 * İleti ve rolüne özgü bağı: kullanıcı iletisi kendi tur kimliğini, yanıt
 * yanıtladığı kullanıcı iletisini taşır; karşı alan boştur.
 */
function isMessage(value) {
  if (!isPlainObject(value) || !isAssistantId(value.id) || (!Number.isSafeInteger(value.sequence) || value.sequence <= 0)) return false;
  if (value.role === 'user') return isAssistantId(value.turnId) && value.replyToId == null;
  if (value.role === 'assistant') return isAssistantId(value.replyToId) && value.turnId == null;
  return false;
}

function isStoredMessage(value) {
  return isMessage(value) && typeof value.content === 'string';
}

function isReadiness(value) {
  return isPlainObject(value) && typeof value.available === 'boolean' && Array.isArray(value.modes)
    && value.modes.every((mode) => isPlainObject(mode) && isAssistantMode(mode.id) && typeof mode.label === 'string'
      && typeof mode.available === 'boolean')
    && value.available === value.modes.some((mode) => mode.available)
    && isPlainObject(value.limits)
    && Number.isSafeInteger(value.limits.maxMessageChars) && value.limits.maxMessageChars > 0
    && Number.isSafeInteger(value.limits.maxConversationMessages) && value.limits.maxConversationMessages > 0;
}

/** Yazıya çevirme isteğe bağlıdır: tanınmayan bildirim onu kapalı sayar, Bilgin'i kapatmaz. */
export const speechTimeoutMs = (readiness) => (readiness?.speech?.available === true && Number.isSafeInteger(readiness.speech.timeoutMs)
  && readiness.speech.timeoutMs > 0 ? readiness.speech.timeoutMs + CLIENT_MARGIN_MS : null);

const sameId = (left, right) => typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();

async function expectPayload(pending, isValid) {
  const response = await pending;
  if (!response.ok || isValid(response)) return response;
  return { ok: false, code: ASSISTANT_INVALID_RESPONSE, message: null };
}

/* ── JSON uçları ─────────────────────────────────────────────── */

export function loadAssistantReadinessRequest(options = {}) {
  return expectPayload(requestJson(BASE, { method: 'GET' }, options), (response) => isReadiness(response.assistant));
}

export function listAssistantConversationsRequest({ cursor = null, ...options } = {}) {
  const path = cursor ? `${BASE}/conversations/before/${encodeURIComponent(cursor)}` : `${BASE}/conversations`;
  return expectPayload(requestJson(path, { method: 'GET' }, options), (response) => Array.isArray(response.conversations)
    && response.conversations.every(isConversation)
    && (response.nextCursor == null || typeof response.nextCursor === 'string')
    && (response.scanCursor == null || typeof response.scanCursor === 'string'));
}

export async function loadAssistantConversationRequest(conversationId, options = {}) {
  const response = await expectPayload(
    requestJson(`${BASE}/conversations/${encodeURIComponent(conversationId)}`, { method: 'GET' }, options),
    (response) => isConversation(response.conversation) && sameId(response.conversation.id, conversationId)
      && Array.isArray(response.messages) && response.messages.every(isStoredMessage)
  );
  if (!response.ok) return response;
  // Kanıt özetleri akıştaki gibi yalnızca doğrulanmış güvenli künye olarak taşınır.
  return {
    ...response,
    messages: response.messages.map((message) => (message.evidence == null
      ? message
      : { ...message, evidence: normalizeEvidenceList(message.evidence) }))
  };
}

export function deleteAssistantConversationRequest(conversationId, options = {}) {
  return expectPayload(
    requestJson(`${BASE}/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' }, options),
    // Başarı yalnızca İSTENEN konuşmanın silindiğini söyleyen yanıttır.
    (response) => response.deleted === true && sameId(response.conversationId, conversationId)
  );
}

/** Kaydı yazıya çevirir. Metin yalnızca döner: hiçbir konuşmaya yazılmaz ve gönderilmez. */
export function transcribeSpeechRequest(wav, options = {}) {
  return expectPayload(
    requestJson(`${BASE}/transcriptions`, { method: 'POST', headers: { 'content-type': SPEECH_INPUT.mediaType }, body: wav }, options),
    (response) => typeof response.text === 'string'
  );
}

/* ── Akış protokolü ──────────────────────────────────────────── */

class AssistantProtocolError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'AssistantProtocolError';
    this.reason = reason;
  }
}

function interpret({ event, data }) {
  // İleriye uyumluluk: tanınmayan olay yok sayılır.
  if (!KNOWN_EVENTS.has(event)) return null;
  let payload;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new AssistantProtocolError('MALFORMED_EVENT');
  }
  if (!isPlainObject(payload)) throw new AssistantProtocolError('MALFORMED_EVENT');
  switch (event) {
    case ASSISTANT_STREAM_EVENTS.ACCEPTED:
      if (payload.v !== ASSISTANT_PROTOCOL_VERSION) throw new AssistantProtocolError('PROTOCOL_VERSION');
      if (!isConversation(payload.conversation) || (!isStoredMessage(payload.userMessage) || payload.userMessage.role !== 'user')) throw new AssistantProtocolError('MALFORMED_EVENT');
      break;
    case ASSISTANT_STREAM_EVENTS.STATUS:
      if (typeof payload.phase !== 'string') throw new AssistantProtocolError('MALFORMED_EVENT');
      if (!KNOWN_PHASES.has(payload.phase)) return null;
      // Konu yalnızca bilinen veri alanlarından biri olabilir; başka değer gösterilmez.
      if (payload.topic != null && !ASSISTANT_TOOL_TOPICS.includes(payload.topic)) delete payload.topic;
      break;
    case ASSISTANT_STREAM_EVENTS.REVISE:
    case ASSISTANT_STREAM_EVENTS.PROGRESS:
      break;
    case ASSISTANT_STREAM_EVENTS.DELTA:
      if (typeof payload.text !== 'string') throw new AssistantProtocolError('MALFORMED_EVENT');
      break;
    case ASSISTANT_STREAM_EVENTS.DONE:
      if (!isConversation(payload.conversation) || (!isMessage(payload.assistantMessage) || payload.assistantMessage.role !== 'assistant')) throw new AssistantProtocolError('MALFORMED_EVENT');
      // Kanıt özetleri yalnızca doğrulanmış güvenli künye olarak taşınır.
      if (payload.assistantMessage.evidence != null) {
        payload.assistantMessage.evidence = normalizeEvidenceList(payload.assistantMessage.evidence);
      }
      // Geçici kanıt kartları (ICE) isteğe bağlıdır: katı doğrulamadan geçmeyen tanımlayıcı sessizce atılır, yanıt etkilenmez.
      if (payload.evidenceCards != null) {
        const cards = normalizeEvidenceCards(payload.evidenceCards);
        if (cards) payload.evidenceCards = cards;
        else delete payload.evidenceCards;
      }
      break;
    default:
      if (typeof payload.code !== 'string' || typeof payload.message !== 'string') throw new AssistantProtocolError('MALFORMED_EVENT');
  }
  return { type: event, data: payload };
}

/**
 * Rota akış protokolünün çözücüsü (saf; ağdan bağımsız sınanır).
 *
 * `push(text)` doğrulanmış olayları döndürür. Protokol kuralları: ilk olay
 * `accepted` (ya da doğrudan `error`) olmalıdır; `done`/`error`
 * sonlandırıcıdır ve sonrasındaki her şey yok sayılır; yanıt metni üst sınırı
 * aşamaz. Bozuk olay `AssistantProtocolError` fırlatır.
 *
 * Kimlik bağı: `turnId` / `conversationId` verilirse `accepted` isteği açan
 * tura (ve konuşmaya) ait olmalıdır; `done` kabul edilen konuşmanın ve
 * kullanıcı iletisinin yanıtıdır ve bildirdiği kayıtlı yanıt uzunluğu alınan
 * metinle (kalıcılıktaki gibi baş/son boşluk atılarak) aynıdır.
 */
export function createAssistantStreamDecoder({
  maxEventChars = MAX_STREAM_EVENT_CHARS,
  maxAnswerChars = ASSISTANT_LIMITS.maxAnswerChars,
  turnId = null,
  conversationId = null,
  mode = null
} = {}) {
  const parser = createEventStreamParser({ maxEventChars, tooLarge: () => new AssistantProtocolError('EVENT_TOO_LARGE') });
  const state = { accepted: null, terminal: null, answerChars: 0, answer: '', received: 0 };

  function checkAccepted({ conversation, userMessage, mode: acceptedMode, replay }) {
    if (replay !== true && mode != null && acceptedMode !== mode) throw new AssistantProtocolError('MODE_MISMATCH');
    if (turnId != null && !sameId(userMessage.turnId, turnId)) throw new AssistantProtocolError('TURN_MISMATCH');
    if (conversationId != null && !sameId(conversation.id, conversationId)) throw new AssistantProtocolError('CONVERSATION_MISMATCH');
  }

  function checkDone({ conversation, assistantMessage, reconciled }) {
    if (!sameId(conversation.id, state.accepted.conversation.id) || !sameId(assistantMessage.replyToId, state.accepted.userMessage.id)) {
      throw new AssistantProtocolError('TURN_MISMATCH');
    }
    if (!Number.isSafeInteger(assistantMessage.length) || assistantMessage.length < 0) throw new AssistantProtocolError('MALFORMED_EVENT');
    if (reconciled === true && (typeof assistantMessage.content !== 'string' || assistantMessage.content.length > maxAnswerChars)) throw new AssistantProtocolError('MALFORMED_EVENT');
    if (assistantMessage.content != null && (typeof assistantMessage.content !== 'string' || assistantMessage.content.length > maxAnswerChars)) throw new AssistantProtocolError('MALFORMED_EVENT');
    // Sunucu yanıtın kayıtlı metnini de gönderdiyse (kanıta dayalı yol) o metin esastır.
    const answer = typeof assistantMessage.content === 'string' ? assistantMessage.content : state.answer.trim();
    if (assistantMessage.length !== answer.length) throw new AssistantProtocolError('ANSWER_LENGTH_MISMATCH');
  }

  function accept(raw) {
    // Sonlandırıcıdan sonraki her şey (bozuk olay dâhil) okunmadan yok sayılır:
    // sonuç ağ parçalarının nasıl bölündüğüne bağlı olmaz.
    if (state.terminal) return null;
    state.received += 1;
    const event = interpret(raw);
    if (!event) return null;
    const terminal = event.type === ASSISTANT_STREAM_EVENTS.DONE || event.type === ASSISTANT_STREAM_EVENTS.ERROR;
    if (!state.accepted && event.type !== ASSISTANT_STREAM_EVENTS.ACCEPTED && event.type !== ASSISTANT_STREAM_EVENTS.ERROR) {
      throw new AssistantProtocolError('UNEXPECTED_EVENT');
    }
    if (event.type === ASSISTANT_STREAM_EVENTS.ACCEPTED) {
      if (state.accepted) throw new AssistantProtocolError('UNEXPECTED_EVENT');
      checkAccepted(event.data);
      state.accepted = event.data;
    }
    if (event.type === ASSISTANT_STREAM_EVENTS.DELTA) {
      state.answerChars += event.data.text.length;
      if (state.answerChars > maxAnswerChars) throw new AssistantProtocolError('ANSWER_TOO_LARGE');
      state.answer += event.data.text;
    }
    // Gösterilen taslak geçersiz: sonraki metin yanıtın yeni başlangıcıdır.
    if (event.type === ASSISTANT_STREAM_EVENTS.REVISE) {
      state.answer = '';
      state.answerChars = 0;
    }
    if (event.type === ASSISTANT_STREAM_EVENTS.DONE) checkDone(event.data);
    if (terminal) state.terminal = event;
    return event;
  }

  return {
    get terminal() {
      return state.terminal;
    },
    get accepted() {
      return Boolean(state.accepted);
    },
    /** Çözülen protokol olayı sayısı (tanınmayan olay dâhil, yorum satırı hariç): ilerleme gözcüsü için. */
    get received() {
      return state.received;
    },
    push(text) {
      return parser.push(text).map(accept).filter(Boolean);
    },
    /** Akış sonu; sonlandırıcı olay gelmediyse `null` döner (yanıt yarıda kesildi). */
    end() {
      parser.end();
      return state.terminal;
    }
  };
}

function errorFields(body) {
  const error = isPlainObject(body?.error) ? body.error : {};
  const details = isPlainObject(error.details) ? error.details : {};
  return {
    code: typeof error.code === 'string' ? error.code : 'REQUEST_FAILED',
    message: typeof error.message === 'string' ? error.message : null,
    reason: typeof details.reason === 'string' ? details.reason : null,
    retryable: details.retryable === true,
    retryAfterMs: Number.isFinite(details.retryAfterMs) ? details.retryAfterMs : null,
    credentialSource: typeof details.credentialSource === 'string' ? details.credentialSource : null
  };
}

/** Süresini bu kadar aşarak uyanan gözcü, sayfanın beklediğini gösterir (yazdırma penceresi, uykudan dönen bilgisayar). */
const WATCH_LATE_MS = 1000;
/** Bekleyen sayfada biriken veri, akış durmuş sayılmadan önce bu süre içinde okunur. */
const WATCH_WAKE_GRACE_MS = 5000;

/** Veri gelmeyen akışın gözcüsü. Geç uyanan gözcü bir kez kısa süre daha bekler: geçen süre sunucunun değil, sayfanındır. */
function createStallWatch(onStall, limitMs) {
  let timer = null;
  const wait = (ms, woken = false) => {
    const due = performance.now() + ms;
    timer = setTimeout(() => {
      if (!woken && performance.now() - due > WATCH_LATE_MS) wait(WATCH_WAKE_GRACE_MS, true);
      else onStall();
    }, ms);
  };
  const clear = () => clearTimeout(timer);
  return { clear, arm: () => { clear(); wait(limitMs); } };
}

/**
 * Bir turu akış olarak gönderir.
 *
 * `onEvent({ type, data })` her doğrulanmış olay için çağrılır. `signal`
 * (Durdur) kesilince tarayıcı isteği kesilir; sunucu `request.signal` ile
 * sağlayıcıya kadar iptal eder. Sonuç: `{ ok: true, done }` ya da kararlı hata
 * biçimi (`cancelled`: kullanıcı durdurdu; `partial`: metin gelmeye başlamıştı).
 * Sunucudan belirli süre boyunca hiç bayt (canlı tutma dâhil) gelmezse bağlantı
 * kopmuş, canlı tutma sürse de hiçbir protokol olayı gelmezse üretim takılmış
 * sayılır; ikisi de `STREAM_STALLED` ile biter ve istek kesilir.
 */
export async function streamAssistantTurnRequest({
  conversationId = null,
  turnId,
  message = null,
  source = null,
  includeText = false,
  detail = null,
  mode,
  signal = null,
  onEvent = null,
  expectedSequence = null,
  inactivityMs = ASSISTANT_STREAM_INACTIVITY_MS,
  progressMs = ASSISTANT_STREAM_PROGRESS_MS
}) {
  const controller = new AbortController();
  let abortCause = signal?.aborted ? 'caller' : null;
  let stallReason = null;
  let partial = false;
  const abort = (cause) => {
    if (!abortCause) abortCause = cause;
    controller.abort();
  };
  const onCallerAbort = () => abort('caller');
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', onCallerAbort, { once: true });
  const stall = (reason) => {
    stallReason ??= reason;
    abort('stalled');
  };
  const { arm, clear: clearWatchdog } = createStallWatch(() => stall('NO_DATA'), inactivityMs);
  const { arm: armProgress, clear: clearProgressWatchdog } = createStallWatch(() => stall('NO_PROGRESS'), progressMs);
  const cleanup = () => {
    clearWatchdog();
    clearProgressWatchdog();
    signal?.removeEventListener?.('abort', onCallerAbort);
  };
  const failure = (code, extra = {}) => ({
    ok: false, code, message: null, reason: null, retryable: false, partial, cancelled: false, ...extra
  });
  const connectionFailure = () => {
    if (abortCause === 'caller') return failure('REQUEST_CANCELLED', { cancelled: true });
    if (abortCause === 'stalled') return failure('STREAM_STALLED', { retryable: true, reason: stallReason });
    return failure('NETWORK', { retryable: true });
  };

  arm();
  armProgress();
  let response;
  try {
    response = await fetch(publicRotaPath(`${BASE}/turns`), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ conversationId, turnId, message, mode, ...(source == null ? {} : { source }), ...(includeText === true ? { includeText: true } : {}), ...(detail ? { detail } : {}), ...(expectedSequence == null ? {} : { expectedSequence }) }),
      signal: controller.signal
    });
    arm();
    armProgress();
  } catch {
    cleanup();
    return connectionFailure();
  }

  if (!response.ok) {
    let body = null;
    try {
      body = await response.json();
    } catch (error) {
      if (error?.name === 'AbortError') {
        cleanup();
        return connectionFailure();
      }
    }
    cleanup();
    const fields = errorFields(body);
    if (typeof body?.error?.details?.retryable !== 'boolean') {
      fields.retryable = response.status >= 500 || response.status === 429;
    }
    return { ...failure('REQUEST_FAILED'), ...fields, status: response.status, phase: 'request' };
  }

  const type = String(response.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('text/event-stream') || !response.body) {
    response.body?.cancel().catch(() => {});
    cleanup();
    return failure(ASSISTANT_INVALID_RESPONSE, { retryable: true });
  }
  // Protokol sürümü yanıt başlığıyla da bağlanır: doğrudan `error` ile biten
  // (sürüm taşımayan) akış da eski/uyumsuz bir sunucudan kabul edilmez.
  if (response.headers.get(ASSISTANT_PROTOCOL_HEADER) !== String(ASSISTANT_PROTOCOL_VERSION)) {
    response.body.cancel().catch(() => {});
    cleanup();
    return failure('PROTOCOL_ERROR', { reason: 'PROTOCOL_VERSION', retryable: true });
  }

  const reader = response.body.getReader();
  const textDecoder = new TextDecoder('utf-8', { fatal: true });
  const decode = (bytes, options) => {
    try { return textDecoder.decode(bytes, options); } catch { throw new AssistantProtocolError('ENCODING_INVALID'); }
  };
  const decoder = createAssistantStreamDecoder({ turnId, conversationId, mode });
  try {
    while (!decoder.terminal) {
      let step;
      try {
        step = await reader.read();
      } catch {
        return connectionFailure();
      }
      if (step.done) break;
      // Her bayt bağlantının canlı olduğunu, yalnızca çözülen protokol olayı üretimin ilerlediğini gösterir.
      arm();
      const received = decoder.received;
      const events = decoder.push(decode(step.value, { stream: true }));
      if (decoder.received > received) armProgress();
      for (const event of events) {
        if (event.type === ASSISTANT_STREAM_EVENTS.DELTA && event.data.text) partial = true;
        if (event.type === ASSISTANT_STREAM_EVENTS.REVISE) partial = false;
        onEvent?.(event);
      }
    }
    if (!decoder.terminal) {
      for (const event of decoder.push(decode())) onEvent?.(event);
      decoder.end();
    }
  } catch (error) {
    if (!(error instanceof AssistantProtocolError)) throw error;
    abort('protocol');
    return failure('PROTOCOL_ERROR', { reason: error.reason, retryable: true });
  } finally {
    cleanup();
    reader.cancel().catch(() => {});
  }

  const terminal = decoder.terminal;
  if (terminal?.type === ASSISTANT_STREAM_EVENTS.DONE) return { ok: true, done: terminal.data, partial };
  if (terminal?.type === ASSISTANT_STREAM_EVENTS.ERROR) {
    const data = terminal.data;
    return {
      ...failure(data.code),
      message: data.message,
      reason: data.reason ?? null,
      retryable: data.retryable === true,
      retryAfterMs: Number.isFinite(data.retryAfterMs) ? data.retryAfterMs : null,
      credentialSource: data.credentialSource ?? null,
      partial: data.partial === true || partial,
      cancelled: data.code === 'AI_CANCELLED',
      // Sunucunun bu tur için verdiği son karar (kopan bağlantı değil).
      settled: true,
      phase: 'stream'
    };
  }
  if (abortCause) return connectionFailure();
  return failure('STREAM_INTERRUPTED', { retryable: true });
}
