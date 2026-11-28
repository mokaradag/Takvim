/**
 * Bilgin Aşama 4I-C — Türkçe düzyazı için küçük, sınırlı ve saf metin yardımcıları.
 *
 * Bu modül doğal Türkçeyi düzenli ifade yığınlarıyla "anlamaya" çalışmaz. Bunun yerine:
 *   - Unicode NFC + `tr-TR` küçük harf katlaması (I/İ/ı/i ayrımı korunarak) ve kesme işareti birleştirmesi,
 *   - kaynak konumlu sözcük belirteçleri (`tokenizeTurkish`),
 *   - kapalı bir çekim eki listesiyle sınırlı ek zinciri denetimi (`isTurkishSuffixChain`),
 *   - belirteç dizisi eşlemesiyle varlık/görev adı bulma (dinamik düzenli ifade kurulmaz),
 *   - Türkçe sayı sözcüklerinin belirteç tabanlı rakama çevrilmesi,
 *   - tamamlanma yükleminin kip/olumsuzluk sınıflandırması
 * sağlar. Belirsiz kalan ifadeler belirsiz bırakılır; anlamsal denetim katmanına gider.
 */

const APOSTROPHE_CHARS = /[’‘ʼ`']/gu;
const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;
const MAX_SUFFIX_CHARS = 10;
const MAX_SUFFIX_DEPTH = 4;

/**
 * Kapalı Türkçe çekim eki biçimleri (ı → i katlanmış). Yapım ekleri (`-li`, `-lik`, `-ci`, sıra sayısı `-inci`)
 * bilinçli olarak yoktur: `Alfa` ↔ `Alfatek`, `iki` ↔ `ikili` gibi farklı sözcükler eşleşmez.
 */
const SUFFIX_MORPHEMES = Object.freeze([
  'ler', 'lar',
  'imiz', 'umuz', 'ümüz', 'iniz', 'unuz', 'ünüz', 'leri', 'lari', 'miz', 'niz',
  'im', 'um', 'üm', 'in', 'un', 'ün', 'si', 'su', 'sü', 'i', 'u', 'ü',
  'nden', 'ndan', 'nde', 'nda', 'den', 'dan', 'ten', 'tan', 'de', 'da', 'te', 'ta',
  'nin', 'nun', 'nün', 'yle', 'yla', 'le', 'la', 'ye', 'ya', 'ne', 'na', 'e', 'a',
  'yi', 'yu', 'yü', 'ni', 'nu', 'nü', 'ki', 'ce', 'ca', 'çe', 'ça',
  'dir', 'dur', 'dür', 'tir', 'tur', 'tür'
]);

const CONSONANT_SOFTENING = Object.freeze({ p: 'b', ç: 'c', t: 'd', k: 'ğ' });
const VOWELS = new Set(['a', 'e', 'i', 'o', 'ö', 'u', 'ü']);

/** NFC + `tr-TR` küçük harf + ı→i katlama + kesme işareti ve Unicode boşluk birleştirmesi (uzunluk sınırsız, saf). */
export function foldTurkish(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/gu, 'i')
    .replace(APOSTROPHE_CHARS, "'")
    .replace(/\s+/gu, ' ');
}

/**
 * Bölünmez boşluk (U+00A0), dar bölünmez boşluk (U+202F) ve ince boşlukla (U+2009) gruplanmış binlikleri
 * Türkçe nokta ayırıcıya çevirir (`1 250` → `1.250`). Düz boşluk belirsiz olduğundan birleştirilmez.
 */
export function groupNonBreakingThousands(text) {
  return String(text ?? '').replace(/(?<=(?<![\d.])\d{1,3}(?:[.   ]\d{3})*)[   ](?=\d{3}(?!\d))/gu, '.');
}

/**
 * Metni kaynak konumlu belirteçlere ayırır. Konumlar NFC'ye çevrilmiş kaynak metne göredir.
 *
 * @param {string} text - Düzyazı.
 * @returns {{ raw: string, norm: string, stem: string, suffix: string, start: number, end: number, upper: boolean }[]} Belirteçler.
 */
export function tokenizeTurkish(text) {
  const source = String(text ?? '').normalize('NFC').replace(APOSTROPHE_CHARS, "'");
  const tokens = [];
  for (const match of source.matchAll(TOKEN_PATTERN)) {
    const raw = match[0];
    const norm = foldTurkish(raw);
    const apostrophe = norm.indexOf("'");
    const first = raw[0];
    tokens.push({
      raw,
      norm,
      stem: apostrophe >= 0 ? norm.slice(0, apostrophe) : norm,
      suffix: apostrophe >= 0 ? norm.slice(apostrophe + 1).replace(/'/gu, '') : '',
      start: match.index,
      end: match.index + raw.length,
      upper: first !== first.toLocaleLowerCase('tr-TR')
    });
  }
  return tokens;
}

/** Kalan metnin yalnızca kapalı çekim eki biçimlerinden oluşup oluşmadığını sınırlı derinlikte denetler. */
export function isTurkishSuffixChain(rest, depth = 0) {
  if (rest === '') return true;
  if (typeof rest !== 'string' || rest.length > MAX_SUFFIX_CHARS || depth >= MAX_SUFFIX_DEPTH) return false;
  for (const morpheme of SUFFIX_MORPHEMES) {
    if (rest.startsWith(morpheme) && isTurkishSuffixChain(rest.slice(morpheme.length), depth + 1)) return true;
  }
  return false;
}

/**
 * Belirtecin verilen köke (katlanmış) eşit ya da kök + çekim eki zinciri olup olmadığını sınar.
 * Ünsüz yumuşaması (`destek` → `desteği`, `dört` → `dördü`) ünlüyle başlayan ek için kabul edilir.
 */
export function tokenMatchesStem(token, stem) {
  if (!token || !stem) return false;
  const norm = token.norm.replace(/'/gu, '');
  if (token.stem === stem && isTurkishSuffixChain(token.suffix)) return true;
  if (norm === stem) return true;
  if (norm.startsWith(stem) && isTurkishSuffixChain(norm.slice(stem.length))) return true;
  const last = stem.at(-1);
  if (stem.length >= 3 && Object.hasOwn(CONSONANT_SOFTENING, last)) {
    const softened = stem.slice(0, -1) + CONSONANT_SOFTENING[last];
    if (norm.startsWith(softened)) {
      const rest = norm.slice(softened.length);
      if (rest && VOWELS.has(rest[0]) && isTurkishSuffixChain(rest)) return true;
    }
  }
  return false;
}

/** Ad metnini eşleşme için katlanmış belirteç köklerine çevirir. */
export function phraseTokens(text) {
  return tokenizeTurkish(text).map((token) => token.norm.replace(/'/gu, ''));
}

/**
 * `tokens[index]` konumundan başlayan belirteç dizisinin verilen ad köklerine uyup uymadığını sınar.
 * Son belirteç dışındakiler birebir, son belirteç kök + çekim eki olarak eşleşir.
 *
 * @returns {number} Eşleşen belirteç sayısı; eşleşme yoksa 0.
 */
export function matchPhraseAt(tokens, index, phrase) {
  if (!phrase.length || index + phrase.length > tokens.length) return 0;
  for (let k = 0; k < phrase.length - 1; k += 1) {
    const token = tokens[index + k];
    if (token.norm.replace(/'/gu, '') !== phrase[k]) return 0;
  }
  return tokenMatchesStem(tokens[index + phrase.length - 1], phrase.at(-1)) ? phrase.length : 0;
}

/** Katlanmış metinde boşluk farklarından bağımsız tümcecik araması (istem enjeksiyonu işaretleri için). */
export function containsFoldedPhrase(foldedText, foldedPhrase) {
  return ` ${foldedText} `.includes(` ${foldedPhrase} `) || foldedText.includes(foldedPhrase);
}

// ---------------------------------------------------------------- Türkçe sayı sözcükleri

const TURKISH_UNITS = Object.freeze({
  sifir: 0, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9
});
const TURKISH_TENS = Object.freeze({
  on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmiş: 60, yetmiş: 70, seksen: 80, doksan: 90
});
const SOFTENED_NUMBER_STEMS = Object.freeze({ dörd: 'dört' });
const NUMBER_BASES = Object.freeze([
  ...Object.keys(TURKISH_UNITS), ...Object.keys(TURKISH_TENS), 'yüz', 'bin', ...Object.keys(SOFTENED_NUMBER_STEMS)
].sort((a, b) => b.length - a.length));
// Tek başına sayı sayılmayan sözcükler: belirsiz tanımlık/zamir ve yaygın eşsesliler.
const EXPLICIT_ONE_PREDECESSORS = new Set(['yalnizca', 'sadece', 'yalniz', 'toplam', 'toplamda', 'tek', 'yüzde', 'eksi']);
const MONTH_WORDS = new Set(['ocak', 'şubat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasim', 'aralik']);

/**
 * Birleşik Türkçe sayı öbeklerini ("yirmi dört" → 24, "yüz yirmi" → 120) tek sayı olarak çözer;
 * yaklaşık aralıkları ("bir iki", "iki üç") ve geçersiz basamak tekrarlarını reddeder.
 */
export function parseTurkishNumberPhrase(tokens) {
  if (!Array.isArray(tokens) || !tokens.length) return null;
  if (tokens.length === 1 && tokens[0] === 'sifir') return 0;
  let total = 0;
  let current = 0;
  let usedThousand = false;
  let hasHundred = false;
  let hasTen = false;
  let hasUnit = false;
  for (const token of tokens) {
    if (Object.hasOwn(TURKISH_UNITS, token)) {
      if (token === 'sifir' || hasUnit) return null;
      current += TURKISH_UNITS[token];
      hasUnit = true;
    } else if (Object.hasOwn(TURKISH_TENS, token)) {
      if (hasTen || hasUnit) return null;
      current += TURKISH_TENS[token];
      hasTen = true;
    } else if (token === 'yüz') {
      if (hasHundred || hasTen || (hasUnit && current === 1)) return null;
      current = (hasUnit ? current : 1) * 100;
      hasHundred = true;
      hasUnit = false;
    } else if (token === 'bin') {
      if (usedThousand || (!hasHundred && !hasTen && hasUnit && current === 1)) return null;
      total += (current === 0 ? 1 : current) * 1000;
      current = 0;
      usedThousand = true;
      hasHundred = false;
      hasTen = false;
      hasUnit = false;
    } else {
      return null;
    }
  }
  return total + current;
}

function parseTurkishDecimalFraction(tokens) {
  if (tokens.length > 1 && tokens.every((t) => Object.hasOwn(TURKISH_UNITS, t))) {
    return tokens.map((t) => String(TURKISH_UNITS[t])).join('');
  }
  let leadingZeros = 0;
  while (leadingZeros < tokens.length && tokens[leadingZeros] === 'sifir') leadingZeros += 1;
  if (leadingZeros === tokens.length) return '0'.repeat(leadingZeros);
  const rest = parseTurkishNumberPhrase(tokens.slice(leadingZeros));
  if (rest === null) return null;
  return `${'0'.repeat(leadingZeros)}${rest}`;
}

/**
 * Tek bir katlanmış sözcüğü sayı kökü + çekim eki olarak çözümler.
 * `onu`, `ona`, `onlar` (zamir), `biri` (belirsiz zamir), `altında` (edat), `yüzde`, `bina` gibi eşsesliler
 * yalnızca başka bir sayı sözcüğünün ardından (`on biri`, `iki yüze`) sayı sayılır.
 */
function numberWordParts(word, inPhrase) {
  if (Object.hasOwn(TURKISH_UNITS, word) || Object.hasOwn(TURKISH_TENS, word) || word === 'yüz' || word === 'bin') {
    return { base: word, suffix: '' };
  }
  const [head, apostropheSuffix] = word.split("'");
  for (const candidate of NUMBER_BASES) {
    if (!head.startsWith(candidate)) continue;
    const base = SOFTENED_NUMBER_STEMS[candidate] ?? candidate;
    const rest = head.slice(candidate.length) + (apostropheSuffix ?? '');
    if (!rest || rest === 'm' || rest === 'n' || !isTurkishSuffixChain(rest)) continue;
    if (Object.hasOwn(SOFTENED_NUMBER_STEMS, candidate) && !VOWELS.has(rest[0])) continue;
    if (!inPhrase && (base === 'bir' || base === 'on' || base === 'yüz' || base === 'bin')) return null;
    if (base === 'alti' && rest.startsWith('n')) return null;
    return { base, suffix: rest };
  }
  return null;
}

/**
 * Katlanmış metindeki Türkçe sayı öbeklerini rakama çevirir ve çekim ekini kesmeyle korur
 * (`on ikiye` → `12'ye`, `sekizi` → `8'i`, `yirmi virgül beş` → `20,5`). Geçersiz öbek kısmen çevrilmez.
 */
export function convertTurkishNumberWords(folded) {
  const source = String(folded ?? '');
  const words = [...source.matchAll(/[\p{L}\p{N}']+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
  const replacements = [];
  const adjacent = (a, b) => b.start === a.end + 1 && source[a.end] === ' ';
  let i = 0;
  while (i < words.length) {
    const first = numberWordParts(words[i].text, false);
    if (!first) { i += 1; continue; }
    const parts = [first];
    let j = i;
    while (!parts.at(-1).suffix && j + 1 < words.length && adjacent(words[j], words[j + 1])) {
      const next = numberWordParts(words[j + 1].text, true);
      if (!next) break;
      parts.push(next);
      j += 1;
    }
    const bases = parts.map((p) => p.base);
    const suffix = parts.at(-1).suffix;
    const value = parseTurkishNumberPhrase(bases);
    if (value === null) { i = j + 1; continue; }
    if (parts.length === 1 && bases[0] === 'bir' && !suffix) {
      const prev = i > 0 && adjacent(words[i - 1], words[i]) ? words[i - 1].text : null;
      const next = i + 1 < words.length && adjacent(words[i], words[i + 1]) ? words[i + 1].text.split("'")[0] : null;
      if (!EXPLICIT_ONE_PREDECESSORS.has(prev) && !MONTH_WORDS.has(next)) { i = j + 1; continue; }
    }
    if (parts.length === 1 && bases[0] === 'yüz' && !suffix) {
      const prev = i > 0 && adjacent(words[i - 1], words[i]) ? words[i - 1].text : null;
      const next = i + 1 < words.length && adjacent(words[i], words[i + 1]) ? words[i + 1].text : null;
      if (prev === 'ara' || (next && next.startsWith('yüz'))) { i = j + 1; continue; }
    }
    let end = words[j].end;
    let text = suffix ? `${value}'${suffix}` : String(value);
    // Ondalık sözcük öbeği: "<sayı> virgül <sayı>"
    const comma = words[j + 1];
    if (!suffix && comma && comma.text === 'virgül' && adjacent(words[j], comma)) {
      const fracTokens = [];
      let k = j + 2;
      while (k < words.length && adjacent(words[k - 1], words[k]) && numberWordParts(words[k].text, true)?.suffix === '') {
        fracTokens.push(numberWordParts(words[k].text, true).base);
        k += 1;
      }
      const frac = fracTokens.length ? parseTurkishDecimalFraction(fracTokens) : null;
      if (frac !== null) {
        text = `${value},${frac}`;
        end = words[k - 1].end;
        j = k - 1;
      }
    }
    let start = words[i].start;
    if (i > 0 && words[i - 1].text === 'eksi' && adjacent(words[i - 1], words[i])) {
      start = words[i - 1].start;
      text = `-${text}`;
    }
    replacements.push({ start, end, text });
    i = j + 1;
  }
  if (!replacements.length) return source;
  let out = '';
  let cursor = 0;
  for (const r of replacements) {
    out += source.slice(cursor, r.start) + r.text;
    cursor = r.end;
  }
  return out + source.slice(cursor);
}

