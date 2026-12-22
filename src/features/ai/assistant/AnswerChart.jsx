'use client';
import { useMemo, useRef, useState } from 'react';
import { DONUT_EMPHASIS, donutSegments, donutSlicePath } from '../../../components/charts/donutGeometry.js';
import { Tooltip } from '../../../components/ui-extras';
import { answerChartDate, answerChartSeriesRow, answerChartShare, answerChartValue, PERCENT_STACK_TYPES } from '../../../domain/ai/answerChart.js';
import { scheduleGeometry, seriesGeometry } from './grafikGeometrisi.js';

/**
 * Kanıta dayalı yanıttaki grafik — sunucunun doğruladığı kapalı tanımdan uygulamanın kendi bileşeniyle
 * çizilir. Değerler ve etiketler yalnızca metin düğümüdür; renkler tema belirteçlerinden sıra sınıfıyla
 * gelir (tanım renk taşımaz). İpuçları uygulamanın ortak zengin ipucudur (fare ve klavye); satırlar tek
 * sekme durağıdır ve ok tuşlarıyla gezilir. Halka dilimleri uygulamanın ortak dilim geometrisini kullanır;
 * halkanın erişilebilir karşılığı açıklama listesidir (dilime dokunmak onu odaklar).
 */

const COPY = Object.freeze({
  tr: { rank: 'Sıra', share: 'Pay', total: 'Toplam', value: 'değer', values: 'değer', source: 'Kaynak', verified: 'Doğrulanmış Rota verisi' },
  en: { rank: 'Rank', share: 'Share', total: 'Total', value: 'value', values: 'values', source: 'Source', verified: 'Verified Rota data' }
});
/** Dizi renkleri yalnızca tema belirteçleridir; ipucunun vurgu çizgisi de aynı rengi alır. */
const SERIES_COLORS = Object.freeze(['var(--accent)', 'var(--c-purple)', 'var(--c-cyan)', 'var(--c-emerald)', 'var(--c-amber)', 'var(--c-rose)']);
const series = (index) => `assistant-chart-series-${(index % SERIES_COLORS.length) + 1}`;
const seriesColor = (index) => SERIES_COLORS[index % SERIES_COLORS.length];

/** Aynı başlıklı satırlarda doğrulanmış değerler, özdeş satırlarda tekrar sırası ayırt edicidir. */
function chartRowKeys(items) {
  const seen = new Map();
  return items.map(item => {
    const key = JSON.stringify([item.label, item.values, item.value, item.start, item.date]);
    const occurrence = seen.get(key) || 0;
    seen.set(key, occurrence + 1);
    return key + occurrence;
  });
}

/** Satırlar arasında ok tuşlarıyla gezinme: liste tek sekme durağıdır. */
function useRovingFocus(items) {
  const keys = useMemo(() => chartRowKeys(items), [items]);
  const [selected, select] = useState(null);
  const active = Math.max(0, keys.indexOf(selected));
  const setActive = index => select(keys[index]);
  const count = items.length;
  const refs = useRef([]);
  const move = (event, index) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: count - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    const target = Math.max(0, Math.min(count - 1, next));
    setActive(target);
    const node = refs.current[target];
    node?.focus();
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  return { active, setActive, refs, move, keys };
}

/** Değerin büyükten küçüğe sırası (eşit değerler aynı sırayı alır). */
const rankOf = (items, value) => 1 + items.filter((other) => other.value > value).length;

/**
 * Zengin ipucunun gövdesi: değer, halkada toplamdaki pay, çubukta sıra; küçük çubuk grafikteki oranın aynısıdır
 * (halkada pay, çubukta en büyük değere oran) ve kaynak notu.
 */
