'use client';
import React from 'react';
import { Icons } from '../../../../components/icons';
import {
  formatReportMeasure,
  REPORT_COMPONENT_TYPE_LABELS,
  REPORT_DATA_COMPONENTS,
  REPORT_HIGHLIGHT_LABELS,
  reportChartDescription,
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

/** Bölümün serbest bileşenleri (anlatıdan sonra, sabit sunucu bloklarından önce). */
export function sectionFreeComponents(composition, sectionId) {
  const section = composition?.bolumler?.find((entry) => entry.kimlik === sectionId);
  return (section?.bloklar ?? []).filter((block) => block.icerik === 'bilesen');
}

/** Sabit içerik bloğunun (ör. `sekil_1`, `tablo_1`, `ek_a`) kompozisyondaki numarası; yoksa `fallback`. */
export function captionNumberFor(composition, captions, content, fallback) {
  for (const section of composition?.bolumler ?? []) {
    const block = section.bloklar.find((entry) => entry.icerik === content);
    if (block) return captions.get(block.kimlik)?.numara ?? fallback;
  }
  return fallback;
}

function Measure({ cell }) {
  const missing = cell?.tur !== 'deger';
  return <span className={missing ? 'ers-measure is-missing' : 'ers-measure'}>{formatReportMeasure(cell)}</span>;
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
    <p className="ers-caption ers-rc-note">{note}</p>
  </ComponentFrame>;
}

function ComponentCards({ component, note }) {
  return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS.gosterge_karti} data>
    <div className="ers-kpis">
      {component.veri.kartlar.map((card, index) => <div key={index} className={`ers-kpi${card.olcu.tur === 'deger' ? '' : ' is-missing'}`}
        style={{ '--ers-kpi-accent': SERIES_COLOURS[0] }}>
        <span className="ers-kpi-value"><Measure cell={card.olcu} /></span>
        <span className="ers-kpi-label">{card.etiket}</span>
        <span className="ers-kpi-desc">{reportMeasureNote(card.olcu)}</span>
      </div>)}
    </div>
    <p className="ers-caption ers-rc-note">{note}</p>
  </ComponentFrame>;
}

function chartMaximum(chart) {
  const values = chart.seriler.flatMap((series) => series.noktalar.map((point) => (point.olcu.tur === 'deger' ? point.olcu.deger : 0)));
  return Math.max(1, ...values);
}

function ChartLegend({ chart }) {
  return <ul className="ers-chart-legend" aria-hidden="true">
    {chart.seriler.map((series, index) => <li key={series.ad}><span style={{ background: SERIES_COLOURS[index] }} />{series.ad}</li>)}
  </ul>;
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

function LineChart({ chart, max }) {
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  const x = (index) => ((index + 0.5) / labels.length) * 100;
  const y = (value) => 100 - (value / max) * 88 - 4;
  return <div className="ers-vchart is-line" style={{ '--ers-vchart-cols': labels.length }}>
    <div className="ers-vchart-plot"><div className="ers-line-area">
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
            stroke={SERIES_COLOURS[seriesIndex]} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />);
        })}
      </svg>
      {chart.seriler.map((series, seriesIndex) => series.noktalar.map((point, index) => point.olcu.tur === 'deger' && (
        <span key={JSON.stringify([series.ad, index])} className="ers-line-point"
          style={{ left: `${x(index)}%`, top: `${y(point.olcu.deger)}%`, '--ers-series': SERIES_COLOURS[seriesIndex] }} />
      )))}
    </div></div>
    <div className="ers-vchart-labels">{labels.map((label) => <span key={label}>{label}</span>)}</div>
  </div>;
}

function ChartValues({ chart }) {
  return <ul aria-hidden="true" className={chart.cizim === 'cizgi' ? 'ers-line-values' : 'ers-line-values ers-bar-values'}>
    {chart.seriler.map((series, index) => <li key={series.ad}>
      <strong style={{ '--ers-series': SERIES_COLOURS[index] }}>{series.ad}</strong>
      <span>{series.noktalar.map((point) => `${point.etiket}: ${formatReportMeasure(point.olcu)}`).join(' · ')}</span>
    </li>)}
  </ul>;
}

