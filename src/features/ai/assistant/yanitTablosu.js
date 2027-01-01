import { ASSIGNEE_NAMES, FACT_LABELS, namedKey, NOTE_NAMES, ROW_NOUNS, SERIES_HEADS, SOURCE_NAMES, TASK_PRIORITY_NAMES, TASK_STATUS_NAMES } from '../../../domain/ai/answerLabels.js';
import { ANSWER_CHART_LIMITS, answerChartDate, answerChartItemLimit, answerChartLabel, answerChartValue, normalizeAnswerChart, openTaskParts } from '../../../domain/ai/answerChart.js';
import { isIsoDay } from '../../../domain/ai/isoDay.js';
import { inlineText } from './assistantMarkdown.js';

/**
 * Kanıtlı yanıttaki tablonun okunması — saf, tarayıcıdan bağımsız.
 *
 * Tabloyu sunucu doğrulanmış olgulardan yazar. Sütun başlıkları sunucunun ortak sözlüğündeki adlarla tam eşitlikle
 * tanınır; hücre yalnızca okunan değer aynı biçimleyiciyle yeniden yazıldığında aynı metni veriyorsa sayı ya da
 * tarihtir. Veri eklenmez, eksik hücre sıfır sayılmaz, sorunun ya da yanıtın metninde sözcük aranmaz. Grafik görünümü
 * aynı hücrelerden kurulur, tablonun kendi kaynağına bağlanır ve sunucunun grafikleriyle aynı sözleşmeden
 * (`normalizeAnswerChart`) geçer. Uymayan görünüm hiç sunulmaz.
 */

const EMPTY = '—';
/** Alt alta uzayan görünümlerin (çubuk, ısı, nokta, takvim) satır sınırı; yan yana sıkışan sütunların sınırı ayrıdır. */
const MAX_CHART_ROWS = 24;
const MAX_COLUMN_ROWS = 12;
/** Bu kadar satırdan sonra noktalar bir ilişkiyi, daha azında yalnızca birkaç değeri gösterir. */
const MIN_POINTS = 4;

/** Satır koleksiyonlarının çizim türü; diğerleri `other`. */
const ROW_KINDS = Object.freeze({
  tasks: 'task', mostSlipped: 'task', mostConnected: 'task', predecessors: 'task', successors: 'task', atRisk: 'task', people: 'person', projects: 'project', matches: 'project',
  groups: 'group', series: 'period', date_week: 'period', week: 'period', due_horizon: 'period', date_month: 'month', month: 'month'
});

/** Birbirini dışlayan görev durumları ve onları kapsayan toplam; sözlüğün alanlarıyla. */
const MEASURES = Object.freeze({
  open: 'open', openTasks: 'open', openTaskCount: 'open', overdue: 'overdue', todo: 'todo', inProgress: 'progress', done: 'done'
});
const COLUMN_FIELDS = Object.freeze({ overdueDays: 'late', lead: 'people', status: 'status', priority: 'priority' });
// Ortak renk ve eksen ölçeği yalnız sözlükten birimi doğrulanabilen sayımlarda kullanılır.
const TASK_COUNTS = [...Object.keys(MEASURES), 'tasks', 'taskCount', 'directTasks', 'subtreeTasks', 'subtreeOpen', 'subtreeOverdue',
  'dueToday', 'dueNext7Days', 'openWithoutTargetFinish', 'doneWithoutActualFinish', 'milestonesOpen', 'undatedDone',
  'unassignedOpenTasks', 'unrepresentedOpenTasks', 'cleanOpenTaskCount', 'tasksWithPlannedHours', 'tasksWithValue', 'tasksWithoutValue',
  'tasksWithPredecessor', 'tasksWithSuccessor', 'tasksWithoutAnyDependency', 'snapshotTasks', 'compared', 'finishSlipped', 'finishEarlier',
  'finishUnchanged', 'missingDates', 'removedSinceBaseline', 'addedSinceBaseline', 'startSlipped', 'missingTasks',
  'completedTasks', 'createdTasks', 'deletedTasks', 'updatedTasks', 'reopenedTasks'];
const EVENT_COUNTS = ['events', 'activityEventCount', 'completionEvents', 'creationEvents'];
const PERCENT_FIELDS = Object.freeze(['progressPercent', 'completionRatePercent', 'lateProbabilityPercent']);

const WORDS = Object.freeze({
  tr: { otherOpen: 'Diğer açık görev', breakdown: 'Görev dağılımı' },
  en: { otherOpen: 'Other open tasks', breakdown: 'Task breakdown' }
});

/* ── Hücrelerin değeri ───────────────────────────────────────── */

