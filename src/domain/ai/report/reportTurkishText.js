/**
 * Bilgin Aşama 4I-C — Türkçe düzyazı için küçük, sınırlı ve saf metin yardımcıları.
 *
 * Bu modül Türkçeyi "anlamaya" çalışmaz; yalnızca kararlı biçimleri belirlenimci olarak işler:
 *   - Unicode NFC + `tr-TR` küçük harf katlaması (I/İ/ı/i) ve kesme işareti/boşluk birleştirmesi,
 *   - kaynak sıralı sözcük belirteçleri ve kapalı çekim eki zinciriyle sınırlı ad eşlemesi
 *     (yalnızca kimlik/güvenlik kapıları için; adlardan dinamik düzenli ifade kurulmaz),
 *   - cümle bölme, Türkçe rakam biçimleri ve kararlı tarih biçimleri.
 * Olumsuzluk, kip, serbest sözcük dizimi, eşanlamlılar, sayı sözcükleri ve bağlamsal gönderim bilinçli
 * olarak yorumlanmaz; bu ilişkiler zorunlu bağımsız anlamsal denetimin sorumluluğundadır.
 */

const APOSTROPHE_CHARS = /[’‘ʼ`']/gu;
const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const MAX_SUFFIX_CHARS = 10;
const MAX_SUFFIX_DEPTH = 4;

/**
 * Kapalı Türkçe çekim eki biçimleri (karşılaştırma anahtarında ı → i). Yapım ekleri bilinçli olarak yoktur:
 * `Alfa` ↔ `Alfatek` gibi farklı adlar eşleşmez.
 */
const SUFFIX_MORPHEMES = Object.freeze([
  'ler', 'lar', 'leri', 'lari', 'imiz', 'umuz', 'ümüz', 'iniz', 'unuz', 'ünüz', 'miz', 'niz',
  'im', 'um', 'üm', 'in', 'un', 'ün', 'si', 'su', 'sü', 'i', 'u', 'ü',
  'nden', 'ndan', 'nde', 'nda', 'den', 'dan', 'ten', 'tan', 'de', 'da', 'te', 'ta',
  'nin', 'nun', 'nün', 'yle', 'yla', 'le', 'la', 'ye', 'ya', 'ne', 'na', 'e', 'a',
  'yi', 'yu', 'yü', 'ni', 'nu', 'nü', 'ki', 'dir', 'dur', 'dür', 'tir', 'tur', 'tür'
]);

/** Cümle sonu sayılmayan kısaltmalar. */
const ABBREVIATIONS = new Set(['vb', 'vs', 'ör', 'dr', 'prof', 'doç', 'müh', 'no', 'bkz', 'sf', 'vd']);

const MONTHS = Object.freeze(['ocak', 'şubat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasim', 'aralik']);

/**
 * Karşılaştırma anahtarı: NFC + `tr-TR` küçük harf (I→ı, İ→i) + ı→i + kesme işareti ve Unicode boşluk birleştirmesi.
 * Dört I biçimi tek tabana iner; böylece Türkçe yazım ile ASCII kısaltma yazımı (`EMI` ↔ `emi`, `IŞIK` ↔ `ışık`)
 * eşleşir. ç/ğ/ö/ş/ü korunur; metin ASCII'ye çevrilmez. Yalnızca karşılaştırmada kullanılır, düzyazıyı değiştirmez.
 */
export function foldTurkish(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/gu, 'i')
    .replace(APOSTROPHE_CHARS, "'")
    .replace(/\s+/gu, ' ');
}

/**
 * Karşılaştırma biçimi: katlama + bölünmez/ince boşlukla gruplanmış binliklerin Türkçe nokta ayırıcıya
 * çevrilmesi (`1 250` → `1.250`). Düz boşluk belirsiz olduğundan birleştirilmez.
 */
export function normalizeTurkishText(text) {
  return foldTurkish(String(text ?? '').replace(/(?<=\d)[   ](?=\d{3}(?!\d))/gu, '.'));
}

/** Metni katlanmış sözcük belirteçlerine ayırır; `stem` kesme işaretinden önceki kısımdır. */
export function tokenizeTurkish(text) {
  const tokens = [];
  for (const match of String(text ?? '').normalize('NFC').replace(APOSTROPHE_CHARS, "'").matchAll(TOKEN_PATTERN)) {
    const raw = match[0];
    const norm = foldTurkish(raw);
    const apostrophe = norm.indexOf("'");
    tokens.push({
      raw,
      norm,
      stem: apostrophe >= 0 ? norm.slice(0, apostrophe) : norm,
      suffix: apostrophe >= 0 ? norm.slice(apostrophe + 1).replace(/'/gu, '') : '',
      upper: raw[0] !== raw[0].toLocaleLowerCase('tr-TR')
    });
  }
  return tokens;
}

/** Kalan metnin yalnızca kapalı çekim eki biçimlerinden oluşup oluşmadığını sınırlı derinlikte denetler. */
function isTurkishSuffixChain(rest, depth = 0) {
  if (rest === '') return true;
  if (typeof rest !== 'string' || rest.length > MAX_SUFFIX_CHARS || depth >= MAX_SUFFIX_DEPTH) return false;
  return SUFFIX_MORPHEMES.some((m) => rest.startsWith(m) && isTurkishSuffixChain(rest.slice(m.length), depth + 1));
}

/** Belirtecin verilen katlanmış köke eşit ya da kök + kapalı çekim eki zinciri olup olmadığını sınar. */
export function tokenMatchesStem(token, stem) {
  if (!token || !stem) return false;
  if (token.stem === stem && isTurkishSuffixChain(token.suffix)) return true;
  const norm = token.norm.replace(/'/gu, '');
  return norm.startsWith(stem) && isTurkishSuffixChain(norm.slice(stem.length));
}

/** Ad metnini eşleşme için katlanmış belirteç dizisine çevirir. */
export function phraseTokens(text) {
  return tokenizeTurkish(text).map((token) => token.norm.replace(/'/gu, ''));
}

/**
 * `tokens[index]` konumundan başlayan dizinin ada uyup uymadığını sınar: son belirteç dışındakiler birebir,
 * son belirteç kök + çekim eki olarak eşleşir. Eşleşen belirteç sayısını (yoksa 0) döndürür.
 */
export function matchPhraseAt(tokens, index, phrase) {
  if (!phrase.length || index + phrase.length > tokens.length) return 0;
  for (let k = 0; k < phrase.length - 1; k += 1) {
    if (tokens[index + k].norm.replace(/'/gu, '') !== phrase[k]) return 0;
  }
  return tokenMatchesStem(tokens[index + phrase.length - 1], phrase.at(-1)) ? phrase.length : 0;
}

/** Belirteç dizisinde adın herhangi bir konumda geçip geçmediğini döndürür. */
export function containsPhrase(tokens, phrase, { requireUpperForSingle = false } = {}) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (matchPhraseAt(tokens, i, phrase) && (!requireUpperForSingle || phrase.length > 1 || tokens[i].upper)) return true;
  }
  return false;
}

/**
 * Türkçe paragrafı tarih (`04.11.2026`), binlik (`1.250`) ve kısaltmalara (`vb.`) zarar vermeden cümlelere böler.
 * Her cümle 1'den başlayan `index` taşır.
 */
export function splitTurkishSentences(text) {
  const source = String(text ?? '');
  if (!source.trim()) return [];
  const sentences = [];
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;
    const prev = source[i - 1] ?? '';
    const next = source[i + 1] ?? '';
    if (ch === '.' && /\d/u.test(prev) && /\d/u.test(next)) continue;
    // Sıra sayısı (`4. çeyrek`) küçük harfle devam ediyorsa bölünmez.
    if (ch === '.' && /\d/u.test(prev) && /\s/u.test(next) && /^\p{Ll}/u.test(source.slice(i + 1).trimStart())) continue;
    if (ch === '.') {
      const word = /(\p{L}+)$/u.exec(source.slice(start, i));
      if (word && ABBREVIATIONS.has(word[1].toLocaleLowerCase('tr-TR'))) continue;
    }
    let end = i + 1;
    while (end < source.length && /[»”"')]/u.test(source[end])) end += 1;
    if (end < source.length && !/\s/u.test(source[end])) continue;
    const chunk = source.slice(start, end).trim();
    if (chunk) sentences.push({ index: sentences.length + 1, text: chunk });
    start = end;
    while (start < source.length && /\s/u.test(source[start])) start += 1;
    i = Math.max(i, start - 1);
  }
  const tail = source.slice(start).trim();
  if (tail) sentences.push({ index: sentences.length + 1, text: tail });
  return sentences;
}

/**
 * Türkçe rakam biçimlerini (`1.250`, `1.250,75`, `3,5`, `−12`) güvenli sayıya çevirir. Sonlu olmayan ya da güvenli
 * tamsayı aralığını aşan değerler çözülmemiş sayılır (`null`).
 */
export function parseTurkishNumber(raw) {
  const normalized = String(raw ?? '').trim().replace(/^[−–]/u, '-').replace(/^\+/u, '');
  let value = null;
  if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/u.test(normalized)) value = Number(normalized.replace(/\./gu, '').replace(',', '.'));
  else if (/^-?\d+(?:,\d+)?$/u.test(normalized)) value = Number(normalized.replace(',', '.'));
  if (value === null || !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return null;
  return value;
}

function isValidGregorianDate(y, m, d) {
  if (!Number.isSafeInteger(y) || !Number.isSafeInteger(m) || !Number.isSafeInteger(d) || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function dayToken(y, m, d) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function mask(chars, start, end) {
  for (let i = Math.max(0, start); i < Math.min(chars.length, end); i += 1) chars[i] = ' ';
}

/** Katlanmış metindeki literal ad geçişlerini dinamik düzenli ifade kurmadan, sözcük sınırıyla maskeler. */
function maskLiteral(chars, literal) {
  const text = chars.join('');
  let from = 0;
  while (from <= text.length - literal.length) {
    const at = text.indexOf(literal, from);
    if (at < 0) break;
    if (!WORD_CHAR.test(text[at - 1] ?? '') && !WORD_CHAR.test(text[at + literal.length] ?? '')) mask(chars, at, at + literal.length);
    from = at + literal.length;
  }
}

function consume(chars, regex, handler) {
  for (const m of chars.join('').matchAll(regex)) {
    handler(m);
    mask(chars, m.index, m.index + m[0].length);
  }
}

/**
 * Kararlı tarih biçimlerini ayrıştırır: ISO (`2026-11-04`), sayısal (`04.11.2026`, `4/11/2026`) ve ay adlı
 * (`4 Kasım 2026`, `4–6 Kasım`, `10 ile 13 Kasım`, `4 Kasım'da`). Yılsız tarih `resolveYear(ay, gün)` ile çözülür. Diğer biçimler
 * (yılsız sayısal, günsüz ay, göreli ifadeler) yorumlanmaz.
 *
 * @returns {{ valid: string[], invalid: string[], masked: string[] }} Geçerli/geçersiz günler ve maskelenmiş karakterler.
 */
export function extractTurkishDates(text, { defaultYear = 2026, resolveYear = null, chars = null } = {}) {
  const working = chars ?? normalizeTurkishText(text).split('');
  const valid = new Set();
  const invalid = new Set();
  const add = (y, m, d) => {
    const token = dayToken(y, m, d);
    (isValidGregorianDate(y, m, d) ? valid : invalid).add(token);
  };
  const yearFor = (month, day) => {
    const resolved = typeof resolveYear === 'function' ? resolveYear(month, day) : null;
    return Number.isSafeInteger(resolved) ? resolved : defaultYear;
  };
  consume(working, /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (m) => add(Number(m[1]), Number(m[2]), Number(m[3])));
  consume(working, /(?<!\d)(\d{1,2})([./])(\d{1,2})\2(\d{4})(?!\d)/gu, (m) => add(Number(m[4]), Number(m[3]), Number(m[1])));
  consume(
    working,
    /(?<![\d.,%])((?:\d{1,2}\s*(?:,|ve|ile|[–—−-])\s*){0,6})(\d{1,2})\s+(ocak|şubat|mart|nisan|mayis|haziran|temmuz|ağustos|eylül|ekim|kasim|aralik)(?:\s+(\d{4})(?!\d))?(?!\p{L})/gu,
    (m) => {
      const month = MONTHS.indexOf(m[3]) + 1;
      for (const day of [...m[1].matchAll(/\d{1,2}/gu)].map((d) => Number(d[0])).concat(Number(m[2]))) add(m[4] ? Number(m[4]) : yearFor(month, day), month, day);
    }
  );
  return { valid: [...valid], invalid: [...invalid], masked: working };
}

/**
 * Düzyazıdaki rakamla yazılmış nicelikleri çıkarır. Tarihler, saatler (`14:00`), Şekil/Tablo numaraları,
 * proje/görev kodları, sıra sayıları (`4. çeyrek`), noktalı sürüm/kısa tarih biçimleri (`2.4`, `04.11`), yıllar ve
 * rakam içeren yetkili adlar sayılmaz; harfe bitişik rakam (`60km`, `12abc`) birim/kimlik sayılır, nicelik değildir.
 * Her nicelik, kendisinden önceki (`onceki`) ve sonraki (`sonraki`) maskelenmiş katlanmış metinle döner; ölçü çerçevesi
 * bu yapısal bilgiyle sınanır.
 *
 * @returns {{ value: number, percent: boolean, display: string, onceki: string, sonraki: string }[]} Nicelikler.
 */
export function extractTurkishQuantities(text, { maskLiterals = [], defaultYear = 2026, resolveYear = null } = {}) {
  const working = normalizeTurkishText(text).split('');
  for (const literal of maskLiterals) if (typeof literal === 'string' && literal.length >= 2) maskLiteral(working, literal);
  extractTurkishDates(null, { defaultYear, resolveYear, chars: working });
  consume(working, /(?<!\d)\d{1,2}:\d{2}(?!\d)/gu, () => {});
  consume(working, /(?<![\p{L}\d])(?:şekil|tablo)\s+\d+/gu, () => {});
  consume(working, /(?<![\p{L}\p{N}])(?:prj|t)-[\p{L}\p{N}_-]+/gu, () => {});
  consume(working, /(?<![\d.,])\d+\.(?=\s+\p{Ll})/gu, () => {});
  consume(working, /(?<![\d.,])\d+\.\d{1,2}(?![\d.,])/gu, () => {});
  consume(working, /(?<![\d.,])(?:19|20)\d{2}(?![\d.,%])/gu, () => {});
  const masked = working.join('');
  const out = [];
  for (const m of masked.matchAll(/(?<![\p{L}\p{N}.,])(?:(%)\s?|(yüzde)\s+)?([-−+]?\d{1,3}(?:\.\d{3})+(?:,\d+)?|[-−+]?\d+(?:,\d+)?)(?![\d.,]\d)(?![\p{L}\d])(\s?%)?/gu)) {
    const value = parseTurkishNumber(m[3]);
    if (value === null) continue;
    const rest = masked.slice(m.index + m[0].length);
    out.push({
      value,
      percent: Boolean(m[1] || m[2] || m[4]),
      display: m[0].trim(),
      onceki: masked.slice(0, m.index),
      sonraki: rest.startsWith("'") ? rest.replace(/^'\p{L}*/u, '') : rest
    });
  }
  return out;
}
