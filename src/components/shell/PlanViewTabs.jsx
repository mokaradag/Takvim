'use client';
import { Icons } from '../icons';
import { PLAN_VIEWS } from './navigation';

/**
 * Plan görünümleri arasında geçiş.
 *
 * Her öğe ayrı bir sayfa açtığı için sekme listesi değil gezinme bölgesidir;
 * etkin görünüm `aria-current` ile duyurulur ve her öğeye Sekme tuşuyla ulaşılır.
 */
export function PlanViewTabs({ active, onSelect }) {
  return (
    <nav className="plan-views" aria-label="Plan görünümleri">
      {PLAN_VIEWS.map((item) => {
        const Icon = Icons[item.icon];
        const current = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            className={`plan-view${current ? ' active' : ''}`}
            aria-current={current ? 'page' : undefined}
            onClick={() => { if (!current) onSelect(item.id); }}
          >
            <Icon size={15} aria-hidden="true" /> {item.label}
          </button>
        );
      })}
    </nav>
  );
}
