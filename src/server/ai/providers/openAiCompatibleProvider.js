import 'server-only';
import { randomBytes } from 'node:crypto';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { SEMANTIC_LIMITS } from '../../../domain/ai/semanticContract.js';
import { normalizeTranscript, SPEECH_INPUT } from '../../../domain/ai/speechInput.js';
import { AiError } from '../aiErrors.js';
import {
  AI_STREAM_LIMITS,
  completionContent,
  completionFinishReason,
  createLeadingThinkFilter,
  completionToolCalls,
  primaryChoice,
  readChatCompletionStream,
  reportedReasoningTokens,
  streamInterrupted
} from './openAiCompatibleStream.js';

export { streamInterrupted };

/**
 * OpenAI uyumlu sağlayıcı bağdaştırıcısı (kurum içi yapay zekâ ağ geçidi).
 *
 * Sonuç ya düzgün bir yanıt ya da kararlı bir AiError'dır. Hata yanıtının
 * GÖVDESİ okunmaz (anahtarı ya da istek içeriğini yankılayabilir); karar
 * yalnızca HTTP durumuna dayanır. Bağlantılar Node'un yerleşik `fetch`
 * havuzunda yeniden kullanılır.
 */

const MAX_RESPONSE_BYTES = 1024 * 1024;
/**
 * Akışla toplanan tek belgenin sınırları. Metin, tek JSON yanıtın sınırıyla aynıdır. Ham akış her belirteç için ayrı bir
 * olay taşır (en çok 131.072 belirteç, olay başına birkaç yüz bayt) ve bellekte biriktirilmez.
 */
const DOCUMENT_STREAM_LIMITS = Object.freeze({ maxTextChars: MAX_RESPONSE_BYTES, maxStreamBytes: 64 * 1024 * 1024 });
const MAX_RETRY_AFTER_SECONDS = 300;
/**
 * Sağlayıcının bildirdiği model kimliği bu uzunluğu aşarsa yanıt geçersizdir.
 * Kimlik kısaltılmaz: kısaltılmış bir kimlik yapılandırılan modelle yanlışlıkla
 * eşleşir ve sessiz yönlendirmeyi gizlerdi.
 */
const MAX_REPORTED_MODEL_LENGTH = 512;
/**
 * Bağlantı hiç kurulamadı: istek sağlayıcıya ulaşmadı, yinelemek iş çoğaltmaz.
 * Ad çözümü, yönlendirme/arabirim ve bağlantı kurma hataları bu sınıftadır.
 * Bağlantı kurulduktan SONRA oluşabilen belirsiz hatalar (`ECONNRESET`,
 * `ETIMEDOUT`, `EPIPE`) bilinçli olarak dışarıda kalır.
 */
const CONNECT_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'EADDRNOTAVAIL'
]);
const NETWORK_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,40}$/;
/**
 * Gömme yanıtının okuma sınırı girdi sayısıyla ölçeklenir: her vektör anlamsal
 * sözleşmenin en büyük boyutunda olabilir ve JSON'da bir değer 32 baytı aşmaz
 * (en uzun kayan nokta yazımı 24 karakter, ayraç 2 karakter). Sabit 1 MiB sınırı
 * 4096 boyutlu bir modelin katalog gömmesini reddederdi. Girdi sayısı sözleşmenin
 * en büyük kataloğuyla sınırlanır: bütçe hiçbir istekte 1 MiB + 256 × 256 KiB'ı
 * aşmaz. Gerçek katalog (19 araç) için bütçe ~5,75 MiB, sorgu için 1,25 MiB'tır.
 */
const EMBEDDING_BYTES_PER_VALUE = 32;
const EMBEDDING_BYTES_PER_INPUT = SEMANTIC_LIMITS.maxDimensions * EMBEDDING_BYTES_PER_VALUE;

export function embeddingResponseBudget(inputs, baseBytes = MAX_RESPONSE_BYTES) {
  return baseBytes + Math.min(Math.max(0, inputs), SEMANTIC_LIMITS.maxCatalogueItems) * EMBEDDING_BYTES_PER_INPUT;
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function invalidResponse(reason) {
  return new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details: { reason } });
}

function parseRetryAfter(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - Date.now()) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(MAX_RETRY_AFTER_SECONDS, seconds) * 1000;
}

