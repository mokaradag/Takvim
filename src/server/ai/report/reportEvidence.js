import 'server-only';
import { hasRenderableReportText, sanitizeRichTextInput } from '../../../domain/ai/report/reportRichText.js';
import {
  formatIstanbulTimestamp,
  roundPercent,
  isReportTaskRiskFloor,
  matchesReportTaskSelection,
  normalizeReportNow,
  REPORT_TREND_MAX_DAYS,
  REPORT_TREND_MEASURES,
  REPORT_TIMELINE_MEASURES,
  REPORT_TIMELINE_ROWS,
  REPORT_EVIDENCE_CEILINGS,
  REPORT_EVIDENCE_LIMITS,
  REPORT_EVIDENCE_TIMEOUT_MS,
  REPORT_EXACT_DIRECTORATE_PREFIX,
  REPORT_NAMED_TEAM_PREFIX,
  REPORT_EVIDENCE_SCHEMA,
  REPORT_REQUEST_LIMITS,
  REPORT_SNAPSHOT_BREAKDOWN_MAX_PROJECTS,
  REPORT_TEAM_SCOPE_ALIASES,
  ReportRequestError,
  validateExecutiveReportRequest
} from '../../../domain/ai/report/reportRequest.js';
import { canonicalActualId } from '../../../domain/identity/actualId.js';
import { businessDate } from '../../../domain/calendar/businessDate.js';
import {
  ORGANIZATION_PATH_SEPARATOR,
  orgKeyFor,
  UNASSIGNED_DIRECTORATE,
  UNASSIGNED_DIRECTORATE_LABEL
} from '../../../domain/organization/organizationHierarchy.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { ServerPersistenceError } from '../../errors.js';
import { createAiDeadline, raceWithAbort } from '../aiDeadline.js';
import { AiError } from '../aiErrors.js';
import { authorizationFingerprint, PROJECT_ACCESS_RANK } from '../tools/evidenceAuthorization.js';
import { createToolTurnContext } from '../tools/toolContext.js';
import { TOOL_ERROR_CODES, ToolError } from '../tools/toolErrors.js';
import { TOOL_LIMITS } from '../tools/toolLimits.js';
import { describeTaskScope, projectAccess } from '../tools/rota/rotaScope.js';
import {
  readReportActivitySummary,
  readReportDependencies,
  readClosedProjectCount,
  readHiddenTaskCount,
  readReportProjectsBySelectors,
  readReportScopeRoster,
  readTaskFacts,
  readVisibleTasks
} from '../tools/rota/rotaToolStore.js';
import { dataText, projectIndex } from '../tools/rota/rotaToolSupport.js';
import {
  addDays,
  daysBetween,
  foldText,
  isDueWithin,
  isOverdue,
  overdueDays,
  TEAM_LEVELS
} from '../tools/rota/taskFacts.js';
import { reportComparisons } from './reportComparisons.js';
import { collectReportNotes, detectNoteDuplicatesAndContradictions } from './reportNotes.js';

/**
 * Bilgin Aşama 4I-A — Yetkili yönetici kanıt paketi toplayıcısı (`4i-kanit-1`).
 *
 * Güvenlik ve doğruluk ilkeleri:
 *   - Kimlik yalnızca güvenilir oturumdan (`getTrustedCurrentSicil`) gelir; istemci kapsamından
 *     veya istek alanlarından Sicil ya da yetki türetilmez.
 *   - Yetki kapsamı (FULL / PARTIAL / READ, yönetim kapsamı, silinmiş/taşınmış görev gizliliği)
 *     mevcut Rota yetki yükleyicisi ve Görev Hareketleri kurallarıyla bire bir uygulanır.
 *   - Yetkisiz kapsam seçimi sessizce boş başarılı rapora çevrilmez; kapalı reddedilir.
 *   - Toplama başında ve sonunda yetki dönemi parmak izi (`authorizationEpoch`) ve görev görünürlük/proje
 *     bağı doğrulanır; toplama sırasında yetki veya proje bağı değiştiyse bayat paket asla döndürülmez.
 *   - Rapor düzeyi not rızası (`notlar: dahil`) yoksa korunan not ve değişiklik metinleri hiç okunmaz.
 *   - Dönem ölçüleri ile anlık durum ölçüleri (`veri_ani`) kesin olarak ayrılır; bilinmeyen değerler
 *     `null` olarak korunur; kısmi görünürlükten tam nüfus yüzdesi hesaplanmaz.
 */

const STATUS_TO_CANONICAL = Object.freeze({
  done: 'tamamlandi',
  in_progress: 'devam_ediyor',
  todo: 'baslamadi'
});

const PRIORITY_IMPORTANCE = Object.freeze({
  critical: 40,
  high: 20,
  medium: 5,
  low: 0
});

const ORG_LEVEL_META = Object.freeze({
  birim: Object.freeze({ field: 'unit', orgLevel: 'unit', rosterMode: 'org_unit', teamLevel: 'unit', sqlTeamLevel: TEAM_LEVELS.unit }),
  mudurluk: Object.freeze({ field: 'department', orgLevel: 'department', rosterMode: 'org_department', teamLevel: 'department', sqlTeamLevel: TEAM_LEVELS.department }),
  direktorluk: Object.freeze({ field: 'directorate', orgLevel: 'directorate', rosterMode: 'org_directorate', teamLevel: 'directorate', sqlTeamLevel: TEAM_LEVELS.directorate })
});

export const REPORT_SCOPE_ROSTER_MAX_ROWS = 500;
export const REPORT_SCOPE_ROSTER_LIMIT_REASON = 'REPORT_SCOPE_ROSTER_LIMIT';
/** Kişi seçilmemiş ekip raporunun kadrosu bu satır sayısını aşarsa kesik sayılır. */
const REPORT_ROSTER_MIN_ROWS = 50;
const REPORT_DEPENDENCIES_MAX_ROWS = 1000;
const SQL_INT_MAX = 2147483647;
/** Görünürlük sorgusunun tek seferde aldığı en çok görev kimliği. */
const VISIBILITY_CHUNK = 2000;

function compareAscii(left, right) {
  const a = String(left ?? '');
  const b = String(right ?? '');
  return a < b ? -1 : (a > b ? 1 : 0);
}

/** UTF-16 kod birimi sınırını aşmadan ve vekil çifti (surrogate pair) bölmeden metni kırpar. */
function sliceWithinUtf16Limit(text, maxUnits) {
  let out = '';
  let units = 0;
  for (const ch of text) {
    if (units + ch.length > maxUnits) break;
    out += ch;
    units += ch.length;
  }
  return out.trimEnd();
}

/**
 * Seçili ya da ölçüme giren projeler için UUID sızdırmayan, çakışma durumunda
 * paket içi kararlı sonekle (`#1`, `#2`) ayrıştırılmış tekil etiketler üretir.
 */
function buildModelSafeProjectLabels(projectIds, projects) {
  const projectLabel = (value) => {
    const visible = sanitizeRichTextInput(value).replace(/\p{Default_Ignorable_Code_Point}/gu, '');
    const label = clampModelSafeLabel(visible.normalize('NFC'));
    return hasRenderableReportText(label) ? label : '';
  };
  const uniqueIds = [...new Set(projectIds.filter((id) => typeof id === 'string' && id.length > 0))].sort(compareAscii);
  const rawById = new Map();
  const groups = new Map();
  for (const id of uniqueIds) {
    const project = projects.get(id);
    // Boşluktan oluşan kod proje adını gölgelememelidir; kanonik eşdeğer Unicode yazımlar (NFC/NFD)
    // gruplama ve çakışma denetiminden önce NFC biçimine indirgenir, UTF-16 sınırları korunur.
    const base = sliceWithinUtf16Limit(projectLabel(project?.code) || projectLabel(project?.name) || 'PRJ-ADSIZ', REPORT_REQUEST_LIMITS.maxIdentifierLength);
    rawById.set(id, base);
    const key = base.toLocaleLowerCase('tr-TR');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }
  const usedKeys = new Set();
  const labels = new Map();
  // Önce çakışmayan tekil etiketleri ayır; çakışanlar bunlarla da örtüşmesin.
  for (const [key, ids] of groups.entries()) {
    if (ids.length === 1) {
      labels.set(ids[0], rawById.get(ids[0]));
      usedKeys.add(key);
    }
  }
  for (const ids of groups.values()) {
    if (ids.length <= 1) continue;
    let seq = 1;
    for (const id of ids) {
      const base = rawById.get(id);
      let candidate;
      do {
        const suffix = ` #${seq++}`;
        const maxBase = Math.max(1, REPORT_REQUEST_LIMITS.maxIdentifierLength - suffix.length);
        const prefix = sliceWithinUtf16Limit(base, maxBase) || 'PRJ-ADSIZ';
        candidate = `${prefix}${suffix}`.normalize('NFC');
      } while (usedKeys.has(candidate.toLocaleLowerCase('tr-TR')));
      usedKeys.add(candidate.toLocaleLowerCase('tr-TR'));
      labels.set(id, candidate);
    }
  }
  return labels;
}

function formatOrgMemberForHierarchy(member) {
  return {
    organization: {
      directorate: member.directorate || '',
      department: member.department || '',
      unit: member.unit || ''
    }
  };
}

/** Boş müdürlük taşıyan birimlerde de farklı direktörlük dallarını ayırt eden kanonik yol anahtarı. */
function canonicalOrgDisambiguationKey(member, orgLevel) {
  const dir = (member.directorate || '').trim() || UNASSIGNED_DIRECTORATE;
  const dept = (member.department || '').trim();
  const unit = (member.unit || '').trim();
  if (orgLevel === 'directorate') return dir;
  if (orgLevel === 'department') return `${dir}${ORGANIZATION_PATH_SEPARATOR}${dept}`;
  return `${dir}${ORGANIZATION_PATH_SEPARATOR}${dept}${ORGANIZATION_PATH_SEPARATOR}${unit}`;
}

/** Model-görünür kapsamlarda kontrol karakteri (\u001F) olmadan ve paket tavanı içinde okunur kurumsal yol etiketi üretir. */
function formatModelSafeOrgLabel(raw, level) {
  const parts = String(raw || '')
    .split(ORGANIZATION_PATH_SEPARATOR)
    .map((part) => (part === UNASSIGNED_DIRECTORATE ? UNASSIGNED_DIRECTORATE_LABEL : part));
  const missingLabel = { mudurluk: 'Müdürlük tanımsız', birim: 'Birim tanımsız' }[level];
  if (missingLabel && parts.at(-1) === '') parts[parts.length - 1] = missingLabel;
  return clampModelSafeLabel(parts.filter(Boolean).join(' > '), REPORT_REQUEST_LIMITS.maxOrgPathLength);
}

// eslint-disable-next-line no-control-regex -- model-görünür kapsam etiketlerindeki geçersiz iç denetim karakterleri bilinçli olarak temizlenir
const LABEL_CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/gu;

/** Model-görünür kapsam veya sorumlu etiketini iç denetim karakterlerinden arındırır ve kod noktası sınırına kelepçeler. */
function clampModelSafeLabel(raw, maxLen = REPORT_REQUEST_LIMITS.maxIdentifierLength) {
  const text = String(raw || '').replace(LABEL_CONTROL_CHARS_RE, ' ').replace(/\s+/gu, ' ').trim();
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLen) return text;
  return `${chars.slice(0, Math.max(1, maxLen - 1)).join('').trimEnd()}…`;
}

/** Bütçe geçersizleştirmelerini şema tavanlarına kelepçeler. */
function clampReportLimits(rawLimits = {}) {
  return Object.fromEntries(Object.entries(REPORT_EVIDENCE_LIMITS).map(([name, fallback]) => {
    const value = Number(rawLimits[name] ?? fallback);
    return [name, Number.isFinite(value) ? Math.min(REPORT_EVIDENCE_CEILINGS[name], Math.max(0, Math.trunc(value))) : fallback];
  }));
}

/** Yetkili kadroda eş adları, belgeye sicil taşımadan ayırır. */
export function studioPersonScopeOrdinals(members) {
  const groups = new Map();
  for (const { sicil, name } of members) {
    if (!name) continue;
    const key = name.normalize('NFC');
    const group = groups.get(key) ?? new Set();
    group.add(sicil);
    groups.set(key, group);
  }
  const ordinals = new Map();
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    [...group].sort((left, right) => left - right).forEach((sicil, index) => ordinals.set(sicil, index + 1));
  }
  return ordinals;
}

/**
 * İstek kapsamını güvenilir oturumun yetkili sınırları içinde çözer.
 * Yetkisiz, kesik veya belirsiz proje, kişi, ekip ya da örgüt birimi seçimini kapalı reddeder.
 */
