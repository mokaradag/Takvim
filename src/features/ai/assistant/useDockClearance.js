import { useEffect, useState } from 'react';

/** Denetimin en az bu kadarı dokun dışında kalıyorsa odak görünür sayılır. */
const VISIBLE_SHARE = 0.5;

/** Odaktaki öğe, içeriğin üstünde duran dokun altında mı kalıyor? Yan yana düzende dok hiçbir şeyi örtmez. */
export function dockCovers(dock, workspace, target) {
  if (getComputedStyle(dock).position !== 'absolute') return false;
  const box = target.getBoundingClientRect();
  const dockLeft = workspace.getBoundingClientRect().right - dock.getBoundingClientRect().width;
  // Kesirli yakınlaştırmada tarayıcının isabet alanı kenarın hemen solundaki pikseli de kapsayabilir.
  const viewport = target.closest?.('.gantt-scroll')?.getBoundingClientRect();
  const left = viewport ? Math.max(box.left, viewport.left) : box.left;
  const right = viewport ? Math.min(box.right, viewport.right) : box.right;
  return right > left && left + (right - left) * VISIBLE_SHARE >= dockLeft - 1;
}

/**
 * Dar çalışma alanında dok sayfanın üstünde durur. Klavye odağı dokun altındaki
 * bir denetime gelince dok çekilir, odak dışarı çıkınca ya da Bilgin'e dönünce
 * yerine gelir: görünmeyen bir denetim hiçbir zaman odakta kalmaz. Dok çekiliyken
 * de sekme sırasındadır; iki alan arasında klavyeyle geçiş kesilmez.
 */
export function useDockClearance(panelRef, active) {
  const [yielding, setYielding] = useState(false);
  useEffect(() => {
    setYielding(false);
    const dock = panelRef.current;
    const workspace = active && dock?.closest?.('.main-body');
    if (!workspace) return undefined;
    let frame = 0;
    const place = () => {
      frame = 0;
      const target = document.activeElement;
      const page = target?.closest?.('.main-body > .content');
      const covered = Boolean(page && page !== target && dockCovers(dock, workspace, target));
      dock.toggleAttribute('data-yielding', covered);
      setYielding(covered);
      removal?.disconnect();
      if (covered) removal?.observe(page, { childList: true, subtree: true });
    };
    // Odaklanan denetim önce görünür alana kaydırılır; yer, kaydırmadan sonra ölçülür.
    const schedule = () => { frame ||= requestAnimationFrame(place); };
    const resize = globalThis.ResizeObserver ? new ResizeObserver(schedule) : null;
    const removal = globalThis.MutationObserver ? new MutationObserver(() => {
      if (!workspace.contains(document.activeElement)) schedule();
    }) : null;
    workspace.addEventListener('scroll', schedule, true);
    workspace.addEventListener('focusin', schedule);
    workspace.addEventListener('focusout', schedule);
    resize?.observe(workspace);
    return () => {
      cancelAnimationFrame(frame);
      workspace.removeEventListener('focusin', schedule);
      workspace.removeEventListener('focusout', schedule);
      resize?.disconnect();
      removal?.disconnect();
      workspace.removeEventListener('scroll', schedule, true);
      dock.removeAttribute('data-yielding');
    };
  }, [panelRef, active]);
  return active && yielding;
}
