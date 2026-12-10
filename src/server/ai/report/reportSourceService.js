import 'server-only';
import { createHash } from 'node:crypto';
import { reportSourcePackageDigest } from '../../../domain/ai/report/reportProvenance.js';
import {
  buildReportSourcePackage,
  normalizeReportSourceName,
  normalizeReportSourceNote,
  REPORT_SOURCE_LIMITS,
  REPORT_SOURCE_NOTE_ID,
  ReportSourceContractError,
  reportSourceDeclaredType,
  reportSourceWarningText
} from '../../../domain/ai/report/reportSources.js';
import { ServerPersistenceError } from '../../errors.js';
import { getTrustedCurrentSicil } from '../../identity/currentUserProvider.js';
import { parseAiBooleanFlag, readAiConfig } from '../aiConfig.js';
import { extractReportSource } from './reportSourceExtract.js';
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
      eklenme: new Date(document.eklenme).toISOString()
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
    const { extraction, usage } = await deps.extract({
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
      usage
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
  if (!isPlainObject(raw) || Object.keys(raw).some((key) => !['oturum', 'ekBilgi', 'belgeKimlikleri'].includes(key))) throw new ReportSourceError('SOURCE_INVALID_REQUEST');
  const note = normalizeReportSourceNote(raw.ekBilgi);
  if (!note.ok) throw new ReportSourceError('SOURCE_NOTE_INVALID', { neden: note.reason });
  const hasSession = raw.oturum !== undefined && raw.oturum !== null;
  const expected = raw.belgeKimlikleri;
  if (expected !== undefined && (!hasSession || !Array.isArray(expected) || expected.length > REPORT_SOURCE_LIMITS.maxDocuments
    || expected.some((id) => typeof id !== 'string' || !/^Y[1-9]\d{0,2}$/u.test(id)) || new Set(expected).size !== expected.length)) {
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
  const includedNote = note.value && !excluded.has(REPORT_SOURCE_NOTE_ID) ? note.value : null;
  const includedDocuments = (session?.belgeler ?? []).filter(({ kimlik }) => !excluded.has(kimlik));
  const documents = includedDocuments.map((document) => ({ kimlik: document.kimlik, ad: document.ad, extraction: document.extraction }));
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
    belgeler: Object.freeze(includedDocuments.map(({ kimlik, ozet }) => Object.freeze({ kimlik, ozet }))),
    sonaErme: documents.length ? session.sonaErme : null,
    ekBilgi: includedNote
  };
}

/** Taslağın kaynak bağı hâlâ geçerli mi: oturum yaşıyor ve kullanılan her belge aynı içerikle duruyor. */
export function reportSourceBindingValid(binding, sicil, now) {
  if (!binding?.oturum) return true;
  const found = findSourceSession(binding.oturum, sicil, now);
  if (!found.session) return false;
  return binding.belgeler.every((used) => found.session.belgeler.some((document) => document.kimlik === used.kimlik && document.ozet === used.ozet));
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
