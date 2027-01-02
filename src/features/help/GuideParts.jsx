'use client';
import { Icons } from '../../components/icons';
import { GUIDE_GROUPS, searchGuide } from './guideTopics.js';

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

/** Konunun klavye kısayolları ve notları. */
export function GuideNotes({ topic }) {
  return (
    <>
      {topic.keys && <section><h3>Kısayollar</h3><dl>{topic.keys.map(([keys, text]) => (
        <div key={text}><dt>{keys.map((name) => <kbd key={name}>{name}</kbd>)}</dt><dd>{text}</dd></div>
      ))}</dl></section>}
      {topic.notes && <section><h3>Bilmeniz iyi olur</h3><ul>{topic.notes.map((note) => <li key={note}><GuideText>{note}</GuideText></li>)}</ul></section>}
    </>
  );
}

export function GuideSearch({ value, onChange, placeholder = 'Rehberde ara' }) {
  return (
    <label className="guide-search">
      <Icons.Search size={14} aria-hidden="true" />
      <input type="search" value={value} aria-label="Rehberde ara" placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export const GuideEmpty = ({ query }) => <p className="guide-empty" role="status">“{query.trim()}” için bir şey bulunamadı. Daha kısa bir sözcük deneyin.</p>;

/** Aranabilir konu listesi. Aramada eşleşen bölümler konunun altında ayrıca seçilir. */
export function GuideIndex({ topics, query, active, onPick }) {
  const found = searchGuide(topics, query);
  if (!found.length) return <GuideEmpty query={query} />;
  return GUIDE_GROUPS.map((group) => {
    const listed = found.filter(({ topic }) => topic.group === group.id);
    return listed.length > 0 && (
      <section key={group.id} aria-label={group.label}>
        <h2>{group.label}</h2>
        {listed.map(({ topic, parts }) => (
          <div key={topic.id}>
            <button type="button" aria-current={topic.id === active ? 'true' : undefined} onClick={() => onPick(topic, null)}>{topic.title}</button>
            {query.trim() && parts.map((part) => <button type="button" className="is-part" key={part.title} onClick={() => onPick(topic, part)}>{part.title}</button>)}
          </div>
        ))}
      </section>
    );
  });
}
