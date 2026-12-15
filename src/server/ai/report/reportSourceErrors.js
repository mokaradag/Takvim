import 'server-only';
import { standardPdfEncoding, standardPdfSymbolGlyph } from './reportSourcePdfFontMetrics.js';
import { REPORT_SOURCE_LIMITS, REPORT_SOURCE_TEXT_FORBIDDEN_CHARS, splitReportSourceText } from '../../../domain/ai/report/reportSources.js';
import { ServerPersistenceError } from '../../errors.js';

/**
 * Bilgin Aşama 4I-E1 — destekleyici kaynak işleme hataları.
 *
 * Her hata kararlı bir kod, sade Türkçe ileti ve yalnızca içeriksiz sayısal ayrıntı taşır. Ayrıştırıcının ham hata
 * metni, dosya yolu, iç parça adı ya da belge içeriği kullanıcıya ve günlüğe yansıtılmaz.
 */

const NUMBER = new Intl.NumberFormat('tr-TR');
const MIB = 1024 * 1024;
const mib = (bytes) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(bytes / MIB);

const STATUS = Object.freeze({
  SOURCES_DISABLED: 503,
  SOURCE_INVALID_REQUEST: 400,
  SOURCE_SESSION_NOT_FOUND: 404,
  SOURCE_SESSION_EXPIRED: 410,
  SOURCE_SESSION_LIMIT: 429,
  SOURCE_DOCUMENT_NOT_FOUND: 404,
  SOURCE_SELECTION_CHANGED: 409,
  SOURCE_MAPPING_UNKNOWN: 409,
  SOURCE_BUSY: 409,
  SOURCE_CAPACITY: 503,
  SOURCE_UPLOAD_LIMIT: 429,
  SOURCE_DOCUMENT_LIMIT: 422,
  SOURCE_FILE_EMPTY: 422,
  SOURCE_FILE_TOO_LARGE: 413,
  SOURCE_TOTAL_TOO_LARGE: 413,
  SOURCE_DUPLICATE: 409,
  SOURCE_TYPE_UNSUPPORTED: 415,
  SOURCE_TYPE_MISMATCH: 415,
  SOURCE_LEGACY_OR_ENCRYPTED: 415,
  SOURCE_MACRO: 415,
  SOURCE_ENCRYPTED_PDF: 415,
  SOURCE_PDF_UNSUPPORTED_ENCODING: 422,
  SOURCE_PDF_UNSUPPORTED_CLIP: 422,
  SOURCE_PDF_UNSUPPORTED_INLINE_IMAGE: 422,
  SOURCE_CORRUPT: 422,
  SOURCE_TOO_COMPLEX: 422,
  SOURCE_TIMEOUT: 422,
  SOURCE_NO_TEXT: 422,
  SOURCE_TEXT_LIMIT: 422,
  SOURCE_TEXT_UNCHUNKABLE: 422,
  SOURCE_PAGE_LIMIT: 422,
  SOURCE_SHEET_LIMIT: 422,
  SOURCE_CELL_LIMIT: 422,
  SOURCE_NOTE_INVALID: 400,
  SOURCE_SCOPE_UNSUPPORTED: 422,
  SOURCE_SCOPE_INVALID: 422,
  SOURCE_SCOPE_EMPTY: 422
});

