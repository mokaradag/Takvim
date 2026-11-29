/**
 * Bilgin ICE-2 — kanıt kartı kapsamı: sahibinin soru kümesi üzerinde belirlenimci uçtan uca muhasebe (model çağrısı yok).
 *
 * Kıyas kümelerinin (yönetim analizi, yönetici zekâsı, dönemsel/tarihsel zekâ ve saldırgan dönem soruları) altın planları
 * ÜRETİMDEKİ asistan hizmetinden (yetki, araçlar, canlı nüfus kaydı, sunucu düzeni, son yetki doğrulaması, teslim) sentetik
 * veriyle geçer. Teslim edilen yanıtın her kalın iddiası uygulamadan bağımsız kurallarla sınıflanır (bkz.
 * test/helpers/evidenceCoverage.mjs). Kabul ölçütleri:
 *   - yanlış bağlı iddia: 0 (sayı/yüzde/ad kartla aynı; "gecikmiş/tamamlanan/açık" nitelemesi kart satırlarıyla çelişmez),
 *   - beklenmedik bağsız görev sayısı: 0 (her bağsız görev sayısının gerekçesi vardır),
 *   - her tanımlayıcı istemcinin katı doğrulamasından geçer ve her bağ teslim edilen metnin aynı kalın düğümündedir.
 * Rapor için: EVIDENCE_COVERAGE_OUT=rapor.json node --test test/ai-evidence-coverage.test.mjs (rapor içerik özeti taşır;
 * yalnızca sentetik veridir, depoya eklenmez).
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { phase4eConversation, turnViolations } from './helpers/phase4eScenario.mjs';
import { analysisBenchmarkSeed, BENCH_PROFILES } from './helpers/analysisBenchmarkSeed.mjs';
import { executiveBenchmarkSeed, EXEC_PROFILES } from './helpers/executiveBenchmarkSeed.mjs';
import { temporalBenchmarkSeed, TEMPORAL_PROFILES } from './helpers/temporalBenchmarkSeed.mjs';
import { NOW } from './helpers/aiToolFixtures.mjs';
import { businessDate } from '../src/domain/calendar/businessDate.js';
import { uiRunDay } from '../scripts/ui-acceptance/uiSeed.mjs';
import { temporalViolations, temporalPopulationViolations, resolveDays } from './helpers/temporalScenario.mjs';
import { accountAnswer, claimCategory, claimNumber, claimPercent, descriptorProblems, fixtureTaskExpectation, incorrectBinding, selectEvidenceCases, taskClaimProblems } from './helpers/evidenceCoverage.mjs';

const { EVIDENCE_CARD_VERSION, normalizeEvidenceCards, hasBindingMarks } = await import('../src/domain/ai/evidenceCards.js');
const { strongTexts } = await import('../src/features/ai/assistant/evidenceCardAnchors.js');

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const analysis = load('bilgin-analysis-benchmark.json');
const executive = load('bilgin-executive-benchmark.json');
const temporal = load('bilgin-temporal-benchmark.json');
const analysisToday = process.env.UI_RUN_DAY ? uiRunDay() : businessDate(NOW);
const resolver = (today) => (plan) => JSON.parse(JSON.stringify(plan).replace(/"T\+(-?\d+)"/g, (_, offset) => `"${new Date(Date.parse(`${today}T00:00:00Z`) + Number(offset) * 86400000).toISOString().slice(0, 10)}"`));

const SCENARIOS = [
  ...analysis.original.filter((item) => item.plan).map((item) => ({ set: 'analiz', item, seed: () => analysisBenchmarkSeed(analysisToday), today: analysisToday, sicil: BENCH_PROFILES[item.profile], resolve: resolver(analysisToday) })),
  ...executive.scenarios.filter((item) => item.plan).map((item) => ({ set: 'yönetici', item, seed: () => executiveBenchmarkSeed(executive.today), today: executive.today, sicil: EXEC_PROFILES[item.profile], resolve: resolver(executive.today) })),
  ...[...temporal.targeted, ...temporal.adversarial].filter((item) => item.plan).map((item) => ({ set: 'dönemsel', item, seed: () => temporalBenchmarkSeed(temporal.today), today: temporal.today, sicil: TEMPORAL_PROFILES[item.profile], resolve: resolveDays }))
];

const report = [];

for (const scenario of SCENARIOS) {
  const { item } = scenario;
  test(`kanıt kapsamı ${scenario.set}:${item.id} — her görev sayısı doğru bağlı ya da gerekçeli bağsız, yanlış bağ yok`, async (t) => {
    const seed = scenario.seed();
    const names = new Set([...seed.people.map((person) => person.DisplayName), ...seed.projects.map((project) => project.ProjectName), ...seed.tasks.map((task) => task.Title)].filter(Boolean));
    const { ask } = phase4eConversation(t, { sicil: scenario.sicil, seed, now: new Date(`${scenario.today}T09:00:00Z`) });
    const detail = item.detail || item.expect?.detail || null;
    const result = await ask({ text: item.text, plan: scenario.resolve(item.plan) }, { ...(detail ? { detail } : {}), includeText: item.includeText === true });
    const content = String(result.answer.content || '');
    assert.equal(hasBindingMarks(content), false, 'teslim edilen metin işaret taşımaz');
    const cards = result.done.evidenceCards ? normalizeEvidenceCards(result.done.evidenceCards) : null;
    if (result.done.evidenceCards) assert.ok(cards, 'tanımlayıcı istemcinin katı doğrulamasından geçmeli');
    const strong = strongTexts(content);
    for (const anchor of cards?.anchors || []) assert.equal(strong[anchor.strong], anchor.text, 'bağ aynı kalın düğüme işaret etmeli');
    const expect = item.expect || {};
    const expectedClaim = fixtureTaskExpectation({ evidence: result.evidence, seed, sicil: scenario.sicil, today: scenario.today,
      taskPopulations: expect.taskPopulations });
    const claims = accountAnswer({ content, cards, finish: result.answer.finishReason, names, expectedClaim });
    const finish = expect.finish || (expect.finishNot === 'stop' ? null : 'stop');
    const problems = descriptorProblems(content, result.done.evidenceCards);
    if (finish && result.answer.finishReason !== finish) problems.push(`beklenen bitiş: ${finish}`);
    if (expect.finishNot && result.answer.finishReason === expect.finishNot) problems.push(`yasak bitiş: ${expect.finishNot}`);
    if (!content.trim()) problems.push('yanıt boş');
    if (scenario.set === 'dönemsel') {
      problems.push(...temporalViolations(result, expect, { includeText: item.includeText === true }),
        ...temporalPopulationViolations(result, item.plan.analysis, seed, expect));
    } else {
      problems.push(...turnViolations(result, expect));
    }
    if (result.answer.finishReason === 'stop') {
      if (!result.evidence.length || !/【R\d+】/u.test(content)) problems.push('kanıtlı yanıt yok');
      problems.push(...taskClaimProblems(claims, expect));
    }
    report.push({ id: `${scenario.set}:${item.id}`, finish: result.answer.finishReason, problems, cards: cards?.cards.length || 0, ...(process.env.EVIDENCE_COVERAGE_TEXT ? { content } : {}),
      claims: claims.map(({ text, category, bound, card, result: outcome, reason, sentence, identityVerified, membership }) => ({ text, category, bound, ...(identityVerified ? { identityVerified, membership } : {}), ...(card ? { card } : {}), result: outcome, ...(reason ? { reason } : {}), ...(process.env.EVIDENCE_COVERAGE_TEXT ? { sentence } : {}) })) });
    assert.deepEqual(problems, [], 'vakanın beklenen sonucu ve kapsamı doğrulanmalı');
    const wrong = claims.filter((claim) => claim.result === 'yanlış-bağlı');
    assert.deepEqual(wrong.map((claim) => `${claim.text}: ${claim.reason} — ${claim.sentence}`), [], 'yanlış bağlı iddia olmamalı');
    const missing = claims.filter((claim) => claim.result === 'beklenmedik-bağsız');
    assert.deepEqual(missing.map((claim) => `${claim.text} — ${claim.sentence}`), [], 'gerekçesiz bağsız görev sayısı olmamalı');
  });
}

test.after(() => {
  const totals = {};
  for (const entry of report) for (const claim of entry.claims) {
    const key = `${claim.category}|${claim.result}`;
    totals[key] = (totals[key] || 0) + 1;
  }
  const reasons = {};
  for (const entry of report) for (const claim of entry.claims.filter((item) => item.reason && item.result === 'gerekçeli-bağsız')) reasons[claim.reason] = (reasons[claim.reason] || 0) + 1;
  const taskCounts = report.flatMap(row => row.claims).filter(claim => claim.category === 'taskCount');
  if (process.env.EVIDENCE_COVERAGE_OUT) writeFileSync(process.env.EVIDENCE_COVERAGE_OUT, JSON.stringify({
    expected: SCENARIOS.length, scenarios: report.length,
    exactIdentityChecks: taskCounts.filter(claim => claim.membership === 'tam').length,
    previewIdentityChecks: taskCounts.filter(claim => claim.membership === 'önizleme').length,
    totals, reasons, report
  }, null, 1));
});

test('görev nüfusu aynı büyüklükteki başka kimlikleri reddeder', () => {
  const claim = { category: 'taskCount', text: '2', before: '', after: ' gecikmiş görev' };
  const card = { kind: 'tasks', total: 2, items: [{ id: 'a', overdue: true }, { id: 'b', overdue: true }] };
  assert.equal(incorrectBinding(claim, card, { kind: 'tasks', taskIds: ['a', 'b'] }), null);
  assert.match(incorrectBinding(claim, card, { kind: 'tasks', taskIds: ['c', 'd'] }), /kimlikleri/);
  assert.match(incorrectBinding(claim, { ...card, items: [{ id: 'a', overdue: false }, card.items[1]] }), /gecikmiş/);
});

test('yüzde ve varlık sınıflandırması Türkçe ve İngilizce binlik ayırıcılarını korur', () => {
  assert.equal(claimPercent('%1.250,5'), 1250.5);
  assert.equal(claimPercent('1,250.5%'), 1250.5);
  assert.equal(claimNumber("1.250'si"), 1250);
  assert.equal(claimNumber('1,250'), 1250);
  assert.equal(claimCategory({ text: '12', before: 'Gecikmiş görevi olan proje sayısı ', after: '.' }), 'entityCount');
});

test('boş ve geçersiz açık nitelendirme seçimleri reddedilir', () => {
  const cases = [{ id: 'ilk' }, { id: 'ikinci' }];
  assert.deepEqual(selectEvidenceCases(cases, undefined), cases);
  assert.deepEqual(selectEvidenceCases(cases, 'ikinci'), [cases[1]]);
  for (const input of ['', ' , ', 'ilk,yanlış']) assert.throws(() => selectEvidenceCases(cases, input), /Geçersiz kanıt/);
});

test('hesap sonucu doğru yazılsa bile çelişkili işlenenler reddedilir', () => {
  const claim = { category: 'percent', text: '%30', before: '', after: '' };
  const card = (denominator) => ({ kind: 'calc', result: '%30',
    metrics: [{ value: '12' }, { value: String(denominator) }], formula: `12 / ${denominator} × 100 = %30` });
  assert.equal(incorrectBinding(claim, card(40)), null);
  assert.match(incorrectBinding(claim, card(50)), /işlenenlerden/);
  assert.match(incorrectBinding(claim, card(0)), /formülü/);
  assert.match(incorrectBinding(claim, { ...card(40), formula: '12 / 40 × 100 = %35' }), /formüldeki/);
});

test('ölçü etiketi ve niteleme sayının iki yanında da kart üyeliğini sınar', () => {
  const item = { id: 'a', overdue: false, status: 'done' };
  const single = { kind: 'task', items: [item] };
  const overdue = { category: 'taskCount', text: '1', before: 'Gecikmiş ', after: ' görev' };
  assert.match(incorrectBinding(overdue, single), /gecikmiş/u);
  assert.equal(incorrectBinding(overdue, { ...single, items: [{ ...item, overdue: true, status: 'todo' }] }), null);
  assert.equal(claimCategory({ text: '2', before: 'Gecikmiş görev: ', after: '' }), 'taskCount');
  assert.equal(claimCategory({ text: '%30', before: '', after: '' }, new Set(['%30'])), 'name');
  const entity = { text: '3', before: '', after: ' active people with overdue tasks' };
  assert.equal(claimCategory(entity), 'entityCount');
  assert.match(incorrectBinding({ ...entity, category: 'entityCount' }, { kind: 'projects', total: 3 }), /varlık türü/u);
});

test('bağımsız görev ve varlık nüfusları kırpılmış önizlemede yinelenemez', () => {
  const claim = { category: 'taskCount', text: '3', before: '', after: ' görev' };
  const taskIds = ['a', 'b', 'c'];
  const preview = { kind: 'tasks', total: 3, items: [{ id: 'a' }, { id: 'b' }] };
  assert.equal(incorrectBinding(claim, preview, { taskIds }), null);
  assert.match(incorrectBinding(claim, { ...preview, items: [{ id: 'a' }, { id: 'a' }] }, { taskIds }), /kimlikleri/u);
  const entities = { category: 'entityCount', text: '3', before: '', after: ' proje' };
  const projects = { kind: 'projects', total: 3, rows: [{ name: 'A' }, { name: 'A' }] };
  assert.match(incorrectBinding(entities, projects, { entityNames: new Set(['A', 'B', 'C']) }), /varlıkları/u);
  const taskName = { category: 'name', text: 'Aynı ad', before: '', after: '' };
  assert.match(incorrectBinding(taskName, { kind: 'task', title: 'Aynı ad', items: [{ id: 'b' }] }, { kind: 'task', taskIds: ['a'] }), /kimlikleri/u);
  assert.equal(incorrectBinding(taskName, { kind: 'task', title: 'Aynı ad', items: [{ id: 'a' }] }, { kind: 'task', taskIds: ['a'] }), null);
});

test('Türkçe dönem farkında yön de büyüklük kadar doğrulanır', () => {
  const card = { kind: 'compare', metrics: [{ value: '8' }, { value: '6' }] };
  const claim = { category: 'taskCount', text: '2', before: '(' };
  assert.equal(incorrectBinding({ ...claim, after: ' görev az' }, card), null);
  assert.match(incorrectBinding({ ...claim, after: ' görev fazla' }, card), /yönü/u);
  assert.match(incorrectBinding({ ...claim, text: '6', after: ' görev az' }, card), /ilgili alan/u);
});

test('sayım uyuşmadığında sentetik nüfus beklentisi korunur', () => {
  const seed = { projects: [{ ProjectId: 'p', SourceType: 'MANUAL', LeadSicil: 1 }], people: [], executiveScope: [],
    taskAssignees: [{ TaskId: 'a', Sicil: 1 }, { TaskId: 'b', Sicil: 1 }, { TaskId: 'c', Sicil: 2 }],
    tasks: ['a', 'b', 'c'].map(TaskId => ({ TaskId, ProjectId: 'p', Status: 'planned', TargetFinish: '2026-09-20' })) };
  const expectation = fixtureTaskExpectation({ evidence: [{ evidenceId: 'R1', tool: 'rota_task_analytics',
    totalCount: 1, data: { filters: { assignee: 'me' } } }], seed, sicil: 1, today: '2026-09-30' });
  const claim = { category: 'taskCount', text: '1', before: '', after: ' gecikmiş görev', evidenceIds: ['R1'] };
  const expected = expectation(claim);
  assert.deepEqual(expected, { taskIds: ['a', 'b'] });
  assert.match(incorrectBinding(claim, { kind: 'tasks', total: 1, items: [{ id: 'a', overdue: true }] }, expected), /kimlikleri/u);
});

test('görev nitelemesi etikette ve addan sonra da aynı cümlede doğrulanır', () => {
  for (const [content, status, expected] of [
    ['Open tasks: **2**', 'done', /açık/u],
    ['Gecikmiş görevler: **2**', 'todo', /gecikmiş/u],
    ['Gecikmiş: **2** görev', 'todo', /gecikmiş/u],
    ['Tamamlanmış (**2** görev)', 'todo', /tamamlanmış/u],
    ['**2** tasks completed.', 'todo', /tamamlanmış/u],
    ['**2** tasks. Completed today: the report.', 'todo', null]
  ]) {
    const [claim] = accountAnswer({ content, finish: 'stop' });
    assert.equal(claim.category, 'taskCount');
    const card = { kind: 'tasks', total: 2, items: [{ status }, { status }] };
    const issue = incorrectBinding(claim, card);
    if (expected) assert.match(issue, expected);
    else assert.equal(issue, null);
  }
});

test('tek nüfusun her görevi gecikmişse eşitlik muafiyeti uygulanmaz', () => {
  const [single] = accountAnswer({ content: 'There are **5** tasks, each overdue.', finish: 'stop' });
  assert.equal(single.result, 'beklenmedik-bağsız');
  const [comparison] = accountAnswer({ content: 'The most overdue work is in Project A and Project B (**5** overdue tasks each).', finish: 'stop' });
  assert.equal(comparison.reason, 'eşitlik');
});

test('İngilizce dönem farkı yalnız görev ölçüsünde karşılaştırma olarak doğrulanır', () => {
  for (const [word, earlier, later] of [['fewer', 8, 6], ['more', 6, 8]]) {
    const claims = accountAnswer({ content: `Last month, completed tasks totalled **${earlier}**; this month, **${later}** (**2** ${word}).`, finish: 'stop' });
    assert.deepEqual(claims.map(claim => claim.category), ['taskCount', 'taskCount', 'taskCount']);
    const diff = claims.at(-1);
    const metrics = [earlier, later].map(value => ({ value: String(value) }));
    assert.equal(incorrectBinding(diff, { kind: 'compare', metrics }), null);
    assert.match(incorrectBinding(diff, { kind: 'compare', metrics: [...metrics].reverse() }), /yönü/u);
    assert.match(incorrectBinding(diff, { kind: 'tasks', total: 2, items: [{}, {}] }), /karşılaştırma/u);
    const activity = accountAnswer({ content: `Last month, recorded activity events totalled **${earlier}**; this month, **${later}** (**2** ${word}).`, finish: 'stop' });
    assert.deepEqual(activity.map(claim => claim.category), ['other', 'other', 'other']);
  }
});

test('görev sayısı beklenen bir yanıt yalnız alıntı, oran veya muafiyetle geçmez', () => {
  for (const content of ['İşler gözden geçirildi. 【R1】', 'Oran **%50**. 【R1】', '**3** görev. 【R1】',
    'The most overdue work is in Project A and Project B (**5** overdue tasks each). 【R1】']) {
    const claims = accountAnswer({ content, finish: 'stop' });
    assert.deepEqual(taskClaimProblems(claims), []);
    assert.deepEqual(taskClaimProblems(claims, { taskCount: true }), ['beklenen görev sayısı yanıtta bulunmadı']);
  }
  const zero = accountAnswer({ content: '**0** açık görev. 【R1】', finish: 'stop' });
  assert.deepEqual(taskClaimProblems(zero, { taskCount: true }), []);
});

test('sentetik nüfus yalnız etkin projeleri ve izinli atamaları kapsar', () => {
  const seed = { projects: [0, false, 1, true, undefined].map((IsActive, index) => ({ ProjectId: `p${index}`, IsActive })),
    executiveScope: [], taskAssignees: [0, 1, 2, 3, 4].map(index => ({ TaskId: `g${index}`, Sicil: 1 })),
    tasks: [0, 1, 2, 3, 4, 5].map(index => ({ TaskId: `g${index}`, ProjectId: `p${index % 5}`, TargetFinish: '2026-09-15' })) };
  const expected = fixtureTaskExpectation({
    evidence: [{ evidenceId: 'R1', tool: 'rota_task_analytics', data: { filters: { assignee: 'me' } } }], seed, sicil: 1, today: '2026-09-30'
  });
  assert.deepEqual(expected({ category: 'taskCount', text: '3', before: '', after: ' gecikmiş görev', evidenceIds: ['R1'] }),
    { taskIds: ['g2', 'g3', 'g4'] });
});

test('sentetik nüfus eski görev durumlarını açık ve terminli nüfuslarda doğru yorumlar', () => {
  const seed = { projects: [{ ProjectId: 'p1', SourceType: 'MANUAL', LeadSicil: 1 }], executiveScope: [], taskAssignees: [],
    tasks: ['completed', 'cancelled', 'blocked', 'todo'].map(Status => ({ TaskId: Status, ProjectId: 'p1', Status, TargetFinish: '2026-09-15' })) };
  const taskPopulations = ['done', 'in_progress', 'open', 'overdue'].map(metric => ({ key: metric, metric, before: metric }));
  const expected = fixtureTaskExpectation({ evidence: [], seed, sicil: 1, today: '2026-09-30', taskPopulations });
  for (const [metric, taskIds] of [['done', ['completed', 'cancelled']], ['in_progress', ['blocked']],
    ['open', ['blocked', 'todo']], ['overdue', ['blocked', 'todo']]]) {
    assert.deepEqual(expected({ category: 'taskCount', before: metric }).taskIds, taskIds, metric);
  }
});

test('birleşik iddiada proje ve dönem nüfusları eşit toplamla yer değiştiremez', () => {
  const day = '2026-09-15';
  const taskId = id => `21000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
  const numbers = [1, 2, 3, 4, 5];
  const seed = { projects: ['A', 'B'].map(ProjectName => ({ ProjectId: ProjectName, ProjectName, SourceType: 'MANUAL', LeadSicil: 1 })),
    executiveScope: [], people: [{ DisplayName: 'Ayşe', Sicil: 1 }],
    taskAssignees: numbers.map(id => ({ TaskId: taskId(id), Sicil: 1 })),
    tasks: numbers.map(id => ({ TaskId: taskId(id), ProjectId: id < 4 ? 'A' : 'B',
      Status: 'done', ActualFinish: id === 3 ? '2026-09-16' : day })) };
  const taskPopulations = ['A', 'B'].map(project => ({
    key: project, before: `proje ${project.toLowerCase()}: `, metric: 'done', required: true,
    filters: { project, person: 'Ayşe', dateField: 'actualFinish', dateFrom: day, dateTo: day }
  }));
  const expectedClaim = fixtureTaskExpectation({ evidence: [], seed, sicil: 1, today: '2026-09-30', taskPopulations });
  const content = 'Proje A: **2** tamamlanmış görev; proje B: **2** tamamlanmış görev. 【R1】【R2】';
  const cards = [[1, 2], [4, 5]].map((ids, index) => ({
    id: `c${index + 1}`, kind: 'tasks', total: 2, title: 'Tamamlanan görevler', tone: 'neutral', scopePartial: false,
    generatedAt: '2026-09-30T09:00:00.000Z', unassigned: 0, undisclosed: 0, people: [], items: ids.map(id => ({ id: taskId(id), title: `Görev ${id}`,
      project: id < 4 ? 'A' : 'B', status: 'done', overdue: false, hiddenAssignees: 0, assignment: 'visible', assignees: ['Ayşe'] }))
  }));
  const account = (anchors) => accountAnswer({ content, finish: 'stop', expectedClaim,
    cards: { v: EVIDENCE_CARD_VERSION, cards, anchors: anchors.map((card, strong) => ({ card, strong, text: '2' })) } });
  const correct = account(['c1', 'c2']);
  assert.deepEqual(correct.map(claim => claim.result), ['doğru-bağlı', 'doğru-bağlı']);
  assert.deepEqual(correct.map(claim => claim.membership), ['tam', 'tam']);
  assert.deepEqual(taskClaimProblems(correct, { taskPopulations }), []);
  const swapped = account(['c2', 'c1']);
  assert.deepEqual(swapped.map(claim => claim.result), ['yanlış-bağlı', 'yanlış-bağlı']);
  assert.equal(taskClaimProblems(swapped, { taskPopulations }).length, 2);
  cards[0].items.pop();
  assert.equal(account(['c1', 'c2'])[0].membership, 'önizleme');
  cards[0].items[0] = cards[1].items[0];
  assert.equal(account(['c1', 'c2'])[0].result, 'yanlış-bağlı');
});

test('İngilizce oluşturulma toplamı ve hareket sayısı kendi kalın iddiasına göre ölçülür', () => {
  const [created] = accountAnswer({ content: 'Last month, newly created tasks still present today totalled **8**.', finish: 'stop' });
  assert.equal(created.result, 'beklenmedik-bağsız');
  const [overdue, , touched] = accountAnswer({
    content: 'There are **5** overdue tasks, with **2** activity events on **2** tasks.', finish: 'stop'
  });
  assert.equal(overdue.result, 'beklenmedik-bağsız');
  assert.equal(touched.reason, 'hareket-kaydı');
});

test('varlık niteleyicisi görev sayısını varlık sayısına dönüştürmez', () => {
  const claims = ['**2** project tasks.', '**2** active projects with overdue tasks.']
    .map(content => accountAnswer({ content, finish: 'stop' })[0]);
  assert.deepEqual(claims.map(claim => claim.category), ['taskCount', 'entityCount']);
  const tasks = { kind: 'tasks', total: 2, items: [{ status: 'todo' }, { status: 'in_progress' }] };
  const projects = { kind: 'projects', total: 2 };
  assert.equal(incorrectBinding(claims[0], tasks), null);
  assert.match(incorrectBinding(claims[0], projects), /görev sayısı/u);
  assert.equal(incorrectBinding(claims[1], projects), null);
  assert.match(incorrectBinding(claims[1], tasks), /varlık türü/u);
});

test('komşu sayıların nitelemeleri ayrıdır ve birleşik koşulların tümü uygulanır', () => {
  const count = content => accountAnswer({ content, finish: 'stop' });
  const open = { id: 'a', status: 'todo', overdue: false };
  const done = { id: 'b', status: 'done', overdue: false };
  const mixed = { kind: 'tasks', total: 2, items: [open, done] };
  const [all, completed] = count('**2** tasks, **1** completed.');
  assert.equal(incorrectBinding(all, mixed), null);
  assert.equal(completed.category, 'taskCount');
  assert.equal(incorrectBinding(completed, { kind: 'task', items: [done] }), null);
  const shared = count('**2** açık, **1** tamamlanmış ve **3** gecikmiş görev var.');
  assert.deepEqual(shared.map(claim => claim.category), ['taskCount', 'taskCount', 'taskCount']);
  assert.equal(incorrectBinding(shared[0], { ...mixed, items: [open, { ...open, status: 'in_progress' }] }), null);
  assert.equal(incorrectBinding(shared[1], { kind: 'task', items: [done] }), null);
  assert.equal(count('**2** açık, kritik öncelikli görev var.')[0].category, 'taskCount');
  assert.match(incorrectBinding(count('**2** tasks completed.')[0], mixed), /tamamlanmış/u);
  const neitherOverdue = { ...mixed, items: [open, { ...open, id: 'b' }] };
  const bothOverdue = { ...mixed, items: neitherOverdue.items.map(item => ({ ...item, overdue: true })) };
  assert.equal(incorrectBinding(count('**2** open tasks.')[0], neitherOverdue), null);
  assert.match(incorrectBinding(count('**2** open overdue tasks.')[0], neitherOverdue), /gecikmiş/u);
  assert.equal(incorrectBinding(count('**2** open overdue tasks.')[0], bothOverdue), null);
  assert.match(incorrectBinding(count('GECİKMİŞ GÖREV: **2**')[0], neitherOverdue), /gecikmiş/u);
});

test('dönem işlenenleri, fark, yön ve dönem kimlikleri kendi sıralarıyla doğrulanır', () => {
  const periods = ['1–31 Ağustos 2026', '1–30 Eylül 2026'];
  const card = { kind: 'compare', metrics: periods.map((label, index) => ({ label, value: ['8', '10'][index] })),
    result: '%25 artış', formula: '2 / 8 × 100 = %25' };
  const count = (later) => accountAnswer({ content: `Completed tasks totalled **8**, **${later}** (**2** more, **%25** increase).`, finish: 'stop' });
  const expected = { periods, operands: [8, 10] };
  assert.deepEqual(count(10).map(claim => incorrectBinding(claim, card, expected)), [null, null, null, null]);
  assert.match(incorrectBinding(count(8)[1], card, expected), /ilgili alan/u);
  assert.match(incorrectBinding(count(10)[2], card, { ...expected, periods: [...periods].reverse() }), /dönemleri/u);
  assert.match(incorrectBinding(count(10)[3], card, { ...expected, operands: [4, 5] }), /işlenenleri/u);
});

test('tablo hücreleri uygunluk dışında kalırken sonraki kart çapasının sırası korunur', () => {
  const content = '| **Başlık** | Sayı |\n| --- | --- |\n| Açık | **5** overdue tasks |\n\n**2** tasks.';
  const [header, cell, following] = accountAnswer({ content, finish: 'stop' });
  assert.deepEqual(strongTexts(content), ['Başlık', '5', '2']);
  assert.deepEqual([header.strong, cell.strong, following.strong], [0, 1, 2]);
  assert.equal(cell.result, 'ölçüm-dışı');
  assert.equal(cell.reason, 'tablo-hücresi');
  assert.equal(following.result, 'beklenmedik-bağsız');
});

test('iç içe kalın düğümler çizim sırasını ve kendi iddia bağlamını korur', () => {
  const content = '__Özet: **2** gecikmiş görev__. **3** açık görev.';
  const claims = accountAnswer({ content, finish: 'stop' });
  assert.deepEqual(claims.map(claim => claim.text), strongTexts(content));
  assert.deepEqual(claims.map(claim => claim.strong), [0, 1, 2]);
  assert.equal(claims[1].sentence, 'Özet: 2 gecikmiş görev');
  assert.deepEqual(claims.slice(1).map(claim => claim.category), ['taskCount', 'taskCount']);
  const across = '__İlk cümle. **2** gecikmiş görev__ ve **3** açık görev.';
  const [, inner] = accountAnswer({ content: across, finish: 'stop' });
  assert.equal(inner.sentence.trim(), '2 gecikmiş görev ve 3 açık görev');
});

test('yeni görevlerin tamamlanan ve açık alt sayımları iki dilde ayrı denetlenir', () => {
  for (const content of [
    '**5** new tasks were created and are still present today; **2** of them are already complete and **3** are open.',
    '**5** yeni görev oluşturuldu ve bugün hâlâ kayıtlı; bunların **2** tanesi şimdiden tamamlandı, **3** tanesi açık.'
  ]) {
    const [total, done, open] = accountAnswer({ content, finish: 'stop' });
    assert.deepEqual([total, done, open].map(claim => claim.result), Array(3).fill('beklenmedik-bağsız'));
    assert.equal(incorrectBinding(done, { kind: 'tasks', total: 2, items: [{ status: 'done' }] }), null);
    assert.match(incorrectBinding(done, { kind: 'tasks', total: 2, items: [{ status: 'todo' }] }), /tamamlanmış/u);
    assert.match(incorrectBinding(open, { kind: 'tasks', total: 3, items: [{ status: 'done' }] }), /açık/u);
  }
  const other = accountAnswer({ content: '**5** projects were reviewed; **2** of them are already complete and **3** are open.', finish: 'stop' });
  assert.deepEqual(other.map(claim => claim.category), ['entityCount', 'other', 'other']);
});

test('İngilizce hareket dökümünde kısa görev yüklemleri yalnız döküm içinde muaftır', () => {
  const content = '**7** activity events on **5** tasks were recorded: **2** tasks completed and **3** tasks only updated; **4** tasks completed.';
  const [, touched, completed, updated, separate] = accountAnswer({ content, finish: 'stop' });
  assert.deepEqual([touched, completed, updated].map(claim => claim.reason), Array(3).fill('hareket-kaydı'));
  assert.equal(separate.result, 'beklenmedik-bağsız');
});

test('oluşturulma üyeliği İstanbul gece yarısını ve tarih alanının anlamını korur', () => {
  const seed = { projects: [{ ProjectId: 'p', SourceType: 'MANUAL', LeadSicil: 1 }], people: [], executiveScope: [], taskAssignees: [],
    tasks: [
      { TaskId: 'a', ProjectId: 'p', CreatedAt: '2026-05-01T20:59:59Z', TargetFinish: '2026-05-02' },
      { TaskId: 'b', ProjectId: 'p', CreatedAt: '2026-05-01T21:00:00Z', TargetFinish: '2026-05-01' },
      { TaskId: 'c', ProjectId: 'p', CreatedAt: '2026-05-02T20:59:59Z', Status: 'done' },
      { TaskId: 'd', ProjectId: 'p', CreatedAt: '2026-05-02T21:00:00Z' }
    ] };
  const evidence = ['createdAt', 'targetFinish'].map((dateField, index) => ({ evidenceId: `R${index + 1}`, tool: 'rota_task_analytics',
    data: { filters: { dateField, dateFrom: '2026-05-02', dateTo: '2026-05-02' } } }));
  const expect = fixtureTaskExpectation({ evidence, seed, sicil: 1, today: '2026-05-02' });
  for (const [id, ids] of [['R1', ['b']], ['R2', ['a']]]) {
    const [claim] = accountAnswer({ content: `Open tasks: **1** 【${id}】`, finish: 'stop' });
    assert.deepEqual(expect(claim), { taskIds: ids });
  }
  const [, done, open] = accountAnswer({ content: '**2** new tasks were created and are still present today; **1** of them is already complete and **1** is open. 【R1】',
    finish: 'stop' });
  assert.deepEqual(expect(done), { taskIds: ['c'] });
  assert.deepEqual(expect(open), { taskIds: ['b'] });
});
