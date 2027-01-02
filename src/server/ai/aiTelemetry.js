import 'server-only';
import { ANSWER_CHART_TYPES } from '../../domain/ai/answerChart.js';
import { AI_CREDENTIAL_SOURCES } from '../../domain/ai/aiCredentialPolicy.js';
import { AI_ERROR_CODES, aiErrorDefinition, isAiErrorCode } from '../../domain/ai/aiErrorCatalog.js';
import { isKnownAiProfile } from '../../domain/ai/aiModelRegistry.js';
import { COMPONENTS, EVENT_SEVERITIES } from '../../domain/observability/eventModel.js';
import { GAUGE_KEYS, summarizeDurations } from '../../domain/observability/metrics.js';
import { logEvent } from '../observability/structuredLogger.js';
import { recordGauge, recordOperation } from '../observability/telemetryRegistry.js';
import { TOOL_ERROR_CODES } from './tools/toolErrors.js';

/**
 * Yapay zekâ telemetrisi (var olan kaydedici ve günlük üzerinden).
 *
 * İstem, yanıt metni, anahtar ve Sicil HİÇBİR kayda girmez. İşlem adları
 * `api.` ile başlamaz: yavaş model yanıtları API P95 uyarılarını kirletmez.
 * Her kayıt kendi hatasını yutar; bellekteki özet sınırlıdır.
 */

const STATE_KEY = Symbol.for('mergen-rota.ai-telemetry');
const LATENCY_SAMPLES = 200;
/**
 * Sağlayıcının sağlığını anlatan sonuçlar; anahtar ya da istek kararları erişim
 * sayılır. Sağlayıcının bulunamayan uç/model ya da yönlendirme yanıtı (ve
 * sabit deneme isteğinin reddi) dağıtım yapılandırmasının hatasıdır: herkesi
 * etkiler.
 */
const PROVIDER_HEALTH_FAILURES = new Set([
  AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
  AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID,
  AI_ERROR_CODES.AI_TIMEOUT,
  AI_ERROR_CODES.AI_RATE_LIMITED,
  AI_ERROR_CODES.AI_CONFIGURATION_ERROR
]);
/** Kurumsal anahtarla yapılan çağrının, kurumsal anahtara bağlı herkesi etkileyen sonuçları. */
const DEFAULT_KEY_FAILURES = new Set([
  AI_ERROR_CODES.AI_KEY_INVALID,
  AI_ERROR_CODES.AI_UNAUTHORIZED,
  AI_ERROR_CODES.AI_RATE_LIMITED
]);
const CAPACITY_CODES = new Set([AI_ERROR_CODES.AI_BUSY, AI_ERROR_CODES.AI_QUEUE_TIMEOUT]);
/** Paylaşılan kurumsal anahtarın reddedildiğini gösteren sonuçlar. */
const CORPORATE_KEY_FAILURES = new Set([AI_ERROR_CODES.AI_KEY_INVALID, AI_ERROR_CODES.AI_UNAUTHORIZED]);
const QUIET_CODES = new Set([
  AI_ERROR_CODES.AI_BUSY,
  AI_ERROR_CODES.AI_QUEUE_TIMEOUT,
  AI_ERROR_CODES.AI_CANCELLED
]);

function createState() {
  return {
    startedAt: new Date().toISOString(),
    requests: 0,
    succeeded: 0,
    outcomes: {},
    bySource: { [AI_CREDENTIAL_SOURCES.PERSONAL]: 0, [AI_CREDENTIAL_SOURCES.DEFAULT]: 0, [AI_CREDENTIAL_SOURCES.MISSING]: 0 },
    byProfile: {},
    providerLatencyMs: [],
    queueWaitMs: [],
    // Akışlı yanıtlar: algılanan hız (ilk metin) ve üretim süresi örnekleri ile sonuç sayaçları.
    firstTokenMs: [],
    streamGenerationMs: [],
    streams: { completed: 0, cancelled: 0, timeout: 0, interrupted: 0, failed: 0 },
    assistantTurns: { completed: 0, failed: 0, cancelled: 0, lastFailure: null },
    // Rota verisi araçları: yalnızca araç adı, sonuç sınıfı ve süre (içerik YOK).
    tools: { calls: 0, byOutcome: {}, byTool: {}, latencyMs: [], lastFailure: null },
    // Kanıta dayalı yanıtların sonucu: grounded (kanıtlı), direct (araçsız), failed (doğrulanamadı).
    grounding: { grounded: 0, general_redirect: 0, clarification: 0, abstained: 0, not_found: 0, unavailable: 0, failed: 0, repaired: 0, disclosed: 0, serverSelected: 0, rounds: [], evidence: [],
      escalations: { total: 0, byReason: {}, byOutcome: {} } },
    // Aşama 4C planlayıcısı: karar, anlamsal durum, aday sayısı, bildirim/düzeltme sayısı ve süre (soru, istem ya da plan içeriği YOK).
    planner: { decisions: { rota: 0, general: 0, clarify: 0, abstain: 0, invalid: 0, text_fields: 0 }, multiPart: 0,
      semantic: { reranked: 0, first_stage: 0, unavailable: 0 }, semanticReasons: {}, rejections: {}, declarations: [], candidates: [], latencyMs: [] },
    // Anlamsal aday keşfi: yalnızca sonuç, başarısızlık sınıfı, dizin kullanımı ve süre (sorgu, vektör ya da aday metni YOK).
    semantic: { retrievals: 0, byStatus: { reranked: 0, first_stage: 0, unavailable: 0, cancelled: 0 }, failures: {},
      index: { hit: 0, built: 0, shared: 0 }, latencyMs: [], lastFailure: null },
    // Görünür çıktı üretmeden biten model çağrıları (tanı günlüğe yazılır).
    emptyCompletions: 0,
    retries: 0,
    lastSuccessAt: null,
    // Hizmet hatası (sağlayıcı öncesi de olabilir: rehber, anahtar tablosu, iç
    // hata). Sıra sayacı taşır: daha sonraki başarılı bir istek onu geride bırakır.
    lastFailure: null,
    // Uçtan uca istek ve doğrulama sonuçlarının tekdüze sırası.
    requestSequence: 0,
    lastOkSequence: 0,
    // Paylaşılan yapay zekâ kapasitesinin dolması (küresel ya da model sınırı); sağlığı etkiler.
    lastBusyAt: null,
    lastQueueTimeoutAt: null,
    // Kira ÖNCESİ rehber denetiminin (SQL) sınırlı kapısının dolması: yapay zekâ
    // kapasitesinden ayrı bir darboğazdır, ayrı bildirilir.
    lastDirectoryBusyAt: null,
    // Tek kullanıcının kendi sınırı; hizmet sağlığı değildir, yalnızca izlenir.
    lastUserLimitAt: null,
    provider: {
      lastContactAt: null,
      lastFailureAt: null,
      lastFailureCode: null,
      lastLatencyMs: null,
      // Milisaniye damgaları eşitlenebilir; sıra tekdüze sayaçla tutulur.
      sequence: 0,
      lastOutcome: null,
      // Kurumsal anahtarın son reddi ayrı tutulur: kişisel anahtarla yapılan
      // başarılı bir çağrı sağlayıcıya erişimi kanıtlar ama kurumsal anahtarla
      // çalışan kullanıcıların sorununu gidermez. Yalnızca kurumsal anahtarla
      // yapılan başarılı bir çağrı bu kaydı temizler.
      defaultKey: { lastFailureAt: null, lastFailureCode: null }
    }
  };
}

