/**
 * Rota AI · olgu seçimi ve doğrulanmış anlatım.
 *
 * Model yalnızca kanıttaki olguları "R1:data.alan.yolu" biçiminde seçer;
 * değer, cümle ve atıf sunucunundur. Daha zayıf bir araç modeli de sık
 * sorulara doğrulanmış yanıt verebilmeli, hiçbir seçim olgu uyduramamalıdır.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAiStack, sendTurn } from './helpers/aiStack.mjs';
import { AYSE, PROJECTS, TASKS, callRotaTool, rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { claimFor, declared, evidenceReply } from './helpers/evidenceScenario.mjs';
import { verifyRequested } from './helpers/requestScenario.mjs';

const { analyzeGroundedAnswer } = await import('../src/domain/ai/evidenceVerification.js');
const { turkishPossessiveSuffix, renderClarification, renderVerifiedNarrative } = await import('../src/domain/ai/evidenceNarrative.js');
const { SCOPE_DISCLOSURE_TEXT } = await import('../src/domain/ai/evidenceContract.js');

const done = (response) => response.events.find((event) => event.event === 'done')?.data;
const stackFor = (t, seed = {}) => createAiStack(t, { sicil: AYSE, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed: rotaToolSeed(seed) });

test("iç önerilen çizelge tarihleri düzyazı ve tabloda alanını ve yönünü korur", async (t) => {
  const stack = stackFor(t, { taskScheduleChangeRequests: [{ TaskId: TASKS.OVERDUE,
    RequesterSicil: AYSE, DecisionOwnerSicil: AYSE, Status: 'PENDING',
    OriginalPlannedStart: '2026-09-01', ProposedPlannedStart: '2026-09-10',
    OriginalPlannedFinish: '2026-09-15', ProposedPlannedFinish: '2026-10-05',
    OriginalTargetFinish: '2026-09-20', ProposedTargetFinish: '2026-10-10' }] });
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_schedule_requests', { taskId: TASKS.OVERDUE });
  const fields = ['plannedStart', 'plannedFinish', 'targetFinish'].flatMap((field) =>
    ['from', 'to'].map((direction) => `data.items.0.proposedChanges.${field}.${direction}`));
  const request = { operation: 'value', metrics: ['request.proposedPlannedStart', 'request.proposedPlannedFinish', 'request.proposedTargetFinish'],
    entities: [{ type: 'task', id: TASKS.OVERDUE }] };
  for (const locale of ['tr', 'en']) for (const layout of ['prose', 'list', 'table']) {
    const verdict = verifyRequested(ledger, fields, request, { locale, layout });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
    const names = locale === 'tr' ? ['planlanan başlangıç', 'planlanan bitiş', 'termin'] : ['planned start', 'planned finish', 'deadline'];
    for (const name of names) for (const prefix of locale === 'tr' ? ['Önceki', 'Önerilen'] : ['Original', 'Proposed']) {
      assert.ok(verdict.normalized.includes(`${prefix} ${name}`), verdict.normalized);
    }
    assert.ok(verdict.normalized.includes(locale === 'tr' ? '10 Eylül 2026' : '10 September 2026'));
    assert.ok(verdict.normalized.includes(locale === 'tr' ? '10 Ekim 2026' : '10 October 2026'));
    assert.doesNotMatch(verdict.normalized, /(?:^|[;|])\s*(?:Bitiş|To)\s*:/m);
  }
});
const select = (...facts) => JSON.stringify({ kind: 'rota', facts });

async function verify(stack, name, args, facts, options = {}) {
  const { result, ledger } = await callRotaTool(stack, AYSE, name, args);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return { result, verdict: analyzeGroundedAnswer(select(...facts.map((fact) => `R1:${fact}`)), { evidenceIds: ledger.ids(), evidencePayloads: ledger.payloads(), ...options }) };
}

test("Türkçe iyelik eki sayının söylenen son sözcüğünü izler", () => {
  const expected = { 0: "'ı", 1: "'i", 2: "'si", 3: "'ü", 4: "'ü", 5: "'i", 6: "'sı", 7: "'si", 8: "'i", 9: "'u", 10: "'u", 20: "'si", 30: "'u", 40: "'ı",
    50: "'si", 60: "'ı", 70: "'i", 80: "'i", 90: "'ı", 100: "'ü", 431: "'i", 486: "'sı", 36: "'sı", 917: "'si", 1000: "'i", 1608: "'i", 2000000: "'u" };
  for (const [value, suffix] of Object.entries(expected)) assert.equal(turkishPossessiveSuffix(Number(value)), suffix, value);
  assert.equal(turkishPossessiveSuffix(1.5), '');
});

test("proje özeti alan listesi yerine doğrulanmış değerli düzyazı olur", async (t) => {
  const stack = stackFor(t);
  const { result, verdict } = await verify(stack, 'rota_project_detail', { projectId: PROJECTS.FULL }, ['data.project.name', 'data.visibleTasks.total',
    'data.visibleTasks.open', 'data.visibleTasks.done', 'data.visibleTasks.overdue', 'data.visibleTasks.completionRatePercent', 'data.project.wbsNodeCount', 'data.project.dependencyCount', 'data.project.tagCount']);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
  const totals = result.data.visibleTasks;
  // Aşama G: toplam ve dökümü tek cümledir; oran dökümün parantez içi ekidir.
  assert.equal(verdict.normalized, `**Radar Modernizasyonu** projesinde toplam **${totals.total}** görev bulunuyor; bunların **${totals.open}**'sı açık, **${totals.done}**'si tamamlanmış ve `
    + `**${totals.overdue}**'si gecikmiş (tamamlanma oranı **%${totals.completionRatePercent}**). Projede ayrıca **3** WBS düğümü, **4** bağımlılık ve **1** etiket bulunuyor. 【R1】`);
  assert.doesNotMatch(verdict.normalized, /^- /m, 'no one-bullet-per-field checklist');
  const english = await verify(stack, 'rota_project_detail', { projectId: PROJECTS.FULL }, ['data.visibleTasks.total', 'data.visibleTasks.overdue'], { locale: 'en' });
  assert.equal(english.verdict.normalized, `The **Radar Modernizasyonu** project has **${totals.total}** tasks in total; of these, **${totals.overdue}** are overdue. 【R1】`);
});

test("anlatımdaki her sayı ve ad seçilmiş doğrulanmış olgudan gelir", async (t) => {
  const stack = stackFor(t);
  const { verdict } = await verify(stack, 'rota_portfolio_summary', {}, ['data.totals.projects', 'data.totals.open', 'data.totals.overdue',
    'data.projects.*.name', 'data.projects.*.tasks.total', 'data.projects.*.tasks.overdue']);
  assert.equal(verdict.ok, true);
  const values = new Set(verdict.facts.map(({ fact }) => String(fact.value)));
  const shown = verdict.normalized.replace(/【R\d+】/g, '');
  for (const number of shown.match(/\d+/g)) assert.ok(values.has(number), `uncited number ${number}`);
  for (const { fact } of verdict.facts.filter((item) => typeof item.fact.value === 'string')) assert.ok(shown.includes(fact.value), fact.value);
  assert.match(shown, /\| Proje \| Toplam \| Gecikmiş görev \|/);
  assert.match(shown, /^\| --- \| ---: \| ---: \|$/m, 'count columns are right-aligned');
});

test("liste isteği liste tablo düzeni tablo çizer; değer isteği düzyazı kalır", async (t) => {
  const stack = stackFor(t);
  const facts = ['totalCount', 'data.tasks.*.title', 'data.tasks.*.targetFinish', 'data.tasks.*.overdueDays'];
  const overdueMine = { filters: { deadline: 'overdue', assignee: 'me' } };
  const listRequest = { operation: 'list', metrics: ['tasks.total', 'task.targetFinish', 'task.overdueDays'], ...overdueMine };
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_task_search', { deadline: 'overdue', assignee: 'me' });
  // Düzen kullanıcı cümlesinden çıkarılmaz: bildirilen işlem ya da modelin düzen seçimi belirler.
  const list = verifyRequested(ledger, facts, listRequest);
  assert.equal(list.ok, true, JSON.stringify(list.issues));
  assert.match(list.normalized, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
  assert.match(list.normalized, /^- \*\*Radar test planı · RDR · Radar Modernizasyonu[^\n]*\*\* — Termin: \*\*20 Eylül 2026\*\* · Gecikme \(gün\): \*\*10\*\* 【R1】$/m);
  const table = verifyRequested(ledger, facts, listRequest, { layout: 'table' });
  assert.match(table.normalized, /^\| Görev \| Termin \| Gecikme \(gün\) \|$/m);
  assert.match(table.normalized, /^\| Radar test planı · RDR · Radar Modernizasyonu[^\n]* \| 20 Eylül 2026 \| 10 \|$/m);
  // Satır başlığı projeyi zaten taşır: proje adı ve kodu ayrıca sütun olmaz.
  const withProject = verifyRequested(ledger, [...facts, 'data.tasks.*.project.name', 'data.tasks.*.project.code'],
    { ...listRequest, metrics: [...listRequest.metrics, 'task.project'],
      fields: ['name', 'code'].map((field) => ({ metric: 'task.project', tool: 'rota_task_search', path: `data.tasks.*.project.${field}` })) });
  assert.equal(withProject.ok, true, JSON.stringify(withProject.issues));
  assert.doesNotMatch(withProject.normalized, /Proje ad|Proje kod/);
  // Sorumlu adları sütunu alan adıyla ("Ad") değil ölçüyle adlandırılır.
  const people = verifyRequested(ledger, [...facts, 'data.tasks.*.assignees.*.name'], { ...listRequest, metrics: [...listRequest.metrics, 'task.assignees'] }, { layout: 'table' });
  assert.match(people.normalized, /^\| Görev \| Termin \| Gecikme \(gün\) \| Sorumlular \|$/m);
  const analytics = await callRotaTool(stack, AYSE, 'rota_task_analytics', { deadline: 'overdue', assignee: 'me' });
  const summary = verifyRequested(analytics.ledger, ['data.totals.total'], { operation: 'value', metrics: ['tasks.total'], ...overdueMine });
  // Kendi görevlerinde özne cümlededir ("Sorumlusu olduğunuz"); ölçüt yalnızca kalan süzgeci (gecikmiş) söyler.
  assert.match(summary.normalized, /^Sorumlusu olduğunuz toplam \*\*3\*\* görev bulunuyor \(ölçüt: Termin: Gecikmiş\)\. 【R1】$/);
});

test("bütün satırların ortak ölçütü bir kez söylenir", async (t) => {
  const stack = stackFor(t);
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_task_search', { deadline: 'overdue', assignee: 'me' });
  const rows = ['data.tasks.*.title', 'data.tasks.*.targetFinish', 'data.tasks.*.overdueDays'];
  const request = { operation: 'list', metrics: ['task.targetFinish', 'task.overdueDays'], filters: { deadline: 'overdue', assignee: 'me' } };
  for (const layout of ['list', 'table']) {
    // Sayım cümlesi ölçütü zaten söyler: satırlar ve liste başı yinelemez.
    const counted = verifyRequested(ledger, ['totalCount', ...rows], { ...request, metrics: ['tasks.total', ...request.metrics] }, { layout });
    assert.equal(counted.ok, true, JSON.stringify(counted.issues));
    // Doğal sayım cümlesi süzgeçleri kendisi söyler: ölçüt hiçbir yerde yinelenmez.
    assert.match(counted.normalized, /^Şu anda \*\*\d+\*\* gecikmiş göreviniz var\./, counted.normalized);
    assert.ok((counted.normalized.match(/ölçüt/gi) || []).length <= 1, counted.normalized);
    // Sayım yoksa ortak ölçüt listenin başında bir kez yazılır.
    const listed = verifyRequested(ledger, rows, request, { layout });
    assert.equal(listed.ok, true, JSON.stringify(listed.issues));
    assert.match(listed.normalized, /^_Ölçüt: Termin: Gecikmiş; Sorumlu: Ben_\n\n/);
    assert.equal(listed.normalized.match(/ölçüt/gi).length, 1, listed.normalized);
  }
});

test("kısmi haftalar ortak ölçütü her satıra yaydırmaz; satırda yalnızca kendi farkı kalır", () => {
  const filters = { projectId: PROJECTS.FULL, project: 'Radar', dateField: 'actualFinish', dateFrom: '2026-10-01', dateTo: '2026-10-20' };
  const week = (index, name, value, partial, own = filters) => ({
    evidenceId: 'R1',
    fact: { tool: 'rota_task_analytics', field: `data.groups.${index}.done`, value, subject: name, semantic: {
      metric: 'tasks.done', groupBy: 'date_week', group: { key: name, label: name, partial }, filters: own,
      row: { index, collectionSize: 3, name }, provenance: { tool: 'rota_task_analytics' }, complete: true
    } }
  });
  const weeks = [week(0, '1–4 Eki', 0, true), week(1, '5–11 Eki', 3, false), week(2, '12–18 Eki', 5, false)];
  for (const [layout, first, second] of [['table', '| 1–4 Eki (ölçüt: Kapsam: kısmi dönem) |', '| 5–11 Eki |'], ['list', '**1–4 Eki (ölçüt: Kapsam: kısmi dönem)**', '**5–11 Eki**']]) {
    const text = renderVerifiedNarrative(weeks, { layout });
    assert.match(text, /^_Ölçüt: Proje: Radar; Gerçekleşen bitiş: 1 Ekim 2026 – 20 Ekim 2026_\n\n/, text);
    assert.equal(text.split('Proje: Radar').length, 2, text);
    assert.ok(text.includes(first) && text.includes(second), text);
  }
  assert.ok(renderVerifiedNarrative(weeks, { layout: 'table', locale: 'en' }).includes('(criteria: Coverage: partial period) |'));
  // Ortak ölçüt yoksa başa bir şey yazılmaz; her satır kendi ölçütünü taşır.
  const apart = renderVerifiedNarrative([week(0, 'Bir', 1, false, { project: 'Radar' }), week(1, 'İki', 2, false, { project: 'Sonar' })], { layout: 'table' });
  assert.match(apart, /^\| /);
  assert.ok(apart.includes('| Bir (ölçüt: Proje: Radar) |') && apart.includes('| İki (ölçüt: Proje: Sonar) |'), apart);
});

test("boş liste yalnızca tamlık değil eşleşme bulunmadığını söyler", async (t) => {
  const stack = stackFor(t);
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_schedule_requests', { tab: 'pending' });
  const request = { operation: 'list', metrics: ['task.title'], population: { tool: 'rota_schedule_requests', collection: 'items' }, filters: { tab: 'pending' } };
  const verdict = verifyRequested(ledger, ['R1:complete'], request);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
  assert.match(verdict.normalized, /^Gösterilecek talep yok/);
  assert.doesNotMatch(verdict.normalized, /Sonuç tamdır/);
});

test("bağımlılık satırı yönünü söyler; gecikme gecikme olarak okunur", async (t) => {
  const stack = stackFor(t);
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_dependency_inspect', { taskId: TASKS.DUE_SOON });
  const raw = { operation: 'list', metrics: ['task.title', 'dependency.type', 'dependency.lag'], population: { tool: 'rota_dependency_inspect' }, entities: [{ type: 'task', id: TASKS.DUE_SOON }] };
  const facts = ['predecessors', 'successors'].flatMap((side) => [`R1:data.${side}.*.title`, `R1:data.${side}.*.type`, `R1:data.${side}.*.lag.value`]);
  const verdict = verifyRequested(ledger, facts, raw);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
  assert.match(verdict.normalized, /^Öncül: \*\*Radar test planı\*\* görevinin türü \*\*FS\*\*\. Gecikme: \*\*2 gün\*\*\. Ardıl: \*\*Dokümantasyon\*\*/);
});

