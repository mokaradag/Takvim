/**
 * Bilgin Aşama 4I-E4A — etkileşimli rapor kompozisyonu (saf; istemci ve sunucuda ortak).
 *
 * Yönetici bileşenleri seçer, ekler, kaldırır, anlatı paragraflarının önüne, arasına ya da sonuna yerleştirir,
 * uyumlu bölümler arasında taşır, tablo ve şekil başlığını değiştirir ve değeri değiştirmeden tablo↔grafik ya da grafik
 * türü dönüşümü yapar. Düzen zengin metin belgesinin bölümünde (`bilesenler`) tutulur; tek otoritatif gösterim odur.
 *
 * İlke: yapay zekâ anlar, sunucu doğrular, yönetici karar verir, çizici sunar. Bu modül metin içeriğinden anlam
 * çıkarmaz: bileşenler kimlikle, konumlar kanonik blok sayısıyla, ölçüler göndergeyle belirlenir. Dönüşümler yalnızca
 * yapısaldır (sütun türü, birim, satır ve nokta sayısı, kanıt kapsamı); değer üretmez, eksik değeri sıfıra çevirmez.
 */
import {
  projectRowLabels, projectSeriesLabels, tableChartLabels, chartSeriesCompatible, countMeasure, reportMeasureNote, sameScope, REPORT_CHART_KIND_LABELS, REPORT_CHART_SHAPES, REPORT_COMPONENT_FREE_CONTENT, REPORT_COMPONENT_LIMITS,
  MEASURE_CATALOG_LABELS, reportChartIsPartWhole, reportCatalogSliceIssue, reportChartSparseReason, reportComponentValueKeys, reportMeasureIndex, resolveReportMeasure
} from './reportComponentComposition.js';

import { isChartOnlyMeasure, isServerChartMeasure, isSnapshotProjectRow } from './reportRequest.js';
import { compactRichTextBlocks, layoutHeadingsValid, parseRichTextLayoutId, RICH_TEXT_LAYOUT_LIMITS, richTextLayoutPositionValid } from './reportRichText.js';

export const REPORT_LAYOUT_DATA_TYPES = Object.freeze(['tablo', 'gosterge_karti', 'grafik']);
export const REPORT_LAYOUT_CHART_LABELS = REPORT_CHART_KIND_LABELS;
/** Dönüşüm seçeneklerinde sunulan grafik türleri (dokuz tür, ortak yük ve doğrulama). */
export const REPORT_LAYOUT_CHART_TARGETS = Object.freeze(Object.keys(REPORT_CHART_KIND_LABELS));
/** Veri bileşeninin gösterilebileceği biçimler: tablo, dokuz grafik türü ve gösterge kartı. */
export const REPORT_LAYOUT_CONVERSION_TARGETS = Object.freeze([
  Object.freeze(['tablo', null]), ...REPORT_LAYOUT_CHART_TARGETS.map((kind) => Object.freeze(['grafik', kind])), Object.freeze(['gosterge_karti', null])
]);
export const REPORT_LAYOUT_DEFAULT_TITLE = 'Seçilen göstergeler';

/** Yerleşim ya da dönüşüm reddi: kullanıcıya gösterilecek Türkçe neden taşır. */
export class ReportLayoutError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'ReportLayoutError';
    this.reason = reason;
  }
}

const refsOf = (cell) => (cell?.tur === 'deger' ? cell.kanitlar ?? [] : []);
const union = (lists) => [...new Set(lists.flat())];

/** Varsayılan düzen: taslak bileşenleri özgün sırasıyla anlatının sonunda (4I-E3B/C davranışı). */
export function defaultLayoutEntries(components, blockCount) {
  return (components ?? []).map((component) => ({
    kimlik: component.kimlik, konum: blockCount, kaynak: { tur: 'taslak', bilesen: component.kimlik }, baslik: null, cizim: null
  }));
}

/** Bölümün etkin düzeni: açık düzen varsa o, yoksa varsayılan. */
export function effectiveLayout(section, draftComponents) {
  if (!section?.bloklar?.length) return [];
  if (Array.isArray(section?.bilesenler)) return section.bilesenler;
  return defaultLayoutEntries(draftComponents, section?.bloklar?.length ?? 0);
}

/** Düzen girdisinin türetim anahtarı: kimliğin anlamı (tür ve kaynak). Başlık ve çizim sunum özelliğidir, kimliği değiştirmez. */
export function layoutDerivationKey(entry) {
  const id = parseRichTextLayoutId(entry.kimlik);
  return JSON.stringify({ tur: id?.tur ?? null, kaynak: entry.kaynak.tur === 'yonetici' ? { tur: 'yonetici' } : entry.kaynak });
}

/** Bölüm ve tür için yeni kimlik: verilmiş hiçbir kimlik (silinmiş olanlar dahil) yeniden kullanılmaz. */
export function nextLayoutId(sectionId, type, givenIds, pending = 0) {
  let max = 0;
  for (const id of givenIds) {
    const parsed = parseRichTextLayoutId(id);
    if (parsed && parsed.bolum === sectionId && parsed.tur === type) max = Math.max(max, parsed.numara);
  }
  if (pending && max + pending >= RICH_TEXT_LAYOUT_LIMITS.ordinal) {
    throw new ReportLayoutError('Önceki notların geri alınabilmesi için bu bölümde yeni not eklenemiyor.');
  }
  if (max >= RICH_TEXT_LAYOUT_LIMITS.ordinal) throw new ReportLayoutError('Bu bölümde bu türden yeni bileşen kimliği kalmadı.');
  return `${sectionId}:${type}.${max + 1}`;
}

// ------------------------------------------------------------------ Yapısal dönüşümler

function sameUnit(units) {
  return units.length > 0 && units.every((unit) => unit === units[0]);
}

function chartLabelsUsable(labels) {
  if (labels.some((label) => typeof label !== 'string' || !label.trim())) return 'Her grafik kategorisi için bir etiket gerekli.';
  if (labels.some((label) => Array.from(label).length > REPORT_COMPONENT_LIMITS.chartLabelChars)) {
    return 'Etiketler grafik için en çok 40 karakter olabilir.';
  }
  if (new Set(labels).size !== labels.length) return 'Grafik kategorileri birbirinden farklı olmalı.';
  return null;
}