function ColumnScroll({ chart, children }) {
  const region = React.useRef(null);
  const [overflow, setOverflow] = React.useState(false);
  React.useEffect(() => {
    const node = region.current;
    const observer = new ResizeObserver(() => setOverflow(node.scrollWidth > node.clientWidth));
    observer.observe(node);
    observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return <div ref={region} className="ers-column-scroll" role={overflow ? 'region' : undefined}
    tabIndex={overflow ? 0 : undefined} aria-label={overflow ? chart.baslik : undefined}>{children}</div>;
}

function ComponentChart({ component, number, note }) {
  const chart = component.veri;
  const max = chartMaximum(chart);
  const Body = chart.cizim === 'yatay_cubuk' ? HorizontalBars : chart.cizim === 'cizgi' ? LineChart : VerticalBars;
  const image = <div className="ers-rc-chart" role="img" aria-label={`Şekil ${number}. ${reportChartDescription(chart)}`}>
    <Body chart={chart} max={max} />
  </div>;
  return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS.grafik} data>
    <ChartLegend chart={chart} />
    {chart.cizim === 'cubuk' ? <ColumnScroll chart={chart}>{image}</ColumnScroll> : image}
    <ChartValues chart={chart} />
    <p className="ers-caption ers-rc-caption">Şekil {number}: {chart.baslik}</p>
    <p className="ers-caption ers-rc-note">{note}</p>
  </ComponentFrame>;
}

/** Tek bileşen. Metin bileşenleri belge akışında, veri bileşenleri korumalı çerçevede görünür. */
export function ReportComponent({ component, entry, captions, partialRefs = new Set(), period, scope }) {
  const data = component.veri;
  const number = captions.get(component.kimlik)?.numara ?? null;
  const note = REPORT_DATA_COMPONENTS.includes(component.tur) ? reportComponentSourceNote(component, partialRefs, period, scope, entry) : null;
  switch (component.tur) {
    case 'alt_baslik':
      return <h5 className="ers-rc-subheading" data-ers-bilesen={component.kimlik}>
        <span className="ers-visually-hidden">Bileşen, alt başlık: </span>{data.metin}
      </h5>;
    case 'madde_listesi':
    case 'numarali_liste': {
      const List = component.tur === 'madde_listesi' ? 'ul' : 'ol';
      return <ComponentFrame component={component} label={REPORT_COMPONENT_TYPE_LABELS[component.tur]}>
        <List className="ers-rc-list">{data.ogeler.map((item, index) => <li key={index}>{item.metin} <small>(Dayanak: {reportSourceLabel(item.kanitlar)})</small></li>)}</List>
      </ComponentFrame>;
    }
    case 'vurgu_kutusu':
      return <aside className={`ers-callout is-${data.nitelik}`} data-ers-bilesen={component.kimlik} aria-label={`${REPORT_HIGHLIGHT_LABELS[data.nitelik]} vurgusu`}>
        <span className="ers-callout-label">{REPORT_HIGHLIGHT_LABELS[data.nitelik]}</span>
        <p>{data.metin} <small>{data.kanitlar.length ? `(Dayanak: ${reportSourceLabel(data.kanitlar)})` : '(Yönetici notu)'}</small></p>
      </aside>;
    case 'tablo':
      return <ComponentTable component={component} number={number} note={note} />;
    case 'gosterge_karti':
      return <ComponentCards component={component} note={note} />;
    case 'grafik':
      return <ComponentChart component={component} number={number} note={note} />;
    default:
      return null;
  }
}

/** Kanıt görünümünden kısmi görünürlükteki ölçü kimlikleri (Word notuyla aynı küme). */
export function studioPartialRefs(evidence) {
  return reportPartialMeasureRefs(evidence);
}

/** Bölümün serbest bileşenleri; bileşen yoksa hiçbir şey çizilmez (v1/v2 görünümü değişmez). */
export function ReportComponents({ components, layout, captions, partialRefs, period, scope }) {
  if (!components?.length) return null;
  const dataCount = components.filter((component) => REPORT_DATA_COMPONENTS.includes(component.tur)).length;
  return <div className="ers-rc-group" role="group" aria-label={`Rapor bileşenleri: ${components.length} bileşen${dataCount ? `, ${dataCount} veri bileşeni` : ''}`}>
    {components.map((component) => <ReportComponent period={period} key={component.kimlik} component={component} entry={layout?.find((item) => item.kimlik === component.kimlik)} captions={captions} partialRefs={partialRefs} scope={scope} />)}
  </div>;
}
