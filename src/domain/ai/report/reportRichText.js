/**
 * Bilgin Aşama 4I-D — yönetici raporu zengin metin sözleşmesi (`4i-zengin-metin-1`, saf; istemci ve sunucuda ortak).
 *
 * Düzenleyici HTML'i hiçbir zaman güvenilir girdi değildir. İstemci, düzenleyici durumunu bu sürümlü ve kapalı
 * gösterime çevirir; sunucu aynı doğrulayıcıyla yapıyı, sınırları ve metin kurallarını yeniden denetler.
 *
 *   Belge  = { sema, bolumler: Bolum[] }
 *   Bolum  = { kimlik, bloklar: Blok[], one_cikan_tespit?: string|null }
 *   Blok   = { tur: 'paragraf' | 'alt_baslik' | 'madde' | 'numara', parcalar: Parca[] }
 *   Parca  = { metin, kalin?: true, italik?: true, alti_cizili?: true }
 *
 * Ardışık `madde` blokları tek madde imli listeyi, ardışık `numara` blokları tek numaralı listeyi oluşturur;
 * araya giren başka blok listeyi bitirir (numara yeniden başlar). İç içe liste, bağlantı, görsel, tablo, renk,
 * yazı tipi ve hizalama yoktur: her blok kurumsal Word stiline (BilginGovde, Heading2, BilginListeMaddesi,
 * BilginNumaraliMadde) eşlenir ve sayfa düzeni kanonik şablonun olarak kalır. Sunucuya ait gösterge kartları,
 * tablolar, grafik, kaynak notu ve köken bilgisi bu gösterimde HİÇ yer almaz; kapalı şema onları reddeder.
 */

export const RICH_TEXT_SCHEMA = '4i-zengin-metin-1';
export const RICH_TEXT_BLOCK_TYPES = Object.freeze(['paragraf', 'alt_baslik', 'madde', 'numara']);
export const RICH_TEXT_MARKS = Object.freeze(['kalin', 'italik', 'alti_cizili']);
export const RICH_TEXT_LIMITS = Object.freeze({
  // 4I-E2: en çok 12 anlatı bölümü (6 kurumsal + 6 özel); belge yine yalnızca taslağın bölüm kimlikleriyle kabul edilir.
  maxSections: 12,
  maxBlocksPerSection: 40,
  maxRunsPerBlock: 64,
  maxBlockChars: 4000,
  maxHeadingChars: 200,
  maxHighlightChars: 600,
  maxDocumentChars: 60000
});

const ROOT_KEYS = ['sema', 'bolumler'];
const SECTION_KEYS = ['kimlik', 'bloklar', 'one_cikan_tespit'];
const BLOCK_KEYS = ['tur', 'parcalar'];
const RUN_KEYS = ['metin', ...RICH_TEXT_MARKS];
// 4I-E2: özel bölüm kimlikleri (`ozel_1` … `ozel_6`) rakam içerir; kalıp eski kimliklerin üst kümesidir.
const SECTION_ID = /^[a-z_][a-z0-9_]{0,39}$/u;
const HIGHLIGHT_SECTION = 'yonetici_degerlendirmesi';
// Satır sonu, sekme ve diğer denetim karakterleri, çift yönlü metin denetimleri, görünmez biçim karakterleri ve
// etiket bloğu reddedilir (taslak ayrıştırıcısıyla aynı güvenlik çizgisi; paragraf bölünmesi yalnızca bloktur).
// eslint-disable-next-line no-control-regex -- güvenilmez düzenleyici metnindeki denetim karakterleri bilinçli olarak eşleştirilir
const FORBIDDEN_RUN_CHARS = /[\u0000-\u001F\u007F-\u009F\u{200B}-\u{200D}\u{2028}\u{2029}\u{2060}\u{FEFF}\u{FFFE}\u{FFFF}\u{E0000}-\u{E007F}\p{Bidi_Control}]/u;
const RENDERABLE_CHAR = /[^\s\p{C}\p{M}\u{2800}\p{Default_Ignorable_Code_Point}]/u;
const LINE_BREAKS = /\r\n|[\r\n\u{2028}\u{2029}]/gu;
// Yapıştırılan metindeki temizlenebilir karakterler (istemci normalleştirmesi; sunucu yine reddeder).
// eslint-disable-next-line no-control-regex -- yapıştırma normalleştirmesi denetim karakterlerini bilinçli olarak temizler
const STRIPPABLE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u{200B}-\u{200D}\u{2060}\u{FEFF}\u{FFFE}\u{FFFF}\u{E0000}-\u{E007F}\p{Bidi_Control}]/gu;

