import assert from 'node:assert/strict';
import test from 'node:test';
import { phase4eConversation, renderedCharts } from './helpers/phase4eScenario.mjs';
import { analysisBenchmarkSeed, BENCH_PROFILES } from './helpers/analysisBenchmarkSeed.mjs';
import { rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { assistantMarkdownText } from '../src/features/ai/assistant/assistantMarkdown.js';
const { expandAnalysis, parseAnalysis } = await import('../src/server/ai/tools/analysisPlan.js');

const today = '2026-09-30';
const team = () => ({ seed: analysisBenchmarkSeed(today), sicil: BENCH_PROFILES.B });
const turn = (fields, text = 'Doğrulanmış değerleri göster.') => ({ text, plan: { intent: 'rota', language: 'tr', ...fields } });
const portfolio = metrics => ({ operation: 'list', metrics: ['project.name', ...metrics], population: { tool: 'rota_portfolio_summary', collection: 'projects' } });
const tasks = (metrics, filters) => ({ operation: 'list', metrics: ['task.title', ...metrics], filters, population: { tool: 'rota_task_search', collection: 'tasks' } });
const analysis = { scope: 'projects', focus: ['projects'] };
const chartsOf = result => renderedCharts(result.answer.content);
const workload = { scope: 'team', focus: ['status', 'workload'] };

test('aynı ufkun tarih çifti, boş ve yinelenen kapsamı aynı okumaları üretir', async t => {
  const base = { scope: 'all', focus: ['completed', 'horizons'], relativeWindow: 'last_90_days', compare: 'next_30_days' };
  const { compare, ...past } = base;
  const expand = value => expandAnalysis(parseAnalysis(value), { today });
  for (const value of [{ ...base, also: [] }, { ...base, focus: ['completed'], also: [{ scope: 'all', focus: ['horizons'] }] },
    { ...past, compareFrom: today, compareTo: '2026-10-29' }]) assert.deepEqual(expand(value), expand(base));
  const { ask } = phase4eConversation(t);
  const first = await ask(turn({ analysis: base }));
  const follow = await ask(turn({ analysis: { scope: 'previous', focus: ['upcoming'] } }, 'Bu teslimleri listele.'));
  assert.equal(first.analysisContext.scope, 'all');
  assert.equal(follow.evidence.find(row => row.data.tasks)?.data.filters.dateTo, '2026-10-29', follow.answer.content);
  const other = await ask(turn({ analysis: { ...past, scope: 'self', focus: ['completed'], also: [{ scope: 'team', focus: ['horizons'] }] } }));
  assert.doesNotMatch(other.answer.content, /hesaplanamaz/);
});

test('açık istek altıncı okumayı kullanır, kilometre taşları kendi termin aralığında kalır', async t => {
  const { ask } = phase4eConversation(t, team());
  const request = tasks(['task.targetFinish'], { assignee: 'me', status: ['todo', 'in_progress'] });
  const result = await ask(turn({ analysis: { scope: 'projects', focus: ['overview', 'workload', 'overdue', 'upcoming', 'critical'] }, request }));
  assert.equal(result.analysisContext?.scope, 'projects', result.answer.content);
  assert.ok(result.evidence.some(row => row.data.tasks && row.data.filters.assignee === 'me'));
  const parts = expandAnalysis(parseAnalysis({ scope: 'all', focus: ['milestones'], dateFrom: '2026-10-01', dateTo: '2026-10-31' }), { today, chart: 'milestone' });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].filters.milestone, true);
  assert.equal(parts[0].filters.dateFrom, '2026-10-01');
});

test('portföy sıralaması yalnız seçilen satırları takibe aktarır', async t => {
  const { ask } = phase4eConversation(t, team());
  const request = { ...portfolio(['tasks.open']), operation: 'rank', rank: { metric: 'tasks.open', order: 'desc', limit: 5 } };
  request.population.sort = 'open_desc';
  const result = await ask(turn({ request }));
  assert.ok(result.analysisContext?.rowsOnly, result.answer.content);
  assert.equal(result.analysisContext.rows[1].id, result.evidence[0].data.projects[1].projectId);
  const follow = await ask(turn({ analysis: { scope: 'row', rows: [2], focus: ['overdue'] } }, 'İkinci projedeki gecikmeler?'));
  assert.match(follow.answer.content, /Mobil Uygulama/);
});

