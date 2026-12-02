import { baseKeymap, chainCommands, setBlockType, toggleMark } from 'prosemirror-commands';
import { history, redo, undo, undoDepth, redoDepth } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { Fragment, Schema, Slice } from 'prosemirror-model';
import { liftListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { RICH_TEXT_LIMITS, sanitizeRichTextInput } from '../../../../domain/ai/report/reportRichText.js';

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
      toDOM: () => ['h3', { class: 'ers-subheading' }, 0]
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
export function blocksFromDoc(doc) {
  const blocks = [];
  doc.forEach((node) => {
    if (node.type === paragraph) blocks.push({ tur: 'paragraf', parcalar: runsOf(node, { allowMarks: true }) });
    else if (node.type === heading) blocks.push({ tur: 'alt_baslik', parcalar: runsOf(node, { allowMarks: false }) });
    else if (node.type === bulletList || node.type === orderedList) {
      node.forEach((item) => {
        item.forEach((inner) => {
          blocks.push({ tur: node.type === bulletList ? 'madde' : 'numara', parcalar: runsOf(inner, { allowMarks: true }) });
        });
      });
    }
  });
  return blocks.filter((block) => block.parcalar.some((run) => run.metin.trim()));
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

/** Türkçe duyarlı, uzunluğu koruyan küçük harf eşlemesi (konumlar metinle hizalı kalır). */
function foldChar(char) {
  const lower = char.toLocaleLowerCase('tr-TR');
  return lower.length === char.length ? lower : char;
}

function foldText(text) {
  let out = '';
  for (const char of text) out += foldChar(char);
  return out;
}

/** Belgedeki eşleşmeler (metin bloğu içinde; bloklar arası eşleşme aranmaz). */
export function findMatches(doc, query, limit = 500) {
  const needle = foldText(String(query ?? ''));
  if (!needle) return [];
  const matches = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const offsets = [];
    node.forEach((child, offset) => {
      if (child.isText) {
        for (let i = 0; i < child.text.length; i += 1) offsets.push(pos + 1 + offset + i);
        text += child.text;
      }
    });
    const haystack = foldText(text);
    let from = haystack.indexOf(needle);
    while (from >= 0 && matches.length < limit) {
      matches.push({ from: offsets[from], to: offsets[from + needle.length - 1] + 1 });
      from = haystack.indexOf(needle, from + needle.length);
    }
    return false;
  });
  return matches;
}

function findPlugin() {
  return new Plugin({
    key: findKey,
    state: {
      init: () => ({ query: '', active: -1 }),
      apply: (tr, value) => tr.getMeta(findKey) ?? value
    },
    props: {
      decorations(state) {
        const { query, active } = findKey.getState(state);
        if (!query) return null;
        const matches = findMatches(state.doc, query);
        return DecorationSet.create(state.doc, matches.map((match, index) => Decoration.inline(match.from, match.to, {
          class: index === active ? 'ers-find-hit ers-find-active' : 'ers-find-hit'
        })));
      }
    }
  });
}

export function setFindQuery(view, query, active = -1) {
  view.dispatch(view.state.tr.setMeta(findKey, { query, active }).setMeta('addToHistory', false));
}

/** Tek eşleşmeyi değiştirir; değiştirme geri alınabilir. */
export function replaceMatch(view, match, replacement) {
  const text = sanitizeRichTextInput(replacement);
  const marks = view.state.doc.resolve(match.from).marksAcross(view.state.doc.resolve(match.to)) ?? [];
  const tr = text ? view.state.tr.replaceWith(match.from, match.to, reportSchema.text(text, marks)) : view.state.tr.delete(match.from, match.to);
  view.dispatch(tr);
}

