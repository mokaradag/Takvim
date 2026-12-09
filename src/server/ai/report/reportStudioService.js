import 'server-only';
import { createHash } from 'node:crypto';
import { AI_ERROR_CODES } from '../../../domain/ai/aiErrorCatalog.js';
import { AI_REPORT_PROFILES, resolveModelProfile } from '../../../domain/ai/aiModelRegistry.js';
import { buildReportComposition } from '../../../domain/ai/report/reportComposition.js';
import { reportClaimIssueText } from '../../../domain/ai/report/reportDraft.js';
import { canonicalJson } from '../../../domain/ai/report/reportProvenance.js';
import {
  buildRefinementMessages,
  normalizeRefinementRequest,
  parseRefinementResponse,
  REPORT_REFINEMENT_ACTIONS,
  REPORT_REFINEMENT_CONTRACT,
  REPORT_REFINEMENT_PROMPT_VERSION,
  REPORT_REFINEMENT_SCOPES,
  REPORT_REFINEMENT_SELECTION_MAX_CHARS,
  ReportRefinementError
} from '../../../domain/ai/report/reportRefinement.js';
import {
  formatIstanbulTimestamp,
  normalizeReportScopeIdentifier,
  REPORT_EVIDENCE_LIMITS,
  REPORT_EVIDENCE_TIMEOUT_MS,
  REPORT_EXACT_DIRECTORATE_PREFIX,
  REPORT_NAMED_TEAM_PREFIX,
  REPORT_REQUEST_ERROR_CODES,
  ReportRequestError
} from '../../../domain/ai/report/reportRequest.js';
import { normalizeReportClaimQuote, reportClaimEndsInside, reportClaimStartsInside, reportClaimWordEdges, richTextBlockText, richTextSectionKey, richTextSectionText, richTextWordCount, sanitizeRichTextInput } from '../../../domain/ai/report/reportRichText.js';
import { REPORT_SOURCE_REF_PATTERN, reportSourceLocationLabel, reportSourceRefs, reportSourceWarningText } from '../../../domain/ai/report/reportSources.js';
import { reportHeadingKey } from '../../../domain/ai/report/reportStructure.js';
import {
  STUDIO_DETAIL_EVIDENCE_LIMITS,
  STUDIO_DRAFT_VIEW_SCHEMA,
  STUDIO_LABELS,
  studioPersonScopeName,
  StudioConfigError,
  studioPeriodShortcuts,
  validateStudioConfig
} from '../../../domain/ai/report/reportStudioConfig.js';
import { formatTurkishDay, formatTurkishRange, projectEvidencePackageForWriter } from '../../../domain/ai/report/reportWriterPrompt.js';
import { businessDate } from '../../../domain/calendar/businessDate.js';
import { ORGANIZATION_PATH_SEPARATOR, UNASSIGNED_DIRECTORATE, UNASSIGNED_DIRECTORATE_LABEL } from '../../../domain/organization/organizationHierarchy.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import { loadReportLogoAssets } from '../../branding/reportLogoAssets.js';
import { ServerPersistenceError } from '../../errors.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { parseAiBooleanFlag, readAiConfig } from '../aiConfig.js';
import { AiError } from '../aiErrors.js';
import { getAiGateway } from '../aiRuntime.js';
import { loadAiModelRegistry } from '../modelRegistryLoader.js';
import { createToolTurnContext } from '../tools/toolContext.js';
import { TOOL_ERROR_CODES, ToolError, ToolSqlBudgetError } from '../tools/toolErrors.js';
import { readReportNamedTeamOptions, readReportOrganizationOptions, readReportProjectOptions, readReportScopeRoster } from '../tools/rota/rotaToolStore.js';
import { APPROVED_COVER_NOTE, buildExecutiveReportPresentation, normalizeReportPreparer, renderExecutiveReportDocx, REPORT_DOCX_ERROR_CODES, reportIncludesAppendix, validateExecutiveReportDocxBody, validateStructuredReportLayout } from './reportDocx.js';
import { buildExecutiveReportEvidence, REPORT_SCOPE_ROSTER_MAX_ROWS, studioPersonScopeOrdinals } from './reportEvidence.js';
import { ReportSourceError } from './reportSourceErrors.js';
import { REPORT_SOURCES_FLAG, reportSourceBindingValid, reportSourceLimitsView, reportSourcesAvailability, resolveGenerationSources } from './reportSourceService.js';
import { loadStudioAssets, loadStudioStyle, StudioAssetError } from './reportStudioAssets.js';
import { reportWriterHeadings } from '../../../domain/ai/report/reportSectionPlan.js';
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
import { assessReportWriterModelIdentity, notifyReportProgress, REPORT_WRITER_QUALITY, REPORT_WRITER_SAMPLING, throwIfAbnormalFinishReason, writeExecutiveReportDraft } from './reportWriter.js';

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

const PROFILE_BY_CHOICE = Object.freeze({ otomatik: AI_REPORT_PROFILES.WRITER, yuksek_kalite: AI_REPORT_PROFILES.WRITER_QUALITY });
const QUALITY_BY_CHOICE = Object.freeze({ otomatik: REPORT_WRITER_QUALITY.AUTOMATIC, yuksek_kalite: REPORT_WRITER_QUALITY.HIGH });

const STUDIO_ERROR_STATUS = Object.freeze({
  STUDIO_DISABLED: 503,
  STUDIO_MODEL_UNAVAILABLE: 409,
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

/**
 * Yalnızca rapor profiline eşlenmiş (dolayısıyla nitelendirme sürecinden geçmiş) model seçenekleri. Eşlenmemiş
 * profil hiçbir zaman başka bir modele sessizce çevrilmez; teknik model ayarı gösterilmez.
 */
async function modelChoices(config, deps) {
  let registry;
  try {
    registry = await deps.loadRegistry(config);
  } catch {
    return [];
  }
  return Object.entries(PROFILE_BY_CHOICE).flatMap(([choice, profile]) => {
    const resolved = resolveModelProfile(registry, profile);
    return resolved.ok ? [{ kimlik: choice, etiket: STUDIO_LABELS.model[choice], profil: profile }] : [];
  });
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
  let headings = null;
  try {
    headings = reportWriterHeadings(await deps.loadStyle());
  } catch (error) {
    if (!(error instanceof StudioAssetError)) throw error;
  }
  const bounded = boundedSignal(signal);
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
    ...(self?.name ? [{ deger: String(sicil), etiket: self.name, ust: 'Kendim' }] : [{ deger: String(sicil), etiket: 'Kendim', ust: null }]),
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
    ...base,
    modeller: models,
    yapiBasliklari: headings,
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
    },
    kisayollar: studioPeriodShortcuts(today)
  };
}

// ------------------------------------------------------------------ kanıt ve yeniden doğrulama

