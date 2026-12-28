import { isIsoDay } from './isoDay.js';
import { ANSWER_CHART_LIMITS, BURN_TYPES, answerChartLabel, openTaskParts } from './answerChart.js';

/** Yığılmış durum grafiğinin başlığı, satırların gruplandığı boyuta göre. */
const STACKED_TITLES = Object.freeze({ project: ['Projelere göre durum', 'Status by project'], assignee: ['Kişilere göre durum', 'Status by person'],
  department: ['Bölümlere göre durum', 'Status by department'], unit: ['Birimlere göre durum', 'Status by unit'] });
/** Durum bölümleri: birbirini dışlar ve birlikte bir bütün verir (açık + tamamlanan = toplam); yığılmış çubuk ancak bunlarla. */
const PARTITIONS = Object.freeze([['tasks.todo', 'tasks.inProgress', 'tasks.done'], ['tasks.open', 'tasks.done'], ['tasks.todo', 'tasks.inProgress'], ['tasks.open', 'tasks.overdue']]);
/** Yapılacak + devam eden ancak nüfus yalnızca açık işlerse tam durum kırılımıdır (tamamlananlar sessizce düşmez). */
const OPEN_ONLY_PARTITION = PARTITIONS[2];
const openOnly = (fact) => {
  const statuses = fact?.semantic?.filters?.statuses;
  return Array.isArray(statuses) && statuses.length === 2 && statuses.includes('todo') && statuses.includes('in_progress');
};
export function chartLabels(rows, locale) {
  // Kısmi takvim kovası grafikte de adıyla görünür; veri toplama tamlığı tam dönem anlamına gelmez.
  rows = rows.map(row => {
    const partial = row.entries.some(({ fact }) => fact.semantic?.group?.partial || fact.semantic?.series?.partial);
    if (!partial) return row;
    return { ...row, title: `${row.title} (${locale === 'en' ? 'partial' : 'kısmi'})` };
  });
  const titles = rows.map((row) => answerChartLabel(row.title));
  const labels = rows.map((row, index) => {
    if (titles.indexOf(titles[index]) === titles.lastIndexOf(titles[index])) return titles[index];
    const code = row.entries.find(({ fact }) => fact.semantic?.row?.projectCode)?.fact.semantic.row.projectCode;
    if (code && !row.entries.some(({ fact }) => fact.semantic?.provenance?.tool === 'rota_task_search')) {
      const prefix = code + ' · ';
      // Kodlu başlıklar kısalınca çakışıyorsa doğrulanmış özgün ada dön.
      return answerChartLabel(row.title.startsWith(prefix) ? row.title.slice(prefix.length) : prefix + row.title);
    }
    const context = Object.values(row.context || {}).filter(Boolean).join(' · ');
    if (!context) return titles[index];
    const max = ANSWER_CHART_LIMITS.maxLabelChars;
    const suffix = answerChartLabel(context, max - 15);
    return `${answerChartLabel(row.title, max - suffix.length - 3)} · ${suffix}`;
  });
  return new Set(labels).size === rows.length ? labels : null;
}

export function monthLabel(key, locale) {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'tr-TR', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(new Date(`${key}-01T00:00:00Z`));
}

// Tekil hücreli sütunları sınıflandır. Bir tarih bütün satırlarda aynı ölçüyü göstermelidir.
function tableColumns({ rows, columns }) {
  const columnsByType = { numeric: new Map(), dates: [] };
  for (const [index, column] of columns.entries()) {
    if (!rows.every(row => row.cells[index]?.length === 1)) continue;
    const first = rows[0].cells[index][0].semantic;
    if (column.numeric && first?.metric) columnsByType.numeric.set(first.metric, index);
    if (first?.valueType === 'date' && rows.every(row => row.cells[index][0].semantic?.metric === first.metric
      && isIsoDay(row.cells[index][0].value))) columnsByType.dates.push(index);
  }
  return columnsByType;
}

function statusChart({ group, described: { rows, columns }, locale, table }, labels, numeric) {
  const partition = PARTITIONS.find(set => set.every(metric => numeric.has(metric))
    && (set !== OPEN_ONLY_PARTITION || rows.every(row => openOnly(row.cells[numeric.get('tasks.todo')][0]))));
  if (!partition) return null;
  const indexes = partition.map(metric => numeric.get(metric));
  for (const [i, index] of indexes.entries()) {
    for (const row of rows) {
      const fact = row.cells[index][0];
      if (!Number.isSafeInteger(fact.value) || fact.value < 0 || fact.semantic?.metric !== partition[i]) return null;
    }
  }
  const groupBy = rows.flatMap(row => row.cells.flat()).find(fact => fact?.semantic?.groupBy)?.semantic.groupBy;
  const titled = STACKED_TITLES[group.tool === 'rota_portfolio_summary' ? 'project' : groupBy] || ['Durum kırılımı', 'Status breakdown'];
  const title = answerChartLabel(titled[locale === 'en' ? 1 : 0], ANSWER_CHART_LIMITS.maxTitleChars);
  const chart = { table, column: indexes[0], columns: indexes, title, unit: 'count', evidenceId: group.evidenceId, types: ['stacked'] };
  if (partition === PARTITIONS[3]) {
    if (group.tool !== 'rota_portfolio_summary' && !(group.tool === 'rota_task_analytics' && groupBy)) return null;
    chart.title = columns[indexes[0]].label;
    chart.series = [columns[indexes[1]].label, locale === 'en' ? 'Other open tasks' : 'Diğer açık görev'];
    chart.stacked = rows.map((row, i) => ({ label: labels[i], values: openTaskParts(...indexes.map(index => row.cells[index][0].value)) }));
    return chart.stacked.every(item => item.values) ? chart : null;
  }
  chart.series = indexes.map(index => answerChartLabel(columns[index].label));
  chart.stacked = rows.map((row, position) => ({ label: labels[position], values: indexes.map(index => row.cells[index][0].value) }));
  return chart;
}

