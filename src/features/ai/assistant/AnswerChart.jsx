'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DONUT_EMPHASIS, donutSegments, donutSlicePath } from '../../../components/charts/donutGeometry.js';
import { Tooltip } from '../../../components/ui-extras';
import { answerChartDate, answerChartSeriesRow, answerChartShare, answerChartValue, BURN_TYPES, PERCENT_STACK_TYPES } from '../../../domain/ai/answerChart.js';
import { evidenceOrdinal } from '../../../domain/ai/evidenceContract.js';
import { useTodayKey } from '../../../hooks/useTodayKey.js';
import { DEFAULT_CALENDAR } from '../../../scheduling/calendars/index.js';
import { axisTicks, axisLabels, scheduleGeometry, seriesGeometry, spreadLabels } from './grafikGeometrisi.js';

/**
 * Kanıta dayalı yanıttaki grafik — sunucunun doğruladığı kapalı tanımdan uygulamanın kendi bileşeniyle
 * çizilir. Adlar ve değerler çizimin üzerindedir; kılavuz çizgisi azdır ve ölçek sıfırdan başlar. Etiketler
 * yalnızca metin düğümüdür; renkler tema belirteçlerinden sıra sınıfıyla gelir (tanım renk taşımaz) ve metin
 * dizi rengini almaz. İpuçları uygulamanın ortak zengin ipucudur; satırlar tek sekme durağıdır ve ok tuşlarıyla
 * gezilir. SVG yalnız görseldir: halkanın karşılığı açıklama listesi, çizgi ve noktaların karşılığı değer tablosudur.
 */

const COPY = Object.freeze({
  tr: { rank: 'Sıra', share: 'Pay', total: 'Toplam', value: 'değer', values: 'değer', source: 'Kaynak', verified: 'Doğrulanmış Rota verisi', table: 'Değer tablosu', today: 'Bugün' },
  en: { rank: 'Rank', share: 'Share', total: 'Total', value: 'value', values: 'values', source: 'Source', verified: 'Verified Rota data', table: 'Value table', today: 'Today' }
});
const SERIES_COUNT = 6;
/** Gecikme her grafikte aynı durum rengindedir; sırası değişse de başka bir dizinin rengini almaz. */
const LATE = /^(gecik(en|miş)( görev(ler)?)?|overdue( tasks)?)$/iu;
const seriesToken = (index, label = '') => (LATE.test(label) ? 'late' : (index % SERIES_COUNT) + 1);
const series = (index, label) => `assistant-chart-series-${seriesToken(index, label)}`;
/** İpucunun vurgu çizgisi diziyle aynı belirteçtir. */
const seriesColor = (index, label) => `var(--series-${seriesToken(index, label)})`;
const sourceNumbers = (evidence) => evidence.map(evidenceOrdinal).join(', ');

/** Çizimin ölçüldüğü genişlik: metin ve çizgi kalınlığı kapsayıcıyla ölçeklenmez. Ölçüm yoksa (test, sunucu) varsayılan kalır. */
function useWidth(fallback) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const apply = () => setWidth((current) => Math.round(node.clientWidth) || current);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Metnin yaklaşık genişliği (12 px, tablo rakamları); yer ayırmak içindir, ölçüm değildir. */
const textWidth = (text) => String(text).length * 6.8;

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
      <div className="rt-foot">{`${copy.source} ${sourceNumbers(spec.evidence)} · ${copy.verified}`}</div>
    </>
  );
}

const Swatch = ({ index = 0, label, dashed = false }) => <span className={`assistant-chart-swatch ${series(index, label)}${dashed ? ' is-dashed' : ''}`} aria-hidden="true" />;

/** Çubuğun ucundaki en uzun değerin yeri: en uzun çubuk değeriyle birlikte satıra sığar. */
const valueWidth = (values) => ({ '--value-width': `${Math.max(...values.map((value) => value.length)) + 1}ch` });

