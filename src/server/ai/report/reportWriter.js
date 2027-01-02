import 'server-only';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { AI_REPORT_PROFILES, isReportWriterProfile, REPORT_WRITER_TIMEOUT_BOUNDS } from '../../../domain/ai/aiModelRegistry.js';
import { buildReportComponentPlan, REPORT_COMPOSITION_SCHEMA_V3 } from '../../../domain/ai/report/reportComponentComposition.js';
import { parseReportDraft, REPORT_DRAFT_ERROR_CODES, ReportDraftError } from '../../../domain/ai/report/reportDraft.js';
import { bindReportPlan } from '../../../domain/ai/report/reportProvenance.js';
import { validateEvidencePackageContract } from '../../../domain/ai/report/reportRequest.js';
import { buildReportSectionPlan, REPORT_WRITING_CONTRACT, ReportPlanError, requireWriterStyle } from '../../../domain/ai/report/reportSectionPlan.js';
import { REPORT_STRUCTURE_VERSION } from '../../../domain/ai/report/reportStructure.js';
import { REPORT_SOURCE_PROMPT_EXTENSION, validateReportSourcePackage } from '../../../domain/ai/report/reportSources.js';
import { buildReportWriterMessages, REPORT_WRITER_PROMPT_VERSION, ReportPromptError } from '../../../domain/ai/report/reportWriterPrompt.js';
import { ServerPersistenceError } from '../../errors.js';
import { COMPONENTS, EVENT_SEVERITIES } from '../../../domain/observability/eventModel.js';
import { logEvent } from '../../observability/structuredLogger.js';
import { AiError } from '../aiErrors.js';

/**
 * Bilgin Aşama 4I-B — yönetici raporu anlatı yazarı (sunucu).
 *
 * Akış: yetkili kanıt paketi (4I-A) → sözleşme doğrulaması → belirlenimci bölüm planı → yazar istemi →
 * ağ geçidi üzerinden model çağrısı → yetkinin yeniden doğrulanması → değiştirilmemiş yanıtın ayrıştırılması →
 * doğrulanmış taslak.
 *
 * Yazar SQL çalıştırmaz, araç çağırmaz, veri istemez ve yetki kararı vermez. Kimlik, kapasite, süre sınırı,
 * iptal ve profil çözümü mevcut ağ geçidindedir (`completeChat`); bu modül daha güçlü modele sessiz geçiş ya da
 * sınır yükseltmesi yapmaz. Gelen yanıt JSON olarak okunamıyorsa ya da kesilmişse aynı istem bir kez daha
 * yazdırılır: model örneklemeyle yazdığından bozuk yanıt çoğunlukla o çağrıya özgüdür. Yanıt onarılmaz ve iki yanıt
 * birleştirilmez. Okunan ama sözleşmeyi çiğneyen taslak (ör. izinsiz atıf) ile ağ, yetki, kota, süre ve model kimliği
 * hataları yinelenmez. Taslak, istem, not ve kanıt içeriği
 * günlüğe yazılmaz.
 */

/** Taslak başına en çok yazım çağrısı: ilk yazım ve okunamayan yanıttan sonra tek yeniden yazım. */
export const REPORT_WRITER_CALLS_PER_DRAFT = 2;
/** Plan iletisindeki isteğe bağlı editoryal alanın sözleşme sürümü (4I-D). */
export const REPORT_EDITORIAL_PROMPT_EXTENSION = 'editoryal-1';
/** Nitelendirme ve üretim yazarı aynı örnekleme ayarını kullanır. */
export const REPORT_WRITER_SAMPLING = Object.freeze({ temperature: 0.2, topP: 0.9 });
/** Model yanıtı döndükten sonraki son yetki denetimi için bağımsız üst süre sınırı (ms). */
export const REPORT_WRITER_REVALIDATION_TIMEOUT_MS = 15_000;
/**
 * Çıktı belirteci isteği: sözcük başına pay (Türkçe düzyazı + JSON + iddia eki), sabit pay ve akıl yürüten modellerin
 * düşünme payı. Düşünme belirteçleri çoğu uçta aynı sınırdan düşer; pay yetmezse yanıt kesilir ve taslak reddedilir.
 * Sonuç her durumda profilin `maxOutputTokens` sınırı ve modelin bağlam penceresiyle ağ geçidinde daraltılır.
 */
