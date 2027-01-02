'use client';
import { useEffect, useRef, useState } from 'react';
import { appZoom } from '../../../lib/zoom.js';
import { findAnchor, openAnchor, settle, waitForAnchor } from './tourAnchors.js';
import { litRegion, markPoint } from './tourGeometry.js';

const SAME_PAGE = 1500;
const NEW_PAGE = 8000;

/** Öğenin yazı boyutu yakınlaştırmasından arındırılmış kutusu. */
export function boxOf(element) {
  const zoom = appZoom();
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left: left / zoom, top: top / zoom, right: right / zoom, bottom: bottom / zoom };
}

/** Öğenin sağ ya da sol ucu sabit bir sütunun altında mı? Turun kendi sahnesi sayılmaz. */
function covered(element, box) {
  const y = (box.top + box.bottom) / 2;
  return [box.left + 3, box.right - 3].some((x) => {
    const top = document.elementsFromPoint(x, y).find((item) => !item.closest('.tour'));
    return top && !element.contains(top) && !top.contains(element);
  });
}

/** Kaydırma kapları öğeyi bütünüyle gösteriyorsa sayfa yerinden oynamaz. */
function reveal(element, scrolled) {
  const box = element.getBoundingClientRect();
  let hidden = covered(element, box);
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1) continue;
    if (getComputedStyle(node).overflow === 'visible') continue;
    if (!scrolled.has(node)) scrolled.set(node, [node.scrollLeft, node.scrollTop]);
    const view = node.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom || box.left < view.left || box.right > view.right) hidden = true;
  }
  if (hidden) element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
}

/**
 * Adımın sahnesini kurar: gerekirse sayfaya gider, işareti görünür yere getirir,
 * gerçek menüyü açar ve aydınlanacak bölge ile işaretlerin yerini ölçer.
 *
 * Adımdan ayrılınca turun açtığı menü kapanır; tur bitince sayfanın kaydırma
 * konumu geri verilir. `step` boşsa tur dinlenir ve sayfaya dokunmaz. İşaret bulunamazsa bölge `null` kalır, anlatım sürer.
 *
 * @param {object | null} step
 * @param {{left: number, top: number, right: number, bottom: number}} stage anlatım bandının dışında kalan alan
 * @param {{view: string, navigate: (view: string) => void}} page
 * @returns {null | {step: object, region: object | null, marks: {label: string, point: [number, number]}[]}}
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
    const measure = () => {
      if (signal.aborted) return;
      const region = litRegion(lit.map((path) => findAnchor(path)).filter(Boolean).map(boxOf), { left, top, right, bottom }, step);
      const marks = region ? step.marks.flatMap(({ at, x = .5, y = .5, label }) => {
        const element = findAnchor(at);
        const point = element && markPoint(boxOf(element), x, y, region);
        return point ? [{ label, point }] : [];
      }) : [];
      setScene({ step, region, marks });
    };
    (async () => {
      for (const [path, close] of [...open.current].reverse()) {
        if (step.open?.includes(path)) continue;
        open.current.delete(path);
        close();
      }
      const moving = step.view && step.view !== page.current.view;
      if (moving) page.current.navigate(step.view);
      const anchor = await waitForAnchor(step.anchor, { signal, timeout: moving ? NEW_PAGE : SAME_PAGE });
      if (signal.aborted) return;
      if (anchor) {
        reveal(anchor, scrolled.current);
        for (const path of step.open ?? []) {
          const opener = await waitForAnchor(path, { signal, timeout: SAME_PAGE });
          if (signal.aborted) return;
          if (opener) reveal(opener, scrolled.current);
          const close = openAnchor(opener);
          if (close) open.current.set(path, close);
        }
        const last = await waitForAnchor(lit.at(-1), { signal, timeout: SAME_PAGE });
        if (last) await settle(last, { signal });
        if (signal.aborted) return;
        if (typeof ResizeObserver === 'function') {
          watcher = new ResizeObserver(measure);
          for (const path of lit) { const element = findAnchor(path); if (element) watcher.observe(element); }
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
