'use client';
import { useId, useRef, useState } from 'react';
import { addDays, fmtAxisDate } from '../../scheduling/dates/index.js';
import { useSize } from '../dashboard/widgets/parts.jsx';
import { weekLabel } from './decisionText.js';

const AXIS = 26;
const NAME_HEIGHT = 20;

/** 0'dan başlayan yuvarlak eksen; en çok üç aralık. */
export function niceTicks(max, count = 3) {
  const rough = Math.max(1, max) / count;
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((unit) => unit * base).find((value) => value >= rough));
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, index) => index * step);
}

function placeLanes(lanes, names, gap, height) {
  const head = names === 'above' ? NAME_HEIGHT : 0;
  const space = gap + head;
  const fixed = lanes.reduce((sum, lane) => sum + (lane.height ?? 0), 0) + head + space * (lanes.length - 1) + AXIS;
  const flexible = lanes.filter((lane) => lane.height == null).length;
  const share = flexible ? Math.max(64, (height - fixed) / flexible) : 0;
  let top = head;
  const placed = lanes.map((lane) => {
    const size = lane.height ?? share;
    const row = { ...lane, top, size };
    top += size + space;
    return row;
  });
  const plot = top - space;
  return { head, placed, plot };
}

function WeekTip({ active, today, rows, note, xEnd, width }) {
  const tipLeft = xEnd(active) > width * 0.6;
  return (
    <div className={`flow-tip${tipLeft ? ' is-left' : ''}`} style={tipLeft ? { right: width - xEnd(active - 1) + 10 } : { left: xEnd(active) + 10 }}>
      <b>{weekLabel(today, active * 7)}{active > 0 && <em>öngörü</em>}</b>
      <dl>{rows.map(([name, value, key, id], index) => <div key={id ?? index}><dt>{key && <i className={`viz-key ${key}`} />}{name}</dt><dd>{value}</dd></div>)}</dl>
      {note && <small>{note}</small>}
    </div>
  );
}

/**
 * Ortak zaman çizgisi: geçmiş haftalar, bugün ve öngörü haftaları tek yatay
 * ölçekte. Şeritler aynı ölçeği paylaşır; imleç bütün şeritlerde aynı haftayı
 * gösterir.
 *
 * Şeridin adı geniş çizimde solunda (`beside`), dar çizimde üstünde (`above`) durur.
 *
 * Şerit: `{ id, title, height, draw(scale), rows(offset) }`. `offset` geçmişte 0 ve
 * altı, öngörüde 1 ve üstüdür. `rows` imlecin yanındaki kutuya yazılır.
 *
 * `week`, haftanın arkasındaki işleri açar: `{ note(offset), open(offset, element) }`.
 * `note` boşsa o haftada açılacak iş yoktur. Dokunmada ilk dokunuş sayıları gösterir,
 * aynı haftaya ikinci dokunuş işleri açar.
 */
export function TimeChart({ lanes, past, horizon, today, label, week = null, fill = true, gap = 18, left = 34, names = null }) {
  const [ref, width, height] = useSize();
  const [chosen, setActive] = useState(null);
  // Çizilen aralık daralınca dışarıda kalan hafta seçili sayılmaz.
  const active = chosen != null && chosen > -past && chosen <= horizon ? chosen : null;
  const clip = useId();
  const box = useRef(null);
  const armed = useRef(true);
  const right = width < 520 ? 8 : 14;
  const total = past + horizon;
  const step = Math.max(0, width - left - right) / total;
  // Hafta `offset`, bugünden sonraki ilk haftada 1'dir; sınırı çizginin iki yanındaki haftalar paylaşır.
  const xEnd = (offset) => left + (past + offset) * step;
  const now = xEnd(0);
  const { head, placed, plot } = placeLanes(lanes, names, gap, height);
  const pick = (clientX) => {
    const bounds = box.current.getBoundingClientRect();
    const x = (clientX - bounds.left) * (width / bounds.width);
    // Şerit adlarının ve kenar boşluğunun altında hafta yoktur.
    const offset = x < left || x > width - right ? null : Math.min(horizon, Math.max(1 - past, Math.ceil((x - left) / step) - past));
    setActive(offset);
    return offset;
  };
  const openWeek = (element, offset = active) => { if (offset != null && week?.note(offset)) week.open(offset, element); };
  const onKeyDown = (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === 'Escape' && active != null) { event.preventDefault(); event.stopPropagation(); setActive(null); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openWeek(event.currentTarget); return; }
    if (!move) return;
    event.preventDefault();
    setActive(Math.min(horizon, Math.max(1 - past, (active ?? 0) + move)));
  };
  const labelStep = Math.max(1, Math.ceil(58 / Math.max(1, step)));
  const labels = [];
  for (let offset = -labelStep; offset > -past; offset -= labelStep) labels.push(offset);
  for (let offset = labelStep; offset <= horizon; offset += labelStep) labels.push(offset);
  const note = active == null ? null : week?.note(active);
  const rows = active == null ? [] : lanes.flatMap((lane) => lane.rows?.(active) ?? []);
  return (
    <div className="flow-chart" ref={ref} style={fill ? undefined : { height: plot + AXIS }}>
      {width > 0 && (
        <div
          ref={box} className="flow-plot" role="group" tabIndex={0} aria-label={label} aria-roledescription="zaman grafiği"
          onPointerMove={(event) => pick(event.clientX)} onPointerDown={(event) => { armed.current = event.pointerType === 'mouse' || active === pick(event.clientX); }}
          onPointerLeave={(event) => { if (event.pointerType === 'mouse') setActive(null); }}
          onBlur={() => setActive(null)} onKeyDown={onKeyDown} onClick={(event) => { if (armed.current) openWeek(event.currentTarget, pick(event.clientX)); }}
        >
          <svg width={width} height={plot + AXIS} aria-hidden="true">
            <defs><clipPath id={clip}><rect x={left} y={-4} width={Math.max(0, width - left - right + 4)} height={plot + 8} /></clipPath></defs>
            {horizon > 0 && <rect x={now} y={0} width={horizon * step} height={plot} className="flow-future" />}
            {active != null && <rect x={xEnd(active - 1)} y={0} width={step} height={plot} className="flow-cursor" />}
            {placed.map((lane) => (
              <g key={lane.id} transform={`translate(0 ${lane.top})`}>
                {lane.draw({ xEnd, step, width, height: lane.size, left, right: width - right, now, clip: `url(#${clip})`, active })}
              </g>
            ))}
            <line x1={now} x2={now} y1={0} y2={plot} className="viz-today" />
            {labels.map((offset) => <text key={offset} x={xEnd(offset)} y={plot + 18} textAnchor="middle">{fmtAxisDate(addDays(today, offset * 7))}</text>)}
            <text x={now} y={plot + 18} textAnchor="middle" className="flow-now">Bugün</text>
          </svg>
          {names && placed.map((lane) => <span key={lane.id} className={`flow-lane-name is-${names}`} style={{ top: lane.top - head }}>{lane.title}</span>)}
          {active != null && rows.length > 0 && (
            <WeekTip {...{ active, today, rows, note, xEnd, width }} />
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{active == null ? '' : `${weekLabel(today, active * 7)}: ${rows.map(([name, value]) => `${name} ${value}`).join(', ')}${note ? `. Enter: ${note}` : ''}`}</span>
    </div>
  );
}
