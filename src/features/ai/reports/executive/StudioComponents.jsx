'use client';
import React from 'react';
import { Icons } from '../../../../components/icons';
import {
  formatReportMeasure,
  REPORT_CARD_VARIANT_LABELS,
  REPORT_CHART_KIND_LABELS,
  REPORT_CHART_SHAPES,
  REPORT_COMPONENT_TYPE_LABELS,
  REPORT_DATA_COMPONENTS,
  REPORT_HIGHLIGHT_LABELS,
  reportCardVariant,
  reportCategoryAxisLabel,
  reportChartDescription,
  reportChartPresentation, reportChartLayout, reportComponentRows,
  reportChartPartTones,
  formatReportShare, reportChartShares,
  formatShortReportDay, reportLinePointLabelled, reportTimeAxisLabels, reportTimelineAxis, reportValueAxis, reserveLineLabel,
  reportMeasureChange,
  reportMeasureChangeText,
  reportShareParts,
  REPORT_SHARE_SCALE_NOTE,
  reportSourceLabel,
  reportComponentHasMeasures,
  reportComponentSourceNote,
  reportMeasureNote,
  reportPartialMeasureRefs
} from '../../../../domain/ai/report/reportComponentComposition.js';

/**
 * Bilgin 4I-E3B/C — Stüdyoda rapor bileşenlerinin salt okunur görünümü. Girdi, sunucunun doğruladığı `4i-kompozisyon-3`
 * bölümüdür; Stüdyo değer hesaplamaz, yalnızca çözülmüş ölçüleri ortak biçimlendiriciyle yazar. Tablo ve şekil numaraları
 * `reportCompositionCaptions` ile Word belgesiyle aynı kaynaktan gelir. Stüdyo bir Word yerleşim motoru değildir:
 * eşlik içerik, sıra, numara ve not düzeyindedir, sayfa düzeni düzeyinde değil.
 */

const SERIES_COLOURS = Object.freeze(['var(--ers-heading)', 'var(--ers-teal-ink)', 'var(--ers-orange-ink)', 'var(--ers-warning)']);
// Son kabul kapısı: dilim sırası ve parça–bütün tonları (Word ile aynı anlamsal kural; renkler tema belirteçlerinden).
const SLICE_COLOURS = Object.freeze(['var(--ers-heading)', 'var(--ers-chart-2)', 'var(--ers-chart-3)', 'var(--ers-chart-4)', 'var(--ers-chart-5)', 'var(--ers-chart-6)']);
const TONE_COLOURS = Object.freeze({ dikkat: 'var(--ers-attention)', yaklasan: 'var(--ers-teal-ink)', diger: 'var(--ers-heading)' });
const NO_LOOKUP = Object.freeze({ nameOf: () => null, valueOf: () => null, grafikOlcusu: null });
export const MeasureLookup = React.createContext(NO_LOOKUP);

/** Kanıt görünümünden ölçü adı ve değeri (yalnızca tipli alanlar): parça tonu ve kart görünümü bunlardan seçilir. */
export function studioMeasureLookup(evidence) {
  const items = new Map((evidence ?? []).filter((item) => item?.tur === 'olcu').map((item) => [item.kimlik, item]));
  return Object.freeze({
    nameOf: (ref) => items.get(ref)?.olcu ?? null,
    valueOf: (ref) => (Number.isSafeInteger(items.get(ref)?.deger) ? items.get(ref).deger : null)
  });
}

/** Stüdyo görünümlerinin ortak ölçü bağlamı: kanıt aramaları ve belgenin grafik ölçüsü (portallar React bağlamını korur). */
export function StudioMeasureProvider({ evidence, grafikOlcusu = null, children }) {
  const value = React.useMemo(() => ({ ...studioMeasureLookup(evidence), grafikOlcusu }), [evidence, grafikOlcusu]);
  return <MeasureLookup.Provider value={value}>{children}</MeasureLookup.Provider>;
}

/** Bölümün serbest bileşenleri (anlatıdan sonra, sabit sunucu bloklarından önce). */
export function sectionFreeComponents(composition, sectionId) {
  const section = composition?.bolumler?.find((entry) => entry.kimlik === sectionId);
  return (section?.bloklar ?? []).filter((block) => block.icerik === 'bilesen');
}

/** Sabit içerik bloğunun (ör. `sekil_1`, `tablo_1`) kompozisyondaki numarası; yoksa `fallback`. */
export function captionNumberFor(composition, captions, content, fallback) {
  for (const section of composition?.bolumler ?? []) {
    const block = section.bloklar.find((entry) => entry.icerik === content);
    if (block) return captions.get(block.kimlik)?.numara ?? fallback;
  }
  return fallback;
}

function Measure({ cell }) {
  const { valueOf } = React.useContext(MeasureLookup);
  const missing = cell?.tur !== 'deger';
  return <span className={missing ? 'ers-measure is-missing' : 'ers-measure'}>{formatReportMeasure(cell, reportShareParts(cell, valueOf))}</span>;
}

