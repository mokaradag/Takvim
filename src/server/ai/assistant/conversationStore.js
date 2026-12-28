import 'server-only';
import { setImmediate } from 'node:timers/promises';
import { taskResultScope } from '../../../domain/ai/requestContract.js';
import { restoredAnalysisContext } from '../../../domain/ai/analysisContext.js';
import { sql } from '../../db/pool.js';
import { evidenceIdFor, normalizeEvidenceSummary } from '../../../domain/ai/evidenceContract.js';
import {
  decodeAuthorizationPopulation, legacyWbsPathEvidence, MAX_ANSWER_INFLATED_POPULATION_BYTES, PAYLOAD_POPULATION_TOOLS, restoreEvidenceData
} from '../tools/evidenceAuthorization.js';
import { TOOL_LIMITS } from '../tools/toolLimits.js';
import {
  AI_CONVERSATION_APPEND_ANSWER_SQL,
  AI_CONVERSATION_APPEND_GROUNDED_ANSWER_SQL,
  AI_CONVERSATION_DELETE_SQL,
  AI_CONVERSATION_EVIDENCE_SQL,
  AI_CONVERSATION_LIST_BEFORE_SQL,
  AI_CONVERSATION_SCAN_SQL,
  AI_CONVERSATION_LIST_SQL,
  AI_CONVERSATION_LOAD_SQL,
  AI_CONVERSATION_PRESENCE_SQL,
  AI_CONVERSATION_PREPARE_TURN_SQL
} from './conversationQueries.js';

/**
 * Rota AI konuşma geçmişinin kalıcılığı (0017).
 *
 * Her sorgu yalnızca çağıranın verdiği güvenilir `@sicil` ile çalışır ve SABİT
 * metinlerden (`conversationQueries.js`) gelir. Kimlikler SQL Server'dan büyük
 * harfle döner; uygulama içinde küçük harfle karşılaştırılır.
 */

const MISSING_TABLE_NUMBER = 208;
const MISSING_COLUMN_NUMBER = 207;
const CONVERSATION_TABLES = ['MR_AiConversations', 'MR_AiConversationMessages'];
/** 0017 tablolarının sütunları; SQL Server "Invalid column name" iletisinde tablo adını vermez. */
const CONVERSATION_COLUMN_NAMES = new Set([
  'ConversationId', 'OwnerSicil', 'Title', 'OriginTurnId', 'CreatedAt', 'UpdatedAt', 'MessageCount',
  'MessageId', 'Sequence', 'Role', 'Content', 'ClientTurnId', 'ReplyToMessageId', 'Mode', 'FinishReason', 'ContextTrimmed', 'ContextOmittedMessages'
]);

function missingConversationTable(entry) {
  return (Number(entry.number) === MISSING_TABLE_NUMBER || /Invalid object name/i.test(String(entry.message || '')))
    && CONVERSATION_TABLES.some((table) => String(entry.message || '').includes(table));
}

function missingConversationColumn(entry) {
  if (Number(entry.number) !== MISSING_COLUMN_NUMBER && !/Invalid column name/i.test(String(entry.message || ''))) return false;
  const match = /['"‘’]([^'"‘’]+)['"‘’]/.exec(String(entry.message || ''));
  return match != null && CONVERSATION_COLUMN_NAMES.has(match[1]);
}

/**
 * 0017 uygulanmamış (ya da yarım uygulanmış) kurulumda konuşma tabloları ya da
 * sütunları yoktur; uygulamanın geri kalanı çalışır. Yalnızca konuşma
 * sorgularının hatası için çağrılır.
 */
export function isMissingConversationSchema(error) {
  const candidates = [error, error?.originalError, error?.originalError?.info, error?.cause, ...(error?.precedingErrors || [])];
  return candidates.some((entry) => entry && (missingConversationTable(entry) || missingConversationColumn(entry)));
}

const SCHEMA_STATE_KEY = Symbol.for('mergen-rota.ai-conversation-schema');

export function conversationSchemaState() {
  return { ...(globalThis[SCHEMA_STATE_KEY] || { ready: null, observedAt: null }) };
}

export function noteConversationSchema(ready) {
  globalThis[SCHEMA_STATE_KEY] = { ready, observedAt: new Date().toISOString() };
}

export function resetConversationSchemaForTests() {
  delete globalThis[SCHEMA_STATE_KEY];
  delete globalThis[EVIDENCE_SCHEMA_STATE_KEY];
}

/* ── Kanıt kaydı (0018) ─────────────────────────────────────── */

const EVIDENCE_SCHEMA_STATE_KEY = Symbol.for('mergen-rota.ai-evidence-schema');
const EVIDENCE_TABLE = 'MR_AiMessageEvidence';