const MESSAGES = Object.freeze({
  SOURCES_DISABLED: () => 'Destekleyici kaynak ekleme bu kurulumda etkin değil.',
  SOURCE_INVALID_REQUEST: () => 'Kaynak isteği geçersiz.',
  SOURCE_SESSION_NOT_FOUND: () => 'Kaynak oturumu bulunamadı. Kaynakları yeniden ekleyin.',
  SOURCE_SESSION_EXPIRED: () => 'Kaynakların 60 dakikalık geçici saklama süresi doldu; içerikleri silindi. Kaynakları yeniden ekleyin.',
  SOURCE_SESSION_LIMIT: () => 'Aynı anda en çok iki kaynak oturumu açık tutulabilir. Kullanmadığınız kaynakları temizleyin.',
  SOURCE_DOCUMENT_NOT_FOUND: () => 'Belge bu kaynak oturumunda bulunamadı.',
  SOURCE_SELECTION_CHANGED: ({ neden }) => neden === 'kapsam'
    ? 'Belge kapsamı değişti. Devam etmeden önce güncel sayfa veya hücre aralığını denetleyin.'
    : 'Kaynak oturumundaki belgeler değişti. Güncel belge listesini denetleyip raporu yeniden oluşturun.',
  SOURCE_MAPPING_UNKNOWN: () => 'Kaynak yerleşiminde artık bulunmayan bir kaynak var (silinmiş, süresi dolmuş ya da hiç eklenmemiş). Kaynak yerleşimini güncelleyip raporu yeniden oluşturun.',
  SOURCE_BUSY: () => 'Bu oturumda başka bir belge işleniyor. Tamamlanmasını bekleyin.',
  SOURCE_CAPACITY: () => 'Belge işleme kapasitesi şu anda dolu. Kısa süre sonra yeniden deneyin.',
  SOURCE_UPLOAD_LIMIT: () => 'Bu kaynak oturumunda yükleme deneme sınırına ulaşıldı. Kaynakları temizleyip yeniden başlayın.',
  SOURCE_DOCUMENT_LIMIT: () => `Bir rapora en çok ${REPORT_SOURCE_LIMITS.maxDocuments} belge eklenebilir.`,
  SOURCE_FILE_EMPTY: () => 'Dosya boş. İçeriği olan bir dosya seçin.',
  SOURCE_FILE_TOO_LARGE: ({ boyut }) => `Dosya ${mib(boyut ?? 0)} MiB; bir dosya en çok ${mib(REPORT_SOURCE_LIMITS.maxFileBytes)} MiB olabilir.`,
  SOURCE_TOTAL_TOO_LARGE: ({ kalan }) => `Belgelerin toplam boyutu en çok ${mib(REPORT_SOURCE_LIMITS.maxTotalBytes)} MiB olabilir; kalan ${mib(kalan ?? 0)} MiB.`,
  SOURCE_DUPLICATE: () => 'Bu dosya aynı kaynak oturumuna zaten eklenmiş.',
  SOURCE_TYPE_UNSUPPORTED: () => 'Yalnızca Word (.docx), metin tabanlı PDF (.pdf) ve Excel (.xlsx) dosyaları desteklenir.',
  SOURCE_TYPE_MISMATCH: () => 'Dosyanın içeriği uzantısıyla uyuşmuyor. Dosyayı doğru biçimde kaydedip yeniden yükleyin.',
  SOURCE_LEGACY_OR_ENCRYPTED: () => 'Eski biçimli (.doc, .xls) ya da parola korumalı Office dosyaları desteklenmez. Dosyayı parolasız DOCX ya da XLSX olarak kaydedip yeniden yükleyin.',
  SOURCE_MACRO: () => 'Makro içeren Office dosyaları desteklenmez. Dosyayı makrosuz DOCX ya da XLSX olarak kaydedin.',
  SOURCE_ENCRYPTED_PDF: () => 'Parola korumalı ya da şifrelenmiş PDF dosyaları desteklenmez.',
  SOURCE_PDF_UNSUPPORTED_ENCODING: () => 'PDF metninde desteklenmeyen bir yazı tipi eşlemesi var. Metin katmanını standart Unicode eşlemesiyle yeniden kaydedin.',
  SOURCE_PDF_UNSUPPORTED_CLIP: () => 'PDF metninin görünürlüğü, desteklenmeyen çizim veya kırpma biçimi nedeniyle doğrulanamadı.',
  SOURCE_PDF_UNSUPPORTED_INLINE_IMAGE: () => 'PDF içindeki satır içi görselin sınırı doğrulanamadığı için ardından gelen sayfa içeriği okunamadı.',
  SOURCE_CORRUPT: () => 'Dosya okunamadı; bozuk ya da desteklenmeyen bir iç yapıya sahip olabilir.',
  SOURCE_TOO_COMPLEX: () => 'Dosya güvenli işleme sınırlarını aşıyor (çok fazla iç öğe, bölüm ya da çok büyük açılmış içerik).',
  SOURCE_TIMEOUT: () => 'Dosya işleme süre sınırında tamamlanamadı. Daha küçük bir dosya deneyin.',
  SOURCE_NO_TEXT: () => 'Dosyada işlenebilir metin bulunamadı. Taranmış PDF\'ler ve yalnızca görsel içeren belgeler desteklenmez.',
  SOURCE_TEXT_LIMIT: ({ karakter, kalan, enAz }) => `Bu dosyadan çıkarılan metin (${enAz ? 'en az ' : ''}${NUMBER.format(karakter ?? 0)} karakter) kalan ek kaynak bütçesini (${NUMBER.format(kalan ?? 0)} karakter) aşıyor. Rapor başına toplam ${NUMBER.format(REPORT_SOURCE_LIMITS.maxExtractedChars)} karakter işlenebilir; belgenin ilgili bölümlerini ayrı bir dosya olarak yükleyin.`,
  SOURCE_TEXT_UNCHUNKABLE: () => 'Kaynak metni kayıp olmadan parçalara ayrılamadı. Uzun boşlukları kaldırın veya ilgili bölümü ayrı bir belge olarak ekleyin.',
  SOURCE_PAGE_LIMIT: ({ sayfa, kalan }) => `PDF ${NUMBER.format(sayfa ?? 0)} sayfa; bu rapor için kalan PDF sayfa bütçesi ${NUMBER.format(kalan ?? 0)} (rapor başına en çok ${REPORT_SOURCE_LIMITS.maxPdfPages}).`,
  SOURCE_SHEET_LIMIT: ({ sayfa, kalan }) => `Çalışma kitabında işlenecek ${NUMBER.format(sayfa ?? 0)} çalışma sayfası var; kalan bütçe ${NUMBER.format(kalan ?? 0)} (rapor başına en çok ${REPORT_SOURCE_LIMITS.maxXlsxSheets}).`,
  SOURCE_CELL_LIMIT: ({ hucre, kalan, enAz }) => `Çalışma kitabında ${enAz ? 'en az ' : ''}${NUMBER.format(hucre ?? 0)} dolu hücre var; kalan bütçe ${NUMBER.format(kalan ?? 0)} (rapor başına en çok ${NUMBER.format(REPORT_SOURCE_LIMITS.maxXlsxCells)}).`,
  SOURCE_SCOPE_UNSUPPORTED: () => 'Kapsam daraltma yalnızca PDF sayfa aralığı ve Excel çalışma sayfası ile hücre aralığı için kullanılabilir.',
  SOURCE_SCOPE_INVALID: ({ neden, sayfa, aralik }) => (neden === 'sayfa'
    ? `Sayfa aralığı 1 ile ${NUMBER.format(sayfa ?? 1)} arasında olmalı ve başlangıç bitişten büyük olmamalıdır.`
    : neden === 'calisma_sayfasi' ? 'Seçilen çalışma sayfası bu belgede işlenmiş değil.'
      : neden === 'sinir' ? `Seçilen hücre aralığı çalışma sayfasının dolu alanının (${aralik}) dışına taşıyor.`
        : 'Hücre aralığı geçersiz. Örneğin A2:H51 biçiminde yazın.'),
  SOURCE_SCOPE_EMPTY: () => 'Seçilen kapsamda okunabilir içerik yok. Başka bir aralık seçin ya da belgeyi rapora dahil etmeyin.',
  SOURCE_NOTE_INVALID: ({ neden }) => (neden === 'uzunluk'
    ? `Ek bilgi en çok ${NUMBER.format(REPORT_SOURCE_LIMITS.maxNoteChars)} karakter olabilir.`
    : 'Ek bilgide desteklenmeyen ya da görünmez karakterler var.')
});

