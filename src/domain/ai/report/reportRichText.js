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
const SECTION_KEYS = ['kimlik', 'bloklar', 'one_cikan_tespit', 'bilesenler'];

/**
 * 4I-E4A bileşen düzeni: bölümün serbest bileşenlerinin yönetici tarafından belirlenen sırası ve yeri. Alan yoksa
 * varsayılan düzen geçerlidir (taslak bileşenleri anlatıdan sonra). Girdi kapalı ve sınırlıdır; değer taşımaz. Sunucu
 * bileşen yükünü her zaman yetkili taslak bileşeninden ya da yetkili ölçülerden kendisi kurar.
 */
export const RICH_TEXT_LAYOUT_TYPES = Object.freeze(['alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']);
export const RICH_TEXT_LAYOUT_SOURCES = Object.freeze(['taslak', 'olcu', 'yonetici']);
export const RICH_TEXT_LAYOUT_LIMITS = Object.freeze({ perSection: 12, measures: 12, titleChars: 160, calloutChars: 600, ordinal: 99 });
const LAYOUT_ENTRY_KEYS = ['kimlik', 'konum', 'kaynak', 'baslik', 'cizim', 'boyut'];
// Bileşen sözleşmesindeki `REPORT_CHART_KINDS` ve `REPORT_CHART_SIZES` ile aynıdır (döngüsel içe aktarmayı önlemek
// için burada yinelenir; eşitliği sınama korur).
export const RICH_TEXT_LAYOUT_CHART_KINDS = Object.freeze([
  'cubuk', 'yatay_cubuk', 'cizgi', 'pasta', 'halka',
  'yigilmis_cubuk', 'yigilmis_yatay_cubuk', 'yuzde_yigilmis_cubuk', 'yuzde_yigilmis_yatay_cubuk', 'yigilmis_alan', 'zaman_cizelgesi'
]);
export const RICH_TEXT_LAYOUT_CHART_SIZES = Object.freeze(['kompakt', 'standart', 'tam']);
const LAYOUT_CHART_KINDS = RICH_TEXT_LAYOUT_CHART_KINDS;
const LAYOUT_CALLOUT_KINDS = Object.freeze(['tespit', 'risk', 'karar_ihtiyaci', 'bilgi']);
const LAYOUT_LIST_BLOCKS = new Set(['madde', 'numara']);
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
export function compactRichTextBlocks(blocks, onKeep) {
  const kept = [];
  let separator = null;
  for (const block of blocks) {
    if (!hasRenderableReportText(richTextBlockText(block))) {
      if (block.tur === 'paragraf') separator ??= block;
      continue;
    }
    if (separator && kept.at(-1)?.tur === 'numara' && block.tur === 'numara') {
      onKeep?.(separator);
      kept.push({ tur: 'paragraf', parcalar: [] });
    }
    onKeep?.(block);
    kept.push(block);
    separator = null;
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
 * @param {{ sectionIds: string[], movableSectionIds?: string[]|null }} context - Belgede bulunması gereken bölüm
 *   kimlikleri (taslak sırasıyla) ve birbirleriyle yer değiştirebilen bölümler.
 * @returns {object} Dondurulmuş kanonik belge.
 */
export function validateRichTextDocument(document, { sectionIds, movableSectionIds = null, originals = null }) {
  closed(document, ROOT_KEYS, '$');
  if (document.sema !== RICH_TEXT_SCHEMA) throw new RichTextError('RICH_TEXT_VERSION', '$.sema');
  const sections = denseArray(document.bolumler, RICH_TEXT_LIMITS.maxSections, '$.bolumler');
  if (!Array.isArray(sectionIds) || sections.length !== sectionIds.length) throw new RichTextError('RICH_TEXT_SECTIONS', '$.bolumler');
  // 4I-E4A: taşınabilir bölümler (özel yapıda açılış ile kapanış arası) yalnızca birbirleriyle yer değiştirir.
  const movable = new Set(Array.isArray(movableSectionIds) ? movableSectionIds.filter((id) => sectionIds.includes(id)) : []);
  const seenSections = new Set();
  const out = sections.map((section, sectionIndex) => {
    const path = `$.bolumler[${sectionIndex}]`;
    closed(section, SECTION_KEYS, path);
    const expected = sectionIds[sectionIndex];
    if (typeof section.kimlik !== 'string' || !SECTION_ID.test(section.kimlik) || seenSections.has(section.kimlik)
      || (section.kimlik !== expected && !(movable.has(section.kimlik) && movable.has(expected)))) {
      throw new RichTextError('RICH_TEXT_SECTIONS', `${path}.kimlik`);
    }
    seenSections.add(section.kimlik);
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
    }
    const bloklar = compactRichTextBlocks(blocks);
    if (!Object.hasOwn(section, 'bilesenler') || section.bilesenler === undefined) return { kimlik: section.kimlik, bloklar, one_cikan_tespit: highlight };
    const bilesenler = validateRichTextLayout(section.bilesenler, section.kimlik, bloklar, `${path}.bilesenler`);
    if (bilesenler.length && !bloklar.length) throw new RichTextError('RICH_TEXT_LAYOUT', path);
    if (!layoutHeadingsValid(bilesenler, bloklar)) throw new RichTextError('RICH_TEXT_LAYOUT', path);
    return { kimlik: section.kimlik, bloklar, one_cikan_tespit: highlight, bilesenler };
  });
  const ids = new Set();
  const drafts = new Set();
  for (const [index, section] of out.entries()) {
    if (!section.bilesenler) {
      if (!section.bloklar.length) continue;
      const original = originals?.get(section.kimlik) ?? [];
      for (const component of original) {
        if (ids.has(component.kimlik) || drafts.has(component.kimlik)) throw new RichTextError('RICH_TEXT_LAYOUT', `$.bolumler[${index}].bilesenler`);
        ids.add(component.kimlik);
        drafts.add(component.kimlik);
      }
      continue;
    }
    for (const entry of section.bilesenler) {
      // Kimlik belgede tektir; bir taslak bileşeni en çok bir kez yerleşir (içerik çoğaltılmaz).
      if (ids.has(entry.kimlik)) throw new RichTextError('RICH_TEXT_LAYOUT', `$.bolumler[${index}].bilesenler`);
      ids.add(entry.kimlik);
      if (entry.kaynak.tur !== 'taslak') continue;
      if (drafts.has(entry.kaynak.bilesen)) throw new RichTextError('RICH_TEXT_LAYOUT', `$.bolumler[${index}].bilesenler`);
      drafts.add(entry.kaynak.bilesen);
    }
  }
  if (richTextDocumentChars(out) > RICH_TEXT_LIMITS.maxDocumentChars) throw new RichTextError('RICH_TEXT_LIMIT', '$');
  return deepFreeze({ sema: RICH_TEXT_SCHEMA, bolumler: out });
}

/** `<bolum>:<tur>.<n>` kimliğini dize işlemleriyle ayrıştırır; biçim dışı kimlik `null` döner. */
export function parseRichTextLayoutId(id) {
  if (typeof id !== 'string' || id.length > 80) return null;
  const colon = id.indexOf(':');
  const dot = id.lastIndexOf('.');
  if (colon < 1 || dot < colon + 2 || id.indexOf(':', colon + 1) !== -1) return null;
  const bolum = id.slice(0, colon);
  const tur = id.slice(colon + 1, dot);
  const digits = id.slice(dot + 1);
  const numara = Number(digits);
  if (!SECTION_ID.test(bolum) || !RICH_TEXT_LAYOUT_TYPES.includes(tur) || !Number.isSafeInteger(numara)
    || numara < 1 || numara > RICH_TEXT_LAYOUT_LIMITS.ordinal || String(numara) !== digits) return null;
  return { bolum, tur, numara };
}

export function layoutHeadingsValid(entries, blocks) {
  // Numaralandırmayı yeniden başlatan boş paragraf, başlık gövdesi değildir.
  let previous = null;
  let index = 0;
  for (let position = 0; position <= blocks.length; position += 1) {
    while (index < entries.length && entries[index].konum === position) {
      const heading = parseRichTextLayoutId(entries[index++].kimlik)?.tur === 'alt_baslik';
      if (heading && previous) return false;
      previous = heading ? 'bilesen' : null;
    }
    const block = blocks[position];
    if (!block || block.parcalar?.length === 0) continue;
    if (block.tur === 'alt_baslik' && previous === 'bilesen') return false;
    previous = block.tur === 'alt_baslik' ? 'anlati' : null;
  }
  return index === entries.length && previous !== 'bilesen';
}

const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** Kayıttaki adın bileşen metni kurallarına uyan tek satırlık yazımı; anlam taşımayan görünmez karakterler atılır, görünür karakter kalmazsa boştur. */
export function visibleReportText(value) {
  const visible = [...sanitizeRichTextInput(value)].filter((char) => !IGNORABLE.test(char)).join('');
  const text = visible.split(' ').filter(Boolean).join(' ').normalize('NFC').trim();
  return hasRenderableReportText(text) ? text : '';
}

export function validComponentText(value) {
  return typeof value === 'string' && isWellFormedReportText(value) && !FORBIDDEN_RUN_CHARS.test(value)
    && !IGNORABLE.test(value) && hasRenderableReportText(value.trim());
}

function layoutText(value, limit, path) {
  if (!validComponentText(value)) throw new RichTextError('RICH_TEXT_TEXT', path);
  const normalized = value.normalize('NFC').trim();
  if (codePoints(normalized) > limit) throw new RichTextError('RICH_TEXT_LIMIT', path);
  return normalized;
}

function layoutSource(raw, path) {
  if (!isPlainObject(raw) || !RICH_TEXT_LAYOUT_SOURCES.includes(raw.tur)) throw new RichTextError('RICH_TEXT_LAYOUT', path);
  if (raw.tur === 'taslak') {
    closed(raw, ['tur', 'bilesen'], path);
    if (!parseRichTextLayoutId(raw.bilesen)) throw new RichTextError('RICH_TEXT_LAYOUT', `${path}.bilesen`);
    return { tur: 'taslak', bilesen: raw.bilesen };
  }
  if (raw.tur === 'olcu') {
    closed(raw, ['tur', 'olculer'], path);
    const refs = denseArray(raw.olculer, RICH_TEXT_LAYOUT_LIMITS.measures, `${path}.olculer`);
    if (!refs.length || refs.some((ref) => typeof ref !== 'string' || ref.length > 16 || !(ref[0] === 'E' || ref[0] === 'F')
      || !(ref.length > 1 && ref[1] !== '0' && [...ref.slice(1)].every((char) => char >= '0' && char <= '9')))
      || new Set(refs).size !== refs.length) throw new RichTextError('RICH_TEXT_LAYOUT', `${path}.olculer`);
    return { tur: 'olcu', olculer: [...refs] };
  }
  closed(raw, ['tur', 'nitelik', 'metin'], path);
  if (!LAYOUT_CALLOUT_KINDS.includes(raw.nitelik)) throw new RichTextError('RICH_TEXT_LAYOUT', `${path}.nitelik`);
  return { tur: 'yonetici', nitelik: raw.nitelik, metin: layoutText(raw.metin, RICH_TEXT_LAYOUT_LIMITS.calloutChars, `${path}.metin`) };
}

/** Konum, iki madde ya da iki numaralı satır arasına düşerek listeyi bölemez. */
export function richTextLayoutPositionValid(blocks, position) {
  if (!Number.isSafeInteger(position) || position < 0 || position > blocks.length) return false;
  if (position === 0 || position === blocks.length) return true;
  const before = blocks[position - 1].tur;
  return !(LAYOUT_LIST_BLOCKS.has(before) && before === blocks[position].tur);
}

/**
 * Bölüm düzenini kapalı şemayla doğrular: kimlik bölüme aittir ve türü kimlikte taşınır, konum kanonik anlatı
 * bloklarından kaç tanesinden sonra gelindiğidir (artmayan sıra yok, liste bölünmez), kaynak türü kapalı kümedir.
 */
export function validateRichTextLayout(raw, sectionId, blocks, path = '$.bilesenler') {
  const entries = denseArray(raw, RICH_TEXT_LAYOUT_LIMITS.perSection, path);
  let previous = 0;
  return entries.map((entry, index) => {
    const at = `${path}[${index}]`;
    closed(entry, LAYOUT_ENTRY_KEYS, at);
    const id = parseRichTextLayoutId(entry.kimlik);
    if (!id || id.bolum !== sectionId) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.kimlik`);
    if (!richTextLayoutPositionValid(blocks, entry.konum) || entry.konum < previous) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.konum`);
    previous = entry.konum;
    const kaynak = layoutSource(entry.kaynak, `${at}.kaynak`);
    if (kaynak.tur === 'yonetici' && id.tur !== 'vurgu_kutusu') throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.kaynak`);
    if (kaynak.tur === 'olcu' && !['tablo', 'gosterge_karti', 'grafik'].includes(id.tur)) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.kaynak`);
    const baslik = entry.baslik == null ? null : layoutText(entry.baslik, RICH_TEXT_LAYOUT_LIMITS.titleChars, `${at}.baslik`);
    if (baslik !== null && !['tablo', 'grafik'].includes(id.tur)) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.baslik`);
    const cizim = entry.cizim ?? null;
    if (cizim !== null && (id.tur !== 'grafik' || !LAYOUT_CHART_KINDS.includes(cizim))) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.cizim`);
    // Son kabul kapısı: grafik boyutu yönetici tercihidir; alan yoksa "Otomatik"tir ve düzen anahtarı değişmez.
    const boyut = entry.boyut ?? null;
    if (boyut !== null && (id.tur !== 'grafik' || !RICH_TEXT_LAYOUT_CHART_SIZES.includes(boyut))) throw new RichTextError('RICH_TEXT_LAYOUT', `${at}.boyut`);
    return { kimlik: entry.kimlik, konum: entry.konum, kaynak, baslik, cizim, ...(boyut ? { boyut } : {}) };
  });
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