/** 0018'in son gözlemi: `ready` null ise henüz denetlenmedi. */
export function evidenceSchemaState() {
  return { ...(globalThis[EVIDENCE_SCHEMA_STATE_KEY] || { ready: null, observedAt: null }) };
}

export function noteEvidenceSchema(ready, at = new Date()) {
  globalThis[EVIDENCE_SCHEMA_STATE_KEY] = { ready: Boolean(ready), observedAt: at.toISOString(),
    everReady: Boolean(ready) || evidenceSchemaState().everReady === true };
}

/** Kanıt tablosunun yokluğu (0018 geri alınmış ya da yarım uygulanmış kurulum). */
export function isMissingEvidenceSchema(error) {
  const candidates = [error, error?.originalError, error?.originalError?.info, error?.cause, ...(error?.precedingErrors || [])];
  return candidates.some((entry) => entry && (Number(entry.number) === MISSING_TABLE_NUMBER || /Invalid object name/i.test(String(entry.message || '')))
    && String(entry.message || '').includes(EVIDENCE_TABLE));
}

// Bir yanıtta tek konum kaydı vardır. Çelişkili kayıtlar özetleri etkilemeden bağları geçersiz kılar.
function collectPositions(positions, messageId, value) {
  if (value !== undefined) positions.set(messageId, positions.has(messageId) ? null : value);
}

function evidenceByMessage(rows = [], positions = null) {
  const byMessage = new Map();
  for (const row of rows) {
    if (row.Ordinal == null) continue;
    let raw, summary;
    try {
      raw = JSON.parse(String(row.SummaryJson || 'null'));
      summary = normalizeEvidenceSummary(raw);
    } catch {
      summary = null;
    }
    const messageId = idOrNull(row.MessageId);
    if (positions) collectPositions(positions, messageId, summary?.id === evidenceIdFor(row.Ordinal) ? raw.sourcePositions : null);
    if (!summary) continue;
    if (!byMessage.has(messageId)) byMessage.set(messageId, []);
    byMessage.get(messageId).push(summary);
  }
  return byMessage;
}

function isoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function idOrNull(value) {
  return value == null ? null : String(value).toLowerCase();
}

function conversationRow(row) {
  if (!row) return null;
  return {
    id: idOrNull(row.ConversationId),
    title: String(row.Title || ''),
    createdAt: isoOrNull(row.CreatedAt),
    updatedAt: isoOrNull(row.UpdatedAt),
    messageCount: Number(row.MessageCount) || 0
  };
}

function messageRow(row) {
  if (!row) return null;
  const general = ['general_stop', 'general_end_turn', 'general_eos', 'general_stop_sequence', 'general_length', 'general_content_filter'].includes(row.FinishReason);
  return {
    id: idOrNull(row.MessageId),
    sequence: Number(row.Sequence),
    role: row.Role === 'assistant' ? 'assistant' : 'user',
    content: String(row.Content ?? ''),
    turnId: idOrNull(row.ClientTurnId),
    replyToId: idOrNull(row.ReplyToMessageId),
    mode: row.Mode || null,
    finishReason: general ? row.FinishReason.slice('general_'.length) : row.FinishReason || null,
    ...(general ? { source: 'general' } : {}),
    contextTrimmed: row.ContextTrimmed == null ? null : Boolean(row.ContextTrimmed),
    contextOmittedMessages: row.ContextOmittedMessages == null ? null : Number(row.ContextOmittedMessages),
    createdAt: isoOrNull(row.CreatedAt)
  };
}

function sicilRequest(executor, sicil) {
  const request = executor.request();
  request.input('sicil', sql.Int, sicil);
  return request;
}

const recordsetsOf = (result) => result.recordsets || [];
const knownSicilOf = (recordset) => Boolean(recordset?.[0]?.KnownSicil);

/** Son etkinliğe göre sıralı, SINIRLI konuşma listesi (`limit` + 1 satır okunur). */
export async function listConversations(executor, sicil, { limit, before = null, scan = null }) {
  const request = sicilRequest(executor, sicil);
  request.input('limit', sql.Int, limit + 1);
  if (scan) {
    request.input('beforeCreatedAt', sql.DateTime2(3), scan.createdAt ? new Date(scan.createdAt) : null);
    request.input('beforeConversationId', sql.UniqueIdentifier, scan.id || null);
  } else if (before) {
    request.input('beforeUpdatedAt', sql.DateTime2(3), new Date(before.updatedAt));
    request.input('beforeConversationId', sql.UniqueIdentifier, before.id);
  }
  const result = scan
    ? await request.query(AI_CONVERSATION_SCAN_SQL)
    : await request.query(before ? AI_CONVERSATION_LIST_BEFORE_SQL : AI_CONVERSATION_LIST_SQL);
  const [known, rows = []] = recordsetsOf(result);
  const conversations = rows.map(conversationRow);
  return {
    knownSicil: knownSicilOf(known),
    conversations: conversations.slice(0, limit),
    hasMore: conversations.length > limit
  };
}

