import assert from 'node:assert/strict';
import test from 'node:test';
import { phase4eConversation, renderedCharts } from './helpers/phase4eScenario.mjs';
import { composer, coveringBlocks } from './helpers/compositionScenario.mjs';
import { rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { analyticalCharts } from '../src/domain/ai/groundedComposition.js';
import { renderChartTypeUnavailable, renderChartUnavailable, renderOverlappingSeries } from '../src/domain/ai/plannerOutcome.js';

const plan = fields => ({ intent: 'rota', language: 'tr', ...fields });
const tasks = (metrics, filters) => ({ operation: 'list', metrics: ['task.title', ...metrics], filters,
  population: { tool: 'rota_task_search', collection: 'tasks' } });

test('tek açık kilometre taşı otomatik düzende kendi terminini gösterir', async t => {
  const seed = rotaToolSeed();
  seed.tasks[0].IsMilestone = true;
  const { ask } = phase4eConversation(t, { seed });
  const { answer, evidence, compositionViews } = await ask({ text: 'Açık kilometre taşlarımı göster.',
    plan: plan({ chart: 'milestone', analysis: { scope: 'self', focus: ['milestones'] } }) });
  const [chart] = renderedCharts(answer.content);
  assert.equal(chart?.type, 'milestone', answer.content);
  assert.equal(chart.items.length, 1);
  assert.equal(chart.items[0].date, '2026-09-20');
  assert.equal(evidence.find(item => item.tool === 'rota_task_search').data.tasks[0].targetFinish, chart.items[0].date);
  assert.equal(compositionViews.length, 0);
});

test('en erken tek termin sıralamasında başlık tekildir', async t => {
  const seed = rotaToolSeed();
  for (const row of seed.tasks.slice(0, 3)) row.IsMilestone = true;
  const { ask } = phase4eConversation(t, { seed });
  const request = { ...tasks(['task.targetFinish'], { milestone: true }), operation: 'rank', rank: { metric: 'task.targetFinish', order: 'asc', limit: 1 } };
  for (const [language, title] of [['tr', 'En erken termin'], ['en', 'Earliest deadline']]) {
    const { answer } = await ask({ text: 'İlk kilometre taşını çiz.', plan: plan({ language, chart: 'milestone', request }) });
    assert.equal(renderedCharts(answer.content)[0]?.title, title, answer.content);
  }
});

test('bir görevin tek gününde plan ve gerçekleşen sayıları sıfırı korur', async t => {
  const seed = rotaToolSeed();
  Object.assign(seed.tasks[0], { Status: 'done', IsMilestone: true, ActualFinish: '2026-09-15' });
  const { ask } = phase4eConversation(t, { seed });
  const charts = ['gantt', 'burnup', 'burndown'];
  const request = tasks(['task.plannedStart', 'task.plannedFinish', 'task.actualFinish'], { status: ['done'], milestone: true });
  const { answer } = await ask({ text: 'Kapanan kilometre taşının planı ve gerçekleşen bitişi.', plan: plan({ charts, request }) });
  const byType = Object.fromEntries(renderedCharts(answer.content).map(chart => [chart.type, chart.items]));
  assert.deepEqual(byType.burnup, [{ label: '2026-09-15', values: [1, 1] }], answer.content);
  assert.deepEqual(byType.burndown, [{ label: '2026-09-15', values: [0, 0] }]);
  assert.equal(byType.gantt[0].start, '2026-09-01');
});

test('aynı başlıklı görevler doğrulanmış iki plan aralığıyla ayırt edilir', async t => {
  const seed = rotaToolSeed();
  for (const row of seed.tasks.slice(0, 2)) Object.assign(row, { Title: 'Kalite kontrolü', IsMilestone: true });
  const { ask } = phase4eConversation(t, { seed });
  const request = tasks(['task.plannedStart', 'task.plannedFinish'], { milestone: true });
  const { answer } = await ask({ text: 'İş planını çiz.', plan: plan({ chart: 'gantt', request }) });
  const [chart] = renderedCharts(answer.content);
  assert.equal(chart?.type, 'gantt', answer.content);
  assert.deepEqual(chart.items.map(item => item.start).sort(), ['2026-09-01', '2026-09-10']);
  assert.equal(new Set(chart.items.map(item => item.label)).size, 2);
});

test('tek ölçülü alan grafiği çizgiyle aynı dönemleri ve sayıları gösterir', async t => {
  const { ask } = phase4eConversation(t);
  const { answer } = await ask({ text: 'Haftalık tamamlanma eğilimini göster.', plan: plan({ charts: ['area', 'line', 'multiLine'],
    analysis: { scope: 'all', focus: ['trend'], relativeWindow: 'last_90_days', bucket: 'week' } }) });
  const charts = renderedCharts(answer.content);
  const area = charts.find(chart => chart.type === 'area');
  const line = charts.find(chart => chart.type === 'line');
  assert.equal(area?.series.length, 1, answer.content);
  assert.deepEqual(area.items, line.items.map(({ label, value }) => ({ label, values: [value] })));
  assert.match(answer.content, /en az iki ölçü/);
});

for (const detail of ['short', 'balanced']) test(`istenmeyen çubuk grafik üç açık biçimi engellemez — ${detail}`, async t => {
  const { ask } = phase4eConversation(t, { compose: () => composer(view => {
    const output = coveringBlocks(view);
    const source = view.charts.find(item => item.types.includes('pie')).id;
    output.blocks.push({ type: 'chart', source, style: 'bar' });
    return output;
  }) });
  const charts = ['percentColumn', 'pie', 'donut'];
  const { answer, compositionViews } = await ask({ text: 'Durum dağılımını üç grafikte göster.',
    plan: plan({ charts, analysis: { scope: 'projects', focus: ['status', 'projects'] } }) }, { detail });
  assert.equal(compositionViews.length, 1);
  assert.deepEqual(renderedCharts(answer.content).map(item => item.type).sort(), [...charts].sort(), answer.content);
});

test('uzun ortak önekli proje adlarının ayırt edici sonları korunur', async t => {
  const seed = rotaToolSeed();
  const names = ['Kuzey', 'Güney'].map(name => 'Proje '.repeat(14) + name);
  names.forEach((name, i) => { seed.projects[i].ProjectName = name; });
  const { ask } = phase4eConversation(t, { seed });
  const { answer } = await ask({ text: names.join(' ve ') + ' görev durumlarını karşılaştır.',
    plan: plan({ chart: 'stackedColumn', analysis: { scope: 'project', names, focus: ['status'] } }) });
  const [chart] = renderedCharts(answer.content);
  assert.equal(chart?.type, 'stackedColumn', answer.content);
  assert.deepEqual(chart.items.map(item => item.label.slice(-5)).sort(), ['Güney', 'Kuzey']);
});

test('sınırı aşan plan satırları ve bitiş günleri kırpılmaz, her biçim kendi sınırını bildirir', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.entries()) {
    const day = String(i + 1).padStart(2, '0');
    Object.assign(row, { Title: `İş ${day}`, Status: 'done', PlannedStart: '2026-06-01', PlannedFinish: `2026-07-${day}`, ActualFinish: `2026-08-${day}` });
  }
  for (let i = 0; i < 3; i += 1) seed.tasks.push({ ...seed.tasks[0], TaskId: `20000000-0000-4000-8000-10000000000${i}`,
    Title: `Ek görev ${i}`, PlannedFinish: `2026-07-2${i + 6}`, ActualFinish: `2026-08-2${i + 6}` });
  const { ask } = phase4eConversation(t, { seed });
  const request = tasks(['task.plannedStart', 'task.plannedFinish', 'task.actualFinish'], { status: ['done'] });
  const { answer } = await ask({ text: 'Tamamlanan işlerin plan ve gerçekleşen bitişlerini çiz.',
    plan: plan({ charts: ['gantt', 'burnup', 'burndown'], request }) });
  assert.deepEqual(renderedCharts(answer.content), [], answer.content);
  assert.match(answer.content, /Gantt grafiği için 10 öğelik/);
  assert.match(answer.content, /Tamamlanan iş eğrisi için 24 öğelik/);
  assert.match(answer.content, /Kalan iş eğrisi için 24 öğelik/);
  assert.doesNotMatch(answer.content, /bu veri yok/);
});