/** Alıntı, bitişik harf, işaret veya sayı dizisinin ortasında başlayıp bitmez. */
export function reportClaimQuoteBoundaries(text, from, to) {
  const interior = /(?<=[\p{L}\p{M}\p{N}_])(?=[\p{L}\p{M}\p{N}_])|(?<=\p{Nd}[.,])(?=\p{Nd})|(?<=\p{Nd})(?=[.,]\p{Nd})/uy;
  interior.lastIndex = from;
  if (interior.test(text)) return false;
  interior.lastIndex = to;
  return !interior.test(text);
}

/** Blok metnini (biçimsiz) döndürür. */
export function richTextBlockText(block) {
  return (block?.parcalar ?? []).map((run) => run.metin).join('');
}

export function hasRichTextBody(section) {
  return section.bloklar.some((block) => block.tur !== 'alt_baslik' && hasRenderableReportText(richTextBlockText(block)));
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

/** Kanonik belgede karakter kotasına giren metinler. */
export function richTextDocumentChars(sections) {
  let total = 0;
  for (const section of sections) {
    for (const block of section.bloklar) total += codePoints(richTextBlockText(block));
    if (section.one_cikan_tespit) total += codePoints(section.one_cikan_tespit);
    for (const entry of section.bilesenler ?? []) {
      if (entry.kaynak.tur === 'yonetici') total += codePoints(entry.kaynak.metin);
    }
  }
  return total;
}

/** Bölümün sözcük sayısı (Türkçe metin için boşlukla ayrılmış sözcükler). */
export function richTextWordCount(section) {
  const text = [...(section?.bloklar ?? []).map(richTextBlockText), section?.one_cikan_tespit ?? ''].join(' ');
  const words = text.trim().split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word));
  return words.length;
}