async function resolveAuthorizedScope({ turn, auth, scope, signal, normalizedRequest, studioTeamSelectors }) {
  const { tur, kimlikler } = normalizedRequest.kapsam;

  if (tur === 'proje' || tur === 'projeler') {
    signal.throwIfAborted();
    // 1–25 proje seçicisi tek sınırlı SQL sorgusuyla çözülür; seri sorgu patlaması oluşmaz.
    const candidateRows = await turn.sql(signal, (executor) => readReportProjectsBySelectors(executor, scope, kimlikler));
    const bySelectorIndex = new Map();
    for (const row of candidateRows) {
      const idx = Number(row.SelectorIndex);
      if (!bySelectorIndex.has(idx)) bySelectorIndex.set(idx, []);
      bySelectorIndex.get(idx).push(row);
    }

    const resolvedProjects = [];
    const seenIds = new Set();
    for (let index = 0; index < kimlikler.length; index += 1) {
      const rawId = kimlikler[index];
      const matches = bySelectorIndex.get(index) || [];
      const guid = canonicalActualId(rawId);
      let matched = null;
      if (guid) {
        matched = matches.find((row) => canonicalActualId(row.ProjectId) === guid) || null;
      } else {
        const folded = foldText(rawId);
        const exactCode = matches.filter((row) => row.ProjectCode && foldText(row.ProjectCode) === folded);
        if (exactCode.length === 1) {
          matched = exactCode[0];
        } else if (exactCode.length > 1) {
          throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
            message: 'Seçilen proje kodu birden fazla yetkili projeyle eşleşiyor; kesin proje kimliği belirtilmelidir.'
          });
        } else {
          const exactName = matches.filter((row) => row.ProjectName && foldText(row.ProjectName) === folded);
          if (exactName.length === 1) {
            matched = exactName[0];
          } else if (exactName.length > 1) {
            throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
              message: 'Seçilen proje adı birden fazla yetkili projeyle eşleşiyor; proje kodu veya kimliği belirtilmelidir.'
            });
          }
        }
      }
      if (!matched) {
        throw new ToolError(TOOL_ERROR_CODES.NOT_FOUND, {
          message: 'Seçilen proje yetkili kapsamınızda bulunamadı veya erişiminiz yok.'
        });
      }
      const canonicalId = canonicalActualId(matched.ProjectId);
      if (seenIds.has(canonicalId)) {
        throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
          message: 'Aynı proje birden fazla kapsam kimliğiyle seçilemez.'
        });
      }
      seenIds.add(canonicalId);
      resolvedProjects.push(matched);
    }

    const projectIds = resolvedProjects.map((row) => canonicalActualId(row.ProjectId));
    const scopeSummary = describeTaskScope(resolvedProjects, { emptyComplete: false });
    return {
      tur,
      projectIds,
      resolvedProjects,
      assigneeMode: 'any',
      personSicil: null,
      teamLevel: null,
      allowedAssigneeSicils: null,
      scopeSummary,
      labelById: new Map(resolvedProjects.map((row) => [
        canonicalActualId(row.ProjectId),
        {
          id: canonicalActualId(row.ProjectId),
          code: row.ProjectCode ? dataText(row.ProjectCode, 60) : canonicalActualId(row.ProjectId),
          name: dataText(row.ProjectName, 160)
        }
      ]))
    };
  }

  // Yetki ön denetimi: ekip ve kurumsal kapsamlar yetkili olmayan kullanıcılar için kadro okumadan reddedilir.
  if (tur === 'ekip' && !auth.isExecutive) {
    throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
      message: 'Ekip kapsamı yalnızca yönetim kapsamı olan kullanıcılara açıktır.'
    });
  }
  if (ORG_LEVEL_META[tur] && !auth.isExecutive && !auth.isSystemAdmin) {
    throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
      message: 'Kurumsal birim, müdürlük ve direktörlük raporları yalnızca yetkili yöneticilere açıktır.'
    });
  }

  const explicitTeam = studioTeamSelectors && tur === 'ekip' && kimlikler[0].startsWith(REPORT_NAMED_TEAM_PREFIX);
  const exactDirectorate = studioTeamSelectors && tur === 'direktorluk' && kimlikler[0].startsWith(REPORT_EXACT_DIRECTORATE_PREFIX);
  const selectorPrefix = explicitTeam ? REPORT_NAMED_TEAM_PREFIX : exactDirectorate ? REPORT_EXACT_DIRECTORATE_PREFIX : '';
  const requested = kimlikler[0].slice(selectorPrefix.length);
  const folded = foldText(requested);
  const teamAlias = tur === 'ekip' && !explicitTeam && Object.hasOwn(REPORT_TEAM_SCOPE_ALIASES, folded)
    ? REPORT_TEAM_SCOPE_ALIASES[folded] : null;
  const requestedLevel = TEAM_LEVELS[teamAlias] ?? null;
  const fullTeam = teamAlias === 'all';
  const numericPersonMatch = (() => {
    if (tur !== 'kisi' || !/^\d+$/u.test(requested)) return null;
    const num = Number(requested);
    if (!Number.isSafeInteger(num) || num < 1 || num > SQL_INT_MAX) {
      throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
        message: 'Seçilen kişi yetkili kapsamınızda bulunmuyor.'
      });
    }
    return num;
  })();

  const isCanonicalOrgSelector = ORG_LEVEL_META[tur]
    ? (exactDirectorate || requested.includes(ORGANIZATION_PATH_SEPARATOR) || (tur === 'direktorluk' && requested === UNASSIGNED_DIRECTORATE))
    : false;

  const rosterQuery = (() => {
    if (tur === 'kisi') {
      return numericPersonMatch != null
        ? { mode: 'person_sicil', includeSelf: true, rosterSicil: numericPersonMatch }
        : { mode: 'person_name', includeSelf: true, text: requested };
    }
    if (tur === 'ekip') {
      if (requestedLevel) return { mode: 'team_level', includeSelf: false, scopeType: requestedLevel };
      if (fullTeam) return { mode: 'all', includeSelf: false };
      return { mode: explicitTeam ? 'named_team' : 'team_name', includeSelf: false, text: requested };
    }
    const meta = ORG_LEVEL_META[tur];
    return {
      mode: meta.rosterMode,
      includeSelf: Boolean(auth.isSystemAdmin),
      text: isCanonicalOrgSelector ? '' : requested,
      hierarchyKey: isCanonicalOrgSelector ? requested : ''
    };
  })();

  // Seçici süzgeci satır sınırından ÖNCE SQL'de uygulanır; kesik kadro üzerinden kapsam çözülmez (kapalı ret).
  const rosterResult = await turn.sql(signal, (executor) => readReportScopeRoster(executor, scope, {
    maxRows: REPORT_SCOPE_ROSTER_MAX_ROWS,
    ...rosterQuery
  }));
  if (rosterResult.truncated) {
    throw new ToolError(TOOL_ERROR_CODES.RESULT_TOO_LARGE, {
      message: 'Seçilen kapsamdaki yetkili kadro desteklenen analiz sınırını aşıyor.',
      details: [REPORT_SCOPE_ROSTER_LIMIT_REASON]
    });
  }
  const members = rosterResult.members;

  if (tur === 'kisi') {
    let target = null;
    if (numericPersonMatch != null) {
      target = members.find((member) => member.sicil === numericPersonMatch) || null;
    } else {
      const uniqueMatches = [...new Map(
        members
          .filter((member) => member.name && foldText(member.name) === folded)
          .map((member) => [member.sicil, member])
      ).values()];
      if (uniqueMatches.length > 1) {
        throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
          message: 'Seçilen kişi adı yetkili kapsamda birden fazla çalışanla eşleşiyor; benzersiz seçici belirtilmelidir.'
        });
      }
      if (uniqueMatches.length === 1) target = uniqueMatches[0];
    }
    if (!target) {
      throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
        message: 'Seçilen kişi yetkili kapsamınızda bulunmuyor.'
      });
    }
    const isSelf = target.sicil === Number(auth.sicil);
    let personScopeOrdinal = null;
    if (studioTeamSelectors && numericPersonMatch != null && target.name && (auth.isExecutive || auth.isSystemAdmin)) {
      // Aynı adın yetkili kadrodaki sırası yalnızca kapakta kullanılır. Sicil, kanıt ve belge dışındadır.
      const namesakes = await turn.sql(signal, (executor) => readReportScopeRoster(executor, scope, {
        maxRows: REPORT_SCOPE_ROSTER_MAX_ROWS, mode: 'person_name', includeSelf: true, text: target.name
      }));
      personScopeOrdinal = studioPersonScopeOrdinals(namesakes.members).get(target.sicil) ?? null;
    }
    return {
      tur,
      projectIds: [],
      resolvedProjects: [],
      assigneeMode: isSelf ? 'me' : 'person',
      personSicil: isSelf ? null : target.sicil,
      teamLevel: null,
      allowedAssigneeSicils: new Set([target.sicil]),
      targetPerson: target,
      personScopeOrdinal,
      scopeSummary: null
    };
  }

  if (tur === 'ekip') {
    const managed = members.filter((member) => member.sicil !== Number(auth.sicil) && member.scopeType !== 'SELF');
    let matchedMembers;
    if (requestedLevel || fullTeam) {
      matchedMembers = managed;
    } else {
      const teamMatches = managed.filter((member) => member.team && (explicitTeam ? member.team === requested : foldText(member.team) === folded));
      const unitMatches = managed.filter((member) => member.unit && foldText(member.unit) === folded);
      if (explicitTeam || teamMatches.length > 0) {
        matchedMembers = teamMatches;
      } else {
        const distinctUnitKeys = new Set(unitMatches.map((member) => canonicalOrgDisambiguationKey(member, 'unit')));
        if (distinctUnitKeys.size > 1) {
          throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
            message: 'Seçilen ekip/birim adı birden fazla hiyerarşik dal ile eşleşiyor; kapsam türü "birim" seçilerek tam kurumsal yol anahtarı belirtilmelidir.'
          });
        }
        matchedMembers = unitMatches;
      }
    }
    const allowedSicils = new Set(matchedMembers.map((member) => member.sicil));
    if (allowedSicils.size === 0) {
      throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
        message: 'Seçilen ekip yetkili yönetim kapsamınızda bulunamadı.'
      });
    }
    return {
      tur,
      projectIds: [],
      resolvedProjects: [],
      assigneeMode: 'team',
      personSicil: null,
      teamLevel: requestedLevel,
      allowedAssigneeSicils: allowedSicils,
      teamLabel: requested,
      explicitTeam,
      scopeSummary: null
    };
  }

  // Kurumsal kapsamlar: birim, mudurluk, direktorluk
  const meta = ORG_LEVEL_META[tur];
  const candidatePool = auth.isSystemAdmin
    ? members
    : members.filter((member) => member.sicil !== Number(auth.sicil) && member.scopeType !== 'SELF');

  const matchedMembers = candidatePool.filter((member) => {
    const hierarchyKey = orgKeyFor(formatOrgMemberForHierarchy(member), meta.orgLevel);
    const fullKey = canonicalOrgDisambiguationKey(member, meta.orgLevel);
    if (isCanonicalOrgSelector) return hierarchyKey === requested || fullKey === requested;
    const plainValue = member[meta.field] || '';
    return hierarchyKey === requested || fullKey === requested || (plainValue && foldText(plainValue) === folded);
  });
  const allowedSicils = new Set(matchedMembers.map((member) => member.sicil));
  if (allowedSicils.size === 0) {
    throw new ToolError(TOOL_ERROR_CODES.UNSUPPORTED_SCOPE, {
      message: 'Seçilen kurumsal kapsam yetkili yönetim sınırlarınızda bulunamadı.'
    });
  }

  // Aynı ada sahip farklı hiyerarşik dallar (boş müdürlüklü birimler dâhil) sessizce birleştirilmez; belirsizlik kapalı reddedilir.
  const distinctKeys = new Set(matchedMembers.map((member) => canonicalOrgDisambiguationKey(member, meta.orgLevel)));
  if (distinctKeys.size > 1) {
    throw new ToolError(TOOL_ERROR_CODES.INVALID_ARGUMENTS, {
      message: 'Seçilen kurumsal birim adı birden fazla hiyerarşik dal ile eşleşiyor; tam yol anahtarı belirtilmelidir.'
    });
  }

  return {
    tur,
    projectIds: [],
    resolvedProjects: [],
    assigneeMode: auth.isSystemAdmin ? 'any' : 'team',
    personSicil: null,
    teamLevel: null,
    allowedAssigneeSicils: allowedSicils,
    orgUnitLabel: formatModelSafeOrgLabel(requested, tur),
    scopeSummary: null
  };
}

/**
 * Görevleri 4I yol haritasının üç katmanlı belirlenimci sırasıyla önceliklendirir:
 *   1) Rapor dönemine ilgi (dönemde tamamlanan > dönemde hareket gören > tarihsiz/kritik/geciken/yaklaşan > diğer açık)
 *   2) Yönetim önemi (kritik/yüksek öncelik, gecikme, kilometre taşı, bağımlılık, dönem içi tamamlama/durum değişimi)
 *   3) Yenilik (ilgili olay/bitiş tarihi — yalnızca düzenleme sayısı veya ham UpdatedAt sıralaması kullanılmaz)
 *   4) Kararlı eşitlik bozma (projectId → taskId)
 */
function prioritizeTasks({
  tasks,
  period,
  today,
  activeTaskIds,
  activeTaskLastDay = new Map(),
  auditCompletedDayByTaskId = new Map(),
  completedInPeriodIds = new Set(),
  dependencyMap
}) {
  const scored = tasks.map((task) => {
    const completedInPeriod = completedInPeriodIds.has(task.id);
    // Kesit sonrası değişen görevlerin güncel durumu kesit anını yansıtmaz; anlık durum sinyallerine (geciken/yaklaşan/açık kritik/tarihsiz) alınmaz.
    const snapshotConsistentTask = !task._postCutoffModified;
    const snapshotOpen = snapshotConsistentTask && task.status !== 'done';
    // Gelecek tarihli gerçekleşen bitişler temizlense de ham alanı doludur; tarihsiz tamamlanan önceliği almaz.
    const undatedDone = snapshotConsistentTask && task.status === 'done' && !(task._rawActualFinish ?? task.actualFinish);
    const activeInPeriod = activeTaskIds.has(task.id);
    const openCritical = snapshotOpen && task.priority === 'critical';
    const overdue = snapshotOpen && isOverdue(task, today);
    const dueSoon = snapshotOpen && isDueWithin(task, today, 7);
    const deps = dependencyMap.get(task.id);
    const hasDependencies = Boolean(deps && (deps.oncul.length > 0 || deps.ardil.length > 0));

    // Katman 1: Dönem ilgisi (0..3) — açık kritik görevler belgelenmiş 1. kademede yer alır.
    const periodRelevance = completedInPeriod
      ? 3
      : (snapshotOpen && activeInPeriod)
        ? 2
        : (undatedDone || openCritical || overdue || dueSoon || task.milestone || activeInPeriod)
          ? 1
          : 0;

    // Katman 2: Yönetim önemi (düzenleme sayısı kesinlikle dâhil edilmez)
    let managementImportance = PRIORITY_IMPORTANCE[task.priority] ?? 0;
    if (overdue) managementImportance += 30;
    if (task.milestone) managementImportance += 25;
    if (completedInPeriod) managementImportance += 20;
    if (hasDependencies) managementImportance += 15;
    if (dueSoon) managementImportance += 10;
    if (undatedDone) managementImportance += 12;

    // Katman 3: Yenilik (denetim tamamlamalarında önce denetim günü; denetimsizlerde gerçekleşen bitiş yedeği)
    const rawAuditDay = auditCompletedDayByTaskId.get(task.id);
    const inPeriodAuditDay = rawAuditDay && rawAuditDay >= period.baslangic && rawAuditDay <= period.bitis
      ? rawAuditDay
      : null;
    const inPeriodFinish = task.actualFinish && task.actualFinish >= period.baslangic && task.actualFinish <= period.bitis
      ? task.actualFinish
      : null;
    const recencyDay = completedInPeriod
      ? (inPeriodAuditDay || inPeriodFinish || activeTaskLastDay.get(task.id) || period.bitis)
      : (activeInPeriod ? (activeTaskLastDay.get(task.id) || period.bitis) : (task.targetFinish || '0000-00-00'));

    return {
      ...task,
      _completedInPeriod: completedInPeriod,
      _undatedDone: undatedDone,
      _activeInPeriod: activeInPeriod,
      _overdue: overdue,
      _dueSoon: dueSoon,
      _hasDependencies: hasDependencies,
      _periodRelevance: periodRelevance,
      _managementImportance: managementImportance,
      _recencyDay: recencyDay
    };
  });

  scored.sort((left, right) => (
    (right._periodRelevance - left._periodRelevance)
    || (right._managementImportance - left._managementImportance)
    || compareAscii(right._recencyDay, left._recencyDay)
    || compareAscii(left.projectId, right.projectId)
    || compareAscii(left.id, right.id)
  ));

  return scored.map((task, index) => ({ ...task, _priorityRank: index }));
}

/** Zaman grafiğinin günleri: dönemin yaşanmış bölümünde son günden geriye eşit aralıklı en çok on gün; dörtten azı eğri değildir. */
function reportTrendDays({ baslangic, bitis }, snapshotDay) {
  const last = bitis < snapshotDay ? bitis : snapshotDay;
  if (last < baslangic) return [];
  const step = Math.ceil((daysBetween(baslangic, last) + 1) / REPORT_TREND_MAX_DAYS);
  const days = [];
  for (let day = last; day >= baslangic; day = addDays(day, -step)) days.unshift(day);
  return days.length >= 4 ? days : [];
}

/** Sıralı denetim kayıtlarının özeti (`readTaskFacts` · `taskAuditTransitions` ile aynı alanlar). */
function summarizeTransitions(records) {
  const completed = records.findLast(({ completion }) => completion);
  const reopened = records.findLast(({ reopen }) => reopen);
  const changes = records.filter(({ target }) => target);
  return {
    lastCompletedAuditAt: completed?.at ?? null,
    lastReopenAt: reopened?.at ?? null, lastReopenAuditId: reopened?.auditId ?? null,
    lastTargetFinishChangeAt: changes.at(-1)?.at ?? null, lastTargetFinishChangeAuditId: changes.at(-1)?.auditId ?? null,
    targetFinishHistory: changes
  };
}

/** Denetime girmeyen projelerin hangilerinin birlikte kapandığı denenirken en çok kayıt listesi; aşılırsa kalan projeler gerekli sayılır. */
const MAX_RECORD_VARIANTS = 32;

/**
 * Görevin sonucunu aynı tutmak için kayıtları gereken eski projeler. Bir proje ancak kayıtları tek başına da, gerekli sayılmayan
 * öteki projelerin herhangi biriyle birlikte de çıkarıldığında sonuç değişmiyorsa gerekli sayılmaz.
 */
function neededFormerProjects(records, outcome) {
  const projectIds = [...new Set(records.map(({ formerProjectId }) => formerProjectId).filter(Boolean))];
  if (!projectIds.length) return [];
  const resultOf = (list) => JSON.stringify(outcome(summarizeTransitions(list)));
  const result = resultOf(records);
  const variants = [records];
  return projectIds.filter((projectId) => {
    const without = variants.map((list) => list.filter(({ formerProjectId }) => formerProjectId !== projectId));
    if (variants.length + without.length > MAX_RECORD_VARIANTS || without.some((list) => resultOf(list) !== result)) return true;
    variants.push(...without);
    return false;
  });
}

/** Zaman çizelgesinin ileriye baktığı gün sayısı. */
const TIMELINE_DAYS = 35;

