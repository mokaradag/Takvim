'use client';
import { PERCENT_STACK_TYPES } from '../../../domain/ai/answerChart.js';
import { BarChart, KpiRow, StackedChart } from './grafik/Cubuk.jsx';
import { DonutChart } from './grafik/Halka.jsx';
import { CHART_COPY, sourceNumbers } from './grafik/ortak.jsx';
import { HeatMap, SeriesPlot } from './grafik/Seri.jsx';
import { DateChart } from './grafik/Takvim.jsx';

/**
 * Kanıta dayalı yanıttaki grafik — sunucunun doğruladığı kapalı tanımdan uygulamanın kendi bileşeniyle
 * çizilir. Adlar ve değerler çizimin üzerindedir; kılavuz çizgisi azdır ve ölçek sıfırdan başlar. Etiketler
 * yalnızca metin düğümüdür; renkler tema belirteçlerinden sınıfla gelir (tanım renk taşımaz) ve metin
 * dizi rengini almaz. İpuçları uygulamanın ortak zengin ipucudur; satırlar tek sekme durağıdır ve ok tuşlarıyla
 * gezilir. SVG yalnız görseldir: halkanın karşılığı açıklama listesi, çizgi ve noktaların karşılığı değer tablosudur.
 */
const BODIES = Object.freeze({
  bar: BarChart,
  column: BarChart,
  pie: DonutChart,
  donut: DonutChart,
  line: SeriesPlot,
  multiLine: SeriesPlot,
  area: SeriesPlot,
  burndown: SeriesPlot,
  burnup: SeriesPlot,
  scatter: SeriesPlot,
  bubble: SeriesPlot,
  heatmap: HeatMap,
  stacked: StackedChart,
  stackedColumn: StackedChart,
  percentStacked: StackedChart,
  percentColumn: StackedChart,
  kpi: KpiRow,
  timeline: DateChart,
  milestone: DateChart,
  gantt: DateChart
});

export const chartCopy = (locale) => CHART_COPY[locale] || CHART_COPY.tr;

/** Türün gövdesi: başlıksız ve kaynaksız; doğrulanmış tablonun görünümü olarak da kullanılır. */
export function chartBody(spec, extra = {}) {
  const Body = BODIES[spec.type];
  return <Body spec={spec} copy={chartCopy(spec.locale)} {...extra} />;
}

/** `spec` önceden `normalizeAnswerChart` ile doğrulanmış ve yanıtın kanıtlarına bağlanmış olmalıdır. */
export function AnswerChart({ spec }) {
  const copy = chartCopy(spec.locale);
  return (
    <figure className={`assistant-chart is-${spec.type}`} role="group" aria-label={spec.title}>
      <figcaption className="assistant-chart-head">
        <span className="assistant-chart-title">{spec.title}</span>
        <span className="assistant-chart-meta">{`${spec.items.length} ${spec.items.length === 1 ? copy.value : copy.values} · ${copy.source} ${sourceNumbers(spec.evidence)}`}</span>
      </figcaption>
      {chartBody(spec)}
      {PERCENT_STACK_TYPES.includes(spec.type) && <small className="assistant-chart-note">{spec.locale === 'en'
        ? 'Labels show totals. Each nonempty group represents 100%. A dash indicates an undefined share.'
        : 'Etiketler toplamı gösterir. Boş olmayan her grup %100’dür. Çizgi, payın hesaplanamadığını gösterir.'}</small>}
    </figure>
  );
}