/** Zengin metin doğrulama hatası: kararlı kod ve yol taşır; kullanıcı metnini yansıtmaz. */
export class RichTextError extends Error {
  constructor(code, path = null) {
    super('Düzenlenen rapor metni zengin metin sözleşmesine uymuyor.');
    this.name = 'RichTextError';
    this.code = code;
    this.path = path;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function closed(value, keys, path) {
  if (!isPlainObject(value)) throw new RichTextError('RICH_TEXT_SCHEMA', path);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new RichTextError('RICH_TEXT_SCHEMA', path);
  }
}

function denseArray(value, max, path) {
  if (!Array.isArray(value) || value.length > max) throw new RichTextError('RICH_TEXT_LIMIT', path);
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) throw new RichTextError('RICH_TEXT_SCHEMA', `${path}[${index}]`);
  }
  return value;
}

function codePoints(text) {
  return Array.from(text).length;
}

// Unicode kipinde bu aralık yalnızca eşlenmemiş UTF-16 vekil kod birimlerini yakalar.
const UNPAIRED_SURROGATE = /[\uD800-\uDFFF]/gu;

export function isWellFormedReportText(text) {
  return text.search(UNPAIRED_SURROGATE) < 0;
}

/**
 * Yapıştırılan ya da modelden gelen düz metni tek satırlı blok metnine indirger: satır sonları boşluk olur,
 * denetim ve görünmez biçim karakterleri silinir, NFC uygulanır. Anlam değiştiren düzeltme yapılmaz.
 */
export function sanitizeRichTextInput(text) {
  if (typeof text !== 'string') return '';
  const wellFormed = text.replace(UNPAIRED_SURROGATE, '\uFFFD');
  return wellFormed.normalize('NFC').replace(LINE_BREAKS, ' ').replace(/\t/gu, ' ').replace(STRIPPABLE_CHARS, '');
}

/** Boşluk veya görünmez işaretlerden farklı, görünür rapor içeriği. */
export function hasRenderableReportText(text) {
  return RENDERABLE_CHAR.test(text);
}

/** Boş paragraflar yalnızca iki numaralı listeyi ayırdığında belge yapısının parçasıdır. */
export function compactRichTextBlocks(blocks) {
  const kept = [];
  let separator = false;
  for (const block of blocks) {
    if (!hasRenderableReportText(richTextBlockText(block))) {
      separator ||= block.tur === 'paragraf';
      continue;
    }
    if (separator && kept.at(-1)?.tur === 'numara' && block.tur === 'numara') kept.push({ tur: 'paragraf', parcalar: [] });
    kept.push(block);
    separator = false;
  }
  return kept;
}

function sameMarks(left, right) {
  return RICH_TEXT_MARKS.every((mark) => Boolean(left[mark]) === Boolean(right[mark]));
}

/** Doğrulanmış metin parçalarını aynı biçim sınırlarında birleştirir. */
export function canonicalRichTextRuns(runs, { allowMarks = true } = {}) {
  const out = [];
  for (const run of runs) {
    if (!run.metin) continue;
    const marks = allowMarks ? Object.fromEntries(RICH_TEXT_MARKS.filter((mark) => run[mark] === true).map((mark) => [mark, true])) : {};
    const previous = out.at(-1);
    if (previous && sameMarks(previous, marks)) {
      previous.metin += run.metin;
    } else {
      out.push({ metin: run.metin, ...marks });
    }
  }
  return out;
}

