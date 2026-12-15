import { baseKeymap, chainCommands, setBlockType, toggleMark } from 'prosemirror-commands';
import { closeHistory, history, isHistoryTransaction, redo, undo, undoDepth, redoDepth } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { Fragment, Schema, Slice } from 'prosemirror-model';
import { splitListItem } from 'prosemirror-schema-list';
import { AllSelection, EditorState, Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import { canJoin, Step, StepResult } from 'prosemirror-transform';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { insertLayoutEntry, layoutAfterNarrativeReplace } from '../../../../domain/ai/report/reportCompositionEditing.js';
import { claimFlagLayout, claimFlagsByBlock, claimTextIndex, findTextRanges, foldText } from './studioTextSearch.js';
import { REPORT_REFINEMENT_SELECTION_MAX_CHARS } from '../../../../domain/ai/report/reportRefinementActions.js';
import { hasRenderableReportText, hasRichTextBody, compactRichTextBlocks, richTextLayoutPositionValid, parseRichTextLayoutId, RICH_TEXT_LIMITS, RICH_TEXT_SCHEMA, RichTextError, sanitizeRichTextInput, validateRichTextDocument } from '../../../../domain/ai/report/reportRichText.js';

export { claimPhraseRange, claimFlagsByBlock, findTextMatches } from './studioTextSearch.js';

/**
 * Yönetici Rapor Stüdyosu zengin metin düzenleyicisi (ProseMirror çekirdeği; yalnızca istemci).
 *
 * Şema `4i-zengin-metin-1` sözleşmesinin birebir karşılığıdır: paragraf, alt başlık, tek düzeyli madde ve numaralı
 * liste; kalın, italik, altı çizili. Bağlantı, görsel, tablo, renk, yazı tipi, hizalama ve ham HTML düğümü şemada
 * YOKTUR: yapıştırılan içerik şemaya göre ayrıştırılırken bunlar düşer, kalan metin denetim ve görünmez biçim
 * karakterlerinden temizlenir. Düzenleyici yetki ya da güvenlik sınırı değildir; sunucu aynı sözleşmeyi yeniden doğrular.
 */

export const reportSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }, { tag: 'div', priority: 10 }, { tag: 'blockquote', priority: 10 }, { tag: 'pre', preserveWhitespace: false, priority: 10 }],
      toDOM: () => ['p', 0]
    },
    heading: {
      group: 'block',
      content: 'text*',
      marks: '',
      defining: true,
      parseDOM: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((tag) => ({ tag })),
      toDOM: () => ['h5', { class: 'ers-subheading' }, 0]
    },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      parseDOM: [{ tag: 'ul' }],
      toDOM: () => ['ul', { class: 'ers-list ers-list-bullet' }, 0]
    },
    ordered_list: {
      group: 'block',
      content: 'list_item+',
      parseDOM: [{ tag: 'ol' }],
      toDOM: () => ['ol', { class: 'ers-list ers-list-ordered' }, 0]
    },
    list_item: {
      content: 'paragraph',
      defining: true,
      parseDOM: [{ tag: 'li' }],
      toDOM: () => ['li', 0]
    },
    text: { group: 'inline' }
  },
  marks: {
    bold: {
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: (node) => node.style.fontWeight !== 'normal' && null },
        { style: 'font-weight', getAttrs: (value) => /^(bold(er)?|[6-9]\d{2})$/u.test(value) && null }
      ],
      toDOM: () => ['strong', 0]
    },
    italic: {
      parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
      toDOM: () => ['em', 0]
    },
    underline: {
      parseDOM: [{ tag: 'u' }, { style: 'text-decoration', getAttrs: (value) => /underline/u.test(value) && null }],
      toDOM: () => ['u', 0]
    }
  }
});

const { paragraph, heading, bullet_list: bulletList, ordered_list: orderedList, list_item: listItem } = reportSchema.nodes;
const { bold, italic, underline } = reportSchema.marks;
const MARK_BY_NAME = Object.freeze({ kalin: bold, italik: italic, alti_cizili: underline });

// ------------------------------------------------------------------ dönüşüm

function runsOf(node, { allowMarks }) {
  const runs = [];
  node.forEach((child) => {
    if (!child.isText) return;
    const text = sanitizeRichTextInput(child.text);
    if (!text) return;
    const marks = allowMarks ? {
      ...(child.marks.some((mark) => mark.type === bold) ? { kalin: true } : {}),
      ...(child.marks.some((mark) => mark.type === italic) ? { italik: true } : {}),
      ...(child.marks.some((mark) => mark.type === underline) ? { alti_cizili: true } : {})
    } : {};
    const previous = runs.at(-1);
    if (previous && ['kalin', 'italik', 'alti_cizili'].every((name) => Boolean(previous[name]) === Boolean(marks[name]))) previous.metin += text;
    else runs.push({ metin: text, ...marks });
  });
  return runs;
}

/** ProseMirror belgesini kanonik bloklara çevirir (sunucuya giden tek biçim). */
export function blocksFromDoc(doc, onBlock, onKeep) {
  const blocks = [];
  const append = (node, tur, offset) => {
    const block = { tur, parcalar: runsOf(node, { allowMarks: tur !== 'alt_baslik' }) };
    blocks.push(block);
    onBlock?.(node, block, offset);
  };
  doc.forEach((node, position) => {
    if (node.type === paragraph) append(node, 'paragraf', position);
    else if (node.type === heading) append(node, 'alt_baslik', position);
    else if (node.type === bulletList || node.type === orderedList) {
      node.forEach((item, offset) => {
        append(item.firstChild, node.type === bulletList ? 'madde' : 'numara', position + offset + 2);
      });
    }
  });
  return compactRichTextBlocks(blocks, onKeep);
}

function inlineNodes(runs, { allowMarks = true } = {}) {
  return runs.filter((run) => run.metin).map((run) => reportSchema.text(run.metin, allowMarks
    ? Object.entries(MARK_BY_NAME).filter(([name]) => run[name]).map(([, type]) => type.create())
    : []));
}

/** Kanonik blokları ProseMirror belgesine çevirir; ardışık madde/numara blokları tek liste olur. */
export function docFromBlocks(blocks) {
  const nodes = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index];
    if (block.tur === 'madde' || block.tur === 'numara') {
      const items = [];
      while (index < blocks.length && blocks[index].tur === block.tur) {
        items.push(listItem.create(null, paragraph.create(null, inlineNodes(blocks[index].parcalar))));
        index += 1;
      }
      nodes.push((block.tur === 'madde' ? bulletList : orderedList).create(null, items));
      continue;
    }
    nodes.push(block.tur === 'alt_baslik'
      ? heading.create(null, inlineNodes(block.parcalar, { allowMarks: false }))
      : paragraph.create(null, inlineNodes(block.parcalar)));
    index += 1;
  }
  if (!nodes.length) nodes.push(paragraph.create());
  return reportSchema.node('doc', null, nodes);
}

// ------------------------------------------------------------------ bul ve değiştir

const findKey = new PluginKey('ers-bul');

/** Doğrulanmış alıntının bölüm içindeki arama sırası, liste öğeleri dâhil. */
export function findMatchInParagraph(doc, query, paragraphNumber, offset = null) {
  if (!doc) return -1;
  const positions = new Map();
  const blocks = blocksFromDoc(doc, (node, block, offset) => {
    positions.set(block, { from: offset + 1, to: offset + node.nodeSize - 1 });
  });
  const bounds = positions.get(blocks[paragraphNumber - 1]);
  return bounds ? findMatches(doc, query, undefined, true).findIndex((match) =>
    match.from >= bounds.from && match.to <= bounds.to && (offset === null || match.from === bounds.from + offset)) : -1;
}

