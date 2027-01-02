import 'server-only';
import { AI_CREDENTIAL_SOURCES, AI_CREDENTIAL_VALIDATION } from '../../domain/ai/aiCredentialPolicy.js';
import { AI_ERROR_CODES } from '../../domain/ai/aiErrorCatalog.js';
import {
  AI_CAPABILITIES,
  AI_EMBEDDING_PURPOSES,
  AI_MAX_OUTPUT_TOKENS,
  AI_PROFILES,
  AI_NO_PREPROCESSING,
  isReportWriterProfile,
  resolveModelProfile
} from '../../domain/ai/aiModelRegistry.js';
import { createSemanticCatalogue, semanticToolDefinitions, SEMANTIC_LIMITS } from '../../domain/ai/semanticContract.js';
import { isWithinSqlTransaction } from '../db/pool.js';
import { ServerPersistenceError } from '../errors.js';
import { getTrustedCurrentSicil } from '../identity/currentUserProvider.js';
import { readAiConfig, requireAiAvailable } from './aiConfig.js';
import {
  assertAiDirectoryMember,
  readPersonalCredentialForValidation,
  resolveAiCredential,
  resolveServerAiCredential,
  storeCredentialValidation
} from './aiCredentialService.js';
import {
  AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS,
  createDocumentWatch,
  AI_VALIDATION_TIMEOUT_MS,
  abortableDelay,
  createAiDeadline,
  createProgressWatch,
  raceWithAbort
} from './aiDeadline.js';
import { AiError, isAiError, toAiFailure } from './aiErrors.js';
import { recordAiRequest, recordAiRetry, recordAiStream, recordAiValidation, recordEmptyCompletion, recordProviderCall } from './aiTelemetry.js';
import { loadAiModelRegistry } from './modelRegistryLoader.js';
import { classifyProviderStatus, createControlApiKey, isConnectFailure, streamInterrupted } from './providers/openAiCompatibleProvider.js';
import { TOOL_LIMITS } from './tools/toolLimits.js';
import { getRotaTool, rotaToolNames } from './tools/toolRegistry.js';

/**
 * Yapay zekâ ağ geçidi — alt sistemin TEK yürütme yolu.
 *
 * Sıra şudur: güvenilir Sicil → kurumsal rehber üyeliği (kendi süre sınırıyla
 * ve sınırlı eşzamanlılıkla) → yapılandırma → profil çözümü → kapasite kirası
 * → kimlik bilgisi (kira ALTINDA ve süre sınırıyla) → sağlayıcı. Kira ve süre
 * sınırı her yolda bırakılır. Ağ geçidi açık bir SQL işlemi içinde çalışmayı
 * reddeder; sağlayıcı yanıtı beklenirken hiçbir SQL bağlantısı ya da işlemi
 * tutulmaz. Olağan Rota uçları bu yola hiç girmez.
 */

const MAX_PROVIDER_ATTEMPTS = 2;
const RETRY_BASE_DELAY_MS = 200;
const RETRY_JITTER_MS = 400;
const MIN_ATTEMPT_BUDGET_MS = 1000;
const MAX_MESSAGES = 50;
const MAX_MESSAGE_CHARS = 32 * 1024;
const MESSAGE_ROLES = new Set(['system', 'user', 'assistant']);
/**
 * Araç oturumunun iletileri: geçmiş + yeni soru + araç turlarının çağrıları ve
 * sonuçları. Sağlayıcı her çağrı kimliği için bir sonuç beklediğinden, sınır en
 * kötü durumu (dört araç turu × tek yanıtta 16 çağrı) karşılar.
 */
const MAX_TOOL_SESSION_MESSAGES = 96;
const MAX_TOOL_CALLS_PER_MESSAGE = 16;
const TOOL_MESSAGE_ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const TOOL_CALL_ID = /^[A-Za-z0-9_.:-]{1,160}$/;
/**
 * Ne çağıranın ne de profilin çıktı sınırı verdiği sohbette kullanılan sınır.
 * İstek her zaman bir `max_tokens` taşır: sağlayıcının kendi (bağlamın
 * tamamına varabilen) varsayılanı genel üst sınırı aşamaz.
 */
const DEFAULT_OUTPUT_TOKENS = 1024;
const KNOWN_SOURCES = new Set(Object.values(AI_CREDENTIAL_SOURCES));
/**
 * Sunucuya ait işin kapasite anahtarı: hiçbir güvenilir Sicil bu değeri
 * taşıyamaz (NUL karakteri). Küresel ve model sınırları yine uygulanır;
 * kullanıcının kendi etkin/sıra payı tüketilmez.
 */
const SERVER_WORK_KEY = '\u0000server';

const DEFAULT_KEY_MESSAGES = Object.freeze({
  [AI_ERROR_CODES.AI_KEY_INVALID]: 'Kurumsal yapay zekâ anahtarı reddedildi. Sistem yöneticinize başvurun.',
  [AI_ERROR_CODES.AI_UNAUTHORIZED]: 'Kurumsal yapay zekâ anahtarının bu yeteneğe erişim yetkisi yok. Sistem yöneticinize başvurun.'
});

function assertOutsideSqlTransaction() {
  if (isWithinSqlTransaction()) {
    throw new AiError(AI_ERROR_CODES.AI_INTERNAL_ERROR, { details: { reason: 'SQL_TRANSACTION_ACTIVE' } });
  }
}

// Genel sohbet süzülmüş kısmi metni kendi bitiş nedeni ile gösterebilir. Yapılandırılmış çıktı bunu kullanamaz.
function assertCompletion(final, partialChat = false) {
  if (final.finishReason === 'error' || (final.finishReason === 'content_filter' && !partialChat)) {
    throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details: { reason: 'COMPLETION_FAILED' } });
  }
}

function directoryTimeout() {
  return new ServerPersistenceError(
    'DATABASE_UNAVAILABLE',
    'Kurumsal personel kaynağı süre sınırında yanıt vermedi. Biraz sonra yeniden deneyin.',
    { details: { reason: 'DIRECTORY_PREFLIGHT_TIMEOUT' } }
  );
}

/**
 * Kapasite kirasından önceki iş (ör. dosya kaydının okunması) istemcinin
 * iptalini izler: bağlantısını kesen istemci, alttaki G/Ç iptal edilemese bile
 * hemen `AI_CANCELLED` alır.
 */
async function untilCancelled(work, signal) {
  if (!signal) return work();
  try {
    return await raceWithAbort(work, signal);
  } catch (error) {
    if (signal.aborted) throw new AiError(AI_ERROR_CODES.AI_CANCELLED);
    throw error;
  }
}

/**
 * Görünür çıktı üretmeden biten çağrının İÇERİK TAŞIMAYAN tanısı: bitiş nedeni,
 * bildirilen belirteç sayıları, süreler ve hangi olay türlerinin geldiği.
 */
function emptyCompletionDiagnostics({ final, startedAt, at, firstEventAt, reasoning, reasoningOnly, textChars, toolCalls }) {
  const usage = final?.usage || {};
  const reasoningCount = usage.reasoningTokens ?? null;
  const completionCount = usage.completionTokens ?? null;
  return {
    finishReason: final?.finishReason ?? null,
    usage: {
      input: usage.promptTokens ?? null,
      reasoning: reasoningCount,
      completion: completionCount,
      visible: completionCount != null && reasoningCount != null ? Math.max(0, completionCount - reasoningCount) : null
    },
    toolCalls: toolCalls > 0,
    firstEventMs: firstEventAt == null ? null : Math.max(0, firstEventAt - startedAt),
    providerMs: Math.max(0, at - startedAt),
    reasoningOnly: reasoningOnly ?? (!toolCalls && (Boolean(reasoning) || reasoningCount > 0)),
    reasoningReceived: Boolean(reasoning),
    textReceived: textChars > 0
  };
}

function requireRoute(registry, profile, capability) {
  const resolved = resolveModelProfile(registry, profile);
  if (!resolved.ok) {
    throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, {
      message: 'İstenen yapay zekâ yeteneği yapılandırılmamış.',
      details: { reason: resolved.reason, profile: String(profile ?? '').slice(0, 40) }
    });
  }
  if (!resolved.route.capabilities.includes(capability)) {
    throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'CAPABILITY_MISMATCH', profile } });
  }
  return resolved.route;
}

function requireMessages(messages) {
  const valid = Array.isArray(messages) && messages.length > 0 && messages.length <= MAX_MESSAGES
    && messages.every((message) => MESSAGE_ROLES.has(message?.role)
      && typeof message.content === 'string' && message.content.length <= MAX_MESSAGE_CHARS);
  if (!valid) throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'MESSAGES_INVALID' } });
  return messages.map(({ role, content }) => ({ role, content }));
}