function BarChart({ spec, copy }) {
  const max = Math.max(...spec.items.map((item) => item.value));
  const roving = useRovingFocus(spec.items);
  return (
    <ol className="assistant-chart-bars" style={valueWidth(spec.items.map((item) => answerChartValue(item.value, spec.unit, spec.locale)))}>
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
                <span className="assistant-chart-bar">
                  {ratio > 0 && <span className="assistant-chart-fill" style={{ '--chart-ratio': ratio }} />}
                  <span className="assistant-chart-value" aria-hidden="true">{value}</span>
                </span>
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
  const sum = pie ? '' : answerChartValue(total, spec.unit, spec.locale);
  // Vurgulanan dilim de içeri doğru genişler. Uzun sayıyı küçültmeden açıklamanın altına al.
  const inside = sum.length * 12 <= 2 * (inner - DONUT_EMPHASIS);
  const tip = (index) => ({
    title: spec.items[index].label,
    accent: seriesColor(index, spec.items[index].label),
    icon: <Swatch index={index} label={spec.items[index].label} />,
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
                className={`assistant-chart-slice ${series(segment.index, spec.items[segment.index].label)}${active === segment.index ? ' is-active' : ''}`}
                d={donutSlicePath(center, center, center, !pie && active === segment.index ? inner - DONUT_EMPHASIS : inner, segment.startAngle, segment.endAngle)}
                onMouseEnter={() => setHoveredSlice(roving.keys[segment.index])}
                onMouseLeave={() => setHoveredSlice(null)}
                // Dokunmatik ekranda dilime dokunmak açıklamadaki karşılığını odaklar: aynı ipucu klavye ve dokunuşla da açılır.
                onClick={() => roving.refs.current[segment.index]?.focus()}
              />
            </Tooltip>
          ))}
        </g>
        {!pie && inside && <><text className="assistant-chart-ring-total" x={center} y={center - 2} textAnchor="middle">{sum}</text>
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
                  <Swatch index={index} label={item.label} />
                  <span className="assistant-chart-label">{item.label}</span>
                  <span className="assistant-chart-value" aria-hidden="true">{value}</span>
                  <span className="assistant-chart-share" aria-hidden="true">{total > 0 ? answerChartShare(item.value / total, spec.locale) : '—'}</span>
                </div>
              </Tooltip>
            </li>
          );
        })}
      </ul>
      {!pie && !inside && <div className="assistant-chart-donut-sum">{copy.total} <strong>{sum}</strong></div>}
    </div>
  );
}

/**
 * Kategori × bölüm: her satır birbirini dışlayan bölümlerin yığılmış çubuğudur; açıklama dizileri adlandırır,
 * bölümün değeri sığdığı yerde kendi üzerinde, toplam çubuğun ucundadır.
 */