/** Belgedeki eşleşmeler (metin bloğu içinde; bloklar arası eşleşme aranmaz). */
export function findMatches(doc, query, limit = RICH_TEXT_LIMITS.maxDocumentChars + 1, literal = false) {
  const normalize = literal ? (text) => text.normalize('NFC') : foldText;
  const needle = normalize(String(query ?? ''));
  if (!needle) return [];
  const matches = [];
  doc.descendants((node, pos) => {
    if (matches.length >= limit) return false;
    if (!node.isTextblock) return true;
    const text = node.textContent;
    for (const match of findTextRanges(text, needle, limit - matches.length, normalize, literal)) {
      matches.push({ ...match, from: pos + 1 + match.from, to: pos + 1 + match.to });
    }
    return false;
  });
  return matches;
}

function findPlugin() {
  let previousDoc;
  let previousQuery;
  let previousLiteral;
  let matches = [];
  return new Plugin({
    key: findKey,
    state: {
      init: () => ({ query: '', active: -1, literal: false }),
      apply: (tr, value) => tr.getMeta(findKey) ?? value
    },
    props: {
      decorations(state) {
        const { query, active, literal } = findKey.getState(state);
        if (!query) return null;
        if (state.doc !== previousDoc || query !== previousQuery || literal !== previousLiteral) {
          previousDoc = state.doc;
          previousQuery = query;
          previousLiteral = literal;
          matches = findMatches(state.doc, query, undefined, literal);
        }
        const decorated = matches.slice(0, 500).map((match, index) => [match, index === active]);
        if (active >= 500 && matches[active]) decorated.push([matches[active], true]);
        return DecorationSet.create(state.doc, decorated.map(([match, selected]) => Decoration.inline(match.from, match.to, {
          class: selected ? 'ers-find-hit ers-find-active' : 'ers-find-hit'
        })));
      }
    }
  });
}

// ------------------------------------------------------------------ işaretli iddia paragrafları

const flagKey = new PluginKey('ers-isaretli-iddia');

/** Sunucunun işaret listesini düzenleyici biçimine çevirir. */
function normalizedFlags(flags) {
  return (flags ?? []).map((flag) => ({
    kimlik: flag.kimlik,
    metin: typeof flag.metin === 'string' ? flag.metin.normalize('NFC') : null,
    alinti: typeof flag.alinti === 'string' ? flag.alinti : null,
    durum: flag.durum,
    aciklama: flag.aciklama ?? null
  }));
}

const FLAG_FIELDS = ['kimlik', 'metin', 'alinti', 'durum', 'aciklama'];

/**
 * Yazarın doğrulanamayan iddia kaydına bağlı ifadeleri işaretler (yalnızca görünüm süslemesi; belgeye ve geri alma
 * geçmişine yazılmaz, onay kapısını etkilemez). Süsleme her çizimde güncel metinden yeniden hesaplanır: alıntı ya da
 * özgün paragraf metni tek ve kesin bulunamazsa işaret metinde gösterilmez (bkz. `claimFlagsByBlock`).
 */
function flagPlugin() {
  // Önceki çizimin dizinleri: değişmeyen paragraf her tuş vuruşunda yeniden dizinlenmez.
  let indexes = new Map();
  return new Plugin({
    key: flagKey,
    state: {
      init: () => [],
      apply: (tr, flags) => tr.getMeta(flagKey) ?? flags
    },
    props: {
      decorations(state) {
        const flags = flagKey.getState(state);
        if (!flags.length) return null;
        const nodes = new Map();
        const blocks = blocksFromDoc(state.doc, (node, block, offset) => { nodes.set(block, { node, offset }); });
        // Biçimleme sırasında eklenen ayırıcı bloğun düğümü yoktur; işaretlenmez.
        const texts = blocks.map((block) => (nodes.has(block) ? block.parcalar.map((run) => run.metin).join('').normalize('NFC') : null));
        const live = new Map();
        const indexOf = (text) => {
          const index = live.get(text) ?? indexes.get(text) ?? claimTextIndex(text);
          live.set(text, index);
          return index;
        };
        const decorations = [];
        const target = (flag) => ({ 'data-ers-sorun-hedef': flag.kimlik, ...(flag.aciklama ? { 'aria-description': flag.aciklama } : {}) });
        for (const [index, group] of claimFlagsByBlock(texts, flags, indexOf)) {
          const { node, offset } = nodes.get(blocks[index]);
          const { durum, whole, ranges } = claimFlagLayout(node.textContent, group, indexOf);
          decorations.push(Decoration.node(offset, offset + node.nodeSize, {
            class: `ers-claim-flag is-${durum}${whole ? ' is-whole' : ''}`,
            'data-ers-sorun': group.map((flag) => flag.kimlik).join(' '),
            ...(whole ? target(whole) : {})
          }));
          for (const { flag, from, to } of ranges) {
            decorations.push(Decoration.inline(offset + 1 + from, offset + 1 + to, {
              nodeName: 'span', class: `ers-claim-phrase is-${flag.durum}`, ...target(flag)
            }));
          }
        }
        indexes = live;
        return DecorationSet.create(state.doc, decorations);
      }
    }
  });
}

/**
 * İşaretlenecek ifadeleri ayarlar.
 *
 * @param {EditorView} view - Bölüm düzenleyicisi.
 * @param {{ kimlik: string, metin?: string|null, alinti?: string|null, durum: string, aciklama?: string|null }[]} flags -
 *   Özgün paragraf metni, modelin alıntısı, durum (`acik` | `korundu`) ve ekran okuyucu açıklaması.
 */
export function setFlaggedBlocks(view, flags) {
  const next = normalizedFlags(flags);
  const previous = flagKey.getState(view.state) ?? [];
  if (previous.length === next.length && previous.every((flag, index) => FLAG_FIELDS.every((field) => flag[field] === next[index][field]))) return;
  view.dispatch(view.state.tr.setMeta(flagKey, next).setMeta('addToHistory', false));
}

export function setFindQuery(view, query, active = -1, literal = false) {
  const previous = findKey.getState(view.state);
  if (previous.query === query && previous.active === active && previous.literal === literal) return;
  view.dispatch(view.state.tr.setMeta(findKey, { query, active, literal }).setMeta('addToHistory', false));
}

