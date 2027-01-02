'use client';
import { useEffect, useRef, useState } from 'react';
import { AnchoredPopover } from '../../../components/AnchoredPopover.jsx';
import { AssistantMark } from '../../../components/AssistantMark.jsx';
import { Icons } from '../../../components/icons';
import GuidedTour from '../tour/GuidedTour.jsx';
import { GuideSteps, GuideText } from '../GuideParts.jsx';
import { topicOfView } from '../guideTopics.js';
import { TOURS } from '../tour/tourCatalogue.js';
import './ogrenme-deneme.css';

let kaldigi = 0;

/** Kontrol noktaları B–E · geçici deneme. Seçimden sonra kaldırılır. */
function Menu({ anchor, tur, topic, onTur, onRehber, onKapat }) {
  return (
    <AnchoredPopover anchor={anchor} align="end" label={`${tur.title} yardımı`} className="yardim-menusu" onClose={onKapat}>
      <header><AssistantMark size={34} /><div><h2>{tur.title}</h2><p>{tur.summary}</p></div></header>
      <button type="button" className="btn primary" onClick={() => onTur(0)}><Icons.Play size={14} aria-hidden="true" /> Turu başlat <span>{tur.minutes} dk</span></button>
      <h3>Doğrudan bir bölüme geçin</h3>
      <ul>{tur.chapters.map((ad, i) => <li key={ad}><button type="button" onClick={() => onTur(i)}>{ad}<Icons.ArrowRight size={14} aria-hidden="true" /></button></li>)}</ul>
      <footer>
        <button type="button" onClick={onRehber}><Icons.FileText size={14} aria-hidden="true" /> {topic.title} yazısı</button>
        <button type="button" onClick={onRehber}><Icons.Help size={14} aria-hidden="true" /> Bütün turlar</button>
      </footer>
    </AnchoredPopover>
  );
}

function Panel({ tur, topic, onTur, onRehber, onKapat }) {
  const baslik = useRef(null);
  useEffect(() => {
    const govde = document.querySelector('.main-body');
    govde.classList.add('yardim-acik');
    dispatchEvent(new Event('resize'));
    baslik.current.focus({ preventScroll: true });
    return () => { govde.classList.remove('yardim-acik'); dispatchEvent(new Event('resize')); };
  }, []);
  return (
    <aside className="yardim-paneli" aria-label="Bu sayfanın yardımı" onKeyDown={(event) => event.key === 'Escape' && onKapat()}>
      <header><h2 ref={baslik} tabIndex={-1}>{tur.title}</h2><button type="button" className="icon-btn" aria-label="Yardımı kapat" title="Kapat (Esc)" onClick={onKapat}><Icons.Close size={16} aria-hidden="true" /></button></header>
      <div className="yardim-tur"><AssistantMark size={40} /><p>{tur.summary}</p><button type="button" className="btn primary" onClick={() => onTur(0)}><Icons.Play size={14} aria-hidden="true" /> Turu başlat <span>{tur.minutes} dk</span></button></div>
      <h3>Bu sayfada</h3>
      {topic.parts.map((part) => <details key={part.title}><summary>{part.title}<Icons.ChevronDown size={14} aria-hidden="true" /></summary><GuideSteps part={part} actions={{ can: () => false }} /></details>)}
      {topic.notes && <ul>{topic.notes.map((not) => <li key={not}><GuideText>{not}</GuideText></li>)}</ul>}
      <footer><button type="button" className="btn ghost sm" onClick={onRehber}>Bütün turlar ve yazılar <Icons.ArrowRight size={14} aria-hidden="true" /></button></footer>
    </aside>
  );
}

export default function OgrenmeDeneme({ secenek, anchor, view, navigate, onKapat }) {
  const bicim = secenek.get('yardim') || '1';
  const [basla, setBasla] = useState(bicim === '1' ? 0 : null);
  // Denemede adımları yazılmış tek tur Liste'dir; sayfa değişse de tur aynı kalır.
  const [tur] = useState(() => TOURS.find(({ id }) => id === 'liste'));
  const topic = topicOfView('veri');
  const rehber = () => { onKapat(); navigate('yardim'); };
  if (basla !== null) return <GuidedTour tour={tur} start={basla ? [0, 2, 7, 9][basla] : kaldigi} direct={basla > 0} view={view} navigate={navigate} onStep={(adim) => { kaldigi = adim; }} onFinish={() => { kaldigi = 0; onKapat(); }} onClose={onKapat} variant={{ mode: secenek.get('tur'), motion: secenek.get('hareket') || 'nokta' }} />;
  const ortak = { anchor, tur, topic, onTur: setBasla, onRehber: rehber, onKapat };
  return bicim === '2' ? <Menu {...ortak} /> : <Panel {...ortak} />;
}
