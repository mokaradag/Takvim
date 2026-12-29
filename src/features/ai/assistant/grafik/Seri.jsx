'use client';
import { useMemo, useState } from 'react';
import { Tooltip } from '../../../../components/ui-extras';
import { answerChartSeriesRow, answerChartValue, BURN_TYPES } from '../../../../domain/ai/answerChart.js';
import { axisLabels, axisTicks, seriesGeometry, spreadLabels } from '../grafikGeometrisi.js';
import { ChartLabel } from '../yanitKisileri.jsx';
import { clip, SeriesLegend, SeriesTip, seriesTones, textWidth, toneClass, useRovingFocus, useWidth } from './ortak.jsx';

const PLOT = Object.freeze({ width: 640, height: 208, top: 12, axis: 26 });
/** Dizi adları çizginin ucuna bu genişlikten sonra sığar; daha darda açıklama satırı adlandırır. */
const NAMED_ENDS_FROM = 520;
/** Çizim alanı bundan dar olmaz; daha dar kutuda çizim kendi içinde kayar. */
const MIN_PLOT = 96;

function guideNumber(value, step, spec) {
  const number = step && step < 1 ? Number(value.toPrecision(10)) : value;
  return answerChartValue(number, spec.unit, spec.locale);
}

/** Kılavuz değerlerine ayrılan sol boşluk. */
function gutter(values, { unit, locale }) {
  const ticks = axisTicks(Math.max(...values) || 1, values.every(Number.isInteger));
  return Math.max(...ticks.map((tick) => guideNumber(tick, ticks[1], { unit, locale }).length * 8), 14);
}

/** Çerçeveyi en dar çizim alanına kadar genişletir; genişleyen kısım çizimin genişliğine eklenir. */
function plotWidth(frame, measured) {
  const extra = Math.max(0, MIN_PLOT - (frame.right - frame.left));
  frame.right += extra;
  return measured + extra;
}

/** Yatay kılavuzlar ve değerleri; taban çizgisi biraz daha belirgindir. */
function Guides({ guides, frame, number }) {
  return guides.map((guide, index) => (
    <g key={guide.value} className={index ? 'assistant-chart-guide' : 'assistant-chart-guide is-base'}>
      <line x1={frame.left} x2={frame.right} y1={guide.y} y2={guide.y} />
      <text x={frame.left - 8} y={guide.y + 4} textAnchor="end">{number(guide.value)}</text>
    </g>
  ));
}

const canvas = (width) => ({
  viewBox: `0 0 ${width} ${PLOT.height}`, 'aria-hidden': 'true', focusable: 'false', className: 'assistant-chart-plot', style: { minWidth: width }
});

/** Plan çizgisi gridir ve kesiklidir; sonraki diziler üst üste gelince ayrışsın diye kesik örüntüyle çizilir. */
const dashOf = (index) => {
  if (index === 0) return undefined;
  return index === 1 ? '6 4' : [index + 1, 3, 1, 3].join(' ');
};

function lineLayout(spec, rows, measured, namedEnds) {
  const { series: names } = spec;
  const ends = rows.at(-1).values.map((value) => value.length * 8.5);
  const labels = namedEnds ? names.map((name) => Math.min(textWidth(name), measured * .24)) : [];
  const frame = {
    left: gutter(spec.items.flatMap((item) => item.values), spec) + 12,
    right: measured - (Math.max(...ends, ...labels) + 14),
    top: PLOT.top,
    bottom: PLOT.height - PLOT.axis
  };
  const width = plotWidth(frame, measured);
  const geometry = seriesGeometry(spec, frame);
  return {
    frame, geometry, width,
    axis: axisLabels(rows.map((row) => row.label), geometry.positions, { min: 0, max: width, measure: textWidth }),
    // Sık dizide nokta çizgiyi örter. Yalnız son ve incelenen dönem işaretlenir.
    roomy: (frame.right - frame.left) / rows.length >= 28,
    endLabels: spreadLabels(geometry.lines.map((line) => line.points.at(-1).y), namedEnds ? 32 : 15, frame.top, frame.bottom - (namedEnds ? 16 : 0))
  };
}

/** Bir dizinin alanı, çizgisi ve dönem noktaları. */
function SeriesLine({ line, index, tone, spec, frame, roomy, active, keys }) {
  const { points, path } = line;
  const last = points.length - 1;
  const matched = (i) => BURN_TYPES.includes(spec.type) && index === 0 && spec.items[i].values[0] === spec.items[i].values[1];
  const radius = (i) => {
    if (matched(i)) return 6;
    return active === i || i === last ? 5 : 3.5;
  };
  return (
    <g className={toneClass(tone)}>
      {spec.type === 'area' && last > 0 && <polygon points={`${points[0].x},${frame.bottom} ${path} ${points[last].x},${frame.bottom}`} />}
      {last > 0 && <polyline className="assistant-chart-line-path" points={path} strokeDasharray={dashOf(index)} />}
      {points.map(({ x, y }, i) => (roomy || active === i || i === last)
        && <circle key={keys[i]} className="assistant-chart-dot" cx={x} cy={y} r={radius(i)} />)}
    </g>
  );
}