function evidenceRequest(entry, deps, signal) {
  return deps.buildEvidence({
    request: entry.istekGirdisi,
    sicil: entry.sicil,
    now: entry.veriAniDate,
    signal,
    limits: entry.limits,
    ...deps.toolContext,
    studioTeamSelectors: true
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

/**
 * Taslağı güncel yetki, rıza ve kanıtla yeniden doğrular. `ok`, `yetki` ya da `kanit` döner; geçici altyapı
 * hataları yukarı fırlatılır (taslak bozulmaz, içerik dönmez).
 */
async function revalidateEntry(entry, deps, signal) {
  // 4I-E1: ek kaynak bağı Rota sorgusundan önce ve sorgusuz denetlenir.
  if (entry.kaynak && !sourceBindingLive(entry.kaynak, entry.sicil, deps)) return 'kaynak';
  try {
    const { evidencePackage, serverContext } = await evidenceRequest(entry, deps, signal);
    signal?.throwIfAborted();
    if (entry.kaynak && !sourceBindingLive(entry.kaynak, entry.sicil, deps)) return 'kaynak';
    if (serverContext?.sicil !== entry.sicil || serverContext?.consent !== entry.istek.notlar
      || (entry.yetkiDonemi != null && serverContext.authorizationEpoch !== entry.yetkiDonemi)) return 'yetki';
    return evidenceDigest(evidencePackage, serverContext) === entry.kanitOzeti ? 'ok' : 'kanit';
  } catch (error) {
    if (isCancellation(error, signal)) throw error;
    if (error instanceof ServerPersistenceError && !(error instanceof AiError) && AUTH_CHANGE_CODES.has(error.code)) return 'yetki';
    if (error instanceof ToolError && SCOPE_LOSS_TOOL_CODES.has(error.code)) return 'yetki';
    if (error instanceof ToolError && error.code === TOOL_ERROR_CODES.RESULT_TOO_LARGE) return 'kanit';
    if (error instanceof ReportRequestError) return 'kanit';
    throw normalizeStudioFailure(error);
  }
}

const INVALIDATION_TOMBSTONES = Object.freeze({ yetki: 'gecersiz_yetki', kanit: 'gecersiz_kanit', kaynak: 'gecersiz_kaynak' });
const SOURCE_INVALIDATION_MESSAGE = 'Rapora eklenen ek kaynakların süresi dolduğu ya da kaynaklar kaldırıldığı için taslak geçersiz kılındı. Raporu yeniden oluşturun.';

function invalidated(entry, reason) {
  removeStudioDraft(entry.id, entry.sicil, INVALIDATION_TOMBSTONES[reason] ?? 'gecersiz_kanit');
  return draftInvalidationError(reason);
}

function draftInvalidationError(reason) {
  if (reason === 'kaynak') return new StudioError('STUDIO_DRAFT_INVALIDATED', SOURCE_INVALIDATION_MESSAGE, { neden: reason });
  return new StudioError('STUDIO_DRAFT_INVALIDATED', reason === 'yetki'
    ? 'Yetki kapsamınız değiştiği için bu taslak artık gösterilemiyor. Raporu yeniden oluşturun.'
    : 'Rapor oluşturulduktan sonra kapsamdaki kayıtlar değişti. Tutarlılık için raporu yeniden oluşturup yeniden inceleyin.', { neden: reason });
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
    case 'gecersiz_kanit':
      throw new StudioError('STUDIO_DRAFT_INVALIDATED', 'Bu taslak geçersiz kılındı. Raporu yeniden oluşturun.', { neden: found.missing === 'gecersiz_yetki' ? 'yetki' : 'kanit' });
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
  yaklasan_7_gun: '7 gün içinde terminli görev', 'history.undatedDone': 'Bitiş tarihi kayıtlı olmayan tamamlanmış görev'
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
      ? ' (%' + value.yuzde_degisim + ')'
      : value.yuzde_nedeni === 'sifir_payda' ? ' · önceki değer sıfır, yüzde hesaplanmadı'
        : value.yuzde_nedeni === 'kismi_gorunurluk' ? ' · kapsam kısmi, yüzde hesaplanmadı' : '';
    return [current?.etiket, (current?.zaman ?? 'Bu dönem') + ': ' + (value.mevcut ?? '—'),
      (previous?.zaman ?? 'Önceki dönem') + ': ' + (value.onceki ?? '—')].filter(Boolean).join(' · ') + percentage;
  }
  if (item.tur === 'gecikme_payi') return `${value.geciken ?? '—'} / ${value.acik ?? '—'} açık görev (%${value.oran_yuzde ?? '—'})`;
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
      kimlik: source.kimlik, ad: source.ad, dosyaTuru: source.dosya_turu, karakter: source.karakter, ozet: { ...source.ozet },
      uyarilar: source.uyarilar.map((warning) => ({ ...warning, metin: reportSourceWarningText(warning) }))
    })),
    parcaSayisi: paket.parcalar.length
  };
}