const LOCALES = ['tr', 'en'];
const monthNames = (locale) => Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month, 1))));
const MONTHS = { tr: monthNames('tr-TR'), en: monthNames('en-US') };
const twoDigits = (value) => String(value).padStart(2, '0');

/** `5 Aralık 2026` → `2026-12-05`. Gün, aynı biçimleyiciyle yazıldığında aynı metni vermiyorsa tarih değildir. */
export function isoDate(text, locale = 'tr') {
  const [day, name, year] = text.split(' ');
  const month = MONTHS[locale].indexOf(name);
  if (month < 0 || !year) return null;
  const date = `${year}-${twoDigits(month + 1)}-${twoDigits(day)}`;
  return !isIsoDay(date) || answerChartDate(date, locale) !== text ? null : date;
}

/** `Nisan 2026` → ayların ortak sırası; ay değilse `null`. */
function monthOrder(text, locale) {
  const [name, year, ...rest] = text.split(' ');
  const month = MONTHS[locale].indexOf(name);
  return month < 0 || rest.length || !Number.isSafeInteger(Number(year)) ? null : Number(year) * 12 + month;
}

const digitsOf = (text) => Number([...text].filter((sign) => sign >= '0' && sign <= '9').join(''));

/** Biçimleyicinin aynı metni yazdığı ilk aday; yoksa `null`. */
const writtenAs = (text, candidates, write) => candidates.find((value) => write(value) === text) ?? null;

/** Tam sayı. Ondalık ya da birimli değer sayılmaz. */
const wholeNumber = (text, locale) => writtenAs(text, [digitsOf(text)], (value) => answerChartValue(value, 'count', locale));

/** Sınır değer (`>%99,99`): kesin sayı değildir. */
const isBound = (cell) => cell.startsWith('>') || cell.startsWith('<');

/** Oran: `%40`, `%12,5`; sınır değer sınırın kendisiyle okunur. */
function percentNumber(cell, locale) {
  const text = isBound(cell) ? cell.slice(1) : cell;
  const digits = digitsOf(text);
  return writtenAs(text, [digits, digits / 10, digits / 100], (value) => answerChartValue(value, 'percent', locale));
}

const READERS = { late: wholeNumber, count: wholeNumber, percent: percentNumber, date: isoDate };

/** Boş olmayan her hücre bu okuyucuyla okunuyorsa sütun o türdendir. */
function readable(cells, reader, locale) {
  const filled = cells.filter((text) => text !== EMPTY);
  return filled.length > 0 && filled.every((text) => reader(text, locale) !== null);
}

/* ── Başlıklar ───────────────────────────────────────────────── */

const HEADS = { ...ROW_NOUNS, ...SERIES_HEADS };
const NAMES = [HEADS, FACT_LABELS, ASSIGNEE_NAMES];

/** Tablonun dili: sözlükte bulunan ilk başlığın yazımı. */
function tableLocale(labels) {
  for (const label of labels) {
    for (const names of NAMES) {
      const key = namedKey(names, label);
      if (key) return LOCALES[names[key].indexOf(label)];
    }
  }
  return 'tr';
}

function columnKind(label, cells, locale) {
  if (namedKey(ASSIGNEE_NAMES, label)) return 'people';
  const known = namedKey(FACT_LABELS, label, Object.keys(COLUMN_FIELDS));
  if (known) return COLUMN_FIELDS[known];
  if (namedKey(FACT_LABELS, label, ['targetFinish', 'plannedStart', 'plannedFinish', 'actualStart', 'actualFinish', 'baselineFinish', 'occurrenceDate', 'date', 'calendarDate'])) {
    return readable(cells, isoDate, locale) ? 'date' : 'text';
  }
  const field = label.split(' / ')[0];
  if (namedKey(FACT_LABELS, field, ['code', 'title', 'name', 'description', 'keyword', 'label', 'jobTitle', 'project', 'unit', 'directorate', 'department', 'organization',
    'requesterMessage', 'decisionMessage', 'message', 'note', 'changes', 'actor', 'requester', 'decisionOwner', 'guidance'])) return 'text';
  if (namedKey(FACT_LABELS, label, PERCENT_FIELDS) && readable(cells, percentNumber, locale)) return 'percent';
  return readable(cells, wholeNumber, locale) ? 'count' : 'text';
}

const measureOf = (label) => MEASURES[namedKey(FACT_LABELS, label, Object.keys(MEASURES))] ?? null;