/** Konuşma ve iletileri sıra numarasına göre; başka Sicil'in konuşması `conversation: null` döner. */
export async function loadConversation(executor, sicil, { conversationId, maxMessages }) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('maxMessages', sql.Int, maxMessages);
  const [known, conversations = [], messages = []] = recordsetsOf(await request.query(AI_CONVERSATION_LOAD_SQL));
  const conversation = conversationRow(conversations[0]);
  return {
    knownSicil: knownSicilOf(known),
    conversation,
    messages: conversation ? messages.map(messageRow).sort((left, right) => left.sequence - right.sequence) : []
  };
}

export async function deleteConversation(executor, sicil, { conversationId }) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  const [[row] = []] = recordsetsOf(await request.query(AI_CONVERSATION_DELETE_SQL));
  return { knownSicil: Boolean(row?.KnownSicil), deleted: Number(row?.Deleted || 0) > 0 };
}

/**
 * Kullanıcı turunu hazırlar; bkz. `AI_CONVERSATION_PREPARE_TURN_SQL`.
 * `content: null` yeniden denemedir (yeni ileti yazılmaz).
 */
export async function prepareConversationTurn(executor, sicil, {
  conversationId, newConversationId, userMessageId, turnId, content, title, maxMessages, historyLimit, expectedSequence = null, readOnly = false
}) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('newConversationId', sql.UniqueIdentifier, newConversationId);
  request.input('userMessageId', sql.UniqueIdentifier, userMessageId);
  request.input('turnId', sql.UniqueIdentifier, turnId);
  request.input('content', sql.NVarChar(sql.MAX), content);
  request.input('title', sql.NVarChar(120), title);
  request.input('maxMessages', sql.Int, maxMessages);
  request.input('historyLimit', sql.Int, historyLimit);
  request.input('readOnly', sql.Bit, readOnly);
  request.input('expectedSequence', sql.Int, expectedSequence);
  const [[state] = [], conversations = [], history = [], turnRows = []] = recordsetsOf(await request.query(AI_CONVERSATION_PREPARE_TURN_SQL));
  const turnMessages = turnRows.map(messageRow);
  return {
    knownSicil: Boolean(state?.KnownSicil),
    outcome: String(state?.PrepareOutcome || 'NOT_FOUND'),
    conversation: conversationRow(conversations[0]),
    turn: state?.TurnMessageId ? {
      message: turnMessages.find((message) => message.role === 'user') || null,
      sequence: Number(state.TurnSequence),
      content: String(state.TurnContent ?? ''),
      latest: Number(state.TurnSequence) === Number(state.LastSequence)
    } : null,
    history: history.map(messageRow).sort((left, right) => left.sequence - right.sequence),
    answer: turnMessages.find((message) => message.role === 'assistant') || null
  };
}

/** Tamamlanmış yanıtı yazar; `persisted: false` yanıtın yazılmadığını söyler (konuşma silinmiş olabilir). */
export async function appendConversationAnswer(executor, sicil, {
  conversationId, messageId, replyToMessageId, content, mode, finishReason, contextTrimmed, contextOmittedMessages
}) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('messageId', sql.UniqueIdentifier, messageId);
  request.input('replyToMessageId', sql.UniqueIdentifier, replyToMessageId);
  request.input('content', sql.NVarChar(sql.MAX), content);
  request.input('mode', sql.VarChar(10), mode);
  request.input('finishReason', sql.VarChar(40), finishReason);
  request.input('contextTrimmed', sql.Bit, Boolean(contextTrimmed));
  request.input('contextOmittedMessages', sql.Int, Math.max(0, Number(contextOmittedMessages) || 0));
  const [[state] = [], conversations = [], messages = []] = recordsetsOf(await request.query(AI_CONVERSATION_APPEND_ANSWER_SQL));
  return {
    knownSicil: Boolean(state?.KnownSicil),
    persisted: Boolean(state?.AnswerPersisted),
    conversation: conversationRow(conversations[0]),
    message: messageRow(messages[0])
  };
}