function state() {
  const current = globalThis[STATE_KEY] ||= createState();
  current.planner ||= createState().planner;
  current.grounding.abstained ??= 0;
  if (current.grounding.presentation) current.grounding.presentation.unavailable = safeCount(current.grounding.presentation.unavailable) ?? 0;
  return current;
}

function safely(work) {
  try {
    work();
  } catch {
    // Telemetri hatası yapay zekâ isteğini etkilemez.
  }
}

function pushSample(list, value) {
  if (value == null || !Number.isFinite(value)) return;
  list.push(Math.max(0, Math.round(value)));
  if (list.length > LATENCY_SAMPLES) list.shift();
}

/**
 * Kapasite reddi ya da sıra süre aşımı PAYLAŞILAN kapasiteyi mi anlatıyor?
 *
 * Yalnızca kullanıcının kendi etkin/sıra sınırına takılan istek hizmetin dolu
 * olduğunu göstermez; küresel sıra, küresel etkin sınır, model sınırı ya da
 * rehber denetiminin sınırlı sırası gösterir.
 */
function sharedCapacityPressure(details) {
  if (details?.scope === 'global') return true;
  return details?.saturation !== 'user';
}

/**
 * Sonucun HİZMET hatası olup olmadığı; katalog varsayılanı kaynağa göre
 * düzeltilir: kişisel anahtarın oran sınırı yalnızca o anahtarı, kullanıcının
 * kendi etkin/sıra sınırı yalnızca o kullanıcıyı anlatır (hizmet hatası
 * değildir); reddedilen KURUMSAL anahtar (401/403) ise kişisel anahtarı olmayan
 * herkesi etkiler (hizmet hatasıdır).
 */
function outcomeOf(code, serviceFailure, { source = null, details = null } = {}) {
  if (!isAiErrorCode(code)) return { code: String(code).slice(0, 60), serviceFailure: Boolean(serviceFailure) };
  const definition = aiErrorDefinition(code);
  if (definition.code === AI_ERROR_CODES.AI_RATE_LIMITED && source === AI_CREDENTIAL_SOURCES.PERSONAL) {
    return { code: definition.code, serviceFailure: false };
  }
  if (source === AI_CREDENTIAL_SOURCES.DEFAULT && CORPORATE_KEY_FAILURES.has(definition.code)) {
    return { code: definition.code, serviceFailure: true };
  }
  if (CAPACITY_CODES.has(definition.code) && !sharedCapacityPressure(details)) {
    return { code: definition.code, serviceFailure: false };
  }
  return { code: definition.code, serviceFailure: definition.serviceFailure };
}

/**
 * Ağ geçidi hatasının hizmet sağlığı sınıfı, `ai.request` kaydıyla AYNI kural
 * (`outcomeOf`): anahtarın kaynağı ve kapasite kapsamı hatanın ayrıntısından
 * okunur. Ağ geçidini çağıran katmanlar (ör. anlamsal keşif) ikinci bir
 * sınıflandırma yazmaz.
 */
export function aiFailureServiceHealth(error) {
  const details = error?.details ?? null;
  return outcomeOf(error?.code, error?.serviceFailure, { source: details?.credentialSource ?? null, details }).serviceFailure;
}

/**
 * Kapasite sonucunu paylaşılan baskı ya da kullanıcının kendi sınırı olarak
 * işaretler. Rehber denetimi kapısının dolması yapay zekâ kapasitesiyle
 * karıştırılmaz: o istekler kapasite denetimine hiç ulaşmamıştır.
 */
function noteCapacityOutcome(current, code, details, at) {
  if (!CAPACITY_CODES.has(code)) return;
  if (!sharedCapacityPressure(details)) current.lastUserLimitAt = at;
  else if (details?.saturation === 'directory') current.lastDirectoryBusyAt = at;
  else if (code === AI_ERROR_CODES.AI_BUSY) current.lastBusyAt = at;
  else current.lastQueueTimeoutAt = at;
}

/** Uçtan uca sonucu sıraya yazar; hizmet hatası sıra numarasıyla saklanır. */
function noteServiceOutcome(current, outcome, at) {
  current.requestSequence += 1;
  if (!outcome) current.lastOkSequence = current.requestSequence;
  else if (outcome.serviceFailure) current.lastFailure = { code: outcome.code, at, sequence: current.requestSequence };
}

/** Sıra beklemesi (süresi dolan bekleme dâhil) özet ve işlem ölçümüne girer. */
function recordQueueWait(current, { queueWaitMs, code }) {
  if (queueWaitMs == null) return;
  pushSample(current.queueWaitMs, queueWaitMs);
  const timedOut = code === AI_ERROR_CODES.AI_QUEUE_TIMEOUT;
  recordOperation({
    operation: 'ai.queue.wait',
    durationMs: queueWaitMs,
    ok: !timedOut,
    code: timedOut ? AI_ERROR_CODES.AI_QUEUE_TIMEOUT : null
  });
}

function logFailure({ outcome, source, profile, model, durationMs, attempts, details }) {
  if (QUIET_CODES.has(outcome.code)) return;
  // Kullanıcının kendi anahtarı ya da isteği kaynaklı sonuçlar hizmet sorunu
  // değildir; reddedilen KURUMSAL anahtar ise hizmet hatası olarak sınıflanır
  // (bkz. `outcomeOf`). Kurumsal anahtarla yapılmış olsa da geçersiz istek
  // (400/413/422) işletim günlüğüne girmez.
  if (!outcome.serviceFailure) return;
  const severe = outcome.code === AI_ERROR_CODES.AI_CONFIGURATION_ERROR || outcome.code === AI_ERROR_CODES.AI_INTERNAL_ERROR;
  logEvent({
    severity: severe ? EVENT_SEVERITIES.ERROR : EVENT_SEVERITIES.WARNING,
    component: COMPONENTS.AI,
    operation: 'ai.request',
    code: outcome.code,
    message: 'Yapay zekâ isteği tamamlanamadı.',
    durationMs,
    // Alan adı bilinçli olarak `credential` içermez: ortak temizleyici o adı
    // maskeler, oysa kaynak (personal/default/missing) gizli bilgi değildir.
    context: {
      profile,
      model,
      keySource: source,
      attempts,
      providerStatus: details?.providerStatus ?? null,
      networkCode: details?.networkCode ?? null,
      reason: details?.reason ?? null
    }
  });
}

/**
 * Uçtan uca istek sonucu (sıra beklemesi dâhil). `code` yoksa istek başarılıdır;
 * `serviceFailure` yalnızca yapay zekâ kataloğu dışındaki sunucu kodları için
 * okunur. Yinelemeler burada değil, gerçekleştikleri anda (`recordAiRetry`)
 * sayılır. `sharedKeyVerdict: false`, ret kodunun kurumsal anahtarın kendisini anlatmadığını söyler (ör. isteğe bağlı
 * bir yeteneğe izni yok).
 */