/** Bütün eşleşmeleri tek geri alınabilir adımda değiştirir; değiştirilen sayıyı döndürür. */
export function replaceAll(view, query, replacement) {
  const { doc } = view.state;
  const matches = findMatches(doc, query, RICH_TEXT_LIMITS.maxDocumentChars + 1);
  if (!matches.length) return 0;
  if (matches.length > RICH_TEXT_LIMITS.maxDocumentChars) return -1;
  const text = sanitizeRichTextInput(replacement);
  const size = Array.from(text).length;
  const changes = new Map();
  for (const match of matches) {
    const from = doc.resolve(match.from);
    const to = doc.resolve(match.to);
    const start = from.start();
    if (!changes.has(start)) {
      changes.set(start, { block: from.parent, matches: [], size: Array.from(from.parent.textContent).length });
    }
    const change = changes.get(start);
    change.matches.push({ from: from.parentOffset, to: to.parentOffset, marks: from.marksAcross(to) ?? [] });
    change.size += size - Array.from(doc.textBetween(match.from, match.to)).length;
  }
  const tr = view.state.tr;
  for (const [start, change] of Array.from(changes).reverse()) {
    const { block, matches: positions } = change;
    const limit = block.type === heading ? RICH_TEXT_LIMITS.maxHeadingChars : RICH_TEXT_LIMITS.maxBlockChars;
    if (change.size > limit) return -1;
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
  view.dispatch(tr);
  return matches.length;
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
export function toggleListCommand(kind) {
  const target = kind === 'numara' ? orderedList : bulletList;
  return (state, dispatch, view) => {
    const current = listTypeAt(state);
    if (current === target) return liftListItem(listItem)(state, dispatch, view);
    if (current) {
      // Liste türü değişimi: içinde bulunulan liste düğümünün türü tek adımda değiştirilir.
      const { $from } = state.selection;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        if ($from.node(depth).type === current) {
          if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(depth), target));
          return true;
        }
      }
      return false;
    }
    if (state.selection.$from.parent.type === heading) {
      if (!dispatch) return true;
      const toParagraph = state.tr.setBlockType(state.selection.from, state.selection.to, paragraph);
      wrapInList(target)(state.apply(toParagraph), (wrapTr) => dispatch(combine(toParagraph, wrapTr)));
      return true;
    }
    return wrapInList(target)(state, dispatch, view);
  };
}

/** İki ardışık işlemi tek geri alınabilir işlem olarak birleştirir. */
function combine(first, second) {
  for (const step of second.steps) first.step(step);
  return first;
}

export function setBlockCommand(kind) {
  return (state, dispatch, view) => {
    if (kind === 'alt_baslik') {
      if (listTypeAt(state)) return false;
      return setBlockType(heading)(state, dispatch, view);
    }
    return setBlockType(paragraph)(state, dispatch, view);
  };
}

/** Biçimi temizle: seçimdeki biçim işaretlerini kaldırır, alt başlığı paragrafa çevirir. */
export function clearFormattingCommand(state, dispatch) {
  const { from, to } = state.selection;
  if (!dispatch) return true;
  let tr = state.tr;
  for (const type of Object.values(MARK_BY_NAME)) tr = tr.removeMark(from, to, type);
  if (state.selection.$from.parent.type === heading) tr = tr.setBlockType(from, to, paragraph);
  tr.setStoredMarks([]);
  dispatch(tr);
  return true;
}

export const editorCommands = Object.freeze({ undo, redo });

export function historyDepth(state) {
  return { undo: undoDepth(state), redo: redoDepth(state) };
}

// ------------------------------------------------------------------ yapıştırma güvenliği

const PASTE_BLOCKS = new Set(['p', 'div', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'br']);
const PASTE_OMIT = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math']);