test('kişi kırılımı ek kapsam, birim, öncelik ve tarihle proje kırılımına dönüşmez', async t => {
  const { ask } = phase4eConversation(t, team());
  for (const subject of [{ ...workload, also: [{ scope: 'self', focus: ['overview'] }] },
    { ...workload, focus: [...workload.focus, 'priority'] }, { ...workload, focus: ['org', 'status'], level: 'unit' },
    { ...workload, dateFrom: '2026-09-01', dateTo: '2026-10-31' }]) {
    const result = await ask(turn({ analysis: subject, chart: 'percentColumn' }));
    const chart = chartsOf(result).find(c => c.type === 'percentColumn');
    assert.ok(chart, result.answer.content);
    assert.ok(result.evidence.some(row => row.data.groupBy === 'assignee'));
    assert.ok(!result.evidence.some(row => row.data.groupBy === 'project'));
    if (subject.dateTo) assert.deepEqual(chart.items[0].values, [9, 3]);
    const text = assistantMarkdownText(result.answer.content, { rotaData: true, evidenceIds: new Set(chart.evidence) });
    assert.ok(text.includes('[' + chart.evidence[0] + ']'));
  }
});

for (const index of [2, 3]) test(`kişi tablosu ve grafik birbirinden bağımsız doğrulanır — ${index}. okuma kesilir`, async t => {
  const { ask, stack } = phase4eConversation(t, team());
  stack.db.aiToolFailure = { get 'task-facts'() {
    const count = stack.db.aiToolLog.filter(row => row.query === 'task-facts').length;
    const failed = index === 2 ? stack.db.aiToolLog.at(-1).params.statusCsv === 'todo,in_progress' : count === 3;
    return failed ? Object.assign(new Error('Süre'), { code: 'ETIMEOUT' }) : null;
  } };
  const result = await ask(turn({ analysis: workload, chart: 'stackedColumn' }));
  assert.equal(result.log.filter(row => row.query === 'task-facts' && !row.ok).length, 1);
  if (index === 2) {
    const chart = chartsOf(result).find(chart => chart.type === 'stackedColumn');
    assert.deepEqual(chart?.items.slice(0, 2).map(item => item.values), [[9, 3], [8, 2]], result.answer.content);
    assert.deepEqual(chart.evidence, ['R2']);
    assert.doesNotMatch(result.answer.content, /\| Kişi \||Kişilere göre görev|\| Mehmet Kaya \|/);
    assert.ok(result.compositionViews.every(view => view.tables.every(table => table.part !== 3)));
    assert.ok(!result.evidence.some(row => row.tool === 'rota_workload_summary'));
    assert.match(result.answer.content, /yeniden deneyin/);
  } else assert.match(result.answer.content, /Kişi bazındaki durum kırılımı/);
});

test('iki kişinin kıyası grafik sırasını değiştirince ilk kişinin projelerine daralmaz', async t => {
  const { ask } = phase4eConversation(t);
  const people = { scope: 'person', names: ['Mehmet Demir', 'Zeynep Kaya'], focus: ['status'] };
  const first = await ask(turn({ analysis: people, chart: 'stackedColumn' }, 'Mehmet Demir ile Zeynep Kaya durumlarını karşılaştır.'));
  assert.deepEqual(first.analysisContext.rows.map(row => row.type), ['person', 'person']);
  const follow = await ask(turn({ analysis: { scope: 'row', rows: [2], focus: ['overdue'] } }, 'İkincinin gecikmeleri?'));
  assert.match(follow.answer.content, /Zeynep Kaya/);
  for (const charts of [['pie', 'stackedColumn'], ['stackedColumn', 'pie']]) {
    const result = await ask(turn({ analysis: { ...people, names: ['Mehmet Demir'], withSelf: true }, charts }, 'Mehmet Demir ve benim durumumu karşılaştır.'));
    assert.ok(chartsOf(result).find(chart => chart.type === 'stackedColumn')?.items.some(row => row.label === 'Siz'), result.answer.content);
  }
});

