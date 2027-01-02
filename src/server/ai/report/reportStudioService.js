import 'server-only';
import { createHash } from 'node:crypto';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { AI_REPORT_PROFILES, resolveModelProfile } from '../../../domain/ai/aiModelRegistry.js';
import { ASSISTANT_TIMING } from '../../../domain/ai/assistantContract.js';
import { reportChartSparseReason, projectSeriesLabels, reportChangeSuffix, displayPercent, formatReportShare, buildReportComponentPlan, composeReportDraft, reportCardsCoverOpenTasks, reportCompositionCaptions, conversionEvidenceCheck, REPORT_COMPOSITION_SCHEMA_V3, reportComponentIssueText, staleCaptionMentions } from '../../../domain/ai/report/reportComponentComposition.js';
import { clearedLayoutEntries, componentConversionLabels, componentConversionOptions, layoutDerivationKey, reportMeasureCatalog } from '../../../domain/ai/report/reportCompositionEditing.js';
import { ReportCompositionError } from '../../../domain/ai/report/reportComposition.js';
import { reportClaimIssueText } from '../../../domain/ai/report/reportDraft.js';
import { canonicalJson } from '../../../domain/ai/report/reportProvenance.js';
import {
  buildRefinementMessages,
  isReportTransformAction,
  normalizeRefinementRequest,
  parseRefinementResponse,
  REPORT_REFINEMENT_CONTRACT,
  REPORT_REFINEMENT_PROMPT_VERSION,
  REPORT_REFINEMENT_SELECTION_MAX_CHARS,
  REPORT_TRANSFORM_PROMPT_VERSION,
  reportRefinementScopeAllowed,
  ReportRefinementError
} from '../../../domain/ai/report/reportRefinement.js';
import {
  formatIstanbulTimestamp,
  normalizeReportScopeIdentifier,
  isServerChartMeasure,
  REPORT_TIMELINE_MEASURES,
  REPORT_TREND_MEASURES,
  REPORT_EVIDENCE_LIMITS,
  REPORT_EVIDENCE_TIMEOUT_MS,
  REPORT_EXACT_DIRECTORATE_PREFIX,
  REPORT_NAMED_TEAM_PREFIX,
  REPORT_REQUEST_ERROR_CODES,
  ReportRequestError
} from '../../../domain/ai/report/reportRequest.js';
import { reportTransformCapacity, reportTransformFreeChars } from '../../../domain/ai/report/reportRefinementActions.js';
import { parseRichTextLayoutId, richTextBlockText, richTextNarrativeKey, richTextSectionKey, richTextSectionText, richTextWordCount, sanitizeRichTextInput } from '../../../domain/ai/report/reportRichText.js';
import { REPORT_SOURCE_NOTE_ID, REPORT_SOURCE_REF_PATTERN, reportSourceLocationLabel, reportSourceScopeKey, reportSourceWarningText } from '../../../domain/ai/report/reportSources.js';
import { REPORT_CANONICAL_NARRATIVE_SECTIONS, reportHeadingKey } from '../../../domain/ai/report/reportStructure.js';
import {
  STUDIO_DETAIL_EVIDENCE_LIMITS,
  STUDIO_DRAFT_VIEW_SCHEMA,
  STUDIO_LABELS,
  STUDIO_MODEL_CHOICES,
  studioPersonScopeName,
  StudioConfigError,
  studioPeriodShortcuts,
  validateStudioConfig
} from '../../../domain/ai/report/reportStudioConfig.js';
import { formatTurkishDay, formatTurkishRange, projectEvidencePackageForWriter } from '../../../domain/ai/report/reportWriterPrompt.js';
import { businessDate } from '../../../domain/calendar/businessDate.js';
import { ORGANIZATION_PATH_SEPARATOR, UNASSIGNED_DIRECTORATE, UNASSIGNED_DIRECTORATE_LABEL } from '../../../domain/organization/organizationHierarchy.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import { COMPONENTS, EVENT_SEVERITIES } from '../../../domain/observability/eventModel.js';
import { loadReportLogoAssets } from '../../branding/reportLogoAssets.js';
import { ServerPersistenceError } from '../../errors.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { raceWithSignal } from '../../observability/boundedExecution.js';
import { logEvent } from '../../observability/structuredLogger.js';
import { parseAiBooleanFlag, readAiConfig } from '../aiConfig.js';
import { AiError } from '../aiErrors.js';
import { getAiGateway } from '../aiRuntime.js';
import { loadAiModelRegistry } from '../modelRegistryLoader.js';
import { createToolTurnContext } from '../tools/toolContext.js';
import { TOOL_ERROR_CODES, ToolError, ToolSqlBudgetError } from '../tools/toolErrors.js';
import { readReportNamedTeamOptions, readReportOrganizationOptions, readReportProjectOptions, readReportScopeRoster } from '../tools/rota/rotaToolStore.js';
import { APPROVED_COVER_NOTE, buildExecutiveReportPresentation, normalizeReportPreparer, renderExecutiveReportDocx, REPORT_DOCX_ERROR_CODES, reportIncludesAppendix, reportTeamAliasLabel, validateStructuredReportTemplateLayout } from './reportDocx.js';
import { buildExecutiveReportEvidence, isReportEvidenceVisible, REPORT_SCOPE_ROSTER_MAX_ROWS, studioPersonScopeOrdinals } from './reportEvidence.js';
import { ReportSourceError } from './reportSourceErrors.js';
import { REPORT_SOURCES_FLAG, reportSourceBindingValid, reportSourceLimitsView, reportSourcePlacementFailure, reportSourcesAvailability, resolveGenerationSources } from './reportSourceService.js';
import { loadStudioAssets, loadStudioStyle, StudioAssetError } from './reportStudioAssets.js';
import { reorderReportSectionPlan, ReportPlanError, reportMovableSections, reportWriterHeadings } from '../../../domain/ai/report/reportSectionPlan.js';
import { applyStudioDocument, draftToRichTextDocument, editedSectionIds, StudioEditError, requireStudioNarrative, validateStudioDocument, validateStudioRefinement } from './reportStudioDraft.js';
import {
  acquireStudioGeneration,
  acquireStudioRefinement,
  createStudioDraftId,
  findStudioDraft,
  listStudioDraftsFor,
  putStudioDraft,
  releaseStudioGeneration,
  releaseStudioRefinement,
  removeStudioDraft,
  STUDIO_DRAFT_LIMITS
} from './reportStudioStore.js';
import { assessReportWriterModelIdentity, notifyReportProgress, REPORT_WRITER_SAMPLING, throwIfAbnormalFinishReason, writeExecutiveReportDraft } from './reportWriter.js';

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu sunucu düzenlemesi.
 *
 * Bu modül yeni bir rapor motoru değildir: 4I-A kanıt kurucusunu, 4I-B yazarını ve 4I-C belge üreticisini mevcut
 * sözleşmeleriyle düzenler. Sorumluluk ayrımı korunur: kanıt, yetki, hesap, tablo, grafik, köken ve belge yapısı
 * sunucunun; anlatı modelin; editoryal karar, olgusal inceleme ve son onay yetkili yöneticinindir.
 *
 * Yeniden doğrulama (mimari §13–§14): her içerik döndüren işlemde (taslağın ilk ve sonraki önizlemeleri, düzeltme
 * önerisi, onay ve her indirme) kanıt paketi, taslağın KENDİ veri anıyla ve aynı istekle güvenilir oturumdan yeniden
 * kurulur ve kanonik özeti dondurulmuş paketle karşılaştırılır. Zamanın ilerlemesi taslağı geçersiz kılmaz (veri anı
 * sabittir); kapsamdaki yetkili verinin, yetkinin ya da proje bağının değişmesi kılar. Geçici veritabanı hatası taslağı
 * geçersiz kılmaz ama içerik de döndürmez (kapalı hata).
 *
 * Model çağrıları: taslak başına TEK yazım çağrısı (4I-B) ve yalnızca yöneticinin açıkça istediği her düzeltme için
 * tek sınırlı çağrı. Elle düzenleme, inceleme, onay, önizleme ve belge üretimi model çağırmaz. İçerik günlüğe yazılmaz.
 */

export const STUDIO_FLAG = 'MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED';
export const STUDIO_STAGES = Object.freeze(['yapilandirma', 'kanit', 'plan', 'yazim', 'taslak']);
const MAX_PROJECT_OPTIONS = 300;
const MAX_ROSTER_OPTIONS = REPORT_SCOPE_ROSTER_MAX_ROWS;
const REFINEMENT_REASONING_HEADROOM_TOKENS = 8192;
const REFINEMENT_MAX_OUTPUT_TOKENS = 24576;
const OPTIONS_TIMEOUT_MS = 20000;

const STUDIO_ERROR_STATUS = Object.freeze({
  STUDIO_DISABLED: 503,
  STUDIO_MODEL_UNAVAILABLE: 409,
  STUDIO_MODEL_REJECTED: 422,
  STUDIO_INVALID_CONFIG: 400,
  STUDIO_INVALID_REQUEST: 400,
  STUDIO_BODY_TIMEOUT: 408,
  STUDIO_GENERATION_IN_PROGRESS: 409,
  STUDIO_GENERATION_SCOPE_CHANGED: 409,
  STUDIO_DRAFT_NOT_FOUND: 404,
  STUDIO_DRAFT_EXPIRED: 410,
  STUDIO_DRAFT_INVALIDATED: 409,
  STUDIO_VERSION_CONFLICT: 409,
  STUDIO_REVIEW_INCOMPLETE: 409,
  STUDIO_CLAIMS_UNRESOLVED: 409,
  STUDIO_NOT_APPROVED: 409,
  STUDIO_REFINEMENT_BUSY: 409,
  STUDIO_REFINEMENT_LIMIT: 429,
  STUDIO_EDIT_INVALID: 400,
  STUDIO_EVIDENCE_EMPTY: 422,
  STUDIO_ASSETS_UNAVAILABLE: 503,
  STUDIO_SOURCES_TOO_LARGE: 422,
  STUDIO_SOURCES_INVALID: 422,
  STUDIO_STRUCTURE_INVALID: 422
});

/** Stüdyo iş kuralı hatası: kararlı kod, sade Türkçe ileti ve yalnızca içeriksiz ayrıntı taşır. */
export class StudioError extends ServerPersistenceError {
  constructor(code, message, details = null) {
    super(code, message, { status: STUDIO_ERROR_STATUS[code] ?? 400, details });
    this.name = 'StudioError';
  }
}

const DEFAULT_DEPS = Object.freeze({
  readConfig: () => readAiConfig(),
  studioFlag: () => parseAiBooleanFlag(process.env, STUDIO_FLAG, false).value,
  sourcesFlag: () => parseAiBooleanFlag(process.env, REPORT_SOURCES_FLAG, false).value,
  loadRegistry: (config) => loadAiModelRegistry({ path: config.registryPath }),
  gateway: () => getAiGateway(),
  buildEvidence: buildExecutiveReportEvidence,
  evidenceVisible: isReportEvidenceVisible,
  writeDraft: writeExecutiveReportDraft,
  loadAssets: loadStudioAssets,
  loadStyle: loadStudioStyle,
  loadLogos: () => loadReportLogoAssets(),
  currentSicil: () => getTrustedCurrentSicil(),
  now: () => new Date(),
  // Sınamalarda sentetik SQL ikizi ve yetki yükleyicisi buradan verilir; üretimde varsayılanlar kullanılır.
  toolContext: Object.freeze({})
});

function withDeps(overrides) {
  return overrides ? { ...DEFAULT_DEPS, ...overrides } : DEFAULT_DEPS;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function invalidRequest(reason) {
  return new StudioError('STUDIO_INVALID_REQUEST', 'Stüdyo isteği geçersiz.', { reason });
}

/** Yardımcı SQL okumaları (seçenekler, künye) için istemci iptaline bağlı ve süre sınırlı sinyal. */
function boundedSignal(signal, timeoutMs = OPTIONS_TIMEOUT_MS) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** 4I-E1 kaynak hizmeti aynı yapılandırma, bayrak, kimlik ve saat kaynaklarını kullanır. */
function sourceDeps(deps) {
  return { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: deps.sourcesFlag, currentSicil: deps.currentSicil, now: deps.now };
}

/** Taslağın ek kaynak bağı geçerli mi: özellik açık, oturum yaşıyor ve kullanılan belgeler aynı içerikle duruyor. */
function sourceBindingLive(binding, sicil, deps, now = deps.now().getTime()) {
  if (!binding) return true;
  return reportSourcesAvailability(sourceDeps(deps)) === 'acik' && reportSourceBindingValid(binding, sicil, now);
}

function evidenceDigest(pkg, { projectLabels = {}, personScopeOrdinal = null } = {}) {
  return createHash('sha256').update(canonicalJson({ pkg, projectLabels,
    ...(personScopeOrdinal === null ? {} : { personScopeOrdinal })
  })).digest('hex');
}

// ------------------------------------------------------------------ kullanılabilirlik ve model

async function trustedSicil(deps) {
  const sicil = await deps.currentSicil();
  if (!Number.isSafeInteger(sicil) || sicil <= 0) throw new ServerPersistenceError('UNAUTHORIZED', 'Geçerli oturum kimliği doğrulanamadı.');
  return sicil;
}

/** Stüdyo durumu: kapalıysa nedeni içeriksiz döner (arayüz bunu sade bir durum olarak gösterir). */
function availability(deps) {
  const config = deps.readConfig();
  if (!config.enabled) return { config, durum: 'kapali', neden: 'yapay_zeka_kapali' };
  if (!config.available) return { config, durum: 'kapali', neden: 'yapilandirma_hatali' };
  if (!deps.studioFlag()) return { config, durum: 'kapali', neden: 'studyo_kapali' };
  return { config, durum: 'acik', neden: null };
}

function requireStudio(deps) {
  const state = availability(deps);
  reportSourcesAvailability(sourceDeps(deps));
  if (state.durum !== 'acik') throw new StudioError('STUDIO_DISABLED', 'Yönetici Rapor Stüdyosu bu kurulumda etkin değil.', { neden: state.neden });
  return state.config;
}

const WRITER_PROFILES = Object.freeze({ hizli: AI_REPORT_PROFILES.FAST, dengeli: AI_REPORT_PROFILES.BALANCED, guclu: AI_REPORT_PROFILES.WRITER });

/**
 * Kullanılabilen yazar seçenekleri. Profil çözümlemesi bağlantıyı veya kurumsal nitelendirmeyi doğrulamaz. Eşlenmemiş
 * profil hiçbir zaman başka bir modele sessizce çevrilmez; teknik model ayarı gösterilmez.
 */
async function modelChoices(config, deps) {
  let registry;
  try {
    registry = await deps.loadRegistry(config);
  } catch {
    return [];
  }
  return STUDIO_MODEL_CHOICES.filter((kimlik) => resolveModelProfile(registry, WRITER_PROFILES[kimlik]).ok)
    .map((kimlik) => ({ kimlik, etiket: STUDIO_LABELS.model[kimlik], aciklama: STUDIO_LABELS.modelAciklama[kimlik] }));
}

// ------------------------------------------------------------------ seçenekler

function orgKey(member, level) {
  const dir = (member.directorate || '').trim() || UNASSIGNED_DIRECTORATE;
  const dept = (member.department || '').trim();
  const unit = (member.unit || '').trim();
  if (level === 'direktorluk') return dir;
  if (level === 'mudurluk') return `${dir}${ORGANIZATION_PATH_SEPARATOR}${dept}`;
  return `${dir}${ORGANIZATION_PATH_SEPARATOR}${dept}${ORGANIZATION_PATH_SEPARATOR}${unit}`;
}

function orgLabel(key, level) {
  const parts = key.split(ORGANIZATION_PATH_SEPARATOR).map((part) => (part === UNASSIGNED_DIRECTORATE ? UNASSIGNED_DIRECTORATE_LABEL : part));
  const name = parts.at(-1) || (level === 'birim' ? 'Birim tanımsız' : 'Müdürlük tanımsız');
  return { etiket: name, ust: parts.slice(0, -1).filter(Boolean).join(' › ') || null };
}

function scopeOption(level, key, label) {
  const prefix = { ekip: REPORT_NAMED_TEAM_PREFIX, direktorluk: REPORT_EXACT_DIRECTORATE_PREFIX }[level] ?? '';
  const deger = prefix + key;
  return normalizeReportScopeIdentifier(level, deger, { studioTeamSelectors: true }) === deger ? [{ deger, ...label }] : [];
}

function collate(list) {
  return list.sort((a, b) => a.etiket.localeCompare(b.etiket, 'tr-TR') || String(a.deger).localeCompare(String(b.deger)));
}

function disambiguatePeople(people) {
  const counts = new Map();
  const key = ({ etiket, ust }) => JSON.stringify([etiket, ust]);
  for (const person of people) counts.set(key(person), (counts.get(key(person)) ?? 0) + 1);
  return people.map((person) => counts.get(key(person)) > 1
    ? { ...person, etiket: `${person.etiket} (Sicil ${person.deger})` } : person);
}

/**
 * Yetkili kapsam seçenekleri: yalnızca oturumun yetki bağlamından (proje erişimi ve yönetim kadrosu) türetilir.
 * Yetkisiz örgütsel birim, kişi ya da proje hiçbir zaman yüklenmez; seçim yine her istekte sunucuda yeniden çözülür.
 */
export async function loadStudioOptions({ signal = null, deps: overrides = null } = {}) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  const state = availability(deps);
  const today = businessDate(deps.now());
  const base = {
    sema: '4i-studyo-secenekler-1',
    durum: state.durum,
    neden: state.neden,
    bugun: today,
    sinirlar: { taslakOmruDakika: STUDIO_DRAFT_LIMITS.ttlMs / 60000, duzeltmeHakki: STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft, projeSecimi: 25 },
    // 4I-E1: ek kaynak özelliğinin durumu ve sunucu sınırları (arayüz aynı değerleri gösterir).
    kaynaklar: { durum: reportSourcesAvailability(sourceDeps(deps)), sinirlar: reportSourceLimitsView() }
  };
  if (state.durum !== 'acik') return base;
  const models = await modelChoices(state.config, deps);
  const bounded = boundedSignal(signal);
  const [headings, scopes] = await Promise.all([
    raceWithSignal(async () => {
      const style = await deps.loadStyle();
      const sections = style?.yapi?.bolumler;
      if (!Array.isArray(sections)) throw new StudioAssetError('stil');
      const headings = reportWriterHeadings(style);
      const appendix = sections.find((section) => section?.kimlik === 'ekler' && section.sahip === 'sunucu');
      const indicatorCards = style.gorseller?.gosterge_kartlari;
      return {
        ...headings,
        appendixHeading: headings.serverHeadings.includes(appendix?.baslik) ? appendix.baslik : null,
        sectionOrder: sections.map((section) => section?.kimlik).filter((id) => typeof id === 'string'),
        hasIndicatorCards: Array.isArray(indicatorCards) && indicatorCards.length > 0,
        // Son kabul kapısı: kartlar açık görevlerin termin durumunu gösteriyorsa Şekil 1 aynı dağılımı yinelemez.
        indicatorCardsCoverOpenTasks: reportCardsCoverOpenTasks(indicatorCards)
      };
    }, bounded).catch((error) => {
      if (error === bounded.reason || error instanceof StudioAssetError) return null;
      throw error;
    }),
    loadStudioScopes(sicil, deps, bounded)
  ]);
  signal?.throwIfAborted();
  return { ...base, modeller: models, yapiBasliklari: headings, ...scopes, kisayollar: studioPeriodShortcuts(today) };
}

