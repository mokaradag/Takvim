import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { posix as posixPath } from 'node:path';
import { SaxesParser } from 'saxes';
import {
  composeReportDraft, reportSourceLabel, REPORT_DATA_COMPONENTS, reportVisualFacts, openTaskRemainder, formatReportMeasure, REPORT_COMPOSITION_SCHEMA_V3, REPORT_HIGHLIGHT_LABELS,
  reportChartDescription, reportComponentSourceNote, reportMeasureNote, reportPartialMeasureRefs, REPORT_CARD_VARIANT_LABELS, REPORT_CHART_SHAPES, reportCardVariant,
  sameScope, displayPercent, formatReportShare, reportChartPresentation, reportChartLayout, reportChartPartTones, reportLinePointLabelled, reportTimeAxisLabels, reportTimelineAxis, reportCategoryAxisLabel, REPORT_SHARE_SCALE_NOTE, reportChartRowsHeight, reportComponentRows, REPORT_CHART_HALF_WIDTH, REPORT_CHART_SCALES, REPORT_TEXT_WIDTH_EMU as TEXT_WIDTH_EMU, reportValueAxis, reserveLineLabel, reportChartShares, reportChangeSuffix, reportMeasureChangeText, reportShareParts
} from '../../../domain/ai/report/reportComponentComposition.js';
import { REPORT_DRAFT_LIMITS } from '../../../domain/ai/report/reportDraft.js';
import {
  isOngoingReportPeriod, roundPercent, parseIsoTimestampNanos, parseStrictEvidenceDay, REPORT_TEAM_SCOPE_ALIASES, validateEvidencePackageContract
} from '../../../domain/ai/report/reportRequest.js';
import { reportDraftMatchesPlan, reportDraftMatchesSources, reportPlanMatchesEvidence } from '../../../domain/ai/report/reportProvenance.js';
import { reportAppendixAvailable, reportApprovalNote, reportRecordsChangedNote, studioPersonScopeName } from '../../../domain/ai/report/reportStudioConfig.js';
import { REPORT_WRITING_CONTRACT } from '../../../domain/ai/report/reportSectionPlan.js';
import { REPORT_SOURCE_SCHEMA, reportSourceHasUnprocessedContent, validateReportSourcePackage } from '../../../domain/ai/report/reportSources.js';
import { RICH_TEXT_BLOCK_TYPES, RICH_TEXT_LIMITS, RICH_TEXT_MARKS } from '../../../domain/ai/report/reportRichText.js';
import {
  REPORT_APPROACH_LABELS,
  REPORT_CANONICAL_NARRATIVE_SECTIONS,
  REPORT_CANONICAL_ROLES,
  REPORT_CUSTOM_SECTION_ID,
  REPORT_CUSTOM_SECTION_ROLES,
  REPORT_STRUCTURE_LIMITS,
  REPORT_STRUCTURE_VERSION,
  reportHeadingKey
} from '../../../domain/ai/report/reportStructure.js';
import {
  ORGANIZATION_PATH_SEPARATOR, UNASSIGNED_DIRECTORATE, UNASSIGNED_DIRECTORATE_LABEL
} from '../../../domain/organization/organizationHierarchy.js';
import { foldText } from '../tools/rota/taskFacts.js';
import { OOXML_PACKAGE_LIMITS, OoxmlPackageError, readOoxmlPackage, writeOoxmlPackage } from './ooxmlPackage.js';

/**
 * Bilgin Aşama 4I-C — kurumsal yönetici raporu DOCX üreticisi (belirlenimci, ağsız, model çağrısız).
 *
 * Girdi: kanonik Word şablonu (bayt), ayrıştırılmış kanonik stil belgesi, yetkili `4i-kanit-1` kanıt paketi, aynı paketten
 * kurulmuş `4i-yazim-1` bölüm planı ve ayrıştırıcıdan geçmiş taslak. Çıktı: düzenlenebilir Word belgesi.
 *
 * Sorumluluk ayrımı:
 *   - Anlatı modelindir ve AYNEN yerleştirilir: özetlenmez, düzeltilmez, cümle çıkarılmaz; yalnızca XML olarak kaçışlanır.
 *   - Sayılar, tablolar, grafik verisi, şekil/tablo numaraları, künye, kaynak notu ve logo seçimi sunucunundur ve
 *     yalnızca yapılandırılmış kanıt alanlarından okunur; düzyazıdan sayı türetilmez, eksik değer sıfır yazılmaz.
 *   - Belge biçimi şablon ve stil belgesindedir; bu modül yeni stil tanımlamaz, yalnızca şablon bloklarını doldurur.
 * Bu modül yetki vermez ve yetki denetimi yapmaz: kanıtın yetkili toplanması 4I-A'nın, teslim anındaki yeniden
 * denetim Rapor Stüdyosu'nun (4I-D) sorumluluğudur. Belge içeriği günlüğe yazılmaz.
 */

export const REPORT_DOCX_ERROR_CODES = Object.freeze({
  INPUT: 'REPORT_DOCX_INPUT_INVALID',
  STYLE: 'REPORT_DOCX_STYLE_INVALID',
  TEMPLATE: 'REPORT_DOCX_TEMPLATE_INVALID',
  EVIDENCE: 'REPORT_DOCX_EVIDENCE_INVALID',
  DRAFT: 'REPORT_DOCX_DRAFT_MISMATCH',
  TEXT: 'REPORT_DOCX_TEXT_INVALID',
  TOO_LARGE: 'REPORT_DOCX_TOO_LARGE',
  COMPONENT: 'REPORT_DOCX_COMPONENT_INVALID'
});

/** Belge üretim hatası: kararlı kod ve sabit neden taşır; anlatı, kanıt ya da dosya yolu yansıtmaz. */
export class ReportDocxError extends Error {
  constructor(code, reason = null) {
    super('Yönetici raporu Word belgesi üretilemedi.');
    this.name = 'ReportDocxError';
    this.code = code;
    this.reason = reason;
  }
}

const OPC_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OPC_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const CUSTOM_PROPS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const PROP_TYPES_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const WP_DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const MC_PREFIX_ATTRIBUTES = new Set(['Ignorable', 'MustUnderstand', 'ProcessContent', 'PreserveElements', 'PreserveAttributes']);
const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DOCUMENT_REL_PART = 'word/_rels/document.xml.rels';
const REL_IMAGE = `${NS_R}/image`;
const REL_CHART = `${NS_R}/chart`;
const REL_PACKAGE = `${NS_R}/package`;
const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
const NUMBERING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
const NUMBERING_PART = 'word/numbering.xml';
const MAX_NUMBERING_ID = 2147483647;
const MAX_LISTS_PER_SECTION = Math.ceil(RICH_TEXT_LIMITS.maxBlocksPerSection / 2);
const WORKBOOK_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Metin alanının genişliği (twip); tablo, gösterge ve şekil aynı genişliği kullanır. */
const TEXT_WIDTH = 9026;
const CHART_HEIGHT_EMU = 1764000;
const MM_EMU = 36000;
const MAX_DRAWING_EXTENT_EMU = 27273042316900;
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const REPORT_TYPE_LABELS = Object.freeze({ haftalik: 'Haftalık Faaliyet Raporu', aylik: 'Aylık Faaliyet Raporu', ozel: 'Dönemsel Faaliyet Raporu' });
const STATUS_LABELS = Object.freeze({
  tamamlandi: 'Tamamlandı', devam_ediyor: 'Devam ediyor', baslamadi: 'Başlamadı', beklemede: 'Beklemede', engelli: 'Engelli', acik: 'Açık'
});
/**
 * Ek görev tablosunda durumun yanındaki simge: biçim, renk görülmeden de durumu ayırır. Renkler kurumsal paletten gelir.
 * Emoji karşılığı olan im seçilmez: simge yazı tipi bulunmayan bilgisayarda renkli ve iri emojiye dönüşür.
 */
const STATUS_MARKS = Object.freeze({
  tamamlandi: ['✓', 'camgobegi'], devam_ediyor: ['◐', 'ana_lacivert'], baslamadi: ['○', 'ikincil_metin'],
  beklemede: ['‖', 'ikincil_metin'], engelli: ['✕', 'gecikme'], acik: ['○', 'ikincil_metin']
});
/** Gövde yazı tipinde bulunmayan simgeler Word'ün sistem simge yazı tipiyle yazılır. */
const MARK_FONT = 'Segoe UI Symbol';
const DEFAULT_TITLE = 'Yönetici Değerlendirmesi ve Dönem Özeti';
const DEFAULT_COVER_NOTE = 'Bu belge yapay zekâ desteğiyle hazırlanmış bir taslaktır; yetkili yönetici incelemesi ve onayı gerektirir.';
/** 4I-D: sunucu doğrulamalı yönetici onayından sonra kapak notu (onay olgusal doğrulama iddiası değildir). */
export const APPROVED_COVER_NOTE = 'Bu rapor yapay zekâ desteğiyle hazırlanmış ve hazırlayan yetkili yönetici tarafından incelenerek onaylanmıştır.';
export { DEFAULT_COVER_NOTE };
const SELECTION_PRIORITY_LABELS = Object.freeze({
  tum: 'bütün öncelikler', orta_ve_uzeri: 'orta ve üzeri öncelik', yuksek_ve_uzeri: 'yüksek ve üzeri öncelik', kritik: 'yalnızca kritik öncelik'
});
const SELECTION_LENS_LABELS = Object.freeze({
  tamamlanan: 'dönemde tamamlananlar', suren: 'süren işler', geciken: 'gecikenler', yaklasan: '7 gün içinde terminliler', kilometre_tasi: 'kilometre taşları'
});
/** Zengin metin bloğunun kurumsal Word stili (stil belgesindeki `ozellestirme.zengin_metin.bloklar` ile aynı). */
export const RICH_BLOCK_STYLES = Object.freeze({ paragraf: 'BilginGovde', alt_baslik: 'Heading2', madde: 'BilginListeMaddesi', numara: 'BilginNumaraliMadde' });
const NARRATIVE_PLACEHOLDERS = Object.freeze({
  YONETICI_DEGERLENDIRMESI: 'yonetici_degerlendirmesi',
  ONE_CIKAN_GELISMELER: 'one_cikan_gelismeler',
  PROJE_FAALIYETLERI: 'faaliyetler',
  RISKLER: 'riskler',
  ONCELIKLER: 'oncelikler',
  GENEL_SONUC: 'genel_sonuc'
});
const CARD_LABELS = Object.freeze({
  tamamlanan: 'Tamamlanan Görev', acik: 'Açık Görev', geciken: 'Geciken Görev', yaklasan_7_gun: 'Yaklaşan Termin'
});
// Gösterge sayıları laciverttir; yalnızca sıfırdan büyük geciken görev sayısı dikkat rengini alır.
const CARD_COLOUR = 'ana_lacivert';
const CARD_ATTENTION_COLOUR = 'koyu_turuncu';
const OVERDUE_COLOUR = 'gecikme';
const RULE_COLOUR = 'ana_lacivert';
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u;
const XML_ILLEGAL_CHARS = new RegExp(XML_ILLEGAL, 'gu');
const PREPARATION_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/u;
const INPUT_TEXT_FORBIDDEN = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u;

// ------------------------------------------------------------------ metin ve biçim

function fail(code, reason) {
  throw new ReportDocxError(code, reason);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Güvenilmez ya da sunucu metnini XML metin düğümü için kaçışlar; XML 1.0'da geçersiz karakter varsa reddeder. */
function xmlText(value) {
  const text = String(value);
  if (!text.isWellFormed() || XML_ILLEGAL.test(text)) fail(REPORT_DOCX_ERROR_CODES.TEXT, 'xml_karakteri');
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');
}

/** Metni Word metin parçasına çevirir; satır sonları yumuşak satır sonu olarak korunur. */
function textRun(text, rPr = '') {
  const lines = String(text).split(LINE_BREAK);
  const body = lines.map((line) => `<w:t xml:space="preserve">${xmlText(line)}</w:t>`).join('<w:br/>');
  return `<w:r>${rPr}${body}</w:r>`;
}

function evidenceText(value) {
  return value.toWellFormed().replace(XML_ILLEGAL_CHARS, '\uFFFD');
}

function formatDay(isoDay) {
  const [year, month, day] = isoDay.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** Türkçe dönem aralığı: "2–8 Kasım 2026", "28 Ekim – 3 Kasım 2026" ya da yıl aşan tam biçim. */
function formatRange(start, end) {
  if (start === end) return formatDay(start);
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${MONTHS[m2 - 1]} ${y2}`;
  if (y1 === y2) return `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]} ${y2}`;
  return `${formatDay(start)} – ${formatDay(end)}`;
}

const ISTANBUL = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function istanbulParts(date) {
  return Object.fromEntries(ISTANBUL.formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}

function formatInstant(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) fail(REPORT_DOCX_ERROR_CODES.EVIDENCE, 'veri_ani');
  const p = istanbulParts(date);
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year}, ${p.hour}:${p.minute}`;
}

function formatIstanbulDay(date) {
  const p = istanbulParts(date);
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year}`;
}

function formatShortDay(value) {
  if (!value) return '—';
  const [year, month, day] = value.split('-');
  return `${day}.${month}.${year}`;
}

const NUMBER = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0, signDisplay: 'negative' });
const LIST = new Intl.ListFormat('tr-TR', { style: 'long', type: 'conjunction' });

function validInputText(value, maxLength) {
  return typeof value === 'string' && Boolean(value.trim()) && value.isWellFormed()
    && Array.from(value).length <= maxLength && !INPUT_TEXT_FORBIDDEN.test(value) && !XML_ILLEGAL.test(value);
}

function requireInputText(value, maxLength, { optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'zorunlu_kunye');
  }
  if (!validInputText(value, maxLength)) {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kunye_metni');
  }
  return value.trim();
}

export function normalizeReportPreparer(person) {
  return {
    ad: validInputText(person?.name, 160) ? person.name.trim() : 'Yetkili yönetici',
    birim: [person?.department, person?.unit].find((value) => validInputText(value, 200))?.trim() ?? null
  };
}

// ------------------------------------------------------------------ yetkili kanıt izdüşümü

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Proje kodu → kanıttaki görünen proje adı (görev kanıtlarından); ad yoksa kod kullanılır. */
function projectNames(pkg, projectLabels = {}) {
  const names = new Map(Object.entries(projectLabels).map(([code, name]) => [code, evidenceText(name)]));
  for (const item of pkg.kanitlar) {
    if (item?.tur === 'gorev' && item.kesit_sonrasi_degisti !== true
      && typeof item.proje === 'string' && typeof item.proje_adi === 'string' && item.proje_adi.trim()
      && !names.has(item.proje)) names.set(item.proje, evidenceText(item.proje_adi.trim()));
  }
  for (const item of pkg.kanitlar) {
    for (const code of item?.tur === 'olcu' && Array.isArray(item.kapsam) ? item.kapsam : []) {
      if (typeof code === 'string' && !names.has(code)) names.set(code, evidenceText(code));
    }
  }
  const { tur, kimlikler } = pkg.istek.kapsam;
  for (const code of ['proje', 'projeler'].includes(tur) ? kimlikler : []) {
    if (!names.has(code)) names.set(code, evidenceText(code));
  }
  const counts = new Map();
  for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const used = new Set(counts.keys());
  for (const code of [...names.keys()].sort()) {
    const name = names.get(code);
    if (counts.get(name) === 1) continue;
    const base = `${name} (${evidenceText(code)})`;
    let unique = base;
    for (let suffix = 2; used.has(unique); suffix += 1) unique = `${base} [${suffix}]`;
    used.add(unique);
    names.set(code, unique);
  }
  return names;
}

// Ekip kapsamının sunucu takma adları (ör. Stüdyo'nun "Tüm ekibim" seçimi) kanıtta istek değeriyle kalır; belgede ve
// önizlemede ham kimlik yerine okunur kurumsal etiket gösterilir. Adı verilmiş ekipler kendi adıyla kalır.
const TEAM_SCOPE_LABELS = Object.freeze({
  all: 'Tüm ekip',
  unit: 'Birim düzeyindeki ekip',
  department: 'Müdürlük düzeyindeki ekip',
  directorate: 'Direktörlük düzeyindeki ekip'
});

/** Sunucu takma adının okunur etiketi; adı verilmiş ekipte `undefined`. */
export function reportTeamAliasLabel(name) {
  const folded = foldText(name);
  return Object.hasOwn(REPORT_TEAM_SCOPE_ALIASES, folded) ? TEAM_SCOPE_LABELS[REPORT_TEAM_SCOPE_ALIASES[folded]] : undefined;
}

function reportScope(pkg, names, completions, personScopeOrdinal) {
  const { tur, kimlikler } = pkg.istek.kapsam;
  const codes = kimlikler.map(evidenceText);
  if (tur === 'proje') {
    const name = names.get(kimlikler[0]);
    const codeSuffix = ` (${codes[0]})`;
    const label = `${name.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFC') === codes[0] || name.includes(codeSuffix) ? name : name + codeSuffix} Projesi`;
    return { label: label.length <= 200 ? label : `${codes[0]} Projesi` };
  }
  if (tur === 'projeler') {
    const label = `${LIST.format(kimlikler.map((code) => names.get(code)))} Projeleri`;
    const codeLabel = `${LIST.format(codes)} Projeleri`;
    if (label.length <= 200) return { label };
    if (codeLabel.length <= 200) return { label: codeLabel };
    return { label: `${NUMBER.format(codes.length)} seçili proje`, projectCodes: LIST.format(codes) };
  }
  const fallback = kimlikler[0].split(ORGANIZATION_PATH_SEPARATOR)
    .map((part) => part === UNASSIGNED_DIRECTORATE ? UNASSIGNED_DIRECTORATE_LABEL : part)
    .filter(Boolean).join(' > ');
  const name = evidenceText(completions.scopeName ?? fallback).trim();
  if (tur === 'ekip' && pkg.istek.kapsam.secici === 'ekip_adi') return { label: codes[0] };
  const teamAlias = tur === 'ekip' ? reportTeamAliasLabel(name) : undefined;
  const label = tur === 'kisi' ? `${studioPersonScopeName(name, personScopeOrdinal)} (bireysel)` : teamAlias ?? name;
  return { label };
}

function completenessLabel(item) {
  return item?.tamlik === 'complete' ? 'Tam' : 'Kısmi';
}

function buildFacts(pkg, projectLabels) {
  return { names: projectNames(pkg, projectLabels), ...reportVisualFacts(pkg) };
}

// ------------------------------------------------------------------ girdi doğrulaması

function requireStyle(style) {
  const sections = style?.yapi?.bolumler;
  const palette = style?.palet;
  if (!isPlainObject(style) || style.sema !== 'bilgin-rapor-stili' || !Array.isArray(sections) || !isPlainObject(palette)
    || !isPlainObject(style.sablon?.belge_ozellikleri) || !isPlainObject(style.gorseller?.kapak_varyantlari)
    || !Array.isArray(style.ozellestirme?.serbest?.gorseller) || !Array.isArray(style.ozellestirme?.serbest?.bolumler)
    || !isPlainObject(style.logo?.yerlesim)) {
    fail(REPORT_DOCX_ERROR_CODES.STYLE, 'stil_belgesi');
  }
  for (const box of [style.logo.yerlesim.en_buyuk_mm]) {
    if (!isPlainObject(box) || ![box.genislik, box.yukseklik].every((mm) => (
      Number.isFinite(mm) && mm >= 1 / MM_EMU && mm <= MAX_DRAWING_EXTENT_EMU / MM_EMU
    ))) fail(REPORT_DOCX_ERROR_CODES.STYLE, 'logo_alani');
  }
  const cards = style.gorseller.gosterge_kartlari;
  if (!Array.isArray(cards) || cards.length > Object.keys(CARD_LABELS).length || new Set(cards).size !== cards.length
    || cards.some((name) => typeof name !== 'string' || !Object.hasOwn(CARD_LABELS, name))) {
    fail(REPORT_DOCX_ERROR_CODES.STYLE, 'gosterge_kartlari');
  }
  for (const name of [CARD_COLOUR, CARD_ATTENTION_COLOUR, OVERDUE_COLOUR, RULE_COLOUR]) paletteHex(style, name);
  return style;
}

function requireLogo(asset) {
  if (asset === null) return null;
  if (!isPlainObject(asset) || (asset.svg !== null && !(Buffer.isBuffer(asset.svg) && asset.svg.length)) || !Buffer.isBuffer(asset.png) || !asset.png.length
    || ![asset.genislik, asset.yukseklik].every((px) => Number.isSafeInteger(px) && px > 0)) {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'logo_varligi');
  }
  return asset;
}

function paletteHex(style, key) {
  const palette = style.palet;
  const value = palette[key] ?? palette.destek?.[key] ?? palette.notr?.[key]
    ?? (key.includes('_') ? palette.tonlar?.[key.split('_')[0]]?.[key.split('_')[1]] : undefined);
  if (typeof value !== 'string' || !/^[0-9A-F]{6}$/iu.test(value)) fail(REPORT_DOCX_ERROR_CODES.STYLE, 'renk');
  return value.toUpperCase();
}

function requirePlanAndDraft(plan, draft, style, pkg) {
  if (!reportPlanMatchesEvidence(plan, pkg) || !reportDraftMatchesPlan(draft, plan)) {
    fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'kanit_bagi');
  }
  if (!isPlainObject(plan) || plan.sozlesme !== REPORT_WRITING_CONTRACT || !Array.isArray(plan.bolumler) || !plan.bolumler.length) {
    fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan');
  }
  if (plan.stil_surumu !== style.surum) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan_stil_surumu');
  const styleSections = new Map(style.yapi.bolumler.filter((entry) => entry.sahip === 'model').map((entry) => [entry.kimlik, entry]));
  const personScope = pkg.istek.kapsam.tur === 'kisi';
  if (plan.yapi) {
    // 4I-E2: plan köken bağıyla (yalnızca plan kurucusunun çıktısı) gelir; başlıklar yönetici seçimi olabilir. Belge
    // aşaması kimlik, rol, başlık biçimi ve tekilliğini yeniden denetler; açılış ilk, kapanış son anlatı bölümüdür.
    if (plan.yapi.surum !== REPORT_STRUCTURE_VERSION || plan.bolumler.length > REPORT_STRUCTURE_LIMITS.maxNarrativeSections) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan_yapisi');
    const headings = new Set(['Ekler'].map(reportHeadingKey));
    for (const section of plan.bolumler) {
      const custom = typeof section?.kimlik === 'string' && REPORT_CUSTOM_SECTION_ID.test(section.kimlik);
      const roleValid = custom ? REPORT_CUSTOM_SECTION_ROLES.includes(section.rol) : styleSections.has(section?.kimlik) && REPORT_CANONICAL_ROLES[section.kimlik] === section.rol;
      const key = typeof section?.baslik === 'string' ? reportHeadingKey(section.baslik) : '';
      const declared = styleSections.get(section?.kimlik);
      const styleHeading = personScope && declared?.baslik_kisi ? declared.baslik_kisi : declared?.baslik;
      const invalidOverride = section?.baslik !== styleHeading && key
        && (Array.from(section.baslik).length > REPORT_STRUCTURE_LIMITS.maxHeadingChars || LINE_BREAK.test(section.baslik));
      if (!roleValid || !key || invalidOverride
        || headings.has(key) || typeof section.zorunlu !== 'boolean' || (custom && !section.zorunlu)) {
        fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan_bolumu');
      }
      headings.add(key);
    }
    if (plan.bolumler[0].kimlik !== 'yonetici_degerlendirmesi' || plan.bolumler.at(-1).kimlik !== 'genel_sonuc') fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan_yapisi');
  } else {
    for (const section of plan.bolumler) {
      const declared = styleSections.get(section?.kimlik);
      const expectedTitle = personScope && declared?.baslik_kisi ? declared.baslik_kisi : declared?.baslik;
      if (!declared || section.baslik !== expectedTitle || typeof section.zorunlu !== 'boolean') fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'plan_bolumu');
    }
  }
  if (!isPlainObject(draft) || draft.sozlesme !== REPORT_WRITING_CONTRACT || !Array.isArray(draft.bolumler) || !draft.bolumler.length) {
    fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'taslak');
  }
  const planIds = plan.bolumler.map((section) => section.kimlik);
  let previous = -1;
  const written = new Map();
  for (const section of draft.bolumler) {
    const index = planIds.indexOf(section?.kimlik);
    // Taslak yalnızca plandaki bölümleri, plan sırasıyla ve en çok bir kez taşıyabilir.
    const rich = Array.isArray(section?.paragraflar) && section.paragraflar.some((paragraph) => paragraph?.bicim !== undefined);
    const maxParagraphs = rich ? RICH_TEXT_LIMITS.maxBlocksPerSection : REPORT_DRAFT_LIMITS.maxParagraphsPerSection;
    if (index <= previous || !Array.isArray(section.paragraflar) || !section.paragraflar.length
      || section.paragraflar.length > maxParagraphs) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'taslak_bolumu');
    previous = index;
    for (const [index, paragraph] of section.paragraflar.entries()) {
      const separator = paragraph?.metin === '' && paragraph.bicim?.blok === 'paragraf'
        && section.paragraflar[index - 1]?.bicim?.blok === 'numara' && section.paragraflar[index + 1]?.bicim?.blok === 'numara';
      if (typeof paragraph?.metin !== 'string' || (!separator && !paragraph.metin.trim()) || Array.from(paragraph.metin).length > REPORT_DRAFT_LIMITS.maxParagraphChars) {
        fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'paragraf');
      }
      if (rich) requireRichParagraph(paragraph);
    }
    const highlight = section.one_cikan_tespit;
    if (highlight !== null && highlight !== undefined && (section.kimlik !== 'yonetici_degerlendirmesi' || typeof highlight.metin !== 'string'
      || !highlight.metin.trim() || Array.from(highlight.metin).length > REPORT_DRAFT_LIMITS.maxHighlightChars)) {
      fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'one_cikan_tespit');
    }
    written.set(section.kimlik, section);
  }
  if (plan.bolumler.some((section) => section.zorunlu && !written.has(section.kimlik))) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'zorunlu_bolum');
  return written;
}

/** Yöneticinin düzenlediği paragrafın kapalı biçimi: blok türü, biçim işaretleri ve düz metinle birebir aynı parçalar. */
function requireRichParagraph(paragraph) {
  const format = paragraph.bicim;
  if (!isPlainObject(format) || Object.keys(format).some((key) => !['blok', 'parcalar'].includes(key))
    || !RICH_TEXT_BLOCK_TYPES.includes(format.blok) || !Array.isArray(format.parcalar)
    || format.parcalar.length > RICH_TEXT_LIMITS.maxRunsPerBlock) {
    fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'zengin_metin');
  }
  for (const run of format.parcalar) {
    if (!isPlainObject(run) || typeof run.metin !== 'string' || !run.metin || LINE_BREAK.test(run.metin)
      || Object.keys(run).some((key) => key !== 'metin' && (!RICH_TEXT_MARKS.includes(key) || run[key] !== true))) {
      fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'zengin_metin');
    }
  }
  const text = format.parcalar.map((run) => run.metin).join('');
  const limit = format.blok === 'alt_baslik' ? RICH_TEXT_LIMITS.maxHeadingChars : RICH_TEXT_LIMITS.maxBlockChars;
  if (text !== paragraph.metin || Array.from(text).length > limit) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'zengin_metin');
}

const APPROVAL_STATES = Object.freeze(['taslak', 'onaylandi']);