test('aynı tarihli iki özne ve bağımsız sayım durum kıyasını korur', async t => {
  const { ask } = phase4eConversation(t);
  const subject = { scope: 'project', names: ['Radar Modernizasyonu', 'Okuma Projesi'], focus: ['status'] };
  for (const fields of [{ analysis: { ...subject, relativeWindow: 'last_30_days' } },
    { analysis: subject, request: { operation: 'value', population: { tool: 'rota_task_analytics' }, filters: { assignee: 'me' }, metrics: ['tasks.done'] } },
    { analysis: { scope: 'person', names: ['Mehmet Demir'], withSelf: true, within: 'Radar Modernizasyonu', focus: ['overview'] } }]) {
    const result = await ask(turn({ ...fields, chart: 'percentColumn' }, fields.analysis.withSelf ? 'Radar Modernizasyonu içinde Mehmet Demir ile beni karşılaştır.' : 'Radar Modernizasyonu ve Okuma Projesi durumlarını karşılaştır.'));
    assert.equal(chartsOf(result).find(chart => chart.type === 'percentColumn')?.items.length, 2, result.answer.content);
  }
});

test('aynı tablonun grafikleri istenen sırada, üç dağılım ise ayrı kaynaklarda kalır', async t => {
  const { ask } = phase4eConversation(t, { compose: () => ({ type: 'text', text: '{}' }) });
  const charts = ['heatmap', 'scatter', 'bubble'];
  const result = await ask(turn({ charts, analysis }));
  assert.deepEqual(chartsOf(result).map(chart => chart.type), charts);
  assert.match(result.answer.content, /Yalnız tabloda gösterilen ölçüler: Tamamlanan/);
  const separate = await ask(turn({ charts: ['pie', 'donut', 'column'], analysis: { scope: 'all', focus: ['status', 'priority', 'deadlines'] } }));
  assert.deepEqual(chartsOf(separate).map(chart => chart.evidence[0]), ['R1', 'R2', 'R3'], separate.answer.content);
});

test('birleşen okumada açık eksenler ve balon alanı korunur', async t => {
  const { ask } = phase4eConversation(t);
  for (const chart of ['scatter', 'bubble']) {
    const request = portfolio(chart === 'scatter' ? ['tasks.open', 'tasks.done'] : ['tasks.open', 'tasks.overdue', 'tasks.done']);
    const alone = chartsOf(await ask(turn({ request, chart })))[0];
    const joined = chartsOf(await ask(turn({ request, chart, analysis })))[0];
    assert.deepEqual(joined.series, alone.series);
    assert.deepEqual(joined.items, alone.items);
  }
});

test('tam dağılımda tek dilim çizilir, sıfır toplamdan yüzde türetilmez', async t => {
  const seed = rotaToolSeed();
  for (const task of seed.tasks) task.Status = 'planned';
  const { ask, stack } = phase4eConversation(t, { seed });
  const result = await ask(turn({ chart: 'pie', analysis: { scope: 'all', focus: ['status'] } }));
  assert.equal(chartsOf(result)[0]?.items.length, 1, result.answer.content);
  stack.db.tasks = [];
  stack.db.taskAssignees = [];
  const empty = await ask(turn({ charts: ['percentColumn', 'stacked'], analysis }));
  assert.match(empty.answer.content, /sıfır olduğundan/);
  assert.deepEqual(chartsOf(empty).map(c => c.type), ['stacked']);
});

test('hedef termin, plan ve gerçekleşme tarihinden bağımsızdır', async t => {
  const seed = rotaToolSeed();
  for (const task of seed.tasks.slice(0, 3)) Object.assign(task, { IsMilestone: true, Title: 'Kontrol' });
  const { ask, stack } = phase4eConversation(t, { seed });
  const request = tasks(['task.plannedStart', 'task.plannedFinish', 'task.targetFinish'], { milestone: true });
  const result = await ask(turn({ request, charts: ['gantt', 'milestone'] }));
  assert.deepEqual(chartsOf(result).map(c => c.type), ['gantt', 'milestone'], result.answer.content);
  stack.db.tasks[0].TargetFinish = null;
  const next = await ask(turn({ request, chart: 'milestone' }));
  assert.ok(!chartsOf(next).length);
});