const recordedFailures = new WeakSet();

export function recordAiRequest({
  profile, model = null, source = null, code = null, serviceFailure = false, details = null,
  durationMs, queueWaitMs = null, attempts = 1, error = null, sharedKeyVerdict = true
}) {
  let outcome = null;
  safely(() => {
    outcome = code ? outcomeOf(code, serviceFailure, { source: sharedKeyVerdict ? source : null, details }) : null;
    const current = state();
    const now = new Date().toISOString();
    current.requests += 1;
    noteServiceOutcome(current, outcome, now);
    if (!outcome) {
      current.succeeded += 1;
      current.lastSuccessAt = now;
    } else {
      current.outcomes[outcome.code] = (current.outcomes[outcome.code] || 0) + 1;
      noteCapacityOutcome(current, outcome.code, details, now);
    }
    if (Object.hasOwn(current.bySource, source)) current.bySource[source] += 1;
    if (isKnownAiProfile(profile)) current.byProfile[profile] = (current.byProfile[profile] || 0) + 1;
    recordOperation({
      operation: 'ai.request',
      durationMs,
      ok: !outcome?.serviceFailure,
      code: outcome?.serviceFailure ? outcome.code : null
    });
    // Sırada süresi dolan istek de beklemiştir: en kötü beklemeler özetten düşmez.
    recordQueueWait(current, { queueWaitMs, code: outcome?.code });
  });
  if (outcome) safely(() => {
    logFailure({ outcome, source, profile, model, durationMs, attempts, details });
    if (error && typeof error === 'object') recordedFailures.add(error);
  });
}

/**
 * Kişisel anahtarın açık doğrulaması; model üretimi içermez, ayrı ölçülür.
 * Aynı kapasite denetimini paylaştığı için kapasite reddi ve sıra beklemesi
 * sohbet isteğiyle aynı biçimde (paylaşılan baskı / kullanıcı sınırı) izlenir.
 */
export function recordAiValidation({ code = null, serviceFailure = false, details = null, queueWaitMs = null, durationMs }) {
  safely(() => {
    const current = state();
    const outcome = code ? outcomeOf(code, serviceFailure, { source: AI_CREDENTIAL_SOURCES.PERSONAL, details }) : null;
    const now = new Date().toISOString();
    noteServiceOutcome(current, outcome, now);
    if (outcome) noteCapacityOutcome(current, outcome.code, details, now);
    recordOperation({
      operation: 'ai.credential.validate',
      durationMs,
      ok: !outcome?.serviceFailure,
      code: outcome?.serviceFailure ? outcome.code : null
    });
    recordQueueWait(current, { queueWaitMs, code: outcome?.code });
  });
}

/**
 * Sağlayıcı çağrısının süresi ve erişilebilirlik izi.
 *
 * İşlem ölçümü (`recordOperation`) çağrının GERÇEK sonucunu anlatır: sağlayıcının
 * reddettiği her çağrı (kişisel anahtarın 401'i dâhil) başarısızdır. Sağlık izi
 * ise ayrı bir sorudur: varsayılan olarak HTTP yanıtı alınan her çağrı ERİŞİM
 * sayılır; yalnızca `PROVIDER_HEALTH_FAILURES` kodları sağlık hatasıdır. Çağıran,
 * sonucun PAYLAŞILAN sağlığı anlatıp anlatmadığını bildiğinde `healthFailure`
 * ile bunu açıkça belirtir: reddedilen KURUMSAL anahtar herkesi etkilediği için
 * hatadır, KİŞİSEL anahtarın oran sınırı ise yalnızca o anahtarı anlatır.
 *
 * `source` kurumsal anahtarsa sonuç kurumsal anahtarın izine de yazılır; o iz
 * yalnızca kurumsal anahtarın KABUL EDİLDİĞİ bir çağrıyla temizlenir.
 * `contact: false`, yanıtın paylaşılan yolun çalıştığını KANITLAMADIĞINI söyler
 * (ör. geçersiz anahtarla da verilen model listesi): gecikme örneklenir ama
 * erişim kaydedilmez. `keyAccepted` anahtarın kabulünü erişimden ayrı bildirir
 * (varsayılanı: başarılı ve erişim sayılan çağrı); `healthCode`, HTTP işlemi
 * başarılı olsa da paylaşılan yolu bozan sorunun (ör. modelin uçta olmaması)
 * sağlık izine yazılacak kodudur.
 *
 * Gecikme, sağlık sınıfından bağımsız olarak tamamlanan her çağrı için
 * örneklenir: en yavaş (süre aşımına uğrayan) çağrılar P95'ten düşmez. İptal
 * edilen çağrı sağlayıcının başarımını anlatmadığı için kaydedilmez.
 */
export function recordProviderCall({
  operation, latencyMs, code = null, healthFailure = null, healthCode = null, source = null, contact = true, keyAccepted = null
}) {
  if (code === AI_ERROR_CODES.AI_CANCELLED) return;
  safely(() => {
    const current = state();
    const unhealthy = typeof healthFailure === 'boolean' ? healthFailure : code != null && PROVIDER_HEALTH_FAILURES.has(code);
    const now = new Date().toISOString();
    recordOperation({ operation, durationMs: latencyMs, ok: code == null, code: code ?? null });
    current.provider.sequence += 1;
    current.provider.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    pushSample(current.providerLatencyMs, latencyMs);
    if (source === AI_CREDENTIAL_SOURCES.DEFAULT) {
      if (keyAccepted ?? (code == null && contact)) current.provider.defaultKey = { lastFailureAt: null, lastFailureCode: null };
      else if (DEFAULT_KEY_FAILURES.has(code)) current.provider.defaultKey = { lastFailureAt: now, lastFailureCode: code };
    }
    if (unhealthy) {
      current.provider.lastFailureAt = now;
      current.provider.lastFailureCode = healthCode ?? code;
      current.provider.lastOutcome = 'failure';
    } else if (contact) {
      current.provider.lastContactAt = now;
      current.provider.lastOutcome = 'contact';
    }
  });
}

/**
 * Akışlı yanıtın algılanan hızı ve sonucu. Ölçümler içerik TAŞIMAZ.
 *
 * - `firstTokenMs`: isteğin ağ geçidine girişinden ilk GÖRÜNÜR metin parçasına
 *   kadar (rehber denetimi, sıra ve sağlayıcının ilk yanıtı dâhil) —
 *   `ai.stream.first_token`.
 * - `providerStartMs`: sağlayıcı çağrısından başarılı HTTP yanıtına kadar —
 *   `ai.stream.provider_start`.
 * - `generationMs`: sağlayıcı çağrısından akışın tamamlanmasına kadar (yalnızca
 *   tamamlanan akışlar; işlem ölçümü `ai.provider.stream` ile ayrıca yazılır).
 * - `outcome`: `completed`, `cancelled`, `timeout`, `interrupted` (metin
 *   başladıktan sonra kesildi) ya da `failed` (metin başlamadan başarısız).
 */