test('tam proje listesi ısı, saçılım ve balon grafiğine sığmazsa veri eksik sayılmaz', async t => {
  const seed = rotaToolSeed();
  for (let i = 0; i < 7; i += 1) {
    const ProjectId = `10000000-0000-4000-8000-10000000000${i}`;
    seed.projects.push({ ...seed.projects[0], ProjectId, ProjectName: `Yeni proje ${i}`, ProjectCode: `YN${i}` });
    seed.tasks.push({ ...seed.tasks[0], ProjectId, TaskId: `20000000-0000-4000-8000-10000000000${i}` });
  }
  const { ask } = phase4eConversation(t, { seed });
  const { answer } = await ask({ text: 'Tüm projelerdeki görevleri karşılaştır.', plan: plan({ charts: ['heatmap', 'scatter', 'bubble'],
    analysis: { scope: 'projects', focus: ['projects'] } }) });
  assert.equal(answer.content.match(/10 öğelik/g)?.length, 3, answer.content);
  assert.deepEqual(renderedCharts(answer.content), []);
  assert.doesNotMatch(answer.content, /bu veri yok/);
});

test('hareket dizisinin doğrulanmamış kapsamı her iki biçimde de açıklanır', async t => {
  const { ask } = phase4eConversation(t);
  const { answer } = await ask({ text: 'Eylül ayı hareketlerini haftalık olarak karşılaştır.',
    plan: plan({ charts: ['area', 'multiLine'], analysis: { scope: 'all', focus: ['activity'], dateFrom: '2026-09-01', dateTo: '2026-09-30', bucket: 'week' } }) });
  assert.match(answer.content, /oluşturma ve tamamlama/);
  assert.match(answer.content, /kayıt kapsamı doğrulanamadığı için alan grafiği/, answer.content);
  assert.match(answer.content, /kayıt kapsamı doğrulanamadığı için çok serili çizgi grafik/);
  assert.doesNotMatch(answer.content, /bu veri yok/);
});

