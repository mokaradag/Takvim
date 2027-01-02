'use client';
import { stoneFacets } from '../../../components/assistantStone.js';
import { OpeningStone } from './TourStone.jsx';
import '../../../app/styles/guided-tour.css';

const SIZE = 220;
const ROW = 84;
const REACH = 300;
// Taşın sağ yarısındaki yüzler, yukarıdan aşağıya: çizgiler ne kesişir ne de taşın üstünden geçer.
const NODES = stoneFacets({ outer: 11, inner: 4, gap: .34, corner: .3, node: 7.55 }).map(({ node }) => node.map((value) => ((value * 10.4 - 4.8) / 240) * SIZE));

/**
 * Karşılamadaki taş: yedigen çizilir, taşa dönüşür ve üç yüzünden kişinin sayfalarına birer çizgi çıkar.
 * Yalnızca çizimdir; sayfaların adı karşılamanın kendi listesindedir.
 */
export default function WelcomeStone({ count }) {
  const top = (SIZE - ROW * count) / 2;
  return (
    <span className="welcome-stone" aria-hidden="true">
      <OpeningStone />
      <svg className="welcome-ways" viewBox={`0 0 ${REACH} ${SIZE}`} focusable="false">
        {NODES.slice(0, count).map(([x, y], index) => {
          const row = top + ROW * (index + .5);
          return (
            <g key={index} style={{ '--n': index }}>
              <path pathLength="1" d={`M${x} ${y}L${SIZE + 18} ${row}H${REACH - 8}`} />
              <circle cx={x} cy={y} r="5" />
            </g>
          );
        })}
      </svg>
    </span>
  );
}