async function loadStudioScopes(sicil, deps, bounded) {
  const turn = createToolTurnContext({ sicil, now: deps.now(), ...deps.toolContext });
  turn.beginRound();
  const { auth, scope } = await turn.authorization(bounded);
  const initialEpoch = turn.authorizationEpoch();
  const projectResult = await turn.sql(bounded, (executor) => readReportProjectOptions(executor, scope, { maxRows: MAX_PROJECT_OPTIONS }));
  const rosterResult = await turn.sql(bounded, (executor) => readReportScopeRoster(executor, scope, { maxRows: MAX_ROSTER_OPTIONS + 1, mode: 'all', includeSelf: true }));
  const self = rosterResult.members.find((member) => member.sicil === sicil) ?? null;
  const executive = Boolean(auth.isExecutive);
  const admin = Boolean(auth.isSystemAdmin);
  const managed = rosterResult.members.filter((member) => member.sicil !== sicil && member.scopeType !== 'SELF');
  const catalog = admin
    ? await turn.sql(bounded, (executor) => readReportScopeRoster(executor, scope, { maxRows: MAX_ROSTER_OPTIONS, mode: 'admin_catalog' }))
    : rosterResult;
  const eligiblePeople = admin ? catalog.members.filter((member) => member.sicil !== sicil) : managed;
  const ordinals = studioPersonScopeOrdinals([...(self ? [self] : []), ...(executive || admin ? eligiblePeople : [])]);
  const people = collate(disambiguatePeople([
    ...(self?.name ? [{ deger: String(sicil), etiket: self.name, ust: 'Kendim', kendisi: true }] : [{ deger: String(sicil), etiket: 'Kendim', ust: null, kendisi: true }]),
    ...(executive || admin ? eligiblePeople.filter((member) => member.name).map((member) => ({ deger: String(member.sicil), etiket: member.name, ust: member.team || member.unit || null })) : [])
  ].map((person) => {
    const ordinal = ordinals.get(Number(person.deger));
    return ordinal ? { ...person, raporEtiketi: studioPersonScopeName(person.etiket, ordinal) } : person;
  })));
  const projects = collate(projectResult.rows.map((row) => ({
    deger: canonicalActualId(row.ProjectId),
    etiket: String(row.ProjectName || row.ProjectCode || 'Adsız proje'),
    ust: row.ProjectCode ? String(row.ProjectCode) : null,
    erisim: row.AccessLevel === 'FULL' ? 'tam' : (row.HasReadGrant ? 'okuma' : 'kismi')
  })).filter((row) => row.deger));
  const managedRosterOverLimit = rosterResult.truncated || managed.length > MAX_ROSTER_OPTIONS;
  const fullTeamAvailable = executive && !managedRosterOverLimit && managed.length > 0;
  let teamNames = [];
  if (executive && managedRosterOverLimit) {
    teamNames = await turn.sql(bounded, (executor) => readReportNamedTeamOptions(executor, scope, {
      maxRows: MAX_ROSTER_OPTIONS, maxMembers: REPORT_SCOPE_ROSTER_MAX_ROWS
    }));
  } else if (executive) {
    teamNames = [...new Set(managed.map(({ team }) => team).filter(Boolean))];
  }
  const teams = collate(teamNames.flatMap((team) => scopeOption('ekip', team, { etiket: team, ust: null })));
  const orgPool = admin ? catalog.members : managed;
  // Kişi listesi kesildiyse yol üyeliği ve sınırı tam yetkili kadrodan hesaplanır.
  const orgKeys = (executive || admin) && (admin ? catalog.truncated : managedRosterOverLimit)
    ? await turn.sql(bounded, (executor) => readReportOrganizationOptions(executor, scope, {
      maxRows: MAX_ROSTER_OPTIONS, maxMembers: REPORT_SCOPE_ROSTER_MAX_ROWS
    }))
    : null;
  const orgOptions = (level) => (executive || admin
    ? collate((orgKeys?.[level] ?? [...new Set(orgPool.map((member) => orgKey(member, level)))])
      .flatMap((key) => scopeOption(level, key, orgLabel(key, level))))
    : []);
  await turn.revalidateAuthorization(bounded);
  bounded.throwIfAborted();
  if (turn.authorizationEpoch() !== initialEpoch) {
    throw new ServerPersistenceError('AUTHORIZATION_CHANGED', 'Kapsam seçenekleri hazırlanırken yetki kapsamı değişti.', { status: 409 });
  }
  return {
    kapsam: {
      kisi: people,
      proje: projects,
      projeler: projects,
      ekip: fullTeamAvailable ? [{ deger: 'tum_ekip', etiket: 'Tüm ekibim', ust: 'Yönetim kapsamı' }, ...teams] : teams,
      birim: orgOptions('birim'),
      mudurluk: orgOptions('mudurluk'),
      direktorluk: orgOptions('direktorluk')
    },
    kapsamUyarilari: {
      projeListesiKisaltildi: projectResult.truncated,
      kadroListesiKisaltildi: managedRosterOverLimit || catalog.truncated
    }
  };
}

// ------------------------------------------------------------------ kanıt ve yeniden doğrulama

function evidenceRequest(entry, deps, signal, { detectAdditions = false } = {}) {
  return deps.buildEvidence({
    request: entry.istekGirdisi,
    sicil: entry.sicil,
    now: entry.veriAniDate,
    signal,
    limits: entry.limits,
    ...deps.toolContext,
    studioTeamSelectors: true,
    // Grafik parçalarını dayandıran ölçüler yalnızca akıllı bileşenler açıkken pakete girer.
    componentMeasures: entry.bilesenOlculeri === true,
    ...(entry.karsilastirmalar?.length ? { comparisons: entry.karsilastirmalar } : {}),
    ...(detectAdditions ? { detectAdditions } : {})
  });
}

function isCancellation(error, signal) {
  return signal?.aborted || error?.name === 'AbortError' || (error instanceof AiError && error.code === AI_ERROR_CODES.AI_CANCELLED);
}

export function normalizeStudioFailure(error) {
  if (error?.name === 'TimeoutError' || error instanceof ToolSqlBudgetError) return new AiError(AI_ERROR_CODES.AI_TIMEOUT);
  if (!(error instanceof ToolError)) return error;
  switch (error.code) {
    case TOOL_ERROR_CODES.TIMEOUT:
      return new AiError(AI_ERROR_CODES.AI_TIMEOUT);
    case TOOL_ERROR_CODES.BUSY:
      return new AiError(AI_ERROR_CODES.AI_BUSY);
    case TOOL_ERROR_CODES.DATABASE_UNAVAILABLE:
      return new ServerPersistenceError('DATABASE_UNAVAILABLE', 'Rota verisine şu anda ulaşılamıyor.');
    default:
      return error;
  }
}

const AUTH_CHANGE_CODES = new Set(['AUTHORIZATION_CHANGED', 'UNAUTHORIZED', 'FORBIDDEN', 'SESSION_REQUIRED']);
const SCOPE_LOSS_TOOL_CODES = new Set(['NOT_FOUND', 'UNSUPPORTED_SCOPE', 'INVALID_ARGUMENTS']);
const INCOMPLETE_COMPARISON_CODES = new Set([TOOL_ERROR_CODES.RESULT_TOO_LARGE, TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, TOOL_ERROR_CODES.INVALID_ARGUMENTS]);

/** Kanıtın hangi alanlarının farklı geldiğini yalnızca alan adıyla günlüğe yazar; kayıt içeriği, kimlik ya da kişi taşınmaz. */
function logEvidenceChange(before, after, hasAdditions) {
  const parts = hasAdditions ? ['yeniGorev'] : Object.keys({ ...before, ...after }).filter((key) => canonicalJson(before[key]) !== canonicalJson(after[key]));
  logEvent({
    severity: EVENT_SEVERITIES.WARNING,
    component: COMPONENTS.AI,
    operation: 'ai.report.studio.evidence',
    code: 'REPORT_EVIDENCE_CHANGED',
    message: 'Rapor kanıtı yeniden doğrulamada farklı geldi.',
    context: { parts: parts.join(',') || 'projectLabels' }
  });
}

/** Kanıt, kendi veri anıyla ve güncel yetkiyle yeniden toplandığında birebir aynı mı ve raporun kapsamına yeni görev eklenmemiş mi? */
async function evidenceUnchanged(entry, deps, signal) {
  let current;
  try {
    current = await evidenceRequest(entry, deps, signal, { detectAdditions: true });
  } catch (error) {
    // Toplama sürerken bir kayıt değişmiş, seçilen birimin adı değişmiş, seçilen proje adı başka projeye de verilmiş veya
    // kapsam sınırı aşılmış olabilir; görünürlük ayrıca denetlenir.
    if (error instanceof ReportRequestError || (error instanceof ToolError && INCOMPLETE_COMPARISON_CODES.has(error.code))
      || (error instanceof ServerPersistenceError && error.code === 'AUTHORIZATION_CHANGED')) return null;
    // Seçilen kısmi projenin son görünen görevi taşınmış ya da silinmiştir; yetki kaybıysa bunu görünürlük denetimi bulur.
    if (error instanceof ToolError && error.code === TOOL_ERROR_CODES.NOT_FOUND) return false;
    throw error;
  }
  const { evidencePackage, serverContext } = current;
  if (serverContext?.sicil !== entry.sicil || serverContext?.consent !== entry.istek.notlar) {
    throw new ServerPersistenceError('FORBIDDEN', 'Kanıt başka bir kimlik ya da rıza için toplandı.');
  }
  const hasAdditions = serverContext.hasAdditions === true;
  const same = evidenceDigest(evidencePackage, serverContext) === entry.kanitOzeti;
  if (same && !hasAdditions) return true;
  // Taslağın süresi karşılaştırma sürerken dolduysa ilk paket bırakılmıştır.
  if (entry.evidencePackage) logEvidenceChange(entry.evidencePackage, evidencePackage, same);
  return false;
}

/**
 * Taslağı güncel yetki, rıza ve kanıtla yeniden doğrular. `ok`, `yetki` ya da `kaynak` döner; geçici altyapı
 * hataları yukarı fırlatılır (taslak bozulmaz, içerik dönmez). Kayıtların sonradan değişmesi taslağı düşürmez:
 * kanıttaki her görev ve proje kullanıcıya hâlâ açıksa taslak kendi veri anıyla geçerli kalır ve işaretlenir.
 */
async function revalidateEntry(entry, deps, signal) {
  // 4I-E1: ek kaynak bağı Rota sorgusundan önce ve sorgusuz denetlenir.
  if (entry.kaynak && !sourceBindingLive(entry.kaynak, entry.sicil, deps)) return 'kaynak';
  // Taslak bekleme sırasında depodan düştüyse yeni sorgu açılmaz ve sorgu hatası bildirilmez; düşme nedenini `lookup` söyler.
  const dropped = () => !entry.gorunurluk;
  if (dropped()) return 'yetki';
  try {
    const unchanged = entry.kayitlarDegisti ? false : await evidenceUnchanged(entry, deps, signal);
    signal?.throwIfAborted();
    if (dropped()) return 'yetki';
    if (!await deps.evidenceVisible({ disclosure: entry.gorunurluk, sicil: entry.sicil, now: entry.veriAniDate, signal, ...deps.toolContext })) return 'yetki';
    if (!entry.kayitlarDegisti) entry.kayitlarDegisti = unchanged === null ? null : !unchanged;
    signal?.throwIfAborted();
    return entry.kaynak && !sourceBindingLive(entry.kaynak, entry.sicil, deps) ? 'kaynak' : 'ok';
  } catch (error) {
    if (isCancellation(error, signal)) throw error;
    if (dropped()) return 'yetki';
    if (error instanceof ServerPersistenceError && !(error instanceof AiError) && AUTH_CHANGE_CODES.has(error.code)) return 'yetki';
    if (error instanceof ToolError && SCOPE_LOSS_TOOL_CODES.has(error.code)) return 'yetki';
    throw normalizeStudioFailure(error);
  }
}

const INVALIDATION_TOMBSTONES = Object.freeze({ yetki: 'gecersiz_yetki', kaynak: 'gecersiz_kaynak' });
const SOURCE_INVALIDATION_MESSAGE = 'Ek kaynakların kapsamı değişti, süresi doldu veya kaynaklar kaldırıldı. Taslak geçersiz kılındı. Raporu yeniden oluşturmadan önce sayfa veya hücre aralığını denetleyin.';