function tableToChart(table, cizim, projected) {
  const textColumns = table.sutunlar.filter((column) => column.tur === 'metin');
  const measureColumns = table.sutunlar.filter((column) => column.tur === 'olcu');
  if (textColumns.length !== 1 || table.sutunlar[0].tur !== 'metin') throw new ReportLayoutError('Grafik için tablonun ilk sütunu tek etiket sütunu olmalı.');
  if (!measureColumns.length || measureColumns.length > REPORT_COMPONENT_LIMITS.chartSeries) throw new ReportLayoutError('Grafiğe 1–4 ölçü sütunu dönüşebilir.');
  if (!sameUnit(measureColumns.map((column) => column.birim))) throw new ReportLayoutError('Ölçü sütunları aynı birimde olmalı.');
  if (table.satirlar.length > REPORT_COMPONENT_LIMITS.chartPoints) throw new ReportLayoutError('Grafik en çok 12 satır gösterebilir.');
  const originals = table.satirlar.map((row) => row.hucreler[0].metin);
  if (originals.some((label) => !label)) throw new ReportLayoutError('Her grafik kategorisi için bir etiket gerekli.');
  const labels = (Array.isArray(projected) ? projected : projected?.kategoriler) ?? projectRowLabels(table.satirlar) ?? originals;
  const names = projected?.seriler ?? projectSeriesLabels(table) ?? measureColumns.map((column) => column.baslik);
  const labelProblem = chartLabelsUsable(labels) ?? chartLabelsUsable(names);
  if (labelProblem) throw new ReportLayoutError(labelProblem);
  const measureIndexes = table.sutunlar.map((column, index) => (column.tur === 'olcu' ? index : -1)).filter((index) => index >= 0);
  for (const row of table.satirlar) {
    const cellRefs = new Set(measureIndexes.flatMap((index) => refsOf(row.hucreler[index])));
    if (row.kanitlar.some((ref) => !cellRefs.has(ref))) throw new ReportLayoutError('Satır dayanakları grafikte korunamaz; tablo olarak bırakın.');
  }
  return {
    baslik: table.baslik, cizim, birim: measureColumns[0].birim,
    seriler: measureIndexes.map((index) => ({
      ad: names[index - 1],
      noktalar: table.satirlar.map((row, i) => ({ etiket: labels[i], olcu: row.hucreler[index] }))
    }))
  };
}

function chartToTable(chart) {
  const labels = chart.seriler[0].noktalar.map((point) => point.etiket);
  const rows = labels.map((label, index) => {
    const cells = chart.seriler.map((series) => series.noktalar[index].olcu);
    const kanitlar = union(cells.map(refsOf));
    if (!kanitlar.length) throw new ReportLayoutError('Değeri olmayan kategori tabloda dayanaksız kalır; grafik olarak bırakın.');
    return { hucreler: [{ tur: 'metin', metin: label }, ...cells], kanitlar };
  });
  return {
    baslik: chart.baslik,
    sutunlar: [
      { kimlik: 'kategori', baslik: 'Kategori', tur: 'metin' },
      ...chart.seriler.map((series, index) => ({ kimlik: `seri_${index + 1}`, baslik: series.ad, tur: 'olcu', birim: chart.birim }))
    ],
    satirlar: rows
  };
}

function cardsToRows(cards) {
  if (!sameUnit(cards.map((card) => card.olcu?.birim ?? null))) throw new ReportLayoutError('Kartların değerleri aynı birimde ve dolu olmalı.');
  return cards;
}

function labeledCard(title, name, label, olcu) {
  const etiket = [title, name, label].filter(Boolean).join(' · ');
  if (Array.from(etiket).length > REPORT_COMPONENT_LIMITS.cardLabelChars) {
    throw new ReportLayoutError('Başlık, ölçü adı ve kategori kart etiketine birlikte sığmıyor.');
  }
  return { etiket, olcu };
}

function attributedCards(cards, labels) {
  return cards.map(({ etiket, olcu }, i) => ({
    etiket: labels?.[i] ?? (olcu.tur === 'deger' ? `${etiket} · ${reportMeasureNote(olcu)}` : etiket), olcu
  }));
}

// Çakışma varsa önizlemeye yalnızca sunucunun ürettiği etiketler gider. Kayıtta kanıttan yeniden kurulur.
export function componentConversionLabels(components, evidencePackage) {
  const index = reportMeasureIndex(evidencePackage);
  const result = tableChartLabels(components, index, evidencePackage);
  for (const component of components) {
    if (component.tur !== 'gosterge_karti') continue;
    const distinct = catalogLabels(index);
    const cards = attributedCards(component.veri.kartlar);
    const labels = cards.map(({ etiket, olcu }) => olcu.tur === 'deger' ? distinct(etiket, olcu.kanitlar[0], false) : etiket);
    if (labels.some((label, i) => label !== cards[i].etiket)) result.set(component.kimlik, labels);
  }
  return result;
}

function cardsToChart(cards, cizim, title, axis = 'Değer') {
  const present = cardsToRows(cards.filter((card) => card.olcu.tur === 'deger'));
  const labelProblem = chartLabelsUsable(cards.map((card) => card.etiket));
  if (labelProblem) throw new ReportLayoutError(labelProblem);
  return { baslik: title, cizim, birim: present[0].olcu.birim, seriler: [{ ad: axis, noktalar: cards.map((card) => ({ etiket: card.etiket, olcu: card.olcu })) }] };
}

function cardsToTable(cards, title, axis = 'Değer') {
  cardsToRows(cards);
  return {
    baslik: title,
    sutunlar: [{ kimlik: 'gosterge', baslik: 'Gösterge', tur: 'metin' }, { kimlik: 'deger', baslik: axis, tur: 'olcu', birim: cards[0].olcu.birim }],
    satirlar: cards.map((card) => {
      const kanitlar = refsOf(card.olcu);
      if (!kanitlar.length) throw new ReportLayoutError('Değeri olmayan gösterge tabloda dayanaksız kalır.');
      if (Array.from(card.etiket).length > REPORT_COMPONENT_LIMITS.cellChars) throw new ReportLayoutError('Gösterge adı tablo hücresine sığmıyor.');
      return { hucreler: [{ tur: 'metin', metin: card.etiket }, card.olcu], kanitlar: [...kanitlar] };
    })
  };
}

function tableToCards(table) {
  const measureColumns = table.sutunlar.filter((column) => column.tur === 'olcu');
  if (table.sutunlar.length !== 2 || table.sutunlar[0].tur !== 'metin' || measureColumns.length !== 1) throw new ReportLayoutError('Karta yalnızca etiket ve tek ölçü sütunlu tablo dönüşür.');
  if (table.satirlar.length > REPORT_COMPONENT_LIMITS.cards) throw new ReportLayoutError('En çok 6 gösterge kartı olabilir.');
  for (const row of table.satirlar) {
    if (row.hucreler[0].tur !== 'metin') throw new ReportLayoutError('Her kart için bir metin etiketi gerekli.');
    const cellRefs = new Set(refsOf(row.hucreler[1]));
    if (row.kanitlar.some((ref) => !cellRefs.has(ref))) throw new ReportLayoutError('Satır dayanakları kartta korunamaz.');
  }
  return { kartlar: table.satirlar.map((row) => labeledCard(table.baslik, measureColumns[0].baslik, row.hucreler[0].metin, row.hucreler[1])) };
}

