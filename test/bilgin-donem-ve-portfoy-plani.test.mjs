import assert from 'node:assert/strict';
import test from 'node:test';
import { phase4eConversation, renderedCharts } from './helpers/phase4eScenario.mjs';
import { NOW, rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { analyticalCharts } from '../src/domain/ai/groundedComposition.js';

const { unpackTypedPlan, planShapeHints } = await import('../src/server/ai/tools/executionSet.js');
const { plannerExamples } = await import('../src/server/ai/assistant/groundedPrompt.js');
const plan = fields => ({ intent: 'rota', language: 'tr', ...fields });
const unpack = fields => unpackTypedPlan({ toolCalls: [{ name: 'rota_plan', arguments: JSON.stringify(plan(fields)) }] }, { today: '2026-09-30' }).plan;
const mixed = { scope: 'all', focus: ['completed', 'created', 'activity', 'horizons'], relativeWindow: 'today', compare: 'next_30_days' };

for (const [relativeWindow, start, compare] of [['today', '2026-09-30', 'next_30_days'], ['last_30_days', '2026-09-01'], ['last_90_days', '2026-07-03', 'next_30_days']]) {
  test(`hareket dönemi ile teslim ufku kendi kanıtlarını kullanır — ${relativeWindow}`, async t => {
    const { ask } = phase4eConversation(t);
    const result = await ask({ text: 'Dönem hareketlerini ve önümüzdeki otuz günün teslimlerini göster.', plan: plan({ analysis: { ...mixed, relativeWindow, compare } }) });
    assert.equal(result.answer.finishReason, 'stop', result.answer.content);
    assert.equal(result.inputs.length, 1);
    const filters = result.evidence.map(item => item.data.filters);
    for (const field of ['actualFinish', 'createdAt', 'period']) {
      const read = filters.find(item => (item.dateField || item.activityView) === field);
      assert.deepEqual([read.dateFrom, read.dateTo], [start, '2026-09-30']);
    }
    const horizon = result.evidence.find(item => item.data.groupBy === 'due_horizon').data.filters;
    assert.deepEqual([horizon.dateFrom, horizon.dateTo], ['2026-09-30', '2026-10-29']);
    assert.match(result.answer.content, /7 gün içinde .*14 gün içinde .*30 gün içinde/);
    assert.doesNotMatch(result.answer.content, /hesaplanamaz/);
  });
}

test('yalnız teslim ufkuna ait farklı tarih açıklanır ve çelişkili hareket dönemleri reddedilir', async t => {
  for (const [changes, issue] of [
    [{ compare: 'next_7_days' }, 'compare:futureWindow'],
    [{ focus: ['activity'] }, 'compare:futureWindow'],
    [{ relativeWindow: 'next_14_days' }, 'focus:futureWindow'],
    [{ compareFrom: '2026-09-01', compareTo: '2026-09-16' }, 'compare:conflict'],
    [{ dateTo: '2026-10-31' }, 'relativeWindow:conflict']
  ]) assert.throws(() => unpack({ analysis: { ...mixed, ...changes } }), error => error.details.includes(`$.analysis.${issue}`));
  const { ask } = phase4eConversation(t);
  const result = await ask({ text: 'Geçen ayın teslim ufuklarını göster.', plan: plan({ analysis: { scope: 'all', focus: ['horizons'], relativeWindow: 'last_month' } }) });
  assert.match(result.answer.content, /Ağustos 2026.*hesaplanamaz/);
});

test('geçmiş 90 gün ile yaklaşan teslimler tek ve çok kapsamlı planda aynı biçimde çelişir', () => {
  const layer = { scope: 'self', focus: ['upcoming'], relativeWindow: 'last_90_days' };
  for (const analysis of [layer, [{ ...layer, scope: 'team', focus: ['completed'] }, layer]]) {
    assert.throws(() => unpack({ analysis }), error => error.details.includes('$.analysis.dateTo:past'));
  }
});

test('eski grafik yazımları ilk türü korur ve ayrı istenen türleri birleştirmez', async t => {
  const analysis = { scope: 'projects', focus: ['projects', 'status'] };
  for (const [chart, first] of [['pie', 'donut'], ['donut', 'pie'], ['column', 'bar'], ['bar', 'column']]) {
    const charts = [first, chart];
    const result = unpack({ chart, charts, analysis });
    assert.equal(result.chart, first);
    assert.deepEqual(result.charts, charts);
  }
  for (const chart of ['donut', 'radar']) {
    assert.throws(() => unpack({ chart, charts: ['bar', 'donut'], analysis }), error => error.details.includes('$.charts:enum'));
  }
  assert.match(planShapeHints(['$.charts:enum']).join(' '), /chart = charts\[0\]/);
  const { ask } = phase4eConversation(t);
  const result = await ask({ text: 'Projeleri çubuk, durumları halka grafikte çiz.', plan: plan({ chart: 'column', charts: ['bar', 'donut'], analysis }) });
  assert.equal(result.inputs.length, 1);
  assert.deepEqual(renderedCharts(result.answer.content).map(item => item.type).sort(), ['bar', 'donut']);
});

test('oluşturma ve tamamlama hareketlerinin karşılaştırmasında toplam hareket yedek seri olamaz', () => {
  const analysis = { scope: 'all', focus: ['activity'], relativeWindow: 'last_90_days', bucket: 'month' };
  for (const chart of ['multiLine', 'area']) {
    const result = unpack({ analysis, chart });
    const read = result.additionalRequests.find(item => item.population.collection === 'series');
    assert.equal(read.filters.activityView, 'month');
    const values = new Map([['activity.events', 20], ['activity.creationEvents', 2], ['activity.completionEvents', 4]]);
    const labels = ['2026-07', '2026-08', '2026-09'];
    const columns = read.metrics.map(label => ({ label, numeric: true }));
    const rows = labels.map((key, i) => {
      const cells = read.metrics.map(metric => [{ value: values.get(metric) + i, semantic: { metric, measure: 'events', series: { key } } }]);
      return { cells, entries: cells.map(([fact]) => ({ fact })) };
    });
    const candidates = () => analyticalCharts({ group: { tool: read.population.tool, evidenceId: 'R2' }, described: { columns, rows },
      labels, complete: true, dated: true, requested: [chart] });
    assert.deepEqual(candidates()[0].stacked.map(item => item.values), [[2, 4], [3, 5], [4, 6]]);
    rows.at(1).cells.at(read.metrics.indexOf('activity.creationEvents')).pop();
    assert.deepEqual(candidates(), []);
  }
});

test('ilk beş proje örneği 26 görünür projede yalnız doğrulanmış ilk beşi döndürür', async t => {
  const [text, example] = plannerExamples(NOW).find(([, item]) => item.request?.population?.tool === 'rota_portfolio_summary');
  const seed = rotaToolSeed();
  for (let i = 1; i <= 22; i++) {
    const ProjectId = `12000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    seed.projects.push({ ...seed.projects[0], ProjectId, ProjectName: `Ek proje ${i}`, ProjectCode: `P${i}` });
    for (let j = 0; j < i; j++) seed.tasks.push({ ProjectId, TaskId: `22000000-0000-4000-8000-${String(100 * i + j).padStart(12, '0')}`,
      Title: `İş ${i} / ${j}`, Status: 'planned', Priority: 'medium' });
  }
  const { ask } = phase4eConversation(t, { seed });
  const result = await ask({ text, plan: example });
  assert.equal(result.answer.finishReason, 'stop', result.answer.content);
  assert.equal(result.inputs.length, 1);
  assert.equal(result.evidence[0].totalCount, 26);
  assert.equal(result.evidence[0].complete, false);
  const rows = result.answer.content.split('\n').filter(line => line.includes(' · Ek proje '));
  assert.deepEqual(rows, [22, 21, 20, 19, 18].map(i => `| P${i} · Ek proje ${i} | ${i} |`));
});

test('geçmiş kıyastan teslimlere geçerken sekizinci ile otuzuncu gün arasındaki işler korunur', async t => {
  const seed = rotaToolSeed();
  seed.tasks[0].TargetFinish = '2026-10-29';
  const { ask } = phase4eConversation(t, { seed });
  const analysis = { scope: 'self', focus: ['completed', 'horizons'], relativeWindow: 'last_30_days', compare: 'previous' };
  const first = await ask({ text: 'Kapanışları karşılaştır ve teslim ufuklarını göster.', plan: plan({ analysis }) });
  assert.equal(first.analysisContext.compare, 'previous');
  const follow = { scope: 'previous', focus: ['upcoming'] };
  const next = await ask({ text: 'Yaklaşan teslimler hangileri?', plan: plan({ analysis: follow }) });
  const { filters, tasks } = next.evidence.find(item => item.data.tasks).data;
  assert.deepEqual([filters.dateFrom, filters.dateTo], ['2026-09-30', '2026-10-29']);
  assert.ok(tasks.some(task => task.targetFinish >= '2026-10-07'));
  assert.equal(next.analysisContext.compare, undefined);
  const { resolveAnalysisBrief } = await import('../src/server/ai/tools/analysisPlan.js');
  const options = { today: '2026-10-01', previous: first.analysisContext };
  assert.equal(resolveAnalysisBrief(follow, options).relativeWindow, 'next_30_days');
  assert.equal(resolveAnalysisBrief({ ...follow, compare: 'previous' }, options).compare, 'previous');
  assert.equal(resolveAnalysisBrief({ ...follow, relativeWindow: 'next_7_days' }, options).relativeWindow, 'next_7_days');
  assert.equal(resolveAnalysisBrief({ ...follow, focus: ['completed'] }, options).compare, 'previous');
});

test('bütçede açık portföy listesi yalnız aynı nüfusun tüm gerekli ölçülerini karşılıyorsa not düşer', () => {
  const analysis = { scope: 'projects', focus: ['overview', 'workload', 'overdue', 'upcoming', 'critical'] };
  const original = unpack({ analysis });
  const list = original.additionalRequests.find(item => item.population.collection === 'projects');
  const extra = { ...list, metrics: [...list.metrics, 'tasks.total'] };
  for (const [request, omitted] of [[list, false], [extra, false], [{ ...extra, filters: { source: 'corporate' } }, true],
    [{ ...extra, metrics: ['project.name', 'tasks.total'] }, true]]) {
    const result = unpack({ analysis, request });
    assert.equal(result.analysis.sections, undefined);
    assert.equal(Boolean(result.analysis.omitted), omitted);
    assert.equal(result.additionalRequests.length, 5);
  }
  const layered = unpack({ analysis: { ...analysis, focus: ['overview', 'overdue', 'upcoming', 'critical', 'projects'], also: [{ scope: 'self', focus: ['overview'] }] }, request: extra });
  assert.ok(layered.analysis.sections.length);
  assert.equal(layered.analysis.omitted, undefined);
});

test('ilk on beş proje isteği tam listeye dönüşmez ve ek model turu açmaz', async t => {
  const { ask } = phase4eConversation(t);
  const [, sample] = plannerExamples(NOW).find(([, item]) => item.request?.population?.tool === 'rota_portfolio_summary');
  const request = { ...sample.request, rank: { ...sample.request.rank, limit: 15 } };
  for (const fields of [{ request }, { intent: 'abstain', abstain: { reason: 'calculation' } }]) {
    const result = await ask({ text: 'Açık iş sayısına göre ilk 15 proje', plan: plan(fields) });
    assert.equal(result.inputs.length, 1);
    assert.equal(result.evidence.length, 0);
    assert.match(result.answer.content, /1 ile 10/);
    assert.ok(result.inputs[0].messages.some(message => message.content?.includes('İlk N isteğini tam listeye (list) çevirme')));
  }
});