/**
 * Belgeyi kapalı şemayla doğrular ve kanonik biçime çevirir: boş parçalar düşer, aynı biçimli ardışık parçalar
 * birleşir, metni olmayan bloklar düşer. Kanonik biçim idempotenttir; aynı içerik her zaman aynı JSON'u üretir.
 *
 * @param {unknown} document - Ham belge.
 * @param {{ sectionIds: string[] }} context - Belgede bulunması gereken bölüm kimlikleri (taslak sırasıyla).
 * @returns {object} Dondurulmuş kanonik belge.
 */
export function validateRichTextDocument(document, { sectionIds }) {
  closed(document, ROOT_KEYS, '$');
  if (document.sema !== RICH_TEXT_SCHEMA) throw new RichTextError('RICH_TEXT_VERSION', '$.sema');
  const sections = denseArray(document.bolumler, RICH_TEXT_LIMITS.maxSections, '$.bolumler');
  if (!Array.isArray(sectionIds) || sections.length !== sectionIds.length) throw new RichTextError('RICH_TEXT_SECTIONS', '$.bolumler');
  let totalChars = 0;
  const out = sections.map((section, sectionIndex) => {
    const path = `$.bolumler[${sectionIndex}]`;
    closed(section, SECTION_KEYS, path);
    if (typeof section.kimlik !== 'string' || !SECTION_ID.test(section.kimlik) || section.kimlik !== sectionIds[sectionIndex]) {
      throw new RichTextError('RICH_TEXT_SECTIONS', `${path}.kimlik`);
    }
    const blocks = denseArray(section.bloklar, RICH_TEXT_LIMITS.maxBlocksPerSection, `${path}.bloklar`).map((block, blockIndex) => {
      const blockPath = `${path}.bloklar[${blockIndex}]`;
      closed(block, BLOCK_KEYS, blockPath);
      if (!RICH_TEXT_BLOCK_TYPES.includes(block.tur)) throw new RichTextError('RICH_TEXT_SCHEMA', `${blockPath}.tur`);
      const runs = denseArray(block.parcalar, RICH_TEXT_LIMITS.maxRunsPerBlock, `${blockPath}.parcalar`).map((run, runIndex) => {
        const runPath = `${blockPath}.parcalar[${runIndex}]`;
        closed(run, RUN_KEYS, runPath);
        if (typeof run.metin !== 'string' || !isWellFormedReportText(run.metin) || FORBIDDEN_RUN_CHARS.test(run.metin)) {
          throw new RichTextError('RICH_TEXT_TEXT', `${runPath}.metin`);
        }
        for (const mark of RICH_TEXT_MARKS) {
          if (run[mark] !== undefined && run[mark] !== true) throw new RichTextError('RICH_TEXT_SCHEMA', `${runPath}.${mark}`);
        }
        return run;
      });
      const parcalar = canonicalRichTextRuns(runs, { allowMarks: block.tur !== 'alt_baslik' })
        .map((run) => ({ ...run, metin: run.metin.normalize('NFC') }));
      const text = parcalar.map((run) => run.metin).join('');
      const limit = block.tur === 'alt_baslik' ? RICH_TEXT_LIMITS.maxHeadingChars : RICH_TEXT_LIMITS.maxBlockChars;
      if (codePoints(text) > limit) throw new RichTextError('RICH_TEXT_LIMIT', blockPath);
      if (hasRenderableReportText(text)) totalChars += codePoints(text);
      return { tur: block.tur, parcalar };
    });
    let highlight = null;
    if (Object.hasOwn(section, 'one_cikan_tespit') && section.one_cikan_tespit !== undefined && section.one_cikan_tespit !== null) {
      if (section.kimlik !== HIGHLIGHT_SECTION) throw new RichTextError('RICH_TEXT_SCHEMA', `${path}.one_cikan_tespit`);
      const raw = section.one_cikan_tespit;
      if (typeof raw !== 'string' || !isWellFormedReportText(raw) || FORBIDDEN_RUN_CHARS.test(raw)) throw new RichTextError('RICH_TEXT_TEXT', `${path}.one_cikan_tespit`);
      const normalized = raw.normalize('NFC').trim();
      if (codePoints(normalized) > RICH_TEXT_LIMITS.maxHighlightChars) throw new RichTextError('RICH_TEXT_LIMIT', `${path}.one_cikan_tespit`);
      highlight = hasRenderableReportText(normalized) ? normalized : null;
      if (highlight) totalChars += codePoints(highlight);
    }
    return { kimlik: section.kimlik, bloklar: compactRichTextBlocks(blocks), one_cikan_tespit: highlight };
  });
  if (totalChars > RICH_TEXT_LIMITS.maxDocumentChars) throw new RichTextError('RICH_TEXT_LIMIT', '$');
  return deepFreeze({ sema: RICH_TEXT_SCHEMA, bolumler: out });
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** İddia alıntıları ve Türkçe arama için Unicode gövdesini eşitler. */
export function foldReportClaimText(text) {
  return text.normalize('NFC').toLocaleLowerCase('tr-TR').replaceAll('ς', 'σ').normalize('NFC');
}

const quantitySymbol = /^(?:[QRYZEPTGMkhdcmunpfazyrqµμ]?(?:m|g|s|A|K|mol|cd|rad|sr|Hz|N|Pa|J|W|Wh|C|V|F|Ω|S|Wb|T|H|lm|lx|Bq|Gy|Sv|kat|L|l|bar|b|B)|[KMGTPEZY]i[bB])(?:[²³])?$/iu;
const claimNumber = String.raw`\p{Nd}+(?:[.\p{Zs}]\p{Nd}{3}(?!\p{Nd}))*(?:,\p{Nd}+)?`;
const claimWord = String.raw`(?:\p{L}[\p{L}\p{M}]*|[㎡㎥])(?:[²³]|\^[23])?(?:\/\p{L}[\p{L}\p{M}]*[²³]?)*`;
const claimQuoteTokens = new RegExp(
  String.raw`(?<![\p{L}\p{M}\p{N}_.])(?<number>[-−]\p{Zs}*)?(?<percent>[%‰]\p{Zs}*)?(?<digits>${claimNumber})(?<suffix>\p{Zs}*[%‰])?|(?<word>${claimWord})|\s+`,
  'gu'
);

function normalizeClaimNumber(raw) {
  return raw.replace(/[.\s]/gu, '').replace(/^0+(?=\p{Nd})/u, '').replace(/(,\p{Nd}*?)0+$/u, '$1').replace(/,$/u, '');
}

function normalizeClaimUnit(raw) {
  return raw.normalize('NFC').replaceAll('㎡', 'm²').replaceAll('㎥', 'm³').replaceAll('^2', '²').replaceAll('^3', '³');
}

export function foldReportClaimQuotePart(text) {
  return foldReportClaimText(text).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/[‐‑‒–−]/gu, '-');
}