/** Kaynak işleme hatası. `details` yalnızca sayısal, içeriksiz alanlar taşır. */
export class ReportSourceError extends ServerPersistenceError {
  constructor(code, details = null) {
    super(code, (MESSAGES[code] ?? MESSAGES.SOURCE_CORRUPT)(details ?? {}), { status: STATUS[code] ?? 422, details });
    this.name = 'ReportSourceError';
  }
}

/**
 * Süre ve iptal denetimi. Ayrıştırıcılar uzun döngülerde çağırır; süre dolarsa ya da istemci bağlantıyı keserse
 * işlem içerik üretmeden durur.
 */
export function createSourceCheckpoint({ deadline, signal = null, now = Date.now }) {
  return () => {
    if (signal?.aborted) {
      const error = new Error('Belge işleme iptal edildi.');
      error.name = 'AbortError';
      throw error;
    }
    if (now() >= deadline) throw new ReportSourceError('SOURCE_TIMEOUT');
  };
}

/** Olay döngüsüne kısa süreli dönüş: uzun ayrıştırma diğer istekleri bekletmez. */
export function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

const CONTROL = new RegExp(REPORT_SOURCE_TEXT_FORBIDDEN_CHARS, 'gu');

export function cleanExtractedText(text, trim = true, preserveSpacing = false) {
  let clean = text.toWellFormed().replace(/\r\n?|[\u2028\u2029]/gu, '\n').replace(CONTROL, '').normalize('NFC');
  if (!preserveSpacing) clean = clean.replace(/[  ]{2,}/gu, ' ').replace(/[ \t]+\n/gu, '\n').replace(/\n{3,}/gu, '\n\n');
  return trim ? clean.trim() : clean;
}

