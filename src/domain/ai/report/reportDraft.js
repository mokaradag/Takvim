import { assembleSectionComponents, completeSectionCharts, reportCompositionKnownRefs, reportServerShownValues } from './reportComponentComposition.js';
import { bindReportDraft } from './reportProvenance.js';
import { isServerChartMeasure, REPORT_NARRATIVE_LIMITS } from './reportRequest.js';
import { foldReportClaimText, reportClaimQuoteBoundaries } from './reportRichText.js';
import { reportSourceRefs, validateReportSourcePackage } from './reportSources.js';
import { MAX_PARAGRAPHS_PER_SECTION, REPORT_WRITING_CONTRACT } from './reportSectionPlan.js';
import { REPORT_STRUCTURE_LIMITS } from './reportStructure.js';

/**
 * Bilgin Aşama 4I-B — yazar çıktısının yapısal ve göndergesel doğrulaması (`4i-yazim-1`, saf).
 *
 * Model yanıtı güvenilmez girdidir. Ayrıştırıcı:
 *   - yalnızca tek JSON nesnesini (en çok bir kod çiti sarmalıyla) kabul eder; metinden JSON "kazımaz";
 *   - ham JSON metninde yinelenen nesne anahtarlarını reddeder;
 *   - kapalı şema uygular (bilinmeyen alan, prototip anahtarı, yinelenen ya da plan dışı bölüm reddedilir);
 *   - bütün kanıt göndergelerini pakette gerçekten bulunan E#/F# kimliklerine bağlar;
 *   - boyut ve sayı sınırları uygular;
 *   - model düzyazısını AYNEN korur: paragraf metni sunucuca yeniden kurulmaz, kısaltılmaz ya da düzeltilmez.
 *
 * İddia eki yazarın BEYANIDIR; olgusal doğruluğun ya da tamlığın kanıtı değildir. Beyan edilmemiş nesnel
 * ifadeler de değerlendirmede (4I-B kıyası, yönetici incelemesi) düzyazının kendisinden denetlenir.
 */

export const REPORT_DRAFT_LIMITS = Object.freeze({
  maxRawChars: 200000,
  // 4I-E2: en çok 12 anlatı bölümü (6 kurumsal + 6 özel); bölümler yine yalnızca plandaki kimliklerle kabul edilir.
  maxSections: REPORT_STRUCTURE_LIMITS.maxNarrativeSections,
  maxParagraphsPerSection: MAX_PARAGRAPHS_PER_SECTION,
  maxParagraphChars: 4000,
  maxHighlightChars: 600,
  maxRefsPerParagraph: REPORT_NARRATIVE_LIMITS.maxRefsPerParagraph,
  maxClaims: 400,
  maxQuoteChars: 400
});

export const REPORT_DRAFT_ERROR_CODES = Object.freeze({
  EMPTY: 'REPORT_DRAFT_EMPTY',
  TOO_LARGE: 'REPORT_DRAFT_TOO_LARGE',
  NOT_JSON: 'REPORT_DRAFT_NOT_JSON',
  SCHEMA: 'REPORT_DRAFT_SCHEMA_INVALID',
  CONTRACT: 'REPORT_DRAFT_CONTRACT_UNSUPPORTED',
  SECTION: 'REPORT_DRAFT_SECTION_INVALID',
  REFERENCE: 'REPORT_DRAFT_REFERENCE_INVALID',
  CLAIM: 'REPORT_DRAFT_CLAIM_INVALID',
  TEXT: 'REPORT_DRAFT_TEXT_INVALID'
});

