'use client';
import { useLayoutEffect, useRef } from 'react';
import { Icons } from '../icons';
import { PLAN_VIEWS } from './navigation';

/**
 * Plan görünümleri arasında geçiş.
 *
 * Her öğe ayrı bir sayfa açtığı için sekme listesi değil gezinme bölgesidir;
 * etkin görünüm `aria-current` ile duyurulur ve her öğeye Sekme tuşuyla ulaşılır.
 */
export function PlanViewTabs({ active, onSelect, focusActive, onOutlook }) {
  const activeRef = useRef(null);
  const navRef = useRef(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    // Fare tekerleğini yalnız şerit kayabildiği sürece yataya çevir.
    const scroll = (event) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const before = nav.scrollLeft;
      nav.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (before !== nav.scrollLeft) event.preventDefault();
    };
    nav.addEventListener('wheel', scroll, { passive: false });
    return () => nav.removeEventListener('wheel', scroll);
  }, []);
  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (focusActive) activeRef.current?.focus();
  }, [active, focusActive]);
  return (
    <nav ref={navRef} data-tour="plan" className="plan-views" aria-label="Plan görünümleri">
      {PLAN_VIEWS.map((item) => {
        const Icon = Icons[item.icon];
        const current = item.id === active;
        return (
          <button
            key={item.id}
            ref={current ? activeRef : null}
            type="button"
            data-tour="plan.gorunum"
            data-tour-key={item.id}
            className={`plan-view${current ? ' active' : ''}`}
            aria-current={current ? 'page' : undefined}
            onClick={() => { if (!current) onSelect(item.id); }}
          >
            <Icon size={15} aria-hidden="true" /> {item.label}
          </button>
        );
      })}
      <button type="button" data-tour="plan.ongoru" className="plan-view plan-outlook" title="Çalışma alanının öngörüsü (plan süzgeçleri uygulanmaz)" onClick={onOutlook}><Icons.Compass size={15} aria-hidden="true" /> Öngörü</button>
    </nav>
  );
}