export function recordAiStream({ outcome, firstTokenMs = null, providerStartMs = null, generationMs = null }) {
  safely(() => {
    const current = state();
    if (Object.hasOwn(current.streams, outcome)) current.streams[outcome] += 1;
    if (firstTokenMs != null && Number.isFinite(firstTokenMs)) {
      pushSample(current.firstTokenMs, firstTokenMs);
      recordOperation({ operation: 'ai.stream.first_token', durationMs: firstTokenMs, ok: true });
    }
    if (providerStartMs != null && Number.isFinite(providerStartMs)) {
      recordOperation({ operation: 'ai.stream.provider_start', durationMs: providerStartMs, ok: true });
    }
    if (generationMs != null) pushSample(current.streamGenerationMs, generationMs);
  });
}

/** Yineleme GERÇEKTEN başlarken sayılır ve günlüğe yazılır (sohbet ve doğrulama için aynı). */
export function recordAiRetry({ networkCode = null } = {}) {
  safely(() => {
    state().retries += 1;
  });
  safely(() => {
    logEvent({
      severity: EVENT_SEVERITIES.INFO,
      component: COMPONENTS.AI,
      operation: 'ai.provider.retry',
      code: 'AI_PROVIDER_RETRY',
      message: 'Sağlayıcıya bağlantı kurulamadı; istek bir kez yeniden denendi.',
      context: { networkCode }
    });
  });
}

/** Etkin ve sıradaki istek sayısı (tur aralığının zaman ağırlıklı ortalaması; bkz. aiRuntime.sampleAiLoad). */
export function recordAiLoad({ active, queued }, at = Date.now()) {
  safely(() => {
    recordGauge(GAUGE_KEYS.AI_ACTIVE_REQUESTS, active, at);
    recordGauge(GAUGE_KEYS.AI_QUEUED_REQUESTS, queued, at);
  });
}

function percentiles(samples) {
  const summary = summarizeDurations(samples);
  return { count: summary.count, p50Ms: summary.p50Ms, p95Ms: summary.p95Ms };
}

function countPercentiles(samples) {
  const { count, p50Ms, p95Ms } = percentiles(samples);
  return { count, p50Count: p50Ms, p95Count: p95Ms };
}

/** Sağlık görünümü için sınırlı özet; gizli bilgi taşımaz. */
export function aiTelemetrySnapshot() {
  const current = state();
  return {
    since: current.startedAt,
    requests: current.requests,
    succeeded: current.succeeded,
    outcomes: { ...current.outcomes },
    bySource: { ...current.bySource },
    byProfile: { ...current.byProfile },
    retries: current.retries,
    latency: {
      provider: percentiles(current.providerLatencyMs),
      queueWait: percentiles(current.queueWaitMs),
      firstToken: percentiles(current.firstTokenMs),
      streamGeneration: percentiles(current.streamGenerationMs)
    },
    streams: { ...current.streams },
    assistantTurns: { ...current.assistantTurns, lastFailure: current.assistantTurns.lastFailure ? { ...current.assistantTurns.lastFailure } : null },
    tools: {
      calls: current.tools.calls,
      byOutcome: { ...current.tools.byOutcome },
      byTool: Object.fromEntries(Object.entries(current.tools.byTool).map(([name, entry]) => [name, { ...entry }])),
      latency: percentiles(current.tools.latencyMs),
      lastFailure: current.tools.lastFailure ? { ...current.tools.lastFailure } : null
    },
    grounding: {
      grounded: current.grounding.grounded,
      general_redirect: current.grounding.general_redirect,
      clarification: current.grounding.clarification,
      abstained: current.grounding.abstained,
      not_found: current.grounding.not_found,
      unavailable: current.grounding.unavailable,
      failed: current.grounding.failed,
      repaired: current.grounding.repaired,
      disclosed: current.grounding.disclosed,
      serverSelected: current.grounding.serverSelected,
      presentation: current.grounding.presentation
        ? { ...current.grounding.presentation, byReason: { ...current.grounding.presentation.byReason } }
        : { composed: 0, narrative: 0, unavailable: 0, byReason: {}, charts: 0 },
      rounds: countPercentiles(current.grounding.rounds),
      evidence: countPercentiles(current.grounding.evidence),
      escalations: {
        total: current.grounding.escalations.total,
        byReason: { ...current.grounding.escalations.byReason },
        byOutcome: { ...current.grounding.escalations.byOutcome }
      }
    },
    planner: {
      decisions: { ...current.planner.decisions },
      multiPart: current.planner.multiPart,
      semantic: { ...current.planner.semantic },
      semanticReasons: { ...current.planner.semanticReasons },
      rejections: { ...current.planner.rejections },
      declarations: countPercentiles(current.planner.declarations),
      candidates: countPercentiles(current.planner.candidates),
      latency: percentiles(current.planner.latencyMs)
    },
    semantic: {
      retrievals: current.semantic.retrievals,
      byStatus: { ...current.semantic.byStatus },
      failures: { ...current.semantic.failures },
      index: { ...current.semantic.index },
      latency: percentiles(current.semantic.latencyMs),
      lastFailure: current.semantic.lastFailure ? { ...current.semantic.lastFailure } : null
    },
    emptyCompletions: current.emptyCompletions,
    lastSuccessAt: current.lastSuccessAt,
    lastFailure: current.lastFailure ? { ...current.lastFailure } : null,
    requestSequence: current.requestSequence,
    lastOkSequence: current.lastOkSequence,
    lastBusyAt: current.lastBusyAt,
    lastQueueTimeoutAt: current.lastQueueTimeoutAt,
    lastDirectoryBusyAt: current.lastDirectoryBusyAt,
    lastUserLimitAt: current.lastUserLimitAt,
    provider: { ...current.provider, defaultKey: { ...current.provider.defaultKey } }
  };
}

export function resetAiTelemetryForTests() {
  globalThis[STATE_KEY] = createState();
}

/**
 * Model üretimi ve yanıt kalıcılığı birlikte sonuçlandıktan sonra çağrılır.
 *
 * Her sonuç sayılır; ancak yalnızca HİZMET hatası (paylaşılan anahtarın reddi,
 * sağlayıcı/kalıcılık arızası, iç hata) sağlık görünümüne "son tur hatası"
 * olarak girer ve işletim günlüğüne yazılır. Kullanıcının kendi anahtarı ya da
 * isteği kaynaklı sonuçlar (geçersiz kişisel anahtar, kişisel oran sınırı,
 * reddedilen istek, silinmiş konuşma) herkese hizmet sorunu gibi görünmez;
 * sınıflandırma `recordAiRequest` ile aynıdır (`outcomeOf`).
 */