function requireOptions(options, style, plan, sourcePackage, activeSections) {
  const raw = options ?? {};
  if (!isPlainObject(raw)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'secenekler');
  const variants = style.gorseller.kapak_varyantlari;
  const defaultCover = Object.keys(variants).find((key) => variants[key]?.varsayilan === true);
  const kapak = raw.kapak ?? defaultCover;
  if (typeof kapak !== 'string' || !Object.hasOwn(variants, kapak)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kapak');
  const gorseller = raw.gorseller ?? plan.bilesenler?.gorseller ?? style.ozellestirme.varsayilanlar?.gorseller;
  if (!style.ozellestirme.serbest.gorseller.includes(gorseller)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'gorseller');
  const closed = raw.kapaliBolumler ?? plan.kapali_bolumler ?? [];
  if (!Array.isArray(closed) || closed.some((id) => !style.ozellestirme.serbest.bolumler.includes(id))) {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kapali_bolumler');
  }
  // Riskler ve öncelikler kapatma tercihi yazar planına işlenmiştir; belge aşaması bu tercihi değiştiremez.
  const planClosed = new Set(plan.kapali_bolumler ?? []);
  for (const id of ['riskler', 'oncelikler']) {
    if (closed.includes(id) !== planClosed.has(id)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kapali_bolum_plan_uyumsuz');
  }
  // 4I-D onay ve düzenleme üstverisi: üretici onay VERMEZ; Stüdyo sunucuda doğruladığı durumu yalnızca belgeye yazdırır.
  const onay = raw.onay ?? 'taslak';
  if (!APPROVAL_STATES.includes(onay)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'onay');
  const onayAni = raw.onayAni ?? null;
  if (onay === 'onaylandi' ? !(typeof onayAni === 'string' && PREPARATION_TIMESTAMP.test(onayAni) && parseIsoTimestampNanos(onayAni) !== null) : onayAni !== null) {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'onay_ani');
  }
  const taslakSurumu = raw.taslakSurumu ?? null;
  if (taslakSurumu !== null && !(Number.isSafeInteger(taslakSurumu) && taslakSurumu > 0)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'taslak_surumu');
  const edited = raw.duzenlenenBolumler ?? [];
  const planIds = new Set(plan.bolumler.map((section) => section.kimlik));
  if (!Array.isArray(edited) || edited.some((id) => typeof id !== 'string' || !planIds.has(id)) || new Set(edited).size !== edited.length) {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'duzenlenen_bolumler');
  }
  // 4I-E1: ek kaynakların içeriksiz özeti; verilmezse belge bugünküyle birebir aynıdır.
  if (raw.ekKaynaklar != null) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'ek_kaynaklar');
  const kayitlarDegisti = raw.kayitlarDegisti === undefined ? false : raw.kayitlarDegisti;
  if (kayitlarDegisti !== null && typeof kayitlarDegisti !== 'boolean') fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kayitlar_degisti');
  const ekKaynaklar = sourcePackage ? summarizeSources(sourcePackage) : null;
  // 4I-E2: rapor yapısının içeriksiz özeti (başlık metni ve kaynak adı içermez); yapı yoksa `null`.
  const written = new Set(activeSections ?? plan.bolumler.map((section) => section.kimlik));
  const yapi = plan.yapi ? {
    kip: plan.yapi.kip,
    yaklasim: plan.yapi.yaklasim,
    ozelBolum: plan.bolumler.filter((section) => section.ozel).length,
    kisitli: Boolean(plan.yapi.kisitli),
    haric: plan.yapi.haric_kaynaklar.length,
    duzenNotu: reportStructureOrderNote(plan, written)
  } : null;
  const grafikOlcusu = raw.grafikOlcusu ?? 'normal';
  if (!REPORT_CHART_SCALES.includes(grafikOlcusu)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'grafik_olcusu');
  const karsilastirmaTablosu = raw.karsilastirmaTablosu ?? false;
  if (typeof karsilastirmaTablosu !== 'boolean') fail(REPORT_DOCX_ERROR_CODES.INPUT, 'karsilastirma_tablosu');
  return { kapak, gorseller, grafikOlcusu, karsilastirmaTablosu, yerlesim: raw.yerlesim, bilesenli: Boolean(plan.bilesenler), ekleriKapat: closed.includes('ekler'), onay, onayAni, taslakSurumu, duzenlenenBolumler: [...edited], ekKaynaklar, yapi, kayitlarDegisti };
}

function requireSourcePackage(value) {
  if (value === null) return null;
  try {
    return validateReportSourcePackage(value);
  } catch {
    fail(REPORT_DOCX_ERROR_CODES.INPUT, 'ek_kaynaklar');
  }
}

function summarizeSources(sourcePackage) {
  const documents = sourcePackage.kaynaklar.filter((source) => source.tur === 'belge');
  const count = (type) => documents.filter((source) => source.dosya_turu === type).length;
  return {
    docx: count('docx'), pdf: count('pdf'), xlsx: count('xlsx'),
    ekBilgi: sourcePackage.kaynaklar.some((source) => source.tur === 'yonetici_notu'),
    islenmeyenIcerik: documents.some((document) => reportSourceHasUnprocessedContent(document.uyarilar)),
    kapsamli: documents.filter((document) => document.kapsam).length
  };
}

/**
 * Kaynak notunun ek kaynak cümleleri: kaynakların türü ve sayısı, Rota kaydı olmadıkları ve görsellerin analiz
 * edilmediği açıkça yazılır. Dosya adı ve içerik belgeye yazılmaz.
 */
function supplementarySourceSentences(summary) {
  const parts = [
    summary.docx ? `${NUMBER.format(summary.docx)} Word belgesi` : null,
    summary.pdf ? `${NUMBER.format(summary.pdf)} PDF belgesi` : null,
    summary.xlsx ? `${NUMBER.format(summary.xlsx)} Excel çalışma kitabı` : null,
    summary.ekBilgi ? 'yöneticinin ek bilgi notu' : null
  ].filter(Boolean);
  const documents = summary.docx + summary.pdf + summary.xlsx;
  const sentences = [`Rapor hazırlanırken yönetici şu ek kaynakları sağlamıştır: ${LIST.format(parts)}.`];
  sentences.push(documents
    ? 'Bu kaynaklar doğrulanmış Rota kaydı değildir; yalnızca metin ve tablo içerikleri bu rapor için geçici olarak işlenmiş, belgelerdeki görseller, grafikler, diyagramlar ve taranmış sayfalar analiz edilmemiştir.'
    : 'Ek bilgi notu doğrulanmış Rota kaydı değildir.');
  if (summary.islenmeyenIcerik) sentences.push('Ek belgelerin işlenmeyen ya da dışarıda bırakılan bölümleri inceleme sırasında yöneticiye uyarı olarak gösterilmiştir.');
  // 4I-E4B: kapsam seçilmediyse cümle yazılmaz; önceki belgeler bayt düzeyinde aynı kalır.
  if (summary.kapsamli) sentences.push(`${NUMBER.format(summary.kapsamli)} belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığı kullanılmıştır.`);
  return sentences;
}

// ------------------------------------------------------------------ şablon blokları

/** `w:body` içindeki üst düzey paragraf, tablo ve bölüm ayarı bloklarını sırasıyla döndürür (güvenilir kanonik şablon). */
function topLevelBlocks(body) {
  const blocks = [];
  const tag = /<(\/?)w:(p|tbl|sectPr)(?=[\s>/])[^>]*?(\/?)>/gu;
  let depth = 0;
  let start = 0;
  for (const match of body.matchAll(tag)) {
    const [, closing, , selfClosing] = match;
    if (!closing && !selfClosing) {
      if (depth === 0) start = match.index;
      depth += 1;
    } else if (closing) {
      depth -= 1;
      if (depth === 0) blocks.push(body.slice(start, match.index + match[0].length));
    } else if (depth === 0) {
      blocks.push(match[0]);
    }
  }
  if (depth !== 0) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'govde');
  return blocks;
}

const placeholdersOf = (xml) => [...xml.matchAll(/\{\{([A-Z0-9_]+)\}\}/gu)].map((match) => match[1]);
const unescapeXml = (text) => text.replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&quot;/gu, '"').replace(/&amp;/gu, '&');
const WORD_TEXT = /(<w:t(?:\s[^>]*)?>)([^<]*)(<\/w:t>)/gu;
const visibleText = (xml) => unescapeXml([...xml.matchAll(WORD_TEXT)].map((match) => match[2]).join(''));
const SCOPE_TOTAL_LABEL = 'Kapsam Toplamı';

// Şablon parçalarının doğrudan çocuklarını bulur, özgün XML'i yalnızca düzenlenen özelliklerde değiştirir.
function wordChildren(xml, declaredNamespaces, inheritedNamespaces) {
  const { parser } = templateParser('word_bicimi', Boolean(inheritedNamespaces), inheritedNamespaces);
  const children = [];
  let depth = 0;
  let ns;
  parser.on('opentag', (tag) => {
    if (depth === 0 && inheritedNamespaces) ns = { ...inheritedNamespaces, ...tag.ns };
    const { name, attributes } = inheritedNamespaces ? {
      name: tag.uri === WORD_NS ? 'w:' + tag.local : tag.name,
      attributes: Object.fromEntries(Object.values(tag.attributes).map(({ name, uri, local, value }) =>
        [uri === WORD_NS ? 'w:' + local : name, value]))
    } : tag;
    if (depth === 0 && declaredNamespaces) {
      for (const [attribute, value] of Object.entries(attributes)) {
        if (attribute === 'xmlns' || attribute.startsWith('xmlns:')) declaredNamespaces.set(attribute, value);
      }
    }
    if (depth === 1) children.push({ name, attributes, ns, rawAttributes: tag.attributes, start: xml.lastIndexOf('<', parser.position - 1) });
    depth += 1;
  });
  parser.on('closetag', () => {
    depth -= 1;
    if (depth === 1) children.at(-1).end = parser.position;
  });
  parser.write(xml).close();
  return children;
}

const elementXml = (xml, element) => xml.slice(element.start, element.end);
const replaceElement = (xml, element, replacement) => xml.slice(0, element.start) + replacement + xml.slice(element.end);
const namespaceDeclarations = (namespaces) => [...namespaces].map(([name, uri]) => ` ${name}="${xmlText(uri)}"`).join('');

function paragraphProperties(xml, documentNamespaces, declaredNamespaces) {
  if (!/^<w:p(?=[\s>/])/u.test(xml)) return '';
  if (!documentNamespaces) {
    const properties = wordChildren(xml).find(({ name }) => name === 'w:pPr');
    return properties ? elementXml(xml, properties) : '';
  }
  const properties = wordChildren(xml, declaredNamespaces).find((element) =>
    wordPropertyName(element, declaredNamespaces, documentNamespaces) === 'pPr');
  return properties ? elementXml(xml, properties) : '';
}

const CUSTOM_SECTION_PARAGRAPH_FORMATS = new Set([
  'pStyle', 'keepNext', 'keepLines', 'widowControl', 'pBdr', 'shd', 'tabs',
  'spacing', 'ind', 'contextualSpacing', 'jc', 'textAlignment'
]);

function wordPropertyName({ name, attributes }, localNamespaces, documentNamespaces) {
  const colon = name.indexOf(':');
  const namespace = colon < 0 ? 'xmlns' : 'xmlns:' + name.slice(0, colon);
  const uri = attributes[namespace] ?? localNamespaces.get(namespace) ?? documentNamespaces.get(namespace);
  return uri === WORD_NS ? name.slice(colon + 1) : null;
}

// Özel bölüm yeni bir paragraftır. Kapanıştan biçim alınır; öznitelikler, alanlar ve bölüm ayarları taşınmaz.
function customSectionParagraphProperties(templateBlock, documentNamespaces) {
  const declaredNamespaces = new Map();
  const properties = wordChildren(templateBlock, declaredNamespaces).find((element) =>
    wordPropertyName(element, declaredNamespaces, documentNamespaces) === 'pPr');
  if (!properties) return '';
  const pPr = elementXml(templateBlock, properties);
  const formatting = wordChildren(pPr, declaredNamespaces).filter((element) =>
    CUSTOM_SECTION_PARAGRAPH_FORMATS.has(wordPropertyName(element, declaredNamespaces, documentNamespaces)));
  if (!formatting.length) return '';
  return `<w:pPr${namespaceDeclarations(declaredNamespaces)}>${formatting.map((element) => elementXml(pPr, element)).join('')}</w:pPr>`;
}

function styleOf(xml) {
  const properties = paragraphProperties(xml);
  return properties ? wordChildren(properties).find(({ name }) => name === 'w:pStyle')?.attributes['w:val'] ?? null : null;
}

function replaceHeading(xml, title) {
  if (visibleText(xml) === title) return xml;
  let placed = false;
  return xml.replace(WORD_TEXT, (match, open, value, close) => {
    if (!value) return match;
    const content = placed ? '' : xmlText(title);
    placed = true;
    return open + content + close;
  });
}

function numberCaption(xml, kind, number) {
  const fields = wordChildren(xml).filter(({ name }) => name === 'w:fldSimple');
  const field = fields[0];
  const instruction = field?.attributes['w:instr']?.trim().replace(/\s+/gu, ' ');
  if (fields.length !== 1 || instruction !== ('SEQ ' + kind + ' \\* ARABIC')) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'baslik_sira_alani');
  }
  const fieldXml = elementXml(xml, field);
  const runs = wordChildren(fieldXml);
  if (!/^\d+$/u.test(visibleText(fieldXml)) || !runs.every(({ name }) => name === 'w:r')
    || runs.some((run) => wordChildren(elementXml(fieldXml, run)).some(({ name }) => name !== 'w:rPr' && name !== 'w:t'))) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'baslik_sira_alani');
  }
  return replaceElement(xml, field, replaceHeading(fieldXml, String(number)));
}

function fillTokens(xml, values) {
  const filled = new Set();
  const result = xml.replace(/\{\{([A-Z0-9_]+)\}\}/gu, (token, name) => {
    if (!Object.hasOwn(values, name)) return token;
    filled.add(name);
    return xmlText(values[name]);
  });
  if (filled.size !== Object.keys(values).length) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_tutucu');
  return result;
}

const fill = (xml, name, value) => fillTokens(xml, { [name]: value });

/** Yer tutucuyu taşıyan metin parçasını (w:r) verilen XML ile değiştirir. */
function replaceRun(xml, name, replacement) {
  const token = `{{${name}}}`;
  const { parser } = templateParser('word_bicimi', false);
  const openRuns = [];
  let depth = 0;
  let matched = null;
  parser.on('opentag', ({ name: tag }) => {
    depth += 1;
    if (tag === 'w:r') {
      openRuns.push({ start: xml.lastIndexOf('<', parser.position - 1), depth, text: '', textDepth: 0 });
    } else {
      const run = openRuns.at(-1);
      if (run?.depth === depth - 1) {
        if (tag === 'w:t') run.textDepth = depth;
        else if (tag !== 'w:rPr') run.text += '\n';
      }
    }
  });
  const appendText = (text) => {
    const run = openRuns.at(-1);
    if (run?.textDepth === depth) run.text += text;
  };
  parser.on('text', appendText);
  parser.on('cdata', appendText);
  parser.on('closetag', () => {
    const run = openRuns.at(-1);
    if (run?.textDepth === depth) run.textDepth = 0;
    if (run?.depth === depth) {
      openRuns.pop();
      if (run.text.includes(token) && (!matched || run.start < matched.start)) {
        matched = { start: run.start, end: parser.position };
      }
    }
    depth -= 1;
  });
  parser.write(xml).close();
  if (matched) {
    const updated = typeof replacement === 'function' ? replacement(elementXml(xml, matched)) : replacement;
    return replaceElement(xml, matched, updated);
  }
  fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, `yer_tutucu:${name}`);
}

function resizeTitleRun(run, size) {
  const sizes = `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
  const properties = wordChildren(run).find(({ name }) => name === 'w:rPr');
  if (!properties) {
    const start = run.indexOf('>') + 1;
    return run.slice(0, start) + `<w:rPr>${sizes}</w:rPr>` + run.slice(start);
  }
  let xml = elementXml(run, properties);
  if (xml.endsWith('/>')) {
    xml = xml.slice(0, -2) + `>${sizes}</w:rPr>`;
  } else {
    const oldSizes = wordChildren(xml).filter(({ name }) => name === 'w:sz' || name === 'w:szCs');
    const start = oldSizes[0]?.start ?? xml.lastIndexOf('</');
    for (const element of oldSizes.reverse()) xml = replaceElement(xml, element, '');
    xml = xml.slice(0, start) + sizes + xml.slice(start);
  }
  return replaceElement(run, properties, xml);
}

function validateTemplateTokens(xml, expected) {
  const actual = placeholdersOf(xml);
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_tutucular');
  }
}

/** Narrative paragrafı şablon paragraf özellikleriyle çoğaltır; dul/yetim satır denetimi açıkça etkinleştirilir. */
function narrativeParagraphs(templateBlock, paragraphs, pPrOverride = null, documentNamespaces = null) {
  const paragraphNamespaces = new Map();
  let pPr = pPrOverride ?? paragraphProperties(templateBlock, documentNamespaces, paragraphNamespaces);
  const widow = '<w:widowControl/>';
  if (!pPr || pPr.endsWith('/>')) {
    const name = pPr ? /^<([^\s/>]+)/u.exec(pPr)[1] : 'w:pPr';
    pPr = (pPr ? pPr.slice(0, -2) + '>' : '<w:pPr>') + widow + '</' + name + '>';
  } else {
    const preceding = ['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr'];
    const declaredNamespaces = new Map();
    const children = wordChildren(pPr, declaredNamespaces);
    const inheritedNamespaces = documentNamespaces && new Map([...documentNamespaces, ...paragraphNamespaces]);
    const wordName = (element) => {
      if (!inheritedNamespaces) return element.name;
      const localName = wordPropertyName(element, declaredNamespaces, inheritedNamespaces);
      return localName ? 'w:' + localName : null;
    };
    const existing = children.find((element) => wordName(element) === 'w:widowControl');
    const next = children.find((element) => !preceding.includes(wordName(element)));
    const index = next?.start ?? pPr.lastIndexOf('</');
    pPr = existing ? replaceElement(pPr, existing, widow) : pPr.slice(0, index) + widow + pPr.slice(index);
  }
  const namespaces = namespaceDeclarations(paragraphNamespaces);
  return paragraphs.map((text) => `<w:p${namespaces}>${pPr}${textRun(text)}</w:p>`).join('');
}

/**
 * Yöneticinin düzenlediği zengin metin bloklarını kurumsal stillerle yazar (4I-D). Biçim yalnızca kalın, italik ve
 * altı çizili parça özelliğidir; yazı tipi, renk, boyut ve hizalama stilden gelir. Her numaralı liste kendi numara
 * örneğiyle 1'den başlar. Metin XML olarak kaçışlanır; düzyazı değiştirilmez.
 */
function richNarrativeParagraphs(paragraphs, allocateNumbering) {
  const out = [];
  let listNumId = null;
  let previousBlock = null;
  for (const paragraph of paragraphs) {
    const { blok, parcalar } = paragraph.bicim;
    let pPr;
    if (blok === 'numara') {
      if (previousBlock !== 'numara') listNumId = allocateNumbering();
      pPr = `<w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES.numara}"/><w:widowControl/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${listNumId}"/></w:numPr></w:pPr>`;
    } else if (blok === 'alt_baslik') {
      pPr = `<w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES.alt_baslik}"/><w:keepNext/><w:widowControl/></w:pPr>`;
    } else {
      pPr = `<w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES[blok]}"/><w:widowControl/></w:pPr>`;
    }
    previousBlock = blok;
    const runs = parcalar.map((run) => {
      const marks = (run.kalin ? '<w:b/><w:bCs/>' : '') + (run.italik ? '<w:i/><w:iCs/>' : '') + (run.alti_cizili ? '<w:u w:val="single"/>' : '');
      return textRun(run.metin, marks ? `<w:rPr>${marks}</w:rPr>` : '');
    }).join('');
    out.push(`<w:p>${pPr}${runs}</w:p>`);
  }
  return out.join('');
}

/** Şablondaki numaralı madde stilinin soyut numara tanımı; her yeni liste için yeniden başlayan örnek üretilir. */
function numberingAllocator(stylesXml, numberingXml, documentRels, types) {
  const reason = 'numarali_madde';
  const added = [];
  let insertAt = -1;
  let next = 1;
  let abstractId;
  const load = () => {
    const links = documentRels.filter(({ type }) => type === `${NS_R}/numbering`);
    const part = '/' + NUMBERING_PART;
    const type = types.overrides.get(part)?.type ?? types.defaults.get('xml')?.type;
    if (type !== NUMBERING_CONTENT_TYPE || links.length !== 1 || relationshipTarget(DOCUMENT_REL_PART, links[0].target) !== part) {
      fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, reason);
    }
    const child = (xml, name) => {
      if (!xml) return '';
      const entry = wordChildren(xml).find((item) => item.name === name);
      return entry ? elementXml(xml, entry) : '';
    };
    const styles = wordChildren(stylesXml);
    const numberingStyle = (styleId) => {
      const style = styles.find(({ name, attributes }) =>
        name === 'w:style' && attributes['w:type'] === 'paragraph' && attributes['w:styleId'] === styleId);
      const properties = style ? child(child(elementXml(stylesXml, style), 'w:pPr'), 'w:numPr') : '';
      return properties ? wordChildren(properties) : [];
    };
    const { parser, invalid } = templateParser(reason);
    const definitions = new Map();
    let cleanupAt = -1;
    const abstracts = new Map();
    let depth = 0;
    let numId = null;
    let abstract = null;
    let level = null;
    let overriddenLevel = null;
    const overrides = new Map();
    const id = (value) => {
      if (!/^\+?\d+$/u.test(value?.trim() ?? '') || !Number.isSafeInteger(Number(value))) invalid();
      return Number(value);
    };
    parser.on('opentag', ({ uri, local, attributes, ns }) => {
      if (depth === 0 && (uri !== WORD_NS || local !== 'numbering' || ns.w !== WORD_NS)) invalid();
      const wordAttribute = (name) => Object.values(attributes).find((attribute) => attribute.uri === WORD_NS && attribute.local === name)?.value;
      if (uri === WORD_NS && depth === 1 && local === 'numIdMacAtCleanup' && cleanupAt < 0) {
        cleanupAt = numberingXml.lastIndexOf('<', parser.position - 1);
      }
      if (uri === WORD_NS && depth === 1 && local === 'num') {
        numId = id(wordAttribute('numId'));
        if (definitions.has(numId)) invalid();
        definitions.set(numId, null);
        next = Math.max(next, numId + 1);
      }
      if (uri === WORD_NS && depth === 1 && local === 'abstractNum') {
        const key = id(wordAttribute('abstractNumId'));
        if (abstracts.has(key)) invalid();
        abstract = new Map();
        abstracts.set(key, abstract);
      }
      if (uri === WORD_NS && depth === 2 && abstract && local === 'lvl') {
        const index = id(wordAttribute('ilvl'));
        if (abstract.has(index)) invalid();
        level = { formats: [], labels: [] };
        abstract.set(index, level);
      }
      if (uri === WORD_NS && depth === 2 && numId !== null && local === 'lvlOverride') {
        overriddenLevel = id(wordAttribute('ilvl'));
      }
      if (uri === WORD_NS && depth === 3 && overriddenLevel !== null && local === 'lvl') {
        const key = `${numId}:${overriddenLevel}`;
        if (overrides.has(key)) invalid();
        level = { formats: [], labels: [] };
        overrides.set(key, level);
      }
      if (uri === WORD_NS && level && ((depth === 3 && abstract) || (depth === 4 && overriddenLevel !== null))) {
        if (local === 'numFmt') level.formats.push(wordAttribute('val'));
        if (local === 'lvlText') level.labels.push(wordAttribute('val'));
      }
      if (uri === WORD_NS && depth === 2 && numId !== null && local === 'abstractNumId') definitions.set(numId, id(wordAttribute('val')));
      depth += 1;
    });
    parser.on('closetag', () => {
      depth -= 1;
      if (depth === 3 && overriddenLevel !== null) level = null;
      if (depth === 2) { level = null; overriddenLevel = null; }
      if (depth === 1) { numId = null; abstract = null; }
      if (depth === 0) insertAt = numberingXml.lastIndexOf('</', parser.position - 1);
    });
    parser.write(numberingXml).close();
    if (cleanupAt >= 0) insertAt = cleanupAt;
    const styleValue = (style, name) => numberingStyle(style).find((item) => item.name === name)?.attributes['w:val'];
    const decimalId = id(styleValue('BilginNumaraliMadde', 'w:numId'));
    abstractId = definitions.get(decimalId);
    const decimal = abstracts.get(abstractId)?.get(0);
    if (decimalId === 0 || decimal?.formats.length !== 1 || decimal.formats[0] !== 'decimal'
      || decimal.labels.length !== 1 || decimal.labels[0] !== '%1.' || insertAt < 0) invalid();

    const bulletId = id(styleValue('BilginListeMaddesi', 'w:numId'));
    const bulletLevel = id(styleValue('BilginListeMaddesi', 'w:ilvl') ?? '0');
    const bullet = overrides.get(`${bulletId}:${bulletLevel}`) ?? abstracts.get(definitions.get(bulletId))?.get(bulletLevel);
    if (bulletId === 0 || bullet?.formats.length !== 1 || bullet.formats[0] !== 'bullet'
      || bullet.labels.length !== 1 || !bullet.labels[0]?.trim()) invalid();
  };
  const requireCapacity = (count) => {
    if (insertAt < 0) load();
    const remaining = MAX_NUMBERING_ID - next + 1;
    if (count > remaining) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, reason);
    return remaining;
  };
  return {
    requireCapacity,
    allocate() {
      requireCapacity(1);
      const id = next;
      next += 1;
      added.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`);
      return id;
    },
    xml() {
      return added.length ? numberingXml.slice(0, insertAt) + added.join('') + numberingXml.slice(insertAt) : null;
    }
  };
}

function templateParser(reason, xmlns = true, additionalNamespaces) {
  const parser = new SaxesParser({ xmlns, additionalNamespaces });
  const invalid = () => fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, reason);
  parser.on('error', invalid);
  parser.on('doctype', invalid);
  parser.on('processinginstruction', invalid);
  return { parser, invalid };
}

function withRunColour(xml, colour, required = false) {
  const runChildren = wordChildren(xml);
  const properties = runChildren.find(({ name }) => name === 'w:rPr');
  const rPr = properties ? elementXml(xml, properties) : '';
  const children = rPr ? wordChildren(rPr) : [];
  const existing = children.find(({ name }) => name === 'w:color');
  if (required && !existing) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_stili');
  const attributes = { ...existing?.attributes, 'w:val': colour };
  delete attributes['w:themeColor'];
  delete attributes['w:themeTint'];
  delete attributes['w:themeShade'];
  const explicit = '<w:color' + Object.entries(attributes).map(([name, value]) => ` ${name}="${xmlText(value)}"`).join('') + '/>';
  if (!properties) {
    const index = runChildren[0]?.start ?? xml.lastIndexOf('</');
    return xml.slice(0, index) + '<w:rPr>' + explicit + '</w:rPr>' + xml.slice(index);
  }
  if (existing) return replaceElement(xml, properties, replaceElement(rPr, existing, explicit));
  if (rPr.endsWith('/>')) return replaceElement(xml, properties, rPr.slice(0, -2) + '>' + explicit + '</w:rPr>');
  const index = children.find(({ name }) => name === 'w:rPrChange')?.start ?? rPr.lastIndexOf('</');
  return replaceElement(xml, properties, rPr.slice(0, index) + explicit + rPr.slice(index));
}

function relationshipsOf(xml) {
  const { parser, invalid } = templateParser('iliski_bicimi');
  const rows = [];
  let depth = 0;
  parser.on('cdata', invalid);
  parser.on('text', (value) => { if (value.trim()) invalid(); });
  parser.on('opentag', ({ uri, local, attributes }) => {
    if (uri !== OPC_REL_NS) invalid();
    if (depth === 0 && local === 'Relationships') {
      depth += 1;
      return;
    }
    if (depth !== 1 || local !== 'Relationship') invalid();
    const id = attributes.Id?.value;
    const type = attributes.Type?.value;
    const target = attributes.Target?.value;
    const mode = attributes.TargetMode?.value;
    if (mode !== undefined && mode !== 'Internal') fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'dis_iliski');
    if (!id || !type || !target || target.trim() !== target) invalid();
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)|\\/iu.test(target)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'dis_iliski');
    rows.push({ id, type, target });
    depth += 1;
  });
  parser.on('closetag', () => { depth -= 1; });
  parser.write(xml).close();
  requireUniqueRelationshipIds(rows);
  return rows;
}

function requireUniqueRelationshipIds(rows) {
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'iliski_kimligi');
}

function relationshipsXml(rows) {
  requireUniqueRelationshipIds(rows);
  const body = rows.map((row) => `<Relationship Id="${xmlText(row.id)}" Type="${xmlText(row.type)}" Target="${xmlText(row.target)}"/>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<Relationships xmlns="${OPC_REL_NS}">${body}</Relationships>`;
}

function addRelationship(rows, base, type, target) {
  let id = base;
  for (let suffix = 2; rows.some((row) => row.id === id); suffix += 1) id = base + suffix;
  rows.push({ id, type, target });
  return id;
}

function relationshipTarget(part, target) {
  const base = /^(.*\/)_rels\/[^/]+\.rels$/u.exec(part)?.[1] ?? '';
  const name = target.split('#', 1)[0];
  if (!name) return null;
  try {
    return posixPath.resolve('/' + base, decodeURI(name)).toLowerCase();
  } catch {
    return null;
  }
}

function pruneCoverMedia(documentXml, unusedCover, relationshipParts, outputRels, overrides) {
  const unusedIds = new Set(unusedCover.flatMap(({ pngRel, svgRel }) => [pngRel.id, svgRel.id]));
  const { parser } = templateParser('belge_iliskileri');
  parser.on('opentag', ({ attributes }) => {
    for (const { uri, local, value } of Object.values(attributes)) {
      if (uri === NS_R || (uri === 'urn:schemas-microsoft-com:office:office' && local === 'relid')) unusedIds.delete(value);
    }
  });
  parser.write(documentXml).close();
  const documentRels = outputRels.filter(({ id }) => !unusedIds.has(id));
  relationshipParts.set(DOCUMENT_REL_PART, documentRels);
  const retainedTargets = new Set();
  for (const [part, rows] of relationshipParts) {
    for (const { target } of rows) retainedTargets.add(relationshipTarget(part, target));
  }
  const dropped = new Set(unusedCover.flatMap(({ svgPath, pngPath }) => [svgPath, pngPath])
    .filter((part) => {
      const key = part.toLowerCase();
      const relatedPart = posixPath.join(posixPath.dirname(key), '_rels', posixPath.basename(key) + '.rels');
      return !retainedTargets.has('/' + key) && !relationshipParts.has(relatedPart);
    }));
  for (const part of dropped) overrides.delete('/' + part.toLowerCase());
  return { documentRels, dropped };
}

function contentTypesOf(xml) {
  const { parser, invalid } = templateParser('parca_turu');
  const defaults = new Map();
  const overrides = new Map();
  let depth = 0;
  parser.on('cdata', invalid);
  parser.on('text', (value) => { if (value.trim()) invalid(); });
  parser.on('opentag', ({ uri, local, attributes }) => {
    if (uri !== OPC_TYPES_NS) invalid();
    if (depth === 0) {
      if (local !== 'Types') invalid();
    } else {
      if (depth !== 1 || !['Default', 'Override'].includes(local)) invalid();
      const isDefault = local === 'Default';
      const key = attributes[isDefault ? 'Extension' : 'PartName']?.value;
      const type = attributes.ContentType?.value;
      const rows = isDefault ? defaults : overrides;
      if (!key || !type || rows.has(key.toLowerCase())) invalid();
      rows.set(key.toLowerCase(), { key, type });
    }
    depth += 1;
  });
  parser.on('closetag', () => { depth -= 1; });
  parser.write(xml).close();
  return { defaults, overrides };
}

function ensureContentType(rows, key, type) {
  const lookup = key.toLowerCase();
  const existing = rows.get(lookup);
  if (existing && existing.type !== type) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'parca_turu');
  if (!existing) rows.set(lookup, { key, type });
}

function contentTypesXml({ defaults, overrides }) {
  const xml = (rows, tag, attribute) => [...rows.values()].map(({ key, type }) => (
    `<${tag} ${attribute}="${xmlText(key)}" ContentType="${xmlText(type)}"/>`
  )).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<Types xmlns="${OPC_TYPES_NS}">${xml(defaults, 'Default', 'Extension')}${xml(overrides, 'Override', 'PartName')}</Types>`;
}

function reservePartNames(used, namesFor) {
  for (let index = 1; ; index += 1) {
    const names = namesFor(index);
    const keys = names.map((name) => name.toLowerCase());
    const existing = [...used];
    // Sonek değiştirmek, şablondaki bir parçayı üretilen parçanın üst yolundan çıkaramaz.
    if (keys.some((key) => existing.some((part) => key.startsWith(part + '/')))) {
      fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'parca_adi');
    }
    if (keys.some((key) => existing.some((part) => part === key || part.startsWith(key + '/')))) continue;
    keys.forEach((key) => used.add(key));
    return names;
  }
}