function ComponentFrame({ component, label, data = false, children }) {
  const refs = component.kaynaklar;
  const description = (data ? 'Tipli ölçüleri sunucu yetkili Rota kayıtlarından çözdü.' : 'Metni Bilgin kanıtlara dayanarak önerdi.') + ' Bu bileşen salt okunurdur.';
  return <figure className={`ers-rc is-${component.tur}${data ? ' is-data' : ''}`} data-ers-bilesen={component.kimlik}>
    <figcaption className="ers-rc-head">
      <span className="ers-rc-type">{data ? <Icons.Database size={12} aria-hidden="true" /> : <Icons.Sparkles size={12} aria-hidden="true" />}{label}</span>
      <span className="ers-rc-origin" title={description}>
        {data ? 'Tipli ölçüler Rota kayıtlarından' : 'Model önerisi · kanıta bağlı'}
      </span>
      {refs.length > 0 && <span className="ers-rc-refs" title={reportSourceLabel(refs)}>{refs.length} kanıt</span>}
    </figcaption>
    <div className="ers-rc-body">{children}</div>
    <p className="ers-visually-hidden">{description}</p>
  </figure>;
}

/** Bileşenin okuma notu; söylenecek bir şey yoksa boş satır bırakılmaz. */
function ComponentNote({ text }) {
  return text ? <p className="ers-caption ers-rc-note">{text}</p> : null;
}

