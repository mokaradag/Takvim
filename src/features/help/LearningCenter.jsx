'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '../../components/icons';
import { GuideEmpty, GuideNotes, GuideSearch, GuideSteps, GuideText } from './GuideParts.jsx';
import { PageSketches } from './PageSketch.jsx';
import { guideTopics, searchGuide } from './guideTopics.js';
import { AUDIENCES, audiencesOf, stepFits } from './tour/tourAudience.js';
import { TOURS, journeyOf, pageTours, tourOpens } from './tour/tourCatalogue.js';
import { tourState } from './tour/tourProgress.js';
import { loadTourSteps } from './tour/tourSteps.js';
import '../../app/styles/learning-center.css';

const KINDS = { baslangic: 'Başlangıç', akis: 'İş akışı', sayfa: 'Sayfa turu' };
const STATUS = { done: 'Tamamlandı', updated: 'Son izlemenizden sonra yenilendi', started: 'Yarım kaldı' };
const START = { new: 'Başlat', started: 'Sürdür', done: 'Yeniden izle', updated: 'Yenilenen turu izle' };

const audienceNames = (audiences) => audiences.map((id) => AUDIENCES.find((audience) => audience.id === id).label).join(' ve ');

/** Tur adı, özeti ya da bölümü aranan sözcükleri içeriyorsa listelenir; yazılarla aynı arama kuralı geçerlidir. */
const searchTours = (tours, query) => searchGuide(tours.map((tour) => ({ tour, title: tour.title, intro: [tour.summary, ...tour.chapters].join(' '), parts: [] })), query).map(({ topic }) => topic.tour);

function Entry({ title, status, selected, onPick }) {
  return (
    <li data-status={status}>
      <button type="button" aria-current={selected ? 'true' : undefined} onClick={onPick}>
        <i aria-hidden="true">{status === 'done' && <Icons.Check size={10} />}</i>
        <span>{title}</span>
        {status === 'started' && <small>Yarım</small>}
        {status === 'updated' && <small>Yenilendi</small>}
        {status === 'done' && <span className="sr-only">Tamamlandı</span>}
      </button>
    </li>
  );
}

/** Sol sütun: kişinin rotası, kalan turlar ve tek başına duran yazılar; aramada eşleşen turlar ve sorular. */
function LearningIndex({ groups, tours, topics, selected, statusOf, onTour, onTopic }) {
  const [query, setQuery] = useState('');
  const found = query.trim() ? { tours: searchTours(tours, query), topics: searchGuide(topics, query) } : null;
  const entry = (tour) => <Entry key={tour.id} title={tour.title} status={statusOf(tour)} selected={tour.id === selected} onPick={() => onTour(tour)} />;
  return (
    <nav className="learning-index" aria-label="Turlar ve yazılar">
      <GuideSearch value={query} onChange={setQuery} placeholder="Örneğin: süzme, kritik yol" />
      {!found && groups.map(({ id, label, detail, items }) => items.length > 0 && (
        <section key={id} aria-label={label}>
          <h2>{label}{detail && <small>{detail}</small>}</h2>
          <ul className={id === 'rota' ? 'is-journey' : undefined}>{items.map((item) => (item.kind ? entry(item) : <Entry key={item.id} title={item.title} status="text" selected={item.id === selected} onPick={() => onTopic(item, null)} />))}</ul>
        </section>
      ))}
      {found && !found.tours.length && !found.topics.length && <GuideEmpty query={query} />}
      {found?.tours.length > 0 && <section aria-label="Turlar"><h2>Turlar</h2><ul>{found.tours.map(entry)}</ul></section>}
      {found?.topics.length > 0 && (
        <section aria-label="Yazılar">
          <h2>Yazılar</h2>
          {found.topics.map(({ topic, parts }) => (
            <div key={topic.id} className="learning-found">
              <button type="button" onClick={() => onTopic(topic, null)}>{topic.title}</button>
              {parts.map((part) => <button type="button" className="is-part" key={part.question} onClick={() => onTopic(topic, part)}>{part.question}</button>)}
            </div>
          ))}
        </section>
      )}
    </nav>
  );
}