/** Dönem dizisi: az kılavuz, sıfırdan başlayan ölçek, çizgi sonunda değer ve ad. */
function LinePlot({ spec, rows, measured, keys, active, tip, hit }) {
  const { series: names } = spec;
  const legend = names.length > 1;
  const namedEnds = legend && measured >= NAMED_ENDS_FROM;
  const tones = lineTones(spec);
  const { frame, geometry, width, axis, roomy, endLabels } = useMemo(() => lineLayout(spec, rows, measured, namedEnds), [spec, rows, measured, namedEnds]);
  const { lines, guides, positions } = geometry;
  const bounds = (i) => [i ? (positions[i - 1] + positions[i]) / 2 : frame.left - 8, i < positions.length - 1 ? (positions[i] + positions[i + 1]) / 2 : frame.right + 8];
  return (
    <>
      {legend && <SeriesLegend names={names} tones={tones} dashed={1} />}
      <svg {...canvas(width)}>
        <Guides guides={guides} frame={frame} number={(value) => guideNumber(value, guides[1]?.value, spec)} />
        {axis.map(({ index, x, left, right }) => <text key={index} className={active === index ? 'is-active' : undefined} x={x} y={PLOT.height - 6} textAnchor="middle">{clip(rows[index].label, right - left)}</text>)}
        {active !== null && <line className="assistant-chart-cursor" x1={positions[active]} x2={positions[active]} y1={frame.top} y2={frame.bottom} />}
        {lines.map((line, index) => <SeriesLine key={line.name} line={line} index={index} tone={tones[index]} spec={spec} frame={frame} roomy={roomy} active={active} keys={keys} />)}
        {lines.map(({ name, points }, index) => (
          <text key={name} className="assistant-chart-end" x={points.at(-1).x + 10} y={endLabels[index] + 4}>
            {rows.at(-1).values[index]}{namedEnds && <tspan x={points.at(-1).x + 10} dy="14">{clip(name, width * .24)}</tspan>}
          </text>
        ))}
        {positions.map((_, index) => {
          const [from, to] = bounds(index);
          return (
            <Tooltip key={keys[index]} asChild tipClass="answer-tip" {...tip(index, tones)}>
              <rect {...hit(index)} x={from} y={frame.top} width={to - from} height={frame.bottom - frame.top} />
            </Tooltip>
          );
        })}
      </svg>
    </>
  );
}

/** Plan ile gerçekleşen: gerçekleşen renkli ve düz, plan gri ve kesiklidir. */
function lineTones({ type, series: names }) {
  return BURN_TYPES.includes(type) ? ['1', 'todo'] : seriesTones(names);
}

/** Bitiş sayaçlarında gerçekleşen altta, plan üstte çizilir: üst üste gelen aralıkta ikisi de okunur. */
function drawingOrder(spec) {
  if (!BURN_TYPES.includes(spec.type)) return spec;
  return { ...spec, series: [...spec.series].reverse(), items: spec.items.map((item) => ({ ...item, values: [...item.values].reverse() })) };
}

const AXIS_MARKS = { across: 'M2 8h11M9.5 4.5 13 8l-3.5 3.5', up: 'M8 14V3M4.5 6.5 8 3l3.5 3.5', size: 'M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3Z' };

/** Eksenlerin adları çizimin dışındadır: uzun ad kesilmez, satır atlar. */
function AxisLegend({ names, copy }) {
  return (
    <ul className="assistant-chart-series-legend is-axes" aria-hidden="true">
      {['across', 'up', 'size'].slice(0, names.length).map((axis, index) => (
        <li key={axis}>
          <svg width="14" height="14" viewBox="0 0 16 16"><path d={AXIS_MARKS[axis]} /></svg>
          <span>{copy[axis]}: {names[index]}</span>
        </li>
      ))}
    </ul>
  );
}

function scatterLayout(spec, measured) {
  const frame = { left: gutter(spec.items.map((item) => item.values[1]), spec) + 12, right: measured - 16, top: PLOT.top + 4, bottom: PLOT.height - PLOT.axis };
  const width = plotWidth(frame, measured);
  const geometry = seriesGeometry(spec, frame);
  // Çakışan ölçüler tek ipucunu paylaşır. Geniş balon komşu merkezi kapatamaz.
  const targets = [];
  const centers = [];
  geometry.points.forEach(({ x, y }, index) => {
    const distances = geometry.points.map(point => Math.hypot(point.x - x, point.y - y));
    const same = distances.flatMap((distance, i) => distance ? [] : [i]);
    if (same[0] !== index) return;
    const inner = Math.min(12, Math.min(...distances.filter(Boolean)) / 2);
    const radius = Math.max(inner, ...same.map(i => geometry.points[i].radius));
    targets.push({ index, same, path: hitDisc(x, y, radius) });
    if (distances.some((d, i) => d && d < inner + geometry.points[i].radius)) {
      centers.push({ index, same, path: hitDisc(x, y, inner), center: true });
    }
  });
  return { frame, width, geometry, targets: targets.concat(centers) };
}

