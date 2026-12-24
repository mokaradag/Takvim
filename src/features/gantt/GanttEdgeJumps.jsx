'use client';
import { useEffect, useState } from 'react';
import { Icons } from '../../components/icons';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';
import { fmt, fmtAxisDate } from '../../scheduling/dates';
import { tableOverflow } from './ganttTimeline.js';
import { LABEL_ROOM } from './GanttRow.jsx';

/**
 * Çubuğu görünen zamanın dışında kalan satırın kenar işareti: çubuğun hangi
 * yönde ve hangi tarihte olduğunu yazar, basınca oraya kaydırır.
 *
 * Çubuğun yanındaki ad hâlâ görünüyorsa solda işaret çıkmaz; ikisi üst üste
 * binerdi. Kaydırmayı kendi dinler; işaretlerin değişmesi çizelgeyi yeniden çizdirmez.
 * @param {{id: string, top: number, from: number, to: number, start: *, finish: *, name: string}[]} props.bars
 * @param {Set<string>} props.reached çubuğuna bağlantı çizgisi giden görevler; çizgi sağdaki tarihin altında kesilir
 */
export function GanttEdgeJumps({ paneRef, bars, reached, width, height, tableWidth }) {
  const reducedMotion = useReducedMotion();
  const [sides, setSides] = useState('');

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return undefined;
    const measure = () => {
      const left = pane.scrollLeft - tableOverflow(pane, tableWidth);
      const right = pane.scrollLeft + pane.clientWidth - tableWidth;
      setSides(bars.map((bar) => (bar.to <= bar.from || bar.to <= 0 || bar.from >= width ? '-' : bar.to + (bar.label ? LABEL_ROOM : 0) <= left ? '<' : bar.from >= right ? '>' : '-')).join(''));
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(pane);
    pane.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      pane.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [paneRef, bars, width, tableWidth]);

  const jump = (bar, before) => {
    const pane = paneRef.current;
    pane.scrollTo({ left: tableOverflow(pane, tableWidth) + Math.max(0, (before ? bar.to : bar.from) - Math.max(144, pane.clientWidth - tableWidth) / 3), behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  return bars.map((bar, index) => {
    const side = sides[index];
    if (side !== '<' && side !== '>') return null;
    const before = side === '<';
    const date = before ? bar.finish : bar.start;
    return (
      <div key={bar.id} className={`gantt-jump${before ? '' : ' is-after'}${!before && reached.has(String(bar.id)) ? ' is-reached' : ''}`} style={{ top: bar.top, width, height }}>
        {/* Bölme klavyeyle kaydırılır; işaretler sekme sırasını uzatmaz. */}
        <button type="button" tabIndex={-1} aria-label={`${bar.name}: çubuğa git, ${fmt(date, 'dd MMM yyyy')}`} onClick={() => jump(bar, before)}>
          {before && <Icons.ChevronLeft size={12} aria-hidden="true" />}
          {fmtAxisDate(date)}
          {!before && <Icons.ChevronRight size={12} aria-hidden="true" />}
        </button>
      </div>
    );
  });
}
