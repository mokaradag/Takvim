import assert from 'node:assert/strict';
import test from 'node:test';
import { phase4eConversation, renderedCharts } from './helpers/phase4eScenario.mjs';
import { loadAssistantConversation } from './helpers/aiStack.mjs';
import { NOW, rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { normalizeAnswerChart, answerChartText, answerChartFence, parseAnswerChart } from '../src/domain/ai/answerChart.js';
import { strongTexts } from '../src/features/ai/assistant/evidenceCardAnchors.js';

const { restoredSources } = await import('../src/server/ai/assistant/evidenceCards.js');
const { parseAnalysis, expandAnalysis } = await import('../src/server/ai/tools/analysisPlan.js');
const plan = (fields) => ({ intent: 'rota', language: 'tr', ...fields });

test('dönem hareketleri ve ileri teslimatlar kendi tarihleriyle tek planda doğrulanır', async t => {
  const { ask } = phase4eConversation(t);
  const analysis = { scope: 'all', focus: ['completed', 'created', 'activity', 'horizons'], relativeWindow: 'last_30_days', compare: 'next_30_days' };
  const result = await ask({ text: 'Son otuz günün hareketleriyle gelecek ayın teslimatlarını kıyasla.', plan: plan({ analysis }) });
  assert.equal(result.answer.finishReason, 'stop', result.answer.content);
  assert.equal(result.inputs.length, 1);
  assert.ok(result.evidence.some(item => item.data?.groupBy === 'due_horizon'));
  assert.ok(result.evidence.some(item => item.data?.filters?.dateField === 'actualFinish'));
  for (const fields of [{ focus: ['completed'] }, { compare: 'next_7_days' }]) {
    assert.throws(() => expandAnalysis(parseAnalysis({ ...analysis, ...fields }), { today: '2026-09-30' }));
  }
});

test('akıl yürütme sınırında iki farklı grafik ve doğrulanmış bağlar korunur, geçmişte önizleme satırı taşınmaz', async t => {
  const { ask, stack } = phase4eConversation(t, { compose: () => ({ type: 'answer', native: true, reasoning: 1, chunks: [], finishReason: 'length' }) });
  const result = await ask({ text: 'Portföyün durum dağılımını halka ve yığılmış sütunla göster.',
    plan: plan({ charts: ['donut', 'stackedColumn'], analysis: { scope: 'projects', focus: ['status', 'projects'] } }) });
  assert.deepEqual(renderedCharts(result.answer.content).map(item => item.type).sort(), ['donut', 'stackedColumn'], result.answer.content);
  assert.equal(result.compositionViews.length, 1);
  const links = result.done.evidenceCards.anchors;
  assert.ok(links.length > 0);
  const load = async () => (await loadAssistantConversation(result.done.conversation.id)).body.messages.at(-1);
  const saved = await load();
  assert.equal(saved.evidenceCards, undefined);
  assert.equal(saved.sourceLinks.length, links.length);
  for (const link of saved.sourceLinks) {
    assert.equal(strongTexts(saved.content)[link.index], link.text);
    assert.ok(link.ids.every(id => saved.evidence.some(source => source.id === id)));
  }
  const preview = result.done.evidenceCards.cards.find(card => card.kind === 'tasks' && card.items.length).items[0];
  assert.ok(preview.title);
  assert.equal(JSON.stringify(saved).includes(preview.title), false);
  assert.equal(JSON.stringify(stack.db.aiMessageEvidence).includes(preview.title), false);
  const data = stack.db.aiMessageEvidence.map(row => JSON.parse(row.SummaryJson)).find(entry => entry.sourcePositions).sourcePositions;
  assert.equal(restoredSources(saved.content + '!', saved.evidence, data), null);
  assert.equal(restoredSources(saved.content, [], data), null);
  stack.db.projectAccess = [];
  stack.db.taskAssignees = [];
  assert.equal((await load()).sourceLinks, undefined);
});

test('yüzde yığını tümü boş dağılımı ve eksik hücreyi reddeder, sıfırı korur', () => {
  const spec = { version: 1, locale: 'tr', title: 'Projeler', unit: 'count', evidence: ['R1'], type: 'percentColumn', series: ['Açık', 'Biten'],
    items: [{ label: 'A', values: [0, 2] }, { label: 'B', values: [2, 3] }] };
  assert.deepEqual(normalizeAnswerChart(spec), spec);
  const empty = spec.items.map(item => ({ ...item, values: [0, 0] }));
  assert.equal(normalizeAnswerChart({ ...spec, items: empty }), null);
  assert.deepEqual(normalizeAnswerChart({ ...spec, items: [empty[0], spec.items[1]] }).items, [empty[0], spec.items[1]]);
  for (const values of [[null, 1], [1], [-1, 2]]) assert.equal(normalizeAnswerChart({ ...spec, items: [spec.items[0], { label: 'B', values }] }), null);
  assert.equal(normalizeAnswerChart({ ...spec, html: '<b>' }), null);
  assert.equal(normalizeAnswerChart({ ...spec, evidence: ['X1'] }), null);
});

for (const [type, metrics] of [['gantt', ['task.plannedStart', 'task.plannedFinish']], ['burnup', ['task.plannedFinish', 'task.actualFinish']], ['burndown', ['task.plannedFinish', 'task.actualFinish']]]) {
  test(`doğrulanmış görev tarihlerinden çizim yapılır — ${type}`, async t => {
    const seed = rotaToolSeed();
    for (const [i, row] of seed.tasks.entries()) Object.assign(row, { Title: `İş ${i}`, PlannedStart: '2026-08-01', PlannedFinish: '2026-08-12',
      Status: 'done', ActualFinish: i % 2 ? '2026-08-13' : '2026-08-11' });
    const { ask } = phase4eConversation(t, { seed });
    const result = await ask({ text: 'Biten görevlerin takvimini göster.', plan: plan({ chart: type,
      request: { operation: 'list', metrics: ['task.title', ...metrics], population: { tool: 'rota_task_search', collection: 'tasks' }, filters: { assignee: 'me', status: ['done'] }, layout: 'table' } }) });
    const chart = renderedCharts(result.answer.content).find(item => item.type === type);
    assert.ok(chart, result.answer.content);
    assert.deepEqual(parseAnswerChart(answerChartFence(chart).split('\n')[1]), chart);
    assert.ok(answerChartText(chart).includes('2026'));
    if (type === 'gantt') assert.equal(normalizeAnswerChart({ ...chart, items: [{ ...chart.items[0], start: '2026-08-31' }] }), null);
    else assert.equal(normalizeAnswerChart({ ...chart, items: chart.items.slice().reverse() }), null);
  });
}

for (const type of ['heatmap', 'scatter', 'bubble']) {
  test(`proje ölçüleri aynı doğrulanmış satırları kullanır — ${type}`, async t => {
    const { ask } = phase4eConversation(t);
    const result = await ask({ text: 'Projelere göre görev sayılarını karşılaştır.', plan: plan({ chart: type, analysis: { scope: 'projects', focus: ['projects'] } }) });
    const chart = renderedCharts(result.answer.content).find(item => item.type === type);
    assert.ok(chart, result.answer.content);
    const projects = result.evidence.find(item => item.tool === 'rota_portfolio_summary').data.projects;
    assert.deepEqual(chart.items.map(item => item.values.slice(0, 2)), projects.map(item => [item.tasks.open, item.tasks.overdue]));
  });
}

test('kişi içindeki açık ve biten görevler yığılır, gecikme ikinci kez sayılmaz', async t => {
  const { analysisBenchmarkSeed, BENCH_PROFILES } = await import('./helpers/analysisBenchmarkSeed.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const seed = analysisBenchmarkSeed();
  t.mock.timers.reset();
  const { ask } = phase4eConversation(t, { seed, sicil: BENCH_PROFILES.B });
  const result = await ask({ text: 'Kişilerin açık ve biten işlerini yığılmış sütunda göster.', plan: plan({ chart: 'stackedColumn',
    analysis: { scope: 'team', focus: ['workload', 'status'] } }) });
  const chart = renderedCharts(result.answer.content).find(item => item.type === 'stackedColumn');
  assert.ok(chart, result.answer.content);
  assert.doesNotMatch(result.answer.content, /Kişilere göre dağılım|eşleşen işi olmayan üyeler/);
  const groups = result.evidence.find(item => item.data?.groupBy === 'assignee').data.groups;
  assert.deepEqual(chart.items.map(item => item.values), result.analysisContext.rows.map(({ id }) => {
    const row = groups.find(group => group.key === 'sicil:' + id);
    return [row.open, row.done];
  }));
  assert.match(chart.items[2].label, /Hakan Polat/);
  const follow = await ask({ text: 'Üçüncü kişinin işleri?', plan: plan({ analysis: { scope: 'row', rows: [3], focus: ['overdue'] } }) });
  assert.match(follow.answer.content, /Hakan Polat/);
});

test('bir kilometre taşı için de doğrulanmış termin gösterilir', async t => {
  const seed = rotaToolSeed();
  for (const row of seed.tasks) row.IsMilestone = false;
  seed.tasks[0].IsMilestone = true;
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask({ text: 'Kilometre taşlarının terminlerini çiz.', plan: plan({ chart: 'milestone', request: { operation: 'list',
    metrics: ['task.title', 'task.targetFinish'], population: { tool: 'rota_task_search', collection: 'tasks' }, filters: { milestone: true }, layout: 'table' } }) });
  const chart = renderedCharts(result.answer.content).find(item => item.type === 'milestone');
  assert.ok(chart, result.answer.content);
  assert.equal(chart.items.length, 1);
  assert.equal(chart.items[0].date, result.evidence.find(item => item.tool === 'rota_task_search').data.tasks[0].targetFinish);
});

test('çok serili hareket çiziminde kova sırası, ölçü birimi ve eksik kayıt denetlenir', async () => {
  const { analyticalCharts } = await import('../src/domain/ai/groundedComposition.js');
  const keys = ['2026-04', '2026-02', '2026-03'];
  const rows = keys.map((key, i) => {
    const cells = ['activity.events', 'activity.completionEvents'].map((metric, j) =>
      [{ value: i + 1 - j, semantic: { metric, measure: 'events', series: { key } } }]);
    return { cells, entries: cells.map(([fact]) => ({ fact })) };
  });
  const columns = ['Hareket', 'Tamamlama'].map(label => ({ label, numeric: true }));
  const input = { group: { evidenceId: 'R1' }, described: { rows, columns }, complete: true, dated: true, labels: keys, requested: ['area', 'multiLine'] };
  const checks = analyticalCharts(input);
  assert.deepEqual(checks.map(chart => chart.types[0]), input.requested);
  for (const chart of checks) assert.deepEqual(chart.stacked.map(item => item.values), [[2, 1], [3, 2], [1, 0]]);
  assert.deepEqual(analyticalCharts({ ...input, complete: false }), []);
  rows[1].cells[1][0].semantic.measure = 'tasks';
  assert.deepEqual(analyticalCharts(input), []);
  rows[1].cells[1][0] = null;
  assert.deepEqual(analyticalCharts(input), []);
});

test('Stüdyo biçimleri ve analitik görünümler doğrulanmış tanımdan sonlu koordinatlarla çizilir', async () => {
  await import('./helpers/clientComponentHarness.mjs');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { AnswerChart } = await import('../src/features/ai/assistant/AnswerChart.jsx');
  const { ANSWER_CHART_TYPES, MATRIX_TYPES } = await import('../src/domain/ai/answerChart.js');
  const days = ['2026-05-01', '2026-05-02', '2026-05-03'];
  for (const type of ANSWER_CHART_TYPES) {
    const series = type === 'bubble' ? ['Açık', 'Biten', 'Geciken'] : ['Plan', 'Gerçekleşen'];
    const matrix = MATRIX_TYPES.includes(type);
    const items = days.map((label, i) => {
      if (matrix) return { label, values: type === 'bubble' ? [i, 1, i] : type === 'burndown' ? [2 - i, 3 - i] : [i, i + 1] };
      if (type === 'gantt') return { label, start: days[0], date: label };
      if (['timeline', 'milestone'].includes(type)) return { label, date: label };
      return { label, value: i + 1, ...(type === 'kpi' ? { unit: 'count' } : {}) };
    });
    const spec = normalizeAnswerChart({ version: 1, type, title: 'Takvim', locale: 'tr', evidence: ['R1'], unit: 'count', items, ...(matrix ? { series } : {}) });
    assert.ok(spec, type);
    const html = renderToStaticMarkup(createElement(AnswerChart, { spec }));
    assert.ok(html.includes('is-' + type), type);
    assert.doesNotMatch(html, /NaN|Infinity|undefined/, type);
  }
});

test('sayısız kapsam notu yalnızca kendi doğrulanmış kaynağını klavyeyle açar', async () => {
  await import('./helpers/clientComponentHarness.mjs');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { AssistantMarkdown } = await import('../src/features/ai/assistant/AssistantMarkdown.jsx');
  const text = 'Hareket sayısı bilinmiyor. 【R1】 【R2】';
  const evidence = [{ id: 'R1', label: 'Hareket kapsamı', generatedAt: '2026-09-30T00:00:00Z' }];
  const render = rotaData => renderToStaticMarkup(createElement(AssistantMarkdown, { text, evidence, rotaData }));
  const html = render(true);
  assert.match(html, /<span[^>]*class="assistant-md-cite"[^>]*tabindex="0"[^>]*aria-label="Kaynak 1: Hareket kapsamı"/i);
  assert.ok(html.includes('【R2】'));
  assert.equal((html.match(/tabindex="0"/gi) || []).length, 1);
  assert.doesNotMatch(render(false), /tabindex="0"/i);
});

test('tek sıralama bulgusu sabit tabloyla yeni düzen çağrısı olmadan ve kanıtıyla sunulur', async t => {
  const { ask } = phase4eConversation(t);
  const result = await ask({ text: 'Projeleri açık görev sayısına göre sırala.', plan: plan({ request: { operation: 'list', metrics: ['project.name', 'tasks.open'],
    population: { tool: 'rota_portfolio_summary', collection: 'projects', sort: 'open_desc' }, layout: 'table' } }) });
  assert.equal(result.answer.finishReason, 'stop');
  assert.equal(result.compositionViews.length, 0);
  assert.ok(result.done.evidenceCards?.anchors.length, result.answer.content);
});

test('doksan günlük eğilim aralığı bugünü bir kez sayar ve ilk bildirimde kabul edilir', async t => {
  const { ask } = phase4eConversation(t);
  const result = await ask({ text: 'Son doksan günde haftalık tamamlanan görevleri göster.', plan: plan({ chart: 'line',
    analysis: { scope: 'all', focus: ['trend'], relativeWindow: 'last_90_days', bucket: 'week' } }) });
  assert.equal(result.inputs.length, 1);
  assert.equal(result.answer.finishReason, 'stop', result.answer.content);
  const series = result.evidence.find(item => item.data?.filters?.dateField === 'actualFinish').data.filters;
  assert.equal(series.dateTo, '2026-09-30');
  assert.equal(series.dateFrom, '2026-07-03');
});

test('iki adlı projenin durum sütunları kendi doğrulanmış görev sayılarını taşır', async t => {
  const { ask } = phase4eConversation(t);
  const names = ['Radar Modernizasyonu', 'Okuma Projesi'];
  const result = await ask({ text: names.join(' ve ') + ' görev durumlarını karşılaştır.', plan: plan({ chart: 'stackedColumn',
    analysis: { scope: 'project', names, focus: ['status'] } }) });
  const chart = renderedCharts(result.answer.content).find(item => item.type === 'stackedColumn');
  assert.ok(chart, result.answer.content);
  assert.equal(chart.evidence.length, 2);
  assert.deepEqual(chart.items.map(item => item.values), result.evidence.filter(item => item.tool === 'rota_task_analytics')
    .map(({ data: { totals } }) => [totals.todo, totals.inProgress, totals.done]));
});

test('portföy özeti altı açık yönü korur ve sığmayan ek proje dökümünü bildirir', async t => {
  const { analysisBenchmarkSeed, BENCH_PROFILES } = await import('./helpers/analysisBenchmarkSeed.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const seed = analysisBenchmarkSeed();
  t.mock.timers.reset();
  const { ask } = phase4eConversation(t, { seed, sicil: BENCH_PROFILES.B });
  const analysis = { scope: 'projects', focus: ['overview', 'workload', 'overdue', 'upcoming', 'critical', 'milestones'] };
  const expanded = expandAnalysis(parseAnalysis(analysis), { today: '2026-09-30' });
  assert.equal(expanded.length, 6);
  assert.deepEqual(expanded.omitted, [{ layer: 0, focus: 'projects' }]);
  const result = await ask({ text: 'Portföyün genel durumunu yönetim için değerlendir.', plan: plan({ analysis, table: true, charts: ['kpi', 'bar', 'stackedColumn'] }) });
  assert.match(result.answer.content, /erişebildiğiniz projelerdeki işler için proje dağılımı .*okuma sınırına sığmadığı/iu);
  assert.doesNotMatch(result.answer.content, /Her kapsamın temel göstergeleri/);
  assert.equal(result.analysisContext?.scope, 'projects');
  const follow = await ask({ text: 'Aynı kapsamdaki genel durum nedir?', plan: plan({ analysis: { scope: 'previous', focus: ['overview'] } }) });
  assert.equal(follow.analysisContext?.scope, 'projects', follow.answer.content);
  assert.ok(result.done.evidenceCards?.anchors.length, result.answer.content);
  assert.ok(renderedCharts(result.answer.content).length);
});

test('yeni ve üçlü grafik tercihi eski okuyucunun öznesini korur, bozuk tercih kimliği değiştiremez', async t => {
  const { analysisStorage, restoredAnalysisContext } = await import('../src/domain/ai/analysisContext.js');
  const { ask } = phase4eConversation(t);
  const charts = ['pie', 'bar', 'donut'];
  const result = await ask({ text: 'Görev durumumu grafiklerle göster.', plan: plan({ charts, analysis: { scope: 'self', focus: ['status'] } }) });
  const core = result.evidence.find(row => row.analysisContext).analysisContext;
  assert.equal(core.scope, 'self');
  assert.equal(core.chart, undefined);
  assert.equal(core.charts, undefined);
  assert.deepEqual(result.analysisContext.charts, charts);
  const next = await ask({ text: 'Aynı kapsamdaki öncelikler?', plan: plan({ analysis: { scope: 'previous', focus: ['priority'] } }) });
  assert.equal(next.analysisContext.scope, 'self');
  const pending = { language: 'tr', scope: 'project', names: ['Kuzey'], focus: ['status'], visual: true, chart: 'gantt' };
  const stored = analysisStorage({ ...core, pending });
  assert.equal(stored.core.pending.chart, undefined);
  const restore = (value, preferences) => restoredAnalysisContext(value, JSON.stringify({ chartPreferences: preferences }));
  assert.deepEqual(restore(stored.core, stored.preferences).pending, pending);
  assert.equal(restore(core, { current: ['bozuk'], scope: 'team' }).scope, 'self');
  assert.equal(restore({ ...core, subjects: [{ type: 'person', id: '9' }] }, stored.preferences), null);
});

for (const chart of ['stacked', 'percentColumn']) test(`tüm görünür işlerde filtresiz kişi grafiği zorunlu kanıtı düşürmez — ${chart}`, async t => {
  const { ask } = phase4eConversation(t);
  const focus = chart === 'stacked' ? ['status', 'workload'] : ['status', 'workload', 'overview'];
  const result = await ask({ text: 'Görebildiğim işlerin durumu ve kişi yükleri', plan: plan({ chart, analysis: { scope: 'all', focus } }) });
  assert.equal(result.answer.finishReason, 'stop', result.answer.content);
  assert.ok(result.evidence.some(row => row.tool === 'rota_workload_summary'));
  assert.ok(result.evidence.some(row => row.data?.groupBy === 'status'));
  assert.ok(!result.evidence.some(row => row.data?.groupBy === 'assignee'));
  assert.equal(result.analysisContext.scope, 'all');
});

for (const code of ['ETIMEOUT', 'DATABASE_UNAVAILABLE', 'NOT_FOUND']) test(`ekipte yalnız grafik okuması başarısız olunca doğrulanmış bağlamla takip sürer — ${code}`, async t => {
  const { analysisBenchmarkSeed, BENCH_PROFILES } = await import('./helpers/analysisBenchmarkSeed.mjs');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const seed = analysisBenchmarkSeed();
  t.mock.timers.reset();
  const { ask, stack } = phase4eConversation(t, { seed, sicil: BENCH_PROFILES.B });
  const analysis = { scope: 'team', focus: ['status', 'workload'] };
  const reads = expandAnalysis(parseAnalysis(analysis), { chart: 'stacked' });
  assert.deepEqual(reads.optionalParts, [2]);
  assert.equal(reads[2].filters.assignee, 'team');
  const failure = Object.assign(new Error('Ek okuma tamamlanamadı'), { code });
  stack.db.aiToolFailure = { get 'task-facts'() {
    return stack.db.aiToolLog.filter(row => row.query === 'task-facts').length >= 3 ? failure : null;
  } };
  const result = await ask({ text: 'Ekip durumunu ve yükü yığılmış grafikte göster.', plan: plan({ analysis, chart: 'stacked' }) });
  assert.ok(result.log.some(row => row.query === 'task-facts' && !row.ok));
  assert.equal(result.answer.finishReason, 'stop', result.answer.content);
  assert.equal(result.analysisContext?.scope, 'team');
  assert.equal(result.inputs.length, 1);
  assert.ok(result.evidence.some(row => row.tool === 'rota_workload_summary'));
  assert.ok(!renderedCharts(result.answer.content).some(item => item.type === 'stacked'));
  stack.db.aiToolFailure = {};
  const next = await ask({ text: 'Peki öncelikler?', plan: plan({ analysis: { scope: 'previous', focus: ['priority'] } }) });
  assert.equal(next.analysisContext?.scope, 'team', next.answer.content);
});

test('çok kapsamlı analiz aynı ailedeki iki grafik için bir tek eksik yön bildirir', async () => {
  const { analysisLayers } = await import('../src/server/ai/tools/analysisPlan.js');
  const { renderLayerOmissions } = await import('../src/domain/ai/plannerOutcome.js');
  const analysis = parseAnalysis({ scope: 'self', focus: ['overdue', 'upcoming'], also: [{ scope: 'team' }] });
  const parts = expandAnalysis(analysis, { today: '2026-09-30', chart: 'bar', charts: ['bar', 'stacked', 'percentStacked'] });
  assert.deepEqual(parts.omitted, [{ layer: 0, focus: 'projects' }]);
  assert.equal(parts.sections.length, parts.length);
  const note = locale => renderLayerOmissions({ layers: analysisLayers(analysis), omitted: parts.omitted, locale });
  assert.equal(note('tr').match(/proje dağılımı/g)?.length, 1);
  assert.match(note('en'), /ask for it /);
});

test('tek görevli ekipte çizilmeyen kişi grafiğinin kaynağı metne taşınmaz', async t => {
  const { analysisBenchmarkSeed, BENCH_PROFILES } = await import('./helpers/analysisBenchmarkSeed.mjs');
  const seed = analysisBenchmarkSeed('2026-09-30');
  seed.tasks = seed.tasks.slice(-1);
  seed.taskAssignees = seed.taskAssignees.filter(row => row.TaskId === seed.tasks[0].TaskId);
  const { ask } = phase4eConversation(t, { seed, sicil: BENCH_PROFILES.B });
  const result = await ask({ text: 'Ekibin durumunu ve yükünü yığılmış grafikte göster.', plan: plan({ chart: 'stacked', analysis: { scope: 'team', focus: ['workload', 'status'] } }) });
  assert.equal(result.analysisContext?.scope, 'team', result.answer.content);
  assert.ok(result.evidence.some(row => row.tool === 'rota_workload_summary'));
  assert.ok(!renderedCharts(result.answer.content).some(item => item.type === 'stacked'));
  assert.match(result.answer.content, /yalnız bir kişi/);
  assert.ok(!result.evidence.some(row => row.data?.groupBy === 'assignee'));
});