test('İngilizce açıklamada alan grafiği için doğru artikel seçilir', () => {
  assert.match(renderChartTypeUnavailable({ type: 'area', locale: 'en' }), /An area chart/);
  for (const render of [renderChartUnavailable, renderChartTypeUnavailable, renderOverlappingSeries]) {
    assert.match(render({ type: 'bar', substituted: 'area', locale: 'en' }), /an area chart/);
  }
});

test('görevsiz proje yüzde grafiğinde boş satır olarak kalır', async t => {
  const seed = rotaToolSeed();
  seed.projects.push({ ...seed.projects[0], ProjectId: '10000000-0000-4000-8000-100000000001', ProjectName: 'Yeni proje', ProjectCode: 'YEN' });
  const { ask } = phase4eConversation(t, { seed });
  const { answer } = await ask({ text: 'Portföyü projelerin durum yüzdeleriyle karşılaştır.',
    plan: plan({ charts: ['percentStacked', 'percentColumn'], analysis: { scope: 'projects', focus: ['projects', 'status'] } }) });
  const charts = renderedCharts(answer.content);
  assert.deepEqual(charts.map(chart => chart.type).sort(), ['percentColumn', 'percentStacked'], answer.content);
  for (const chart of charts) {
    const empty = chart.items.find(item => item.label === 'YEN · Yeni proje');
    assert.ok(empty, answer.content);
    assert.deepEqual(empty.values, chart.series.map(() => 0));
  }
});

test('ilerleme eğrisinde eksik, açık ya da henüz gerçekleşmemiş bitişten geçmiş sayısı türetilmez', () => {
  const requested = ['burnup', 'burndown'];
  const columns = ['Plan', 'Gerçekleşen'].map(label => ({ label }));
  const candidates = (actual, statuses, complete = true) => {
    const cells = ['task.plannedFinish', 'task.actualFinish'].map((metric, i) => [
      { value: i ? actual : '2026-09-01', semantic: { metric, filters: { statuses } } }
    ]);
    return analyticalCharts({ group: { tool: 'rota_task_search' }, described: { rows: [{ cells }], columns },
      complete, labels: ['Kontrol'], requested, today: '2026-09-30' });
  };
  assert.equal(candidates('2026-09-01', ['done']).length, 2);
  assert.deepEqual(candidates(null, ['done']), []);
  assert.deepEqual(candidates('2026-09-01', ['todo', 'done']), []);
  assert.deepEqual(candidates('2026-09-01', ['done'], false), []);
  assert.deepEqual(candidates('2026-10-01', ['done']), []);
});

test('termin ayına göre sayılar çok serili çizgi ve alan grafiklerine birlikte taşınır', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.entries()) row.TargetFinish = `2026-${10 + i % 3}-15`;
  const { ask } = phase4eConversation(t, { seed });
  const request = { operation: 'list', metrics: ['tasks.total', 'tasks.open', 'tasks.done'],
    population: { tool: 'rota_task_analytics', collection: 'groups', groupBy: 'target_month' }, filters: { assignee: 'me' } };
  const { answer } = await ask({ text: 'Aylara göre görev sayılarını karşılaştır.', plan: plan({ charts: ['area', 'multiLine'], request }) });
  const charts = renderedCharts(answer.content);
  assert.equal(charts.length, 2, answer.content);
  for (const chart of charts) {
    assert.deepEqual(chart.series, ['Görev sayısı', 'Açık görev', 'Tamamlanan görev']);
    assert.deepEqual(chart.items.map(item => item.label), ['Eki 2026', 'Kas 2026', 'Ara 2026']);
  }
});