export const REPORT_DRAFT_CLAIM_CLASSES = Object.freeze(['nesnel_olgu', 'desteklenen_yorum', 'editoryal_dil', 'desteksiz_maddi_iddia']);
const ROOT_KEYS = new Set(['sozlesme', 'bolumler', 'iddialar']);
const SECTION_KEYS = new Set(['kimlik', 'paragraflar', 'one_cikan_tespit']);
// 4I-E3B/C: bileşen alanı yalnızca plan bileşen uzantısı taşıdığında kabul edilir.
const COMPONENT_SECTION_KEYS = new Set([...SECTION_KEYS, 'bilesenler']);
const PARAGRAPH_KEYS = new Set(['metin', 'kanitlar']);
const CLAIM_KEYS = new Set(['bolum', 'paragraf', 'alinti', 'sinif', 'kanitlar']);
const KNOWN_SCHEMA_KEYS = new Set([...ROOT_KEYS, ...SECTION_KEYS, ...PARAGRAPH_KEYS, ...CLAIM_KEYS]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Paket sözleşmesi (`reportRequest.js`) ile aynı kanıt kimliği dilbilgisi; üyelik denetimi `known.has(ref)` ile kapalıdır.
const REF_PATTERN = /^[EF][1-9]\d{0,14}$/u;
// 4I-E1: ek kaynak parça göndergeleri (B…) yalnızca taslak bir ek kaynak paketiyle doğrulanırken kabul edilir.
const SOURCE_REF_PATTERN = /^B[1-9]\d{0,3}$/u;
// Paragrafta satır sonu dışındaki C0/C1 denetim karakterleri (U+0009 ve U+0085 dâhil),
// Unicode çift yönlü metin denetimleri (`Bidi_Control`, U+200F dâhil), görünmez biçim karakterleri ve etiket bloğu reddedilir.
// eslint-disable-next-line no-control-regex -- güvenilmez model metnindeki denetim karakterleri bilinçli olarak eşleştirilir
const FORBIDDEN_TEXT_CHARS = /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200D\u2060\uFEFF\uFFFE\uFFFF\u{E0000}-\u{E007F}\p{Bidi_Control}]/u;
// Görünür/çizilebilir en az bir temel karakter gerektirir (boşluk, sıfır genişlikli, birleşen işaret, boş Braille U+2800 ve
// Hangul doldurucu U+3164 gibi varsayılan olarak yok sayılan kod noktaları kabul edilmez; bunlar görünür metnin içinde korunur).
const RENDERABLE_CHAR = /[^\s\p{C}\p{M}\u2800\p{Default_Ignorable_Code_Point}]/u;
const FENCE = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu;
const HIGHLIGHT_CLAIM_LOCATION = 'one_cikan_tespit';

/** Taslak doğrulama hatası: kararlı kod, yol ve sabit neden taşır; model metnini ya da anahtar adını yansıtmaz. */
export class ReportDraftError extends Error {
  constructor(code, path = null, reason = null) {
    super('Yazar çıktısı yönetici raporu taslak sözleşmesine uymuyor.');
    this.name = 'ReportDraftError';
    this.code = code;
    this.path = path;
    this.reason = reason;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function closedObject(value, allowed, path) {
  if (!isPlainObject(value)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, path);
  for (const key of Object.keys(value)) {
    // Modelin ürettiği beklenmeyen alan adı hata yoluna kopyalanmaz; yalnızca kapsayan yol ve sabit neden döndürülür.
    if (FORBIDDEN_KEYS.has(key) || !allowed.has(key)) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, path, 'unexpected_field');
    }
  }
}

/**
 * Geçerli RFC 8259 JSON metninde herhangi bir nesne düzeyinde yinelenen üye adını (kaçışlı yazımlar dâhil)
 * kapalı şema denetiminden önce reddeder.
 */
export function assertNoDuplicateJsonKeys(source) {
  let pos = 0;
  const len = source.length;
  const skipWs = () => {
    while (pos < len && (source[pos] === ' ' || source[pos] === '\t' || source[pos] === '\n' || source[pos] === '\r')) pos += 1;
  };
  const readString = () => {
    const start = pos;
    pos += 1; // açılış tırnağı
    while (pos < len) {
      const ch = source[pos];
      if (ch === '\\') {
        pos += 2;
      } else if (ch === '"') {
        pos += 1;
        return JSON.parse(source.slice(start, pos));
      } else {
        pos += 1;
      }
    }
    throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.NOT_JSON);
  };
  const MAX_JSON_DEPTH = 64;
  const scanValue = (path, depth = 0) => {
    if (depth > MAX_JSON_DEPTH) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, path, 'max_depth');
    }
    skipWs();
    if (pos >= len) return;
    const ch = source[pos];
    if (ch === '{') {
      pos += 1;
      skipWs();
      const seenKeys = new Set();
      if (source[pos] === '}') {
        pos += 1;
        return;
      }
      while (pos < len) {
        skipWs();
        const key = readString();
        if (seenKeys.has(key)) {
          throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, path, 'duplicate_field');
        }
        seenKeys.add(key);
        skipWs();
        if (source[pos] === ':') pos += 1;
        // Hata yoluna yalnızca şemada bilinen alan adları eklenir; modelin ürettiği yabancı anahtar adı sızmaz.
        const childPath = KNOWN_SCHEMA_KEYS.has(key) ? `${path}.${key}` : path;
        scanValue(childPath, depth + 1);
        skipWs();
        if (source[pos] === ',') {
          pos += 1;
          continue;
        }
        if (source[pos] === '}') {
          pos += 1;
          return;
        }
        return;
      }
      return;
    }
    if (ch === '[') {
      pos += 1;
      skipWs();
      if (source[pos] === ']') {
        pos += 1;
        return;
      }
      let index = 0;
      while (pos < len) {
        scanValue(`${path}[${index}]`, depth + 1);
        index += 1;
        skipWs();
        if (source[pos] === ',') {
          pos += 1;
          continue;
        }
        if (source[pos] === ']') {
          pos += 1;
          return;
        }
        return;
      }
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    // Sayı, mantıksal değer ya da null belirteci.
    while (pos < len && !' \t\n\r,}]'.includes(source[pos])) pos += 1;
  };
  scanValue('$', 0);
}