function reserveDrawingIds(entries) {
  const ids = new Set();
  for (const [name, content] of entries) {
    if (!/^word\/(?:document|header[^/]*|footer[^/]*|footnotes|endnotes|comments)\.xml$/iu.test(name)) continue;
    const { parser, invalid } = templateParser('cizim_kimligi');
    parser.on('opentag', ({ uri, local, attributes }) => {
      if (uri !== WP_DRAWING_NS || local !== 'docPr') return;
      const raw = attributes.id?.value?.trim() ?? '';
      const id = Number(raw);
      if (!/^\+?\d+$/u.test(raw) || id > 0xffffffff) invalid();
      ids.add(id);
    });
    parser.write(content.toString('utf8')).close();
  }
  return (preferred) => {
    let id = preferred;
    while (ids.has(id)) id += 1;
    ids.add(id);
    return id;
  };
}

// ------------------------------------------------------------------ görseller

function fitExtent(widthPx, heightPx, box) {
  const ratio = widthPx / heightPx;
  let width = box.genislik;
  let height = width / ratio;
  if (height > box.yukseklik) {
    height = box.yukseklik;
    width = height * ratio;
  }
  return { cx: Math.max(1, Math.round(width * MM_EMU)), cy: Math.max(1, Math.round(height * MM_EMU)) };
}

function pictureRun({ id, name, pngRel, svgRel, extent, descr }) {
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
    + `<wp:extent cx="${extent.cx}" cy="${extent.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`
    + `<wp:docPr id="${id}" name="${name}" descr="${xmlText(descr)}"/>`
    + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
    + `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}.png"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${pngRel}">${svgRel ? '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">'
      + `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgRel}"/></a:ext></a:extLst>` : ''}</a:blip>`
    + '<a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${extent.cx}" cy="${extent.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

function chartRun(id, relId, descr, number) {
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
    + `<wp:extent cx="${TEXT_WIDTH_EMU}" cy="${CHART_HEIGHT_EMU}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`
    + `<wp:docPr id="${id}" name="Şekil ${number}" descr="${xmlText(descr)}"/><wp:cNvGraphicFramePr/>`
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
    + `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${relId}"/>`
    + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

function requireChartColours(style) {
  const chart = style.gorseller.sekil_1;
  const colours = chart?.renkler;
  if (chart?.olcu !== 'acik_gorev_termin_dagilimi'
    || ['geciken', 'yaklasan', 'diger'].some((key) => typeof colours?.[key] !== 'string')) {
    fail(REPORT_DOCX_ERROR_CODES.STYLE, 'sekil_1');
  }
  for (const key of ['geciken', 'yaklasan', 'diger']) paletteHex(style, colours[key]);
  for (const key of ['metin', 'ikincil_metin', 'lacivert_20', 'lacivert_40', ...COMPONENT_SLICE_COLOURS]) paletteHex(style, key);
  return colours;
}

/**
 * Açık görevlerin termin dağılımı: geciken (hedef < veri günü) ve 7 gün içinde terminli (veri günü … +6) aynı açık
 * görev nüfusunun ayrık alt kümeleridir (4I-A `isOverdue` / `isDueWithin`); kalan "daha ileri tarihli ya da terminsiz"
 * açık görevlerdir. Üç ölçü aynı kapsam, veri anı ve tamlıkta değilse grafik çizilmez. Yalnızca tek kategori doluysa
 * dağılım yoktur ve grafik yönetsel bilgi taşımadığı için çizilmez.
 */
function openTaskChartData(facts, style) {
  const { open, overdue, dueSoon } = facts;
  const later = openTaskRemainder(facts, style.gorseller.gosterge_kartlari);
  if (later === null) return null;
  const colours = requireChartColours(style);
  return {
    toplam: open.deger,
    kismi: open.tamlik !== 'complete',
    noktalar: [
      { etiket: 'Geciken', deger: overdue.deger, renk: colours.geciken },
      { etiket: '7 gün içinde terminli', deger: dueSoon.deger, renk: colours.yaklasan },
      { etiket: 'Daha ileri tarihli ya da terminsiz', deger: later, renk: colours.diger }
    ]
  };
}

function chartXml(data, style) {
  const text = (size, colour, bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}">`
    + `<a:solidFill><a:srgbClr val="${colour}"/></a:solidFill><a:latin typeface="+mn-lt"/><a:cs typeface="+mn-lt"/></a:defRPr></a:pPr><a:endParaRPr lang="tr-TR"/></a:p></c:txPr>`;
  const points = data.noktalar;
  const dPts = points.map((point, index) => `<c:dPt><c:idx val="${index}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/>`
    + `<c:spPr><a:solidFill><a:srgbClr val="${paletteHex(style, point.renk)}"/></a:solidFill></c:spPr></c:dPt>`).join('');
  const cats = points.map((point, index) => `<c:pt idx="${index}"><c:v>${xmlText(point.etiket)}</c:v></c:pt>`).join('');
  const vals = points.map((point, index) => `<c:pt idx="${index}"><c:v>${point.deger}</c:v></c:pt>`).join('');
  const neutral = paletteHex(style, 'metin');
  const rule = paletteHex(style, 'lacivert_20');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<c:date1904 val="0"/><c:lang val="tr-TR"/><c:roundedCorners val="0"/>'
    + '<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>'
    + '<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>'
    + '<c:ser><c:idx val="0"/><c:order val="0"/>'
    + '<c:tx><c:strRef><c:f>Veri!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Görev sayısı</c:v></c:pt></c:strCache></c:strRef></c:tx>'
    + `<c:spPr><a:solidFill><a:srgbClr val="${paletteHex(style, 'ana_lacivert')}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>${dPts}`
    + `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${text(900, neutral, true)}<c:dLblPos val="outEnd"/>`
    + '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>'
    + `<c:cat><c:strRef><c:f>Veri!$A$2:$A$${points.length + 1}</c:f><c:strCache><c:ptCount val="${points.length}"/>${cats}</c:strCache></c:strRef></c:cat>`
    + `<c:val><c:numRef><c:f>Veri!$B$2:$B$${points.length + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${points.length}"/>${vals}</c:numCache></c:numRef></c:val>`
    + '</c:ser><c:gapWidth val="70"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>'
    + '<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>'
    + '<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'
    + `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="${rule}"/></a:solidFill></a:ln></c:spPr>${text(900, neutral)}`
    + '<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>'
    + '<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="1"/><c:axPos val="t"/>'
    + '<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'
    + '<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>'
    + '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>'
    + '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>'
    + `${text(900, neutral)}<c:externalData r:id="rIdVeri"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

/** Grafiğin düzenlenebilir veri kaynağı: tek sayfalık, makrosuz, dış bağlantısız en küçük çalışma kitabı. */
function chartWorkbook(data) {
  const cell = (ref, value) => (typeof value === 'number'
    ? `<c r="${ref}"><v>${value}</v></c>`
    : `<c r="${ref}" t="inlineStr"><is><t>${xmlText(value)}</t></is></c>`);
  const rows = [['', 'Görev sayısı'], ...data.noktalar.map((point) => [point.etiket, point.deger])]
    .map((row, index) => `<row r="${index + 1}">${cell(`A${index + 1}`, row[0])}${cell(`B${index + 1}`, row[1])}</row>`).join('');
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return writeOoxmlPackage([
    ['[Content_Types].xml', Buffer.from(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')],
    ['_rels/.rels', Buffer.from(relationshipsXml([{ id: 'rId1', type: `${NS_R}/officeDocument`, target: 'xl/workbook.xml' }]))],
    ['xl/workbook.xml', Buffer.from(`${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}">`
      + '<sheets><sheet name="Veri" sheetId="1" r:id="rId1"/></sheets></workbook>')],
    ['xl/_rels/workbook.xml.rels', Buffer.from(relationshipsXml([{ id: 'rId1', type: `${NS_R}/worksheet`, target: 'worksheets/sheet1.xml' }]))],
    ['xl/worksheets/sheet1.xml', Buffer.from(`${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`)]
  ]);
}

// ------------------------------------------------------------------ tablolar ve kartlar

/**
 * Gösterge kartlarının sunucu olguları (DOCX ve Stüdyo önizlemesinde ortak tek kaynak). Değeri olmayan ölçü kart
 * oluşturmaz; kısmi ölçü "Yalnızca görünür görevler" olarak etiketlenir.
 */
function cardEntries(facts, request, style) {
  const definitions = style.gorseller.gosterge_kartlari;
  const measures = {
    tamamlanan: facts.completions.total, acik: facts.open, geciken: facts.overdue, yaklasan_7_gun: facts.dueSoon
  };
  const { open, overdue } = facts;
  const zeroShare = overdue?.deger === 0 && open?.deger > 0 && [open, overdue].every((item) =>
    item.tamlik === 'complete' && (item.kayit_kapsami ?? item.tamlik) === 'complete') && sameScope(open, overdue);
  const share = facts.share?.deger ?? (zeroShare ? 0 : null);
  const ratio = share == null ? null : overdue.deger * 100 / open.deger;
  const describe = (name, item) => {
    if (item.tamlik !== 'complete') return 'Yalnızca görünür görevler';
    if (name === 'tamamlanan') {
      const previous = facts.shownPrevious;
      const period = request.donem;
      if (!isCount(previous?.deger)) return formatRange(period.baslangic, period.bitis);
      const label = request.karsilastirma === 'ozel_donem'
        ? formatRange(previous.donem.baslangic, previous.donem.bitis) : 'Önceki dönem';
      const partial = previous.tamlik !== 'complete' || previous.kayit_kapsami === 'partial' ? ' (görünür görevler)' : '';
      const text = `${label}: ${NUMBER.format(previous.deger)}${partial}`;
      const change = facts.comparison.deger;
      if (partial || item.kayit_kapsami === 'partial' || change.mevcut !== item.deger || change.onceki !== previous.deger
        || change.fark !== item.deger - previous.deger || change.yuzde_degisim !== roundPercent(change.fark, previous.deger)) return text;
      return text + reportChangeSuffix(change.fark, displayPercent(change.fark, previous.deger), previous.deger);
    }
    if (name === 'acik') return 'Veri anı itibarıyla';
    if (name === 'geciken') {
      if (ratio != null) return `Açık görevlerdeki payı ${formatReportShare({ pay: displayPercent(overdue.deger, open.deger), deger: overdue.deger, toplam: open.deger })}`;
      return 'Hedef tarihi geçmiş';
    }
    return 'Önümüzdeki 7 gün içinde';
  };
  const entries = [];
  definitions.forEach((name, index) => {
    const item = measures[name];
    // Değeri olmayan ölçü sıfır gösterilmez; kart hiç oluşturulmaz.
    if (!item) return;
    entries.push({
      name, index, deger: item.deger, degerMetni: NUMBER.format(item.deger), etiket: CARD_LABELS[name],
      ...(name === 'geciken' && ratio != null ? { pay: ratio } : {}),
      aciklama: describe(name, item), dikkat: name === 'geciken' && item.deger > 0, kismi: item.tamlik !== 'complete'
    });
  });
  return entries;
}

function cardTemplateLayout(templateTable = '') {
  const cells = [...templateTable.matchAll(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/gu)].map((match) => match[0]);
  const cardCells = cells.filter((cell) => cell.includes('_DEGER}}'));
  const spacer = cells.find((cell) => !cell.includes('{{'));
  const tblPr = /<w:tblPr(?:\s[^>]*)?>[\s\S]*?<\/w:tblPr>/u.exec(templateTable)?.[0];
  if (cardCells.length !== Object.keys(CARD_LABELS).length || !spacer || !tblPr) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'gosterge_kartlari');
  return { cardCells, spacer, tblPr };
}

// Yalnız kart yan boşluklarını en yakın tablo stilinden başlayarak çöz.
function cardFormat(documentNamespaces, styles) {
  const ns = Object.fromEntries([...documentNamespaces].map(([key, value]) => [key === 'xmlns' ? '' : key.slice(6), value]));
  const tables = wordChildren(styles, null, {}).filter((item) => item.name === 'w:style' && item.attributes['w:type'] === 'table');
  const byId = new Map(tables.map((style) => [style.attributes['w:styleId'], style]));
  const margins = (id, firstRow) => {
    let style = id ? byId.get(id) : tables.find(({ attributes }) => ['1', 'true', 'on'].includes(attributes['w:default']));
    const seen = new Set();
    const cells = [], rowCells = [], rowDefaults = [], defaults = [];
    const collect = (list, xml, children, name, margin) => {
      const property = children.find((child) => child.name === name);
      if (property) list.push(cardSides(elementXml(xml, property), margin, property.ns));
    };
    while (style && !seen.has(style)) {
      seen.add(style);
      const xml = elementXml(styles, style);
      const children = wordChildren(xml, null, style.ns);
      const row = firstRow && children.find((child) => child.name === 'w:tblStylePr' && child.attributes['w:type'] === 'firstRow');
      if (row) {
        const fragment = elementXml(xml, row);
        const conditional = wordChildren(fragment, null, row.ns);
        collect(rowCells, fragment, conditional, 'w:tcPr', 'w:tcMar');
        collect(rowDefaults, fragment, conditional, 'w:tblPr', 'w:tblCellMar');
      }
      collect(cells, xml, children, 'w:tcPr', 'w:tcMar');
      collect(defaults, xml, children, 'w:tblPr', 'w:tblCellMar');
      const parent = children.find(({ name }) => name === 'w:basedOn')?.attributes['w:val'];
      style = parent && byId.get(parent);
    }
    return { cells: [...rowCells, ...cells], tables: [...rowDefaults, ...defaults] };
  };
  return { ns, margins };
}

function cardSides(xml, tag, ns) {
  const group = wordChildren(xml, null, ns).find(({ name }) => name === tag);
  return group ? wordChildren(elementXml(xml, group), null, group.ns) : [];
}

function setWidth(xml, tag, width, ns) {
  const children = wordChildren(xml, null, ns);
  const preferred = children.find(({ name }) => name === tag);
  const offset = children.find(({ name }) => !['w:tblStyle', 'w:tblpPr', 'w:tblOverlap', 'w:bidiVisual', 'w:tblStyleRowBandSize', 'w:tblStyleColBandSize', 'w:cnfStyle'].includes(name))?.start ?? xml.lastIndexOf('</');
  return replaceElement(xml, preferred ?? { start: offset, end: offset }, `<${tag} w:w="${width}" w:type="dxa"/>`);
}

/** Tek şerit: kartlar metnin sol kenarından başlar; bir iki kartta şerit sayfaya yayılmaz. */
function cardLayout(tblPr, count, ns, columns = count) {
  const gap = 240;
  const total = count <= 2 ? CARD_WIDTH * columns + gap * (columns - 1) : TEXT_WIDTH;
  const width = Math.floor((total - gap * (columns - 1)) / columns);
  const widths = Array.from({ length: columns }, (_, i) => i === columns - 1 ? total - (width + gap) * i : width);
  const grid = widths.map((size) => `<w:gridCol w:w="${size}"/>`).join(`<w:gridCol w:w="${gap}"/>`);
  return { widths, properties: setWidth(tblPr, 'w:tblW', total, ns), grid };
}

function sizedCard(cell, width, share, style, tblPr, format, first = true) {
  const local = new Map();
  const tcPr = wordChildren(cell, local, format.ns).find(({ name }) => name === 'w:tcPr');
  const ns = { ...format.ns, ...Object.fromEntries([...local].map(([key, value]) => [key === 'xmlns' ? '' : key.slice(6), value])) };
  const insertion = cell.indexOf('>') + 1;
  const slot = tcPr ?? { start: insertion, end: insertion };
  let properties = tcPr ? elementXml(cell, tcPr) : '<w:tcPr></w:tcPr>';
  if (properties.endsWith('/>')) properties = properties.slice(0, -2) + '></' + properties.match(/^<([^\s/>]+)/u)[1] + '>';
  const resized = replaceElement(cell, slot, setWidth(properties, 'w:tcW', width, ns));
  return share == null ? resized : insertShareBar(resized, width, share, style, tblPr, format, ns, first);
}

const cardColour = (style, attention) => paletteHex(style, attention ? CARD_ATTENTION_COLOUR : CARD_COLOUR);

function cardsXml(templateTable, facts, request, style, format) {
  const { cardCells, spacer, tblPr } = cardTemplateLayout(templateTable);
  const entries = cardEntries(facts, request, style);
  if (!entries.length) return '';
  const { widths, properties, grid } = cardLayout(tblPr, entries.length, format.ns);
  const cards = entries.map((entry, index) => {
    const slot = entry.index + 1;
    const valueToken = `G${slot}_DEGER`;
    const coloured = replaceRun(cardCells[entry.index], valueToken, (run) => withRunColour(run, cardColour(style, entry.dikkat)));
    const cell = fillTokens(coloured, {
      [valueToken]: entry.degerMetni,
      [`G${slot}_ETIKET`]: entry.etiket,
      [`G${slot}_ACIKLAMA`]: entry.aciklama
    });
    return sizedCard(cell, widths[index], entry.pay, style, properties, format);
  });
  const trPr = /<w:trPr>[\s\S]*?<\/w:trPr>/u.exec(templateTable)?.[0] ?? '';
  return `<w:tbl>${properties}<w:tblGrid>${grid}</w:tblGrid><w:tr>${trPr}${cards.join(spacer)}</w:tr></w:tbl>`;
}

function projectTableLayout(templateTable) {
  if (!templateTable) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozet_tablosu');
  const rows = wordChildren(templateTable).filter(({ name }) => name === 'w:tr');
  const headers = rows.filter((row) => {
    const xml = elementXml(templateTable, row);
    const properties = wordChildren(xml).find(({ name }) => name === 'w:trPr');
    const header = properties && wordChildren(elementXml(xml, properties)).find(({ name }) => name === 'w:tblHeader');
    return header && !['0', 'false', 'off'].includes(header.attributes['w:val']);
  });
  const data = rows.filter((row) => placeholdersOf(elementXml(templateTable, row)).includes('SATIR_PROJE'));
  const total = rows.filter((row) => placeholdersOf(elementXml(templateTable, row)).includes('TOPLAM_TAM'));
  if (headers.length !== 1 || data.length !== 1 || total.length !== 1
    || headers[0].start >= data[0].start || data[0].start >= total[0].start) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozet_tablosu');
  }
  const header = elementXml(templateTable, headers[0]);
  const headerLabels = wordChildren(header).filter(({ name }) => name === 'w:tc')
    .map((cell) => visibleText(elementXml(header, cell)).trim());
  if (headerLabels.join('|') !== 'Proje|Dönemde Tamamlanan|Veri Kapsamı') {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozet_tablosu');
  }
  const dataRow = elementXml(templateTable, data[0]);
  const totalRow = elementXml(templateTable, total[0]);
  for (const [row, tokens] of [[dataRow, ['SATIR_PROJE', 'SATIR_TAM', 'SATIR_KAPSAM']], [totalRow, [null, 'TOPLAM_TAM', 'TOPLAM_KAPSAM']]]) {
    const cells = wordChildren(row).filter(({ name }) => name === 'w:tc');
    if (cells.length !== tokens.length) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozet_tablosu');
    if (row === totalRow && visibleText(elementXml(row, cells[0])).trim() !== SCOPE_TOTAL_LABEL) {
      fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozet_tablosu');
    }
    validateTemplateTokens(row, tokens.filter(Boolean));
    cells.forEach((cell, index) => validateTemplateTokens(elementXml(row, cell), tokens[index] ? [tokens[index]] : []));
  }
  return { header, dataRow, totalRow, start: rows[0].start, end: rows.at(-1).end };
}

/** Tablo 1: proje bazında dönemde tamamlanan görevler; şablon veri satırı her proje için çoğaltılır. */
function projectTableXml(templateTable, facts) {
  const { header, dataRow, totalRow, start, end } = projectTableLayout(templateTable);
  const label = (code) => facts.names.get(code) ?? code;
  const ordered = [...facts.completions.projects]
    .sort((a, b) => b.deger - a.deger || label(a.kapsam[0]).localeCompare(label(b.kapsam[0]), 'tr-TR'));
  const body = ordered.map((item) => fillTokens(dataRow, {
    SATIR_PROJE: label(item.kapsam[0]), SATIR_TAM: NUMBER.format(item.deger), SATIR_KAPSAM: completenessLabel(item)
  })).join('');
  const total = facts.completions.total;
  const totalXml = fillTokens(totalRow, { TOPLAM_TAM: total ? NUMBER.format(total.deger) : '—', TOPLAM_KAPSAM: total ? completenessLabel(total) : '—' });
  return templateTable.slice(0, start) + header + body + totalXml + templateTable.slice(end);
}

/** Tablo 1 açıklama notları (DOCX ve önizlemede ortak). */
function projectTableNotes(pkg, facts) {
  const total = facts.completions.total;
  const sum = facts.completions.projects.reduce((acc, item) => acc + item.deger, 0);
  const notes = [];
  if (total && sum !== total.deger) notes.push('Kapsam toplamı tekil görev sayısıdır; proje satırlarının toplamından farklı olabilir.');
  if (facts.completions.projects.some((item) => item.tamlik !== 'complete') || (total && total.tamlik !== 'complete')) {
    notes.push('“Kısmi” satırlar yetki, kayıt kapsamı ya da veri tutarlılığı nedeniyle eksik olabilecek sayıları gösterir.');
  }
  const scopeCodes = pkg.istek.kapsam.tur === 'projeler' ? pkg.istek.kapsam.kimlikler : null;
  const missingProjects = scopeCodes?.some((code) => !facts.completions.projects.some((row) => row.kapsam[0] === code));
  if (missingProjects) {
    notes.push('Seçili projelerin tümü için ölçü bulunmadığından proje kırılımı eksiktir.');
  } else if (!scopeCodes && pkg.tamlik?.paket_kesildi === true) {
    notes.push('Kanıt paketi boyut sınırı nedeniyle proje kırılımı eksik olabilir.');
  }
  return notes;
}

const PROJECT_TABLE_CAPTION = 'Proje bazında dönemde tamamlanan görevler';

const COMPARISON_NAMES = Object.freeze({
  proje: Object.freeze({ tekil: 'Proje', cogul: 'Projeler' }), birim: Object.freeze({ tekil: 'Birim', cogul: 'Birimler' }),
  oncelik: Object.freeze({ tekil: 'Öncelik', cogul: 'Öncelikler' })
});

/**
 * Karşılaştırma tablosu (DOCX ve önizlemede ortak): seçilen boyutların satırları aynı ölçülerle yan yana gelir. Oran ve
 * ortalama paketteki sayımlardan burada hesaplanır; görünürlük kısmiyse yalnızca sayılar verilir. Geciken payı kapsamın
 * payını aşan satır `dikkat` taşır. Karşılaştırılacak veri yoksa `null`.
 */
function comparisonTable(pkg, facts) {
  const data = pkg.karsilastirmalar;
  if (!data) return null;
  const { tam, toplam } = data;
  const compared = tam && toplam.onceki !== null;
  const share = (part, total) => formatReportShare({ pay: displayPercent(part, total), deger: part, toplam: total });
  const change = ({ tamamlanan, onceki }) => {
    const difference = tamamlanan - onceki;
    return difference === 0 ? '±0' : `${difference > 0 ? '+' : '−'}${NUMBER.format(Math.abs(difference))}`;
  };
  const cells = (row) => [
    NUMBER.format(row.acik),
    `${NUMBER.format(row.geciken)}${tam && row.geciken ? ` (${share(row.geciken, row.acik)})` : ''}`,
    ...(tam ? [row.geciken ? `${AVERAGE_DAYS.format(row.gecikme_gunu / row.geciken)} gün` : '—'] : []),
    `${NUMBER.format(row.tamamlanan)}${compared && row.onceki !== null ? ` (${change(row)})` : ''}`,
    ...(tam ? [row.terminli ? share(row.zamaninda, row.terminli) : '—'] : [])
  ];
  const single = data.gruplar.length === 1;
  const names = data.gruplar.map(({ boyut }) => COMPARISON_NAMES[boyut]);
  const lowered = names.map(({ tekil }) => tekil.toLocaleLowerCase('tr-TR'));
  const subject = single ? names[0].cogul : `${names[0].tekil}${lowered.length > 2 ? `, ${lowered.slice(1, -1).join(', ')}` : ''} ve ${lowered.at(-1)}`;
  const changeNote = data.gruplar.some(({ satirlar }) => satirlar.some(({ onceki }) => onceki === null))
    ? 'Tamamlananlarda parantez içi önceki döneme farktır; silinen ya da taşınan görevlerin yeri bilinmeyen kırılımda yalnızca toplamda verilir.'
    : 'Tamamlananlarda parantez içi önceki döneme farktır.';
  const notes = [
    tam ? `Geciken payı açık görevlere, zamanında payı termini olan tamamlanmış görevlere göredir.${compared ? ` ${changeNote}` : ''}`
      : 'Yalnızca görünür görevler sayılmıştır; oran ve ortalama hesaplanmadı.',
    ...(data.gruplar.some(({ boyut, satirlar }) => boyut === 'birim' && satirlar.reduce((sum, row) => sum + row.acik + row.tamamlanan, 0) > toplam.acik + toplam.tamamlanan)
      ? ['Sorumluları farklı birimlerde olan görev her birimde sayılır; toplam tekil görev sayısıdır.'] : []),
    ...(data.kayit_disi ? [`Dönemde tamamlanıp silinen ya da taşınan ${NUMBER.format(data.kayit_disi)} görev yalnızca tamamlanan sayısındadır${data.gruplar.some(({ boyut }) => boyut !== 'proje') ? '; birim ve öncelik satırlarına girmez' : ''}.`] : [])
  ];
  return {
    baslik: single ? `${subject} arasında karşılaştırma` : `${subject} karşılaştırması`,
    sutunlar: [single ? names[0].tekil : 'Kırılım', 'Açık', 'Geciken', ...(tam ? ['Ort. gecikme'] : []), 'Dönemde tamamlanan', ...(tam ? ['Zamanında'] : [])],
    gruplar: data.gruplar.map(({ boyut, satirlar }) => ({
      baslik: single ? null : COMPARISON_NAMES[boyut].cogul,
      satirlar: satirlar.map((row) => ({
        ad: boyut === 'proje' ? facts.names.get(row.ad) ?? row.ad : row.ad,
        hucreler: cells(row),
        dikkat: tam && toplam.acik > 0 && row.acik > 0 && row.geciken * toplam.acik > toplam.geciken * row.acik
      }))
    })),
    toplam: { ad: SCOPE_TOTAL_LABEL, hucreler: cells(toplam) },
    notlar: notes
  };
}