/** Kaynak HTML atıl bir şablonda ayrıştırılır. Yalnızca yeni metin ve şemanın desteklediği öğeler üretilir. */
export function transformPastedHTML(html, ownerDocument = document) {
  const source = ownerDocument.createElement('template');
  const output = ownerDocument.createElement('template');
  source.innerHTML = String(html ?? '');
  const stack = Array.from(source.content.childNodes).reverse().map((node) => ({ node, target: output.content, marks: {} }));
  while (stack.length) {
    const { node, target, marks } = stack.pop();
    if (node.nodeType === 3) {
      let parent = target;
      for (const tag of ['strong', 'em', 'u']) {
        if (!marks[tag]) continue;
        parent = parent.appendChild(ownerDocument.createElement(tag));
      }
      parent.appendChild(ownerDocument.createTextNode(node.textContent));
      continue;
    }
    if (node.nodeType !== 1 || node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || PASTE_OMIT.has(node.localName)) continue;
    const tag = node.localName;
    const style = node.style;
    const nextMarks = {
      strong: style.fontWeight ? /^(bold(er)?|[6-9]\d{2})$/u.test(style.fontWeight) : marks.strong || tag === 'b' || tag === 'strong',
      em: style.fontStyle ? style.fontStyle === 'italic' : marks.em || tag === 'i' || tag === 'em',
      u: marks.u || tag === 'u' || /\bunderline\b/u.test(style.textDecorationLine || style.textDecoration)
    };
    // Tablo hücrelerini düz bloklara indirgemek sütun metinlerinin birleşmesini önler.
    const blockTag = tag === 'td' || tag === 'th' ? 'div' : tag;
    const container = PASTE_BLOCKS.has(blockTag) ? target.appendChild(ownerDocument.createElement(blockTag)) : target;
    for (let child = node.lastChild; child; child = child.previousSibling) {
      stack.push({ node: child, target: container, marks: nextMarks });
    }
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

// ------------------------------------------------------------------ görünüm

/**
 * Bölüm düzenleyicisini kurar.
 *
 * @param {HTMLElement} mount - Bağlanılacak öğe.
 * @param {{ blocks: object[], label: string, editable: () => boolean, onDocChange: Function, onSelection: Function, onFocus: Function }} options - Seçenekler.
 * @returns {EditorView} Görünüm.
 */
export function createSectionEditor(mount, { blocks, label, editable, onDocChange, onSelection, onFocus, onBlur }) {
  const state = EditorState.create({
    doc: docFromBlocks(blocks),
    plugins: [
      history({ depth: 200, newGroupDelay: 600 }),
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
        'Shift-Enter': baseKeymap.Enter
      }),
      keymap(baseKeymap),
      findPlugin()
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
      class: 'ers-prose'
    },
    transformPastedHTML: (html) => transformPastedHTML(html, mount.ownerDocument),
    transformPasted,
    transformPastedText: (text) => String(text ?? '').replace(/\r\n?/gu, '\n').slice(0, RICH_TEXT_LIMITS.maxDocumentChars),
    dispatchTransaction(tr) {
      const fromServer = tr.getMeta('studioServerDocument') === true;
      if (tr.docChanged && !fromServer && !editable()) return;
      const next = view.state.apply(tr);
      view.updateState(next);
      if (tr.docChanged && !fromServer) onDocChange?.(view);
      onSelection?.(view);
    },
    handleDOMEvents: {
      focus: () => { onFocus?.(view); return false; },
      blur: () => { onBlur?.(view); return false; }
    }
  });
  return view;
}

/** Dış kaynaklı içerik değişikliğini (kabul edilen öneri, geri yükleme) geri alınabilir tek işlemle uygular. */
export function replaceEditorBlocks(view, blocks, { fromServer = false } = {}) {
  const doc = docFromBlocks(blocks);
  const transaction = view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content);
  if (fromServer) transaction.setMeta('studioServerDocument', true).setMeta('addToHistory', false);
  view.dispatch(transaction);
}

/** Seçili metin (tek metin bloğu içindeyse) ve konumu; bloklar arası seçimde `null`. */
export function selectionInBlock(view) {
  const { from, to, $from, $to, empty } = view.state.selection;
  if (empty || !$from.sameParent($to) || !$from.parent.isTextblock) return null;
  const text = view.state.doc.textBetween(from, to, '');
  return text.trim() ? { from, to, text } : null;
}