function requireText(value, maxChars, path) {
  if (typeof value !== 'string') throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TEXT, path);
  if (!value.isWellFormed()) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TEXT, path);
  if (!value.trim() || !RENDERABLE_CHAR.test(value)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TEXT, path);
  if (Array.from(value).length > maxChars) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TOO_LARGE, path);
  if (FORBIDDEN_TEXT_CHARS.test(value)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TEXT, path);
  return value;
}

function requireRefs(value, known, path, { allowEmpty = true, sources = false, checkRef } = {}) {
  if (!Array.isArray(value) || value.length > REPORT_DRAFT_LIMITS.maxRefsPerParagraph) {
    throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, path);
  }
  if (!allowEmpty && value.length === 0) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, path);
  const out = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, path);
    const ref = value[index];
    if (typeof ref !== 'string' || !(REF_PATTERN.test(ref) || (sources && SOURCE_REF_PATTERN.test(ref))) || !known.has(ref)) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, `${path}[${index}]`);
    }
    checkRef?.(ref, index);
    // Yinelenen gönderge anlamı değiştirmez; yalnızca tekilleştirilir (düzyazı değişmez).
    if (!out.includes(ref)) out.push(ref);
  }
  return Object.freeze(out);
}

/** Model yanıtından JSON gövdesini çıkarır: düz JSON ya da tek bir kod çiti sarmalı; başka metin kabul edilmez. */
function jsonBody(raw) {
  const trimmed = raw.replace(/^\uFEFF/u, '').trim();
  const fenced = FENCE.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function normalizeForQuote(text) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('tr-TR');
}