function chartToCards(chart) {
  if (chart.seriler.length !== 1) throw new ReportLayoutError('Karta yalnızca tek serili grafik dönüşür.');
  const points = chart.seriler[0].noktalar;
  if (points.length > REPORT_COMPONENT_LIMITS.cards) throw new ReportLayoutError('En çok 6 gösterge kartı olabilir.');
  return { kartlar: points.map((point) => labeledCard(chart.baslik, chart.seriler[0].ad, point.etiket, point.olcu)) };
}

/**
 * Veri bileşenleri arasındaki yapısal dönüşümler: kaynak türü → hedef türü → dönüştürücü; aynı tür kopyalanır.
 * Prototip zinciri olmayan `Map` kullanılır; anahtar yalnızca kapalı tür kümesinden gelir.
 */
const DATA_CONVERSIONS = new Map([
  ['tablo', new Map([['grafik', (data, drawing, title, axis, labels) => tableToChart(data, drawing, labels)], ['gosterge_karti', (data) => tableToCards(data)]])],
  ['grafik', new Map([['tablo', (data) => chartToTable(data)], ['gosterge_karti', (data) => chartToCards(data)]])],
  ['gosterge_karti', new Map([
    ['grafik', (data, drawing, title, axis, labels) => cardsToChart(attributedCards(data.kartlar, labels), drawing, title, axis)],
    ['tablo', (data, drawing, title, axis, labels) => cardsToTable(attributedCards(data.kartlar, labels), title, axis)]
  ])]
]);

/** Dönüşümün çizim türü; çizgi ve yığılmış alan yalnızca özgün zaman grafiğinde seçilebilir. Zaman çizelgesi iki yönde de dönüştürülmez. */
function conversionDrawing(source, targetType, data, cizim) {
  const drawing = cizim ?? (source === 'grafik' ? data.cizim : 'yatay_cubuk');
  // Çubuğu hedef tarihe uzanan çizelgenin değeri başka türde yalnızca gün sayısı kalır; tarih ve kilometre taşı kaybolur.
  if (REPORT_CHART_SHAPES[data.cizim]?.cizelge && !(targetType === 'grafik' && drawing === data.cizim)) {
    throw new ReportLayoutError('Zaman çizelgesi dönüştürülmez; hedef tarihler ve kilometre taşları kaybolur.');
  }
  if (targetType === 'grafik' && REPORT_CHART_SHAPES[drawing]?.zaman && !(source === 'grafik' && REPORT_CHART_SHAPES[data.cizim]?.zaman)) {
    throw new ReportLayoutError('Çizgi ve alan grafiği zaman sırası ister; yalnızca özgün zaman grafiğinde seçilebilir.');
  }
  if (targetType === 'grafik' && REPORT_CHART_SHAPES[drawing]?.cizelge && data.cizim !== drawing) {
    throw new ReportLayoutError('Zaman çizelgesini sunucu görevlerin hedef tarihlerinden kurar; başka bir bileşenden dönüştürülmez.');
  }
  return drawing;
}

/**
 * Parça–bütün türlerinin yapısal ön koşulları (kanıt bağı ayrıca sunucu doğrulayıcısında denetlenir): dilimli grafik tek
 * seri ve 2–6 dilim, yığılmış grafik en az iki ölçü serisi ister; ikisi de yalnızca sayım (`adet`) gösterir.
 */
function requirePartWholeShape(chart) {
  const shape = REPORT_CHART_SHAPES[chart.cizim];
  if (!shape?.dilim && !shape?.yigin) return;
  if (chart.birim !== 'adet') throw new ReportLayoutError('Parça–bütün grafiği yalnızca görev sayısı gibi toplanabilir sayımları gösterir.');
  if (shape.dilim && (chart.seriler.length !== 1 || chart.seriler[0].noktalar.length < 2 || chart.seriler[0].noktalar.length > REPORT_COMPONENT_LIMITS.chartSlices)) {
    throw new ReportLayoutError('Pasta ve halka grafik tek ölçü serisi, en çok altı dilim ve en az üç pozitif dilim ister.');
  }
  if (shape.yigin && chart.seriler.length < 2) throw new ReportLayoutError('Yığılmış grafik, her biri bir parçayı gösteren en az iki ölçü serisi ister.');
  if (chart.seriler.some((series) => series.noktalar.some((point) => point.olcu?.tur !== 'deger'))) {
    throw new ReportLayoutError('Parça–bütün grafiğinde değeri bilinmeyen parça bulunamaz; eksik değer sıfır sayılmaz.');
  }
}

/** Son kabul kapısı: az veri için grafik kurulmaz; neden yöneticiye gösterilir ve kart ya da tablo seçeneği kalır. */
function requireChartDensity(chart) {
  const reason = reportChartSparseReason(chart);
  if (reason) throw new ReportLayoutError(reason);
}

/** Sunucu doğrulayıcısının parça–bütün sorunlarının yöneticiye gösterilen nedeni. */
const PART_WHOLE_REASONS = Object.freeze({
  PARCA: 'Bu ölçüler aynı bütünün birbirini dışlayan ve bütünü tamamlayan parçaları değil; pasta, halka ve yığılmış grafik kurulamaz.',
  PAYDA: 'Bütün sıfır ya da yalnızca kısmen görünür; yüzde ve dilim gösterimi kurulamaz.'
});

/**
 * Taslak bileşenini hedef türe yapısal olarak dönüştürür; değer değişmez, eksik değer eksik kalır. Uygun değilse
 * `ReportLayoutError` Türkçe nedenle fırlatılır. Çizgi grafik zaman sırası gerektirdiğinden yalnızca özgün bileşen
 * çizgi grafikse seçilebilir.
 */