function ComponentTable({ component, number, note }) {
  const data = component.veri;
  const caption = `Tablo ${number}: ${data.baslik}`;
  return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS.tablo} data={reportComponentHasMeasures(component)}>
    <p className="ers-caption ers-rc-caption">{caption}</p>
    <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="ers-table ers-rc-table" aria-label={caption}>
        <thead><tr>{data.sutunlar.map((column) => <th key={column.kimlik} scope="col" className={column.tur === 'olcu' ? 'is-measure' : undefined}>{column.baslik}</th>)}</tr></thead>
        <tbody>{data.satirlar.map((row, rowIndex) => <tr key={rowIndex}>{row.hucreler.map((cell, cellIndex) => {
          const column = data.sutunlar[cellIndex];
          const content = column.tur === 'olcu' ? <Measure cell={cell} /> : (cell.tur === 'metin' ? cell.metin : <Measure cell={cell} />);
          return cellIndex === 0 && column.tur !== 'olcu'
            ? <th key={column.kimlik} scope="row">{content}</th>
            : <td key={column.kimlik} className={column.tur === 'olcu' ? 'is-measure' : undefined}>{content}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    <ComponentNote text={note} />
  </ComponentFrame>;
}

function CardChange({ card, partialRefs }) {
  const change = reportMeasureChange(card.olcu, card.onceki, partialRefs);
  const glyph = change?.yon === 'artis' ? '▲' : change?.yon === 'azalis' ? '▼' : null;
  return <span className="ers-kpi-change">{glyph && <span aria-hidden="true" className="ers-kpi-glyph">{glyph}</span>}{reportMeasureChangeText(card.olcu, card.onceki, partialRefs)}</span>;
}

function CardShare({ card, valueOf }) {
  const parts = reportShareParts(card.olcu, valueOf);
  const share = parts ? 100 * parts.pay / parts.payda : null;
  return <span className="ers-kpi-share">
    {share != null && <span className="ers-kpi-track" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>}
    {parts && <span className="ers-kpi-ratio">{formatReportMeasure({ tur: 'deger', deger: parts.pay, birim: 'adet' })} / {formatReportMeasure({ tur: 'deger', deger: parts.payda, birim: 'adet' })} görev</span>}
  </span>;
}

function ComponentCards({ component, note, partialRefs, report }) {
  const { nameOf, valueOf } = React.useContext(MeasureLookup);
  const cards = component.veri.kartlar;
  return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS.gosterge_karti} data>
    <div className={`ers-kpis${cards.length <= 2 ? ' is-sparse' : ''}`} data-ers-kart-sayisi={cards.length}>
      {cards.map((card, index) => {
        const variant = reportCardVariant(card, nameOf);
        const description = reportMeasureNote(card.olcu, report);
        return <div key={index} className={`ers-kpi is-${variant}${variant === 'risk' && card.olcu.deger > 0 ? ' is-attention' : ''}${card.olcu.tur === 'deger' ? '' : ' is-missing'}`}>
          {REPORT_CARD_VARIANT_LABELS[variant] && <span className="ers-kpi-tag">{REPORT_CARD_VARIANT_LABELS[variant]}</span>}
          <span className="ers-kpi-value"><Measure cell={card.olcu} /></span>
          <span className="ers-kpi-label">{card.etiket}</span>
          {variant === 'dagilim' && <CardShare card={card} valueOf={valueOf} />}
          {variant === 'karsilastirma' && <CardChange card={card} partialRefs={partialRefs} />}
          {description && <span className="ers-kpi-desc">{description}</span>}
        </div>;
      })}
    </div>
    <ComponentNote text={note} />
  </ComponentFrame>;
}

function chartMaximum(chart) {
  const values = chart.seriler.flatMap((series) => series.noktalar.map((point) => (point.olcu.tur === 'deger' ? point.olcu.deger : 0)));
  return Math.max(1, ...values);
}

/** Serinin rengi: yığında ve çok serili çizgide parça tonu (geciken dikkat, yaklaşan camgöbeği, diğer lacivert), yoksa sıradaki seri rengi. */
function seriesColour(chart, index, nameOf) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const tone = reportChartPartTones(chart, nameOf)?.[index];
  // Alanın geniş nötr katmanı aynı tonun açığıdır (Word ile aynı).
  if (tone === 'diger' && shape.zaman && shape.yigin) return 'color-mix(in oklab, var(--ers-heading) 45%, var(--ers-paper))';
  return TONE_COLOURS[tone] ?? SERIES_COLOURS[index];
}

/** Dilim rengi: dilimler farklı anlamsal parçalarsa tonu, proje kırılımı gibi aynı ölçünün parçalarıysa palet sırası. */
function sliceColour(chart, index, nameOf) {
  return TONE_COLOURS[reportChartPartTones(chart, nameOf)?.[index]] ?? SLICE_COLOURS[index];
}

function ChartLegend({ chart }) {
  const { nameOf } = React.useContext(MeasureLookup);
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const entries = shape?.dilim
    ? chart.seriler[0].noktalar.map((point, index) => [point.etiket, sliceColour(chart, index, nameOf)])
    : chart.seriler.map((series, index) => [series.ad, seriesColour(chart, index, nameOf)]);
  return <ul className="ers-chart-legend" aria-hidden="true">
    {entries.map(([name, colour]) => <li key={name}><span style={{ background: colour }} />{name}</li>)}
  </ul>;
}

/** Pasta ve halka: SVG yayları; dilim ölçüsü sunucu değeridir, pay ortak yardımcıdan gelir. Halkanın ortasında toplam. */
function SliceChart({ chart, partialRefs }) {
  const { nameOf } = React.useContext(MeasureLookup);
  const [category] = reportChartShares(chart, partialRefs);
  const points = chart.seriler[0].noktalar;
  const total = category.toplam ?? 0;
  const ring = chart.cizim === 'halka';
  const separator = category.parcalar.some(({ deger }) => deger > 0 && deger / total < 0.01) ? 0 : 1;
  let angle = -Math.PI / 2;
  const arcs = points.map((point, index) => {
    const value = point.olcu.tur === 'deger' ? point.olcu.deger : 0;
    const sweep = total ? (value / total) * Math.PI * 2 : 0;
    const start = angle;
    angle += sweep;
    if (!sweep) return null;
    const colour = sliceColour(chart, index, nameOf);
    if (sweep >= Math.PI * 2 - 1e-9) return <circle key={point.etiket} cx="50" cy="50" r="46" fill={colour} stroke="var(--ers-paper)" strokeWidth={separator} />;
    const [x1, y1, x2, y2] = [50 + 46 * Math.cos(start), 50 + 46 * Math.sin(start), 50 + 46 * Math.cos(angle), 50 + 46 * Math.sin(angle)];
    return <path key={point.etiket} d={`M50 50 L${x1.toFixed(3)} ${y1.toFixed(3)} A46 46 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2.toFixed(3)} ${y2.toFixed(3)} Z`}
      fill={colour} stroke="var(--ers-paper)" strokeWidth={separator} />;
  });
  return <div className={`ers-slices${ring ? ' is-ring' : ''}`}>
    <div className="ers-slices-figure">
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        {arcs}
        {ring && <circle className="ers-slices-hole" cx="50" cy="50" r="26" fill="var(--ers-paper)" />}
      </svg>
      {ring && total < 10000000 && <span className={total >= 100000 ? 'ers-slices-total is-long' : 'ers-slices-total'} aria-hidden="true"><strong>{formatReportMeasure({ tur: 'deger', deger: total, birim: 'adet' })}</strong><small>toplam</small></span>}
    </div>
    <ul className="ers-slices-values" aria-hidden="true">
      {category.parcalar.map((part, index) => <li key={part.ad}>
        <span className="ers-slices-key" style={{ background: sliceColour(chart, index, nameOf) }} />
        <span className="ers-slices-name">{part.ad}</span>
        <span className="ers-slices-number">{formatReportMeasure(points[index].olcu)}</span>
        <span className="ers-slices-share">{formatReportShare(part)}</span>
      </li>)}
    </ul>
  </div>;
}

const PERCENT_TICKS = [0, 25, 50, 75, 100];

/** Yığılmış ve %100 yığılmış çubuklar: her kategori bir çubuk, her seri bir parça; etiket görev sayısıdır. */
function StackedBars({ chart, partialRefs }) {
  const { nameOf } = React.useContext(MeasureLookup);
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  const shares = reportChartShares(chart, partialRefs);
  const percent = shape.yigin === 'yuzde';
  const max = Math.max(1, ...shares.map((category) => category.toplam ?? 0));
  const colours = chart.seriler.map((_, index) => seriesColour(chart, index, nameOf));
  const tones = reportChartPartTones(chart, nameOf) ?? [];
  const vertical = shape.yon !== 'yatay';
  // Çubuğun içine sayısı sığmayacak kadar dar parça, kategori adının yanında yazılır.
  const narrow = percent && chart.yerlesim ? (chart.yerlesim.yarim ? 0.14 : 0.08) : 0.01;
  return <div className={`ers-stack is-${vertical ? 'vertical' : 'horizontal'}${percent ? ' is-percent' : ''}${shares.length >= 11 ? ' is-dense' : ''}`}
    style={{ '--ers-stack-cols': shares.length }}>
    {percent && <span className="ers-stack-scale">{PERCENT_TICKS.map((tick) => <span key={tick} style={{ [vertical ? 'bottom' : 'left']: `${tick}%` }}>%{tick}</span>)}</span>}
    {shares.map((category, j) => {
      const extent = percent ? 100 : ((category.toplam ?? 0) / max) * 100;
      return <div key={category.etiket} className="ers-stack-group" style={percent && vertical ? { gridColumn: j + 1 } : undefined}>
        <span className="ers-stack-label">{percent ? reportCategoryAxisLabel(category.etiket, category) : category.etiket}
          {category.parcalar.map((part, i) => part.deger > 0 && part.deger < (percent ? category.toplam : max) * narrow
            ? <span key={part.ad} className="ers-stack-small" title={`${part.ad}: ${part.deger}`}>
              <span style={{ background: colours[i] }} />{formatReportMeasure(chart.seriler[i].noktalar[j].olcu)}
            </span> : null)}
        </span>
        <span className="ers-stack-track">
          <span className="ers-stack-bar" style={{ [shape.yon === 'yatay' ? 'width' : 'height']: `${extent}%` }}>
            {category.parcalar.map((part, i) => part.deger > 0 && <span key={part.ad} className={`ers-stack-part${tones[i] ? ` is-tone-${tones[i]}` : ''}`}
              style={{ flex: `${part.deger} 1 0px`, background: colours[i] }}>
              {/* Parçaya sığmayan etiket kesik gösterilmez; tüm değerler grafiğin altındaki listede yazılıdır. */}
              {part.deger < 10000 && <span className="ers-stack-value">{formatReportMeasure(chart.seriler[i].noktalar[j].olcu)}</span>}
            </span>)}
          </span>
        </span>
        {!percent && <span className="ers-stack-total">{category.toplam === null ? 'Veri yok' : `${formatReportMeasure({ tur: 'deger', deger: category.toplam, birim: 'adet' })} ara toplam`}</span>}
      </div>;
    })}
  </div>;
}

function HorizontalBars({ chart, max }) {
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  return <div className="ers-chart ers-rc-hbars">
    {labels.map((label, pointIndex) => <div key={label} className="ers-chart-group">
      <span className="ers-chart-label">{label}</span>
      {chart.seriler.map((series, seriesIndex) => {
        const cell = series.noktalar[pointIndex].olcu;
        return <div key={series.ad} className="ers-chart-row">
          <span className="ers-chart-track">{cell.tur === 'deger'
            ? <span className={`ers-chart-bar${cell.deger > 0 ? ' is-positive' : ''}`} style={{ width: `${(cell.deger / max) * 100}%`, background: SERIES_COLOURS[seriesIndex] }} />
            : <span className="ers-chart-gap" />}</span>
          <span className="ers-chart-value"><Measure cell={cell} /></span>
        </div>;
      })}
    </div>)}
  </div>;
}

/** Zaman çizelgesi: her satır bir görevdir; ince çubuk veri anından hedef tarihe uzanır, kilometre taşı ◆ ile ayrılır (Word ile aynı eksen). */
function Timeline({ chart }) {
  const { en_fazla: end, gunler: days } = reportTimelineAxis(chart);
  return <div className="ers-timeline" style={{ '--ers-timeline-steps': days.length - 1 }}>
    {chart.seriler[0].noktalar.map(({ etiket, olcu, kilometreTasi }, index) => <div key={index} className={kilometreTasi ? 'ers-timeline-row is-milestone' : 'ers-timeline-row'}>
      <span className="ers-timeline-name">{kilometreTasi && <span aria-hidden="true">◆ </span>}{etiket}</span>
      <span className="ers-timeline-track">{olcu.tur === 'deger'
        ? <><span className="ers-timeline-bar" style={{ width: `${(olcu.deger / end) * 100}%` }} />
          <span className="ers-timeline-date" style={{ left: `${(olcu.deger / end) * 100}%` }}>{formatShortReportDay(olcu.donem.bitis)}</span></>
        : <span className="ers-timeline-date"><Measure cell={olcu} /></span>}</span>
    </div>)}
    <div className="ers-timeline-row is-axis"><span /><span className="ers-timeline-track">
      {days.map(({ konum, etiket }) => <span key={konum} className="ers-timeline-tick" style={{ left: `${(konum / end) * 100}%` }}>{etiket}</span>)}
    </span></div>
  </div>;
}

function VerticalBars({ chart, max }) {
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  return <div className="ers-vchart" style={{ '--ers-vchart-cols': labels.length, '--ers-vchart-series': chart.seriler.length }}>
    <div className="ers-vchart-plot">
      {labels.map((label, pointIndex) => <div key={label} className="ers-vchart-col">
        {chart.seriler.map((series, seriesIndex) => {
          const cell = series.noktalar[pointIndex].olcu;
          return <div key={series.ad} className="ers-vchart-slot">
            <span className="ers-vchart-value"><Measure cell={cell} /></span>
            {cell.tur === 'deger'
              ? <span className={cell.deger > 0 ? 'ers-vchart-bar is-positive' : 'ers-vchart-bar'} style={{ height: `${cell.deger === 0 ? 0 : (cell.deger / max) * 100}%`, background: SERIES_COLOURS[seriesIndex] }} />
              : <span className="ers-vchart-bar is-missing" />}
          </div>;
        })}
      </div>)}
    </div>
    <div className="ers-vchart-labels">{labels.map((label) => <span key={label}>{label}</span>)}</div>
  </div>;
}

function observeChartSize(node, measure, child = null) {
  measure();
  if (typeof ResizeObserver !== 'function') {
    // Eşik geçişinde yan panel ilk karede yer değiştirir. Son yerleşimi ölç.
    let frame;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => measure()); });
    };
    window.addEventListener('resize', resize);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  if (child) observer.observe(child);
  return () => observer.disconnect();
}

