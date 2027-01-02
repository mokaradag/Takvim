'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../../../components/icons';
import { FOCUSABLE_SELECTOR, useModalFocusTrap } from '../../../hooks/useModalFocusTrap.js';
import { useReducedMotion } from '../../../hooks/useReducedMotion.js';
import { appZoom } from '../../../lib/zoom.js';
import { GuideText } from '../GuideParts.jsx';
import { OpeningStone, TourStone, facetHomes } from './TourStone.jsx';
import { TourDemo } from './TourDemo.jsx';
import { findAnchor, openAnchor, waitForAnchor } from './tourAnchors.js';
import { stepFits } from './tourAudience.js';
import { placeLabels, scrimPath } from './tourGeometry.js';
import { boxOf, useTourScene } from './useTourScene.js';
import '../../../app/styles/guided-tour.css';

const WALK = 720;
const LATE = 700;
const EMPTY = 'Bu sayfada şu an gösterilecek bir şey yok. Kayıtlar yüklenince turu yeniden açın.';
const MISSING = 'Bu bölüm şu an sayfanızda yok; kaydı ya da yetkisi olunca burada görünür.';

const viewport = () => ({ width: window.innerWidth / appZoom(), height: window.innerHeight / appZoom() });
/** Ana alanın sol kenarı; dar ekranda kenar çubuğu yer kaplamaz. */
const mainLeft = () => Math.max(0, boxOf(document.querySelector('.app > .main') ?? document.body).left);