function deadlineTitle(count, latest, locale) {
  const en = locale === 'en';
  if (latest) return en ? `Latest deadlines (${count})` : `En geç terminler (${count})`;
  if (count === 1) return en ? 'Earliest deadline' : 'En erken termin';
  return en ? `Earliest ${count} deadlines` : `En erken ${count} termin`;
}

function timelineChart({ collection, described: { rows, columns }, group, table, complete, nearest, latest, milestone, locale }, labels, deadline, dates) {
  if (!/(^|\.)tasks$/.test(collection)) return null;
  // Kilometre taşının tarihi yalnızca doğrulanmış termindir. Plan tarihleri onun yerini tutmaz.
  if (!complete && (!(nearest || latest) || deadline == null)) return null;
  const index = deadline ?? (!milestone && dates.length === 1 ? dates[0] : null);
  if (index == null) return null;
  const timeline = rows.map((row, position) => ({ label: labels[position], date: row.cells[index][0].value }))
    .sort((left, right) => left.date.localeCompare(right.date));
  const title = complete ? columns[index].label : deadlineTitle(rows.length, latest, locale);
  const chart = { table, column: index, title: answerChartLabel(title, ANSWER_CHART_LIMITS.maxTitleChars),
    unit: 'number', evidenceId: group.evidenceId, types: ['timeline'] };
  chart.timeline = timeline;
  return chart;
}

export function tableCharts(options) {
  const rows = options.described.rows;
  if (!rows.length) return [];
  const columns = tableColumns(options.described);
  const deadline = columns.dates.find(index => rows[0].cells[index][0].semantic.metric === 'task.targetFinish');
  let labels = options.labels;
  if (!labels && deadline != null && (options.milestone || options.nearest || options.latest)) {
    labels = chartLabels(rows.map(row => ({ ...row, context: { date: row.cells[deadline][0].value, ...row.context } })), options.locale);
  }
  if (!labels) return [];
  const status = options.complete && statusChart(options, labels, columns.numeric);
  const timeline = timelineChart(options, labels, deadline, columns.dates);
  return [status, timeline].filter(Boolean);
}

export function taskCountColumn(tool, facts) {
  return ['rota_task_analytics', 'rota_task_search'].includes(tool) && facts.every(fact => /(^|\.)groups\.\d+\.count$/.test(fact.field));
}

export function calendarOrder(rows, positions = [...rows.keys()]) {
  const keys = new Map();
  for (const position of positions) {
    const row = rows[position];
    const semantic = row.entries.find(({ fact }) => fact.semantic?.group || fact.semantic?.series)?.fact.semantic;
    const key = semantic?.group?.key ?? semantic?.series?.key;
    if (typeof key !== 'string' || keys.has(key)) return null;
    keys.set(key, position);
  }
  return [...keys.keys()].sort().map(key => keys.get(key));
}

// Her ölçü sütununda tek birimle, aynı türden ve eksiksiz sayım gerekir.
function countMeasures({ columns }, facts) {
  const measures = [];
  for (const [index, column] of columns.entries()) {
    if (!column.numeric) continue;
    const cells = facts(index);
    const first = cells[0]?.semantic;
    if (!first?.metric || !['tasks', 'events'].includes(first.measure)) continue;
    if (cells.every(f => f?.semantic?.metric === first.metric && f.semantic.measure === first.measure
      && f.semantic.unit === first.unit && Number.isSafeInteger(f.value) && f.value >= 0)) measures.push(index);
  }
  return measures;
}

function seriesColumns(type, tool, temporal, measures, rows) {
  const metric = index => rows[0].cells[index][0].semantic.metric;
  // Toplam hareket sayısı düzenlemeleri de içerir, eksik oluşturma veya tamamlama sayısının yerine geçmez.
  const chosen = temporal && tool === 'rota_activity_search'
    ? ['activity.creationEvents', 'activity.completionEvents'].map(name => measures.find(i => metric(i) === name))
    : measures.slice(0, type === 'scatter' ? 2 : 3);
  if (chosen.includes(undefined) || chosen.length < (type === 'bubble' ? 3 : 2)) return null;
  if (new Set(chosen.map(metric)).size !== chosen.length) return null;
  if (new Set(chosen.map(i => rows[0].cells[i][0].semantic.measure)).size !== 1) return null;
  return chosen;
}