const AVERAGE_DAYS = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });
const COMPARISON_LATE_COLUMN = 1;
const COMPARISON_WIDTHS = Object.freeze({ 5: Object.freeze([850, 1450, 1250, 1600, 1150]), 3: Object.freeze([1000, 1200, 1800]) });

function comparisonTableXml(table, tblPr, style) {
  const widths = COMPARISON_WIDTHS[table.sutunlar.length - 1];
  const columns = table.sutunlar.map((baslik, index) => (index ? { baslik, genislik: widths[index - 1], hiza: 'sag' }
    : { baslik, genislik: TEXT_WIDTH - widths.reduce((sum, width) => sum + width, 0) }));
  const attention = `<w:rPr><w:b/><w:bCs/><w:color w:val="${paletteHex(style, OVERDUE_COLOUR)}"/></w:rPr>`;
  // Bir boyutun satırları sayfada bölünmez; toplam son boyutla aynı sayfada kalır.
  const row = ({ ad, hucreler, dikkat = false }, keep = false) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${[ad, ...hucreler].map((value, index) => (
    tableCell(columns[index], value, 'BilginTabloMetni', dikkat && index === COMPARISON_LATE_COLUMN + 1 ? attention : '', '', keep))).join('')}</w:tr>`;
  const heading = (text) => `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:gridSpan w:val="${columns.length}"/></w:tcPr>`
    + `<w:p><w:pPr><w:pStyle w:val="BilginTabloGrubu"/><w:keepNext/></w:pPr>${textRun(text)}</w:p></w:tc></w:tr>`;
  const head = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${columns.map((column) => tableCell(column, column.baslik, 'BilginTabloBasligi', '', '', true)).join('')}</w:tr>`;
  return `<w:tbl>${tblPr}<w:tblGrid>${columns.map((column) => `<w:gridCol w:w="${column.genislik}"/>`).join('')}</w:tblGrid>${head}`
    + `${table.gruplar.map((group, order) => (group.baslik ? heading(group.baslik) : '') + group.satirlar
      .map((entry, index) => row(entry, order === table.gruplar.length - 1 || index < group.satirlar.length - 1)).join('')).join('')}${row(table.toplam)}</w:tbl>`;
}

/** Şekil 1 başlığı; dönem ve veri anı Kaynak ve Yöntem Notu'ndadır (DOCX ve önizlemede ortak). */
function openTaskCaption(chart) {
  return `Açık görevlerin termin durumu · ${NUMBER.format(chart.toplam)} açık görev${chart.kismi ? '; yalnızca görünür görevler' : ''}`;
}

/** Ek görev tablosunun tek açıklama satırı (DOCX ve önizlemede ortak). */
function appendixIntro(pkg, appendix) {
  const completeness = pkg.tamlik;
  const omitted = completeness?.gorevler?.disarida_kalan;
  const selected = isPlainObject(pkg.istek.gorev_secimi);
  const floor = completeness?.gorev_secimi?.risk_tabani_dahil ?? completeness?.gorev_secimi?.risk_tabani;
  // Risk tabanı istisnaları ek tabloya seçimden bağımsız girebildiği için toplam sayı yalnızca seçime uyanlar diye nitelenmez.
  const intro = [selected
    ? `Kanıt paketine alınan ${NUMBER.format(appendix.sayi)} görev, projeye göre.`
    : `${NUMBER.format(appendix.sayi)} görev, projeye göre.`];
  if (selected && isCount(floor) && floor > 0) intro.push('Seçimden bağımsız olarak pakette tutulan gecikmiş yüksek veya kritik öncelikli görevler de listelenir.');
  if (isCount(omitted) && omitted > 0) intro.push(`Paket sınırı nedeniyle ${NUMBER.format(omitted)} görev listede yer almaz.`);
  if (appendix.excludedSnapshot > 0) intro.push(`Veri anından sonra değişen ${NUMBER.format(appendix.excludedSnapshot)} görev, kesit anını yansıtmadığı için listelenmemiştir.`);
  if (!isCount(omitted) || completeness?.kapsam_gorunurlugu === 'partial') intro.push('Liste, kapsamın bütün görevlerini içermeyebilir.');
  return intro.join(' ');
}

const APPENDIX_COLUMNS = Object.freeze([
  Object.freeze({ baslik: 'Görev', genislik: 3826 }),
  Object.freeze({ baslik: 'Durum', genislik: 1600 }),
  Object.freeze({ baslik: 'Gecikme', genislik: 1000, hiza: 'sag' }),
  Object.freeze({ baslik: 'Hedef bitiş', genislik: 1300, hiza: 'sag' }),
  Object.freeze({ baslik: 'Gerçekleşen', genislik: 1300, hiza: 'sag' })
]);
const APPENDIX_STATUS_COLUMN = 1;
const APPENDIX_DELAY_COLUMN = 2;

function statusMarkRun(status, style) {
  const [mark, colour] = STATUS_MARKS[status] ?? [];
  if (!mark) return '';
  return textRun(`${mark} `, `<w:rPr><w:rFonts w:ascii="${MARK_FONT}" w:hAnsi="${MARK_FONT}" w:eastAsia="${MARK_FONT}" w:cs="${MARK_FONT}"/><w:color w:val="${paletteHex(style, colour)}"/></w:rPr>`);
}

function tableCell(column, value, pStyle, rPr = '', mark = '', keep = false) {
  return `<w:tc><w:tcPr><w:tcW w:w="${column.genislik}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>`
    + `<w:p><w:pPr><w:pStyle w:val="${pStyle}"/>${keep ? '<w:keepNext/>' : ''}${column.hiza === 'sag' ? '<w:jc w:val="right"/>' : ''}</w:pPr>${mark}${textRun(value, rPr)}</w:p></w:tc>`;
}

function tableXml(columns, bodyRows, tblPr) {
  const grid = columns.map((column) => `<w:gridCol w:w="${column.genislik}"/>`).join('');
  const head = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${columns.map((column) => tableCell(column, column.baslik, 'BilginTabloBasligi')).join('')}</w:tr>`;
  // Şablonun tablo özelliği son satırı toplam sayar; toplamı olmayan tabloda bu vurgu iki biçimde de kapatılır.
  const properties = tblPr.replace(/w:lastRow="1"/u, 'w:lastRow="0"').replace(/w:val="0060"/u, 'w:val="0020"');
  return `<w:tbl>${properties}<w:tblGrid>${grid}</w:tblGrid>${head}${bodyRows.join('')}</w:tbl>`;
}

function genericTable(columns, rows, tblPr) {
  return tableXml(columns, rows.map((row) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${
    row.map((value, index) => tableCell(columns[index], value, 'BilginTabloMetni')).join('')}</w:tr>`), tblPr);
}

/**
 * Ek görev tablosu: her proje kendi tablosudur; sayfa aşımında proje başlığı ve sütun başlıkları birlikte yinelenir.
 * Gecikme renk yanında kalın yazıyla da ayrılır.
 */
