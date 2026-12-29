'use client';
import { useLayoutEffect, useRef } from 'react';
import { Icons } from '../../components/icons';
import { continueNoteList, toggleNoteList } from './noteList.js';

const TOOLS = [
  ['bullet', 'Madde işaretli liste', Icons.List],
  ['number', 'Numaralı liste', Icons.ListNumbers]
];

const snapshot = node => ({ text: node.value, start: node.selectionStart, end: node.selectionEnd, direction: node.selectionDirection });

// Liste düzenlemesi yerleşik geçmişle birleştirilemez. İlk dönüşümden sonra
// aynı alandaki yazım ve yapıştırma da bu sınırlı geçmişten geri alınır.
function useNoteHistory(ref, value, onChange) {
  const history = useRef({ past: [], future: [], owned: false });
  const write = (node, entry) => {
    node.focus();
    node.value = entry.text;
    node.setSelectionRange(entry.start, entry.end, entry.direction);
    history.current.text = entry.text;
    onChange(entry.text);
  };
  const remember = (before, after, type) => {
    const h = history.current;
    if (before.text === after.text) return;
    if (!(type === 'insertText' && h.typing === before.start && before.start === before.end)) {
      h.past.push(before);
      if (h.past.length > 60) h.past.shift();
    }
    h.typing = type === 'insertText' ? after.end : null;
    h.future = [];
    h.text = after.text;
  };
  // İlk biçimlendirmeye kadar tarayıcının gerçekten döndüğü kaydı izle.
  const trackNative = (h, after, forward) => {
    const from = forward ? h.future : h.past;
    const to = forward ? h.past : h.future;
    const index = from.findLastIndex(entry => entry.text === after.text);
    if (index < 0) {
      h.past = [];
      h.future = [];
    } else {
      to.push(h.before);
      from.length = index;
    }
    h.typing = null;
    h.text = after.text;
  };
  const restore = (event, forward) => {
    const h = history.current;
    if (!h.owned || h.composition) return;
    event.preventDefault();
    const entry = (forward ? h.future : h.past).pop();
    if (!entry) return;
    (forward ? h.past : h.future).push(snapshot(ref.current));
    h.typing = null;
    write(ref.current, entry);
  };
  useLayoutEffect(() => {
    const node = ref.current;
    if (history.current.text !== node.value) history.current = { past: [], future: [], owned: false, text: node.value };
    const capture = event => {
      if (history.current.owned && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
        restore(event, event.inputType === 'historyRedo');
      } else history.current.before = snapshot(node);
    };
    // Ara karakterler denetimli alanda görünür, geçmişe yalnız tamamlanan bileşim girer.
    const start = () => { history.current.composition = snapshot(node); };
    const finish = () => {
      const h = history.current;
      if (h.composition) remember(h.composition, snapshot(node));
      h.composition = null;
      h.before = null;
    };
    node.addEventListener('compositionstart', start);
    node.addEventListener('compositionend', finish);
    node.addEventListener('beforeinput', capture);
    return () => {
      node.removeEventListener('compositionstart', start);
      node.removeEventListener('compositionend', finish);
      node.removeEventListener('beforeinput', capture);
    };
  });
  const change = event => {
    const h = history.current;
    const after = snapshot(event.currentTarget);
    const type = event.nativeEvent.inputType;
    if (h.composition) h.text = after.text;
    else if (h.before?.text !== value) history.current = { past: [], future: [], owned: false, text: after.text };
    else if (type === 'historyUndo' || type === 'historyRedo') trackNative(h, after, type === 'historyRedo');
    else remember(h.before, after, type);
    h.before = null;
    onChange(after.text);
  };
  const applyEdit = (node, edit) => {
    const before = snapshot(node);
    const text = before.text.slice(0, edit.from) + edit.insert + before.text.slice(edit.to);
    const after = { text, start: edit.start, end: edit.end };
    remember(before, after);
    history.current.owned = true;
    write(node, after);
  };
  return { applyEdit, restore, change };
}

/**
 * Görev notu: düz metin alanı, madde ve numara düğmeleri.
 *
 * Yeni görev ile görev penceresi aynı alanı kullanır. Liste satırında Enter
 * listeyi sürdürür; biçim bilgisi ayrıca saklanmaz.
 */
export function TaskNoteInput({ title, value, onChange, ...area }) {
  const ref = useRef(null);
  const { applyEdit, restore, change } = useNoteHistory(ref, value || '', onChange);
  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') return restore(event, key === 'y' || event.shiftKey);
    }
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const { selectionStart, selectionEnd, value: text } = event.currentTarget;
    const edit = selectionStart === selectionEnd ? continueNoteList(text, selectionStart) : null;
    if (!edit) return;
    event.preventDefault();
    applyEdit(event.currentTarget, edit);
  };
  return (
    <div className="note-input">
      <div className="note-input-head">
        {title}
        <div className="note-tools" role="group" aria-label="Not listesi">
          {TOOLS.map(([kind, label, ToolIcon]) => (
            <button
              key={kind}
              type="button"
              className="icon-btn"
              aria-label={label}
              title={label}
              // Odak ve seçim notta kalır.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const node = ref.current;
                applyEdit(node, toggleNoteList(node.value, node.selectionStart, node.selectionEnd, kind));
              }}
            >
              <ToolIcon size={15} />
            </button>
          ))}
        </div>
      </div>
      <textarea ref={ref} className="input" value={value || ''} onChange={change} onKeyDown={onKeyDown} {...area} />
    </div>
  );
}