function hasInlineCodeSpan(text) {
  const delimiters = new Set();
  for (const [run] of text.matchAll(/`+/gu)) {
    if (delimiters.has(run.length)) return true;
    delimiters.add(run.length);
  }
  return false;
}

function hasInlineMarkdownLink(text) {
  // Her parantez bir kez işlenir; kapanmamış bağlantılar sonraki taramayı baştan başlatmaz.
  // Etiket bir düzey dengeli köşeli ayraç içerebilir (`[Faz [A]](rapor)`).
  const links = new Set(Array.from(text.matchAll(/\[(?:[^\[\]\r\n\u2028\u2029]|\[[^\[\]\r\n\u2028\u2029]*\])+\]\(/gu),
    (match) => match.index + match[0].length - 1));
  if (links.size === 0) return false;
  const open = [];
  for (const token of text.matchAll(/\\[()\\]|[()\r\n\u2028\u2029]/gu)) {
    if (token[0] === '(') open.push(links.has(token.index));
    else if (token[0] === ')') {
      if (open.pop()) return true;
    } else if (token[0].length === 1) open.length = 0;
  }
  return false;
}

/** Düzyazıdaki dikkat gerektiren biçim kusurları; yapısal hata değildir, editoryal değerlendirmeye uyarı olarak gider. */
function styleWarnings(text, path, { sources = false } = {}) {
  const warnings = [];
  if (/(^|[\r\n\u2028\u2029])[^\S\r\n\u2028\u2029]*(?:[-*•]|\d+[.)])\s+/u.test(text)) warnings.push({ kod: 'madde_isareti', yol: path });
  if (/(^|[\r\n\u2028\u2029])[^\S\r\n\u2028\u2029]*#{1,6}\s/u.test(text)
    // Tek sayıda ters eğik çizgiyle kaçışlanmış açılış ayıracı (`\*A*`) düz metindir.
    || /(?<!(?<!\\)(?:\\\\)*\\)(?<!\*)(\*{1,3})(?=[^\s*])[^*\r\n\u2028\u2029]*[^\s*]\1(?!\*)/u.test(text)
    || /(?<!(?<!\\)(?:\\\\)*\\)(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])[^_\r\n\u2028\u2029]*[^\s_]\1(?![\p{L}\p{N}_])/u.test(text)
    || hasInlineCodeSpan(text)
    || hasInlineMarkdownLink(text)) warnings.push({ kod: 'markdown', yol: path });
  if (/\b[EF][1-9]\d*\b/u.test(text) || (sources && /\bB[1-9]\d*\b/u.test(text))) warnings.push({ kod: 'duzyazida_kanit_kimligi', yol: path });
  if (/\b\d{4}-\d{2}-\d{2}\b/u.test(text)) warnings.push({ kod: 'iso_tarih', yol: path });
  if (/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/iu.test(text)) warnings.push({ kod: 'ic_tanimlayici', yol: path });
  if (/[\r\n\u2028\u2029]/u.test(text)) warnings.push({ kod: 'paragraf_ici_satir_sonu', yol: path });
  return warnings;
}

const CLAIM_ISSUE_FIELDS = new Set(['bolum', 'paragraf', 'alinti', 'sinif', 'kanitlar']);

/** Hata yolunun iddia alanı (`$.iddialar[3].kanitlar[0]` → `kanitlar`); kayıt düzeyindeki hatada `null`. */
function claimIssueField(path) {
  const match = /^\$\.iddialar\[\d+\]\.([a-z_]+)/u.exec(String(path ?? ''));
  return match && CLAIM_ISSUE_FIELDS.has(match[1]) ? match[1] : null;
}

function claimTarget(section, paragraph) {
  return paragraph === HIGHLIGHT_CLAIM_LOCATION
    ? section.one_cikan_tespit
    : Number.isSafeInteger(paragraph) && paragraph >= 1 ? section.paragraflar[paragraph - 1] : null;
}

/**
 * Hatalı iddia kaydının taslaktaki yeri. Belirtilen konumla alıntı çelişiyorsa kayıt bölüm düzeyinde kalır.
 * Bölüm geçersizse alıntı yalnız bir blokta bulunabildiğinde o bloğa bağlanır. Karşılaştırma yalnızca Unicode
 * gövdesini (NFC ve Türkçe küçük harf) eşitleyen birebir içerme denetimidir; anlamsal ya da sayısal yorum yapılmaz.
 */
function claimIssueLocation(claim, sections, foldedBlocks) {
  if (!isPlainObject(claim)) return { bolum: null, paragraf: null };
  const section = typeof claim.bolum === 'string' ? sections.get(claim.bolum) : null;
  const quote = displayableQuote(claim);
  const needle = quote ? foldReportClaimText(quote).trim() : '';
  const matchesIn = (block) => {
    if (!block || !needle) return false;
    if (!foldedBlocks.has(block)) foldedBlocks.set(block, foldReportClaimText(block.metin));
    const text = foldedBlocks.get(block);
    for (let from = text.indexOf(needle); from >= 0; from = text.indexOf(needle, from + 1)) {
      if (reportClaimQuoteBoundaries(text, from, from + needle.length)) return true;
    }
    return false;
  };
  if (section) {
    const target = claimTarget(section, claim.paragraf);
    return { bolum: section.kimlik, paragraf: matchesIn(target) ? claim.paragraf : null };
  }
  let location = null;
  for (const candidate of sections.values()) {
    const blocks = [...candidate.paragraflar.map((paragraph, index) => [paragraph, index + 1]),
      [candidate.one_cikan_tespit, HIGHLIGHT_CLAIM_LOCATION]];
    for (const [block, paragraf] of blocks) {
      if (!matchesIn(block)) continue;
      if (location) return { bolum: null, paragraf: null };
      location = { bolum: candidate.kimlik, paragraf };
    }
  }
  return location ?? { bolum: null, paragraf: null };
}

/** Yöneticiye gösterilebilecek alıntı: yalnızca sınır içindeki, iyi biçimli ve denetim karakteri içermeyen metin. */
function displayableQuote(claim) {
  const value = isPlainObject(claim) ? claim.alinti : null;
  if (typeof value !== 'string' || !value.isWellFormed() || !value.trim() || !RENDERABLE_CHAR.test(value)) return null;
  if (Array.from(value).length > REPORT_DRAFT_LIMITS.maxQuoteChars || FORBIDDEN_TEXT_CHARS.test(value)) return null;
  return value;
}

/**
 * İşaretlenen iddia kaydının yöneticiye gösterilen Türkçe açıklaması (sabit metin; model metnini yansıtmaz).
 *
 * @param {{ kod: string, neden: string|null, alan: string|null }} issue - `parseReportDraft` işaretleme kaydı.
 * @returns {string} Açıklama.
 */
export function reportClaimIssueText(issue) {
  switch (issue?.neden) {
    case 'objective_claim_only_supplementary_sources':
      return 'Bu ifade yalnızca yüklenen ek kaynağa dayanıyor, ancak model onu Rota kaydıyla doğrulanmış olgu olarak işaretledi. Ek kaynaktaki bilginin doğruluğunu kontrol edin.';
    case 'claim_ref_not_in_paragraph':
      return 'Modelin bu ifade için gösterdiği kanıt, paragrafın kendi kanıt listesinde yok. İfadenin hangi kayda dayandığını kontrol edin.';
    case 'claim_ref_required_for_supplementary_sources':
      return 'Bu ifade ek kaynak kullanan paragrafta kanıt gösterilmeden yer alıyor. İfadenin dayanağını kontrol edin.';
    case 'claim_ref_malformed':
      return 'Model bu ifade için geçersiz biçimde bir kanıt kimliği verdi. İfadenin dayanağını kontrol edin.';
    case 'claim_refs_invalid':
      return 'Model bu ifadenin kanıt listesini geçersiz biçimde verdi veya liste sınırını aştı. İfadenin dayanağını kontrol edin.';
    default:
      break;
  }
  switch (issue?.alan) {
    case 'bolum':
      return 'Model bu ifadeyi raporda olmayan bir bölüme bağladı; ifadenin dayanağı doğrulanamadı.';
    case 'paragraf':
      return 'Model bu ifadeyi bölümde olmayan bir paragrafa bağladı; ifadenin dayanağı doğrulanamadı.';
    case 'sinif':
      return 'Model bu ifadenin türünü geçersiz biçimde belirtti; ifadenin dayanağı doğrulanamadı.';
    case 'kanitlar':
      return 'Model bu ifade için kanıt paketinde olmayan bir kanıt gösterdi. İfadenin dayanağını kontrol edin.';
    case 'alinti':
      return 'Modelin bu ifade için verdiği alıntı okunamadı; ifadenin dayanağı doğrulanamadı.';
    default:
      return 'Modelin bu ifade için verdiği kanıt kaydı doğrulanamadı. İfadenin dayanağını kontrol edin.';
  }
}

/**
 * Yazar yanıtını doğrular ve dondurulmuş taslağa çevirir. Varsayılan olarak her ihlal taslağı reddeder (4I-B
 * nitelendirmesi ve kıyas bu kipi kullanır).
 *
 * `flaggedClaims` bir dizi olarak verilirse (Stüdyo) yalnızca iddia ekindeki tek tek kayıtların hataları taslağı
 * düşürmez: hatalı kayıt doğrulanmış iddia listesine girmez, konumu ve sabit nedeniyle diziye eklenir. Yapı, bölüm,
 * paragraf metni, paragraf kanıt göndergesi ve bölüm kaynak izni ihlalleri her iki kipte de taslağı reddeder.
 * Dizi yalnızca taslak bütünüyle kabul edildiğinde doldurulur.
 *
 * @param {string} rawText - Modelin değiştirilmemiş yanıt metni.
 * @param {{ plan: object, evidencePackage: object, sourcePackage?: object|null, flaggedClaims?: object[]|null }} context -
 *   Bölüm planı, aynı kanıt paketi, isteğe bağlı ek kaynak paketi ve işaretleme dizisi.
 * @returns {{ sozlesme: string, bolumler: object[], iddialar: object[], uyarilar: object[] }} Doğrulanmış taslak.
 */
export function parseReportDraft(rawText, { plan, evidencePackage, sourcePackage = null, flaggedClaims = null, componentIssues = null, serverCards = undefined, comparisonTable = false }) {
  const collectClaimIssues = Array.isArray(flaggedClaims);
  const pendingComponents = [];
  if (typeof rawText !== 'string' || !rawText.trim()) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.EMPTY);
  if (rawText.length > REPORT_DRAFT_LIMITS.maxRawChars) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.TOO_LARGE);
  if (plan?.sozlesme !== REPORT_WRITING_CONTRACT || !Array.isArray(plan.bolumler)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, 'plan');
  const body = jsonBody(rawText);
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.NOT_JSON);
  }
  assertNoDuplicateJsonKeys(body);
  closedObject(parsed, ROOT_KEYS, '$');
  if (parsed.sozlesme !== REPORT_WRITING_CONTRACT) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CONTRACT, '$.sozlesme');

  const known = new Set([
    // Yazara gönderilmeyen sunucu grafiği ölçülerine gönderme yapılamaz.
    ...(Array.isArray(evidencePackage?.kanitlar) ? evidencePackage.kanitlar : []).filter((item) => !isServerChartMeasure(item, evidencePackage)).map((item) => item?.id),
    ...(Array.isArray(evidencePackage?.turetilmis) ? evidencePackage.turetilmis : []).map((item) => item?.id)
  ].filter((id) => typeof id === 'string'));
  if (!known.size) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, 'kanit_paketi');
  // Ek kaynak paketi verildiyse B göndergeleri kapalı üyelik kümesine eklenir; verilmediyse hiçbir B kabul edilmez.
  const sources = Boolean(sourcePackage);
  let validatedSources = null;
  if (sources) {
    try {
      validatedSources = validateReportSourcePackage(sourcePackage);
    } catch {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SCHEMA, 'ek_kaynak_paketi');
    }
    for (const id of reportSourceRefs(validatedSources)) known.add(id);
  }
  const refOptions = { sources };
  // 4I-E2: plan bölüme izinli kaynak listesi (`ek_kaynaklar`) taşıyorsa B göndergesinin kaynağı o listede olmalıdır.
  const chunkSource = new Map((validatedSources?.parcalar ?? []).map((chunk) => [chunk.kimlik, chunk.kaynak]));
  const permittedSourceCheck = (planSection, path) => {
    if (!Array.isArray(planSection?.ek_kaynaklar)) return undefined;
    return (ref, index) => {
      if (chunkSource.has(ref) && !planSection.ek_kaynaklar.includes(chunkSource.get(ref))) {
        throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, `${path}[${index}]`, 'source_not_permitted_in_section');
      }
    };
  };

  const planned = new Map(plan.bolumler.map((section, index) => [section.kimlik, { section, index }]));
  const componentPlan = isPlainObject(plan.bilesenler) ? new Map(plan.bilesenler.bolumler.map((entry) => [entry.bolum, entry.izinli])) : null;
  // Son kabul kapısı: sunucu kartlarının değerleri ve önceki bölümlerde kabul edilen kart ve grafik değerleri raporda
  // bir kez gösterilir; aynı değerleri yineleyen kart ya da grafik önerisi yalnızca kendi yerinde düşer.
  const shownValues = componentPlan
    ? (plan.bilesenler.gorseller === 'duzyazi_agirlikli' ? new Set() : reportServerShownValues(evidencePackage, serverCards, comparisonTable))
    : null;
  if (!Array.isArray(parsed.bolumler) || parsed.bolumler.length === 0 || parsed.bolumler.length > REPORT_DRAFT_LIMITS.maxSections) {
    throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, '$.bolumler');
  }
  const warnings = [];
  const seen = new Set();
  const sections = [];
  parsed.bolumler.forEach((section, sectionIndex) => {
    const path = `$.bolumler[${sectionIndex}]`;
    closedObject(section, componentPlan ? COMPONENT_SECTION_KEYS : SECTION_KEYS, path);
    if (typeof section.kimlik !== 'string' || !planned.has(section.kimlik)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, `${path}.kimlik`);
    if (seen.has(section.kimlik)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, `${path}.kimlik`);
    seen.add(section.kimlik);
    const { section: planSection, index: planIndex } = planned.get(section.kimlik);
    if (!Array.isArray(section.paragraflar) || section.paragraflar.length === 0
      || section.paragraflar.length > REPORT_DRAFT_LIMITS.maxParagraphsPerSection) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, `${path}.paragraflar`);
    }
    if (Array.isArray(planSection.paragraf_araligi) && planSection.paragraf_araligi.length === 2
      && (section.paragraflar.length < planSection.paragraf_araligi[0] || section.paragraflar.length > planSection.paragraf_araligi[1])) {
      warnings.push({ kod: 'paragraf_sayisi_plan_disi', yol: section.kimlik });
    }
    const paragraphs = section.paragraflar.map((paragraph, paragraphIndex) => {
      const ppath = `${path}.paragraflar[${paragraphIndex}]`;
      closedObject(paragraph, PARAGRAPH_KEYS, ppath);
      const metin = requireText(paragraph.metin, REPORT_DRAFT_LIMITS.maxParagraphChars, `${ppath}.metin`);
      warnings.push(...styleWarnings(metin, `${section.kimlik}#${paragraphIndex + 1}`, refOptions));
      return Object.freeze({ metin, kanitlar: requireRefs(paragraph.kanitlar, known, `${ppath}.kanitlar`, {
        ...refOptions, checkRef: permittedSourceCheck(planSection, `${ppath}.kanitlar`)
      }) });
    });
    let highlight = null;
    if (Object.hasOwn(section, 'one_cikan_tespit') && section.one_cikan_tespit !== undefined) {
      if (!planSection.one_cikan_tespit) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, `${path}.one_cikan_tespit`);
      if (section.one_cikan_tespit === null) {
        // JSON isteğe bağlı yokluğu sıkça `null` olarak ifade eder; izinli bölümde yok sayılır ve uyarı kaydedilir.
        warnings.push({ kod: 'one_cikan_tespit_bos', yol: section.kimlik });
      } else {
        closedObject(section.one_cikan_tespit, PARAGRAPH_KEYS, `${path}.one_cikan_tespit`);
        const highlightText = requireText(section.one_cikan_tespit.metin, REPORT_DRAFT_LIMITS.maxHighlightChars, `${path}.one_cikan_tespit.metin`);
        warnings.push(...styleWarnings(highlightText, `${section.kimlik}#${HIGHLIGHT_CLAIM_LOCATION}`, refOptions));
        highlight = Object.freeze({
          metin: highlightText,
          kanitlar: requireRefs(section.one_cikan_tespit.kanitlar, known, `${path}.one_cikan_tespit.kanitlar`, {
            allowEmpty: false, ...refOptions, checkRef: permittedSourceCheck(planSection, `${path}.one_cikan_tespit.kanitlar`)
          })
        });
      }
    }
    sections.push({ planIndex, proposals: section.bilesenler, value: Object.freeze({
      kimlik: section.kimlik, baslik: planSection.baslik, paragraflar: Object.freeze(paragraphs), one_cikan_tespit: highlight
    }) });
  });
  for (const section of plan.bolumler) {
    if (section.zorunlu && !seen.has(section.kimlik)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.SECTION, `eksik:${section.kimlik}`);
    if (!section.zorunlu && !seen.has(section.kimlik)) warnings.push({ kod: 'istege_bagli_bolum_yazilmadi', yol: section.kimlik });
  }
  if (sections.some((entry, index) => index > 0 && entry.planIndex < sections[index - 1].planIndex)) {
    warnings.push({ kod: 'bolum_sirasi_duzeltildi', yol: '$.bolumler' });
  }
  // İlk gösterimi plan sırası belirler. Geçersiz bileşen yalnızca kendi yerinde sorun kaydı olur.
  const componentContext = (sectionId) => {
    const { section: planSection } = planned.get(sectionId);
    return {
      bolum: { kimlik: sectionId, rol: planSection.rol, kaynak_izni: Array.isArray(planSection.ek_kaynaklar) ? planSection.ek_kaynaklar : null },
      izinli: componentPlan.get(sectionId) ?? [], evidencePackage, knownRefs: known, chunkSources: chunkSource, gosterilen: shownValues
    };
  };
  const written = sections.sort((a, b) => a.planIndex - b.planIndex).map(({ proposals, value }) => {
    if (!componentPlan) return value;
    const assembled = assembleSectionComponents(proposals, componentContext(value.kimlik));
    pendingComponents.push(...assembled.sorunlar);
    return Object.freeze({ ...value, bilesenler: Object.freeze(assembled.bilesenler) });
  });
  const ordered = componentPlan
    ? completeSectionCharts(written, { gorseller: plan.bilesenler.gorseller, sorunlar: pendingComponents,
      context: (sectionId) => ({ ...componentContext(sectionId), knownRefs: reportCompositionKnownRefs(evidencePackage) }) }) : written;

  // Kapanış istemiyle uyumlu olarak iddia eki zorunludur ve boş bırakılamaz.
  if (!Array.isArray(parsed.iddialar) || parsed.iddialar.length === 0 || parsed.iddialar.length > REPORT_DRAFT_LIMITS.maxClaims) {
    throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, '$.iddialar');
  }
  const bySection = new Map(ordered.map((section) => [section.kimlik, section]));
  const issues = [];
  const claims = [];
  const foldedBlocks = new WeakMap();
  parsed.iddialar.forEach((claim, claimIndex) => {
    // Bilinen kaynağın bölüm izni, kaydın diğer alanları bozuk olsa bile kurtarma kapsamına girmez.
    if (isPlainObject(claim) && Array.isArray(claim.kanitlar)) {
      const check = permittedSourceCheck(planned.get(claim.bolum)?.section, `$.iddialar[${claimIndex}].kanitlar`);
      if (check) claim.kanitlar.forEach(check);
    }
    if (!collectClaimIssues) {
      claims.push(validateClaim(claim, claimIndex));
      return;
    }
    // İşaretleme kipi: iddia kaydındaki hata taslağı düşürmez; iddia doğrulanmış listeye girmez ve konumuyla işaretlenir.
    try {
      claims.push(validateClaim(claim, claimIndex));
    } catch (error) {
      if (!(error instanceof ReportDraftError)) throw error;
      const location = claimIssueLocation(claim, bySection, foldedBlocks);
      if (isPlainObject(claim) && Array.isArray(claim.kanitlar) && claim.bolum !== location.bolum) {
        const check = permittedSourceCheck(planned.get(location.bolum)?.section, `$.iddialar[${claimIndex}].kanitlar`);
        if (check) claim.kanitlar.forEach(check);
      }
      const section = bySection.get(location.bolum);
      const target = section && claimTarget(section, location.paragraf);
      // Bölümü belirlenemeyen kayıtta ek kaynak için güvenli bir izin bağlamı yoktur.
      const refs = isPlainObject(claim) && Array.isArray(claim.kanitlar) && claim.kanitlar.length <= REPORT_DRAFT_LIMITS.maxRefsPerParagraph
        ? claim.kanitlar : [];
      const candidates = refs.filter((ref) => typeof ref === 'string' && known.has(ref)
        && (REF_PATTERN.test(ref) || (section && chunkSource.has(ref)))
        && !target?.kanitlar.includes(ref));
      issues.push(Object.freeze({
        sira: claimIndex + 1,
        kod: error.code,
        neden: error.reason ?? null,
        alan: claimIssueField(error.path),
        ...location,
        alinti: displayableQuote(claim),
        ...(candidates.length ? { kanitAdaylari: Object.freeze([...new Set(candidates)]) } : {})
      }));
    }
  });
  function validateClaim(claim, claimIndex) {
    const path = `$.iddialar[${claimIndex}]`;
    closedObject(claim, CLAIM_KEYS, path);
    const section = typeof claim.bolum === 'string' ? bySection.get(claim.bolum) : null;
    if (!section) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.bolum`);
    const targetBlock = claimTarget(section, claim.paragraf);
    if (!targetBlock) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.paragraf`);
    if (!REPORT_DRAFT_CLAIM_CLASSES.includes(claim.sinif)) throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.sinif`);
    const alinti = requireText(claim.alinti, REPORT_DRAFT_LIMITS.maxQuoteChars, `${path}.alinti`);
    if (collectClaimIssues && (!Array.isArray(claim.kanitlar) || claim.kanitlar.length > REPORT_DRAFT_LIMITS.maxRefsPerParagraph)) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, `${path}.kanitlar`, 'claim_refs_invalid');
    }
    if (collectClaimIssues && claim.kanitlar.some((ref) => typeof ref !== 'string' || !(REF_PATTERN.test(ref)
      || SOURCE_REF_PATTERN.test(ref)))) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.REFERENCE, `${path}.kanitlar`, 'claim_ref_malformed');
    }
    const kanitlar = requireRefs(claim.kanitlar, known, `${path}.kanitlar`, refOptions);
    const onlySupplementary = (refs) => refs.length > 0 && refs.every((ref) => SOURCE_REF_PATTERN.test(ref));
    if (claim.sinif === 'nesnel_olgu' && onlySupplementary(kanitlar.length ? kanitlar : targetBlock.kanitlar)) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.sinif`, 'objective_claim_only_supplementary_sources');
    }
    if (!kanitlar.length && ['nesnel_olgu', 'desteklenen_yorum'].includes(claim.sinif)
      && targetBlock.kanitlar.some((ref) => SOURCE_REF_PATTERN.test(ref))) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.kanitlar`, 'claim_ref_required_for_supplementary_sources');
    }
    const targetRefs = new Set(targetBlock.kanitlar);
    // İddianın dayandığı her kanıt göndergesi, ait olduğu paragrafın veya öne çıkan tespitin `kanitlar` listesinde de bulunmalıdır.
    if (kanitlar.some((ref) => !targetRefs.has(ref))) {
      throw new ReportDraftError(REPORT_DRAFT_ERROR_CODES.CLAIM, `${path}.kanitlar`, 'claim_ref_not_in_paragraph');
    }
    const targetText = targetBlock.metin;
    // İddia uyarıları, aynı paragrafı paylaşan iddiaları ayırt edebilmek için iddianın kendi yolunu taşır. Yol,
    // doğrulanmış listedeki sırayı gösterir: katı kipte model sırasıyla aynıdır; işaretleme kipinde düşen kayıtlar atlanır.
    const warningPath = `$.iddialar[${claims.length}]`;
    const verbatimFound = targetText.includes(alinti);
    const normalizedFound = !verbatimFound && normalizeForQuote(targetText).includes(normalizeForQuote(alinti));
    if (!verbatimFound) {
      warnings.push({ kod: normalizedFound ? 'iddia_alintisi_birebir_degil' : 'iddia_alintisi_paragrafta_yok', yol: warningPath });
    }
    if (claim.sinif === 'desteksiz_maddi_iddia') warnings.push({ kod: 'yazar_desteksiz_iddia_beyan_etti', yol: warningPath });
    if (claim.sinif === 'nesnel_olgu' && kanitlar.length === 0) warnings.push({ kod: 'nesnel_iddia_kanitsiz', yol: warningPath });
    if (claim.sinif === 'desteklenen_yorum' && kanitlar.length === 0) warnings.push({ kod: 'desteklenen_yorum_kanitsiz', yol: warningPath });
    return Object.freeze({
      bolum: claim.bolum,
      paragraf: claim.paragraf,
      alinti,
      sinif: claim.sinif,
      kanitlar,
      alinti_bulundu: verbatimFound,
      alinti_normal_eslesti: normalizedFound
    });
  }
  const draft = bindReportDraft(Object.freeze({
    sozlesme: REPORT_WRITING_CONTRACT,
    bolumler: Object.freeze(ordered),
    // Yazar beyanı: doğrulanmış olgu listesi değildir.
    iddialar: Object.freeze(claims),
    uyarilar: Object.freeze(warnings.map((entry) => Object.freeze(entry)))
  }), plan, evidencePackage, validatedSources);
  if (collectClaimIssues) flaggedClaims.push(...issues);
  if (Array.isArray(componentIssues)) componentIssues.push(...pendingComponents);
  return draft;
}

/** Taslağı okunur düz metne çevirir (geliştirici önizlemesi); model paragraflarının sonundaki boşluklar dâhil metin aynen korunur. */
export function renderReportDraftText(draft) {
  const lines = [];
  for (const section of draft?.bolumler || []) {
    lines.push(section.baslik, '');
    if (section.one_cikan_tespit) lines.push(`Öne Çıkan Tespit: ${section.one_cikan_tespit.metin}`, '');
    for (const paragraph of section.paragraflar) lines.push(paragraph.metin, '');
  }
  if (lines.length && lines.at(-1) === '') lines.pop();
  return lines.join('\n');
}
