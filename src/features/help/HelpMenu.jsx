'use client';
import { AnchoredPopover } from '../../components/AnchoredPopover.jsx';
import { AssistantMark } from '../../components/AssistantMark.jsx';
import { Icons } from '../../components/icons';
import { topicOfView } from './guideTopics.js';
import { pageTours, tourOpens } from './tour/tourCatalogue.js';
import { tourState } from './tour/tourProgress.js';
import '../../app/styles/learning-center.css';

/** Sayfanın turu, bölümleri ve yazısı; en altta bütün turlar. */
export default function HelpMenu({ anchorRef, view, canOpen, userId, progress, onTour, onTopic, onAll, onClose }) {
  const [tour, ...others] = pageTours(view).filter((item) => tourOpens(item, canOpen));
  const topic = topicOfView(view);
  const { status, step, chapter } = tourState(progress, userId, tour);
  const started = status === 'started';
  return (
    <AnchoredPopover dismissOnSuspend anchor={anchorRef.current} align="end" label={`${tour.title} yardımı`} className="help-menu" onClose={onClose} restoreFocusRef={anchorRef}>
      <header><AssistantMark size={34} /><div><h2>{tour.title}</h2><p>{tour.summary}</p></div></header>
      <div className="help-menu-start">
        <button type="button" className="btn primary" data-autofocus="" onClick={() => onTour({ id: tour.id, from: started ? { step } : null })}>
          <Icons.Play size={14} aria-hidden="true" /> {started ? 'Turu sürdür' : status === 'new' ? 'Turu başlat' : 'Turu yeniden izle'}
          <span>{started ? tour.chapters[chapter] : `${tour.minutes} dk`}</span>
        </button>
        {started && <button type="button" className="btn ghost" onClick={() => onTour({ id: tour.id, from: null })}>Baştan başla</button>}
      </div>
      {status === 'updated' && <p className="help-menu-note"><Icons.Refresh size={13} aria-hidden="true" /> Son izlemenizden sonra yenilendi.</p>}
      <h3>Doğrudan bir bölüme geçin</h3>
      <ul>
        {tour.chapters.map((title, index) => <li key={title}><button type="button" onClick={() => onTour({ id: tour.id, from: { chapter: index } })}>{title}<Icons.ArrowRight size={14} aria-hidden="true" /></button></li>)}
        {others.map((item) => <li key={item.id}><button type="button" onClick={() => onTour({ id: item.id, from: null })}>{item.title}<small>{item.minutes} dk</small></button></li>)}
      </ul>
      <footer>
        <button type="button" onClick={() => onTopic(topic.id)}><Icons.FileText size={14} aria-hidden="true" /> {topic.title} yazısı</button>
        <button type="button" onClick={onAll}><Icons.List size={14} aria-hidden="true" /> Bütün turlar</button>
      </footer>
    </AnchoredPopover>
  );
}