export function dispatchReplacement(view, transaction) {
  const before = view.state;
  view.dispatch(closeHistory(transaction));
  if (view.state === before) return transaction.getMeta('ersIptal') ? null : false;
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** Tek eşleşmeyi değiştirir; değiştirme geri alınabilir. */
export function replaceMatch(view, match, replacement, isValid = validEditorDocument) {
  if (match.replaceable === false) return false;
  const state = view.state;
  const text = sanitizeRichTextInput(replacement);
  const marks = state.doc.resolve(match.from).marksAcross(state.doc.resolve(match.to)) ?? [];
  const tr = text ? state.tr.replaceWith(match.from, match.to, reportSchema.text(text, marks)) : state.tr.delete(match.from, match.to);
  if (!validTransaction(state, tr, isValid)) return false;
  return dispatchReplacement(view, tr);
}

/** Bütün eşleşmeleri tek geri alınabilir adımda değiştirir; değiştirilen sayıyı döndürür. */
export function replaceAll(view, query, replacement, isValid = validEditorDocument, literal = false) {
  const state = view.state;
  const { doc } = state;
  const matches = findMatches(doc, query, RICH_TEXT_LIMITS.maxDocumentChars + 1, literal).filter((match) => match.replaceable !== false);
  if (!matches.length) return 0;
  if (matches.length > RICH_TEXT_LIMITS.maxDocumentChars) return -1;
  const text = sanitizeRichTextInput(replacement);
  const changes = new Map();
  for (const match of matches) {
    const from = doc.resolve(match.from);
    const to = doc.resolve(match.to);
    const start = from.start();
    if (!changes.has(start)) {
      changes.set(start, { block: from.parent, matches: [], length: from.parent.content.size });
    }
    const change = changes.get(start);
    change.matches.push({ from: from.parentOffset, to: to.parentOffset, marks: from.marksAcross(to) ?? [] });
    change.length += text.length - (match.to - match.from);
  }
  const tr = view.state.tr;
  for (const [start, change] of Array.from(changes).reverse()) {
    const { block, matches: positions } = change;
    // Yalnızca tahsis sınırı. Asıl blok sınırı kanonik Unicode metninde doğrulanır.
    if (change.length > RICH_TEXT_LIMITS.maxDocumentChars) return -1;
    let offset = 0;
    const nodes = [];
    for (const match of positions) {
      block.content.cut(offset, match.from).forEach((node) => nodes.push(node));
      if (text) nodes.push(reportSchema.text(text, match.marks));
      offset = match.to;
    }
    block.content.cut(offset).forEach((node) => nodes.push(node));
    tr.replaceWith(start, start + block.content.size, Fragment.fromArray(nodes));
  }
  if (!validTransaction(state, tr, isValid)) return -1;
  const applied = dispatchReplacement(view, tr);
  return applied === null ? 0 : applied ? matches.length : -1;
}

function validTransaction(state, tr, check) {
  if (!slotKey.getState(state)) return check(tr.doc);
  const next = state.apply(tr);
  return check(next.doc, componentSlotPlacements({ state: next }));
}

function validEditorDocument(doc) {
  try {
    validateRichTextDocument({ sema: RICH_TEXT_SCHEMA, bolumler: [{ kimlik: 'bolum', bloklar: blocksFromDoc(doc) }] }, { sectionIds: ['bolum'] });
    return true;
  } catch (error) {
    if (error instanceof RichTextError) return false;
    throw error;
  }
}

// ------------------------------------------------------------------ komutlar

function listTypeAt(state) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const type = $from.node(depth).type;
    if (type === bulletList || type === orderedList) return type;
  }
  return null;
}

/** Seçimin blok türü: araç çubuğu durumunu göstermek için. */
export function blockTypeAt(state) {
  const list = listTypeAt(state);
  if (list === bulletList) return 'madde';
  if (list === orderedList) return 'numara';
  return state.selection.$from.parent.type === heading ? 'alt_baslik' : 'paragraf';
}

export function markActive(state, name) {
  const type = MARK_BY_NAME[name];
  const { from, $from, to, empty } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks || $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

export function toggleMarkCommand(name) {
  return toggleMark(MARK_BY_NAME[name]);
}

/** Liste düğmesi: aynı tür listedeyse listeden çıkarır, başka türdeyse türü değiştirir, değilse sarar. */
function joinSameList(tr, pos, target) {
  const { nodeBefore, nodeAfter } = tr.doc.resolve(pos);
  if (nodeBefore?.type === target && nodeAfter?.type === target && canJoin(tr.doc, pos)) tr.join(pos);
}

function orderedListDecorations(doc) {
  const items = new Map();
  const blocks = blocksFromDoc(doc, (node, block, position) => {
    if (block.tur === 'numara') items.set(block, { from: position - 1, to: position + node.nodeSize + 1 });
  });
  if (!items.size) return DecorationSet.empty;
  let number = 0;
  const decorations = [];
  for (const block of blocks) {
    if (block.tur === 'numara') {
      const { from, to } = items.get(block);
      decorations.push(Decoration.node(from, to, { value: String(++number) }));
      items.delete(block);
    } else {
      number = 0;
    }
  }
  for (const { from, to } of items.values()) {
    decorations.push(Decoration.node(from, to, { class: 'ers-list-item-empty' }));
  }
  return DecorationSet.create(doc, decorations);
}

// Ardışık listeler kaydedilen belge gibi tek bir dizide görünür.
const contiguousLists = new Plugin({
  state: {
    init: (_config, state) => orderedListDecorations(state.doc),
    apply: (tr, decorations) => tr.docChanged ? orderedListDecorations(tr.doc) : decorations
  },
  props: {
    decorations: (state) => contiguousLists.getState(state)
  },
  appendTransaction(transactions, _previous, state) {
    if (!transactions.some((transaction) => transaction.docChanged)) return null;
    const boundaries = [];
    state.doc.forEach((node, position, index) => {
      if (index > 0 && (node.type === orderedList || node.type === bulletList) && state.doc.child(index - 1).type === node.type) {
        boundaries.push({ position, type: node.type });
      }
    });
    const tr = state.tr;
    for (const { position, type } of boundaries.reverse()) joinSameList(tr, position, type);
    if (tr.docChanged && !transactions.some(isHistoryTransaction)) rememberSlots(tr, state, null, true);
    return tr.docChanged ? tr : null;
  }
});

export function toggleListCommand(kind) {
  const target = kind === 'paragraf' ? null : kind === 'numara' ? orderedList : bulletList;
  return (state, dispatch) => {
    const { selection, doc } = state;
    const { empty, anchor, head } = selection;
    const allSelected = selection instanceof AllSelection;
    const $from = allSelected ? Selection.atStart(doc).$from : selection.$from;
    const $to = allSelected ? Selection.atEnd(doc).$to : selection.$to;
    if (!$from.parent.isTextblock || !$to.parent.isTextblock) return false;
    const previousEnd = !allSelected && !empty && $to.parentOffset === 0
      ? Selection.findFrom(doc.resolve($to.before()), -1, true)?.$head : null;
    const last = previousEnd && previousEnd.pos >= $from.pos ? previousEnd : $to;
    const firstIndex = $from.index(0);
    const lastIndex = last.index(0);
    const lift = !target || (firstIndex === lastIndex && state.doc.child(firstIndex).type === target);
    if (!target && !doc.content.cut($from.before(1), last.after(1)).content.some((block) => block.type !== paragraph)) return false;
    const items = [];
    let before = null;
    let after = null;
    for (let index = firstIndex; index <= lastIndex; index += 1) {
      const block = state.doc.child(index);
      if (block.type === bulletList || block.type === orderedList) {
        const start = index === firstIndex ? $from.index(1) : 0;
        const end = index === lastIndex ? last.index(1) + 1 : block.childCount;
        if (start > 0) before = block.copy(block.content.cutByIndex(0, start));
        if (end < block.childCount) after = block.copy(block.content.cutByIndex(end, block.childCount));
        for (let item = start; item < end; item += 1) items.push(block.child(item));
      } else {
        items.push(listItem.create(null, paragraph.create(null, block.content)));
      }
    }
    if (dispatch) {
      const selected = lift ? items.map((item) => item.firstChild) : items;
      const list = lift ? null : target.create(null, selected);
      const startOfContent = $from.before(1) + (before?.nodeSize ?? 0);
      const replacement = [before, ...(list ? [list] : selected), after].filter(Boolean);
      const replacedEnd = last.after(1);
      const tr = state.tr.replaceWith($from.before(1), replacedEnd, replacement);
      tr.setMeta('ersListeBicimi', true);
      const firstText = startOfContent + (lift ? 1 : 3);
      const priorSize = selected.slice(0, -1).reduce((size, item) => size + item.nodeSize, 0);
      const start = firstText + $from.parentOffset;
      const end = $to.pos >= replacedEnd ? tr.mapping.map($to.pos) : firstText + priorSize + last.parentOffset;
      tr.setSelection(TextSelection.create(tr.doc, anchor <= head ? start : end, anchor <= head ? end : start));
      if (list) {
        joinSameList(tr, startOfContent + list.nodeSize, target);
        joinSameList(tr, startOfContent, target);
      }
      dispatch(tr);
    }
    return true;
  };
}

export function setBlockCommand(kind) {
  return (state, dispatch, view) => {
    if (kind === 'alt_baslik') {
      if (listTypeAt(state)) return false;
      let fits = true;
      state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
        if (node.type === bulletList || node.type === orderedList) return false;
        if (node.isTextblock && Array.from(sanitizeRichTextInput(node.textContent)).length > RICH_TEXT_LIMITS.maxHeadingChars) fits = false;
        return true;
      });
      return fits && setBlockType(heading)(state, dispatch, view);
    }
    return toggleListCommand('paragraf')(state, dispatch, view);
  };
}