function narrativeProjection(section) {
  return {
    kimlik: section?.kimlik ?? null,
    bloklar: (section?.bloklar ?? []).map((block) => ({
      tur: block.tur,
      parcalar: block.parcalar.map((run) => ({ metin: run.metin, ...Object.fromEntries(RICH_TEXT_MARKS.filter((mark) => run[mark]).map((mark) => [mark, true])) }))
    })),
    one_cikan_tespit: section?.one_cikan_tespit ?? null
  };
}

/**
 * Bölümün kanonik JSON gösterimi (eşitlik denetimi ve inceleme bağı için; anahtar sırası sabittir). Açık bileşen
 * düzeni varsa anahtara girer: yerleşim değişikliği de incelemeyi ve onayı düşürür. Düzensiz bölümün anahtarı
 * 4I-E4A öncesiyle bayt düzeyinde aynıdır.
 */
export function richTextSectionKey(section) {
  const projection = narrativeProjection(section);
  if (!Array.isArray(section?.bilesenler)) return JSON.stringify(projection);
  return JSON.stringify({
    ...projection,
    bilesenler: section.bilesenler.map((entry) => ({
      kimlik: entry.kimlik, konum: entry.konum, kaynak: entry.kaynak, baslik: entry.baslik ?? null, cizim: entry.cizim ?? null, ...(entry.boyut ? { boyut: entry.boyut } : {})
    }))
  });
}

/** Yalnızca anlatının (bloklar ve öne çıkan tespit) anahtarı; yerleşim değişikliği yazar beyanlarını düşürmez. */
export function richTextNarrativeKey(section) {
  return JSON.stringify(narrativeProjection(section));
}

/**
 * Doğrulanmış yazar taslağını (ya da daha önce düzenlenmiş taslağı) düzenleyici gösterimine çevirir.
 * Model düzyazısı aynen korunur; yalnızca paragraf içi satır sonları blok içinde boşluğa dönüşür. Birden çok
 * paragraflı Öncelikler bölümü, belge üreticisinin şablon davranışıyla aynı biçimde madde imli liste olur. Bileşenli
 * raporda liste ayrı bileşendir; düzyazı paragraf kalır.
 */
export function draftToRichTextDocument(draft) {
  const bolumler = (draft?.bolumler ?? []).map((section) => {
    const paragraphs = section.paragraflar ?? [];
    const asList = section.kimlik === 'oncelikler' && !section.bilesenler && paragraphs.length >= 2 && paragraphs.every((paragraph) => !paragraph.bicim);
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