/**
 * Araç oturumunun iletileri: sağlayıcıdan bağımsız biçim doğrulanır ve yalnızca
 * tanınan alanlar sağlayıcıya geçer. Araç sonucu (`role: tool`) bir önceki
 * asistan iletisinin çağrı kimliğine bağlıdır.
 */
function requireToolMessages(messages) {
  const valid = Array.isArray(messages) && messages.length > 0 && messages.length <= MAX_TOOL_SESSION_MESSAGES;
  if (!valid) throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'MESSAGES_INVALID' } });
  return messages.map((message) => {
    const role = message?.role;
    const content = message?.content ?? '';
    if (!TOOL_MESSAGE_ROLES.has(role) || typeof content !== 'string' || content.length > MAX_MESSAGE_CHARS) {
      throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'MESSAGES_INVALID' } });
    }
    if (role === 'tool') {
      if (!TOOL_CALL_ID.test(String(message.toolCallId ?? ''))) {
        throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'MESSAGES_INVALID' } });
      }
      return { role, content, toolCallId: message.toolCallId };
    }
    if (role === 'assistant' && Array.isArray(message.toolCalls) && message.toolCalls.length) {
      if (message.toolCalls.length > MAX_TOOL_CALLS_PER_MESSAGE || !message.toolCalls.every((call) => TOOL_CALL_ID.test(String(call?.id ?? ''))
        && typeof call.name === 'string' && typeof call.arguments === 'string' && call.arguments.length <= MAX_MESSAGE_CHARS)) {
        throw new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason: 'MESSAGES_INVALID' } });
      }
      return { role, content, toolCalls: message.toolCalls.map(({ id, name, arguments: args }) => ({ id, name, arguments: args })) };
    }
    return { role, content };
  });
}

/**
 * İstenen çıktı sınırı. Sağlayıcının belirteçleyicisi bilinmediği için istem
 * uzunluğu TAHMİN edilmez ve bu tahminle kabul/ret ya da bağlam ayırma kararı
 * verilmez: bağlama sığmayan istemi sağlayıcı kendi belirteçleyicisiyle
 * reddeder. Sınır yalnızca KESİN değerlerle daraltılır: çağıranın değeri, profil
 * sınırı, modelin bağlam penceresi ve genel üst sınır. Çağıran da profil de
 * sınır vermediyse sınırlı bir varsayılan kullanılır; istek hiçbir zaman
 * sınırsız gitmez.
 */
export function computeEffectiveOutputTokenLimit(requested, route = {}) {
  const asked = Number.isSafeInteger(requested) && requested > 0 ? requested : null;
  return Math.min(
    asked ?? route?.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS,
    route?.maxOutputTokens ?? Infinity,
    route?.contextTokens ?? Infinity,
    AI_MAX_OUTPUT_TOKENS
  );
}

const outputTokenLimit = computeEffectiveOutputTokenLimit;

/** Anahtar kaynaklı sonuçlar hangi anahtarın reddedildiğini söyler; kurumsal anahtar için kullanıcıya yönlendirme yapılır. */
function annotateCredentialFailure(failure, source) {
  if (!(failure instanceof AiError) || !source) return failure;
  if (![AI_ERROR_CODES.AI_KEY_INVALID, AI_ERROR_CODES.AI_UNAUTHORIZED, AI_ERROR_CODES.AI_RATE_LIMITED].includes(failure.code)) {
    return failure;
  }
  failure.details = { ...failure.details, credentialSource: source };
  if (source === AI_CREDENTIAL_SOURCES.DEFAULT && DEFAULT_KEY_MESSAGES[failure.code]) {
    failure.message = DEFAULT_KEY_MESSAGES[failure.code];
  }
  return failure;
}

/** Kimlik bilgisi çözülemeden düşen istek (anahtar yok, okunamıyor) kaynağını hatadan alır. */
function failureSource(failure) {
  const source = failure?.details?.credentialSource;
  return KNOWN_SOURCES.has(source) ? source : null;
}

function isServiceFailure(error) {
  return error instanceof AiError ? error.serviceFailure : Number(error?.status) >= 500;
}

/**
 * Sağlayıcı sonucunun PAYLAŞILAN sağlığı anlatıp anlatmadığı.
 *
 * Kurumsal anahtarın reddi (401/403) herkesi etkiler: sağlık hatasıdır.
 * Kişisel anahtarın oran sınırı yalnızca o anahtarı anlatır: sağlık hatası
 * değildir. Öteki sonuçlar telemetrinin varsayılan sınıflandırmasına kalır.
 */
function healthFailureFor(source) {
  return (failure) => {
    const code = failure?.code;
    if (source === AI_CREDENTIAL_SOURCES.DEFAULT
      && (code === AI_ERROR_CODES.AI_KEY_INVALID || code === AI_ERROR_CODES.AI_UNAUTHORIZED)) return true;
    if (source === AI_CREDENTIAL_SOURCES.PERSONAL && code === AI_ERROR_CODES.AI_RATE_LIMITED) return false;
    return null;
  };
}

/**
 * İsteğe bağlı yeteneğin yalnızca kendisini anlatan reddi: 403 anahtarın o yeteneğe izni olmadığını, 413 bu girdinin
 * uç için büyük olduğunu söyler. Ne anahtar reddedilmiştir ne de paylaşılan hizmet bozuktur; reddi yoldaki vekil de
 * vermiş olabileceğinden hizmetin çalıştığını da göstermez.
 */
const isCapabilityVerdict = (failure) => failure?.code === AI_ERROR_CODES.AI_UNAUTHORIZED || failure?.details?.providerStatus === 413;

/**
 * Sabit (sunucunun ürettiği) istek sağlayıcıca geçersiz sayıldıysa (400/413/422)
 * bu kullanıcı girdisi değil, model ya da uç yapılandırmasının sorunudur
 * (kaldırılmış model, desteklenmeyen parametre, uyumsuz ağ geçidi).
 */
function fixedRequestRejected(error) {
  return new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, {
    message: 'Yapay zekâ hizmeti sunucunun ürettiği sabit isteği reddetti. Model ve uç yapılandırmasını denetleyin.',
    details: { reason: 'PROVIDER_REJECTED_FIXED_REQUEST', providerStatus: error.details?.providerStatus ?? null }
  });
}

/** Sabit `GET /models` isteğinin 2xx/401/403 dışı yanıtı; 400/413/422 yapılandırma hatasıdır. */
function fixedModelsFailure(status, retryAfter) {
  const failure = classifyProviderStatus(status, retryAfter);
  return failure.code === AI_ERROR_CODES.AI_REQUEST_INVALID ? fixedRequestRejected(failure) : failure;
}

function modelsEndpointUnauthenticated() {
  return new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, {
    message: 'Yapay zekâ ucu model listesini geçersiz bir anahtarla da verdiği için anahtar bu yolla doğrulanamıyor. Anahtarı deneme isteğiyle sınayın.',
    details: { reason: 'MODELS_ENDPOINT_UNAUTHENTICATED' }
  });
}

/** Akışın sonucu (telemetri): tamamlandı, iptal, süre aşımı, yarıda kesildi ya da başlamadan başarısız. */
function streamOutcome(failure, emitted) {
  if (!failure) return 'completed';
  if (failure.code === AI_ERROR_CODES.AI_CANCELLED) return 'cancelled';
  if (failure.code === AI_ERROR_CODES.AI_TIMEOUT) return 'timeout';
  return emitted ? 'interrupted' : 'failed';
}

/**
 * Sağlayıcı çağrısının sinyali: süre sınırını/iptali izler ve akış hangi yolla
 * biterse bitsin kesilir. Böylece hiç okunmamış ya da yarıda bırakılmış bir
 * yanıt gövdesi bağlantıyı açık tutamaz.
 */
function linkAbort(signal, controller) {
  const onAbort = () => controller.abort(signal.reason);
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

/** Bildirim geri çağrısının hatası akışı bozmaz. */
function notify(callback, value) {
  try {
    const result = callback?.(value);
    // Zaman uyumsuz gözlemcinin reddi de yutulur; işlenmemiş ret süreci durdurmaz.
    if (typeof result?.then === 'function') Promise.resolve(result).catch(() => {});
  } catch {
    // Gözlemci hatası üretimi etkilemez.
  }
}

const EMBEDDING_PURPOSES = new Set(Object.values(AI_EMBEDDING_PURPOSES));

/** Sınırlı metin listesi: her konum dolu, boş olmayan ve sınır içindeki metin; değilse `null`. */
function boundedTexts(value, maxCount, maxChars) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxCount) return null;
  const texts = Array.from(value);
  return texts.every((text) => typeof text === 'string' && text.length > 0 && text.length <= maxChars) ? texts : null;
}