/** Biçimi temizle: seçimdeki biçim işaretlerini kaldırır, alt başlığı paragrafa çevirir. */
export function clearFormattingCommand(state, dispatch) {
  if (!dispatch) return true;
  const clearMarks = (tr) => {
    for (const type of Object.values(MARK_BY_NAME)) tr.removeMark(tr.selection.from, tr.selection.to, type);
    dispatch(tr.setStoredMarks([]));
  };
  if (!setBlockCommand('paragraf')(state, clearMarks)) clearMarks(state.tr);
  return true;
  return true;
}

export const editorCommands = Object.freeze({ undo, redo });

export function historyDepth(state) {
  return { undo: undoDepth(state), redo: redoDepth(state) };
}

// ------------------------------------------------------------------ yapıştırma güvenliği

const PASTE_BLOCKS = new Set(['p', 'div', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li']);
const PASTE_PLAIN_BLOCKS = new Set(['td', 'th', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'dl', 'dt', 'dd', 'figure', 'figcaption', 'address', 'hr']);
const PASTE_OMIT = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math']);
// Biçim ve gömülü öğeler pano HTML'ini görünür metinden çok daha büyük yapabilir.
const MAX_PASTED_HTML_LENGTH = 2 * 1024 * 1024;
const MAX_PASTED_BLOCKS = 2 * RICH_TEXT_LIMITS.maxBlocksPerSection + 1;
const PASTE_MARKS = ['strong', 'em', 'u'];
const isListElement = (element) => ['ol', 'ul'].includes(element.localName);

function appendMarkedText(target, text, marks) {
  const doc = target.ownerDocument;
  let parent = target;
  for (const tag of PASTE_MARKS) {
    if (marks[tag]) parent = parent.appendChild(doc.createElement(tag));
  }
  parent.appendChild(doc.createTextNode(text));
}

function splitPastedPre(pre) {
  const doc = pre.ownerDocument;
  const paragraphs = doc.createDocumentFragment();
  let paragraph = paragraphs.appendChild(doc.createElement('p'));
  let lineCount = 1;
  const walker = doc.createTreeWalker(pre, 4);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const lines = text.data.split(/\r\n?|\n/u);
    lineCount += lines.length - 1;
    if (lineCount > MAX_PASTED_BLOCKS) return false;
    const marks = {};
    for (let ancestor = text.parentNode; ancestor !== pre; ancestor = ancestor.parentNode) marks[ancestor.localName] = true;
    lines.forEach((line, index) => {
      if (index) paragraph = paragraphs.appendChild(doc.createElement('p'));
      if (line) appendMarkedText(paragraph, line, marks);
    });
  }
  pre.replaceWith(paragraphs);
  return true;
}

function flattenPastedLists(root) {
  for (const list of Array.from(root.querySelectorAll('ul, ol')).reverse()) {
    const items = Array.from(list.childNodes);
    if (!items.some((item) => Array.from(item.children ?? []).some(isListElement))) continue;
    const flattened = root.ownerDocument.createDocumentFragment();
    let outer = list.cloneNode(false);
    for (const item of items) {
      if (!Array.from(item.children ?? []).some(isListElement)) {
        outer.appendChild(item);
        continue;
      }
      let segment = item.cloneNode(false);
      for (const child of Array.from(item.childNodes)) {
        if (!isListElement(child)) {
          segment.appendChild(child);
          continue;
        }
        if (segment.textContent.trim()) outer.appendChild(segment);
        if (outer.hasChildNodes()) flattened.appendChild(outer);
        flattened.appendChild(child);
        outer = list.cloneNode(false);
        segment = item.cloneNode(false);
      }
      if (segment.textContent.trim()) outer.appendChild(segment);
    }
    if (outer.hasChildNodes()) flattened.appendChild(outer);
    list.replaceWith(flattened);
  }
}

/** Kaynak HTML atıl bir şablonda ayrıştırılır. Yalnızca yeni metin ve şemanın desteklediği öğeler üretilir. */
export function transformPastedHTML(html, ownerDocument = document, onLimit) {
  const source = ownerDocument.createElement('template');
  const output = ownerDocument.createElement('template');
  source.innerHTML = String(html ?? '');
  const marker = source.content.firstElementChild?.getAttribute('data-pm-slice');
  const slice = marker?.length <= 96 && /^([0-3]) ([0-3]) (\[.*\])$/u.exec(marker);
  const pendingBreaks = new WeakSet();
  const stack = Array.from(source.content.childNodes).reverse().map((node) => ({ node, target: output.content, marks: {} }));
  while (stack.length) {
    const { node, target, marks, preformatted } = stack.pop();
    if (node.nodeType === 3) {
      if (node.textContent.trim() && pendingBreaks.delete(target)) target.appendChild(ownerDocument.createTextNode(' '));
      appendMarkedText(target, node.textContent, marks);
      continue;
    }
    if (node.nodeType !== 1 || node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || PASTE_OMIT.has(node.localName)) continue;
    const tag = node.localName;
    if (tag === 'br') {
      if (preformatted) target.appendChild(ownerDocument.createTextNode('\n'));
      else pendingBreaks.add(target);
      continue;
    }
    const style = node.style;
    const nextMarks = {
      strong: style.fontWeight === 'inherit' ? marks.strong
        : style.fontWeight ? /^(bold(er)?|[6-9]\d{2})$/u.test(style.fontWeight) : marks.strong || tag === 'b' || tag === 'strong',
      em: style.fontStyle === 'inherit' ? marks.em : style.fontStyle ? style.fontStyle === 'italic' : marks.em || tag === 'i' || tag === 'em',
      u: marks.u || tag === 'u' || /\bunderline\b/u.test(style.textDecorationLine || style.textDecoration)
    };
    // Belge şemasında karşılığı bulunmayan blokların metin sınırları korunur.
    const blockTag = PASTE_PLAIN_BLOCKS.has(tag) ? 'div' : tag;
    const container = PASTE_BLOCKS.has(blockTag) ? target.appendChild(ownerDocument.createElement(blockTag)) : target;
    if (container !== target) pendingBreaks.delete(target);
    for (let child = node.lastChild; child; child = child.previousSibling) {
      stack.push({ node: child, target: container, marks: nextMarks, preformatted: preformatted || tag === 'pre' });
    }
  }
  for (const pre of output.content.querySelectorAll('pre')) {
    if (splitPastedPre(pre)) continue;
    onLimit?.();
    return '';
  }
  const listItems = output.content.querySelectorAll('li');
  if (listItems.length > MAX_PASTED_BLOCKS) {
    onLimit?.();
    return '';
  }
  for (const item of listItems) {
    for (const block of Array.from(item.children).filter((child) => !isListElement(child) && !PASTE_MARKS.includes(child.localName))) {
      const inline = ownerDocument.createDocumentFragment();
      inline.append(' ');
      while (block.firstChild) inline.appendChild(block.firstChild);
      inline.append(' ');
      block.replaceWith(inline);
    }
  }
  flattenPastedLists(output.content);
  if (output.content.querySelectorAll('li').length > MAX_PASTED_BLOCKS) {
    onLimit?.();
    return '';
  }
  if (slice && output.content.firstElementChild) {
    // Yalnızca kendi şemamızın özniteliksiz liste bağlamını geri yükle.
    try {
      const context = JSON.parse(slice[3]);
      if (context.length <= 4 && context.length % 2 === 0 && context.every((item, index) =>
        index % 2 ? item === null : ['bullet_list', 'ordered_list', 'list_item'].includes(item))) {
        output.content.firstElementChild.setAttribute('data-pm-slice', slice[0]);
      }
    } catch { /* Pano ek bilgisi geçersizse yeniden oluşturulan HTML yeterlidir. */ }
  }
  return output.innerHTML;
}

function sanitizeFragment(fragment) {
  const children = [];
  fragment.forEach((node) => {
    if (node.isText) {
      const text = sanitizeRichTextInput(node.text);
      if (text) children.push(reportSchema.text(text, node.marks));
    } else {
      children.push(node.copy(sanitizeFragment(node.content)));
    }
  });
  return Fragment.fromArray(children);
}

function transformPasted(slice) {
  return new Slice(sanitizeFragment(slice.content), slice.openStart, slice.openEnd);
}

// ------------------------------------------------------------------ 4I-E4A bileşen yerleri

/** Sürükle-bırakta yalnızca bu tür taşınır; düz metin taşınmaz (başka alanlara metin bırakılmaz). */
export const COMPONENT_DRAG_TYPE = 'application/x-mergen-rapor-bileseni';
/** İşlem üst verisi: bölüm anlatısı bütünüyle değişti; bileşenler sırasını koruyarak sona geçer. */
export const COMPONENT_SLOTS_TO_END = 'ersBilesenleriSonaTasi';
const slotKey = new PluginKey('ersBilesenYerleri');
const editorHistory = history({ depth: 200, newGroupDelay: 600 });

// Yalnız hâlâ geri alınabilir veya yinelenebilir silmelerin notlarını say.
// Geçmiş budandığında veya yenilendiğinde ayrı bir sayaç eşitlemek gerekmez.
export function pendingNoteCount(view) {
  if (!view) return 0;
  const { done, undone } = editorHistory.getState(view.state);
  let count = 0;
  for (const branch of [done, undone]) branch.items.forEach(({ step }) => {
    if (step instanceof SlotStep && step.cleared?.snapshot) {
      count += step.cleared.snapshot.entries.filter((item) => item.kaynak.tur === 'yonetici').length;
    }
  });
  return count;
}

// Belge düğümleri değişmez. Ayırıcı paragrafın sayılıp sayılmadığı ancak bütün liste akışından anlaşılır.
const boundariesByDoc = new WeakMap();

export function editorBoundaries(doc) {
  const cached = boundariesByDoc.get(doc);
  if (cached) return cached;
  const offsets = new Map();
  const kept = [];
  const blocks = blocksFromDoc(doc, (_, block, offset) => offsets.set(block, offset), (block) => kept.push(offsets.get(block)));
  const out = [{ pos: 0, count: 0, live: 0, valid: true }];
  let count = 0;
  let live = 0;
  doc.forEach((node, offset) => {
    const pos = offset + node.nodeSize;
    while (count < kept.length && kept[count] < pos) count += 1;
    live += node.isTextblock ? 1 : node.childCount;
    out.push({ pos, count, live, valid: richTextLayoutPositionValid(blocks, count) });
  });
  boundariesByDoc.set(doc, out);
  return out;
}

/** Kanonik konumun belgedeki üst düzey sınırı: tam eşleşme yoksa öncesindeki son sınır. */
export function editorPositionForCount(doc, count) {
  const boundaries = editorBoundaries(doc);
  return (boundaries.find((item) => item.valid && item.count === count) ?? [...boundaries].reverse().find((item) => item.valid && item.count < count) ?? boundaries.at(-1)).pos;
}

function legalBoundary(doc, pos, heading = false) {
  const boundaries = editorBoundaries(doc);
  let i = boundaries.findIndex((item) => item.pos === pos);
  while (!boundaries[i].valid) i += heading ? -1 : 1;
  return boundaries[i];
}

const isHeading = (kimlik) => parseRichTextLayoutId(kimlik)?.tur === 'alt_baslik';

/** Eşlenen konum bir düğümün içine düşerse, bulunduğu üst düzey düğümün sonuna taşınır. */
function topLevelBoundary(doc, pos, nearest = false, heading = false) {
  const bounded = Math.max(0, Math.min(doc.content.size, pos));
  const resolved = doc.resolve(bounded);
  if (resolved.depth === 0) return bounded;
  const before = resolved.before(1);
  const after = resolved.after(1);
  if (heading && !resolved.node(1).isTextblock) return before;
  return nearest && bounded - before < after - bounded ? before : after;
}

// Boş ayırıcının iki yanında tek kanonik liste kalabilir. Canlı çapayı kaybetmeden
// tuval ve kayıt için aynı geçerli sınırı kullan. Alt başlık listenin önünde kalır.
function visibleSlots(doc, anchors) {
  return anchors.map((anchor) => {
    const { pos, count } = legalBoundary(doc, anchor.pos, isHeading(anchor.kimlik));
    return { ...anchor, pos, konum: count };
  }).sort((a, b) => a.pos - b.pos);
}

// Sıra görünür sınıra göre korunur. Geçersiz ham çapa yalnızca ayırıcı yeniden yazılırsa işe yarar.
function anchorsFor(doc, layout, previous = [], change = null) {
  const visible = visibleSlots(doc, previous);
  let last = 0;
  return (layout ?? []).map(({ kimlik, konum }, index) => {
    const id = change?.to === kimlik ? change.from : change?.renamed?.get(kimlik) ?? kimlik;
    const old = previous.find((anchor) => anchor.kimlik === id);
    const shown = visible.find((item) => item.kimlik === id);
    const moved = change?.moved === kimlik;
    const cursor = (moved || change?.insert === kimlik) && change.cursor?.doc.eq(doc) ? change.cursor : null;
    // Aynı kanonik sınırda yalnız taşınan kartı iki canlı komşusunun arasına sıkıştır.
    const following = moved && visible.find((item) => item.kimlik === layout[index + 1]?.kimlik && item.konum === konum);
    const retained = shown?.konum === konum && shown.pos >= last && !cursor && !moved;
    const target = cursor?.pos ?? (moved && shown?.konum === konum
      ? Math.min(shown.pos, following?.pos ?? shown.pos) : editorPositionForCount(doc, konum));
    const pos = retained ? old.pos : Math.max(last, target);
    last = retained ? shown.pos : pos;
    return { kimlik, pos, key: retained ? old.key : Symbol() };
  });
}

// Yalnızca ters eşlemede kaybolan sınırları aynı ProseMirror geçmiş olayına ekle.
// Bu adım metni değiştirmez. Geri alırken ters metin adımlarının sonundaki konumu kullanır.
class SlotStep extends Step {
  constructor(before, after, skip, cleared = null) {
    super();
    this.before = before;
    this.after = after;
    this.skip = skip;
    this.cleared = cleared;
  }
  apply(doc) { return StepResult.ok(doc); }
  invert() { return new SlotStep(this.after, this.before, -this.skip, this.cleared); }
  map() { return this; }
}

function clearSlot(tr) {
  return tr.steps.find((step) => step instanceof SlotStep && step.cleared)?.cleared;
}

function rememberSlots(tr, state, explicit = null, appended = false) {
  const anchors = slotKey.getState(state)?.anchors;
  if (!anchors || isHistoryTransaction(tr) || tr.getMeta('addToHistory') === false) return;
  // İlk metnin geri alınması da sonradan eklenen notu kaldırabilir. Ters adım aynı yuvayı paylaşır.
  const boundaries = editorBoundaries(tr.doc);
  const count = boundaries.at(-1).count;
  const crossed = Boolean(count) !== Boolean(editorBoundaries(state.doc).at(-1).count);
  const cleared = explicit != null && crossed ? { snapshot: null } : null;
  if (!anchors.length && !cleared) return;
  const inverse = tr.mapping.invert();
  const before = new Map();
  const after = new Map();
  const replace = tr.getMeta(COMPONENT_SLOTS_TO_END);
  const formatting = tr.getMeta('ersListeBicimi');
  const target = replace ? layoutAfterNarrativeReplace(visibleSlots(state.doc, anchors), blocksFromDoc(tr.doc)) : tr.getMeta('ersBlokYerlesimi');
  const ordered = target ? target.map((entry) => anchors.find((anchor) => anchor.kimlik === entry.kimlik)) : anchors;
  let lastTarget = 0;
  for (const { key, pos, kimlik } of ordered) {
    // Liste biçimi canlı blok sayısını korur. Liste içinde kalan sınır başlık için sola, diğerleri için sağa gider.
    let next = topLevelBoundary(tr.doc, tr.mapping.map(pos, -1), false, isHeading(kimlik));
    if (target) {
      const expected = target.find((item) => item.kimlik === kimlik).konum;
      if (replace || !boundaries.some((item) => item.pos === next && item.valid && item.count === expected)) {
        next = editorPositionForCount(tr.doc, expected);
      }
      // Aynı kanonik sınırın iki yanındaki boş paragraflar kimlik sırasını tersine çeviremez.
      next = Math.max(lastTarget, next);
      lastTarget = next;
    }
    if (formatting) {
      const { live } = editorBoundaries(state.doc).find((item) => item.pos === pos);
      const right = boundaries.findIndex((item) => item.live >= live);
      next = boundaries[right].live > live && isHeading(kimlik) ? boundaries[right - 1].pos : boundaries[right].pos;
    }
    if (cleared || target || formatting || topLevelBoundary(state.doc, inverse.map(next, -1), false, isHeading(kimlik)) !== pos) {
      before.set(key, pos);
      after.set(key, next);
    }
  }
  if (!before.size && !cleared) return;
  // Önceki metin adımıyla birleşme, ters eşlemenin adım sayısını bozar.
  // Eklentinin liste birleştirmesi ise asıl işlemin geçmiş olayına aittir.
  if (!appended) closeHistory(tr);
  tr.step(new SlotStep(before, after, -tr.steps.length, cleared));
}

function mappedSlots(tr, anchors) {
  const changes = tr.steps.flatMap((step, i) => step instanceof SlotStep ? [{
    step, start: i + Math.min(0, step.skip), end: i + 1 + Math.max(0, step.skip)
  }] : []);
  return anchors.map(({ kimlik, key, pos }) => {
    let from = 0;
    // Sonradan elle taşınmış bileşene eski sınırı dayatma.
    for (const { step, start, end } of changes) {
      if (step.before.has(key) && tr.mapping.slice(from, start).map(pos, -1) === step.before.get(key)) {
        pos = step.after.get(key);
        from = end;
      }
    }
    return { kimlik, key, pos: topLevelBoundary(tr.doc, tr.mapping.slice(from).map(pos, -1), false, isHeading(kimlik)) };
  });
}

function dropIndicator() {
  const line = document.createElement('div');
  line.className = 'ers-slot-drop';
  line.setAttribute('aria-hidden', 'true');
  return line;
}

export function clearComponentDrop(view) {
  if (slotKey.getState(view.state)?.drop != null) view.dispatch(view.state.tr.setMeta(slotKey, { drop: null }));
}

/**
 * Bileşen yerleri eklentisi: her bileşen, anlatının üst düzey sınırına yerleşmiş bir widget olarak çizilir (içeriği
 * React portalıyla gelir). Belge değiştiğinde yerler `tr.mapping` ile eşlenir ve üst düzey sınıra normalleştirilir.
 * Sürükleme sırasında en yakın sınırda bir bırakma çizgisi gösterilir; bırakma, düğme ve klavye ile aynı işlemi çağırır.
 */
function componentSlotsPlugin({ initial, host, onDrop }) {
  const source = (view) => view.dom.closest('.ers-workspace')?.querySelector('.ers-lc.is-dragging');
  // Bırakma sınırı üst düzey bloğun dikey yarısından seçilir: işaretçi bloğun üst yarısındaysa öncesi, alt yarısındaysa
  // sonrası (uzun, satır kaydıran paragrafta karakter uzaklığı yanıltıcıdır). Liste tek bloktur; içine bırakılmaz.
  const dropAt = (view, event) => {
    const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (!found) return view.state.doc.content.size;
    const { doc } = view.state;
    const resolved = doc.resolve(Math.max(0, Math.min(doc.content.size, found.inside >= 0 ? found.inside : found.pos)));
    const start = resolved.depth === 0 ? (found.inside >= 0 ? found.inside : null) : resolved.before(1);
    const node = start === null ? null : doc.nodeAt(start);
    const dom = node ? view.nodeDOM(start) : null;
    if (node && dom instanceof Element) {
      const rect = dom.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2 ? start : start + node.nodeSize;
    }
    return topLevelBoundary(doc, found.pos, true);
  };
  const accepts = (event) => Array.from(event.dataTransfer?.types ?? []).includes(COMPONENT_DRAG_TYPE);
  const setDrop = (view, drop) => {
    const previous = slotKey.getState(view.state).drop;
    if (previous?.pos !== drop?.pos || previous?.side !== drop?.side) view.dispatch(view.state.tr.setMeta(slotKey, { drop }));
  };
  return new Plugin({
    key: slotKey,
    state: {
      init: (_config, state) => ({ anchors: anchorsFor(state.doc, initial()), drop: null }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(slotKey);
        let anchors = value.anchors;
        if (meta?.layout) anchors = anchorsFor(state.doc, meta.layout, anchors, meta.change);
        const cleared = clearSlot(tr);
        const restored = cleared && editorBoundaries(tr.doc).at(-1).count ? cleared.snapshot : null;
        if (tr.docChanged) {
          if (tr.getMeta(COMPONENT_SLOTS_TO_END) || tr.getMeta('ersBlokYerlesimi')) {
            anchors = visibleSlots(_old.doc, anchors).map(({ key }) => value.anchors.find((item) => item.key === key));
          }
          anchors = restored?.anchors ?? mappedSlots(tr, anchors);
        }
        return { anchors, restored: restored?.entries, drop: meta && Object.hasOwn(meta, 'drop') ? meta.drop : (tr.docChanged ? null : value.drop) };
      }
    },
    props: {
      decorations(state) {
        const { anchors, drop } = slotKey.getState(state);
        const decorations = visibleSlots(state.doc, anchors).map((anchor, index) => Decoration.widget(anchor.pos, () => host(anchor.kimlik), {
          key: `bilesen:${anchor.kimlik}`, side: index - 1000, ignoreSelection: true,
          stopEvent: (event) => !(['dragover', 'dragleave', 'drop'].includes(event.type) && accepts(event))
        }));
        if (drop !== null) decorations.push(Decoration.widget(drop.pos, dropIndicator, { key: `birak:${drop.pos}:${drop.side}`, side: drop.side, ignoreSelection: true }));
        return DecorationSet.create(state.doc, decorations);
      },
      handleDOMEvents: {
        dragover(view, event) {
          if (!accepts(event) || !view.editable) return false;
          event.preventDefault();
          if (!source(view)) return true;
          event.dataTransfer.dropEffect = 'move';
          const kimlik = source(view).dataset.ersYer;
          const { doc } = view.state;
          const { pos, count } = legalBoundary(doc, dropAt(view, event), isHeading(kimlik));
          const slots = visibleSlots(doc, slotKey.getState(view.state).anchors);
          const placed = insertLayoutEntry(slots.filter((item) => item.kimlik !== kimlik), { kimlik }, blocksFromDoc(doc), count, livePlacement(view, { doc, pos }));
          const following = placed?.[placed.findIndex((item) => item.kimlik === kimlik) + 1];
          const side = following?.pos === pos ? slots.indexOf(following) - 1000.5 : 1000;
          setDrop(view, placed ? { pos, side } : null);
          return true;
        },
        dragleave(view, event) {
          if (!accepts(event) || view.dom.contains(event.relatedTarget)) return false;
          setDrop(view, null);
          return false;
        },
        drop(view, event) {
          if (!accepts(event)) return false;
          event.preventDefault();
          const card = source(view);
          const id = event.dataTransfer.getData(COMPONENT_DRAG_TYPE);
          const shown = slotKey.getState(view.state).drop;
          setDrop(view, null);
          if (!card || card.dataset.ersYer !== id) return true;
          card.classList.remove('is-dragging');
          document.documentElement.classList.remove('ers-dragging-component');
          if (view.editable && !card.contains(event.target)) {
            const doc = view.state.doc;
            const { pos, count } = legalBoundary(doc, shown?.pos ?? dropAt(view, event), isHeading(id));
            onDrop?.(id, count, livePlacement(view, { doc, pos }));
          }
          return true;
        }
      }
    }
  });
}

/** Düzen dışarıdan (düğme, klavye, panel) değiştiğinde yerleri yeniden kurar. */
export function setComponentSlots(view, layout, change = null) {
  view.dispatch(view.state.tr.setMeta(slotKey, { layout, change }));
}

/** Eklenti yerlerinin kanonik konumları (belge sırasıyla). */
export function componentSlotPlacements(view) {
  const state = slotKey.getState(view.state);
  if (!state) return [];
  return visibleSlots(view.state.doc, state.anchors).map(({ kimlik, konum }) => ({
    ...state.restored?.find((item) => item.kimlik === kimlik), kimlik, konum
  }));
}

/** İmlecin bulunduğu üst düzey sınırın kanonik konumu (ekleme menüsü yeni bileşeni buraya koyar). */
export function cursorPlacement(view) {
  const { $from } = view.state.selection;
  const pos = $from.depth === 0 ? $from.pos : $from.after(1);
  const boundary = legalBoundary(view.state.doc, pos);
  return { konum: boundary.count, cursor: { doc: view.state.doc, pos: boundary.pos } };
}

// Aynı kanonik konumdaki boş satırların iki yanı ayrı ekleme hedefleridir.
export function livePlacement(view, cursor) {
  if (!view || !cursor.doc.eq(view.state.doc)) return null;
  const visible = visibleSlots(view.state.doc, slotKey.getState(view.state).anchors);
  return { ...cursor, positions: new Map(visible.map((item) => [item.kimlik, item.pos])) };
}

// ------------------------------------------------------------------ görünüm

export function withinLiveBlockLimit(doc) {
  // Her kanonik blok için bir düzenleme boşluğuna izin ver, geçici yapıyı da sınırlı tut.
  const limit = MAX_PASTED_BLOCKS;
  let count = doc.childCount;
  if (count > limit) return false;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    if (!node.isTextblock) count += node.childCount - 1;
    if (count > limit) return false;
  }
  let valid = true;
  doc.descendants((node) => {
    if (valid && node.isTextblock) {
      valid = Array.from(sanitizeRichTextInput(node.textContent)).length <= RICH_TEXT_LIMITS.maxBlockChars;
    }
    return valid && !node.isTextblock;
  });
  return valid;
}

