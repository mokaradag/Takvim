'use client';
import { useRef, useState } from 'react';
import { Tooltip } from '../../../../components/ui-extras';
import { answerChartSeriesRow, answerChartShare, answerChartValue, PERCENT_STACK_TYPES } from '../../../../domain/ai/answerChart.js';
import { ChartLabel } from '../yanitKisileri.jsx';
import { isDelay, rovingRow, SeriesLegend, SeriesTip, seriesTones, Swatch, textWidth, toneClass, toneColor, useRovingFocus, useWidth, ValueTip } from './ortak.jsx';

/** Çubuğun ucundaki en uzun değerin yeri: en uzun çubuk değeriyle birlikte satıra sığar. */
const valueWidth = (values) => ({ '--value-width': `${Math.max(...values.map((value) => value.length)) + 1}ch` });

/** Gecikme süresi de gecikme rengindedir. */
const barTone = ({ title, unit }) => (unit === 'days' && isDelay(title) ? 'late' : seriesTones([title])[0]);

function useRowTip(keys) {
  const requestOwner = useRef(null);
  const [hover, setHover] = useState(null);
  return (index) => ({
    requestOwner,
    onFocusOwnershipChange: owned => { if (owned) setHover(null); },
    disabled: hover === false || (keys.includes(hover) && hover !== keys[index]),
    onKeyDown: event => {
      if (event.key !== 'Escape' || event.isComposing || !requestOwner.current || !keys.includes(hover)) return;
      event.preventDefault();
      setHover(false);
    },
    onMouseEnter: () => setHover(keys[index]),
    onMouseLeave: () => setHover(null)
  });
}

