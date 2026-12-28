import { isEvidenceId } from './evidenceContract.js';
import { isIsoDay } from './isoDay.js';

/**
 * Kanıta dayalı yanıttaki grafik sözleşmesi — sunucu ile tarayıcının ORTAK, saf kuralları.
 *
 * Grafiği model ÇİZMEZ ve verisini yazmaz: sunucu doğrulanmış bir satır kümesinin sayısal sütunundan
 * kapalı biçimli bir tanım kurar, model yalnızca sunucunun sunduğu adaylardan birini seçebilir. Tanım
 * yanıt metninde `rota-chart` çitli bloğu olarak saklanır; tarayıcı onu yeniden doğrular ve yalnızca
 * yanıtın kendi kanıtlarına bağlıysa uygulamanın kendi bileşeniyle çizer. HTML, SVG, betik, renk,
 * bağlantı ya da kitaplık yapılandırması taşınmaz.
 */

// Açık sayısının içinde yer alan gecikmiş görevler ikinci kez toplanmaz.
export function openTaskParts(open, overdue) {
  if (![open, overdue].every(Number.isSafeInteger) || overdue < 0 || overdue > open) return null;
  return [overdue, open - overdue];
}

export const ANSWER_CHART_FENCE = 'rota-chart';
/**
 * Kapalı görselleştirme dilbilgisi (Aşama 4E): her tür kanıt biçimiyle belirlenir, model yalnızca sunucunun
 * sunduğu adaylardan seçer. bar = kategorik karşılaştırma; donut = küçük ve tam dağılım; line = zaman dizisi
 * (sıralı dönemler); stacked = kategori × bölüm (birbirini dışlayan ve toplamı veren bölümler); kpi = başlık
 * ölçüleri (kart); timeline = yaklaşan tarihler (sıralı kayıt/tarih). Çok ölçülü türler aynı satırların ortak serilerini kullanır.
 */
export const PERCENT_STACK_TYPES = Object.freeze(['percentStacked', 'percentColumn']);
export const BURN_TYPES = Object.freeze(['burndown', 'burnup']);
export const STACK_TYPES = Object.freeze(['stacked', 'stackedColumn', ...PERCENT_STACK_TYPES]);
export const MATRIX_TYPES = Object.freeze([...STACK_TYPES, 'heatmap', 'scatter', 'bubble', 'multiLine', 'area', ...BURN_TYPES]);
export const ANSWER_CHART_TYPES = Object.freeze(['bar', 'column', 'pie', 'donut', 'line', ...MATRIX_TYPES, 'kpi', 'timeline', 'gantt', 'milestone']);

/** Okuma ihtiyacı aynıdır. Sunum türü planda, geçmişte ve çizimde ayrı kalır. */
export function chartFamily(type) {
  if (STACK_TYPES.includes(type)) return 'stacked';
  if (['area', 'multiLine'].includes(type)) return 'line';
  if (type === 'pie') return 'donut';
  if (type === 'column') return 'bar';
  return type;
}
export const ANSWER_CHART_UNITS = Object.freeze(['count', 'days', 'hours', 'percent', 'number']);
export const ANSWER_CHART_LIMITS = Object.freeze({
  minItems: 2,
  maxBarItems: 12,
  maxDonutItems: 6,
  maxLineItems: 24,
  maxStackedItems: 10,
  maxSeries: 3,
  maxKpiItems: 6,
  maxTimelineItems: 10,
  maxTitleChars: 80,
  maxLabelChars: 80,
  maxEvidence: 4,
  maxValue: 1e12,
  maxSpecChars: 4096
});

const SPEC_KEYS = ['version', 'type', 'locale', 'title', 'unit', 'evidence', 'items'];
const UNSAFE_TEXT = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

/** Üretici ve doğrulayıcı aynı metin güvenliği sözleşmesini kullanır. */
export function answerChartLabel(value, max = ANSWER_CHART_LIMITS.maxLabelChars) {
  const text = String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').replace(new RegExp(UNSAFE_TEXT.source, 'g'), '').replace(/ +/g, ' ').trim() || '—';
  if (text.length <= max) return text;
  let end = Math.max(0, max - 1);
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

function exactKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const present = Object.keys(value);
  return present.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function boundedText(value, max) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max && !UNSAFE_TEXT.test(value);
}

