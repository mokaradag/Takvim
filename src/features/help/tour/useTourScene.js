'use client';
import { useEffect, useRef, useState } from 'react';
import { appZoom } from '../../../lib/zoom.js';
import { findAnchor, findAnchors, openAnchor, settle, waitForAnchor } from './tourAnchors.js';
import { litRegion, markPoint } from './tourGeometry.js';

const SAME_PAGE = 1500;
const NEW_PAGE = 8000;
// Uzun listede aynı addaki satırların yalnız ilkleri ölçülür.
const SAMPLE = 60;

/** Kutunun yazı boyutu yakınlaştırmasından arındırılmış hâli. */
const unzoomed = ({ left, top, right, bottom }, zoom = appZoom()) => ({ left: left / zoom, top: top / zoom, right: right / zoom, bottom: bottom / zoom });

/** Öğenin yazı boyutu yakınlaştırmasından arındırılmış kutusu. */
export const boxOf = (element) => unzoomed(element.getBoundingClientRect());

const meet = (a, b) => {
  const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return box.right > box.left && box.bottom > box.top ? box : null;
};

/** Kaydırma kaplarının dışında kalan kısmı atılmış kutu (ekran ölçüsünde); öğe hiç görünmüyorsa `null`. */
function seenRect(element) {
  let box = element.getBoundingClientRect();
  for (let node = element; box && node.parentElement; node = node.parentElement) {
    if (getComputedStyle(node).position === 'fixed') break;
    if (getComputedStyle(node.parentElement).overflow !== 'visible') box = meet(box, node.parentElement.getBoundingClientRect());
  }
  return box;
}

const seenBox = (element) => {
  const box = seenRect(element);
  return box && unzoomed(box);
};

/** Öğeyi taşıyan, sayfadan bağımsız duran en yakın yüzey: dar ekranda kişi özeti gibi bölümler de böyle açılır. */
function floating(element) {
  for (let node = element; node; node = node.parentElement) if (getComputedStyle(node).position === 'fixed') return node;
  return null;
}

/** Aydınlık bölgenin taşamayacağı alan: öğelerin bulunduğu pencere, kenar çubuğu ya da sayfa. Menüler ekranın her yerinde durabilir. */
function boundsOf(elements, stage) {
  const [first] = elements;
  const hosts = first ? [first.closest('[role="dialog"], .task-window'), floating(first), first.closest('.sidebar'), first.closest('.app > .main > :not(.topbar)')] : [];
  for (const host of hosts) {
    if (!host || !elements.every((element) => host.contains(element))) continue;
    const { left, top, right } = boxOf(host);
    return { ...stage, left: left - 4, top: Math.max(top - 4, stage.top), right: Math.min(right + 4, stage.right + 8) };
  }
  return { ...stage, left: 0 };
}

/** Öğenin sağ ya da sol ucu, verilen yükseklikte, sabit bir sütunun ya da başlığın altında mı? Turun kendi sahnesi sayılmaz. */
function covered(element, box, y = (box.top + box.bottom) / 2) {
  return [box.left + 3, box.right - 3].some((x) => {
    const top = document.elementsFromPoint(x, y).find((item) => !item.closest('.tour'));
    return top && !element.contains(top) && !top.contains(element);
  });
}

/** Yolun ekranda bütünüyle, yoksa bir bölümüyle görünen ilk örneği; hiçbiri görünmüyorsa ilki. */
function inView(path) {
  const elements = findAnchors(path).slice(0, SAMPLE);
  const clear = (element) => { const box = seenRect(element); return box && !covered(element, box); };
  const whole = (element) => {
    const box = seenRect(element);
    return box && box.bottom - box.top >= element.getBoundingClientRect().height - 1
      && !covered(element, box, box.top + 3) && !covered(element, box, box.bottom - 3);
  };
  return elements.find(whole) ?? elements.find(clear) ?? elements[0] ?? null;
}

/**
 * Kaydırma kapları öğeyi gösteriyorsa sayfa yerinden oynamaz. Kabına sığmayan uzun tablonun başının
 * görünmesi yeter; ortalansa başlığı ekranın dışında kalırdı. Kabından geniş çizelge ise bulunduğu günde kalır.
 */
function reveal(element, scrolled) {
  const box = element.getBoundingClientRect();
  let [block, inline] = ['center', 'center'];
  let hidden = covered(element, box);
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1) continue;
    if (getComputedStyle(node).overflow === 'visible') continue;
    if (!scrolled.has(node)) scrolled.set(node, [node.scrollLeft, node.scrollTop]);
    const view = node.getBoundingClientRect();
    if (box.height > view.height) block = 'start';
    if (box.width > view.width) inline = 'nearest';
    if (box.top < view.top || (block === 'center' ? box.bottom > view.bottom : box.top > view.top + view.height / 2)
      || (inline === 'center' ? box.left < view.left || box.right > view.right
        : Math.max(box.left, view.left) > view.left + view.width / 2 || box.right < view.left + view.width / 2)) hidden = true;
  }
  if (hidden) element.scrollIntoView({ block, inline, behavior: 'instant' });
}

