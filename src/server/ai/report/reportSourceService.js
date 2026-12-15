import 'server-only';
import { createHash } from 'node:crypto';
import { reportSourcePackageDigest } from '../../../domain/ai/report/reportProvenance.js';
import {
  buildReportSourcePackage,
  formatReportSourceCellRange,
  normalizeReportSourceName,
  normalizeReportSourceNote,
  parseReportSourceCellRange,
  REPORT_SOURCE_LIMITS,
  REPORT_SOURCE_NOTE_ID,
  REPORT_SOURCE_SCOPE_FILE_TYPES,
  ReportSourceContractError,
  reportSourceDeclaredType,
  reportSourceLocationLabel,
  REPORT_SOURCE_PAGE_WARNINGS,
  reportSourceScopeKey,
  reportSourceWarningText,
  validateReportSourceExtraction
} from '../../../domain/ai/report/reportSources.js';
import { ServerPersistenceError } from '../../errors.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { parseAiBooleanFlag, readAiConfig } from '../aiConfig.js';
import { extractReportSource } from './reportSourceExtract.js';
import { xlsxScopeSections } from './reportSourceXlsx.js';
import { ReportSourceError } from './reportSourceErrors.js';
import {
  acquireSourceBodyRead,
  acquireSourceParse,
  acquireSourceProcessing,
  createSourceSession,
  findSourceSession,
  listSourceSessionsFor,
  purgeSourceSessions,
  releaseSourceParse,
  releaseSourceProcessing,
  removeSourceDocument,
  removeSourceSession,
  REPORT_SOURCE_SESSION_LIMITS,
  setSourceRemovalHook
} from './reportSourceStore.js';
import { invalidateStudioSourceDrafts } from './reportStudioStore.js';

/**
 * Bilgin Aşama 4I-E1 — destekleyici kaynak hizmeti.
 *
 * Yaşam döngüsü: kaynak oturumu güvenilir Sicil'e bağlı açılır; belgeler sırayla yüklenir ve sınırlı çıkarıcıyla
 * işlenir; rapor üretimi oturumun o anki belgelerinin ve yöneticinin ek bilgisinin dondurulmuş paketini taslağa
 * bağlar. Oturumun süresi dolunca, oturum ya da kullanılan bir belge silinince bağlı taslaklar hemen geçersizleşir.
 * Hiçbir içerik kalıcı depoya, günlüğe ya da telemetriye yazılmaz. Ek belge yetkili kapsamı genişletmez: kanıt paketi
 * yalnızca güvenilir oturumun Rota yetkisinden kurulur.
 */

export const REPORT_SOURCES_FLAG = 'MERGEN_ROTA_EXECUTIVE_REPORT_SOURCES_ENABLED';
const STUDIO_FLAG = 'MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED';
/** Yükleme gövdesi: 10 MiB dosyanın base64 gösterimi ve küçük JSON payı. */
export const REPORT_SOURCE_UPLOAD_BODY_BYTES = Math.ceil(REPORT_SOURCE_LIMITS.maxFileBytes / 3) * 4 + 8192;
export const REPORT_SOURCE_UPLOAD_TIMEOUT_MS = 60000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

const DEFAULT_DEPS = Object.freeze({
  readConfig: () => readAiConfig(),
  studioFlag: () => parseAiBooleanFlag(process.env, STUDIO_FLAG, false).value,
  sourcesFlag: () => parseAiBooleanFlag(process.env, REPORT_SOURCES_FLAG, false).value,
  currentSicil: () => getTrustedCurrentSicil(),
  now: () => new Date(),
  extract: extractReportSource
});