/** Bir dizinin uzunluğu bir kez okunur; seyrek ya da sınırsız dizi kabul edilmez. */
function denseArray(value, min, max) {
  if (!Array.isArray(value)) return null;
  const length = value.length;
  if (!Number.isSafeInteger(length) || length < min || length > max) return null;
  const copy = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) return null;
    copy.push(value[index]);
  }
  return copy;
}

function amountOf(amount, unit) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > ANSWER_CHART_LIMITS.maxValue) return null;
  if (unit === 'count' && !Number.isSafeInteger(amount)) return null;
  return amount;
}

const ITEM_LIMITS = Object.freeze({ bar: 'maxBarItems', donut: 'maxDonutItems', kpi: 'maxKpiItems', timeline: 'maxTimelineItems' });

/** Aday ve doğrulayıcı aynı öğe sınırını uygular. */
export function answerChartItemLimit(type) {
  if (['gantt', 'milestone'].includes(type)) return ANSWER_CHART_LIMITS.maxTimelineItems;
  if (BURN_TYPES.includes(type) || chartFamily(type) === 'line') return ANSWER_CHART_LIMITS.maxLineItems;
  if (MATRIX_TYPES.includes(type)) return ANSWER_CHART_LIMITS.maxStackedItems;
  return ANSWER_CHART_LIMITS[ITEM_LIMITS[chartFamily(type)]];
}

/** Türün kapalı öğe biçimi; uymuyorsa `null`. */
function normalizeItem(type, item, spec, seriesCount) {
  if (type === 'gantt') {
    if (!exactKeys(item, ['label', 'start', 'date']) || !boundedText(item.label, ANSWER_CHART_LIMITS.maxLabelChars)
      || !isIsoDay(item.start) || !isIsoDay(item.date) || item.start > item.date) return null;
    return Object.freeze({ label: item.label, start: item.start, date: item.date });
  }
  if (MATRIX_TYPES.includes(type)) {
    if (!exactKeys(item, ['label', 'values']) || !boundedText(item.label, ANSWER_CHART_LIMITS.maxLabelChars)) return null;
    const values = denseArray(item.values, seriesCount, seriesCount);
    if (!values) return null;
    const amounts = values.map((value) => amountOf(value, spec.unit));
    return amounts.some((value) => value == null) ? null : Object.freeze({ label: item.label, values: Object.freeze(amounts) });
  }
  if (type === 'kpi') {
    if (!exactKeys(item, ['label', 'value', 'unit']) || !boundedText(item.label, ANSWER_CHART_LIMITS.maxLabelChars) || !ANSWER_CHART_UNITS.includes(item.unit)) return null;
    const amount = amountOf(item.value, item.unit);
    return amount == null ? null : Object.freeze({ label: item.label, value: amount, unit: item.unit });
  }
  if (type === 'timeline' || type === 'milestone') {
    if (!exactKeys(item, ['label', 'date']) || !boundedText(item.label, ANSWER_CHART_LIMITS.maxLabelChars) || !isIsoDay(item.date)) return null;
    return Object.freeze({ label: item.label, date: item.date });
  }
  if (!exactKeys(item, ['label', 'value']) || !boundedText(item.label, ANSWER_CHART_LIMITS.maxLabelChars)) return null;
  const amount = amountOf(item.value, spec.unit);
  return amount == null ? null : Object.freeze({ label: item.label, value: amount });
}