test('sıralı görev altkümesi tam nüfus yerine seçilen terminleri gösterir', async t => {
  const seed = rotaToolSeed();
  for (const row of seed.tasks) Object.assign(row, { PlannedStart: '2026-09-01', PlannedFinish: '2026-09-30' });
  const { ask } = phase4eConversation(t, { seed });
  for (const order of ['desc', 'asc']) {
    const request = { ...tasks(['task.targetFinish', 'task.plannedStart', 'task.plannedFinish'], { assignee: 'me' }),
      operation: 'rank', rank: { metric: 'task.targetFinish', order, limit: 3 } };
    const result = await ask(turn({ request, charts: ['timeline', 'gantt'] }));
    assert.deepEqual(chartsOf(result).map(c => c.type), ['timeline', 'gantt'], result.answer.content);
    if (order === 'desc') assert.ok(!result.analysisContext?.rows?.[0]);
  }
});

test('termin dönemlerinde doğrulanmış ölçüler sıralı, hareket kapsamı kısmi kalır', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.entries()) row.TargetFinish = `2026-${10 + i % 3}-15`;
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask(turn({ analysis: { scope: 'self', focus: ['schedule', 'status'] }, charts: ['heatmap', 'multiLine'] }));
  assert.deepEqual(chartsOf(result).map(chart => chart.type), ['heatmap', 'multiLine'], result.answer.content);
  assert.deepEqual(chartsOf(result)[1].items.map(row => row.values), [[1, 1], [3, 0], [2, 0]]);
  const partial = await ask(turn({ analysis: { scope: 'all', focus: ['activity', 'completed'], relativeWindow: 'last_90_days', bucket: 'month' }, chart: 'area' }));
  assert.equal(chartsOf(partial).length, 0, partial.answer.content);
  assert.match(partial.answer.content, /kapsam/);
});

test('yarı eşiği yalnız sorulan portföye aittir, iki işten biri tamamlandığında eşik sağlanır', async t => {
  const { ask } = phase4eConversation(t);
  const request = { ...portfolio(['tasks.open', 'tasks.done', 'tasks.overdue']), filters: { source: 'corporate' } };
  const scope = { scope: 'projects', focus: ['projects', 'status', 'overdue'] };
  for (const fields of [{ analysis: scope, request }, { analysis: { scope: 'self', focus: ['overview'], also: [scope] } }]) {
    const result = await ask(turn(fields));
    assert.match(result.answer.content, /Okuma Projesi.{0,80}%50/, result.answer.content);
    assert.doesNotMatch(result.answer.content, /hiçbirinde görünür görevlerin yarısı/);
  }
});

test('proje payları yığın ile aynı açık görev sütunundan gelir', async t => {
  const { ask } = phase4eConversation(t);
  const result = await ask(turn({ analysis, charts: ['stacked', 'donut'] }));
  const [bars, ring] = chartsOf(result);
  assert.equal(ring?.type, 'donut', result.answer.content);
  assert.deepEqual(ring.items.map(i => i.value).sort(), [1, 1, 2, 6]);
  assert.deepEqual(ring.items.map(i => i.label), bars.items.map(i => i.label));
  assert.deepEqual(ring.evidence, bars.evidence);
});

for (const missing of [true, false]) test(`kadro grafiği uyuşmayan verileri birleştirmez — ${missing ? 'eksik kişi' : 'değişen açık sayı'}`, async t => {
  const options = team();
  if (missing) options.seed.taskAssignees = options.seed.taskAssignees.filter(row => row.Sicil !== BENCH_PROFILES.A);
  const { ask, stack } = phase4eConversation(t, options);
  if (!missing) stack.db.aiToolFailure = { get 'task-facts'() {
    if (stack.db.aiToolLog.filter(row => row.query === 'task-facts').length === 3) {
      stack.db.tasks.find(row => row.Title === 'Faaliyet raporu taslağı').Status = 'done';
    }
    return null;
  } };
  const result = await ask(turn({ analysis: workload, chart: 'percentColumn' }));
  assert.ok(chartsOf(result).every(chart => chart.type === 'bar' && chart.items.length === 10), result.answer.content);
  assert.match(result.answer.content, /Kişi bazındaki durum kırılımı/);
  assert.match(result.answer.content, /Elif Arslan/);
});

