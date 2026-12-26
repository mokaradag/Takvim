import { useEffect } from 'react';

/** Denetimin en az bu kadarı dokun dışında kalıyorsa odak görünür sayılır. */
const VISIBLE_SHARE = 0.5;

/** Odaktaki öğe, içeriğin üstünde duran dokun altında mı kalıyor? Yan yana düzende dok hiçbir şeyi örtmez. */
export function dockCovers(dock, workspace, target) {
  if (getComputedStyle(dock).position !== 'absolute') return false;
  const box = target.getBoundingClientRect();
  const dockLeft = workspace.getBoundingClientRect().right - dock.getBoundingClientRect().width;
  return box.width > 0 && (dockLeft - box.left) / box.width < VISIBLE_SHARE;
}

/**
 * Dar çalışma alanında dok sayfanın üstünde durur. Klavye odağı dokun altındaki
 * bir denetime gelince dok çekilir, odak dışarı çıkınca ya da Bilgin'e dönünce
 * yerine gelir: görünmeyen bir denetim hiçbir zaman odakta kalmaz. Dok çekiliyken
 * de sekme sırasındadır; iki alan arasında klavyeyle geçiş kesilmez.
 */
export function useDockClearance(panelRef, active) {
  useEffect(() => {
    const dock = panelRef.current;
    const workspace = active && dock?.closest?.('.main-body');
    if (!workspace) return undefined;
    let frame = 0;
    const place = () => {
      frame = 0;
      const target = document.activeElement;
      const page = target?.closest?.('.main-body > .content');
      dock.toggleAttribute('data-yielding', Boolean(page && page !== target && dockCovers(dock, workspace, target)));
    };
    // Odaklanan denetim önce görünür alana kaydırılır; yer, kaydırmadan sonra ölçülür.
    const schedule = () => { frame ||= requestAnimationFrame(place); };
    const resize = globalThis.ResizeObserver ? new ResizeObserver(schedule) : null;
    workspace.addEventListener('focusin', schedule);
    workspace.addEventListener('focusout', schedule);
    resize?.observe(workspace);
    return () => {
      cancelAnimationFrame(frame);
      workspace.removeEventListener('focusin', schedule);
      workspace.removeEventListener('focusout', schedule);
      resize?.disconnect();
      dock.removeAttribute('data-yielding');
    };
  }, [panelRef, active]);
}
