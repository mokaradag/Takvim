'use client';
import { useLayoutEffect, useRef } from 'react';

/** Sabit alan bu yüksekliği (CSS pikseli) ya da sayfanın bu payını içeriğe bırakamıyorsa sayfayla kayar. */
const CONTENT_MIN = 220;
const SHARE_MAX = 0.52;

/**
 * Sayfa kayarken üstte duran alan: sekmeler, süzgeçler ve sayfa seçimi.
 *
 * Ayrı bir kaydırma alanı açmaz; sayfanın tek kaydırıcısı `.content` olarak kalır.
 * Ölçülen yükseklik `--page-top-height` ile o öğeye yazılır: klavyeyle gezilen
 * denetim ve yandaki bileşen paneli alanın altında kalmaz.
 */
export function StickyTop({ children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const top = ref.current;
    const page = top?.closest?.('.content');
    if (!page || typeof ResizeObserver !== 'function') return undefined;
    const apply = () => {
      const height = top.offsetHeight;
      const fits = height + CONTENT_MIN < page.clientHeight && height < page.clientHeight * SHARE_MAX;
      top.dataset.fits = String(fits);
      page.style.setProperty('--page-top-height', fits && height ? `${height + 12}px` : '0px');
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(top);
    observer.observe(page);
    return () => {
      observer.disconnect();
      page.style.removeProperty('--page-top-height');
    };
  }, []);
  return <div className="page-top workspace-sticky" ref={ref}>{children}</div>;
}