test('tamamlanan kilometre taşları açık olanlarla karışmaz', async t => {
  const seed = rotaToolSeed();
  for (const task of seed.tasks) task.IsMilestone = ['Radar test planı', 'Gereksinim analizi'].includes(task.Title);
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask(turn({ chart: 'milestone', request: tasks(['task.targetFinish'], { status: ['done'], milestone: true }) }));
  assert.ok(result.inputs[0].messages.some(message => message.content?.includes('{"milestone":true,"status":["done"]}')));
  assert.deepEqual(chartsOf(result)[0]?.items.map(i => i.date), ['2026-09-05'], result.answer.content);
});

test('tablosuz görev grafikleri sonraki portföyden önce birlikte kalır', async t => {
  const seed = rotaToolSeed();
  const task = seed.tasks.find(row => row.Status === 'done');
  Object.assign(task, { PlannedStart: '2026-09-01', PlannedFinish: '2026-09-02', ActualFinish: '2026-09-03', IsMilestone: true });
  const { ask } = phase4eConversation(t, { seed });
  const request = tasks(['task.plannedStart', 'task.plannedFinish', 'task.actualFinish'], { status: ['done'], milestone: true });
  const result = await ask(turn({ request, additionalRequests: [portfolio(['tasks.open'])], charts: ['gantt', 'burnup'] }));
  assert.deepEqual(chartsOf(result).map(c => c.type), ['gantt', 'burnup'], result.answer.content);
  assert.ok(result.answer.content.indexOf('"burnup"') < result.answer.content.lastIndexOf('Okuma Projesi'));
});

test('ilk dokuz ve on projede sayfa sınırındaki eşitler aynı okuma içinde kalır', async t => {
  const seed = rotaToolSeed();
  const open = [7, 6, 6, 5, 4, 3, 2, 2, 1, 1, 1];
  seed.projects = open.map((n, i) => ({ ...seed.projects[0], ProjectId: '12000000-0000-4000-8000-' + String(i).padStart(12, '0'),
    ProjectCode: 'AL' + i, ProjectName: 'Deneme ' + i }));
  seed.tasks = seed.projects.flatMap((project, i) => Array.from({ length: open[i] }, (_, j) => ({
    ...seed.tasks[0], ProjectId: project.ProjectId, TaskId: '23000000-0000-4000-8000-' + String(10 * i + j).padStart(12, '0'), Status: 'planned' })));
  seed.taskAssignees = [];
  const { ask } = phase4eConversation(t, { seed });
  for (const limit of [9, 10]) {
    const request = { ...portfolio(['tasks.open']), operation: 'rank', rank: { metric: 'tasks.open', order: 'desc', limit } };
    request.population.sort = 'open_desc';
    const result = await ask(turn({ request }));
    assert.equal(result.evidence.length, 1, result.answer.content);
    assert.equal(new Set(result.answer.content.match(/Deneme \d+/g)).size, 11, result.answer.content);
    assert.equal(result.inputs.length, 1);
  }
});

const groups = (groupBy, metrics, filters = {}) => ({ operation: 'list', metrics, filters,
  population: { tool: 'rota_task_analytics', collection: 'groups', groupBy } });

test('atanmış kişilerin ölçü çiftleri ve proje çubuğunun ölçü adı korunur', async t => {
  const { ask } = phase4eConversation(t, team());
  for (const chart of ['scatter', 'bubble', 'heatmap']) {
    const request = groups('assignee', ['tasks.open', 'tasks.done', 'tasks.overdue'], { assignee: 'team' });
    const result = await ask(turn({ request, chart }));
    const spec = chartsOf(result)[0];
    assert.equal(spec?.type, chart, result.answer.content);
    assert.deepEqual(spec.items.slice(0, 2).map(i => i.values.slice(0, 2)), [[9, 3], [8, 2]]);
  }
  const bars = await ask(turn({ request: groups('project', ['tasks.done']), chart: 'bar' }));
  assert.ok(chartsOf(bars)[0]?.items.length >= 7, bars.answer.content);
  assert.match(chartsOf(bars)[0].title, /Tamamlanan görev/);
});