function withDeps(overrides) {
  return overrides ? { ...DEFAULT_DEPS, ...overrides } : DEFAULT_DEPS;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function trustedSicil(deps) {
  const sicil = await deps.currentSicil();
  if (!Number.isSafeInteger(sicil) || sicil <= 0) throw new ServerPersistenceError('UNAUTHORIZED', 'Geçerli oturum kimliği doğrulanamadı.');
  return sicil;
}

/**
 * Kaynak özelliğinin durumu. Stüdyo açık olmadan kaynak açılmaz. Özellik kapalıysa var olan bütün oturumlar
 * içerikleriyle silinir (kapatma yeni yüklemeyi durdurduğu gibi geçici içeriği de bırakır).
 */
export function reportSourcesAvailability(overrides = null) {
  const deps = withDeps(overrides);
  const config = deps.readConfig();
  const open = Boolean(config.enabled && config.available && deps.studioFlag() && deps.sourcesFlag());
  if (!open) {
    purgeSourceSessions('kapatildi', deps.now().getTime());
    invalidateStudioSourceDrafts();
  }
  return open ? 'acik' : 'kapali';
}

function requireSources(deps) {
  if (reportSourcesAvailability(deps) !== 'acik') throw new ReportSourceError('SOURCES_DISABLED');
}

function sessionMissing(reason) {
  if (reason === 'suresi_doldu') return new ReportSourceError('SOURCE_SESSION_EXPIRED');
  return new ReportSourceError('SOURCE_SESSION_NOT_FOUND');
}

function lookupSession(sessionId, sicil, now) {
  const found = findSourceSession(sessionId, sicil, now);
  if (!found.session) throw sessionMissing(found.missing);
  return found.session;
}

function usageOf(session) {
  return session.belgeler.reduce((total, document) => ({
    bytes: total.bytes + document.boyut,
    chars: total.chars + document.usage.chars,
    pages: total.pages + document.usage.pages,
    sheets: total.sheets + document.usage.sheets,
    cells: total.cells + document.usage.cells
  }), { bytes: 0, chars: 0, pages: 0, sheets: 0, cells: 0 });
}

function requireWithinBudget(used, usage) {
  if (used.chars + usage.chars > REPORT_SOURCE_LIMITS.maxExtractedChars) {
    throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: usage.chars, kalan: REPORT_SOURCE_LIMITS.maxExtractedChars - used.chars });
  }
  if (used.pages + usage.pages > REPORT_SOURCE_LIMITS.maxPdfPages) {
    throw new ReportSourceError('SOURCE_PAGE_LIMIT', { sayfa: usage.pages, kalan: REPORT_SOURCE_LIMITS.maxPdfPages - used.pages });
  }
  if (used.sheets + usage.sheets > REPORT_SOURCE_LIMITS.maxXlsxSheets) {
    throw new ReportSourceError('SOURCE_SHEET_LIMIT', { sayfa: usage.sheets, kalan: REPORT_SOURCE_LIMITS.maxXlsxSheets - used.sheets });
  }
  if (used.cells + usage.cells > REPORT_SOURCE_LIMITS.maxXlsxCells) {
    throw new ReportSourceError('SOURCE_CELL_LIMIT', { hucre: usage.cells, kalan: REPORT_SOURCE_LIMITS.maxXlsxCells - used.cells });
  }
}

/** Oturumun içeriksiz görünümü: belge adları, özetler, uyarılar ve birikimli bütçe (metin içermez). */
function sessionView(session, now) {
  const used = usageOf(session);
  return {
    oturum: session.id,
    olusturma: new Date(session.olusturma).toISOString(),
    sonaErme: new Date(session.sonaErme).toISOString(),
    kalanMs: Math.max(0, session.sonaErme - now),
    isleniyor: session.isleniyor,
    belgeler: session.belgeler.map((document) => ({
      kimlik: document.kimlik,
      ad: document.ad,
      dosyaTuru: document.dosyaTuru,
      boyut: document.boyut,
      karakter: document.usage.chars,
      ozet: { ...document.extraction.ozet },
      uyarilar: document.extraction.uyarilar.map((warning) => ({ ...warning, metin: reportSourceWarningText(warning) })),
      kapsamSurumu: document.kapsamSurumu,
      eklenme: new Date(document.eklenme).toISOString(),
      ...(document.kapsam ? { kapsam: scopeView(document) } : {})
    })),
    butce: {
      belge: { kullanilan: session.belgeler.length, sinir: REPORT_SOURCE_LIMITS.maxDocuments },
      boyut: { kullanilan: used.bytes, sinir: REPORT_SOURCE_LIMITS.maxTotalBytes },
      karakter: { kullanilan: used.chars, sinir: REPORT_SOURCE_LIMITS.maxExtractedChars },
      pdfSayfa: { kullanilan: used.pages, sinir: REPORT_SOURCE_LIMITS.maxPdfPages },
      calismaSayfasi: { kullanilan: used.sheets, sinir: REPORT_SOURCE_LIMITS.maxXlsxSheets },
      hucre: { kullanilan: used.cells, sinir: REPORT_SOURCE_LIMITS.maxXlsxCells },
      yukleme: { kullanilan: session.yukleme, sinir: REPORT_SOURCE_SESSION_LIMITS.maxUploadsPerSession }
    }
  };
}

/** Sınırlar (Stüdyo seçeneklerinde ve arayüzde aynı değerler). */
export function reportSourceLimitsView() {
  return {
    belge: REPORT_SOURCE_LIMITS.maxDocuments,
    dosyaBoyutu: REPORT_SOURCE_LIMITS.maxFileBytes,
    toplamBoyut: REPORT_SOURCE_LIMITS.maxTotalBytes,
    pdfSayfa: REPORT_SOURCE_LIMITS.maxPdfPages,
    karakter: REPORT_SOURCE_LIMITS.maxExtractedChars,
    ekBilgi: REPORT_SOURCE_LIMITS.maxNoteChars,
    omurDakika: REPORT_SOURCE_LIMITS.ttlMs / 60000,
    calismaSayfasi: REPORT_SOURCE_LIMITS.maxXlsxSheets,
    hucre: REPORT_SOURCE_LIMITS.maxXlsxCells,
    turler: ['docx', 'pdf', 'xlsx']
  };
}

