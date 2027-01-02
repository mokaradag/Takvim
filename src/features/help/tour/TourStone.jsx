import { useId } from 'react';
import { STONE_TONES, corner, stoneFacets } from '../../../components/assistantStone.js';
import { HEPT_PATHS } from '../../../components/ui';

const FACETS = stoneFacets({ outer: 11.4, inner: 3.9, gap: .4, corner: .32, node: 8.2 });
/** İşaretlere giden yüzler; ilki turuncudur. Aralıklı seçilir ki taş bütün görünsün. */
export const MARK_FACETS = Object.freeze([0, 2, 5, 3]);

/** Yüzlerin, `box` ölçüsündeki taşta durduğu yerler. */
export const facetHomes = (box) => MARK_FACETS.map((facet) => FACETS[facet].node).map(([x, y]) => [
  box.left + (x / 24) * (box.right - box.left),
  box.top + (y / 24) * (box.bottom - box.top)
]);

/** Bilgin'in taşı. İşaret olup sayfaya giden yüzlerin yeri soluk kalır. */
export function TourStone({ away }) {
  return (
    <svg className="tour-stone assistant-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {FACETS.map(({ path }, index) => (
        <g key={path} className={`assistant-mark-facet${index ? '' : ' is-node'}${MARK_FACETS.slice(0, away).includes(index) ? ' is-away' : ''}`} style={{ '--i': index, '--tone': STONE_TONES[index] }}><path d={path} /></g>
      ))}
    </svg>
  );
}

// Kurumsal yedigenin çizgileri: yol sırası, taşın çevresine oturacağı yarıçap ve büyüme payı.
const EMBLEM = [[1, 137.1, 2.476], [0, 137.9, 1.789], [2, 138.6, 1.436], [3, 139.4, 1.192], [4, 140.2, .995]];
const OPENING_FACETS = stoneFacets({ outer: 11, inner: 4, gap: .34, corner: .3, node: 7.55 });

/** Açılış: yedigenin çizgileri çizilir, toplanır ve yüzleri dolan taş olur. */
export function OpeningStone() {
  const id = useId();
  return (
    <svg className="tour-opening-stone" viewBox="0 0 240 240" aria-hidden="true" focusable="false">
      <g className="tour-emblem"><g transform="translate(120 120) scale(.82) translate(14 -140.2)">
        {EMBLEM.map(([path, middle, reach], order) => (
          <path key={path} pathLength="1" className={`is-${HEPT_PATHS[path].tone}`} d={HEPT_PATHS[path].d} style={{ '--middle': `${middle}px`, '--reach': reach, '--n': order }} />
        ))}
      </g></g>
      {OPENING_FACETS.map(({ path }, index) => {
        const [from, to] = [corner(11, index), corner(11, index + 1)];
        const beyond = (point, share) => point.map((value, axis) => (value + share * (to[axis] - from[axis])).toFixed(2));
        return (
          <g key={path} className={`tour-opening-facet${index ? '' : ' is-node'}`} style={{ '--i': index, '--tone': STONE_TONES[index] }}>
            <mask id={`${id}${index}`} maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28"><path className="tour-iris" d={`M${beyond(from, -1)}L${beyond(to, 1)}`} /></mask>
            <path d={path} mask={`url(#${id}${index})`} transform="translate(-4.8 -4.8) scale(10.4)" />
          </g>
        );
      })}
    </svg>
  );
}