export function recordAssistantTurn({ code = null, source = null, details = null, serviceFailure = false, durationMs = 0, error = null }) {
  let outcome = null;
  safely(() => {
    const turns = state().assistantTurns;
    const cancelled = code === AI_ERROR_CODES.AI_CANCELLED;
    outcome = code && !cancelled ? outcomeOf(code, serviceFailure, { source, details }) : null;
    turns[code ? (cancelled ? 'cancelled' : 'failed') : 'completed'] += 1;
    if (!code) turns.lastFailure = null;
    else if (outcome?.serviceFailure) turns.lastFailure = { code: outcome.code, at: new Date().toISOString() };
    recordOperation({ operation: 'ai.assistant.turn', durationMs, ok: !outcome?.serviceFailure, code: outcome?.serviceFailure ? outcome.code : null });
  });
  if (outcome?.serviceFailure && !QUIET_CODES.has(outcome.code) && !recordedFailures.has(error)) {
    safely(() => logEvent({
      severity: [AI_ERROR_CODES.AI_CONFIGURATION_ERROR, AI_ERROR_CODES.AI_INTERNAL_ERROR, 'DATABASE_UNAVAILABLE'].includes(outcome.code)
        ? EVENT_SEVERITIES.ERROR : EVENT_SEVERITIES.WARNING, component: COMPONENTS.AI,
      operation: 'ai.assistant.turn', code: outcome.code, message: 'Bilgin turu tamamlanamadı.'
    }));
  }
}

/** Araç sonucu sınıfları: model ya da kullanıcı kaynaklı olanlar hizmet hatası değildir. */
const TOOL_SERVICE_FAILURES = new Set(['TIMEOUT', 'BUSY', 'DATABASE_UNAVAILABLE', 'INTERNAL']);
const MAX_TRACKED_TOOLS = 40;

/**
 * Tek araç çağrısı. Kayıt YALNIZCA araç adını, sonuç kodunu, süreyi ve sonuç
 * boyutunu taşır; bağımsız değişken, sonuç içeriği, Sicil ya da SQL taşımaz.
 */
export function recordAiToolCall({ tool, code = null, durationMs = 0, resultBytes = 0 }) {
  const failure = code != null && TOOL_SERVICE_FAILURES.has(code);
  safely(() => {
    const current = state().tools;
    const name = /^rota_[a-z_]{3,60}$/.test(String(tool)) ? String(tool) : 'unknown';
    current.calls += 1;
    const outcome = code || 'OK';
    current.byOutcome[outcome] = (current.byOutcome[outcome] || 0) + 1;
    if (current.byTool[name] || Object.keys(current.byTool).length < MAX_TRACKED_TOOLS) {
      const entry = current.byTool[name] ||= { calls: 0, failures: 0, lastLatencyMs: null, lastResultBytes: null };
      entry.calls += 1;
      if (failure) entry.failures += 1;
      entry.lastLatencyMs = Math.max(0, Math.round(durationMs));
      entry.lastResultBytes = Math.max(0, Math.round(resultBytes));
    }
    pushSample(current.latencyMs, durationMs);
    if (failure) current.lastFailure = { tool: name, code, at: new Date().toISOString() };
    recordOperation({ operation: 'ai.tool.call', durationMs, ok: !failure, code: failure ? code : null });
  });
  if (code === 'INTERNAL') {
    safely(() => logEvent({
      severity: EVENT_SEVERITIES.ERROR,
      component: COMPONENTS.AI,
      operation: 'ai.tool.call',
      code: 'AI_TOOL_INTERNAL_ERROR',
      message: 'Bilgin aracı beklenmeyen bir hatayla sonuçlandı.',
      durationMs,
      context: { tool: /^rota_[a-z_]{3,60}$/.test(String(tool)) ? String(tool) : 'unknown' }
    }));
  }
}

const SAFE_MODEL = /^[A-Za-z0-9._:/@+-]{1,120}$/;
const safeModel = (value) => (SAFE_MODEL.test(String(value ?? '')) ? String(value) : null);
const safeCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const millis = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : null);

/**
 * Görünür çıktı üretmeden biten model çağrısı. Yalnızca bitiş nedeni, belirteç
 * sayıları, süreler ve hangi olay türlerinin geldiği yazılır; istem, araç
 * verisi ya da model metni yazılmaz.
 */
export function recordEmptyCompletion({ profile, model = null, diagnostics = {} }) {
  safely(() => { state().emptyCompletions += 1; });
  safely(() => logEvent({
    severity: EVENT_SEVERITIES.WARNING,
    component: COMPONENTS.AI,
    operation: 'ai.provider.empty_completion',
    code: 'AI_EMPTY_COMPLETION',
    message: 'Model görünür bir yanıt üretmeden durdu.',
    durationMs: millis(diagnostics.providerMs),
    // Aşama F: sağlayıcının bildirdiği çıktı belirteci sayısı (içeriksiz). "out 0 tok" modelin hemen durduğunu, "out N tok" ise
    // modelin belirteç üretip ağ geçidinin görünür metin ya da araç çağrısı teslim etmediğini (ör. araç ayrıştırıcısı kaybı) ayırır.
    summary: `AI WARN empty completion | ${isKnownAiProfile(profile) ? profile : '-'} ${safeModel(model) || '-'} | finish ${safeFinishReason(diagnostics.finishReason) || '-'}`
      + ` | out ${safeCount(diagnostics.usage?.completion) ?? '?'} tok | ${seconds(millis(diagnostics.providerMs))}${diagnostics.reasoningOnly === true ? ' | reasoning only' : ''}`,
    context: {
      profile: isKnownAiProfile(profile) ? profile : null,
      model: safeModel(model),
      finishReason: safeFinishReason(diagnostics.finishReason),
      usage: {
        input: safeCount(diagnostics.usage?.input),
        reasoning: safeCount(diagnostics.usage?.reasoning),
        completion: safeCount(diagnostics.usage?.completion),
        visible: safeCount(diagnostics.usage?.visible)
      },
      toolCalls: diagnostics.toolCalls === true,
      firstEventMs: millis(diagnostics.firstEventMs),
      providerMs: millis(diagnostics.providerMs),
      reasoningReceived: diagnostics.reasoningReceived === true,
      textReceived: diagnostics.textReceived === true
    }
  }));
}

const SEMANTIC_STATUSES = new Set(['reranked', 'first_stage', 'unavailable', 'cancelled']);
const SEMANTIC_STAGES = new Set(['query', 'catalogue', 'embedding', 'index', 'rerank']);
const SEMANTIC_CATEGORIES = new Set([
  'query', 'catalogue', 'disabled', 'configuration', 'credential', 'capacity', 'timeout', 'provider', 'invalid_output', 'rejected', 'stale', 'internal'
]);
/** Teşhis kaydına ve günlüğe girmeyen sınıflar: sorgunun kendisi ve bilinçli olarak kapatılmış profil. */
const SEMANTIC_QUIET = new Set(['query', 'disabled']);
const SEMANTIC_INDEX_USES = new Set(['hit', 'built', 'shared']);
const SAFE_REASON = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * Anlamsal aday keşfinin sonucu (içeriksiz): durum (`reranked`, `first_stage`,
 * `unavailable`, `cancelled`), başarısızlığın evresi/sınıfı/güvenli kodu, dizinin
 * yeniden kullanımı (`hit`), kurulumu (`built`) ya da süren kurulumun paylaşımı
 * (`shared`), aday sayısı ve süre. Sorgu, vektör, skor ya da katalog metni
 * yazılmaz. `log`, ağ geçidinin görmediği anlamsal kusuru (sözleşmenin reddettiği
 * model çıktısı, bayat dizin, bozuk katalog) işletim günlüğüne yazdırır; ağ
 * geçidi hataları orada zaten kayıtlıdır. `serviceFailure`, ortak hata
 * kataloğunun (ağ geçidi kaydıyla aynı) sağlık sınıfıdır: kullanıcının eksik ya
 * da reddedilen anahtarı, geçersiz sorgusu ya da kapalı profil hizmet sağlığını
 * düşürmez; danışmanlığın yalnızca `unavailable` kaybı sağlık işlemine yazılır.
 */