export function convertComponentData(component, targetType, { cizim = null, baslik = null, axis, labels, savedDrawing = component.veri.cizim } = {}) {
  const source = component.tur;
  const data = component.veri;
  const title = baslik ?? data.baslik ?? REPORT_LAYOUT_DEFAULT_TITLE;
  if (!REPORT_LAYOUT_DATA_TYPES.includes(source) || !REPORT_LAYOUT_DATA_TYPES.includes(targetType)) {
    if (source === targetType) return structuredClone(data);
    throw new ReportLayoutError('Metin bileşenleri dönüştürülmez; taşınabilir ya da kaldırılabilir.');
  }
  const drawing = conversionDrawing(source, targetType, data, cizim);
  if (source === 'gosterge_karti' && targetType !== source && data.kartlar.some((card) => card.onceki)) {
    throw new ReportLayoutError('Dönem karşılaştırmalı kart tabloya ya da grafiğe dönüştürülmez; önceki dönem değeri kaybolur.');
  }
  const out = source === targetType ? structuredClone(data) : DATA_CONVERSIONS.get(source).get(targetType)(data, drawing, title, axis, labels);
  if (source === 'tablo' && targetType !== source && savedDrawing !== (targetType === 'grafik' ? drawing : targetType)) {
    const keys = reportComponentValueKeys({ tur: targetType, veri: out });
    if (new Set(keys).size !== keys.length) throw new ReportLayoutError('Aynı ölçü birden fazla kez gösterilemez.');
  }
  if (targetType === 'grafik') {
    out.cizim = drawing;
    delete out.boyut;
    requirePartWholeShape(out);
    if (drawing !== savedDrawing) requireChartDensity(out);
  }
  if (targetType !== 'gosterge_karti' && baslik) out.baslik = baslik;
  return out;
}

/** Bir taslak bileşeninin dönüşüm seçenekleri: her hedef için uygunluk ve uygun değilse neden. */
export function componentConversionOptions(component, evidenceCheck = null, axis, labels) {
  const targets = REPORT_LAYOUT_CONVERSION_TARGETS;
  return targets.map(([tur, cizim]) => {
    try {
      // Menü yeni dönüşümleri sınar. Mevcut çizimi koruma hakkı yalnızca kayıtlı yerleşime aittir.
      const data = convertComponentData(component, tur, { cizim, axis, labels, savedDrawing: null });
      // Parça–bütün türü aynı grafik içinde seçilse de bölüntü ve payda sunucu kuralıyla denetlenir.
      const problem = (tur !== component.tur || (tur === 'grafik' && (cizim !== component.veri.cizim || reportChartIsPartWhole(cizim)))) ? evidenceCheck?.(component, tur, data) : null;
      if (problem) {
        throw new ReportLayoutError(PART_WHOLE_REASONS[problem] && reportChartIsPartWhole(cizim)
          ? PART_WHOLE_REASONS[problem] : 'Dönüşümde dönem, kapsam veya kanıt bağı korunamıyor.');
      }
      return { tur, cizim, uygun: true, neden: null };
    } catch (error) {
      if (!(error instanceof ReportLayoutError)) throw error;
      return { tur, cizim, uygun: false, neden: error.reason };
    }
  });
}

// ------------------------------------------------------------------ Yetkili ölçülerden bileşen

/**
 * Ölçü kataloğu girdilerinden (sunucunun çözdüğü `{ kimlik, etiket, olcu }`) veri bileşeni yükü kurar. Değerler
 * aynen taşınır; birimleri farklı ölçüler tek grafik ya da tablo sütununda birleşmez.
 */
export function buildMeasureComponentData(type, entries, { baslik = null, cizim = null, measures = new Map(), savedDrawing } = {}) {
  if (!entries.length) throw new ReportLayoutError('En az bir yetkili ölçü seçin.');
  if (entries.length > RICH_TEXT_LAYOUT_LIMITS.measures) throw new ReportLayoutError('En çok 12 ölçü seçilebilir.');
  if (entries.some((entry) => entry.olcu?.tur !== 'deger')) throw new ReportLayoutError('Yalnızca değeri olan ölçüler seçilebilir.');
  const cards = entries.map((entry) => ({ etiket: type === 'tablo' ? entry.tabloEtiketi ?? entry.etiket : entry.etiket, olcu: entry.olcu }));
  if (type === 'gosterge_karti') {
    cardsToRows(cards);
    if (cards.length > REPORT_COMPONENT_LIMITS.cards) throw new ReportLayoutError('En çok 6 gösterge kartı olabilir.');
    if (cards.some((card) => Array.from(card.etiket).length > REPORT_COMPONENT_LIMITS.cardLabelChars)) throw new ReportLayoutError('Kart etiketi en çok 60 karakter olabilir.');
    return { kartlar: cards };
  }
  const title = baslik ?? REPORT_LAYOUT_DEFAULT_TITLE;
  if (type === 'tablo') return cardsToTable(cards, title, entries[0].eksen);
  if (type === 'grafik') {
    if (cards.length > REPORT_COMPONENT_LIMITS.chartPoints) throw new ReportLayoutError('Grafik en çok 12 ölçü gösterebilir.');
    if (REPORT_CHART_SHAPES[cizim]?.zaman || REPORT_CHART_SHAPES[cizim]?.cizelge) throw new ReportLayoutError('Seçilen ölçülerden zaman grafiği kurulmaz; sütun ya da yatay çubuk seçin.');
    if (REPORT_CHART_SHAPES[cizim]?.yigin) throw new ReportLayoutError('Seçilen ölçüler tek seri oluşturur; yığılmış grafik için taslaktaki çok serili bir grafiği ya da tabloyu dönüştürün.');
    const values = entries.map(({ olcu, buyukluk, donemli, kapsamGrubu }) => ({
      period: olcu.donem.baslangic + '/' + olcu.donem.bitis, quantity: buyukluk, project: olcu.kapsam.kimlik, item: { donem: donemli, kapsamGrubu }
    }));
    // Katalogda dönemler ayrışıyorsa eksen adı ne olursa olsun aynı ölçü ve kapsam gerekir.
    if (!chartSeriesCompatible(values, cizim, true, (a, b) => a.kapsamGrubu === b.kapsamGrubu, savedDrawing === (cizim ?? 'yatay_cubuk'))) {
      throw new ReportLayoutError('Grafiğin dönem ve kapsamları uyumlu olmalı.');
    }
    const chart = cardsToChart(cards, cizim ?? 'yatay_cubuk', title, entries[0].eksen);
    requirePartWholeShape(chart);
    if (chart.cizim !== savedDrawing) requireChartDensity(chart);
    if (REPORT_CHART_SHAPES[chart.cizim]?.dilim) {
      const issue = reportCatalogSliceIssue(chart, measures);
      if (issue) throw new ReportLayoutError(PART_WHOLE_REASONS[issue]);
    }
    return chart;
  }
  throw new ReportLayoutError('Ölçülerden yalnızca tablo, gösterge kartı ya da grafik kurulur.');
}