/** Çizelgenin görevleri: yaklaşan açık görevlerden önce kilometre taşları ve yüksek öncelikliler seçilir, tarihe göre dizilir. */
function reportTimelineTasks(tasks, snapshotDay) {
  const horizon = addDays(snapshotDay, TIMELINE_DAYS);
  const importance = (task) => PRIORITY_IMPORTANCE[task.priority] ?? 0;
  const upcoming = tasks.filter((task) => !task._postCutoffModified && task.status !== 'done' && dataText(task.title, 160).trim()
    && task.targetFinish > snapshotDay && task.targetFinish <= horizon)
    .sort((left, right) => Number(right.milestone) - Number(left.milestone) || importance(right) - importance(left)
      || compareAscii(left.targetFinish, right.targetFinish) || compareAscii(left.id, right.id))
    .slice(0, REPORT_TIMELINE_ROWS.enCok);
  if (upcoming.length < REPORT_TIMELINE_ROWS.enAz) return [];
  return upcoming.sort((left, right) => compareAscii(left.targetFinish, right.targetFinish) || compareAscii(left.id, right.id));
}

/**
 * Kanıt kimliklerini (`E#`), türetilmiş bulguları (`F#`), çelişkileri ve serileştirilmiş
 * paket boyut sınırlarını (`maxEvidenceItems`, `maxPackageChars`) tutarlı biçimde uygular.
 */
function finalizeBoundedPackage({
  baseMeta,
  taskSelectionSummary = null,
  riskFloorCount = 0,
  coreMetrics,
  secondaryMetrics,
  trailingMetrics = [],
  breakdownMetrics = [],
  breakdownDetails = [],
  chartMetrics = [],
  activitySummaryItem,
  taskCandidates,
  noteCandidates,
  collectorOmittedNoteTaskIds = new Set(),
  taskById,
  today,
  period,
  limits,
  buildDerivedFindings,
  noteCompleteness,
  scopeSummary,
  activityCoverage,
  dependencyCoverage = 'complete',
  dependencyTruncated = false,
  undatedDoneCount,
  totalEligibleTasks,
  taskReadTruncated = false,
  rosterTruncated = false,
  snapshotConsistent = true,
  dependencySnapshotConsistent = true,
  lastReopenAtByTaskId = new Map(),
  lastTargetFinishChangeByTaskId = new Map()
}) {
  const maxItems = limits.maxEvidenceItems ?? REPORT_EVIDENCE_LIMITS.maxEvidenceItems;
  const maxChars = limits.maxPackageChars ?? REPORT_EVIDENCE_LIMITS.maxPackageChars;

  // Çekirdek ölçüler (toplamlar ve paydalar) asla düşürülmez; diğer kanıtlar öncelik sırasıyla sığdırılır.
  const fixed = [
    ...coreMetrics,
    ...(activitySummaryItem ? [activitySummaryItem] : [])
  ];
  // Son kabul kapısı: parça–bütün gösterimleri için eklenen anlık ölçüler mevcut kanıt kimliklerini kaydırmamak için
  // paketin sonunda yer alır. Ek ölçü ve ardından proje kırılımları en
  // düşük önceliktedir: başka hiçbir kanıtı dışarıda bırakmadan sığıyorsa bütünüyle eklenir, sığmıyorsa hiç eklenmez.
  // Kırılım kayıt değil sunucu toplamı olduğundan eklenmemesi dışarıda kalan kanıt sayılmaz.
  if (fixed.length > maxItems) {
    throw new ToolError(TOOL_ERROR_CODES.LIMIT_EXCEEDED, {
      message: 'Yapılandırılan kanıt sayısı sınırı zorunlu çekirdek ölçüleri barındırmaya yetmiyor.'
    });
  }

  // Notlar bütçe kırpılırken seçim önceliği (_selectionOrder) sırasıyla tutulur; yalnızca pakette
  // kalan notlar son montajda kronolojik sunum sırasına dizilir.
  const notesBySelectionPriority = [...noteCandidates].sort((left, right) => (
    (left._selectionOrder ?? 0) - (right._selectionOrder ?? 0)
  ));

  // Çok projeli dar bütçelerde proje kırılım ölçüleri en öncelikli görevleri tamamen aç bırakmaz.
  const reservedTopTasks = Math.min(taskCandidates.length, Math.max(5, taskCandidates.filter((task) => task._riskFloor).length));
  const droppable = [
    ...taskCandidates.slice(0, reservedTopTasks),
    ...secondaryMetrics,
    ...taskCandidates.slice(reservedTopTasks),
    ...notesBySelectionPriority
  ];
  const allNoteTaskIds = new Set([
    ...noteCandidates.map((n) => n._taskId).filter(Boolean),
    ...(collectorOmittedNoteTaskIds || [])
  ]);

  // Paket kurulumundan önce görev seçim sınırıyla dışarıda bırakılan görevler çift sayılmadan toplama eklenir.
  const preAssemblyOmittedTasks = Math.max(0, totalEligibleTasks - taskCandidates.length);

  const initialAllowedDroppable = Math.max(0, maxItems - fixed.length);
  const retainedDroppable = droppable.slice(0, initialAllowedDroppable);
  const droppedByItemCap = Math.max(0, droppable.length - retainedDroppable.length);

  const assemble = (activeDroppable, omittedBudgetCount, extra = []) => {
    // Pakette kalan öğeleri tür düzenine yerleştir: ikincil ölçüler → görevler → kronolojik notlar.
    const retainedSecondary = activeDroppable.filter((item) => item.tur === 'olcu');
    const retainedTasks = activeDroppable.filter((item) => item.tur === 'gorev');
    const retainedNotes = activeDroppable
      .filter((item) => item.tur === 'not')
      .sort((left, right) => {
        if ((left._taskPriorityRank ?? 0) !== (right._taskPriorityRank ?? 0)) {
          return (left._taskPriorityRank ?? 0) - (right._taskPriorityRank ?? 0);
        }
        if (left._taskId === right._taskId) {
          return (left.surum_sira ?? 0) - (right.surum_sira ?? 0);
        }
        return compareAscii(left._taskId, right._taskId);
      });

    const retainedNoteTaskIds = new Set(retainedNotes.map((n) => n._taskId).filter(Boolean));
    const rawItems = [...fixed, ...retainedSecondary, ...retainedTasks, ...retainedNotes, ...extra];
    const taskEvidenceIdByTaskId = new Map();
    const metricIdByKey = new Map();
    const internalNotes = [];
    const publicItems = [];

    for (let index = 0; index < rawItems.length; index += 1) {
      const id = `E${index + 1}`;
      const raw = rawItems[index];
      const {
        _kind, _metricKey, _taskId, _projectId, _auditId, _dedupeKey,
        _versionIdentity, _precededByGap, _taskPriorityRank, _selectionOrder, _riskFloor, _riskFloorException, ...clean
      } = raw;
      const item = { id, ...clean };
      if (item.tur === 'gorev' && _taskId) {
        taskEvidenceIdByTaskId.set(_taskId, id);
        if (noteCompleteness.riza && allNoteTaskIds.has(_taskId) && !retainedNoteTaskIds.has(_taskId)) {
          item.notlar_dusuruldu = true;
        }
      }
      if (_metricKey) metricIdByKey.set(_metricKey, id);
      if (item.tur === 'not') {
        internalNotes.push({ ...item, _taskId, _projectId, _auditId, _versionIdentity, _precededByGap });
      }
      publicItems.push(item);
    }

    // Çelişki ve yinelemeleri yalnızca pakette kalan kanıt kimlikleri üzerinden hesapla.
    const contradictions = detectNoteDuplicatesAndContradictions({
      noteEntries: internalNotes,
      taskById,
      taskEvidenceIdByTaskId,
      today,
      period,
      lastReopenAtByTaskId,
      lastTargetFinishChangeByTaskId
    });

    // Yineleme alanlarını ilgili publicItems girdilerine yansıt.
    const noteById = new Map(internalNotes.map((entry) => [entry.id, entry]));
    for (let index = 0; index < publicItems.length; index += 1) {
      if (publicItems[index].tur === 'not') {
        const enriched = noteById.get(publicItems[index].id);
        if (enriched?.yineleme_grubu) {
          publicItems[index].yineleme_grubu = enriched.yineleme_grubu;
          publicItems[index].yinelenen_kanitlar = enriched.yinelenen_kanitlar;
        }
      }
    }

    const derived = buildDerivedFindings({
      metricIdByKey,
      taskEvidenceIdByTaskId,
      publicItems
    }).map((finding, index) => ({
      id: `F${index + 1}`,
      ...finding
    }));

    const includedTasks = publicItems.filter((item) => item.tur === 'gorev').length;
    const includedNotes = publicItems.filter((item) => item.tur === 'not').length;
    const omittedTasks = Math.max(0, totalEligibleTasks - includedTasks);
    const omittedNotes = noteCompleteness.riza
      ? Math.max(0, (noteCompleteness.dahil + noteCompleteness.disarida_kalan) - includedNotes)
      : 0;
    const totalOmitted = omittedBudgetCount + preAssemblyOmittedTasks + noteCompleteness.disarida_kalan;
    const factsComplete = !taskReadTruncated && !rosterTruncated;
    const noteAuditIncomplete = Boolean(noteCompleteness.denetim_kesik || (noteCompleteness.riza && !factsComplete));
    const effectiveNotesWithoutTasks = factsComplete ? noteCompleteness.notsuz_gorev : null;
    const truncated = omittedBudgetCount > 0 || omittedTasks > 0 || omittedNotes > 0
      || noteAuditIncomplete || !factsComplete || dependencyTruncated;

    const pkg = {
      sema: REPORT_EVIDENCE_SCHEMA,
      istek: baseMeta.istek,
      veri_ani: baseMeta.veri_ani,
      kanitlar: publicItems,
      turetilmis: derived,
      ...(baseMeta.karsilastirmalar ? { karsilastirmalar: baseMeta.karsilastirmalar } : {}),
      tamlik: {
        kapsam_gorunurlugu: scopeSummary.completeProjectView && factsComplete && snapshotConsistent ? 'complete' : 'partial',
        projeler: {
          tam: scopeSummary.projects.full,
          okuma: scopeSummary.projects.read,
          kismi: scopeSummary.projects.partial
        },
        gorevler: {
          toplam_uygun: totalEligibleTasks,
          dahil: includedTasks,
          disarida_kalan: omittedTasks,
          kesildi: omittedTasks > 0 || !factsComplete
        },
        // Anlatı seçimi açıkça kayda geçer; seçili alt küme hiçbir yerde kapsamın tamamı gibi sunulmaz.
        ...(taskSelectionSummary ? { gorev_secimi: {
          ...taskSelectionSummary,
          odaklar: [...taskSelectionSummary.odaklar],
          risk_tabani_dahil: retainedTasks.filter((task) => task._riskFloorException).length,
          risk_tabani_disarida: riskFloorCount - retainedTasks.filter((task) => task._riskFloor).length
        } } : {}),
        notlar: noteCompleteness.riza
          ? ((taskSelectionSummary?.secim_disi > 0 ? 'Anlatı için seçilen görevlerde ' : '') + (omittedNotes > 0
            ? `${includedNotes > 0 ? `ilk ${includedNotes} not` : '0 not'} (${omittedNotes} not sınır nedeniyle dışarıda)${effectiveNotesWithoutTasks != null && effectiveNotesWithoutTasks > 0 ? `; ${effectiveNotesWithoutTasks} görev notsuz` : ''}${noteAuditIncomplete ? '; denetim/not okuması kesik veya eksik' : ''}`
            : noteCompleteness.metin))
          : 'hariç (rıza yok)',
        not_ozeti: {
          riza: noteCompleteness.riza,
          dahil: includedNotes,
          disarida_kalan: omittedNotes,
          notsuz_gorev: effectiveNotesWithoutTasks,
          kirpilan: publicItems.filter((item) => item.tur === 'not' && item.kirpildi).length,
          denetim_kesik: noteAuditIncomplete
        },
        hareket: activityCoverage,
        bagimliliklar: dependencyCoverage,
        ...(snapshotConsistent && dependencySnapshotConsistent ? {} : { kesit_tutarli: false }),
        tarihsiz_tamamlanan: undatedDoneCount,
        paket_kesildi: truncated,
        disarida_kalan_kanit: totalOmitted,
        karakter_sayisi: 0
      },
      celiskiler: contradictions,
      sinirlar: {
        kanit_sayisi_en_fazla: maxItems,
        karakter_en_fazla: maxChars,
        not_karakter_en_fazla: limits.maxNoteChars ?? REPORT_EVIDENCE_LIMITS.maxNoteChars
      }
    };

    // Gerçek serileştirilmiş uzunluğu basamak artışı dâhil sabit noktaya yakınsa.
    let serialized = JSON.stringify(pkg);
    for (let attempt = 0; attempt < 8 && pkg.tamlik.karakter_sayisi !== serialized.length; attempt += 1) {
      pkg.tamlik.karakter_sayisi = serialized.length;
      serialized = JSON.stringify(pkg);
    }
    if (pkg.tamlik.karakter_sayisi !== serialized.length) {
      throw new ServerPersistenceError('MUTATION_FAILED', 'Kanıt paketi serileştirilmiş karakter sayısı tutarlılaştırılamadı.');
    }
    return { pkg, notes: internalNotes, serializedLength: serialized.length };
  };

  const buildForPrefix = (keepCount, extra = []) => assemble(
    retainedDroppable.slice(0, keepCount),
    droppedByItemCap + (retainedDroppable.length - keepCount),
    extra
  );

  let kept = retainedDroppable.length;
  let built = buildForPrefix(kept);

  // Serileştirilmiş boyut karakter sınırını aşıyorsa sığan EN UZUN öncelikli öneki ikili aramayla bul.
  if (built.serializedLength > maxChars) {
    const emptyBuilt = buildForPrefix(0);
    if (emptyBuilt.serializedLength > maxChars) {
      throw new ToolError(TOOL_ERROR_CODES.LIMIT_EXCEEDED, {
        message: 'Yapılandırılan karakter sınırı zorunlu çekirdek kanıt paketini barındırmaya yetmiyor.'
      });
    }
    let low = 0;
    let high = retainedDroppable.length;
    let best = emptyBuilt;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = buildForPrefix(mid);
      if (candidate.serializedLength <= maxChars) {
        low = mid;
        best = candidate;
      } else {
        high = mid - 1;
      }
    }
    built = best;
    kept = low;
  }

  const extra = [];
  let fitted = [];
  for (const metrics of [trailingMetrics, breakdownMetrics]) {
    if (!metrics.length) continue;
    extra.push(...metrics);
    const extended = buildForPrefix(kept, extra);
    if (extended.pkg.kanitlar.length <= maxItems && extended.serializedLength <= maxChars) {
      built = extended;
      fitted = [...extra];
    }
  }

  if (built.pkg.kanitlar.length > maxItems || built.serializedLength > maxChars) {
    throw new ToolError(TOOL_ERROR_CODES.LIMIT_EXCEEDED, {
      message: 'Kanıt paketi yapılandırılan boyut sınırlarına sığdırılamadı.'
    });
  }

  // Sunucu grafiklerinin ölçüleri yazara gitmez; kanıt sayısı sınırından pay almaz. Karakter sınırına sığmayan grafiğin
  // ölçüleri bütün olarak dışarıda kalır, ötekiler eklenir. Proje kırılımının ayrıntısı yalnızca kırılımla birlikte anlamlıdır.
  for (const metrics of [fitted.includes(breakdownMetrics[0]) ? breakdownDetails : [], ...chartMetrics]) {
    if (!metrics.length) continue;
    const extended = buildForPrefix(kept, [...fitted, ...metrics]);
    if (extended.serializedLength > maxChars) continue;
    built = extended;
    fitted = [...fitted, ...metrics];
  }

  return { evidencePackage: built.pkg, notes: built.notes };
}

/**
 * Yetkili yönetici raporu kanıt paketini (`4i-kanit-1`) kurar.
 *
 * Döndürülen `{ evidencePackage, serverContext }` ikilisi bilinçli olarak ayrıdır:
 * `evidencePackage` yalnızca yetkili kanıtları ve kapsam/tamlık açıklamalarını içerir;
 * `Sicil`, `authorizationEpoch` ve proje erişim kararları `serverContext` içinde sunucuda kalır.
 *
 * @param {object} params - İstek ve yürütme bağımlılıkları.
 * @returns {Promise<{ evidencePackage: object, serverContext: object }>} Kanıt paketi ve sunucu bağlamı.
 */