test('aylık alan serisi ölçüyü, sıralı tablo ise doğrulanmış ay dizisini korur', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.entries()) row.TargetFinish = '2026-' + [11, 11, 10, 12][i % 4] + '-15';
  const { ask } = phase4eConversation(t, { seed });
  for (const [metric, name] of [['tasks.total', 'Görev sayısı'], ['tasks.open', 'Açık görev'], ['tasks.done', 'Tamamlanan görev']]) {
    const result = await ask(turn({ request: groups('target_month', [metric], { assignee: 'me' }), chart: 'area' }));
    assert.equal(chartsOf(result)[0]?.series[0], name, result.answer.content);
  }
  const request = { ...groups('target_month', ['tasks.total', 'tasks.open', 'tasks.done']), operation: 'rank', rank: { metric: 'tasks.total', order: 'desc', limit: 3 } };
  const result = await ask(turn({ request, charts: ['pie', 'column', 'area'] }));
  assert.deepEqual(chartsOf(result).map(chart => chart.type), ['pie', 'column', 'area'], result.answer.content);
  assert.deepEqual(chartsOf(result)[2].items.map(row => row.label), ['Eki 2026', 'Kas 2026', 'Ara 2026']);
});

test('adaş projelerde kod ayırt eder ve ay biçiminde ad takvim boyutu oluşturmaz', async t => {
  const seed = rotaToolSeed();
  for (const project of seed.projects) project.ProjectName = 'Ortak';
  const { ask, stack } = phase4eConversation(t, { seed });
  const result = await ask(turn({ analysis, chart: 'stacked' }));
  const rows = chartsOf(result)[0]?.items;
  assert.equal(new Set(rows?.map(i => i.label)).size, 4, result.answer.content);
  for (const [i, project] of stack.db.projects.entries()) project.ProjectName = '2026-0' + (i + 1);
  const next = await ask(turn({ request: groups('project', ['tasks.total', 'tasks.done']), chart: 'multiLine' }));
  assert.equal(chartsOf(next).length, 0);
});

test('iki ayrı projenin kilometre taşları kaynaklarıyla birlikte gösterilir', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.filter(row => ['Radar test planı', 'Anten kalibrasyonu', 'Okuma görevi bir', 'Okuma görevi iki'].includes(row.Title)).entries()) {
    Object.assign(row, { IsMilestone: true, Status: 'planned', TargetFinish: '2026-10-' + (10 + i) });
  }
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask(turn({ analysis: { scope: 'project', names: ['Radar Modernizasyonu', 'Okuma Projesi'], focus: ['milestones'] }, chart: 'milestone' }, 'Radar Modernizasyonu ve Okuma Projesi için kilometre taşlarını çiz.'));
  assert.deepEqual(chartsOf(result).map(chart => chart.evidence[0]), ['R2', 'R4'], result.answer.content);
});

test('tek proje iki yüzde biçimini de bir tam okuma ile doldurur', async t => {
  const seed = rotaToolSeed();
  seed.projects = seed.projects.slice(0, 1);
  seed.tasks = seed.tasks.filter(task => task.ProjectId === seed.projects[0].ProjectId);
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask(turn({ analysis, charts: ['percentColumn', 'percentStacked'] }));
  assert.deepEqual(chartsOf(result).map(c => c.items.map(item => item.values)), [[[6, 2]], [[6, 2]]], result.answer.content);
  assert.equal(result.evidence.length, 1);
});

test('aynı ad ve örtüşen plan aralıklarında proje ile tarih birlikte ayırt eder', async t => {
  const seed = rotaToolSeed();
  seed.tasks = seed.tasks.filter(row => ['Radar test planı', 'Anten kalibrasyonu', 'Okuma görevi bir'].includes(row.Title));
  seed.tasks.forEach((row, i) => Object.assign(row, { Title: 'Kontrol', PlannedStart: '2026-09-01', PlannedFinish: i === 1 ? '2026-09-18' : '2026-09-12' }));
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask(turn({ chart: 'gantt', request: tasks(['task.plannedStart', 'task.plannedFinish'], {}) }));
  assert.equal(new Set(chartsOf(result)[0]?.items.map(item => item.label)).size, 3, result.answer.content);
});