function invalidated(entry, reason) {
  removeStudioDraft(entry.id, entry.sicil, INVALIDATION_TOMBSTONES[reason]);
  return draftInvalidationError(reason);
}

function draftInvalidationError(reason) {
  if (reason === 'kaynak') return new StudioError('STUDIO_DRAFT_INVALIDATED', SOURCE_INVALIDATION_MESSAGE, { neden: reason });
  return new StudioError('STUDIO_DRAFT_INVALIDATED', 'Yetki kapsamınız değiştiği için bu taslak artık gösterilemiyor. Raporu yeniden oluşturun.', { neden: reason });
}

function requireValid(entry, status, deps, signal) {
  const live = lookup(entry.id, entry.sicil, deps);
  signal?.throwIfAborted();
  if (status !== 'ok') throw invalidated(live, status);
  return live;
}

function lookup(draftId, sicil, deps, now = deps.now().getTime()) {
  const found = findStudioDraft(draftId, sicil, now);
  if (found.entry) return found.entry;
  switch (found.missing) {
    case 'suresi_doldu':
      throw new StudioError('STUDIO_DRAFT_EXPIRED', 'Taslağın 60 dakikalık geçici süresi doldu. Raporu yeniden oluşturun.');
    case 'gecersiz_yetki':
      throw new StudioError('STUDIO_DRAFT_INVALIDATED', 'Bu taslak geçersiz kılındı. Raporu yeniden oluşturun.', { neden: 'yetki' });
    case 'gecersiz_kaynak':
      throw new StudioError('STUDIO_DRAFT_INVALIDATED', SOURCE_INVALIDATION_MESSAGE, { neden: 'kaynak' });
    case 'yeni_taslakla_degisti':
    case 'kapasite':
      throw new StudioError('STUDIO_DRAFT_EXPIRED', 'Bu taslak daha yeni bir taslakla değiştirildiği için kapatıldı.');
    case 'riza_geri_cekildi':
      throw new StudioError('STUDIO_DRAFT_INVALIDATED', 'Görev notu rızası geri çekildiği için taslak silindi.', { neden: 'riza' });
    default:
      throw new StudioError('STUDIO_DRAFT_NOT_FOUND', 'Taslak bulunamadı.');
  }
}

function requireVersion(entry, body) {
  if (!Number.isSafeInteger(body?.surum) || body.surum < 1) throw invalidRequest('surum');
  if (body.surum !== entry.surum) {
    throw new StudioError('STUDIO_VERSION_CONFLICT', 'Taslak başka bir pencerede değiştirildi. Güncel sürümü yükleyin.', { surum: entry.surum });
  }
}

function requireReviewVersion(entry, body) {
  if (!Number.isSafeInteger(body.incelemeSurumu) || body.incelemeSurumu < 1) throw invalidRequest('incelemeSurumu');
  if (body.incelemeSurumu !== entry.incelemeSurumu) {
    throw new StudioError('STUDIO_VERSION_CONFLICT', 'Taslağın inceleme durumu başka bir pencerede değiştirildi. Güncel sürümü yükleyin.', {
      surum: entry.surum, incelemeSurumu: entry.incelemeSurumu
    });
  }
}

// ------------------------------------------------------------------ görünüm

const DISCLOSURE_LABELS = Object.freeze({
  kismi_gorunurluk: 'Kapsam görünürlüğü kısmi',
  kismi_hareket_kaydi: 'Hareket kaydı kısmi',
  kismi_karsilastirma_hareket_kaydi: 'Karşılaştırma döneminin hareket kaydı kısmi',
  kismi_bagimlilik_kapsami: 'Bağımlılık kaydı kısmi',
  kirpilan_not: 'Bazı görev notları kırpıldı',
  tarihsiz_tamamlanan: 'Bitiş tarihi kayıtlı olmayan tamamlanmış iş',
  paket_kesildi: 'Kanıt paketi boyut sınırında',
  kesit_tutarsiz: 'Veri kesiti sırasında değişiklik oldu',
  gorev_secimi: 'Anlatı, seçili görev alt kümesiyle sınırlı',
  karsilastirma_kurulamadi: 'Karşılaştırma kurulamadı',
  dengeli_sunum: 'Yönetim dikkati gerektiren risk anılmalı',
  risk_odagi_gecikme_bilinmiyor: 'Gecikme ölçüsü bilinmiyor',
  risk_odagi_not_degerlendirmesi: 'Risk odağı: not bildirimleri değerlendirilmeli',
  risk_odagi_risk_yok: 'Risk odağı: görünür risk yok',
  not_destekli_olgu: 'Not bildirimi olarak aktarılmalı',
  degisiklik_yok: 'Dönemde değişiklik yok'
});

const MEASURE_LABELS = Object.freeze({
  tamamlanan: 'Dönemde tamamlanan görev', hareket: 'Dönem hareketi', acik: 'Açık görev', geciken: 'Geciken görev',
  yaklasan_7_gun: '7 gün içinde terminli görev', acik_diger: 'Diğer açık görev (gecikmemiş, 7 günden sonra ya da terminsiz)',
  [REPORT_TREND_MEASURES.acik]: 'Gün sonunda açık görev', [REPORT_TREND_MEASURES.geciken]: 'Gün sonunda geciken görev', [REPORT_TREND_MEASURES.gecikmeyen]: 'Gün sonunda gecikmeyen açık görev',
  [REPORT_TREND_MEASURES.termin]: 'Dönem başından termini gelen görev', [REPORT_TREND_MEASURES.tamamlanan]: 'Dönem başından tamamlanan görev',
  [REPORT_TIMELINE_MEASURES.gorev]: 'Görevin hedef tarihine kalan gün', [REPORT_TIMELINE_MEASURES.kilometreTasi]: 'Kilometre taşına kalan gün',
  'history.undatedDone': 'Bitiş tarihi kayıtlı olmayan tamamlanmış görev'
});
const STATUS_LABELS = Object.freeze({ tamamlandi: 'Tamamlandı', devam_ediyor: 'Devam ediyor', baslamadi: 'Başlamadı' });
const PRIORITY_LABELS = Object.freeze({ critical: 'Kritik', high: 'Yüksek', medium: 'Orta', low: 'Düşük' });
const DERIVED_LABELS = Object.freeze({
  karsilastirma: 'Dönem karşılaştırması', gecikme_payi: 'Gecikme payı', tarihsiz_tamamlanma_uyarisi: 'Tarihsiz tamamlanma uyarısı',
  kismi_gorunurluk_uyarisi: 'Kısmi görünürlük uyarısı', kilometre_tasi_ozeti: 'Kilometre taşı özeti'
});

function dayText(value) {
  if (typeof value !== 'string') return null;
  return formatTurkishDay(value.slice(0, 10)) ?? null;
}

function derivedSummary(item, evidenceById) {
  const value = isPlainObject(item.deger) ? item.deger : {};
  if (item.tur === 'karsilastirma') {
    const [current, previous] = (item.girdiler ?? []).map((id) => evidenceById.get(id));
    const percentage = Number.isFinite(value.yuzde_degisim)
      ? reportChangeSuffix(value.fark, displayPercent(value.fark, value.onceki), value.onceki)
      : value.yuzde_nedeni === 'sifir_payda' ? ' · önceki değer sıfır, yüzde hesaplanmadı'
        : value.yuzde_nedeni === 'kismi_gorunurluk' ? ' · kapsam kısmi, yüzde hesaplanmadı' : '';
    return [current?.etiket, (current?.zaman ?? 'Bu dönem') + ': ' + (value.mevcut ?? '—'),
      (previous?.zaman ?? 'Önceki dönem') + ': ' + (value.onceki ?? '—')].filter(Boolean).join(' · ') + percentage;
  }
  if (item.tur === 'gecikme_payi') return `${value.geciken ?? '—'} / ${value.acik ?? '—'} açık görev (${formatReportShare({ pay: value.oran_yuzde == null ? null : displayPercent(value.geciken, value.acik), deger: value.geciken, toplam: value.acik })})`;
  if (item.tur === 'tarihsiz_tamamlanma_uyarisi') return `${value.tarihsiz_tamamlanan ?? '—'} görev`;
  if (item.tur === 'kismi_gorunurluk_uyarisi') return `${value.kismi_proje_sayisi ?? '—'} kısmi erişimli proje`;
  if (item.tur === 'kilometre_tasi_ozeti') return `Toplam ${value.toplam ?? '—'}, açık ${value.acik ?? '—'}, geciken ${value.geciken ?? '—'}, dönemde tamamlanan ${value.donemde_tamamlanan ?? '—'}`;
  return null;
}

/**
 * 4I-E1: yöneticinin sağladığı kaynak parçaları. Rota kanıtından ayrı türdedir (`kaynak`); arayüz bunları
 * "doğrulanmış Rota kaydı değildir" rozetiyle gösterir.
 */
function sourceEvidenceView(sourcePackage) {
  const sources = new Map(sourcePackage.kaynaklar.map((source) => [source.kimlik, source]));
  return sourcePackage.parcalar.map((chunk) => {
    const source = sources.get(chunk.kaynak);
    return {
      kimlik: chunk.kimlik, tur: 'kaynak', kaynak: chunk.kaynak, kaynakAdi: source?.ad ?? chunk.kaynak, kaynakTuru: source?.tur ?? null,
      dosyaTuru: source?.dosya_turu ?? null, icerik: chunk.icerik, konum: reportSourceLocationLabel(chunk.konum), metin: chunk.metin
    };
  });
}

/** Taslağa bağlı ek kaynakların içeriksiz özeti (belge adı, tür, işlenen kapsam ve uyarılar). */
function sourceSummaryView(binding) {
  if (!binding) return null;
  const { paket } = binding;
  return {
    sema: paket.sema,
    oturum: binding.oturum,
    sonaErme: binding.sonaErme ? new Date(binding.sonaErme).toISOString() : null,
    ekBilgi: paket.kaynaklar.some((source) => source.tur === 'yonetici_notu'),
    belgeler: paket.kaynaklar.filter((source) => source.tur === 'belge').map((source) => ({
      kapsamSurumu: binding.belgeler.find(({ kimlik }) => kimlik === source.kimlik)?.kapsamSurumu,
      kimlik: source.kimlik, ad: source.ad, dosyaTuru: source.dosya_turu, karakter: source.karakter, ozet: { ...source.ozet },
      uyarilar: source.uyarilar.map((warning) => ({ ...warning, metin: reportSourceWarningText(warning, { kapsamli: Boolean(source.kapsam) }) })),
      // 4I-E4B: üretimde kullanılan seçili sayfa ya da hücre aralığı (yalnızca kapsam seçildiyse).
      ...(source.kapsam ? { kapsam: reportSourceLocationLabel(source.kapsam), kapsamAnahtari: reportSourceScopeKey(source.kapsam) } : {})
    })),
    parcaSayisi: paket.parcalar.length
  };
}

/** Yönetici incelemesi için kanıt görünümü: model ne gördüyse yalnızca o (yetkili ve rızaya bağlı) içerik. */
function evidenceView(pkg, sourcePackage = null) {
  const taskTitles = new Map(pkg.kanitlar.filter((item) => item.tur === 'gorev' && typeof item.gorev === 'string')
    .map((item) => [String(item.gorev).toLowerCase(), item.kesit_sonrasi_degisti ? 'Veri anından sonra değişen görev' : item.baslik]));
  const projectedById = new Map(projectEvidencePackageForWriter(pkg).kanitlar.map((item) => [item.id, item]));
  const teamName = (team) => (team && pkg.istek.kapsam.secici !== 'ekip_adi' && reportTeamAliasLabel(team)) || team;
  const items = pkg.kanitlar.map((item) => {
    if (item.tur === 'olcu') {
      return {
        kimlik: item.id, tur: 'olcu', etiket: MEASURE_LABELS[item.olcu] ?? item.olcu,
        // Ölçü adı kapalı kümedir; Stüdyo parça tonunu ve kart görünümünü Word ile aynı tipli alandan seçer.
        olcu: Object.hasOwn(MEASURE_LABELS, item.olcu) ? item.olcu : null,
        deger: Number.isSafeInteger(item.deger) ? item.deger : null,
        kapsam: [item.sorumlu, teamName(item.ekip), item.direktorluk, item.mudurluk, item.birim, ...(item.kapsam ?? [])].filter(Boolean).join(' · '),
        zaman: item.donem ? formatTurkishRange(item.donem.baslangic, item.donem.bitis) : 'Veri anı itibarıyla',
        kismi: item.tamlik === 'partial' || item.kayit_kapsami === 'partial',
        // Yalnızca sunucu grafiklerini dayandıran değer grafikten okunur; kanıt listesini uzatmaz.
        ...(isServerChartMeasure(item, pkg) ? { yalnizGrafik: true } : {})
      };
    }
    if (item.tur === 'gorev') {
      const postCutoff = item.kesit_sonrasi_degisti === true;
      return {
        kimlik: item.id, tur: 'gorev',
        baslik: postCutoff ? 'Veri anından sonra değişen görev' : item.baslik,
        proje: postCutoff ? null : (item.proje || item.proje_adi || null),
        tamamlandigiProje: item.tamamlandigi_proje ?? null,
        bagimliliklar: projectedById.get(item.id)?.bagimliliklar ?? null,
        durum: postCutoff ? null : (STATUS_LABELS[item.durum] ?? null),
        oncelik: postCutoff ? null : (PRIORITY_LABELS[item.oncelik] ?? null),
        hedefBitis: postCutoff ? null : dayText(item.hedef_bitis),
        gerceklesenBitis: postCutoff ? null : dayText(item.gerceklesen_bitis),
        gecikmeGun: Number.isSafeInteger(item.geciken_gun) && !postCutoff ? item.geciken_gun : null,
        isaretler: [
          item.donemde_tamamlandi ? 'Dönemde tamamlandı' : null,
          item.donemde_hareketli ? 'Dönemde hareket gördü' : null,
          item.kilometre_tasi && !postCutoff ? 'Kilometre taşı' : null,
          postCutoff ? 'Veri anından sonra değişti' : null
        ].filter(Boolean)
      };
    }
    if (item.tur === 'not') {
      return {
        kimlik: item.id, tur: 'not',
        gorev: taskTitles.get(String(item.gorev ?? '').toLowerCase()) ?? null,
        metin: item.metin,
        gorevKaniti: projectedById.get(item.id)?.gorev_kaniti ?? null,
        proje: item.proje ?? null,
        kayitZamani: item.kayit_zamani ?? null,
        sonrakiDegisiklik: item.sonraki_degisiklik_zamani ?? null,
        surumSira: item.surum_sira ?? null,
        toplamSurum: item.toplam_surum ?? null,
        kirpildi: item.kirpildi === true,
        yonergeIceriyor: item.guvenilmez_yonerge_iceriyor === true,
        surum: item.surum_tipi ?? null
      };
    }
    if (item.tur === 'hareket') {
      const summary = isPlainObject(item.donem_ozeti) ? item.donem_ozeti : {};
      return {
        kimlik: item.id, tur: 'hareket', etiket: 'Dönem hareket özeti',
        zaman: item.donem ? formatTurkishRange(item.donem.baslangic, item.donem.bitis) : null,
        ozet: [
          [summary.toplam_hareket, 'hareket'],
          [summary.etkilenen_gorev, 'etkilenen görev'],
          [summary.tamamlanan_gorev, 'tamamlanan görev'],
          [summary.olusturulan_gorev, 'oluşturulan görev'],
          [summary.silinen_gorev, 'silinen görev'],
          [summary.yeniden_acilan_gorev, 'yeniden açılan görev'],
          [summary.yalnizca_guncellenen_gorev, 'yalnızca güncellenen görev']
        ].map(([value, label]) => (value ?? '—') + ' ' + label).join(' · '),
        kismi: item.kayit_kapsami === 'partial'
      };
    }
    return { kimlik: item.id, tur: item.tur };
  });
  const evidenceById = new Map(items.map((item) => [item.kimlik, item]));
  const derived = (pkg.turetilmis || []).map((item) => ({
    kimlik: item.id, tur: 'turetilmis', etiket: DERIVED_LABELS[item.tur] ?? item.tur, ozet: derivedSummary(item, evidenceById), kosul: item.kosul ?? null
  }));
  return [...items, ...derived, ...(sourcePackage ? sourceEvidenceView(sourcePackage) : [])];
}

