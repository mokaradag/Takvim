import 'server-only';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { createEventStreamParser } from '../../../domain/ai/eventStreamParser.js';
import { AiError } from '../aiErrors.js';

/**
 * OpenAI uyumlu akışlı sohbet yanıtının (Server-Sent Events) SINIRLI çözümü.
 *
 * Ağ parçaları olay sınırlarına denk gelmez: bir satır birden çok parçaya
 * bölünebilir, bir parça birden çok olay taşıyabilir, çok baytlı bir UTF-8
 * karakteri iki parçaya ayrılabilir. Baytlar akış kipindeki tek bir UTF-8
 * çözücüden geçer; satırlar yalnızca YENİ gelen metinde aranır.
 *
 * Bellek sınırlıdır: tamamlanmamış satır ve olay, ham akışın toplamı ve
 * biriken yanıt metni için ayrı üst sınırlar vardır; aşılırsa akış
 * sınıflandırılmış bir hatayla kesilir. Ham parçalar ve olay gövdeleri hiçbir
 * yere yazılmaz: istem ya da yanıt içeriği taşıyabilirler.
 *
 * Sağlayıcının akıl yürütme alanları (`reasoning_content`, `reasoning`) ve
 * yanıtın başındaki `<think>…</think>` bloğu kullanıcıya dönen metne GİRMEZ;
 * yalnızca "düşünüyor" evresi bildirilir.
 */

export const AI_STREAM_LIMITS = Object.freeze({
  /** Tamamlanmamış tek satırın ya da tek olayın en büyük uzunluğu (karakter). */
  maxEventChars: 256 * 1024,
  /** Ham akışın toplam bayt sınırı. */
  maxStreamBytes: 8 * 1024 * 1024,
  /** Kullanıcıya dönen birikmiş yanıt metninin sınırı (karakter). */
  maxTextChars: 64000,
  /** Tek yanıtta kabul edilen en fazla araç çağrısı (fazlası yanıtı geçersiz kılar). */
  maxToolCalls: 16,
  /** Araç adının en büyük uzunluğu. */
  maxToolNameChars: 64,
  /** Tek araç çağrısının bağımsız değişken metni; aşan çağrı "aşırı büyük" işaretlenir, metni saklanmaz. */
  maxToolArgumentChars: 32 * 1024
});

const TOOL_CALL_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

function validToolId(id) {
  return typeof id === 'string' && TOOL_CALL_ID_PATTERN.test(id);
}

const MAX_REPORTED_MODEL_LENGTH = 512;
const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

function invalid(reason) {
  return new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details: { reason } });
}

/** Yanıt başladıktan sonra kesilen akış: sağlayıcı ya da ağ yanıtı tamamlamadı. */
export function streamInterrupted(reason = 'STREAM_INTERRUPTED') {
  return new AiError(AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE, {
    message: 'Yapay zekâ yanıtı tamamlanmadan bağlantı kesildi.',
    details: { reason }
  });
}

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/** Bildirilen sayaç: yoksa `null`; varsa negatif olmayan tam sayı olmalıdır. */
function tokenCount(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw invalid('STREAM_EVENT_MALFORMED');
  return value;
}

/** Bildirilen model: yoksa ya da boşsa `null`; varsa metin olmalı ve sınırı aşmamalıdır. */
function reportedModel(value) {
  if (value == null) return null;
  if (typeof value !== 'string') throw invalid('STREAM_EVENT_MALFORMED');
  if (!value.trim()) return null;
  if (value.length > MAX_REPORTED_MODEL_LENGTH) throw invalid('MODEL_ID_TOO_LONG');
  return value;
}

/**
 * Akıl yürütme belirteci sayısı (`completion_tokens_details.reasoning_tokens`
 * ya da `reasoning_tokens`). Sağlayıcıya özgü ve isteğe bağlıdır: yoksa ya da
 * geçersizse yalnızca tanıda görünmez, yanıtı geçersiz kılmaz.
 */
