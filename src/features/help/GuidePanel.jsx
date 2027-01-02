'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { GuideIndex, GuideNotes, GuideSearch, GuideSteps } from './GuideParts.jsx';
import { guideTopics, topicOfView } from './guideTopics.js';
import '../../app/styles/learning-center.css';

/** Konunun yazısı. Açılması istenen bölüm görünür yere gelir ve odağı alır. */
function GuideArticle({ topic, part, actions, headingRef }) {
  const body = useRef(null);
  const base = useId();
  useEffect(() => {
    const target = part && body.current?.querySelector(`[data-part="${topic.parts.indexOf(part)}"]`);
    if (target) {
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    } else if (body.current) body.current.scrollTop = 0;
  }, [topic, part]);
  return (
    <article ref={body} tabIndex={0} className="guide-article" aria-labelledby={base}>
      <h2 id={base} ref={headingRef} tabIndex={-1}>{topic.title}</h2>
      <p className="guide-intro">{topic.intro}</p>
      {topic.parts.map((item, index) => (
        <section key={item.title}>
          <h3 data-part={index} tabIndex={-1}>{item.title}</h3>
          <GuideSteps part={item} actions={actions} />
        </section>
      ))}
      <GuideNotes topic={topic} />
    </article>
  );
}

/**
 * Çalışılan sayfanın konusu, sayfanın yanında. Sayfa değişince konu da değişir; odağı yalnız istenerek açılınca
 * (`requested`) alır.
 *
 * @param {string | null} props.topicId seçilen konu; boşsa `view` sayfasının konusu
 */
export default function GuidePanel({ view, topicId, part, requested, canOpen, actions, onTarget, onAll, onClose }) {
  const [query, setQuery] = useState('');
  const heading = useRef(null);
  const showPart = useRef(requested);
  const topics = guideTopics(canOpen);
  const topic = topics.find(({ id }) => id === (topicId ?? topicOfView(view)?.id)) ?? topics[0];
  useEffect(() => {
    setQuery('');
    if (requested && !part) heading.current?.focus({ preventScroll: true });
  }, [topic, part, requested]);
  return (
    <aside className="guide-panel" aria-label="Kullanım Rehberi" onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      onClose();
    }}>
      <header>
        <GuideSearch value={query} onChange={value => { showPart.current = false; setQuery(value); }} />
        <button type="button" className="icon-btn" aria-label="Rehberi kapat" title="Kapat (Esc)" onClick={onClose}><Icons.Close size={16} aria-hidden="true" /></button>
      </header>
      {query.trim()
        ? <nav className="guide-topics" aria-label="Rehber konuları"><GuideIndex topics={topics} query={query} active={topic.id} onPick={(next, nextPart) => { setQuery(''); onTarget({ topic: next.id, part: nextPart }); }} /></nav>
        : <GuideArticle key={topic.id} topic={topic} part={showPart.current ? part : null} actions={actions} headingRef={heading} />}
      <footer><button type="button" className="btn ghost sm" onClick={() => onAll({ topic: topic.id, part })}>Turlar ve bütün konular <Icons.ArrowRight size={14} aria-hidden="true" /></button></footer>
    </aside>
  );
}