const TOKENS_PER_WORD = 6;
const FIXED_OUTPUT_TOKENS = 1500;
// Vekil koşusunda düşük eforlu akıl yürüten model bile rapor başına 20–42 bin düşünme belirteci harcadı; pay buna göre seçildi.
const REASONING_HEADROOM_TOKENS = 40960;
const MAX_REQUESTED_OUTPUT_TOKENS = 65536;
/** 4I-E3B/C: bileşen önerileri için ek çıktı payı (yalnızca bileşen uzantılı planda). */
const COMPONENT_OUTPUT_TOKENS = 6000;

const NORMAL_FINISH_REASONS = new Set(['stop', 'end_turn', 'stop_sequence', 'eos', 'eos_token']);
const TRUNCATED_FINISH_REASONS = new Set(['length', 'max_tokens', 'max_output_tokens']);

/** Sağlayıcı bitiş nedenini küçük harfe indirger ve kesilme eşanlamlılarını `length` altında toplar. */
function normalizeFinishReason(finishReason) {
  if (typeof finishReason !== 'string') return null;
  const normalized = finishReason.trim().toLowerCase();
  if (!normalized) return null;
  return TRUNCATED_FINISH_REASONS.has(normalized) ? 'length' : normalized;
}

function writerFailure(code, reason, extra = {}) {
  return new AiError(code, { details: { reason, ...extra } });
}

function cancelled(signal) {
  if (signal?.aborted) throw new AiError(AI_ERROR_CODES.AI_CANCELLED);
}

/**
 * İstemci iptali ya da bağımsız süre aşımı durumunda yavaş dönen yeniden doğrulamayı beklemeden keser;
 * süreölçer ve dinleyicileri her yolda temizler.
 */