export async function buildExecutiveReportEvidence({
  request,
  sicil = null,
  now = new Date(),
  today = null,
  signal = null,
  limits = REPORT_EVIDENCE_LIMITS,
  studioTeamSelectors = false,
  componentMeasures = false,
  comparisons = [],
  detectAdditions = false,
  toolLimits = {},
  getPool,
  loadAuthorization,
  gate,
  clock = () => performance.now()
}) {
  // Önceden iptal edilmiş istek hiçbir doğrulama, kimlik veya SQL okuması başlatmaz.
  signal?.throwIfAborted?.();

  // 1. Önce veri anını doğrula ve rapor isteğini (dönem, karşılaştırma, kapsam biçimi, rıza) SQL'e gitmeden doğrula.
  const effectiveLimits = clampReportLimits(limits);
  const cutOffDate = normalizeReportNow(now);
  const cutOffMs = cutOffDate.getTime();
  const snapshotDay = businessDate(cutOffDate);
  const resolvedToday = today ?? snapshotDay;
  const normalizedRequest = validateExecutiveReportRequest(request, { now: cutOffDate, today: resolvedToday, studioTeamSelectors });
  const veriAni = formatIstanbulTimestamp(cutOffDate);
  const consentAtStart = normalizedRequest.notlar;

  const effectiveToolLimits = { ...TOOL_LIMITS, maxToolPhaseMs: REPORT_EVIDENCE_TIMEOUT_MS, ...toolLimits };
  const deadline = createAiDeadline({
    timeoutMs: effectiveToolLimits.maxToolPhaseMs,
    parentSignal: signal,
    now: clock
  });
  const effectiveSignal = deadline.signal;

  // Geçici tamponlar iptal veya yetki hatasında temizlenecektir.
  let taskFactsResult = null;
  let noteCollection = null;

  try {
    effectiveSignal.throwIfAborted();
    // 2. Güvenilir oturum kimliğini yalnızca sunucu oturum sağlayıcısından çöz; bekleme iptal/süre sınırına duyarlıdır.
    const trustedSicil = await raceWithAbort(() => getTrustedCurrentSicil(), effectiveSignal);
    effectiveSignal.throwIfAborted();
    if (!Number.isSafeInteger(trustedSicil) || trustedSicil <= 0) {
      throw new ServerPersistenceError('UNAUTHORIZED', 'Geçerli oturum kimliği doğrulanamadı.');
    }
    if (sicil != null && Number(sicil) !== trustedSicil) {
      throw new ServerPersistenceError('UNAUTHORIZED', 'Oturum kimliği ile uyuşmayan Sicil parametresi reddedildi.');
    }

    const turn = createToolTurnContext({
      sicil: trustedSicil,
      now: cutOffDate,
      limits: effectiveToolLimits,
      clock,
      ...(getPool ? { getPool } : {}),
      ...(loadAuthorization ? { loadAuthorization } : {}),
      ...(gate ? { gate } : {})
    });

    turn.beginRound();
    const { auth, scope } = await turn.authorization(effectiveSignal);
    const initialEpoch = turn.authorizationEpoch();

    // 3. İstenen kapsamı yetkili sınırlar içinde çöz (yetkisiz kapsam kapalı reddedilir).
    const resolvedScope = await resolveAuthorizedScope({
      turn,
      auth,
      scope,
      signal: effectiveSignal,
      normalizedRequest,
      studioTeamSelectors
    });
    effectiveSignal.throwIfAborted();

    // 4. Kapsamdaki yetkili görev olgularını seçili sorumlu kümesi ve oluşturma kesiti SQL sınırından ÖNCE uygulanarak oku.
    const needsAssignees = comparisons.includes('birim') || resolvedScope.allowedAssigneeSicils != null || ['kisi', 'ekip', 'birim', 'mudurluk', 'direktorluk'].includes(resolvedScope.tur);
    const selectedAssigneeList = resolvedScope.allowedAssigneeSicils ? [...resolvedScope.allowedAssigneeSicils] : [];
    const teamRosterLimit = resolvedScope.assigneeMode === 'team'
      ? Math.min(REPORT_SCOPE_ROSTER_MAX_ROWS, Math.max(REPORT_ROSTER_MIN_ROWS, selectedAssigneeList.length + 1))
      : 0;
    const taskScope = {
      projectId: resolvedScope.projectIds.length === 1 ? resolvedScope.projectIds[0] : null,
      projectIds: resolvedScope.projectIds.length > 1 ? resolvedScope.projectIds : [],
      assigneeMode: resolvedScope.assigneeMode,
      personSicil: resolvedScope.personSicil,
      teamLevel: resolvedScope.teamLevel,
      assigneeSicils: selectedAssigneeList
    };
    taskFactsResult = await turn.sql(effectiveSignal, (executor) => readTaskFacts(executor, scope, {
      ...taskScope,
      // `notlar: haric` iken MR_Tasks.Description üzerinde PATINDEX taraması çalıştırılmaz.
      includeHasDescription: consentAtStart === 'dahil',
      withAssignees: needsAssignees,
      rosterRows: teamRosterLimit,
      today: snapshotDay,
      cutOffUtc: cutOffDate,
      maxRows: effectiveToolLimits.maxAnalyzedTasks
    }));
    effectiveSignal.throwIfAborted();

    // Veri kesiti (veri_ani) sonrasındaki oluşturmaları dışla; kesit sonrası güncellenen satırları işaretle.
    const dedupedTasks = new Map();
    let postCutoffModifiedCount = 0;
    for (const fact of taskFactsResult.facts) {
      if (fact.createdAt && Date.parse(fact.createdAt) > cutOffMs) continue;
      if (resolvedScope.allowedAssigneeSicils) {
        const assignees = taskFactsResult.assignees.get(fact.id) || [];
        const hasAuthorizedMember = assignees.some((person) => (
          person.identityVisible
          && person.sicil != null
          && resolvedScope.allowedAssigneeSicils.has(Number(person.sicil))
        ));
        if (!hasAuthorizedMember) continue;
      }
      if (!dedupedTasks.has(fact.id)) {
        const modifiedAfterCutoff = Boolean(fact.updatedAt && Date.parse(fact.updatedAt) > cutOffMs);
        if (modifiedAfterCutoff) postCutoffModifiedCount += 1;
        // Gelecek tarihli ActualFinish "tarihsiz tamamlanan" sayılmaz; ham değer ayrı korunur.
        const rawActualFinish = fact.actualFinish || null;
        const futureActualFinish = Boolean(rawActualFinish && rawActualFinish > snapshotDay);
        const effectiveActualFinish = rawActualFinish && !futureActualFinish
          && !(modifiedAfterCutoff && rawActualFinish === snapshotDay)
          ? rawActualFinish
          : null;
        dedupedTasks.set(fact.id, {
          ...fact,
          actualFinish: effectiveActualFinish,
          _rawActualFinish: rawActualFinish,
          _futureActualFinish: futureActualFinish,
          _postCutoffModified: modifiedAfterCutoff
        });
      }
    }
    // Kanıt özeti satırların geliş sırasına bağlı kalamaz: aynı veri her okumada bayt düzeyinde aynı paketi verir.
    const visibleTasks = [...dedupedTasks.values()].sort((left, right) => compareAscii(left.id, right.id));
    const taskById = new Map(visibleTasks.map((task) => [task.id, task]));

    // Açık proje seçiminde görevsiz yetkili projeler de korunur; proje dışı kapsamlarda yalnızca görev projeleri alınır.
    const relevantProjectRows = resolvedScope.projectIds.length > 0
      ? resolvedScope.resolvedProjects
      : (() => {
        const taskProjectIds = new Set(visibleTasks.map((task) => task.projectId));
        return taskFactsResult.projects.filter((row) => taskProjectIds.has(canonicalActualId(row.ProjectId)));
      })();
    const projects = projectIndex(relevantProjectRows.map((row) => ({
      ...row,
      ProjectName: typeof row.ProjectName === 'string' ? row.ProjectName.normalize('NFC') : row.ProjectName,
      ProjectCode: typeof row.ProjectCode === 'string' ? row.ProjectCode.normalize('NFC') : row.ProjectCode
    })));
    const effectiveScopeSummary = resolvedScope.scopeSummary
      || describeTaskScope(relevantProjectRows, { emptyComplete: scope.isAdmin || [...scope.projects.values()].every((entry) => entry.accessLevel === 'FULL' || entry.readGrant) });
    const requestedProjectIdSet = new Set(resolvedScope.projectIds);

    // Yeniden doğrulama: raporun kapsamına veri anından sonra yeni görev açıldı mı? Kişi, birim ve tümü raporlarının
    // kapsamı projelerle sınırlı değildir; raporda henüz geçmeyen projedeki görev de sayılır. Kanıt bundan etkilenmez.
    const hasAdditions = detectAdditions
      && (await turn.sql(effectiveSignal, (executor) => readTaskFacts(executor, scope, {
        ...taskScope, createdAfterUtc: cutOffDate, includeHasDescription: false, today: snapshotDay, maxRows: 1
      }))).facts.length > 0;

    // 5. Dönem hareket özetini tek sınırlı toplu sorguyla oku (ham not/JSON metni dönmez; silinen görevler dâhil tekilleştirilir).
    const periodActivityAgg = await turn.sql(effectiveSignal, (executor) => readReportActivitySummary(
      executor,
      scope,
      {
        from: normalizedRequest.donem.baslangic,
        to: normalizedRequest.donem.bitis,
        projectIds: resolvedScope.projectIds,
        assigneeSicils: selectedAssigneeList,
        cutOffUtc: cutOffDate,
        analyzedActivityLimit: effectiveToolLimits.maxAnalyzedActivities
      }
    ));
    effectiveSignal.throwIfAborted();

    const activeTaskIds = new Set();
    const activeTaskLastDay = new Map();
    const auditCompletedInPeriodIds = new Set();
    const auditCompletedDayByTaskId = new Map();
    const auditCompletedProjectByTaskId = new Map();
    const movedOutCompletedInPeriod = new Map();
    const cappedOutCompletedInPeriod = new Map();
    const lastReopenAtByTaskId = new Map();
    const lastTargetFinishChangeByTaskId = new Map();
    const activityLiveTasksForRevalidation = new Map();
    let activityAssigneeDiverged = false;

    const recordLatestAuditEvent = (map, taskId, occurredIso, auditId = null) => {
      if (!taskId || !occurredIso) return;
      const nextMs = Date.parse(occurredIso);
      if (!Number.isFinite(nextMs)) return;
      const nextAuditId = auditId !== null && auditId !== undefined && auditId !== '' && Number.isFinite(Number(auditId))
        ? Number(auditId)
        : null;
      const prev = map.get(taskId);
      if (!prev) {
        map.set(taskId, { occurredAt: occurredIso, auditId: nextAuditId });
        return;
      }
      const prevMs = Date.parse(prev.occurredAt);
      if (nextMs > prevMs || (nextMs === prevMs && nextAuditId != null && (prev.auditId == null || nextAuditId > prev.auditId))) {
        map.set(taskId, { occurredAt: occurredIso, auditId: nextAuditId });
      }
    };

    const hasCompletionAuditByTaskId = new Set();
    for (const transition of taskFactsResult.taskAuditTransitions || []) {
      if (!transition?.taskId) continue;
      if (transition.lastCompletedAuditAt) hasCompletionAuditByTaskId.add(transition.taskId);
      if (transition.lastReopenAt) {
        recordLatestAuditEvent(lastReopenAtByTaskId, transition.taskId, transition.lastReopenAt, transition.lastReopenAuditId);
      }
      if (transition.lastTargetFinishChangeAt) {
        recordLatestAuditEvent(lastTargetFinishChangeByTaskId, transition.taskId, transition.lastTargetFinishChangeAt, transition.lastTargetFinishChangeAuditId);
      }
    }

    const registerRevalidationTask = (taskId, projectId) => {
      if (!taskId || !projectId) return;
      const existing = activityLiveTasksForRevalidation.get(taskId);
      if (existing && existing !== projectId) {
        throw new ServerPersistenceError(
          'AUTHORIZATION_CHANGED',
          'Kanıt toplama sırasında görev proje bağı çelişkili gözlendiği için kanıt paketi geçersiz kılındı.'
        );
      }
      activityLiveTasksForRevalidation.set(taskId, projectId);
    };

    for (const ref of periodActivityAgg.liveTasks || []) {
      if (!ref?.taskId) continue;
      registerRevalidationTask(ref.taskId, ref.projectId);
      recordLatestAuditEvent(lastReopenAtByTaskId, ref.taskId, ref.lastReopenAt, ref.lastReopenAuditId);
      if (!taskById.has(ref.taskId)) {
        // Proje kapsamlı raporda seçili projeden yetkili başka projeye taşınan canlı görevler ayrışma değildir.
        const movedOutOfSelectedProjects = resolvedScope.projectIds.length > 0
          && Boolean(ref.projectId)
          && !requestedProjectIdSet.has(ref.projectId);
        const movedOutProjectCompletion = movedOutOfSelectedProjects
          && ref.completedInPeriod
          && Boolean(ref.completedProjectId && requestedProjectIdSet.has(ref.completedProjectId));
        if (movedOutProjectCompletion) {
          movedOutCompletedInPeriod.set(ref.taskId, ref.completedProjectId);
        } else if (!movedOutOfSelectedProjects && taskFactsResult.truncated) {
          // Görev-olgu okuması satır sınırına takıldıysa denetimden bilinen tamamlama düşürülmez.
          const attributedProjectId = ref.completedProjectId || ref.projectId || null;
          const withinSelectedProjects = resolvedScope.projectIds.length === 0
            || Boolean(attributedProjectId && requestedProjectIdSet.has(attributedProjectId));
          if (ref.completedInPeriod && withinSelectedProjects) {
            cappedOutCompletedInPeriod.set(ref.taskId, attributedProjectId);
          }
        } else if (!movedOutOfSelectedProjects && !taskFactsResult.truncated) {
          activityAssigneeDiverged = true;
        }
        continue;
      }
      activeTaskIds.add(ref.taskId);
      if (ref.lastActivityDay) {
        const prev = activeTaskLastDay.get(ref.taskId);
        if (!prev || ref.lastActivityDay > prev) activeTaskLastDay.set(ref.taskId, ref.lastActivityDay);
      }
      if (ref.completedInPeriod) {
        auditCompletedInPeriodIds.add(ref.taskId);
        if (ref.completedInPeriodDay) {
          const prevDay = auditCompletedDayByTaskId.get(ref.taskId);
          if (!prevDay || ref.completedInPeriodDay > prevDay) {
            auditCompletedDayByTaskId.set(ref.taskId, ref.completedInPeriodDay);
          }
        }
        if (ref.completedProjectId) {
          auditCompletedProjectByTaskId.set(ref.taskId, ref.completedProjectId);
        }
      }
    }

    const periodActivitySummary = {
      events: periodActivityAgg.events,
      tasks: periodActivityAgg.tasks,
      completed: periodActivityAgg.completed,
      deletedCompleted: periodActivityAgg.deletedCompleted || 0,
      created: periodActivityAgg.created,
      deleted: periodActivityAgg.deleted,
      reopened: periodActivityAgg.reopened,
      updatedOnly: periodActivityAgg.updatedOnly
    };

    // Karşılaştırma dönemi istendiyse yeniden açılmış, taşınmış ve silinmiş tarihsel tamamlamaları yakalamak için hareket özeti de okunur.
    const auditCompletedInComparisonIds = new Set();
    const movedOutCompletedInComparison = new Set();
    const cappedOutCompletedInComparison = new Set();
    let comparisonDeletedCompleted = 0;
    let comparisonActivityDiverged = false;
    let compActivityAgg = null;
    if (normalizedRequest.karsilastirma !== 'yok' && normalizedRequest.karsilastirma_donemi) {
      compActivityAgg = await turn.sql(effectiveSignal, (executor) => readReportActivitySummary(
        executor,
        scope,
        {
          from: normalizedRequest.karsilastirma_donemi.baslangic,
          to: normalizedRequest.karsilastirma_donemi.bitis,
          projectIds: resolvedScope.projectIds,
          assigneeSicils: selectedAssigneeList,
          cutOffUtc: cutOffDate,
          analyzedActivityLimit: effectiveToolLimits.maxAnalyzedActivities
        }
      ));
      effectiveSignal.throwIfAborted();
      comparisonDeletedCompleted = compActivityAgg.deletedCompleted || 0;
      for (const ref of compActivityAgg.liveTasks || []) {
        if (!ref?.taskId) continue;
        registerRevalidationTask(ref.taskId, ref.projectId);
        recordLatestAuditEvent(lastReopenAtByTaskId, ref.taskId, ref.lastReopenAt, ref.lastReopenAuditId);
        if (!taskById.has(ref.taskId)) {
          const movedOutOfSelectedProjects = resolvedScope.projectIds.length > 0
            && Boolean(ref.projectId)
            && !requestedProjectIdSet.has(ref.projectId);
          const movedOutProjectCompletion = movedOutOfSelectedProjects
            && ref.completedInPeriod
            && Boolean(ref.completedProjectId && requestedProjectIdSet.has(ref.completedProjectId));
          if (movedOutProjectCompletion) {
            movedOutCompletedInComparison.add(ref.taskId);
          } else if (!movedOutOfSelectedProjects && taskFactsResult.truncated) {
            const attributedProjectId = ref.completedProjectId || ref.projectId || null;
            const withinSelectedProjects = resolvedScope.projectIds.length === 0
              || Boolean(attributedProjectId && requestedProjectIdSet.has(attributedProjectId));
            if (ref.completedInPeriod && withinSelectedProjects) {
              cappedOutCompletedInComparison.add(ref.taskId);
            }
          } else if (!movedOutOfSelectedProjects && !taskFactsResult.truncated) {
            comparisonActivityDiverged = true;
          }
          continue;
        }
        if (ref.completedInPeriod) {
          auditCompletedInComparisonIds.add(ref.taskId);
        }
      }
    }

    // Kesit sonrası silme, seçili projeden çıkma veya hareket okumasında gözlenen kesit sonrası silme anlık görüntüyü kısmi kılar.
    const hasPostCutoffScopeLoss = Boolean(
      taskFactsResult.hasPostCutoffDeletion
      || taskFactsResult.hasPostCutoffScopeMove
      || periodActivityAgg.hasPostCutoffDeletion
      || compActivityAgg?.hasPostCutoffDeletion
    );
    const rosterTruncated = taskFactsResult.roster?.truncated === true;
    const factsComplete = !taskFactsResult.truncated && !rosterTruncated;

    // 6. Bağımlılıkları YALNIZCA FULL erişimli projeler için veri kesitiyle tek toplu sorguda oku (READ ve PARTIAL projelerde asla okunmaz).
    const dependencyMap = new Map();
    const fullProjectIds = [...projects.values()]
      .filter((project) => project.accessLevel === 'FULL')
      .map((project) => project.projectId);
    const fullProjectIdSet = new Set(fullProjectIds);
    let dependencyTruncated = false;
    let droppedDependencyEdges = 0;
    let hasPostCutoffDependencyChange = false;
    if (fullProjectIds.length > 0) {
      effectiveSignal.throwIfAborted();
      // Kişi/ekip/örgüt kapsamlarında bağımlılık sorgusu satır sınırından ÖNCE görünür görevlere daraltılır.
      const scopedDependencyTaskIds = resolvedScope.projectIds.length === 0
        ? visibleTasks.filter((task) => fullProjectIdSet.has(task.projectId)).map((task) => task.id)
        : [];
      const depResult = await turn.sql(effectiveSignal, (executor) => readReportDependencies(executor, scope, {
        projectIds: fullProjectIds,
        taskIds: scopedDependencyTaskIds,
        cutOffUtc: cutOffDate,
        maxRows: REPORT_DEPENDENCIES_MAX_ROWS
      }));
      dependencyTruncated = Boolean(depResult.truncated);
      hasPostCutoffDependencyChange = Boolean(depResult.hasPostCutoffChange);
      for (const row of depResult.dependencies || []) {
        const createdMs = row.CreatedAt ? Date.parse(row.CreatedAt) : NaN;
        const updatedMs = row.UpdatedAt ? Date.parse(row.UpdatedAt) : NaN;
        if ((Number.isFinite(createdMs) && createdMs > cutOffMs) || (Number.isFinite(updatedMs) && updatedMs > cutOffMs)) {
          hasPostCutoffDependencyChange = true;
          continue;
        }
        const taskId = canonicalActualId(row.TaskId);
        const predId = canonicalActualId(row.PredecessorTaskId);
        if (!taskId || !predId || !taskById.has(taskId) || !taskById.has(predId)) {
          droppedDependencyEdges += 1;
          continue;
        }
        if (!dependencyMap.has(taskId)) dependencyMap.set(taskId, { oncul: [], ardil: [] });
        if (!dependencyMap.has(predId)) dependencyMap.set(predId, { oncul: [], ardil: [] });
        dependencyMap.get(taskId).oncul.push(predId);
        dependencyMap.get(predId).ardil.push(taskId);
      }
    }
    const snapshotConsistent = postCutoffModifiedCount === 0 && !hasPostCutoffScopeLoss;
    // Kesit sonrası görev güncellemesi veya bağımlılık değişikliği varsa silinmiş/değişmiş bağlantılar tarihsel olarak
    // kanıtlanamayacağından bağımlılık kapsamı eksiksiz (`complete`) bildirilmez.
    const dependencyCoverage = (
      dependencyTruncated
      || droppedDependencyEdges > 0
      || hasPostCutoffDependencyChange
      || postCutoffModifiedCount > 0
      || Boolean(taskFactsResult.truncated)
      || rosterTruncated
      || hasPostCutoffScopeLoss
      || fullProjectIds.length < projects.size
      || !effectiveScopeSummary.completeProjectView
    )
      ? 'partial'
      : 'complete';

    // 7. Dönemde tamamlanan görev kimlikleri: denetim tamamlama geçişi varsa dönem ataması yalnızca denetim olayından gelir;
    // denetim tamamlama kaydı olmayan görevlerde gerçekleşen bitiş yedek olarak kullanılır (karşılaştırma seçiminden bağımsız).
    const completedInPeriodIds = new Set();
    for (const task of visibleTasks) {
      const doneByActualFinish = !task._postCutoffModified
        && !hasCompletionAuditByTaskId.has(task.id)
        && task.status === 'done'
        && Boolean(task.actualFinish)
        && task.actualFinish >= normalizedRequest.donem.baslangic
        && task.actualFinish <= normalizedRequest.donem.bitis;
      if (doneByActualFinish || auditCompletedInPeriodIds.has(task.id)) {
        completedInPeriodIds.add(task.id);
      }
    }

    // Görevleri 3 katmanlı belirlenimci öncelik sırasıyla sırala (kesit günü üzerinden).
    const prioritizedTasks = prioritizeTasks({
      tasks: visibleTasks,
      period: normalizedRequest.donem,
      today: snapshotDay,
      activeTaskIds,
      activeTaskLastDay,
      auditCompletedDayByTaskId,
      completedInPeriodIds,
      dependencyMap
    });

    // 7b. 4I-D anlatı görev seçimi YALNIZCA ayrıntılı anlatı kanıtını (görev ve not) daraltır; toplu ölçüler,
    // türetimler, tablolar ve grafik aşağıda bütün yetkili görünür görevlerden hesaplanmaya devam eder.
    // Hedef tarihi geçmiş yüksek/kritik açık görevler seçimden bağımsız olarak anlatı kanıtında kalır.
    const taskSelection = normalizedRequest.gorev_secimi ?? null;
    const selectionFlags = (task) => ({
      priority: task._postCutoffModified ? null : task.priority,
      completedInPeriod: task._completedInPeriod === true,
      open: !task._postCutoffModified && task.status !== 'done',
      overdue: task._overdue === true,
      dueSoon: task._dueSoon === true,
      milestone: !task._postCutoffModified && task.milestone === true
    });
    let selectionMatched = prioritizedTasks.length;
    let selectionRiskFloor = 0;
    const narrativeTasks = taskSelection
      ? prioritizedTasks.filter((task) => {
        const flags = selectionFlags(task);
        if (matchesReportTaskSelection(flags, taskSelection)) return true;
        if (isReportTaskRiskFloor(flags)) {
          selectionRiskFloor += 1;
          return true;
        }
        return false;
      })
      : prioritizedTasks;
    if (taskSelection) selectionMatched = narrativeTasks.length - selectionRiskFloor;
    const taskSelectionSummary = taskSelection
      ? Object.freeze({
        oncelik: taskSelection.oncelik,
        odaklar: [...taskSelection.odaklar],
        kapsamdaki_gorev: prioritizedTasks.length,
        secime_uyan: selectionMatched,
        risk_tabani: selectionRiskFloor,
        secim_disi: prioritizedTasks.length - narrativeTasks.length
      })
      : null;

    const floorTasks = taskSelection ? narrativeTasks.filter((task) => isReportTaskRiskFloor(selectionFlags(task))) : [];
    const floorTaskIds = new Set(floorTasks.map((task) => task.id));
    const orderedNarrativeTasks = taskSelection
      ? [...floorTasks, ...narrativeTasks.filter((task) => !floorTaskIds.has(task.id))]
      : narrativeTasks;

    // 8. Açık `notlar: dahil` rızası varsa zengin görev notlarını ve MR_AuditLog sürümlerini oku.
    noteCollection = await collectReportNotes({
      turn,
      scope,
      signal: effectiveSignal,
      consent: consentAtStart,
      prioritizedTasks: orderedNarrativeTasks,
      period: normalizedRequest.donem,
      cutOffUtc: cutOffDate,
      factsTruncated: !factsComplete || hasPostCutoffScopeLoss,
      limits: effectiveLimits
    });
    effectiveSignal.throwIfAborted();

    // 9. Dönem ve anlık ölçüleri doğru payda, kesiklik, tarihsel proje kapsamı ve zaman kökeniyle hesapla.
    // Paket genelinde (kapsam, ölçü kırılımı, görev ve notlar) aynı proje her yerde aynı ayrıştırılmış etiketi taşır.
    const allPackageProjects = new Map(projects);
    const registerPackageProject = (projectId, contrib = null) => {
      if (!projectId || allPackageProjects.has(projectId)) return;
      allPackageProjects.set(projectId, {
        projectId,
        code: contrib?.code ? dataText(contrib.code.normalize('NFC'), 60) : null,
        name: contrib?.name ? dataText(contrib.name.normalize('NFC'), 160) : null
      });
    };
    for (const proj of periodActivityAgg?.contributingProjects || []) registerPackageProject(proj?.projectId, proj);
    for (const proj of compActivityAgg?.contributingProjects || []) registerPackageProject(proj?.projectId, proj);
    for (const projectId of resolvedScope.projectIds) registerPackageProject(projectId);
    for (const projectId of movedOutCompletedInPeriod.values()) registerPackageProject(projectId);
    for (const projectId of cappedOutCompletedInPeriod.values()) registerPackageProject(projectId);
    for (const projectId of auditCompletedProjectByTaskId.values()) registerPackageProject(projectId);
    for (const task of prioritizedTasks) registerPackageProject(task.projectId);
    for (const version of noteCollection.versions || []) registerPackageProject(version.projectId);
    const packageProjectLabels = buildModelSafeProjectLabels([...allPackageProjects.keys()], allPackageProjects);
    const projectLabelOf = (projectId) => packageProjectLabels.get(projectId) || 'PRJ-ADSIZ';

    const scopeCodes = resolvedScope.projectIds.length > 0
      ? [...new Set(resolvedScope.projectIds)].map((id) => projectLabelOf(id))
      : [...projects.values()].map((project) => projectLabelOf(project.projectId)).sort(compareAscii);

    const buildPeriodScopeCodes = (contributingProjects) => {
      if (resolvedScope.projectIds.length > 0) return scopeCodes;
      const codeSet = new Set(scopeCodes);
      for (const proj of contributingProjects || []) {
        if (proj?.projectId) codeSet.add(projectLabelOf(proj.projectId));
      }
      return [...codeSet].sort(compareAscii);
    };
    // Hareket ve dönem tamamlanma kanıtları, silinen/taşınan görevlerin katkıda bulunduğu yetkili projeleri de yansıtır.
    const activityScopeCodes = buildPeriodScopeCodes(periodActivityAgg.contributingProjects);
    const comparisonScopeCodes = buildPeriodScopeCodes(compActivityAgg?.contributingProjects);

    const isProjectFullyReadable = (projectId) => {
      if (scope.isAdmin) return true;
      const access = projectAccess(scope, projectId);
      return Boolean(access?.accessLevel === 'FULL' || access?.readGrant);
    };
    const reportContributingComplete = (periodActivityAgg.contributingProjects || [])
      .every((proj) => !proj?.projectId || isProjectFullyReadable(proj.projectId));
    const comparisonContributingComplete = (compActivityAgg?.contributingProjects || [])
      .every((proj) => !proj?.projectId || isProjectFullyReadable(proj.projectId));

    const snapshotCompleteness = effectiveScopeSummary.completeProjectView && factsComplete && snapshotConsistent ? 'complete' : 'partial';
    const reportPeriodCompleteness = (
      effectiveScopeSummary.completeProjectView
      && reportContributingComplete
      && factsComplete
      && snapshotConsistent
      && !activityAssigneeDiverged
    ) ? 'complete' : 'partial';
    const comparisonPeriodCompleteness = (
      effectiveScopeSummary.completeProjectView
      && comparisonContributingComplete
      && factsComplete
      && snapshotConsistent
      && !comparisonActivityDiverged
    ) ? 'complete' : 'partial';
    const activityCoverage = (
      effectiveScopeSummary.completeProjectView
      && reportContributingComplete
      && !activityAssigneeDiverged
    ) ? 'complete' : 'partial';

    const completedInPeriodTasks = visibleTasks.filter((task) => completedInPeriodIds.has(task.id));
    const totalCompletedInPeriod = completedInPeriodTasks.length
      + movedOutCompletedInPeriod.size
      + cappedOutCompletedInPeriod.size
      + periodActivitySummary.deletedCompleted;
    // Kesit sonrası değiştirilen görevlerin canlı durumu kesit anını yansıtmaz; anlık sayımlardan dışlanır.
    const snapshotConsistentTasks = visibleTasks.filter((task) => !task._postCutoffModified);
    const openTasks = snapshotConsistentTasks.filter((task) => task.status !== 'done');
    const overdueTasks = openTasks.filter((task) => isOverdue(task, snapshotDay));
    const dueSoonTasks = openTasks.filter((task) => isDueWithin(task, snapshotDay, 7));
    // Son kabul kapısı: açık görevlerin termin durumuna göre bölüntüsü (geciken + 7 gün içinde terminli + diğer = açık).
    // Diğer açık görevler, gecikmemiş ve 7 gün içinde terminli olmayan (terminsiz dâhil) açık görevlerdir; tümleyen
    // olarak aynı anlık kümeden sayılır, bu yüzden üç parça her zaman açık görev sayısını tamamlar.
    const overdueOrDueSoon = new Set([...overdueTasks, ...dueSoonTasks]);
    const otherOpenTasks = openTasks.filter((task) => !overdueOrDueSoon.has(task));
    const undatedDoneCount = (!factsComplete || !snapshotConsistent)
      ? null
      : snapshotConsistentTasks.filter((task) => task.status === 'done' && !task._rawActualFinish).length;

    const targetPersonLabel = resolvedScope.tur === 'kisi'
      ? (clampModelSafeLabel(resolvedScope.targetPerson?.name, REPORT_REQUEST_LIMITS.maxIdentifierLength) || 'secili_kisi')
      : null;

    const buildScopeQualifier = (codes) => {
      if (resolvedScope.tur === 'kisi') {
        return { sorumlu: targetPersonLabel };
      }
      if (resolvedScope.tur === 'ekip') {
        return { ekip: resolvedScope.teamLabel, ...(codes.length ? { kapsam: codes } : {}) };
      }
      if (ORG_LEVEL_META[resolvedScope.tur]) {
        return { [resolvedScope.tur]: resolvedScope.orgUnitLabel, ...(codes.length ? { kapsam: codes } : {}) };
      }
      return { kapsam: codes };
    };
    const commonScopeFields = buildScopeQualifier(scopeCodes);
    const activityScopeFields = buildScopeQualifier(activityScopeCodes);
    const comparisonScopeFields = buildScopeQualifier(comparisonScopeCodes);

    // Dönem toplamı ve hareket ölçüsü ardışık kanıt kimlikleri alır. DOCX, tek projeli kapsamda
    // niteleyicileri aynı olan toplamı ve proje satırını ayırmak için bu çekirdek çifti kullanır.
    const coreMetrics = [
      {
        _metricKey: 'period_completed',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'tamamlanan',
        deger: totalCompletedInPeriod,
        ...activityScopeFields,
        donem: { baslangic: normalizedRequest.donem.baslangic, bitis: normalizedRequest.donem.bitis },
        tamlik: reportPeriodCompleteness
      },
      {
        _metricKey: 'period_activity',
        tur: 'olcu',
        kaynak: 'rota_activity_search',
        olcu: 'hareket',
        deger: periodActivitySummary.events,
        ...activityScopeFields,
        donem: { baslangic: normalizedRequest.donem.baslangic, bitis: normalizedRequest.donem.bitis },
        kayit_kapsami: activityCoverage,
        tamlik: activityCoverage
      },
      {
        _metricKey: 'snapshot_open',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'acik',
        deger: openTasks.length,
        ...commonScopeFields,
        veri_ani: veriAni,
        tamlik: snapshotCompleteness
      },
      {
        _metricKey: 'snapshot_overdue',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'geciken',
        deger: overdueTasks.length,
        ...commonScopeFields,
        veri_ani: veriAni,
        tamlik: snapshotCompleteness
      },
      {
        _metricKey: 'snapshot_due_7',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'yaklasan_7_gun',
        deger: dueSoonTasks.length,
        ...commonScopeFields,
        veri_ani: veriAni,
        tamlik: snapshotCompleteness
      },
      {
        _metricKey: 'snapshot_undated_done',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'history.undatedDone',
        deger: undatedDoneCount,
        ...commonScopeFields,
        veri_ani: veriAni,
        kayit_kapsami: undatedDoneCount === null ? 'unknown' : snapshotCompleteness,
        tamlik: snapshotCompleteness
      }
    ];

    // Akıllı bileşenler açıkken yer varsa paketin sonuna eklenen anlık ölçü (mevcut kanıt kimlikleri değişmez):
    // geciken ve yedi gün içinde vadesi gelen görevlerle birlikte açık görevleri birbirini dışlayan üç parçaya ayırır.
    // Bileşensiz raporlarda paket önceki sürümle bayt düzeyinde aynı kalır; ölçü yalnızca grafik önerisini dayandırır.
    const trailingMetrics = !componentMeasures ? [] : [
      {
        _metricKey: 'snapshot_open_other',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'acik_diger',
        deger: otherOpenTasks.length,
        ...commonScopeFields,
        veri_ani: veriAni,
        tamlik: snapshotCompleteness
      }
    ];

    // Karşılaştırma dönemi istendiyse karşılaştırma dönemi tamamlanma ölçüsünü aynı yetkili nüfus ve tekilleştirme kuralıyla hesapla.
    let comparisonCompletedCount = null;
    const comparisonCompletedIds = new Set();
    if (normalizedRequest.karsilastirma !== 'yok' && normalizedRequest.karsilastirma_donemi) {
      const comp = normalizedRequest.karsilastirma_donemi;
      for (const task of visibleTasks) {
        const doneByActualFinish = !task._postCutoffModified
          && !hasCompletionAuditByTaskId.has(task.id)
          && task.status === 'done'
          && Boolean(task.actualFinish)
          && task.actualFinish >= comp.baslangic
          && task.actualFinish <= comp.bitis;
        if (doneByActualFinish || auditCompletedInComparisonIds.has(task.id)) {
          comparisonCompletedIds.add(task.id);
        }
      }
      comparisonCompletedCount = comparisonCompletedIds.size
        + movedOutCompletedInComparison.size
        + cappedOutCompletedInComparison.size
        + comparisonDeletedCompleted;
      coreMetrics.push({
        _metricKey: 'comparison_completed',
        tur: 'olcu',
        kaynak: 'rota_task_analytics',
        olcu: 'tamamlanan',
        deger: comparisonCompletedCount,
        ...comparisonScopeFields,
        donem: { baslangic: comp.baslangic, bitis: comp.bitis },
        tamlik: comparisonPeriodCompleteness
      });
    }

    // Çok projeli kapsamlarda proje bazlı tamamlanan kırılımı ikincil ölçü olarak eklenir.
    // Canlı görev bulunmasa bile yalnızca silinmiş, taşınmış veya olgu sınırında düşmüş tamamlama katkısı olan yetkili projeler de kırılıma dâhil edilir.
    const secondaryMetrics = [];
    const deletedCompletedByProjectId = new Map();
    const contributingProjectById = new Map();
    for (const proj of periodActivityAgg?.contributingProjects || []) {
      if (!proj?.projectId) continue;
      contributingProjectById.set(proj.projectId, proj);
      if (Number(proj.deletedCompleted || 0) > 0) {
        deletedCompletedByProjectId.set(proj.projectId, Number(proj.deletedCompleted || 0));
      }
    }
    const movedOutCompletedByProjectId = new Map();
    for (const projectId of movedOutCompletedInPeriod.values()) {
      if (!projectId) continue;
      movedOutCompletedByProjectId.set(projectId, (movedOutCompletedByProjectId.get(projectId) || 0) + 1);
    }
    for (const projectId of cappedOutCompletedInPeriod.values()) {
      if (!projectId) continue;
      movedOutCompletedByProjectId.set(projectId, (movedOutCompletedByProjectId.get(projectId) || 0) + 1);
    }
    const breakdownProjects = new Map(projects);
    const ensureBreakdownProject = (projectId) => {
      if (!projectId || breakdownProjects.has(projectId)) return;
      const contrib = contributingProjectById.get(projectId);
      breakdownProjects.set(projectId, {
        projectId,
        code: contrib?.code ? dataText(contrib.code, 60) : null,
        name: contrib?.name ? dataText(contrib.name, 160) : null
      });
    };
    for (const projectId of deletedCompletedByProjectId.keys()) ensureBreakdownProject(projectId);
    for (const projectId of movedOutCompletedByProjectId.keys()) ensureBreakdownProject(projectId);
    for (const task of completedInPeriodTasks) {
      const attributedProjectId = auditCompletedProjectByTaskId.get(task.id) || task.projectId;
      ensureBreakdownProject(attributedProjectId);
    }

    if (breakdownProjects.size > 1) {
      const sortedProjects = [...breakdownProjects.values()].sort((a, b) => compareAscii(a.projectId, b.projectId));
      for (const project of sortedProjects) {
        // Denetim tamamlaması farklı bir projede gerçekleştiyse tamamlama kaynak projeye yazılır; taşınmış ve silinmiş tamamlamalar da eklenir.
        const projCompleted = completedInPeriodTasks.filter((task) => {
          const attributedProjectId = auditCompletedProjectByTaskId.get(task.id) || task.projectId;
          return attributedProjectId === project.projectId;
        }).length
          + (movedOutCompletedByProjectId.get(project.projectId) || 0)
          + (deletedCompletedByProjectId.get(project.projectId) || 0);
        const projComplete = isProjectFullyReadable(project.projectId)
          && factsComplete
          && snapshotConsistent
          && !activityAssigneeDiverged;
        const displayCode = projectLabelOf(project.projectId);
        secondaryMetrics.push({
          _metricKey: `project_completed:${project.projectId}`,
          tur: 'olcu',
          kaynak: 'rota_task_analytics',
          olcu: 'tamamlanan',
          deger: projCompleted,
          kapsam: [displayCode],
          ...(resolvedScope.tur === 'kisi' ? { sorumlu: targetPersonLabel } : {}),
          ...(resolvedScope.tur === 'ekip' ? { ekip: resolvedScope.teamLabel } : {}),
          ...(ORG_LEVEL_META[resolvedScope.tur] ? { [resolvedScope.tur]: resolvedScope.orgUnitLabel } : {}),
          donem: { baslangic: normalizedRequest.donem.baslangic, bitis: normalizedRequest.donem.bitis },
          tamlik: projComplete ? 'complete' : 'partial'
        });
      }
    }

    // Son kabul kapısı: çok projeli kapsamda proje bazlı anlık açık ve geciken görev sayıları (yığılmış grafiklerin
    // kategorileri). Yalnızca 2–12 görünür proje varsa ve proje görünürlüğü tam ise kurulur; kısmi görünür projede
    // kırılım bütünü temsil etmez ve hiç eklenmez. Proje kırılımı toplamla aynı ölçü adını taşır; kapsamı tek proje
    // kodudur.
    const breakdownMetrics = [];
    // Yaklaşan ve diğer açık görevlerin proje satırları yalnızca sunucunun kurduğu grafiği dayandırır, yazara gitmez.
    const breakdownDetails = [];
    const snapshotProjects = [...projects.values()].sort((a, b) => compareAscii(a.projectId, b.projectId));
    const projectIds = new Set(snapshotProjects.map((project) => project.projectId));
    if (componentMeasures && snapshotProjects.length > 1 && snapshotProjects.length <= REPORT_SNAPSHOT_BREAKDOWN_MAX_PROJECTS
      && snapshotProjects.every((project) => isProjectFullyReadable(project.projectId))
      // Kırılımın parçaları toplamı karşılamalıdır: projesi listede olmayan açık görev varsa kırılım kurulmaz.
      && openTasks.every((task) => projectIds.has(task.projectId))) {
      const qualifier = {
        ...(resolvedScope.tur === 'kisi' ? { sorumlu: targetPersonLabel } : {}),
        ...(resolvedScope.tur === 'ekip' ? { ekip: resolvedScope.teamLabel } : {}),
        ...(ORG_LEVEL_META[resolvedScope.tur] ? { [resolvedScope.tur]: resolvedScope.orgUnitLabel } : {})
      };
      for (const project of snapshotProjects) {
        const kapsam = [projectLabelOf(project.projectId)];
        const inProject = (task) => task.projectId === project.projectId;
        for (const [target, key, olcu, list] of [
          [breakdownMetrics, 'project_open', 'acik', openTasks], [breakdownMetrics, 'project_overdue', 'geciken', overdueTasks],
          [breakdownDetails, 'project_due_7', 'yaklasan_7_gun', dueSoonTasks], [breakdownDetails, 'project_open_other', 'acik_diger', otherOpenTasks]
        ]) {
          target.push({
            _metricKey: `${key}:${project.projectId}`,
            tur: 'olcu',
            kaynak: 'rota_task_analytics',
            olcu,
            deger: list.filter(inProject).length,
            kapsam,
            ...qualifier,
            veri_ani: veriAni,
            tamlik: snapshotCompleteness
          });
        }
      }
    }

    const completedDay = (task) => (auditCompletedInPeriodIds.has(task.id) ? auditCompletedDayByTaskId.get(task.id) : task.actualFinish);

    // Zaman grafikleri: yeni sorgu yoktur, günler yukarıdaki görevlerin oluşturma, hedef ve tamamlanma günlerinden okunur.
    // Hedefi değişen görev her günde o gün geçerli olan hedefiyle sayılır. Ne zaman bittiği bilinmeyen görev varsa ya da
    // hesap veri anındaki açık ve geciken sayısını, dönem toplamını vermiyorsa (ör. silinmiş görev) o grafiğin ölçüleri eklenmez.
    const chartMetrics = []; // Her grafiğin ölçüleri ayrı listededir.
    const transitions = new Map((taskFactsResult.taskAuditTransitions || []).map((entry) => [entry.taskId, entry]));
    // Sonuç, görev başka projedeyken yazılmış kayıtlar olmadan değişiyorsa o projenin görünürlüğüne de dayanır.
    const sourcesOf = (outcome) => visibleTasks.flatMap((task) => neededFormerProjects(transitions.get(task.id)?.records ?? [], (entry) => outcome(task, entry)));
    const chartOutcomes = new Map();
    const auditDays = new Map();
    const auditDay = (at) => {
      if (at && !auditDays.has(at)) auditDays.set(at, businessDate(new Date(at)));
      return at ? auditDays.get(at) : null;
    };
    if (componentMeasures && snapshotCompleteness === 'complete' && reportPeriodCompleteness === 'complete') {
      const yesterday = addDays(snapshotDay, -1);
      // Görevin denetim kayıtlarından okunan geçmişi. Şimdi açık olan görev yeniden açıldıysa, son kapanışıyla açılışı arasındaki günlerde kapalıydı.
      const historyOf = (task, entry) => {
        const { lastCompletedAuditAt: completedAt, lastReopenAt: reopenedAt, targetFinishHistory = [] } = entry ?? {};
        const done = task.status === 'done';
        const between = !done && completedAt && reopenedAt && Date.parse(completedAt) < Date.parse(reopenedAt);
        return {
          finished: done ? completedDay(task) ?? auditDay(completedAt) : null,
          closed: between ? auditDay(completedAt) : null,
          reopened: between ? auditDay(reopenedAt) : null,
          changes: targetFinishHistory.map(({ at, before }) => ({ changedDay: auditDay(at), before }))
        };
      };
      const openOn = (task, { finished, closed, reopened }, day) => (task.status === 'done' ? finished > day : !closed || day < closed || day >= reopened);
      /** Görev o günün sonunda açık mıydı, açıksa gecikmiş miydi? */
      const stateOn = (task, history, day) => {
        if (task.createdDay > day || !openOn(task, history, day)) return [0, 0];
        const next = history.changes.find(({ changedDay }) => changedDay > day);
        const target = next ? next.before : task.targetFinish;
        return [1, target && target <= (day < yesterday ? day : yesterday) ? 1 : 0];
      };
      const histories = visibleTasks.map((task) => [task, historyOf(task, transitions.get(task.id))]);
      const stock = (day) => histories.reduce(([open, late], [task, history]) => {
        const state = stateOn(task, history, day);
        return [open + state[0], late + state[1]];
      }, [0, 0]);
      const completions = [
        ...completedInPeriodTasks.map(completedDay),
        ...(periodActivityAgg.liveTasks || []).filter((ref) => movedOutCompletedInPeriod.has(ref.taskId) || cappedOutCompletedInPeriod.has(ref.taskId))
          .map((ref) => ref.completedInPeriodDay)
      ];
      const { baslangic } = normalizedRequest.donem;
      const until = (list, day) => list.filter((value) => value && value >= baslangic && value <= day).length;
      const days = reportTrendDays(normalizedRequest.donem, snapshotDay);
      const series = (olcu, scope, start, value) => days.map((day) => ({
        _metricKey: `${olcu}:${day}`, tur: 'olcu', kaynak: 'rota_task_analytics', olcu, deger: value(day), ...scope,
        donem: { baslangic: start ?? day, bitis: day }, tamlik: 'complete'
      }));
      // Termini bir kez gelen görev sonradan ertelense de gelmiş kalır; birikimli eğri geriye düşmez. Her hedef yalnızca
      // geçerli olduğu günlerde (önceki değişiklikten sonrakine kadar) gelebilir.
      const dueDay = (task, { changes }) => {
        let from = task.createdDay > baslangic ? task.createdDay : baslangic;
        for (const { changedDay, before } of [...changes, { changedDay: null, before: task.targetFinish }]) {
          const day = before > from ? before : from;
          if (before >= baslangic && day <= days.at(-1) && (!changedDay || day < changedDay)) return day;
          if (changedDay > from) from = changedDay;
        }
        return null;
      };
      const dueDays = histories.map(([task, history]) => dueDay(task, history));
      const [open, late] = stock(snapshotDay);
      // Bitiş günü bilinmeyen görev son değişikliğinden sonra bitmiş olamaz; ilk günden önce değiştiyse her günde kapalıdır.
      const finishKnown = (task, { finished }) => task.status !== 'done' || Boolean(finished) || auditDay(task.updatedAt) <= days[0];
      if (histories.every(([task, history]) => finishKnown(task, history)) && late === overdueTasks.length && open === openTasks.length) {
        const stocks = new Map(days.map((day) => [day, stock(day)]));
        chartOutcomes.set(REPORT_TREND_MEASURES.acik, (task, entry) => {
          const history = historyOf(task, entry);
          return [finishKnown(task, history), ...[...days, snapshotDay].map((day) => stateOn(task, history, day))];
        });
        chartMetrics.push([
          ...series(REPORT_TREND_MEASURES.acik, commonScopeFields, null, (day) => stocks.get(day)[0]),
          ...series(REPORT_TREND_MEASURES.geciken, commonScopeFields, null, (day) => stocks.get(day)[1])
        ]);
      }
      if (days.length && until(completions, days.at(-1)) === totalCompletedInPeriod) {
        chartOutcomes.set(REPORT_TREND_MEASURES.termin, (task, entry) => {
          const due = [dueDay(task, historyOf(task, entry))];
          return days.map((day) => until(due, day));
        });
        chartMetrics.push([
          ...series(REPORT_TREND_MEASURES.termin, activityScopeFields, baslangic, (day) => until(dueDays, day)),
          ...series(REPORT_TREND_MEASURES.tamamlanan, activityScopeFields, baslangic, (day) => until(completions, day))
        ]);
      }
    }

    if (componentMeasures) {
      chartMetrics.push(reportTimelineTasks(prioritizedTasks, snapshotDay).map((task) => ({
        _metricKey: `timeline:${task.id}`, tur: 'olcu', kaynak: 'rota_task_analytics',
        olcu: task.milestone ? REPORT_TIMELINE_MEASURES.kilometreTasi : REPORT_TIMELINE_MEASURES.gorev,
        baslik: dataText(task.title, 160), deger: daysBetween(snapshotDay, task.targetFinish), ...commonScopeFields, kapsam: [projectLabelOf(task.projectId)],
        donem: { baslangic: snapshotDay, bitis: task.targetFinish }, tamlik: snapshotCompleteness
      })));
    }

    // Yönetici istediyse karşılaştırma tablosunun sayımları; yeni görev okuması yoktur, yalnızca birim boyutu sorumluları ister.
    const comparisonRefs = compActivityAgg?.liveTasks || [];
    const comparedProject = new Map(comparisonRefs.map((ref) => [ref.taskId, ref.completedProjectId]));
    const deletedCompletions = (projectRows = []) => projectRows.flatMap((row) => Array(Number(row?.deletedCompleted || 0)).fill(row.projectId));
    const comparedTasks = comparisonCompletedCount === null ? null : visibleTasks.filter((task) => comparisonCompletedIds.has(task.id));
    // Görünür karakteri kalmayan birim adı boş sayılır.
    const unitPeople = (task) => (taskFactsResult.assignees.get(task.id) || [])
      .filter(({ sicil }) => !resolvedScope.allowedAssigneeSicils || (sicil != null && resolvedScope.allowedAssigneeSicils.has(Number(sicil))))
      .map(({ sicil, unit, department, directorate }) => ({ sicil, path: [directorate, department, unit].map((name) => (name ? dataText(name.normalize('NFC'), 160).trim() : null)) }))
      .filter(({ path }) => path.at(-1));
    const managed = new Set([trustedSicil, ...(auth.scopeIdentities || [])].map(Number));
    // Birimi, kullanıcının kendi ya da yönettiği kişiler dışından, yalnızca görevin projesi açık olduğu için bilinen görevler.
    const projectUnitTaskIds = comparisons.includes('birim')
      ? [...new Set([...openTasks, ...completedInPeriodTasks, ...(comparedTasks ?? [])])].filter((task) => unitPeople(task).some(({ sicil }) => !managed.has(Number(sicil)))).map((task) => task.id) : [];
    const karsilastirmalar = comparisons.length ? reportComparisons({
      boyutlar: comparisons,
      acik: openTasks,
      tamamlanan: completedInPeriodTasks,
      onceki: comparedTasks,
      kayitDisi: [...movedOutCompletedInPeriod.values(), ...cappedOutCompletedInPeriod.values(), ...deletedCompletions(periodActivityAgg.contributingProjects)],
      oncekiKayitDisi: [
        ...comparisonRefs.filter((ref) => movedOutCompletedInComparison.has(ref.taskId) || cappedOutCompletedInComparison.has(ref.taskId)).map((ref) => ref.completedProjectId),
        ...deletedCompletions(compActivityAgg?.contributingProjects)
      ],
      gecikmeGunu: (task) => (isOverdue(task, snapshotDay) ? overdueDays(task, snapshotDay) : 0),
      tamamlanmaGunu: (task) => task.actualFinish ?? completedDay(task),
      projesi: (task, measure) => (measure === 'acik' ? task.projectId
        : (measure === 'onceki' ? comparedProject : auditCompletedProjectByTaskId).get(task.id) || task.projectId),
      projeAdi: projectLabelOf,
      seciliProjeler: resolvedScope.projectIds,
      birimleri: (task) => [...new Map(unitPeople(task)
        .map(({ path }) => [path.map((name) => name ?? '').join(ORGANIZATION_PATH_SEPARATOR), path]))]
        .map(([anahtar, [directorate, department, ad]]) => ({ anahtar, ad, ustler: [department, directorate] })),
      tam: snapshotCompleteness === 'complete' && reportPeriodCompleteness === 'complete'
        && (comparisonCompletedCount === null || comparisonPeriodCompleteness === 'complete')
    }) : null;

    const activitySummaryItem = periodActivitySummary.events > 0
      ? {
        _metricKey: 'period_activity_summary',
        tur: 'hareket',
        kaynak: 'rota_activity_search',
        ...activityScopeFields,
        donem: { baslangic: normalizedRequest.donem.baslangic, bitis: normalizedRequest.donem.bitis },
        kayit_kapsami: activityCoverage,
        donem_ozeti: {
          toplam_hareket: periodActivitySummary.events,
          etkilenen_gorev: periodActivitySummary.tasks,
          tamamlanan_gorev: periodActivitySummary.completed,
          olusturulan_gorev: periodActivitySummary.created,
          silinen_gorev: periodActivitySummary.deleted,
          yeniden_acilan_gorev: periodActivitySummary.reopened,
          yalnizca_guncellenen_gorev: periodActivitySummary.updatedOnly
        }
      }
      : null;

    // 10. Önceliklendirilmiş görev kanıtlarını kur.
    const maxTasks = effectiveLimits.maxSelectedTasks;
    const selectedTasks = orderedNarrativeTasks.slice(0, maxTasks);
    const taskCandidates = selectedTasks.map((task) => {
      const project = projects.get(task.projectId);
      const deps = dependencyMap.get(task.id);
      const currentProjectLabel = projectLabelOf(task.projectId);
      const completedProjectId = task._completedInPeriod ? auditCompletedProjectByTaskId.get(task.id) : null;
      const shouldEmitCompletedProject = Boolean(
        completedProjectId && (completedProjectId !== task.projectId || task._postCutoffModified)
      );
      const completedProjectLabel = shouldEmitCompletedProject ? projectLabelOf(completedProjectId) : null;
      const isFloorTask = floorTaskIds.has(task.id);
      const taskItemObj = {
        _taskId: task.id,
        _riskFloor: isFloorTask,
        _riskFloorException: isFloorTask && !matchesReportTaskSelection(selectionFlags(task), taskSelection),
        tur: 'gorev',
        kaynak: 'rota_task_search',
        gorev: task.id,
        proje: currentProjectLabel,
        // Görev dönemde başka bir projede tamamlanıp taşındıysa veya kesit sonrası değiştiği için canlı proje
        // etiketi yazar izdüşümünde çıkarılacaksa denetim destekli yetkili tamamlanma projesi korunur.
        ...(completedProjectLabel && (task._postCutoffModified || completedProjectLabel !== currentProjectLabel)
          ? { tamamlandigi_proje: completedProjectLabel }
          : {}),
        ...(project?.name ? { proje_adi: project.name } : {}),
        baslik: dataText(task.title, 160),
        durum: STATUS_TO_CANONICAL[task.status] || 'baslamadi',
        oncelik: task.priority,
        kilometre_tasi: task.milestone,
        hedef_bitis: task.targetFinish || null,
        gerceklesen_bitis: task.actualFinish || null,
        ...(task._overdue ? { geciken_gun: overdueDays(task, snapshotDay) } : {}),
        ...(task._completedInPeriod ? { donemde_tamamlandi: true } : {}),
        ...(task._activeInPeriod ? { donemde_hareketli: true } : {}),
        ...(task._postCutoffModified ? { kesit_sonrasi_degisti: true } : {}),
        ...(deps ? { bagimliliklar: { oncul: [...deps.oncul].sort(compareAscii), ardil: [...deps.ardil].sort(compareAscii) } } : {}),
        ...(resolvedScope.tur === 'kisi' && resolvedScope.targetPerson?.name ? { sorumlu: targetPersonLabel } : {}),
        ...(resolvedScope.tur === 'ekip' ? { ekip: resolvedScope.teamLabel } : {}),
        ...(ORG_LEVEL_META[resolvedScope.tur] ? { [resolvedScope.tur]: resolvedScope.orgUnitLabel } : {})
      };
      return taskItemObj;
    });

    // 11. Zenginleştirilmiş not kanıtlarını kur (yalnızca rıza varsa dolu olur).
    const noteCandidates = (noteCollection.versions || []).map((version) => {
      return {
        _taskId: version.taskId,
        _projectId: version.projectId,
        _auditId: version._auditId ?? null,
        _versionIdentity: version._versionIdentity ?? null,
        _precededByGap: Boolean(version._precededByGap),
        _taskPriorityRank: version._taskPriorityRank ?? 0,
        _selectionOrder: version._selectionOrder ?? 0,
        tur: 'not',
        kaynak: version.kaynak,
        gorev: version.taskId,
        proje: projectLabelOf(version.projectId),
        kayit_zamani: version.kayit_zamani,
        kayit_zamani_durumu: version.kayit_zamani_durumu,
        surum_tipi: version.surum_tipi,
        surum_sira: version.surum_sira,
        toplam_surum: version.toplam_surum,
        donem_ici: version.donem_ici,
        ...(version.sonraki_degisiklik_zamani ? { sonraki_degisiklik_zamani: version.sonraki_degisiklik_zamani } : {}),
        metin: version.metin,
        kirpildi: version.kirpildi,
        guvenilmez_veri: true,
        metin_turu: 'kayitli_kullanici_metni',
        olay_tarihi_ayri: true,
        ...(version.guvenilmez_yonerge_iceriyor ? { guvenilmez_yonerge_iceriyor: true } : {}),
        ...(resolvedScope.tur === 'kisi' && resolvedScope.targetPerson?.name ? { sorumlu: targetPersonLabel } : {}),
        ...(resolvedScope.tur === 'ekip' ? { ekip: resolvedScope.teamLabel } : {}),
        ...(ORG_LEVEL_META[resolvedScope.tur] ? { [resolvedScope.tur]: resolvedScope.orgUnitLabel } : {})
      };
    });

    // 12. Sunucu türetimleri (F#) kurucusu — yalnızca tam ve tutarlı paydalardan oran hesaplar.
    const snapshotCompletePopulation = snapshotCompleteness === 'complete';
    const comparisonCompletePopulation = reportPeriodCompleteness === 'complete' && comparisonPeriodCompleteness === 'complete';
    const distinctPartialProjectIds = new Set();
    for (const project of projects.values()) {
      if (!isProjectFullyReadable(project.projectId)) distinctPartialProjectIds.add(project.projectId);
    }
    for (const proj of periodActivityAgg?.contributingProjects || []) {
      if (proj?.projectId && !isProjectFullyReadable(proj.projectId)) distinctPartialProjectIds.add(proj.projectId);
    }
    const partialProjectCountForWarning = Math.max(effectiveScopeSummary.projects.partial, distinctPartialProjectIds.size);

    const buildDerivedFindings = ({ metricIdByKey, taskEvidenceIdByTaskId }) => {
      const findings = [];
      const curCompId = metricIdByKey.get('period_completed');
      const curActId = metricIdByKey.get('period_activity');
      const prevCompId = metricIdByKey.get('comparison_completed');
      const openId = metricIdByKey.get('snapshot_open');
      const overdueId = metricIdByKey.get('snapshot_overdue');
      const undatedId = metricIdByKey.get('snapshot_undated_done');

      if (normalizedRequest.karsilastirma !== 'yok' && curCompId && prevCompId && comparisonCompletedCount != null) {
        const diff = totalCompletedInPeriod - comparisonCompletedCount;
        const canPercent = comparisonCompletePopulation && comparisonCompletedCount > 0;
        findings.push({
          tur: 'karsilastirma',
          girdiler: [curCompId, prevCompId],
          deger: {
            mevcut: totalCompletedInPeriod,
            onceki: comparisonCompletedCount,
            fark: diff,
            yuzde_degisim: canPercent ? roundPercent(diff, comparisonCompletedCount) : null,
            ...(canPercent ? {} : { yuzde_nedeni: !comparisonCompletePopulation ? 'kismi_gorunurluk' : 'sifir_payda' })
          },
          kosul: normalizedRequest.karsilastirma === 'ozel_donem'
            ? 'eşit ve bitmiş dönem'
            : 'tamamlanmış önceki eşdeğer dönem'
        });
      }

      if (snapshotCompletePopulation && openTasks.length > 0 && overdueTasks.length > 0 && openId && overdueId) {
        findings.push({
          tur: 'gecikme_payi',
          girdiler: [overdueId, openId],
          deger: {
            geciken: overdueTasks.length,
            acik: openTasks.length,
            oran_yuzde: roundPercent(overdueTasks.length, openTasks.length)
          },
          kosul: 'tam yetkili açık görev nüfusu'
        });
      }

      if (undatedDoneCount != null && undatedDoneCount > 0 && undatedId) {
        findings.push({
          tur: 'tarihsiz_tamamlanma_uyarisi',
          girdiler: [undatedId],
          deger: { tarihsiz_tamamlanan: undatedDoneCount },
          kosul: 'gerçekleşen bitiş tarihi kayıtlı olmadığından dönem veya gecikme çıkarımı yapılmaz'
        });
      }

      if ((!effectiveScopeSummary.completeProjectView || !reportContributingComplete) && curCompId && openId) {
        const warningInputs = !reportContributingComplete && curActId
          ? [curCompId, curActId, openId]
          : [curCompId, openId];
        findings.push({
          tur: 'kismi_gorunurluk_uyarisi',
          girdiler: warningInputs,
          deger: { kismi_proje_sayisi: partialProjectCountForWarning },
          kosul: 'sayılar yalnızca yetkili görünür görevleri yansıtır; proje bütünü yüzdesi hesaplanmaz'
        });
      }

      // Kilometre taşı toplamları yalnızca kesit anıyla tutarlı (kesit sonrası değişmemiş) görevlerden hesaplanır.
      // Sınıflandırılmamış (silinmiş, taşınmış, olgu sınırında düşmüş veya kesit sonrası değişmiş) tamamlamalar varsa sıfır uydurulmaz (`null`).
      const snapshotMilestoneTasks = snapshotConsistentTasks.filter((task) => task.milestone);
      const periodCompletedMilestoneTasks = snapshotConsistentTasks.filter((task) => task.milestone && completedInPeriodIds.has(task.id));
      const hasUnclassifiedPeriodCompletion = visibleTasks.some((task) => task._postCutoffModified && completedInPeriodIds.has(task.id))
        || periodActivitySummary.deletedCompleted > 0
        || movedOutCompletedInPeriod.size > 0
        || cappedOutCompletedInPeriod.size > 0;
      if (snapshotMilestoneTasks.length > 0 || periodCompletedMilestoneTasks.length > 0) {
        const milestoneInputs = [
          ...new Set([
            curCompId,
            openId,
            overdueId,
            ...[...snapshotMilestoneTasks, ...periodCompletedMilestoneTasks]
              .map((task) => taskEvidenceIdByTaskId.get(task.id))
              .filter(Boolean)
          ].filter(Boolean))
        ];
        if (milestoneInputs.length > 0) {
          findings.push({
            tur: 'kilometre_tasi_ozeti',
            girdiler: milestoneInputs,
            deger: {
              toplam: snapshotMilestoneTasks.length,
              acik: snapshotMilestoneTasks.filter((task) => task.status !== 'done').length,
              geciken: snapshotMilestoneTasks.filter((task) => isOverdue(task, snapshotDay)).length,
              donemde_tamamlanan: hasUnclassifiedPeriodCompletion ? null : periodCompletedMilestoneTasks.length
            },
            kosul: snapshotCompletePopulation ? 'tam yetkili kapsam' : 'yetkili görünür görev alt kümesi'
          });
        }
      }

      return findings;
    };

    // Sayısal Sicil, proje UUID'si ve ham kontrol karakteri (\u001F) model paketine sızmaz; çakışan proje kodları paket genelinde aynı etiketle ayrıştırılır.
    const projectScopeLabels = () => [...new Set(resolvedScope.projectIds)].map((id) => projectLabelOf(id));
    const modelSafeScopeIds = resolvedScope.tur === 'kisi'
      ? [targetPersonLabel]
      : ORG_LEVEL_META[resolvedScope.tur]
        ? [resolvedScope.orgUnitLabel]
        : (resolvedScope.tur === 'proje' || resolvedScope.tur === 'projeler') && resolvedScope.projectIds.length > 0
          ? projectScopeLabels()
          : resolvedScope.explicitTeam ? [resolvedScope.teamLabel] : [...normalizedRequest.kapsam.kimlikler];

    // 13. Kanonik paketi sınırlar içinde oluştur.
    const { evidencePackage, notes } = finalizeBoundedPackage({
      baseMeta: {
        istek: {
          rapor_turu: normalizedRequest.rapor_turu,
          donem: {
            baslangic: normalizedRequest.donem.baslangic,
            bitis: normalizedRequest.donem.bitis,
            ad: normalizedRequest.donem.ad
          },
          kapsam: {
            tur: normalizedRequest.kapsam.tur,
            kimlikler: modelSafeScopeIds,
            ...(resolvedScope.explicitTeam ? { secici: 'ekip_adi' } : {})
          },
          ayrinti: normalizedRequest.ayrinti,
          odak: normalizedRequest.odak,
          notlar: normalizedRequest.notlar,
          karsilastirma: normalizedRequest.karsilastirma,
          ...(normalizedRequest.karsilastirma_donemi
            ? {
              karsilastirma_donemi: {
                baslangic: normalizedRequest.karsilastirma_donemi.baslangic,
                bitis: normalizedRequest.karsilastirma_donemi.bitis,
                ad: normalizedRequest.karsilastirma_donemi.ad
              }
            }
            : {}),
          ...(taskSelection ? { gorev_secimi: { oncelik: taskSelection.oncelik, odaklar: [...taskSelection.odaklar] } } : {})
        },
        veri_ani: veriAni,
        karsilastirmalar
      },
      taskSelectionSummary,
      riskFloorCount: floorTasks.length,
      coreMetrics,
      secondaryMetrics,
      trailingMetrics,
      breakdownMetrics,
      breakdownDetails,
      chartMetrics,
      activitySummaryItem,
      taskCandidates,
      noteCandidates,
      collectorOmittedNoteTaskIds: noteCollection.omittedTaskIds,
      taskById,
      today: snapshotDay,
      period: normalizedRequest.donem,
      limits: effectiveLimits,
      buildDerivedFindings,
      noteCompleteness: noteCollection.completeness,
      scopeSummary: effectiveScopeSummary,
      activityCoverage,
      dependencyCoverage,
      dependencyTruncated,
      undatedDoneCount,
      // Seçim dışı kalan görevler boyut kırpması değildir: uygun görev sayısı seçilmiş anlatı alt kümesidir.
      totalEligibleTasks: narrativeTasks.length,
      taskReadTruncated: Boolean(taskFactsResult.truncated),
      rosterTruncated,
      snapshotConsistent,
      dependencySnapshotConsistent: !hasPostCutoffDependencyChange,
      lastReopenAtByTaskId,
      lastTargetFinishChangeByTaskId
    });

    // 14. Son yetki, seçili proje etkinliği ve görev görünürlüğü sınırı: her bağ okumasından SONRA
    // yetki dönemi parmak izi bir kez daha doğrulanır; bayat paket asla döndürülmez.
    const assertEpochUnchanged = async () => {
      effectiveSignal.throwIfAborted();
      const reloaded = await turn.revalidateAuthorization(effectiveSignal);
      if (turn.authorizationEpoch() !== initialEpoch) {
        throw new ServerPersistenceError(
          'AUTHORIZATION_CHANGED',
          'Kanıt toplama sırasında yetki kapsamı değiştiği için kanıt paketi geçersiz kılındı.'
        );
      }
      return reloaded.scope;
    };

    const latestScope = await assertEpochUnchanged();

    const expectedTaskProjects = new Map();
    for (const task of visibleTasks) {
      expectedTaskProjects.set(task.id, task.projectId);
    }
    for (const [taskId, projectId] of activityLiveTasksForRevalidation.entries()) {
      const existing = expectedTaskProjects.get(taskId);
      if (existing && existing !== projectId) {
        throw new ServerPersistenceError(
          'AUTHORIZATION_CHANGED',
          'Kanıt toplama sırasında görev proje bağı değiştiği için kanıt paketi geçersiz kılındı.'
        );
      }
      if (!existing) {
        expectedTaskProjects.set(taskId, projectId);
      }
    }

    const verifyExpectedSelectedProjects = async (activeScope) => {
      if (resolvedScope.projectIds.length === 0) return;
      effectiveSignal.throwIfAborted();
      const activeRows = await turn.sql(effectiveSignal, (executor) => (
        readReportProjectsBySelectors(executor, activeScope, resolvedScope.projectIds)
      ));
      const activeIds = new Set(activeRows.map((row) => canonicalActualId(row.ProjectId)).filter(Boolean));
      for (const expectedProjectId of resolvedScope.projectIds) {
        if (!activeIds.has(expectedProjectId)) {
          throw new ServerPersistenceError(
            'AUTHORIZATION_CHANGED',
            'Kanıt toplama sırasında seçili proje erişimi veya etkinlik durumu değiştiği için kanıt paketi geçersiz kılındı.'
          );
        }
      }
    };

    const verifyExpectedTaskBindings = async (activeScope) => {
      const allRevalidateTaskIds = [...expectedTaskProjects.keys()];
      if (allRevalidateTaskIds.length === 0) return;
      const currentVisible = new Map();
      for (let offset = 0; offset < allRevalidateTaskIds.length; offset += VISIBILITY_CHUNK) {
        effectiveSignal.throwIfAborted();
        const chunk = allRevalidateTaskIds.slice(offset, offset + VISIBILITY_CHUNK);
        const found = await turn.sql(effectiveSignal, (executor) => readVisibleTasks(executor, activeScope, chunk));
        for (const [taskId, info] of found.entries()) {
          currentVisible.set(taskId, info);
        }
      }
      for (const [taskId, expectedProjectId] of expectedTaskProjects.entries()) {
        const current = currentVisible.get(taskId);
        if (!current || current.projectId !== expectedProjectId) {
          throw new ServerPersistenceError(
            'AUTHORIZATION_CHANGED',
            'Kanıt toplama sırasında görev görünürlüğü veya proje bağı değiştiği için kanıt paketi geçersiz kılındı.'
          );
        }
      }
    };

    const hasBindingsToVerify = expectedTaskProjects.size > 0 || resolvedScope.projectIds.length > 0;
    if (hasBindingsToVerify) {
      await verifyExpectedSelectedProjects(latestScope);
      await verifyExpectedTaskBindings(latestScope);
      // Görünürlük ve proje sorguları sırasında yetki kapsamı değiştiyse bayat paket döndürülmez.
      const postCheckScope = await assertEpochUnchanged();
      // Sistem yöneticisi yetki parmak izi görev/proje durumunu kapsamadığından bağlar bir kez daha doğrulanır
      // ve ardından yetki dönemi son kez teyit edilir.
      if (postCheckScope.isAdmin) {
        await verifyExpectedSelectedProjects(postCheckScope);
        await verifyExpectedTaskBindings(postCheckScope);
        await assertEpochUnchanged();
      }
    }

    // Rapora giren sonuçların dayandığı eski projeler: tamamlanma sayımları, not çelişkileri ve pakete sığan eğriler.
    const windows = [normalizedRequest.donem, ...(comparisonCompletedCount === null ? [] : [normalizedRequest.karsilastirma_donemi])];
    const audited = [auditCompletedInPeriodIds, auditCompletedInComparisonIds];
    const taskEvidenceIdByTaskId = new Map(evidencePackage.kanitlar.filter(({ tur }) => tur === 'gorev').map(({ gorev, id }) => [gorev, id]));
    const auditEvent = (taskId, occurredAt, auditId) => new Map(occurredAt ? [[taskId, { occurredAt, auditId }]] : []);
    const formerProjectIds = new Set([
      (task, entry) => windows.map(({ baslangic, bitis }, index) => !audited[index].has(task.id) && !task._postCutoffModified && !entry.lastCompletedAuditAt
        && task.status === 'done' && task.actualFinish >= baslangic && task.actualFinish <= bitis),
      (task, entry) => detectNoteDuplicatesAndContradictions({
        noteEntries: notes.filter(({ _taskId }) => _taskId === task.id), taskById, taskEvidenceIdByTaskId, today: snapshotDay, period: normalizedRequest.donem,
        lastReopenAtByTaskId: auditEvent(task.id, entry.lastReopenAt, entry.lastReopenAuditId),
        lastTargetFinishChangeByTaskId: auditEvent(task.id, entry.lastTargetFinishChangeAt, entry.lastTargetFinishChangeAuditId)
      }),
      ...[...chartOutcomes].filter(([olcu]) => evidencePackage.kanitlar.some((item) => item.olcu === olcu)).map(([, outcome]) => outcome)
    ].flatMap(sourcesOf));

    const renderedProjectCodes = new Set(scopeCodes);
    for (const item of evidencePackage.kanitlar) {
      if (item.tur === 'olcu') for (const code of item.kapsam ?? []) renderedProjectCodes.add(code);
      if (item.tur === 'gorev' && !item.kesit_sonrasi_degisti) renderedProjectCodes.add(item.proje);
    }
    // Sunucuya ait yetki ve ölçüm bağlamı model girdisinden ayrı döndürülür (Mimari §5).
    const serverContext = Object.freeze({
      sicil: trustedSicil,
      authorizationEpoch: initialEpoch,
      consent: consentAtStart,
      ...(detectAdditions ? { hasAdditions } : {}),
      ...(resolvedScope.personScopeOrdinal ? { personScopeOrdinal: resolvedScope.personScopeOrdinal } : {}),
      projectAccessLevels: Object.freeze(
        [...projects.values()].sort((left, right) => compareAscii(left.projectId, right.projectId)).map((project) => Object.freeze({
          projectId: project.projectId,
          level: project.accessLevel === 'FULL' ? 'FULL' : (project.readGrant ? 'READ' : 'PARTIAL')
        }))
      ),
      projectLabels: Object.freeze(Object.fromEntries([...allPackageProjects.values()]
        .map((project) => [projectLabelOf(project.projectId), project.name])
        .filter(([code, name]) => name && renderedProjectCodes.has(code)))),
      disclosure: Object.freeze({
        people: peopleFingerprint(auth, scope),
        // Eski projeden yalnızca denetim kaydı okunur; bunun için okuma erişimi yeter.
        projects: Object.freeze([
          ...[...allPackageProjects.keys()].map((projectId) => Object.freeze({ projectId, rank: projectRank(scope, projectId) })),
          ...[...formerProjectIds].filter((projectId) => !allPackageProjects.has(projectId)).map((projectId) => Object.freeze({ projectId, rank: Math.min(projectRank(scope, projectId), PROJECT_ACCESS_RANK.READ) }))
        ]),
        selectedProjectIds: Object.freeze([...resolvedScope.projectIds]),
        taskIds: Object.freeze([...expectedTaskProjects.keys()]),
        ...(projectUnitTaskIds.length && karsilastirmalar?.gruplar.some(({ boyut }) => boyut === 'birim') ? { projectUnitTaskIds: Object.freeze(projectUnitTaskIds) } : {})
      }),
      stats: Object.freeze(turn.stats())
    });

    return { evidencePackage, serverContext };
  } catch (error) {
    // Hata veya iptal yolunda korunan içerik tamponları temizlenir; ham sürücü/ayrıştırma hataları sızdırılmaz.
    taskFactsResult = null;
    noteCollection = null;
    if (error instanceof ReportRequestError
      || error instanceof ToolError
      || error instanceof ServerPersistenceError
      || error instanceof AiError
      || error?.name === 'AbortError') {
      throw error;
    }
    if (effectiveSignal.aborted) {
      throw deadline.failure() || effectiveSignal.reason;
    }
    throw new ServerPersistenceError(
      'QUERY_FAILED',
      'Yönetici kanıt paketi toplanırken beklenmeyen bir sunucu hatası oluştu.'
    );
  } finally {
    taskFactsResult = null;
    noteCollection = null;
    deadline.dispose();
  }
}