/** Satır adı ve bağlamı: görevde `kod · proje`, kişide birim ikinci satırdadır. */
function splitName(text, kind) {
  const parts = text.split(' · ');
  const tail = kind === 'task' && parts.length > 2 ? 2 : Number(kind === 'person' && parts.length > 1);
  return tail ? { name: parts.slice(0, -tail).join(' · '), detail: parts.slice(-tail).join(' · ') } : { name: text, detail: '' };
}

/** Çözülmüş tablo bloğu → tanınan sütunlar ve satırlar. */
export function readAnswerTable(block) {
  const texts = block.rows.map((row) => block.header.map((_, index) => inlineText(row[index] || []).trim()));
  const [head, ...labels] = block.header.map((cell) => inlineText(cell).trim());
  const locale = tableLocale([head, ...labels]);
  const rowKind = ROW_KINDS[namedKey(HEADS, head)] ?? 'other';
  const columns = labels.map((label, index) => {
    const cells = texts.map((row) => row[index + 1]);
    const kind = columnKind(label, cells, locale);
    const read = READERS[kind] || (() => null);
    return { index: index + 1, label, kind, measure: kind === 'count' ? measureOf(label) : null, texts: cells, values: cells.map((text) => read(text, locale)) };
  });
  return { head, rowKind, columns, locale, rows: texts.map((row) => splitName(row[0], rowKind)) };
}

export const statusId = (text) => namedKey(TASK_STATUS_NAMES, text);
export const priorityId = (text) => namedKey(TASK_PRIORITY_NAMES, text);

/* ── Görünümler ──────────────────────────────────────────────── */

const complete = (column) => column.values.every((value) => value !== null);
/** Grafik sayıyı kesin gösterir; sınır değer taşıyan oran sütunu yalnız tabloda, imiyle okunur. */
const exactRates = (columns) => columns.filter((column) => column.kind === 'percent' && !column.texts.some(isBound));
const anyPositive = (column) => column.values.some((value) => value > 0);

/** Adaş satırlar bağlamlarıyla ayrılır. */
export function rowLabels(rows) {
  return rows.map(({ name, detail }) => answerChartLabel(detail ? `${name} · ${detail}` : name));
}

/** Aynı satırların birbirini dışlayan bölümleri; bölüm olduğu sayılardan doğrulanamıyorsa `null`. */
function partsOf(counts, locale) {
  const by = Object.fromEntries(counts.filter((column) => column.measure).map((column) => [column.measure, column]));
  if (by.open && anyPositive(by.open) && by.overdue && by.open.values.every((open, row) => openTaskParts(open, by.overdue.values[row]))) {
    return {
      title: by.open.label,
      series: [by.overdue.label, WORDS[locale].otherOpen],
      values: by.open.values.map((open, row) => openTaskParts(open, by.overdue.values[row]))
    };
  }
  const states = ['todo', 'progress', 'done'].map((measure) => by[measure]).filter(Boolean);
  if (states.length !== 3 || !states.some(anyPositive)) return null;
  return { title: WORDS[locale].breakdown, series: states.map((column) => column.label), values: states[0].values.map((_, row) => states.map((column) => column.values[row])) };
}

const consecutive = (orders) => orders.length > 2 && orders.every((order, index) => order !== null && (!index || order === orders[index - 1] + 1));

/** Tek ölçünün görünümleri: ardışık aylar çizgidir, aralıklı dönem birleştirilmez. */
function measureForms(table, column) {
  const items = table.labels.map((label, row) => ({ label, value: column.values[row] }));
  const fields = { title: column.label, unit: column.kind === 'count' ? 'count' : 'percent', items };
  const months = table.rowKind === 'month' && consecutive(table.rows.map((row) => monthOrder(row.name, table.locale)));
  return [months ? ['cizgi', 'line', fields] : null, ['cubuk', 'bar', fields], ['sutun', 'column', fields]];
}

/** İki ya da üç sayının aynı satırlardaki karşılaştırması. */
function matrixForms(table, counts) {
  const contextual = { project: 'total', group: 'count' }[table.rowKind];
  const tasks = counts.filter(({ label }) => namedKey(FACT_LABELS, label, TASK_COUNTS) || FACT_LABELS[contextual]?.includes(label));
  const comparable = tasks.length > 1 ? tasks : counts.filter(({ label }) => namedKey(FACT_LABELS, label, EVENT_COUNTS));
  if (comparable.length < 2) return [];
  const fields = (columns) => ({
    title: answerChartLabel(columns.map((column) => column.label).join(' · '), ANSWER_CHART_LIMITS.maxTitleChars), unit: 'count', series: columns.map((column) => column.label),
    items: table.labels.map((label, row) => ({ label, values: columns.map((column) => column.values[row]) }))
  });
  return [
    table.rows.length >= MIN_POINTS ? ['nokta', 'scatter', fields(comparable.slice(0, 2))] : null,
    ['isi', 'heatmap', fields(comparable.slice(0, 3))]
  ];
}

