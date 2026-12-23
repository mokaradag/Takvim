'use client';
import { useEffect, useRef, useState } from 'react';

const STEP = 100;

/**
 * Uzun listenin ilk bölümünü çizer, sonuna yaklaşıldıkça büyür.
 *
 * Satır yüksekliği değişen listeler (pano kartları, ağaç satırları) içindir:
 * çizilen satır yerinden sökülmez, odak ve sürükleme korunur. Listenin kaydığı
 * kutunun doğrudan içine konur.
 */
export function GrowingList({ items, children, manual = false }) {
  const [limit, setLimit] = useState(STEP);
  const endRef = useRef(null);
  const partial = (manual || typeof IntersectionObserver !== 'undefined') && items.length > limit;

  useEffect(() => {
    const end = endRef.current;
    if (!partial || !end || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + STEP);
    }, { root: end.parentElement, rootMargin: '800px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, [partial, limit]);

  return (
    <>
      {(partial ? items.slice(0, limit) : items).map(children)}
      {manual && partial && (
        <button type="button" className="btn ghost" onClick={() => setLimit((current) => current + STEP)}>
          {limit} / {items.length} satır yüklendi · Sonraki {Math.min(STEP, items.length - limit)} satırı yükle
        </button>
      )}
      {partial && <div ref={endRef} aria-hidden="true" style={{ flex: '0 0 1px', height: 1 }} />}
    </>
  );
}
