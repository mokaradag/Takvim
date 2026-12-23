'use client';
import { useLayoutEffect, useState } from 'react';
import { Icons } from '../../components/icons';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';
import { fmt } from '../../scheduling/dates';

/**
 * Çubuğu görünen zamanın dışında kalan satırın kenar işareti: çubuğun hangi
 * yönde ve hangi tarihte olduğunu yazar, basınca oraya kaydırır.
 *
 * Kaydırmayı kendi dinler; işaretlerin değişmesi çizelgeyi yeniden çizdirmez.
 * @param {{id: string, top: number, from: number, to: number, start: *, finish: *, name: string}[]} props.bars
 */
export function GanttEdgeJumps({ paneRef, bars, width, height }) {
  const reducedMotion = useReducedMotion();
  const [sides, setSides] = useState('');

  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!pane) return undefined;
    const measure = () => {
      const left = pane.scrollLeft;
      const right = left + pane.clientWidth;
      setSides(bars.map((bar) => (bar.to <= left + 4 ? '<' : bar.from >= right - 4 ? '>' : '-')).join(''));
    };
    measure();
    pane.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      pane.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [paneRef, bars]);

  const jump = (bar) => {
    const pane = paneRef.current;
    pane.scrollTo({ left: Math.max(0, bar.from - pane.clientWidth / 3), behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  return bars.map((bar, index) => {
    const side = sides[index];
    if (side !== '<' && side !== '>') return null;
    const before = side === '<';
    const date = fmt(before ? bar.finish : bar.start, 'dd MMM yyyy');
    return (
      <div key={bar.id} className={`gantt-jump${before ? '' : ' is-after'}`} style={{ top: bar.top, width, height }}>
        {/* Bölme klavyeyle kaydırılır; işaretler sekme sırasını uzatmaz. */}
        <button type="button" tabIndex={-1} aria-label={`${bar.name}: çubuğa git, ${date}`} onClick={() => jump(bar)}>
          {before && <Icons.ChevronLeft size={12} aria-hidden="true" />}
          {date}
          {!before && <Icons.ChevronRight size={12} aria-hidden="true" />}
        </button>
      </div>
    );
  });
}