/** Zaman grafiğinin ortak alanı: sıfırdan başlayan değer ekseni, ince kılavuz çizgileri ve kısa tarih etiketleri (Word ile aynı ölçek). */
function TimePlot({ chart, area, children }) {
  const { valueOf } = React.useContext(MeasureLookup);
  const labels = reportTimeAxisLabels(chart);
  const { adim, en_fazla: top, baslik } = reportValueAxis(chart);
  const ticks = Array.from({ length: Math.floor(top / adim + 1e-9) + 1 }, (_, index) => index * adim);
  const tickLabel = (tick) => formatReportMeasure({ tur: 'deger', deger: tick, birim: chart.birim });
  return <div className="ers-vchart is-line" style={{ '--ers-vchart-cols': labels.length, '--ers-tick-length': tickLabel(top).length }}>
    {baslik && <span className="ers-line-title">{baslik}</span>}
    <div className="ers-vchart-plot">
      {ticks.map((tick) => <span key={tick} className="ers-line-tick" style={{ bottom: `${(tick / top) * 100}%` }}>
        <span>{tickLabel(tick)}</span></span>)}
      <div ref={area} className="ers-line-area">
        {children}
        {/* İmleçle gelinen günün bütün değerleri; ekran okuyucu aynı değerleri grafiğin adından okur. */}
        {chart.seriler[0].noktalar.map(({ etiket }, index) => <span key={index} className="ers-line-hit" style={{ left: `${(index / labels.length) * 100}%`, width: `${100 / labels.length}%` }}
          title={`${etiket}: ${chart.seriler.map(({ ad, noktalar }) => `${ad} ${formatReportMeasure(noktalar[index].olcu, reportShareParts(noktalar[index].olcu, valueOf))}`).join(' · ')}`} />)}
      </div>
    </div>
    <div className="ers-vchart-labels">{labels.map((label, index) => <span key={index}>{label}</span>)}</div>
  </div>;
}