/** Ölçü tablosunun görünümleri. */
function groupForms(table) {
  const counts = table.columns.filter((column) => column.kind === 'count' && complete(column));
  const rates = exactRates(table.columns).filter(complete);
  const measure = [...counts, ...rates].find(anyPositive);
  if (!measure) return [];
  const parts = partsOf(counts, table.locale);
  if (!parts) return [...measureForms(table, measure), ...matrixForms(table, counts)];
  const fields = { title: parts.title, unit: 'count', series: parts.series, items: table.labels.map((label, row) => ({ label, values: parts.values[row] })) };
  return [['cubuk', 'stacked', fields], ['sutun', 'stackedColumn', fields], ...matrixForms(table, counts)];
}

const PLAN_PAIRS = [['plannedStart', 'plannedFinish'], ['actualStart', 'actualFinish']];
const columnOf = (columns, field) => columns.find((column) => FACT_LABELS[field].includes(column.label));

/** Başlangıcı ve bitişi yazılı satırların süresi. */
function planForm(table, dates) {
  const pair = PLAN_PAIRS.map((fields) => fields.map((field) => columnOf(dates, field))).find(([start, finish]) => start && finish);
  if (!pair) return null;
  const items = table.labels.map((label, row) => ({ label, start: pair[0].values[row], date: pair[1].values[row] }));
  return ['zaman', 'gantt', { title: pair.map((column) => column.label).join(' – '), unit: 'number', items }];
}

/** Satırların tarihe göre dizilişi; tablodaki gecikme sütunu varsa izi de çizilir. */
function calendarForm(table, dates, late) {
  const column = columnOf(dates, 'targetFinish') || dates[0];
  if (!column) return null;
  const order = table.rows.map((_, row) => row).sort((a, b) => (column.values[a] < column.values[b] ? -1 : Number(column.values[a] > column.values[b])));
  const items = order.map((row) => ({ label: table.labels[row], date: column.values[row] }));
  return ['takvim', 'milestone', { title: column.label, unit: 'number', items }, {
    rowNumbers: order.some((row, index) => row !== index) ? order.map(row => row + 1) : null,
    late: late && column === columnOf(dates, 'targetFinish') ? order.map(row => late.values[row]) : null
  }];
}

/** Kayıt listesinin görünümleri: tarih ekseni ve tek ölçü. */
function recordForms(table) {
  const dates = table.columns.filter((column) => column.kind === 'date' && complete(column));
  const late = table.columns.find((column) => column.kind === 'late');
  const measure = [late, ...exactRates(table.columns)].find((column) => column && complete(column) && anyPositive(column));
  return [
    calendarForm(table, dates, late), planForm(table, dates),
    measure ? ['cubuk', 'bar', { title: measure.label, unit: measure.kind === 'late' ? 'days' : 'percent', items: table.labels.map((label, row) => ({ label, value: measure.values[row] })) }] : null
  ];
}

/**
 * Görünümün sözleşmeden geçmiş tanımı. Sözleşmenin öğe sınırını aşan satırlar eşit parçalarla denetlenir: sınır
 * gevşemez, her satır aynı kuraldan geçer. Bir parça uymazsa görünüm sunulmaz.
 */
function checkedSpec(spec) {
  const count = spec.items.length;
  const size = Math.ceil(count / Math.ceil(count / answerChartItemLimit(spec.type)));
  const parts = [];
  for (let from = 0; from < count; from += size) parts.push(normalizeAnswerChart({ ...spec, items: spec.items.slice(from, from + size) }));
  return parts.every(Boolean) ? { ...parts[0], items: parts.flatMap((part) => part.items) } : null;
}

/**
 * Tablonun sunabildiği görünümler: `{ id, spec, extra }`. `evidence` tablonun kendi kaynaklarıdır; kaynaksız tablo çizilmez.
 */