// ---------------------------------------------------------------- tamamlanma yüklemi ve kip

const COMPLETION_STEMS = Object.freeze([
  'sonuçlandiril', 'sonuçlandir', 'sonuçlan', 'tamamlan', 'tamamla', 'bitiril', 'bitir', 'kapatil', 'kapat', 'kapan'
]);
const ONGOING_WORDS = new Set(['sürüyor', 'sürmekte', 'sürmektedir', 'beklemede', 'engelli', 'başlamadi', 'başlamamiş']);
const HISTORICAL_ONGOING_WORDS = new Set(['sürüyordu', 'sürmekteydi', 'ediyordu', 'etmekteydi', 'beklemedeydi']);
const CONDITIONAL_FOLLOWERS = new Set(['takdirde', 'takdirinde', 'sürece', 'zaman', 'durumunda', 'koşuluyla']);
const FUTURE_FOLLOWERS = ['beklen', 'planlan', 'hedeflen', 'öngörül', 'gerek'];

/**
 * Tek bir sözcüğün tamamlanma/durum yüklemi sınıfını döndürür.
 *
 * @returns {'olumlu'|'olumsuz'|'kosullu'|'gelecek'|'suruyor'|'gecmis_durum'|'ad'|null} Sınıf.
 */
export function classifyCompletionToken(tokens, index) {
  const token = tokens[index];
  if (!token) return null;
  const word = token.norm.replace(/'/gu, '');
  const next = tokens[index + 1]?.norm ?? '';
  if (ONGOING_WORDS.has(word)) return 'suruyor';
  if (HISTORICAL_ONGOING_WORDS.has(word)) return 'gecmis_durum';
  if (word === 'devam' && (next === 'ediyordu' || next === 'etmekteydi')) return 'gecmis_durum';
  if (word === 'devam' && /^(?:ediyor|etmekte|eder)/u.test(next)) return 'suruyor';
  if (word === 'açik' && next.startsWith('kal')) return 'suruyor';
  if (word === 'bitti' || word === 'bitmiş') return 'olumlu';
  if (word === 'bitmedi' || word === 'bitmemiş') return 'olumsuz';
  const stem = COMPLETION_STEMS.find((s) => word.startsWith(s));
  if (!stem) return null;
  const rest = word.slice(stem.length);
  if (!rest) return null;
  if (/^(?:y?ama|y?eme)(?:di|miş|z|yacak)/u.test(rest)) return 'olumsuz';
  if (/^(?:makta|mekte)/u.test(rest)) return 'suruyor';
  if (/^(?:ma|me)(?:di|miş|yan|yacak|z|dan|den)/u.test(rest)) {
    return /^(?:ma|me)miş(?:ti|tu)/u.test(rest) ? 'gecmis_durum' : 'olumsuz';
  }
  if (/^(?:ma|me)/u.test(rest)) {
    return FUTURE_FOLLOWERS.some((f) => next.startsWith(f)) ? 'gelecek' : 'ad';
  }
  if (/^(?:iyor|uyor|yor)/u.test(rest)) return 'suruyor';
  if (/^(?:y?acak|y?ecek)/u.test(rest)) return 'gelecek';
  if (/(?:sa|se)$/u.test(rest) || rest.includes('ysa') || rest.includes('yse')) return 'kosullu';
  if (/^(?:diği|diğ|tiği|tiğ)/u.test(rest)) {
    if (CONDITIONAL_FOLLOWERS.has(next) || /(?:inda|inde)$/u.test(rest)) return 'kosullu';
    return 'olumlu';
  }
  if (/^(?:di|ti|miş|an|en|il)/u.test(rest)) return 'olumlu';
  return null;
}