test('altı açık yön örtük dökümden önceliklidir ve katmanlı portföy aynı projeyi iki kez okumaz', async t => {
  const { ask } = phase4eConversation(t, team());
  const full = await ask(turn({ analysis: { scope: 'projects', focus: ['status', 'workload', 'overdue', 'upcoming', 'critical', 'milestones'] } }));
  assert.equal(full.analysisContext?.scope, 'projects', full.answer.content);
  assert.equal(full.evidence.length, 6);
  const result = await ask(turn({ analysis: { scope: 'projects', focus: ['projects', 'status'], also: [{ scope: 'self', focus: ['overview'] }] }, chart: 'stackedColumn' }));
  assert.equal(chartsOf(result)[0]?.type, 'stackedColumn', result.answer.content);
  assert.ok(!result.evidence.some(row => row.data?.groupBy === 'project'));
});

test('haftalık termin ölçüleri kronolojik gelir ve eksik ölçünün yerine sıfır eklenmez', async t => {
  const { ask } = phase4eConversation(t);
  const request = groups('date_week', ['tasks.total', 'tasks.open', 'tasks.done'], { dateField: 'targetFinish', dateFrom: '2026-08-31', dateTo: '2026-09-27' });
  const result = await ask(turn({ request, charts: ['multiLine', 'area'] }));
  assert.equal(chartsOf(result).length, 2, result.answer.content);
  for (const chart of chartsOf(result)) assert.deepEqual(chart.items.map(item => item.values.slice(1)), [[0, 1], [1, 0], [2, 0], [1, 1]]);
});

test('tam aylık gruplarda saçılım ve balon aynı doğrulanmış ölçüleri kullanır', async t => {
  const seed = rotaToolSeed();
  for (const [i, row] of seed.tasks.entries()) row.TargetFinish = '2026-' + [11, 11, 10, 12][i % 4] + '-15';
  const { ask } = phase4eConversation(t, { seed });
  const request = groups('target_month', ['tasks.total', 'tasks.open', 'tasks.done']);
  const result = await ask(turn({ request, charts: ['scatter', 'bubble'] }));
  const [scatter, bubble] = chartsOf(result);
  assert.deepEqual([scatter?.type, bubble?.type], ['scatter', 'bubble'], result.answer.content);
  assert.equal(bubble.items.length, 3);
  assert.deepEqual(scatter.items, bubble.items.map(({ label, values }) => ({ label, values: values.slice(0, 2) })));
  assert.ok(bubble.items.every(({ values: [total, open, done] }) => total === open + done));
});

test('tek kişilik kadro eşleştiğinde çizilemeyen karşılaştırmanın nedenini açıklar', async t => {
  const options = team();
  options.seed.executiveScope = options.seed.executiveScope.filter(row => row.EmployeeSicil === BENCH_PROFILES.A);
  const { ask } = phase4eConversation(t, options);
  const result = await ask(turn({ analysis: workload, chart: 'stackedColumn' }));
  assert.equal(result.evidence.find(row => row.data.people).data.people.length, 1);
  assert.match(result.answer.content, /yalnız bir kişi/);
  assert.equal(chartsOf(result).length, 0);
});