export function tableForms(source, evidence) {
  if (!evidence.length || source.rows.length < 2 || source.rows.length > MAX_CHART_ROWS) return [];
  // Hareket kaydının dönem kapsamı hücrelerden doğrulanamaz. Doğrulanmış seriyi sunucu çizer.
  if (['month', 'period'].includes(source.rowKind) && source.columns.some(({ label }) =>
    namedKey(FACT_LABELS, label, EVENT_COUNTS))) return [];
  const table = { ...source, labels: rowLabels(source.rows) };
  if (new Set(table.labels).size !== table.labels.length) return [];
  const records = source.rowKind === 'task' || source.columns.some((column) => column.kind === 'date');
  return (records ? recordForms(table) : groupForms(table))
    .filter((form) => form && (form[0] !== 'sutun' || source.rows.length <= MAX_COLUMN_ROWS))
    .map(([id, type, fields, extra]) => ({ id, extra, spec: checkedSpec({ version: 1, type, locale: table.locale, evidence, ...fields }) }))
    .filter(({ spec }) => spec);
}

/** Ölçü tablosu grafiğiyle açılır; kayıt listesi ve uzun tablo önce okunur, grafiği bir dokunuş uzaktadır. */
export const opensWithChart = ({ rowKind, rows, columns }) => rowKind !== 'task' && rows.length <= MAX_COLUMN_ROWS && !columns.some((column) => column.kind === 'date');

/* ── Yanıtın bölümleri ───────────────────────────────────────── */

const citesOf = (nodes = []) => nodes.flatMap((node) => (node.type === 'cite' ? [node.id] : citesOf(node.children)));
const leading = (block) => (block?.type === 'paragraph' && block.children[0]?.type === 'em' ? inlineText(block.children[0].children) : '');
const isNote = (text) => NOTE_NAMES.some((name) => text.startsWith(`${name} `));

/** Tablonun kendi kaynak satırı: yalnızca atıflardan oluşur. */
const isSourceLine = (block) => SOURCE_NAMES.includes(leading(block)) && citesOf(block.children).length > 0;
/** Tablonun hemen üstündeki eğik satır onun ölçütü ya da başlığıdır. */
const isCriteriaLine = (block) => block?.children?.length === 1 && leading(block) !== '' && !isNote(leading(block));

/**
 * Blokların çizim birimleri: tablo, üstündeki ölçüt ve altındaki kaynak satırıyla tek sayfadır (`sheet`). Diğer bloklar
 * yerinde kalır. Değerler blok sıralarıdır; kalın düğüm numaraları değişmez.
 */
export function answerSections(blocks) {
  const sections = [];
  for (let index = 0; index < blocks.length; index += 1) {
    if (blocks[index].type !== 'table') {
      sections.push({ index });
      continue;
    }
    const criteria = isCriteriaLine(blocks[index - 1]) ? index - 1 : null;
    const source = isSourceLine(blocks[index + 1]) ? index + 1 : null;
    if (criteria !== null) sections.pop();
    sections.push({ index, sheet: true, criteria, source });
    if (source !== null) index = source;
  }
  return sections;
}

/** Kaynak satırının kanıt kimlikleri. */
export const sourceIds = (block) => [...new Set(citesOf(block?.children))];

/** Maddenin tek sayısının metni; madde yalnızca ad ve sayıdan oluşmuyorsa `null`. */
function rankedAmount([paragraph, ...rest]) {
  if (rest.length || paragraph?.type !== 'paragraph') return null;
  const [name, dash, amount, ...tail] = paragraph.children;
  if (name?.type !== 'strong' || dash?.value !== ' — ' || amount?.type !== 'strong') return null;
  return tail.some((node) => node.type === 'strong') ? null : inlineText(amount.children);
}

/**
 * Sıralı ad–sayı listesi (`**Ad** — **5** görev 【R3】`): satırların oranı. Her madde bu biçimde değilse `null`.
 * `charts`: yanıtın çizilen grafikleri; aynı ad ve sayıları gösteren grafik varsa liste düz yazı kalır.
 */
export function rankedList(block, charts = []) {
  if (block.ordered || block.items.length < 3) return null;
  const sources = block.items.map(([paragraph]) => sourceIds(paragraph));
  if (sources.some(ids => ids.length !== 1 || ids[0] !== sources[0][0])) return null;
  const amounts = block.items.map(rankedAmount);
  if (amounts.includes(null)) return null;
  const values = LOCALES.map((locale) => amounts.map((text) => wholeNumber(text, locale))).find((read) => !read.includes(null));
  const max = values ? Math.max(...values) : 0;
  const amountOf = new Map(values?.map((value, index) => [inlineText(block.items[index][0].children[0].children), value]));
  if (amountOf.size === amounts.length && charts.some(({ items, evidence }) =>
    evidence?.length === 1 && evidence[0] === sources[0][0] && items.length === amounts.length
    && new Set(items.map(item => item.label)).size === items.length
    && items.every(({ label, value }) => amountOf.has(label) && amountOf.get(label) === value))) return null;
  return max > 0 ? values.map((value) => value / max) : null;
}