export function recordSemanticRetrieval({ status, failure = null, serviceFailure = false, index = null, candidates = 0, durationMs = 0, log = false }) {
  const safeStatus = SEMANTIC_STATUSES.has(status) ? status : 'unavailable';
  const stage = SEMANTIC_STAGES.has(failure?.stage) ? failure.stage : null;
  const category = SEMANTIC_CATEGORIES.has(failure?.category) ? failure.category : (failure ? 'internal' : null);
  const reason = SAFE_REASON.test(String(failure?.reason ?? '')) ? failure.reason : null;
  const unhealthy = safeStatus === 'unavailable' && category != null && serviceFailure === true;
  safely(() => {
    const current = state().semantic;
    current.retrievals += 1;
    current.byStatus[safeStatus] += 1;
    if (category) {
      const key = `${stage ?? 'unknown'}.${category}`;
      current.failures[key] = (current.failures[key] || 0) + 1;
      if (!SEMANTIC_QUIET.has(category)) current.lastFailure = { stage, category, reason, at: new Date().toISOString() };
    }
    if (SEMANTIC_INDEX_USES.has(index)) current.index[index] += 1;
    pushSample(current.latencyMs, durationMs);
    recordOperation({ operation: 'ai.semantic.retrieve', durationMs, ok: !unhealthy, code: unhealthy ? `SEMANTIC_${category.toUpperCase()}` : null });
  });
  if (log && category && !SEMANTIC_QUIET.has(category)) {
    safely(() => logEvent({
      severity: category === 'invalid_output' ? EVENT_SEVERITIES.WARNING : EVENT_SEVERITIES.ERROR,
      component: COMPONENTS.AI,
      operation: 'ai.semantic.retrieve',
      code: 'AI_SEMANTIC_DEGRADED',
      message: 'Anlamsal aday keşfi danışmanlık olmadan sürdü.',
      durationMs: millis(durationMs),
      context: { status: safeStatus, stage, category, reason, candidates: safeCount(candidates) }
    }));
  }
}

const ESCALATION_REASONS = new Set(['SYNTHESIS_REQUIRED', 'VERIFICATION_FAILED', 'LENGTH', 'EMPTY_COMPLETION', 'REQUEST_DECLARATION', 'NARRATION_FAILED']);
/** Devrin biçimi: temiz yeniden planlama, hazır kanıtla seçim ya da doğrulanmış yanıtın anlatımı. */
const ESCALATION_KINDS = new Set(['plan', 'select', 'narrate']);
const ESCALATION_OUTCOMES = new Set(['grounded', 'clarification', 'abstained', 'not_found', 'unavailable', 'general_redirect', 'failed', 'timeout', 'error']);

/**
 * Standart kipteki kanıta dayalı turun Derin düşünme ile sonlandırılması:
 * istenen kip, kullanılan modeller, neden, kanıtın yeniden kullanılıp
 * kullanılmadığı ve son sonuç (içerik taşımaz). Ayrı günlük satırı yazılmaz:
 * dönen içeriksiz özet turun TEK tamamlanma kaydına (`ai.grounded.turn`) eklenir.
 */
export function recordGroundedEscalation({ requestedMode, models = [], reason, toolsReused = false, kind = null, outcome }) {
  const safeReason = ESCALATION_REASONS.has(reason) ? reason : 'OTHER';
  const safeOutcome = ESCALATION_OUTCOMES.has(outcome) ? outcome : 'other';
  safely(() => {
    const current = state().grounding.escalations;
    current.total += 1;
    current.byReason[safeReason] = (current.byReason[safeReason] || 0) + 1;
    current.byOutcome[safeOutcome] = (current.byOutcome[safeOutcome] || 0) + 1;
  });
  return Object.freeze({
    requestedMode: ['standard', 'deep'].includes(requestedMode) ? requestedMode : null,
    models: Object.freeze([...new Set(models.map(safeModel).filter(Boolean))].slice(0, 4)),
    reason: safeReason,
    kind: ESCALATION_KINDS.has(kind) ? kind : null,
    toolsReused: toolsReused === true,
    outcome: safeOutcome
  });
}

const PLANNER_DECISIONS = new Set(['rota', 'general', 'clarify', 'abstain', 'invalid', 'text_fields']);
const PLANNER_SEMANTIC_STATES = new Set(['reranked', 'first_stage', 'unavailable']);
const MAX_PLANNER_REJECTION_KINDS = 32;

/**
 * Planlayıcının veri okumadan önceki kararı (Aşama 4C): karar türü, çok bölümlü plan, anlamsal
 * danışmanlığın durumu ve aday sayısı, bildirim sayısı ve karara kadar geçen süre. Soru, istem,
 * plan, araç bağımsız değişkeni ya da Sicil yazılmaz. Karar öncesi hata `null` kararla yalnızca örneklere girer.
 */
export function recordPlannerDecision({ decision, parts = 0, semantic = 'unavailable', candidates = 0, declarations = 0, latencyMs = 0, semanticReason = null, revision = false }) {
  safely(() => {
    const current = state().planner;
    if (decision != null) current.decisions[PLANNER_DECISIONS.has(decision) ? decision : 'invalid'] += 1;
    if (parts > 1) current.multiPart += 1;
    // Temiz yeniden planlamanın kararı turun YERİNE GEÇEN kararıdır: turun anlamsal durumu ve örnekleri bir kez sayılmıştır.
    if (revision) return;
    const normalizedReason = semanticReason === 'AI_TIMEOUT' ? 'TIMEOUT' : semanticReason;
    const reason = ['TIMEOUT', 'PROFILE_DISABLED', 'PROFILE_NOT_CONFIGURED', 'MODEL_UNAVAILABLE', 'INTERNAL_UNAVAILABLE'].includes(normalizedReason) ? normalizedReason : 'OTHER';
    if (semantic === 'unavailable') current.semanticReasons[reason] = (current.semanticReasons[reason] || 0) + 1;
    current.semantic[PLANNER_SEMANTIC_STATES.has(semantic) ? semantic : 'unavailable'] += 1;
    pushSample(current.declarations, safeCount(declarations));
    pushSample(current.candidates, safeCount(candidates));
    pushSample(current.latencyMs, latencyMs);
  });
}

/**
 * Temiz yeniden planlamada atılan kararın sayımı geri alınır: "Planlayıcı kararları" turda gerçekten geçerli kalan
 * kararı anlatır (yerine geçen karar `revision` ile sayılır). Sayaç sıfırın altına inmez.
 */
