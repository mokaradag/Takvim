import { foldReportClaimText, reportClaimQuoteBoundaries, RICH_TEXT_LIMITS } from '../../../../domain/ai/report/reportRichText.js';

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

function textSearchIndex(text, normalize) {
  let haystack = '';
  const offsets = new Map([[0, 0]]);
  for (const { segment, index } of graphemes.segment(text)) {
    haystack += normalize(segment);
    offsets.set(haystack.length, index + segment.length);
  }
  return { haystack, offsets };
}

function indexedTextRanges({ haystack, offsets }, needle, limit, literal, overlap = false) {
  const matches = [];
  // Birebir alıntı bir grafemin parçasıysa tam grafemi göster ve düzenleme sınırını koru.
  const enclose = literal ? enclosingGraphemeRange(offsets) : null;
  let from = haystack.indexOf(needle);
  while (from >= 0 && matches.length < limit) {
    const to = from + needle.length;
    const aligned = offsets.has(from) && offsets.has(to);
    const match = aligned ? { from: offsets.get(from), to: offsets.get(to) } : enclose?.(from, to);
    const previous = matches.at(-1);
    if (match && (!overlap || reportClaimQuoteBoundaries(haystack, from, to))
      && (previous?.from !== match.from || previous?.to !== match.to)) matches.push(match);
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

/** Alıntı aramasının Türkçe dizini; aynı metin için yeniden kullanılabilir. */
export function claimTextIndex(text) {
  return textSearchIndex(text, foldText);
}

/** Bir çağrı boyunca aynı metnin dizinini bir kez kuran varsayılan dizinleyici. */
function memoizedIndexer() {
  const indexes = new Map();
  return (text) => {
    if (!indexes.has(text)) indexes.set(text, claimTextIndex(text));
    return indexes.get(text);
  };
}

function claimPhraseRanges(text, quote, indexOf) {
  const needle = typeof quote === 'string' ? foldText(quote.trim()) : '';
  return needle ? indexedTextRanges(indexOf(String(text ?? '')), needle, 2, false, true) : [];
}

/**
 * Alıntının metindeki tek ve kesin konumu (yalnızca görsel yardımcı). Alıntı bulunmuyorsa ya da birden çok kez
 * geçiyorsa `null` döner; konum tahmin edilmez.
 */
export function claimPhraseRange(text, quote, indexOf = memoizedIndexer()) {
  const matches = claimPhraseRanges(text, quote, indexOf);
  return matches.length === 1 ? matches[0] : null;
}

function claimFlagBlock(texts, flag, indexOf) {
  const quoteBlocks = texts.flatMap((text, index) => (text === null ? [] : claimPhraseRanges(text, flag.alinti, indexOf).map(() => index)));
  if (quoteBlocks.length === 1) return { index: quoteBlocks[0], exact: true };
  const original = typeof flag.metin === 'string' ? flag.metin.normalize('NFC') : '';
  const sameText = original ? texts.flatMap((text, index) => (text === original ? [index] : [])) : [];
  return { index: sameText.length === 1 ? sameText[0] : -1, exact: false };
}

/**
 * İşaretleri bloklara dağıtır (yalnızca görsel yardımcı; onay kapısını etkilemez). Alıntı bütün bloklarda tek bir kez
 * geçiyorsa işaret o bloğa, değilse özgün paragraf metniyle birebir aynı tek bloğa bağlanır. Bulunamayan ya da
 * belirsiz işaret metinde gösterilmez ve işaret listesinde açık kalır.
 *
 * @param {(string|null)[]} texts - Blokların NFC düz metni, belge sırasıyla (`null`: işaretlenmez).
 * @param {{ kimlik: string, metin?: string|null, alinti?: string|null }[]} flags - İşaretler.
 * @param {function(string): object} [indexOf] - Metnin arama dizini (düzenleyici çizimler arasında yeniden kullanır).
 * @returns {Map<number, object[]>} Blok sırası → o bloğun işaretleri (verilen sırayla).
 */
export function claimFlagsByBlock(texts, flags, indexOf = memoizedIndexer()) {
  const byBlock = new Map();
  for (const flag of flags ?? []) {
    const { index, exact } = claimFlagBlock(texts, flag, indexOf);
    if (index < 0) continue;
    if (!byBlock.has(index)) byBlock.set(index, []);
    byBlock.get(index).push(exact ? flag : { ...flag, alinti: null });
  }
  return byBlock;
}

/**
 * Bir bloğun işaret yerleşimi. Çakışan alıntılar çizilmez; güvenilir özgün blok en çok bir blok hedefi alır.
 */
export function claimFlagLayout(text, flags, indexOf = memoizedIndexer()) {
  const ranges = [];
  let whole = null;
  for (const flag of flags) {
    const range = claimPhraseRange(text, flag.alinti, indexOf);
    if (range) ranges.push({ flag, ...range });
    else if (!whole) whole = flag;
  }
  ranges.sort((a, b) => a.from - b.from);
  // Başlangıç sırasındaki her aralık yalnızca önceki en uzak uçla ve sonraki başlangıçla karşılaştırılır.
  let furthestEnd = -1;
  const separate = ranges.filter(({ from, to }, index) => {
    const overlaps = from < furthestEnd || (ranges[index + 1]?.from ?? Infinity) < to;
    furthestEnd = Math.max(furthestEnd, to);
    return !overlaps;
  });
  return { durum: whole?.durum ?? (flags.some((flag) => flag.durum === 'acik') ? 'acik' : flags[0].durum), whole, ranges: separate };
}
