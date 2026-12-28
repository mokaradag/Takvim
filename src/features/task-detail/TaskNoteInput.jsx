'use client';
import { useRef } from 'react';
import { Icons } from '../../components/icons';
import { continueNoteList, toggleNoteList } from './noteList.js';

const TOOLS = [
  ['bullet', 'Madde işaretli liste', Icons.List],
  ['number', 'Numaralı liste', Icons.ListNumbers]
];

/** Değişikliği alanın kendi ekleme yolundan yazar: geri al (Ctrl+Z) çalışmaya devam eder. */
function applyEdit(area, edit, onChange) {
  area.focus();
  area.setSelectionRange(edit.from, edit.to);
  const written = typeof document.execCommand === 'function'
    && document.execCommand(edit.insert ? 'insertText' : 'delete', false, edit.insert);
  if (!written) {
    area.setRangeText(edit.insert, edit.from, edit.to, 'end');
    onChange(area.value);
  }
  area.setSelectionRange(edit.start, edit.end);
}

/**
 * Görev notu: düz metin alanı, madde ve numara düğmeleri.
 *
 * Yeni görev ile görev penceresi aynı alanı kullanır. Liste satırında Enter
 * listeyi sürdürür; biçim bilgisi ayrıca saklanmaz.
 */
export function TaskNoteInput({ title, value, onChange, ...area }) {
  const ref = useRef(null);
  const onKeyDown = (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const { selectionStart, selectionEnd, value: text } = event.currentTarget;
    const edit = selectionStart === selectionEnd ? continueNoteList(text, selectionStart) : null;
    if (!edit) return;
    event.preventDefault();
    applyEdit(event.currentTarget, edit, onChange);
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
                applyEdit(node, toggleNoteList(node.value, node.selectionStart, node.selectionEnd, kind), onChange);
              }}
            >
              <ToolIcon size={15} />
            </button>
          ))}
        </div>
      </div>
      <textarea ref={ref} className="input" value={value || ''} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} {...area} />
    </div>
  );
}