/** Kapalı biçimli grafik tanımı; uymuyorsa `null`. Dönen değer donmuş kopyadır. */
export function normalizeAnswerChart(value) {
  try {
    const type = value?.type;
    if (!ANSWER_CHART_TYPES.includes(type)) return null;
    if (!exactKeys(value, MATRIX_TYPES.includes(type) ? [...SPEC_KEYS, 'series'] : SPEC_KEYS) || value.version !== 1) return null;
    if (!ANSWER_CHART_UNITS.includes(value.unit) || !['tr', 'en'].includes(value.locale)) return null;
    if (!boundedText(value.title, ANSWER_CHART_LIMITS.maxTitleChars)) return null;
    const evidence = denseArray(value.evidence, 1, ANSWER_CHART_LIMITS.maxEvidence);
    if (!evidence || !evidence.every(isEvidenceId) || new Set(evidence).size !== evidence.length) return null;
    let series = null;
    if (MATRIX_TYPES.includes(type)) {
      series = denseArray(value.series, type === 'area' ? 1 : 2, ANSWER_CHART_LIMITS.maxSeries);
      if (!series || !series.every((label) => boundedText(label, ANSWER_CHART_LIMITS.maxLabelChars)) || new Set(series).size !== series.length) return null;
    }
    if ((type === 'scatter' || BURN_TYPES.includes(type)) && series.length !== 2 || type === 'bubble' && series.length !== 3) return null;
    if (series && !STACK_TYPES.includes(type) && value.unit !== 'count') return null;
    const singleton = ['gantt', 'milestone', 'pie'].includes(type) || BURN_TYPES.includes(type) || PERCENT_STACK_TYPES.includes(type);
    const items = denseArray(value.items, singleton ? 1 : ANSWER_CHART_LIMITS.minItems, answerChartItemLimit(type));
    if (!items) return null;
    const normalized = [];
    for (const item of items) {
      const next = normalizeItem(type, item, value, series?.length || 0);
      if (!next) return null;
      normalized.push(next);
    }
    // Boş satırlar sayılarıyla korunur, ancak grafik için en az bir dağılım gerekir.
    if (PERCENT_STACK_TYPES.includes(type) && !normalized.some(item => item.values.some(Boolean))) return null;
    if (type === 'bubble' && !normalized.some(item => item.values[2])) return null;
    if (['multiLine', 'area'].includes(type) && normalized.length < 3) return null;
    if (BURN_TYPES.includes(type) && normalized.some((item, i) => !isIsoDay(item.label)
      || i > 0 && (normalized[i - 1].label >= item.label || item.values.some((v, j) => type === 'burnup'
        ? v < normalized[i - 1].values[j] : v > normalized[i - 1].values[j])))) return null;
    if (chartFamily(type) === 'donut' && !normalized.some((item) => item.value > 0)) return null;
    // Zaman çizelgesi tarih sırasındadır (sunucu sıralar; bozuk sıra bir başka anlam taşıyamaz).
    if (['timeline', 'milestone'].includes(type) && normalized.some((item, index) => index && item.date < normalized[index - 1].date)) return null;
    return Object.freeze({ version: 1, type, locale: value.locale, title: value.title, unit: value.unit, evidence: Object.freeze([...evidence]),
      ...(series ? { series: Object.freeze([...series]) } : {}), items: Object.freeze(normalized) });
  } catch {
    // Okunurken fırlayan erişimci (getter/Proxy) doğrulamadan kaçamaz.
    return null;
  }
}

