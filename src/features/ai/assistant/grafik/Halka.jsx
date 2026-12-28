'use client';
import { useRef, useState } from 'react';
import { DONUT_EMPHASIS, donutSegments, donutSlicePath } from '../../../../components/charts/donutGeometry.js';
import { Tooltip } from '../../../../components/ui-extras';
import { answerChartShare, answerChartValue } from '../../../../domain/ai/answerChart.js';
import { ChartLabel } from '../yanitKisileri.jsx';
import { rovingRow, seriesTones, Swatch, toneClass, toneColor, useRovingFocus, ValueTip } from './ortak.jsx';

const RING = Object.freeze({ size: 132, thickness: 18 });

/** Tam ve küçük dağılım: halka ya da pasta, yanında ad, sayı ve payı veren açıklama listesi. */
export function DonutChart({ spec, copy, people = null }) {
  const pie = spec.type === 'pie';
  const segments = donutSegments(spec.items, pie ? { gapDegrees: 0 } : undefined);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const tones = seriesTones(spec.items.map((item) => item.label), false);
  const roving = useRovingFocus(spec.items);
  const [hoveredSlice, setHoveredSlice] = useState(null);
  const [hoveredLegend, setHoveredLegend] = useState(null);
  const [focusedLegend, setFocusedLegend] = useState(null);
  // Açıklamanın ipucu ve dilim vurgusu aynı öğeyi izler; fare ayrılınca odak geri gelir.
  const indexOf = (key) => {
    const index = roving.keys.indexOf(key);
    return index < 0 ? null : index;
  };
  const requestOwner = useRef(null);
  const [dismissed, setDismissed] = useState(false);
  const activeLegend = indexOf(hoveredLegend) ?? indexOf(focusedLegend);
  const active = activeLegend ?? indexOf(hoveredSlice);
  const center = RING.size / 2;
  const inner = pie ? 0 : center - RING.thickness;
  const sum = pie ? '' : answerChartValue(total, spec.unit, spec.locale);
  // Vurgulanan dilim de içeri doğru genişler. Uzun sayıyı küçültmeden açıklamanın altına al.
  const inside = sum.length * 12 <= 2 * (inner - DONUT_EMPHASIS);
  const tip = (index) => ({
    title: spec.items[index].label,
    accent: toneColor(tones[index]),
    icon: <Swatch tone={tones[index]} />,
    content: <ValueTip spec={spec} item={spec.items[index]} ratio={total > 0 ? spec.items[index].value / total : 0} copy={copy} />
  });
  return (
    <div className="assistant-chart-donut" onKeyDown={event => {
      if (event.key !== 'Escape' || event.isComposing || !requestOwner.current) return;
      event.preventDefault();
      setDismissed(true);
    }}>
      <svg className="assistant-chart-ring" viewBox={`0 0 ${RING.size} ${RING.size}`} aria-hidden="true" focusable="false">
        <path className="assistant-chart-ring-track" d={donutSlicePath(center, center, center, inner, -90, 270)} fillRule="evenodd" />
        <g className="assistant-chart-slices">
          {segments.map((segment) => (
            <Tooltip key={roving.keys[segment.index]} asChild requestOwner={requestOwner} tipClass="answer-tip" disabled={dismissed || activeLegend !== null} {...tip(segment.index)}>
              <path
                className={`assistant-chart-slice ${toneClass(tones[segment.index])}${active === segment.index ? ' is-active' : ''}`}
                d={donutSlicePath(center, center, center, !pie && active === segment.index ? inner - DONUT_EMPHASIS : inner, segment.startAngle, segment.endAngle)}
                onMouseEnter={() => { setDismissed(false); setHoveredSlice(roving.keys[segment.index]); }}
                onMouseLeave={() => setHoveredSlice(null)}
                // Dokunmatik ekranda dilime dokunmak açıklamadaki karşılığını odaklar: aynı ipucu klavye ve dokunuşla da açılır.
                onClick={(event) => { if (event?.nativeEvent?.pointerType !== 'mouse') roving.refs.current[segment.index]?.focus(); }}
              />
            </Tooltip>
          ))}
        </g>
        {!pie && inside && <><text className="assistant-chart-ring-total" x={center} y={center - 2} textAnchor="middle">{sum}</text>
        <text className="assistant-chart-ring-caption" x={center} y={center + 15} textAnchor="middle">{copy.total}</text></>}
      </svg>
      {!pie && inside && <span className="sr-only">{copy.total} {sum}</span>}
      <ul className="assistant-chart-legend">
        {spec.items.map((item, index) => {
          const value = answerChartValue(item.value, spec.unit, spec.locale);
          const share = total > 0 ? answerChartShare(item.value / total, spec.locale) : '—';
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild requestOwner={requestOwner} tipClass="answer-tip" disabled={dismissed || activeLegend !== index} {...tip(index)}
                onFocusOwnershipChange={(owned) => {
                  if (owned) { setHoveredLegend(null); setDismissed(false); }
                  const key = roving.keys[index];
                  setFocusedLegend((current) => {
                    if (owned) return key;
                    return current === key ? null : current;
                  });
                }}>
                <div
                  ref={(node) => { roving.refs.current[index] = node; }}
                  className={`assistant-chart-legend-item${active === index ? ' is-active' : ''}`}
                  {...rovingRow(roving, index)}
                  aria-label={`${item.label}: ${value}, ${copy.share} ${share}`}
                  onMouseEnter={() => { setDismissed(false); setHoveredLegend(roving.keys[index]); }}
                  onMouseLeave={() => setHoveredLegend(null)}
                >
                  <Swatch tone={tones[index]} />
                  <ChartLabel label={item.label} people={people} />
                  <span className="assistant-chart-value" aria-hidden="true">{value}</span>
                  <span className="assistant-chart-share" aria-hidden="true">{share}</span>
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
