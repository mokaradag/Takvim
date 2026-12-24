import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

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

/**
 * Yapışkan başlıktaki düğmeye klavyeyle geçilince tarayıcı kabı, başlığın akıştaki
 * yerine, yani başa kaydırır ve odak olayını ancak ondan sonra bildirir. Başlık zaten
 * görünür olduğundan kap, son kaydırma olayındaki konumuna döner.
 */
export function useSteadyHead(ref, ready = true) {
  useEffect(() => {
    const element = ref.current;
    if (!ready || !element) return undefined;
    let top = element.scrollTop;
    let left = element.scrollLeft;
    const remember = () => { top = element.scrollTop; left = element.scrollLeft; };
    const hold = (event) => {
      if (!event.target.closest('[aria-rowindex="1"]')) return;
      element.scrollTop = top;
      // Sabit tablo sığıyorsa odağın ekseni başa sarmasına izin verme.
      const table = event.target.closest('.gantt-table');
      if (table && table.offsetWidth <= element.clientWidth) element.scrollLeft = left;
    };
    element.addEventListener('scroll', remember, { passive: true });
    element.addEventListener('focusin', hold);
    return () => {
      element.removeEventListener('scroll', remember);
      element.removeEventListener('focusin', hold);
    };
  }, [ref, ready]);
}

/** Sabit yükseklikli satırlardan aralığa düşenler: `[ilk, son)`. */
export const rowsInView = (view, count, height) => [
  Math.min(count, Math.floor(view.top / height)),
  view.bottom === Infinity ? count : Math.min(count, Math.ceil(view.bottom / height))
];

/** Satırı yapışkan başlığın altında ve alanın içinde bırakır; `lead` üstte bırakılan satır payıdır. */
export function revealRow(element, { index, height, head, lead = 0 }) {
  if (!element || index < 0) return;
  const top = index * height;
  const room = element.clientHeight - head;
  const offset = Math.min(lead * height, Math.max(0, room - height));
  if (top < element.scrollTop) element.scrollTop = Math.max(0, top - offset);
  else if (top + height > element.scrollTop + room) element.scrollTop = lead ? Math.max(0, top - offset) : top + height - room;
}