/** Yazılı konu: her bölüm kendi sorusunun altında açılır. */
function WrittenTopic({ topic, title, opened, actions }) {
  return (
    <section className="learning-topic" data-topic={topic.id}>
      <h3 tabIndex={-1}>{title}</h3>
      {topic.parts.map((part) => (
        <details key={part.question} open={part === opened || undefined} data-opened={part === opened ? '' : undefined}>
          <summary>{part.question}<Icons.ChevronDown size={14} aria-hidden="true" /></summary>
          <GuideSteps part={part} actions={actions} />
        </details>
      ))}
      <GuideNotes topic={topic} />
    </section>
  );
}

/** Yalnız yönetici önizlemesinde: turun bu kitlenin göreceği bütün adımları, oynatmadan. */
function StepPreview({ tour, audience }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let current = true;
    setState(null);
    loadTourSteps(tour.id).then(({ chapters }) => { if (current) setState({ chapters }); }, () => { if (current) setState({ failed: true }); });
    return () => { current = false; };
  }, [tour.id]);
  return (
    <section className="learning-steps">
      <h3>Adımlar</h3>
      {!state && <p role="status">Adımlar yükleniyor…</p>}
      {state?.failed && <p role="alert">Adımlar yüklenemedi. Turu yeniden seçin.</p>}
      {state?.chapters?.map(({ title, steps }) => (
        <div key={title}>
          <h4>{title}</h4>
          <ol>{steps.filter((step) => stepFits(step, [audience])).map((step) => <li key={step.id}><b>{step.title}</b> <GuideText>{step.text}</GuideText></li>)}</ol>
        </div>
      ))}
    </section>
  );
}

function TourCard({ tour, state, preview, onTour }) {
  const { status, step, chapter } = state;
  const started = status === 'started';
  const start = (from) => onTour({ id: tour.id, from, audience: preview || undefined });
  return (
    <div className="learning-tour">
      <div>
        <ol aria-label="Bölümler">{tour.chapters.map((title, index) => <li key={title}><button type="button" title={`“${title}” bölümünden başlat`} onClick={() => start({ chapter: index })}>{title}</button></li>)}</ol>
        <p>
          <button type="button" className="btn primary" onClick={() => start(started ? { step } : null)}><Icons.Play size={14} aria-hidden="true" /> {START[status]}</button>
          {started && <button type="button" className="btn ghost" onClick={() => start(null)}>Baştan başla</button>}
          <span>{tour.minutes} dakika</span>
          {status !== 'new' && <span className={`learning-status is-${status}`}>
            {status === 'done' && <Icons.Check size={13} aria-hidden="true" />}{status === 'updated' && <Icons.Refresh size={13} aria-hidden="true" />}
            {started ? `“${tour.chapters[chapter]}” bölümünde kaldınız` : STATUS[status]}
          </span>}
        </p>
      </div>
      <PageSketches views={tour.views} names={tour.views.map((view) => pageTours(view)[0].title)} />
    </div>
  );
}

/**
 * Kullanım Rehberi: turlar ve yazılar tek dizinde, seçilenin ayrıntısı yanında.
 *
 * Sistem yöneticisi, bir kitlenin göreceği içeriği **önizler**: yalnızca önerilen sıra ve kitleye yazılmış adımlar
 * değişir. Oturum, yetkiler ve sayfalardaki veriler yöneticinin kendisininkidir; önizlenen tur ilerlemeyi yazmaz.
 *
 * @param {{tour?: string, topic?: string, part?: object, revision?: number} | null} props.target seçili tur ya da yazı;
 *   `revision` başka bir yerden gelen isteği belirtir ve odağı oraya taşır
 */