export async function createReportSourceSession({ deps: overrides = null } = {}) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  const now = deps.now().getTime();
  const created = createSourceSession(sicil, now);
  if (created.error === 'kullanici_siniri') throw new ReportSourceError('SOURCE_SESSION_LIMIT');
  if (created.error) throw new ReportSourceError('SOURCE_CAPACITY');
  return { kaynakOturumu: sessionView(created.session, now) };
}

export async function listReportSourceSessions({ deps: overrides = null } = {}) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  const now = deps.now().getTime();
  return { kaynakOturumlari: listSourceSessionsFor(sicil, now).map((session) => sessionView(session, now)) };
}

export async function readReportSourceSession({ sessionId, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  const now = deps.now().getTime();
  return { kaynakOturumu: sessionView(lookupSession(sessionId, sicil, now), now) };
}

function decodeUpload(body) {
  if (!isPlainObject(body) || Object.keys(body).sort().join(',') !== 'ad,icerik' || typeof body.ad !== 'string' || typeof body.icerik !== 'string') {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  const name = normalizeReportSourceName(body.ad);
  if (!name) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  const declaredType = reportSourceDeclaredType(name);
  if (!declaredType) throw new ReportSourceError('SOURCE_TYPE_UNSUPPORTED');
  if (body.icerik.length % 4 !== 0 || !BASE64.test(body.icerik)) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  return { name, declaredType, buffer: Buffer.from(body.icerik, 'base64') };
}

/**
 * Oturuma tek belge ekler. Sıra: yetki ve özellik → oturum sahipliği ve işlem kilidi → belge/yükleme sınırları
 * → iptal edilebilir gövde okuma → boyut ve yineleme denetimi → süreç ayrıştırma yuvası ve sınırlı çıkarım
 * → birikimli bütçe → kayıt. Ham baytlar kayda geçmez.
 *
 * @param {{ sessionId: string, readBody: (signal: AbortSignal) => Promise<unknown>, signal?: AbortSignal|null }} input - Girdiler.
 */
export async function uploadReportSource({ sessionId, readBody, signal = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  const session = lookupSession(sessionId, sicil, deps.now().getTime());
  const controller = acquireSourceProcessing(session);
  if (!controller) throw new ReportSourceError('SOURCE_BUSY');
  let parseSlot = false;
  let savedAt;
  try {
    if (session.belgeler.length >= REPORT_SOURCE_LIMITS.maxDocuments) throw new ReportSourceError('SOURCE_DOCUMENT_LIMIT');
    if (session.yukleme >= REPORT_SOURCE_SESSION_LIMITS.maxUploadsPerSession) throw new ReportSourceError('SOURCE_UPLOAD_LIMIT');
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    combined.throwIfAborted();
    const releaseBodyRead = acquireSourceBodyRead();
    if (!releaseBodyRead) throw new ReportSourceError('SOURCE_CAPACITY');
    session.yukleme += 1;
    let file;
    try {
      const body = await readBody(combined);
      combined.throwIfAborted();
      requireSources(deps);
      lookupSession(session.id, sicil, deps.now().getTime());
      file = decodeUpload(body);
    } finally {
      releaseBodyRead();
    }
    const { name, declaredType, buffer } = file;
    if (buffer.length === 0) throw new ReportSourceError('SOURCE_FILE_EMPTY');
    if (buffer.length > REPORT_SOURCE_LIMITS.maxFileBytes) throw new ReportSourceError('SOURCE_FILE_TOO_LARGE', { boyut: buffer.length });
    const used = usageOf(session);
    if (used.bytes + buffer.length > REPORT_SOURCE_LIMITS.maxTotalBytes) {
      throw new ReportSourceError('SOURCE_TOTAL_TOO_LARGE', { kalan: REPORT_SOURCE_LIMITS.maxTotalBytes - used.bytes });
    }
    const digest = createHash('sha256').update(buffer).digest('hex');
    if (session.belgeler.some((document) => document.ozet === digest)) throw new ReportSourceError('SOURCE_DUPLICATE');
    parseSlot = acquireSourceParse();
    if (!parseSlot) {
      session.yukleme -= 1;
      throw new ReportSourceError('SOURCE_CAPACITY');
    }
    const { extraction, usage, dizin = null } = await deps.extract({
      buffer,
      declaredType,
      signal: combined,
      remaining: {
        chars: REPORT_SOURCE_LIMITS.maxExtractedChars - used.chars,
        pages: REPORT_SOURCE_LIMITS.maxPdfPages - used.pages,
        sheets: REPORT_SOURCE_LIMITS.maxXlsxSheets - used.sheets,
        cells: REPORT_SOURCE_LIMITS.maxXlsxCells - used.cells
      }
    });
    // Birikimli bütçe çıkarıcıdan bağımsız olarak burada yeniden denetlenir (merkezî sınır; kırpma yoktur).
    requireWithinBudget(usageOf(session), usage);
    combined.throwIfAborted();
    requireSources(deps);
    const now = deps.now().getTime();
    // İşlem sürerken oturum silindiyse ya da süresi dolduysa sonuç kaydedilmez.
    const live = findSourceSession(session.id, sicil, now);
    if (live.session !== session) throw sessionMissing(live.missing);
    session.belgeler.push({
      kimlik: `Y${session.sonrakiBelge}`,
      ad: name,
      dosyaTuru: declaredType,
      boyut: buffer.length,
      ozet: digest,
      eklenme: now,
      extraction,
      dizin,
      usage,
      kapsamSurumu: 0,
      kapsam: null,
      etkin: null
    });
    session.sonrakiBelge += 1;
    savedAt = now;
  } catch (error) {
    if (!signal?.aborted) {
      requireSources(deps);
      lookupSession(session.id, sicil, deps.now().getTime());
    }
    throw error;
  } finally {
    if (parseSlot) releaseSourceParse();
    releaseSourceProcessing(session, controller);
  }
  return { kaynakOturumu: sessionView(session, savedAt) };
}

/**
 * Oturumu (gövdesiz) ya da tek belgeyi (`{ belge: 'Y2' }`) siler. Bağlı taslaklar kaldırma kancasıyla geçersizleşir.
 */
export async function deleteReportSource({ sessionId, body = null, readBody = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  const input = readBody ? await readBody() : body;
  if (readBody) requireSources(deps);
  const now = deps.now().getTime();
  if (input === null || (isPlainObject(input) && Object.keys(input).length === 0)) {
    return { silindi: removeSourceSession(sessionId, sicil, 'silindi', now) };
  }
  if (!isPlainObject(input) || Object.keys(input).join(',') !== 'belge' || typeof input.belge !== 'string' || !/^Y[1-9]\d{0,2}$/u.test(input.belge)) {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  const session = lookupSession(sessionId, sicil, now);
  if (session.isleniyor) throw new ReportSourceError('SOURCE_BUSY');
  if (!removeSourceDocument(session, input.belge, now)) throw new ReportSourceError('SOURCE_DOCUMENT_NOT_FOUND');
  return { silindi: true, kaynakOturumu: sessionView(session, now) };
}

// ------------------------------------------------------------------ 4I-E4B kaynak inceleme ve kapsam

const DOCUMENT_ID = /^Y[1-9]\d{0,2}$/u;
const PAGE_STATES = new Set(['okundu', 'kismi', 'metinsiz']);
const SCOPED_WARNINGS = Object.freeze({ pdf: REPORT_SOURCE_PAGE_WARNINGS, xlsx: ['bos_calisma_sayfasi', 'gizli_calisma_sayfasi'] });

function scopeView(document) {
  return { ...document.kapsam, etiket: reportSourceLocationLabel(document.kapsam), karakter: document.kapsamKarakter };
}

/** PDF sayfalarının çıkarım durumu; dizin yoksa bölümlerden türetilir (metinsiz sayfa ile kısmi sayfa ayrılamaz). */
function pdfPageStates(document) {
  const states = document.dizin?.sayfalar;
  if (Array.isArray(states) && states.length === document.extraction.ozet.sayfa && states.every((state) => PAGE_STATES.has(state))) return states;
  const read = new Set(document.extraction.bolumler.map(({ konum }) => konum.sayfa[0]));
  return Array.from({ length: document.extraction.ozet.sayfa }, (_, index) => (read.has(index + 1) ? 'okundu' : 'metinsiz'));
}

/** Çalışma sayfasının dolu alanı: dolu hücrelerin ve birleşim alanlarının en küçük kapsayan dikdörtgeni. */
function sheetBounds(sheet) {
  let bounds = null;
  const include = (column, row) => {
    bounds = bounds
      ? { ilkSutun: Math.min(bounds.ilkSutun, column), ilkSatir: Math.min(bounds.ilkSatir, row), sonSutun: Math.max(bounds.sonSutun, column), sonSatir: Math.max(bounds.sonSatir, row) }
      : { ilkSutun: column, ilkSatir: row, sonSutun: column, sonSatir: row };
  };
  for (const [row, cells] of sheet.satirlar) {
    for (const cell of cells) {
      include(cell.column, row);
      const merge = sheet.birlesimler.get(formatReportSourceCellRange({ ilkSutun: cell.column, ilkSatir: row, sonSutun: cell.column, sonSatir: row }));
      if (merge) include(merge.column, merge.row);
    }
  }
  return bounds;
}

function sheetsOf(document) {
  return Array.isArray(document.dizin?.sayfalar) ? document.dizin.sayfalar : [];
}

/** Kapsam isteğinin kapalı biçimi: `null` (tüm belge), PDF sayfa aralığı ya da Excel çalışma sayfası ve aralığı. */
function requestedScope(value, document) {
  if (value === null) return null;
  if (!REPORT_SOURCE_SCOPE_FILE_TYPES.includes(document.dosyaTuru)) throw new ReportSourceError('SOURCE_SCOPE_UNSUPPORTED');
  if (!isPlainObject(value)) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  const keys = Object.keys(value).sort().join(',');
  if (document.dosyaTuru === 'pdf') {
    const pages = document.extraction.ozet.sayfa;
    if (keys !== 'sayfa,tur' || value.tur !== 'sayfa' || !Array.isArray(value.sayfa) || value.sayfa.length !== 2) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
    const [first, last] = value.sayfa;
    if (![first, last].every((page) => Number.isSafeInteger(page) && page >= 1 && page <= pages) || first > last) {
      throw new ReportSourceError('SOURCE_SCOPE_INVALID', { neden: 'sayfa', sayfa: pages });
    }
    return { tur: 'sayfa', sayfa: [first, last] };
  }
  if (keys !== 'aralik,sayfa,tur' || value.tur !== 'hucre' || typeof value.sayfa !== 'string' || typeof value.aralik !== 'string' || value.aralik.length > 32) {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  const sheet = sheetsOf(document).find(({ ad }) => ad === value.sayfa);
  if (!sheet) throw new ReportSourceError('SOURCE_SCOPE_INVALID', { neden: 'calisma_sayfasi' });
  const bounds = parseReportSourceCellRange(value.aralik);
  if (!bounds) throw new ReportSourceError('SOURCE_SCOPE_INVALID', { neden: 'aralik' });
  const used = sheetBounds(sheet);
  if (!used) throw new ReportSourceError('SOURCE_SCOPE_EMPTY');
  if (bounds.ilkSutun < used.ilkSutun || bounds.ilkSatir < used.ilkSatir || bounds.sonSutun > used.sonSutun || bounds.sonSatir > used.sonSatir) {
    throw new ReportSourceError('SOURCE_SCOPE_INVALID', { neden: 'sinir', aralik: formatReportSourceCellRange(used) });
  }
  return { tur: 'hucre', sayfa: sheet.ad, aralik: formatReportSourceCellRange(bounds), bounds, sheet };
}

function scopedWarnings(document, counts) {
  const replaced = SCOPED_WARNINGS[document.dosyaTuru];
  const kept = document.extraction.uyarilar.filter(({ kod }) => !replaced.includes(kod));
  const added = Object.entries(counts).filter(([, sayi]) => sayi > 0).map(([kod, sayi]) => ({ kod, sayi }));
  return [...kept, ...added];
}

/**
 * Seçilen kapsamın çıkarımı. Yeni metin üretmez ve yeniden ayrıştırmaz: yalnızca yükleme anında sınırlı çıkarıcının
 * ürettiği bölümlerden (PDF) ya da hücre dizininden (Excel) kapsam içindekileri aynı kurallarla seçer. Sonuç kapalı
 * çıkarım sözleşmesiyle yeniden doğrulanır; okunabilir içerik yoksa kapsam reddedilir.
 */
function scopedExtraction(document, scope) {
  let sections;
  let ozet;
  let warnings;
  if (scope.tur === 'sayfa') {
    const [first, last] = scope.sayfa;
    sections = document.extraction.bolumler.filter(({ konum }) => konum.sayfa[0] >= first && konum.sayfa[1] <= last);
    const states = pdfPageStates(document).slice(first - 1, last);
    ozet = { sayfa: states.length, okunan_sayfa: states.filter((state) => state !== 'metinsiz').length };
    warnings = scopedWarnings(document, {
      okunamayan_sayfa: states.filter((state) => state === 'metinsiz').length,
      pdf_kismi_metin: states.filter((state) => state === 'kismi').length
    });
  } else {
    const { sections: cellSections, cells } = xlsxScopeSections(scope.sheet, scope.bounds);
    sections = cellSections;
    ozet = { calisma_sayfasi: 1, hucre: cells };
    warnings = scopedWarnings(document, {});
  }
  if (!sections.length) throw new ReportSourceError('SOURCE_SCOPE_EMPTY');
  let validated;
  try {
    validated = validateReportSourceExtraction({ dosya_turu: document.dosyaTuru, bolumler: sections, ozet, uyarilar: warnings });
  } catch (error) {
    if (!(error instanceof ReportSourceContractError)) throw error;
    throw new ReportSourceError('SOURCE_SCOPE_EMPTY');
  }
  const { karakter, ...extraction } = validated;
  return { extraction, karakter };
}

function sameSections(left, right) {
  return left.length === right.length && left.every((section, index) => section.metin === right[index].metin
    && section.icerik === right[index].icerik && JSON.stringify(section.konum) === JSON.stringify(right[index].konum));
}

/**
 * Belgenin incelenebilir, sınırlı içerik görünümü: yalnızca sunucunun çıkardığı ve modele verilebilen metin ile
 * hücre değerleri. Ham dosya, görsel, gömülü nesne ya da etkin içerik yoktur.
 */
function documentPreview(document) {
  const extraction = document.extraction;
  const scope = document.kapsam;
  const base = {
    kimlik: document.kimlik,
    ad: document.ad,
    dosyaTuru: document.dosyaTuru,
    karakter: document.usage.chars,
    ozet: { ...extraction.ozet },
    uyarilar: extraction.uyarilar.map((warning) => ({ ...warning, metin: reportSourceWarningText(warning) })),
    kapsamSurumu: document.kapsamSurumu,
    kapsam: scope ? scopeView(document) : null,
    kapsanabilir: REPORT_SOURCE_SCOPE_FILE_TYPES.includes(document.dosyaTuru)
  };
  if (document.dosyaTuru === 'pdf') {
    const texts = new Map();
    for (const section of extraction.bolumler) {
      const page = section.konum.sayfa[0];
      texts.set(page, texts.has(page) ? `${texts.get(page)}\n${section.metin}` : section.metin);
    }
    return {
      ...base,
      sayfalar: pdfPageStates(document).map((durum, index) => ({
        sayfa: index + 1, durum, metin: texts.get(index + 1) ?? '',
        kapsamda: !scope || (index + 1 >= scope.sayfa[0] && index + 1 <= scope.sayfa[1])
      }))
    };
  }
  if (document.dosyaTuru === 'xlsx') {
    const selected = scope ? parseReportSourceCellRange(scope.aralik) : null;
    return {
      ...base,
      calismaSayfalari: sheetsOf(document).map((sheet) => {
        const bounds = sheetBounds(sheet);
        return {
          ad: sheet.ad,
          aralik: bounds ? formatReportSourceCellRange(bounds) : null,
          kapsamda: !scope || scope.sayfa === sheet.ad,
          ...(selected && scope.sayfa === sheet.ad ? { secim: scope.aralik } : {}),
          satirlar: [...sheet.satirlar.entries()].sort((a, b) => a[0] - b[0]).map(([satir, cells]) => ({
            satir, hucreler: [...cells].sort((a, b) => a.column - b.column).map((cell) => ({ sutun: cell.column, deger: cell.content }))
          }))
        };
      })
    };
  }
  return {
    ...base,
    bolumler: extraction.bolumler.map((section) => ({ etiket: reportSourceLocationLabel(section.konum), icerik: section.icerik, metin: section.metin }))
  };
}

/**
 * Tek belgenin incelenmesi ve isteğe bağlı kapsam kararı (`{ belge }` ya da `{ belge, kapsam, kapsamSurumu }`). İnceleme hiçbir
 * şeyi değiştirmez ve model çağırmaz. Kapsam değişikliği belgeyi kullanan taslakları mevcut kaynak yaşam döngüsüyle
 * hemen geçersiz kılar; aynı kapsam yeniden gönderilirse hiçbir şey değişmez. Tüm belgeyle aynı içeriği veren
 * kapsam, kapsam yok sayılır.
 */
export async function inspectReportSource({ sessionId, body = null, readBody = null, deps: overrides = null }) {
  const deps = withDeps(overrides);
  const sicil = await trustedSicil(deps);
  requireSources(deps);
  lookupSession(sessionId, sicil, deps.now().getTime());
  const input = readBody ? await readBody() : body;
  requireSources(deps);
  const now = deps.now().getTime();
  const session = lookupSession(sessionId, sicil, now);
  const keys = isPlainObject(input) ? Object.keys(input).sort().join(',') : '';
  const write = keys === 'belge,kapsam,kapsamSurumu' && Number.isSafeInteger(input.kapsamSurumu) && input.kapsamSurumu >= 0;
  if ((keys !== 'belge' && !write) || typeof input.belge !== 'string' || !DOCUMENT_ID.test(input.belge)) {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  const document = session.belgeler.find(({ kimlik }) => kimlik === input.belge);
  if (!document) throw new ReportSourceError('SOURCE_DOCUMENT_NOT_FOUND');
  let invalidated = 0;
  let changed = false;
  if (write) {
    if (session.isleniyor) throw new ReportSourceError('SOURCE_BUSY');
    const requested = requestedScope(input.kapsam, document);
    let next = null;
    if (requested) {
      const scoped = scopedExtraction(document, requested);
      // Birleşimin boş uzantısı ve önbelleksiz formül, kullanılan hücre sayısını değiştirmez.
      const full = requested.tur === 'hucre'
        ? scoped.extraction.ozet.hucre === sheetsOf(document).reduce((sum, sheet) =>
          sum + [...sheet.satirlar.values()].reduce((count, row) => count + row.length, 0), 0)
        : sameSections(scoped.extraction.bolumler, document.extraction.bolumler);
      next = full ? null : { kapsam: requested.tur === 'sayfa' ? requested : { tur: 'hucre', sayfa: requested.sayfa, aralik: requested.aralik }, ...scoped };
    }
    changed = reportSourceScopeKey(next?.kapsam ?? null) !== reportSourceScopeKey(document.kapsam);
    if (changed) {
      if (input.kapsamSurumu !== document.kapsamSurumu) throw new ReportSourceError('SOURCE_SELECTION_CHANGED', { neden: 'kapsam' });
      document.kapsamSurumu += 1;
      document.kapsam = next ? Object.freeze(next.kapsam.tur === 'sayfa' ? { tur: 'sayfa', sayfa: Object.freeze([...next.kapsam.sayfa]) } : next.kapsam) : null;
      document.etkin = next?.extraction ?? null;
      document.kapsamKarakter = next?.karakter ?? null;
      // Belgenin önceki kapsamıyla üretilen taslaklar artık kanıtıyla eşleşmez; yeniden doğrulama da aynı bağı denetler.
      invalidated = invalidateStudioSourceDrafts({ sicil, sessionId: session.id, documentIds: [document.kimlik] });
    }
  }
  return { belge: documentPreview(document), kaynakOturumu: sessionView(session, now), degisti: changed, gecersizTaslak: invalidated };
}

// ------------------------------------------------------------------ rapor üretimiyle bağ

/** Taslağın dondurulmuş kaynak paketinin kanonik özeti. */
export { reportSourcePackageDigest as reportSourceDigest };

/**
 * Üretim isteğindeki `kaynaklar` alanını (`{ oturum?, ekBilgi? }`) çözer ve dondurulmuş paketi kurar. Kaynak
 * verilmezse `null` döner; o durumda üretim bugünkü davranışla birebir aynıdır.
 *
 * 4I-E2: `yerlesim` verilirse (`{ kaynaklar: Y…[], haric: Y…[] }`) yerleşimde anılan her kaynağın bu üretimde gerçekten
 * bulunduğu doğrulanır; bilinmeyen, silinmiş ya da süresi dolmuş kaynak reddedilir. Hariç tutulan kaynaklar pakete hiç
 * girmez (yazara, özetlere ve kaynak bağına ulaşmaz); kalan kaynakların parça kimlikleri yeniden sıralanır.
 */
export function resolveGenerationSources({ raw, sicil, now, deps: overrides = null, yerlesim = null }) {
  const mapped = yerlesim?.kaynaklar ?? [];
  const excluded = new Set(yerlesim?.haric ?? []);
  if (raw === undefined || raw === null) {
    if (mapped.length) throw new ReportSourceError('SOURCE_MAPPING_UNKNOWN');
    return null;
  }
  const deps = withDeps(overrides);
  if (!isPlainObject(raw) || Object.keys(raw).some((key) => !['oturum', 'ekBilgi', 'belgeKimlikleri', 'kapsamlar'].includes(key))) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  const note = normalizeReportSourceNote(raw.ekBilgi);
  if (!note.ok) throw new ReportSourceError('SOURCE_NOTE_INVALID', { neden: note.reason });
  const hasSession = raw.oturum !== undefined && raw.oturum !== null;
  const expected = raw.belgeKimlikleri;
  if (expected !== undefined && (!hasSession || !Array.isArray(expected) || expected.length > REPORT_SOURCE_LIMITS.maxDocuments
    || expected.some((id) => typeof id !== 'string' || !/^Y[1-9]\d{0,2}$/u.test(id)) || new Set(expected).size !== expected.length)) {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  const scopes = raw.kapsamlar;
  if (scopes !== undefined && (!expected || !Array.isArray(scopes) || scopes.length !== expected.length
    || scopes.some((label) => label !== null && (typeof label !== 'string' || !label.length || label.length > 192)))) {
    throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  }
  if (!note.value && !hasSession) {
    if (mapped.length) throw new ReportSourceError('SOURCE_MAPPING_UNKNOWN');
    return null;
  }
  requireSources(deps);
  let session = null;
  if (hasSession) {
    if (typeof raw.oturum !== 'string') throw new ReportSourceError('SOURCE_INVALID_REQUEST');
    session = lookupSession(raw.oturum, sicil, now);
    if (session.isleniyor) throw new ReportSourceError('SOURCE_BUSY');
  }
  const available = new Set([...(note.value ? [REPORT_SOURCE_NOTE_ID] : []), ...(session?.belgeler ?? []).map(({ kimlik }) => kimlik)]);
  if (mapped.some((id) => !available.has(id))) throw new ReportSourceError('SOURCE_MAPPING_UNKNOWN');
  if (session && expected && (expected.length !== session.belgeler.length || session.belgeler.some(({ kimlik }) => !expected.includes(kimlik)))) {
    throw new ReportSourceError('SOURCE_SELECTION_CHANGED');
  }
  // İstemcinin gördüğü kapsam anahtarı yalnızca tutarlılık denetimidir. İçerik her zaman oturumdan alınır.
  if (scopes && session.belgeler.some(({ kimlik, kapsam }) => !excluded.has(kimlik)
    && scopes[expected.indexOf(kimlik)] !== reportSourceScopeKey(kapsam))) {
    throw new ReportSourceError('SOURCE_SELECTION_CHANGED', { neden: 'kapsam' });
  }
  const includedNote = note.value && !excluded.has(REPORT_SOURCE_NOTE_ID) ? note.value : null;
  const includedDocuments = (session?.belgeler ?? []).filter(({ kimlik }) => !excluded.has(kimlik));
  // 4I-E4B: seçilen kapsam varsa yalnızca kapsam içindeki bölümler pakete girer; kapsam dışı içerik yazara ulaşmaz.
  const documents = includedDocuments.map((document) => ({
    kimlik: document.kimlik, ad: document.ad, extraction: document.etkin ?? document.extraction, ...(document.kapsam ? { kapsam: document.kapsam } : {})
  }));
  if (!includedNote && !documents.length) return null;
  let pkg;
  try {
    pkg = buildReportSourcePackage({ note: includedNote, documents });
  } catch (error) {
    if (!(error instanceof ReportSourceContractError) || error.code !== 'SINIR') throw error;
    throw new ReportSourceError('SOURCE_TEXT_UNCHUNKABLE');
  }
  return {
    paket: pkg,
    ozet: reportSourcePackageDigest(pkg),
    oturum: documents.length ? session.id : null,
    // Kaynak bağı yalnızca pakete giren belgeleri kapsar; hariç tutulan belgenin silinmesi taslağı geçersizleştirmez.
    belgeler: Object.freeze(includedDocuments.map(({ kimlik, ozet, kapsam, kapsamSurumu }) => Object.freeze({ kimlik, ozet, kapsamSurumu, ...(kapsam ? { kapsam: reportSourceScopeKey(kapsam) } : {}) }))),
    sonaErme: documents.length ? session.sonaErme : null,
    ekBilgi: includedNote
  };
}

/** Taslağın kaynak bağı hâlâ geçerli mi: oturum yaşıyor ve kullanılan her belge aynı içerikle duruyor. */
export function reportSourceBindingValid(binding, sicil, now) {
  if (!binding?.oturum) return true;
  const found = findSourceSession(binding.oturum, sicil, now);
  if (!found.session) return false;
  return binding.belgeler.every((used) => found.session.belgeler.some((document) => document.kimlik === used.kimlik && document.ozet === used.ozet
    && document.kapsamSurumu === used.kapsamSurumu && reportSourceScopeKey(document.kapsam) === (used.kapsam ?? null)));
}

/** Yerleşim oturumu ve karar verilen belgeler, raporun içerik bağından ayrı doğrulanır. */
export function reportSourcePlacementFailure({ sessionId, sourceIds = [], sicil, now, deps }) {
  if (reportSourcesAvailability(deps) !== 'acik') return 'SOURCES_DISABLED';
  const { session, missing } = findSourceSession(sessionId, sicil, now);
  if (!session) return sessionMissing(missing).code;
  if (sourceIds.some((id) => !session.belgeler.some(({ kimlik }) => id === kimlik))) return 'SOURCE_MAPPING_UNKNOWN';
  return null;
}

// Oturum ya da belge kaldırıldığında ona bağlı taslaklar hemen geçersizleşir (yeniden doğrulama da aynı bağı denetler).
setSourceRemovalHook((session, reason, documentIds) => {
  invalidateStudioSourceDrafts({ sicil: session.sicil, sessionId: session.id, documentIds: reason === 'belge_silindi' ? documentIds : null });
});
