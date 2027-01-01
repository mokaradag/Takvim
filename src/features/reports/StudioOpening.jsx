'use client';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { corner, stoneFacets } from '../../components/assistantStone.js';
import { useReducedMotion } from '../../hooks/useReducedMotion.js';

/** Çarkın dağılıp Stüdyo'ya açıldığı süre (ms); reports.css'teki geçişle aynıdır. */
export const OPEN_MS = 620;

const SIZE = 300;
const SCALE = 11.6;
const CENTER = SIZE / 2;
const FACETS = stoneFacets({ outer: 11, inner: 4.6, gap: .34, corner: .3, node: 7.7 });
const SEATS = FACETS.map((_, index) => corner(7.8, index + .72, 0).map((value) => (value * SCALE).toFixed(1)));

/** Yedi yüzün rapor parçaları: sütun, çizgi, halka, tablo, metin, zaman çizelgesi, gösterge. */
const PARTS = [
  'M-12 11V1M0 11V-11M12 11V-5',
  'M-14 8L-5 -2L3 4L14 -10',
  'M2 -11A11 11 0 1 1 -10.5 -4M-7 -9A11 11 0 0 1 -4 -10.6',
  'M-13 -9H13M-13 0H13M-13 9H13M-4 -9V9',
  'M-12 -9H12M-12 -1H12M-12 7H3',
  'M-13 -8H1M-5 0H10M3 8H13',
  'M-11.5 7A13 13 0 1 1 11.5 7M0 3L6 -5'
];

/** Ortadaki sayfanın satırları; çark döndükçe rapor satır satır yazılır. */
const LINES = ['M-13 -18H5', 'M-13 -9H13', 'M-13 -2H13', 'M-13 5H8', 'M-11 19V13M-3 19V10M5 19V15M13 19V11'];

/**
 * Rapor çarkı: Bilgin'in yedi yüzlü taşının rapor karşılığı. Çark her adımda bir yüz döner; öne gelen parça yanar,
 * çizilir ve ortadaki sayfaya bir satır ekler. Hareket kapalıysa durağan hâliyle görünür.
 */
function ReportWheel() {
  return (
    <svg className="report-wheel" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
      <g transform={`translate(${CENTER} ${CENTER})`}>
        <g className="report-wheel-turn">
          {FACETS.map(({ path, way: [x, y] }, index) => (
            <g key={path} className="report-wheel-face" style={{ '--i': index, '--x': `${x}px`, '--y': `${y}px` }}>
              <path className="report-wheel-stone" d={path} transform={`scale(${SCALE}) translate(-12 -12)`} />
              <g transform={`translate(${SEATS[index].join(' ')})`}>
                <path className="report-wheel-part" d={PARTS[index]} pathLength="1" />
              </g>
            </g>
          ))}
        </g>
        <g className="report-wheel-page" transform="scale(1.25)">
          <rect x="-21" y="-27" width="42" height="54" rx="4" />
          {LINES.map((line, index) => <path key={line} d={line} pathLength="1" style={{ '--i': index }} />)}
        </g>
      </g>
    </svg>
  );
}

function Loading({ label }) {
  return <div className="report-opening" role="status"><ReportWheel /><span>{label}…</span></div>;
}

function Curtain({ label, leaving, onLeft }) {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(onLeft, reduced ? 0 : OPEN_MS);
    return () => clearTimeout(timer);
  }, [leaving, onLeft, reduced]);
  return <div className={`studio-curtain${leaving ? ' is-leaving' : ''}`} aria-hidden={leaving || undefined}><Loading label={label} /></div>;
}

const CurtainContext = createContext(null);

/**
 * Stüdyo açılışının tek sahibi. Stüdyo dosyası ve rapor seçenekleri ayrı ayrı yüklenir; çark ikisinin üstünde yaşadığı
 * için aralarında baştan başlamaz, Stüdyo hazır olunca üzerinden açılır.
 */
export function StudioOpening({ children }) {
  const [screen, setScreen] = useState(null);
  const show = useCallback((label) => setScreen((current) => (label ? { label, leaving: false } : current && { ...current, leaving: true })), []);
  const drop = useCallback(() => setScreen(null), []);
  return (
    <CurtainContext.Provider value={show}>
      {children}
      {screen && <Curtain {...screen} onLeft={drop} />}
    </CurtainContext.Provider>
  );
}

/** Açılış sürerken perdeyi tutar; yerinde bir şey çizmez. Perdenin dışında kullanılırsa çark yerinde görünür. */
export function StudioLoading({ label = 'Stüdyo hazırlanıyor', inline = false }) {
  const show = useContext(CurtainContext);
  const held = Boolean(show) && !inline;
  useLayoutEffect(() => { if (held) show(label); }, [held, label, show]);
  useLayoutEffect(() => (held ? () => show(null) : undefined), [held, show]);
  return held ? null : <Loading label={label} />;
}