export function retractPlannerDecision({ decision, parts = 0 }) {
  safely(() => {
    const current = state().planner;
    const key = PLANNER_DECISIONS.has(decision) ? decision : 'invalid';
    if (decision != null) current.decisions[key] = Math.max(0, current.decisions[key] - 1);
    if (parts > 1) current.multiPart = Math.max(0, current.multiPart - 1);
  });
}

/**
 * Reddedilen plan bildiriminin yalnızca sorun TÜRÜ (`$.population.tool:enum` → `enum`). Yol, değer ya
 * da model metni yazılmaz; tür sayısı sınırlıdır.
 */
export function recordPlannerRejection(detail) {
  safely(() => {
    const value = String(detail ?? '');
    const kind = /:([a-z][a-zA-Z-]{0,31})$/.exec(value)?.[1]
      || Object.values(TOOL_ERROR_CODES).find(code => value.endsWith(`:${code}`)) || 'invalid';
    const current = state().planner.rejections;
    if (Object.hasOwn(current, kind) || Object.keys(current).length < MAX_PLANNER_REJECTION_KINDS) current[kind] = (current[kind] || 0) + 1;
  });
}

/** Kanıta dayalı yanıtın sonucu (içerik taşımaz). */
export function recordGroundedAnswer({ outcome, rounds = 0, evidence = 0, repaired = false, disclosed = false }) {
  safely(() => {
    const current = state().grounding;
    if (Object.hasOwn(current, outcome) && typeof current[outcome] === 'number') current[outcome] += 1;
    if (repaired) current.repaired += 1;
    if (disclosed) current.disclosed += 1;
    pushSample(current.rounds, rounds);
    pushSample(current.evidence, evidence);
  });
}

const TURN_OUTCOMES = new Set(['grounded', 'clarification', 'abstained', 'not_found', 'unavailable', 'general_redirect', 'failed', 'error']);
const ROUND_PURPOSES = new Set(['plan', 'tools', 'follow-up', 'select', 'repair', 'declaration', 'retry', 'compose']);
const PRESENTATION_MODES = new Set(['composed', 'narrative', 'unavailable']);
const PRESENTATION_REASONS = new Set(['NO_CHOICE', 'LENGTH_UNAVAILABLE', 'SHEET_LIMIT', 'AUTHORIZATION', 'CITATION_SCOPE', 'BUDGET', 'TIMEOUT', 'PROVIDER', 'LENGTH', 'EMPTY', 'INVALID', 'INTERNAL',
  'DISABLED', 'NO_MODEL', 'MODEL_LAYOUT_REPLACED']);
const CHART_TYPES = new Set(ANSWER_CHART_TYPES);
const SAFE_ISSUE = /^[A-Z][A-Z0-9_]{0,40}$/;

/**
 * Yanıt düzeninin içeriksiz özeti: kip, düşüş nedeni ve sınırlı doğrulama kodu, blok sayısı, söylenen önerme
 * ve çizilen tablo sayısı, grafik türü, süre ve (anlatım devrinde) zayıf modelin reddedilen düzeninin kodu.
 */
function presentationSummary(value) {
  if (!value || typeof value !== 'object' || !PRESENTATION_MODES.has(value.mode)) return null;
  return {
    mode: value.mode,
    // Sunucunun belirlenimci düzeni mi (model düzeni değil): nitelendirme model düzenini sunucu yedeğinden ayırır.
    server: value.server === true,
    reason: PRESENTATION_REASONS.has(value.reason) ? value.reason : null,
    issue: SAFE_ISSUE.test(String(value.issue ?? '')) ? value.issue : null,
    blocks: safeCount(value.blocks),
    said: value.mode === 'composed' ? safeCount(value.said) ?? 0 : 0,
    ...(value.mode === 'composed' && safeCount(value.suppressed) > 0 ? { suppressed: value.suppressed } : {}),
    tables: value.mode === 'composed' ? safeCount(value.tables) ?? 0 : 0,
    notes: value.mode === 'composed' ? safeCount(value.notes) ?? 0 : 0,
    titled: value.mode === 'composed' && value.titled === true,
    // Aşama F: sunucunun bölümler arası bulgu sayısı (giriş/sonuç anlatımı; içerik değil yalnızca sayı).
    ...(value.mode === 'composed' && safeCount(value.findings) > 0 ? { findings: value.findings } : {}),
    chart: CHART_TYPES.has(value.chart) ? value.chart : null,
    charts: value.mode === 'composed' ? safeCount(value.charts) ?? 0 : 0,
    ms: millis(value.ms),
    rejected: SAFE_ISSUE.test(String(value.rejected ?? '')) ? value.rejected : null,
    // Düzyazı onarım sayıları (yalnızca sayı): düşen ve kısaltılan cümle, düşen grafik bloğu, sunucu tamamlaması.
    ...(value.mode === 'composed' && value.prose && typeof value.prose === 'object'
      ? { prose: { dropped: safeCount(value.prose.dropped) ?? 0, cut: safeCount(value.prose.cut) ?? 0, charts: safeCount(value.prose.charts) ?? 0,
        supplemented: safeCount(value.prose.supplemented) ?? 0 } } : {})
  };
}

const TURN_STATUS = Object.freeze({ grounded: 'OK', clarification: 'OK', abstained: 'OK', not_found: 'OK', general_redirect: 'OK', unavailable: 'WARN', failed: 'FAIL', error: 'FAIL' });
const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : '?');

/**
 * Kanıta dayalı turun KISA insan satırı; yalnızca içeriksiz bağlamdan kurulur (soru, yanıt, kayıt ya da
 * kimlik içermez). Örnek: `AI OK grounded 6.8s | Qwen -> gemma (plan: EMPTY_COMPLETION) | rounds 5: plan,
 * declaration, retry -> plan, compose | tools 1 | evidence 1 | 4D composed (say 2, table 1, chart bar, 0.7s)`.
 */
