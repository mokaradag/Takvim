'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const STEP = 100;

/**
 * Uzun listenin ilk bölümünü çizer, sonuna yaklaşıldıkça büyür.
 *
 * Satır yüksekliği değişen listeler (pano kartları, ağaç satırları) içindir:
 * çizilen satır yerinden sökülmez, odak ve sürükleme korunur. Listenin kaydığı
 * kutunun doğrudan içine konur. `step`: bir seferde eklenen satır; `manual`: çizilen
 * ve toplam satırı yazan yükleme düğmesi, `tableColumns`: tablodaki sütun sayısı.
 */
export function GrowingList({ items, children, manual = false, step = STEP, rootRef, tableColumns }) {
  const [limit, setLimit] = useState(step);
  const endRef = useRef(null);
  const loadRef = useRef(null);
  const lastRow = useRef(null);
  const partial = (manual || typeof IntersectionObserver !== 'undefined') && items.length > limit;

  const grow = useCallback(() => {
    const button = loadRef.current;
    lastRow.current = button && button === document.activeElement ? (button.closest('tr') || button).previousElementSibling : null;
    setLimit((current) => current + step);
  }, [step]);
  // Odaktaki yükleme düğmesi son bölümle birlikte kalkarsa odak ilk yeni satıra geçer.
  useLayoutEffect(() => {
    const row = lastRow.current?.nextElementSibling;
    lastRow.current = null;
    if (row && !loadRef.current) row.querySelector('button, a[href], [tabindex="0"]')?.focus();
  }, [limit]);

  useEffect(() => {
    const end = endRef.current;
    if (!partial || !end || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) grow();
    }, { root: rootRef?.current || end.parentElement, rootMargin: '800px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, [partial, limit, grow, rootRef]);

  const loader = manual && partial && (
    <button ref={loadRef} type="button" className="btn ghost" onClick={grow}>
      {limit} / {items.length} satır yüklendi · Sonraki {Math.min(step, items.length - limit)} satırı yükle
    </button>
  );
  return (
    <>
      {(partial ? items.slice(0, limit) : items).map(children)}
      {loader && (tableColumns ? <tr><td colSpan={tableColumns}>{loader}</td></tr> : loader)}
      {partial && tableColumns && <tr ref={endRef} aria-hidden="true"><td colSpan={tableColumns} /></tr>}
      {partial && !tableColumns && <div ref={endRef} aria-hidden="true" style={{ flex: '0 0 1px', height: 1 }} />}
    </>
  );
}