export const MEASURE_CATALOG_LIMIT = 60;

/** Katalog etiketi yalnızca tipli alanlardan: ölçü türü, proje kodu ve karşılaştırma türü. */
function measureCatalogLabel(item, olcu, request) {
  const period = request?.donem;
  const base = item.tur === 'gecikme_payi' ? 'Gecikme payı' : (MEASURE_CATALOG_LABELS[item.olcu] ?? 'Ölçü');
  const scope = olcu.kapsam?.tur === 'proje' ? olcu.kapsam.kimlik : null;
  const previous = period && (olcu.donem.baslangic !== period.baslangic || olcu.donem.bitis !== period.bitis) && item.donem;
  const comparison = request?.karsilastirma === 'onceki_donem' ? 'önceki dönem' : 'özel dönem';
  return [base, previous ? comparison : null, scope].filter(Boolean).join(' · ');
}

// Proje adıyla çakışan üretilmiş etiket, kanıt doğrulamasında proje ekseni gibi yorumlanamaz.
function catalogLabels(index) {
  const used = new Set();
  for (const item of index.values()) {
    if (item.tur === 'olcu') for (const code of item.kapsam ?? []) used.add(code);
    if (item.tur !== 'gorev' || !item.proje || item.kesit_sonrasi_degisti) continue;
    used.add(item.proje);
    if (item.proje_adi) {
      used.add(item.proje_adi.trim());
      used.add(`${item.proje_adi.trim()} (${item.proje})`);
    }
  }
  return (label, ref, shorten = true) => {
    let result = label;
    for (let i = 0; used.has(result) || (shorten && Array.from(result).length > REPORT_COMPONENT_LIMITS.chartLabelChars); i += 1) {
      const suffix = ` · ${ref}${i ? ' ' + i : ''}`;
      const room = REPORT_COMPONENT_LIMITS.chartLabelChars - Array.from(suffix).length;
      if (room < 1) throw new ReportLayoutError('Ölçü göndergesi etikete sığmıyor.');
      const chars = Array.from(label);
      result = (shorten && chars.length > room ? chars.slice(0, room - 1).join('') + '…' : label) + suffix;
    }
    used.add(result);
    return result;
  };
}

/**
 * Yetkili ölçü kataloğu: kanıt paketindeki tipli ölçüler ve gecikme payı, sunucunun ortak çözücüsüyle çözülür.
 * Etiket yalnızca tipli alanlardan (ölçü türü, proje kodu, dönem) kurulur; çakışan etiket göndergeyle ayrılır.
 * Eksik değer `bos` kalır ve katalogda "Veri yok" olarak görünür; bileşen kurulurken seçilemez.
 */
export function reportMeasureCatalog(evidencePackage) {
  const index = reportMeasureIndex(evidencePackage);
  const out = [];
  const scopes = [];
  const extra = (item) => isChartOnlyMeasure(item, evidencePackage);
  // Yalnızca sunucu grafiklerini dayandıran değerler tek başına kart ya da tablo kurmaz; katalogda yer almaz.
  const items = [...index.values()].filter((item) => (item.tur === 'olcu' && !isServerChartMeasure(item, evidencePackage)) || item.tur === 'gecikme_payi');
  if (items.length > MEASURE_CATALOG_LIMIT) items.sort((a, b) => Number(extra(a)) - Number(extra(b)));
  for (const item of items) {
    if (out.length >= MEASURE_CATALOG_LIMIT) break;
    const { olcu } = resolveReportMeasure({ tur: 'gonderge', gonderge: item.id }, index, evidencePackage);
    if (!olcu) continue;
    const count = item.tur === 'gecikme_payi' ? index.get(item.girdiler[0]) : item;
    const context = olcu.tur === 'bos' ? countMeasure(count.id, index, evidencePackage) : olcu;
    let kapsamGrubu = scopes.findIndex((scope) => sameScope(scope, count));
    if (kapsamGrubu < 0) kapsamGrubu = scopes.push(count) - 1;
    const projeSayisi = isSnapshotProjectRow(item, evidencePackage)
      ? evidencePackage.kanitlar.filter((row) => row.olcu === item.olcu && isSnapshotProjectRow(row, evidencePackage)).length : null;
    out.push({ kimlik: item.id, ...(projeSayisi ? { projeSayisi } : {}), kapsamGrubu, donemli: Boolean(count.donem), buyukluk: item.olcu ?? item.tur, etiket: measureCatalogLabel(item, context, evidencePackage?.istek), olcu, kismi: item.tamlik === 'partial' || item.kayit_kapsami === 'partial' });
  }
  const distinct = catalogLabels(index);
  const eksen = distinct('Değer', 'Rota');
  const full = catalogLabels(index);
  return out.map((entry) => {
    const etiket = distinct(entry.etiket, entry.kimlik);
    const tabloEtiketi = full(entry.etiket, entry.kimlik, false);
    return Object.freeze({ ...entry, eksen, etiket, ...(tabloEtiketi !== etiket ? { tabloEtiketi } : {}) });
  });
}

// Dolu bir kaydı ancak önceki isteğine başka bir yer bulduktan sonra kullan.
// Kuyrukta her kayıt en çok bir kez yer alır. Başarısız arama eşleşmeyi değiştirmez.
function assignLayout(used, placement) {
  const queue = [placement];
  const parent = new Map();
  for (const current of queue) {
    for (const source of current.choices) {
      if (parent.has(source)) continue;
      parent.set(source, current);
      if (used.has(source)) {
        queue.push(used.get(source));
        continue;
      }
      let slot = source;
      while (slot) {
        const owner = parent.get(slot);
        used.set(slot, owner);
        const previous = owner.slot;
        owner.slot = slot;
        slot = previous;
      }
      return true;
    }
  }
  return false;
}

// Bir hak geri alınınca kapasite bir azalır. Boş kayıttan başlayarak yeri değiştirilebilen
// eşleşmeleri sakla. Aynı dolu kayda iki yoldan ulaşılması ikinci bir hak kazandırmaz.
function retainAssignments(free, pending, used, copy) {
  const records = free.map(copy);
  if (!free.length || !used.size) return records;
  const sources = new Set(pending);
  const edges = new Map();
  for (const [slot, owner] of used) {
    if (!sources.has(slot)) continue;
    for (const choice of owner.choices) {
      if (choice === slot || !sources.has(choice)) continue;
      if (!edges.has(choice)) edges.set(choice, []);
      edges.get(choice).push(slot);
    }
  }
  const indices = new Map();
  const reserved = [];
  const queue = [...free];
  for (const [index, source] of queue.entries()) {
    const next = edges.get(source);
    if (!next) continue;
    const record = index < free.length ? records[index] : reserved[index - free.length];
    record.claims = next.map((slot) => {
      if (!indices.has(slot)) {
        indices.set(slot, reserved.length);
        reserved.push(copy(slot));
        queue.push(slot);
      }
      return indices.get(slot);
    });
  }
  if (reserved.length) records[0].reserved = reserved;
  return records;
}