test("boş değer eksiklik ve birim anlamı anlatımda görünür kalır", async (t) => {
  const stack = stackFor(t);
  const { verdict } = await verify(stack, 'rota_task_detail', { taskId: TASKS.UNASSIGNED }, ['data.task.title', 'data.task.dates.targetFinish', 'data.task.hours.planned']);
  assert.equal(verdict.ok, true);
  assert.match(verdict.normalized, /termini \*\*Belirtilmemiş\*\*/);
  assert.match(verdict.normalized, /Planlanan saat: \*\*Belirtilmemiş\*\*/);
  const hours = await verify(stack, 'rota_task_detail', { taskId: TASKS.OVERDUE }, ['data.task.hours.planned', 'data.task.cost.budget']);
  assert.match(hours.verdict.normalized, /\*\*10 saat\*\*/);
  assert.match(hours.verdict.normalized, /para birimi belirtilmemiş/);
});

test("kayıtlı metin anlatımda etkisiz Markdown verisi kalır", async (t) => {
  const stack = stackFor(t);
  const { verdict } = await verify(stack, 'rota_task_detail', { taskId: TASKS.LITERAL }, ['data.task.title', 'data.task.status']);
  assert.match(verdict.normalized, /\*\*Rapor %50 \\\[özel\\\] \\_alt\*\*/);
  const rendered = renderVerifiedNarrative([{ evidenceId: 'R1', fact: { field: 'data.tasks.0.title', subject: '**x** 【R9】', value: '[link](javascript:alert(1)) | col', semantic: {} } },
    { evidenceId: 'R1', fact: { field: 'data.tasks.1.title', subject: 'y', value: '# heading', semantic: {} } }]);
  assert.doesNotMatch(rendered, /【R9】|\]\(javascript/);
  assert.match(rendered, /\\\[link\\\]\\\(javascript\\:alert\\\(1\\\)\\\) \\\| col/);
  assert.match(rendered, /\\# heading/);
});

test("sahte iddia edilemeyen veya başka turlu olgu başvurusu reddedilir", async (t) => {
  const stack = stackFor(t, { taskScheduleChangeRequests: [{ TaskId: TASKS.OVERDUE, RequesterSicil: AYSE, DecisionOwnerSicil: AYSE, Status: 'PENDING', RequesterMessage: 'gizli ileti' }] });
  const { ledger } = await callRotaTool(stack, AYSE, 'rota_task_detail', { taskId: TASKS.LITERAL });
  const check = (answer) => analyzeGroundedAnswer(typeof answer === 'string' ? answer : JSON.stringify(answer), { evidenceIds: ledger.ids(), evidencePayloads: ledger.payloads() });
  for (const [answer, code] of [
    [select('R2:data.task.title'), 'UNKNOWN_CITATION'],
    [select('R1:data.task.description'), 'UNKNOWN_FACT_REFERENCE'],
    [select('R1:data.task.taskId'), 'UNKNOWN_FACT_REFERENCE'],
    [select('R1:factScope'), 'INVALID_FACT_REFERENCE'],
    [select('R1:data.task.title', 'R1:data.nope'), 'UNKNOWN_FACT_REFERENCE'],
    [select('R1:data.task["title"]'), 'INVALID_FACT_REFERENCE'],
    [select(), 'FACT_SELECTION_REQUIRED'],
    [{ kind: 'rota', facts: ['R1:data.task.title'], text: 'Projede 999 görev var.' }, 'STRUCTURED_CLAIMS_REQUIRED'],
    [{ kind: 'rota', facts: ['R1:data.task.title'], layout: 'html' }, 'INVALID_FACT_REFERENCE'],
    [{ kind: 'rota', facts: [{ evidenceId: 'R1', field: 'data.task.title', value: 'Uydurma' }] }, 'INVALID_FACT_REFERENCE']
  ]) {
    const verdict = check(answer);
    assert.equal(verdict.ok, false, JSON.stringify(answer));
    assert.equal(verdict.issues[0].code, code, JSON.stringify(answer));
  }
  const requests = await callRotaTool(stack, AYSE, 'rota_schedule_requests', {});
  const hidden = analyzeGroundedAnswer(select('R1:data.items.0.requesterMessage'), { evidenceIds: requests.ledger.ids(), evidencePayloads: requests.ledger.payloads() });
  assert.equal(hidden.ok, false, 'protected text is not selectable without the per-turn opt-in');
});

test("eski yapısal iddia aynı anlatım yolunda doğrulanır ve çizilir", async (t) => {
  const stack = stackFor(t);
  const { result, ledger } = await callRotaTool(stack, AYSE, 'rota_project_detail', { projectId: PROJECTS.FULL });
  const verdict = analyzeGroundedAnswer(evidenceReply(claimFor(result, 'data.visibleTasks.total')), { evidenceIds: ledger.ids(), evidencePayloads: ledger.payloads() });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.normalized, `**Radar Modernizasyonu** projesinde toplam **${result.data.visibleTasks.total}** görev bulunuyor. 【R1】`);
  const forged = analyzeGroundedAnswer(evidenceReply(claimFor(result, 'data.visibleTasks.total', { value: 999 })), { evidenceIds: ledger.ids(), evidencePayloads: ledger.payloads() });
  assert.equal(forged.ok, false);
});