export function BarChart({ spec, copy, people = null }) {
  const max = Math.max(...spec.items.map((item) => item.value));
  const roving = useRovingFocus(spec.items);
  const rowTip = useRowTip(roving.keys);
  const tone = barTone(spec);
  return (
    <ol onKeyDown={rowTip(0).onKeyDown} className={`assistant-chart-bars ${toneClass(tone)}`} style={valueWidth(spec.items.map((item) => answerChartValue(item.value, spec.unit, spec.locale)))}>
      {spec.items.map((item, index) => {
        const value = answerChartValue(item.value, spec.unit, spec.locale);
        const ratio = max > 0 ? item.value / max : 0;
        return (
          <li key={roving.keys[index]}>
            <Tooltip asChild requestOwner={rowTip(index).requestOwner} tipClass="answer-tip" disabled={rowTip(index).disabled} onFocusOwnershipChange={rowTip(index).onFocusOwnershipChange} title={item.label} accent={toneColor(tone)} icon={<Swatch tone={tone} />} content={<ValueTip spec={spec} item={item} ratio={ratio} copy={copy} />}>
              <div
                ref={(node) => { roving.refs.current[index] = node; }}
                className="assistant-chart-row"
                {...rovingRow(roving, index)} onMouseEnter={rowTip(index).onMouseEnter} onMouseLeave={rowTip(index).onMouseLeave}
                aria-label={`${item.label}: ${value}`}
              >
                <ChartLabel label={item.label} people={people} />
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

/** Bölümün değeri yalnız kendi üzerine sığıyorsa yazılır; sığmayan değer ipucunda ve satırın adında durur. */
function partLabel({ value, total, max, room, percent, upright, spec }) {
  const text = percent ? answerChartShare(value / total, spec.locale) : answerChartValue(value, spec.unit, spec.locale);
  const length = percent ? value / total : value / max;
  const fits = upright ? length * 140 >= 18 && room >= textWidth(text) + 4 : length * room >= textWidth(text) + 12;
  return fits ? text : null;
}

/** Sütunda bölümün genişliği, satırda ad ve toplamdan kalan yer. */
const partRoom = (upright, width, count, totals) => (upright ? Math.min(56, width / count * .62)
  : Math.max(0, width * .55 - Math.max(...totals.map((total) => textWidth(total))) - 32));

/**
 * Kategori × bölüm: her satır birbirini dışlayan bölümlerin yığılmış çubuğudur; açıklama dizileri adlandırır,
 * bölümün değeri sığdığı yerde kendi üzerinde, toplam çubuğun ucundadır.
 */
export function StackedChart({ spec, copy, people = null }) {
  const percent = PERCENT_STACK_TYPES.includes(spec.type);
  const upright = spec.type === 'stackedColumn' || spec.type === 'percentColumn';
  const totals = spec.items.map((item) => item.values.reduce((sum, value) => sum + value, 0));
  const totalText = totals.map((total) => `${answerChartValue(total, spec.unit, spec.locale)}${percent && !total ? ' (—)' : ''}`);
  const max = Math.max(...totals, 0);
  const tones = seriesTones(spec.series);
  const roving = useRovingFocus(spec.items);
  const rowTip = useRowTip(roving.keys);
  const [ref, width] = useWidth(480);
  const room = partRoom(upright, width, spec.items.length, totalText);
  return (
    <div className="assistant-chart-stacked" ref={ref}>
      <SeriesLegend names={spec.series} tones={tones} />
      <ol onKeyDown={rowTip(0).onKeyDown} className="assistant-chart-bars" style={valueWidth(totalText)}>
        {spec.items.map((item, index) => {
          const { values } = answerChartSeriesRow(spec, item);
          const summary = (spec.locale === 'en' ? 'Total ' : 'Toplam ') + totalText[index];
          const total = totals[index];
          return (
            <li key={roving.keys[index]}>
              <Tooltip asChild requestOwner={rowTip(index).requestOwner} tipClass="answer-tip" disabled={rowTip(index).disabled} onFocusOwnershipChange={rowTip(index).onFocusOwnershipChange} title={item.label} content={<SeriesTip spec={spec} tones={tones} values={values} total={totalText[index]} copy={copy} />}>
                <div ref={(node) => { roving.refs.current[index] = node; }} className="assistant-chart-row"
                  {...rovingRow(roving, index)} onMouseEnter={rowTip(index).onMouseEnter} onMouseLeave={rowTip(index).onMouseLeave} aria-label={`${item.label}: ${values.map((value, position) => `${spec.series[position]} ${value}`).join(', ')}, ${summary}`}>
                  <ChartLabel label={item.label} people={people} />
                  <span className="assistant-chart-bar" aria-hidden="true">
                    {total > 0 && <span className="assistant-chart-stack" style={{ '--chart-ratio': percent ? 1 : total / max }}>
                      {item.values.map((value, position) => value > 0 && (
                        <span key={spec.series[position]} className={`assistant-chart-stack-part ${toneClass(tones[position])}`} style={{ flexGrow: value / total }}>
                          {partLabel({ value, total, max, room, percent, upright, spec })}
                        </span>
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

/** Başlık ölçüleri: her öğe doğrulanmış tek bir sayıdır (birimi kendisindedir). Yüzde, %100 üzerindeki yeriyle birlikte okunur. */
export function KpiRow({ spec }) {
  return (
    <ul className="assistant-chart-kpis">
      {spec.items.map((item, index) => {
        const value = answerChartValue(item.value, item.unit, spec.locale);
        const late = item.value > 0 && (isDelay(item.label) || seriesTones([item.label])[0] === 'late');
        return (
          <li key={`${index}-${item.label}`} className="assistant-chart-kpi" aria-label={`${item.label}: ${value}`}>
            <span className="assistant-chart-kpi-label" aria-hidden="true">{item.label}</span>
            <span className={`assistant-chart-kpi-value${late ? ' is-late' : ''}`} aria-hidden="true">{value}</span>
            {item.unit === 'percent' && item.value <= 100 && <span className="assistant-chart-meter" aria-hidden="true"><i style={{ width: `${item.value}%` }} /></span>}
          </li>
        );
      })}
    </ul>
  );
}