/**
 * Konuşmadaki yanıtların kanıt özetleri. 0018 yoksa `ready: false` ve boş
 * eşleme döner. Kanıt yükü yalnızca sunucuda güncel varlık yetkisini
 * doğrulamak için okunur; tarayıcıya yalnızca güvenli özet gider.
 */
export async function loadConversationEvidence(executor, sicil, { conversationId, messageId = null, maxEvidence, signal = null }) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('messageId', sql.UniqueIdentifier, messageId);
  request.input('maxEvidence', sql.Int, maxEvidence);
  request.input('maxEvidenceBytes', sql.Int, TOOL_LIMITS.maxHistoryEvidenceBytes);
  let result;
  try {
    result = await request.query(AI_CONVERSATION_EVIDENCE_SQL);
  } catch (error) {
    if (!isMissingEvidenceSchema(error)) throw error;
    return { knownSicil: true, ready: false, byMessage: new Map() };
  }
  const [[state] = [], rows = []] = recordsetsOf(result);
  const presentMessages = state?.EvidenceReady ? new Set(rows.map((row) => idOrNull(row.MessageId))) : undefined;
  const epochsByMessage = new Map();
  const clarificationByMessage = new Map();
  const resultScopeByMessage = new Map();
  const analysisByMessage = new Map();
  const authorizationByMessage = new Map();
  const deferredMessages = new Set();
  const positions = new Map();
  // Çok iletili sayfa ortak bütçeyle sınırlıdır; tek ileti sayfası yalnız o yanıtın yazıcı sözleşmesindeki
  // en büyük açılımını karşılar. Böylece kendi sınırları içinde yazılmış yanıt kalıcı olarak ertelenmez.
  const budget = { remainingBytes: messageId ? MAX_ANSWER_INFLATED_POPULATION_BYTES : TOOL_LIMITS.maxHistoryInflatedBytes };
  // Yeni yanıtlar önce doğrulanır; bir SQL partisi ya da açılım olay döngüsünü tekelinde tutmaz.
  for (const row of [...rows].reverse()) {
    if (row.Ordinal == null) continue;
    await setImmediate();
    signal?.throwIfAborted();
    const id = idOrNull(row.MessageId);
    if (!epochsByMessage.has(id)) epochsByMessage.set(id, []);
    if (!authorizationByMessage.has(id)) authorizationByMessage.set(id, []);
    let stored = {};
    let authorizationEpoch = null;
    let scopedAuthorization = null;
    let taskReferences = null;
    let unverifiable = Boolean(row.EvidenceOmitted);
    let savedPopulation = false;
    let authorizationPopulation = null;
    let legacyFormat = false;
    try {
      // İleti sayfası en çok 12 ayrı, sınırlı veri yükü taşır. Ortak sayfada açılım da bütçeden düşer.
      const raw = JSON.parse(row.EvidenceJson || '{}');
      stored = restoreEvidenceData(raw, messageId ? null : budget);
      unverifiable ||= !messageId && budget.remainingBytes === 0 && raw.dataDeflated != null && stored.data === null;
      // Önceki kayıt biçiminde konumlar kanıt yükündeydi.
      collectPositions(positions, id, stored.sourcePositions);
      authorizationEpoch = stored.authorizationEpoch ?? null;
      scopedAuthorization = stored.scopedAuthorization ?? null;
      const population = stored.authorizationPopulation;
      // Alanı bulunan fakat bozuk/boş nüfus eski kayıt sayılmaz; doğrulanamaz olarak kapalı kalır.
      if (Object.hasOwn(stored, 'authorizationPopulation')) {
        // Geçmişin tamamı görev dizilerine açılmaz; tam çözümleme yalnızca doğrulanan kanıtta yapılır.
        unverifiable ||= decodeAuthorizationPopulation(population, { countOnly: true, budget }) == null;
        if (Object.hasOwn(stored, 'authorizationIdentityPopulation')) {
          unverifiable ||= decodeAuthorizationPopulation(stored.authorizationIdentityPopulation, { countOnly: true, budget }) == null;
        }
        savedPopulation = !unverifiable;
        authorizationPopulation = population;
      } else {
        taskReferences = stored.authorizationReferences ?? null;
        // Nüfus işaretinden önceki kayıt yalnızca yükündeki görevleri taşır.
        unverifiable ||= !PAYLOAD_POPULATION_TOOLS.has(String(row.ToolName || ''));
      }
      // Düğüm kökeni olmayan eski WBS yolu kesin doğrulanamaz; ayrım güncel yetkiden bağımsızdır.
      legacyFormat = legacyWbsPathEvidence(String(row.ToolName || ''), stored);
      unverifiable ||= legacyFormat;
    } catch { authorizationEpoch = null; unverifiable = true; }
    // Toplam sayfa bütçesi kökeni bozmaz; bu ileti kendi sınırlı sayfasında yeniden okunabilir.
    if (row.EvidenceOmitted || unverifiable && budget.remainingBytes === 0) deferredMessages.add(id);
    epochsByMessage.get(id).push(authorizationEpoch);
    authorizationByMessage.get(id).push({ id: `${id}:${row.Ordinal}`, payload: row.EvidenceJson || '{}',
      parsedPayload: stored, authorizationEpoch, scopedAuthorization, taskReferences, unverifiable, legacyFormat, savedPopulation, authorizationPopulation, tool: row.ToolName });
    try {
      const scope = taskResultScope(stored.resultScope);
      if (scope && authorizationEpoch && !unverifiable) resultScopeByMessage.set(id, scope);
    } catch { /* Bozuk sonuç kapsamı kullanılmaz. */ }
    try {
      const context = restoredAnalysisContext(stored.analysisContext, row.SummaryJson);
      if (context && authorizationEpoch && !unverifiable) analysisByMessage.set(id, context);
    } catch { /* Bozuk analiz bağlamı kullanılmaz (takip göndergesizdir). */ }
    try {
      const candidates = stored.clarificationContext;
      if (Array.isArray(candidates)) clarificationByMessage.set(id, [...(clarificationByMessage.get(id) || []), ...candidates].sort((a, b) => a.ordinal - b.ordinal).slice(0, 10));
    } catch { /* Geçersiz açıklama durumu kullanılmaz. */ }
  }
  return {
    knownSicil: Boolean(state?.KnownSicil),
    ready: Boolean(state?.EvidenceReady),
    presentMessages,
    epochsByMessage,
    authorizationByMessage,
    deferredMessages,
    clarificationByMessage,
    resultScopeByMessage,
    analysisByMessage,
    positions,
    byMessage: evidenceByMessage(rows, positions)
  };
}