// Aynı kaynağın aynı çizimi için hem kayıt denetimi hem de geçmiş aynı tahsisi kullanır.
// Her kayıt tek bir yerleşimi karşılar. Başlık ve boyut yalnızca eşit adayları ayırır.
function allocateLayout(saved, added, prior, document, version) {
  const section = (item) => parseRichTextLayoutId(item.kimlik)?.bolum;
  const open = new Set(document?.bolumler.filter((part) => part.bloklar?.length).map((part) => part.kimlik));
  const closed = new Set(document?.bolumler.filter((part) => !part.bloklar?.length).map((part) => part.kimlik));
  const cleared = (item) => closed.has(section(item));
  const same = (a, b) => a.baslik === b.baslik && a.boyut === b.boyut;
  const identities = (record) => record.item ? [record.item, ...(record.alternatives ?? [])] : [];
  const order = (a, b) => a.kimlik < b.kimlik ? -1 : a.kimlik > b.kimlik ? 1 : 0;
  const live = saved.slice().sort((a, b) => Number(cleared(a)) - Number(cleared(b)) || order(a, b));
  const reserved = prior.find((record) => record.reserved)?.reserved ?? [];
  const pending = [...prior, ...reserved];
  const used = new Map(reserved.map((slot) => [slot, { slot, choices: [slot] }]));
  for (const record of pending) {
    for (const index of record.claims ?? []) used.get(reserved[index]).choices.push(record);
  }
  pending.sort((a, b) => identities(a).length - identities(b).length || (a.item && b.item ? order(a.item, b.item) : 0));
  const take = (list, match) => {
    const index = list.findIndex(match);
    return index < 0 ? null : list.splice(index, 1)[0];
  };
  const fresh = added.slice().sort(order).filter((item) => !take(live, (old) => old.kimlik === item.kimlik));
  // Birincil kimlik de eşleştirmeye katılır. Önceliği başka bir yerleşimin tek yolunu kapatamaz.
  // Yeni kimlik ancak yeniden açılan farklı bir bölümün boşaltma kaydını kullanabilir.
  const stillOpen = live.filter((old) => !cleared(old));
  const options = fresh.map((item) => {
    const primary = pending.filter((record) => record.item?.kimlik === item.kimlik);
    const alternate = pending.filter((record) => record.alternatives?.some((old) => old.kimlik === item.kimlik));
    const moved = pending.filter((record) => identities(record).some((old) => open.has(section(old)) && section(old) !== section(item)));
    const matches = (old) => same(old, item);
    const preferred = live.filter(matches);
    // Bekleyen bir hak da aynı sunumu taşıyorsa başlık açık bölümden taşımayı dışlayamaz.
    const ambiguous = pending.some((record) => identities(record).some(matches));
    const sources = ambiguous ? [...stillOpen.filter(matches), ...stillOpen, ...preferred] : preferred;
    const choices = new Set([...primary, ...alternate, ...sources, ...live, ...moved.filter((record) => identities(record).some(matches)), ...moved]);
    return { item, choices: [...choices], priority: primary.length ? -1 : alternate.length ? 0 : preferred.length ? 1 : 2 };
  }).sort((a, b) => a.priority - b.priority || a.choices.length - b.choices.length);
  let complete = true;
  for (const placement of options) {
    if (!assignLayout(used, placement)) complete = false;
  }
  if (version === undefined) return { complete };
  const transferred = live.filter((from) => used.has(from) && cleared(from)).map((from) => {
    const { item } = used.get(from);
    return { from, item, exact: same(from, item) };
  });
  const unused = pending.filter((record) => !used.has(record));
  const present = new Set(added.map((item) => item.kimlik));
  const recordFor = (item, possible, at) => {
    const unique = new Map(possible.filter((old) => old.kimlik !== item.kimlik && !present.has(old.kimlik)).map((old) => [old.kimlik, old]));
    return { item, version: at, ...(unique.size ? { alternatives: [...unique.values()] } : {}) };
  };
  // Yalnız boşaltılan kaynaktan taşıma eski sunumu aldıysa iki olası kimlik tek hakkı paylaşır.
  const ambiguous = new Map();
  for (const { from, item, exact } of transferred) {
    if (exact) continue;
    const priorMatch = take(unused, (record) => identities(record).some((old) => same(old, item)));
    if (priorMatch) ambiguous.set(priorMatch, recordFor(from, identities(priorMatch), version));
  }
  const records = retainAssignments([...unused, ...ambiguous.keys()], pending, used, (record) => {
    if (ambiguous.has(record)) return ambiguous.get(record);
    const [first, ...others] = identities(record).filter((old) => !present.has(old.kimlik));
    return first ? recordFor(first, others, record.version) : { version: record.version };
  });
  for (const item of live.filter((old) => !used.has(old) && cleared(old))) {
    const possible = transferred.filter(({ from, exact }) => !exact || same(from, item)).map(({ from }) => from);
    records.push(recordFor(item, possible, version));
  }
  return { records, complete };
}

function layoutDrawing(item, original) {
  const type = parseRichTextLayoutId(item.kimlik)?.tur;
  return type === 'grafik' ? item.cizim ?? original?.veri.cizim ?? 'yatay_cubuk' : type;
}

export function clearedLayoutEntries(cleared, before, after, version, components = []) {
  const originals = new Map(components.map((item) => [item.kimlik, item]));
  const groups = new Map();
  const group = (item) => {
    const key = layoutDerivationKey(item) + '/' + layoutDrawing(item, originals.get(item.kaynak.bilesen));
    if (!groups.has(key)) groups.set(key, { saved: [], added: [], prior: [] });
    return groups.get(key);
  };
  for (const record of cleared) group(record.item).prior.push(record);
  for (const [doc, field] of [[before, 'saved'], [after, 'added']]) {
    for (const section of doc?.bolumler ?? []) {
      const entries = section.bilesenler ?? effectiveLayout(section, components.filter((item) => parseRichTextLayoutId(item.kimlik)?.bolum === section.kimlik));
      for (const item of entries) group(item)[field].push(item);
    }
  }
  return [...groups.values()].flatMap(({ saved, added, prior }) => allocateLayout(saved, added, prior, after, version).records);
}