/** Kimlik, yönetici rolleri ve yönetim kadrosu; proje ve görev hakları ayrı denetlenir. */
function peopleFingerprint(auth, scope) {
  return authorizationFingerprint(auth, scope, { projectIds: [], taskIds: [] });
}

function projectRank(scope, projectId) {
  const access = projectAccess(scope, projectId);
  if (!access) return 0;
  if (access.accessLevel === 'FULL') return PROJECT_ACCESS_RANK.FULL;
  return access.readGrant ? PROJECT_ACCESS_RANK.READ : PROJECT_ACCESS_RANK.PARTIAL;
}

/**
 * Daha önce toplanmış kanıtın tamamı güncel yetkiyle hâlâ görülebilir mi? Kayıtların değişmesi ya da silinmesi ve
 * yetkinin genişlemesi yanıtı etkilemez. Yönetim kadrosu değiştiyse, kanıttaki bir projenin erişim düzeyi düştüyse,
 * bir proje kapandıysa ya da kanıttaki bir görev artık görünmüyorsa `false` döner. Kısmi erişim yalnızca görünen
 * görevlerden doğar ve silinmiş görevin projesi hiç açık olmayabilir: bu projelerde kararı görevlerin görünürlüğü verir.
 * Birim karşılaştırması, kullanıcının yönetmediği sorumluların birimini de yazar: görev bu kimlikleri artık göstermeyen
 * bir projeye taşındıysa kanıt görünür sayılmaz.
 *
 * @param {object} input
 * @param {object} input.disclosure - `buildExecutiveReportEvidence` sunucu bağlamındaki `disclosure`.
 * @returns {Promise<boolean>}
 */