/** HTTP durumunu kararlı hata koduna indirger. */
export function classifyProviderStatus(status, retryAfterHeader = null) {
  const details = { providerStatus: status };
  if (status === 401) return new AiError(AI_ERROR_CODES.AI_KEY_INVALID, { details });
  if (status === 403) return new AiError(AI_ERROR_CODES.AI_UNAUTHORIZED, { details });
  if (status === 429) {
    return new AiError(AI_ERROR_CODES.AI_RATE_LIMITED, { details, retryAfterMs: parseRetryAfter(retryAfterHeader) });
  }
  if (status === 408 || status === 504) return new AiError(AI_ERROR_CODES.AI_TIMEOUT, { details });
  if (status === 400 || status === 413 || status === 422) return new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details });
  // Bulunamayan uç/model ya da yönlendirme dağıtım yapılandırmasının hatasıdır.
  if (status === 404 || (status >= 300 && status < 400)) return new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details });
  if (status >= 500) return new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE, { details });
  return new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details });
}

function networkCode(error) {
  const code = String(error?.cause?.code || error?.code || '');
  return NETWORK_CODE_PATTERN.test(code) ? code : null;
}

/** Ağ katmanı hatası: yalnızca kararlı sistem kodu taşınır, ileti ve adres taşınmaz. */
export function classifyNetworkFailure(error) {
  const code = networkCode(error);
  return new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE, {
    details: { reason: 'NETWORK', ...(code ? { networkCode: code } : {}) }
  });
}

/** Yalnızca isteğin sağlayıcıya HİÇ ulaşmadığı bağlantı hataları yinelenebilir. */
export function isConnectFailure(error) {
  return error instanceof AiError
    && error.code === AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE
    && CONNECT_FAILURE_CODES.has(error.details?.networkCode);
}

async function discardBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // Gövde zaten kapanmış olabilir.
  }
}

async function readBoundedJson(response, maxBytes, signal, onProgress = null) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(response);
    throw invalidResponse('RESPONSE_TOO_LARGE');
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalidResponse('EMPTY_RESPONSE');
  const chunks = [];
  let total = 0;
  let started = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw invalidResponse('RESPONSE_TOO_LARGE');
      }
      if (!value.byteLength) continue;
      if (onProgress) {
        // İlk nesne başlayana kadar boşluk, bayt sırası işareti veya kalp atışı ilerleme değildir.
        started ||= value.includes('{'.charCodeAt(0));
        if (started && value.some(byte => byte > 32)) onProgress();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof AiError) throw error;
    throw new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE, { details: { reason: 'RESPONSE_INTERRUPTED' } });
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw invalidResponse('MALFORMED_JSON');
  }
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Sağlayıcının bildirdiği model, OLDUĞU GİBİ (kırpılmadan, kısaltılmadan)
 * döner: yapılandırılan modelle karşılaştırma bire bir yapılır. Boş ya da
 * yalnızca boşluktan oluşan değer "bildirilmedi" (`null`) sayılır; aşırı uzun
 * değer yanıtı geçersiz kılar.
 */
function reportedModel(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (value.length > MAX_REPORTED_MODEL_LENGTH) throw invalidResponse('MODEL_ID_TOO_LONG');
  return value;
}

/**
 * Yanıt biçimini doğrular; beklenmeyen biçim sessizce kabul edilmez.
 *
 * Seçeneğin iletisi `assistant` rolünde olmalıdır: isteği yankılayan yanlış
 * yapılandırılmış bir vekilin `user` iletisi model yanıtı sayılmaz.
 */
function assertCompletionMetadata(payload, choice, reason) {
  if ((payload?.model != null && typeof payload.model !== 'string')
    || (choice?.finish_reason != null && typeof choice.finish_reason !== 'string')
    || (payload?.usage != null && (typeof payload.usage !== 'object' || Array.isArray(payload.usage)))
    || ['prompt_tokens', 'completion_tokens', 'total_tokens'].some((key) => payload?.usage?.[key] != null && tokenCount(payload.usage[key]) == null)) {
    throw invalidResponse(reason);
  }
}

