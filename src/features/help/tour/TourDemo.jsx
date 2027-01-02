import { useState } from 'react';
import { Icons } from '../../../components/icons';

const ROWS = [
  { width: 84, mark: true, sorted: 1 },
  { width: 52, sorted: 3 },
  { width: 104, sorted: 0 },
  { width: 68, mark: true, sorted: 2 },
  { width: 38, sorted: 4 }
];
const STEP = 15;
const MARKED = ROWS.map((row, index) => index).filter((index) => ROWS[index].mark);

/** Tablo gösterimleri: her biri tek bir hareketi, gerçek veriye dokunmadan bir kez oynatır. */
const TABLE = {
  suz: { label: 'Süzünce eşleşmeyen satırlar çekilir, eşleşenler alt alta gelir.', move: (row, index) => (row.mark ? MARKED.indexOf(index) - index : null) },
  sirala: { label: 'Sıralayınca satırlar yer değiştirir, hiçbiri kaybolmaz.', move: (row, index) => row.sorted - index },
  sutun: { label: 'Sütun taşınınca satırların sırası değişmez.', move: () => 0 },
  sec: { label: 'Satırlar seçilince işlem şeridi başlığın yerine gelir.', move: () => 0 }
};

export function TourDemo({ name }) {
  const [turn, setTurn] = useState(0);
  const { label, move } = TABLE[name];
  return (
    <figure className="tour-demo">
      <svg key={turn} viewBox="0 0 228 100" role="img" aria-label={label} data-demo={name}>
        <g className="demo-head">{[14, 128, 182].map((x, column) => <rect key={x} className={`demo-column-${column}`} x={x} y="4" width={[40, 26, 30][column]} height="7" rx="2" />)}</g>
        {name === 'sec' && <g className="demo-bar"><rect x="0" y="0" width="228" height="17" rx="3" /><text x="14" y="12">3 görev seçildi</text></g>}
        <path className="demo-rule" d="M0 18.500H228" />
        {ROWS.map((row, index) => {
          const shift = move(row, index);
          return (
            <g key={row.width} className={shift == null ? 'demo-gone' : 'demo-row'} style={{ '--i': index, '--shift': `${(shift ?? 0) * STEP}px` }}>
              {name === 'sec' && <rect className={index < 3 ? 'demo-check is-on' : 'demo-check'} x="1" y={27 + index * STEP} width="8" height="8" rx="2" />}
              <rect x="14" y={28 + index * STEP} width={row.width} height="6" rx="3" />
              <rect className={`demo-column-1${row.mark ? ' is-marked' : ''}`} x="128" y={27 + index * STEP} width="26" height="8" rx="4" />
              <rect className="demo-column-2" x="182" y={28 + index * STEP} width="30" height="6" rx="3" />
            </g>
          );
        })}
      </svg>
      <button type="button" className="icon-btn" aria-label="Gösterimi yeniden oynat" title="Yeniden oynat" onClick={() => setTurn(turn + 1)}><Icons.Undo size={15} aria-hidden="true" /></button>
    </figure>
  );
}