// Taşıma aynı kaynağı tüketir. Yeni belgede kalan bir grafiğin muafiyeti kopyalanamaz.
function savedPresentation(entry, draftComponents, savedDocument, document, clearedEntries) {
  const original = draftComponents?.get(entry.kaynak.bilesen);
  const source = parseRichTextLayoutId(original?.kimlik);
  const key = layoutDerivationKey(entry);
  const entries = (doc) => doc?.bolumler.flatMap((section) => section.bilesenler
    ?? (section.kimlik === source?.bolum && original && section.bloklar?.length ? defaultLayoutEntries([original], 0) : [])) ?? [];
  const before = entries(savedDocument);
  const same = (item) => layoutDerivationKey(item) === key;
  const drawing = (item) => layoutDrawing(item, original);
  const existing = before.find((item) => item.kimlik === entry.kimlik && same(item));
  if (existing) return drawing(existing);
  const after = entries(document);
  const matching = (item) => same(item) && drawing(item) === drawing(entry);
  const added = after.filter(matching);
  const saved = before.filter(matching);
  if (added.length <= 1 && !saved.length && original?.kimlik === entry.kimlik) return original.veri.cizim;
  if (!added.some((item) => item.kimlik === entry.kimlik)) return null;
  const prior = clearedEntries?.filter(({ item }) => matching(item)) ?? [];
  return allocateLayout(saved, added, prior, document).complete ? drawing(entry) : null;
}

// ------------------------------------------------------------------ Düzenden bileşene

/**
 * Bir düzen girdisini aday bileşene çevirir. `draftComponents` taslağın bütün bölümlerindeki özgün bileşenler
 * (kimlik → bileşen), `measures` gönderge → çözülmüş ölçü hücresi ve etiket. Sonuç `validateReportComponent` ile
 * doğrulanmak üzere `kaynaklar: []` taşır (zarf göndergeleri yükten türetilir).
 */
export function materializeLayoutEntry(entry, { draftComponents, measures, conversionLabels, savedDocument, document, clearedEntries, checkChart }) {
  const id = parseRichTextLayoutId(entry.kimlik);
  if (!id) throw new ReportLayoutError('Bileşen kimliği geçersiz.');
  const base = { kimlik: entry.kimlik, tur: id.tur, sira: 1, icerik: REPORT_COMPONENT_FREE_CONTENT, kaynaklar: [] };
  const { kaynak } = entry;
  if (kaynak.tur === 'yonetici') {
    return { ...base, sahip: 'kullanici', veri: { nitelik: kaynak.nitelik, metin: kaynak.metin, kanitlar: [] } };
  }
  const savedDrawing = savedPresentation(entry, draftComponents, savedDocument, document, clearedEntries);
  const finish = (veri, sahip) => {
    const candidate = { ...base, sahip, veri: withChartSize(veri, id.tur, entry) };
    const source = draftComponents?.get(kaynak.bilesen);
    const changed = id.tur === 'grafik' ? veri.cizim !== savedDrawing : id.tur === 'gosterge_karti' && source?.tur === 'tablo' && savedDrawing !== id.tur;
    if (changed && checkChart?.(source ?? candidate, id.tur, veri)) {
      throw new ReportLayoutError('Grafiğin dönem, kapsam veya kanıt bağı korunamıyor.');
    }
    return candidate;
  };
  if (kaynak.tur === 'olcu') {
    const entries = kaynak.olculer.map((ref) => {
      const measure = measures.get(ref);
      if (!measure || measure.olcu?.tur !== 'deger') throw new ReportLayoutError('Seçilen ölçü yetkili kayıtlarda bulunmuyor ya da değeri yok.');
      return measure;
    });
    return finish(buildMeasureComponentData(id.tur, entries, { baslik: entry.baslik, cizim: entry.cizim, measures, savedDrawing }), 'sunucu');
  }
  const original = draftComponents.get(kaynak.bilesen);
  if (!original) throw new ReportLayoutError('Taslak bileşeni bulunamadı.');
  const veri = convertComponentData(original, id.tur, {
    savedDrawing,
    labels: conversionLabels?.get(original.kimlik), axis: measures?.values().next().value?.eksen, cizim: entry.cizim, baslik: entry.baslik });
  return finish(veri, original.sahip);
}

/** Yöneticinin boyut tercihi grafiğe sunum alanı olarak taşınır; tercih yoksa alan yazılmaz ("Otomatik"). */
function withChartSize(veri, type, entry) {
  if (type !== 'grafik' || !entry.boyut) return veri;
  return { ...veri, boyut: entry.boyut };
}

// ------------------------------------------------------------------ Klavye ve sürükleme için adımlar

/** Bölüm için geçerli bütün konumlar (liste içi sınırlar hariç), artan sırayla. */
export function validLayoutPositions(blocks) {
  const out = [];
  for (let position = 0; position <= blocks.length; position += 1) {
    if (richTextLayoutPositionValid(blocks, position)) out.push(position);
  }
  return out;
}

/** Verilen konumu, liste içine düşüyorsa listenin sonuna taşıyarak geçerli konuma çevirir. */
export function normalizeLayoutPosition(blocks, position) {
  const bounded = Math.max(0, Math.min(blocks.length, Number.isSafeInteger(position) ? position : blocks.length));
  for (let candidate = bounded; candidate <= blocks.length; candidate += 1) {
    if (richTextLayoutPositionValid(blocks, candidate)) return candidate;
  }
  return blocks.length;
}

/**
 * Bileşeni görsel olarak bir adım yukarı (`-1`) ya da aşağı (`+1`) taşır: önce aynı konumdaki komşu bileşenle yer
 * değiştirir, sonra bir anlatı sınırı atlar. Bölüm sınırında `null` döner. Sürükle-bırak, düğmeler ve klavye aynı
 * `placeLayoutEntry` işlemini kullanır.
 */
export function stepLayoutEntry(entries, kimlik, delta, blocks) {
  const target = entries.find((entry) => entry.kimlik === kimlik);
  if (!target) return null;
  const others = entries.filter((entry) => entry.kimlik !== kimlik);
  const gaps = [];
  for (const position of validLayoutPositions(blocks)) {
    const count = others.filter((entry) => entry.konum === position).length;
    for (let index = 0; index <= count; index += 1) gaps.push([position, index]);
  }
  const before = others.filter((entry) => entry.konum === target.konum && entries.indexOf(entry) < entries.indexOf(target)).length;
  const current = gaps.findIndex(([position, index]) => position === target.konum && index === before);
  if (current < 0 || Math.abs(delta) !== 1) return null;
  for (let i = current + delta; gaps[i]; i += delta) {
    const next = placeLayoutEntry(entries, kimlik, ...gaps[i]);
    if (layoutHeadingsValid(next, blocks)) return next;
  }
  return null;
}