export function groundedTurnSummary(context, durationMs) {
  const rounds = Array.isArray(context?.rounds) ? context.rounds : [];
  const models = [];
  for (const round of rounds) {
    const model = round.model || round.configuredModel;
    if (model && models.at(-1) !== model) models.push(model);
  }
  const escalation = context.escalation;
  const route = `${models.join(' -> ') || '-'}${escalation ? ` (${escalation.kind || 'escalated'}: ${escalation.reason}${escalation.outcome && escalation.outcome !== context.outcome ? `, ${escalation.outcome}` : ''})` : ''}`;
  const steps = [];
  rounds.forEach((round, index) => {
    const label = `${index && round.profile !== rounds[index - 1].profile ? '-> ' : ''}${round.purpose || '?'}`;
    const last = steps.at(-1);
    if (last && last.label === label) last.count += 1;
    else steps.push({ label, count: 1 });
  });
  const trace = steps.map(({ label, count }) => (count > 1 ? `${label} x${count}` : label)).join(', ');
  const presentation = context.presentation;
  const narration = !presentation ? '4D -'
    : presentation.mode === 'composed'
      ? `4D composed${presentation.rejected ? ` after ${presentation.rejected}` : ''} (${presentation.titled ? 'title, ' : ''}say ${presentation.said}, table ${presentation.tables}${presentation.notes ? `, note ${presentation.notes}` : ''}${presentation.findings ? `, findings ${presentation.findings}` : ''}`
        + `${presentation.chart ? `, chart ${presentation.chart}` : ''}${presentation.ms != null ? `, ${seconds(presentation.ms)}` : ''})`
      : presentation.mode === 'narrative' && presentation.reason === 'NO_CHOICE' ? '4D narrative (no choice)'
        : `4D ${presentation.mode === 'narrative' ? 'fallback narrative' : presentation.mode} (${[presentation.reason, presentation.issue].filter(Boolean).join(': ') || '-'})`;
  const usage = context.usage?.input != null ? ` | tokens ${context.usage.input} in/${context.usage.completion ?? '?'} out` : '';
  return `AI ${TURN_STATUS[context.outcome] || 'FAIL'} ${context.outcome}${context.code ? ` ${context.code}` : ''} ${seconds(durationMs)} | ${route} | rounds ${rounds.length}${trace ? `: ${trace}` : ''}`
    + ` | tools ${context.toolCalls ?? 0}${context.toolFailures ? ` (${context.toolFailures} failed)` : ''} | evidence ${context.evidence ?? 0} | ${narration}${usage}`;
}
const FINISH_REASONS = new Set(['stop', 'end_turn', 'eos', 'stop_sequence', 'length', 'content_filter', 'tool_calls', 'function_call', 'error']);
export const safeFinishReason = (value) => FINISH_REASONS.has(value) ? value : null;

/**
 * Kanıta dayalı turun İÇERİKSİZ izi: her model turunun amacı, profili/modeli,
 * süresi, ilk olaya kadar geçen süre, çıktı sınırı, bitiş nedeni, çağrı sayısı ve
 * sağlayıcının bildirdiği belirteç sayıları; tur düzeyinde bildirim/düzeltme,
 * araç, SQL, yeniden doğrulama ve doğrulama süreleri, devir ve sonuç. Soru,
 * yanıt, araç bağımsız değişkeni ya da kanıt içeriği yazılmaz.
 */
export function recordGroundedTurn(trace = {}) {
  const outcome = TURN_OUTCOMES.has(trace.outcome) ? trace.outcome : 'error';
  const presentation = outcome === 'error' ? null : presentationSummary(trace.presentation);
  safely(() => {
    const grounding = state().grounding;
    if (trace.selectedBy === 'server') grounding.serverSelected += 1;
    if (presentation) {
      grounding.presentation ||= { composed: 0, narrative: 0, unavailable: 0, byReason: {}, charts: 0 };
      grounding.presentation[presentation.mode] += 1;
      if (presentation.reason) grounding.presentation.byReason[presentation.reason] = (grounding.presentation.byReason[presentation.reason] || 0) + 1;
      grounding.presentation.charts += presentation.charts;
    }
  });
  const allRounds = Array.isArray(trace.rounds) ? trace.rounds : [];
  const rounds = allRounds.slice(0, 16);
  // Her metrik ancak bütün model turları bildirdiyse tamdır; bilinmeyen kullanım sıfır değildir.
  const total = (key) => allRounds.length && (trace.modelRounds == null || trace.modelRounds === allRounds.length) && allRounds.every((round) => safeCount(round?.[key]) != null)
    ? allRounds.reduce((sum, round) => sum + round[key], 0) : null;
  const escalation = trace.escalation && typeof trace.escalation === 'object' ? {
    requestedMode: ['standard', 'deep'].includes(trace.escalation.requestedMode) ? trace.escalation.requestedMode : null,
    models: (Array.isArray(trace.escalation.models) ? trace.escalation.models : []).map(safeModel).filter(Boolean).slice(0, 4),
    reason: ESCALATION_REASONS.has(trace.escalation.reason) ? trace.escalation.reason : 'OTHER',
    kind: ESCALATION_KINDS.has(trace.escalation.kind) ? trace.escalation.kind : null,
    toolsReused: trace.escalation.toolsReused === true,
    outcome: ESCALATION_OUTCOMES.has(trace.escalation.outcome) ? trace.escalation.outcome : 'other'
  } : null;
  safely(() => {
    const context = groundedTurnContext(trace, { outcome, presentation, escalation, rounds, total });
    logEvent({
      severity: EVENT_SEVERITIES.INFO,
      component: COMPONENTS.AI,
      operation: 'ai.grounded.turn',
      code: 'AI_GROUNDED_TURN',
      message: 'Rota verisi turu tamamlandı.',
      durationMs: millis(trace.durationMs),
      summary: groundedTurnSummary(context, millis(trace.durationMs)),
      context
    });
  });
}

/** Turun tek tamamlanma kaydının içeriksiz bağlamı (JSON satırı ve kısa insan satırı aynı bağlamdan kurulur). */
function groundedTurnContext(trace, { outcome, presentation, escalation, rounds, total }) {
  return {
      outcome,
      code: isAiErrorCode(trace.code) ? trace.code : null,
      selectedBy: ['server', 'model'].includes(trace.selectedBy) ? trace.selectedBy : null,
      escalated: trace.escalated === true,
      ...(escalation ? { escalation } : {}),
      parts: safeCount(trace.parts),
      evidence: safeCount(trace.evidence),
      presentation,
      // Turun model kullanımı tek nesnede: bağlam alanı sınırı (25) ve kısa tek satır korunur.
      usage: { input: total('input'), completion: total('completion'), reasoning: total('reasoning'),
        firstEventMs: millis(rounds[0]?.firstEventMs), lengthStops: rounds.filter((round) => round?.finishReason === 'length').length },
      modelRounds: safeCount(trace.modelRounds),
      toolRounds: safeCount(trace.toolRounds),
      toolCalls: safeCount(trace.calls),
      toolFailures: safeCount(trace.failures),
      resultBytes: safeCount(trace.resultBytes),
      declarations: safeCount(trace.declarations),
      repairs: safeCount(trace.repairs),
      sqlMs: millis(trace.sqlMs),
      sqlQueries: safeCount(trace.queries),
      scopeLoads: safeCount(trace.authorizationLoads),
      ...(trace.resultScopeOmitted === true ? { resultScopeOmitted: true } : {}),
      revalidationMs: millis(trace.revalidationMs),
      verificationMs: millis(trace.verificationMs),
      rounds: rounds.map((round) => ({
        purpose: ROUND_PURPOSES.has(round?.purpose) ? round.purpose : null,
        profile: isKnownAiProfile(round?.profile) ? round.profile : null,
        model: safeModel(round?.model),
        configuredModel: safeModel(round?.configuredModel),
        modelMismatch: round?.modelMismatch === true,
        ms: millis(round?.durationMs),
        firstEventMs: millis(round?.firstEventMs),
        budget: safeCount(round?.budget),
        finish: safeFinishReason(round?.finishReason),
        calls: safeCount(round?.toolCalls),
        input: safeCount(round?.input),
        completion: safeCount(round?.completion),
        reasoning: safeCount(round?.reasoning)
      }))
  };
}