/** Yığılmış alan: katmanlar gün gün üst üste biner; toplam yükseklik bütünün o günkü değeridir. */
function StackedArea({ chart }) {
  const { nameOf } = React.useContext(MeasureLookup);
  const count = chart.seriler[0].noktalar.length;
  const { en_fazla: top } = reportValueAxis(chart);
  const base = Array(count).fill(0);
  const layers = chart.seriler.map((series, seriesIndex) => {
    const lower = [...base];
    series.noktalar.forEach(({ olcu }, index) => { base[index] += olcu.deger ?? 0; });
    const edge = (values) => values.map((value, index) => `${((index + 0.5) / count) * 100},${100 - (value / top) * 100}`);
    return <polygon key={series.ad} points={[...edge(base), ...edge(lower).reverse()].join(' ')} fill={seriesColour(chart, seriesIndex, nameOf)}
      stroke="var(--ers-paper)" strokeWidth="1" vectorEffect="non-scaling-stroke" />;
  });
  return <TimePlot chart={chart}>
    <svg className="ers-line-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">{layers}</svg>
  </TimePlot>;
}

function LineChart({ chart }) {
  const { nameOf, valueOf } = React.useContext(MeasureLookup);
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  const x = (index) => ((index + 0.5) / labels.length) * 100;
  const { en_fazla: top } = reportValueAxis(chart);
  const y = (value) => 100 - (value / top) * 100;
  const area = React.useRef(null);
  React.useLayoutEffect(() => {
    const node = area.current;
    const measure = ([entry] = []) => {
      const height = entry?.contentRect.height || node.clientHeight || 127;
      const labels = [...node.querySelectorAll('.ers-line-label')];
      const points = new Map([...node.querySelectorAll('.ers-line-point')].map((point) => {
        const { left, top, width, height } = point.getBoundingClientRect();
        return [point.dataset.ersNokta, { x: left + width / 2, y: top + height / 2, width, height }];
      }));
      // Uzun çizgide yalnızca kimi noktalar etiketlidir; etiket kendi noktasıyla eşleşir.
      const pointOf = (label) => points.get(label.dataset.ersNokta);
      const bottom = node.getBoundingClientRect().bottom;
      // Her ölçümde üst konumu esas al. Önceki karede alta taşınan etiket de aynı sonucu vermeli.
      const boxes = labels.map((label) => {
        const rect = label.getBoundingClientRect();
        const point = pointOf(label);
        const center = rect.top + rect.height / 2;
        return rect.width ? { x: rect.left + rect.width / 2, y: point.width ? point.y - Math.abs(point.y - center) : center,
          width: rect.width, height: rect.height }
          : { x: parseFloat(label.style.left), y: parseFloat(label.style.top) * height / 100, width: 1, height: 13.2 };
      });
      // Etiketlerin kendi aralarındaki gizleme sırasını koru. Nokta işaretini örten değeri yer varsa alta taşı.
      const above = [];
      const occupied = [...points.values()].filter((point) => point.width);
      labels.forEach((label, index) => {
        const box = boxes[index];
        const eligible = reserveLineLabel(above, box);
        const top = eligible && reserveLineLabel(occupied, box);
        const below = { ...box, y: 2 * pointOf(label).y - box.y };
        const lower = eligible && !top && below.y + box.height / 2 <= bottom && reserveLineLabel(occupied, below);
        label.classList.toggle('is-below', lower);
        label.style.visibility = top || lower ? '' : 'hidden';
      });
    };
    return observeChartSize(node, measure);
  }, [chart, valueOf]);
  return <TimePlot chart={chart} area={area}>
      <svg className="ers-line-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {chart.seriler.map((series, seriesIndex) => {
          // Eksik nokta çizgiyi böler; sıfır olarak çizilmez.
          const runs = [];
          let run = [];
          series.noktalar.forEach((point, index) => {
            if (point.olcu.tur === 'deger') run.push(`${x(index)},${y(point.olcu.deger)}`);
            else if (run.length) { runs.push(run); run = []; }
          });
          if (run.length) runs.push(run);
          return runs.map((points, runIndex) => <polyline key={`${series.ad}-${runIndex}`} points={points.join(' ')} fill="none"
            stroke={seriesColour(chart, seriesIndex, nameOf)} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />);
        })}
      </svg>
      {chart.seriler.map((series, seriesIndex) => series.noktalar.map((point, index) => point.olcu.tur === 'deger' && (
        <span key={JSON.stringify([series.ad, index])} className="ers-line-point" data-ers-nokta={`${seriesIndex}:${index}`}
          style={{ left: `${x(index)}%`, top: `${y(point.olcu.deger)}%`, '--ers-series': seriesColour(chart, seriesIndex, nameOf) }} />
      )))}
      {/* Ara ve çakışan değerler eksenden, imleçle ve şekil açıklamasından okunur. */}
      {chart.seriler.map((series, seriesIndex) => series.noktalar.map((point, index) => point.olcu.tur === 'deger' && reportLinePointLabelled(chart, index) && (
        <span key={JSON.stringify(['d', series.ad, index])} className="ers-line-label" aria-hidden="true" data-ers-nokta={`${seriesIndex}:${index}`}
          style={{ left: `${x(index)}%`, top: `${y(point.olcu.deger)}%` }}>{formatReportMeasure(point.olcu, reportShareParts(point.olcu, valueOf))}</span>
      )))}
  </TimePlot>;
}

