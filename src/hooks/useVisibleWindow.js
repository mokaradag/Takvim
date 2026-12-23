import { useCallback, useLayoutEffect, useState } from 'react';

const STEP = 400;
const EVERYTHING = Object.freeze({ top: 0, bottom: Infinity, left: 0, right: Infinity });
const FIRST_SCREEN = Object.freeze({ top: 0, bottom: STEP * 4, left: 0, right: STEP * 8 });

function span(position, size) {
  return [
    Math.max(0, (Math.floor(position / STEP) - 1) * STEP),
    (Math.ceil((position + size) / STEP) + 1) * STEP
  ];
}

/**
 * Kaydırılan alanda çizilmesi gereken piksel aralığı.
 *
 * Yıllar süren bir projede binlerce satır ve gün vardır, ekranda ise birkaç
 * düzine görünür. Aralık görünen bölgeyi ve her yönde en az bir adımlık payı
 * kapsar; adım aşılmadıkça durum değişmez, kaydırma yeniden çizim üretmez.
 * `enabled` kapalıyken (küçük çizelge) her şey çizilir.
 *
 * @returns `[aralık, ölç]`; konumu kodla değiştiren çağıran, boş kare
 *   görünmesin diye `ölç`ü aynı çizim adımında çağırır.
 */
export function useVisibleWindow(ref, { enabled = true, ready = true } = {}) {
  const [view, setView] = useState(FIRST_SCREEN);

  const measure = useCallback(() => {
    const element = ref.current;
    if (!element?.clientHeight) return;
    const [top, bottom] = span(element.scrollTop, element.clientHeight);
    const [left, right] = span(element.scrollLeft, element.clientWidth);
    setView((current) => (
      current.top === top && current.bottom === bottom && current.left === left && current.right === right
        ? current
        : { top, bottom, left, right }
    ));
  }, [ref]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !ready || !element) return undefined;
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [ref, enabled, ready, measure]);

  return [enabled ? view : EVERYTHING, measure];
}
