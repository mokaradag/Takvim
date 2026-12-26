'use client';
import { useState } from 'react';
import { Icons } from '../../../components/icons.jsx';

const VISIBLE_PARTS = 4;
const LONG_VALUE = 80;
const isLong = (value) => (value?.length || 0) > LONG_VALUE;

/** Bir alanın önceki ve sonraki değeri. Yalnız biri varsa ok çizilmez; boşaltılan alan "boş" yazar. */
function Change({ part }) {
  const cleared = part.before !== null && part.after === null && part.field !== 'assigneeIds';
  return (
    <span className="activity-change">
      <span className="activity-field">{part.label}{part.truncated && ' (kısaltılmış alan)'}</span>
      {part.before !== null && <del><span className="sr-only">önceki değer </span>{part.before}</del>}
      {part.before !== null && (part.after !== null || cleared) && <Icons.ChevronRight size={12} aria-hidden="true" />}
      {part.after !== null && <ins><span className="sr-only">yeni değer </span>{part.after}</ins>}
      {cleared && <span className="activity-empty">boş</span>}
    </span>
  );
}

/** Değişen alanlar. Uzun metin ve dörtten fazla alan katlı gelir, yerinde açılır. */
export function ActivityChanges({ item }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(item?.parts)) {
    const legacy = Array.isArray(item?.changes) ? item.changes.filter(Boolean) : [];
    return (
      <>
        {legacy.length > 0 && (
          <div className="activity-changes">
            {legacy.map((line, index) => <span key={index} className="activity-change">{line}</span>)}
          </div>
        )}
        {item?.detailsLimited && <p className="activity-note">Bu işlemin ayrıntılarının bir bölümü gösteriliyor.</p>}
      </>
    );
  }
  const { parts } = item;
  const hidden = parts.length - VISIBLE_PARTS;
  const hasTruncated = parts.some((part) => part.truncated);
  const folds = hidden > 0 || parts.some((part) => isLong(part.before) || isLong(part.after));
  return (
    <>
      {parts.length > 0 && (
        <div className={`activity-changes${folds && !open ? ' is-folded' : ''}`}>
          {(open ? parts : parts.slice(0, VISIBLE_PARTS)).map((part, index) => <Change key={index} part={part} />)}
          {folds && (
            <button type="button" className="activity-more" aria-expanded={open} onClick={(event) => {
              const button = event.currentTarget;
              setOpen((value) => !value);
              requestAnimationFrame(() => {
                if (button === document.activeElement) button.scrollIntoView({ block: 'nearest' });
              });
            }}>
              {open ? <Icons.ChevronUp size={12} aria-hidden="true" /> : <Icons.ChevronDown size={12} aria-hidden="true" />}
              {open ? 'Daralt' : hidden > 0 ? `${hidden} alan daha` : hasTruncated ? 'Önizlemeyi genişlet' : 'Tamamını göster'}
            </button>
          )}
        </div>
      )}
      {hasTruncated && <p className="activity-note">Uzun metinler 500 karakterlik önizleme olarak gösterilir.</p>}
      {item.detailsLimited && <p className="activity-note">Bu işlemin ayrıntılarının bir bölümü gösteriliyor.</p>}
    </>
  );
}
