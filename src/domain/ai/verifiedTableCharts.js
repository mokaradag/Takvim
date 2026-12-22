import { isIsoDay } from './isoDay.js';
import { ANSWER_CHART_LIMITS, BURN_TYPES, answerChartLabel } from './answerChart.js';

/** Yığılmış durum grafiğinin başlığı, satırların gruplandığı boyuta göre. */
const STACKED_TITLES = Object.freeze({ project: ['Projelere göre durum', 'Status by project'], assignee: ['Kişilere göre durum', 'Status by person'],
  department: ['Bölümlere göre durum', 'Status by department'], unit: ['Birimlere göre durum', 'Status by unit'] });
/** Durum bölümleri: birbirini dışlar ve birlikte bir bütün verir (açık + tamamlanan = toplam); yığılmış çubuk ancak bunlarla. */
const PARTITIONS = Object.freeze([['tasks.todo', 'tasks.inProgress', 'tasks.done'], ['tasks.open', 'tasks.done'], ['tasks.todo', 'tasks.inProgress']]);
/** Yapılacak + devam eden ancak nüfus yalnızca açık işlerse tam durum kırılımıdır (tamamlananlar sessizce düşmez). */
const OPEN_ONLY_PARTITION = PARTITIONS[2];
const openOnly = (fact) => {
  const statuses = fact?.semantic?.filters?.statuses;
  return Array.isArray(statuses) && statuses.length === 2 && statuses.includes('todo') && statuses.includes('in_progress');
};
export function chartLabels(rows, locale) {
  // Kısmi takvim kovası grafikte de adıyla görünür; veri toplama tamlığı tam dönem anlamına gelmez.
  rows = rows.map((row) => row.entries.some(({ fact }) => fact.semantic?.group?.partial || fact.semantic?.series?.partial)
    ? { ...row, title: `${row.title} (${locale === 'en' ? 'partial' : 'kısmi'})` } : row);
  const titles = rows.map((row) => answerChartLabel(row.title));
  const labels = rows.map((row, index) => {
    if (titles.indexOf(titles[index]) === titles.lastIndexOf(titles[index])) return titles[index];
    const code = row.entries.find(({ fact }) => fact.semantic?.row?.projectCode)?.fact.semantic.row.projectCode;
    if (code && !row.entries.some(({ fact }) => fact.semantic?.provenance?.tool === 'rota_task_search')) return answerChartLabel(`${code} · ${row.title}`);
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

/**
 * Tablonun çok sütunlu ve tarih adayları: yığılmış çubuk (satır başına birbirini dışlayan durum bölümleri) ve zaman
 * çizelgesi (görev satırlarının termin tarihi). Değerler yalnızca tablonun doğrulanmış hücreleridir.
 */
export function tableCharts({ group, described, collection, complete, labels, locale, table, nearest = false, latest = false, milestone = false }) {
  const out = [];
  const rows = described.rows;
  if (!rows.length) return out;
  const numeric = new Map();
  const dates = [];
  for (const [index, column] of described.columns.entries()) {
    if (!rows.every(row => row.cells[index]?.length === 1)) continue;
    const first = rows[0].cells[index][0].semantic;
    if (column.numeric && first?.metric) numeric.set(first.metric, index);
    if (first?.valueType === 'date' && rows.every(row => row.cells[index][0].semantic?.metric === first.metric
      && isIsoDay(row.cells[index][0].value))) dates.push(index);
  }
  const deadline = dates.find(index => rows[0].cells[index][0].semantic.metric === 'task.targetFinish') ?? -1;
  if ((milestone || nearest || latest) && !labels && deadline >= 0) labels = chartLabels(rows.map(row => ({ ...row, context: { date: row.cells[deadline][0].value, ...row.context } })), locale);
  if (!labels) return out;
  const partition = complete && PARTITIONS.find(set => set.every(metric => numeric.has(metric))
    && (set !== OPEN_ONLY_PARTITION || rows.every(row => openOnly(row.cells[numeric.get('tasks.todo')][0]))));
  if (partition) {
    const indexes = partition.map(metric => numeric.get(metric));
    const valid = indexes.every((index, i) => rows.every((row) => Number.isSafeInteger(row.cells[index][0].value) && row.cells[index][0].value >= 0
      && row.cells[index][0].semantic?.metric === partition[i]));
    if (valid) {
      // Aşama G: başlık satırların neye göre gruplandığını söyler ("Projelere göre durum"); grup bilinmiyorsa genel başlık.
      const groupBy = rows.flatMap((row) => row.cells.flat()).find((fact) => fact?.semantic?.groupBy)?.semantic.groupBy;
      const titled = STACKED_TITLES[group.tool === 'rota_portfolio_summary' ? 'project' : groupBy] || ['Durum kırılımı', 'Status breakdown'];
      out.push({ table, column: indexes[0], columns: indexes, title: answerChartLabel(titled[locale === 'en' ? 1 : 0], ANSWER_CHART_LIMITS.maxTitleChars),
        unit: 'count', evidenceId: group.evidenceId, types: ['stacked'],
        series: indexes.map((index) => answerChartLabel(described.columns[index].label)),
        stacked: rows.map((row, position) => ({ label: labels[position], values: indexes.map((index) => row.cells[index][0].value) })) });
    }
  }
  // Kilometre taşının tarihi yalnızca doğrulanmış termindir. Plan tarihleri onun yerini tutmaz.
  const head = !complete && (nearest || latest) && deadline >= 0;
  const index = deadline >= 0 ? deadline : !milestone && dates.length === 1 ? dates[0] : -1;
  if (/(^|\.)tasks$/.test(collection) && index >= 0 && (complete || head)) {
    const timeline = rows.map((row, position) => ({ label: labels[position], date: row.cells[index][0].value }))
      .sort((left, right) => left.date.localeCompare(right.date));
    const title = !head ? described.columns[index].label
      : latest ? (locale === 'en' ? `Latest deadlines (${rows.length})` : `En geç terminler (${rows.length})`) : rows.length === 1 ? (locale === 'en' ? 'Earliest deadline' : 'En erken termin')
      : (locale === 'en' ? `Earliest ${rows.length} deadlines` : `En erken ${rows.length} termin`);
    out.push({ table, column: index, title: answerChartLabel(title, ANSWER_CHART_LIMITS.maxTitleChars), unit: 'number',
      evidenceId: group.evidenceId, types: ['timeline'], timeline });
  }
  return out;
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

/** Aynı tablonun doğrulanmış satırlarından, yalnız istenen çok ölçülü biçimler.
 * Hiçbir satır veya boş hücre doldurulmaz. Eksenler sütun adlarını ve tablo sırasını korur. */
export function analyticalCharts({ group, described, complete, table, labels, locale, requested, dated = false, order = dated ? calendarOrder(described.rows) : null, monthly = false, today, ranked = false }) {
  const out = [];
  const { rows, columns } = described;
  if ((!complete && !ranked) || (labels && rows.length !== labels.length) || !rows.length || !requested.length) return out;
  const en = locale === 'en';
  const base = { table, evidenceId: group.evidenceId, unit: 'count' };
  const facts = index => rows.map(row => row.cells[index]?.length === 1 ? row.cells[index][0] : null);
  const indices = [...columns.keys()];
  const metric = index => rows[0].cells[index]?.[0]?.semantic?.metric;
  const measures = indices.filter(i => columns[i].numeric && metric(i) && facts(i).every(f => f?.semantic?.metric === metric(i)
    && ['tasks', 'events'].includes(f.semantic.measure) && f.semantic.measure === rows[0].cells[i][0].semantic.measure
    && f.semantic.unit === rows[0].cells[i][0].semantic.unit && Number.isSafeInteger(f.value) && f.value >= 0));
  const emit = (type, candidate) => {
    if (requested.includes(type)) out.push({ ...base, ...candidate, types: [type] });
  };
  for (const type of requested) {
    if (!['heatmap', 'scatter', 'bubble', 'multiLine', 'area'].includes(type)) continue;
    const temporal = type === 'multiLine' || type === 'area';
    if (!labels || type !== 'heatmap' && temporal !== dated || temporal && !order || rows.length < (temporal ? 3 : 2)) continue;
    // Toplam hareket sayısı düzenlemeleri de içerir, eksik oluşturma veya tamamlama sayısının yerine geçmez.
    const chosen = temporal && group.tool === 'rota_activity_search'
      ? ['activity.creationEvents', 'activity.completionEvents'].map(name => measures.find(i => metric(i) === name))
      : measures.slice(0, type === 'scatter' ? 2 : 3);
    if (chosen.includes(undefined)) continue;
    if (chosen.length < (type === 'bubble' ? 3 : 2) || new Set(chosen.map(metric)).size !== chosen.length
      || new Set(chosen.map(i => facts(i)[0].semantic.measure)).size !== 1) continue;
    const series = chosen.map(i => answerChartLabel(taskCountColumn(group.tool, facts(i)) ? (en ? 'Task count' : 'Görev sayısı') : columns[i].label));
    const points = [];
    for (const i of temporal ? order : rows.keys()) {
      const label = monthly ? monthLabel(rows[i].title, locale) : labels[i];
      points.push({ label, values: chosen.map(j => rows[i].cells[j][0].value) });
    }
    const omitted = type === 'heatmap' ? measures.slice(chosen.length).map(index => columns[index].label) : [];
    emit(type, { omitted, column: chosen[0], columns: chosen, title: answerChartLabel(series.join(' · ')), series, stacked: points });
  }
  if (group.tool !== 'rota_task_search') return out;
  const dateColumn = name => indices.find(i => facts(i).every(f => f?.semantic?.metric === name && isIsoDay(f.value)));
  const start = dateColumn('task.plannedStart');
  const finish = dateColumn('task.plannedFinish');
  const actual = dateColumn('task.actualFinish');
  if (start != null && finish != null) {
    // Aynı adlı görevler doğrulanmış plan aralığıyla ayırt edilebilir. Diğer grafiklerin etiket denetimi değişmez.
    const taskLabels = labels || chartLabels(rows.map(row => ({ ...row, context: {
      start: row.cells[start][0].value, finish: row.cells[finish][0].value,
      deadline: row.entries.find(({ fact }) => fact.semantic?.metric === 'task.targetFinish')?.fact.value, ...row.context
    } })), locale);
    if (taskLabels) emit('gantt', { unit: 'number', title: ranked && !complete ? (en ? `Selected tasks (${rows.length})` : `Seçilen görevler (${rows.length})`) : en ? 'Planned schedule' : 'Planlanan takvim', column: start, columns: [start, finish],
      items: rows.map((row, i) => ({ label: taskLabels[i], start: row.cells[start][0].value, date: row.cells[finish][0].value })) });
  }
  // Sabit ve tam bir kapanmış görev kümesi. Gerçekleşen bitişler olmadan geçmiş durum üretilmez.
  if (complete && finish != null && actual != null && isIsoDay(today) && facts(actual).every(f => f.value <= today
    && f.semantic.filters?.statuses?.length === 1 && f.semantic.filters.statuses[0] === 'done')) {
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
  return out;
}