export async function isReportEvidenceVisible({
  disclosure, sicil, now = new Date(), signal = null, toolLimits = {}, getPool, loadAuthorization, gate, clock = () => performance.now()
}) {
  const limits = { ...TOOL_LIMITS, maxToolPhaseMs: REPORT_EVIDENCE_TIMEOUT_MS, ...toolLimits };
  const deadline = createAiDeadline({ timeoutMs: limits.maxToolPhaseMs, parentSignal: signal, now: clock });
  try {
    const turn = createToolTurnContext({
      sicil, now, limits, clock,
      ...(getPool ? { getPool } : {}),
      ...(loadAuthorization ? { loadAuthorization } : {}),
      ...(gate ? { gate } : {})
    });
    const visible = async ({ auth, scope }) => {
      if (peopleFingerprint(auth, scope) !== disclosure.people
        || disclosure.projects.some(({ projectId, rank }) => rank > PROJECT_ACCESS_RANK.PARTIAL && projectRank(scope, projectId) < rank)) return false;
      const byTasks = disclosure.projects.filter(({ rank }) => rank <= PROJECT_ACCESS_RANK.PARTIAL).map(({ projectId }) => projectId);
      const taskProjects = new Set(byTasks);
      const projects = [...new Set([...disclosure.selectedProjectIds, ...disclosure.projects.map(({ projectId }) => projectId)])].filter((projectId) => !taskProjects.has(projectId));
      for (let start = 0; start < byTasks.length; start += VISIBILITY_CHUNK) {
        const ids = byTasks.slice(start, start + VISIBILITY_CHUNK);
        if (await turn.sql(deadline.signal, (executor) => readClosedProjectCount(executor, scope, ids))) return false;
      }
      for (let start = 0; start < projects.length; start += VISIBILITY_CHUNK) {
        const ids = projects.slice(start, start + VISIBILITY_CHUNK);
        const rows = await turn.sql(deadline.signal, (executor) => readReportProjectsBySelectors(executor, scope, ids));
        const active = new Set(rows.map((row) => canonicalActualId(row.ProjectId)));
        if (ids.some((projectId) => !active.has(projectId))) return false;
      }
      for (let offset = 0; offset < disclosure.taskIds.length; offset += VISIBILITY_CHUNK) {
        const chunk = disclosure.taskIds.slice(offset, offset + VISIBILITY_CHUNK);
        if (await turn.sql(deadline.signal, (executor) => readHiddenTaskCount(executor, scope, chunk))) return false;
      }
      const unitTasks = disclosure.projectUnitTaskIds ?? [];
      for (let offset = 0; offset < unitTasks.length; offset += VISIBILITY_CHUNK) {
        const chunk = unitTasks.slice(offset, offset + VISIBILITY_CHUNK);
        const found = await turn.sql(deadline.signal, (executor) => readVisibleTasks(executor, scope, chunk));
        if ([...found.values()].some(({ identityBase }) => !identityBase)) return false;
      }
      return true;
    };
    // Yetki okuma sırasında değişirse olumlu da olumsuz da sonuç geçersizdir: denetim yeni yetkiyle bir kez yinelenir,
    // yine değişirse kapalı reddedilir.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const authorization = await turn.revalidateAuthorization(deadline.signal);
      const epoch = turn.authorizationEpoch();
      const result = await visible(authorization);
      await turn.revalidateAuthorization(deadline.signal);
      if (turn.authorizationEpoch() === epoch) return result;
    }
    return false;
  } finally {
    deadline.dispose();
  }
}