function TipBody({ spec, item, ratio, copy }) {
  const donut = ['donut', 'pie'].includes(spec.type);
  return (
    <>
      <div className="rt-row"><span className="rt-label">{spec.title}</span><span className="rt-val">{answerChartValue(item.value, spec.unit, spec.locale)}</span></div>
      <div className="rt-row"><span className="rt-label">{donut ? copy.share : copy.rank}</span><span className="rt-val">{donut ? answerChartShare(ratio, spec.locale) : `${rankOf(spec.items, item.value)} / ${spec.items.length}`}</span></div>
      <div className="rt-bar"><div style={{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%` }} /></div>
      <div className="rt-foot">{`${copy.source}: ${spec.evidence.join(', ')} · ${copy.verified}`}</div>
    </>
  );
}

const Swatch = ({ index = 0 }) => <span className={`assistant-chart-swatch ${series(index)}`} aria-hidden="true" />;

function BarChart({ spec, copy }) {
  const max = Math.max(...spec.items.map((item) => item.value));
  const roving = useRovingFocus(spec.items);
  return (
    <ol className="assistant-chart-bars">
      {spec.items.map((item, index) => {
        const value = answerChartValue(item.value, spec.unit, spec.locale);
        const ratio = max > 0 ? item.value / max : 0;
        return (
          <li key={roving.keys[index]}>
            <Tooltip asChild title={item.label} icon={<Swatch />} content={<TipBody spec={spec} item={item} ratio={ratio} copy={copy} />}>
              <div
                ref={(node) => { roving.refs.current[index] = node; }}
                className="assistant-chart-row"
                role="group"
                tabIndex={roving.active === index ? 0 : -1}
                aria-label={`${item.label}: ${value}`}
                onFocus={() => roving.setActive(index)}
                onKeyDown={(event) => roving.move(event, index)}
              >
                <span className="assistant-chart-label">{item.label}</span>
                <span className="assistant-chart-track" aria-hidden="true">
                  <span className="assistant-chart-fill" style={{ '--chart-ratio': ratio }} />
                </span>
                <span className="assistant-chart-value" aria-hidden="true">{value}</span>
              </div>
            </Tooltip>
          </li>
        );
      })}
    </ol>
  );
}

const RING = Object.freeze({ size: 132, thickness: 18 });

function DonutChart({ spec, copy }) {
  const pie = spec.type === 'pie';
  const segments = donutSegments(spec.items, pie ? { gapDegrees: 0 } : undefined);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const roving = useRovingFocus(spec.items);
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const [hoveredLegend, setHoveredLegend] = useState(null);
  const [focusedLegend, setFocusedLegend] = useState(null);
  // Açıklamanın ipucu ve dilim vurgusu aynı öğeyi izler; fare ayrılınca odak geri gelir.
  const indexOf = key => {
    const index = roving.keys.indexOf(key);
    return index < 0 ? null : index;
  };
  const activeLegend = indexOf(hoveredLegend) ?? indexOf(focusedLegend);
  const active = activeLegend ?? indexOf(hoveredSlice);
  const center = RING.size / 2;
  const inner = pie ? 0 : center - RING.thickness;
  const tip = (index) => ({
    title: spec.items[index].label,
    accent: seriesColor(index),
    icon: <Swatch index={index} />,
    content: <TipBody spec={spec} item={spec.items[index]} ratio={total > 0 ? spec.items[index].value / total : 0} copy={copy} />
  });
  return (
    <div className="assistant-chart-donut">
      <svg className="assistant-chart-ring" viewBox={`0 0 ${RING.size} ${RING.size}`} aria-hidden="true" focusable="false">
        <path className="assistant-chart-ring-track" d={donutSlicePath(center, center, center, inner, -90, 270)} fillRule="evenodd" />
        <g className="assistant-chart-slices">
          {segments.map((segment) => (
            <Tooltip key={roving.keys[segment.index]} asChild disabled={activeLegend !== null} {...tip(segment.index)}>
              <path
                className={`assistant-chart-slice ${series(segment.index)}${active === segment.index ? ' is-active' : ''}`}
                d={donutSlicePath(center, center, center, !pie && active === segment.index ? inner - DONUT_EMPHASIS : inner, segment.startAngle, segment.endAngle)}
                onMouseEnter={() => setHoveredSlice(roving.keys[segment.index])}
                onMouseLeave={() => setHoveredSlice(null)}
                // Dokunmatik ekranda dilime dokunmak açıklamadaki karşılığını odaklar: aynı ipucu klavye ve dokunuşla da açılır.
                onClick={() => roving.refs.current[segment.index]?.focus()}
              />
            </Tooltip>
          ))}
        </g>
        {!pie && <><text className="assistant-chart-ring-total" x={center} y={center - 2} textAnchor="middle">{answerChartValue(total, spec.unit, spec.locale)}</text>
        <text className="assistant-chart-ring-caption" x={center} y={center + 15} textAnchor="middle">{copy.total}</text></>}
      </svg>
      <ul className="assistant-chart-legend">
        {spec.items.map((item, index) => {
          const value = answerChartValue(item.value, spec.unit, spec.locale);
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild disabled={activeLegend !== index} {...tip(index)}
                onFocusOwnershipChange={(owned) => {
                  if (owned) setHoveredLegend(null);
                  const key = roving.keys[index];
                  setFocusedLegend(current => owned ? key : current === key ? null : current);
                }}>
                <div
                  ref={(node) => { roving.refs.current[index] = node; }}
                  className={`assistant-chart-legend-item${active === index ? ' is-active' : ''}`}
                  role="group"
                  tabIndex={roving.active === index ? 0 : -1}
                  aria-label={`${item.label}: ${value}`}
                  onFocus={() => roving.setActive(index)}
                  onMouseEnter={() => setHoveredLegend(roving.keys[index])}
                  onMouseLeave={() => setHoveredLegend(null)}
                  onKeyDown={(event) => roving.move(event, index)}
                >
                  <Swatch index={index} />
                  <span className="assistant-chart-label">{item.label}</span>
                  <span className="assistant-chart-value" aria-hidden="true">{value}</span>
                </div>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const LINE = Object.freeze({ width: 320, height: 120, pad: 10 });

/**
 * Zaman dizisi: sıralı dönemler çizgiyle; noktalar odaklanabilir değildir, erişilebilir karşılığı aynı değerlerin
 * sıralı listesidir (klavye ve ekran okuyucu listeyi gezer, ipucu satırdadır).
 */
function LineChart({ spec, copy }) {
  const max = Math.max(...spec.items.map((item) => item.value), 0);
  const roving = useRovingFocus(spec.items);
  const step = spec.items.length > 1 ? (LINE.width - 2 * LINE.pad) / (spec.items.length - 1) : 0;
  const y = (value) => LINE.height - LINE.pad - (max > 0 ? (value / max) * (LINE.height - 2 * LINE.pad) : 0);
  const points = spec.items.map((item, index) => [LINE.pad + index * step, y(item.value)]);
  return (
    <div className="assistant-chart-line">
      <svg className="assistant-chart-line-plot" viewBox={`0 0 ${LINE.width} ${LINE.height}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <line className="assistant-chart-line-axis" x1={LINE.pad} y1={LINE.height - LINE.pad} x2={LINE.width - LINE.pad} y2={LINE.height - LINE.pad} />
        <polyline className="assistant-chart-line-path" points={points.map(([px, py]) => `${px},${py}`).join(' ')} />
        {/* Nokta, uzunluğu sıfır yuvarlak uçlu çizgidir: ölçeklenmeyen çizgi kalınlığıyla geniş kapsayıcıda elipse dönüşmez. */}
        {points.map(([px, py], index) => (
          <g key={roving.keys[index]} className={`assistant-chart-line-point${roving.active === index ? ' is-active' : ''}`}>
            <path className="assistant-chart-line-point-ring" d={`M${px} ${py}h0`} />
            <path className="assistant-chart-line-point-core" d={`M${px} ${py}h0`} />
          </g>
        ))}
      </svg>
      <ol className="assistant-chart-line-values">
        {spec.items.map((item, index) => {
          const value = answerChartValue(item.value, spec.unit, spec.locale);
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild title={item.label} content={<TipBody spec={spec} item={item} ratio={max > 0 ? item.value / max : 0} copy={copy} />}>
                <div ref={(node) => { roving.refs.current[index] = node; }} className="assistant-chart-line-value" role="group" tabIndex={roving.active === index ? 0 : -1}
                  aria-label={`${item.label}: ${value}`} onFocus={() => roving.setActive(index)} onKeyDown={(event) => roving.move(event, index)}>
                  <span className="assistant-chart-label">{item.label}</span>
                  <span className="assistant-chart-value" aria-hidden="true">{value}</span>
                </div>
              </Tooltip>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Kategori × bölüm: her satır birbirini dışlayan bölümlerin yığılmış çubuğudur; açıklama dizileri adlandırır. */
function StackedChart({ spec }) {
  const percent = PERCENT_STACK_TYPES.includes(spec.type);
  const totals = spec.items.map((item) => item.values.reduce((sum, value) => sum + value, 0));
  const max = Math.max(...totals, 0);
  const typeWidth = spec.type === 'percentStacked' ? { '--total-width': Math.max(4, ...totals.map(total =>
    total ? answerChartValue(total, spec.unit, spec.locale).length : 5)) + 'ch' } : undefined;
  const roving = useRovingFocus(spec.items);
  return (
    <div className="assistant-chart-stacked">
      <ul className="assistant-chart-series-legend" aria-hidden="true">
        {spec.series.map((label, index) => <li key={label}><Swatch index={index} /><span>{label}</span></li>)}
      </ul>
      <ol className="assistant-chart-bars" style={typeWidth}>
        {spec.items.map((item, index) => {
          const { values } = answerChartSeriesRow(spec, item);
          const parts = values.map((value, position) => `${spec.series[position]} ${value}`).join(', ');
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild title={item.label} content={parts}>
              <div ref={(node) => { roving.refs.current[index] = node; }} className="assistant-chart-row" role="group" tabIndex={roving.active === index ? 0 : -1}
                aria-label={`${item.label}: ${parts}`} onFocus={() => roving.setActive(index)} onKeyDown={(event) => roving.move(event, index)}>
                <span className="assistant-chart-label">{item.label}</span>
                <span className="assistant-chart-track assistant-chart-stack" aria-hidden="true" style={{ '--chart-ratio': totals[index] > 0 ? (percent ? 1 : totals[index] / max) : 0 }}>
                  {item.values.map((value, position) => (
                    <span key={spec.series[position]} className={`assistant-chart-stack-part ${series(position)}`} style={{ flexGrow: totals[index] > 0 && Number.isFinite(value) && value > 0 ? value / totals[index] : 0 }} />
                  ))}
                </span>
                <span className="assistant-chart-value" aria-hidden="true">{answerChartValue(totals[index], spec.unit, spec.locale)}{percent && !totals[index] && ' (—)'}</span>
              </div>
              </Tooltip>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Başlık ölçüleri: her kart doğrulanmış tek bir sayıdır (birim kartın kendisindedir). */
function KpiCards({ spec }) {
  return (
    <ul className="assistant-chart-kpis">
      {spec.items.map((item, index) => {
        const value = answerChartValue(item.value, item.unit, spec.locale);
        return (
          <li key={`${index}-${item.label}`} className="assistant-chart-kpi" aria-label={`${item.label}: ${value}`}>
            <span className="assistant-chart-kpi-value" aria-hidden="true">{value}</span>
            <span className="assistant-chart-kpi-label" aria-hidden="true">{item.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Yaklaşan tarihler: tarih sırasıyla kayıtlar; konum yalnızca görseldir, metin tarih ve adı taşır. */
function Timeline({ spec }) {
  return (
    <ol className="assistant-chart-timeline">
      {spec.items.map((item, index) => {
        const date = answerChartDate(item.date, spec.locale);
        return (
          <li key={`${index}-${item.label}`} className="assistant-chart-timeline-item" aria-label={`${date}: ${item.label}`}>
            <span className="assistant-chart-timeline-dot" aria-hidden="true" />
            <time className="assistant-chart-timeline-date" dateTime={item.date} aria-hidden="true">{date}</time>
            <span className="assistant-chart-label" aria-hidden="true">{item.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Aynı doğrulanmış değerler çizimi, odak ipuçlarını ve sayısal karşılığı besler. */
function SeriesPlot({ spec }) {
  const { items, type, locale, series: names } = spec;
  const { max, maxX, points, lines } = useMemo(() => seriesGeometry(spec), [spec]);
  const rows = useMemo(() => spec.items.map(item => answerChartSeriesRow(spec, item)), [spec]);
  const number = value => answerChartValue(value, spec.unit, locale);
  const roving = useRovingFocus(items);
  const [hovered, setHovered] = useState(null);
  const active = hovered ?? roving.active;
  // Gerçekleşen seri kesikli çizilince ortak aralıklarda plan da okunur.
  const progress = type === 'burnup' || type === 'burndown';
  return <div className="assistant-chart-stacked">
    {type !== 'heatmap' && <ul className="assistant-chart-series-legend">
      {names.map((name, j) => <li key={name}>{points ? ['X', 'Y', locale === 'en' ? 'Size' : 'Alan'][j] : <Swatch index={j} />} {name}</li>)}
    </ul>}
    {type !== 'heatmap' && <svg viewBox="0 0 340 162" aria-hidden="true" className="assistant-chart-plot">
      <path d="M28 22V134H312" fill="none" stroke="currentColor" />
      <text x="26" y="12">{number(max)}</text><text x="22" y="137" textAnchor="end">0</text>
      {rows.length === 1 ? <text x="170" y="154" textAnchor="middle">{rows[0].label}</text> : <>
        <text x="28" y="154">{points ? '0' : rows[0].label}</text>
        <text x="312" y="154" textAnchor="end">{points ? number(maxX) : rows.at(-1).label}</text>
      </>}
      {points ? points.map(({ x, y, radius }, i) => radius === 0
        ? <path key={roving.keys[i]} d={`M${x - 3},${y}h6m-3,-3v6`} stroke="currentColor" strokeWidth={active === i ? 2 : 1} />
        : <circle key={roving.keys[i]} cx={x} cy={y} r={radius}
          fill={seriesColor(0)} fillOpacity={active === i ? 1 : 0.45} stroke="currentColor" />)
        : lines.map(({ name, points: markers, path }, j) => (
          <g key={name}>
            {type === 'area' && <polygon points={`28,134 ${path} 312,134`} fill={seriesColor(j)} fillOpacity="0.18" />}
            {markers.length > 1 && <polyline points={path} stroke={seriesColor(j)} strokeWidth="2" strokeDasharray={progress && j === 1 ? '5 4' : undefined} fill="none" />}
            {markers.map(({ x, y }, i) => <circle key={roving.keys[i]} cx={x} cy={y} r={progress && j === 0 && items[i].values[0] === items[i].values[1] ? 6 : active === i ? 4 : 2} fill={seriesColor(j)} />)}
          </g>
        ))}
    </svg>}
    <div className="assistant-chart-matrix" tabIndex={0} role="region" aria-label={spec.title} style={{ '--series-count': names.length }}>
      <div className="assistant-chart-measures"><span />{names.map(name => <strong key={name}>{name}</strong>)}</div>
      {rows.map(({ label, values }, i) => <div key={roving.keys[i]} role="group" tabIndex={roving.active === i ? 0 : -1}
        ref={node => { roving.refs.current[i] = node; }} onKeyDown={event => roving.move(event, i)}
        onFocus={() => { setHovered(null); roving.setActive(i); }}
        onMouseEnter={() => setHovered(i)} onMouseLeave={() => setHovered(null)} className="assistant-chart-measures"
        aria-label={[label, ...names.map((name, j) => `${name} ${values[j]}`)].join(', ')}>
        <span>{label}</span>{values.map((value, j) => <span key={names[j]} style={type === 'heatmap'
          ? { background: `color-mix(in srgb, var(--accent) ${items[i].values[j] / max * 36}%, transparent)` } : undefined}>{value}</span>)}
      </div>)}
    </div>
  </div>;
}

function ScheduleChart({ spec }) {
  const spans = scheduleGeometry(spec.items);
  const keys = chartRowKeys(spec.items);
  const date = day => answerChartDate(day, spec.locale);
  return <ol className="assistant-chart-gantt">{spec.items.map((item, i) => <li key={keys.at(i)}>
    <strong>{item.label}</strong> · {date(item.start)} – {date(item.date)}
    <div className="assistant-chart-track" aria-hidden="true"><span className="assistant-chart-span" style={{
      left: `min(${spans[i].left}%, calc(100% - 2px))`, width: `${spans[i].width}%`
    }} /></div>
  </li>)}</ol>;
}

/** Türün bileşeni (doğrudan öğe: figür yalnızca türün kendi bileşenini taşır). */
function chartBody(spec, copy) {
  switch (spec.type) {
    case 'gantt': return <ScheduleChart spec={spec} />;
    case 'heatmap':
    case 'scatter':
    case 'bubble':
    case 'area':
    case 'multiLine':
    case 'burnup':
    case 'burndown': return <SeriesPlot spec={spec} />;
    case 'pie':
    case 'donut': return <DonutChart spec={spec} copy={copy} />;
    case 'line': return <LineChart spec={spec} copy={copy} />;
    case 'percentColumn':
    case 'percentStacked':
    case 'stackedColumn':
    case 'stacked': return <StackedChart spec={spec} />;
    case 'kpi': return <KpiCards spec={spec} />;
    case 'milestone':
    case 'timeline': return <Timeline spec={spec} />;
    default: return <BarChart spec={spec} copy={copy} />;
  }
}

/** `spec` önceden `normalizeAnswerChart` ile doğrulanmış ve yanıtın kanıtlarına bağlanmış olmalıdır. */
export function AnswerChart({ spec }) {
  const copy = COPY[spec.locale] || COPY.tr;
  return (
    <figure className={`assistant-chart is-${spec.type}`} role="group" aria-label={spec.title}>
      <figcaption className="assistant-chart-head">
        <span className="assistant-chart-title">{spec.title}</span>
        <span className="assistant-chart-meta">{`${spec.items.length} ${spec.items.length === 1 ? copy.value : copy.values} · ${copy.source} ${spec.evidence.join(', ')}`}</span>
      </figcaption>
      {chartBody(spec, copy)}
      {PERCENT_STACK_TYPES.includes(spec.type) && <small>{spec.locale === 'en'
        ? 'Labels show totals. Each nonempty group represents 100%. A dash indicates an undefined share.'
        : 'Etiketler toplamı gösterir. Boş olmayan her grup %100’dür. Çizgi, payın hesaplanamadığını gösterir.'}</small>}
    </figure>
  );
}
