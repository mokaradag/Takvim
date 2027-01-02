'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../components/icons';
import { FOCUSABLE_SELECTOR, useModalFocusTrap } from '../../../hooks/useModalFocusTrap.js';
import { useReducedMotion } from '../../../hooks/useReducedMotion.js';
import { appZoom } from '../../../lib/zoom.js';
import { GuideText } from '../GuideParts.jsx';
import { OpeningStone, TourStone, facetHomes } from './TourStone.jsx';
import { TourDemo } from './TourDemo.jsx';
import { Kesif, useDenemeBicimi } from '../deneme/etkilesimDenemesi.jsx';
import { findAnchor, waitForAnchor } from './tourAnchors.js';
import { placeLabels, scrimPath } from './tourGeometry.js';
import { boxOf, useTourScene } from './useTourScene.js';
import '../../../app/styles/guided-tour.css';

const WALK = 720;

const viewport = () => ({ width: window.innerWidth / appZoom(), height: window.innerHeight / appZoom() });
/** Ana alanın sol kenarı; dar ekranda kenar çubuğu yer kaplamaz. */
const mainLeft = () => Math.max(0, boxOf(document.querySelector('.app > .main') ?? document.body).left);

const pen = () => document.createElement('canvas').getContext('2d');
export const labelWidth = (() => {
  let context;
  return (text) => {
    context ??= pen();
    if (!context) return text.length * 8 + 20;
    context.font = `600 13.5px ${getComputedStyle(document.body).fontFamily}`;
    return Math.ceil(context.measureText(text).width) + 20;
  };
})();

/**
 * Tur sürerken sahnede olan basma ve odak olayları sayfaya ulaşmaz. Açık menüler
 * dışlarına basılınca ya da odak çıkınca kapanır; turun gösterdiği menü, kişi
 * "Sonraki" düğmesine uzanırken kapanmamalıdır.
 */
function useStageIsolation(root, primary, onClose, enabled) {
  // Yerleşim etkisidir: tur küçülürken odak sayfaya verilmeden önce dinleyiciler kalkmış olur.
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    const inside = (event) => root.current?.contains(event.target);
    const swallow = (event) => { if (inside(event)) event.stopPropagation(); };
    // Gösterilen menü odağı kendine çekerse odak anlatıma döner.
    const keep = (event) => {
      if (inside(event)) event.stopPropagation();
      else primary.current?.focus({ preventScroll: true });
    };
    const escape = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    const listeners = [['pointerdown', swallow], ['mousedown', swallow], ['focusin', keep], ['keydown', escape]];
    for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
    return () => { for (const [type, listener] of listeners) window.removeEventListener(type, listener, true); };
  }, [root, primary, onClose, enabled]);
}

/** Pencerenin boyu ve bandın üstünde kalan alan. */
function useStageArea(band, active) {
  const [area, setArea] = useState(() => ({ ...viewport(), left: 0, band: 0 }));
  useLayoutEffect(() => {
    const app = document.querySelector('.app');
    const measure = () => {
      const next = { ...viewport(), left: mainLeft(), band: active ? band.current?.offsetHeight ?? 0 : 0 };
      setArea((current) => (Object.keys(next).every((key) => next[key] === current[key]) ? current : next));
    };
    measure();
    const observer = active && typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (observer && band.current) observer.observe(band.current);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      app?.removeAttribute('data-touring');
      app?.style.removeProperty('--tour-band');
    };
  }, [band, active]);
  // Sayfa, anlatım bandı kadar kısalır; alttaki satırlar bandın arkasında kalmaz.
  useLayoutEffect(() => {
    const app = document.querySelector('.app');
    if (!app || !active) return;
    app.dataset.touring = '';
    app.style.setProperty('--tour-band', `${area.band}px`);
  }, [active, area.band]);
  return area;
}

function Scrim({ region, area }) {
  return (
    <>
      <div className="tour-scrim" style={{ clipPath: scrimPath(region, area) }} />
      {region && <div className="tour-frame" style={{ transform: `translate(${region.left}px, ${region.top}px)`, width: region.right - region.left, height: region.bottom - region.top }} />}
    </>
  );
}