function samplingParameters(sampling) {
  if (sampling == null) return {};
  if (typeof sampling !== 'object' || Array.isArray(sampling)) {
    throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'SAMPLING_INVALID' } });
  }
  const temperature = Object.hasOwn(sampling, 'temperature') ? sampling.temperature : undefined;
  const topP = Object.hasOwn(sampling, 'topP') ? sampling.topP : undefined;
  if ((temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2))
    || (topP !== undefined && (!Number.isFinite(topP) || topP <= 0 || topP > 1))) {
    throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'SAMPLING_INVALID' } });
  }
  return { temperature, top_p: topP };
}

/**
 * Rapor belgesi olduğu gibi döner. Yalnızca baştaki `<think>…</think>` bloğu, sohbetteki süzgeçle ayıklanır: aynı model
 * akıl yürütmesini ayrı alan yerine metnin başında gönderebilir ve bu metin belgeye giremez. Kapanmayan blok belge vermez.
 */
function documentCompletion(content) {
  if (!content.trimStart().startsWith('<think>')) return { text: content };
  const think = createLeadingThinkFilter();
  return { text: think.push(content) + think.end(), reasoningReceived: true };
}

function completionMessage(message, streaming, strictDocument) {
  const { content, reasoning } = completionContent(message, streaming ? 'STREAM_EVENT_MALFORMED' : 'INVALID_CONTENT');
  if (strictDocument) {
    // Dizi biçimli içerik de birleştirilmez.
    if (Array.isArray(message.content)) throw invalidResponse('INVALID_CONTENT');
    return { ...documentCompletion(content), ...(reasoning ? { reasoningReceived: true } : {}) };
  }
  const think = createLeadingThinkFilter();
  const text = think.push(content) + think.end();
  return { text, ...(reasoning || think.sawThinking ? { reasoningReceived: true } : {}) };
}

export function parseChatCompletion(payload, { streaming = false, strictDocument = false } = {}) {
  if (payload?.error != null) throw streamInterrupted('STREAM_ERROR_EVENT');
  const choice = Array.isArray(payload?.choices) ? primaryChoice(payload.choices) : null;
  const message = choice?.message;
  if (!message || typeof message !== 'object') throw invalidResponse('MISSING_CHOICE');
  if (message.role !== 'assistant') throw invalidResponse('INVALID_ROLE');
  assertCompletionMetadata(payload, choice, streaming ? 'STREAM_EVENT_MALFORMED' : 'COMPLETION_METADATA_INVALID');
  const reasoningTokens = reportedReasoningTokens(payload.usage);
  return {
    ...completionMessage(message, streaming, strictDocument),
    finishReason: completionFinishReason(choice.finish_reason),
    // Sağlayıcı modeli bildirmediyse `null` kalır; yapılandırılan model yerine konmaz.
    model: reportedModel(payload.model),
    usage: {
      promptTokens: tokenCount(payload.usage?.prompt_tokens),
      completionTokens: tokenCount(payload.usage?.completion_tokens),
      totalTokens: tokenCount(payload.usage?.total_tokens),
      ...(reasoningTokens != null ? { reasoningTokens } : {})
    }
  };
}

function semanticResponseModel(payload, reason) {
  if (payload.model != null && typeof payload.model !== 'string') throw invalidResponse(reason);
  return reportedModel(payload.model);
}

/**
 * OpenAI uyumlu `/embeddings` yanıtı: `{ data: [{ index, embedding }], model }`.
 * Burada yalnızca zarf doğrulanır ve girişler anlamsal sözleşmenin dizin adresli
 * biçimine (`{ index, vector }`) çevrilir. Sayı, dizin, boyut ve sonluluk
 * sözleşmede doğrulanır; değer düzeltilmez, sayıya çevrilmez, sıralanmaz.
 */
export function parseEmbeddingResponse(payload) {
  if (!isRecord(payload) || !Array.isArray(payload.data)) throw invalidResponse('EMBEDDING_RESPONSE_INVALID');
  return {
    model: semanticResponseModel(payload, 'EMBEDDING_RESPONSE_INVALID'),
    embeddings: payload.data.map((entry) => (isRecord(entry) ? { index: entry.index, vector: entry.embedding } : entry))
  };
}

/**
 * Cohere/Jina uyumlu `/rerank` yanıtı: `{ results: [{ index, relevance_score }], model }`.
 * Girişler `{ index, score }` biçimine çevrilir; aday kümesinin bütünlüğü ve
 * skorların sonluluğu anlamsal sözleşmede doğrulanır.
 */