/** İki ölçünün aynı satırlardaki yeri; balonda üçüncü ölçü alandır. */
function ScatterPlot({ spec, rows, measured, keys, active, tip, hit, copy }) {
  const { series: names } = spec;
  const [owner, setOwner] = useState(null);
  const { frame, geometry, width, targets } = useMemo(() => scatterLayout(spec, measured), [spec, measured]);
  const { points, guides, columns } = geometry;
  const number = (value) => guideNumber(value, guides[1]?.value, spec);
  const labels = columns.map(({ value }) => guideNumber(value, columns[1]?.value, spec));
  const intervals = columns.map(({ x }, index) => {
    const size = textWidth(labels[index]);
    const left = x - (index === columns.length - 1 ? size : size / 2);
    return { left, right: left + size };
  });
  const endsOnly = intervals.some((slot, i) => i && slot.left < intervals[i - 1].right + 8);
  const tones = useMemo(() => seriesTones(names), [names]);
  return (
    <>
      <AxisLegend names={names} copy={copy} />
      <svg {...canvas(width)}>
        <Guides guides={guides} frame={frame} number={number} />
        {columns.map((column, index) => (
          <g key={column.value} className="assistant-chart-guide">
            {index > 0 && <line x1={column.x} x2={column.x} y1={frame.top} y2={frame.bottom} />}
            {(!endsOnly || !index || index === columns.length - 1) && <text x={column.x} y={PLOT.height - 6} textAnchor={index === columns.length - 1 ? 'end' : 'middle'}>{labels[index]}</text>}
          </g>
        ))}
        {points.map(({ x, y, radius }, index) => (
          <g key={keys[index]} className={`${toneClass('1')}${active === index ? ' is-active' : ''}`}>
            {radius === 0
              ? <path className="assistant-chart-empty-dot" d={`M${x - 4},${y}h8m-4,-4v8`} strokeWidth={active === index ? 2.5 : 1.5} />
              : <circle className="assistant-chart-dot" cx={x} cy={y} r={radius} />}
          </g>
        ))}
        <PointNames rows={rows} points={points} frame={frame} width={width} active={active} />
        {targets.map(({ index, same, center, path }, position) => (
          <Tooltip key={center ? 'center-' + keys[index] : keys[index]} asChild disabled={owner != null && owner !== position} tipClass="answer-tip" {...tip(index, tones, same)}>
            <path {...hit(index)} d={path} onPointerEnter={() => setOwner(position)} onFocusCapture={() => setOwner(position)} />
          </Tooltip>
        ))}
      </svg>
    </>
  );
}

const hitDisc = (x, y, radius) => `M${x - radius},${y}a${radius},${radius} 0 1 0 ${radius * 2},0a${radius},${radius} 0 1 0 ${-radius * 2},0Z`;
const apart = (box, other) => box.left >= other.right || box.right <= other.left || box.top >= other.bottom || box.bottom <= other.top;

/** Adın yazılabileceği yerler, tercih sırasıyla: sağ, sol, üst, alt. */
const namePlaces = ({ x, y, radius }, size) => [
  { left: x + radius + 6, middle: y }, { left: x - radius - 6 - size, middle: y },
  { left: x - size / 2, middle: y - radius - 11 }, { left: x - size / 2, middle: y + radius + 11 }
].map(({ left, middle }) => ({ left, right: left + size, top: middle - 7, bottom: middle + 7, middle }));

/** Nokta adları: başka ad ya da noktayla çakışmayan yere yazılır; yer yoksa ad ipucunda ve tablodadır. */
function PointNames({ rows, points, frame, width, active }) {
  // Sıfır balonun artı işareti de çizgi kalınlığıyla birlikte yer kaplar.
  const markers = points.map(point => point.radius ? point : { ...point, radius: 6 });
  const taken = markers.map(({ x, y, radius }) => ({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }));
  const inside = (box) => box.left >= frame.left && box.right <= width && box.top >= 0 && box.bottom <= Math.max(frame.bottom, box.middle);
  return markers.map((point, index) => {
    const text = clip(rows[index].label, 150);
    const free = namePlaces(point, textWidth(text)).find((box) => inside(box) && taken.every((other, position) => position === index || apart(box, other)));
    if (!free) return null;
    taken.push(free);
    return <text key={rows[index].label + index} className={active === index ? 'is-active' : undefined} textLength={textWidth(text)} lengthAdjust="spacingAndGlyphs" x={free.left} y={free.middle + 4}>{text}</text>;
  });
}