export default function LearningCenter({ canOpen, canPreview = false, learner, progress, target, onTarget, onTour, actions, onReady }) {
  const [preview, setPreview] = useState('');
  const [reading, setReading] = useState(Boolean(target));
  const body = useRef(null);
  const own = useMemo(() => audiencesOf(learner), [learner]);
  const audiences = preview ? [preview] : own;
  const userId = learner.currentUser?.id;
  const stateOf = (tour) => (preview ? { status: 'new' } : tourState(progress, userId, tour));
  const statusOf = (tour) => stateOf(tour).status;

  const tours = TOURS.filter((tour) => tourOpens(tour, canOpen));
  const topics = guideTopics(canOpen);
  const journey = journeyOf(audiences).filter((tour) => tours.includes(tour));
  const rest = (kind) => tours.filter((tour) => tour.kind === kind && !journey.includes(tour));
  const told = new Set(tours.flatMap((tour) => tour.topics));
  const groups = [
    { id: 'rota', label: preview ? `${audienceNames(audiences)} rotası` : 'Sizin rotanız', detail: preview ? null : `${journey.filter((tour) => ['done', 'updated'].includes(statusOf(tour))).length} / ${journey.length}`, items: journey },
    { id: 'akis', label: 'İş akışları', items: rest('akis') },
    { id: 'sayfa', label: 'Sayfalar', items: rest('sayfa') },
    { id: 'yazi', label: 'Yazılar', items: topics.filter(({ id }) => !told.has(id)) }
  ];
  const ownerOf = (id) => tours.find(({ kind, topics: ids }) => kind === 'sayfa' && ids.includes(id)) ?? tours.find(({ topics: ids }) => ids.includes(id));
  const topic = target?.topic ? topics.find(({ id }) => id === target.topic) : null;
  const unread = journey.find((tour) => ['started', 'new'].includes(statusOf(tour))) ?? journey[0];
  const tour = tours.find(({ id }) => id === target?.tour) ?? (topic ? ownerOf(topic.id) : unread);
  const written = tour ? tour.topics.map((id) => topics.find((item) => item.id === id)).filter(Boolean) : [topic];
  const title = tour?.title ?? topic.title;

  useLayoutEffect(() => { if (target?.revision) setReading(true); }, [target?.revision]);
  const shown = useRef(null);
  useEffect(() => {
    const first = !shown.current;
    shown.current = target;
    if (!target) return;
    const place = body.current.querySelector(target.part ? 'details[data-opened] > summary' : target.topic ? `[data-topic="${target.topic}"] > h3` : 'h2');
    // Dizinden seçince odak dizinde kalır; dar ekranda dizin kapandığı için yazıya geçer.
    const asked = target.revision && (first || target.revision !== first.revision);
    if (!target.topic) body.current.scrollTop = 0;
    else place?.scrollIntoView({ block: target.part ? 'center' : 'start' });
    if (asked || target.part || !document.activeElement?.getClientRects().length) place?.focus({ preventScroll: true });
  }, [target]);
  const ready = useRef(onReady);
  useEffect(() => { ready.current?.(); }, []);

  const pick = (next) => { setReading(true); onTarget(next); };
  const back = () => {
    setReading(false);
    requestAnimationFrame(() => document.querySelector('.learning-index [aria-current]')?.focus());
  };
  return (
    <div className="learning" data-reading={reading || undefined}>
      <LearningIndex groups={groups} tours={tours} topics={topics} selected={tour?.id ?? topic.id} statusOf={statusOf}
        onTour={(next) => pick({ tour: next.id })} onTopic={(next, part) => pick({ topic: next.id, part })} />
      <article ref={body} className="learning-article" tabIndex={0} aria-labelledby="ogrenme-baslik">
        <button type="button" className="btn ghost sm learning-back" onClick={back}><Icons.ArrowLeft size={14} aria-hidden="true" /> Bütün turlar</button>
        <header>
          <div>
            <small>{tour ? KINDS[tour.kind] : 'Yazı'}</small>
            <h2 id="ogrenme-baslik" tabIndex={-1}>{title}</h2>
            <p>{tour?.summary ?? topic.intro}</p>
          </div>
          {canPreview && (
            <label className="learning-preview"><span>İçerik önizlemesi</span>
              <select className="input" value={preview} onChange={(event) => { setPreview(event.target.value); onTarget(null); }}>
                <option value="">Kendi rotam</option>
                {AUDIENCES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
          )}
        </header>
        {preview && <p className="learning-note"><Icons.Info size={14} aria-hidden="true" /> <span>{audienceNames([preview])} için önerilen sırayı ve adımları görüyorsunuz. Yetkiniz ve sayfalardaki veriler sizindir; önizlemede izlenen tur ilerlemenize yazılmaz.</span></p>}
        {tour && <TourCard key={tour.id} tour={tour} state={stateOf(tour)} preview={preview} onTour={onTour} />}
        {preview && tour && <StepPreview tour={tour} audience={preview} />}
        {written.map((item) => <WrittenTopic key={item.id} topic={item} title={written.length > 1 || (tour && item.title !== title) ? item.title : 'Yazılı anlatım'} opened={item === topic ? target.part : null} actions={actions} />)}
      </article>
    </div>
  );
}