function sectionReviewed(entry, section) {
  return entry.inceleme.get(section.kimlik) === richTextSectionKey(section);
}

/**
 * Onay geçerliliği. Kompozisyon verildiğinde (önizleme, onay ve indirme) onaylanan kompozisyon özetiyle de
 * karşılaştırılır: indirilen belge onaylanan bölüm/blok yapısının aynısı olmalıdır.
 */
function approvalValid(entry, composition = undefined, issues = undefined) {
  return Boolean(entry.onay && entry.onay.surum === entry.surum && entry.onay.kanitOzeti === entry.kanitOzeti
    && (composition === undefined || entry.onay.kompozisyonOzeti === compositionDigest(composition))
    && entry.belge.bolumler.filter((section) => section.bloklar.length).every((section) => sectionReviewed(entry, section))
    && !(issues ?? claimIssueStates(entry)).some(({ durum }) => durum === 'acik'));
}

// ------------------------------------------------------------------ işaretli iddia kayıtları

/**
 * İddia İnceleme ve Karar Sözleşmesi: işaret yalnızca yöneticinin açık kararıyla kapanır. Karar, verildiği belge
 * içerik sürümüne (`entry.surum`) bağlıdır; içerik değişince karar geçersizleşir ve işaret yeniden açılır. Sunucu
 * metin düzenlemesinin iddiayı düzeltip düzeltmediğini yorumlamaz, işaretin güncel konumunu da çıkarmaz.
 */
function claimDecision(entry, issueId) {
  const decision = entry.sorunKararlari?.get(issueId);
  return decision?.surum === entry.surum ? decision : null;
}

function claimIssueStates(entry) {
  return (entry.sorunlar ?? []).map((issue) => {
    const decision = claimDecision(entry, issue.kimlik);
    return { kimlik: issue.kimlik, durum: decision ? 'korundu' : 'acik', ...(decision ? { korunmaAni: decision.an } : {}) };
  });
}

function openClaimIssues(entry) {
  return claimIssueStates(entry).filter((issue) => issue.durum === 'acik');
}

/** Yöneticiye gösterilen işaret listesi: Türkçe açıklama, model alıntısı, işaretli paragrafın özgün metni ve durum. */
function claimIssueView(entry, states) {
  const originalById = new Map(entry.ozgunBelge.bolumler.map((section) => [section.kimlik, section]));
  return entry.sorunlar.map((issue, index) => {
    // 4I-E3B/C: bileşen sorunu aynı karar sözleşmesini kullanır; kayıt ham model yükü, metin ya da gönderge taşımaz.
    if (issue.tur === 'bilesen') {
      return { ...states[index], tur: 'bilesen', bolum: issue.bolum, bilesen: issue.bilesen, bilesenTuru: issue.bilesenTuru, kod: issue.kod, metin: reportComponentIssueText(issue) };
    }
    const block = Number.isSafeInteger(issue.paragraf) ? originalById.get(issue.bolum)?.bloklar[issue.paragraf - 1] : null;
    return {
      ...states[index],
      bolum: issue.bolum,
      paragraf: issue.paragraf,
      metin: reportClaimIssueText(issue),
      alinti: issue.alinti,
      ...(block ? { paragrafMetni: richTextBlockText(block) } : {}),
      ...(issue.kanitAdaylari?.length ? { kanitAdaylari: issue.kanitAdaylari } : {})
    };
  });
}

/** Yazarın işaretli iddia kayıtlarını taslağa kararlı kimliklerle (S1, S2, …) bağlar; içerik günlüğe yazılmaz. */
function storedClaimIssues(issues, componentIssues = []) {
  const claims = issues ?? [];
  // Bileşen sorunları iddia kayıtlarından sonra aynı kimlik dizisini (S…) sürdürür.
  const components = (componentIssues ?? []).map((issue, index) => Object.freeze({
    kimlik: `S${claims.length + index + 1}`, tur: 'bilesen', bolum: issue.bolum, bilesen: issue.bilesen, bilesenTuru: issue.bilesenTuru, kod: issue.kod
  }));
  return Object.freeze([...claims.map((issue, index) => Object.freeze({
    kimlik: `S${index + 1}`,
    sira: issue.sira,
    kod: issue.kod,
    neden: issue.neden,
    alan: issue.alan,
    bolum: issue.bolum,
    paragraf: issue.paragraf,
    alinti: issue.alinti,
    kanitAdaylari: issue.kanitAdaylari
  })), ...components]);
}

function compositionDigest(composition) {
  return composition ? createHash('sha256').update(canonicalJson(composition)).digest('hex') : null;
}

/**
 * Sunum tercihlerinin özeti (kapak, görseller, kapalı bölümler ve künye). 4I-E2: yönetici rapor yapısı seçtiyse
 * yaklaşım, bölüm düzeni, başlıklar, amaçlar ve kaynak yerleşimi de özete girer; yapı seçilmediyse özet E1 ile aynıdır.
 */
function preferenceDigest(entry) {
  return createHash('sha256').update(canonicalJson({
    sunum: entry.sunum, kapali: docxOptions(entry).kapaliBolumler, kunye: entry.kunye, ...(entry.yapi ? { yapi: entry.yapi } : {})
  })).digest('hex');
}

/** Doğrulanmış yapının, istemcinin yeniden gönderebileceği kanonik yapılandırma biçimi. */
function structureEcho(structure) {
  return {
    kip: structure.kip,
    yaklasim: structure.yaklasim,
    ...(structure.bolumler ? { bolumler: structure.bolumler.map((section) => ({ ...section })) } : {}),
    kaynak_esleme: structure.kaynak_esleme.map((entry) => ({ ...entry, ...(entry.bolumler ? { bolumler: [...entry.bolumler] } : {}) }))
  };
}

/**
 * 4I-E1 ortak kompozisyon: Stüdyo önizlemesi, onay ve Word belgesi aynı bölüm/blok yapısını tüketir. Yapı sunucuda,
 * güncel belge metninden ve sunucu bloklarının varlığından türetilir; model yapı belirlemez.
 */
function studioComposition(entry, style, presentation) {
  let applied;
  const sourcePackage = entry.kaynak?.paket ?? null;
  const plan = studioPlan(entry);
  try {
    applied = applyStudioDocument({
      originalDraft: entry.draft, originalDocument: entry.ozgunBelge, savedDocument: entry.belge, document: entry.belge, plan, evidencePackage: entry.evidencePackage, sourcePackage
    }).draft;
  } catch (error) {
    if (error instanceof StudioEditError && error.code === 'STUDIO_EDIT_REQUIRED_SECTION_EMPTY') return null;
    if (error instanceof StudioEditError && error.code === 'STUDIO_EDIT_SOURCE_BINDING') throw draftInvalidationError('kaynak');
    throw error;
  }
  return composeReportDraft({
    draftId: entry.id, style, plan, draft: applied, evidencePackage: entry.evidencePackage, sourcePackage, presentation,
    digests: { kanit: entry.kanitOzeti, kaynak: entry.kaynak?.ozet ?? null, tercih: preferenceDigest(entry) }
  });
}

/**
 * 4I-E4A: belgedeki bölüm sırasıyla plan. Özel yapıda yönetici açılış ile kapanış arasındaki bölümleri yeniden
 * sıralayabilir; sıralı plan sunucuda doğrulanır ve aynı kanıt paketine bağlanır. Sıra değişmemişse özgün plandır.
 * Yazılmamış isteğe bağlı bölümler plandaki yerlerinde kalır.
 */
function studioPlan(entry, document = entry.belge) {
  const ids = document.bolumler.map((section) => section.kimlik);
  const present = new Set(ids);
  let cursor = 0;
  const order = entry.plan.bolumler.map((section) => (present.has(section.kimlik) ? ids[cursor++] : section.kimlik));
  if (order.every((id, index) => entry.plan.bolumler[index].kimlik === id)) return entry.plan;
  return reorderReportSectionPlan(entry.plan, order, entry.evidencePackage);
}

function entryPresentation(entry, style, extra = {}) {
  return buildExecutiveReportPresentation({
    activeSections: entry.belge.bolumler.filter((section) => section.bloklar.length).map((section) => section.kimlik),
    style, evidencePackage: entry.evidencePackage, plan: studioPlan(entry), projectLabels: entry.projectLabels, personScopeOrdinal: entry.personScopeOrdinal,
    secenekler: { ...docxOptions(entry), ...extra }, sourcePackage: entry.kaynak?.paket ?? null
  });
}

function requireStructuredStudioTemplate(assets, presentation) {
  try {
    validateStructuredReportTemplateLayout(assets.templateLayout, presentation);
  } catch (error) {
    if (error.code !== REPORT_DOCX_ERROR_CODES.TEMPLATE) throw error;
    const messages = {
      ekler: 'Kurumsal Word şablonunda Ekler bölümü bulunmuyor. Ekleri kapatın ya da uygun bir şablon kullanın.',
      kaynak_ve_yontem: 'Kurumsal Word şablonunda zorunlu Kaynak ve Yöntem Notu bulunmuyor. Sistem yöneticinize başvurun.',
      bolum_ayarlari: 'Kurumsal Word şablonunun son bölüm ayarları eksik. Sistem yöneticinize başvurun.',
      kapanis_bicimi: 'Kurumsal Word şablonunda Genel Sonuç paragrafının Word ad alanı belge kökünde veya paragrafın kendi içinde tanımlanmalıdır.',
      proje_satiri_yer_isareti: 'Kurumsal Word şablonunda yinelenen proje satırında yer işareti ucu bulunamaz.',
      numarali_madde: 'Kurumsal Word şablonunun numaralı liste kapasitesi bu bölüm düzeni için yetersiz.'
    };
    throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', messages[error.reason]);
  }
}

function sectionEvidenceMetadata(sectionId, planSection, original, composition) {
  const disclosures = planSection?.zorunlu_aciklamalar ?? [];
  const refs = new Set([
    ...(planSection?.odak_kanitlar ?? []),
    ...(original?.paragraflar ?? []).flatMap((paragraph) => paragraph.kanitlar),
    ...(original?.one_cikan_tespit?.kanitlar ?? []),
    ...disclosures.flatMap((item) => item.kanitlar)
  ]);
  const originalSources = [...refs].filter((ref) => REPORT_SOURCE_REF_PATTERN.test(ref));
  const currentRefs = composition?.bolumler.find((item) => item.kimlik === sectionId)?.kaynaklar ?? [];
  const currentSources = currentRefs.filter((ref) => REPORT_SOURCE_REF_PATTERN.test(ref));
  if (composition?.sema === REPORT_COMPOSITION_SCHEMA_V3) currentRefs.forEach((ref) => refs.add(ref));
  return {
    kanitlar: [...refs].filter((ref) => !REPORT_SOURCE_REF_PATTERN.test(ref)).concat(currentSources),
    ...(originalSources.length ? { ekKaynakAtfi: true, ozgunEkKaynakAtiflari: originalSources } : {})
  };
}

function configEcho(entry) {
  const editorial = entry.yazim.editoryal;
  return {
    sema: entry.yapilandirmaSemasi,
    istek: {
      ...entry.istekGirdisi,
      donem: { baslangic: entry.istek.donem.baslangic, bitis: entry.istek.donem.bitis }
    },
    yazim: {
      kapali_bolumler: [...entry.yazim.kapali_bolumler],
      model: entry.yazim.model,
      ...(editorial ? { hedef_kitle: editorial.hedef_kitle, uslup: editorial.uslup, ...(editorial.yonetici_istegi ? { yonetici_istegi: editorial.yonetici_istegi } : {}) } : {})
    },
    sunum: { ...entry.sunum },
    kunye: { ...(entry.kunye.baslik ? { baslik: entry.kunye.baslik } : {}), ...(entry.kunye.alt_baslik ? { alt_baslik: entry.kunye.alt_baslik } : {}) },
    ...(entry.yapi ? { yapi: structureEcho(entry.yapi) } : {})
  };
}

function arranged(entry) {
  return entry.belge.bolumler.some((section, i) => section.bilesenler || section.kimlik !== entry.ozgunBelge.bolumler[i]?.kimlik);
}

function docxOptions(entry) {
  return {
    ...(entry.plan.bilesenler && arranged(entry) ? {
      yerlesim: new Map(entry.belge.bolumler.flatMap((section) => (section.bilesenler ?? []).map((item) => [item.kimlik, item])))
    } : {}),
    kapak: entry.sunum.kapak,
    gorseller: entry.sunum.gorseller,
    grafikOlcusu: entry.sunum.grafik_olcusu,
    karsilastirmaTablosu: Boolean(entry.sunum.karsilastirma_tablosu),
    kapaliBolumler: [...entry.plan.kapali_bolumler, ...(entry.sunum.ekler ? [] : ['ekler'])],
    kayitlarDegisti: entry.kayitlarDegisti
  };
}

const claimGraphemes = new Intl.Segmenter('tr', { granularity: 'grapheme' });

function studioClaimLocation(section, claim) {
  if (!claim.alinti_bulundu) return null;
  const highlight = claim.paragraf === 'one_cikan_tespit';
  const text = highlight ? section?.one_cikan_tespit?.metin : section?.paragraflar[claim.paragraf - 1]?.metin;
  const index = text?.indexOf(claim.alinti) ?? -1;
  if (index < 0) return null;
  // Doğrulanan ham aralığı, NFC dönüşümünden önce tam grafemlere genişlet.
  const segments = claimGraphemes.segment(text);
  const first = segments.containing(index);
  const last = segments.containing(index + claim.alinti.length - 1);
  const prefix = sanitizeRichTextInput(text.slice(0, first.index));
  const metin = sanitizeRichTextInput(text.slice(first.index, last.index + last.segment.length));
  return { baslangic: (highlight ? prefix.trimStart() : prefix).length, metin };
}