test('aynı kişi ve açık sayı farklı proje veya ekip nüfuslarını birleştirmez', async () => {
  const { matchedWorkload } = await import('../src/server/ai/assistant/analysisRows.js');
  const project = '12000000-0000-4000-8000-00000000000a';
  const part = (split, projectId, filters = { assignee: 'team' }) => {
    const tool = split ? 'rota_task_analytics' : 'rota_workload_summary';
    const data = { filters: { ...filters, projectId }, ...(split ? { groups: [{ key: 'sicil:123', open: 4 }] } : { people: [{ sicil: 123, openTasks: 4 }] }) };
    return { request: { population: { tool }, filters, entities: projectId ? [{ type: 'project', id: projectId }] : [] },
      entries: [{ tool, id: 'R1', payload: { data } }], verdict: { kind: 'grounded', presentation: {}, citedIds: ['R1'] } };
  };
  const scoped = part(false, project), all = part(false);
  assert.equal(matchedWorkload([scoped], part(true)), null);
  assert.equal(matchedWorkload([all], part(true, project)), null);
  assert.equal(matchedWorkload([all], part(true, null, { assignee: 'team', teamLevel: 'unit' })), null);
  assert.equal(matchedWorkload([all], part(true, null, { assignee: 'team', dateFrom: today })), null);
  assert.equal(matchedWorkload([scoped, all], part(true)).owner, all);
  assert.deepEqual(matchedWorkload([all, scoped], part(true, project.toUpperCase())).keys, ['sicil:123']);
  const split = part(true);
  for (const count of [null, 0]) {
    all.entries.at(0).payload.data.people.at(0).openTasks = count;
    split.entries.at(0).payload.data.groups.at(0).open = count;
    assert.equal(Boolean(matchedWorkload([all], split).keys), count === 0);
  }
});

test('dokuz projede genel halka durumu gösterir, açık proje dağılımının yerine geçmez', async t => {
  const { ask } = phase4eConversation(t, team());
  for (const focus of [['overview'], ['upcoming'], ['milestones'], ['critical'], ['overdue'], ['upcoming', 'milestones'], ['status'], ['projects']]) {
    const result = await ask(turn({ analysis: { scope: 'projects', focus }, chart: 'donut' }));
    const [ring] = chartsOf(result);
    assert.equal(result.evidence.find(row => row.data.projects).data.projects.length, 9);
    if (focus.includes('projects')) {
      assert.equal(ring, undefined);
      assert.match(result.answer.content, /6 öğelik/);
      assert.ok(!result.evidence.some(row => row.data.groupBy === 'status'));
    } else {
      assert.equal(ring?.type, 'donut', result.answer.content);
      assert.match(ring.title, /durum dağılımı/);
      assert.equal(ring.items.length, 3);
      assert.equal(result.evidence.filter(row => row.data.groupBy === 'status').length, 1);
    }
  }
});

test('küçük portföy halkası ile kişisel proje grafiği nüfusu ve ölçüyü iki dilde adlandırır', async t => {
  const { ask } = phase4eConversation(t);
  for (const language of ['tr', 'en']) {
    for (const subject of [{ scope: 'projects', focus: ['overview'] }, { scope: 'self', focus: ['projects', 'status'] }]) {
      const result = await ask(turn({ language, analysis: subject, chart: 'donut' }));
      const [ring] = chartsOf(result);
      assert.equal(ring.type, 'donut');
      assert.match(ring.title, language === 'tr' ? /proje/i : /project/i);
      assert.match(ring.title, language === 'tr' ? /açık/i : /open/i);
    }
  }
});

test('açık görev kırılımı gecikmiş işlerin sayısını iki kez toplamaz', async t => {
  const { ask } = phase4eConversation(t);
  const result = await ask(turn({ request: portfolio(['tasks.open', 'tasks.overdue']), chart: 'stackedColumn' }));
  const [chart] = chartsOf(result);
  assert.equal(chart?.type, 'stackedColumn', result.answer.content);
  assert.equal(chart.series[1], 'Diğer açık görev');
  assert.doesNotMatch(result.answer.content, /bu veri yok/);
  const rows = result.evidence.find(item => item.tool === 'rota_portfolio_summary').data.projects;
  assert.deepEqual(chart.items.map(item => item.values), rows.map(row => [row.tasks.overdue, row.tasks.open - row.tasks.overdue]));
});

test('proje gruplarında açık ve gecikmiş işler yığılmış sütun olarak doğrulanır', async t => {
  const { ask } = phase4eConversation(t);
  const result = await ask(turn({ request: groups('project', ['tasks.open', 'tasks.overdue']), chart: 'stackedColumn' }));
  const [chart] = chartsOf(result);
  assert.equal(chart?.type, 'stackedColumn', result.answer.content);
  assert.doesNotMatch(result.answer.content, /bu veri yok/);
  const rows = result.evidence.find(item => item.tool === 'rota_task_analytics').data.groups;
  assert.deepEqual(chart.items.map(item => item.values), rows.map(row => [row.overdue, row.open - row.overdue]));
});