function semanticInputInvalid(reason) {
  return new AiError(AI_ERROR_CODES.AI_REQUEST_INVALID, { details: { reason } });
}

/** Anlamsal çağrıyı yanıtlayan rotanın künyesi: uzayı adlandırır; anahtar, adres ya da sınır taşımaz. */
function semanticRoute(route) {
  return Object.freeze({
    profile: route.profile,
    model: route.model,
    provider: route.provider,
    capabilities: route.capabilities,
    preprocessing: route.preprocessing ?? AI_NO_PREPROCESSING
  });
}

/** Doğrulama sonucu sağlayıcı açısından BAŞARISIZ bir HTTP işlemidir (401/403). */
function validationFailureCode(outcome) {
  if (outcome === AI_CREDENTIAL_VALIDATION.REJECTED) return AI_ERROR_CODES.AI_KEY_INVALID;
  if (outcome === AI_CREDENTIAL_VALIDATION.FORBIDDEN) return AI_ERROR_CODES.AI_UNAUTHORIZED;
  return null;
}

export function createAiGateway({
  getProvider,
  getAdmission,
  loadConfig = readAiConfig,
  loadRegistry = (config) => loadAiModelRegistry({ path: config.registryPath }),
  resolveCredential = resolveAiCredential,
  resolveServerCredential = resolveServerAiCredential,
  readPersonalCredential = readPersonalCredentialForValidation,
  storeValidation = storeCredentialValidation,
  currentSicil = getTrustedCurrentSicil,
  verifySicil = assertAiDirectoryMember,
  loadCatalogueTools = () => rotaToolNames().map((name) => getRotaTool(name)),
  now = () => performance.now(),
  random = Math.random
}) {
  /**
   * Güvenilir Sicil; kurumsal rehberde yoksa hiçbir yapılandırma kararına
   * varılmadan UNAUTHORIZED. Denetim kira öncesinde yapıldığı için kendi süre
   * sınırıyla çalışır (istemci süreleri bu bütçeyi de kapsar).
   */
  async function trustedSicil(signal) {
    const sicil = await currentSicil();
    const preflight = createAiDeadline({ timeoutMs: AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS, parentSignal: signal, now });
    try {
      await raceWithAbort(() => verifySicil(sicil, { signal: preflight.signal }), preflight.signal);
    } catch (error) {
      const failure = preflight.failure();
      // Rehber sorgusu sürerken bağlantıyı kesen istemci iç hata değil, iptaldir.
      if (failure?.code === AI_ERROR_CODES.AI_CANCELLED) throw failure;
      if (failure) throw directoryTimeout();
      throw error;
    } finally {
      preflight.dispose();
    }
    return sicil;
  }

  /**
   * Sağlayıcı çağrısı; yalnızca isteğin sağlayıcıya HİÇ ulaşmadığı bağlantı
   * hatalarında, kalan süre yetiyorsa ve titreşimli beklemeden sonra bir kez
   * yinelenir. Anahtar, yetki, oran sınırı, zaman aşımı ve iptal yinelenmez.
   * Yineleme, ikinci deneme GERÇEKTEN başlarken kaydedilir.
   *
   * `failureCodeOf(result)`, sonucu anlamlı olsa da sağlayıcı açısından
   * başarısız olan bir HTTP işlemini (ör. doğrulamada 401, boş yanıt) bildirir:
   * işlem ölçümü o kodla başarısız kaydedilir, sonuç yine çağırana döner. Boş
   * yanıt başarısızdır ama anahtar kabul edilmiştir: eski ret uyarısı kalkar.
   */
  async function callProvider({
    operation, deadline, invoke, source = null, context = null, healthFailure = () => null, failureCodeOf = () => null,
    beforeDispatch = null, onProviderAttempt = null, allowRetry = true, optionalCapability = false
  }) {
    let retryNetworkCode = null;
    for (let attempt = 1; ; attempt += 1) {
      const expired = deadline.failure();
      if (expired) throw expired;
      if (beforeDispatch) await raceWithAbort(() => beforeDispatch(deadline.signal), deadline.signal);
      let startedAt = null;
      try {
        const result = await raceWithAbort(() => {
          let failure = deadline.failure();
          if (failure) throw failure;
          onProviderAttempt?.();
          failure = deadline.failure();
          if (failure) throw failure;
          startedAt = now();
          if (context) context.attempts = attempt;
          if (attempt > 1) recordAiRetry({ networkCode: retryNetworkCode });
          return invoke(deadline.signal);
        }, deadline.signal);
        const code = failureCodeOf(result);
        recordProviderCall({
          operation,
          latencyMs: now() - startedAt,
          source,
          ...(code ? { code, healthFailure: healthFailure({ code }), keyAccepted: code === AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID } : {})
        });
        return result;
      } catch (error) {
        const failure = deadline.failure() || toAiFailure(error);
        if (startedAt === null) throw failure;
        recordProviderCall({
          operation, latencyMs: now() - startedAt, code: failure.code,
          ...(optionalCapability && isCapabilityVerdict(failure)
            ? { healthFailure: false, contact: false }
            : { healthFailure: healthFailure(failure), source })
        });
        const delayMs = RETRY_BASE_DELAY_MS + Math.floor(random() * RETRY_JITTER_MS);
        const retry = allowRetry && attempt < MAX_PROVIDER_ATTEMPTS && isConnectFailure(failure)
          && deadline.remainingMs() >= delayMs + MIN_ATTEMPT_BUDGET_MS;
        if (!retry) throw failure;
        await abortableDelay(delayMs, deadline.signal);
        retryNetworkCode = failure.details?.networkCode ?? null;
      }
    }
  }

  /**
   * Bir sohbet profiliyle tek yanıt üretir.
   *
   * İş kodu modeli değil profili verir. `signal` istemcinin bağlantısıdır:
   * kesildiğinde sıradaki istek sıradan çıkar, süren sağlayıcı çağrısı iptal
   * edilir ve kapasite hemen bırakılır. Süre dolduktan ya da iptal edildikten
   * sonra gelen yanıt UYGULANMAZ. `requireText`, metin beklenen çağrıda boş
   * yanıtı sağlayıcı hatası sayar (sağlık izine de öyle yazılır). Rapor
   * yazarının boş yanıtı her durumda böyle yazılır; `requireText` verilmezse
   * yazarın kendi denetimleri için yine döner.
   * `callerInput: false`, iletilerin sunucunun ürettiği sabit bir istek
   * olduğunu söyler: sağlayıcının 400/413/422 yanıtı kullanıcı hatası değil,
   * yapılandırma hatasıdır. `allowRetry: false`, tek sağlayıcı denemesi
   * sözleşmesi gerektiren çağıranlarda (ör. yönetici raporu yazarı) bağlantı
   * yinelemesini kapatır. `onProviderAttempt` son süre denetiminden sonra,
   * her sağlayıcı denemesinden hemen önce eşzamanlı çalışır.
   *
   * Rapor yazarının yanıtı sağlayıcıdan akışla alınır ve bütün olarak döner: toplam süre (profilin `timeoutMs` değeri)
   * ile ilerlemesiz bekleme (`AI_DOCUMENT_STALL_MS`) ayrı sınırlardır. `maxTimeoutMs`, daha kısa iş için profilin
   * toplam süresini daraltır.
   */
  async function completeChat({
    profile, messages, maxOutputTokens = null, sampling = null, signal = null, requireText = false, callerInput = true,
    beforeDispatch = null, onProviderAttempt = null, allowRetry = true, maxTimeoutMs = Infinity
  }) {
    const startedAt = now();
    const document = isReportWriterProfile(profile);
    const context = { profile, model: null, source: null, queueWaitMs: null, attempts: 0 };
    let lease = null;
    let deadline = null;
    let empty = null;
    try {
      assertOutsideSqlTransaction();
      // Kimliği doğrulanmamış ya da rehberde olmayan çağıran yapılandırma durumunu öğrenemez.
      const sicil = await trustedSicil(signal);
      const config = requireAiAvailable(loadConfig());
      const safeMessages = requireMessages(messages);
      const route = requireRoute(await untilCancelled(() => loadRegistry(config), signal), profile, AI_CAPABILITIES.CHAT);
      context.model = route.model;
      const outputLimit = outputTokenLimit(maxOutputTokens, route);
      lease = await getAdmission(config).acquire({
        userKey: sicil,
        modelKey: route.model,
        modelLimit: route.maxConcurrency,
        signal,
        timeoutMs: config.queueTimeoutMs
      });
      context.queueWaitMs = lease.queueWaitMs;
      deadline = createAiDeadline({ timeoutMs: Math.min(route.timeoutMs ?? config.requestTimeoutMs, maxTimeoutMs), parentSignal: signal, now });
      const credential = await raceWithAbort(
        () => resolveCredential({ sicil, config, signal: deadline.signal }),
        deadline.signal
      );
      context.source = credential.source;
      const result = await callProvider({
        operation: 'ai.provider.chat',
        beforeDispatch,
        onProviderAttempt,
        allowRetry,
        deadline,
        context,
        source: credential.source,
        healthFailure: healthFailureFor(credential.source),
        failureCodeOf: () => empty?.code ?? null,
        invoke: async (attemptSignal) => {
          const attemptStartedAt = now();
          const watch = document ? createDocumentWatch(attemptSignal) : null;
          let completion;
          try {
            completion = await raceWithAbort(() => getProvider().chatCompletion({
              baseUrl: config.baseUrl,
              apiKey: credential.apiKey,
              model: route.model,
              messages: safeMessages,
              maxOutputTokens: outputLimit,
              ...(document ? { strictDocument: true, onProgress: watch.touch } : {}),
              ...(sampling != null ? { sampling } : {}),
              signal: watch?.signal ?? attemptSignal
            }), watch?.signal ?? attemptSignal);
          } catch (error) {
            if (watch?.failure()) throw watch.failure();
            // Yalnızca sağlayıcının HTTP reddi sabit istek reddidir; yerel örnekleme doğrulaması (SAMPLING_INVALID) korunur.
            if (!callerInput && isAiError(error) && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID
              && Number.isInteger(error.details?.providerStatus)) throw fixedRequestRejected(error);
            throw error;
          } finally {
            watch?.dispose();
          }
          assertCompletion(completion);
          if ((requireText || document) && !String(completion.text ?? '').trim()) {
            recordEmptyCompletion({ profile: route.profile, model: route.model, diagnostics: emptyCompletionDiagnostics({
              final: completion, reasoning: completion.reasoningReceived, startedAt: attemptStartedAt, at: now(), textChars: String(completion.text ?? '').length
            }) });
            const normalizedFinish = typeof completion.finishReason === 'string'
              ? completion.finishReason.trim().toLowerCase()
              : '';
            const mappedFinish = normalizedFinish === 'max_tokens' || normalizedFinish === 'max_output_tokens'
              ? 'length'
              : normalizedFinish;
            const safeFinishReason = ['stop', 'end_turn', 'stop_sequence', 'eos', 'eos_token', 'length', 'content_filter', 'tool_calls', 'function_call'].includes(mappedFinish)
              ? mappedFinish
              : (mappedFinish ? 'other' : null);
            empty = new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
              details: {
                reason: 'EMPTY_COMPLETION',
                ...(safeFinishReason ? { finishReason: safeFinishReason } : {})
              }
            });
          }
          return completion;
        }
      });
      if (deadline.failure()) throw deadline.failure();
      if (empty && requireText) throw empty;
      const durationMs = now() - startedAt;
      recordAiRequest({ ...context, durationMs, ...(empty && { code: empty.code, serviceFailure: isServiceFailure(empty), details: empty.details }) });
      return {
        text: result.text,
        finishReason: result.finishReason,
        usage: result.usage,
        profile: route.profile,
        // Yanıtı GERÇEKTEN üreten model, yalnızca sağlayıcının bildirdiğidir:
        // bildirmediyse `null` kalır ve yapılandırılan model onun yerine
        // yazılmaz. Ağ geçidi sessizce başka modele yönlendirdiyse ikisi ayrışır.
        model: result.model ?? null,
        configuredModel: route.model,
        // Kayıtta bu model için açıkça bildirilmiş diğer yanıt adları; kimlik denetimi yapan çağıran içindir.
        reportedModels: route.reportedModels ?? [],
        credentialSource: credential.source,
        durationMs,
        queueWaitMs: context.queueWaitMs
      };
    } catch (error) {
      const failure = annotateCredentialFailure(deadline?.failure() || toAiFailure(error), context.source);
      context.source ??= failureSource(failure);
      if (failure.code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT && context.queueWaitMs == null) {
        context.queueWaitMs = failure.details?.queueWaitMs ?? null;
      }
      recordAiRequest({
        ...context,
        code: failure.code,
        serviceFailure: isServiceFailure(failure),
        details: failure.details,
        durationMs: now() - startedAt
      });
      throw failure;
    } finally {
      deadline?.dispose();
      lease?.release();
    }
  }

  /**
   * Gömme, yeniden sıralama ve yazıya çevirme çağrısı. `completeChat` ile aynı sıra ve
   * güvenceler geçerlidir: güvenilir Sicil → rehber üyeliği → yapılandırma →
   * girdi → profil ve yetenek → kapasite kirası (modelin `maxConcurrency`
   * sınırı dâhil) → süre sınırı → kimlik bilgisi → sağlayıcı; kira ve süre
   * sınırı her yolda bırakılır. Yineleme kuralı da ortaktır: yalnızca isteğin
   * sağlayıcıya HİÇ ulaşmadığı bağlantı hatası, bir kez, aynı süre sınırı
   * içinde. Bozuk çıktı, süre aşımı, iptal, 4xx ve 5xx yinelenmez; pahalı model
   * işi çoğaltılmaz. Sağlayıcının bildirdiği model yapılandırılan model ya da
   * kayıtta onun için açıkça bildirilmiş adlardan (`reportedModels`) biri
   * değilse vektör ya da skor bu profilin uzayına ait değildir: yanıt
   * reddedilir. `fixed` sunucuya ait sabit isteği anlatır (4xx yapılandırma
   * hatasıdır).
   *
   * `serverOwned` yalnızca sabit katalog işlemidir; kullanıcı doğrulaması
   * her çağıranın sorgusunda kalır. Kullanıcının kapasite payını ve anahtarını
   * kullanmaz: sunucu kapasite anahtarı ve kurumsal anahtarla yürür. Paylaşılan
   * işin sonucu ve faturası onu başlatan kullanıcıya bağlı değildir.
   *
   * `optionalCapability`, yalnızca bu yeteneği anlatan reddin (403, 413) kurumsal anahtarın reddi, hizmet arızası ya da
   * erişim olarak izlenmemesini söyler.
   */
  async function semanticCall({ profile, capability, operation, signal, fixed, serverOwned = false, prepare, request, beforeDispatch = null, optionalCapability = false }) {
    const startedAt = now();
    const context = { profile, model: null, source: null, queueWaitMs: null, attempts: 0 };
    let lease = null;
    let deadline = null;
    try {
      assertOutsideSqlTransaction();
      const sicil = serverOwned ? null : await trustedSicil(signal);
      const config = requireAiAvailable(loadConfig());
      const input = prepare();
      const route = requireRoute(await untilCancelled(() => loadRegistry(config), signal), profile, capability);
      context.model = route.model;
      lease = await getAdmission(config).acquire({
        userKey: serverOwned ? SERVER_WORK_KEY : sicil,
        serverOwned,
        modelKey: route.model,
        modelLimit: route.maxConcurrency,
        signal,
        timeoutMs: config.queueTimeoutMs
      });
      context.queueWaitMs = lease.queueWaitMs;
      deadline = createAiDeadline({ timeoutMs: route.timeoutMs ?? config.requestTimeoutMs, parentSignal: signal, now });
      const credential = serverOwned
        ? resolveServerCredential({ config })
        : await raceWithAbort(() => resolveCredential({ sicil, config, signal: deadline.signal }), deadline.signal);
      context.source = credential.source;
      const resolved = semanticRoute(route);
      const response = await callProvider({
        operation,
        beforeDispatch,
        optionalCapability,
        deadline,
        context,
        source: credential.source,
        healthFailure: healthFailureFor(credential.source),
        invoke: async (attemptSignal) => {
          let result;
          try {
            result = await request(getProvider(), {
              baseUrl: config.baseUrl, apiKey: credential.apiKey, model: route.model, signal: attemptSignal
            }, resolved, input);
          } catch (error) {
            if (fixed && !(optionalCapability && isCapabilityVerdict(error)) && isAiError(error) && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID) {
              throw fixedRequestRejected(error);
            }
            throw error;
          }
          if (result.model != null && result.model !== route.model && !(route.reportedModels ?? []).includes(result.model)) {
            throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details: { reason: 'MODEL_MISMATCH' } });
          }
          return result;
        }
      });
      if (deadline.failure()) throw deadline.failure();
      const durationMs = now() - startedAt;
      recordAiRequest({ ...context, durationMs });
      return { response, route: resolved, credentialSource: credential.source, durationMs, queueWaitMs: context.queueWaitMs };
    } catch (error) {
      const failure = annotateCredentialFailure(deadline?.failure() || toAiFailure(error), context.source);
      context.source ??= failureSource(failure);
      if (failure.code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT && context.queueWaitMs == null) {
        context.queueWaitMs = failure.details?.queueWaitMs ?? null;
      }
      recordAiRequest({
        ...context,
        code: failure.code,
        serviceFailure: isServiceFailure(failure),
        details: failure.details,
        durationMs: now() - startedAt,
        sharedKeyVerdict: !(optionalCapability && isCapabilityVerdict(failure))
      });
      throw failure;
    } finally {
      deadline?.dispose();
      lease?.release();
    }
  }

  /**
   * Metinleri `embedding` yeteneği taşıyan profille gömer. Amaç (`query` |
   * `document`) kayıttaki ön işlemenin önekini seçer; önek TEK yerde, burada
   * eklenir. Belirteç penceresi kuralı da ön işlemedendir (`truncateTokens`:
   * önekli metin uçta ilk N belirtece kesilir; yoksa aşan girdiyi uç reddeder).
   * Amaç yalnızca öneki seçer; bu işlem her zaman kullanıcıya aittir.
   * `embeddings` güvenilmez model çıktısıdır (dizin adresli
   * `{ index, vector }`) ve anlamsal sözleşmede doğrulanır; `route` uzayı adlandırır.
   */
  async function embedTexts(options) {
    return embedInput(options);
  }

  /** Yalnızca sunucu kayıt defterinin sabit kataloğu kurumsal kapasiteyi kullanır. */
  async function embedServerCatalogue({ signal = null } = {}) {
    return embedInput({ profile: AI_PROFILES.EMBEDDING, purpose: AI_EMBEDDING_PURPOSES.DOCUMENT, signal }, true);
  }

  async function embedInput({ profile, texts, purpose, signal = null, beforeDispatch = null }, serverOwned = false) {
    const document = purpose === AI_EMBEDDING_PURPOSES.DOCUMENT;
    let catalogueFingerprint = null;
    const { response, ...call } = await semanticCall({
      profile,
      capability: AI_CAPABILITIES.EMBEDDING,
      operation: 'ai.provider.embeddings',
      beforeDispatch,
      signal,
      fixed: serverOwned,
      serverOwned,
      prepare: () => {
        if (serverOwned) {
          const built = createSemanticCatalogue(semanticToolDefinitions(loadCatalogueTools()));
          if (!built.ok) throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'CATALOGUE_INVALID' } });
          catalogueFingerprint = built.catalogue.fingerprint;
          return built.catalogue.items.map((item) => item.text);
        }
        const input = boundedTexts(texts, SEMANTIC_LIMITS.maxCatalogueItems, SEMANTIC_LIMITS.maxItemTextChars);
        if (!input || !EMBEDDING_PURPOSES.has(purpose)) throw semanticInputInvalid('EMBEDDING_INPUT_INVALID');
        return input;
      },
      request: (provider, base, route, input) => {
        const { queryPrefix, documentPrefix, truncateTokens } = route.preprocessing;
        const prefix = document ? documentPrefix : queryPrefix;
        return provider.embeddings({ ...base, input: input.map((text) => `${prefix}${text}`), truncateTokens });
      }
    });
    return { embeddings: response.embeddings, ...call, ...(serverOwned ? { catalogueFingerprint } : {}) };
  }

  /**
   * Sınırlı aday metinlerini `rerank` yeteneği taşıyan profille puanlar. Model
   * yalnızca verilen adayları puanlar; `scores` güvenilmez çıktıdır (dizin
   * adresli `{ index, score }`) ve aday kümesinin bütünlüğü anlamsal sözleşmede
   * doğrulanır. İstek kullanıcının sorgusunu taşır.
   */
  async function rerankTexts({ profile, query, documents, signal = null, beforeDispatch = null }) {
    const { response, ...call } = await semanticCall({
      profile,
      capability: AI_CAPABILITIES.RERANK,
      operation: 'ai.provider.rerank',
      beforeDispatch,
      signal,
      fixed: false,
      prepare: () => {
        const candidates = boundedTexts(documents, SEMANTIC_LIMITS.maxCandidates, SEMANTIC_LIMITS.maxItemTextChars);
        const [text] = boundedTexts([query], 1, SEMANTIC_LIMITS.maxQueryChars) ?? [];
        if (!candidates || !text) throw semanticInputInvalid('RERANK_INPUT_INVALID');
        return { query: text, documents: candidates };
      },
      request: (provider, base, route, input) => provider.rerank({ ...base, ...input })
    });
    return { scores: response.scores, ...call };
  }

  /**
   * Kaydı `speech.stt` yeteneği taşıyan profille yazıya çevirir. Ses çağıran tarafından doğrulanmıştır (`speechInput`);
   * burada tutulmaz, günlüğe ya da ölçüme yazılmaz. `text` güvenilmez model çıktısıdır: yalnızca kullanıcının
   * düzenleyebileceği taslak metindir. Ses denetlenmiş, öteki alanlar sunucunundur: sağlayıcının 400/422 yanıtı
   * kullanıcı hatası değil, uç yapılandırmasının sorunudur. 413 ise yalnızca bu kaydın uç için uzun olduğunu söyler.
   */
  async function transcribeAudio({ profile, audio, language, signal = null }) {
    const { response, ...call } = await semanticCall({
      profile,
      capability: AI_CAPABILITIES.SPEECH_TO_TEXT,
      operation: 'ai.provider.transcription',
      signal,
      fixed: true,
      optionalCapability: true,
      prepare: () => ({ audio, language }),
      request: (provider, base, route, input) => provider.transcribe({ ...base, ...input })
    });
    return { text: response.text, ...call };
  }

  /**
   * Akışlı sağlayıcı bağlantısı. Yalnızca BAĞLANTI evresi yinelenebilir ve kural
   * `callProvider` ile aynıdır: isteğin sağlayıcıya hiç ulaşmadığı bağlantı
   * hataları, bir kez, kalan süre yetiyorsa. Bu evrede kullanıcıya henüz metin
   * gitmemiştir; yanıt başladıktan sonraki hiçbir hata yinelenmez (aynı yanıt
   * baştan ikinci kez üretilmez).
   */
  async function connectStream({ deadline, watch, context, source, healthFailure, invoke, beforeDispatch = null, resend = true }) {
    let retryNetworkCode = null;
    for (let attempt = 1; ; attempt += 1) {
      // Yerel varlık ve yetki denetimi sağlayıcı girişimi değildir. Her taşıma denemesinden
      // önce mevcut genel son süre içinde yeniden denetlenir.
      const expired = deadline.failure();
      if (expired) throw expired;
      if (beforeDispatch) {
        watch.pause();
        await raceWithAbort(() => beforeDispatch(deadline.signal), deadline.signal);
      }
      let startedAt = null;
      try {
        const opened = await raceWithAbort(() => {
          const failure = deadline.failure() || watch.failure();
          if (failure) throw failure;
          watch.restart();
          startedAt = now();
          context.attempts = attempt;
          if (attempt > 1) recordAiRetry({ networkCode: retryNetworkCode });
          return invoke();
        }, watch.signal);
        return { opened, startedAt };
      } catch (error) {
        const failure = deadline.failure() || watch.failure() || toAiFailure(error);
        if (startedAt === null) throw failure;
        recordProviderCall({ operation: 'ai.provider.stream', latencyMs: now() - startedAt, code: failure.code, healthFailure: healthFailure(failure), source });
        const delayMs = RETRY_BASE_DELAY_MS + Math.floor(random() * RETRY_JITTER_MS);
        const retry = resend && attempt < MAX_PROVIDER_ATTEMPTS && isConnectFailure(failure)
          && deadline.remainingMs() >= delayMs + MIN_ATTEMPT_BUDGET_MS;
        if (!retry) throw failure;
        watch.pause();
        await abortableDelay(delayMs, deadline.signal);
        retryNetworkCode = failure.details?.networkCode ?? null;
      }
    }
  }

  /**
   * Bir sağlayıcı çağrısının ilerleme gözcüsü: süre sınırının altında çalışır ve
   * kesilince sağlayıcı isteğini de keser. Hata önceliği: süre sınırı, sonra ilerleme.
   */
  function watchProvider(config, deadline, scope) {
    const watch = createProgressWatch({ ...config.providerProgress, parentSignal: deadline.signal });
    const unlinkWatch = linkAbort(watch.signal, scope);
    return Object.assign(watch, {
      failureOf: (error) => deadline.failure() || watch.failure() || toAiFailure(error),
      release() {
        watch.dispose();
        unlinkWatch();
      }
    });
  }

  /**
   * Bir sohbet profiliyle yanıtı AKIŞ olarak üretir.
   *
   * `completeChat` ile aynı sıra ve güvenceler geçerlidir: güvenilir Sicil →
   * rehber üyeliği → yapılandırma → profil → kapasite kirası → süre sınırı →
   * kimlik bilgisi → sağlayıcı. Kapasite kirası akış BOYUNCA tutulur ve akış
   * tamamlandığında, hata verdiğinde, süresi dolduğunda ya da iptal edildiğinde
   * tam bir kez bırakılır. Görünür her metin parçası `onText` ile iletilir;
   * çağıranın geri basıncı (`onText` sözü) süre sınırına bağlıdır. `onStatus`
   * yalnızca gerçek evre geçişlerini bildirir (`generating`, `thinking`).
   *
   * Yanıt başladıktan sonra oluşan hata `details.partial: true` taşır; bu
   * yanıt otomatik olarak yeniden istenmez. Sonuç tam metni döndürür; süre
   * dolduktan ya da iptal edildikten sonra gelen parça uygulanmaz.
   */
  async function streamChat({ profile, messages, maxOutputTokens = null, signal = null, onStatus = null, onProgress = null, beforeDispatch = null, onText }) {
    const startedAt = now();
    const context = { profile, model: null, source: null, queueWaitMs: null, attempts: 0 };
    const progress = { emitted: false, reasoning: false, firstTokenMs: null, providerStartMs: null, providerStartedAt: null, recorded: false };
    const providerScope = new AbortController();
    let lease = null;
    let deadline = null;
    let watch = null;
    let unlink = null;
    try {
      assertOutsideSqlTransaction();
      const sicil = await trustedSicil(signal);
      const config = requireAiAvailable(loadConfig());
      const safeMessages = requireMessages(messages);
      const route = requireRoute(await untilCancelled(() => loadRegistry(config), signal), profile, AI_CAPABILITIES.CHAT);
      context.model = route.model;
      const outputLimit = outputTokenLimit(maxOutputTokens, route);
      lease = await getAdmission(config).acquire({
        userKey: sicil,
        modelKey: route.model,
        modelLimit: route.maxConcurrency,
        signal,
        timeoutMs: config.queueTimeoutMs
      });
      context.queueWaitMs = lease.queueWaitMs;
      deadline = createAiDeadline({ timeoutMs: route.timeoutMs ?? config.requestTimeoutMs, parentSignal: signal, now });
      unlink = linkAbort(deadline.signal, providerScope);
      const credential = await raceWithAbort(
        () => resolveCredential({ sicil, config, signal: deadline.signal }),
        deadline.signal
      );
      context.source = credential.source;
      watch = watchProvider(config, deadline, providerScope);
      const { opened, startedAt: providerStartedAt } = await connectStream({
        deadline,
        watch,
        context,
        source: credential.source,
        healthFailure: healthFailureFor(credential.source),
        beforeDispatch,
        invoke: () => getProvider().streamChatCompletion({
          baseUrl: config.baseUrl,
          apiKey: credential.apiKey,
          model: route.model,
          messages: safeMessages,
          maxOutputTokens: outputLimit,
          signal: providerScope.signal
        })
      });
      progress.providerStartedAt = providerStartedAt;
      progress.providerStartMs = now() - providerStartedAt;
      notify(onStatus, { phase: 'generating' });
      const chunks = [];
      let final = null;
      let firstEventAt = null;
      const iterator = opened.events[Symbol.asyncIterator]();
      try {
        for (;;) {
          const step = await raceWithAbort(() => iterator.next(), watch.signal);
          if (step.done) break;
          const event = step.value;
          firstEventAt ??= now();
          // Sağlayıcının anlamlı her olayı ilerlemedir; canlı tutma yorumları olay üretmez.
          watch.touch();
          notify(onProgress);
          if (event.type === 'text') {
            chunks.push(event.text);
            watch.pause();
            try { await raceWithAbort(() => onText(event.text), deadline.signal); }
            finally { watch.touch(); }
            if (!progress.emitted) {
              progress.emitted = true;
              progress.firstTokenMs = now() - startedAt;
            }
          } else if (event.type === 'reasoning' && !progress.reasoning) {
            progress.reasoning = true;
            notify(onStatus, { phase: 'thinking' });
          } else if (event.type === 'done') {
            final = event;
            break;
          }
        }
      } finally {
        // Beklenmez: sinyale uymayan bir sağlayıcı kapasiteyi ve çağıranı tutamaz.
        iterator.return?.()?.catch?.(() => {});
      }
      if (!final && (deadline.failure() || watch.failure())) throw deadline.failure() || watch.failure();
      if (!final) throw streamInterrupted('STREAM_TRUNCATED');
      const text = chunks.join('').trim();
      assertCompletion(final, Boolean(text));
      if (!text) {
        recordEmptyCompletion({ profile: route.profile, model: route.model, diagnostics: emptyCompletionDiagnostics({
          final, startedAt: providerStartedAt, at: now(), firstEventAt, reasoning: progress.reasoning, textChars: chunks.join('').length
        }) });
        throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
          details: { reason: 'EMPTY_COMPLETION', finishReason: final.finishReason ?? null }
        });
      }
      const generationMs = now() - providerStartedAt;
      recordProviderCall({ operation: 'ai.provider.stream', latencyMs: generationMs, source: credential.source });
      progress.recorded = true;
      const durationMs = now() - startedAt;
      recordAiRequest({ ...context, durationMs });
      recordAiStream({
        outcome: streamOutcome(null, true),
        firstTokenMs: progress.firstTokenMs,
        providerStartMs: progress.providerStartMs,
        generationMs
      });
      return {
        text,
        finishReason: final.finishReason ?? null,
        usage: final.usage ?? null,
        profile: route.profile,
        // Yanıtı GERÇEKTEN üreten model yalnızca sağlayıcının bildirdiğidir.
        model: final.model ?? null,
        configuredModel: route.model,
        credentialSource: credential.source,
        durationMs,
        queueWaitMs: context.queueWaitMs,
        firstTokenMs: progress.firstTokenMs
      };
    } catch (error) {
      const failure = annotateCredentialFailure(watch ? watch.failureOf(error) : deadline?.failure() || toAiFailure(error), context.source);
      context.source ??= failureSource(failure);
      if (failure.code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT && context.queueWaitMs == null) {
        context.queueWaitMs = failure.details?.queueWaitMs ?? null;
      }
      if (progress.providerStartedAt != null && !progress.recorded) {
        recordProviderCall({
          operation: 'ai.provider.stream',
          latencyMs: now() - progress.providerStartedAt,
          code: failure.code,
          healthFailure: healthFailureFor(context.source)(failure),
          source: context.source
        });
      }
      recordAiRequest({
        ...context,
        code: failure.code,
        error: failure,
        serviceFailure: isServiceFailure(failure),
        details: failure.details,
        durationMs: now() - startedAt
      });
      recordAiStream({
        outcome: streamOutcome(failure, progress.emitted),
        firstTokenMs: progress.firstTokenMs,
        providerStartMs: progress.providerStartMs
      });
      if (progress.emitted && isAiError(failure)) failure.details = { ...failure.details, partial: true };
      throw failure;
    } finally {
      watch?.release();
      unlink?.();
      providerScope.abort();
      deadline?.dispose();
      lease?.release();
    }
  }

  /**
   * Rota verisi araçlarını kullanan tur için OTURUM.
   *
   * `streamChat` ile aynı sıra ve güvenceler geçerlidir: güvenilir Sicil →
   * rehber üyeliği → yapılandırma → profil (sohbet + araç yeteneği) → kapasite
   * kirası → süre sınırı → kimlik bilgisi. Kira, süre sınırı ve kimlik bilgisi
   * TÜM tur boyunca (model turları ve aradaki salt okunur araç yürütmesi) tek
   * kez alınır ve `run` hangi yolla biterse bitsin tam bir kez bırakılır: tur
   * ortasında yeniden kuyruğa girilmez.
   *
   * `run(session)` turu yönetir; `session.round(...)` tek bir sağlayıcı
   * çağrısıdır ve her çağrıdan önce açık bir SQL işlemi OLMADIĞI yeniden
   * doğrulanır (araç SQL'i model beklenirken tutulamaz). Sağlayıcının tel
   * biçimi, araç çağrısı parçaları ve kimliği bu katmanın dışına çıkmaz; tur
   * yalnızca birleştirilmiş çağrıları (`{ id, name, arguments, oversize }`) görür.
   */
  async function runToolSession({ profile, signal = null, run, lifecycle = null, beforeDispatch = null, queueTimeoutMs = null }) {
    const startedAt = now();
    const context = { profile, model: null, source: null, queueWaitMs: null, attempts: 0 };
    const progress = { providerStartedAt: null, recorded: true, rounds: 0, emitted: false };
    const providerScope = new AbortController();
    let lease = null;
    let deadline = lifecycle?.deadline || null;
    let unlink = null;
    try {
      assertOutsideSqlTransaction();
      const lifecycleSignal = deadline?.signal || signal;
      const sicil = await trustedSicil(lifecycleSignal);
      const config = requireAiAvailable(loadConfig());
      const registry = await untilCancelled(() => loadRegistry(config), lifecycleSignal);
      const route = requireRoute(registry, profile, AI_CAPABILITIES.CHAT);
      if (!route.capabilities.includes(AI_CAPABILITIES.TOOLS)) {
        throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'CAPABILITY_MISMATCH', profile } });
      }
      context.model = route.model;
      const outputLimit = outputTokenLimit(null, route);
      lease = await getAdmission(config).acquire({
        userKey: sicil,
        modelKey: route.model,
        modelLimit: route.maxConcurrency,
        signal: lifecycleSignal,
        // Çağıran (ör. isteğe bağlı anlatım devri) kuyruk beklemesini yalnızca KISALTABİLİR.
        timeoutMs: Number.isSafeInteger(queueTimeoutMs) && queueTimeoutMs > 0 ? Math.min(queueTimeoutMs, config.queueTimeoutMs) : config.queueTimeoutMs
      });
      context.queueWaitMs = lease.queueWaitMs;
      const toolSessionTimeoutMs = (route.timeoutMs ?? config.requestTimeoutMs) + TOOL_LIMITS.maxToolPhaseMs;
      // Standart → Derin devri aynı mutlak üretim sınırını tüketir.
      deadline ||= createAiDeadline({ timeoutMs: toolSessionTimeoutMs, parentSignal: signal, now });
      if (lifecycle) lifecycle.deadline = deadline;
      unlink = linkAbort(deadline.signal, providerScope);
      const credential = await raceWithAbort(
        () => resolveCredential({ sicil, config, signal: deadline.signal }),
        deadline.signal
      );
      context.source = credential.source;
      const healthFailure = healthFailureFor(credential.source);
      const reportedModel = (value) => {
        const model = registry.models.get(value);
        return model?.enabled && model.provider === route.provider && model.capabilities.includes(AI_CAPABILITIES.CHAT)
          && model.capabilities.includes(AI_CAPABILITIES.TOOLS) ? model.id : null;
      };

      const session = Object.freeze({
        sicil,
        // Yalnızca telemetri: profil, yapılandırılmış model ve çıktı sınırı (anahtar ya da adres değil).
        profile: route.profile,
        model: route.model,
        reportedModel,
        maxOutputTokens: outputLimit,
        // Yalnızca yetenek adları (ör. düşünme yeteneği); model, adres ya da anahtar değil.
        capabilities: Object.freeze([...route.capabilities]),
        signal: deadline.signal,
        remainingMs: () => deadline.remainingMs(),
        /**
         * `maxOutputTokens` bu turun çıktı sınırını yalnızca DARALTABİLİR (profil sınırı aşılamaz);
         * `resend: false` rolünden bağımsız olarak hassas kanıtın yeniden gönderimini kapatır.
         * `signal` çağıranın bu tur için koyduğu daha kısa süre sınırıdır, oturumu sonlandırmaz.
         */
        async round({ messages, tools = [], toolChoice = 'auto', onEvent = null, maxOutputTokens: roundOutputTokens = null, signal: roundSignal = null, resend = true }) {
          // Araç SQL'i ya da kalıcılık işlemi model beklenirken açık kalamaz.
          assertOutsideSqlTransaction();
          if (deadline.failure()) throw deadline.failure();
          const safeMessages = requireToolMessages(messages);
          const roundLimit = Number.isSafeInteger(roundOutputTokens) && roundOutputTokens > 0 ? Math.min(roundOutputTokens, outputLimit) : outputLimit;
          const roundScope = new AbortController();
          const unlinkRound = linkAbort(providerScope.signal, roundScope);
          const unlinkCaller = roundSignal ? linkAbort(roundSignal, roundScope) : () => {};
          // Her model turu kendi ilerleme sınırıyla yürür: ilerlemeyen tur oturumun süresini tüketemez.
          const watch = watchProvider(config, deadline, roundScope);
          progress.rounds += 1;
          const roundStartedAt = now();
          try {
            const { opened, startedAt: providerStartedAt } = await connectStream({
              deadline,
              watch,
              context,
              source: credential.source,
              healthFailure,
              beforeDispatch,
              // Araç sonucu taşıyan tur kanıtın sağlayıcıya açıklanmasıdır: çağıranın güncel erişim
              // denetiminden geçmeden yeniden gönderilmez; bağlantı hatası tura döner.
              resend: resend === true && !safeMessages.some((message) => message.role === 'tool'),
              invoke: () => getProvider().streamToolCompletion({
                baseUrl: config.baseUrl,
                apiKey: credential.apiKey,
                model: route.model,
                profile: route.profile,
                messages: safeMessages,
                tools,
                toolChoice,
                maxOutputTokens: roundLimit,
                signal: roundScope.signal
              })
            });
            progress.providerStartedAt = providerStartedAt;
            progress.recorded = false;
            notify(onEvent, { type: 'generating' });
            const chunks = [];
            let final = null;
            let thinking = false;
            let toolStarted = false;
            let firstEventAt = null;
            const iterator = opened.events[Symbol.asyncIterator]();
            try {
              for (;;) {
                const step = await raceWithAbort(() => iterator.next(), watch.signal);
                if (step.done) break;
                const event = step.value;
                firstEventAt ??= now();
                watch.touch();
                if (event.type === 'text') {
                  chunks.push(event.text);
                  if (onEvent) {
                    watch.pause();
                    try {
                      const delivered = await raceWithAbort(() => onEvent({ type: 'text', text: event.text }), deadline.signal);
                      if (event.text && delivered === true) progress.emitted = true;
                    } finally { watch.touch(); }
                  }
                } else if (event.type === 'reasoning' && !thinking) {
                  thinking = true;
                  notify(onEvent, { type: 'thinking' });
                } else if (event.type === 'tool_call_started') {
                  toolStarted = true;
                  notify(onEvent, { type: 'tool_call_started' });
                } else if (event.type === 'done') {
                  final = event;
                  break;
                } else {
                  // Görünmeyen ilerleme (gizli akıl yürütme, araç bağımsız değişkeni) turu canlı tutar.
                  notify(onEvent, { type: 'progress' });
                }
              }
            } finally {
              iterator.return?.()?.catch?.(() => {});
            }
            if (!final && (deadline.failure() || watch.failure())) throw deadline.failure() || watch.failure();
            if (!final) throw streamInterrupted('STREAM_TRUNCATED');
            assertCompletion(final);
            const text = chunks.join('').trim();
            const toolCalls = Array.isArray(final.toolCalls) ? final.toolCalls : [];
            // Gizli akıl yürütme metni taşınmaz. Kullanım sayacı göndermeyen uçlarda da akış olayı yeterlidir.
            // Kesik araç çağrısı yürütülemez ama planın başladığını gösterir.
            const reasoningOnly = !text && !toolStarted && !toolCalls.length && (thinking || final.usage?.reasoningTokens > 0);
            if (!text && !toolCalls.length) {
              recordEmptyCompletion({ profile: route.profile, model: route.model, diagnostics: emptyCompletionDiagnostics({
                final, startedAt: providerStartedAt, at: now(), firstEventAt, reasoning: thinking, reasoningOnly, toolCalls: Number(toolStarted), textChars: chunks.join('').length
              }) });
            }
            // Uzunluk sınırında boş biten tur (ör. bütçe akıl yürütmeye harcandı)
            // çağırana döner; tur kısa çıktı onarımını kendisi uygular.
            if (!text && !toolCalls.length && final.finishReason !== 'length') {
              const empty = new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
                details: { reason: 'EMPTY_COMPLETION' }
              });
              empty.roundMeasurements = { reasoningOnly, model: reportedModel(final.model), modelMismatch: typeof final.model === 'string' && final.model !== route.model,
                usage: final.usage ?? null, finishReason: final.finishReason ?? null,
                durationMs: Math.max(0, now() - roundStartedAt), firstEventMs: firstEventAt == null ? null : Math.max(0, firstEventAt - roundStartedAt) };
              recordProviderCall({ operation: 'ai.provider.stream', latencyMs: now() - providerStartedAt,
                code: empty.code, healthFailure: healthFailure(empty), source: credential.source });
              progress.recorded = true;
              throw empty;
            }
            recordProviderCall({ operation: 'ai.provider.stream', latencyMs: now() - providerStartedAt, source: credential.source });
            progress.recorded = true;
            const verifiedModel = reportedModel(final.model);
            return { text, toolCalls, ...(reasoningOnly ? { reasoningOnly: true } : {}), finishReason: final.finishReason ?? null, model: verifiedModel, configuredModel: route.model,
              modelMismatch: typeof final.model === 'string' && final.model !== route.model, usage: final.usage ?? null,
              durationMs: Math.max(0, now() - roundStartedAt), firstEventMs: firstEventAt == null ? null : Math.max(0, firstEventAt - roundStartedAt) };
          } catch (error) {
            // Çağıranın tur sınırı oturumun hatası değildir: gerekçesi (iptal) olduğu gibi döner.
            if (roundSignal?.aborted && !deadline.failure() && !watch.failure()) {
              progress.recorded = true;
              throw toAiFailure(roundSignal.reason);
            }
            throw watch.failureOf(error);
          } finally {
            watch.release();
            unlinkRound();
            unlinkCaller();
            roundScope.abort();
          }
        }
      });

      // Sinyale uymayan iş (takılan araç ya da sağlayıcı) kirayı süre sınırından öteye tutamaz.
      const result = await raceWithAbort(() => run(session), deadline.signal);
      if (deadline.failure()) throw deadline.failure();
      const durationMs = now() - startedAt;
      recordAiRequest({ ...context, durationMs });
      recordAiStream({ outcome: streamOutcome(null, false) });
      return result;
    } catch (error) {
      const failure = annotateCredentialFailure(deadline?.failure() || toAiFailure(error), context.source);
      context.source ??= failureSource(failure);
      if (failure.code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT && context.queueWaitMs == null) {
        context.queueWaitMs = failure.details?.queueWaitMs ?? null;
      }
      if (progress.emitted && isAiError(failure)) failure.details = { ...failure.details, partial: true };
      if (progress.providerStartedAt != null && !progress.recorded) {
        recordProviderCall({
          operation: 'ai.provider.stream',
          latencyMs: now() - progress.providerStartedAt,
          code: failure.code,
          healthFailure: healthFailureFor(context.source)(failure),
          source: context.source
        });
      }
      recordAiRequest({
        ...context,
        code: failure.code,
        error: failure,
        serviceFailure: isServiceFailure(failure),
        details: failure.details,
        durationMs: now() - startedAt
      });
      recordAiStream({ outcome: streamOutcome(failure, progress.emitted) });
      throw failure;
    } finally {
      unlink?.();
      providerScope.abort();
      if (!lifecycle) deadline?.dispose();
      lease?.release();
    }
  }

  /**
   * Kişisel anahtarı üretim yapmayan hafif bir çağrıyla sınar.
   *
   * Yalnızca KİŞİSEL anahtar denenir; kurumsal anahtara hiç dokunulmaz.
   * Erişilemeyen sağlayıcı ya da süre aşımı anahtar hakkında sonuç üretmez ve
   * kayda yazılmaz. `VALID` ancak uç GÖNDERİLEN anahtarı gerçekten denetliyorsa
   * verilir: aynı istek rastgele bir denetim anahtarıyla yinelenir. Yalnızca
   * kimlik doğrulamaya özgü ret (401/403) denetimi kanıtlar; denetim anahtarıyla
   * da geçerli liste dönüyorsa sonuç yapılandırma hatasıdır; geri kalan her
   * yanıt (408, 429, 5xx, geçersiz gövde…) sonucu belirsiz bırakır ve kayda
   * yazılmaz. Sabit isteğin 400/413/422 ile reddi yapılandırma hatasıdır.
   * Sonucun yazımı da aynı süre sınırı ve iptal kapsamındadır. Kapasite reddi ve
   * sıra beklemesi sohbetteki gibi ölçülür; sağlayıcının reddettiği her HTTP
   * işlemi (401/403 dâhil) başarısız işlem olarak ölçülür.
   */
  async function validatePersonalCredential({ signal = null } = {}) {
    const startedAt = now();
    const personalSource = AI_CREDENTIAL_SOURCES.PERSONAL;
    let lease = null;
    let deadline = null;
    try {
      assertOutsideSqlTransaction();
      const sicil = await trustedSicil(signal);
      const config = requireAiAvailable(loadConfig());
      if (!config.personalKeysSupported) {
        throw new AiError(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, { details: { reason: 'PERSONAL_KEYS_UNSUPPORTED' } });
      }
      // Sağlayıcı düzeyindeki iş model sayacına girmez (kayıttaki hiçbir model kimliğiyle çakışmaz).
      lease = await getAdmission(config).acquire({ userKey: sicil, modelKey: null, signal, timeoutMs: config.queueTimeoutMs });
      deadline = createAiDeadline({
        timeoutMs: Math.min(AI_VALIDATION_TIMEOUT_MS, config.requestTimeoutMs),
        parentSignal: signal,
        now
      });
      const personal = await raceWithAbort(
        () => readPersonalCredential({ sicil, config, signal: deadline.signal }),
        deadline.signal
      );
      const baseUrl = config.baseUrl;
      const outcome = await callProvider({
        operation: 'ai.provider.models',
        deadline,
        source: personalSource,
        healthFailure: healthFailureFor(personalSource),
        failureCodeOf: validationFailureCode,
        invoke: async (attemptSignal) => {
          const { status, retryAfter = null } = await getProvider().listModels({ baseUrl, apiKey: personal.apiKey, signal: attemptSignal });
          if (status >= 200 && status < 300) return AI_CREDENTIAL_VALIDATION.VALID;
          if (status === 401) return AI_CREDENTIAL_VALIDATION.REJECTED;
          if (status === 403) return AI_CREDENTIAL_VALIDATION.FORBIDDEN;
          throw fixedModelsFailure(status, retryAfter);
        }
      });
      if (outcome === AI_CREDENTIAL_VALIDATION.VALID) {
        const control = await callProvider({
          operation: 'ai.provider.models',
          deadline,
          healthFailure: healthFailureFor(personalSource),
          // Denetim anahtarının reddi beklenen sonuçtur ama HTTP işlemi başarısızdır.
          failureCodeOf: (result) => (result.enforced ? classifyProviderStatus(result.status).code : null),
          invoke: async (attemptSignal) => {
            const { status, retryAfter = null } = await getProvider().listModels({
              baseUrl,
              apiKey: createControlApiKey(),
              signal: attemptSignal
            });
            if (status === 401 || status === 403) return { enforced: true, status };
            if (status >= 200 && status < 300) return { enforced: false, status };
            throw fixedModelsFailure(status, retryAfter);
          }
        });
        if (!control.enforced) throw modelsEndpointUnauthenticated();
      }
      if (deadline.failure()) throw deadline.failure();
      const stored = await raceWithAbort(
        () => storeValidation({ sicil, keyNonce: personal.keyNonce, status: outcome, signal: deadline.signal }),
        deadline.signal
      );
      // Zamanlayıcıyla yarışan depolama tamamlandıysa kaydedilmiş sonucu bildir.
      recordAiValidation({ durationMs: now() - startedAt, queueWaitMs: lease.queueWaitMs });
      // Anahtar doğrulama sürerken değiştirildiyse sonuç yeni anahtara ait değildir.
      return stored.recorded
        ? { status: outcome, stale: false, credential: stored.credential }
        : { status: null, stale: true, credential: stored.credential };
    } catch (error) {
      const failure = annotateCredentialFailure(deadline?.failure() || toAiFailure(error), personalSource);
      const queueWaitMs = lease?.queueWaitMs
        ?? (failure.code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT ? failure.details?.queueWaitMs ?? null : null);
      recordAiValidation({
        code: failure.code,
        serviceFailure: isServiceFailure(failure),
        details: failure.details,
        queueWaitMs,
        durationMs: now() - startedAt
      });
      throw failure;
    } finally {
      deadline?.dispose();
      lease?.release();
    }
  }

  return { completeChat, streamChat, runToolSession, validatePersonalCredential, embedTexts, embedServerCatalogue, rerankTexts, transcribeAudio };
}
