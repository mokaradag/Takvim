/*
 * Görev notunda madde ve numara yardımı.
 *
 * Not düz metin olarak saklanır; burada üretilen işaretler de yalnızca
 * karakterdir. Bu yüzden liste, Excel çıktısında ve e-postada olduğu gibi okunur.
 */
const MARKER = /^(\s*)(?:([•*-])|(\d+)([.)]))[ \t]+/;
const BULLET = '• ';

const lineStart = (text, at) => at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text, at) => {
  const next = text.indexOf('\n', at);
  return next < 0 ? text.length : next;
};
const markerOf = (line) => {
  const match = MARKER.exec(line);
  return match && { length: match[0].length, indent: match[1], bullet: match[2], number: match[3] && BigInt(match[3]), mark: match[4] };
};

/**
 * Seçili satırları listeye çevirir; hepsi zaten o listedeyse işaretleri kaldırır.
 *
 * @param {'bullet'|'number'} kind
 * @returns {{from: number, to: number, insert: string, start: number, end: number}}
 */
export function toggleNoteList(text, start, end, kind) {
  const from = lineStart(text, start);
  // Satır sonunda biten seçim bir sonraki satırı kapsamaz.
  const to = lineEnd(text, end > start && text[end - 1] === '\n' ? end - 1 : end);
  const lines = text.slice(from, to).split('\n');
  const single = lines.length === 1;
  const listed = (line) => { const marker = markerOf(line); return Boolean(marker && (kind === 'bullet' ? marker.bullet : marker.number != null)); };
  const filled = lines.filter((line) => line.trim());
  const remove = filled.length > 0 && filled.every(listed);
  const orders = new Map();
  const insert = lines.map((line) => {
    if (!line.trim() && !single) return line;
    const marker = markerOf(line);
    const indent = marker?.indent ?? /^\s*/.exec(line)[0];
    const body = line.slice(marker?.length ?? indent.length);
    if (remove) return indent + body;
    for (const level of orders.keys()) if (!indent.startsWith(level)) orders.delete(level);
    const order = (orders.get(indent) ?? 0) + 1;
    orders.set(indent, order);
    return indent + (kind === 'bullet' ? BULLET : `${order}. `) + body;
  }).join('\n');
  const finish = from + insert.length;
  // Tek satırda imleç yazının aynı yerinde kalır; birden çok satır seçili kalır.
  const caret = Math.max(from, finish - Math.max(0, to - end));
  return { from, to, insert, start: single ? caret : from, end: single ? caret : finish };
}

/**
 * Liste satırında Enter: sonraki madde açılır, sonraki numaralar bir ilerler.
 * Boş maddede Enter listeyi bitirir. Liste dışında `null` döner; Enter olağan
 * davranışını sürdürür.
 */
export function continueNoteList(text, caret) {
  const from = lineStart(text, caret);
  const marker = markerOf(text.slice(from, lineEnd(text, caret)));
  if (!marker || caret < from + marker.length) return null;
  if (!text.slice(from + marker.length, lineEnd(text, caret)).trim()) {
    return { from, to: lineEnd(text, caret), insert: '', start: from, end: from };
  }
  if (marker.bullet) {
    const insert = `\n${marker.indent}${marker.bullet} `;
    return { from: caret, to: caret, insert, start: caret + insert.length, end: caret + insert.length };
  }
  // Tek başına dört basamaklı noktalı bir sayı yıl da olabilir. Önceki madde diziyi doğrular.
  if (marker.mark === '.' && marker.number >= 1000n && marker.number <= 9999n) {
    let cursor = from;
    let previous;
    while (cursor > 0) {
      const start = lineStart(text, cursor - 1);
      previous = markerOf(text.slice(start, cursor - 1));
      if (!previous || !previous.indent.startsWith(marker.indent)) return null;
      if (previous.indent === marker.indent) break;
      cursor = start;
    }
    if (previous?.indent !== marker.indent || previous.number !== marker.number - 1n) return null;
  }
  const opening = `\n${marker.indent}${marker.number + 1n}${marker.mark} `;
  let to = lineEnd(text, caret);
  let rest = text.slice(caret, to);
  for (let order = marker.number + 1n; to < text.length;) {
    const end = lineEnd(text, to + 1);
    const line = text.slice(to + 1, end);
    const next = markerOf(line);
    if (next && next.indent !== marker.indent && next.indent.startsWith(marker.indent)) {
      rest += '\n' + line;
      to = end;
      continue;
    }
    if (!next || next.number !== order || next.indent !== marker.indent) break;
    rest += `\n${next.indent}${order + 1n}${next.mark} ${line.slice(next.length)}`;
    to = end;
    order += 1n;
  }
  const at = caret + opening.length;
  return rest === text.slice(caret, to)
    ? { from: caret, to: caret, insert: opening, start: at, end: at }
    : { from: caret, to, insert: opening + rest, start: at, end: at };
}
