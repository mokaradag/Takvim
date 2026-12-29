/*
 * Görev notunda madde ve numara yardımı.
 *
 * Not düz metin olarak saklanır; burada üretilen işaretler de yalnızca
 * karakterdir. Bu yüzden liste, Excel çıktısında ve e-postada olduğu gibi okunur.
 */
const MARKER = /^([\p{Zs}\t]*)(?:([•*-])|(\d+)([.)]))[\p{Zs}\t]+/u;
const BULLET = '• ';

const lineStart = (text, at) => at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text, at) => {
  const next = text.indexOf('\n', at);
  return next < 0 ? text.length : next;
};
const readMarker = (line) => {
  const match = MARKER.exec(line);
  return match && { length: match[0].length, digits: match[3]?.length, indent: match[1], bullet: match[2], number: match[3] && BigInt(match[3]), mark: match[4] };
};

const nestedLine = (line, indent) => line.startsWith(indent) && /^[\p{Zs}\t]/u.test(line.slice(indent.length)) && line.trim() !== '';

/** Aynı girintideki önceki madde; alt maddeler atlanır, liste kesilmişse `null`. */
function previousMarker(text, from, { indent }) {
  for (let cursor = from; cursor > 0;) {
    const start = lineStart(text, cursor - 1);
    const line = text.slice(start, cursor - 1);
    const previous = readMarker(line);
    if (!previous && (!line.trim() || nestedLine(line, indent))) { cursor = start; continue; }
    if (!previous?.indent.startsWith(indent)) return null;
    if (previous.indent === indent) return { ...previous, start };
    cursor = start;
  }
  return null;
}

/**
 * `from` konumunda başlayan satırın liste işareti. Tek başına dört basamaklı noktalı bir sayı yıl da olabilir
 * ("2026. yıl hedefleri"); ancak önceki madde diziyi doğruluyorsa numara sayılır.
 */
function markerAt(text, from, checked) {
  const marker = readMarker(text.slice(from, lineEnd(text, from)));
  if (!marker || marker.mark !== '.' || marker.number < 1000n || marker.number > 9999n) return marker;
  let current = marker;
  while (current.mark === '.' && current.number >= 1000n) {
    const previous = previousMarker(text, from, current);
    if (previous?.number !== current.number - 1n) return null;
    if (checked?.has(previous.start)) return checked.get(previous.start) ? marker : null;
    current = previous;
    from = previous.start;
  }
  return marker;
}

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
  let at = from;
  const checked = new Map();
  const markers = lines.map((line) => {
    const marker = markerAt(text, at, checked);
    checked.set(at, Boolean(marker));
    at += line.length + 1;
    return marker;
  });
  const listed = (marker) => Boolean(marker && (kind === 'bullet' ? marker.bullet : marker.number != null));
  const filled = markers.filter((_, index) => lines[index].trim());
  const remove = filled.length > 0 && filled.every(listed);
  const orders = new Map();
  const insert = lines.map((line, index) => {
    if (!line.trim() && !single) return line;
    const marker = markers[index];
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
  const prefix = single && !remove ? readMarker(insert)?.length ?? 0 : 0;
  const caret = Math.max(from + prefix, finish - Math.max(0, to - end));
  return { from, to, insert, start: single ? caret : from, end: single ? caret : finish };
}

/**
 * Liste satırında Enter: sonraki madde açılır, sonraki numaralar bir ilerler.
 * Boş maddede Enter listeyi bitirir. Liste dışında `null` döner; Enter olağan
 * davranışını sürdürür.
 */
export function continueNoteList(text, caret) {
  const from = lineStart(text, caret);
  const marker = markerAt(text, from);
  if (!marker || caret < from + marker.indent.length + (marker.digits ?? 0) + 2) return null;
  const empty = !text.slice(from + marker.length, lineEnd(text, caret)).trim();
  if (empty && marker.bullet) {
    return { from, to: lineEnd(text, caret), insert: '', start: from, end: from };
  }
  if (marker.bullet) {
    const insert = `\n${marker.indent}${marker.bullet} `;
    return { from: caret, to: caret, insert, start: caret + insert.length, end: caret + insert.length };
  }
  const opening = empty ? '' : `\n${marker.indent}${marker.number + 1n}${marker.mark} `;
  let to = lineEnd(text, caret);
  let rest = empty ? '' : text.slice(caret, to);
  for (let order = marker.number + 1n; to < text.length;) {
    const end = lineEnd(text, to + 1);
    const line = text.slice(to + 1, end);
    const next = readMarker(line);
    if (!line.trim() || nestedLine(line, marker.indent)) {
      rest += '\n' + line;
      to = end;
      continue;
    }
    if (!next || next.number !== order || next.indent !== marker.indent) break;
    rest += `\n${next.indent}${empty ? order - 1n : order + 1n}${line.slice(next.indent.length + next.digits)}`;
    to = end;
    order += 1n;
  }
  if (empty) return { from, to, insert: rest, start: from, end: from };
  const at = caret + opening.length;
  return rest === text.slice(caret, to)
    ? { from: caret, to: caret, insert: opening, start: at, end: at }
    : { from: caret, to, insert: opening + rest, start: at, end: at };
}