export function parseRerankResponse(payload) {
  if (!isRecord(payload) || !Array.isArray(payload.results)) throw invalidResponse('RERANK_RESPONSE_INVALID');
  return {
    model: semanticResponseModel(payload, 'RERANK_RESPONSE_INVALID'),
    scores: payload.results.map((entry) => (isRecord(entry) ? { index: entry.index, score: entry.relevance_score } : entry))
  };
}

/**
 * OpenAI uyumlu `GET /models` biçimi: `{ data: [{ id }, ...] }`.
 *
 * Liste en az bir BOŞ OLMAYAN model kimliği taşımalıdır: boş liste ya da boş
 * kimlikler kullanılabilir bir uç göstermez. Kimlikler kırpılmadan ve
 * kısaltılmadan, listenin TAMAMI döner (yanıt boyutu zaten sınırlıdır): yalnızca
 * sunucuda, yapılandırılan modelin uçta bulunduğunu BİRE BİR eşleşmeyle
 * doğrulamak için kullanılır; ilk N kayıttan sonraki model de bulunur, uzun bir
 * kimliğin öneki başka bir modelle eşleşmez. Geçersiz biçimde `null` döner.
 */
function modelIdsOf(payload) {
  if (!Array.isArray(payload?.data)) return null;
  if (!payload.data.every((entry) => entry != null && typeof entry === 'object' && typeof entry.id === 'string')) return null;
  const ids = payload.data.map((entry) => entry.id).filter((id) => id.trim().length > 0);
  return ids.length ? ids : null;
}

/**
 * Anahtarın GERÇEKTEN denetlendiğini sınamak için gönderilen denetim anahtarı:
 * rastgele, hiçbir hesaba ait olamayacak bir değer. Uç yalnızca başlığın
 * varlığına bakıp her boş olmayan anahtarı kabul ediyorsa bu anahtarla da
 * model listesini verir; o durumda asıl anahtarın kabulü bir şey kanıtlamaz.
 */
export const AI_CONTROL_KEY_PREFIX = 'mergen-rota-key-check-';

export function createControlApiKey() {
  return `${AI_CONTROL_KEY_PREFIX}${randomBytes(24).toString('base64url')}`;
}

/**
 * OpenAI uyumlu `/audio/transcriptions` yanıtı: `{ text }`. Boş metin geçerlidir (seste konuşma yoktur). En uzun kaydın
 * dökümünü aşan metin, kendini yineleyen model çıktısıdır ve kısaltılmadan reddedilir.
 */
export function parseTranscriptionResponse(payload) {
  if (!isRecord(payload) || typeof payload.text !== 'string') throw invalidResponse('TRANSCRIPTION_RESPONSE_INVALID');
  const text = normalizeTranscript(payload.text);
  if (text.length > SPEECH_INPUT.maxTranscriptChars) throw invalidResponse('TRANSCRIPTION_TOO_LONG');
  return { model: semanticResponseModel(payload, 'TRANSCRIPTION_RESPONSE_INVALID'), text };
}

function requestHeaders(apiKey, { json = false, accept = 'application/json' } = {}) {
  return {
    accept,
    ...(json ? { 'content-type': 'application/json' } : {}),
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
  };
}

function mediaType(response) {
  return String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
}

/**
 * `stream: true` isteğini yok sayıp tek JSON yanıt dönen uyumlu ağ geçidi:
 * ayıklanmış yanıt aynı olay biçimine çevrilir.
 */
async function* completionAsStream(completion, limits, toolCalls = null) {
  const { text, reasoningReceived, finishReason, model, usage } = completion;
  if (text.length > limits.maxTextChars) throw invalidResponse('STREAM_TEXT_TOO_LARGE');
  if (reasoningReceived) yield { type: 'reasoning' };
  if (text) yield { type: 'text', text };
  const done = { type: 'done', finishReason, model, usage };
  if (toolCalls) {
    for (let index = 0; index < toolCalls.started; index += 1) yield { type: 'tool_call_started' };
    done.toolCalls = toolCalls.calls;
  }
  yield done;
}