/**
 * Adımın sahnesini kurar: gerekirse sayfaya gider, işareti görünür yere getirir,
 * gerçek menüyü açar ve aydınlanacak bölge ile işaretlerin yerini ölçer.
 *
 * Adımdan ayrılınca turun açtığı menü kapanır; tur bitince sayfanın kaydırma
 * konumu geri verilir. `step` boşsa tur dinlenir ve sayfaya dokunmaz. İşaret
 * bulunamazsa bölge `null` kalır, anlatım sürer.
 *
 * @param {object | null} step
 * @param {{left: number, top: number, right: number, bottom: number}} stage anlatım bandının dışında kalan alan;
 *   kenar çubuğu ile pencereler ana alana sığdırılmaz, onlar için sol sınır ekranın kenarıdır
 * @param {{view: string, navigate: (view: string) => void}} page
 * @returns {null | {step: object, stage: object, region: object | null, marks: {label: string, point: [number, number]}[], missing: boolean}}
 *   `missing`: adımın anlattığı bölüm (`step.needs`) şu an sayfada yok
 */
export function useTourScene(step, stage, { view, navigate }) {
  const [scene, setScene] = useState(null);
  const open = useRef(new Map());
  const scrolled = useRef(new Map());
  const rested = useRef(false);
  const page = useRef({ view, navigate });
  useEffect(() => { page.current = { view, navigate }; });

  // Tur küçülünce sayfa kişinindir: açılan menüler kapanır, kaydırma artık geri alınmaz.
  useEffect(() => {
    if (step) return;
    rested.current = true;
    for (const close of [...open.current.values()].reverse()) close();
    open.current.clear();
    scrolled.current.clear();
  }, [step]);

  const { left, top, right, bottom } = stage;
  useEffect(() => {
    if (!step || bottom <= top) return undefined;
    if (rested.current) { rested.current = false; setScene(null); }
    const control = new AbortController();
    const { signal } = control;
    const lit = step.lit ?? [step.anchor];
    let watcher = null;
    // Aynı addaki satırlardan ekranda duranı anlatılır; menüsü açılan satır ise menünün satırıdır.
    let own = null;
    const pick = (path) => (path === step.anchor && own?.isConnected ? own : findAnchor(path));
    const measure = () => {
      if (signal.aborted) return;
      const elements = lit.map(pick).filter(Boolean);
      const bounds = boundsOf(elements, { left, top, right, bottom });
      const space = { left: bounds.left < left - 14 ? 10 : left, top, right, bottom };
      const region = litRegion(elements.map(seenBox).filter(Boolean), bounds, step);
      const marks = region ? step.marks.flatMap(({ at, x = .5, y = .5, label }) => {
        for (const element of findAnchors(at).slice(0, SAMPLE)) {
          const seen = seenBox(element);
          const visible = seen && meet(seen, region);
          const point = visible && markPoint(boxOf(element), x, y, visible);
          if (point) return [{ label, point }];
        }
        return [];
      }) : [];
      setScene({ step, stage: space, region, marks, missing: Boolean(step.needs && !findAnchor(step.needs)) });
    };
    (async () => {
      for (const [path, close] of [...open.current].reverse()) {
        if (step.open?.includes(path)) continue;
        open.current.delete(path);
        close();
      }
      const moving = step.view !== page.current.view;
      if (moving) {
        setScene(null);
        page.current.navigate(step.view);
      }
      const anchor = await waitForAnchor(step.anchor, { signal, timeout: moving ? NEW_PAGE : SAME_PAGE });
      if (signal.aborted) return;
      if (anchor) {
        own = step.open ? anchor : inView(step.anchor);
        reveal(own, scrolled.current);
        for (const path of step.open ?? []) {
          // Alan değişince sahne yeniden kurulur; turun açtığı pencere ikinci kez açılmaz.
          if (open.current.has(path)) continue;
          // Kişi o yüzeyi kendisi açmış olabilir; açanı beklemeye gerek kalmaz.
          const opener = findAnchor(path) ?? (findAnchor(lit.at(-1)) ? null : await waitForAnchor(path, { signal, timeout: SAME_PAGE }));
          if (signal.aborted) return;
          if (opener) reveal(opener, scrolled.current);
          const close = openAnchor(opener);
          if (close) open.current.set(path, close);
        }
        // Görünen bölge hemen aydınlanır; açılan menü ya da sonradan yüklenen çizim gelince genişler.
        const late = [...lit].reverse().find((path) => !findAnchor(path));
        const ready = lit.map(pick).filter(Boolean).at(-1);
        if (ready) { await settle(ready, { signal }); if (late) measure(); }
        const last = late && await waitForAnchor(late, { signal, timeout: SAME_PAGE });
        if (last) await settle(last, { signal });
        if (signal.aborted) return;
        if (step.open) {
          // Pencerenin içindeki alan da görünür yere gelir; önce sonuncusu, en son ilki.
          for (const path of [...lit].reverse()) { const element = findAnchor(path); if (element) reveal(element, scrolled.current); }
        }
        if (typeof ResizeObserver === 'function') {
          watcher = new ResizeObserver(measure);
          for (const path of lit) { const element = pick(path); if (element) watcher.observe(element); }
        }
      }
      measure();
    })();
    return () => { control.abort(); watcher?.disconnect(); };
  }, [step, left, top, right, bottom]);

  useEffect(() => {
    const [menus, scrolls] = [open.current, scrolled.current];
    return () => {
      for (const close of [...menus.values()].reverse()) close();
      for (const [node, [x, y]] of scrolls) { node.scrollLeft = x; node.scrollTop = y; }
    };
  }, []);
  return scene;
}