/**
 * Daha zayıf bir araç modeli: alan yollarını bilir ama değer, kimlik ya da
 * özne kopyalamaz; yalnızca olguları seçer.
 */
const OVERDUE_MINE = Object.freeze({ deadline: 'overdue', assignee: 'me' });
const FULL_PROJECT = Object.freeze([{ type: 'project', id: PROJECTS.FULL }]);
const COMMON_QUESTIONS = [
  ['Kaç gecikmiş görevim var?', { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_task_analytics' }, fields: [{ metric: 'tasks.total', tool: 'rota_task_analytics', path: 'data.totals.total' }], filters: OVERDUE_MINE }, ['rota_task_analytics', OVERDUE_MINE], ['data.totals.total'],
    /toplam \*\*\d+\*\* görev bulunuyor \(ölçüt: /],
  ['Gecikmiş görevlerimi listele', { operation: 'list', metrics: ['tasks.total', 'task.targetFinish'], population: { tool: 'rota_task_search', collection: 'tasks', sort: 'overdue_days_desc' }, filters: OVERDUE_MINE }, ['rota_task_search', OVERDUE_MINE],
    ['totalCount', 'data.tasks.*.title', 'data.tasks.*.targetFinish'], /^- \*\*Radar test planı · RDR · Radar Modernizasyonu[^\n]*\*\*/m],
  [`Radar Modernizasyonu projesinde kaç görev var? ${PROJECTS.FULL}`, { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_project_detail' }, entities: FULL_PROJECT },
    ['rota_project_detail', { projectId: PROJECTS.FULL }], ['data.visibleTasks.total'], /projesinde toplam \*\*8\*\* görev/],
  [`Radar Modernizasyonu projesini özetle ${PROJECTS.FULL}`, { operation: 'value', metrics: ['tasks.total', 'tasks.open', 'tasks.overdue', 'tasks.completionRatePercent'], population: { tool: 'rota_project_detail' }, entities: FULL_PROJECT },
    ['rota_project_detail', { projectId: PROJECTS.FULL }],
    ['data.visibleTasks.total', 'data.visibleTasks.open', 'data.visibleTasks.overdue', 'data.visibleTasks.completionRatePercent'], /; bunların \*\*\d+\*\*'s?[ıiuü] açık ve \*\*\d+\*\*'s?[ıiuü] gecikmiş \(tamamlanma oranı \*\*%\d+\*\*\)\. 【R1】$/],
  ['Kimde kaç açık iş var?', { operation: 'list', metrics: ['tasks.open'], population: { tool: 'rota_workload_summary', collection: 'people' }, fields: [{ metric: 'tasks.open', tool: 'rota_workload_summary', path: 'data.people.*.openTasks' }] }, ['rota_workload_summary', {}], ['data.people.*.name', 'data.people.*.openTasks'],
    /^- \*\*Ayşe Yılmaz\*\* — Açık görev: \*\*\d+\*\* 【R1】$/m]
];

for (const [question, request, [tool, args], facts, expected] of COMMON_QUESTIONS) {
  test(`${question} bildirilmiş istekten tek model turunda yanıtlanır; model seçimi de aynı olguyu doğrular`, async (t) => {
    const stack = stackFor(t);
    stack.provider.enqueue({ type: 'tool-calls', preface: [declared(request)], calls: [{ name: tool, arguments: args }] });
    const response = await sendTurn({ turnId: randomUUID(), message: question });
    const answer = done(response).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    assert.match(answer.content.replace(`\n\n${SCOPE_DISCLOSURE_TEXT}`, ''), expected);
    assert.equal(stack.provider.calls.length, 1, 'the server selects the declared facts: no selection or repair round');
    // Sunucu seçemeseydi daha zayıf bir modelin yalnızca olgu seçen yanıtı da aynı doğrulamadan geçerdi.
    const { ledger } = await callRotaTool(stack, AYSE, tool, args);
    const modelSelection = verifyRequested(ledger, facts, request);
    assert.equal(modelSelection.ok, true, JSON.stringify(modelSelection.issues));
    assert.match(modelSelection.normalized, expected);
  });
}

test("İngilizce açıklama kanonik adayı İngilizce çizer; Türkçe etiketini korur", async (t) => {
  const { result } = await callRotaTool(stackFor(t), AYSE, 'rota_project_search', { text: 'Proje' });
  const candidates = result.data.candidates;
  assert.ok(candidates.length >= 2, 'fikstürde birden çok aday vardır');
  assert.ok(candidates.every((candidate) => typeof candidate.sourceType === 'string' && typeof candidate.access?.level === 'string'),
    'aday kanonik kaynak türünü ve erişim düzeyini taşır');
  const english = renderClarification({ evidenceId: 'R1', candidates, locale: 'en' });
  assert.doesNotMatch(english, /Kurumsal|Manuel|Tam erişim|Kısmi erişim|Okuma erişimi/);
  assert.match(english, /Corporate|Manual/);
  assert.match(english, /Full access|Partial access|Read access/);
  const turkish = renderClarification({ evidenceId: 'R1', candidates, locale: 'tr' });
  assert.match(turkish, /Kurumsal|Manuel/);
  const task = [{ taskId: TASKS.OVERDUE, title: 'Radar test planı', status: 'todo', statusLabel: 'Yapılacak', targetFinish: '2026-09-01' }];
  assert.match(renderClarification({ evidenceId: 'R1', candidates: task, locale: 'en' }), /To do/);
  assert.match(renderClarification({ evidenceId: 'R1', candidates: task, locale: 'tr' }), /Yapılacak/);
});

test("tek sorumlu grubu kendi kişi ölçütünü yinelemez; ekip, eş sorumlu ve kişisiz grup ölçütünü korur", () => {
  const render = ({ filters, key = `sicil:${AYSE}`, label = 'Ayşe Yılmaz', collectionSize = 1, locale = 'tr' }) =>
    renderVerifiedNarrative([{
      evidenceId: 'R1',
      fact: {
        tool: 'rota_task_analytics',
        field: 'data.groups.0.open',
        value: 2,
        subject: label,
        semantic: {
          metric: 'tasks.open',
          groupBy: 'assignee',
          group: { key, label },
          filters,
          row: { index: 0, collectionSize, name: label },
          provenance: { tool: 'rota_task_analytics' },
          complete: true
        }
      }
    }], { locale });

  const selfTr = render({ filters: { assignee: 'me' } });
  assert.equal(selfTr, '**Ayşe Yılmaz** üzerinde **2** açık görev bulunuyor. 【R1】');
  assert.equal(render({ filters: { assignee: 'me' }, locale: 'en' }), 'The assignee **Ayşe Yılmaz** has **2** open tasks. 【R1】');

  const selfWithProject = render({ filters: { assignee: 'me', projectId: PROJECTS.FULL, project: 'Radar Modernizasyonu' } });
  assert.equal(selfWithProject, '**Ayşe Yılmaz** üzerinde **2** açık görev bulunuyor (ölçüt: Proje: Radar Modernizasyonu). 【R1】');

  const matchingPerson = render({ filters: { assignee: 'person', personSicil: AYSE, person: 'Ayşe Yılmaz' } });
  assert.equal(matchingPerson, '**Ayşe Yılmaz** üzerinde **2** açık görev bulunuyor. 【R1】');

  const coAssigneeForPerson = render({ filters: { assignee: 'person', personSicil: AYSE, person: 'Ayşe Yılmaz' }, key: 'sicil:9999', label: 'Mehmet Demir', collectionSize: 2 });
  assert.match(coAssigneeForPerson, /\*\*Mehmet Demir\*\* üzerinde \*\*2\*\* açık görev bulunuyor \(ölçüt: .*Ayşe Yılmaz/);

  const coAssigneeForMe = render({ filters: { assignee: 'me' }, key: 'sicil:9999', label: 'Mehmet Demir', collectionSize: 2 });
  assert.equal(coAssigneeForMe, '**Mehmet Demir** üzerinde **2** açık görev bulunuyor (ölçüt: Sorumlu: Ben). 【R1】');

  const teamScoped = render({ filters: { assignee: 'team', teamLevel: 'unit' } });
  assert.equal(teamScoped, '**Ayşe Yılmaz** üzerinde **2** açık görev bulunuyor (ölçüt: Sorumlu: Ekibiniz; Ekip düzeyi: Birim). 【R1】');

  const nonEntity = render({ filters: { assignee: 'me' }, key: 'unresolved', label: 'Çözümlenemeyen' });
  assert.match(nonEntity, /grubunda \*\*2\*\* açık görev bulunuyor \(ölçüt: Sorumlu: Ben\)\. 【R1】/);
});