const labelWidth = (() => {
  let context;
  return (text) => {
    context ??= document.createElement('canvas').getContext('2d');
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
      document.body.removeAttribute('data-touring');
      for (const name of ['--tour-band', '--tour-height']) document.body.style.removeProperty(name);
    };
  }, [band, active]);
  // Sayfa ve açık pencere, anlatım bandı kadar kısalır; alttaki satırlar ve düğmeler bandın arkasında kalmaz.
  useLayoutEffect(() => {
    if (!active) return;
    document.body.dataset.touring = '';
    document.body.style.setProperty('--tour-band', `${area.band}px`);
    document.body.style.setProperty('--tour-height', `${area.height - area.band}px`);
  }, [active, area.band, area.height]);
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
  const list = useRef(null);
  // Dar ekranda adlar tek satırda yana kayar; bulunulan bölüm başta durur.
  useLayoutEffect(() => {
    const own = list.current.querySelector('[aria-current]');
    list.current.scrollLeft = own ? own.parentElement.offsetLeft - list.current.offsetLeft : 0;
  }, [current]);
  return (
    <ol ref={list} className="tour-chapters" aria-label="Turun bölümleri">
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
 * @param {{chapters: {title: string, steps: object[]}[], outcome: string, enter?: string, empty?: string}} props.content
 *   Adım: `anchor` yeri, `lit` aydınlanan öğeler, `open` açılacak menüler, `marks` adlandırılan noktalar, `needs` yoksa
 *   anlatılanın sayfada bulunmadığı söylenen bölüm, `for` adımın yazıldığı kitleler.
 *   `enter` bütün turun geçtiği sekme ya da projedir; küçülünce de açık kalır. `empty`, anlatılacak bir şey yoksa yazılır
 * @param {string[]} props.audiences yalnız bir kitleye yazılmış adımları seçer
 * @param {{step?: number, chapter?: number} | null} props.from açılışı atlayıp gidilecek adım ya da bölüm
 * @param {(position: {step: number, chapter: number}) => void} props.onStep
 * @param {() => void} props.onFinish sonraki bir bölümden başlatılan turun sonunda çağrılmaz; baştaki adımlar görülmemiştir
 * @param {{title: string} | null} props.next bitince önerilen tur
 */
export function TourStage({ tour, content, audiences, from = null, view, navigate, next = null, returnFocusRef, onStep, onFinish, onNext, onRestart, onAll, onClose }) {
  const { chapters, outcome, enter, empty: emptyText = EMPTY } = content;
  const all = useMemo(() => chapters
    .flatMap(({ steps }, chapter) => steps.map((step) => ({ view: tour.views[0], marks: [], ...step, chapter })))
    .map((step, order) => ({ ...step, order }))
    .filter((step) => stepFits(step, audiences)), [tour, chapters, audiences]);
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
  const [done, setDone] = useState(false);
  const [homes, setHomes] = useState(null);
  const calm = useReducedMotion();
  const partial = from?.chapter > 0;
  const running = Boolean(steps) && !done;
  const area = useStageArea(band, running);
  const stage = { left: area.left + 10, top: 10, right: area.width - 10, bottom: area.height - area.band - 6 };
  const scene = useTourScene(running && !resting && area.band ? steps[index] : null, stage, { view, navigate });
  const shown = running ? scene : null;
  useLayoutEffect(() => { opener.current ??= document.activeElement; }, []);
  // `--z-tour` katmanı: açık pencerenin ve seçim panelinin üstünde, ipucunun altında.
  useModalFocusTrap({ containerRef: root, initialFocusRef: primary, restoreFocusRef: returnFocusRef, restoreFocusEnabledRef: returnsFocus, onClose, enabled: !resting, priority: 580 });
  useStageIsolation(root, primary, onClose, !resting);

  const opened = useRef({ view, navigate });
  // Tur, o an sayfada olmayan denetimi anlatmaz; sayfa yükleniyorsa ilk işaretini bekler.
  useEffect(() => {
    const control = new AbortController();
    const wait = (path) => waitForAnchor(path, { signal: control.signal, timeout: 8000 });
    const [home] = tour.views;
    let close = null;
    if (home !== opened.current.view) opened.current.navigate(home);
    (async () => {
      // `sayfa.kapali`: sayfa bu oturumda çalışmadığını kendisi söylüyor; işaret boşuna beklenmez.
      const ready = () => Promise.race([wait(all[0].anchor), wait('sayfa.kapali')]);
      if (enter) {
        await Promise.race([wait(enter), ready()]);
        if (!control.signal.aborted) close = openAnchor(findAnchor(enter));
      }
      if (!control.signal.aborted) await ready();
      // Sayfanın geri kalanı ilk işaretten biraz sonra gelebilir (Bilgin'in hazırlığı gibi).
      const rest = all.filter((item) => item.view === home);
      if (!findAnchor('sayfa.kapali')) await Promise.all(rest.map((item) => waitForAnchor(item.anchor, { signal: control.signal, timeout: LATE })));
      if (!control.signal.aborted) setPresent(all.filter((item) => !rest.includes(item) || findAnchor(item.anchor)));
    })();
    return () => { control.abort(); close?.(); };
  }, [tour, all, enter]);
  const empty = present?.length === 0;
  const begin = (position) => {
    center.current = stone.current && boxOf(stone.current);
    setIndex(Math.max(0, position ? present.findIndex(({ order, chapter }) => (position.chapter == null ? order >= position.step : chapter >= position.chapter)) : 0));
    setSteps(present);
  };
  const skipping = Boolean(from) && !empty;
  useLayoutEffect(() => { if (skipping && present && !steps) begin(from); });

  const rest = (value) => {
    center.current = boxOf(stone.current);
    returnsFocus.current = !value;
    setArrived(false);
    setResting(value);
  };
  const leave = () => {
    if (root.current.contains(document.activeElement)) (opener.current?.isConnected ? opener.current : returnFocusRef?.current)?.focus?.();
    onClose();
  };

  // Taş bir önceki yerinden yenisine yürür; yüzleri ancak yerine oturunca ayrılır.
  const tried = resting ? steps[index].open?.at(-1) ?? steps[index].anchor : null;
  useLayoutEffect(() => {
    if (!running && !done) return undefined;
    const control = tried && findAnchor(tried);
    (control?.matches(`summary, ${FOCUSABLE_SELECTOR}`) ? control : primary.current).focus({ preventScroll: true });
    const start = center.current;
    const end = boxOf(stone.current);
    setHomes(running ? facetHomes(end) : null);
    const mark = stone.current.firstElementChild;
    if (start && !calm && mark.animate) {
      mark.animate([
        { transform: `translate(${(start.left + start.right - end.left - end.right) / 2}px, ${(start.top + start.bottom - end.top - end.bottom) / 2}px) scale(${(start.right - start.left) / (end.right - end.left)})` },
        { transform: 'none' }
      ], { duration: WALK, easing: 'cubic-bezier(.5, 0, .15, 1)' });
    }
    if (tried || done) return undefined;
    const timer = setTimeout(() => setArrived(true), calm || !start ? 0 : WALK);
    return () => clearTimeout(timer);
  }, [running, done, tried, calm]);
  useLayoutEffect(() => { if (arrived && running) setHomes(facetHomes(boxOf(stone.current))); }, [arrived, running, area]);

  const go = (to) => {
    if (to >= steps.length) {
      center.current = boxOf(stone.current);
      setArrived(false);
      setDone(true);
      if (!partial) onFinish();
      return;
    }
    setIndex(to);
    onStep({ step: steps[to].order, chapter: steps[to].chapter });
    primary.current?.focus({ preventScroll: true });
  };

  const marks = useMemo(() => (shown?.marks ?? []).map((mark) => ({ ...mark, width: labelWidth(mark.label) })), [shown]);
  const places = useMemo(() => (shown?.region ? placeLabels(shown.region, marks, shown.stage) : []), [shown, marks]);
  const current = running ? steps[index] : null;
  // Yeni adımın sahnesi ölçülene dek bölge eski yerinde bekler; eski adlar yeni anlatımın yanında kalmaz.
  const placed = Boolean(current) && shown?.step === current;
  const missing = placed && (shown.missing || !shown.region);
  // Yeri olmayan işaretin adı banda yazılır; ekran okuyucu hepsini banttan okur.
  const unplaced = marks.filter((_, order) => !places[order]);

  return createPortal(
    <div ref={root} className="tour" {...(resting ? { role: 'region', 'data-resting': '' } : { role: 'dialog', 'aria-modal': true })} aria-label={tour.title}>
      {!resting && <div className="tour-lock" />}
      <Scrim region={shown?.region} area={area} />
      {tried && view === steps[index].view && <Spot path={tried} />}
      {!steps && !skipping && (
        <section className="tour-opening">
          <span ref={stone} className="tour-opening-place"><OpeningStone /></span>
          <h2>{tour.title}</h2>
          <p>{empty ? emptyText : tour.summary}</p>
          <div className="tour-actions">
            {empty ? <button ref={primary} type="button" className="btn primary" onClick={onClose}>Kapat</button> : (
              <>
                <button ref={primary} type="button" className="btn primary" aria-busy={!present} onClick={() => present && begin(null)}>Başla</button>
                <button type="button" className="btn ghost" onClick={onClose}>Şimdi değil</button>
              </>
            )}
          </div>
          {!empty && <span className="tour-count">{(present ?? all).length} adım, yaklaşık {tour.minutes} dakika</span>}
        </section>
      )}
      {done && (
        <section className="tour-opening is-done" aria-live="polite">
          <span ref={stone} className="tour-opening-place"><TourStone away={0} /></span>
          <small>{partial ? 'Turun sonuna geldiniz' : <><Icons.Check size={14} aria-hidden="true" /> Tur tamamlandı</>}</small>
          <h2>{outcome}</h2>
          <div className="tour-actions">
            <button ref={primary} type="button" className="btn primary" onClick={onClose}>Sayfaya dön</button>
            {partial && <button type="button" className="btn ghost" onClick={onRestart}>Baştan izle</button>}
            {!partial && next && <button type="button" className="btn ghost" onClick={() => onNext(next)}>Sıradaki: {next.title} <Icons.ArrowRight size={14} aria-hidden="true" /></button>}
            <button type="button" className="btn ghost" onClick={onAll}>Bütün turlar</button>
          </div>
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
          ) : (
            <>
              <Chapters chapters={chapters} steps={steps} index={index} onGo={go} />
              <div key={current.id} className="tour-text" aria-live="polite">
                <h2>{current.title}</h2>
                <p><GuideText>{current.text}</GuideText></p>
                {missing && <p className="tour-missing">{MISSING}</p>}
                {placed && marks.length > 0 && <ul className={unplaced.length ? 'tour-unplaced' : 'sr-only'}>{(unplaced.length ? unplaced : marks).map(({ label }) => <li key={label}>{label}</li>)}</ul>}
              </div>
              {current.demo && <TourDemo key={`gosterim-${current.id}`} name={current.demo} />}
              <footer>
                <span className="tour-count">{index + 1} / {steps.length}</span>
                <div className="tour-actions">
                  {index > 0 && <button type="button" className="btn ghost sm" onClick={() => go(index - 1)}>Geri</button>}
                  <button ref={primary} type="button" className="btn primary sm" onClick={() => go(index + 1)}>{index === steps.length - 1 ? 'Bitir' : <>Sonraki <Icons.ArrowRight size={14} aria-hidden="true" /></>}</button>
                </div>
              </footer>
            </>
          )}
          <div className="tour-corner">
            {!resting && <button type="button" className="btn ghost sm" title="Turu küçültür; sayfayı kullanıp aynı adımdan sürdürürsünüz" onClick={() => rest(true)}><Icons.Minimize size={14} aria-hidden="true" /> <span>Küçült ve dene</span></button>}
            <button type="button" className="icon-btn" aria-label="Turu kapat" title={resting ? 'Turu kapat' : 'Kapat (Esc)'} onClick={resting ? leave : onClose}><Icons.Close size={16} aria-hidden="true" /></button>
          </div>
        </section>
      )}
      {arrived && placed && marks.map((mark, order) => places[order] && <Callout key={`${shown.step.id}-${mark.label}`} {...mark} place={places[order]} order={order} />)}
      {homes && homes.map((home, order) => {
        const mark = arrived ? marks[order] : null;
        const [x, y] = mark?.point ?? home;
        return <i key={order} className={`tour-dot${order ? '' : ' is-node'}`} data-home={mark ? undefined : ''} style={{ '--i': order, transform: `translate(${x}px, ${y}px)` }} />;
      })}
    </div>,
    document.body
  );
}
