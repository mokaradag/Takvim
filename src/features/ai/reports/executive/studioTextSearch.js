import { foldReportClaimText, normalizeReportClaimQuote, reportClaimEndsInside, reportClaimQuoteParts, reportClaimStartsInside, reportClaimWordEdges, RICH_TEXT_LIMITS } from '../../../../domain/ai/report/reportRichText.js';

export const foldText = foldReportClaimText;

function enclosingGraphemeRange(offsets) {
  const boundaries = [...offsets.keys()];
  let start = 0;
  let end = 0;
  return (from, to) => {
    while (boundaries[start + 1] <= from) start += 1;
    while (boundaries[end] < to) end += 1;
    return { from: offsets.get(boundaries[start]), to: offsets.get(boundaries[end]), replaceable: false };
  };
}

const graphemes = new Intl.Segmenter('tr', { granularity: 'grapheme' });

function textSearchIndex(text, normalize, parts = [{ text, index: 0 }]) {
  let haystack = '';
  const offsets = new Map([[0, 0]]);
  const segments = graphemes.segment(text)[Symbol.iterator]();
  let next = segments.next();
  for (const part of parts) {
    const end = part.index + part.text.length;
    const replaced = part.normalized !== undefined && part.normalized !== part.text;
    if (replaced) haystack += part.normalized;
    while (!next.done && next.value.index < end) {
      const { segment, index } = next.value;
      const segmentEnd = index + segment.length;
      const raw = segment.slice(Math.max(0, part.index - index), end - index);
      if (!replaced) haystack += part.normalized !== undefined ? raw : normalize(raw);
      if (segmentEnd > end) break;
      if (!replaced || segmentEnd === end) offsets.set(haystack.length, segmentEnd);
      next = segments.next();
    }
  }
  return { haystack, offsets };
}

function indexedTextRanges({ haystack, offsets }, needle, limit, literal, overlap = false, allowMatch = () => true) {
  const matches = [];
  // Birebir alıntı bir grafemin parçasıysa tam grafemi göster ve düzenleme sınırını koru.
  const enclose = literal ? enclosingGraphemeRange(offsets) : null;
  let from = haystack.indexOf(needle);
  while (from >= 0 && matches.length < limit) {
    const to = from + needle.length;
    const aligned = offsets.has(from) && offsets.has(to);
    const match = aligned ? { from: offsets.get(from), to: offsets.get(to) } : enclose?.(from, to);
    const previous = matches.at(-1);
    if (match && allowMatch(haystack, from, to) && (previous?.from !== match.from || previous?.to !== match.to)) matches.push(match);
    from = haystack.indexOf(needle, !overlap && (aligned || literal) ? to : from + 1);
  }
  return matches;
}

export function findTextRanges(text, needle, limit, normalize, literal = false) {
  return needle ? indexedTextRanges(textSearchIndex(text, normalize), needle, limit, literal) : [];
}

/** Türkçe eşleşmelerin özgün UTF-16 aralıkları. */
export function findTextMatches(text, query) {
  return findTextRanges(text, foldText(String(query ?? '')), RICH_TEXT_LIMITS.maxDocumentChars + 1, foldText);
}

/**
 * Aynı metindeki alıntılar tek Unicode dizinini paylaşır; aralıklar özgün metnin UTF-16 konumundadır.
 */
export function claimPhraseMatcher(text) {
  let index;
  const foldClaim = (value) => foldText(value).replaceAll('’', "'");
  return (quote) => {
    if (typeof quote !== 'string' || !quote.trim()) return null;
    index ??= textSearchIndex(text, foldClaim, reportClaimQuoteParts(text));
    const needle = normalizeReportClaimQuote(quote);
    const ranges = (requireWordEdges) => indexedTextRanges(index, needle, 2, false, true, (haystack, from, to) => {
      const before = haystack.slice(Math.max(0, from - 4), from);
      const after = haystack.slice(to, to + 4);
      return !reportClaimStartsInside(before, needle) && !reportClaimEndsInside(needle, after)
        && (!requireWordEdges || reportClaimWordEdges(before, needle, after) === reportClaimWordEdges('', needle, ''));
    });
    const wholeWords = ranges(true);
    const matches = wholeWords.length ? wholeWords : ranges(false);
    return matches.length === 1 ? matches[0] : null;
  };
}

export function claimPhraseRange(text, quote) {
  return claimPhraseMatcher(String(text ?? ''))(quote);
}

/**
 * İşaretleri bloklara dağıtır. Aynı metinli kayıtlar kaydedilmiş tekrar sıralarını, tekil kayıtlar metnin yeni
 * konumunu izler. Tekrar sayısı değişmişse eşleme bir sonraki kayda kadar belirsizdir.
 *
 * @param {(string|null)[]} texts - Blokların NFC düz metni, belge sırasıyla (`null`: işaretlenmez).
 * @param {{ metin: string, paragraf?: number|string|null }[]} flags - İşaretler.
 * @returns {Map<number, object[]>} Blok sırası → o bloğun işaretleri (verilen sırayla).
 */
export function claimFlagsByBlock(texts, flags) {
  const byBlock = new Map();
  for (const flag of flags ?? []) {
    const text = String(flag.metin ?? '').normalize('NFC');
    if (!text) continue;
    const preferred = flag.paragraf - 1;
    const first = texts.indexOf(text);
    if (first < 0) continue;
    let index = -1;
    if (flag.tekrarSayisi > 1) {
      const matches = texts.flatMap((value, position) => value === text ? [position] : []);
      if (matches.length === flag.tekrarSayisi) index = matches[flag.tekrarSirasi] ?? -1;
    } else if (!(flag.tekrarSayisi === 1 && texts.lastIndexOf(text) !== first)) {
      if (texts[preferred] === text) index = preferred;
      else if (texts.lastIndexOf(text) === first) index = first;
    }
    if (index < 0) continue;
    const group = byBlock.get(index) ?? [];
    if (!group.some(({ kimlik }) => kimlik === flag.kimlik)) byBlock.set(index, [...group, flag]);
  }
  return byBlock;
}

/**
 * Bir bloğun işaret yerleşimi. Alıntısı bulunan her kayıt kendi ifadesini işaretler; bulunamayanların ilki paragrafın
 * kendisine, sonrakiler bütün metni kapsayan aralığa bağlanır. Böylece her kaydın ayrı bir hedefi olur.
 *
 * @param {string} text - Bloğun görünen düz metni.
 * @param {object[]} flags - Bloğa düşen işaretler (en az bir).
 * @param {function(string): object|null} matchPhrase - Bloğun alıntı eşleyicisi.
 * @returns {{ durum: string, whole: object|null, ranges: { flag: object, from: number, to: number }[] }}
 */
export function claimFlagLayout(text, flags, matchPhrase = claimPhraseMatcher(text)) {
  const ranges = [];
  let whole = null;
  for (const flag of flags) {
    const range = matchPhrase(flag.alinti);
    if (range) ranges.push({ flag, ...range });
    else if (whole) ranges.push({ flag, from: 0, to: text.length });
    else whole = flag;
  }
  return { durum: whole?.durum ?? (flags.some((flag) => flag.durum === 'acik') ? 'acik' : flags[0].durum), whole, ranges };
}