/** Dizilerin sayısal karşılığı; ısı haritasında çizimin kendisidir. */
function SeriesTable({ spec, rows, roving, people, onHover, onFocusChange }) {
  const { items, type, series: names } = spec;
  const heat = type === 'heatmap' ? seriesGeometry(spec).max : null;
  return (
    <div className="assistant-chart-matrix" tabIndex={0} role="region" aria-label={spec.title} style={{ '--series-count': names.length }}>
      <div className="assistant-chart-measures"><span />{names.map((name) => <strong key={name}>{name}</strong>)}</div>
      {rows.map(({ label, values }, i) => <div key={roving.keys[i]} role="group" tabIndex={roving.active === i ? 0 : -1}
        ref={(node) => { roving.refs.current[i] = node; }} onKeyDown={(event) => roving.move(event, i)}
        onFocus={() => { onHover?.(null); onFocusChange?.(true); roving.setActive(i); }} onBlur={() => onFocusChange?.(false)}
        onMouseEnter={() => onHover?.(i)} onMouseLeave={() => onHover?.(null)} className="assistant-chart-measures"
        aria-label={[label, ...names.map((name, j) => `${name} ${values[j]}`)].join(', ')}>
        {people ? <ChartLabel label={label} people={people} /> : <span>{label}</span>}{values.map((value, j) => <span key={names[j]} style={heat ? { '--heat': items[i].values[j] / heat } : undefined}>{value}</span>)}
      </div>)}
    </div>
  );
}

export function HeatMap({ spec, people = null }) {
  const rows = useMemo(() => spec.items.map((item) => answerChartSeriesRow(spec, item)), [spec]);
  return <SeriesTable spec={spec} rows={rows} roving={useRovingFocus(spec.items)} people={people} />;
}

/** Tek ölçülü zaman dizisi, adı grafiğin başlığı olan tek dizidir. */
const withSeries = (spec) => (spec.series ? spec
  : { ...spec, series: [spec.title], items: spec.items.map(({ label, value }) => ({ label, values: [value] })) });

/**
 * Dönem ya da nokta dizisi: çizim, seyrek eksen, uç değerleri ve ipucu; aynı değerler tabloda da vardır. `tabled`: çizimin
 * altında aynı değerleri yazan yanıt tablosu zaten vardır.
 */
export function SeriesPlot({ spec: source, copy, tabled = false }) {
  const spec = useMemo(() => withSeries(source), [source]);
  const drawn = useMemo(() => drawingOrder(spec), [spec]);
  const rows = useMemo(() => spec.items.map((item) => answerChartSeriesRow(spec, item)), [spec]);
  const drawnRows = useMemo(() => drawn.items.map((item) => answerChartSeriesRow(drawn, item)), [drawn]);
  const [ref, measured] = useWidth(PLOT.width);
  const roving = useRovingFocus(spec.items);
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(false);
  const hoverIndex = roving.keys.indexOf(hovered);
  const resting = focused ? roving.active : null;
  const hover = (index) => setHovered(index == null ? null : roving.keys[index]);
  const Plot = spec.type === 'scatter' || spec.type === 'bubble' ? ScatterPlot : LinePlot;
  return (
    <div className="assistant-chart-stacked" ref={ref}>
      <Plot spec={drawn} rows={drawnRows} measured={measured} keys={roving.keys} active={hoverIndex >= 0 ? hoverIndex : resting} copy={copy}
        tip={(index, tones, same = [index]) => ({
          title: same.length > 2 ? `${same.length} ${copy.overlap}` : drawnRows[index].label,
          content: same.length > 2 ? (
            <SeriesTip spec={{ ...drawn, series: drawn.series.slice(0, 2) }} tones={tones} values={drawnRows[index].values} copy={copy} />
          ) : [index, ...same.filter(i => i !== index)].map(i => (
            <div key={roving.keys[i]}>
              {i !== index && <strong>{drawnRows[i].label}</strong>}
              <SeriesTip spec={drawn} tones={tones} values={drawnRows[i].values} copy={copy} />
            </div>
          ))
        })}
        hit={(index) => ({ className: 'assistant-chart-hit', tabIndex: -1, onFocus: () => hover(index), onBlur: () => hover(null), onMouseEnter: () => hover(index), onMouseLeave: () => hover(null) })} />
      {!tabled && (
        <details className="assistant-chart-data">
          <summary>{copy.table}</summary>
          <SeriesTable spec={spec} rows={rows} roving={roving} onHover={hover} onFocusChange={setFocused} />
        </details>
      )}
    </div>
  );
}