function draftView(entry, assets, now, deps) {
  const { style } = assets;
  const preview = entryPresentation(entry, style);
  if (entry.plan.yapi) requireStructuredStudioTemplate(assets, preview);
  const composition = studioComposition(entry, style, preview);
  const issues = claimIssueStates(entry);
  const approved = approvalValid(entry, composition, issues);
  const originalById = new Map(entry.draft.bolumler.map((section) => [section.kimlik, section]));
  const originalClaims = entry.draft.iddialar.map((claim) => ({
    bolum: claim.bolum, paragraf: claim.paragraf, alinti: claim.alinti, sinif: claim.sinif, kanitlar: [...claim.kanitlar], bulundu: claim.alinti_bulundu,
    aramaKonumu: studioClaimLocation(originalById.get(claim.bolum), claim)
  }));
  const edited = new Set(editedSectionIds(entry.ozgunBelge, entry.belge));
  const presentation = entryPresentation(entry, style, approved ? { onay: 'onaylandi', onayAni: entry.onay.an, taslakSurumu: entry.surum, duzenlenenBolumler: [...edited] } : {});
  const planById = new Map(entry.plan.bolumler.map((section) => [section.kimlik, section]));
  return {
    sema: STUDIO_DRAFT_VIEW_SCHEMA,
    kimlik: entry.id,
    surum: entry.surum,
    incelemeSurumu: entry.incelemeSurumu,
    durum: approved ? 'onaylandi' : 'taslak',
    olusturma: new Date(entry.olusturma).toISOString(),
    sonaErme: new Date(entry.sonaErme).toISOString(),
    kalanMs: Math.max(0, entry.sonaErme - now),
    kayitlarDegisti: entry.kayitlarDegisti,
    yapilandirma: configEcho(entry),
    rapor: {
      raporTuru: presentation.raporTuru,
      donem: presentation.donem,
      donemAdi: entry.istek.donem.ad,
      kapsam: presentation.kapsam,
      veriAni: presentation.veriAni,
      baslik: entry.kunye.baslik ?? null,
      altBaslik: entry.kunye.alt_baslik ?? null,
      hazirlayan: entry.hazirlayan,
      birim: entry.birim ?? null
    },
    sunum: presentation,
    belge: entry.belge,
    ozgun: entry.ozgunBelge,
    bolumler: entry.belge.bolumler.map((section) => {
      const planSection = planById.get(section.kimlik);
      const original = originalById.get(section.kimlik);
      const disclosures = planSection?.zorunlu_aciklamalar ?? [];
      return {
        kimlik: section.kimlik,
        baslik: planSection?.baslik ?? section.kimlik,
        // 4I-E2: yapı seçildiyse semantik rol, özel bölüm işareti ve bölüm amacı (başlık ve amaç yönetici metnidir).
        ...(planSection?.rol ? { rol: planSection.rol, ozel: Boolean(planSection.ozel), amac: planSection.amac ?? null } : {}),
        zorunlu: Boolean(planSection?.zorunlu),
        duzenlendi: edited.has(section.kimlik),
        incelendi: sectionReviewed(entry, section),
        sozcuk: richTextWordCount(section),
        sozcukAraligi: planSection?.sozcuk_araligi ?? null,
        aciklamalar: disclosures.map((entryItem) => ({
          kimlik: entryItem.kimlik,
          etiket: entryItem.kimlik === 'risk_odagi_risk_yok' && entry.yapi && entry.kaynak?.paket
            ? 'Risk odağı: Rota kayıtlarında görünür risk yok'
            : entryItem.kimlik.startsWith('celiski_') ? 'Kanıtlar arasında çelişki' : (DISCLOSURE_LABELS[entryItem.kimlik] ?? entryItem.kimlik),
          ...(entryItem.kimlik.startsWith('celiski_') ? { yonerge: entryItem.yonerge } : {}),
          kanitlar: [...entryItem.kanitlar]
        })),
        ...sectionEvidenceMetadata(section.kimlik, planSection, original, composition)
      };
    }),
    kanitlar: evidenceView(entry.evidencePackage, entry.kaynak?.paket ?? null),
    kaynaklar: sourceSummaryView(entry.kaynak),
    ...(entry.yerlesimOturumu && !reportSourcePlacementFailure({
      sessionId: entry.yerlesimOturumu, sicil: entry.sicil, now, deps: sourceDeps(deps)
    }) ? { yerlesimOturumu: entry.yerlesimOturumu } : {}),
    ...(entry.plan.yapi ? { yapi: structureView(entry) } : {}),
    kompozisyon: composition,
    ...(entry.plan.bilesenler ? { duzen: layoutView(entry) } : {}),
    // 4I-E4A: özel yapıda Stüdyo anahattından yeniden sıralanabilen bölümler (sunucu sırayı kayıtta yeniden doğrular).
    ...(reportMovableSections(entry.plan).length ? { tasinabilirBolumler: [...reportMovableSections(entry.plan)] } : {}),
    iddialar: originalClaims.filter((claim) => !edited.has(claim.bolum)),
    ozgunIddialar: originalClaims,
    ...(issues.length ? { sorunluIddialar: claimIssueView(entry, issues) } : {}),
    model: {
      profil: STUDIO_LABELS.model[entry.yazim.model],
      bildirilenModel: entry.meta.bildirilenModel,
      kimlikDogrulandi: entry.meta.modelKimligiDogrulandi,
      yazimCagrisi: entry.meta.cagriSayisi,
      duzeltmeCagrisi: entry.duzeltmeSayisi,
      kalanDuzeltme: Math.max(0, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - entry.duzeltmeSayisi)
    },
    onay: approved ? { surum: entry.onay.surum, an: entry.onay.an } : null,
    revizyonlar: entry.revizyonlar.map((revision) => ({ surum: revision.surum, an: revision.an, neden: revision.neden, bolumler: [...revision.bolumler] }))
  };
}

/**
 * 4I-E4A kimlik geçmişi: verilmiş her bileşen kimliği ve türetim anahtarı (tür + kaynak). Taslak bileşenleri kendi
 * kaynaklarıyla, düşürülen önerilerin kimlikleri ayrılmış (türetimsiz) olarak başlar. Silinen kimlik yeniden
 * kullanılmaz; aynı türetimle geri gelen kimlik (geri alma, revizyon geri yükleme) kabul edilir.
 */
function layoutHistory(entry) {
  if (!entry.duzenKimlikleri) {
    const history = new Map();
    for (const section of entry.draft.bolumler) {
      for (const component of section.bilesenler ?? []) history.set(component.kimlik, layoutDerivationKey({ kimlik: component.kimlik, kaynak: { tur: 'taslak', bilesen: component.kimlik } }));
    }
    for (const issue of entry.sorunlar ?? []) {
      if (issue.tur === 'bilesen' && issue.bilesen && !history.has(issue.bilesen)) history.set(issue.bilesen, null);
    }
    entry.duzenKimlikleri = history;
  }
  return entry.duzenKimlikleri;
}

function requireLayoutIdentities(entry, document, restoring) {
  const active = new Set(entry.belge.bolumler.flatMap((section) => (section.bilesenler ?? []).map((item) => item.kimlik)));
  const history = layoutHistory(entry);
  const additions = new Map();
  for (const section of document.bolumler) {
    for (const item of section.bilesenler ?? []) {
      const key = layoutDerivationKey(item);
      const known = history.has(item.kimlik) ? history.get(item.kimlik) : additions.get(item.kimlik);
      // Yönetici notunda metin ve nitelik değişebilir. Emekli notu yalnızca kayıtlı revizyon geri getirir.
      const retiredNote = item.kaynak.tur === 'yonetici' && !active.has(item.kimlik) && !restoring;
      if (known !== undefined && (known !== key || retiredNote)) {
        throw new StudioError('STUDIO_EDIT_INVALID', 'Düzenlenen metin kabul edilmedi.', { kod: 'STUDIO_EDIT_LAYOUT_ID', yol: item.kimlik });
      }
      additions.set(item.kimlik, key);
    }
  }
  return additions;
}

function retainedLayout(entry, components = entry.draft.bolumler.flatMap((section) => section.bilesenler ?? [])) {
  return entry.revizyonlar.reduce((cleared, revision, i, history) => i
    ? clearedLayoutEntries(cleared, history[i - 1].belge, revision.belge, history[i - 1].surum, components) : cleared, []);
}

/** Stüdyonun bileşen düzenleme bağlamı: özgün taslak bileşenleri ve dönüşüm seçenekleri, ölçü kataloğu, kimlikler, izinler. */
function layoutView(entry) {
  const check = conversionEvidenceCheck(entry.evidencePackage);
  const olcuKatalogu = reportMeasureCatalog(entry.evidencePackage);
  const components = entry.draft.bolumler.flatMap((section) => section.bilesenler ?? []);
  const labels = componentConversionLabels(components, entry.evidencePackage);
  // “Geri ekle” yalnız özgün taslak bileşenlerini sunar. Taslak kaynağı belgede tektir.
  // Geçmiş metin, başlık ve ölçü dizilerini döndürmeden özgün çizim hakkını bildir.
  const charts = new Map(components.filter((component) => component.tur === 'grafik' && reportChartSparseReason(component.veri))
    .map((component) => [component.kimlik, component.veri.cizim]));
  const restored = charts.size ? retainedLayout(entry, components).flatMap(({ item, version }) => {
    const source = item.kaynak.bilesen;
    if (!charts.has(source) || parseRichTextLayoutId(item.kimlik)?.tur !== 'grafik' || (item.cizim && item.cizim !== charts.get(source))) return [];
    return [{ kimlik: item.kimlik, bilesen: source, surum: version }];
  }) : [];
  return {
    taslakBilesenleri: entry.draft.bolumler.flatMap((section) => (section.bilesenler ?? []).map((component) => {
      const projected = labels.get(component.kimlik);
      const options = componentConversionOptions(component, check, olcuKatalogu[0]?.eksen, projected);
      // Eski sekme seri adlarını proje kodlarından kendisi çıkarır. Yalnız ayrışan dönüşümler yenileme gerektirir.
      const legacy = projected?.seriler && projectSeriesLabels(component.veri);
      const differs = projected?.seriler?.some((name, i) => name !== legacy?.[i]);
      return {
        bolum: section.kimlik, bilesen: component,
        // Önceki Stüdyo sürümleri kategori etiketlerini dizi olarak okur.
        donusumEtiketleri: Array.isArray(projected) ? projected : projected?.kategoriler ?? undefined,
        ...(projected?.seriler ? { donusumSerileri: projected.seriler } : {}),
        ...(differs ? { seriliDonusumler: options } : {}),
        donusumler: differs ? options.map((option) => option.tur === 'grafik' && option.uygun
          ? { ...option, uygun: false, neden: 'Proje adlarını doğru görmek için Stüdyo sayfasını yenileyin.' }
          : option) : options
      };
    })),
    olcuKatalogu,
    ...(restored.length ? { geriEkleme: { surum: entry.surum, grafikler: restored } } : {}),
    kimlikler: [...layoutHistory(entry).keys()],
    duzenlendi: arranged(entry),
    izinler: entry.plan.bilesenler.bolumler.map((item) => ({ bolum: item.bolum, izinli: item.izinli.map((choice) => ({ tur: choice.tur, en_cok: choice.en_cok })) }))
  };
}

/**
 * 4I-E2 rapor yapısı özeti: yaklaşım, kip, her bölümde kullanılabilen kaynaklar ve rapora dahil edilmeyen kaynaklar.
 * Kaynak adları zaten yöneticinin kendi yüklediği belgelerdir; içerik yansıtılmaz.
 */
function structureView(entry) {
  const structure = entry.plan.yapi;
  return {
    surum: structure.surum,
    kip: structure.kip,
    yaklasim: structure.yaklasim,
    kaynakYerlesimi: structure.kisitli ? 'atamali' : 'otomatik',
    haricKaynaklar: [...structure.haric_kaynaklar],
    bolumler: entry.plan.bolumler.map((section) => ({
      kimlik: section.kimlik, rol: section.rol, ozel: Boolean(section.ozel), ...(Array.isArray(section.ek_kaynaklar) ? { kaynaklar: [...section.ek_kaynaklar] } : {})
    }))
  };
}

function statusView(entry, now = Date.now(), composition, structureOrderNote) {
  const edited = new Set(editedSectionIds(entry.ozgunBelge, entry.belge));
  const issues = claimIssueStates(entry);
  const approved = approvalValid(entry, undefined, issues);
  return {
    kimlik: entry.id,
    surum: entry.surum,
    incelemeSurumu: entry.incelemeSurumu,
    durum: approved ? 'onaylandi' : 'taslak',
    kayitlarDegisti: entry.kayitlarDegisti,
    bolumler: entry.belge.bolumler.map((section) => ({
      kimlik: section.kimlik, duzenlendi: edited.has(section.kimlik), incelendi: sectionReviewed(entry, section), sozcuk: richTextWordCount(section),
      ...(composition !== undefined ? sectionEvidenceMetadata(
        section.kimlik,
        entry.plan.bolumler.find((item) => item.kimlik === section.kimlik),
        entry.draft.bolumler.find((item) => item.kimlik === section.kimlik),
        composition
      ) : {})
    })),
    ...(composition !== undefined ? { kompozisyon: composition } : {}),
    ...(entry.plan.bilesenler ? { kimlikler: [...layoutHistory(entry).keys()], yerlesimDegisti: arranged(entry) } : {}),
    ...(structureOrderNote !== undefined ? { yapiDuzeniNotu: structureOrderNote } : {}),
    onay: approved ? { surum: entry.onay.surum, an: entry.onay.an } : null,
    // Durum yanıtı, güncel kapsam yetkisiyle yeniden doğrulanan taslak içeriğini taşımaz.
    ...(issues.length ? { sorunluIddialar: issues } : {}),
    revizyonlar: entry.revizyonlar.map((revision) => ({ surum: revision.surum, an: revision.an, neden: revision.neden, bolumler: [...revision.bolumler] })),
    // Düzeltme çağrısı sayacı her durum yanıtında güncel tutulur (kabul edilen öneriden sonra indirme özetinde de doğru görünür).
    cagrilar: { duzeltmeCagrisi: entry.duzeltmeSayisi, kalanDuzeltme: Math.max(0, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - entry.duzeltmeSayisi) },
    kalanMs: Math.max(0, entry.sonaErme - now)
  };
}

// ------------------------------------------------------------------ üretim

async function readPreparer(sicil, deps, signal) {
  try {
    const bounded = boundedSignal(signal);
    const turn = createToolTurnContext({ sicil, now: deps.now(), ...deps.toolContext });
    turn.beginRound();
    const { scope } = await turn.authorization(bounded);
    const result = await turn.sql(bounded, (executor) => readReportScopeRoster(executor, scope, { maxRows: 1, mode: 'person_sicil', includeSelf: true, rosterSicil: sicil }));
    const self = result.members.find((member) => member.sicil === sicil);
    return normalizeReportPreparer(self);
  } catch (error) {
    if (isCancellation(error, signal)) throw error;
    // Künye adı okunamazsa üretim durmaz; belgeye Sicil ya da uydurma ad yazılmaz.
    return normalizeReportPreparer(null);
  }
}

async function requireStudioAssets(deps) {
  try {
    return await deps.loadAssets();
  } catch (error) {
    if (!(error instanceof StudioAssetError)) throw error;
    throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal rapor stili ya da şablonu yüklenemedi. Sistem yöneticinize başvurun.');
  }
}

function generationScopeChanged(neden) {
  return new StudioError('STUDIO_GENERATION_SCOPE_CHANGED', neden === 'kaynak'
    ? 'Üretim sırasında ek kaynakların kapsamı değişti, kaynaklar kaldırıldı veya süresi doldu. Yeniden oluşturmadan önce sayfa veya hücre aralığını denetleyin.'
    : 'Rapor yazılırken yetki kapsamınız değişti. Raporu yeniden oluşturun.', { neden });
}

function generationSourceChanged(deps) {
  if (reportSourcesAvailability(sourceDeps(deps)) !== 'acik') return new ReportSourceError('SOURCES_DISABLED');
  return generationScopeChanged('kaynak');
}