function ChartValues({ chart, partialRefs }) {
  const { nameOf, valueOf } = React.useContext(MeasureLookup);
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (shape?.dilim || shape?.cizelge) return null;
  const shares = shape?.yigin === 'yuzde' ? reportChartShares(chart, partialRefs) : null;
  // Ara değerleri etiketsiz kalan grafiğin sayıları klavye ve dokunmayla da açılır; kapalıyken grafiğin altını doldurmaz.
  if ((shape?.zaman && chart.seriler.every(({ noktalar }) => noktalar.every(({ olcu }) => olcu.tur === 'deger'))) || (shape?.yigin === 'yuzde' && chart.yerlesim)) {
    return <details className="ers-chart-values">
      <summary>Değerleri göster</summary>
      <div className="ers-table-scroll" tabIndex={0} role="region" aria-label={`${chart.baslik}: değerler`}>
        <table className="ers-table ers-table-dense">
          <thead><tr><th scope="col">{shape.zaman ? 'Tarih' : 'Kategori'}</th>{chart.seriler.map(({ ad }) => <th key={ad} scope="col" className="is-measure">{ad}</th>)}</tr></thead>
          <tbody>{chart.seriler[0].noktalar.map(({ etiket }, index) => <tr key={index}><th scope="row">{etiket}</th>
            {chart.seriler.map(({ ad, noktalar }, part) => <td key={ad} className="is-measure"><Measure cell={noktalar[index].olcu} />{shares && ` (${formatReportShare(shares[index].parcalar[part])})`}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>;
  }
  return <ul aria-hidden="true" className={chart.cizim === 'cizgi' || shape?.yigin ? 'ers-line-values' : 'ers-line-values ers-bar-values'}>
    {chart.seriler.map((series, index) => <li key={series.ad}>
      <strong style={{ '--ers-series': seriesColour(chart, index, nameOf) }}>{series.ad}</strong>
      <span>{series.noktalar.map((point, j) => `${point.etiket}: ${formatReportMeasure(point.olcu, reportShareParts(point.olcu, valueOf))}${shares ? ` (${formatReportShare(shares[j].parcalar[index])})` : ''}`).join(' · ')}</span>
    </li>)}
  </ul>;
}

/** Parça–bütün notu: toplam, ölçek ve yuvarlama sapması (Word notlarıyla aynı içerik). */
function ShareNote({ chart, partialRefs }) {
  const shares = reportChartShares(chart, partialRefs);
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (!shares || shape.zaman) return null;
  const notes = [];
  const count = (value) => value === null ? 'veri yok' : formatReportMeasure({ tur: 'deger', deger: value, birim: 'adet' });
  // Halkanın toplamı ortasında yazılıdır; başlık alt notta yinelenmez.
  if (shape.dilim && (chart.cizim === 'pasta' || shares[0].toplam >= 10000000)) notes.push(`Toplam ${count(shares[0].toplam)}.`);
  // %100 yığında paylar eksenden, toplamlar kategori adından okunur.
  if (shape.yigin === 'yuzde') notes.push(REPORT_SHARE_SCALE_NOTE);
  else if (shape.yigin) notes.push(`Gösterilen ara toplamlar: ${shares.map((category) => `${category.etiket} ${count(category.toplam)}`).join(' · ')}.`);
  if (shape.dilim && shares.some((category) => category.sapma)) notes.push('Yüzdeler bir ondalığa yuvarlanmıştır; toplamları %100\'den az farkla sapabilir.');
  return notes.length ? <p className="ers-caption ers-rc-note">{notes.join(' ')}</p> : null;
}

function ChartScroll({ chart, vertical, children }) {
  const region = React.useRef(null);
  const [overflow, setOverflow] = React.useState(false);
  React.useLayoutEffect(() => {
    const node = region.current;
    const measure = () => setOverflow(node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight);
    return observeChartSize(node, measure, node.firstElementChild);
  }, [chart]);
  return <div ref={region} className={vertical ? 'ers-column-scroll' : 'ers-chart-scroll'} role={overflow ? 'region' : undefined}
    tabIndex={overflow ? 0 : undefined} aria-label={overflow ? chart.baslik : undefined}>{children}</div>;
}

// Word yüksekliği (EMU) ekranda çizim alanına çevrilir; eksen etiketleri ve gösterge çizim alanının dışındadır.
const plotHeight = (emu) => Math.round(emu / 9525) - 50;

function ComponentChart({ component, number, note, partialRefs, yerlesim }) {
  const { nameOf, valueOf, grafikOlcusu } = React.useContext(MeasureLookup);
  const chart = reportChartPresentation(component.veri, nameOf, valueOf, yerlesim ?? { olcu: grafikOlcusu });
  const max = chartMaximum(chart);
  const shape = REPORT_CHART_SHAPES[chart.cizim] ?? REPORT_CHART_SHAPES.cubuk;
  // Word ile aynı yerleşim kararı: seyrek grafik kompakt ve ortalanmış, yoğun grafik tam genişlik.
  const layout = reportChartLayout(chart);
  // Yöneticinin bu grafik için seçtiği boyut belge ölçüsünden önce gelir.
  const scaled = Boolean(chart.yerlesim && !chart.boyut);
  const Body = shape.dilim ? SliceChart : shape.cizelge ? Timeline : chart.cizim === 'yigilmis_alan' ? StackedArea : shape.yigin ? StackedBars : chart.cizim === 'yatay_cubuk' ? HorizontalBars : chart.cizim === 'cizgi' ? LineChart : VerticalBars;
  const vertical = chart.cizim === 'cubuk' || (shape.yigin && shape.yon === 'dikey' && !shape.zaman);
  const image = <div className="ers-rc-chart" role="img" aria-label={`Şekil ${number}. ${REPORT_CHART_KIND_LABELS[chart.cizim] ?? ''}. ${reportChartDescription(chart, partialRefs, valueOf)}`}>
    <Body chart={chart} max={max} partialRefs={partialRefs} />
  </div>;
  // Dar grafiğin dış kutusu başlığı, değerleri ve notlarıyla birlikte ortalanır (Word'de aynı genişlikte girinti).
  return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS.grafik} data>
    <div className={`ers-rc-figure is-${layout.boyut}${scaled ? ' is-olculu' : ''}${chart.yerlesim?.yarim ? ' is-yarim' : ''}`} data-ers-boyut={layout.boyut} data-ers-cizim={chart.cizim}
      style={scaled ? { '--ers-plot-height': `${plotHeight(layout.yukseklik)}px` } : undefined}>
      {!shape.dilim && !shape.cizelge && <ChartLegend chart={chart} />}
      <ChartScroll chart={chart} vertical={vertical}>{image}</ChartScroll>
      <ChartValues chart={chart} partialRefs={partialRefs} />
      <p className="ers-caption ers-rc-caption">Şekil {number}: {chart.baslik}</p>
      <ShareNote chart={chart} partialRefs={partialRefs} />
      <ComponentNote text={note} />
    </div>
  </ComponentFrame>;
}

function SourceAttribution({ item }) {
  const label = item.kanitlar.length ? reportSourceLabel(item.kanitlar) : 'Yönetici notu';
  return label && label !== 'Rota kayıtları' ? <small> ({label})</small> : null;
}

/** Tek bileşen. Metin bileşenleri belge akışında, veri bileşenleri korumalı çerçevede görünür. */
export function ReportComponent({ component, entry, captions, partialRefs = new Set(), report = null, yerlesim = null }) {
  const data = component.veri;
  const number = captions.get(component.kimlik)?.numara ?? null;
  const note = REPORT_DATA_COMPONENTS.includes(component.tur) ? reportComponentSourceNote(component, partialRefs, report, entry) : null;
  switch (component.tur) {
    case 'alt_baslik':
      return <h5 className="ers-rc-subheading" data-ers-bilesen={component.kimlik}>
        <span className="ers-visually-hidden">Bileşen, alt başlık: </span>{data.metin}
      </h5>;
    case 'madde_listesi':
    case 'numarali_liste': {
      const List = component.tur === 'madde_listesi' ? 'ul' : 'ol';
      return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS[component.tur]}>
        <List className="ers-rc-list">{data.ogeler.map((item, index) => <li key={index}>{item.metin}<SourceAttribution item={item} /></li>)}</List>
      </ComponentFrame>;
    }
    case 'vurgu_kutusu':
      return <aside className={`ers-callout is-${data.nitelik}`} data-ers-bilesen={component.kimlik} aria-label={`${REPORT_HIGHLIGHT_LABELS[data.nitelik]} vurgusu`}>
        <span className="ers-callout-label">{REPORT_HIGHLIGHT_LABELS[data.nitelik]}</span>
        <p>{data.metin}<SourceAttribution item={data} /></p>
      </aside>;
    case 'tablo':
      return <ComponentTable component={component} number={number} note={note} />;
    case 'gosterge_karti':
      return <ComponentCards partialRefs={partialRefs} component={component} note={note} report={report} />;
    case 'grafik':
      return <ComponentChart partialRefs={partialRefs} component={component} number={number} note={note} yerlesim={yerlesim} />;
    default:
      return null;
  }
}

/** Kanıt görünümünden kısmi görünürlükteki ölçü kimlikleri (Word notuyla aynı küme). */
export function studioPartialRefs(evidence) {
  return reportPartialMeasureRefs(evidence);
}

/** Bölümün serbest bileşenleri; bileşen yoksa hiçbir şey çizilmez (v1/v2 görünümü değişmez). */
export function ReportComponents({ components, layout, captions, partialRefs, report, showCardPeriods = false }) {
  const { nameOf, valueOf, grafikOlcusu } = React.useContext(MeasureLookup);
  if (!components?.length) return null;
  const rows = reportComponentRows(components, grafikOlcusu, (component) => reportChartPresentation(component.veri, nameOf, valueOf));
  const item = ({ bilesen: component, yerlesim }) => <ReportComponent key={component.kimlik} component={component} yerlesim={yerlesim}
    report={showCardPeriods && component.tur === 'gosterge_karti' ? null : report}
    entry={layout?.find((entry) => entry.kimlik === component.kimlik)} captions={captions} partialRefs={partialRefs} />;
  const dataCount = components.filter((component) => REPORT_DATA_COMPONENTS.includes(component.tur)).length;
  return <div className="ers-rc-group" role="group" aria-label={`Rapor bileşenleri: ${components.length} bileşen${dataCount ? `, ${dataCount} veri bileşeni` : ''}`}>
    {rows.map((row) => (row.length > 1 ? <div key={row[0].bilesen.kimlik} className="ers-rc-pair">{row.map(item)}</div> : item(row[0])))}
  </div>;
}