export function* reportClaimQuoteParts(text, { afterNumber = false } = {}) {
  let end = 0;
  let space = null;
  for (const { 0: raw, index, groups } of text.matchAll(claimQuoteTokens)) {
    if (index > end) {
      if (space) yield space;
      space = null;
      afterNumber = false;
      yield { text: text.slice(end, index), index: end };
    }
    const unit = groups.word && normalizeClaimUnit(raw);
    // Birim simgesinin harfleri ve bölüm işaretinin iki tarafı anlam taşır.
    const symbol = unit && (afterNumber || unit.includes('/')) && quantitySymbol.test(unit.split('/')[0]);
    if (space) yield symbol ? { ...space, normalized: '' } : space;
    space = null;
    if (groups.digits) {
      const sign = groups.number ? '-' : '';
      const percent = groups.percent?.trim() || groups.suffix?.trim() || '';
      yield { text: raw, index, normalized: sign + percent + normalizeClaimNumber(groups.digits) };
      afterNumber = !percent;
    } else if (groups.word) {
      yield { text: raw, index, normalized: symbol ? unit : undefined };
      afterNumber = false;
    } else {
      space = { text: raw, index, normalized: ' ' };
      if (/[\r\n\u2028\u2029]/u.test(raw)) afterNumber = false;
    }
    end = index + raw.length;
  }
  if (space) yield space;
  if (end < text.length) yield { text: text.slice(end), index: end };
}