function seriesChart(type, { described: { rows, columns }, locale, group, labels, dated = false, monthly }, order, measures, facts, emit) {
  const temporal = type === 'multiLine' || type === 'area';
  if (temporal && (!dated || !order)) return;
  if (rows.length < (temporal ? 3 : 2)) return;
  const chosen = seriesColumns(type, group.tool, temporal, measures, rows);
  if (!chosen) return;
  const countLabel = locale === 'en' ? 'Task count' : 'Görev sayısı';
  const series = chosen.map(i => answerChartLabel(taskCountColumn(group.tool, facts(i)) ? countLabel : columns[i].label));
  const points = [];
  for (const i of temporal ? order : rows.keys()) {
    const label = monthly ? monthLabel(rows[i].title, locale) : labels[i];
    points.push({ label, values: chosen.map(j => rows[i].cells[j][0].value) });
  }
  const omittedColumns = type === 'heatmap' ? measures.slice(chosen.length) : [];
  const omitted = omittedColumns.map(index => columns[index].label);
  emit(type, { omitted, omittedColumns, column: chosen[0], columns: chosen, title: answerChartLabel(series.join(' · ')), series, stacked: points });
}

function ganttChart({ described: { rows }, labels, locale, ranked, complete }, start, finish, emit) {
  if (start == null || finish == null) return;
  const en = locale === 'en';
  // Aynı adlı görevler doğrulanmış plan aralığıyla ayırt edilebilir. Diğer grafiklerin etiket denetimi değişmez.
  const taskLabels = labels || chartLabels(rows.map(row => ({ ...row, context: {
    start: row.cells[start][0].value, finish: row.cells[finish][0].value,
    deadline: row.entries.find(({ fact }) => fact.semantic?.metric === 'task.targetFinish')?.fact.value, ...row.context
  } })), locale);
  if (taskLabels) emit('gantt', { unit: 'number', title: ranked && !complete ? (en ? `Selected tasks (${rows.length})` : `Seçilen görevler (${rows.length})`) : en ? 'Planned schedule' : 'Planlanan takvim', column: start, columns: [start, finish],
    items: rows.map((row, i) => ({ label: taskLabels[i], start: row.cells[start][0].value, date: row.cells[finish][0].value })) });
}

function burnCharts({ complete, today, locale }, finish, actual, facts, emit) {
  // Sabit ve tam bir kapanmış görev kümesi. Gerçekleşen bitişler olmadan geçmiş durum üretilmez.
  if (!complete || finish == null || actual == null || !isIsoDay(today)) return;
  if (!facts(actual).every(f => f.value <= today && f.semantic.filters?.statuses?.length === 1
    && f.semantic.filters.statuses[0] === 'done')) return;
  const en = locale === 'en';
  const plans = facts(finish).map(f => f.value);
  const dates = facts(actual).map(f => f.value);
  const days = [...new Set([...plans, ...dates])].sort();
  for (const type of BURN_TYPES) {
    const up = type === 'burnup';
    const title = up ? (en ? 'Completed in this set' : 'Bu kümede tamamlanan işler') : (en ? 'Remaining in this set' : 'Bu kümede kalan işler');
    emit(type, { column: finish, columns: [finish, actual], title, series: en ? ['Plan', 'Actual'] : ['Plan', 'Gerçekleşen'],
      stacked: days.filter(day => day <= today).map(label => ({ label, values: [plans, dates].map(list => list.filter(day => up ? day <= label : day > label).length) })) });
  }
}

/** Aynı tablonun doğrulanmış satırlarından, yalnız istenen çok ölçülü biçimler.
 * Hiçbir satır veya boş hücre doldurulmaz. Eksenler sütun adlarını ve tablo sırasını korur. */
export function analyticalCharts(options) {
  const rows = options.described.rows;
  const requested = options.requested;
  const labels = options.labels;
  if ((!options.complete && !options.ranked) || (labels && rows.length !== labels.length) || !rows.length || !requested.length) return [];
  const out = [];
  const base = { table: options.table, evidenceId: options.group.evidenceId, unit: 'count' };
  const facts = index => rows.map(row => row.cells[index]?.length === 1 ? row.cells[index][0] : null);
  const emit = (type, candidate) => {
    if (requested.includes(type)) out.push({ ...base, ...candidate, types: [type] });
  };
  const order = options.dated && options.order === undefined ? calendarOrder(rows) : options.order;
  const measures = countMeasures(options.described, facts);
  for (const type of requested) {
    if (labels && ['heatmap', 'scatter', 'bubble', 'multiLine', 'area'].includes(type)) seriesChart(type, options, order, measures, facts, emit);
  }
  if (options.group.tool !== 'rota_task_search') return out;
  const indices = [...options.described.columns.keys()];
  const dateColumn = name => indices.find(i => facts(i).every(f => f?.semantic?.metric === name && isIsoDay(f.value)));
  const finish = dateColumn('task.plannedFinish');
  ganttChart(options, dateColumn('task.plannedStart'), finish, emit);
  burnCharts(options, finish, dateColumn('task.actualFinish'), facts, emit);
  return out;
}