function appendixTableXml(appendix, tblPr, style) {
  const overdue = `<w:rPr><w:b/><w:bCs/><w:color w:val="${paletteHex(style, OVERDUE_COLOUR)}"/></w:rPr>`;
  const count = `<w:rPr><w:b w:val="0"/><w:bCs w:val="0"/><w:color w:val="${paletteHex(style, 'ikincil_metin')}"/></w:rPr>`;
  const rule = `<w:tcBorders><w:bottom w:val="single" w:sz="6" w:space="0" w:color="${paletteHex(style, RULE_COLOUR)}"/></w:tcBorders>`;
  const grid = APPENDIX_COLUMNS.map((column) => `<w:gridCol w:w="${column.genislik}"/>`).join('');
  const properties = tblPr.replace(/w:lastRow="1"/u, 'w:lastRow="0"').replace(/w:val="0060"/u, 'w:val="0020"');
  const colHead = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${APPENDIX_COLUMNS.map((column) => tableCell(column, column.baslik, 'BilginTabloBasligi')).join('')}</w:tr>`;
  // İnce ayırıcı paragraf ardışık proje tablolarının Word içinde tek tabloya birleşmesini engeller.
  const spacer = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';
  return appendix.gruplar.map((group) => {
    const projectHead = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:tcW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:gridSpan w:val="${APPENDIX_COLUMNS.length}"/>${rule}</w:tcPr>`
      + `<w:p><w:pPr><w:pStyle w:val="BilginTabloGrubu"/></w:pPr>${textRun(group.proje)}${textRun(` · ${NUMBER.format(group.sayi)} görev`, count)}</w:p></w:tc></w:tr>`;
    const rows = group.satirlar.map((row) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${row.hucreler.map((value, index) => (
      tableCell(APPENDIX_COLUMNS[index], value, 'BilginTabloMetni', row.gecikmis && index === APPENDIX_DELAY_COLUMN ? overdue : '',
        index === APPENDIX_STATUS_COLUMN ? statusMarkRun(row.durum, style) : '')
    )).join('')}</w:tr>`).join('');
    return `<w:tbl>${properties}<w:tblGrid>${grid}</w:tblGrid>${projectHead}${colHead}${rows}</w:tbl>`;
  }).join(spacer);
}

/** Ek görev tablosu: kanıt paketine alınan görevler; kesit sonrası değişen görevin canlı alanları gösterilmez. */
function appendixTask(item) {
  return item?.tur === 'gorev' && item.kesit_sonrasi_degisti !== true && typeof item.baslik === 'string';
}

export function reportIncludesAppendix(pkg, visuals, appendixEnabled) {
  return appendixEnabled && reportAppendixAvailable(visuals, pkg.istek.ayrinti) && pkg.kanitlar.some(appendixTask);
}

function appendixTaskGroups(pkg, facts) {
  const tasks = pkg.kanitlar.filter(appendixTask);
  const label = (item) => (typeof item.proje === 'string' ? facts.names.get(item.proje) ?? evidenceText(item.proje) : 'Proje belirtilmemiş');
  const status = (item) => STATUS_LABELS[item.durum] ?? 'Belirtilmemiş';
  // Gecikme günü yalnızca sunucu izdüşümünden (veri anına göre takvim günü) okunur; burada hesaplanmaz.
  const overdue = (item) => isCount(item.geciken_gun) && item.geciken_gun > 0;
  const sorted = tasks.map((item) => ({ item, project: label(item), deadline: parseStrictEvidenceDay(item.hedef_bitis) }))
    .sort((a, b) => a.project.localeCompare(b.project, 'tr-TR')
      || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999')
      || a.item.baslik.localeCompare(b.item.baslik, 'tr-TR', { numeric: true }));
  const groups = new Map();
  for (const { item, project, deadline } of sorted) {
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push({
      hucreler: [evidenceText(item.baslik), status(item), overdue(item) ? `${NUMBER.format(item.geciken_gun)} gün` : '—',
        formatShortDay(deadline), formatShortDay(parseStrictEvidenceDay(item.gerceklesen_bitis))],
      gecikmis: overdue(item),
      durum: item.durum ?? null
    });
  }
  return {
    gruplar: [...groups].map(([proje, satirlar]) => ({ proje, sayi: satirlar.length, satirlar })),
    sayi: sorted.length,
    excludedSnapshot: pkg.kanitlar.filter((item) => item?.tur === 'gorev' && item.kesit_sonrasi_degisti === true).length
  };
}

// ------------------------------------------------------------------ kaynak notu

/** Anlatı görev seçiminin belge özelliği değeri (seçim yoksa `yok`). */
function taskSelectionProperty(pkg) {
  const selection = pkg.istek.gorev_secimi;
  if (!isPlainObject(selection)) return 'yok';
  return `oncelik=${selection.oncelik};odaklar=${selection.odaklar.length ? selection.odaklar.join(',') : 'tum'}`;
}

/** Anlatı seçiminin okunur Türkçe açıklaması (seçim yoksa `null`). */
function taskSelectionSentence(pkg) {
  const selection = pkg.istek.gorev_secimi;
  if (!isPlainObject(selection)) return null;
  const parts = [];
  if (selection.oncelik !== 'tum') parts.push(SELECTION_PRIORITY_LABELS[selection.oncelik]);
  if (selection.odaklar.length) parts.push(`odak: ${LIST.format(selection.odaklar.map((lens) => SELECTION_LENS_LABELS[lens]))}`);
  const completeness = pkg.tamlik?.gorev_secimi;
  const floor = completeness?.risk_tabani_dahil ?? completeness?.risk_tabani;
  const omitted = completeness?.risk_tabani_disarida;
  return `Anlatıda ayrıntılı ele alınan görevler yönetici seçimiyle sınırlandırılmıştır (${parts.join('; ')}). Toplu hesaplamalar bu seçimle süzülmez.`
    + (isCount(floor) && floor > 0 ? ` Hedef tarihi geçmiş ${NUMBER.format(floor)} yüksek ya da kritik öncelikli görev, seçimden bağımsız olarak anlatı kanıtına alınmıştır.` : '')
    + (isCount(omitted) && omitted > 0 ? ` Hedef tarihi geçmiş ${NUMBER.format(omitted)} yüksek ya da kritik öncelikli görev, kanıt sınırı nedeniyle anlatı paketinin dışında kalmıştır.` : '');
}

/** Dönem, veri anı, kapsam, kaynak ve yöntem belgede yalnızca bu notta yazılır. */
function sourceNote(pkg, facts, { label: scope, projectCodes }, options = {}) {
  const sentences = [];
  const noteConsent = pkg.istek.notlar === 'dahil';
  const hasNotes = noteConsent && pkg.kanitlar.some((item) => item.tur === 'not');
  const sources = ['yetkili görev kayıtları'];
  if (pkg.kanitlar.some((item) => item.tur === 'hareket' || (item.tur === 'olcu' && item.olcu === 'hareket' && item.deger > 0))) {
    sources.push('görev hareketleri');
  }
  if (hasNotes) sources.push('rapor için açık rızayla okunan görev notları');
  const period = pkg.istek.donem;
  sentences.push(`Bu rapor ${formatRange(period.baslangic, period.bitis)} dönemini kapsar; ${formatInstant(pkg.veri_ani)} veri anındaki ${LIST.format(sources)} kullanılarak hazırlanmıştır.`);
  sentences.push(`Rapor kapsamı: ${scope}.`);
  sentences.push('Tamamlanan görevler, tamamlanma hareketinin tarihine göre döneme alınır. Böyle bir kayıt yoksa gerçekleşen bitiş kullanılır. Açık, geciken, yaklaşan ve gerçekleşen bitişi bilinmeyen tamamlanmış görev sayıları veri anını gösterir.');
  if (isOngoingReportPeriod(pkg)) sentences.push('Rapor dönemi veri anında sürmektedir; dönem ölçüleri yalnızca veri anına kadar olan kayıtları kapsar.');
  if (!hasNotes) sentences.push('Görev notları bu rapora dahil edilmemiştir.');
  sentences.push(reportApprovalNote(options.onay === 'onaylandi', options.duzenlenenBolumler?.length, options.bilesenli, Boolean(options.yerlesim)));
  const selectionSentence = taskSelectionSentence(pkg);
  if (selectionSentence) sentences.push(selectionSentence);
  const tamlik = isPlainObject(pkg.tamlik) ? pkg.tamlik : {};
  if (noteConsent && typeof tamlik.notlar === 'string' && tamlik.notlar) {
    sentences.push(`Görev notu kapsamı: ${evidenceText(tamlik.notlar)}.`);
  }
  const notes = tamlik.not_ozeti;
  if (noteConsent && isCount(notes?.kirpilan) && notes.kirpilan > 0) {
    sentences.push(`Rapora alınan ${NUMBER.format(notes.kirpilan)} görev notunun metni karakter sınırında kırpılmıştır.`);
  }
  if (tamlik.kapsam_gorunurlugu === 'partial') sentences.push('Sayımlar yalnızca görünür ve değerlendirilebilir görevleri içerebilir.');
  const dependencyOnlySnapshotChange = tamlik.kesit_tutarli === false
    && tamlik.kapsam_gorunurlugu === 'complete' && tamlik.bagimliliklar === 'partial';
  if (tamlik.kesit_tutarli === false && !dependencyOnlySnapshotChange) {
    sentences.push('Veri anından sonraki değişiklikler nedeniyle bazı kayıtlar kesit hesaplarına alınmamış olabilir.');
  }
  if (tamlik.hareket === 'partial') sentences.push('Görev hareketi kayıtlarının kapsamı kısmidir.');
  if (tamlik.bagimliliklar === 'partial') sentences.push('Görev bağımlılığı kayıtlarının kapsamı kısmidir.');
  if (dependencyOnlySnapshotChange) {
    sentences.push('Bağımlılık kayıtları veri kesitinden sonra değişti; bu sınır yalnızca bağımlılık ilişkilerini etkiler, görev sayılarını etkilemez.');
  }
  if (tamlik.paket_kesildi === true && isCount(tamlik.disarida_kalan_kanit) && tamlik.disarida_kalan_kanit > 0) {
    sentences.push(`Kanıt paketi boyut sınırı nedeniyle ${NUMBER.format(tamlik.disarida_kalan_kanit)} kanıt rapora alınmamıştır.`);
  }
  if (isCount(tamlik.tarihsiz_tamamlanan) && tamlik.tarihsiz_tamamlanan > 0) {
    sentences.push(`${NUMBER.format(tamlik.tarihsiz_tamamlanan)} tamamlanmış görevin gerçekleşen bitiş tarihi kayıtlı değildir.`);
  }
  const comparisonPeriod = pkg.istek.karsilastirma_donemi;
  if (facts.comparison && isPlainObject(comparisonPeriod)) {
    const qualifier = facts.previous?.tamlik === 'partial' || facts.previous?.kayit_kapsami === 'partial' ? ' (kayıt kapsamı kısmi)' : '';
    sentences.push(`Karşılaştırma dönemi: ${formatRange(comparisonPeriod.baslangic, comparisonPeriod.bitis)}${qualifier}.`);
    if (facts.previous?.kaynak === 'rota_task_analytics' && isCount(facts.previous.deger)) {
      sentences.push('Karşılaştırma döneminin tamamlanan görev sayısı hesaplanırken görev hareketi kayıtlarına da başvurulmuştur.');
    }
  }
  if (projectCodes) sentences.push(`Seçili proje kodları: ${projectCodes}.`);
  if (options.ekKaynaklar) sentences.push(...supplementarySourceSentences(options.ekKaynaklar));
  if (options.yapi) sentences.push(...structureSentences(options.yapi));
  return sentences.join(' ');
}

function reportStructureOrderNote(plan, written) {
  const visible = plan.bolumler.filter(({ kimlik }) => written.has(kimlik));
  const corporateOrder = REPORT_CANONICAL_NARRATIVE_SECTIONS.filter((id) => written.has(id));
  const customCount = visible.filter(({ ozel }) => ozel).length;
  const orderChanged = customCount > 0 || corporateOrder.some((id, index) => visible[index]?.kimlik !== id);
  const headingChanged = plan.yapi.tanim?.bolumler?.some(({ kimlik, baslik }) => (
    baslik && written.has(kimlik) && !REPORT_CUSTOM_SECTION_ID.test(kimlik)
  ));
  const fields = [];
  if (orderChanged) fields.push('düzeni');
  if (headingChanged) fields.push('başlıkları');
  const sentences = [];
  if (fields.length) sentences.push(`Bölüm ${fields.join(' ve ')} yönetici tarafından belirlenmiştir.`);
  if (customCount) sentences.push(`${NUMBER.format(customCount)} bölüm yönetici tarafından eklenmiştir.`);
  return sentences.join(' ');
}

/** Kaynak notu yapı özeti başlık metni, kaynak adı ve içerik taşımaz. */
function structureSentences(structure) {
  const sentences = [];
  if (structure.yaklasim) {
    sentences.push(`Rapor, yöneticinin seçtiği ${REPORT_APPROACH_LABELS[structure.yaklasim].toLocaleLowerCase('tr-TR')} raporlama yaklaşımıyla yapılandırılmıştır; yaklaşım rapor kapsamını ve hesaplanan sayıları değiştirmez.`);
  }
  if (structure.kisitli) sentences.push('Açıkça atanan ek kaynaklar yalnızca yöneticinin belirlediği bölümlerde kullanılabilir.');
  if (structure.haric) {
    sentences.push(`Yöneticinin eklediği ${NUMBER.format(structure.haric)} kaynak, yönetici kararıyla rapora dahil edilmemiş ve yazıma gönderilmemiştir.`);
  }
  if (structure.duzenNotu) sentences.push(structure.duzenNotu);
  return sentences;
}

// ------------------------------------------------------------------ belge özellikleri

function corePropertiesXml(title, creator, created) {
  const stamp = `${created.toISOString().slice(0, 19)}Z`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${xmlText(title)}</dc:title><dc:creator>${xmlText(creator)}</dc:creator><cp:lastModifiedBy></cp:lastModifiedBy><cp:revision>1</cp:revision>`
    + `<dc:language>tr-TR</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`;
}

function customPropertiesXml(entries) {
  const names = new Set();
  const body = entries.map(([name, value], index) => {
    const key = name.toLowerCase();
    if (!name.trim() || names.has(key)) fail(REPORT_DOCX_ERROR_CODES.STYLE, 'belge_ozellikleri');
    names.add(key);
    const attribute = xmlText(name).replace(/[\t\n\r]/gu, (character) => `&#${character.charCodeAt(0)};`);
    return `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${index + 2}" name="${attribute}"><vt:lpwstr>${xmlText(value)}</vt:lpwstr></property>`;
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<Properties xmlns="${CUSTOM_PROPS_NS}" xmlns:vt="${PROP_TYPES_NS}">${body}</Properties>`;
}

function templatePropertiesOf(xml) {
  const { parser, invalid } = templateParser('sablon_surumu');
  const values = new Map();
  let depth = 0;
  let name;
  let reading = false;
  parser.on('opentag', ({ uri, local, attributes }) => {
    if (depth === 0 && (uri !== CUSTOM_PROPS_NS || local !== 'Properties')) invalid();
    if (depth === 1) {
      name = attributes.name?.value;
      if (uri !== CUSTOM_PROPS_NS || local !== 'property' || !name || values.has(name)) invalid();
      values.set(name, null);
    }
    if (depth === 2 && uri === PROP_TYPES_NS && local === 'lpwstr') {
      if (values.get(name) !== null) invalid();
      values.set(name, '');
      reading = true;
    } else if (reading) invalid();
    depth += 1;
  });
  const append = (value) => { if (reading) values.set(name, values.get(name) + value); };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    depth -= 1;
    if (depth === 2) reading = false;
  });
  parser.write(xml).close();
  return values;
}

function applyCoverStyleColours(stylesXml, variant, style) {
  const colours = new Map(Object.entries(variant.stil_renkleri ?? {}));
  if (!colours.size) return stylesXml;
  let out = stylesXml;
  for (const entry of wordChildren(stylesXml).reverse()) {
    const id = entry.attributes['w:styleId'];
    if (entry.name !== 'w:style' || !colours.has(id)) continue;
    out = replaceElement(out, entry, withRunColour(elementXml(stylesXml, entry), paletteHex(style, colours.get(id)), true));
    colours.delete(id);
  }
  if (colours.size) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_stili');
  return out;
}

function preparationTime(value) {
  if (value instanceof Date) return new Date(value.getTime());
  const day = PREPARATION_TIMESTAMP.exec(typeof value === 'string' ? value : '')?.[1];
  if (!day) return new Date(NaN);
  const midnight = new Date(day);
  if (!Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(day + 'T')) return new Date(NaN);
  return new Date(value);
}

// ------------------------------------------------------------------ ana giriş noktası

/**
 * Yönetici raporu Word belgesini üretir.
 *
 * @param {object} input
 * @param {Buffer} input.template - Kanonik Word şablonunun baytları.
 * @param {object} input.style - Ayrıştırılmış kanonik stil belgesi.
 * @param {object} input.evidencePackage - Yazarın kullandığı, içeriği değişmemiş yetkili `4i-kanit-1` kanıt paketi.
 * @param {object} input.plan - Aynı paketten kurulmuş `4i-yazim-1` bölüm planı.
 * @param {object} input.draft - `parseReportDraft` çıktısı (model düzyazısı aynen yerleştirilir).
 * @param {{ baslik?: string, altBaslik?: string, hazirlayan: string, birim?: string, hazirlanmaAni?: Date|string,
 *           yazarModeli?: string, kapakNotu?: string }} input.kunye - Sunucu ve yönetici künyesi.
 * @param {{ kapak?: string, gorseller?: string, kapaliBolumler?: string[] }} [input.secenekler] - Sunum seçenekleri.
 * @param {{ koyuZemin?: object|null, acikZemin?: object|null }} [input.logolar] - `loadReportLogoAssets` çıktısı.
 * @returns {{ buffer: Buffer, ozet: object }} Word belgesi ve içeriksiz özet.
 */
/**
 * Stüdyo önizlemesi için sunucuya ait belge bileşenlerinin veri modeli (4I-D). DOCX üreticisiyle AYNI olgu
 * yardımcılarını ve görünürlük kurallarını kullanır; böylece tarayıcıdaki korumalı bloklar (gösterge kartları,
 * Şekil 1, Tablo 1, Ekler, Kaynak ve Yöntem Notu) belgeyle aynı kanıt kesitinden gelir. Word sayfalamasını taklit
 * etmez; yalnızca içerik ve sırayı verir. Yetki vermez ve model çağırmaz.
 *
 * @param {{ style: object, evidencePackage: object, plan: object, secenekler?: object }} input - Doğrulanmış girdiler.
 * @returns {object} Dondurulmuş sunum modeli.
 */
export function buildExecutiveReportPresentation({ style, evidencePackage, plan, activeSections = null, secenekler = {}, projectLabels, personScopeOrdinal, sourcePackage = null }) {
  requireStyle(style);
  const contract = validateEvidencePackageContract(evidencePackage);
  if (!contract.ok) fail(REPORT_DOCX_ERROR_CODES.EVIDENCE, 'kanit_paketi');
  if (!reportPlanMatchesEvidence(plan, evidencePackage)) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'kanit_bagi');
  const pkg = evidencePackage;
  const options = requireOptions(secenekler, style, plan, requireSourcePackage(sourcePackage), activeSections);
  const facts = buildFacts(pkg, projectLabels);
  const scope = reportScope(pkg, facts.names, facts.completions, personScopeOrdinal);
  const period = pkg.istek.donem;
  const periodLabel = formatRange(period.baslangic, period.bitis);
  const visualsEnabled = options.gorseller !== 'duzyazi_agirlikli';
  const chart = visualsEnabled ? openTaskChartData(facts, style) : null;
  const label = (code) => facts.names.get(code) ?? code;
  const table = !visualsEnabled ? null : options.karsilastirmaTablosu ? comparisonTable(pkg, facts) : facts.completions.projects.length >= 2
    ? {
      baslik: PROJECT_TABLE_CAPTION,
      satirlar: [...facts.completions.projects]
        .sort((a, b) => b.deger - a.deger || label(a.kapsam[0]).localeCompare(label(b.kapsam[0]), 'tr-TR'))
        .map((item) => ({ proje: label(item.kapsam[0]), deger: item.deger, degerMetni: NUMBER.format(item.deger), kapsam: completenessLabel(item) })),
      toplam: facts.completions.total
        ? { deger: facts.completions.total.deger, degerMetni: NUMBER.format(facts.completions.total.deger), kapsam: completenessLabel(facts.completions.total) }
        : null,
      notlar: projectTableNotes(pkg, facts)
    }
    : null;
  const appendix = reportIncludesAppendix(pkg, options.gorseller, !options.ekleriKapat)
    ? appendixTaskGroups(pkg, facts) : null;
  const deepFreeze = (value) => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };
  return deepFreeze({
    raporTuru: REPORT_TYPE_LABELS[pkg.istek.rapor_turu],
    donem: periodLabel,
    kapsam: scope.label,
    veriAni: formatInstant(pkg.veri_ani),
    kapak: options.kapak,
    gorseller: options.gorseller,
    grafikOlcusu: options.grafikOlcusu,
    kartlar: visualsEnabled ? cardEntries(facts, pkg.istek, style).map(({ index: _index, ...card }) => card) : [],
    sekil1: chart
      ? {
        baslik: openTaskCaption(chart),
        toplam: chart.toplam,
        kismi: chart.kismi,
        noktalar: chart.noktalar.map((point) => ({ ...point, renk: paletteHex(style, point.renk) }))
      }
      : null,
    tablo1: table,
    ekler: appendix?.sayi
      ? (() => {
        const aciklama = appendixIntro(pkg, appendix);
        // 4i-studyo-taslak-1 geriye uyumluluk: eski istemciler düz `satirlar`/`giris`/`sira` alanlarını okur.
        const satirlar = appendix.gruplar.flatMap((group) => group.satirlar.map((row) => [
          `${group.proje} — ${row.hucreler[0]}`,
          ...row.hucreler.slice(1)
        ]));
        return {
          baslik: style.yapi.bolumler.find(({ kimlik }) => kimlik === 'ekler').baslik,
          giris: aciklama,
          sira: table ? 2 : 1,
          aciklama,
          sutunlar: APPENDIX_COLUMNS.map((column) => column.baslik),
          satirlar,
          gruplar: appendix.gruplar
        };
      })()
      : null,
    onayNotu: reportApprovalNote(options.onay === 'onaylandi', options.duzenlenenBolumler?.length, options.bilesenli, Boolean(options.yerlesim)),
    kaynakNotu: sourceNote(pkg, facts, scope, options),
    ...(options.yapi ? { yapiDuzeniNotu: options.yapi.duzenNotu } : {})
  });
}

function readReportTemplate(template, style) {
  let entries;
  try {
    entries = readOoxmlPackage(template);
  } catch {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'paket');
  }
  const textPart = (name) => {
    if (!entries.has(name)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, `parca:${name}`);
    return entries.get(name).toString('utf8');
  };
  const templateProps = templatePropertiesOf(textPart('docProps/custom.xml'));
  for (const [name, value] of Object.entries(style.sablon.belge_ozellikleri)) {
    if (templateProps.get(name) !== String(value)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'sablon_surumu');
  }
  const relationshipParts = new Map([...entries.keys()].filter((name) => /\.rels$/iu.test(name))
    .map((name) => [name.toLowerCase(), relationshipsOf(textPart(name))]));
  const documentRels = relationshipParts.get(DOCUMENT_REL_PART);
  if (!documentRels) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'belge_iliskileri');
  const coverMedia = new Map();
  for (const [key, value] of Object.entries(style.gorseller.kapak_varyantlari)) {
    const [svgPath, pngPath] = value.medya ?? [];
    const relFor = (mediaPath) => documentRels.find((row) => row.type === REL_IMAGE && `word/${row.target}` === mediaPath);
    const svgRel = relFor(svgPath);
    const pngRel = relFor(pngPath);
    if (!svgRel || !pngRel || !entries.has(svgPath) || !entries.has(pngPath)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_medyasi');
    coverMedia.set(key, { svgRel, pngRel, svgPath, pngPath, key });
  }
  const types = contentTypesOf(textPart('[Content_Types].xml'));
  return { entries, textPart, relationshipParts, documentRels, coverMedia, types };
}

function readTemplateLayout(documentXml, style) {
  validateTemplateTokens(documentXml, style.yapi.bolumler.flatMap((section) => section.yer_tutucular ?? []));
  const bodyStart = documentXml.indexOf('<w:body>') + '<w:body>'.length;
  const bodyEnd = documentXml.lastIndexOf('</w:body>');
  if (bodyStart < 8 || bodyEnd < bodyStart) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'govde');
  const blocks = topLevelBlocks(documentXml.slice(bodyStart, bodyEnd));
  const documentNamespaces = new Map();
  wordChildren(documentXml, documentNamespaces);
  const titleToSection = new Map(style.yapi.bolumler.filter((entry) => entry.baslik).map((entry) => [entry.baslik, entry.kimlik]));
  const grouped = [];
  for (const block of blocks) {
    const blockStyle = styleOf(block);
    if (blockStyle === 'Heading1' || blockStyle === 'BilginEkBasligi') {
      const id = titleToSection.get(visibleText(block));
      if (!id) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bolum_basligi');
      grouped.push({ id, heading: block, blocks: [] });
    } else if (blockStyle === 'BilginKaynakNotu') {
      grouped.push({ id: 'kaynak_ve_yontem', heading: null, blocks: [block] });
    } else if (block.startsWith('<w:sectPr')) {
      grouped.push({ id: 'bolum_ayarlari', heading: null, blocks: [block] });
    } else {
      if (!grouped.length) grouped.push({ id: 'kapak', heading: null, blocks: [] });
      grouped.at(-1).blocks.push(block);
    }
  }
  const expectedGroups = style.yapi.bolumler.map(({ kimlik }) => kimlik);
  const last = grouped.at(-1);
  const legacyFinalNote = last?.id === 'kaynak_ve_yontem' && !expectedGroups.includes(last.id)
    && last.blocks.every((block) => !placeholdersOf(block).length);
  if (last?.id !== 'bolum_ayarlari' && !legacyFinalNote) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bolum_ayarlari');
  const narrativeSlotsMatch = Object.entries(NARRATIVE_PLACEHOLDERS).every(([slot, sectionId]) =>
    grouped.find(({ id }) => id === sectionId)?.blocks.some((block) => block.startsWith('<w:p') && placeholdersOf(block)[0] === slot)
  );
  if (grouped.length !== expectedGroups.length + 1
    || expectedGroups.some((id, index) => grouped[index].id !== id) || !narrativeSlotsMatch) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bolum_basligi');
  }

  const tablePr = /<w:tblPr><w:tblStyle w:val="BilginTablo"\/>[\s\S]*?<\/w:tblPr>/u.exec(documentXml)?.[0];
  const blockFor = (section, slot) => grouped.find(({ id }) => id === section)?.blocks
    .find((block) => block.startsWith('<w:p') && placeholdersOf(block)[0] === slot);
  if (!legacyFinalNote && grouped.some(({ id }) => id === 'kaynak_ve_yontem') && !blockFor('kaynak_ve_yontem', 'KAYNAK_VE_YONTEM_NOTU')) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kaynak_ve_yontem');
  }
  const tableCaption = blockFor('faaliyetler', 'TABLO_1_BASLIGI');
  const figure = blockFor('one_cikan_gelismeler', 'SEKIL_1');
  const figureCaption = blockFor('one_cikan_gelismeler', 'SEKIL_1_BASLIGI');
  if (!tablePr || !tableCaption) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'tablo_sablonu');
  if (!figure || !figureCaption) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'sekil_sablonu');
  numberCaption(tableCaption, 'Tablo', 1);
  numberCaption(figureCaption, 'Şekil', 1);
  const projectTable = grouped.flatMap(({ blocks }) => blocks).find((block) => placeholdersOf(block)[0] === 'SATIR_PROJE');
  return { bodyStart, bodyEnd, grouped, tablePr, tableCaption, documentNamespaces, projectTable };
}

function structuredTemplateGroups(grouped, xml, bodyStart) {
  const breaks = standalonePageBreakEnds(xml);
  const groups = new Map(grouped.map((group) => [group.id, { ...group, blocks: [...group.blocks] }]));
  let previous = null;
  let previousEnd = -1;
  let cursor = bodyStart;
  for (const group of groups.values()) {
    if ((group.heading || group.id === 'kaynak_ve_yontem') && previous && previous.id !== 'kapak' && breaks.has(previousEnd)) {
      group.before = previous.blocks.pop();
    }
    for (const block of group.heading ? [group.heading, ...group.blocks] : group.blocks) {
      cursor = xml.indexOf(block, cursor) + block.length;
    }
    previous = group;
    previousEnd = cursor;
  }
  return groups;
}

/**
 * Yalnız sayfa sonu taşıyan paragrafların bitiş konumları. Belge bütünüyle taranır; böylece içerik denetimi gibi bir
 * kapsayıcının bildirdiği önekler de özgün kapsamında çözülür ve kökte bildirilen önekler kabul edilmeye devam eder.
 */
function standalonePageBreakEnds(xml) {
  const ends = new Set();
  const { parser } = templateParser('word_bicimi');
  const path = [];
  let paragraph = null;
  parser.on('opentag', ({ uri, local, attributes }) => {
    const word = uri === WORD_NS;
    const relative = paragraph ? path.length + 1 - paragraph.depth : 0;
    const parent = path.at(-1);
    path.push(word ? local : null);
    if (!paragraph) {
      if (word && local === 'p') paragraph = { depth: path.length, valid: true, visible: 0 };
      return;
    }
    if (relative === 1 && !(word && (local === 'pPr' || local === 'r'))) paragraph.valid = false;
    if (relative === 2 && parent === 'pPr' && word && local === 'sectPr') paragraph.valid = false;
    if (relative === 2 && parent === 'r' && !(word && (local === 'rPr' || local === 'lastRenderedPageBreak'))) {
      paragraph.visible += 1;
      const type = Object.values(attributes).find((attribute) => attribute.uri === WORD_NS && attribute.local === 'type')?.value;
      if (!(word && local === 'br' && type === 'page')) paragraph.valid = false;
    }
  });
  parser.on('closetag', () => {
    if (paragraph && path.length === paragraph.depth) {
      if (paragraph.valid && paragraph.visible > 0) ends.add(parser.position);
      paragraph = null;
    }
    path.pop();
  });
  parser.write(xml).close();
  return ends;
}

// Word komutları birden fazla metin parçasına ayrılabilir. Önbellek ayırıcısından sonra komut okunmaz.
function wordFieldScan(parser, complete) {
  const fields = [];
  let readingInstruction = false;
  const read = (value) => {
    const field = fields.at(-1);
    if (readingInstruction && field?.reading) field.instruction += value;
  };
  parser.on('text', read);
  parser.on('cdata', read);
  return {
    open(local, attribute, position) {
      if (local === 'fldSimple') complete(attribute('instr')?.value ?? '', position());
      if (local === 'fldChar') {
        const type = attribute('fldCharType')?.value;
        if (type === 'begin') fields.push({ position: position(), instruction: '', reading: true });
        if (type === 'separate' && fields.length) {
          fields.at(-1).reading = false;
          fields.at(-1).result = parser.position;
        }
        if (type === 'end' && fields.length) {
          const field = fields.pop();
          complete(field.instruction, field.position, field.result);
        }
      }
      if (local === 'instrText') readingInstruction = true;
    },
    close(local) {
      if (local === 'instrText') readingInstruction = false;
    }
  };
}

// Word alan komutları aynı adı taşıyan yer işaretine örtük başvuru değildir.
const WORD_FIELD_COMMANDS = new Set((
  'ADDRESSBLOCK ADVANCE ASK AUTHOR AUTONUM AUTONUMLGL AUTONUMOUT BARCODE BIBLIOGRAPHY BIDIOUTLINE CITATION COMMENTS COMPARE '
  + 'CREATEDATE DATABASE DATE DISPLAYBARCODE DOCPROPERTY DOCVARIABLE EDITTIME EMBED EQ FILENAME FILESIZE FILLIN FORMCHECKBOX '
  + 'FORMDROPDOWN FORMTEXT GOTOBUTTON GREETINGLINE HYPERLINK IF IMPORT INCLUDE INCLUDEPICTURE INCLUDETEXT INDEX INFO KEYWORDS '
  + 'LASTSAVEDBY LINK LISTNUM MACROBUTTON MERGEBARCODE MERGEFIELD MERGEREC MERGESEQ NEXT NEXTIF NOTEREF NUMCHARS NUMPAGES '
  + 'NUMWORDS PAGE PAGEREF PRINT PRINTDATE PRIVATE QUOTE RD REF REVNUM SAVEDATE SECTION SECTIONPAGES SEQ SET SHAPE SKIPIF '
  + 'STYLEREF SUBJECT SYMBOL TA TC TEMPLATE TIME TITLE TOA TOC USERADDRESS USERINITIALS USERNAME XE'
).split(' '));

// Kaldırılan bağlantının uyumluluk kurallarını kalan her doğrudan çocuğa taşı.
// Çocuk aynı öneki başka ad alanına bağladıysa özgün kural için ayrı önek gerekir.
function inheritedMarkupRules(rules, attributes, parser) {
  const extra = new Map();
  const aliases = new Map();
  const prefixFor = (prefix, uri) => {
    if (!uri || parser.resolve(prefix) === uri) return prefix;
    if (!aliases.has(uri)) {
      let i = aliases.size;
      while (parser.resolve('rota' + i) || extra.has('xmlns:rota' + i)) i++;
      aliases.set(uri, 'rota' + i);
      extra.set('xmlns:rota' + i, uri);
    }
    return aliases.get(uri);
  };
  const merged = Object.values(attributes).map((attr) => ({ ...attr }));
  for (const { attr, tokens } of rules) {
    let local = merged.find((item) => item.uri === MC_NS && item.local === attr.local);
    if (!local) {
      const prefix = prefixFor(attr.prefix, MC_NS);
      local = { ...attr, prefix, name: prefix + ':' + attr.local, value: '' };
      merged.push(local);
    }
    const values = tokens.map(({ prefix, uri, suffix }) => prefixFor(prefix, uri) + suffix);
    local.value = [...new Set([...local.value.split(/\s+/u), ...values].filter(Boolean))].join(' ');
  }
  return { merged, extra };
}

// Alan sonuçları ancak kapanışta kesinleşir. İkinci geçişte yalnız kalan etiketlere
// ad alanı ekle. Böylece atılan bir alt ağacın genişletilmiş metni hiç birikmez.
function relocateMarkup(xml, wrappers, retained, replace) {
  const { parser } = templateParser('yer_isareti');
  const stack = [];
  const activeRules = [];
  parser.on('opentag', ({ uri, local, attributes, ns, name, prefix, isSelfClosing }) => {
    const parent = stack.at(-1);
    const missing = parent?.missing;
    const tag = { start: xml.lastIndexOf('<', parser.position - 1), end: parser.position };
    stack.push(tag);
    if (wrappers.has(tag.start)) {
      tag.missing = Object.assign(Object.create(missing ?? null), ns);
      // İç içe kaldırılan etiketler tek yığını paylaşır. Korunan çocuk kuralları devraldıktan sonra kapsam biter.
      tag.restore = activeRules.length;
      tag.firstRule = parent?.firstRule ?? activeRules.length;
      for (const attr of Object.values(attributes)) {
        if (attr.uri !== MC_NS || !MC_PREFIX_ATTRIBUTES.has(attr.local)) continue;
        const tokens = attr.value.trim().split(/\s+/u).filter(Boolean).map((token) => {
          const prefix = token.split(':', 1)[0];
          return { prefix, uri: parser.resolve(prefix), suffix: token.slice(prefix.length) };
        });
        activeRules.push({ attr, tokens });
      }
      return;
    }
    if (!missing || !retained(tag.start)) return;
    tag.missing = Object.create(missing);
    for (const key of Object.keys(ns)) tag.missing[key] = null;
    const rules = parent.firstRule < activeRules.length
      ? inheritedMarkupRules(activeRules.slice(parent.firstRule), attributes, parser) : null;
    const used = new Set([prefix]);
    for (const attr of rules?.merged ?? Object.values(attributes)) {
      if (attr.prefix) used.add(attr.prefix);
      const requires = uri === MC_NS && local === 'Choice' && attr.name === 'Requires';
      if (!requires && !(attr.uri === MC_NS && MC_PREFIX_ATTRIBUTES.has(attr.local))) continue;
      for (const token of attr.value.trim().split(/\s+/u)) if (token) used.add(token.split(':', 1)[0]);
    }
    const needed = [];
    for (const key of used) {
      if (tag.missing[key] == null) continue;
      needed.push([key ? 'xmlns:' + key : 'xmlns', tag.missing[key]]);
      tag.missing[key] = null;
    }
    if (needed.length || rules) {
      const at = tag.start + name.length + 1;
      const end = rules ? tag.end - (isSelfClosing ? 2 : 1) : at;
      const declarations = namespaceDeclarations(needed) + (rules ? namespaceDeclarations([
        ...rules.extra, ...rules.merged.map((attr) => [attr.name, attr.value])
      ]) : '');
      replace(at, end, declarations);
    }
  });
  parser.on('closetag', () => {
    const tag = stack.pop();
    if (tag.restore !== undefined) activeRules.length = tag.restore;
  });
  parser.write(xml).close();
}

function templateBookmarkPositions(xml, namespaces, links, targets) {
  const bookmarks = [];
  const inherited = namespaces && Object.fromEntries([...namespaces].map(([name, uri]) => [name === 'xmlns' ? '' : name.slice(6), uri]));
  const { parser } = templateParser('yer_isareti', true, inherited);
  const open = [];
  const stack = [];
  const parts = [];
  const fields = links && wordFieldScan(parser, (instruction, tag, result) => {
    const internal = /^\s*HYPERLINK\s+\\l\s+/iu.test(instruction);
    const explicit = /^\s*(?:(?:PAGE|NOTE)?REF|HYPERLINK\s+\\l)\s+(?:"([^"]+)"|([^\s"]+))(?=\s|$)/iu.exec(instruction);
    const target = explicit ?? /^\s*(?:"([^"]+)"|([^\s"]+))\s*(?:\\.*)?$/iu.exec(instruction);
    if (!target || (!explicit && WORD_FIELD_COMMANDS.has((target[1] ?? target[2]).toUpperCase()))) return;
    tag.name = (target[1] ?? target[2]).toLowerCase();
    tag.keepText = internal;
    if (tag.local === 'fldChar') links.push({ name: tag.name, start: tag.start, end: parser.position, field: true,
      result: internal ? result : undefined, closing: xml.lastIndexOf('<', parser.position - 1) });
  });
  parser.on('opentag', ({ uri, local, attributes }) => {
    if (links) {
      const parent = stack.at(-1);
      const tag = { local: uri === WORD_NS ? local : null, start: xml.lastIndexOf('<', parser.position - 1), end: parser.position };
      stack.push(tag);
      if (uri === WORD_NS) {
        const attribute = (key) => Object.values(attributes).find((item) => item.uri === WORD_NS && item.local === key);
        fields.open(local, attribute, () => tag);
        if (local === 'hyperlink' && !Object.values(attributes).some((attr) => attr.local === 'id')) {
          tag.name = attribute('anchor')?.value.toLowerCase();
        }
        if (targets.has(tag.name) && (local === 'hyperlink' || local === 'fldSimple')) {
          tag.unwrap = true;
        }
        if (parent?.local === 'r' && local !== 'rPr') parts.push(tag);
        if (local === 'fldSimple') parts.push({ ...tag });
      }
    }
    if (uri === WORD_NS && (local === 'bookmarkStart' || local === 'bookmarkEnd')) {
      const value = Object.values(attributes).find((attribute) => attribute.uri === WORD_NS && attribute.local === 'id')?.value.trim();
      const id = /^[+-]?\d+$/u.test(value ?? '') ? String(BigInt(value)) : undefined;
      const name = Object.values(attributes).find((item) => item.uri === WORD_NS && item.local === 'name')?.value;
      const bookmark = { start: xml.lastIndexOf('<', parser.position - 1), end: parser.position, value: [local, id], name };
      bookmarks.push(bookmark);
      open.push(bookmark);
    }
  });
  parser.on('closetag', ({ uri, local }) => {
    if (links) {
      const tag = stack.pop();
      if (uri === WORD_NS) fields.close(local);
      if (tag.local === 'fldSimple' && parser.position !== tag.end) parts.push({ start: xml.lastIndexOf('<', parser.position - 1), end: parser.position });
      if (tag.unwrap) {
        links.push(tag);
        if (parser.position !== tag.end) links.push({ name: tag.name, start: xml.lastIndexOf('<', parser.position - 1), end: parser.position });
        if (local === 'fldSimple' && !tag.keepText) links.push({ name: tag.name, start: tag.start, end: parser.position, field: true });
      } else tag.end = parser.position;
    }
    if (uri === WORD_NS && (local === 'bookmarkStart' || local === 'bookmarkEnd')) open.pop().end = parser.position;
  });
  parser.write(xml).close();
  // Alanın kendisi ve önbelleği çıkarılırken paragraf, biçim ve bağımsız yer işaretleri yerinde kalır.
  if (links) {
    // Bağlantının saklanan sonuç aralığını ayır ki içindeki alanlar bağımsız işlenebilsin.
    const ranges = links.filter((link) => link.field && targets.has(link.name))
      .flatMap((field) => field.result ? [{ ...field, end: field.result }, { ...field, start: field.closing }] : [field])
      .sort((a, b) => a.start - b.start);
    let i = 0;
    for (const field of ranges) {
      while (i < parts.length && parts[i].start < field.end) {
        const part = parts[i++];
        if (part.start >= field.start) links.push({ ...part, name: field.name });
      }
    }
  }
  return bookmarks;
}

/** Başlık veya sıra değişince Word’ün İçindekiler alanını yeniden hesaplamasını ister. */
function markContentsForRefresh(xml) {
  const { parser } = templateParser('icindekiler');
  const positions = [];
  const fields = wordFieldScan(parser, (instruction, position) => {
    if (/^\s*TOC(?:\s|$)/iu.test(instruction)) positions.push(position);
  });
  parser.on('opentag', ({ uri, local, prefix, attributes }) => {
    if (uri !== WORD_NS) return;
    const attribute = (name) => Object.values(attributes).find(({ uri: ns, local: key }) => ns === WORD_NS && key === name);
    fields.open(local, attribute, () => ({ end: parser.position, dirty: attribute('dirty')?.name, prefix: prefix || 'w' }));
  });
  parser.on('closetag', ({ uri, local }) => {
    if (uri === WORD_NS) fields.close(local);
  });
  parser.write(xml).close();
  for (const { end, dirty, prefix } of positions.sort((a, b) => b.end - a.end)) {
    const start = xml.lastIndexOf('<', end - 1);
    const tag = xml.slice(start, end);
    const marked = dirty
      ? tag.replace(/(\s+)([^\s=]+)\s*=\s*(?:"[^"]*"|'[^']*')/gu,
        (attribute, space, name) => name === dirty ? `${space}${name}="true"` : attribute)
      : tag.replace(/\s*\/?>$/u, (close) => ` ${prefix}:dirty="true"` + close);
    xml = xml.slice(0, start) + marked + xml.slice(end);
  }
  return xml;
}

/** Proje tablosundan hemen sonra gelen biçimsiz boş paragraf; tablo yazılmadığında tabloyla birlikte çıkar. */
function isProjectTableSpacer(block) {
  return block.startsWith('<w:p') && !placeholdersOf(block).length && styleOf(block) === null && !/<w:r(?=[\s>/])/u.test(block);
}

// Başlıklar bir bütün olarak taşınır. Yalnız farklı başlıkları birbirine bağlayan
// yer işaretleri bölüm sırasını kısıtlar. Çıktıdaki bütün uçlar ayrıca denetlenir.
function headingBookmarkPairs(grouped, namespaces) {
  const starts = new Map();
  const pairs = [];
  for (const { id, heading } of grouped) {
    if (!heading?.includes('bookmark')) continue;
    for (const { value: [kind, key] } of templateBookmarkPositions(heading, namespaces)) {
      if (key === undefined) continue;
      if (kind === 'bookmarkStart') starts.set(key, id);
      else if (starts.has(key) && starts.get(key) !== id) pairs.push([starts.get(key), id]);
    }
  }
  return pairs;
}

function structuredTemplateLayout(xml, layout, dataRow) {
  const { bodyStart, grouped, documentNamespaces, projectTable } = layout;
  const closing = grouped.find(({ id }) => id === 'genel_sonuc');
  const closingBody = closing.blocks.find((block) => placeholdersOf(block)[0] === 'GENEL_SONUC');
  const closingStarts = new Map([[xml.indexOf(closing.heading, bodyStart), false], [xml.indexOf(closingBody, bodyStart), true]]);
  const rowStart = xml.indexOf(projectTable, bodyStart) + projectTable.indexOf(dataRow);
  const rowEnd = rowStart + dataRow.length;
  const { parser } = templateParser('kapanis_bicimi');
  const retainedNamespaces = [];
  let depth = 0;
  let paragraph = null;
  let closingNeedsWrapper = false;
  let projectRowBookmarks = false;
  const needsWrapper = ({ prefix, uri }) => prefix !== 'xml'
    && uri !== (documentNamespaces.get(prefix ? `xmlns:${prefix}` : 'xmlns') ?? '')
    && !retainedNamespaces.some(({ ns }) => Object.hasOwn(ns, prefix));
  parser.on('opentag', (tag) => {
    const { ns, uri, local, attributes } = tag;
    const start = xml.lastIndexOf('<', parser.position - 1);
    if (closingStarts.has(start)) paragraph = { depth, body: closingStarts.get(start) };
    // Anlatı paragrafından yalnız biçim özellikleri alınır. Başlık ise öznitelikleriyle taşınır.
    if (paragraph && (!paragraph.body || depth === paragraph.depth || retainedNamespaces.length > 1
      || (depth === paragraph.depth + 1 && uri === WORD_NS && local === 'pPr'))) {
      retainedNamespaces.push({ depth, ns });
      if (needsWrapper(tag) || ((!paragraph.body || depth > paragraph.depth)
        && Object.values(attributes).some((attribute) => attribute.prefix && attribute.prefix !== 'xmlns' && needsWrapper(attribute)))) {
        closingNeedsWrapper = true;
      }
    }
    if (uri === WORD_NS && (local === 'bookmarkStart' || local === 'bookmarkEnd')) {
      if (start >= rowStart && start < rowEnd) projectRowBookmarks = true;
    }
    depth += 1;
  });
  parser.on('closetag', () => {
    depth -= 1;
    if (retainedNamespaces.at(-1)?.depth === depth) retainedNamespaces.pop();
    if (paragraph?.depth === depth) paragraph = null;
  });
  parser.write(xml).close();
  return { sections: grouped.map(({ id }) => id), closingNeedsWrapper, projectRowBookmarks,
    headingPairs: headingBookmarkPairs(grouped, documentNamespaces) };
}

/** Yapılı belge için şablonun zorunlu gruplarını ve yineleme sınırlarını denetler. */
export function validateStructuredReportTemplateLayout(layout, { ekler, narrativeSections } = {}) {
  if (!layout) return;
  if (!layout.sections.includes('bolum_ayarlari')) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bolum_ayarlari');
  if (!layout.sections.includes('kaynak_ve_yontem')) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kaynak_ve_yontem');
  if (ekler && !layout.sections.includes('ekler')) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ekler');
  if (layout.closingNeedsWrapper) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapanis_bicimi');
  if (layout.projectRowBookmarks) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'proje_satiri_yer_isareti');
  if (narrativeSections * MAX_LISTS_PER_SECTION > layout.numberingCapacity) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'numarali_madde');
}

function validateBookmarkOrder(bookmarks) {
  const open = new Set();
  const seen = new Set();
  for (const [kind, id] of bookmarks) {
    if (kind === 'bookmarkStart' && id !== undefined && !seen.has(id)) {
      open.add(id);
      seen.add(id);
    } else if (kind !== 'bookmarkEnd' || !open.delete(id)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_isareti');
  }
  if (open.size) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_isareti');
}

function replaceCoverBackground(block, coverMedia, chosenCover) {
  let applied = false;
  const xml = block.replace(/<wp:anchor(?=[\s>])[^>]*>[\s\S]*?<\/wp:anchor>/gu, (anchor) => {
    if (applied) return anchor;
    const templateCover = [...coverMedia.values()].find((media) => [media.pngRel, media.svgRel]
      .every(({ id }) => anchor.includes(`r:embed="${id}"`)));
    if (!templateCover) return anchor;
    applied = true;
    return anchor.replace(`r:embed="${templateCover.pngRel.id}"`, `r:embed="${chosenCover.pngRel.id}"`)
      .replace(`r:embed="${templateCover.svgRel.id}"`, `r:embed="${chosenCover.svgRel.id}"`)
      .replace(/(<wp:docPr\b[^>]*\bdescr=")[^"]*(")/u, (_match, prefix, suffix) => (
        prefix + (chosenCover.key === 'acik' ? 'Açık' : 'Lacivert')
        + ' kapak bandı ve kurumsal yedigen çizgileri (yalnızca süsleme)' + suffix
      ));
  });
  return applied ? xml : null;
}

function optionalUnitRow(table) {
  const rows = wordChildren(table).filter(({ name }) => name === 'w:tr');
  const unitRows = rows.filter((row) => placeholdersOf(elementXml(table, row)).includes('BIRIM'));
  if (unitRows.length !== 1) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_birim_satiri');
  validateTemplateTokens(elementXml(table, unitRows[0]), ['BIRIM']);
  return unitRows[0];
}

/** Yer tutucuyu taşıyan paragrafı bütünüyle çıkarır; verilmemiş kapak alanı boş satır bırakmaz. */
function removeTokenParagraph(xml, name) {
  for (const child of wordChildren(xml)) {
    const content = elementXml(xml, child);
    if (!placeholdersOf(content).includes(name)) continue;
    return replaceElement(xml, child, child.name === 'w:p' ? '' : removeTokenParagraph(content, name));
  }
  return fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, `yer_tutucu:${name}`);
}

// Kapak ölçüleri (punto). Şablondaki bant satırı, `ara` boşluğu ve `not_boslugu` bu değerlerle aynıdır.
const COVER_TITLE_SIZES = Object.freeze([32, 28, 24, 20, 17, 15, 13, 11]);
const COVER_BAND = Object.freeze({ genislik: 339, baslik_yuksekligi: 236 });
const COVER_LOWER = Object.freeze({ genislik: 451, sutun: 138, yukseklik: 210, satir_payi: 37, ara: 130.4, en_az_ara: 14, not_boslugu: 50, en_az_not_boslugu: 4 });
const COVER_LINE = 1.22;
const twips = (points) => Math.round(points * 20);

/** Metnin verilen genişlikteki yaklaşık satır sayısı; harf genişlikleri taşmaya karşı bilinçli olarak geniş alınır. */
function coverTextLines(text, size, width) {
  const measure = (word) => [...word].reduce((sum, char) => {
    if (/[iıjlftrI.,:;'’!|()[\]-]/u.test(char)) return sum + 0.36;
    if (/[\p{Script=Latin}\p{N}]/u.test(char)) return sum + (/[mwMW]/u.test(char) ? 0.88 : /\p{Lu}/u.test(char) ? 0.66 : 0.54);
    return sum + (/[\p{P}\p{S}]/u.test(char) ? 0.7 : 1);
  }, 0) * size;
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/u).filter(Boolean)) {
    const space = used ? 0.25 * size : 0;
    const wide = measure(word);
    if (used + space + wide <= width) { used += space + wide; continue; }
    if (used) lines += 1;
    lines += Math.ceil(wide / width) - 1;
    used = wide % width || width;
  }
  return lines;
}

/** Uzun kapak metinlerinde yazı boyutunu ve boşlukları kapak tek sayfada kalacak biçimde seçer. */
function coverFit({ title, subtitle, unit, preparer, note }) {
  const height = (text, size, width) => coverTextLines(text, size, width) * size * COVER_LINE;
  const subtitleSize = subtitle && coverTextLines(subtitle, 14, COVER_BAND.genislik) > 2 ? 11 : 14;
  const subtitleHeight = subtitle ? 6 + height(subtitle, subtitleSize, COVER_BAND.genislik) : 0;
  const titleSize = COVER_TITLE_SIZES.find((size) => height(title, size, COVER_BAND.genislik) + subtitleHeight <= COVER_BAND.baslik_yuksekligi)
    ?? COVER_TITLE_SIZES.at(-1);
  const valueSize = (text, width) => [13, 10].find((size) => coverTextLines(text, size, width) <= 2) ?? 9;
  const unitSize = unit ? valueSize(unit, COVER_LOWER.genislik) : 13;
  const preparerSize = valueSize(preparer, COVER_LOWER.sutun);
  const measureLower = (uSize, pSize) => (unit ? COVER_LOWER.satir_payi + height(unit, uSize, COVER_LOWER.genislik) : 0)
    + COVER_LOWER.satir_payi + height(preparer, pSize, COVER_LOWER.sutun) + height(note, 9, COVER_LOWER.genislik);
  // Geniş harfli uç değerlerde alt alan tek sayfada kalsın diye ara ve not boşlukları yeterli ölçüde daralır.
  const content = measureLower(unitSize, preparerSize);
  const free = COVER_LOWER.yukseklik - content;
  const noteGap = Math.max(COVER_LOWER.en_az_not_boslugu, Math.min(COVER_LOWER.not_boslugu, free));
  const gap = Math.max(COVER_LOWER.en_az_ara, Math.min(COVER_LOWER.ara, COVER_LOWER.ara + free - noteGap));
  return { titleSize, subtitleSize, unitSize, preparerSize, noteGap, gap };
}

const resizeToken = (xml, name, size) => replaceRun(xml, name, (run) => resizeTitleRun(run, size * 2));

/** Kapak bandının yazıları: rapor türü, başlık, verilmişse alt başlık ve dönem. */
function coverBandXml(block, { reportType, title, subtitle, period, fit }) {
  let xml = fit.titleSize === COVER_TITLE_SIZES[0] ? block : resizeToken(block, 'RAPOR_BASLIGI', fit.titleSize);
  if (!subtitle) xml = removeTokenParagraph(xml, 'RAPOR_ALT_BASLIGI');
  else if (fit.subtitleSize !== 14) xml = resizeToken(xml, 'RAPOR_ALT_BASLIGI', fit.subtitleSize);
  return fillTokens(xml, { RAPOR_TURU: reportType, RAPOR_BASLIGI: title, ...(subtitle ? { RAPOR_ALT_BASLIGI: subtitle } : {}), DONEM: period });
}

/** Kapak künyesi: verilmişse birim, hazırlayan, hazırlanma tarihi ve sınıflandırma. */
function coverDetailsXml(block, { unit, preparer, prepared, fit }) {
  let xml = unit ? block : replaceElement(block, optionalUnitRow(block), '');
  if (unit && fit.unitSize !== 13) xml = resizeToken(xml, 'BIRIM', fit.unitSize);
  if (fit.preparerSize !== 13) xml = resizeToken(xml, 'HAZIRLAYAN', fit.preparerSize);
  return fillTokens(xml, { ...(unit ? { BIRIM: unit } : {}), HAZIRLAYAN: preparer, HAZIRLANMA_TARIHI: prepared });
}

/**
 * Üst bilgi XML parçasını gerçek XML ayrıştırıcıyla doğrular. Yorum içi veya öznitelik içi
 * yer tutucular ile bozuk XML yorumları düzenli ifade yerine ayrıştırıcı düzeyinde reddedilir.
 */
function readTemplateHeader(textPart) {
  const header = textPart('word/header1.xml');
  const { parser } = templateParser('ust_bilgi');
  const tokens = [];
  let inText = 0;
  let textBuffer = '';
  parser.on('opentag', ({ uri, local }) => {
    if (uri === WORD_NS && local === 't') {
      inText += 1;
      if (inText === 1) textBuffer = '';
    }
  });
  parser.on('closetag', ({ uri, local }) => {
    if (uri === WORD_NS && local === 't' && inText > 0) {
      inText -= 1;
      if (inText === 0) {
        tokens.push(...placeholdersOf(textBuffer));
        textBuffer = '';
      }
    }
  });
  const appendText = (chunk) => {
    if (inText > 0) textBuffer += chunk;
  };
  parser.on('text', appendText);
  parser.on('cdata', appendText);
  parser.on('comment', (comment) => {
    if (placeholdersOf(comment).length) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_tutucular');
  });
  parser.write(header).close();
  const expected = ['RAPOR_TURU', 'DONEM'];
  if (tokens.length !== expected.length || tokens.some((name, index) => name !== expected[index])) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_tutucular');
  }
  validateTemplateTokens(header, expected);
  return header;
}

/** Kurumsal şablonun paketini, zorunlu parçalarını, stil sürümünü ve kapak varyantlarını doğrular. */
export function validateExecutiveReportTemplate(template, style) {
  requireStyle(style);
  requireChartColours(style);
  const { entries, textPart, documentRels, coverMedia, types } = readReportTemplate(template, style);
  for (const part of ['_rels/.rels', 'word/footer1.xml']) {
    textPart(part);
  }
  const header = readTemplateHeader(textPart);
  reserveDrawingIds(entries);
  const xml = textPart('word/document.xml');
  const layout = readTemplateLayout(xml, style);
  const { grouped, projectTable } = layout;
  const coverBlocks = grouped.find(({ id }) => id === 'kapak')?.blocks ?? [];
  const firstCover = coverMedia.values().next().value;
  if (!firstCover || !coverBlocks.some((block) => !placeholdersOf(block).length && replaceCoverBackground(block, coverMedia, firstCover))) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_medyasi');
  }
  const logoBlock = coverBlocks.find((block) => placeholdersOf(block)[0] === 'KURUM_LOGOSU') ?? '';
  replaceRun(logoBlock, 'KURUM_LOGOSU', (run) => run);
  const documentBlocks = grouped.flatMap(({ blocks }) => blocks);
  for (const name of ['SEKIL_1', 'ONE_CIKAN_TESPIT']) {
    const block = documentBlocks.find((candidate) => placeholdersOf(candidate)[0] === name) ?? '';
    replaceRun(block, name, (run) => run);
  }
  const coverTable = (name, tokens) => {
    const block = coverBlocks.find((candidate) => candidate.startsWith('<w:tbl') && placeholdersOf(candidate)[0] === name) ?? '<w:tbl/>';
    validateTemplateTokens(block, tokens);
    return block;
  };
  const band = coverTable('RAPOR_TURU', ['RAPOR_TURU', 'RAPOR_BASLIGI', 'RAPOR_ALT_BASLIGI', 'DONEM']);
  for (const name of ['RAPOR_BASLIGI', 'RAPOR_ALT_BASLIGI']) replaceRun(band, name, (run) => run);
  validateTemplateTokens(removeTokenParagraph(band, 'RAPOR_ALT_BASLIGI'), ['RAPOR_TURU', 'RAPOR_BASLIGI', 'DONEM']);
  const details = coverTable('BIRIM', ['BIRIM', 'HAZIRLAYAN', 'HAZIRLANMA_TARIHI']);
  for (const name of ['BIRIM', 'HAZIRLAYAN']) replaceRun(details, name, (run) => run);
  optionalUnitRow(details);
  const cardTable = grouped.find(({ id }) => id === 'yonetici_degerlendirmesi')?.blocks.find((block) => placeholdersOf(block)[0] === 'G1_DEGER');
  const { dataRow } = projectTableLayout(projectTable);
  const { cardCells } = cardTemplateLayout(cardTable);
  cardCells.forEach((cell, index) => {
    const key = `G${index + 1}`;
    validateTemplateTokens(cell, [`${key}_DEGER`, `${key}_ETIKET`, `${key}_ACIKLAMA`]);
    replaceRun(cell, `${key}_DEGER`, (run) => run);
  });
  const stylesXml = textPart('word/styles.xml');
  const paragraphStyles = new Set(wordChildren(stylesXml)
    .filter(({ name, attributes }) => name === 'w:style' && attributes['w:type'] === 'paragraph')
    .map(({ attributes }) => attributes['w:styleId']));
  if (!paragraphStyles.has('BilginTabloGrubu') || Object.values(RICH_BLOCK_STYLES).some((id) => !paragraphStyles.has(id))) {
    fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'zengin_metin_stilleri');
  }
  // Birbirinden ayrılan listelerin her biri yeni bir numara kimliği alır.
  const numberingCapacity = numberingAllocator(stylesXml, textPart(NUMBERING_PART), documentRels, types)
    .requireCapacity(REPORT_CANONICAL_NARRATIVE_SECTIONS.length * MAX_LISTS_PER_SECTION);
  for (const variant of Object.values(style.gorseller.kapak_varyantlari)) applyCoverStyleColours(stylesXml, variant, style);
  return { templateLayout: { ...structuredTemplateLayout(xml, layout, dataRow), numberingCapacity } };
}

// ------------------------------------------------------------------ 4I-E3B/C bileşenleri

const COMPONENT_SERIES_COLOURS = Object.freeze(['ana_lacivert', 'camgobegi', 'vurgu_turuncu', 'acik_turuncu']);
const COMPONENT_PARAGRAPH_STYLES = Object.freeze({ vurgu_kutusu: 'BilginVurguNotu', grafik: 'BilginSekilAlani' });
const HIGHLIGHT_COLOURS = Object.freeze({ tespit: 'ana_lacivert', risk: 'metin', karar_ihtiyaci: 'metin', bilgi: 'camgobegi' });

/**
 * Onaylı v3 kompozisyonundan bölüm başına serbest bileşenler. Kompozisyon yoksa boş eşlem döner (bugünkü belge).
 * Bileşenli bölüm anlatısıyla birlikte yazılmıyorsa belge eksik olacağından üretim açıkça reddedilir.
 */
function requireComponentComposition(composition, input, options) {
  if (!input.plan.bilesenler && composition == null) return new Map();
  if (composition?.sema !== REPORT_COMPOSITION_SCHEMA_V3 || !composition.rapor
    || input.plan.bilesenler?.gorseller !== options.gorseller) fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'kompozisyon');
  const report = composition.rapor;
  const presentation = buildExecutiveReportPresentation({ ...input, activeSections: input.draft.bolumler.map(({ kimlik }) => kimlik) });
  let expected;
  try {
    expected = composeReportDraft({ ...input, draftId: report.taslak, presentation,
      digests: { kanit: report.kanit_ozeti, kaynak: report.kaynak_ozeti, tercih: report.tercih_ozeti } });
  } catch {
    fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'taslak_bagi');
  }
  if (!isDeepStrictEqual(composition, expected)) fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'taslak_bagi');
  const bySection = new Map();
  for (const section of composition.bolumler) {
    const free = (section.bloklar ?? []).filter((block) => block.icerik === 'bilesen');
    if (!free.length) continue;
    bySection.set(section.kimlik, free);
  }
  return bySection;
}

function componentTableColumns(columns, rows) {
  const equalWidth = Math.floor(TEXT_WIDTH / columns.length);
  const measures = columns.filter((column) => column.tur === 'olcu').length;
  const texts = columns.length - measures;
  // Geniş tabloda kısa etiketler için üç pay ayırıp ölçü başlıklarını sıkıştırma.
  const compact = measures >= 6 && columns.every((column, i) => column.tur === 'olcu'
    || (column.baslik.length <= 10 && rows.every((row) => row[i].length <= 10)));
  const measureWidth = texts && !compact ? Math.min(1500, Math.max(900, Math.floor(TEXT_WIDTH / (measures + 3 * texts)))) : equalWidth;
  const textWidth = texts ? Math.floor((TEXT_WIDTH - measures * measureWidth) / texts) : 0;
  const widths = columns.map((column) => (column.tur === 'olcu' ? measureWidth : textWidth));
  widths[widths.length - 1] += TEXT_WIDTH - widths.reduce((sum, width) => sum + width, 0);
  return columns.map((column, index) => ({ baslik: column.baslik, genislik: widths[index], hiza: column.tur === 'olcu' ? 'sag' : null }));
}

function paragraphLayout(xml, namespaces) {
  const local = new Map();
  const nodes = wordChildren(xml, local);
  const properties = nodes.find((node) => wordPropertyName(node, local, namespaces) === 'pPr');
  const raw = properties ? elementXml(xml, properties) : '<w:pPr/>';
  const pPr = raw.replace(/\/>$/u, `></${properties?.name ?? 'w:pPr'}>`);
  const inherited = new Map([...namespaces, ...local]);
  const children = wordChildren(pPr, local).map((node) => ({ ...node, name: 'w:' + wordPropertyName(node, local, inherited) }));
  return { first: nodes[0], properties, pPr, children };
}

function paginateParagraph(xml, keep, namespaces = new Map([['xmlns:w', WORD_NS]])) {
  const { first, properties, pPr, children } = paragraphLayout(xml, namespaces);
  const current = children.find(({ name }) => name === 'w:keepNext');
  if (!keep && !current) return xml;
  const flag = keep ? '<w:keepNext/>' : '';
  const offset = children.find(({ name }) => name !== 'w:pStyle')?.start ?? pPr.lastIndexOf('</');
  const updated = current ? replaceElement(pPr, current, flag) : pPr.slice(0, offset) + flag + pPr.slice(offset);
  const start = first?.start ?? xml.lastIndexOf('</');
  return replaceElement(xml, properties ?? { start, end: start }, updated);
}

/** Uzun kaynak notlarında stilin `keepLines` zorlamasını kaldırarak sayfa içi bölünmeye izin verir. */
function allowLineBreaks(xml, namespaces = new Map([['xmlns:w', WORD_NS]])) {
  const { first, properties, pPr, children } = paragraphLayout(xml, namespaces);
  const current = children.find(({ name }) => name === 'w:keepLines');
  const flag = '<w:keepLines w:val="0"/>';
  const offset = children.find(({ name }) => name !== 'w:pStyle' && name !== 'w:keepNext')?.start ?? pPr.lastIndexOf('</');
  const updated = current ? replaceElement(pPr, current, flag) : pPr.slice(0, offset) + flag + pPr.slice(offset);
  const start = first?.start ?? xml.lastIndexOf('</');
  return replaceElement(xml, properties ?? { start, end: start }, updated);
}

// Kart ve ara hücrelerin paragraflarında keepNext yalnız pStyle'dan sonra gelir. Son satır serbest kalır.
function paginateCardCell(cell, keep) {
  for (const paragraph of wordChildren(cell).reverse()) {
    if (paragraph.name !== 'w:p') continue;
    const xml = elementXml(cell, paragraph).replace(/\/>$/u, '></w:p>');
    cell = replaceElement(cell, paragraph, paginateParagraph(xml, keep));
  }
  return cell;
}

/**
 * Parça–bütün grafiğinin altındaki pay notları (Stüdyo ile aynı belirlenimci paylar): dilimli grafikte toplam ve
 * paylar, yığında kategori toplamları; %100 yığında kısa ölçek açıklaması. Yuvarlama sapması açıkça yazılır.
 */
function smallStackLabel(chart, shares, category, part) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const scale = shape.yigin === 'yuzde' ? category.toplam : Math.max(...shares.map((entry) => entry.toplam));
  if (!part.deger || !scale) return false;
  const { cx, cy } = componentChartExtent(chart);
  const horizontal = shape.yon === 'yatay';
  const digits = NUMBER.format(part.deger).length;
  const available = (horizontal ? cx : cy) * 0.65 * part.deger / scale;
  const thickness = (horizontal ? reportChartRowsHeight(chart, cy) : cx * 0.65) / shares.length / 1.55;
  const width = (digits * 5 + 5) * 12700;
  const height = 13 * 12700;
  return available < (horizontal ? width : height) || thickness < (horizontal ? height : width);
}

function tinySlice(category, part) {
  return part.deger > 0 && part.deger < category.toplam / 100;
}

// Çizim yüksekliğine oranla dilimli grafiğin çapı; pastada değer etiketleri dilimin dışındadır ve çevrede yer ister.
const SLICE_DIAMETER = Object.freeze({ halka: 0.86, pasta: 0.7 });
const SLICE_LEGEND_HEIGHT = 0.9;

/** Sözcükler verilen genişlikte kaç satır tutar? Satırdan uzun sözcük bölünür. */
function wrappedLines(text, chars) {
  let lines = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    const length = Array.from(word).length;
    if (used && used + 1 + length <= chars) used += 1 + length;
    else {
      if (used) lines += 1;
      lines += Math.ceil(length / chars) - 1;
      used = length % chars || chars;
    }
  }
  return lines;
}

/** Dilimli grafiğin göstergesi: çerçeveye oranla genişlik ve bütün satırların istediği yükseklik. */
function sliceLegend(chart) {
  const { cx, cy } = componentChartExtent(chart);
  const plot = SLICE_DIAMETER[chart.cizim] * cy / cx;
  // Gösterge en uzun satırı kadar geniştir; fazlası satırların yan yana iki sütuna dizilmesine yol açar.
  const longest = Math.max(...chart.seriler[0].noktalar.map(({ etiket }) => Array.from(etiket).length));
  const width = Math.min(0.88 - plot, (longest * 5 + 24) * 12700 / cx);
  // Dar göstergede bölünen her ek satır da yer ister; ayrılan yüksekliğe sığmayan satırı Word göstermez.
  const chars = Math.max(1, Math.floor((width * cx / 12700 - 24) / 5));
  const height = chart.seriler[0].noktalar.reduce((sum, { etiket }) => sum + 21 + (wrappedLines(etiket, chars) - 1) * 13, 0) * 12700 / cy;
  return { width, height, sigar: height <= SLICE_LEGEND_HEIGHT };
}

/** Dilimli grafikte çizim solda, gösterge kalan genişliktedir; Word'ün göstergeyi daraltıp satır bölmesi önlenir. */
function sliceLayouts(chart) {
  const { cx, cy } = componentChartExtent(chart);
  const height = SLICE_DIAMETER[chart.cizim];
  const width = height * cy / cx;
  const legend = sliceLegend(chart);
  const box = (x, w, h, inner = '') => `<c:layout><c:manualLayout>${inner}<c:xMode val="edge"/><c:yMode val="edge"/><c:x val="${x.toFixed(4)}"/>`
    + `<c:y val="${((1 - h) / 2).toFixed(4)}"/><c:w val="${w.toFixed(4)}"/><c:h val="${h.toFixed(4)}"/></c:manualLayout></c:layout>`;
  return { plot: box(0.05, width, height, '<c:layoutTarget val="inner"/>'), legend: box(0.11 + width, legend.width, Math.min(SLICE_LEGEND_HEIGHT, legend.height)) };
}

/** Halka dilimi değer etiketini taşıyamayacak kadar dar mı? Etiket, halkanın orta çemberindeki yaya sığmalıdır. */
function narrowRingSlice(chart, category, part) {
  const diameter = componentChartExtent(chart).cy / 12700 * SLICE_DIAMETER.halka;
  const arc = Math.PI * diameter * (1 + RING_HOLE / 100) / 2 * part.deger / category.toplam;
  return arc < Math.max(13, NUMBER.format(part.deger).length * 5 + 5);
}

/**
 * Çizilen etiketler: dilimli grafikte Stüdyo listesindeki ad, sayı ve pay; %100 yığında ad ve toplam; zaman grafiğinde kısa
 * eksen etiketi. Sayı taşıyan etiketin yalın adı `ham` alanında kalır, çalışma kitabı etiketi oradan formülle kurar.
 */
function drawnChart(chart, partialRefs) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (shape.zaman) {
    const labels = reportTimeAxisLabels(chart);
    return { ...chart, seriler: chart.seriler.map((series) => ({ ...series, noktalar: series.noktalar.map((point, i) => ({ ...point, etiket: labels[i] })) })) };
  }
  const relabel = (label) => ({ ...chart, seriler: chart.seriler.map((series) => ({ ...series, noktalar: series.noktalar.map((point, i) => {
    const { etiket, formul } = label(point, i);
    return etiket === point.etiket ? point : { ...point, etiket, ...(formul ? { ham: point.etiket, formul } : {}) };
  }) })) });
  if (shape.cizelge) return relabel((point) => ({ etiket: point.kilometreTasi ? `◆ ${point.etiket}` : point.etiket }));
  if (shape.yigin === 'yuzde') {
    const shares = reportChartShares(chart, partialRefs);
    const last = String.fromCharCode(65 + chart.seriler.length);
    return relabel((point, i) => ({
      etiket: reportCategoryAxisLabel(point.etiket, shares[i]),
      formul: shares[i].toplam === null ? null : (raw, row) => `${raw}&" ("&FIXED(SUM(B${row}:${last}${row}),0)&")"`
    }));
  }
  if (!shape.dilim) return chart;
  const [{ parcalar }] = reportChartShares(chart, partialRefs);
  const total = `SUM(B$2:B$${parcalar.length + 1})`;
  return relabel((point, i) => (parcalar[i].deger === null ? point : {
    etiket: `${point.etiket}: ${NUMBER.format(parcalar[i].deger)} (${formatReportShare(parcalar[i])})`,
    formul: (raw, row) => `${raw}&": "&FIXED(B${row},0)&" ("&${parcalar[i].pay === null ? '"pay hesaplanmadı"' : shareFormula(`B${row}`, total)}&")"`
  }));
}

/** `formatReportShare` metninin çalışma kitabındaki karşılığı; sayılar değişince gösterge metni de değişir. */
function shareFormula(part, total) {
  const share = `ROUND(100*${part}/${total},1)`;
  return `IF(${total}=0,"pay hesaplanmadı",IF(AND(${share}=100,${part}<${total}),"%99,9’dan fazla",IF(AND(${share}=0,${part}>0),"%0,1’den az","%"&${share})))`;
}

function chartShareNotes(chart, partialRefs) {
  const shares = reportChartShares(chart, partialRefs);
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (!shares || shape.zaman) return [];
  if (shape.yigin === 'yuzde') {
    // Paylar eksenden, sayılar çubuktan, toplamlar kategori adından okunur; yalnızca etiketi sığmayan parça nota yazılır.
    const narrow = shares.flatMap((category) => category.parcalar.filter((part) => smallStackLabel(chart, shares, category, part))
      .map((part) => `${category.etiket} ${part.ad} ${NUMBER.format(part.deger)}`));
    return [`${REPORT_SHARE_SCALE_NOTE}${narrow.length ? ` Dar parçalar: ${narrow.join(' · ')}.` : ''}`];
  }
  const notes = shape.dilim ? []
    : [`Gösterilen ara toplamlar: ${shares.map((category) => `${category.etiket} ${category.toplam === null ? 'veri yok' : formatReportMeasure({ tur: 'deger', deger: category.toplam, birim: 'adet' })}`).join(' · ')}.`];
  if (shape.yigin) {
    for (const category of shares) {
      const parts = category.parcalar.filter((part) => part.deger === 0 || smallStackLabel(chart, shares, category, part));
      if (parts.length) notes.push(`${category.etiket}: ${parts.map((part) => `${part.ad} ${NUMBER.format(part.deger)}`).join(' · ')}.`);
    }
  }
  if (shape.dilim && shares.some((category) => category.sapma)) notes.push('Yüzdeler bir ondalığa yuvarlanmıştır; toplamları %100\'den az farkla sapabilir.');
  return notes;
}

// Pay çubuğu hücrenin iç genişliğini kullanır. Son paragraf öznitelik taşısa da tablodan sonra kalır.
function insertShareBar(cell, width, share, style, tblPr, format, ns, first) {
  const children = wordChildren(cell, null, ns);
  const last = children.findLast(({ name }) => name === 'w:p');
  const tcPr = children.find(({ name }) => name === 'w:tcPr');
  if (!last || !tcPr) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'gosterge_kartlari');
  const properties = elementXml(cell, tcPr);
  const table = wordChildren(tblPr, null, format.ns);
  const styleId = table.find(({ name }) => name === 'w:tblStyle')?.attributes['w:val'];
  const look = table.find(({ name }) => name === 'w:tblLook')?.attributes;
  const firstRow = look?.['w:firstRow'] == null ? (Number.parseInt(look?.['w:val'], 16) & 32) !== 0 : ['1', 'true', 'on'].includes(look['w:firstRow']);
  const inherited = format.margins(styleId, first && firstRow);
  const defaults = cardSides(tblPr, 'w:tblCellMar', format.ns);
  const margins = cardSides(properties, 'w:tcMar', ns);
  const borders = cardSides(properties, 'w:tcBorders', ns);
  let inner = width;
  for (const names of [['w:start', 'w:left'], ['w:end', 'w:right']]) {
    const side = (items) => names.map((key) => items.find(({ name }) => name === key)?.attributes).find(Boolean);
    const margin = [side(margins), ...inherited.cells.map(side), side(defaults), ...inherited.tables.map(side)].find((item) => item && ['dxa', 'nil'].includes(item['w:type'] ?? 'dxa'));
    const border = side(borders);
    inner -= Number(margin?.['w:type'] === 'nil' ? 0 : margin?.['w:w'] ?? 0) + (!border?.['w:val'] || ['nil', 'none'].includes(border['w:val']) ? 0 : Math.ceil((border?.['w:sz'] ?? 0) * 2.5));
  }
  if (!Number.isSafeInteger(inner) || inner <= 0) return cell;
  const colour = paletteHex(style, 'ana_lacivert');
  const track = paletteHex(style, 'lacivert_20');
  const filled = share <= 0 ? 0 : share >= 100 ? inner : Math.max(1, Math.min(inner - 1, Math.round(inner * share / 100)));
  const part = (width, shade) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${shade}"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="100" w:lineRule="exact"/></w:pPr></w:p></w:tc>`;
  const segments = [filled > 0 ? part(filled, colour) : '', inner - filled > 0 ? part(inner - filled, track) : ''].join('');
  const grid = [filled > 0 ? filled : null, inner - filled > 0 ? inner - filled : null].filter(Boolean).map((width) => `<w:gridCol w:w="${width}"/>`).join('');
  const bar = `<w:tbl><w:tblPr><w:tblW w:w="${inner}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid><w:tr><w:trPr><w:trHeight w:val="100" w:hRule="exact"/></w:trPr>${segments}</w:tr></w:tbl>`;
  return cell.slice(0, last.start) + bar + cell.slice(last.start);
}

const CARD_WIDTH = 3000;

function componentCardsXml(templateTable, cards, style, { format, nameOf = () => null, valueOf = () => null, partialRefs, report } = {}) {
  const { cardCells, spacer, tblPr } = cardTemplateLayout(templateTable);
  const columns = cards.length === 4 ? 2 : Math.min(3, cards.length);
  const { widths, properties, grid } = cardLayout(tblPr, cards.length, format.ns, columns);
  const cells = cards.map((card, index) => {
    // Son kabul kapısı: kart görünümü yalnızca tipli alanlardan gelir; risk vurgusu metinle de yazılır (yalnız renk değil).
    const variant = reportCardVariant(card, nameOf);
    const attention = variant === 'risk' && card.olcu.deger > 0;
    const coloured = replaceRun(cardCells[0], 'G1_DEGER', (run) => withRunColour(run, cardColour(style, attention)));
    const shareParts = variant === 'dagilim' ? reportShareParts(card.olcu, valueOf) : null;
    const notes = [
      reportMeasureNote(card.olcu, report),
      ...(variant === 'karsilastirma' ? [reportMeasureChangeText(card.olcu, card.onceki, partialRefs)] : []),
      ...(shareParts ? [`${formatReportMeasure({ tur: 'deger', deger: shareParts.pay, birim: 'adet' })} / ${formatReportMeasure({ tur: 'deger', deger: shareParts.payda, birim: 'adet' })} görev`] : []),
      ...(REPORT_CARD_VARIANT_LABELS[variant] ? [REPORT_CARD_VARIANT_LABELS[variant]] : [])
    ].filter(Boolean);
    const cell = fillTokens(notes.length ? coloured : removeTokenParagraph(coloured, 'G1_ACIKLAMA'), {
      G1_DEGER: formatReportMeasure(card.olcu, shareParts),
      G1_ETIKET: card.etiket,
      ...(notes.length ? { G1_ACIKLAMA: notes.join(' · ') } : {})
    });
    const share = shareParts ? 100 * shareParts.pay / shareParts.payda : null;
    return sizedCard(cell, widths[index % columns], share, style, properties, format, index < columns);
  });
  const trPr = /<w:trPr>[\s\S]*?<\/w:trPr>/u.exec(templateTable)?.[0] ?? '<w:trPr><w:cantSplit/></w:trPr>';
  const rows = [];
  for (let i = 0; i < cells.length; i += columns) {
    const row = cells.slice(i, i + columns);
    const props = row.length === columns ? trPr : trPr.replace('<w:trPr>', '<w:trPr><w:gridAfter w:val="2"/>');
    const keep = i + columns < cells.length;
    const content = row.map((cell) => paginateCardCell(cell, keep)).join(paginateCardCell(spacer, keep));
    rows.push(`<w:tr>${props}${content}</w:tr>`);
  }
  return `<w:tbl>${properties}<w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`;
}

// Son kabul kapısı: parça–bütün parçalarının anlamsal tonları (Şekil 1 renk kuralı) ve dilim sırası.
const COMPONENT_PART_TONES = Object.freeze({ dikkat: 'vurgu_turuncu', yaklasan: 'camgobegi', diger: 'ana_lacivert' });
const RING_HOLE = 55;
// Soğuk ve sıcak kurumsal tonlar sırayla gelir; komşu dilimler (son ile ilk dâhil) renk görme farklılıklarında da ayrılır.
const COMPONENT_SLICE_COLOURS = Object.freeze(['ana_lacivert', 'camgobegi', 'acik_turuncu', 'lacivert_60', 'turuncu_40', 'camgobegi_60']);

function relativeLuminance(hex) {
  const channel = (offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/** Dolgu üstündeki küçük etiketin rengi: beyaz en az 4,5:1 karşıtlık veriyorsa beyaz, değilse koyu metin. */
function labelInk(fill, dark) {
  const background = relativeLuminance(fill) + 0.05;
  if (1.05 / background >= 4.5) return 'FFFFFF';
  return background / (relativeLuminance(dark) + 0.05) >= 4.5 ? dark : '000000';
}

/**
 * Bileşen grafiği (DrawingML, yerel ve düzenlenebilir). Bütün türler tek seri×nokta yükünü paylaşır: kümelenmiş sütun ve
 * yatay çubuk, çizgi, yığılmış alan, pasta, halka, yığılmış ve %100 yığılmış sütun/yatay çubuk, zaman çizelgesi. Etiketler gömülü çalışma kitabındaki
 * değerlerin aynısıdır (%100 yığında da görev sayısı yazılır; uzunluk payı gösterir). `tones`, parçalar farklı anlamsal
 * parçalarsa dilim ya da katman başına tonu verir (`reportChartPartTones`); yoksa palet sırası kullanılır.
 */
function componentChartXml(chart, style, tones = null) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const text = (size, colour, bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}">`
    + `<a:solidFill><a:srgbClr val="${colour}"/></a:solidFill><a:latin typeface="+mn-lt"/><a:cs typeface="+mn-lt"/></a:defRPr></a:pPr><a:endParaRPr lang="tr-TR"/></a:p></c:txPr>`;
  const neutral = paletteHex(style, 'metin');
  const rule = paletteHex(style, 'lacivert_20');
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  const count = labels.length;
  // Yığında sıfır parçanın etiketi çizilmez (genişliği sıfırdır); değer çalışma kitabında ve notta kalır.
  const timeline = shape.cizelge ? timelineSerials(chart) : null;
  const format = timeline ? TIMELINE_DATE_FORMAT : chart.birim === 'yuzde' ? '"%"General' : shape.yigin ? '#,##0;-#,##0;""' : '#,##0';
  const line = chart.cizim === 'cizgi';
  const area = chart.cizim === 'yigilmis_alan';
  // Zaman grafiğinde ara değerler, %100 yığında paylar, çizelgede tarihler ince kılavuz çizgili değer ekseninden okunur.
  const scale = shape.zaman ? reportValueAxis(chart) : timeline ? timeline.eksen : shape.yigin === 'yuzde' ? SHARE_AXIS : null;
  const cats = labels.map((label, index) => `<c:pt idx="${index}"><c:v>${xmlText(label)}</c:v></c:pt>`).join('');
  const toneColour = (index) => (tones?.[index] ? paletteHex(style, COMPONENT_PART_TONES[tones[index]]) : null);
  const fill = (colour) => `<c:spPr><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill></c:spPr>`;
  const shares = reportChartShares(chart);
  const hide = (j) => `<c:dLbl><c:idx val="${j}"/><c:delete val="1"/></c:dLbl>`;
  const valueOnly = '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>';
  // Uç payın sayısı önbellekte ve Excel'de aynen kalır. Yalnız görünür etikete sabit sayı biçimi ver.
  const pointLabel = (point, index) => point.payEtiketi
    ? `<c:dLbl><c:idx val="${index}"/><c:numFmt formatCode="&quot;${xmlText(point.payEtiketi)}&quot;" sourceLinked="0"/>${valueOnly}</c:dLbl>` : '';
  const hiddenLabels = (index) => shares.map((category, j) => smallStackLabel(chart, shares, category, category.parcalar[index]) ? hide(j) : '').join('');
  const labelStyle = (colour, code = format) => `<c:numFmt formatCode="${xmlText(code)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${text(850, colour, true)}`;
  const labelsXml = (colour, position, hidden = '') => `<c:dLbls>${hidden}${labelStyle(colour)}`
    + (position ? `<c:dLblPos val="${position}"/>` : '')
    + valueOnly + '</c:dLbls>';
  // Word yerleşimi yazı tipine göre değişir. Çizim kutusunu puntoya çevirip 8,5 puntoluk değerleri karşılaştır.
  const visible = [];
  const extent = line && componentChartExtent(chart);
  // Kategori, gösterge ve kenar boşluklarına yaklaşık dört satır bırak.
  const labelHeight = 8.5 * 1.2;
  const plotHeight = line && extent.cy / 12700 - 4 * labelHeight;
  const linePointLabels = (row) => row.noktalar.map((point, index) => {
    const { olcu } = point;
    if (olcu.tur !== 'deger') return '';
    if (!reportLinePointLabelled(chart, index)) return hide(index);
    const width = (point.payEtiketi ?? formatReportMeasure(olcu)).length * 8.5 * 0.55;
    const y = olcu.deger / scale.en_fazla * plotHeight;
    // Hemen üstünde başka bir çizginin noktası varsa sayı noktanın altına yazılır; eksene sığmıyorsa üstte kalır.
    const below = y > 1.4 * labelHeight && chart.seriler.some(({ noktalar: others }) => {
      const gap = (others[index].olcu.deger - olcu.deger) / scale.en_fazla * plotHeight;
      return others[index].olcu.tur === 'deger' && gap > 0 && gap < 2 * labelHeight;
    });
    if (!reserveLineLabel(visible, { x: index * extent.cx / (12700 * count), y: y + (below ? -labelHeight : labelHeight), width, height: labelHeight })) return hide(index);
    return below ? `<c:dLbl><c:idx val="${index}"/>${labelStyle(neutral, point.payEtiketi ? `"${point.payEtiketi}"` : format)}<c:dLblPos val="b"/>${valueOnly}</c:dLbl>` : pointLabel(point, index);
  }).join('');
  const series = chart.seriler.map((entry, seriesIndex) => {
    const column = String.fromCharCode(66 + seriesIndex);
    const colour = (!shape.dilim && toneColour(seriesIndex)) || paletteHex(style, timeline ? 'camgobegi' : COMPONENT_SERIES_COLOURS[seriesIndex]);
    const vals = entry.noktalar.map((point, index) => (point.olcu.tur === 'deger' ? `<c:pt idx="${index}"><c:v>${timeline ? timeline.seri(point.olcu) : point.olcu.deger}</c:v></c:pt>` : '')).join('');
    let body;
    if (shape.dilim) {
      const ring = chart.cizim === 'halka';
      const sliceColour = (index) => toneColour(index) ?? paletteHex(style, COMPONENT_SLICE_COLOURS[index]);
      // Halkada etiket dilimin üstündedir: zemin kutusu yerine dilim rengiyle karşıt mürekkep kullanılır, sığmayan etiket
      // çizilmez. Her dilimin sayısı ve payı göstergede yazılıdır.
      const hidden = shares[0].parcalar.map((part, j) => {
        if (part.deger === 0 || (ring ? narrowRingSlice(chart, shares[0], part) : tinySlice(shares[0], part))) return hide(j);
        return ring ? `<c:dLbl><c:idx val="${j}"/>${labelStyle(labelInk(sliceColour(j), neutral))}${valueOnly}</c:dLbl>` : '';
      }).join('');
      const border = shares[0].parcalar.some((part) => tinySlice(shares[0], part))
        ? '<a:ln><a:noFill/></a:ln>' : '<a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln>';
      const points = entry.noktalar.map((point, index) => `<c:dPt><c:idx val="${index}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${sliceColour(index)}"/></a:solidFill>`
        + border + '</c:spPr></c:dPt>').join('');
      body = points + labelsXml(neutral, ring ? null : 'outEnd', hidden);
    } else if (area) {
      // Geniş nötr katman aynı tonun açığıdır; dikkat katmanı doygun kalır.
      const wash = tones?.[seriesIndex] === 'diger' ? paletteHex(style, 'lacivert_40') : colour;
      body = `<c:spPr><a:solidFill><a:srgbClr val="${wash}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr>`;
    } else if (line) {
      body = `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/>${fill(colour)}</c:marker>${labelsXml(neutral, 't', linePointLabels(entry))}`;
    } else {
      const milestones = entry.noktalar.map((point, index) => (point.kilometreTasi
        ? `<c:dPt><c:idx val="${index}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/>${fill(paletteHex(style, 'ana_lacivert'))}</c:dPt>` : '')).join('');
      body = `${fill(colour)}<c:invertIfNegative val="0"/>${milestones}${shape.yigin ? labelsXml(labelInk(colour, neutral), 'ctr', hiddenLabels(seriesIndex)) : labelsXml(neutral, 'outEnd', entry.noktalar.map(pointLabel).join(''))}`;
    }
    return `<c:ser><c:idx val="${seriesIndex}"/><c:order val="${seriesIndex}"/>`
      + `<c:tx><c:strRef><c:f>Veri!$${column}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xmlText(entry.ad)}</c:v></c:pt></c:strCache></c:strRef></c:tx>${body}`
      + `<c:cat><c:strRef><c:f>Veri!$A$2:$A$${count + 1}</c:f><c:strCache><c:ptCount val="${count}"/>${cats}</c:strCache></c:strRef></c:cat>`
      + `<c:val><c:numRef><c:f>Veri!$${column}$2:$${column}$${count + 1}</c:f><c:numCache><c:formatCode>${xmlText(format)}</c:formatCode><c:ptCount val="${count}"/>${vals}</c:numCache></c:numRef></c:val>`
      + (line ? '<c:smooth val="0"/>' : '') + '</c:ser>';
  }).join('');
  const horizontal = shape.yon === 'yatay';
  const grouping = shape.yigin === 'yuzde' ? 'percentStacked' : shape.yigin ? 'stacked' : 'clustered';
  let plot;
  if (shape.dilim) {
    plot = chart.cizim === 'halka'
      ? `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="${RING_HOLE}"/></c:doughnutChart>`
      : `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`;
  } else if (area) {
    plot = `<c:areaChart><c:grouping val="stacked"/><c:varyColors val="0"/>${series}<c:axId val="2001"/><c:axId val="2002"/></c:areaChart>`;
  } else if (line) {
    plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="2001"/><c:axId val="2002"/></c:lineChart>`;
  } else {
    plot = `<c:barChart><c:barDir val="${horizontal ? 'bar' : 'col'}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}`
      + `<c:gapWidth val="${shape.cizelge ? 150 : shape.yigin ? 55 : 70}"/>${shape.yigin ? '<c:overlap val="100"/>' : ''}<c:axId val="2001"/><c:axId val="2002"/></c:barChart>`;
  }
  const hairline = `<c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="${rule}"/></a:solidFill></a:ln></c:spPr>`;
  const scaleTitle = scale?.baslik ? `<c:title><c:tx><c:rich><a:bodyPr rot="-5400000" vert="horz"/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="850" b="0"/></a:pPr>`
    + `<a:r><a:rPr lang="tr-TR" sz="850" b="0"><a:solidFill><a:srgbClr val="${paletteHex(style, 'ikincil_metin')}"/></a:solidFill><a:latin typeface="+mn-lt"/><a:cs typeface="+mn-lt"/></a:rPr><a:t>${xmlText(scale.baslik)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
  // Ters sıralı kategori ekseninde değer ekseni altta kalsın diye son kategoride kesişir.
  const below = horizontal && scale;
  const axes = shape.dilim ? '' : `<c:catAx><c:axId val="2001"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/>`
    + '<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>'
    + `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="${rule}"/></a:solidFill></a:ln></c:spPr>${chart.yerlesim ? text(850, neutral).replace('<a:bodyPr/>', '<a:bodyPr rot="0" vert="horz"/>') : text(850, neutral)}`
    + `<c:crossAx val="2002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${shape.zaman && chart.yerlesim ? '<c:tickLblSkip val="1"/>' : ''}<c:noMultiLvlLbl val="0"/></c:catAx>`
    + `<c:valAx><c:axId val="2002"/><c:scaling><c:orientation val="minMax"/>${scale ? `<c:max val="${scale.en_fazla}"/>` : ''}<c:min val="${scale?.en_az ?? 0}"/></c:scaling><c:delete val="${scale ? 0 : 1}"/><c:axPos val="${below ? 'b' : horizontal ? 't' : 'l'}"/>`
    + (scale ? `<c:majorGridlines>${hairline}</c:majorGridlines>${scaleTitle}` : '')
    + `<c:numFmt formatCode="${xmlText(shape.yigin === 'yuzde' ? '%0' : area ? '#,##0' : format)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>`
    + (scale ? `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${text(850, paletteHex(style, 'ikincil_metin'))}` : '')
    + `<c:crossAx val="2001"/><c:crosses val="${below ? 'max' : 'autoZero'}"/><c:crossBetween val="${area ? 'midCat' : 'between'}"/>${scale ? `<c:majorUnit val="${scale.adim}"/>` : ''}</c:valAx>`;
  const layouts = shape.dilim ? sliceLayouts(chart) : { plot: '<c:layout/>', legend: '' };
  const legend = timeline ? '' : `<c:legend><c:legendPos val="${shape.dilim ? 'r' : 'b'}"/>${layouts.legend}<c:overlay val="0"/>${text(850, neutral)}</c:legend>`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<c:date1904 val="0"/><c:lang val="tr-TR"/><c:roundedCorners val="0"/>'
    + `<c:chart><c:autoTitleDeleted val="1"/><c:plotArea>${layouts.plot}${plot}${axes}`
    + `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>'
    + `${text(850, neutral)}<c:externalData r:id="rIdVeri"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
}

const SHARE_AXIS = Object.freeze({ en_fazla: 1, adim: 0.25 });
const TIMELINE_DATE_FORMAT = '[$-41F]d mmm';

/** Çizelgenin Excel tarihleri: çubuk veri anının gününden hedef tarihine uzanır; eksen ve etiketler gün ve ay adıdır. */
function timelineSerials(chart) {
  const axis = reportTimelineAxis(chart);
  const start = Math.round(Date.parse(`${axis.baslangic}T00:00:00Z`) / 86400000) + 25569;
  return { eksen: { en_az: start, en_fazla: start + axis.en_fazla, adim: axis.adim }, seri: (olcu) => start + olcu.deger };
}

/**
 * Grafik çiziminin Word boyutu (EMU): genişlik ve yükseklik ortak yerleşim kararından gelir (`reportChartLayout`).
 * Paragraf stili (BilginSekilAlani) ortalıdır; dar grafik sayfada ortalanır.
 */
function componentChartExtent(chart) {
  const layout = reportChartLayout(chart);
  // Şekil başlığı ve notları çizimle aynı genişlikte kalır: iki yandan eşit girinti (twip). Yan yana grafikte hücre sınırlar.
  return { cx: Math.round(TEXT_WIDTH_EMU * layout.genislik), cy: layout.yukseklik, girinti: chart.yerlesim?.yarim ? 0 : Math.round((TEXT_WIDTH * (1 - layout.genislik)) / 2) };
}

/** Yan yana iki grafik kenarlıksız iki sütunlu tablodadır; satır sayfada bölünmez. */
function chartPairXml(cells) {
  const width = TEXT_WIDTH / 2;
  const gap = Math.round(TEXT_WIDTH * (0.5 - REPORT_CHART_HALF_WIDTH));
  const cell = (xml, index) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:tcMar>${index ? `<w:left w:w="${gap}" w:type="dxa"/>` : `<w:right w:w="${gap}" w:type="dxa"/>`}</w:tcMar></w:tcPr>${xml}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>`
    + `<w:tblGrid><w:gridCol w:w="${width}"/><w:gridCol w:w="${width}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.map(cell).join('')}</w:tr></w:tbl>`;
}

/**
 * Dar grafikte başlık ve notlar çizimle birlikte ortalanır (kaynak tasarım: "grafiğin dış kutusu, başlığı ve notları
 * birlikte ortalanır"): paragraflar iki yandan çizimin kenarına girintilenir, metin sola hizalı kalır.
 */
function insetChartParagraphs(xml, twips, namespaces) {
  let group = `<w:body>${xml}</w:body>`;
  for (const [following, paragraph] of wordChildren(group).filter(({ name }) => name === 'w:p').reverse().entries()) {
    const body = elementXml(group, paragraph);
    const { properties, pPr, children } = paragraphLayout(body, namespaces);
    // Kendisini not izleyen paragrafın alt boşluğu kalkar; başlık ile notları tek blok okunur.
    const tight = following && !children.some(({ name }) => name === 'w:contextualSpacing') ? '<w:contextualSpacing/>' : '';
    if (!properties || !(twips || tight)) continue;
    const current = children.find(({ name }) => name === 'w:ind');
    const offset = children.find(({ name }) => ['w:contextualSpacing', 'w:mirrorIndents', 'w:suppressOverlap', 'w:jc', 'w:textDirection',
      'w:textAlignment', 'w:textboxTightWrap', 'w:outlineLvl', 'w:divId', 'w:cnfStyle', 'w:rPr', 'w:sectPr', 'w:pPrChange'].includes(name))?.start ?? pPr.lastIndexOf('</');
    const indent = twips ? `<w:ind w:left="${twips}" w:right="${twips}"/>` : current ? elementXml(pPr, current) : '';
    const updated = replaceElement(pPr, current ?? { start: offset, end: offset }, indent + tight);
    group = replaceElement(group, paragraph, replaceElement(body, properties, updated));
  }
  return group.slice('<w:body>'.length, -'</w:body>'.length);
}

/**
 * Grafiğin düzenlenebilir verisi. Sayı taşıyan etiket formüldür: yalın ad serilerden sonraki sütundadır, sayı değişince
 * göstergenin metni de değişir. Çizelgede değerler tarih biçimlidir.
 */
function componentChartWorkbook(chart) {
  const timeline = REPORT_CHART_SHAPES[chart.cizim].cizelge ? timelineSerials(chart) : null;
  const plain = (value) => xmlText(value.replace(/_(?=x[0-9a-f]{4}_)/giu, '_x005F_'));
  const cell = (ref, value) => (typeof value === 'number'
    ? `<c r="${ref}"${timeline ? ' s="1"' : ''}><v>${value}</v></c>`
    : value?.formul ? `<c r="${ref}" t="str"><f>${xmlText(value.formul)}</f><v>${plain(value.metin)}</v></c>`
    : value === null ? '' : `<c r="${ref}" t="inlineStr"><is><t>${plain(value)}</t></is></c>`);
  const columns = chart.seriler.map((_entry, index) => String.fromCharCode(66 + index));
  const rawColumn = String.fromCharCode(66 + columns.length);
  const computed = chart.seriler[0].noktalar.some((point) => point.formul);
  const header = [['A', ''], ...chart.seriler.map((entry, index) => [columns[index], entry.ad]), ...(computed ? [[rawColumn, 'Ad']] : [])];
  const body = chart.seriler[0].noktalar.map((point, row) => [
    ['A', point.formul ? { formul: point.formul(`${rawColumn}${row + 2}`, row + 2), metin: point.etiket } : point.etiket],
    ...chart.seriler.map((entry, index) => {
      const { olcu } = entry.noktalar[row];
      return [columns[index], olcu.tur === 'deger' ? (timeline ? timeline.seri(olcu) : olcu.deger) : null];
    }),
    ...(point.formul ? [[rawColumn, point.ham]] : [])
  ]);
  const rows = [header, ...body].map((row, index) => `<row r="${index + 1}">${row.map(([column, value]) => cell(`${column}${index + 1}`, value)).join('')}</row>`).join('');
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return writeOoxmlPackage([
    ['[Content_Types].xml', Buffer.from(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + `${timeline ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' : ''}</Types>`)],
    ['_rels/.rels', Buffer.from(relationshipsXml([{ id: 'rId1', type: `${NS_R}/officeDocument`, target: 'xl/workbook.xml' }]))],
    ['xl/workbook.xml', Buffer.from(`${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}">`
      + '<sheets><sheet name="Veri" sheetId="1" r:id="rId1"/></sheets></workbook>')],
    ['xl/_rels/workbook.xml.rels', Buffer.from(relationshipsXml([{ id: 'rId1', type: `${NS_R}/worksheet`, target: 'worksheets/sheet1.xml' },
      ...(timeline ? [{ id: 'rId2', type: `${NS_R}/styles`, target: 'styles.xml' }] : [])]))],
    ...(timeline ? [['xl/styles.xml', Buffer.from(`${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
      + '<fonts count="1"><font/></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      + '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
      + '<cellXfs count="2"><xf xfId="0"/><xf numFmtId="14" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>')]] : []),
    ['xl/worksheets/sheet1.xml', Buffer.from(`${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`)]
  ]);
}

export function renderExecutiveReportDocx({ template, style, evidencePackage, plan, draft, kunye, secenekler = {}, logolar = {}, projectLabels, personScopeOrdinal, sourcePackage = null, kompozisyon = null }) {
  requireStyle(style);
  if (!Buffer.isBuffer(template)) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'sablon');
  const contract = validateEvidencePackageContract(evidencePackage);
  if (!contract.ok) fail(REPORT_DOCX_ERROR_CODES.EVIDENCE, 'kanit_paketi');
  const pkg = evidencePackage;
  const written = requirePlanAndDraft(plan, draft, style, pkg);
  const verifiedSources = requireSourcePackage(sourcePackage);
  if (!reportDraftMatchesSources(draft, verifiedSources)) fail(REPORT_DOCX_ERROR_CODES.DRAFT, 'kaynak_bagi');
  const options = requireOptions(secenekler, style, plan, verifiedSources, written.keys());
  // 4I-E3B/C: onaylı v3 kompozisyonunun serbest bileşenleri; yoksa belge bugünkü üretimle aynıdır.
  const componentSections = requireComponentComposition(kompozisyon, {
    style, evidencePackage, plan, draft, secenekler, projectLabels, personScopeOrdinal, sourcePackage: verifiedSources
  }, options);
  if (!isPlainObject(kunye)) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'kunye');
  const title = requireInputText(kunye.baslik ?? DEFAULT_TITLE, 160);
  const facts = buildFacts(pkg, projectLabels);
  const scope = reportScope(pkg, facts.names, facts.completions, personScopeOrdinal);
  const subtitle = kunye.altBaslik == null ? null : requireInputText(kunye.altBaslik, 200);
  const preparer = requireInputText(kunye.hazirlayan, 160);
  const unit = requireInputText(kunye.birim, 200, { optional: true });
  const coverNote = requireInputText(kunye.kapakNotu ?? DEFAULT_COVER_NOTE, 400);
  const writerModel = requireInputText(kunye.yazarModeli, 200, { optional: true });
  const rawCreated = kunye.hazirlanmaAni === undefined ? pkg.veri_ani : kunye.hazirlanmaAni;
  const created = preparationTime(rawCreated);
  const year = created.getUTCFullYear();
  if (!Number.isInteger(year) || year < 1 || year > 9999) fail(REPORT_DOCX_ERROR_CODES.INPUT, 'hazirlanma_ani');

  const { entries, textPart, relationshipParts, documentRels, coverMedia, types } = readReportTemplate(template, style);
  const componentStyles = new Set([...componentSections.values()].flatMap((blocks) =>
    blocks.flatMap(({ tur }) => tur === 'tablo' ? ['BilginTabloBasligi', 'BilginTabloMetni'] : [COMPONENT_PARAGRAPH_STYLES[tur]]).filter(Boolean)));
  for (const blocks of componentSections.values()) {
    if (blocks.some(({ tur }) => REPORT_DATA_COMPONENTS.includes(tur))) componentStyles.add('Caption');
  }
  if (componentStyles.size) {
    for (const { name, attributes } of wordChildren(textPart('word/styles.xml'))) {
      if (name === 'w:style' && attributes['w:type'] === 'paragraph') componentStyles.delete(attributes['w:styleId']);
    }
    if (componentStyles.size) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bilesen_stilleri');
  }

  const period = pkg.istek.donem;
  const periodLabel = formatRange(period.baslangic, period.bitis);
  const reportType = REPORT_TYPE_LABELS[pkg.istek.rapor_turu];
  const visualsEnabled = options.gorseller !== 'duzyazi_agirlikli';
  const variant = style.gorseller.kapak_varyantlari[options.kapak];
  // Kapak varyantı hangi logo varyantını kullanacağını stil belgesinde ilan eder; uyumsuz varyant ikame edilmez.
  const coverLogo = requireLogo({ koyu_zemin: logolar?.koyuZemin, acik_zemin: logolar?.acikZemin }[variant.logo_varyanti] ?? null);

  // ---- ilişkiler
  const chosenCover = coverMedia.get(options.kapak);
  const unusedCover = [...coverMedia.entries()].filter(([key]) => key !== options.kapak).map(([, value]) => value);
  const outputRels = [...documentRels];
  const extraParts = [];
  const partNames = new Set([...entries.keys()].map((name) => name.toLowerCase()));
  const drawingId = reserveDrawingIds(entries);
  const addLogo = (rels, baseId, part, logo) => {
    const [png, svg] = reservePartNames(partNames, (index) => {
      const base = index === 1 ? part : `${part}-${index}`;
      return [`word/media/${base}.png`, `word/media/${base}.svg`];
    });
    ensureContentType(types.overrides, `/${png}`, 'image/png');
    extraParts.push([png, logo.png]);
    const pngRel = addRelationship(rels, `${baseId}Png`, REL_IMAGE, png.slice('word/'.length));
    // SVG'si kullanılamayan logo yalnızca doğrulanmış PNG ile yer alır.
    if (!logo.svg) return { pngRel };
    ensureContentType(types.overrides, `/${svg}`, 'image/svg+xml');
    extraParts.push([svg, logo.svg]);
    return { pngRel, svgRel: addRelationship(rels, `${baseId}Svg`, REL_IMAGE, svg.slice('word/'.length)) };
  };

  const numbering = numberingAllocator(textPart('word/styles.xml'), entries.has(NUMBERING_PART) ? textPart(NUMBERING_PART) : '', documentRels, types);

  // ---- gövde
  const documentXml = textPart('word/document.xml');
  const layout = readTemplateLayout(documentXml, style);
  const { bodyStart, bodyEnd, grouped, tablePr, tableCaption, documentNamespaces, projectTable } = layout;
  const planById = new Map(plan.bolumler.map((section) => [section.kimlik, section]));
  let tableNumber = 0;
  let figureNumber = 0;
  let cardCount = 0;
  let coverApplied = false;
  const renderedSections = [];
  const out = [];
  const format = cardFormat(documentNamespaces, textPart('word/styles.xml'));
  const omittedBookmarks = new Set();
  const omitBlock = (xml) => {
    for (const { value: [, id] } of templateBookmarkPositions(xml, documentNamespaces)) {
      if (id !== undefined) omittedBookmarks.add(id);
    }
  };
  const blockNamed = (name) => grouped.flatMap((group) => group.blocks).find((block) => placeholdersOf(block)[0] === name);
  const withoutBookmarks = (xml) => {
    let result = xml;
    for (const { start, end } of templateBookmarkPositions(xml, documentNamespaces).reverse()) result = result.slice(0, start) + result.slice(end);
    return result;
  };
  let renderedComponents = 0;
  const partialRefs = reportPartialMeasureRefs(pkg.kanitlar);
  // Şekil alanı, başlığı ve notları birlikte kalır: son not dışındaki paragraflar sonrakiyle aynı sayfada tutulur.
  const noteParagraph = (text, keep = false) => `<w:p><w:pPr><w:pStyle w:val="Caption"/>${keep ? '<w:keepNext/>' : ''}</w:pPr>${textRun(text)}</w:p>`;
  const keepWithNext = (xml) => paginateParagraph(xml, true, documentNamespaces);
  const measureItems = new Map(pkg.kanitlar.filter((item) => item?.tur === 'olcu').map((item) => [item.id, item]));
  const nameOf = (ref) => measureItems.get(ref)?.olcu ?? null;
  const valueOf = (ref) => (Number.isSafeInteger(measureItems.get(ref)?.deger) ? measureItems.get(ref).deger : null);
  const report = { donem: pkg.istek.donem, veri_ani: pkg.veri_ani };
  const componentNote = (component) => reportComponentSourceNote(component, partialRefs, report, options.yerlesim?.get(component.kimlik));
  // Tablodan sonra her zaman bir paragraf gelir; ardışık iki tablo Word'de tek tabloya dönüşmez.
  const afterTable = (note) => (note ? noteParagraph(note) : '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="200" w:lineRule="exact"/></w:pPr></w:p>');
  // 4I-E4A: yönetici vurgusu kanıt göstermez; ek kaynaklara dayanan öğelerde kaynak ayrımı kısa notla korunur.
  const sourceRun = (item) => {
    if (!item.kanitlar.length) return textRun(' (Yönetici notu)');
    const label = reportSourceLabel(item.kanitlar);
    return label && label !== 'Rota kayıtları' ? textRun(` (${label})`) : '';
  };
  const componentXml = (component, yerlesim = null) => {
    const data = component.tur === 'grafik' ? reportChartPresentation(component.veri, nameOf, valueOf, yerlesim) : component.veri;
    renderedComponents += 1;
    try {
      switch (component.tur) {
        case 'alt_baslik':
          return `<w:p><w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES.alt_baslik}"/><w:keepNext/><w:widowControl/></w:pPr>${textRun(data.metin)}</w:p>`;
        case 'madde_listesi':
          return data.ogeler.map((item) => `<w:p><w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES.madde}"/><w:widowControl/></w:pPr>${textRun(item.metin)}${sourceRun(item)}</w:p>`).join('');
        case 'numarali_liste': {
          const numId = numbering.allocate();
          return data.ogeler.map((item) => `<w:p><w:pPr><w:pStyle w:val="${RICH_BLOCK_STYLES.numara}"/><w:widowControl/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${textRun(item.metin)}${sourceRun(item)}</w:p>`).join('');
        }
        case 'vurgu_kutusu':
          return `<w:p><w:pPr><w:pStyle w:val="${COMPONENT_PARAGRAPH_STYLES.vurgu_kutusu}"/><w:keepLines/></w:pPr><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="${paletteHex(style, HIGHLIGHT_COLOURS[data.nitelik])}"/></w:rPr><w:t xml:space="preserve">${xmlText(REPORT_HIGHLIGHT_LABELS[data.nitelik])}:</w:t></w:r>${textRun(' ' + data.metin)}${sourceRun(data)}</w:p>`;
        case 'tablo': {
          tableNumber += 1;
          const rows = data.satirlar.map((row) => row.hucreler.map((cell) => (cell.tur === 'metin' ? cell.metin : formatReportMeasure(cell, reportShareParts(cell, valueOf)))));
          const columns = componentTableColumns(data.sutunlar, rows);
          return caption(tableNumber, data.baslik, true) + genericTable(columns, rows, tablePr) + afterTable(componentNote(component));
        }
        case 'gosterge_karti': {
          const template = blockNamed('G1_DEGER');
          if (!template) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'gosterge_kartlari');
          cardCount += data.kartlar.length;
          return componentCardsXml(withoutBookmarks(template), data.kartlar, style, { format, nameOf, valueOf, partialRefs, report }) + afterTable(componentNote(component));
        }
        case 'grafik': {
          figureNumber += 1;
          const captionBlock = blockNamed('SEKIL_1_BASLIGI');
          if (!captionBlock) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'sekil_basligi');
          const [chart, chartRels, workbook] = reservePartNames(partNames, (index) => [
            `word/charts/chart-bilesen${index}.xml`, `word/charts/_rels/chart-bilesen${index}.xml.rels`, `word/embeddings/bilesen-verisi${index}.xlsx`
          ]);
          const relId = addRelationship(outputRels, 'rIdBilesenGrafik', REL_CHART, chart.slice('word/'.length));
          const drawn = drawnChart(data, partialRefs);
          extraParts.push([chart, Buffer.from(componentChartXml(drawn, style, reportChartPartTones(data, nameOf)))],
            [chartRels, Buffer.from(relationshipsXml([{ id: 'rIdVeri', type: REL_PACKAGE, target: workbook.replace('word/', '../') }]))],
            [workbook, componentChartWorkbook(drawn)]);
          ensureContentType(types.overrides, `/${chart}`, CHART_CONTENT_TYPE);
          ensureContentType(types.overrides, `/${workbook}`, WORKBOOK_CONTENT_TYPE);
          const extent = componentChartExtent(data);
          const run = '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
            + `<wp:extent cx="${extent.cx}" cy="${extent.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>`
            + `<wp:docPr id="${drawingId(100)}" name="Şekil ${figureNumber}" descr="${xmlText(reportChartDescription(data, partialRefs, valueOf))}"/><wp:cNvGraphicFramePr/>`
            + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
            + `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${relId}"/>`
            + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
          const values = data.seriler.flatMap((series) => {
            const missing = series.noktalar.filter((point) => point.olcu.tur === 'bos').map((point) => `${point.etiket}: Yetkili kayıtlarda değer yok`);
            return missing.length ? [`${series.ad} — ${missing.join(' · ')}`] : [];
          });
          // Göstergeye sığmayan dilim satırları kaybolmasın diye aynı metinler grafiğin altına da yazılır.
          const slices = REPORT_CHART_SHAPES[data.cizim].dilim && !sliceLegend(drawn).sigar ? `${drawn.seriler[0].noktalar.map(({ etiket }) => etiket).join(' · ')}.` : null;
          const notes = [...values, slices, ...chartShareNotes(data, partialRefs), componentNote(component)].filter(Boolean);
          const total = REPORT_CHART_SHAPES[data.cizim].dilim ? reportChartShares(data)[0].toplam : null;
          const captionXml = fill(numberCaption(withoutBookmarks(captionBlock), 'Şekil', figureNumber), 'SEKIL_1_BASLIGI',
            total === null ? data.baslik : `${data.baslik} · Toplam ${NUMBER.format(total)}`);
          return `<w:p><w:pPr><w:pStyle w:val="${COMPONENT_PARAGRAPH_STYLES.grafik}"/><w:keepNext/></w:pPr>${run}</w:p>`
            + insetChartParagraphs((notes.length ? keepWithNext(captionXml) : captionXml)
              + notes.map((note, index) => noteParagraph(note, index < notes.length - 1)).join(''), extent.girinti, documentNamespaces);
        }
        default:
          return fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'bilesen_turu');
      }
    } catch (error) {
      if (error?.code === REPORT_DOCX_ERROR_CODES.TEMPLATE || error?.code === REPORT_DOCX_ERROR_CODES.STYLE) throw error;
      // Onaylı bileşen belgeye yazılamıyorsa eksik belge üretilmez.
      if (error?.code === REPORT_DOCX_ERROR_CODES.COMPONENT) throw error;
      return fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'bilesen');
    }
  };
  const caption = (number, text, copy = false) => {
    let prototype = tableCaption;
    if (copy) {
      // Proje başlığındaki özgün yer işareti korunur. Eklerde yalnızca görünen başlık tekrar kullanılır.
      for (const { start, end } of templateBookmarkPositions(tableCaption, documentNamespaces).reverse()) {
        prototype = prototype.slice(0, start) + prototype.slice(end);
      }
    }
    return fill(numberCaption(prototype, 'Tablo', number), 'TABLO_1_BASLIGI', text);
  };

  // Kaynak notu son gövde paragrafıyla aynı sayfada kalır; tek başına yeni bir sayfa açmaz.
  const writeRecordsNotice = () => {
    if (options.kayitlarDegisti === false) return;
    out.push(`<w:p><w:pPr><w:pStyle w:val="Caption"/><w:keepNext/></w:pPr>${textRun(reportRecordsChangedNote(formatInstant(pkg.veri_ani), options.kayitlarDegisti), '<w:rPr><w:u w:val="single"/></w:rPr>')}</w:p>`);
  };
  const keepLastParagraphWithNext = () => {
    const index = out.findLastIndex(Boolean);
    const last = index < 0 ? undefined : topLevelBlocks(out[index]).at(-1);
    if (last?.startsWith('<w:p') && out[index].endsWith(last)) out[index] = out[index].slice(0, -last.length) + keepWithNext(last);
  };

  // Ek görev tablosu: ayrıntılı görsel tercihi ya da kapsamlı ayrıntı; düzyazı ağırlıklı tercihte ve kapatılmışsa yoktur.
  const appendix = reportIncludesAppendix(pkg, options.gorseller, !options.ekleriKapat)
    ? appendixTaskGroups(pkg, facts) : null;
  const hasAppendix = Boolean(appendix?.sayi);

  // 4I-E2: yapı seçildiyse anlatı plan sırasıyla yazılır. Özel bölüm başlığı, kurumsal Heading1 stilinden numara alır.
  const narrativeIds = new Set(Object.values(NARRATIVE_PLACEHOLDERS));
  let sequence = grouped;
  if (plan.yapi) {
    const { dataRow } = projectTableLayout(projectTable);
    validateStructuredReportTemplateLayout(structuredTemplateLayout(documentXml, layout, dataRow), { ekler: hasAppendix });
    const byId = structuredTemplateGroups(grouped, documentXml, bodyStart);
    const closing = byId.get('genel_sonuc');
    const hasCustom = plan.bolumler.some((section) => REPORT_CUSTOM_SECTION_ID.test(section.kimlik));
    const customBody = hasCustom ? closing.blocks.find((block) => block.startsWith('<w:p') && placeholdersOf(block)[0] === 'GENEL_SONUC') : null;
    if (hasCustom && !customBody) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'ozel_bolum_sablonu');
    const customHeadingProperties = hasCustom ? customSectionParagraphProperties(closing.heading, documentNamespaces) : '';
    const customBodyParagraph = hasCustom ? `<w:p>${customSectionParagraphProperties(customBody, documentNamespaces)}${textRun('{{GENEL_SONUC}}')}</w:p>` : null;
    const middle = plan.bolumler.map((section) => (REPORT_CUSTOM_SECTION_ID.test(section.kimlik)
      ? { id: section.kimlik, heading: `<w:p>${customHeadingProperties}${textRun(section.baslik)}</w:p>`, blocks: [customBodyParagraph], ozel: true }
      : byId.get(section.kimlik)));
    const appendixGroup = byId.get('ekler');
    sequence = [byId.get('kapak'), ...middle, byId.get('kaynak_ve_yontem'),
      ...(hasAppendix ? [appendixGroup] : []), byId.get('bolum_ayarlari')];
  }

  const cover = { reportType, title, subtitle, period: periodLabel, unit, preparer, prepared: formatIstanbulDay(created),
    fit: coverFit({ title, subtitle, unit, preparer, note: coverNote }) };
  for (const group of sequence) {
    if (group.id === 'bolum_ayarlari') {
      out.push(group.blocks[0]);
      continue;
    }
    if ((narrativeIds.has(group.id) || group.ozel) && !written.has(group.id)) continue;
    if (group.id === 'ekler' && !hasAppendix) continue;
    if (group.before) out.push(group.before);
    if (group.heading) {
      const planned = planById.get(group.id);
      out.push(planned && !group.ozel ? replaceHeading(group.heading, planned.baslik) : group.heading);
      renderedSections.push(group.id);
    }
    // Yer tutucusuz kaynak notu şablondan olduğu gibi geçer; değişen kayıt uyarısı onun önüne yazılır.
    if (group.id === 'kaynak_ve_yontem' && !group.blocks.some((block) => placeholdersOf(block).length)) writeRecordsNotice();
    let droppedTable = false;
    for (const block of group.blocks) {
      const names = placeholdersOf(block);
      const name = names[0];
      const omitSpacer = droppedTable && isProjectTableSpacer(block);
      droppedTable = false;
      if (omitSpacer) continue;
      if (!names.length) {
        const coverLayout = group.id === 'kapak' ? block.replace(`w:line="${twips(COVER_LOWER.ara)}"`, `w:line="${twips(cover.fit.gap)}"`) : block;
        const withCover = group.id === 'kapak' && !coverApplied
          ? replaceCoverBackground(coverLayout, coverMedia, chosenCover) : null;
        if (withCover) coverApplied = true;
        out.push(withCover ?? coverLayout);
        continue;
      }
      if (Object.hasOwn(NARRATIVE_PLACEHOLDERS, name)) {
        const sectionId = group.ozel ? group.id : NARRATIVE_PLACEHOLDERS[name];
        const section = written.get(sectionId);
        if ((!group.ozel && group.id !== sectionId) || !section) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'bolum_basligi');
        // Yöneticinin düzenlediği bölüm (4I-D) kendi kapalı blok biçimiyle; düzenlenmemiş bölüm 4I-C davranışıyla yazılır.
        const rich = section.paragraflar.some((paragraph) => paragraph.bicim);
        const texts = section.paragraflar.map((paragraph) => paragraph.metin);
        // Öncelikler tek paragraf olduğunda madde imi kullanılmaz; birden çok paragraf şablondaki liste biçimini alır.
        // Bileşenli raporda liste ayrı bileşendir: düzyazı paragraf kalır, bölümde iki liste biçimi yan yana gelmez.
        const pPr = name === 'ONCELIKLER' && (texts.length < 2 || section.bilesenler) ? '<w:pPr><w:pStyle w:val="BilginGovde"/></w:pPr>' : null;
        const writeNarrative = (from, to) => {
          if (to <= from) return;
          out.push(rich
            ? richNarrativeParagraphs(section.paragraflar.slice(from, to), () => numbering.allocate())
            : narrativeParagraphs(block, texts.slice(from, to), pPr, plan.yapi ? documentNamespaces : null));
        };
        // 4I-E3B/C: serbest bileşenler anlatıyı izler; sunucu bloklarının yeri şablondadır. 4I-E4A: yönetici
        // düzeninde her serbest bileşen `konum` paragrafından sonra yazılır; liste bölünmez (sunucu kayıtta doğrular).
        let cursor = 0;
        for (const row of reportComponentRows(componentSections.get(sectionId) ?? [], options.grafikOlcusu, (component) => reportChartPresentation(component.veri, nameOf, valueOf))) {
          const [{ bilesen: first }] = row;
          const at = Object.hasOwn(first, 'konum') ? Math.min(first.konum, texts.length) : texts.length;
          writeNarrative(cursor, at);
          cursor = Math.max(cursor, at);
          const xml = row.map(({ bilesen, yerlesim }) => componentXml(bilesen, yerlesim));
          out.push(xml.length > 1 ? chartPairXml(xml) + afterTable() : xml[0]);
        }
        writeNarrative(cursor, texts.length);
        continue;
      }
      switch (name) {
        case 'KURUM_LOGOSU': {
          const run = coverLogo
            ? pictureRun({ id: drawingId(2), name: 'Kurum logosu',
              ...addLogo(outputRels, 'rIdLogoKapak', 'logo-kapak', coverLogo),
              extent: fitExtent(coverLogo.genislik, coverLogo.yukseklik, style.logo.yerlesim.en_buyuk_mm), descr: 'Kurum logosu' })
            : '';
          out.push(replaceRun(block, name, run));
          break;
        }
        case 'RAPOR_TURU':
          out.push(coverBandXml(block, cover));
          break;
        case 'BIRIM':
          out.push(coverDetailsXml(block, cover));
          break;
        case 'KAPAK_NOTU':
          out.push(fill(block.replace(`w:before="${twips(COVER_LOWER.not_boslugu)}"`, `w:before="${twips(cover.fit.noteGap)}"`), name, coverNote));
          break;
        case 'G1_DEGER': {
          const cards = visualsEnabled ? cardsXml(block, facts, pkg.istek, style, format) : '';
          cardCount += (cards.match(/BilginGostergeDegeri/gu) || []).length;
          // Kartlar anlatıdan önce geldiğinde tablo ile ilk paragraf arasında boşluk bırakılır.
          out.push(cards && group.blocks.at(-1) !== block ? cards + afterTable(null) : cards);
          break;
        }
        case 'ONE_CIKAN_TESPIT': {
          const highlight = written.get('yonetici_degerlendirmesi')?.one_cikan_tespit;
          if (highlight) out.push(replaceRun(block, name, textRun(highlight.metin)));
          break;
        }
        case 'SEKIL_1': {
          const data = visualsEnabled ? openTaskChartData(facts, style) : null;
          if (!data) { omitBlock(block); break; }
          figureNumber += 1;
          const descr = `Açık görevlerin termin durumu: ${data.noktalar.map((point) => `${point.etiket} ${point.deger}`).join(', ')}`;
          const [chart, chartRels, workbook] = reservePartNames(partNames, (index) => [
            `word/charts/chart${index}.xml`, `word/charts/_rels/chart${index}.xml.rels`,
            `word/embeddings/sekil-1-verisi${index === 1 ? '' : `-${index}`}.xlsx`
          ]);
          const relId = addRelationship(outputRels, 'rIdSekil1', REL_CHART, chart.slice('word/'.length));
          out.push(replaceRun(block, name, chartRun(drawingId(3), relId, descr, figureNumber)));
          extraParts.push([chart, Buffer.from(chartXml(data, style))],
            [chartRels, Buffer.from(relationshipsXml([{ id: 'rIdVeri', type: REL_PACKAGE, target: workbook.replace('word/', '../') }]))],
            [workbook, chartWorkbook(data)]);
          ensureContentType(types.overrides, `/${chart}`, CHART_CONTENT_TYPE);
          const workbookKey = `/${workbook}`;
          if (types.overrides.has(workbookKey.toLowerCase())) {
            ensureContentType(types.overrides, workbookKey, WORKBOOK_CONTENT_TYPE);
          } else {
            ensureContentType(types.defaults, 'xlsx', WORKBOOK_CONTENT_TYPE);
          }
          group.chart = data;
          break;
        }
        case 'SEKIL_1_BASLIGI': {
          if (!group.chart) { omitBlock(block); break; }
          out.push(fill(numberCaption(block, 'Şekil', figureNumber), name, openTaskCaption(group.chart)));
          break;
        }
        case 'TABLO_1_BASLIGI':
          // Tablo başlığı, tablo üretildiğinde tabloyla birlikte yazılır (SATIR_PROJE); tablo yoksa başlık da kalkar.
          break;
        case 'SATIR_PROJE': {
          const comparison = options.karsilastirmaTablosu ? comparisonTable(pkg, facts) : null;
          if (!visualsEnabled || (options.karsilastirmaTablosu ? !comparison : facts.completions.projects.length < 2)) {
            droppedTable = true;
            omitBlock(tableCaption);
            break;
          }
          tableNumber += 1;
          out.push(caption(tableNumber, comparison ? comparison.baslik : PROJECT_TABLE_CAPTION));
          out.push(comparison ? comparisonTableXml(comparison, tablePr, style) : projectTableXml(block, facts));
          const notes = comparison ? comparison.notlar : projectTableNotes(pkg, facts);
          if (notes.length) out.push(`<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr>${textRun(notes.join(' '))}</w:p>`);
          break;
        }
        case 'KAYNAK_VE_YONTEM_NOTU': {
          const noteText = sourceNote(pkg, facts, scope, options);
          // Kısa kaynak notu son gövde paragrafıyla aynı sayfada kalır; tek sayfaya sığmayacak uzun not serbestçe bölünür.
          const longNote = noteText.length > 700;
          if (!longNote) keepLastParagraphWithNext();
          writeRecordsNotice();
          const noteBlock = longNote ? allowLineBreaks(block, documentNamespaces) : block;
          out.push(fill(noteBlock, name, noteText));
          renderedSections.push('kaynak_ve_yontem');
          break;
        }
        case 'EKLER': {
          tableNumber += 1;
          out.push(narrativeParagraphs(block, [appendixIntro(pkg, appendix)]));
          out.push(appendixTableXml(appendix, tablePr, style));
          break;
        }
        default:
          fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, `beklenmeyen_yer_tutucu:${name}`);
      }
    }
  }
  if (!coverApplied) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'kapak_medyasi');
  // Onaylı kompozisyonun her serbest bileşeni belgeye bir kez yazılmış olmalıdır; eksik belge indirilmez.
  if (renderedComponents !== [...componentSections.values()].reduce((sum, list) => sum + list.length, 0)) fail(REPORT_DOCX_ERROR_CODES.COMPONENT, 'eksik_bilesen');
  let finalDocument = documentXml.slice(0, bodyStart) + out.join('') + documentXml.slice(bodyEnd);
  // Yalnızca çıkarılan şekil ve başlığının eşlerini sil. Kalan çiftlerin sırası yine doğrulanır.
  const targets = new Set(omittedBookmarks.size ? templateBookmarkPositions(documentXml)
    .filter((mark) => mark.name && omittedBookmarks.has(mark.value[1])).map((mark) => mark.name.toLowerCase()) : []);
  let remainingBytes = OOXML_PACKAGE_LIMITS.maxTotalBytes;
  function cleanReferences(xml, main = false) {
    if (!omittedBookmarks.size) return xml;
    const links = [];
    const removed = templateBookmarkPositions(xml, null, links, targets).filter((mark) => main && omittedBookmarks.has(mark.value[1]));
    const wrappers = new Set();
    for (const link of links) {
      if (link.field || !targets.has(link.name)) continue;
      if (link.unwrap) wrappers.add(link.start);
      removed.push(link);
    }
    const ranges = [];
    for (const { start, end } of removed.sort((a, b) => a.start - b.start)) {
      const last = ranges.at(-1);
      if (last && start <= last.end) last.end = Math.max(last.end, end);
      else ranges.push({ start, end });
    }
    const pieces = [];
    let cursor = 0;
    let bytes = 0;
    const append = (text) => {
      bytes += Buffer.byteLength(text);
      if (bytes > OOXML_PACKAGE_LIMITS.maxEntryBytes) fail(REPORT_DOCX_ERROR_CODES.TEMPLATE, 'yer_isareti');
      if (bytes > remainingBytes) fail(REPORT_DOCX_ERROR_CODES.TOO_LARGE, 'boyut');
      if (text) pieces.push(text);
    };
    const replace = (start, end, text) => {
      append(xml.slice(cursor, start));
      append(text);
      cursor = end;
    };
    let index = 0;
    const retained = (at) => {
      while (index < ranges.length && ranges[index].end <= at) {
        const { start, end } = ranges[index++];
        replace(start, end, '');
      }
      return index === ranges.length || at < ranges[index].start;
    };
    if (wrappers.size) relocateMarkup(xml, wrappers, retained, replace);
    retained(xml.length);
    append(xml.slice(cursor));
    remainingBytes -= bytes;
    return pieces.join('');
  }
  finalDocument = cleanReferences(finalDocument, true);
  if (plan.yapi) validateBookmarkOrder(templateBookmarkPositions(finalDocument).map(({ value }) => value));
  if (plan.yapi) finalDocument = markContentsForRefresh(finalDocument);

  // ---- üst bilgi
  let header = readTemplateHeader(textPart);
  header = fill(header, 'RAPOR_TURU', reportType);
  header = fill(header, 'DONEM', periodLabel);

  // ---- paket
  const { documentRels: retainedDocumentRels, dropped } = pruneCoverMedia(
    finalDocument, unusedCover, relationshipParts, outputRels, types.overrides
  );

  const stylesXml = applyCoverStyleColours(textPart('word/styles.xml'), variant, style);
  const logoStatus = { kapak: coverLogo ? 'var' : 'yok' };
  const properties = [
    ...Object.entries(style.sablon.belge_ozellikleri).filter(([name]) => (!options.yapi || name.toLowerCase() !== 'bilginraporyapisi')
      && (!kompozisyon || !['bilginkompozisyonsurumu', 'bilginbilesensayisi'].includes(name.toLowerCase()))),
    ['BilginYazimSozlesmesiSurumu', REPORT_WRITING_CONTRACT],
    ['BilginKanitPaketiSemaSurumu', pkg.sema],
    ['BilginYazarModeli', writerModel ?? 'bildirilmedi'],
    ['BilginVeriAni', pkg.veri_ani],
    ['BilginOnayDurumu', options.onay],
    ['BilginLogoDurumu', `kapak=${logoStatus.kapak}`],
    ['BilginDuzenlenenBolumler', options.duzenlenenBolumler.length ? options.duzenlenenBolumler.join(',') : 'yok'],
    ['BilginKapakVaryanti', options.kapak],
    ['BilginGorselTercihi', options.gorseller],
    ['BilginOnayAni', options.onayAni ?? 'yok'],
    ['BilginTaslakSurumu', options.taslakSurumu ? String(options.taslakSurumu) : 'yok'],
    ['BilginGorevSecimi', taskSelectionProperty(pkg)],
    // 4I-E1: ek kaynak özellikleri yalnızca kaynak kullanıldığında yazılır (içeriksiz sayımlar).
    ...(options.ekKaynaklar ? [
      ['BilginEkKaynakSemaSurumu', REPORT_SOURCE_SCHEMA],
      ['BilginEkKaynakBelgeleri', `docx=${options.ekKaynaklar.docx};pdf=${options.ekKaynaklar.pdf};xlsx=${options.ekKaynaklar.xlsx}`],
      ['BilginEkKaynakEkBilgi', options.ekKaynaklar.ekBilgi ? 'var' : 'yok']
    ] : []),
    // 4I-E3B/C: bileşenli kompozisyon sürümü ve bileşen sayısı yalnızca v3 belgede yazılır (içeriksiz).
    ...(kompozisyon ? [['BilginKompozisyonSurumu', REPORT_COMPOSITION_SCHEMA_V3], ['BilginBilesenSayisi', String(renderedComponents)]] : []),
    // 4I-E2: rapor yapısı özelliği yalnızca yapı seçildiğinde yazılır (içeriksiz; başlık metni ve kaynak adı yok).
    ...(options.yapi ? [[
      'BilginRaporYapisi',
      `surum=${REPORT_STRUCTURE_VERSION};kip=${options.yapi.kip};yaklasim=${options.yapi.yaklasim ?? 'kurumsal'};ozel_bolum=${options.yapi.ozelBolum};kaynak_yerlesimi=${options.yapi.kisitli ? 'atamali' : 'otomatik'};haric_kaynak=${options.yapi.haric}`
    ]] : [])
  ];
  const replaced = new Map([
    ['[Content_Types].xml', Buffer.from(contentTypesXml(types))],
    ['docProps/core.xml', Buffer.from(corePropertiesXml(title, style.sablon.cekirdek?.olusturan ?? 'Bilgin Rapor Sistemi', created))],
    ['docProps/custom.xml', Buffer.from(customPropertiesXml(properties))],
    ['word/document.xml', Buffer.from(finalDocument)],
    [DOCUMENT_REL_PART, Buffer.from(relationshipsXml(retainedDocumentRels))],
    ['word/styles.xml', Buffer.from(stylesXml)],
    ['word/header1.xml', Buffer.from(cleanReferences(header))]
  ]);
  if (targets.size) {
    const storyTypes = new Set(['header', 'footer', 'footnotes', 'endnotes', 'comments'].map((kind) => NS_R + '/' + kind));
    const stories = new Set(retainedDocumentRels.filter(({ type }) => storyTypes.has(type))
      .map(({ target }) => relationshipTarget(DOCUMENT_REL_PART, target)));
    for (const name of entries.keys()) {
      if (!replaced.has(name) && stories.has('/' + name.toLowerCase())) replaced.set(name, Buffer.from(cleanReferences(textPart(name))));
    }
  }
  const numberingXml = numbering.xml();
  if (numberingXml) replaced.set(NUMBERING_PART, Buffer.from(numberingXml));
  const output = [];
  for (const [name, content] of entries) {
    const key = name.toLowerCase();
    if (dropped.has(name)) continue;
    // Okuyucu ilişki parçasını ana belgenin tam adıyla arar.
    const path = key === DOCUMENT_REL_PART ? DOCUMENT_REL_PART : name;
    output.push([path, replaced.get(path) ?? content]);
  }
  output.push(...extraParts);
  let buffer;
  try {
    buffer = writeOoxmlPackage(output);
  } catch (error) {
    if (error instanceof OoxmlPackageError && ['boyut', 'acilmis_boyut', 'girdi_sayisi'].includes(error.reason)) {
      fail(REPORT_DOCX_ERROR_CODES.TOO_LARGE, 'boyut');
    }
    throw error;
  }
  return {
    buffer,
    ozet: Object.freeze({
      kapak: options.kapak,
      gorseller: options.gorseller,
      bolumler: Object.freeze(renderedSections),
      gostergeKartlari: cardCount,
      tablolar: tableNumber,
      sekiller: figureNumber,
      ekler: hasAppendix,
      logo: Object.freeze(logoStatus),
      boyut: buffer.length
    })
  };
}