/** Bileşeni `konum`a, aynı konumdaki bileşenler arasında `index` sırasına yerleştirir (artmayan sıra korunur). */
export function placeLayoutEntry(entries, kimlik, konum, index = Infinity) {
  const target = entries.find((entry) => entry.kimlik === kimlik);
  if (!target) return entries;
  if (entries.filter((entry) => entry.kimlik === kimlik).length > 1) {
    throw new ReportLayoutError('Bileşen kimliği zaten kullanımda.');
  }
  const others = entries.filter((entry) => entry.kimlik !== kimlik);
  const moved = { ...target, konum };
  const out = [];
  let seen = 0;
  let placed = false;
  for (const entry of others) {
    if (!placed && (entry.konum > konum || (entry.konum === konum && seen >= index))) {
      out.push(moved);
      placed = true;
    }
    if (entry.konum === konum) seen += 1;
    out.push(entry);
  }
  if (!placed) out.push(moved);
  return out;
}

export function insertLayoutEntry(entries, entry, blocks, position, cursor = null) {
  const next = [...entries, entry];
  const heading = parseRichTextLayoutId(entry.kimlik)?.tur === 'alt_baslik';
  const at = normalizeLayoutPosition(blocks, position);
  const peers = entries.filter((item) => item.konum === at);
  const side = (item) => cursor?.positions?.get(item.kimlik) ?? cursor?.pos;
  const first = cursor ? peers.filter((item) => side(item) < cursor.pos).length : 0;
  const last = cursor ? peers.filter((item) => side(item) <= cursor.pos).length : peers.length;
  for (let i = last; i >= first; i -= 1) {
    const placed = placeLayoutEntry(next, entry.kimlik, at, i);
    if (layoutHeadingsValid(placed, blocks)) return placed;
  }
  if (heading && position == null) {
    for (const boundary of validLayoutPositions(blocks).reverse().slice(1)) {
      const placed = insertLayoutEntry(entries, entry, blocks, boundary);
      if (placed) return placed;
    }
  }
  return null;
}

const layoutHeading = (entry) => parseRichTextLayoutId(entry.kimlik)?.tur === 'alt_baslik';

// Sağdan sola giderken başlığın ardından içerik için bir tam blok veya liste ayır.
// Sıradaki başlık sola kayarsa aynı sınırdaki önceki bileşen onun önünde kalır.
function orderedReplacement(entries, blocks, start, end, positionOf) {
  let right = end;
  let needsContent = end === blocks.length || blocks[end]?.tur === 'alt_baslik';
  return [...entries].reverse().map((entry) => {
    const target = positionOf(entry);
    if (target == null || target < start || target > end) return entry;
    const heading = layoutHeading(entry);
    let konum = Math.min(right, target);
    if (heading && needsContent && konum === right) konum = Math.max(start, right - 1);
    if (heading) {
      while (konum > start && !richTextLayoutPositionValid(blocks, konum)) konum -= 1;
    } else konum = Math.min(right, normalizeLayoutPosition(blocks, konum));
    right = konum;
    needsContent = heading;
    return konum === entry.konum ? entry : { ...entry, konum };
  }).reverse();
}

/** Bölüm yenilenince bileşenler sırayla sona, son başlıklar ise geçerli anlatı sınırlarına taşınır. */
export function layoutAfterNarrativeReplace(entries, blocks) {
  return orderedReplacement(entries, blocks, 0, blocks.length, () => blocks.length);
}

/** Ayırıcıları sıkıştır, değişmeyen sınırları kaydır ve yalnızca değişimle kesişen yerleşimi düzenle. */
export function layoutAfterBlockRangeReplace(entries, { ilk, son }, count, blocks) {
  const kept = new Set();
  const canonical = compactRichTextBlocks(blocks, (block) => kept.add(block));
  const positions = [0];
  for (const block of blocks) positions.push(positions.at(-1) + Number(kept.has(block)));
  const delta = count - (son - ilk + 1);
  let start = positions[ilk];
  while (start > 0 && !richTextLayoutPositionValid(canonical, start)) start -= 1;
  const end = normalizeLayoutPosition(canonical, positions[ilk + count]);
  let inside = ilk;
  const shifted = entries.map((entry) => {
    if (!Number.isSafeInteger(entry.konum)) return entry;
    // Aralık içindeki başlıkların ayrı sınırlarını olabildiğince koru.
    if (entry.konum > ilk && entry.konum <= son && layoutHeading(entry)) inside = Math.min(entry.konum, ilk + count - 1);
    const index = entry.konum <= ilk ? entry.konum : entry.konum > son ? entry.konum + delta : inside;
    const konum = positions[index];
    return konum === entry.konum ? entry : { ...entry, konum };
  });
  // Bitişik listeler birleşirse dışarıdaki başlığı yeni metnin önüne taşımak kapsamı değiştirir.
  if (entries.some((entry, i) => (entry.konum > son || entry.konum === ilk)
    && layoutHeading(entry) && !richTextLayoutPositionValid(canonical, shifted[i].konum))) return null;
  const mapped = orderedReplacement(shifted, canonical, start, end, (entry) => entry.konum);
  // Sola sığmayan ardışık başlıkları ilk ayrı sınıra aç. Aralık dışındaki başlıklar sabittir.
  const first = positions[ilk];
  const last = positions[ilk + count];
  let left = start;
  for (let i = 0; i < mapped.length; i += 1) {
    const entry = mapped[i];
    if (!Number.isSafeInteger(entry.konum) || entries[i].konum < ilk) continue;
    if (entries[i].konum > son) {
      if (layoutHeading(entry) && entry.konum !== shifted[i].konum) return null;
      if (entry.konum < left) return null;
      continue;
    }
    const heading = layoutHeading(entry);
    // Olağan bileşen birleşen listenin sonuna gidebilir. Başlık seçilmeyen listeyi sahiplenemez.
    left = normalizeLayoutPosition(canonical, Math.max(entry.konum, left, heading ? first : start));
    if (heading) {
      const previous = mapped[i - 1];
      const followsHeading = previous?.konum === left ? layoutHeading(previous) : canonical[left - 1]?.tur === 'alt_baslik';
      if (followsHeading) left = normalizeLayoutPosition(canonical, left + 1);
    }
    if (left > (heading ? last : end) || (heading && left === last && start < first)) return null;
    if (left !== entry.konum) mapped[i] = { ...entry, konum: left };
  }
  return mapped;
}