/**
 * Bölüm düzenleyicisini kurar.
 *
 * @param {HTMLElement} mount - Bağlanılacak öğe.
 * @param {{ blocks: object[], label: string, editable: () => boolean, onDocChange: Function, onSelection: Function, onFocus: Function, onBlur: Function, canPaste: Function, onPasteLimit: Function, canChange: Function, onChangeLimit: Function, onToolbar?: Function }} options - Seçenekler.
 *   `onToolbar` verilirse Alt+F10 odağı biçim araç çubuğuna taşır (düzenleyici araç çubuğu klavye kalıbı); seçim korunur.
 * @returns {EditorView} Görünüm.
 */
export function createSectionEditor(mount, {
  blocks, label, editable, onDocChange, onSelection, onFocus, onBlur,
  canPaste = validEditorDocument, onPasteLimit, canChange = validEditorDocument, onChangeLimit, componentSlots = null, onToolbar = null
}) {
  const state = EditorState.create({
    doc: docFromBlocks(blocks),
    plugins: [
      editorHistory,
      contiguousLists,
      keymap({
        'Mod-z': undo,
        'Mod-y': redo,
        'Shift-Mod-z': redo,
        'Mod-b': toggleMarkCommand('kalin'),
        'Mod-i': toggleMarkCommand('italik'),
        'Mod-u': toggleMarkCommand('alti_cizili'),
        'Mod-Alt-0': setBlockCommand('paragraf'),
        'Mod-Alt-2': setBlockCommand('alt_baslik'),
        'Shift-Mod-7': toggleListCommand('numara'),
        'Shift-Mod-8': toggleListCommand('madde'),
        'Mod-\\': clearFormattingCommand,
        Enter: chainCommands(splitListItem(listItem), baseKeymap.Enter),
        'Shift-Enter': baseKeymap.Enter,
        'Alt-F10': () => {
          if (!onToolbar) return false;
          onToolbar();
          return true;
        }
      }),
      keymap(baseKeymap),
      findPlugin(),
      flagPlugin(),
      ...(componentSlots ? [componentSlotsPlugin(componentSlots)] : [])
    ]
  });
  const view = new EditorView(mount, {
    state,
    editable,
    attributes: {
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': label,
      spellcheck: 'true',
      lang: 'tr',
      class: 'ers-prose',
      ...(onToolbar ? { 'aria-keyshortcuts': 'Alt+F10' } : {})
    },
    transformPastedHTML(html) {
      if (html.length <= MAX_PASTED_HTML_LENGTH) return transformPastedHTML(html, mount.ownerDocument, onPasteLimit);
      onPasteLimit?.();
      return '';
    },
    transformPasted,
    transformPastedText(text) {
      const value = String(text ?? '');
      if (value.length <= 2 * RICH_TEXT_LIMITS.maxDocumentChars) return value.replace(/\r\n?/gu, '\n');
      onPasteLimit?.();
      return '';
    },
    handlePaste(current, _event, slice) {
      if (slice.size <= 0 || !slice.content.textBetween(0, slice.content.size).trim()) return true;
      const candidate = current.state.tr.replaceSelection(slice);
      if (withinLiveBlockLimit(candidate.doc) && validTransaction(current.state, candidate, canPaste)) return false;
      onPasteLimit?.();
      return true;
    },
    dispatchTransaction(tr) {
      const fromServer = tr.getMeta('studioServerDocument') === true;
      if (tr.docChanged && !fromServer) {
        if (!editable()) return;
        if (!withinLiveBlockLimit(tr.doc)) {
          onChangeLimit?.();
          return;
        }
      }
      let next;
      if (fromServer) {
        const { query, literal } = findKey.getState(view.state);
        const flags = flagKey.getState(view.state);
        next = EditorState.create({ doc: tr.doc, plugins: view.state.plugins });
        if (query) next = next.apply(next.tr.setMeta(findKey, { query, active: -1, literal }));
        if (flags?.length) next = next.apply(next.tr.setMeta(flagKey, flags));
      } else {
        const explicit = tr.docChanged && componentSlots?.explicit?.();
        if (tr.docChanged && componentSlots) rememberSlots(tr, view.state, explicit);
        next = view.state.apply(tr);
        if (tr.docChanged) {
          const accepted = canChange(next.doc, componentSlotPlacements({ state: next }));
          if (accepted === null) { tr.setMeta('ersIptal', true); return; }
          if (!accepted) { onChangeLimit?.(); return; }
          const cleared = clearSlot(tr);
          if (cleared && !editorBoundaries(next.doc).at(-1).count) {
            // Yalnızca kabul edilen silmenin o anki içeriğini ters adım için sakla.
            cleared.snapshot = explicit?.length ? { anchors: slotKey.getState(view.state).anchors, entries: explicit } : null;
            next = next.apply(closeHistory(next.tr));
          } else if (cleared) cleared.snapshot = null;
        }
      }
      view.updateState(next);
      if (tr.docChanged && !fromServer) onDocChange?.(view);
      onSelection?.(view);
    },
    handleDOMEvents: {
      paste: (current, event) => {
        if (!current.editable) return false;
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (text.length <= 2 * RICH_TEXT_LIMITS.maxDocumentChars
          && Array.from(text).length <= RICH_TEXT_LIMITS.maxDocumentChars) return false;
        event.preventDefault();
        onPasteLimit?.();
        return true;
      },
      focus: () => { onFocus?.(view); return false; },
      blur: () => { onBlur?.(view); return false; }
    }
  });
  return view;
}