/**
 * Kanıta dayalı yanıtı ve atıf yaptığı kanıtları tek işlemde yazar. Kanıtlar
 * yalnızca yanıt bu çağrıda eklendiyse yazılır; `evidence` yazılan (ya da
 * tura önceden yazılmış yanıtın) kanıt özetleridir.
 */
export async function appendGroundedConversationAnswer(executor, sicil, {
  conversationId, messageId, replyToMessageId, content, mode, finishReason, contextTrimmed, contextOmittedMessages, evidence = []
}) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('messageId', sql.UniqueIdentifier, messageId);
  request.input('replyToMessageId', sql.UniqueIdentifier, replyToMessageId);
  request.input('content', sql.NVarChar(sql.MAX), content);
  request.input('mode', sql.VarChar(10), mode);
  request.input('finishReason', sql.VarChar(40), finishReason);
  request.input('contextTrimmed', sql.Bit, Boolean(contextTrimmed));
  request.input('contextOmittedMessages', sql.Int, Math.max(0, Number(contextOmittedMessages) || 0));
  request.input('evidence', sql.NVarChar(sql.MAX), JSON.stringify(evidence.map((row) => ({
    ...row,
    // datetime2 dönüşümü saat dilimi işaretsiz ISO 8601 bekler; değer zaten UTC'dir.
    generatedAt: String(row.generatedAt).replace(/Z$/, '')
  }))));
  const [[state] = [], conversations = [], messages = [], evidenceRows = []] = recordsetsOf(
    await request.query(AI_CONVERSATION_APPEND_GROUNDED_ANSWER_SQL)
  );
  const message = messageRow(messages[0]);
  return {
    knownSicil: Boolean(state?.KnownSicil),
    persisted: Boolean(state?.AnswerPersisted),
    inserted: Boolean(state?.AnswerInserted),
    conversation: conversationRow(conversations[0]),
    message,
    evidence: message ? (evidenceByMessage(evidenceRows).get(message.id) || []) : []
  };
}

export async function loadConversationPresence(executor, sicil, { conversationId, messageId = null, maxMessages }) {
  const request = sicilRequest(executor, sicil);
  request.input('conversationId', sql.UniqueIdentifier, conversationId);
  request.input('messageId', sql.UniqueIdentifier, messageId);
  request.input('maxMessages', sql.Int, maxMessages);
  const [rows = [], [state] = []] = recordsetsOf(await request.query(AI_CONVERSATION_PRESENCE_SQL));
  return { knownSicil: Boolean(state?.KnownSicil), conversationPresent: Boolean(state?.ConversationPresent),
    presentMessages: new Set(state?.ConversationPresent ? rows.map((row) => idOrNull(row.MessageId)) : []) };
}
