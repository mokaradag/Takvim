'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { GuideEmpty, GuideSearch, GuideSteps, GuideText } from './GuideParts.jsx';
import { GUIDE_GROUPS, searchGuide } from './guideTopics.js';

/** Konunun yazısı. Açılması istenen bölüm görünür yere gelir ve odağı alır. `request` değişince aynı yer yeniden açılır. */
function GuideArticle({ topic, part, request, actions, headingRef }) {
  const body = useRef(null);
  const base = useId();
  useEffect(() => {
    const target = part && body.current?.querySelector(`[data-part="${topic.parts.indexOf(part)}"]`);
    if (target) {
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    } else if (body.current) body.current.scrollTop = 0;
  }, [topic, part, request]);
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

function GuideNotes({ topic }) {
  return (
    <>
      {topic.keys && <section><h3>Kısayollar</h3><dl>{topic.keys.map(([keys, text]) => (
        <div key={text}><dt>{keys.map((name) => <kbd key={name}>{name}</kbd>)}</dt><dd>{text}</dd></div>
      ))}</dl></section>}
      {topic.notes && <section><h3>Bilmeniz iyi olur</h3><ul>{topic.notes.map((note) => <li key={note}><GuideText>{note}</GuideText></li>)}</ul></section>}
    </>
  );
}

/** Aranabilir konu listesi. Aramada eşleşen bölümler konunun altında ayrıca seçilir. */
function GuideIndex({ topics, query, active, onPick }) {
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

/** Bütün konular görev sorusu olarak; yanıtı sorunun altında açılır. */
function GuideQuestions({ topics, actions, part: opened, selected }) {
  const [query, setQuery] = useState('');
  const root = useRef(null);
  const found = searchGuide(topics, query);
  useEffect(() => {
    const target = root.current?.querySelector('details[data-opened] summary, [data-selected] > h3');
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  }, [opened, selected]);
  return (
    <div className="guide-questions" ref={root}>
      <h2>Ne yapmak istiyorsunuz?</h2>
      <GuideSearch large value={query} onChange={setQuery} />
      {!found.length && <GuideEmpty query={query} />}
      {found.map(({ topic, parts }) => (
        <section key={topic.id} data-selected={!opened && selected === topic.id ? '' : undefined}>
          <h3 tabIndex={-1}>{topic.title}</h3>
          {parts.map((part) => (
            <details key={part.question} open={part === opened || undefined} data-opened={part === opened ? '' : undefined}>
              <summary>{part.question}<Icons.ChevronDown size={14} aria-hidden="true" /></summary>
              <GuideSteps part={part} actions={actions} />
            </details>
          ))}
          <GuideNotes topic={topic} />
        </section>
      ))}
    </div>
  );
}

/** Kullanım Rehberi sayfası: konu listesi ve yazı ya da soru listesi. `target`, başka bir yerden açılan konu ve bölümdür. */
export function HelpView({ topics, layout, target, onTarget, actions }) {
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(false);
  useLayoutEffect(() => {
    if (target?.revision) setListOpen(false);
  }, [target?.revision]);
  const heading = useRef(null);
  const topic = topics.find(({ id }) => id === target?.topic) || topics[0];
  if (layout === 'sorular') return <GuideQuestions key={target?.revision} topics={topics} actions={actions} selected={target?.topic} part={target?.part} />;
  const pick = (next, part) => {
    onTarget({ topic: next.id, part });
    // Dar ekranda liste kapanır; odak, açılan konunun başlığına geçer.
    if (listOpen && !part) requestAnimationFrame(() => heading.current?.focus());
    setListOpen(false);
  };
  return (
    <div className="guide">
      <nav className="guide-index" aria-label="Rehber konuları" data-open={listOpen || undefined}>
        <GuideSearch value={query} onChange={value => { setQuery(value); setListOpen(Boolean(value)); }} />
        <button type="button" className="btn guide-list-toggle" aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}><Icons.List size={14} aria-hidden="true" /> Konular</button>
        <div className="guide-topics"><GuideIndex topics={topics} query={query} active={topic.id} onPick={pick} /></div>
      </nav>
      <GuideArticle key={topic.id} topic={topic} part={target?.part} request={target} actions={actions} headingRef={heading} />
    </div>
  );
}

/** Çalışılan sayfanın konusu, sayfanın yanında. Sayfa değişince konu da değişir; odağı yalnız istenerek açılınca (`requested`) alır. */
export function GuidePanel({ topics, topic, part, requested, actions, onTarget, onAll, onClose }) {
  const [query, setQuery] = useState('');
  const heading = useRef(null);
  const showPart = useRef(requested);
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
      <footer><button type="button" className="btn ghost sm" onClick={onAll}>Bütün konular <Icons.ArrowRight size={14} aria-hidden="true" /></button></footer>
    </aside>
  );
}