/** Yerel değişikliği tek adımda uygular, sunucudan yüklenen belgeyle yerel geçmişi sıfırlar. */
export function replaceEditorBlocks(view, blocks, { fromServer = false } = {}) {
  const doc = docFromBlocks(blocks);
  const transaction = view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content);
  if (fromServer) transaction.setMeta('studioServerDocument', true);
  view.dispatch(transaction);
}

/** Seçili metin (tek metin bloğu içindeyse) ve konumu; bloklar arası seçimde `null`. */
export function selectionInBlock(view) {
  const { from, to, $from, $to, empty } = view.state.selection;
  if (empty || !$from.sameParent($to) || !$from.parent.isTextblock) return null;
  const text = view.state.doc.textBetween(from, to, '');
  let selectedBlock;
  const blocks = blocksFromDoc(view.state.doc, (node, block) => {
    if (node === $from.parent) selectedBlock = block;
  });
  const blok = blocks.indexOf(selectedBlock);
  if (blok < 0) return null;
  const block = $from.parent;
  const savedText = (node) => runsOf(node, { allowMarks: node.type !== heading }).map(({ metin }) => metin.normalize('NFC')).join('');
  const whole = savedText(block);
  const offset = (position) => {
    const before = savedText(block.cut(0, position));
    const after = savedText(block.cut(position));
    return before + after === whole ? before.length : null;
  };
  const baslangic = offset($from.parentOffset);
  const end = offset($to.parentOffset);
  if (baslangic === null || end === null) return null;
  const canonicalText = whole.slice(baslangic, end);
  if (!canonicalText.trim() || Array.from(canonicalText).length > REPORT_REFINEMENT_SELECTION_MAX_CHARS) return null;
  return { from, to, text, canonicalText, position: { blok, baslangic } };
}