test('portföy çubuğu eksik başlangıçlı görev takviminin yerini tutmaz', async t => {
  const { ask } = phase4eConversation(t);
  const request = tasks(['task.plannedStart', 'task.plannedFinish'], { assignee: 'me', status: ['todo', 'in_progress'] });
  const portfolio = { operation: 'list', metrics: ['project.name', 'tasks.open'], population: { tool: 'rota_portfolio_summary', collection: 'projects' } };
  const { answer } = await ask({ text: 'Açık işlerimin takvimini ve proje başına açık görevleri çubuk grafikle göster.',
    plan: plan({ charts: ['gantt', 'bar'], request, additionalRequests: [portfolio] }) });
  const charts = renderedCharts(answer.content);
  assert.deepEqual(charts.map(chart => chart.type), ['bar'], answer.content);
  assert.deepEqual(charts[0].evidence, ['R2']);
  assert.match(answer.content, /Gantt grafiği/);
  assert.doesNotMatch(answer.content, /çubuk grafik olarak gösterildi/);
});

test('ayrıntısı atlanan başlığın iki grafiği sonraki bölümün önünde kalır', async () => {
  const { ensureChart, validateComposition } = await import('../src/domain/ai/groundedComposition.js');
  const titles = new Map([['H1', { part: 1 }], ['H2', { part: 2 }]]);
  const details = new Map([['D1', { id: 'D1', part: 1 }], ['D2', { id: 'D2', part: 2 }]]);
  const charts = new Map([['G1', { id: 'G1', part: 1, types: ['gantt'] }], ['G2', { id: 'G2', part: 1, types: ['burnup'] }]]);
  const sheet = { view: {}, render: { detail: 'detailed', visual: true, chartType: 'gantt', chartTypes: ['gantt', 'burnup'],
    tables: new Map(), propositions: new Map(), titles, details, charts } };
  const blocks = [{ type: 'title', source: 'H1' }, { type: 'title', source: 'H2' }, { type: 'details', source: 'D2' }];
  const original = validateComposition(sheet, { blocks });
  assert.equal(original.ok, true);
  const chosen = ensureChart(sheet, original);
  assert.deepEqual(chosen.blocks.map(block => block.source), ['H1', 'G1', 'G2', 'H2', 'D2']);
  assert.deepEqual(validateComposition(sheet, { blocks: [...blocks, { type: 'chart', source: 'G2' }] }).issues, ['PART_SCOPE']);
});

test('grafik sınırında kaldırılan çizgiye yönlendirme düşer, geçerli hedef değişmez', async () => {
  const { ensureChart, validateComposition } = await import('../src/domain/ai/groundedComposition.js');
  const charts = new Map([['G1', { id: 'G1', part: 1, types: ['bar', 'donut'] }], ['G2', { id: 'G2', part: 2, types: ['line', 'bar'] }]]);
  const sheet = { view: {}, render: { detail: 'balanced', visual: true, chartType: 'bar', chartTypes: ['bar', 'donut'],
    tables: new Map(), propositions: new Map(), titles: new Map(), details: new Map([['D1', { id: 'D1', part: 1 }]]), charts } };
  const blocks = [{ type: 'say', items: ['G1'] }, { type: 'details', source: 'D1' }, { type: 'chart', source: 'G1', style: 'bar' },
    { type: 'say', items: ['G2'] }, { type: 'chart', source: 'G2', style: 'line' }];
  assert.deepEqual(validateComposition(sheet, { blocks: blocks.slice(0, -1) }).issues, ['POINTER_TARGET']);
  const prose = blocks.map(block => block.type === 'say' ? { type: 'say', text: '{' + block.items[0] + '}' } : block);
  for (const layout of [blocks, prose, blocks.slice(1).filter(block => block.source !== 'G1')]) {
    const original = validateComposition(sheet, { blocks: layout });
    assert.equal(original.ok, true);
    const chosen = ensureChart(sheet, original);
    assert.deepEqual(chosen.blocks.filter(block => block.type === 'chart').map(block => block.style), ['bar', 'donut']);
    assert.deepEqual(chosen.blocks.flatMap(block => block.items || []), layout[0].type === 'say' ? ['G1'] : []);
    assert.equal(validateComposition(sheet, { blocks: chosen.blocks.map(block => block.prose ? { type: 'say', text: block.text } : block) }).ok, true);
  }
});