/** Yönetici incelemesi için kanıt görünümü: model ne gördüyse yalnızca o (yetkili ve rızaya bağlı) içerik. */
function evidenceView(pkg, sourcePackage = null) {
  const taskTitles = new Map(pkg.kanitlar.filter((item) => item.tur === 'gorev' && typeof item.gorev === 'string')
    .map((item) => [String(item.gorev).toLowerCase(), item.kesit_sonrasi_degisti ? 'Veri anından sonra değişen görev' : item.baslik]));
  const projectedById = new Map(projectEvidencePackageForWriter(pkg).kanitlar.map((item) => [item.id, item]));
  const items = pkg.kanitlar.map((item) => {
    if (item.tur === 'olcu') {
      return {
        kimlik: item.id, tur: 'olcu', etiket: MEASURE_LABELS[item.olcu] ?? item.olcu,
        deger: Number.isSafeInteger(item.deger) ? item.deger : null,
        kapsam: [item.sorumlu, item.ekip, item.direktorluk, item.mudurluk, item.birim, ...(item.kapsam ?? [])].filter(Boolean).join(' · '),
        zaman: item.donem ? formatTurkishRange(item.donem.baslangic, item.donem.bitis) : 'Veri anı itibarıyla',
        kismi: item.tamlik === 'partial' || item.kayit_kapsami === 'partial'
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

const claimMatchingText = normalizeReportClaimQuote;

function claimSectionText(section) {
  const continuations = new Map();
  let previous = '';
  const blocks = section?.bloklar.map((block, index) => {
    const raw = richTextBlockText(block);
    const text = claimMatchingText(raw);
    if (/\p{Nd}$/u.test(previous) && /^\s*\p{L}/u.test(raw)) {
      continuations.set(index, claimMatchingText(raw, { afterNumber: true }));
    }
    if (text) previous = text;
    return text;
  }) ?? [];
  return { blocks, continuations };
}

const wordCharacter = /[\p{L}\p{M}\p{N}_]/u;

function claimBoundaries(text, quote) {
  const edges = new Set();
  if (!quote) return { edges };
  for (let offset = text.indexOf(quote); offset !== -1; offset = text.indexOf(quote, offset + 1)) {
    const before = text.slice(Math.max(0, offset - 4), offset);
    const after = text.slice(offset + quote.length, offset + quote.length + 4);
    if (!reportClaimStartsInside(before, quote) && !reportClaimEndsInside(quote, after)) {
      edges.add(reportClaimWordEdges(before, quote, after));
    }
  }
  return { edges: edges.has(3) ? new Set([3]) : edges };
}

function numericClaimPrefix(text, offset) {
  const characters = Array.from(text.slice(0, offset));
  let start = characters.length;
  while (start > 0) {
    const character = characters[start - 1];
    if (/\p{Nd}/u.test(character) || ('.,/'.includes(character) && /\p{Nd}/u.test(characters[start - 2] ?? ''))) {
      start -= 1;
      continue;
    }
    if ('-%‰'.includes(character)) start -= 1;
    break;
  }
  return characters.slice(start).join('');
}

function locateClaimQuote(text, quote) {
  let boundaries = claimBoundaries(text, quote);
  if (!boundaries.edges.size && /^\p{Nd}/u.test(quote)) {
    const offset = text.indexOf(quote);
    const prefix = offset > 0 && numericClaimPrefix(text, offset);
    if (prefix) {
      quote = prefix + quote;
      boundaries = claimBoundaries(text, quote);
    }
  }
  return { quote, boundaries };
}

// Her paragraf sınırı bir boşluğun yerini alabilir veya bir sözcüğün ortasına gelebilir.
function claimBlockMatches(blocks, needle, { complete = false, edges = null, countOccurrences = false, continuations } = {}) {
  if (!needle) return [];
  const matches = [];
  const allowedEdges = [...(edges ?? [])];
  const requireStart = allowedEdges.length && allowedEdges.every((edge) => edge & 1);
  const matchesEdges = (before, after) => {
    if (reportClaimStartsInside(before, needle) || reportClaimEndsInside(needle, after)) return false;
    if (!allowedEdges.length) return true;
    const actual = reportClaimWordEdges(before, needle, after);
    return allowedEdges.some((edge) => (edge & actual) === edge);
  };
  blocks.forEach((block, start) => {
    const keys = new Map();
    const add = (end) => {
      if (keys.has(end) && !countOccurrences) return;
      if (!keys.has(end)) keys.set(end, JSON.stringify(blocks.slice(start, end + 1)));
      matches.push({ start, end, key: keys.get(end) });
    };
    let offset = complete && block !== needle ? -1 : block.indexOf(needle);
    while (offset !== -1) {
      const before = block.slice(Math.max(0, offset - 4), offset);
      if (matchesEdges(before, block.slice(offset + needle.length, offset + needle.length + 4))) {
        add(start);
        if (!countOccurrences) break;
      }
      if (complete) break;
      let next = offset + 1;
      if (requireStart) {
        while (next < block.length && wordCharacter.test(block[next - 1])) next += 1;
      }
      offset = block.indexOf(needle, next);
    }
    if (start === blocks.length - 1) return;
    const first = complete ? 0 : Math.max(0, block.length - needle.length);
    for (let split = first; split < block.length; split += 1) {
      if (complete && split !== 0) break;
      const before = block.slice(Math.max(0, split - 4), split);
      if (requireStart && !(reportClaimWordEdges(before, needle, '') & 1)) continue;
      const tail = block.slice(split);
      const prefix = /\p{Nd}\.$/u.test(tail) && /^\p{Nd}{3}(?!\p{Nd})/u.test(blocks[start + 1]) ? tail.slice(0, -1) : tail;
      if (prefix.length >= needle.length || !needle.startsWith(prefix) || reportClaimStartsInside(before, needle)) continue;
      let matched = prefix.length;
      for (let end = start + 1; end < blocks.length; end += 1) {
        const joinsQuantity = needle[matched] !== ' ' && /\p{Nd}$/u.test(needle.slice(0, matched));
        const block = (joinsQuantity && continuations?.get(end)) || blocks[end];
        const current = needle[matched - 1] === ',' && /\p{Nd},$/u.test(blocks[end - 1])
          ? block.replace(/^\p{Nd}+/u, (digits) => digits.replace(/0+$/u, ''))
          : block;
        if (!current) continue;
        if (needle[matched] === ' ') matched += 1;
        const length = Math.min(current.length, needle.length - matched);
        if (!length || current.slice(0, length) !== needle.slice(matched, matched + length)) break;
        matched += length;
        if (matched !== needle.length) continue;
        if ((!complete || length === current.length) && matchesEdges(before, current.slice(length, length + 4))) add(end);
        break;
      }
    }
  });
  return matches;
}

function newClaimMatches(original, current) {
  const remaining = new Map();
  for (const { key } of original) remaining.set(key, (remaining.get(key) ?? 0) + 1);
  return current.filter(({ key }) => {
    const count = remaining.get(key) ?? 0;
    if (!count) return true;
    remaining.set(key, count - 1);
    return false;
  });
}

function matchingContextLength(left, right, { requireSuffixWord = false } = {}) {
  const maximum = Math.min(left.length, right.length);
  let prefix = 0;
  while (prefix < maximum && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (prefix + suffix < maximum && left.at(-suffix - 1) === right.at(-suffix - 1)) suffix += 1;
  if (requireSuffixWord && !/\s\p{L}/u.test(suffix ? left.slice(-suffix) : '')) return 0;
  return prefix + suffix;
}

function movedClaimMatches(original, current, needle, options, origin = null, { originalContinuations, currentContinuations } = {}) {
  if (original.length === current.length && original.every((text, index) => text === current[index])) return [];
  const before = claimBlockMatches(original, needle, { ...options, countOccurrences: true, continuations: originalContinuations });
  const after = claimBlockMatches(current, needle, { ...options, countOccurrences: true, continuations: currentContinuations });
  if (!before.length || !after.length) return after;
  const excluded = (matches, index) => matches.some(({ start, end }) => start <= index && index <= end);
  const anchors = new Set(original.filter((value, index) => value && !excluded(before, index)
    && original.indexOf(value) === original.lastIndexOf(value) && current.includes(value)
    && current.indexOf(value) === current.lastIndexOf(value) && !excluded(after, current.indexOf(value))));
  const context = (blocks, { start, end }) => JSON.stringify([
    blocks.slice(0, start).findLast((block) => anchors.has(block)),
    blocks.slice(end + 1).find((block) => anchors.has(block))
  ]);
  const beforeContexts = before.map((match) => ({ ...match, key: context(original, match), content: match.key }));
  const afterContexts = after.map((match) => ({ ...match, key: context(current, match), content: match.key }));
  const groupedByContext = Map.groupBy(beforeContexts, ({ key }) => key);
  const beforeContent = new Map([...groupedByContext].map(([key, matches]) => [key, new Set(matches.map(({ content }) => content))]));
  const afterContent = new Map();
  for (const { key, content } of afterContexts) {
    if (!afterContent.has(key)) afterContent.set(key, new Map());
    const counts = afterContent.get(key);
    counts.set(content, (counts.get(content) ?? 0) + 1);
  }
  const contentKey = (match) => ({ ...match, key: JSON.stringify([match.key, match.content]), context: match.key });
  const beforeByContent = beforeContexts.map(contentKey);
  const afterByContent = afterContexts.map(contentKey);
  const pendingBefore = newClaimMatches(afterByContent, beforeByContent)
    .map((match) => ({ ...match, key: match.context }));
  const pendingAfter = newClaimMatches(beforeByContent, afterByContent)
    .map((match) => ({ ...match, key: match.context }));
  const added = newClaimMatches(pendingBefore, pendingAfter);
  const locations = added.map(({ key, content, start, end }) => {
    const ambiguous = beforeContent.get(key)?.has(content) && afterContent.get(key).get(content) > 1;
    return ambiguous ? { key: content } : { start, end, key: content };
  });
  const quoteStart = origin?.indexOf(needle) ?? -1;
  if (!locations.length && quoteStart >= 0) {
    const prefix = origin.slice(0, quoteStart);
    for (const candidate of pendingAfter) {
      const { key, start, end, content } = candidate;
      const text = current.slice(start, end + 1).join(' ');
      if (!text.startsWith(prefix)) continue;
      if (origin === needle) {
        // Aynı paragraf içi alıntı, çevresindeki sözcükler değiştiğinde yeni bir taşıma sayılmaz.
        if (text.startsWith(needle)) locations.push({ key: content });
        continue;
      }
      const affinity = matchingContextLength(origin, text, { requireSuffixWord: !prefix });
      const siblings = groupedByContext.get(key) ?? [];
      if (affinity > 0 && siblings.length && siblings.every((match) =>
        matchingContextLength(original.slice(match.start, match.end + 1).join(' '), text) < affinity)) {
        locations.push({ start, end, key: content });
      }
    }
  }
  return [...new Map(locations.map((match) => [JSON.stringify(match), match])).values()];
}

function matchClaimParagraph({ original, current, currentTypes, paragraphTexts, originalContinuations, currentContinuations }, index, quote) {
  const text = original[index];
  if (!text) return { changed: false, matches: [] };
  if (original.length === current.length && original.every((value, i) => value === current[i])) {
    return { changed: false, matches: [{ start: index, end: index, key: JSON.stringify([text]) }] };
  }
  const onlyTargetChanged = original.length === current.length && original.every((value, i) => i === index || value === current[i]);
  const remaining = (needle, options, blockType = null) => {
    const found = claimBlockMatches(current, needle, { ...options, continuations: currentContinuations }).filter(({ start }) => !blockType || currentTypes[start] === blockType);
    const siblingMatches = claimBlockMatches(original, needle, { ...options, continuations: originalContinuations }).filter(({ start, end }) => index < start || index > end);
    const countsByParagraph = (blocks) => {
      const counts = new Map();
      for (const { start, end } of claimBlockMatches(blocks, needle, { ...options, countOccurrences: true })) {
        if (start === end) counts.set(start, (counts.get(start) ?? 0) + 1);
      }
      return counts;
    };
    const comparable = original.length === current.length && siblingMatches.length;
    const beforeCounts = comparable ? countsByParagraph(original) : null;
    const afterCounts = comparable ? countsByParagraph(current) : null;
    const added = newClaimMatches(siblingMatches, found).filter(({ start, end }) => {
      if (start <= index && index <= end) return true;
      if (onlyTargetChanged) return false;
      if (start !== end || !beforeCounts?.has(start)) return true;
      return afterCounts.get(start) > beforeCounts.get(start);
    });
    // Tekil hedef ile özgün eş paragraf ayırt edilemiyorsa, işaret açık ve konumsuz kalır.
    return found.length === added.length ? added : added.map(({ key }) => ({ key }));
  };
  if (!paragraphTexts.has(index)) {
    const matches = remaining(text, { complete: true });
    paragraphTexts.set(index, matches);
  }
  let matches = paragraphTexts.get(index);
  const located = locateClaimQuote(text, quote);
  const { boundaries } = located;
  quote = located.quote;
  const quoteLocated = boundaries.edges.size > 0;
  if (boundaries.edges.size) {
    if (!matches.length) matches = remaining(quote, boundaries);
    else if (matches.some(({ start, end }) => start !== end)) {
      const exactQuote = remaining(quote, boundaries).filter(({ start, end }) => matches.some((paragraph) =>
        paragraph.start <= start && end <= paragraph.end));
      if (exactQuote.length) matches = exactQuote;
    }
  }
  const list = plainClaimListItem(text);
  if (!matches.length && quoteLocated && list) matches = remaining(list.text, { complete: true }, list.type);
  if (!matches.length && !quoteLocated) matches = remaining(text, claimBoundaries(text, text));
  const ambiguousDuplicate = !onlyTargetChanged && original.some((value, i) => i !== index && value === text)
    && claimBlockMatches(current, quote, { ...boundaries, continuations: currentContinuations }).length > 0;
  return { changed: quoteLocated && !matches.length && !ambiguousDuplicate, matches, quote };
}

function plainClaimListItem(text) {
  const marker = /^(?:\p{Nd}+\.|•) /u.exec(text);
  return marker ? { text: text.slice(marker[0].length), type: marker[0][0] === '•' ? 'madde' : 'numara' } : null;
}

function claimIssueStates(entry, decisionKeys = null) {
  const issues = entry.sorunlar ?? [];
  if (!issues.length) return [];
  const currentById = new Map(entry.belge.bolumler.map((section) => [section.kimlik, section]));
  const sections = new Map(entry.ozgunBelge.bolumler.map((section) => {
    const current = currentById.get(section.kimlik);
    const originalText = claimSectionText(section);
    const currentText = claimSectionText(current);
    return [section.kimlik, {
      original: originalText.blocks,
      current: currentText.blocks,
      originalContinuations: originalText.continuations,
      currentContinuations: currentText.continuations,
      originalTypes: section.bloklar.map(({ tur }) => tur),
      currentTypes: current?.bloklar.map(({ tur }) => tur) ?? [],
      paragraphMatches: new Map(),
      paragraphTexts: new Map(),
      movedParagraphs: new Map(),
      originalHighlight: claimMatchingText(section.one_cikan_tespit),
      currentHighlight: claimMatchingText(current?.one_cikan_tespit)
    }];
  }));
  return issues.map((issue) => {
    const section = sections.get(issue.bolum);
    let quote = claimMatchingText(issue.alinti);
    const fromHighlight = issue.paragraf === 'one_cikan_tespit';
    let changed = false;
    let origin = null;
    let targets = [];
    if (fromHighlight) {
      origin = section.originalHighlight;
      const located = locateClaimQuote(origin, quote);
      const { boundaries } = located;
      quote = located.quote;
      const matched = boundaries.edges.size > 0 && claimBlockMatches([section.currentHighlight], quote, boundaries).length > 0;
      changed = boundaries.edges.size > 0 && !matched && origin !== section.currentHighlight;
      if (matched || section.originalHighlight === section.currentHighlight) {
        targets = [{ bolum: issue.bolum, highlight: true, key: section.currentHighlight }];
      }
    } else if (Number.isSafeInteger(issue.paragraf)) {
      const index = issue.paragraf - 1;
      origin = section.original[index];
      const key = JSON.stringify([index, quote]);
      if (!section.paragraphMatches.has(key)) section.paragraphMatches.set(key, matchClaimParagraph(section, index, quote));
      const result = section.paragraphMatches.get(key);
      changed = result.changed;
      quote = result.quote ?? quote;
      targets = result.matches.map((match) => ({ ...match, bolum: issue.bolum }));
    }
    const leftOriginalLocation = changed;
    if (leftOriginalLocation) {
      const boundaries = claimBoundaries(origin, quote);
      for (const [bolum, candidate] of sections) {
        if (boundaries.edges.size && (bolum !== issue.bolum || !fromHighlight)
          && movedClaimMatches([candidate.originalHighlight], [candidate.currentHighlight], quote, boundaries, origin).length) {
          targets.push({ bolum, highlight: true, key: candidate.currentHighlight });
        }
        if (bolum !== issue.bolum || fromHighlight) {
          if (!candidate.movedParagraphs.has(origin)) {
            candidate.movedParagraphs.set(origin, movedClaimMatches(candidate.original, candidate.current, origin, { complete: true }, null, candidate));
          }
          const exact = candidate.movedParagraphs.get(origin);
          const list = plainClaimListItem(origin);
          const listMatches = list ? movedClaimMatches(
            candidate.original.map((text, index) => candidate.originalTypes[index] === list.type ? text : ''),
            candidate.current.map((text, index) => candidate.currentTypes[index] === list.type ? text : ''),
            list.text, { complete: true }
          ) : [];
          const found = exact.length ? exact : listMatches.length ? listMatches : boundaries.edges.size
            ? movedClaimMatches(candidate.original, candidate.current, quote, boundaries, origin, candidate) : [];
          targets.push(...found.map((match) => ({ ...match, bolum })));
        }
      }
      changed = targets.length === 0;
    }
    const target = targets.length === 1 ? targets[0] : null;
    const indices = Number.isSafeInteger(target?.start)
      ? Array.from({ length: target.end - target.start + 1 }, (_, index) => target.start + index + 1) : null;
    const decisionTargets = target && indices && !indices.some((index) => {
      const blocks = sections.get(target.bolum).current;
      const text = blocks[index - 1];
      return text && blocks.indexOf(text) !== blocks.lastIndexOf(text);
    }) ? [{ bolum: target.bolum, key: target.key }] : targets;
    const decisionKey = changed ? null : createHash('sha256').update(JSON.stringify(decisionTargets)).digest('hex');
    decisionKeys?.set(issue.kimlik, decisionKey);
    const decision = entry.sorunKararlari?.get(issue.kimlik);
    const kept = decision && decision.key === decisionKey;
    return {
      kimlik: issue.kimlik,
      durum: changed ? 'duzenlendi' : kept ? 'korundu' : 'acik',
      guncelParagraflar: target?.bolum === issue.bolum ? indices : null,
      ...(target?.bolum && target.bolum !== issue.bolum ? { guncelBolum: target.bolum, guncelParagraflar: indices } : {}),
      ...(leftOriginalLocation && !changed && !target ? { guncelBolum: null } : {}),
      ...(target?.highlight || fromHighlight ? { guncelTespit: Boolean(target?.highlight) } : {}),
      ...(!changed && kept ? { korunmaAni: decision.an } : {})
    };
  });
}

function openClaimIssues(entry) {
  return claimIssueStates(entry).filter((issue) => issue.durum === 'acik');
}

/** Yöneticiye gösterilen işaret listesi: Türkçe açıklama, model alıntısı, işaretli paragrafın özgün metni ve durum. */
function claimIssueView(entry, states) {
  const originalById = new Map(entry.ozgunBelge.bolumler.map((section) => [section.kimlik, section]));
  return entry.sorunlar.map((issue, index) => {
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
function storedClaimIssues(issues) {
  return Object.freeze((issues ?? []).map((issue, index) => Object.freeze({
    kimlik: `S${index + 1}`,
    sira: issue.sira,
    kod: issue.kod,
    neden: issue.neden,
    alan: issue.alan,
    bolum: issue.bolum,
    paragraf: issue.paragraf,
    alinti: issue.alinti,
    kanitAdaylari: issue.kanitAdaylari
  })));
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
  try {
    applied = applyStudioDocument({
      originalDraft: entry.draft, originalDocument: entry.ozgunBelge, document: entry.belge, plan: entry.plan, evidencePackage: entry.evidencePackage, sourcePackage
    }).draft;
  } catch (error) {
    if (error instanceof StudioEditError && error.code === 'STUDIO_EDIT_REQUIRED_SECTION_EMPTY') return null;
    if (error instanceof StudioEditError && error.code === 'STUDIO_EDIT_SOURCE_BINDING') throw draftInvalidationError('kaynak');
    throw error;
  }
  return buildReportComposition({
    draftId: entry.id,
    style,
    plan: entry.plan,
    draft: applied,
    activeSections: applied.bolumler.map((section) => section.kimlik),
    serverBlocks: {
      kartlar: presentation.kartlar.length > 0, sekil1: Boolean(presentation.sekil1), tablo1: Boolean(presentation.tablo1), ekler: Boolean(presentation.ekler)
    },
    period: entry.istek.donem,
    dataInstant: entry.evidencePackage.veri_ani,
    digests: { kanit: entry.kanitOzeti, kaynak: entry.kaynak?.ozet ?? null, tercih: preferenceDigest(entry) },
    sourcePackage,
    knownRefs: new Set([
      ...entry.evidencePackage.kanitlar.map(({ id }) => id),
      ...entry.evidencePackage.turetilmis.map(({ id }) => id),
      ...reportSourceRefs(sourcePackage)
    ])
  });
}

function entryPresentation(entry, style, extra = {}) {
  return buildExecutiveReportPresentation({
    activeSections: entry.belge.bolumler.filter((section) => section.bloklar.length).map((section) => section.kimlik),
    style, evidencePackage: entry.evidencePackage, plan: entry.plan, projectLabels: entry.projectLabels, personScopeOrdinal: entry.personScopeOrdinal,
    secenekler: { ...docxOptions(entry), ...extra }, sourcePackage: entry.kaynak?.paket ?? null
  });
}

function requireStructuredStudioLayout(entry, assets, presentation) {
  if (!entry.plan.yapi) return;
  const ids = entry.belge.bolumler.filter(({ bloklar }) => bloklar.length).map(({ kimlik }) => kimlik);
  try {
    validateStructuredReportLayout(assets.templateLayout, ids, presentation);
  } catch (error) {
    if (error.code !== REPORT_DOCX_ERROR_CODES.TEMPLATE) throw error;
    throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', error.reason === 'ekler'
      ? 'Kurumsal Word şablonunda Ekler bölümü bulunmuyor. Ekleri kapatın ya da uygun bir şablon kullanın.'
      : 'Raporun bölüm sırası kurumsal Word şablonuyla uyuşmuyor. Bölüm sırasını ya da şablonu denetleyin.');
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
  const currentSources = composition?.bolumler.find((item) => item.kimlik === sectionId)?.kaynaklar
    .filter((ref) => REPORT_SOURCE_REF_PATTERN.test(ref)) ?? [];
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

function docxOptions(entry) {
  return {
    kapak: entry.sunum.kapak,
    gorseller: entry.sunum.gorseller,
    kapaliBolumler: [...entry.plan.kapali_bolumler, ...(entry.sunum.ekler ? [] : ['ekler'])]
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

function draftView(entry, assets, now) {
  const { style } = assets;
  const preview = entryPresentation(entry, style);
  requireStructuredStudioLayout(entry, assets, preview);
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
    yapilandirma: configEcho(entry),
    rapor: {
      raporTuru: presentation.raporTuru,
      donem: presentation.donem,
      donemAdi: entry.istek.donem.ad,
      kapsam: presentation.kapsam,
      veriAni: presentation.veriAni,
      baslik: entry.kunye.baslik ?? null,
      altBaslik: entry.kunye.alt_baslik ?? null,
      hazirlayan: entry.hazirlayan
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
    ...(entry.yerlesimOturumu ? { yerlesimOturumu: entry.yerlesimOturumu } : {}),
    ...(entry.plan.yapi ? { yapi: structureView(entry) } : {}),
    kompozisyon: composition,
    iddialar: originalClaims.filter((claim) => !edited.has(claim.bolum)),
    ozgunIddialar: originalClaims,
    ...(issues.length ? { sorunluIddialar: claimIssueView(entry, issues) } : {}),
    model: {
      profil: STUDIO_LABELS.model[entry.yazim.model],
      bildirilenModel: entry.meta.bildirilenModel,
      kimlikDogrulandi: entry.meta.modelKimligiDogrulandi,
      yazimCagrisi: 1,
      duzeltmeCagrisi: entry.duzeltmeSayisi,
      kalanDuzeltme: Math.max(0, STUDIO_DRAFT_LIMITS.maxRefinementsPerDraft - entry.duzeltmeSayisi)
    },
    onay: approved ? { surum: entry.onay.surum, an: entry.onay.an } : null,
    revizyonlar: entry.revizyonlar.map((revision) => ({ surum: revision.surum, an: revision.an, neden: revision.neden, bolumler: [...revision.bolumler] }))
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
    ? 'Üretim sırasında rapora eklenen ek kaynaklar kaldırıldı ya da süresi doldu. Raporu yeniden oluşturun.'
    : 'Üretim sırasında seçilen kapsamın yetkisi ya da kayıtları değişti. Raporu yeniden oluşturun.', { neden });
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
  const structureAssets = input?.yapi != null ? await requireStudioAssets(deps) : null;
  let studio;
  try {
    studio = validateStudioConfig(input, { now: cutoff, structureHeadings: structureAssets ? reportWriterHeadings(structureAssets.style) : undefined });
  } catch (error) {
    throw mapGenerationError(error);
  }
  const choices = await modelChoices(config, deps);
  if (!choices.some((choice) => choice.kimlik === studio.yazim.model)) {
    throw new StudioError('STUDIO_MODEL_UNAVAILABLE', 'Bu kurulumda yönetici raporu yazmak için nitelendirilmiş bir model tanımlı değil.', { model: studio.yazim.model });
  }
  const assets = structureAssets ?? await requireStudioAssets(deps);
  if (assets.supportsHeaderLogo === false && (await deps.loadLogos()).acikZemin) {
    throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal rapor şablonu üst bilgi logosunu desteklemiyor. Sistem yöneticinize başvurun.');
  }
  // 4I-E1: isteğe bağlı ek kaynaklar (ek bilgi ve/veya kaynak oturumu) bu anda dondurulur. Verilmezse `null`
  // döner ve üretim bugünkü davranışla birebir aynıdır.
  // 4I-E2: kaynak yerleşimindeki her kaynak bu üretimde bulunmalıdır; hariç tutulan kaynak pakete hiç girmez.
  const placement = body.yapilandirma.yapi?.kaynak_esleme ?? [];
  const sources = resolveGenerationSources({
    raw: body.kaynaklar, sicil, now: deps.now().getTime(), deps: sourceDeps(deps),
    ...(placement.length ? { yerlesim: { kaynaklar: placement.map((entry) => entry.kaynak), haric: placement.filter((entry) => entry.karar === 'haric').map((entry) => entry.kaynak) } } : {})
  });
  const placementSession = studio.yapi?.kaynak_esleme.some(({ kaynak }) => kaynak !== 'Y0') ? body.kaynaklar.oturum : null;
  stage('yapilandirma', 'tamamlandi');
  const token = acquireStudioGeneration(sicil);
  if (!token) throw new StudioError('STUDIO_GENERATION_IN_PROGRESS', 'Zaten süren bir rapor üretiminiz var. Tamamlanmasını bekleyin ya da iptal edin.');
  let evidenceFailure;
  try {
    const detailLimits = STUDIO_DETAIL_EVIDENCE_LIMITS[studio.istek.ayrinti];
    const limits = { ...REPORT_EVIDENCE_LIMITS, ...detailLimits };
    const entryBase = { sicil, istekGirdisi: studio.istekGirdisi, istek: studio.istek, veriAniDate: cutoff, limits };
    stage('kanit', 'basladi');
    const { evidencePackage, serverContext } = await evidenceRequest(entryBase, deps, signal);
    if (studio.yapi && reportIncludesAppendix(evidencePackage, studio.sunum.gorseller, studio.sunum.ekler)) {
      if (assets.templateLayout && !assets.templateLayout.sections.includes('ekler')) {
        throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal Word şablonunda Ekler bölümü bulunmuyor. Ekleri kapatın ya da uygun bir şablon kullanın.');
      }
      const headings = assets.style.yapi.bolumler.filter(({ kimlik, baslik }) =>
        (kimlik === 'kaynak_ve_yontem' || kimlik === 'ekler') && baslik).map(({ baslik }) => reportHeadingKey(baslik));
      if (new Set(headings).size !== headings.length) {
        throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal rapor stilinde Kaynak ve Yöntem Notu ile Ekler için ayrı başlıklar tanımlayın.');
      }
    }
    const evidenceContext = {
      ...entryBase, kanitOzeti: evidenceDigest(evidencePackage, serverContext), yetkiDonemi: serverContext?.authorizationEpoch ?? null,
      kaynak: sources ? Object.freeze({
        paket: sources.paket, ozet: sources.ozet, oturum: sources.oturum, belgeler: sources.belgeler, sonaErme: sources.sonaErme
      }) : null
    };
    stage('kanit', 'tamamlandi');
    stage('plan', 'basladi');
    const revalidateForWriter = async ({ signal: revalidationSignal } = {}) => {
      const status = await revalidateEntry(evidenceContext, deps, revalidationSignal ?? signal);
      if (status === 'kaynak') throw generationSourceChanged(deps);
      if (status === 'kanit') {
        evidenceFailure = new ServerPersistenceError('AUTHORIZATION_CHANGED');
        throw evidenceFailure;
      }
      return status === 'ok';
    };
    const written = await deps.writeDraft({
      evidencePackage,
      style: assets.style,
      gateway: deps.gateway(),
      revalidate: revalidateForWriter,
      revalidationTimeoutMs: REPORT_EVIDENCE_TIMEOUT_MS,
      quality: QUALITY_BY_CHOICE[studio.yazim.model],
      kapaliBolumler: [...studio.yazim.kapali_bolumler],
      editoryal: studio.yazim.editoryal,
      ...(sources ? { sourcePackage: sources.paket } : {}),
      ...(studio.yapi ? { yapi: studio.yapi } : {}),
      // İddia ekindeki tek tek kayıt hataları taslağı düşürmez; işaretlenir ve onaydan önce yönetici kararı gerektirir.
      flagClaimIssues: true,
      signal,
      onStage: (name) => {
        if (name === 'plan_hazir') stage('plan', 'tamamlandi');
        if (name === 'yazim_basladi') stage('yazim', 'basladi');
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
      evidencePackage,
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
      sorunlar: storedClaimIssues(written.sorunluIddialar),
      sorunKararlari: new Map(),
      onay: null,
      duzeltmeSayisi: 0,
      revizyonlar: [{ surum: 1, an: new Date(nowMs).toISOString(), neden: 'olusturma', bolumler: [], belge: originalDocument }]
    };
    const view = draftView(entry, assets, nowMs);
    const storedAt = deps.now().getTime();
    signal?.throwIfAborted();
    if ((entry.kaynak && !sourceBindingLive(entry.kaynak, sicil, deps, storedAt)) || !putStudioDraft(entry, storedAt)) {
      if (entry.kaynak) throw generationSourceChanged(deps);
      throw new StudioError('STUDIO_DRAFT_EXPIRED', 'Taslağın geçici süresi doldu. Raporu yeniden oluşturun.');
    }
    stage('taslak', 'tamamlandi');
    return view;
  } catch (error) {
    if (evidenceFailure && error === evidenceFailure) throw generationScopeChanged('kanit');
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
  return draftView(live, assets, deps.now().getTime());
}

function addRevision(entry, reason, sections, nowMs) {
  // Sürüm zamanı hizmet saatinden alınır (sınamalarda ve yeniden doğrulamada tek zaman kaynağı).
  entry.revizyonlar.push({ surum: entry.surum, an: new Date(nowMs).toISOString(), neden: reason, bolumler: [...sections], belge: entry.belge });
  while (entry.revizyonlar.length > STUDIO_DRAFT_LIMITS.maxRevisions) entry.revizyonlar.shift();
}

function changedAgainst(previous, next) {
  const keys = new Map(previous.bolumler.map((section) => [section.kimlik, richTextSectionKey(section)]));
  return next.bolumler.filter((section) => keys.get(section.kimlik) !== richTextSectionKey(section)).map((section) => section.kimlik);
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
      nextDocument ??= validateStudioDocument(body.belge, entry.draft);
      // Zorunlu bölüm boşaltma gibi yapısal ihlaller kayıt anında reddedilir (belge üretiminde değil).
      applyStudioDocument({
        originalDraft: entry.draft, originalDocument: entry.ozgunBelge, document: nextDocument, plan: entry.plan, evidencePackage: entry.evidencePackage,
        sourcePackage: entry.kaynak?.paket ?? null
      });
    } catch (error) {
      if (error instanceof StudioEditError) throw new StudioError('STUDIO_EDIT_INVALID', 'Düzenlenen metin kabul edilmedi.', { kod: error.code, yol: error.path });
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
  // İşaretli iddia kararı: yönetici kaydı inceleyip korur (`korundu: true`) ya da kararını geri alır. İnceleme gibi
  // inceleme sürümünü doğrular; içerik sürümünü değiştirmez.
  const issueDecisions = [];
  if (body.sorunKararlari !== undefined) {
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
  const changed = nextDocument ? changedAgainst(entry.belge, nextDocument) : [];
  let composition;
  let structureOrderNote;
  if (changed.length) {
    const assets = await requireStudioAssets(deps);
    const current = lookup(draftId, sicil, deps);
    requireVersion(current, body);
    if (reviews.length || issueDecisions.length) requireReviewVersion(current, body);
    const preview = { ...current, belge: nextDocument };
    const presentation = entryPresentation(preview, assets.style);
    requireStructuredStudioLayout(preview, assets, presentation);
    composition = studioComposition(preview, assets.style, presentation);
    structureOrderNote = presentation.yapiDuzeniNotu;
  }
  const committedAt = deps.now().getTime();
  lookup(draftId, sicil, deps, committedAt);
  if (entry.kaynak && !sourceBindingLive(entry.kaynak, sicil, deps, committedAt)) throw invalidated(entry, 'kaynak');
  let reviewChanged = false;
  if (changed.length) {
    entry.belge = nextDocument;
    entry.surum += 1;
    // İçeriği değişen bölümün incelemesi ve taslağın onayı geçerliliğini yitirir.
    for (const id of changed) entry.inceleme.delete(id);
    entry.onay = null;
    reviewChanged = true;
    addRevision(entry, reason, changed, committedAt);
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
  if (issueDecisions.length || (changed.length && entry.sorunKararlari?.size)) {
    const decisions = entry.sorunKararlari ??= new Map();
    const keys = new Map();
    claimIssueStates(entry, keys);
    for (const [id, decision] of decisions) {
      if (keys.get(id) !== decision.key) decisions.delete(id);
    }
    for (const { id, keep } of issueDecisions) {
      const key = keys.get(id);
      if (keep && key && !decisions.has(id)) {
        decisions.set(id, { an: formatIstanbulTimestamp(new Date(committedAt)), key });
        reviewChanged = true;
      } else if (!keep && decisions.delete(id)) {
        // Geri alınan karar kaydı yeniden açabilir: onay geçerliliğini yitirir.
        entry.onay = null;
        reviewChanged = true;
      }
    }
  }
  if (reviewChanged) entry.incelemeSurumu += 1;
  return statusView(entry, committedAt, composition, structureOrderNote);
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
  if (!isPlainObject(body) || Object.keys(body).some((key) => !['surum', 'bolum', 'kapsam', 'eylem', 'istek', 'secim', 'secimKonumu'].includes(key))) throw invalidRequest('govde');
  requireVersion(entry, body);
  const section = entry.belge.bolumler.find((candidate) => candidate.kimlik === body.bolum);
  if (!section || !section.bloklar.length) throw invalidRequest('bolum');
  if (!REPORT_REFINEMENT_SCOPES.includes(body.kapsam) || typeof body.eylem !== 'string' || !Object.hasOwn(REPORT_REFINEMENT_ACTIONS, body.eylem)) throw invalidRequest('eylem');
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
  const profile = PROFILE_BY_CHOICE[entry.yazim.model];
  if (!choices.some((choice) => choice.profil === profile)) {
    throw new StudioError('STUDIO_MODEL_UNAVAILABLE', 'Bu kurulumda nitelendirilmiş rapor modeli tanımlı değil.');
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
    try {
      messages = buildRefinementMessages({
        style: assets.style, plan: entry.plan, planSection, originalSection, evidencePackage: entry.evidencePackage,
        scope: body.kapsam, actionId: body.eylem, request, sectionText, selectionText: selection, selectionStart
      });
    } catch (error) {
      if (error instanceof ReportRefinementError) {
        if (error.code === 'REFINEMENT_TOO_LARGE') {
          throw new StudioError('STUDIO_INVALID_REQUEST', 'Bölüm metni düzeltme boyutu sınırını aşıyor. Tek paragraftan bir pasaj seçin.', { reason: 'duzeltme_boyutu' });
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
        profile,
        messages,
        maxOutputTokens,
        sampling: REPORT_WRITER_SAMPLING,
        signal: refinementSignal,
        requireText: true,
        callerInput: false,
        allowRetry: false,
        beforeDispatch: async (dispatchSignal) => {
          const status = await revalidateEntry(entry, deps, dispatchSignal ?? refinementSignal);
          if (status !== 'ok') {
            invalidation = status;
            throw new AiError(AI_ERROR_CODES.AI_CANCELLED);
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
      throw error;
    }
    requireValid(entry, postStatus, deps, refinementSignal);
    requireVersion(entry, body);
    const identity = assessReportWriterModelIdentity(result);
    throwIfAbnormalFinishReason(result.finishReason);
    let proposal;
    try {
      proposal = parseRefinementResponse(result.text, { scope: body.kapsam, selectionText: selection ?? '' });
      validateStudioRefinement(entry, section, proposal, selection ? {
        blockIndex: selectionBlockIndex, from: selectionOffset, to: selectionOffset + selection.length
      } : null);
    } catch (error) {
      if (error instanceof StudioEditError) {
        throw new AiError(AI_ERROR_CODES.AI_PROVIDER_RESPONSE_INVALID, {
          message: 'Öneri raporun düzenleme sınırlarına uymuyor. Daha kısa bir öneri isteyin.',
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
      sozlesme: REPORT_REFINEMENT_CONTRACT,
      istemSurumu: REPORT_REFINEMENT_PROMPT_VERSION,
      bolum: section.kimlik,
      kapsam: body.kapsam,
      eylem: body.eylem,
      taslakSurumu: body.surum,
      bolumAnahtari: richTextSectionKey(section),
      ...(selection ? { secim: selection } : {}),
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
  const assets = await requireStudioAssets(deps);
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
    throw new StudioError('STUDIO_CLAIMS_UNRESOLVED', 'Onaydan önce işaretli ifadeler düzenlenmeli ya da incelenip korunmalıdır.', { sorunlar: openIssues.map((issue) => issue.kimlik) });
  }
  const pending = entry.belge.bolumler.filter((section) => section.bloklar.length && !sectionReviewed(entry, section)).map((section) => section.kimlik);
  if (pending.length) throw new StudioError('STUDIO_REVIEW_INCOMPLETE', 'Onaydan önce bütün bölümler incelenmelidir.', { bolumler: pending });
  // Onay, sürüm ve kanıt özetine ek olarak yöneticinin gördüğü kompozisyonun özetine bağlanır.
  const presentation = entryPresentation(entry, assets.style);
  requireStructuredStudioLayout(entry, assets, presentation);
  const composition = studioComposition(entry, assets.style, presentation);
  const alreadyApproved = approvalValid(entry, composition);
  const approvalTime = alreadyApproved ? entry.onay.an : formatIstanbulTimestamp(deps.now());
  if (entry.plan.yapi) {
    try {
      validateExecutiveReportDocxBody(studioWordInput(entry, assets, approvalTime));
    } catch (error) {
      if (error.code !== REPORT_DOCX_ERROR_CODES.TEMPLATE) throw error;
      throw new StudioError('STUDIO_ASSETS_UNAVAILABLE', 'Kurumsal Word şablonu bu raporla geçerli bir belge oluşturmuyor. Şablonu ve sunum seçeneklerini denetleyin.');
    }
  }
  if (!alreadyApproved) {
    entry.onay = { surum: entry.surum, kanitOzeti: entry.kanitOzeti, kompozisyonOzeti: compositionDigest(composition), an: approvalTime };
  }
  return statusView(entry, deps.now().getTime());
}

function safeFileName(entry) {
  const period = `${entry.istek.donem.baslangic}_${entry.istek.donem.bitis}`;
  return `Yonetici_Raporu_${period}.docx`;
}

function studioWordInput(entry, assets, approvalTime) {
  const { draft, editedSections } = applyStudioDocument({
    originalDraft: entry.draft, originalDocument: entry.ozgunBelge, document: entry.belge, plan: entry.plan, evidencePackage: entry.evidencePackage,
    sourcePackage: entry.kaynak?.paket ?? null
  });
  return {
    template: assets.template,
    style: assets.style,
    evidencePackage: entry.evidencePackage,
    sourcePackage: entry.kaynak?.paket ?? null,
    projectLabels: entry.projectLabels,
    personScopeOrdinal: entry.personScopeOrdinal,
    headerLogoEnabled: assets.supportsHeaderLogo !== false,
    plan: entry.plan,
    draft,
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
  if (!approvalValid(entry, studioComposition(entry, assets.style, entryPresentation(entry, assets.style)))) {
    throw new StudioError('STUDIO_NOT_APPROVED', 'Belge yalnızca güncel sürüm onaylandıktan sonra indirilebilir.');
  }
  const { buffer, ozet } = renderExecutiveReportDocx({
    ...studioWordInput(entry, assets, entry.onay.an),
    logolar: { koyuZemin: logos.koyuZemin, acikZemin: logos.acikZemin }
  });
  return { buffer, dosyaAdi: safeFileName(entry), ozet };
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