/** Aydınlık bölgedeki işaretin çizgisi ve adı. */
function Callout({ point, label, place, order }) {
  return (
    <div className="tour-callout" style={{ '--i': order }} aria-hidden="true">
      <svg>{['ground', 'line'].map((part) => <path key={part} className={`is-${part}`} pathLength="1" d={`M${point.join(' ')}L${place.end.join(' ')}`} />)}</svg>
      <span style={{ left: place.left, top: place.top, width: place.right - place.left }}>{label}</span>
    </div>
  );
}

/** Küçülen turda denenecek denetimin yerini bir kez gösterip söner. */
function Spot({ path }) {
  const [box, setBox] = useState(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const element = findAnchor(path);
      if (element) setBox(boxOf(element));
    });
    const timer = setTimeout(() => setBox(null), 2600);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [path]);
  return box && <div className="tour-spot" style={{ left: box.left - 5, top: box.top - 5, width: box.right - box.left + 10, height: box.bottom - box.top + 10 }} />;
}

/** Bölümler ve adımları: kaçıncı adımda olunduğunu gösterir, bölüme atlatır. */
function Chapters({ chapters, steps, index, onGo }) {
  const current = steps[index].chapter;
  return (
    <ol className="tour-chapters" aria-label="Turun bölümleri">
      {chapters.map(({ title }, chapter) => {
        const first = steps.findIndex((step) => step.chapter === chapter);
        if (first < 0) return null;
        return (
          <li key={title}>
            <button type="button" aria-current={chapter === current ? 'step' : undefined} onClick={() => onGo(first)}>
              <span>{title}</span>
              <span className="tour-ticks" aria-hidden="true">{steps.map((step, at) => step.chapter === chapter && <i key={step.id} data-state={at < index ? 'past' : at === index ? 'now' : undefined} />)}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Rehberli turun sahnesi.
 *
 * Sayfa kararır, anlatılan bölge aydınlık kalır; Bilgin'in taşı altta durur,
 * yüzleri nokta olup anlatılan yerlere gider. Sayfa tur boyunca tıklanamaz:
 * menüleri tur açar ve kapatır, kayda dokunan hiçbir düğmeye basmaz. Denemek
 * isteyen turu küçültür: sayfa olağan hâline döner, Bilgin ince bir şeritte
 * bekler ve "Sürdür" aynı adıma döndürür.
 *
 * @param {{title: string, steps: object[]}[]} props.chapters
 * @param {number} [props.start] yarım kalan turun ya da seçilen bölümün adımı
 * @param {boolean} [props.direct] açılış ekranını atlayıp doğrudan `start` adımına gider
 * @param {(step: number) => void} props.onStep
 */
export function TourStage({ tour, chapters, start = 0, direct = false, view, navigate, onStep, onFinish, onClose, variant }) {
  const all = useMemo(() => chapters.flatMap(({ steps }, chapter) => steps.map((step) => ({ view: tour.views[0], ...step, chapter }))).map((step, order) => ({ ...step, order })), [tour, chapters]);
  const root = useRef(null);
  const band = useRef(null);
  const stone = useRef(null);
  const primary = useRef(null);
  const center = useRef(null);
  const opener = useRef(null);
  const returnsFocus = useRef(true);
  const [steps, setSteps] = useState(null);
  const [index, setIndex] = useState(0);
  const [present, setPresent] = useState(null);
  const [arrived, setArrived] = useState(false);
  const [resting, setResting] = useState(false);
  const [homes, setHomes] = useState(null);
  const calm = useReducedMotion();
  const running = Boolean(steps);
  const area = useStageArea(band, running);
  const stage = { left: area.left + 10, top: 10, right: area.width - 10, bottom: area.height - area.band - 6 };
  const step = running && !resting && area.band ? steps[index] : null;
  const deneme = useDenemeBicimi({ variant, step, steps, root });
  const scene = useTourScene(deneme.step, stage, { view, navigate });
  const shown = running && !deneme.overview ? scene : null;
  useLayoutEffect(() => { opener.current ??= document.activeElement; }, []);
  // `--z-tour` katmanı: açık pencerenin ve seçim panelinin üstünde, ipucunun altında.
  useModalFocusTrap({ containerRef: root, initialFocusRef: primary, restoreFocusRef: opener, restoreFocusEnabledRef: returnsFocus, onClose, enabled: !resting, priority: 580 });
  useStageIsolation(root, primary, onClose, !resting);

  const opened = useRef({ view, navigate });
  // Tur, o an sayfada olmayan denetimi anlatmaz; sayfa yükleniyorsa ilk işaretini bekler.
  useEffect(() => {
    const control = new AbortController();
    const [home] = tour.views;
    if (home !== opened.current.view) opened.current.navigate(home);
    waitForAnchor(all[0].anchor, { signal: control.signal, timeout: 8000 }).then(() => {
      if (!control.signal.aborted) setPresent(all.filter((item) => item.view !== home || findAnchor(item.anchor)));
    });
    return () => control.abort();
  }, [tour, all]);
  const empty = present?.length === 0;
  const begin = (from) => {
    center.current = stone.current && boxOf(stone.current);
    setIndex(Math.max(0, present.findIndex(({ order }) => order >= from)));
    setSteps(present);
  };
  const skipping = direct && !empty;
  useLayoutEffect(() => { if (skipping && present && !running) begin(start); });

  const rest = (next) => {
    center.current = boxOf(stone.current);
    returnsFocus.current = !next;
    setArrived(false);
    setResting(next);
  };
  const leave = () => {
    if (root.current.contains(document.activeElement)) opener.current?.focus?.();
    onClose();
  };

  // Taş bir önceki yerinden yenisine yürür; yüzleri ancak yerine oturunca ayrılır.
  const tried = resting ? steps[index].open?.at(-1) ?? steps[index].anchor : null;
  useLayoutEffect(() => {
    if (!running) return undefined;
    const control = tried && findAnchor(tried);
    (control?.matches(`summary, ${FOCUSABLE_SELECTOR}`) ? control : primary.current).focus({ preventScroll: true });
    const from = center.current;
    const to = boxOf(stone.current);
    setHomes(facetHomes(to));
    const mark = stone.current.firstElementChild;
    if (from && !calm && variant?.motion !== 'sakin' && mark.animate) {
      mark.animate([
        { transform: `translate(${(from.left + from.right - to.left - to.right) / 2}px, ${(from.top + from.bottom - to.top - to.bottom) / 2}px) scale(${(from.right - from.left) / (to.right - to.left)})` },
        { transform: 'none' }
      ], { duration: WALK, easing: 'cubic-bezier(.5, 0, .15, 1)' });
    }
    if (tried) return undefined;
    const timer = setTimeout(() => setArrived(true), calm || !from ? 0 : WALK);
    return () => clearTimeout(timer);
  }, [running, tried, calm, variant?.motion]);
  useLayoutEffect(() => { if (arrived) setHomes(facetHomes(boxOf(stone.current))); }, [arrived, area]);

  const go = (next) => {
    if (next >= steps.length) { onFinish(); return; }
    setIndex(next);
    onStep(steps[next].order);
    primary.current?.focus({ preventScroll: true });
  };

  const marks = useMemo(() => (shown?.marks ?? []).map((mark) => ({ ...mark, width: labelWidth(mark.label) })), [shown]);
  const places = useMemo(() => (shown?.region ? placeLabels(shown.region, marks, { left: area.left + 10, top: 10, right: area.width - 10, bottom: area.height - area.band - 6 }) : []), [shown, marks, area]);
  const current = running ? steps[index] : null;
  const last = running && index === steps.length - 1;
  // Yeri olmayan işaretin adı banda yazılır; ekran okuyucu hepsini banttan okur.
  const unplaced = marks.filter((_, order) => !places[order]);

  return createPortal(
    <div ref={root} className="tour" {...(resting ? { role: 'region', 'data-resting': '' } : { role: 'dialog', 'aria-modal': true })} aria-label={tour.title} data-motion={variant?.motion}>
      {!resting && !deneme.inviting && <div className="tour-lock" />}
      <Scrim region={shown?.region} area={area} />
      {tried && view === steps[index].view && <Spot path={tried} />}
      {!running && !skipping && (
        <section className="tour-opening">
          <span ref={stone} className="tour-opening-place"><OpeningStone /></span>
          <h2>{tour.title}</h2>
          <p>{empty ? 'Bu sayfada şu an gösterilecek bir şey yok. Kayıtlar yüklenince turu yeniden açın.' : tour.summary}</p>
          <div className="tour-actions">
            {empty ? <button ref={primary} type="button" className="btn primary" onClick={onClose}>Kapat</button> : (
              <>
                <button ref={primary} type="button" className="btn primary" aria-busy={!present} onClick={() => present && begin(start)}>{start ? 'Kaldığınız yerden sürdür' : 'Başla'}</button>
                {start > 0 && <button type="button" className="btn ghost" onClick={() => present && begin(0)}>Baştan başla</button>}
                <button type="button" className="btn ghost" onClick={onClose}>Şimdi değil</button>
              </>
            )}
          </div>
          {!empty && <span className="tour-count">{(present ?? all).length} adım, yaklaşık {tour.minutes} dakika</span>}
        </section>
      )}
      {running && (
        <section ref={band} className="tour-band" style={{ left: area.left }}>
          <span ref={stone} className="tour-stone-place"><TourStone away={arrived ? marks.length : 0} /></span>
          {resting ? (
            <>
              <p className="tour-rest" aria-live="polite"><b>{current.title}</b> <span>{current.invite ?? 'Sayfa kullanıma açık'}.</span></p>
              <footer>
                <span className="tour-count">{index + 1} / {steps.length}</span>
                <button ref={primary} type="button" className="btn primary sm" onClick={() => rest(false)}><Icons.Play size={13} aria-hidden="true" /> Sürdür</button>
              </footer>
            </>
          ) : <>
          {deneme.overview ? <span className="tour-chapters" /> : <Chapters chapters={chapters} steps={steps} index={index} onGo={(next) => { deneme.enter?.(next); go(next); }} />}
          <div key={`${current.id}${deneme.title ?? ''}`} className="tour-text" aria-live="polite">
            <h2>{deneme.title ?? current.title}</h2>
            <p><GuideText>{deneme.text ?? current.text}</GuideText></p>
            {marks.length > 0 && <ul className={unplaced.length ? 'tour-unplaced' : 'sr-only'}>{(unplaced.length ? unplaced : marks).map(({ label }) => <li key={label}>{label}</li>)}</ul>}
          </div>
          {variant?.motion === 'icerik' && current.demo && !deneme.overview && !deneme.inviting && <TourDemo key={`gosterim-${current.id}`} name={current.demo} />}
          <footer>
            {!deneme.overview && <span className="tour-count">{index + 1} / {steps.length}</span>}
            {deneme.actions?.({ primary, go, index }) ?? <div className="tour-actions">
              {index > 0 && <button type="button" className="btn ghost sm" onClick={() => go(index - 1)}>Geri</button>}
              <button ref={primary} type="button" className="btn primary sm" onClick={() => go(index + 1)}>{last ? 'Bitir' : <>Sonraki <Icons.ArrowRight size={14} aria-hidden="true" /></>}</button>
            </div>}
          </footer>
          </>}
          <div className="tour-corner">
            {!resting && !deneme.overview && <button type="button" className="btn ghost sm" title="Turu küçültür; sayfayı kullanıp aynı adımdan sürdürürsünüz" onClick={() => rest(true)}><Icons.Minimize size={14} aria-hidden="true" /> <span>Küçült ve dene</span></button>}
            <button type="button" className="icon-btn" aria-label="Turu kapat" title={resting ? 'Turu kapat' : 'Kapat (Esc)'} onClick={resting ? leave : onClose}><Icons.Close size={16} aria-hidden="true" /></button>
          </div>
        </section>
      )}
      {deneme.overview && arrived && !resting && <Kesif steps={steps} seen={deneme.seen} area={area} onPick={(next) => { deneme.enter(next); go(next); }} />}
      {arrived && marks.map((mark, order) => places[order] && <Callout key={`${shown.step.id}-${mark.label}`} {...mark} place={places[order]} order={order} />)}
      {homes && homes.map((home, order) => {
        const mark = arrived ? marks[order] : null;
        const [x, y] = mark?.point ?? home;
        return <i key={order} className={`tour-dot${order ? '' : ' is-node'}`} data-home={mark ? undefined : ''} style={{ '--i': order, transform: `translate(${x}px, ${y}px)` }} />;
      })}
    </div>,
    document.body
  );
}