function raceWithCancel(run, signal, timeoutMs = null) {
  cancelled(signal);
  const boundedTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : null;
  if (!signal && boundedTimeout == null) return Promise.resolve().then(() => run(null));
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onAbort = () => {
      controller.abort();
      finish(reject, new AiError(AI_ERROR_CODES.AI_CANCELLED));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (boundedTimeout != null) {
      timer = setTimeout(() => {
        controller.abort();
        finish(reject, writerFailure(AI_ERROR_CODES.AI_TIMEOUT, 'REPORT_WRITER_REVALIDATION_TIMEOUT'));
      }, boundedTimeout);
    }
    Promise.resolve()
      .then(() => run(controller.signal))
      .then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

async function assertStillAuthorized(revalidate, signal, timeoutMs = null) {
  const stillAuthorized = await raceWithCancel((revalidationSignal) => revalidate({ signal: revalidationSignal ?? signal }), signal, timeoutMs);
  cancelled(signal);
  if (stillAuthorized !== true) {
    throw new ServerPersistenceError('AUTHORIZATION_CHANGED', 'Rapor yazımı sırasında yetki kapsamı değiştiği için taslak döndürülmedi.');
  }
}

function validateWriterEvidence(evidencePackage, sourcePackage) {
  const contract = validateEvidencePackageContract(evidencePackage);
  if (!contract.ok) {
    // Sorunların yalnızca sayısı taşınır; sorun etiketleri kanıt kimliği içerebilir ama metin içermez.
    throw writerFailure(AI_ERROR_CODES.AI_REQUEST_INVALID, 'REPORT_EVIDENCE_INVALID', { problemCount: contract.problems.length });
  }
  if (!sourcePackage) return sourcePackage;
  try {
    return validateReportSourcePackage(sourcePackage);
  } catch (error) {
    if (error?.name !== 'ReportSourceContractError') throw error;
    throw writerFailure(AI_ERROR_CODES.AI_REQUEST_INVALID, 'REPORT_WRITER_SOURCES_INVALID');
  }
}

function writerServerCards(style) {
  const cards = style?.gorseller?.gosterge_kartlari;
  if (cards == null) return undefined;
  if (!Array.isArray(cards)) throw new ReportPlanError('STYLE_INVALID', 'gorseller.gosterge_kartlari');
  return Object.freeze([...cards]);
}

/**
 * Üretim yazarı ve nitelendirme betikleri aynı girdilerle bayt düzeyinde aynı istemi hazırlar.
 *
 * @param {{ evidencePackage: object, style: object, profile?: string, kapaliBolumler?: string[], yapi?: object|null }} input - Girdiler.
 *   `profile` yalnızca çağrılacak modeli belirler; plan, istem ve çıktı isteği bütün yazar profillerinde aynıdır.
 *   `yapi` 4I-E2 rapor yapısıdır; verilmezse istem E1 istemiyle bayt düzeyinde aynıdır.
 *   `comparisonTable`, belgede proje tablosunun yerini karşılaştırma tablosu seçiminin aldığını bildirir.
 * @returns {{ plan: object, messages: object[], profile: string, maxOutputTokens: number, sampling: object, promptVersion: string }} İstek.
 */
export function prepareReportWriterRequest({ evidencePackage, style, profile = AI_REPORT_PROFILES.WRITER, kapaliBolumler = [], editoryal = null, sourcePackage = null, yapi = null, bilesenler = null, comparisonTable = false }) {
  if (!isReportWriterProfile(profile)) throw writerFailure(AI_ERROR_CODES.AI_REQUEST_INVALID, 'REPORT_WRITER_PROFILE_INVALID');
  sourcePackage = validateWriterEvidence(evidencePackage, sourcePackage);
  try {
    const writerStyle = requireWriterStyle(style);
    let plan = buildReportSectionPlan(evidencePackage, writerStyle, {
      kapaliBolumler,
      editoryal,
      kaynakKimlikleri: (sourcePackage?.kaynaklar ?? []).map((source) => source.kimlik),
      parcaKaynaklari: (sourcePackage?.parcalar ?? []).map((chunk) => chunk.kaynak),
      ...(yapi != null ? { yapi, preserveCustomMode: Boolean(bilesenler) } : {})
    });
    // 4I-E3B/C: bileşen tercihi verildiyse plan bölüm başına izinli türleri taşır; verilmezse plan ve istem aynıdır.
    if (bilesenler) plan = bindReportPlan(Object.freeze({ ...plan, bilesenler: buildReportComponentPlan(plan, bilesenler) }), evidencePackage);
    const serverCards = writerServerCards(style);
    const messages = buildReportWriterMessages({ evidencePackage, plan, style: writerStyle, sourcePackage, serverCards, comparisonTable });
    const maxOutputTokens = Math.min(MAX_REQUESTED_OUTPUT_TOKENS, plan.sozcuk_araligi[1] * TOKENS_PER_WORD + FIXED_OUTPUT_TOKENS + REASONING_HEADROOM_TOKENS
      + (bilesenler ? COMPONENT_OUTPUT_TOKENS : 0));
    return Object.freeze({
      plan,
      messages,
      serverCards,
      comparisonTable,
      profile,
      maxOutputTokens,
      sampling: REPORT_WRITER_SAMPLING,
      promptVersion: REPORT_WRITER_PROMPT_VERSION
    });
  } catch (error) {
    if (error instanceof ReportPlanError || error instanceof ReportPromptError) {
      throw writerFailure(AI_ERROR_CODES.AI_REQUEST_INVALID, `REPORT_WRITER_${error.code}`);
    }
    throw error;
  }
}

/**
 * Model kimliğini değerlendirir. Sohbet modellerinde kayıt takma ad (`reportedModels`) tanımlamadığından
 * bildirilen kimlik yapılandırılan model adıyla bire bir eşleşmelidir; farklıysa taslak reddedilir.
 * Kimlik bildirilmemişse taslak kullanılabilir ama doğrulanmamış olarak işaretlenir (nitelendirmede geçersiz).
 */
export function assessReportWriterModelIdentity({ model = null, configuredModel = null }) {
  if (typeof model !== 'string' || !model) return { reported: null, configured: configuredModel, verified: false };
  if (!configuredModel || model !== configuredModel) {
    throw writerFailure(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, 'REPORT_WRITER_MODEL_MISMATCH');
  }
  return { reported: model, configured: configuredModel, verified: true };
}

/**
 * Değiştirilmemiş model yanıtını taslağa çevirir. Kesilen (`length`) ya da normal bitmemiş (`content_filter`,
 * `tool_calls` vb.) yanıt kısmi/geçersiz çıktıdır ve ayrıştırılmadan reddedilir; JSON kazıma, eksik parçayı
 * tamamlama ya da metni düzeltme yapılmaz.
 */
const KNOWN_ABNORMAL_FINISH_REASONS = new Set(['content_filter', 'tool_calls', 'function_call']);

/** Kesilme veya olağandışı bitiş nedenlerini yazar sözleşmesi hatalarına çevirir. */
export function throwIfAbnormalFinishReason(finishReason) {
  const normalizedFinish = normalizeFinishReason(finishReason);
  if (normalizedFinish === 'length') throw writerFailure(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, 'REPORT_DRAFT_TRUNCATED');
  if (normalizedFinish && !NORMAL_FINISH_REASONS.has(normalizedFinish)) {
    const safeReason = KNOWN_ABNORMAL_FINISH_REASONS.has(normalizedFinish) ? normalizedFinish : 'other';
    throw writerFailure(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, 'REPORT_DRAFT_INCOMPLETE_FINISH', { finishReason: safeReason });
  }
}

export function finalizeReportWriterResponse({ text, finishReason = null, plan, evidencePackage, sourcePackage = null, flaggedClaims = null, componentIssues = null, serverCards = undefined, comparisonTable = false }) {
  throwIfAbnormalFinishReason(finishReason);
  try {
    return parseReportDraft(text, { plan, evidencePackage, sourcePackage, serverCards, comparisonTable, ...(flaggedClaims ? { flaggedClaims } : {}), ...(componentIssues ? { componentIssues } : {}) });
  } catch (error) {
    if (error instanceof ReportDraftError) {
      throw writerFailure(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, 'REPORT_DRAFT_INVALID', {
        draftCode: error.code,
        path: error.path,
        ...(error.reason ? { draftReason: error.reason } : {})
      });
    }
    throw error;
  }
}

const UNREADABLE_DRAFT_CODES = new Set([REPORT_DRAFT_ERROR_CODES.EMPTY, REPORT_DRAFT_ERROR_CODES.NOT_JSON]);

/** Yanıt geldi ama ortada okunacak bir taslak yok: boş, JSON değil ya da çıktı sınırında kesildi. */
function isUnreadableDraft(error) {
  return error instanceof AiError
    && (error.details?.reason === 'REPORT_DRAFT_TRUNCATED' || UNREADABLE_DRAFT_CODES.has(error.details?.draftCode));
}

/** Okunamayan yanıtı içeriksiz kaydeder: ret kodu, belirteç sayıları, metnin uzunluğu ve JSON nesnesi olarak başlayıp bittiği. */
function logUnreadableDraft(error, { result, attempt, durationMs }) {
  const { reason, draftCode = null } = error.details;
  const text = String(result.text ?? '').trim();
  logEvent({
    severity: EVENT_SEVERITIES.WARNING,
    component: COMPONENTS.AI,
    operation: 'ai.report.writer',
    code: 'REPORT_DRAFT_UNREADABLE',
    message: 'Model yanıtı rapor taslağı olarak okunamadı.',
    durationMs,
    context: {
      attempt, reason, draftCode,
      usage: { completion: result.usage?.completionTokens ?? null, reasoning: result.usage?.reasoningTokens ?? null },
      textChars: text.length,
      startsAsObject: text.startsWith('{'),
      endsAsObject: text.endsWith('}')
    }
  });
}

/** Gerçek üretim evresini bildirir. Gözlemci hatası yazımı ya da üretimi durduramaz. */
export function notifyReportProgress(observer, event) {
  if (typeof observer !== 'function') return;
  try {
    const result = observer(event);
    if (typeof result?.then === 'function') void Promise.resolve(result).catch(() => {});
  } catch { /* İlerleme gözlemcisi sonuca katılmaz. */ }
}

/**
 * Yetkili kanıt paketinden doğrulanmış yönetici raporu taslağı üretir.
 *
 * @param {object} input - Girdiler.
 * @param {object} input.evidencePackage - 4I-A `4i-kanit-1` paketi (yetki bağlamı içermez).
 * @param {object} input.style - Kanonik stil belgesinin ayrıştırılmış hâli.
 * @param {{ completeChat: Function }} input.gateway - Mevcut yapay zekâ ağ geçidi.
 * @param {(options: { signal: AbortSignal|null }) => Promise<boolean>} input.revalidate - Gönderim öncesinde ve
 *   içerik dönmeden önce güncel yetki ve rızayı doğrulayan sunucu denetimi; `true` dönmezse işlem durdurulur.
 * @param {string} [input.profile] - Yazar profili (`AI_REPORT_PROFILES`); varsayılan `report.writer`.
 * @param {string[]} [input.kapaliBolumler] - Kullanıcının kapattığı isteğe bağlı bölümler.
 * @param {object|null} [input.yapi] - 4I-E2 rapor yapısı (`rapor-yapisi-1`); ek model çağrısı gerektirmez.
 * @param {boolean} [input.comparisonTable] - Belgede proje tablosunun yerini karşılaştırma tablosu seçimi alıyorsa `true`.
 * @param {boolean} [input.flagClaimIssues] - Stüdyo: iddia ekindeki tek tek kayıt hataları taslağı düşürmez; sonuçta
 *   `sorunluIddialar` olarak döner. Varsayılan (kapalı) davranış 4I-B nitelendirmesiyle aynıdır.
 * @param {AbortSignal|null} [input.signal] - İstemci iptali.
 * @param {number} [input.revalidationTimeoutMs] - Gönderim öncesi ve üretim sonrası yetki doğrulaması için üst süre sınırı (ms).
 * @param {boolean} [input.rewriteUnreadable] - Okunamayan yanıt yeniden yazdırılsın mı; tek çağrıyı ölçen kıyaslar kapatır.
 * @returns {Promise<{ draft: object, plan: object, meta: object }>} Doğrulanmış taslak ve içeriksiz üstveri.
 * Belge üretimi için çağıran, yazara verdiği kanıt paketinin içeriğini değiştirmeden kullanır.
 * Kanıt anlık görüntüsü yazar sonucuna eklenmez.
 */
export async function writeExecutiveReportDraft({
  evidencePackage,
  style,
  gateway,
  revalidate,
  profile = AI_REPORT_PROFILES.WRITER,
  kapaliBolumler = [],
  editoryal = null,
  sourcePackage = null,
  yapi = null,
  bilesenler = null,
  comparisonTable = false,
  flagClaimIssues = false,
  signal = null,
  revalidationTimeoutMs = REPORT_WRITER_REVALIDATION_TIMEOUT_MS,
  rewriteUnreadable = true,
  now = () => performance.now(),
  onStage = null
}) {
  const stage = (name) => notifyReportProgress(onStage, name);
  cancelled(signal);
  if (typeof gateway?.completeChat !== 'function') throw writerFailure(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, 'REPORT_WRITER_GATEWAY_MISSING');
  if (typeof revalidate !== 'function') throw writerFailure(AI_ERROR_CODES.AI_CONFIGURATION_ERROR, 'REPORT_WRITER_REVALIDATION_MISSING');
  // Gönderim öncesi ve üretim sonrası yetki doğrulamalarının her ikisi de aynı bağımsız üst süre sınırıyla çalışır.
  const boundedRevalidationTimeoutMs = typeof revalidationTimeoutMs === 'number'
    && Number.isFinite(revalidationTimeoutMs) && revalidationTimeoutMs > 0
    ? revalidationTimeoutMs
    : REPORT_WRITER_REVALIDATION_TIMEOUT_MS;
  // İstem ve taslak doğrulaması aynı kanıt anlık görüntüsüne bağlanır; çağrı sırasında dış nesne değişse bile tutarlılık bozulmaz.
  let evidenceSnapshot;
  let sourceSnapshot = null;
  try {
    evidenceSnapshot = structuredClone(evidencePackage);
    // 4I-E1: ek kaynak paketi de aynı anlık görüntü ilkesiyle istem ve doğrulamaya bağlanır.
    if (sourcePackage) sourceSnapshot = validateReportSourcePackage(structuredClone(sourcePackage));
  } catch {
    throw writerFailure(AI_ERROR_CODES.AI_REQUEST_INVALID, sourcePackage && evidenceSnapshot ? 'REPORT_WRITER_SOURCES_INVALID' : 'REPORT_EVIDENCE_INVALID', { problemCount: 1 });
  }
  const request = prepareReportWriterRequest({ evidencePackage: evidenceSnapshot, style, profile, kapaliBolumler, editoryal, sourcePackage: sourceSnapshot, yapi, bilesenler, comparisonTable });
  stage('plan_hazir');
  const startedAt = now();
  let result = null;
  const writeOnce = async () => {
    // Boş yanıt da bir yanıttır (`requireText` verilmez): yetki, model kimliği ve bitiş nedeni onda da aynı yoldan denetlenir.
    // Ağ geçidi onu sağlık izine yine sağlayıcı hatası olarak yazar.
    result = await gateway.completeChat({
      profile: request.profile,
      messages: request.messages,
      maxOutputTokens: request.maxOutputTokens,
      sampling: request.sampling,
      signal,
      // İletiler sunucunun ürettiği sabit istektir: sağlayıcının 4xx yanıtı kullanıcı değil yapılandırma hatasıdır.
      callerInput: false,
      // Ağ hatasında sağlayıcı denemesi yinelenmez; yeniden yazım yalnızca okunamayan yanıt içindir.
      allowRetry: false,
      // Yeniden yazım yeni bir süre hakkı açmaz: iki çağrı birlikte raporun toplam süre sınırında kalır (sıra beklemesinin sınırı ayrıdır).
      maxTimeoutMs: Math.max(1, REPORT_WRITER_TIMEOUT_BOUNDS[1] - (now() - startedAt)),
      // Kuyruk beklemesi sırasında yetki ya da rıza kaldırıldıysa kanıt sağlayıcıya hiç gönderilmez; asılı doğrulama yuvayı tutamaz.
      beforeDispatch: (dispatchSignal) => assertStillAuthorized(revalidate, dispatchSignal ?? signal, boundedRevalidationTimeoutMs),
      onProviderAttempt: () => stage('yazim_basladi')
    });
    cancelled(signal);
    stage('yanit_dogrulaniyor');
    // Uzun süren yazım sırasında yetki ya da rıza değişmiş olabilir: geçersiz zaman aşımı girdisinde dahi varsayılan üst sınır korunur.
    await assertStillAuthorized(revalidate, signal, boundedRevalidationTimeoutMs);
    const identity = assessReportWriterModelIdentity(result);
    // Stüdyo yolu: iddia ekindeki tek tek kayıt hataları taslağı düşürmez, işaretlenir (yönetici kararı gerekir).
    const flaggedClaims = flagClaimIssues ? [] : null;
    // 4I-E3B/C: geçersiz bileşen önerileri yalnızca kendi yerinde ayıklanır; sorun kayıtları yönetici kararını bekler.
    const componentIssues = request.plan.bilesenler ? [] : null;
    const draft = finalizeReportWriterResponse({
      text: result.text, finishReason: result.finishReason, plan: request.plan, evidencePackage: evidenceSnapshot, sourcePackage: sourceSnapshot, flaggedClaims, componentIssues,
      // Kurumsal stilin kartları: model bileşenleri bu kartların ve (kartlar kapsamıyorsa) Şekil 1'in değerlerini yinelemez.
      serverCards: request.serverCards,
      comparisonTable: request.comparisonTable
    });
    return { identity, draft, flaggedClaims, componentIssues };
  };
  let written = null;
  let attempt = 1;
  while (!written) {
    const attemptStartedAt = now();
    try {
      written = await writeOnce();
    } catch (error) {
      if (!isUnreadableDraft(error)) throw error;
      logUnreadableDraft(error, { result, attempt, durationMs: now() - attemptStartedAt });
      if (!rewriteUnreadable || attempt >= REPORT_WRITER_CALLS_PER_DRAFT) throw error;
      attempt += 1;
      stage('yeniden_yaziliyor');
    }
  }
  const { identity, draft, flaggedClaims, componentIssues } = written;
  return Object.freeze({
    draft,
    plan: request.plan,
    ...(flaggedClaims ? { sorunluIddialar: Object.freeze(flaggedClaims) } : {}),
    ...(componentIssues ? { bilesenSorunlari: Object.freeze(componentIssues) } : {}),
    meta: Object.freeze({
      sozlesme: REPORT_WRITING_CONTRACT,
      istemSurumu: request.promptVersion,
      // İsteğe bağlı 4I-D editoryal plan alanı kullanıldıysa sürümü ayrıca kayda geçer (varsayılan istem değişmez).
      editoryalSurumu: request.plan.editoryal ? REPORT_EDITORIAL_PROMPT_EXTENSION : null,
      // 4I-E1: ek kaynak plan alanı ve kuralları kullanıldıysa sürümü (kaynaksız istem değişmez).
      ekKaynakSurumu: sourceSnapshot ? REPORT_SOURCE_PROMPT_EXTENSION : null,
      // 4I-E2: rapor yapısı plan alanı kullanıldıysa sürümü (yapısız istem değişmez).
      yapiSurumu: request.plan.yapi ? REPORT_STRUCTURE_VERSION : null,
      // 4I-E3B/C: bileşen uzantısı kullanıldıysa kompozisyon sürümü (bileşensiz meta alanı değişmez).
      ...(request.plan.bilesenler ? { bilesenSurumu: REPORT_COMPOSITION_SCHEMA_V3, bilesenSorunuSayisi: componentIssues.length } : {}),
      profil: request.profile,
      yapilandirilanModel: identity.configured,
      bildirilenModel: identity.reported,
      modelKimligiDogrulandi: identity.verified,
      cagriSayisi: attempt,
      sureMs: Math.max(0, now() - startedAt),
      // İkisi de taslağı veren çağrınındır; okunamayan çağrının belirteç sayıları `REPORT_DRAFT_UNREADABLE` günlüğündedir.
      bitisNedeni: result.finishReason ?? null,
      kullanim: result.usage ?? null,
      uyariSayisi: draft.uyarilar.length,
      ...(flaggedClaims ? { sorunluIddiaSayisi: flaggedClaims.length } : {})
    })
  });
}