export function normalizeReportClaimQuote(text, options) {
  return Array.from(reportClaimQuoteParts(text ?? '', options), ({ text: raw, normalized }) =>
    normalized ?? foldReportClaimQuotePart(raw)).join('').trim();
}

/** Bir sayı gövdesinin rakamlarının ya da ondalık ayırıcısının ortasında kalan aralık sınırı. */
export function splitsReportClaimNumber(left, right) {
  return (/\p{Nd}$/u.test(left) && /^[.,]?\p{Nd}/u.test(right))
    || (/\p{Nd}[.,]$/u.test(left) && /^\p{Nd}/u.test(right));
}

const claimWordCharacter = /[\p{L}\p{M}\p{N}_]/u;

export function reportClaimWordEdges(before, needle, after) {
  const characters = Array.from(needle);
  return (claimWordCharacter.test(characters[0] ?? '') && !claimWordCharacter.test(Array.from(before).at(-1) ?? '') ? 1 : 0)
    | (claimWordCharacter.test(characters.at(-1) ?? '') && !claimWordCharacter.test(Array.from(after)[0] ?? '') ? 2 : 0);
}

export function reportClaimStartsInside(before, needle) {
  return splitsReportClaimNumber(before, needle)
    || (/[-−%‰]$|\p{Nd}\/$/u.test(before) && /^\p{Nd}/u.test(needle))
    || (/\p{Nd}-$/u.test(before) && /^[-%‰]?\p{Nd}/u.test(needle));
}

export function reportClaimEndsInside(needle, after) {
  if (splitsReportClaimNumber(needle, after) || (/\p{Nd}$/u.test(needle) && /^(?:\/|-)[-%‰]?\p{Nd}/u.test(after))) return true;
  if (!/^(?:²|³|\/\p{L})/u.test(after)) return false;
  const characters = Array.from(needle);
  let index = characters.length - 1;
  while (index >= 0 && /[\p{L}\p{M}²³/]/u.test(characters[index])) index -= 1;
  if (!/\p{L}/u.test(characters[index + 1] ?? '')) return false;
  if (characters[index] === ' ') index -= 1;
  return /\p{Nd}/u.test(characters[index] ?? '');
}

/** Blok metnini (biçimsiz) döndürür. */
export function richTextBlockText(block) {
  return (block?.parcalar ?? []).map((run) => run.metin).join('');
}

/** Madde ve numaralı satırları okunur önekle, özgün blok sırasıyla döndürür. */
export function richTextSectionLines(section) {
  let number = 0;
  let previous = null;
  return (section?.bloklar ?? []).map((block) => {
    number = block.tur === 'numara' ? (previous === 'numara' ? number + 1 : 1) : 0;
    previous = block.tur;
    const text = richTextBlockText(block);
    if (block.tur === 'madde') return `• ${text}`;
    if (block.tur === 'numara') return `${number}. ${text}`;
    return text;
  });
}

export function richTextSectionText(section) {
  return richTextSectionLines(section).join('\n\n');
}

/** Bölümün sözcük sayısı (Türkçe metin için boşlukla ayrılmış sözcükler). */
export function richTextWordCount(section) {
  const text = [...(section?.bloklar ?? []).map(richTextBlockText), section?.one_cikan_tespit ?? ''].join(' ');
  const words = text.trim().split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word));
  return words.length;
}

/** Bölümün kanonik JSON gösterimi (eşitlik denetimi ve inceleme bağı için; anahtar sırası sabittir). */
export function richTextSectionKey(section) {
  return JSON.stringify({
    kimlik: section?.kimlik ?? null,
    bloklar: (section?.bloklar ?? []).map((block) => ({
      tur: block.tur,
      parcalar: block.parcalar.map((run) => ({ metin: run.metin, ...Object.fromEntries(RICH_TEXT_MARKS.filter((mark) => run[mark]).map((mark) => [mark, true])) }))
    })),
    one_cikan_tespit: section?.one_cikan_tespit ?? null
  });
}