/** Çitli bloğun gövdesi → doğrulanmış tanım ya da `null`. */
export function parseAnswerChart(text) {
  if (typeof text !== 'string' || text.length > ANSWER_CHART_LIMITS.maxSpecChars) return null;
  try {
    return normalizeAnswerChart(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Yanıta yazılacak çitli blok. JSON tek satırdır: çit içinde satır başlayamaz, dolayısıyla etiket metni
 * bloğu erken kapatamaz.
 */
export function answerChartFence(spec) {
  const normalized = normalizeAnswerChart(spec);
  if (!normalized) return null;
  const body = JSON.stringify(normalized);
  return body.length <= ANSWER_CHART_LIMITS.maxSpecChars ? `\`\`\`${ANSWER_CHART_FENCE}\n${body}\n\`\`\`` : null;
}

const numberFormats = new Map();
const dateFormats = new Map();

/** Sayının yerel yazımı ve birimi; grafik etiketi ve kopyalanan metin aynı biçimi kullanır. */
export function answerChartValue(value, unit, locale = 'tr', share = false) {
  // Ölçümde hassasiyet korunur. Türetilmiş payda yuvarlamayı ayrıca sınırla.
  const precision = !share ? { maximumSignificantDigits: 15, notation: value !== 0 && Math.abs(value) < 0.000001 ? 'scientific' : 'standard' }
    : value !== 0 && Math.abs(value) < 0.01 ? { maximumSignificantDigits: 3, notation: Math.abs(value) < 0.000001 ? 'scientific' : 'standard' } : { maximumFractionDigits: 2 };
  const language = locale === 'en' ? 'en-US' : 'tr-TR';
  const key = `${language}|${share}|${precision.notation || 'fixed'}|${unit === 'days'}`;
  if (!numberFormats.has(key)) numberFormats.set(key, new Intl.NumberFormat(language, unit === 'days'
    ? { ...precision, style: 'unit', unit: 'day', unitDisplay: 'long' } : precision));
  const number = numberFormats.get(key).format(value);
  if (unit === 'percent') return locale === 'en' ? `${number}%` : `%${number}`;
  if (unit === 'hours') return `${number} ${locale === 'en' ? 'h' : 'sa'}`;
  return number;
}

/** Takvim gününün yerel yazımı (zaman çizelgesi; saat dilimi kaydırması yoktur). */
export function answerChartDate(day, locale = 'tr') {
  const language = locale === 'en' ? 'en-GB' : 'tr-TR';
  if (!dateFormats.has(language)) dateFormats.set(language, new Intl.DateTimeFormat(language, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }));
  return dateFormats.get(language).format(new Date(`${day}T00:00:00Z`));
}

/** Yuvarlama ile tam pay izlenimi oluşmasın. */
export function answerChartShare(ratio, locale) {
  const text = answerChartValue(ratio * 100, 'percent', locale, true);
  return ratio < 1 && text === (locale === 'en' ? '100%' : '%100') ? `<${text}` : text;
}

/** İpucu, erişilebilir satır ve düz metinde aynı tarih ve paylar yer alır. */
export function answerChartSeriesRow({ type, unit, locale }, item) {
  const label = BURN_TYPES.includes(type) ? answerChartDate(item.label, locale) : item.label;
  const total = PERCENT_STACK_TYPES.includes(type) ? item.values.reduce((sum, value) => sum + value, 0) : null;
  const values = item.values.map(value => {
    const text = answerChartValue(value, unit, locale);
    if (total === null) return text;
    return `${text} (${total > 0 ? answerChartShare(value / total, locale) : '—'})`;
  });
  return Object.freeze({ label, values });
}

const CHART_ROWS = {
  kpi: (item, { locale }) => [item.label, answerChartValue(item.value, item.unit, locale)],
  gantt: (item, { locale }) => [item.label, `${answerChartDate(item.start, locale)} – ${answerChartDate(item.date, locale)}`],
  timeline: (item, { locale }) => [answerChartDate(item.date, locale), item.label],
  milestone: (item, { locale }) => [answerChartDate(item.date, locale), item.label]
};

/** Grafiğin verisi satır satır; sütun adları yalnızca dizili grafikte vardır. Geçersiz tanımda `null`. */
export function answerChartRows(spec) {
  const normalized = normalizeAnswerChart(spec);
  if (!normalized) return null;
  const { title, series, items, type, unit, locale } = normalized;
  if (series) {
    const totals = PERCENT_STACK_TYPES.includes(type);
    const header = ['', ...series];
    if (totals) header.push(locale === 'en' ? 'Total' : 'Toplam');
    return { title, header, rows: items.map((item) => {
      const row = answerChartSeriesRow(normalized, item);
      const cells = [row.label, ...row.values];
      if (totals) cells.push(answerChartValue(item.values.reduce((sum, value) => sum + value, 0), unit, locale));
      return cells;
    }) };
  }
  if (chartFamily(type) === 'donut') {
    const total = items.reduce((sum, item) => sum + item.value, 0);
    const rows = items.map(item => [item.label, answerChartValue(item.value, unit, locale), answerChartShare(item.value / total, locale)]);
    if (type === 'donut') rows.push([locale === 'en' ? 'Total' : 'Toplam', answerChartValue(total, unit, locale), '']);
    return { title, header: locale === 'en' ? ['', 'Value', 'Share'] : ['', 'Değer', 'Pay'], rows };
  }
  const row = CHART_ROWS[type] || ((item) => [item.label, answerChartValue(item.value, unit, locale)]);
  return { title, header: null, rows: items.map((item) => row(item, normalized)) };
}

/** Grafiğin düz metin karşılığı (kopyalama ve erişilebilir özet). */
export function answerChartText(spec) {
  const data = answerChartRows(spec);
  if (!data) return '';
  return [data.title, ...[...(data.header ? [data.header] : []), ...data.rows].map((row) => row.join('\t'))].join('\n');
}