const SCRIPT_CHARACTERS = '0123456789+-=()';
const SCRIPT_VARIANTS = { superscript: '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾', subscript: '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎' };

export function renderSourceScript(text, script) {
  const variant = SCRIPT_VARIANTS[script];
  if (typeof variant !== 'string' || !text.trim()) return text;
  if ([...text].every((char) => SCRIPT_CHARACTERS.includes(char))) {
    return [...text].map((char) => variant[SCRIPT_CHARACTERS.indexOf(char)]).join('');
  }
  return (script === 'superscript' ? '^(' : '_(') + text + ')';
}

export function renderSourceRuns(runs) {
  const groups = [];
  for (const { text, script, strike } of runs) {
    if (!text) continue;
    const crossed = Boolean(strike);
    let group = groups.at(-1);
    if (!group || group.strike !== crossed) {
      group = { strike: crossed, runs: [] };
      groups.push(group);
    }
    const aligned = group.runs.at(-1);
    if (aligned && aligned.script === script) aligned.text.push(text);
    else group.runs.push({ script, text: [text] });
  }
  return groups.map(({ strike, runs: aligned }) => {
    const text = aligned.map(({ script, text: parts }) => renderSourceScript(parts.join(''), script)).join('');
    return strike && text.trim() ? '[üstü çizili: ' + text.trimStart() + ']' : text;
  }).join('');
}

export function renderSourceSymbolFont(text, font, onUnknown) {
  const name = font?.trim() ?? '';
  const symbol = /^symbol$/iu.test(name);
  if (!symbol && !/^wingdings(?:\s*[23])?$/iu.test(name)) return text;
  const second = /^wingdings\s*2$/iu.test(name);
  const first = /^wingdings$/iu.test(name);
  const glyphs = symbol ? standardPdfEncoding('SymbolEncoding') : null;
  return text.replace(/[\x21-\x7e\u00a1-\u00ff\uF021-\uF0FF]/gu, (character) => {
    const code = character.charCodeAt(0) & 0xff;
    if (symbol) {
      const mapped = standardPdfSymbolGlyph(glyphs[code - 0x20], false);
      if (mapped) return ({ '∆': 'Δ', 'µ': 'μ', 'Ω': 'Ω' })[mapped] ?? mapped;
    }
    if (second && code === 80) return '✓';
    if (second && code === 79) return '✗';
    if (first && code === 252) return '✓';
    if (first && code === 254) return '☑';
    onUnknown();
    return '[simge işlenmedi]';
  });
}

export function codePointLength(text) {
  let count = 0;
  for (const _char of text) count += 1;
  return count;
}

export function splitFramedSourceValue(content, limit, quoted) {
  const encoded = quoted ? JSON.stringify(content) : content;
  const size = codePointLength(encoded);
  if (size <= limit) return [encoded];
  const overhead = size - codePointLength(content);
  const cap = Math.max(Math.floor((limit - 2) / 2), limit - overhead);
  return splitReportSourceText(content, cap, { framed: true }).flatMap((part) => splitFramedSourceValue(part, limit, quoted));
}

/**
 * Çıkarılan metin bütçesi: her parça eklendiğinde birikimli olarak denetlenir; aşılınca ayrıştırma hemen durur ve
 * dosya kırpılmadan reddedilir.
 */
export function createTextBudget(remaining) {
  let used = 0;
  const check = (additional) => {
    if (used + additional > remaining) throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: used + additional, kalan: remaining, enAz: true });
  };
  return {
    check,
    add(text) {
      const count = codePointLength(text);
      check(count);
      used += count;
    },
    get used() { return used; }
  };
}

/**
 * Uzun bölümü satır sınırlarında, her biri `maxChars` kod noktasını aşmayan parçalara böler (konum doğruluğu için
 * çıkarıcılar parçalamayı kendileri yapar). Tek satır sınırı aşarsa kod noktası sınırında bölünür.
 */
export function splitLines(lines, maxChars) {
  const groups = [];
  let current = [];
  let size = 0;
  for (const line of lines) {
    const length = codePointLength(line.text);
    if (current.length && size + length + 1 > maxChars) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += length + 1;
  }
  if (current.length) groups.push(current);
  return groups;
}