function mapGenerationError(error) {
  if (error instanceof StudioConfigError || error instanceof ReportRequestError) {
    let alanlar = [...(error.details ?? [])].slice(0, 8);
    if (error instanceof ReportRequestError && error.code === REPORT_REQUEST_ERROR_CODES.UNKNOWN_FIELD) {
      const fields = ['kapsam', 'donem', 'karsilastirma_donemi', 'gorev_secimi'];
      alanlar = alanlar.map((detail) => {
        const field = fields.find((name) => detail.startsWith(`$.${name}.`));
        return (field ? '$.istek.' + field : '$.istek') + ':unsupported';
      });
    }
    return new StudioError('STUDIO_INVALID_CONFIG', error.message, { alanlar });
  }
  if (error instanceof AiError && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID && error.details?.reason === 'REPORT_WRITER_EVIDENCE_EMPTY') {
    return new StudioError('STUDIO_EVIDENCE_EMPTY', 'Seçilen kapsam ve dönemde rapor yazmaya yetecek yetkili kanıt bulunamadı.');
  }
  if (error instanceof AiError && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID && error.details?.reason === 'REPORT_WRITER_SOURCES_TOO_MANY_MESSAGES') {
    return new StudioError('STUDIO_SOURCES_TOO_LARGE', 'Ek kaynaklar, Rota kanıtıyla birlikte modele gönderilebilecek ileti sınırını aşıyor. Belge sayısını ya da rapor kapsamını azaltın.');
  }
  if (error instanceof AiError && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID && error.details?.reason === 'REPORT_WRITER_SOURCES_PLAN_TOO_LARGE') {
    return new StudioError('STUDIO_SOURCES_TOO_LARGE', 'Bölüm planı ek kaynak bilgileriyle birlikte ileti boyutu sınırını aşıyor. Rapor kapsamını azaltın.');
  }
  if (error instanceof AiError && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID
    && ['REPORT_WRITER_STRUCTURE_INVALID', 'REPORT_WRITER_STRUCTURE_SOURCES_INVALID'].includes(error.details?.reason)) {
    return new StudioError('STUDIO_STRUCTURE_INVALID', 'Rapor yapısı ya da kaynak yerleşimi bu üretimle uyuşmuyor. Yapıyı ve kaynak yerleşimini denetleyip raporu yeniden oluşturun.');
  }
  if (error instanceof AiError && error.code === AI_ERROR_CODES.AI_REQUEST_INVALID && error.details?.reason === 'REPORT_WRITER_SOURCES_INVALID') {
    return new StudioError('STUDIO_SOURCES_INVALID', 'Ek kaynaklar rapora hazırlanamadı. Kaynakları kaldırıp yeniden yükleyin.');
  }
  // Seçeneklerin bağlam pencereleri farklıdır: sığmayan isteği sağlayıcı reddeder. Ayrıntı ağ geçidinin günlüğündedir.
  if (error instanceof AiError && error.details?.reason === 'PROVIDER_REJECTED_FIXED_REQUEST') {
    return new StudioError('STUDIO_MODEL_REJECTED', 'Seçilen model bu raporu kabul etmedi; içerik modele sığmamış olabilir. Ek kaynakları ya da ayrıntı düzeyini azaltın veya başka bir model seçin.');
  }
  if (error instanceof ServerPersistenceError && error.code === 'AUTHORIZATION_CHANGED') return generationScopeChanged('yetki');
  return error;
}

/**
 * Rapor üretimi: yapılandırma doğrulaması → yetkili kanıt → bölüm planı → TEK yazım çağrısı → taslak. Evreler
 * gerçekleştikçe `emit({ asama, durum })` ile bildirilir; yüzde ya da kalan süre uydurulmaz. İstemci bağlantıyı
 * keserse `signal` kanıt sorgularını ve sağlayıcı çağrısını durdurur.
 */
export async function generateStudioDraft({ body, signal = null, emit = () => {}, draftId = createStudioDraftId(), deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  const config = requireStudio(deps);
  const stage = (asama, durum) => notifyReportProgress(emit, { asama, durum });
  const cutoff = deps.now();
  stage('yapilandirma', 'basladi');
  const input = isPlainObject(body) ? body.yapilandirma : null;
  const hasStructure = input?.yapi != null;
  let studio;
  try {
    // Yapılı yapılandırmanın ilk denetiminde bölüm sunum tercihleri yapı çözülene kadar ertelenir.
    studio = validateStudioConfig(hasStructure ? { ...input, yapi: null, ...(isPlainObject(input.sunum?.bilesenler) ? { sunum: { ...input.sunum, bilesenler: {} } } : {}) } : input, { now: cutoff });
  } catch (error) {
    throw mapGenerationError(error);
  }
  const structureAssets = hasStructure ? await requireStudioAssets(deps) : null;
  if (structureAssets) {
    try {
      studio = validateStudioConfig(input, { now: cutoff, structureHeadings: reportWriterHeadings(structureAssets.style) });
    } catch (error) {
      throw mapGenerationError(error);
    }
  }
  const requireModel = async () => {
    if ((await modelChoices(config, deps)).some(({ kimlik }) => kimlik === studio.yazim.model)) return;
    throw new StudioError('STUDIO_MODEL_UNAVAILABLE', `${STUDIO_LABELS.model[studio.yazim.model]} model kullanılamıyor. Başka bir model seçin.`, { model: studio.yazim.model });
  };
  await requireModel();
  const assets = structureAssets ?? await requireStudioAssets(deps);
  if (studio.yapi) requireStructuredStudioTemplate(assets, {
    narrativeSections: (studio.yapi.bolumler?.length ?? REPORT_CANONICAL_NARRATIVE_SECTIONS.length) - studio.yazim.kapali_bolumler.length
  });
  // 4I-E1: isteğe bağlı ek kaynaklar (ek bilgi ve/veya kaynak oturumu) bu anda dondurulur. Verilmezse `null`
  // döner ve üretim bugünkü davranışla birebir aynıdır.
  // 4I-E2: kaynak yerleşimindeki her kaynak bu üretimde bulunmalıdır; hariç tutulan kaynak pakete hiç girmez.
  const placement = body.yapilandirma.yapi?.kaynak_esleme ?? [];
  const sources = resolveGenerationSources({
    raw: body.kaynaklar, sicil, now: deps.now().getTime(), deps: sourceDeps(deps),
    ...(placement.length ? { yerlesim: { kaynaklar: placement.map((entry) => entry.kaynak), haric: placement.filter((entry) => entry.karar === 'haric').map((entry) => entry.kaynak) } } : {})
  });
  const placedDocuments = (studio.yapi?.kaynak_esleme ?? []).map(({ kaynak }) => kaynak).filter((id) => id !== REPORT_SOURCE_NOTE_ID);
  const placementSession = placedDocuments.length ? body.kaynaklar.oturum : null;
  const validatePlacement = (now) => {
    const failure = placementSession && reportSourcePlacementFailure({
      sessionId: placementSession, sourceIds: placedDocuments, sicil, now, deps: sourceDeps(deps)
    });
    if (failure) throw new ReportSourceError(failure);
  };
  stage('yapilandirma', 'tamamlandi');
  const token = acquireStudioGeneration(sicil);
  if (!token) throw new StudioError('STUDIO_GENERATION_IN_PROGRESS', 'Zaten süren bir rapor üretiminiz var. Tamamlanmasını bekleyin ya da iptal edin.');
  try {
    const detailLimits = STUDIO_DETAIL_EVIDENCE_LIMITS[studio.istek.ayrinti];
    const limits = { ...REPORT_EVIDENCE_LIMITS, ...detailLimits };
    const sections = studio.yapi?.bolumler ?? REPORT_CANONICAL_NARRATIVE_SECTIONS.map((kimlik) => ({ kimlik }));
    const active = sections.filter(({ kimlik }) => !studio.yazim.kapali_bolumler.includes(kimlik));
    const componentMeasures = Boolean(studio.sunum.bilesenler) && studio.sunum.gorseller !== 'duzyazi_agirlikli'
      && buildReportComponentPlan({ bolumler: active }, { gorseller: studio.sunum.gorseller, bolumler: studio.sunum.bilesenler.bolumler })
        .bolumler.some(({ izinli }) => izinli.some(({ tur }) => ['grafik', 'tablo', 'gosterge_karti'].includes(tur)));
    const entryBase = {
      sicil, istekGirdisi: studio.istekGirdisi, istek: studio.istek, veriAniDate: cutoff, limits, bilesenOlculeri: componentMeasures,
      karsilastirmalar: studio.sunum.gorseller === 'duzyazi_agirlikli' ? [] : studio.sunum.karsilastirma_tablosu ?? []
    };
    stage('kanit', 'basladi');
    const { evidencePackage, serverContext } = await evidenceRequest(entryBase, deps, signal);
    if (studio.yapi && reportIncludesAppendix(evidencePackage, studio.sunum.gorseller, studio.sunum.ekler)) {
      requireStructuredStudioTemplate(assets, { ekler: true });
      const headings = assets.style.yapi.bolumler.filter(({ kimlik, baslik }) =>
        (kimlik === 'kaynak_ve_yontem' || kimlik === 'ekler') && baslik).map(({ baslik }) => reportHeadingKey(baslik));
      if (new Set(headings).size !== headings.length) {
        throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal rapor stilinde Kaynak ve Yöntem Notu ile Ekler için ayrı başlıklar tanımlayın.');
      }
    }
    const evidenceContext = {
      ...entryBase, evidencePackage, kanitOzeti: evidenceDigest(evidencePackage, serverContext), gorunurluk: serverContext.disclosure, kayitlarDegisti: false,
      kaynak: sources ? Object.freeze({
        paket: sources.paket, ozet: sources.ozet, oturum: sources.oturum, belgeler: sources.belgeler, sonaErme: sources.sonaErme
      }) : null
    };
    stage('kanit', 'tamamlandi');
    stage('plan', 'basladi');
    const revalidateForWriter = async ({ signal: revalidationSignal } = {}) => {
      const status = await revalidateEntry(evidenceContext, deps, revalidationSignal ?? signal);
      if (status === 'kaynak') throw generationSourceChanged(deps);
      if (status !== 'ok') return false;
      (revalidationSignal ?? signal)?.throwIfAborted();
      validatePlacement(deps.now().getTime());
      await requireModel();
      return true;
    };
    const written = await deps.writeDraft({
      evidencePackage,
      style: assets.style,
      gateway: deps.gateway(),
      profile: WRITER_PROFILES[studio.yazim.model],
      revalidate: revalidateForWriter,
      revalidationTimeoutMs: REPORT_EVIDENCE_TIMEOUT_MS,
      kapaliBolumler: [...studio.yazim.kapali_bolumler],
      editoryal: studio.yazim.editoryal,
      ...(sources ? { sourcePackage: sources.paket } : {}),
      ...(studio.yapi ? { yapi: studio.yapi } : {}),
      ...(studio.sunum.bilesenler ? { bilesenler: { gorseller: studio.sunum.gorseller, bolumler: studio.sunum.bilesenler.bolumler } } : {}),
      comparisonTable: Boolean(studio.sunum.karsilastirma_tablosu),
      // İddia ekindeki tek tek kayıt hataları taslağı düşürmez; işaretlenir ve onaydan önce yönetici kararı gerektirir.
      flagClaimIssues: true,
      signal,
      onStage: (name) => {
        if (name === 'plan_hazir') stage('plan', 'tamamlandi');
        if (name === 'yazim_basladi') stage('yazim', 'basladi');
        // Okunamayan yanıttan sonra iki evre de beklemeye döner; yazım, yeni çağrı sırasını alınca yeniden başlar.
        if (name === 'yeniden_yaziliyor') { stage('yazim', 'bekliyor'); stage('taslak', 'bekliyor'); }
        if (name === 'yanit_dogrulaniyor') { stage('yazim', 'tamamlandi'); stage('taslak', 'basladi'); }
      }
    });
    const preparer = await readPreparer(sicil, deps, signal);
    const validity = await revalidateEntry(evidenceContext, deps, signal);
    if (validity !== 'ok') {
      throw validity === 'kaynak' ? generationSourceChanged(deps) : generationScopeChanged(validity);
    }
    let originalDocument;
    try {
      originalDocument = draftToRichTextDocument(written.draft);
    } catch (error) {
      if (error?.name !== 'RichTextError') throw error;
      throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, { details: { reason: 'REPORT_STUDIO_DOCUMENT_INVALID' } });
    }
    const nowMs = deps.now().getTime();
    const entry = {
      id: draftId,
      ...evidenceContext,
      yapilandirmaSemasi: studio.sema,
      olusturma: nowMs,
      // Ek kaynak oturumuna bağlı taslak, oturumdan uzun yaşamaz.
      sonaErme: sources?.sonaErme ? Math.min(nowMs + STUDIO_DRAFT_LIMITS.ttlMs, sources.sonaErme) : nowMs + STUDIO_DRAFT_LIMITS.ttlMs,
      yazim: studio.yazim,
      sunum: studio.sunum,
      kunye: studio.kunye,
      yapi: studio.yapi,
      yerlesimOturumu: placementSession,
      hazirlayan: preparer.ad,
      birim: preparer.birim,
      projectLabels: serverContext?.projectLabels,
      personScopeOrdinal: serverContext?.personScopeOrdinal,
      plan: written.plan,
      draft: written.draft,
      meta: written.meta,
      belge: originalDocument,
      ozgunBelge: originalDocument,
      surum: 1,
      incelemeSurumu: 1,
      inceleme: new Map(),
      sorunlar: storedClaimIssues(written.sorunluIddialar, written.bilesenSorunlari),
      sorunKararlari: new Map(),
      onay: null,
      duzeltmeSayisi: 0,
      revizyonlar: [{ surum: 1, an: new Date(nowMs).toISOString(), neden: 'olusturma', bolumler: [], belge: originalDocument }]
    };
    const view = draftView(entry, assets, nowMs, deps);
    const storedAt = deps.now().getTime();
    signal?.throwIfAborted();
    validatePlacement(storedAt);
    if ((entry.kaynak && !sourceBindingLive(entry.kaynak, sicil, deps, storedAt)) || !putStudioDraft(entry, storedAt)) {
      if (entry.kaynak) throw generationSourceChanged(deps);
      throw new StudioError('STUDIO_DRAFT_EXPIRED', 'Taslağın geçici süresi doldu. Raporu yeniden oluşturun.');
    }
    stage('taslak', 'tamamlandi');
    return view;
  } catch (error) {
    throw mapGenerationError(error);
  } finally {
    releaseStudioGeneration(sicil, token);
  }
}

// ------------------------------------------------------------------ okuma, kaydetme, düzeltme, onay, indirme

/**
 * Kullanıcının kendi etkin taslaklarının içeriksiz üstverisi: kimlik, durum, sürüm ve kalan süre. Dönem, kapsam,
 * anlatı ya da kanıt döndürmez; içerik yalnızca taslak okunurken yetki ve kanıt yeniden doğrulanarak verilir.
 */
export async function listStudioDrafts({ deps: overrides = null } = {}) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireStudio(deps);
  const now = deps.now().getTime();
  return {
    taslaklar: listStudioDraftsFor(sicil, now).map((entry) => ({
      kimlik: entry.id,
      surum: entry.surum,
      durum: approvalValid(entry) ? 'onaylandi' : 'taslak',
      kalanMs: Math.max(0, entry.sonaErme - now)
    }))
  };
}

