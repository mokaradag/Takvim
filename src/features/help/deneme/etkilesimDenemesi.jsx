'use client';
import { useEffect, useMemo, useState } from 'react';
import { placeLabels } from '../tour/tourGeometry.js';
import { findAnchor } from '../tour/tourAnchors.js';
import { boxOf } from '../tour/useTourScene.js';
import { labelWidth } from '../tour/TourStage.jsx';

/** Kontrol noktası B · geçici deneme: "sen dene" ve "serbest keşif" biçimleri. */
export function useDenemeBicimi({ variant, step, root }) {
  const [opened, setOpened] = useState(() => new Set());
  const [overview, setOverview] = useState(variant?.mode === 'kesif');
  const [seen, setSeen] = useState(() => new Set());
  const inviting = variant?.mode === 'dene' && step?.open && !opened.has(step.id) ? step.open.at(-1) : null;
  const scene = useMemo(() => (inviting ? { ...step, open: [], lit: [inviting], marks: [{ at: inviting, y: .95, label: 'Buraya basın' }] } : step), [step, inviting]);
  useEffect(() => {
    if (!inviting) return undefined;
    const done = () => setOpened((current) => new Set(current).add(step.id));
    // Sayfa değil tur açar: yalnız gösterilen düğme basılabilir, başka hiçbir yer tepki vermez.
    const press = (event) => {
      if (!event.isTrusted || root.current?.contains(event.target)) return;
      event.stopPropagation(); event.preventDefault();
      if (event.type === 'click' && findAnchor(inviting)?.contains(event.target)) done();
    };
    for (const type of ['pointerdown', 'mousedown', 'click']) window.addEventListener(type, press, true);
    return () => { for (const type of ['pointerdown', 'mousedown', 'click']) window.removeEventListener(type, press, true); };
  }, [inviting, step, root]);
  if (inviting) return {
    step: scene, inviting, title: step.invite, text: 'Aydınlık düğmeye siz basın; açılan yeri birlikte okuyalım.',
    actions: ({ primary, go, index }) => <div className="tour-actions">
      <button type="button" className="btn ghost sm" onClick={() => go(index + 1)}>Atla</button>
      <button ref={primary} type="button" className="btn primary sm" onClick={() => setOpened(new Set(opened).add(step.id))}>Benim için aç</button>
    </div>
  };
  if (variant?.mode !== 'kesif') return { step: scene };
  const enter = (next) => { setOverview(false); setSeen(new Set(seen).add(next)); };
  if (overview) return {
    step: null, overview, seen, enter, title: 'Neyi merak ediyorsunuz?', text: 'Bir noktaya basın; Bilgin o bölümü açıp anlatır. İsterseniz baştan sona sırayla da gösterir.',
    actions: ({ primary, go }) => <div className="tour-actions"><button ref={primary} type="button" className="btn primary sm" onClick={() => { enter(0); go(0); }}>Sırayla göster</button></div>
  };
  return {
    step: scene, seen, enter,
    actions: ({ primary, go, index }) => <div className="tour-actions">
      <button type="button" className="btn ghost sm" onClick={() => { enter(index + 1); go(index + 1); }}>Sonraki</button>
      <button ref={primary} type="button" className="btn primary sm" onClick={() => setOverview(true)}>Bütün noktalar</button>
    </div>
  };
}

/** Sayfadaki bütün denetimler birer nokta. */
export function Kesif({ steps, seen, area, onPick }) {
  const marks = useMemo(() => steps.flatMap((step, index) => {
    const element = findAnchor(step.open?.at(-1) ?? step.anchor);
    if (!element) return [];
    const box = boxOf(element);
    const wide = box.right - box.left > 260;
    const point = [wide ? box.left + 130 : (box.left + box.right) / 2, (box.top + box.bottom) / 2];
    return [{ index, label: step.name, point, width: labelWidth(step.name) + 4, box: { left: point[0] - 2, right: point[0] + 2, top: point[1] - 2, bottom: point[1] + 2 } }];
  }), [steps]);
  const places = useMemo(() => placeLabels(null, marks, { left: area.left + 10, top: 10, right: area.width - 10, bottom: area.height - area.band }), [marks, area]);
  return marks.map(({ index, label, point, width }, order) => places[order] && (
    <button key={label} type="button" className="kesif-isaret" data-goruldu={seen.has(index) ? '' : undefined} style={{ '--i': order }} onClick={() => onPick(index)}>
      <svg style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}><path d={`M${point.join(' ')}L${places[order].end.join(' ')}`} stroke="#fff" strokeWidth="1.4" /></svg>
      <span style={{ left: places[order].left, top: places[order].top, width }}>{label}</span>
      <i style={{ transform: `translate(${point[0]}px, ${point[1]}px)` }} />
    </button>
  ));
}