/**
 * 4I-E4B: imlecin ya da seçimin kapsadığı üst düzey paragraf ve listelerin kanonik blok aralığı. Liste her zaman bütün
 * olarak alınır (sunucu listenin yarısını dönüştürmez). Alt başlık içeren seçimde `{ altBaslik: true }`, metin yoksa
 * `null` döner. `from`/`to` ProseMirror konumlarıdır; öneri yalnızca aynı belge üzerinde uygulanır.
 */
export function blockRangeInEditor(view) {
  const { doc, selection } = view.state;
  const boundaries = editorBoundaries(doc);
  if (!selection.empty && !hasRenderableReportText(doc.textBetween(selection.from, selection.to, ''))) return null;
  let first = selection.$from.index(0);
  let end = Math.min(selection.$to.index(0) + 1, doc.childCount);
  // Metnine dokunulmayan komşu bloğu iki uçta da dışarıda bırak.
  if (!selection.empty && end > first + 1) {
    if (!hasRenderableReportText(doc.textBetween(selection.from, boundaries[first + 1].pos, ''))) first += 1;
    if (!hasRenderableReportText(doc.textBetween(boundaries[end - 1].pos, selection.to, ''))) end -= 1;
  }
  if (first >= end) return null;
  for (let index = first; index < end; index += 1) {
    if (doc.child(index).type === heading) return { altBaslik: true };
  }
  const start = boundaries[first];
  const finish = boundaries[end];
  if (start.count === finish.count) return null;
  // Boş paragrafların ayrık gösterdiği tek kanonik listeyi sessizce genişletme.
  if (!start.valid || !finish.valid) return { eksikListe: true };
  const bloklar = blocksFromDoc(doc).slice(start.count, finish.count);
  if (!hasRichTextBody({ bloklar })) return null;
  return {
    ilk: start.count, son: finish.count - 1, from: start.pos, to: finish.pos,
    bloklar, sourceDoc: doc
  };
}