/** Taslağı güncel yetki ve kanıtla yeniden doğrulayarak döndürür (her önizleme). */
export async function readStudioDraft({ draftId, signal = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireStudio(deps);
  lookup(draftId, sicil, deps);
  const assets = await requireStudioAssets(deps);
  const entry = lookup(draftId, sicil, deps);
  const live = requireValid(entry, await revalidateEntry(entry, deps, signal), deps, signal);
  return draftView(live, assets, deps.now().getTime(), deps);
}

function addRevision(entry, reason, sections, nowMs) {
  // Sürüm zamanı hizmet saatinden alınır (sınamalarda ve yeniden doğrulamada tek zaman kaynağı).
  entry.revizyonlar.push({ surum: entry.surum, an: new Date(nowMs).toISOString(), neden: reason, bolumler: [...sections], belge: entry.belge });
  while (entry.revizyonlar.length > STUDIO_DRAFT_LIMITS.maxRevisions) entry.revizyonlar.shift();
}

/**
 * İki belge arasındaki fark. `icerik`: anlatısı ya da bileşen düzeni değişen bölümler; bunların incelemesi düşer.
 * `tumu`: yeri değişenleri de kapsar; belge sürümü artar ve raporun onayı düşer, ama yalnızca yeri değişen bölüm
 * incelendi olarak kalır.
 */
function documentChanges(previous, next) {
  const keys = new Map(previous.bolumler.map((section) => [section.kimlik, richTextSectionKey(section)]));
  const icerik = next.bolumler.filter((section) => keys.get(section.kimlik) !== richTextSectionKey(section)).map(({ kimlik }) => kimlik);
  const tumu = next.bolumler.filter(({ kimlik }, index) => icerik.includes(kimlik) || previous.bolumler[index]?.kimlik !== kimlik)
    .map(({ kimlik }) => kimlik);
  return { icerik, tumu };
}

/**
 * Düzenleme ve inceleme durumunu kaydeder. İçerik sürümü, inceleme değişikliklerinde aynı kalır. İnceleme işlemi
 * ayrıca kendi sürümünü doğrular; geç gelen kayıt güncel inceleme kararını değiştiremez.
 */
export async function saveStudioDraft({ draftId, body, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireStudio(deps);
  const entry = lookup(draftId, sicil, deps);
  if (!isPlainObject(body) || Object.keys(body).some((key) => !['surum', 'incelemeSurumu', 'belge', 'inceleme', 'geriYukle', 'sorunKararlari'].includes(key))) throw invalidRequest('govde');
  requireVersion(entry, body);
  let nextDocument = null;
  let reason = 'elle';
  if (body.geriYukle !== undefined) {
    const revision = entry.revizyonlar.find((item) => item.surum === body.geriYukle);
    if (!Number.isSafeInteger(body.geriYukle) || !revision || body.belge !== undefined) throw invalidRequest('geri_yukle');
    nextDocument = revision.belge;
    reason = 'geri_yukleme';
  }
  if (nextDocument || body.belge !== undefined) {
    try {
      nextDocument ??= validateStudioDocument(body.belge, entry.draft, reportMovableSections(entry.plan));
      // Zorunlu bölüm boşaltma gibi yapısal ihlaller kayıt anında reddedilir (belge üretiminde değil).
      applyStudioDocument({
        originalDraft: entry.draft, originalDocument: entry.ozgunBelge,
        clearedEntries: retainedLayout(entry),
        savedDocument: body.geriYukle !== undefined ? nextDocument : entry.belge, document: nextDocument, plan: studioPlan(entry, nextDocument), evidencePackage: entry.evidencePackage,
        sourcePackage: entry.kaynak?.paket ?? null
      });
    } catch (error) {
      if (error instanceof StudioEditError) throw new StudioError('STUDIO_EDIT_INVALID', 'Düzenlenen metin kabul edilmedi.', { kod: error.code, yol: error.path });
      if (error instanceof ReportPlanError) throw new StudioError('STUDIO_EDIT_INVALID', 'Düzenlenen metin kabul edilmedi.', { kod: 'STUDIO_EDIT_SECTION_ORDER', yol: null });
      throw error;
    }
  }
  const reviews = [];
  if (body.inceleme !== undefined) {
    if (!Array.isArray(body.inceleme) || body.inceleme.length > 12) throw invalidRequest('inceleme');
    if (body.inceleme.length) requireReviewVersion(entry, body);
    for (const item of body.inceleme) {
      const section = isPlainObject(item) ? (nextDocument ?? entry.belge).bolumler.find((candidate) => candidate.kimlik === item.bolum) : null;
      if (!section || typeof item.incelendi !== 'boolean' || Object.keys(item).some((key) => !['bolum', 'incelendi'].includes(key))) throw invalidRequest('inceleme');
      reviews.push({ section, reviewed: item.incelendi });
    }
  }
  // İşaretli iddia kararı: yönetici kaydı inceleyip kararını verir (`korundu: true`) ya da geri alır. Karar yalnızca
  // istemcinin gördüğü mevcut içerik sürümüne verilir; aynı istekte içerik değişikliğiyle birleştirilemez.
  const issueDecisions = [];
  if (body.sorunKararlari !== undefined) {
    if (body.belge !== undefined || body.geriYukle !== undefined) throw invalidRequest('sorun_karari');
    const issues = new Map((entry.sorunlar ?? []).map((issue) => [issue.kimlik, issue]));
    if (!Array.isArray(body.sorunKararlari) || body.sorunKararlari.length > Math.max(issues.size, 1)) throw invalidRequest('sorun_karari');
    if (body.sorunKararlari.length) requireReviewVersion(entry, body);
    const seenIssues = new Set();
    for (const item of body.sorunKararlari) {
      if (!isPlainObject(item) || Object.keys(item).some((key) => !['kimlik', 'korundu'].includes(key))
        || typeof item.korundu !== 'boolean' || !issues.has(item.kimlik) || seenIssues.has(item.kimlik)) throw invalidRequest('sorun_karari');
      seenIssues.add(item.kimlik);
      issueDecisions.push({ id: item.kimlik, keep: item.korundu });
    }
  }
  const { icerik, tumu: changed } = nextDocument ? documentChanges(entry.belge, nextDocument) : { icerik: [], tumu: [] };
  const unreviewed = new Set(icerik);
  const layoutIds = changed.length ? requireLayoutIdentities(entry, nextDocument, body.geriYukle !== undefined) : null;
  let composition;
  let structureOrderNote;
  if (changed.length) {
    const assets = await requireStudioAssets(deps);
    lookup(draftId, sicil, deps);
    const current = entry.plan.bilesenler
      ? requireValid(entry, await revalidateEntry(entry, deps), deps)
      : lookup(draftId, sicil, deps);
    requireVersion(current, body);
    if (reviews.length || issueDecisions.length) requireReviewVersion(current, body);
    const preview = { ...current, belge: nextDocument };
    const presentation = entryPresentation(preview, assets.style);
    if (preview.plan.yapi) requireStructuredStudioTemplate(assets, presentation);
    if (assets.templateLayout?.headingPairs?.length && preview.plan.yapi) {
      const order = nextDocument.bolumler.filter((section) => section.bloklar.length).map((section) => section.kimlik);
      if (assets.templateLayout.headingPairs.some(([start, end]) => order.includes(end) && order.indexOf(start) > order.indexOf(end))) {
        throw new StudioError('STUDIO_EDIT_INVALID', 'Bölüm sırası Word şablonundaki yer işaretini tersine çeviriyor. Önceki sıraya dönün.', { kod: 'STUDIO_EDIT_SECTION_ORDER' });
      }
    }
    try {
      composition = studioComposition(preview, assets.style, presentation);
      if (current.plan.bilesenler) {
        const previous = studioComposition(current, assets.style, entryPresentation(current, assets.style));
        // Metninde "Tablo 2" diyen bölüm, numara başka tabloya geçtiğinde kendi metni değişmeden de etkilenir.
        for (const id of staleCaptionMentions(nextDocument.bolumler, reportCompositionCaptions(previous), reportCompositionCaptions(composition), composition)) {
          unreviewed.add(id);
        }
      }
    } catch (error) {
      // Yönetici düzeni bölüm izinlerini, kapasiteyi ya da ölçü bağını aşarsa kayıt reddedilir; taslak değişmez.
      if (error instanceof ReportCompositionError && nextDocument.bolumler.some((section) => Array.isArray(section.bilesenler))) {
        throw new StudioError('STUDIO_EDIT_INVALID', 'Düzenlenen metin kabul edilmedi.', { kod: 'STUDIO_EDIT_LAYOUT', yol: error.path ?? null });
      }
      throw error;
    }
    structureOrderNote = presentation.yapiDuzeniNotu;
  }
  const committedAt = deps.now().getTime();
  lookup(draftId, sicil, deps, committedAt);
  if (entry.kaynak && !sourceBindingLive(entry.kaynak, sicil, deps, committedAt)) throw invalidated(entry, 'kaynak');
  let reviewChanged = false;
  if (changed.length) {
    entry.belge = nextDocument;
    for (const [id, key] of layoutIds) layoutHistory(entry).set(id, key);
    entry.surum += 1;
    // Raporun onayı her değişiklikte, incelemeler yalnızca etkilenen bölümlerde düşer.
    for (const id of unreviewed) entry.inceleme.delete(id);
    entry.onay = null;
    reviewChanged = true;
    addRevision(entry, reason, [...new Set([...changed, ...unreviewed])], committedAt);
  }
  for (const { section, reviewed } of reviews) {
    if (reviewed) {
      const key = richTextSectionKey(section);
      if (entry.inceleme.get(section.kimlik) !== key) {
        entry.inceleme.set(section.kimlik, key);
        reviewChanged = true;
      }
    } else if (entry.inceleme.delete(section.kimlik)) {
      reviewChanged = true;
      if (section.bloklar.length) entry.onay = null;
    }
  }
  for (const { id, keep } of issueDecisions) {
    const current = claimDecision(entry, id);
    if (keep && !current) {
      const decisions = entry.sorunKararlari ??= new Map();
      decisions.set(id, { an: formatIstanbulTimestamp(new Date(committedAt)), surum: entry.surum });
      reviewChanged = true;
    } else if (!keep && current) {
      entry.sorunKararlari.delete(id);
      // Geri alınan karar işareti yeniden açar: onay geçerliliğini yitirir.
      entry.onay = null;
      reviewChanged = true;
    }
  }
  if (reviewChanged) entry.incelemeSurumu += 1;
  return statusView(entry, committedAt, composition, structureOrderNote);
}

// ------------------------------------------------------------------ 4I-E4B dönüşüm kapsamı

const TRANSFORM_INPUT_TYPES = new Set(['paragraf', 'madde', 'numara']);

/**
 * Dönüşümün blok aralığı. Bölüm kapsamında `null`; blok kapsamında `{ ilk, son }` bütün paragraf ya da bütün liste
 * sınırlarına oturmalıdır (listenin yarısı dönüştürülemez). Alt başlık içeren aralık ve bölüm dönüştürülmez.
 */
function transformRange(section, body) {
  const blocks = section.bloklar;
  if (body.kapsam !== 'blok') {
    if (body.bloklar !== undefined) throw invalidRequest('bloklar');
    if (blocks.some((block) => !TRANSFORM_INPUT_TYPES.has(block.tur))) {
      throw new StudioError('STUDIO_INVALID_REQUEST', 'Alt başlık içeren bölümün tamamı dönüştürülemez.', { reason: 'alt_baslik' });
    }
    return null;
  }
  const value = body.bloklar;
  if (!isPlainObject(value) || Object.keys(value).sort().join(',') !== 'ilk,son' || !Number.isSafeInteger(value.ilk) || !Number.isSafeInteger(value.son)
    || value.ilk < 0 || value.son < value.ilk || value.son >= blocks.length) throw invalidRequest('bloklar');
  const listType = (index) => (blocks[index]?.tur === 'madde' || blocks[index]?.tur === 'numara' ? blocks[index].tur : null);
  const startsGroup = listType(value.ilk) === null || listType(value.ilk - 1) !== listType(value.ilk);
  const endsGroup = listType(value.son) === null || listType(value.son + 1) !== listType(value.son);
  if (!startsGroup || !endsGroup) throw invalidRequest('bloklar');
  if (blocks.slice(value.ilk, value.son + 1).some((block) => !TRANSFORM_INPUT_TYPES.has(block.tur))) {
    throw new StudioError('STUDIO_INVALID_REQUEST', 'Seçim bir alt başlık içeriyor. Yalnızca paragrafları ya da listeyi seçin.', { reason: 'alt_baslik' });
  }
  return { ilk: value.ilk, son: value.son };
}

/** Bölüme izin verilen ek kaynaklar: kısıtlı yapıda bölümün izin listesi, aksi hâlde paketteki bütün kaynaklar. */
function sectionSourceIds(entry, planSection) {
  if (!entry.kaynak?.paket) return [];
  if (Array.isArray(planSection?.ek_kaynaklar)) return [...planSection.ek_kaynaklar];
  return entry.kaynak.paket.kaynaklar.map(({ kimlik }) => kimlik);
}

/**
 * Yöneticinin açıkça istediği tek bölüm ya da seçim düzeltmesi. Öneri taslağa uygulanmaz; yönetici karşılaştırıp
 * kabul ederse normal düzenleme olarak kaydedilir. Öneri, istendiği andaki bölüm anahtarını ve taslak sürümünü taşır:
 * geç dönen yanıt daha yeni bir düzenlemenin üzerine yazılamaz.
 */
export async function refineStudioDraft({ draftId, body, signal = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  const config = requireStudio(deps);
  const entry = lookup(draftId, sicil, deps);
  if (!isPlainObject(body) || Object.keys(body).some((key) => !['surum', 'bolum', 'kapsam', 'eylem', 'istek', 'secim', 'secimKonumu', 'bloklar'].includes(key))) throw invalidRequest('govde');
  requireVersion(entry, body);
  const section = entry.belge.bolumler.find((candidate) => candidate.kimlik === body.bolum);
  if (!section || !section.bloklar.length) throw invalidRequest('bolum');
  if (typeof body.eylem !== 'string' || !reportRefinementScopeAllowed(body.eylem, body.kapsam)) throw invalidRequest('eylem');
  // 4I-E4B: dönüşüm eylemleri blok listesi döndürür; seçili blok aralığı ya da bölümün tamamı üzerinde çalışır.
  const transform = isReportTransformAction(body.eylem);
  const range = transform ? transformRange(section, body) : null;
  if (!transform && body.bloklar !== undefined) throw invalidRequest('bloklar');
  if (transform && body.istek !== undefined) throw invalidRequest('istek');
  let request = null;
  try {
    request = normalizeRefinementRequest(body.istek);
  } catch {
    throw invalidRequest('istek');
  }
  if (body.eylem === 'ozel' && !request) throw invalidRequest('istek');
  let selection = null;
  let selectionStart;
  let selectionBlockIndex;
  let selectionOffset;
  let sectionText = richTextSectionText(section);
  if (body.kapsam === 'secim') {
    selection = body.secim;
    if (typeof selection !== 'string' || !selection.isWellFormed() || !selection.trim() || Array.from(selection).length > REPORT_REFINEMENT_SELECTION_MAX_CHARS) {
      throw invalidRequest('secim');
    }
    const texts = section.bloklar.map(richTextBlockText);
    if (body.secimKonumu !== undefined) {
      const position = body.secimKonumu;
      if (!isPlainObject(position) || Object.keys(position).length !== 2
        || !Number.isSafeInteger(position.blok) || position.blok < 0 || position.blok >= texts.length
        || !Number.isSafeInteger(position.baslangic) || position.baslangic < 0
        || !texts[position.blok].startsWith(selection, position.baslangic)) throw invalidRequest('secim');
      selectionBlockIndex = position.blok;
      selectionOffset = position.baslangic;
      selectionStart = texts.slice(0, position.blok).reduce((length, text) => length + text.length + 2, position.baslangic);
    } else {
      selectionBlockIndex = texts.findIndex((text) => text.includes(selection));
      if (selectionBlockIndex < 0) throw invalidRequest('secim');
      selectionOffset = texts[selectionBlockIndex].indexOf(selection);
    }
    sectionText = texts.join('\n\n');
  } else if (body.secim !== undefined || body.secimKonumu !== undefined) {
    throw invalidRequest('secim');
  }
  if (entry.duzeltmeSayisi >= STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft) {
    throw new StudioError('STUDIO_REFINEMENT_LIMIT', 'Bu taslak için düzeltme isteği sınırına ulaşıldı.');
  }
  const choices = await modelChoices(config, deps);
  lookup(draftId, sicil, deps);
  requireVersion(entry, body);
  if (!choices.some((choice) => choice.kimlik === entry.yazim.model)) {
    throw new StudioError('STUDIO_MODEL_UNAVAILABLE', 'Raporu yazan model şu anda kullanılamıyor.');
  }
  const refinement = acquireStudioRefinement(entry.id);
  if (!refinement) throw new StudioError('STUDIO_REFINEMENT_BUSY', 'Bu taslak için süren bir düzeltme isteği var.');
  const refinementSignal = signal ? AbortSignal.any([signal, refinement.signal]) : refinement.signal;
  try {
    if (entry.duzeltmeSayisi >= STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft) {
      throw new StudioError('STUDIO_REFINEMENT_LIMIT', 'Bu taslak için düzeltme isteği sınırına ulaşıldı.');
    }
    const assets = await requireStudioAssets(deps);
    lookup(draftId, sicil, deps);
    requireVersion(entry, body);
    refinementSignal.throwIfAborted();
    const planSection = entry.plan.bolumler.find((candidate) => candidate.kimlik === section.kimlik);
    const originalSection = entry.draft.bolumler.find((candidate) => candidate.kimlik === section.kimlik);
    let messages;
    const maxBlocks = reportTransformCapacity(section.bloklar, range);
    try {
      messages = buildRefinementMessages({
        style: assets.style, plan: entry.plan, planSection, originalSection, evidencePackage: entry.evidencePackage,
        scope: body.kapsam, actionId: body.eylem, request, sectionText, selectionText: selection, selectionStart,
        ...(transform ? { transform: {
          sectionBlocks: section.bloklar.map((block) => ({ tur: block.tur, metin: richTextBlockText(block) })), range, layout: section.bilesenler,
          sourcePackage: entry.kaynak?.paket ?? null, sourceIds: sectionSourceIds(entry, planSection), maxBlocks, freeChars: reportTransformFreeChars(entry.belge)
        } } : {})
      });
    } catch (error) {
      if (error instanceof ReportRefinementError) {
        if (error.code === 'REFINEMENT_TARGET_INVALID') {
          throw new StudioError('STUDIO_INVALID_REQUEST', error.reason, { reason: 'duzeltme_boyutu' });
        }
        if (error.code === 'REFINEMENT_TOO_LARGE') {
          throw new StudioError('STUDIO_INVALID_REQUEST', transform
            ? (body.eylem === 'yeniden_sentezle' ? 'Bölüm yeniden sentezleme sınırını aşıyor. Önce bölümü kısaltın.' : 'Seçilen metin dönüşüm boyutu sınırını aşıyor. Daha az blok seçin.')
            : 'Bölüm metni düzeltme boyutu sınırını aşıyor. Tek paragraftan bir pasaj seçin.', { reason: 'duzeltme_boyutu' });
        }
        throw invalidRequest(error.reason === 'secim' ? 'secim' : 'duzeltme');
      }
      throw error;
    }
    const words = Math.max(60, richTextWordCount(section));
    const maxOutputTokens = Math.min(REFINEMENT_MAX_OUTPUT_TOKENS, Math.ceil(words * 1.5) * 6 + 1500 + REFINEMENT_REASONING_HEADROOM_TOKENS);
    let invalidation = null;
    let result;
    let postStatus;
    try {
      result = await deps.gateway().completeChat({
        profile: WRITER_PROFILES[entry.yazim.model],
        messages,
        maxOutputTokens,
        sampling: REPORT_WRITER_SAMPLING,
        signal: refinementSignal,
        requireText: true,
        callerInput: false,
        allowRetry: false,
        // Yerel düzeltme bütün rapordan kısadır; tarayıcının beklediği süreyle aynı üst sınırı kullanır.
        maxTimeoutMs: ASSISTANT_TIMING.providerMaxMs,
        beforeDispatch: async (dispatchSignal) => {
          const status = await revalidateEntry(entry, deps, dispatchSignal ?? refinementSignal);
          if (status !== 'ok') {
            invalidation = status;
            throw new AiError(AI_ERROR_CODES.AI_CANCELLED);
          }
          if (!(await modelChoices(config, deps)).some(({ kimlik }) => kimlik === entry.yazim.model)) {
            throw new StudioError('STUDIO_MODEL_UNAVAILABLE', 'Raporu yazan model şu anda kullanılamıyor.');
          }
        },
        onProviderAttempt: () => {
          // Son süre denetiminden sonra, sağlayıcı denemesi başlarken bir hak düşülür.
          lookup(draftId, sicil, deps);
          requireVersion(entry, body);
          entry.duzeltmeSayisi += 1;
        }
      });
      lookup(draftId, sicil, deps);
      postStatus = await revalidateEntry(entry, deps, refinementSignal);
    } catch (error) {
      lookup(draftId, sicil, deps);
      if (invalidation) throw invalidated(entry, invalidation);
      if (error instanceof AiError && error.details?.reason === 'PROVIDER_REJECTED_FIXED_REQUEST') {
        throw new StudioError('STUDIO_MODEL_REJECTED', 'Seçilen model bu düzeltme isteğini kabul etmedi; içerik modele sığmamış olabilir. Daha kısa bir bölüm seçin ya da metni elle düzenleyin.');
      }
      throw error;
    }
    requireValid(entry, postStatus, deps, refinementSignal);
    requireVersion(entry, body);
    const identity = assessReportWriterModelIdentity(result);
    throwIfAbnormalFinishReason(result.finishReason);
    let proposal;
    try {
      proposal = parseRefinementResponse(result.text, { scope: body.kapsam, selectionText: selection ?? '', actionId: body.eylem, maxBlocks,
        targetBlocks: range ? section.bloklar.slice(range.ilk, range.son + 1) : section.bloklar });
      validateStudioRefinement(entry, section, proposal, selection ? {
        blockIndex: selectionBlockIndex, from: selectionOffset, to: selectionOffset + selection.length
      } : null, reportMovableSections(entry.plan), range);
    } catch (error) {
      if (error instanceof StudioEditError) {
        throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
          message: error.code === 'RICH_TEXT_LAYOUT'
            ? 'Öneri alt başlıkların yerleşimini koruyamıyor. Seçimi veya başlıkların yerleşimini düzenleyin.'
            : 'Öneri raporun düzenleme sınırlarına uymuyor. Daha kısa bir öneri isteyin.',
          details: { reason: 'REPORT_REFINEMENT_INVALID', refinementReason: 'belge_siniri' }
        });
      }
      if (error instanceof ReportRefinementError) {
        throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
          details: { reason: 'REPORT_REFINEMENT_INVALID', refinementReason: error.reason }
        });
      }
      throw error;
    }
    return {
      kayitlarDegisti: entry.kayitlarDegisti,
      sozlesme: REPORT_REFINEMENT_CONTRACT,
      istemSurumu: transform ? REPORT_TRANSFORM_PROMPT_VERSION : REPORT_REFINEMENT_PROMPT_VERSION,
      bolum: section.kimlik,
      kapsam: body.kapsam,
      eylem: body.eylem,
      taslakSurumu: body.surum,
      bolumAnahtari: richTextNarrativeKey(section),
      ...(selection ? { secim: selection } : {}),
      ...(range ? { bloklar: { ...range } } : {}),
      oneri: proposal,
      model: {
        bildirilenModel: identity.reported,
        kullanim: result.usage ?? null,
        kalanDuzeltme: Math.max(0, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - entry.duzeltmeSayisi)
      }
    };
  } finally {
    releaseStudioRefinement(entry.id, refinement);
  }
}