function StackedChart({ spec, copy }) {
  const percent = PERCENT_STACK_TYPES.includes(spec.type);
  const upright = spec.type === 'stackedColumn' || spec.type === 'percentColumn';
  const totals = spec.items.map((item) => item.values.reduce((sum, value) => sum + value, 0));
  const totalText = totals.map((total) => `${answerChartValue(total, spec.unit, spec.locale)}${percent && !total ? ' (—)' : ''}`);
  const max = Math.max(...totals, 0);
  const roving = useRovingFocus(spec.items);
  const [ref, width] = useWidth(480);
  // Ad ve toplam sütunlarından çubuğa kalan yer; sütun grafikte bölümün yüksekliği yeter.
  const room = upright ? Math.min(52, width / spec.items.length * .55) : width * .5;
  const partText = (value, total) => {
    const text = percent ? answerChartShare(value / total, spec.locale) : answerChartValue(value, spec.unit, spec.locale);
    const length = percent ? value / total : value / max;
    const fits = upright ? length * 140 >= 18 && room >= textWidth(text) + 4 : length * room >= textWidth(text) + 12;
    return fits ? text : null;
  };
  return (
    <div className="assistant-chart-stacked" ref={ref}>
      <ul className="assistant-chart-series-legend" aria-hidden="true">
        {spec.series.map((label, index) => <li key={label}><Swatch index={index} label={label} /><span>{label}</span></li>)}
      </ul>
      <ol className="assistant-chart-bars" style={valueWidth(totalText)}>
        {spec.items.map((item, index) => {
          const { values } = answerChartSeriesRow(spec, item);
          const parts = values.map((value, position) => `${spec.series[position]} ${value}`).join(', ');
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild title={item.label} content={<SeriesTip spec={spec} values={values} total={totalText[index]} copy={copy} />}>
              <div ref={(node) => { roving.refs.current[index] = node; }} className="assistant-chart-row" role="group" tabIndex={roving.active === index ? 0 : -1}
                aria-label={`${item.label}: ${parts}`} onFocus={() => roving.setActive(index)} onKeyDown={(event) => roving.move(event, index)}>
                <span className="assistant-chart-label">{item.label}</span>
                <span className="assistant-chart-bar" aria-hidden="true">
                  {totals[index] > 0 && <span className="assistant-chart-stack" style={{ '--chart-ratio': percent ? 1 : totals[index] / max }}>
                    {item.values.map((value, position) => value > 0 && (
                      <span key={spec.series[position]} className={`assistant-chart-stack-part ${series(position, spec.series[position])}`} style={{ flexGrow: value / totals[index] }}>{partText(value, totals[index])}</span>
                    ))}
                  </span>}
                  <span className="assistant-chart-value">{totalText[index]}</span>
                </span>
              </div>
              </Tooltip>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Çok dizili satırın ipucu: her dizi kendi rengi, adı ve değeriyle. */
function SeriesTip({ spec, values, total = null, copy }) {
  return (
    <>
      {spec.series.map((name, index) => (
        <div key={name} className="rt-row"><span className="rt-label"><Swatch index={index} label={name} /> {name}</span><span className="rt-val">{values[index]}</span></div>
      ))}
      {total && <div className="rt-row"><span className="rt-label">{copy.total}</span><span className="rt-val">{total}</span></div>}
      <div className="rt-foot">{`${copy.source} ${sourceNumbers(spec.evidence)} · ${copy.verified}`}</div>
    </>
  );
}

/** Başlık ölçüleri: her öğe doğrulanmış tek bir sayıdır (birimi kendisindedir). */
function KpiRow({ spec }) {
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

/**
 * Takvim grafiği: her satır bir kayıttır; ad solda, tarih sağda, yeri ortak ölçektedir. Kayıtlara yakınsa bugün
 * turuncu çizgiyle gösterilir. Tanım kaydın durumunu taşımaz: geçmiş tarihli kayıt için gecikme hükmü verilmez.
 */
function DateChart({ spec, copy }) {
  const plan = spec.type === 'gantt';
  const { spans, today } = scheduleGeometry(spec.items, useTodayKey(DEFAULT_CALENDAR.timezone));
  const keys = chartRowKeys(spec.items);
  const date = (day) => answerChartDate(day, spec.locale);
  return (
    <ol className={`assistant-chart-dates${today === null ? '' : ' has-today'}`} style={today === null ? undefined : { '--today': today }}>
      {today !== null && <li className="assistant-chart-date-row is-head" aria-hidden="true"><span className="assistant-chart-track"><b>{copy.today}</b></span></li>}
      {spec.items.map((item, index) => {
        const spread = plan && item.start !== item.date;
        const when = spread ? `${date(item.start)} – ${date(item.date)}` : date(item.date);
        const { left, width } = spans[index];
        return (
          <li key={keys[index]} className="assistant-chart-date-row" aria-label={`${when}: ${item.label}`}>
            <span className="assistant-chart-label" aria-hidden="true">{item.label}</span>
            <span className="assistant-chart-track" aria-hidden="true">
              <span className={plan ? 'assistant-chart-span' : `assistant-chart-day is-${spec.type}`}
                style={plan ? { left: `min(${left}%, calc(100% - 3px))`, width: `${width}%` } : { left: `${left + width / 2}%` }} />
            </span>
            <span className="assistant-chart-date" aria-hidden="true">
              {spread && <><time dateTime={item.start}>{date(item.start)}</time>{' – '}</>}
              <time dateTime={item.date}>{date(item.date)}</time>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const PLOT = Object.freeze({ width: 640, height: 208, top: 12, axis: 26 });
/** Dizi adları çizginin ucuna bu genişlikten sonra sığar; daha darda açıklama satırı adlandırır. */
const NAMED_ENDS_FROM = 520;

/** Çizim alanı: solda kılavuz değerlerine, sağda çizgi sonu etiketlerine yer bırakır. */
function plotFrame({ items, series: names, unit, locale }, rows, { width, scatter, namedEnds }) {
  const values = items.flatMap((item) => scatter ? [item.values[1]] : item.values);
  const ticks = axisTicks(Math.max(...values) || 1, values.every(Number.isInteger));
  const ends = scatter ? [] : rows.at(-1).values.map((value) => value.length * 8.5);
  const labels = namedEnds ? names.map((name) => Math.min(textWidth(name), width * .24)) : [];
  return {
    left: Math.max(...ticks.map((tick) => answerChartValue(tick, unit, locale).length * 8), 14) + (scatter ? 22 : 12),
    right: width - (scatter ? 16 : Math.max(...ends, ...labels) + 14),
    top: PLOT.top + (scatter ? 16 : 0),
    bottom: PLOT.height - PLOT.axis - (scatter ? 12 : 0)
  };
}

/** Dönem ya da nokta dizisi: çizim, seyrek eksen, uç değerleri ve ipucu; aynı değerler tabloda da vardır. */
function SeriesPlot({ spec: source, copy }) {
  // Tek ölçülü zaman dizisi, adı grafiğin başlığı olan tek dizidir.
  const spec = useMemo(() => (source.series ? source
    : { ...source, series: [source.title], items: source.items.map(({ label, value }) => ({ label, values: [value] })) }), [source]);
  const { items, type, locale, series: names, unit } = spec;
  const scatter = type === 'scatter' || type === 'bubble';
  const [ref, measured] = useWidth(PLOT.width);
  const number = (value) => answerChartValue(value, unit, locale);
  const rows = useMemo(() => spec.items.map(item => answerChartSeriesRow(spec, item)), [spec]);
  const roving = useRovingFocus(items);
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(false);
  const hoverIndex = roving.keys.indexOf(hovered);
  const active = hoverIndex >= 0 ? hoverIndex : focused ? roving.active : null;
  // Gerçekleşen seri kesikli çizilince ortak aralıklarda plan da okunur.
  const progress = BURN_TYPES.includes(type);
  const legend = !scatter && names.length > 1;
  const namedEnds = legend && measured >= NAMED_ENDS_FROM;
  const { frame, geometry, width, axis, roomy, endLabels } = useMemo(() => {
    const frame = plotFrame(spec, rows, { width: measured, scatter, namedEnds });
    const extra = Math.max(0, 96 - (frame.right - frame.left));
    frame.right += extra;
    const width = measured + extra;
    const geometry = seriesGeometry(spec, frame);
    if (scatter) return { frame, geometry, width };
    const axis = axisLabels(rows.map((row) => row.label), geometry.positions, { min: 0, max: width, measure: textWidth });
    // Sık dizide nokta çizgiyi örter. Yalnız son ve incelenen dönem işaretlenir.
    const roomy = (frame.right - frame.left) / rows.length >= 28;
    const endLabels = spreadLabels(geometry.lines.map((line) => line.points.at(-1).y), namedEnds ? 32 : 15, frame.top, frame.bottom - (namedEnds ? 16 : 0));
    return { frame, geometry, width, axis, roomy, endLabels };
  }, [spec, rows, measured, scatter, namedEnds]);
  const { points, lines, guides, columns, positions } = geometry;
  const tip = (index) => ({ title: rows[index].label, content: <SeriesTip spec={spec} values={rows[index].values} copy={copy} /> });
  const hit = (index) => ({
    className: 'assistant-chart-hit',
    onMouseEnter: () => setHovered(roving.keys[index]),
    onMouseLeave: () => setHovered(null)
  });
  return <div className="assistant-chart-stacked" ref={ref}>
    {legend && <ul className="assistant-chart-series-legend" aria-hidden="true">
      {names.map((name, j) => <li key={name}><Swatch index={j} label={name} dashed={j > 0} /><span>{name}</span></li>)}
    </ul>}
    <svg viewBox={`0 0 ${width} ${PLOT.height}`} aria-hidden="true" focusable="false" className="assistant-chart-plot" style={{ minWidth: width }}>
      {guides.map((guide, index) => <g key={guide.value} className={index ? 'assistant-chart-guide' : 'assistant-chart-guide is-base'}>
        <line x1={frame.left} x2={frame.right} y1={guide.y} y2={guide.y} />
        <text x={frame.left - 8} y={guide.y + 4} textAnchor="end">{number(guide.value)}</text>
      </g>)}
      {scatter ? <>
        <text className="assistant-chart-axis-name" x="0" y="11">{names[1]}{names[2] ? ` · ${locale === 'en' ? 'size' : 'alan'}: ${names[2]}` : ''}</text>
        {columns.map((column, index) => index > 0 && index < columns.length - 1 && column.x + textWidth(number(column.value)) / 2 + 10 < frame.right - textWidth(names[0] + " · " + number(columns.at(-1).value))
          && <text key={column.value} x={column.x} y={PLOT.height - 6} textAnchor="middle">{number(column.value)}</text>)}
        <text className="assistant-chart-axis-name" x={frame.right} y={PLOT.height - 6} textAnchor="end">{names[0]} · {number(columns.at(-1).value)}</text>
        {points.map(({ x, y, radius }, i) => <g key={roving.keys[i]} className={`${series(0)}${active === i ? ' is-active' : ''}`}>
          {radius === 0
            ? <path className="assistant-chart-empty-dot" d={`M${x - 4},${y}h8m-4,-4v8`} strokeWidth={active === i ? 2.5 : 1.5} />
            : <circle className="assistant-chart-dot" cx={x} cy={y} r={radius} />}
        </g>)}
        <PointNames rows={rows} points={points} leftEdge={frame.left} width={width} active={active} />
        {points.map(({ x, y, radius }, i) => <Tooltip key={roving.keys[i]} asChild {...tip(i)}>
          <path {...hit(i)} d={hitDisc(x, y, Math.max(radius, 12))} />
        </Tooltip>)}
      </> : <>
        {axis.map(({ index, x, left, right }) => <text key={index} className={active === index ? 'is-active' : undefined} x={x} y={PLOT.height - 6} textAnchor="middle">{clip(rows[index].label, right - left)}</text>)}
        {active !== null && <line className="assistant-chart-cursor" x1={positions[active]} x2={positions[active]} y1={frame.top} y2={frame.bottom} />}
        {lines.map(({ name, points: markers, path }, j) => (
          <g key={name} className={series(j, name)}>
            {type === 'area' && <polygon points={`${frame.left},${frame.bottom} ${path} ${frame.right},${frame.bottom}`} />}
            {markers.length > 1 && <polyline className="assistant-chart-line-path" points={path} strokeDasharray={j > 0 ? (j === 1 ? '6 4' : [j + 1, 3, 1, 3].join(' ')) : undefined} />}
            {markers.map(({ x, y }, i) => (roomy || active === i || i === markers.length - 1) && <circle key={roving.keys[i]} className="assistant-chart-dot" cx={x} cy={y}
              r={progress && j === 0 && items[i].values[0] === items[i].values[1] ? 6 : active === i ? 5 : 3.5} />)}
          </g>
        ))}
        {lines.map(({ name, points: markers }, j) => <text key={name} className="assistant-chart-end" x={markers.at(-1).x + 10} y={endLabels[j] + 4}>
          {rows.at(-1).values[j]}{namedEnds && <tspan x={markers.at(-1).x + 10} dy="14">{clip(name, width * .24)}</tspan>}
        </text>)}
        {positions.map((x, i) => {
          const from = i ? (positions[i - 1] + x) / 2 : frame.left - 8;
          const to = i < positions.length - 1 ? (x + positions[i + 1]) / 2 : frame.right + 8;
          return <Tooltip key={roving.keys[i]} asChild {...tip(i)}>
            <rect {...hit(i)} x={from} y={frame.top} width={to - from} height={frame.bottom - frame.top} />
          </Tooltip>;
        })}
      </>}
    </svg>
    <details className="assistant-chart-data">
      <summary>{copy.table}</summary>
      <SeriesTable spec={spec} rows={rows} roving={roving} onHover={(index) => setHovered(index == null ? null : roving.keys[index])} onFocusChange={setFocused} />
    </details>
  </div>;
}

const hitDisc = (x, y, radius) => `M${x - radius},${y}a${radius},${radius} 0 1 0 ${radius * 2},0a${radius},${radius} 0 1 0 ${-radius * 2},0Z`;
const clip = (text, width) => (textWidth(text) <= width + 1 ? text : `${text.slice(0, Math.max(1, Math.floor(width / 6.8) - 1))}…`);

/** Nokta adları: başka ad ya da noktayla çakışmayan yere yazılır; yer yoksa ad ipucunda ve tablodadır. */
function PointNames({ rows, points, leftEdge, width, active }) {
  const taken = points.map(({ x, y, radius }) => ({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }));
  return points.map(({ x, y, radius }, index) => {
    const text = clip(rows[index].label, 150);
    const size = textWidth(text);
    const free = [x + radius + 6, x - radius - 6 - size].map((left) => ({ left, right: left + size, top: y - 7, bottom: y + 7 }))
      .find((box) => box.left >= leftEdge && box.right <= width && taken.every((other, position) => position === index
        || box.left >= other.right || box.right <= other.left || box.top >= other.bottom || box.bottom <= other.top));
    if (!free) return null;
    taken.push(free);
    return <text key={index} className={active === index ? 'is-active' : undefined} x={free.left} y={y + 4}>{text}</text>;
  });
}

/** Dizilerin sayısal karşılığı; ısı haritasında çizimin kendisidir. */
function SeriesTable({ spec, rows, roving, onHover, onFocusChange }) {
  const { items, type, series: names } = spec;
  const heat = type === 'heatmap' ? seriesGeometry(spec).max : null;
  return (
    <div className="assistant-chart-matrix" tabIndex={0} role="region" aria-label={spec.title} style={{ '--series-count': names.length }}>
      <div className="assistant-chart-measures"><span />{names.map(name => <strong key={name}>{name}</strong>)}</div>
      {rows.map(({ label, values }, i) => <div key={roving.keys[i]} role="group" tabIndex={roving.active === i ? 0 : -1}
        ref={node => { roving.refs.current[i] = node; }} onKeyDown={event => roving.move(event, i)}
        onFocus={() => { onHover?.(null); onFocusChange?.(true); roving.setActive(i); }} onBlur={() => onFocusChange?.(false)}
        onMouseEnter={() => onHover?.(i)} onMouseLeave={() => onHover?.(null)} className="assistant-chart-measures"
        aria-label={[label, ...names.map((name, j) => `${name} ${values[j]}`)].join(', ')}>
        <span>{label}</span>{values.map((value, j) => <span key={names[j]} style={heat ? { '--heat': items[i].values[j] / heat } : undefined}>{value}</span>)}
      </div>)}
    </div>
  );
}

function HeatMap({ spec }) {
  const rows = useMemo(() => spec.items.map(item => answerChartSeriesRow(spec, item)), [spec]);
  return <SeriesTable spec={spec} rows={rows} roving={useRovingFocus(spec.items)} />;
}

/** Türün bileşeni (doğrudan öğe: figür yalnızca türün kendi bileşenini taşır). */
function chartBody(spec, copy) {
  switch (spec.type) {
    case 'heatmap': return <HeatMap spec={spec} />;
    case 'line':
    case 'scatter':
    case 'bubble':
    case 'area':
    case 'multiLine':
    case 'burnup':
    case 'burndown': return <SeriesPlot spec={spec} copy={copy} />;
    case 'pie':
    case 'donut': return <DonutChart spec={spec} copy={copy} />;
    case 'percentColumn':
    case 'percentStacked':
    case 'stackedColumn':
    case 'stacked': return <StackedChart spec={spec} copy={copy} />;
    case 'kpi': return <KpiRow spec={spec} />;
    case 'gantt':
    case 'milestone':
    case 'timeline': return <DateChart spec={spec} copy={copy} />;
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
        <span className="assistant-chart-meta">{`${spec.items.length} ${spec.items.length === 1 ? copy.value : copy.values} · ${copy.source} ${sourceNumbers(spec.evidence)}`}</span>
      </figcaption>
      {chartBody(spec, copy)}
      {PERCENT_STACK_TYPES.includes(spec.type) && <small className="assistant-chart-note">{spec.locale === 'en'
        ? 'Labels show totals. Each nonempty group represents 100%. A dash indicates an undefined share.'
        : 'Etiketler toplamı gösterir. Boş olmayan her grup %100’dür. Çizgi, payın hesaplanamadığını gösterir.'}</small>}
    </figure>
  );
}