export function reportedReasoningTokens(usage) {
  if (!isPlainObject(usage)) return null;
  const details = isPlainObject(usage.completion_tokens_details) ? usage.completion_tokens_details : null;
  const value = details?.reasoning_tokens ?? usage.reasoning_tokens;
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Yanıtın seçeneği: `index === 0` olan giriş. Dizin bildirmeyen uyumlu ağ
 * geçitleri için yalnızca İLK giriş dizinsizse o kullanılır; açıkça sıfırdan
 * farklı dizin taşıyan seçenek asıl yanıt sayılmaz.
 */
export function primaryChoice(choices) {
  const indexed = choices.find((entry) => isPlainObject(entry) && entry.index === 0);
  if (indexed) return indexed;
  const first = choices[0];
  if (first == null) return null;
  if (isPlainObject(first) && first.index != null) return null;
  return first;
}

/** Tek JSON ve SSE için aynı bitiş nedenini döndürür. */
export function completionFinishReason(value) {
  const reason = value?.trim().toLowerCase();
  if (!reason) return null;
  if (reason === 'error') throw invalid('COMPLETION_FAILED');
  return reason === 'max_tokens' || reason === 'max_output_tokens' ? 'length' : reason.slice(0, 40);
}

function hasReasoningContent(part, errorReason) {
  if (!['reasoning', 'reasoning_content', 'thinking'].includes(part.type)) return false;
  const fields = [part.text, part[part.type]];
  if (fields.some(value => value != null && typeof value !== 'string')) throw invalid(errorReason);
  return fields.some(value => value?.trim());
}

/** Yalnız açık metin parçaları görünür. Akıl yürütmeden yalnızca varlık bilgisi alınır. */
export function completionContent(message, errorReason = 'STREAM_EVENT_MALFORMED') {
  const hidden = [message?.reasoning_content, message?.reasoning];
  if (hidden.some((value) => value != null && typeof value !== 'string')) throw invalid(errorReason);
  const result = { content: message?.content ?? '', reasoning: hidden.some(value => value?.trim()) };
  if (typeof result.content === 'string') return result;
  if (!Array.isArray(result.content)) throw invalid(errorReason);
  const parts = [];
  for (const part of result.content) {
    if (!isPlainObject(part) || typeof part.type !== 'string') throw invalid(errorReason);
    if (part.type === 'text' || part.type === 'output_text') {
      if (typeof part.text !== 'string') throw invalid(errorReason);
      parts.push(part.text);
    } else if (hasReasoningContent(part, errorReason)) result.reasoning = true;
  }
  result.content = parts.join('');
  return result;
}

/** Sağlayıcı akışının SSE çözücüsü; satır/olay kuralları ortak saf modüldedir. */
export function createSseEventParser({ maxEventChars = AI_STREAM_LIMITS.maxEventChars } = {}) {
  return createEventStreamParser({ maxEventChars, tooLarge: () => invalid('STREAM_EVENT_TOO_LARGE') });
}

/**
 * Yanıtın BAŞINDAKİ `<think>…</think>` bloğunu ayıklar (akıl yürütmeyi metin
 * içinde gönderen modeller). Etiketler parçalar arasında bölünebilir; bellek
 * sınırlıdır (iç içe bloklarda yalnızca derinlik ve olası etiket öneki
 * tutulur). Görünür yanıtın baştaki boşlukları atılır.
 *
 * Baştaki boşluk hiçbir zaman görünmez ve geldiği anda atılır: başlangıçta
 * yalnızca etiketin çözülmemiş öneki tutulur. Eskiden boşluk biriktiriliyor ve
 * her SSE parçasında baştan yeniden taranıyordu; görünür çıktı sınırı devreye
 * girmeden önce paylaşılan olay döngüsünde karesel iş oluşuyordu.
 */
export function createLeadingThinkFilter() {
  let depth = 0;
  let visible = false;
  let sawThinking = false;
  let buffer = '';

  return {
    get sawThinking() { return sawThinking; },
    get thinking() {
      return depth > 0;
    },
    /** Henüz çözülmemiş, tutulan metnin uzunluğu (yalnızca etiket önekleri kadar). */
    get retainedLength() {
      return buffer.length;
    },

    push(text) {
      if (visible) return text;
      const input = buffer + text;
      buffer = '';
      let offset = 0;
      // İlk görünür karaktere kadar art arda blokları tek geçişte atla.
      while (offset < input.length) {
        if (/\s/.test(input[offset])) {
          offset += 1;
        } else if (input.startsWith(THINK_OPEN, offset)) {
          depth += 1;
          offset += THINK_OPEN.length;
        } else if (depth && input.startsWith(THINK_CLOSE, offset)) {
          depth -= 1;
          offset += THINK_CLOSE.length;
        } else if (input[offset] === '<' && input.length - offset < THINK_CLOSE.length
          && (THINK_OPEN.startsWith(input.slice(offset)) || (depth && THINK_CLOSE.startsWith(input.slice(offset))))) {
          buffer = input.slice(offset);
          return '';
        } else if (depth) {
          sawThinking = true;
          offset += 1;
        } else {
          visible = true;
          return input.slice(offset);
        }
      }
      return '';
    },

    /** Akış sonu: yalnızca `<think` önekine benzeyen ama tamamlanmayan baş metin görünürdür. */
    end() {
      if (depth || visible) return '';
      const trimmed = buffer.replace(/^\s+/, '');
      buffer = '';
      visible = true;
      return trimmed;
    }
  };
}

/**
 * Araç çağrısı parçalarını birleştirir. OpenAI uyumlu akışta bir çağrının adı ve
 * JSON bağımsız değişkeni birden çok olaya bölünebilir; aynı yanıtta birden çok
 * çağrı `index` ile ayrılır. Parçalar yalnızca biriktirilir: bağımsız değişken
 * burada ÇÖZÜLMEZ ve çağrı akış tamamlanmadan dışarı verilmez.
 */
function accumulateToolCalls(fragments, state, limits) {
  if (!Array.isArray(fragments)) throw invalid('STREAM_EVENT_MALFORMED');
  let started = 0;
  // Çağrıya yeni kimlik, ad ya da bağımsız değişken ekleyen parça ilerlemedir; yinelenen boş parça değildir.
  let grew = false;
  for (const fragment of fragments) {
    if (!isPlainObject(fragment)) throw invalid('STREAM_EVENT_MALFORMED');
    if (fragment.type != null && fragment.type !== 'function') throw invalid('STREAM_TOOL_CALL_MALFORMED');
    const id = fragment.id == null || fragment.id === '' ? null : fragment.id;
    if (id != null && !validToolId(id)) throw invalid('STREAM_TOOL_CALL_MALFORMED');
    let slot;
    if (Number.isSafeInteger(fragment.index) && fragment.index >= 0) {
      slot = state.toolCalls.find((entry) => entry.index === fragment.index);
    } else if (fragment.index != null) {
      throw invalid('STREAM_TOOL_CALL_MALFORMED');
    } else {
      // Dizin bildirmeyen ağ geçidi: kimlik değişmedikçe son çağrının devamıdır.
      const last = state.toolCalls[state.toolCalls.length - 1];
      slot = last && (id == null || last.id === id) ? last : null;
    }
    if (!slot) {
      if (state.toolCalls.length >= limits.maxToolCalls) throw invalid('STREAM_TOOL_CALLS_TOO_MANY');
      slot = {
        index: Number.isSafeInteger(fragment.index) ? fragment.index : state.toolCalls.length,
        id: null,
        name: '',
        arguments: '',
        oversize: false
      };
      state.toolCalls.push(slot);
      started += 1;
    }
    if (id != null) {
      if (slot.id != null && slot.id !== id) throw invalid('STREAM_TOOL_CALL_MALFORMED');
      if (slot.id == null) grew = true;
      slot.id = id;
    }
    const fn = fragment.function;
    if (fn == null) continue;
    if (!isPlainObject(fn)) throw invalid('STREAM_TOOL_CALL_MALFORMED');
    if (fn.name != null) {
      if (typeof fn.name !== 'string') throw invalid('STREAM_TOOL_CALL_MALFORMED');
      slot.name += fn.name;
      if (fn.name) grew = true;
      if (slot.name.length > limits.maxToolNameChars) throw invalid('STREAM_TOOL_CALL_MALFORMED');
    }
    if (fn.arguments != null) {
      if (typeof fn.arguments !== 'string') throw invalid('STREAM_TOOL_CALL_MALFORMED');
      if (!slot.oversize) {
        if (fn.arguments) grew = true;
        if (slot.arguments.length + fn.arguments.length > limits.maxToolArgumentChars) {
          slot.oversize = true;
          slot.arguments = '';
        } else {
          slot.arguments += fn.arguments;
        }
      }
    }
  }
  return { started, grew: grew || started > 0 };
}

// Tek JSON yanıtında nesne doğrudan gelebilir. Plan dizisini de mevcut şema denetimi reddeder.
function completionArguments(fn, truncated) {
  const args = fn.arguments;
  if (args == null) return '{}';
  if (isPlainObject(args) || (Array.isArray(args) && fn.name === 'rota_plan' && !truncated)) return JSON.stringify(args);
  return args;
}

function completionToolFragment(call, index, truncated) {
  if (!isPlainObject(call)) throw invalid('STREAM_TOOL_CALL_MALFORMED');
  const fn = truncated && call.function == null && (call.type === 'function' || validToolId(call.id)) ? {} : call.function;
  if (!isPlainObject(fn) || (!truncated && typeof fn.name !== 'string')) throw invalid('STREAM_TOOL_CALL_MALFORMED');
  if (call.index != null && (!Number.isSafeInteger(call.index) || call.index < 0)) throw invalid('STREAM_TOOL_CALL_MALFORMED');
  const id = validToolId(call.id) ? call.id : null;
  return { index, id, type: call.type, function: { name: fn.name, arguments: completionArguments(fn, truncated) } };
}

/** Tek JSON yanıtında her dizi öğesi ayrı bir çağrıdır. Kesilen çağrının yalnızca başlangıcı bildirilir. */
export function completionToolCalls(calls, limits, truncated) {
  const result = { started: 0, calls: [] };
  if (calls == null) return result;
  if (!Array.isArray(calls) || calls.length > limits.maxToolCalls) throw invalid('STREAM_TOOL_CALLS_TOO_MANY');
  const state = { toolCalls: [] };
  const fragments = calls.map((call, index) => completionToolFragment(call, index, truncated));
  result.started = accumulateToolCalls(fragments, state, limits).started;
  if (!truncated) result.calls = finalizeToolCalls(state.toolCalls);
  return result;
}

/**
 * Birleştirilmiş çağrılar: kimliği eksik olana kararlı bir kimlik verilir,
 * yinelenen kimlik ayrıştırılır. Adı olmayan çağrı da döner (yürütücü onu
 * tanınmayan araç olarak geri çevirir; model ona yanıt görmelidir).
 */
export function finalizeToolCalls(slots = []) {
  const used = new Set();
  return [...slots].sort((left, right) => left.index - right.index).map((slot, position) => {
    let id = slot.id || `call_${position + 1}`;
    while (used.has(id)) id = `${id}_${position + 1}`;
    used.add(id);
    return { id, name: slot.name.trim(), arguments: slot.arguments, oversize: slot.oversize };
  });
}

/**
 * Tek bir akış olayının yükünü yorumlar. Tanınmayan alanlar zararsızdır ve yok
 * sayılır; beklenen alanların türü yanlışsa olay bozuktur.
 */
function interpretChunk(payload, state) {
  if (!isPlainObject(payload)) throw invalid('STREAM_EVENT_MALFORMED');
  // Bazı ağ geçitleri akış ortasındaki hatayı veri olayı olarak gönderir; gövde okunmaz.
  if (payload.error != null) throw streamInterrupted('STREAM_ERROR_EVENT');
  // Model her olayda doğrulanır; akış ortasında başka bir modele geçiş gizlenmez.
  const model = reportedModel(payload.model);
  if (model != null) {
    if (state.model != null && state.model !== model) throw invalid('MODEL_CHANGED');
    state.model = model;
  }
  // Kullanım yalnızca belirteç sayılarını değiştirirse ilerlemedir; boş ya da yinelenen kullanım nesnesi kalp atışıdır.
  let usage = false;
  if (payload.usage != null) {
    if (!isPlainObject(payload.usage)) throw invalid('STREAM_EVENT_MALFORMED');
    const reasoningTokens = reportedReasoningTokens(payload.usage) ?? state.usage?.reasoningTokens;
    const previous = JSON.stringify(state.usage);
    state.usage = {
      promptTokens: tokenCount(payload.usage.prompt_tokens) ?? state.usage?.promptTokens ?? null,
      completionTokens: tokenCount(payload.usage.completion_tokens) ?? state.usage?.completionTokens ?? null,
      totalTokens: tokenCount(payload.usage.total_tokens) ?? state.usage?.totalTokens ?? null,
      ...(reasoningTokens != null ? { reasoningTokens } : {})
    };
    usage = JSON.stringify(state.usage) !== previous && Object.values(state.usage).some((count) => count != null);
  }
  if (payload.choices == null) return { content: null, reasoning: false, progress: usage };
  if (!Array.isArray(payload.choices)) throw invalid('STREAM_EVENT_MALFORMED');
  const choice = primaryChoice(payload.choices);
  if (choice == null) return { content: null, reasoning: false, progress: usage };
  if (!isPlainObject(choice)) throw invalid('STREAM_EVENT_MALFORMED');
  const delta = choice.delta ?? null;
  if (delta != null && !isPlainObject(delta)) throw invalid('STREAM_EVENT_MALFORMED');
  // İsteği yankılayan bir vekilin `user` iletisi model yanıtı sayılmaz.
  if (delta?.role != null && delta.role !== 'assistant') throw invalid('INVALID_ROLE');
  if (choice.finish_reason != null && typeof choice.finish_reason !== 'string') throw invalid('STREAM_EVENT_MALFORMED');
  const { content, reasoning } = completionContent(delta);
  if (state.strictDocument && Array.isArray(delta?.content)) throw invalid('INVALID_CONTENT');
  const toolFragments = state.collectTools && delta?.tool_calls != null ? delta.tool_calls : null;
  // Bitiş nedeni bildirildikten sonra gelen yanıt metni kabul edilmez (yalnızca kullanım gibi kuyruk olayları).
  if (state.finishReason && (content || reasoning || (Array.isArray(toolFragments) && toolFragments.length))) {
    throw invalid('CONTENT_AFTER_FINISH');
  }
  const { started, grew } = toolFragments == null ? { started: 0, grew: false } : accumulateToolCalls(toolFragments, state, state.limits);
  // Rol ve bitiş nedeni yalnızca ilk kez durum değiştirir; her parçada yinelenmeleri (ör. kalp atışı) ilerleme değildir.
  const firstRole = Boolean(delta?.role) && !state.roleSeen;
  if (delta?.role) state.roleSeen = true;
  const finishReason = completionFinishReason(choice.finish_reason);
  const finished = Boolean(finishReason) && !state.finishReason;
  if (finishReason && state.finishReason && finishReason !== state.finishReason) {
    throw invalid('CONFLICTING_FINISH_REASON');
  }
  if (finished) state.finishReason = finishReason;
  // Üretim ilerlemesi akışın durumunu değiştiren parçadır: ilk rol, metin, akıl yürütme, büyüyen araç çağrısı, ilk bitiş
  // ya da belirteç sayısı. Boş ya da yinelenen parça ilerleme değildir.
  const progress = Boolean(firstRole || content || reasoning || grew || finished || usage);
  return { content, reasoning, started, progress };
}

/**
 * Akışlı yanıtı olay dizisine çevirir: `{ type: 'text', text }`,
 * `{ type: 'reasoning' }`, başka olay üretmeyen anlamlı parça için
 * `{ type: 'progress' }` ve en sonda tek `{ type: 'done', finishReason,
 * model, usage }`. `[DONE]` gelince okuma durur ve bağlantı bırakılır. Akış
 * `[DONE]` ya da bitiş nedeni olmadan biterse yanıt KESİLMİŞTİR.
 *
 * `toolCalls: true` araç çağrılarını da biriktirir: her yeni çağrının ilk
 * parçasında içerik taşımayan `{ type: 'tool_call_started' }` olayı verilir,
 * birleştirilmiş çağrılar yalnızca akış TAMAMLANDIĞINDA `done.toolCalls` içinde
 * döner. Kesilen akışın yarım çağrısı hiçbir zaman dışarı verilmez.
 *
 * `strictDocument: true` içeriği olduğu gibi verir: baştaki `<think>` bloğunu belgeyi toplayan ayıklar, dizi biçimli içerik reddedilir.
 */
export async function* readChatCompletionStream(body, { signal = null, limits = AI_STREAM_LIMITS, toolCalls = false, strictDocument = false } = {}) {
  const reader = body?.getReader?.();
  if (!reader) throw invalid('EMPTY_RESPONSE');
  // Bozuk UTF-8 sessizce U+FFFD'ye çevrilip yanıt olarak saklanmaz.
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const decode = (bytes) => {
    try {
      return decoder.decode(bytes, { stream: true });
    } catch {
      throw invalid('STREAM_ENCODING_INVALID');
    }
  };
  const parser = createSseEventParser({ maxEventChars: limits.maxEventChars });
  const think = createLeadingThinkFilter();
  const state = {
    model: null, usage: null, finishReason: null, roleSeen: false, bytes: 0, textBytes: 0, textChars: 0,
    collectTools: toolCalls === true, toolCalls: [], strictDocument, limits: { ...AI_STREAM_LIMITS, ...limits }
  };
  let completed = false;
  let reasoningSent = false;

  const emit = function* (text, reasoning) {
    if (!reasoningSent && (reasoning || think.sawThinking)) {
      reasoningSent = true;
      yield { type: 'reasoning' };
    }
    if (!text) return;
    if (limits.maxTextBytes != null) {
      // İki olay arasına bölünen çift UTF-8'de iki ikame karakteri değil tek karakterdir.
      const joined = state.highSurrogate && /^[\uDC00-\uDFFF]/u.test(text);
      state.textBytes += Buffer.byteLength(text) - (joined ? 2 : 0);
      state.highSurrogate = /[\uD800-\uDBFF]$/u.test(text);
      if (state.textBytes > limits.maxTextBytes) throw invalid('STREAM_TEXT_TOO_LARGE');
    }
    state.textChars += text.length;
    if (state.textChars > limits.maxTextChars) throw invalid('STREAM_TEXT_TOO_LARGE');
    yield { type: 'text', text };
  };

  function* handle(events) {
    for (const event of events) {
      // Hata olayı, verisi `[DONE]` olsa da hatadır.
      if (event.event === 'error') throw streamInterrupted('STREAM_ERROR_EVENT');
      if (event.data === '[DONE]') {
        completed = true;
        return;
      }
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        throw invalid('STREAM_EVENT_MALFORMED');
      }
      const { content, reasoning, started, progress } = interpretChunk(payload, state);
      let yielded = false;
      for (const item of emit(content == null || strictDocument ? content ?? '' : think.push(content), reasoning)) {
        yielded = true;
        yield item;
      }
      for (let index = 0; index < started; index += 1) {
        yielded = true;
        yield { type: 'tool_call_started' };
      }
      // Görünür olay üretmeyen ilerleme (gizli akıl yürütme, araç bağımsız değişkeni) de bildirilir;
      // SSE yorum satırı ve boş parça canlı tutmadır, ilerleme sayılmaz.
      if (!yielded && progress) yield { type: 'progress' };
    }
  }

  try {
    while (!completed) {
      let step;
      try {
        step = await reader.read();
      } catch {
        if (signal?.aborted) throw signal.reason;
        throw streamInterrupted();
      }
      if (step.done) break;
      state.bytes += step.value.byteLength;
      if (state.bytes > limits.maxStreamBytes) throw invalid('STREAM_TOO_LARGE');
      yield* handle(parser.push(decode(step.value)));
    }
    if (!completed) {
      let tail;
      try {
        tail = decoder.decode();
      } catch {
        // Akış çok baytlı bir karakterin ortasında bitti: yanıt kesilmiştir.
        throw streamInterrupted('STREAM_TRUNCATED');
      }
      yield* handle(parser.push(tail));
      // Son boş satırı göndermeden kapanan akışın bekleyen verisi yalnızca `[DONE]` olabilir.
      if (!completed) {
        const trailing = parser.end({ includeEvent: true });
        if (trailing.event === 'error') throw streamInterrupted('STREAM_ERROR_EVENT');
        if (trailing.data === '[DONE]') completed = true;
        else if (trailing.data != null) throw streamInterrupted('STREAM_TRUNCATED');
      }
      if (!completed && state.finishReason) completed = true;
      if (!completed) throw streamInterrupted('STREAM_TRUNCATED');
    }
    yield* emit(think.end(), false);
    yield state.collectTools
      ? { type: 'done', finishReason: state.finishReason, model: state.model, usage: state.usage,
        toolCalls: ['length', 'content_filter'].includes(state.finishReason) ? [] : finalizeToolCalls(state.toolCalls) }
      : { type: 'done', finishReason: state.finishReason, model: state.model, usage: state.usage };
  } finally {
    // Erken bitişte (DONE, sınır aşımı, iptal) sağlayıcı bağlantısı bırakılır.
    reader.cancel().catch(() => {});
  }
}