/**
 * Açık son onay: yalnızca güncel sürüm, bütün bölümleri incelenmiş ve güncel yetki/kanıtla yeniden doğrulanmış
 * taslak onaylanır. Onay o sürüme ve kanıt özetine bağlanır; sonraki her içerik değişikliği onayı düşürür.
 */
export async function approveStudioDraft({ draftId, body, signal = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireStudio(deps);
  const candidate = lookup(draftId, sicil, deps);
  if (!isPlainObject(body) || Object.keys(body).some((key) => !['surum', 'incelemeSurumu', 'beyan'].includes(key)) || body.beyan !== true) throw invalidRequest('beyan');
  requireVersion(candidate, body);
  requireReviewVersion(candidate, body);
  // Stil varlıkları son doğrulamadan önce yüklenir: doğrulama ile onay arasında başka iş çalışmaz.
  const [assets, logos] = await Promise.all([requireStudioAssets(deps), candidate.plan.yapi || candidate.plan.bilesenler ? deps.loadLogos() : null]);
  const current = lookup(draftId, sicil, deps);
  requireVersion(current, body);
  requireReviewVersion(current, body);
  const entry = requireValid(current, await revalidateEntry(current, deps, signal), deps, signal);
  requireVersion(entry, body);
  requireReviewVersion(entry, body);
  try {
    requireStudioNarrative(entry.belge, entry.plan);
  } catch (error) {
    if (!(error instanceof StudioEditError)) throw error;
    throw new StudioError('STUDIO_EDIT_INVALID', 'Zorunlu bölümde anlatı metni bulunmalıdır.', { kod: error.code, yol: error.path });
  }
  const openIssues = openClaimIssues(entry);
  if (openIssues.length) {
    throw new StudioError('STUDIO_CLAIMS_UNRESOLVED', 'Onaydan önce her işaretli ifade için açık inceleme kararı verilmelidir.', { sorunlar: openIssues.map((issue) => issue.kimlik) });
  }
  const pending = entry.belge.bolumler.filter((section) => section.bloklar.length && !sectionReviewed(entry, section)).map((section) => section.kimlik);
  if (pending.length) throw new StudioError('STUDIO_REVIEW_INCOMPLETE', 'Onaydan önce bütün bölümler incelenmelidir.', { bolumler: pending });
  // Onay, sürüm ve kanıt özetine ek olarak yöneticinin gördüğü kompozisyonun özetine bağlanır.
  const presentation = entryPresentation(entry, assets.style);
  const composition = studioComposition(entry, assets.style, presentation);
  const alreadyApproved = approvalValid(entry, composition);
  const approvalTime = alreadyApproved ? entry.onay.an : formatIstanbulTimestamp(deps.now());
  // Yapılı ve bileşenli raporda Word belgesi onaydan önce kurulur: onaylanan içerik belgeye eksiksiz yazılamıyorsa onay verilmez.
  if (entry.plan.yapi || entry.plan.bilesenler) renderStudioWordDocument(entry, assets, approvalTime, logos, composition);
  const committedAt = deps.now().getTime();
  signal?.throwIfAborted();
  lookup(draftId, sicil, deps, committedAt);
  if (entry.kaynak && !sourceBindingLive(entry.kaynak, sicil, deps, committedAt)) throw invalidated(entry, 'kaynak');
  if (!alreadyApproved) {
    entry.onay = { surum: entry.surum, kanitOzeti: entry.kanitOzeti, kompozisyonOzeti: compositionDigest(composition), an: approvalTime };
  }
  return statusView(entry, committedAt);
}

function safeFileName(entry) {
  const period = `${entry.istek.donem.baslangic}_${entry.istek.donem.bitis}`;
  return `Yonetici_Raporu_${period}.docx`;
}

function studioWordInput(entry, assets, approvalTime, logos, composition = null) {
  const plan = studioPlan(entry);
  const { draft, editedSections } = applyStudioDocument({
    originalDraft: entry.draft, originalDocument: entry.ozgunBelge, savedDocument: entry.belge, document: entry.belge, plan, evidencePackage: entry.evidencePackage,
    sourcePackage: entry.kaynak?.paket ?? null
  });
  return {
    template: assets.template,
    style: assets.style,
    logolar: logos,
    evidencePackage: entry.evidencePackage,
    sourcePackage: entry.kaynak?.paket ?? null,
    projectLabels: entry.projectLabels,
    personScopeOrdinal: entry.personScopeOrdinal,
    plan,
    draft,
    ...(composition?.sema === REPORT_COMPOSITION_SCHEMA_V3 ? { kompozisyon: composition } : {}),
    kunye: {
      ...(entry.kunye.baslik ? { baslik: entry.kunye.baslik } : {}),
      ...(entry.kunye.alt_baslik ? { altBaslik: entry.kunye.alt_baslik } : {}),
      hazirlayan: entry.hazirlayan,
      ...(entry.birim ? { birim: entry.birim } : {}),
      kapakNotu: APPROVED_COVER_NOTE,
      ...(entry.meta.bildirilenModel ? { yazarModeli: entry.meta.bildirilenModel } : {}),
      hazirlanmaAni: approvalTime
    },
    secenekler: {
      ...docxOptions(entry),
      onay: 'onaylandi',
      onayAni: approvalTime,
      taslakSurumu: entry.surum,
      duzenlenenBolumler: editedSections
    }
  };
}

function renderStudioWordDocument(entry, assets, approvalTime, logos, composition = null) {
  try {
    return renderExecutiveReportDocx(studioWordInput(entry, assets, approvalTime, logos, composition));
  } catch (error) {
    if (error.code === REPORT_DOCX_ERROR_CODES.COMPONENT) {
      throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Onaylanan rapor bileşenlerinden biri Word belgesine yazılamadı. Taslak korunuyor; sistem yöneticinize başvurun.');
    }
    if (error.code === REPORT_DOCX_ERROR_CODES.TOO_LARGE) {
      throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Word belgesi güvenli çıktı sınırlarını aşıyor. Rapor kapsamını veya sunum seçeneklerini gözden geçirin.');
    }
    if (error.code !== REPORT_DOCX_ERROR_CODES.TEMPLATE) throw error;
    throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal Word şablonu bu raporla geçerli bir belge oluşturmuyor. Şablonu ve sunum seçeneklerini denetleyin.');
  }
}

/** Belge logosuz indirilince nedenini yalnızca durum kodlarıyla günlüğe yazar; dosya yolu taşınmaz. */
function logMissingLogo(durum) {
  logEvent({
    severity: EVENT_SEVERITIES.WARNING,
    component: COMPONENTS.AI,
    operation: 'ai.report.studio.logo',
    code: 'REPORT_LOGO_MISSING',
    message: 'Yönetici raporu kapağında kurum logosu yok.',
    context: { darkCoverLogo: durum?.koyuZemin ?? null, lightCoverLogo: durum?.acikZemin ?? null }
  });
}

/**
 * Onaylanmış taslağın kurumsal Word belgesi. Her indirmede onayın güncel sürüme ve kanıt özetine bağlı olduğu,
 * yetkinin ve kanıtın güncel olduğu yeniden doğrulanır; belge 4I-C üreticisiyle dondurulmuş kanıt kesitinden üretilir.
 */
export async function exportStudioDraft({ draftId, body, signal = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireStudio(deps);
  const candidate = lookup(draftId, sicil, deps);
  if (!isPlainObject(body) || Object.keys(body).some((key) => !['surum', 'incelemeSurumu'].includes(key))) throw invalidRequest('govde');
  requireVersion(candidate, body);
  const review = { incelemeSurumu: body.incelemeSurumu ?? candidate.incelemeSurumu };
  if (body.incelemeSurumu !== undefined) requireReviewVersion(candidate, body);
  if (!approvalValid(candidate)) throw new StudioError('STUDIO_NOT_APPROVED', 'Belge yalnızca güncel sürüm onaylandıktan sonra indirilebilir.');
  const [assets, logos] = await Promise.all([requireStudioAssets(deps), deps.loadLogos()]);
  const current = lookup(draftId, sicil, deps);
  const entry = requireValid(current, await revalidateEntry(current, deps, signal), deps, signal);
  requireVersion(entry, body);
  requireReviewVersion(entry, review);
  const composition = studioComposition(entry, assets.style, entryPresentation(entry, assets.style));
  if (!approvalValid(entry, composition)) {
    throw new StudioError('STUDIO_NOT_APPROVED', 'Belge yalnızca güncel sürüm onaylandıktan sonra indirilebilir.');
  }
  const { buffer, ozet } = renderStudioWordDocument(entry, assets, entry.onay.an, logos, composition);
  if (ozet.logo.kapak === 'yok') logMissingLogo(logos?.durum);
  return { buffer, dosyaAdi: safeFileName(entry), ozet, kayitlarDegisti: entry.kayitlarDegisti };
}

/** Taslağı içeriğiyle siler (vazgeçme ya da not rızasının geri çekilmesi). */
export async function discardStudioDraft({ draftId, body = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  if (body !== null && (!isPlainObject(body) || Object.keys(body).some((key) => key !== 'neden')
    || (Object.hasOwn(body, 'neden') && body.neden !== 'riza_geri_cekildi'))) {
    throw invalidRequest('neden');
  }
  const reason = body?.neden === 'riza_geri_cekildi' ? 'riza_geri_cekildi' : 'silindi';
  return { silindi: removeStudioDraft(draftId, sicil, reason, deps.now().getTime()) };
}