/** Olay dizisini tek yanıta toplar; yarım kalan akış yanıt vermez. Her anlamlı olay `onProgress` ile bildirilir. */
async function collectCompletion(events, onProgress, strictDocument) {
  const parts = [];
  let reasoningReceived = false;
  for await (const event of events) {
    onProgress();
    if (event.type === 'text') parts.push(event.text);
    else if (event.type === 'reasoning') reasoningReceived = true;
    else if (event.type === 'done') {
      const text = parts.join('');
      return { ...(strictDocument ? documentCompletion(text) : { text }), ...(reasoningReceived ? { reasoningReceived } : {}), finishReason: event.finishReason, model: event.model, usage: event.usage };
    }
  }
  throw streamInterrupted('STREAM_TRUNCATED');
}

/**
 * Sağlayıcıdan bağımsız ileti biçimi → OpenAI uyumlu tel biçimi. Araç çağrısı
 * yapan asistan iletisi `tool_calls`, araç sonucu `role: tool` ve
 * `tool_call_id` taşır. Tel biçimi bu modülün dışına çıkmaz.
 * Araçlı ağ geçidi, ara sistem iletilerini destekleyen şablon gerektirir;
 * sunucu notları başka role taşınmaz ve sabit önekle birleştirilmez.
 */
function wireMessages(messages) {
  return messages.map((message) => {
    if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    if (message.role === 'assistant' && Array.isArray(message.toolCalls) && message.toolCalls.length) {
      return {
        role: 'assistant',
        content: message.content ? message.content : null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: typeof call.name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(call.name.trim())
              ? call.name.trim()
              : 'unknown_tool',
            arguments: typeof call.arguments === 'string' && call.arguments.trim() ? call.arguments : '{}'
          }
        }))
      };
    }
    return { role: message.role, content: message.content };
  });
}

/** `auto`, `none` ya da sunulan araçlardan birinin zorunlu çağrısı (`{ name }` → OpenAI uyumlu adlı işlev seçimi). */
function wireToolChoice(toolChoice, tools, profile) {
  if (toolChoice === 'none') return 'none';
  if (toolChoice?.name && tools.some((tool) => tool.name === toolChoice.name)) {
    // Uyumluluk etkin standart araç profiline aittir; Derin profilinin sözleşmesi değişmez.
    if (profile === 'chat.tools') return 'auto';
    return { type: 'function', function: { name: toolChoice.name } };
  }
  return 'auto';
}

function wireTools(tools) {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters }
  }));
}

