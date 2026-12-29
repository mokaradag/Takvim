'use client';
import { useRef, useState } from 'react';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { Icons } from '../../components/icons';

/** **Kalın** ad ve `tuş` işaretlerini çizer; başka biçim yoktur, metin düz yazı olarak kalır. */
export function GuideText({ children }) {
  return children.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((piece, index) => {
    if (piece.startsWith('**')) return <b key={index}>{piece.slice(2, -2)}</b>;
    if (piece.startsWith('`')) return <kbd key={index}>{piece.slice(1, -1)}</kbd>;
    return piece;
  });
}

/** Bir bölümün adımları ve varsa onu başlatan düğme. */
export function GuideSteps({ part, actions }) {
  return (
    <>
      <ol>{part.steps.map((step) => <li key={step}><GuideText>{step}</GuideText></li>)}</ol>
      {part.go && actions.can(part.go) && (
        <button type="button" className="btn sm" id={part.go.action === 'welcome' ? 'rehber-karsilama' : undefined} onClick={(event) => actions.go(part.go, event)}>
          <Icons.ArrowRight size={14} aria-hidden="true" /> {part.go.label}
        </button>
      )}
    </>
  );
}

export function GuideSearch({ value, onChange, large = false }) {
  return (
    <label className={`guide-search${large ? ' is-large' : ''}`}>
      <Icons.Search size={large ? 16 : 14} aria-hidden="true" />
      <input type="search" value={value} aria-label="Rehberde ara" placeholder={large ? 'Örneğin: termin değiştirme' : 'Rehberde ara'}
        onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export const GuideEmpty = ({ query }) => <p className="guide-empty" role="status">“{query.trim()}” için konu bulunamadı. Daha kısa bir sözcük deneyin.</p>;

/** Sayfa başlığının yanındaki açıklama: sayfa ne işe yarar, burada neler yapılır. */
export function PageHelp({ topic, onOpen }) {
  const button = useRef(null);
  const [open, setOpen] = useState(false);
  const show = (part) => { setOpen(false); onOpen(topic.id, part); };
  const name = topic.page || topic.title;
  return (
    <>
      <button ref={button} type="button" className="page-help" aria-label={`${name}: bu sayfa ne işe yarar?`} title="Bu sayfa ne işe yarar?"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Icons.Info size={15} aria-hidden="true" /></button>
      {open && (
        <AnchoredPopover dismissOnSuspend anchor={button.current} label={name} className="page-help-card" onClose={() => setOpen(false)} restoreFocusRef={button}>
          <h2>{name}</h2>
          <p>{topic.intro}</p>
          <ul>{topic.parts.map((part) => <li key={part.title}><button type="button" onClick={() => show(part)}>{part.title}</button></li>)}</ul>
          <button type="button" className="btn sm" onClick={() => show(null)}><Icons.Help size={14} aria-hidden="true" /> Rehberde aç</button>
        </AnchoredPopover>
      )}
    </>
  );
}