/**
 * Doğrulanmış yazar taslağını (ya da daha önce düzenlenmiş taslağı) düzenleyici gösterimine çevirir.
 * Model düzyazısı aynen korunur; yalnızca paragraf içi satır sonları blok içinde boşluğa dönüşür. Birden çok
 * paragraflı Öncelikler bölümü, belge üreticisinin şablon davranışıyla aynı biçimde madde imli liste olur.
 */
export function draftToRichTextDocument(draft) {
  const bolumler = (draft?.bolumler ?? []).map((section) => {
    const paragraphs = section.paragraflar ?? [];
    const asList = section.kimlik === 'oncelikler' && paragraphs.length >= 2 && paragraphs.every((paragraph) => !paragraph.bicim);
    const bloklar = paragraphs.map((paragraph) => {
      if (paragraph.bicim) {
        return {
          tur: paragraph.bicim.blok,
          parcalar: paragraph.bicim.parcalar.map((run) => ({ ...run }))
        };
      }
      return { tur: asList ? 'madde' : 'paragraf', parcalar: [{ metin: sanitizeRichTextInput(paragraph.metin) }] };
    });
    return {
      kimlik: section.kimlik,
      bloklar,
      one_cikan_tespit: section.one_cikan_tespit?.metin ? sanitizeRichTextInput(section.one_cikan_tespit.metin).trim() : null
    };
  });
  return validateRichTextDocument({ sema: RICH_TEXT_SCHEMA, bolumler }, { sectionIds: bolumler.map((section) => section.kimlik) });
}

/** Kanonik blokları belge üreticisinin taslak paragraflarına çevirir (düz metin + `bicim`). */
export function richTextBlocksToDraftParagraphs(blocks) {
  return blocks.map((block) => Object.freeze({
    metin: richTextBlockText(block),
    kanitlar: Object.freeze([]),
    bicim: Object.freeze({
      blok: block.tur,
      parcalar: Object.freeze(block.parcalar.map((run) => Object.freeze({ ...run })))
    })
  }));
}

/**
 * İki bölüm metni arasında sözcük düzeyinde fark (inceleme ve düzeltme karşılaştırması için). Uzun metinlerde
 * en çok `maxTokens` sözcük karşılaştırılır; aşılırsa `kesildi: true` döner ve fark bütün metin değişimi sayılır.
 */
export function wordDiff(before, after, { maxTokens = 1600 } = {}) {
  const left = String(before ?? '');
  const right = String(after ?? '');
  if (left === right) return { parcalar: left ? [{ tur: 'ayni', metin: left }] : [], kesildi: false };
  const tokenize = (text) => {
    let end = 0;
    const words = Array.from(text.matchAll(/\S+/gu), ({ 0: word, index }) => {
      const leading = text.slice(end, index);
      end = index + word.length;
      return { word, leading };
    });
    return { words, trailing: text.slice(end) };
  };
  const { words: a, trailing: trailingA } = tokenize(left);
  const { words: b, trailing: trailingB } = tokenize(right);
  if (a.length > maxTokens || b.length > maxTokens) {
    return { parcalar: [{ tur: 'silinen', metin: left }, { tur: 'eklenen', metin: right }], kesildi: true };
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint16Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] = a[i].word === b[j].word ? table[(i + 1) * cols + j + 1] + 1 : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }
  const parts = [];
  const push = (tur, metin) => {
    if (!metin) return;
    const previous = parts.at(-1);
    if (previous?.tur === tur) previous.metin += metin;
    else parts.push({ tur, metin });
  };
  const spaces = (oldSpace, newSpace) => {
    if (oldSpace === newSpace) push('ayni', oldSpace);
    else {
      push('silinen', oldSpace);
      push('eklenen', newSpace);
    }
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].word === b[j].word) {
      spaces(a[i].leading, b[j].leading);
      push('ayni', a[i].word);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      push('silinen', a[i].leading + a[i].word);
      i += 1;
    } else {
      push('eklenen', b[j].leading + b[j].word);
      j += 1;
    }
  }
  for (const { leading, word } of a.slice(i)) push('silinen', leading + word);
  for (const { leading, word } of b.slice(j)) push('eklenen', leading + word);
  spaces(trailingA, trailingB);
  return { parcalar: parts, kesildi: false };
}