export function createOpenAiCompatibleProvider({
  fetchImpl = null,
  maxResponseBytes = MAX_RESPONSE_BYTES,
  streamLimits: overrides = {}
} = {}) {
  const streamLimits = { ...AI_STREAM_LIMITS, ...overrides };
  const documentLimits = {
    ...streamLimits,
    // Belge tek olayda gelebilir. JSON zarfı için 16 KiB pay, görünür metin için ayrı bayt sınırı vardır.
    maxEventChars: Math.min(MAX_RESPONSE_BYTES + 16384, maxResponseBytes + 16384, overrides.maxEventChars ?? Infinity),
    maxTextChars: Math.min(maxResponseBytes, DOCUMENT_STREAM_LIMITS.maxTextChars, overrides.maxTextChars ?? Infinity),
    maxTextBytes: Math.min(maxResponseBytes, overrides.maxTextBytes ?? Infinity),
    maxStreamBytes: Math.min(maxResponseBytes * 64, DOCUMENT_STREAM_LIMITS.maxStreamBytes, overrides.maxStreamBytes ?? Infinity)
  };
  async function send(url, init, signal) {
    try {
      // Yönlendirme izlenmez: anahtar başka bir adrese taşınmamalıdır.
      return await (fetchImpl || globalThis.fetch)(url, { ...init, signal, cache: 'no-store', redirect: 'manual' });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw classifyNetworkFailure(error);
    }
  }

  return {
    kind: 'openai-compatible',

    /**
     * Tek yanıt. `onProgress` verilirse yanıt sağlayıcıdan akışla istenir ve burada toplanır: uzun belgede bağlantı
     * sessiz kalmaz (Node'un `fetch` katmanı 5 dakika bayt gelmeyen isteği keser) ve duran üretim, süren üretimden
     * ayrılır. Sonuç iki yolda da aynı biçimdedir; akışı yok sayıp tek JSON dönen sağlayıcı da kabul edilir.
     */
    async chatCompletion({ baseUrl, apiKey, model, messages, maxOutputTokens = null, sampling = null, strictDocument = false, onProgress = null, signal }) {
      const samplingFields = samplingParameters(sampling);
      const stream = typeof onProgress === 'function';
      const response = await send(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: requestHeaders(apiKey, { json: true, ...(stream ? { accept: 'text/event-stream, application/json' } : {}) }),
        body: JSON.stringify({ model, messages, stream, ...(stream ? { stream_options: { include_usage: true } } : {}), ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {}), ...samplingFields })
      }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      if (!stream || mediaType(response) !== 'text/event-stream') {
        return parseChatCompletion(await readBoundedJson(response, maxResponseBytes, signal, onProgress), { strictDocument });
      }
      return collectCompletion(readChatCompletionStream(response.body, {
        signal, limits: documentLimits, strictDocument
      }), onProgress, strictDocument);
    },

    /**
     * Akışlı sohbet tamamlama.
     *
     * Söz, bağlantı kurulup sağlayıcı BAŞARILI HTTP yanıtı döndürdüğünde
     * `{ events }` ile çözülür; bağlantı hatası ve hata durumu bu noktada
     * sınıflandırılmış hata olarak fırlatılır (kullanıcıya henüz hiçbir metin
     * gitmemiştir). `events` sınırlı, normalleştirilmiş olay dizisidir; sağlayıcı
     * tel biçimi bu modülün dışına çıkmaz. `signal` kesilince bağlantı kapanır.
     */
    async streamChatCompletion({ baseUrl, apiKey, model, messages, maxOutputTokens = null, signal }) {
      const response = await send(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: requestHeaders(apiKey, { json: true, accept: 'text/event-stream' }),
        body: JSON.stringify({ model, messages, stream: true, ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {}) })
      }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      const type = mediaType(response);
      if (type === 'application/json') {
        const payload = await readBoundedJson(response, maxResponseBytes, signal);
        const completion = parseChatCompletion(payload, { streaming: true });
        return { events: completionAsStream(completion, streamLimits) };
      }
      // İçerik türü bildirilmeyen 2xx yanıt da (ör. vekilin varsayılan sayfası) akış değildir.
      if (type !== 'text/event-stream') {
        await discardBody(response);
        throw invalidResponse('STREAM_CONTENT_TYPE');
      }
      return { events: readChatCompletionStream(response.body, { signal, limits: streamLimits }) };
    },

    /**
     * Araç tanımlı akışlı sohbet turu (Rota verisi alan araçları).
     *
     * `streamChatCompletion` ile aynı güvenceler geçerlidir; ek olarak istek
     * sunucunun sabit araç kataloğunu (`tools`) ve seçim kipini (`toolChoice`:
     * `auto` ya da `none`) taşır. İletiler sağlayıcıdan bağımsız biçimdedir
     * (asistanın `toolCalls` alanı, aracın `role: tool` + `toolCallId` yanıtı).
     * Olaylar: `text`, `reasoning`, içerik taşımayan `tool_call_started` ve
     * birleştirilmiş çağrıları taşıyan tek `done`. Bağımsız değişkenler burada
     * çözülmez; doğrulama sunucunun araç kayıt defterinindir.
     */
    async streamToolCompletion({ baseUrl, apiKey, model, profile = null, messages, tools = [], toolChoice = 'auto', maxOutputTokens = null, signal }) {
      const withTools = Array.isArray(tools) && tools.length > 0;
      const response = await send(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: requestHeaders(apiKey, { json: true, accept: 'text/event-stream' }),
        body: JSON.stringify({
          model,
          messages: wireMessages(messages),
          stream: true,
          ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {}),
          ...(withTools ? { tools: wireTools(tools), tool_choice: wireToolChoice(toolChoice, tools, profile) } : {})
        })
      }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      const limits = { ...AI_STREAM_LIMITS, ...streamLimits };
      const type = mediaType(response);
      if (type === 'application/json') {
        const payload = await readBoundedJson(response, maxResponseBytes, signal);
        const completion = parseChatCompletion(payload, { streaming: true });
        const toolCalls = completionToolCalls(primaryChoice(payload.choices).message.tool_calls, limits, ['length', 'content_filter'].includes(completion.finishReason));
        return { events: completionAsStream(completion, limits, toolCalls) };
      }
      if (type !== 'text/event-stream') {
        await discardBody(response);
        throw invalidResponse('STREAM_CONTENT_TYPE');
      }
      return { events: readChatCompletionStream(response.body, { signal, limits, toolCalls: true }) };
    },

    /**
     * Metinlerin gömmesi (`POST /embeddings`). Değerler sayı dizisi olarak
     * istenir (`encoding_format: float`); metin sunucuda hazırlanmış (ön işlemesi
     * uygulanmış) hâliyle gider. `truncateTokens` verilmişse belirteç penceresini
     * aşan girdi uçta belirteçleyicinin varsayılan yönüyle kesilir (E5: sağ).
     * Yön zorlanmaz: vLLM özel belirteçleri belirteçleyici içinde korur. Verilmemişse kesme istenmez
     * ve pencereyi aşan girdiyi uç reddeder. Hata gövdesi okunmaz.
     */
    async embeddings({ baseUrl, apiKey, model, input, truncateTokens = null, signal }) {
      const truncation = truncateTokens == null ? {} : { truncate_prompt_tokens: truncateTokens };
      const response = await send(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: requestHeaders(apiKey, { json: true }),
        body: JSON.stringify({ model, input, encoding_format: 'float', ...truncation })
      }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      return parseEmbeddingResponse(await readBoundedJson(response, embeddingResponseBudget(input.length, maxResponseBytes), signal));
    },

    /**
     * Sınırlı aday kümesinin yeniden sıralanması (`POST /rerank`, Cohere/Jina
     * uyumlu). Her aday için skor istenir (`top_n` = aday sayısı); yanıt yalnızca
     * aday dizinlerine skor verir.
     */
    async rerank({ baseUrl, apiKey, model, query, documents, signal }) {
      const response = await send(`${baseUrl}/rerank`, {
        method: 'POST',
        headers: requestHeaders(apiKey, { json: true }),
        body: JSON.stringify({ model, query, documents, top_n: documents.length })
      }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      return parseRerankResponse(await readBoundedJson(response, maxResponseBytes, signal));
    },

    /**
     * Konuşmanın yazıya çevrilmesi (`POST /audio/transcriptions`). Ses tek dosya olarak bellekten gider, diske yazılmaz.
     * Yalnızca ortak sözleşmenin alanları kullanılır: dosya, model ve konuşma dili. Çok parçalı gövdenin içerik türünü
     * (ayırıcısıyla) `fetch` belirler.
     */
    async transcribe({ baseUrl, apiKey, model, audio, language, signal }) {
      const form = new FormData();
      form.set('file', new Blob([audio], { type: SPEECH_INPUT.mediaType }), 'konusma.wav');
      form.set('model', model);
      form.set('language', language);
      const response = await send(`${baseUrl}/audio/transcriptions`, { method: 'POST', headers: requestHeaders(apiKey), body: form }, signal);
      if (!response.ok) {
        await discardBody(response);
        throw classifyProviderStatus(response.status, response.headers.get('retry-after'));
      }
      return parseTranscriptionResponse(await readBoundedJson(response, maxResponseBytes, signal));
    },

    /**
     * Üretim yapmayan hafif erişim/anahtar denetimi.
     *
     * Hata yanıtında yalnızca HTTP durumu ve `Retry-After` döner; gövde
     * okunmaz. 2xx yanıtı ancak gövde SINIRLI ve boş olmayan geçerli bir model
     * listesiyse kabul edilir: yanlış adrese yönelmiş bir ters vekilin 200
     * dönen HTML sayfası ya da boş liste bir anahtarı "geçerli" gösteremez.
     * Başarılı yanıt, model kimliklerinin tamamını (`models`) da taşır.
     */
    async listModels({ baseUrl, apiKey = null, signal }) {
      const response = await send(`${baseUrl}/models`, { method: 'GET', headers: requestHeaders(apiKey) }, signal);
      if (!response.ok) {
        await discardBody(response);
        return { status: response.status, retryAfter: response.headers.get('retry-after') };
      }
      const models = modelIdsOf(await readBoundedJson(response, maxResponseBytes, signal));
      if (!models) throw invalidResponse('MODEL_LIST_INVALID');
      return { status: response.status, retryAfter: null, models };
    }
  };
}
