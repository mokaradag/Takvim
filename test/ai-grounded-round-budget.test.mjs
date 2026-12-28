/**
 * Rota AI · model turu bütçesi ve sunucu seçimi.
 *
 * Bildirilen istek kanıttaki olguları tek anlamlı belirliyorsa yanıtı sunucu
 * seçer: "Kaç gecikmiş görevim var ve hangileri?" Standart ve Derin kipte tek
 * model turuyla biter; seçim, düzeltme ya da devir turu yoktur. Hızlı yol
 * doğrulamayı, güncel yetki yoklamasını ve kapsam notunu atlamaz; birden çok
 * doğrulanan seçimde model yoluna döner. Sınamalar duvar saatini değil, model
 * turlarını, araç çağrılarını ve içeriksiz tur izini ölçer.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { captureConsole, createAiStack, DEFAULT_KEY, sendTurn } from './helpers/aiStack.mjs';
import { AYSE, callRotaTool, LEAD, NOW, PROJECTS, TASKS, rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { declared } from './helpers/evidenceScenario.mjs';
import { verifyRequested } from './helpers/requestScenario.mjs';

const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { groundedSystemPrompt } = await import('../src/server/ai/assistant/groundedPrompt.js');
const { SCOPE_DISCLOSURE_TEXT } = await import('../src/domain/ai/evidenceContract.js');

const PLANNING_PROFILE = 'chat.tools';
// Seçilen kipin araç profili planlar: Derin düşünme Standart modele indirgenmez.
const MODE_PROFILES = { standard: 'chat.tools', deep: 'chat.tools.reasoning' };
const { rotaToolNames } = await import('../src/server/ai/tools/toolRegistry.js');
const QUESTION = 'Kaç gecikmiş görevim var ve hangileri?';
// İstemdeki örnek bildirim ve araç çağrısı: model bunu izler, sunucu tek turda yanıtlar.
const example = groundedSystemPrompt(new Date(NOW)).match(/örn\. (\{.*\}) ve rota_task_search (\{.*?\})\./);
const OVERDUE_LIST = JSON.parse(example[1]);
const OVERDUE_MINE = JSON.parse(example[2]);

const doneOf = (response) => response.events.find((event) => event.event === 'done')?.data;
const searchOverdue = (preface = [declared(OVERDUE_LIST)], args = OVERDUE_MINE) => ({ type: 'tool-calls', preface, calls: [{ name: 'rota_task_search', arguments: args }] });
const nativePlan = (request = OVERDUE_LIST, calls = [{ name: 'rota_task_search', arguments: OVERDUE_MINE }]) => ({
  type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language: 'tr', request, calls } }]
});
const drained = (provider) => assert.equal(provider.pendingCount, 0, 'bütün betikli yanıtlar tüketildi');
const turnTraces = (lines) => lines.filter((line) => line.includes('"operation":"ai.grounded.turn"')).map((line) => JSON.parse(line.slice(line.indexOf('{'))));
const visibilityReads = (stack) => stack.db.aiToolLog.filter((entry) => entry.query === 'task-visibility').length;
const issue = (verdict) => verdict.issues[0]?.code ?? null;

function stackFor(t, sicil = AYSE) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  return createAiStack(t, { sicil, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed: rotaToolSeed() });
}

for (const mode of ['standard', 'deep']) {
  test(`${QUESTION} tek ${mode} model turunda biter; sunucu bildirilen olguları seçip denetimleri korur`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    const profile = DEFAULT_AI_MODEL_REGISTRY.profiles[MODE_PROFILES[mode]];
    stack.provider.enqueue(nativePlan());
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION, mode })).assistantMessage;
    assert.deepEqual(stack.provider.calls.map((call) => [call.model, call.maxOutputTokens]), [[profile.model, profile.maxOutputTokens]],
      'tek model turu; seçim, düzeltme ya da devir turu yok');
    assert.equal(answer.finishReason, 'stop');
    assert.equal(answer.mode, mode);
    assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\. 【R1】/);
    assert.equal(answer.content.split('\n').filter((line) => /^- \*\*.+\*\* — Termin: \*\*.+\*\* 【R1】$/.test(line)).length, 3);
    assert.ok(answer.content.endsWith(`\n\n${SCOPE_DISCLOSURE_TEXT}`), 'kısmi kapsam notu sunucu seçiminde de eklenir');
    assert.deepEqual(answer.evidence.map((item) => item.id), ['R1']);
    assert.equal(stack.db.aiMessageEvidence.length, 1);
    assert.equal(visibilityReads(stack), 2, 'güncel görünürlük çizimden önce ve kayıtlı yanıtın son tutarlı işleminde okunur');
    const { sql } = await import('../src/server/db/pool.js');
    assert.equal(stack.db.transactions.at(-1).isolationLevel, sql.ISOLATION_LEVEL.SERIALIZABLE);

    const [trace] = turnTraces(logs);
    const { rounds, ...counters } = trace.context;
    assert.deepEqual(Object.keys(counters).sort(), ['code', 'declarations', 'escalated', 'evidence', 'modelRounds', 'outcome', 'parts', 'presentation', 'repairs',
      'resultBytes', 'revalidationMs', 'scopeLoads', 'selectedBy', 'sqlMs', 'sqlQueries', 'toolCalls', 'toolFailures', 'toolRounds', 'usage', 'verificationMs']);
    assert.deepEqual({ parts: counters.parts, evidence: counters.evidence, presentation: counters.presentation }, { parts: 1, evidence: 1, presentation: null });
    assert.deepEqual(Object.keys(counters.usage).sort(), ['completion', 'firstEventMs', 'input', 'lengthStops', 'reasoning']);
    assert.equal(counters.usage.lengthStops, 0);
    assert.deepEqual({ outcome: counters.outcome, selectedBy: counters.selectedBy, escalated: counters.escalated, modelRounds: counters.modelRounds,
      toolRounds: counters.toolRounds, toolCalls: counters.toolCalls, declarations: counters.declarations, repairs: counters.repairs },
    { outcome: 'grounded', selectedBy: 'server', escalated: false, modelRounds: 1, toolRounds: 1, toolCalls: 1, declarations: 1, repairs: 0 });
    assert.deepEqual(rounds.map(({ purpose, profile: name, model, budget, finish, calls }) => ({ purpose, name, model, budget, finish, calls })),
      [{ purpose: 'plan', name: MODE_PROFILES[mode], model: profile.model, budget: profile.maxOutputTokens, finish: 'tool_calls', calls: 1 }]);
    assert.equal(stack.provider.calls[0].tools[0].name, 'rota_plan');
    assert.deepEqual(stack.provider.calls[0].tools.slice(1).map((tool) => tool.name).sort(), rotaToolNames().sort());
    assert.ok(stack.provider.calls[0].tools[0].parameters.properties.request.required.includes('population'));
    assert.ok(stack.provider.calls[0].tools[0].parameters.properties.request.required.includes('layout'));
    assert.equal(stack.provider.calls[0].emitted.some((event) => event.type === 'text'), false, 'yerel çağrı asistan metni olmadan çalışır');
    drained(stack.provider);
    // İz yalnızca sayaç, süre ve profil adı taşır: soru, kayıt, kimlik ya da anahtar yazılmaz.
    const line = logs.find((text) => text.includes('"operation":"ai.grounded.turn"'));
    for (const secret of [QUESTION, 'Radar test planı', 'Haftalık durum toplantısı', 'Kısmi kendi görevim', String(AYSE), DEFAULT_KEY, '【R1】', 'overdue']) {
      assert.equal(line.includes(secret), false, `tur izi içerik taşımaz: ${secret}`);
    }
    const { grounding } = aiTelemetrySnapshot();
    assert.equal(grounding.serverSelected, 1);
    assert.equal(grounding.repaired, 0);
    assert.equal(grounding.escalations.total, 0);
  });
}

test("çağrısız bildirim sunucuca okunur; eksik bildirim seçim turu değil tek ek model turu harcar", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  // Ayrı (çağrısız) bildirim: nüfus okumasını sunucu bildirimden kurar; ek model turu yoktur.
  stack.provider.enqueue({ type: 'answer', text: declared(OVERDUE_LIST) });
  assert.equal(doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage.finishReason, 'stop');
  // Bildirimsiz çağrı çalışmaz; düzeltmeden sonra çağrı bildirimle yinelenir.
  stack.provider.enqueue(searchOverdue([]), searchOverdue());
  assert.equal(doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 3);
  assert.deepEqual(turnTraces(logs).map(({ context }) => [context.selectedBy, context.toolCalls, context.rounds.map((round) => round.purpose)]),
    [['server', 1, ['plan']], ['server', 1, ['tools', 'declaration']]]);
  assert.deepEqual(turnTraces(logs).map(({ context }) => context.declarations), [1, 2]);
  assert.ok(stack.provider.calls.every((call) => call.model === DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model));
  drained(stack.provider);
});

test("boş gecikmiş nüfus tam ilk sayfadan tek model turunda yanıtlanır", async (t) => {
  const stack = stackFor(t, LEAD);
  stack.provider.enqueue(searchOverdue());
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(stack.provider.calls.length, 1);
  assert.equal(answer.finishReason, 'stop');
  assert.match(answer.content, /^Şu anda gecikmiş göreviniz yok\./);
  assert.equal(answer.content.includes('\n- '), false, 'boş nüfusta satır yazılmaz');
  drained(stack.provider);
});

test("boş nüfus satır alanını yalnızca bildirilmiş tam sayımla karşılar", async (t) => {
  const stack = stackFor(t, LEAD);
  const { ledger, result } = await callRotaTool(stack, LEAD, 'rota_task_search', OVERDUE_MINE);
  assert.deepEqual([result.totalCount, result.data.tasks.length, result.complete, result.truncated], [0, 0, true, false]);
  assert.equal(issue(verifyRequested(ledger, ['R1:totalCount'], OVERDUE_LIST)), null);
  assert.equal(issue(verifyRequested(ledger, ['R1:complete'], OVERDUE_LIST)), 'METRIC_MISSING', 'sayım olgusu olmadan boşluk iddia edilemez');
  assert.equal(issue(verifyRequested(ledger, ['R1:totalCount'], { ...OVERDUE_LIST, metrics: ['tasks.total'] })), 'LIST_ROWS_REQUIRED',
    'satır alanı bildirilmeyen liste yine satır ister');
  assert.equal(issue(verifyRequested(ledger, ['R1:totalCount'], { ...OVERDUE_LIST, filters: { assignee: 'me' } })), 'POPULATION_MISMATCH');
  // Boş olmayan nüfusta sayım satırların yerine geçmez.
  const overdue = { deadline: 'overdue' };
  const filled = await callRotaTool(stack, LEAD, 'rota_task_search', overdue);
  assert.ok(filled.result.data.tasks.length > 0);
  assert.equal(issue(verifyRequested(filled.ledger, ['R1:totalCount'], { ...OVERDUE_LIST, filters: overdue })), 'METRIC_MISSING');
  assert.equal(issue(verifyRequested(filled.ledger, ['R1:totalCount', 'R1:data.tasks.*.title', 'R1:data.tasks.*.targetFinish'], { ...OVERDUE_LIST, filters: overdue })), null);
});

test("yeni tam görüntü ek model turu olmadan eski yinelenen satırın yerini alır", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue({ type: 'tool-calls', preface: [declared(OVERDUE_LIST)], calls: [{ name: 'rota_task_search', arguments: OVERDUE_MINE },
    { name: 'rota_task_search', arguments: { ...OVERDUE_MINE, limit: 25 } }] });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(stack.provider.calls.length, 1);
  assert.equal(answer.finishReason, 'stop');
  assert.deepEqual(answer.evidence.map((item) => item.id), ['R2']);
  const [trace] = turnTraces(logs);
  assert.deepEqual([trace.context.selectedBy, trace.context.rounds.map((round) => round.purpose)], ['server', ['plan']]);
  assert.equal(aiTelemetrySnapshot().grounding.serverSelected, 1);
  drained(stack.provider);
});

for (const mode of ['standard', 'deep']) {
  test(`basit devam eden görev sayımı ${mode} araç profilince bir kez planlanıp sunucuca yanıtlanır`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    stack.db.tasks.find((task) => task.TaskId === TASKS.OVERDUE).Status = 'in-progress';
    const request = { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_task_search' }, layout: 'auto',
      filters: { status: ['in_progress'], assignee: 'me' } };
    stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: request.filters }]));
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: 'Benim kaç tane devam eden görevim var?', mode })).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    assert.equal(answer.mode, mode);
    assert.match(answer.content, /\*\*1\*\*/);
    assert.equal(stack.provider.calls.length, 1);
    assert.equal(stack.provider.calls[0].model, DEFAULT_AI_MODEL_REGISTRY.profiles[MODE_PROFILES[mode]].model);
    const [trace] = turnTraces(logs);
    assert.deepEqual([trace.context.selectedBy, trace.context.escalated, trace.context.toolCalls], ['server', false, 1]);
    assert.deepEqual(trace.context.rounds.map((round) => round.profile), [MODE_PROFILES[mode]]);
    drained(stack.provider);
  });
}

test("isteksiz yinelenen yerel veri çağrısı SQL yürütmez; tek Derin dönüşü geçerli planla toparlar", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  let sqlBeforeDeep = null;
  stack.provider.enqueue(searchOverdue([]), searchOverdue([]),
    { type: 'script', respond: () => { sqlBeforeDeep = (stack.db.aiToolLog || []).length; return nativePlan(); } });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\. 【R1】/);
  assert.equal(sqlBeforeDeep, 0, 'bildirimsiz çağrılar SQL çalıştırmaz');
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [...Array(2).fill(DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools'].model),
    DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model]);
  const [trace] = turnTraces(logs);
  assert.deepEqual([trace.context.escalated, trace.context.toolCalls, trace.context.selectedBy], [true, 1, 'server']);
  assert.deepEqual(trace.context.rounds.map((round) => [round.purpose, round.profile]), [['tools', 'chat.tools'], ['declaration', 'chat.tools'],
    ['plan', 'chat.tools.reasoning']]);
  assert.deepEqual(aiTelemetrySnapshot().grounding.escalations, { total: 1, byReason: { REQUEST_DECLARATION: 1 }, byOutcome: { grounded: 1 } });
  drained(stack.provider);
});

const emptyRound = { type: 'answer', text: '', chunks: [], reasoning: 1, finishReason: 'stop',
  usage: { promptTokens: 100, completionTokens: 200, reasoningTokens: 200, totalTokens: 300 } };

test("boş tamamlama süre ve kullanımı korur; bir ucuz denemeden sonra türlü planı kullanır", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(emptyRound, nativePlan());
  assert.equal(doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION, mode: 'deep' })).assistantMessage.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 2);
  assert.ok(stack.provider.calls.every((call) => call.model === DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model));
  const [trace] = turnTraces(logs);
  const [empty, retry] = trace.context.rounds;
  assert.deepEqual([empty.input, empty.completion, empty.reasoning, empty.finish], [100, 200, 200, 'stop']);
  assert.equal(typeof empty.firstEventMs, 'number');
  assert.equal(typeof empty.ms, 'number');
  assert.equal(retry.purpose, 'retry');
  assert.notDeepEqual(stack.provider.calls[0].messages, stack.provider.calls[1].messages);
  assert.equal(trace.context.escalated, false);
  drained(stack.provider);
});

test("boş tamamlama izinli model uyuşmazlığını izde korur", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const reported = DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model;
  stack.provider.enqueue({ ...emptyRound, model: reported }, nativePlan());
  assert.equal(doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION, mode: 'deep' })).assistantMessage.finishReason, 'stop');
  const [trace] = turnTraces(logs);
  const [empty, retry] = trace.context.rounds;
  assert.equal(empty.model, reported);
  assert.equal(empty.configuredModel, DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model);
  assert.equal(empty.modelMismatch, true);
  assert.equal(retry.modelMismatch, false);
  drained(stack.provider);
});

test("iki boş tamamlama tek Derin dönüşünden sonra devir fırtınası olmadan başarısız olur", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(emptyRound, emptyRound, emptyRound);
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.equal(response.events.find((event) => event.event === 'error')?.data.code, 'AI_PROVIDER_RESPONSE_INVALID');
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools'].model,
    DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools'].model, DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model]);
  assert.deepEqual(stack.db.aiMessageEvidence, []);
  const [trace] = turnTraces(logs);
  assert.deepEqual([trace.context.outcome, trace.context.modelRounds, trace.context.escalated], ['error', 3, true]);
  assert.ok(trace.context.rounds.every((round) => round.reasoning === 200));
  assert.deepEqual(aiTelemetrySnapshot().grounding.escalations, { total: 1, byReason: { EMPTY_COMPLETION: 1 }, byOutcome: { error: 1 } });
  drained(stack.provider);
});

test("taşıyıcı belirsizliği SQL öncesi onarılır; açık alan bağı Standartta kalır", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const request = { operation: 'value', metrics: ['task.title', 'task.project'], entities: [{ type: 'task', id: TASKS.OVERDUE }],
    population: { tool: 'rota_task_detail' }, layout: 'auto' };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_detail', arguments: { taskId: TASKS.OVERDUE } }]),
    { type: 'script', respond: () => {
      assert.equal((stack.db.aiToolLog || []).length, 0);
      return nativePlan({ ...request, fields: [{ metric: 'task.project', tool: 'rota_task_detail', path: 'data.task.project.name' }] }, [{ name: 'rota_task_detail', arguments: { taskId: TASKS.OVERDUE } }]);
    } });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: `Görevin proje adı: ${TASKS.OVERDUE}` })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.match(answer.content, /Radar Modernizasyonu/);
  assert.equal(stack.provider.calls.length, 2);
  assert.ok(stack.provider.calls.every((call) => call.model === DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model));
  const [trace] = turnTraces(logs);
  assert.deepEqual([trace.context.selectedBy, trace.context.rounds.map((round) => round.purpose)], ['server', ['plan', 'declaration']]);
  drained(stack.provider);
});

test("yetkisi kaldırılmış belirsiz kanıt sağlayıcı dönüşüne ulaşamaz", async (t) => {
  const stack = stackFor(t);
  stack.db.taskAssignees = stack.db.taskAssignees.filter((row) => row.TaskId !== TASKS.OVERDUE);
  const task = stack.db.tasks.find((row) => row.TaskId === TASKS.OVERDUE);
  const request = { operation: 'value', metrics: ['task.title', 'task.project'], entities: [{ type: 'task', id: task.TaskId }],
    population: { tool: 'rota_task_detail' }, layout: 'auto', reasoning: 'synthesis', fields: [{ metric: 'task.project', tool: 'rota_task_detail', path: 'data.task.project.name' }] };
  stack.db.queryBarrier = { match(sql) {
    if (sql.includes('rota-ai-tool:task-visibility')) task.ProjectId = PROJECTS.HIDDEN;
    return false;
  } };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_detail', arguments: { taskId: task.TaskId } }]));
  const response = await sendTurn({ turnId: randomUUID(), message: `Görevin proje adı: ${task.TaskId}` });
  assert.equal(doneOf(response).assistantMessage.finishReason, 'unavailable');
  assert.equal(stack.provider.calls.length, 1, 'iptal edilmiş araç yükü için takip çağrısı yapılmaz');
  assert.ok(stack.provider.calls.every((call) => call.messages.every((message) => message.role !== 'tool')));
  assert.equal(response.events.filter((event) => event.event === 'delta').some((event) => event.data.text.includes(task.Title)), false);
  assert.deepEqual(stack.db.aiMessageEvidence, []);
  drained(stack.provider);
});

test("kayıt sonrası erişim değişimi görünür veri parçalarını önler ve son ölçümü düzeltir", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(nativePlan());
  stack.db.aiConversationHooks = { beforeAppend() {
    stack.db.projects.find((row) => row.ProjectId === PROJECTS.FULL).LeadSicil = LEAD;
    stack.db.taskAssignees = stack.db.taskAssignees.filter((row) => ![TASKS.OVERDUE, TASKS.SERIES, TASKS.OCCURRENCE_OPEN].includes(row.TaskId));
  } };
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  const answer = doneOf(response).assistantMessage;
  assert.equal(answer.finishReason, 'not_found');
  assert.deepEqual(answer.evidence, []);
  const visible = response.events.filter((event) => event.event === 'delta').map((event) => event.data.text);
  assert.deepEqual(visible, [answer.content], 'yalnızca son açıklama kararı görünürdür');
  const [trace] = turnTraces(logs);
  assert.deepEqual([trace.context.outcome, trace.context.selectedBy, aiTelemetrySnapshot().grounding.serverSelected], ['not_found', null, 0]);
  drained(stack.provider);
});

test("sağlayıcı denetimindeki model ve bitiş üstverisi içeriksiz tur ölçümüne girmez", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const marker = 'sk-provider-controlled-secret';
  const request = { operation: 'value', metrics: ['task.title', 'task.project'], entities: [{ type: 'task', id: TASKS.OVERDUE }],
    population: { tool: 'rota_task_detail' }, layout: 'auto', reasoning: 'synthesis', fields: [{ metric: 'task.project', tool: 'rota_task_detail', path: 'data.task.project.name' }] };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_detail', arguments: { taskId: TASKS.OVERDUE } }]),
    { type: 'answer', model: marker, finishReason: marker, text: JSON.stringify({ kind: 'rota', facts: ['R1:data.task.title', 'R1:data.task.project.name'] }) });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: `Görevin proje adı: ${TASKS.OVERDUE}`, mode: 'deep' })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 2);
  const [trace] = turnTraces(logs);
  assert.equal(trace.context.rounds[1].model, DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model);
  assert.equal(trace.context.rounds[1].finish, null);
  assert.ok(logs.every((line) => !line.includes(marker)));
  drained(stack.provider);
});

test("izinli bildirilen model yapılandırılmış yönlendirme modelinden ayrı kalır", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const request = { operation: 'value', metrics: ['task.title'], reasoning: 'synthesis', entities: [{ type: 'task', id: TASKS.OVERDUE }], population: { tool: 'rota_task_detail' } };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_detail', arguments: { taskId: TASKS.OVERDUE } }]),
    { type: 'answer', model: DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model,
      text: JSON.stringify({ kind: 'rota', facts: ['R1:data.task.title'] }) });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: `Görevi yorumla ${TASKS.OVERDUE}`, mode: 'deep' })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  const [trace] = turnTraces(logs);
  assert.equal(trace.context.rounds[1].model, DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model);
  assert.equal(trace.context.rounds[1].configuredModel, DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model);
  assert.equal(trace.context.rounds[1].modelMismatch, true);
  drained(stack.provider);
});

test("en dolu kanıtlı tur satırı günlük anahtar sınırına sığar ve her turu korur", async (t) => {
  const { recordGroundedTurn } = await import('../src/server/ai/aiTelemetry.js');
  const logs = captureConsole(t);
  const round = (purpose) => ({ purpose, profile: PLANNING_PROFILE, model: DEFAULT_AI_MODEL_REGISTRY.profiles[PLANNING_PROFILE].model, durationMs: 5, budget: 1600, finishReason: 'stop', input: 10, completion: 5 });
  recordGroundedTurn({ outcome: 'grounded', selectedBy: 'server', escalated: true, resultScopeOmitted: true, parts: 2, evidence: 3,
    escalation: { requestedMode: 'standard', models: ['m'], reason: 'VERIFICATION_FAILED', toolsReused: true, outcome: 'grounded' },
    presentation: { mode: 'composed', blocks: 3, chart: 'bar', ms: 9 }, rounds: [round('plan'), round('select'), round('compose')] });
  const [trace] = turnTraces(logs);
  // Günlük temizleyicisi nesne başına 25 alanın ötesini atar: tek satırlık tamamlanma kaydı bu sınırın içinde kalır.
  assert.ok(Object.keys(trace.context).length <= 25, String(Object.keys(trace.context).length));
  assert.deepEqual(trace.context.rounds.map((item) => item.purpose), ['plan', 'select', 'compose']);
  assert.equal(trace.context.resultScopeOmitted, true);
  assert.equal(trace.context.escalation.reason, 'VERIFICATION_FAILED');
  assert.deepEqual(trace.context.usage, { input: 30, completion: 15, reasoning: null, firstEventMs: null, lengthStops: 0 });
});


test('tur belirteç toplamı her metriğin bütün model turlarında bildirilmesini gerektirir', async (t) => {
  const { recordGroundedTurn } = await import('../src/server/ai/aiTelemetry.js');
  const logs = captureConsole(t);
  recordGroundedTurn({ outcome: 'error' });
  assert.deepEqual(turnTraces(logs).at(-1).context.usage, { input: null, completion: null, reasoning: null, firstEventMs: null, lengthStops: 0 });
  const complete = { input: 10, completion: 4, reasoning: 0 };
  for (const [rounds, expected, modelRounds = rounds.length] of [
    [[complete, complete], [20, 8, 0]],
    [[{}, {}], [null, null, null]],
    [[complete, {}], [null, null, null]],
    [[{ input: 10, completion: 4 }, complete], [20, 8, null]],
    [[{ input: 10, reasoning: 0 }, complete], [20, null, 0]],
    [[{ completion: 4, reasoning: 0 }, complete], [null, 8, 0]],
    [[{ input: 0, completion: 0, reasoning: 0 }], [0, 0, 0]],
    [[], [null, null, null]],
    [[complete], [null, null, null], 2],
    [[...Array(16).fill(complete), {}], [null, null, null]]
  ]) {
    recordGroundedTurn({ outcome: 'grounded', rounds, modelRounds });
    const line = turnTraces(logs).at(-1);
    assert.deepEqual([line.context.usage.input, line.context.usage.completion, line.context.usage.reasoning], expected);
    assert.deepEqual(line.context.rounds.map((round) => [round.input, round.completion, round.reasoning]),
      rounds.slice(0, 16).map((round) => [round.input ?? null, round.completion ?? null, round.reasoning ?? null]));
  }
});


test('önceki modülden kalan sunum sayaçları okunurken ve artırılırken taşınır', async (t) => {
  const { recordGroundedTurn, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  resetAiTelemetryForTests();
  t.after(resetAiTelemetryForTests);
  captureConsole(t);
  const state = globalThis[Symbol.for('mergen-rota.ai-telemetry')];
  const previous = { composed: 3, narrative: 4, byReason: { INVALID: 2 }, charts: 1 };
  state.grounding.presentation = { ...previous, byReason: { ...previous.byReason } };
  assert.deepEqual(aiTelemetrySnapshot().grounding.presentation, { ...previous, unavailable: 0 });
  for (let index = 0; index < 2; index += 1) recordGroundedTurn({ outcome: 'unavailable', presentation: { mode: 'unavailable', reason: 'AUTHORIZATION' } });
  assert.deepEqual(aiTelemetrySnapshot().grounding.presentation, { ...previous, unavailable: 2, byReason: { INVALID: 2, AUTHORIZATION: 2 } });
  state.grounding.presentation.unavailable = NaN;
  recordGroundedTurn({ outcome: 'unavailable', presentation: { mode: 'unavailable', reason: 'LENGTH_UNAVAILABLE' } });
  assert.equal(JSON.parse(JSON.stringify(aiTelemetrySnapshot())).grounding.presentation.unavailable, 1);
});

test('hata sonlanan tur teslim edilmeyen sunumu saymaz; düzen turunun iş ölçümü kalır', async (t) => {
  const { recordGroundedTurn } = await import('../src/server/ai/aiTelemetry.js');
  const logs = captureConsole(t);
  const before = { ...aiTelemetrySnapshot().grounding.presentation };
  recordGroundedTurn({ outcome: 'error', presentation: { mode: 'composed', chart: 'bar', charts: 2, blocks: 3 },
    modelRounds: 1, rounds: [{ purpose: 'compose', finishReason: 'stop' }] });
  const [trace] = turnTraces(logs);
  assert.equal(trace.context.presentation, null);
  assert.equal(trace.context.rounds[0].purpose, 'compose');
  assert.deepEqual(aiTelemetrySnapshot().grounding.presentation, before);
});

test('görünür plan olmadan sınır dolduğunda aynı bütçeyle iddia onarımı yapılmaz', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue({ ...emptyRound, reasoning: 0, finishReason: 'length' }, nativePlan());
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  const [{ context }] = turnTraces(logs);
  assert.deepEqual(context.rounds.map((round) => round.profile), ['chat.tools', 'chat.tools.reasoning']);
  assert.deepEqual([context.escalation.reason, context.repairs, context.toolCalls], ['LENGTH', 0, 1]);
  assert.equal(stack.db.aiMessageEvidence.length, 1);
  drained(stack.provider);
});

test('devirden sonra yarım kalan plan çağrısı salt akıl yürütme sayılmaz ve bir kez onarılır', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue({ ...emptyRound, finishReason: 'length' }, {
    type: 'tool-calls', reasoning: 1, finishReason: 'length', calls: [{ name: 'rota_plan', arguments: '{"intent":' }]
  }, nativePlan());
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.equal(doneOf(response).assistantMessage.finishReason, 'stop');
  const [{ context }] = turnTraces(logs);
  assert.deepEqual(context.rounds.map((round) => round.purpose), ['plan', 'plan', 'repair']);
  assert.deepEqual([context.repairs, context.toolCalls, context.rounds[1].calls], [1, 1, 0]);
  drained(stack.provider);
});

test('iki profil de yalnız akıl yürütmeyle sınırı doldurursa kanıtsız başarı üretilmez', async (t) => {
  const stack = stackFor(t);
  const exhausted = { ...emptyRound, finishReason: 'length' };
  stack.provider.enqueue(exhausted, exhausted);
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.notEqual(doneOf(response).assistantMessage.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 2);
  assert.equal(stack.db.aiMessageEvidence.length, 0);
  drained(stack.provider);
});

for (const format of ['JSON', 'SSE']) {
  for (const variant of ['adı oluşmadan kesilen', 'adı boş', 'yalnız kimliği gelen', 'boş düşünme etiketli']) test(`${format} ${variant} plan gerçek bağdaştırıcıyla tek okumada kurtarılır`, async (t) => {
    const emptyName = variant === 'adı boş';
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const { createOpenAiCompatibleProvider } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
    const [plan] = nativePlan().calls;
    const complete = { name: plan.name, arguments: JSON.stringify(plan.arguments) };
    let calls = 0;
    const provider = createOpenAiCompatibleProvider({ fetchImpl: async (url) => {
      if (!url.endsWith('/chat/completions')) return new Response(null, { status: 503 });
      const partial = ++calls === 1;
      const fn = partial && emptyName ? { name: ' ', arguments: '{}' } : partial ? { arguments: '{"intent":' } : complete;
      const message = { role: 'assistant', content: null, reasoning_content: 'özel düşünce', tool_calls: [{ type: 'function', function: fn }] };
      if (partial && variant === 'yalnız kimliği gelen') message.tool_calls = [{ id: 'call_a' }];
      if (partial && variant === 'boş düşünme etiketli') {
        delete message.tool_calls;
        delete message.reasoning_content;
        message.content = '<think> </think>';
      }
      const finish_reason = partial && !emptyName ? 'length' : 'tool_calls';
      if (format === 'JSON') return Response.json({ choices: [{ message, finish_reason }] });
      const event = JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason }] });
      return new Response(['data: ' + event, 'data: [DONE]', ''].join('\n\n'),
        { headers: { 'content-type': 'text/event-stream' } });
    } });
    const stack = createAiStack(t, { sicil: AYSE, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' }, seed: rotaToolSeed(), provider });
    const logs = captureConsole(t);
    const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
    assert.match(doneOf(response).assistantMessage.content, /\*\*3\*\* gecikmiş/);
    const [{ context }] = turnTraces(logs);
    assert.deepEqual([calls, context.repairs, context.toolCalls, context.escalated], [2, emptyName ? 0 : 1, 1, false]);
    if (!emptyName) {
      const line = logs.find(item => item.includes('"operation":"ai.provider.empty_completion"'));
      assert.equal(JSON.parse(line.slice(line.indexOf('{'))).context.toolCalls, variant !== 'boş düşünme etiketli');
    }
    assert.doesNotMatch(JSON.stringify([logs, response, stack.db.aiConversationMessages]), /özel düşünce/);
  });
}

for (const confirm of [false, true]) {
  test(`${confirm ? 'açıklama doğrulamasında' : 'boş yanıttan sonraki devirde'} ilk düşünme kesintisi kalan onarımı tüketmeden bitirmez`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    const clarify = { type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'clarify', language: 'tr', clarify: { reason: 'missing_referent' } } }] };
    stack.provider.enqueue(...(confirm ? [clarify] : [emptyRound, emptyRound]), { ...emptyRound, finishReason: 'length' }, nativePlan());
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    const [{ context }] = turnTraces(logs);
    assert.deepEqual([context.modelRounds, context.escalated, context.repairs, context.toolCalls], [confirm ? 3 : 4, !confirm, 1, 1]);
    drained(stack.provider);
  });
}

test('belirsiz görevde kesilen açıklama aynı adaylarla tek okumada tamamlanır', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const text = 'Okuma görevi';
  const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', text }] };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: { text } }]),
    { ...emptyRound, finishReason: 'length' }, { type: 'answer', text: '{"kind":"clarification","evidence":"R1"}' });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: 'Okuma görevinin durumu nedir?' })).assistantMessage;
  assert.equal(answer.finishReason, 'clarification');
  assert.match(answer.content, /Okuma görevi bir/);
  assert.match(answer.content, /Okuma görevi iki/);
  assert.equal(stack.provider.calls.at(-1).toolChoice, 'none');
  const [{ context }] = turnTraces(logs);
  assert.deepEqual([context.modelRounds, context.escalated, context.repairs, context.toolCalls], [3, false, 1, 1]);
});

test('boş seçim sonrası iki projenin beşer ölçüsü tek seçimde korunur', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const fields = ['total', 'open', 'done', 'overdue', 'todo'];
  const metrics = fields.map(field => 'tasks.' + field);
  const entities = [PROJECTS.FULL, PROJECTS.READ].map(id => ({ type: 'project', id }));
  const request = { operation: 'value', reasoning: 'synthesis', metrics, population: { tool: 'rota_project_detail' }, entities,
    bindings: metrics.flatMap(metric => entities.map((_, entity) => ({ metric, entity }))) };
  const facts = ['R1', 'R2'].flatMap(id => fields.map(field => id + ':data.visibleTasks.' + field));
  stack.provider.enqueue(nativePlan(request, entities.map(({ id }) => ({ name: 'rota_project_detail', arguments: { projectId: id } }))),
    emptyRound, { type: 'answer', text: JSON.stringify({ kind: 'rota', facts }) });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: entities.map(item => item.id).join(' ve ') + ' projelerinin görev sayılarını karşılaştır.' })).assistantMessage;
  const [{ context }] = turnTraces(logs);
  assert.equal(answer.finishReason, 'stop', JSON.stringify(context.rounds));
  assert.deepEqual(answer.evidence.map(entry => entry.id), ['R1', 'R2']);
  assert.deepEqual([context.modelRounds, context.repairs, context.toolCalls], [3, 0, 2]);
  assert.doesNotMatch(stack.provider.calls.at(-1).messages.at(-1).content, /En fazla 8/);
});

for (const ranked of [false, true]) {
  test(`seçim onarımı ${ranked ? 'sınırdaki eşit terminleri' : 'boş listenin sayımını'} korur`, async (t) => {
    const stack = stackFor(t, ranked ? AYSE : LEAD);
    if (ranked) {
      const rows = stack.db.tasks.filter(row => [TASKS.OVERDUE, TASKS.LITERAL].includes(row.TaskId));
      assert.equal(rows.length, 2);
      rows.find(row => row.TaskId === TASKS.LITERAL).Title = 'Eşit termin';
      for (const row of rows) row.TargetFinish = '2026-08-01';
    }
    const request = { ...OVERDUE_LIST, reasoning: 'synthesis', ...(ranked ? {
      operation: 'rank', metrics: ['task.title', 'task.overdueDays'], rank: { metric: 'task.overdueDays', order: 'desc', limit: 1 }
    } : {}) };
    const facts = ranked ? [0, 1].flatMap(index => ['title', 'overdueDays'].map(field => 'R1:data.tasks.' + index + '.' + field)) : ['R1:totalCount'];
    stack.provider.enqueue(nativePlan(request), { ...emptyRound, finishReason: 'length' }, { type: 'answer', text: JSON.stringify({ kind: 'rota', facts }) });
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    assert.equal(stack.provider.calls.length, 3);
    const retry = stack.provider.calls.at(-1);
    assert.equal(retry.toolChoice, 'none');
    if (ranked) {
      assert.match(answer.content, /Radar test planı/);
      assert.match(answer.content, /Eşit termin/);
      assert.match(retry.messages.at(-1).content, /eşit/);
    } else {
      assert.match(answer.content, /yok/);
      assert.match(retry.messages.at(-1).content, /totalCount/);
    }
  });
}

for (const [label, finishReason, revoked] of [['boş', 'stop', false], ['kesik', 'length', false], ['yetkisi geri alınan', 'stop', true]]) {
  test(`son açıklama denemesi de ${label} olduğunda yalnız güncel adaylar teslim edilir`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    const text = 'Okuma görevi';
    const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', text }] };
    const interrupted = { ...emptyRound, finishReason };
    stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: { text } }]), interrupted, { type: 'script', respond: () => {
      if (revoked) stack.db.tasks = stack.db.tasks.filter(task => !task.Title.startsWith(text));
      return interrupted;
    } });
    const response = await sendTurn({ turnId: randomUUID(), message: 'Okuma görevinin durumu nedir?' });
    const answer = doneOf(response)?.assistantMessage;
    assert.equal(answer?.finishReason, revoked ? 'unavailable' : 'clarification');
    if (revoked) {
      assert.doesNotMatch(JSON.stringify(response.events), /Okuma görevi (bir|iki)/);
      assert.equal(stack.db.aiMessageEvidence.length, 0);
    } else {
      assert.match(answer.content, /Okuma görevi bir/);
      assert.match(answer.content, /Okuma görevi iki/);
      assert.equal(stack.db.aiMessageEvidence.length, 1);
    }
    const [{ context }] = turnTraces(logs);
    assert.deepEqual([context.modelRounds, context.escalated, context.repairs, context.toolCalls], [3, false, Number(finishReason === 'length'), 1]);
    assert.equal(stack.provider.calls.at(-1).toolChoice, 'none');
    drained(stack.provider);
  });
}

test('iki belirsiz proje kesilen seçimde korunur ve tek onarım aramasız küme seçer', async t => {
  const stack = stackFor(t);
  const entities = ['Radar', 'Okuma'].map(text => ({ type: 'project', text }));
  const request = { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_task_search' }, entities,
    bindings: entities.map((_, entity) => ({ metric: 'tasks.total', entity })) };
  stack.provider.enqueue(nativePlan(request, entities.map(({ text }) => ({ name: 'rota_project_search', arguments: { text } }))),
    { ...emptyRound, finishReason: 'length' }, { type: 'answer', text: '{"kind":"clarification","evidence":"R2"}' });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: 'Radar ve Okuma projelerinde kaçar görev var?' })).assistantMessage;
  assert.equal(answer.finishReason, 'clarification');
  assert.match(answer.content, /Okuma Projesi/);
  assert.deepEqual(answer.evidence.map(item => item.id), ['R2']);
  const calls = stack.provider.calls;
  assert.equal(calls.length, 3);
  assert.equal(calls[2].toolChoice, 'none');
  assert.equal(calls[2].model, calls[0].model);
  assert.match(calls[2].messages.at(-1).content, /R1, R2/);
});

test('adaylı seçim iki kez doğrulanamazsa kalan tek Derin devir kullanılır', async t => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const text = 'Okuma görevi';
  const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', text }] };
  const plan = nativePlan(request, [{ name: 'rota_task_search', arguments: { text } }]);
  const invalid = { type: 'answer', text: 'Doğrulanmamış metin' };
  stack.provider.enqueue(plan, invalid, invalid, plan, { type: 'answer', text: '{"kind":"clarification","evidence":"R1"}' });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: 'Okuma görevinin durumu nedir?' })).assistantMessage;
  assert.equal(answer.finishReason, 'clarification');
  assert.doesNotMatch(answer.content, /Doğrulanmamış/);
  const [{ context }] = turnTraces(logs);
  assert.deepEqual([context.escalation.reason, context.escalation.kind, context.modelRounds], ['VERIFICATION_FAILED', 'plan', 5]);
});

test('metin süzgeçli kalabalık liste tek görev seçimine dönüşmez; kesin toplam ve baştaki kayıtlar verilir', async t => {
  const stack = stackFor(t);
  const text = 'Okuma görevi';
  const task = stack.db.tasks.find(row => row.TaskId === TASKS.READ_1);
  for (let i = 0; i < 30; i++) stack.db.tasks.push({ ...task, TaskId: randomUUID(), Title: text + ' ' + i });
  const request = { operation: 'list', metrics: ['task.title'], population: { tool: 'rota_task_search', collection: 'tasks' }, filters: { text } };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: { text } }]));
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), mode: 'deep', message: 'Başlığında Okuma görevi geçen tüm görevleri listele.' })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.doesNotMatch(answer.content, /Hangi adayı/);
  const [, shown] = answer.content.match(/\*\*32\*\*[^\n]*【R\d+】 [^\n]*ilk (\d+) tanesi/u);
  const rows = [...answer.content.matchAll(/^- \*\*Okuma görevi (\d+) · OKU · Okuma Projesi\*\* 【R\d+】$/gmu)];
  assert.ok(rows.length > 0, 'Kesik listenin doğrulanmış başı boş olamaz');
  assert.equal(rows.length, Number(shown));
  assert.deepEqual(rows.map(row => row[1]), Array.from({ length: 30 }, (_, i) => String(i)).sort().slice(0, rows.length));
  assert.equal(stack.provider.calls.length, 1);
});

test('bulunmayan tek görev için kesilen seçim kalan araç bütçesini tüketmez', async t => {
  const stack = stackFor(t);
  const taskId = TASKS.HIDDEN;
  const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', id: taskId }] };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_detail', arguments: { taskId } }]),
    { type: 'answer', text: '{', finishReason: 'length' }, { type: 'answer', text: '{"kind":"unavailable"}' });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: taskId + ' görevinin durumu nedir?' })).assistantMessage;
  assert.equal(answer.finishReason, 'not_found');
  const retry = stack.provider.calls[2];
  assert.equal(retry.toolChoice, 'none');
  assert.match(retry.messages.at(-1).content, /unavailable/);
});

for (const operation of ['list', 'rank']) {
  test(`boş ${operation} seçiminde sayım istenmediyse tamlık kanıtı yeterlidir`, async t => {
    const stack = stackFor(t, LEAD);
    const request = { ...OVERDUE_LIST, operation, metrics: ['task.title', 'task.overdueDays'], reasoning: 'synthesis',
      ...(operation === 'rank' ? { rank: { metric: 'task.overdueDays', order: 'desc', limit: 1 } } : {}) };
    stack.provider.enqueue(nativePlan(request), emptyRound, { type: 'answer', text: '{"kind":"rota","facts":["R1:complete"]}' });
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), mode: 'deep', message: QUESTION })).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    const retry = stack.provider.calls[2];
    assert.equal(retry.toolChoice, 'none');
    assert.deepEqual(retry.tools.map(item => item.name), ['rota_task_search']);
    assert.match(retry.messages.at(-1).content, /sayısı istenmişse.*aksi halde complete/);
  });
}

test('sınırdaki on eşit görev yedi alan için yıldızla seçilebilir', async t => {
  const stack = stackFor(t);
  const task = stack.db.tasks.find(row => row.TaskId === TASKS.OVERDUE);
  const text = 'Ortak termin';
  for (let i = 0; i < 10; i++) stack.db.tasks.push({ ...task, TaskId: randomUUID(), Title: text + ' ' + i });
  const fields = ['title', 'status', 'priority', 'plannedStart', 'plannedFinish', 'targetFinish', 'overdueDays'];
  const request = { operation: 'rank', reasoning: 'synthesis', metrics: fields.map(field => 'task.' + field),
    population: { tool: 'rota_task_search', collection: 'tasks', sort: 'overdue_days_desc' }, filters: { text, deadline: 'overdue' },
    rank: { metric: 'task.overdueDays', order: 'desc', limit: 1 } };
  const facts = fields.map(field => 'R1:data.tasks.*.' + field);
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: { ...request.filters, sort: 'overdue_days_desc' } }]),
    { ...emptyRound, finishReason: 'length' }, { type: 'answer', text: JSON.stringify({ kind: 'rota', facts }) });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), mode: 'deep', message: 'Ortak termin içeren en gecikmiş görevler hangileri?' })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.equal(answer.content.match(/Ortak termin \d/g)?.length, 10);
  assert.match(stack.provider.calls[2].messages.at(-1).content, /eşitleri.*alan başına \*.*somut indis/);
});

test('sayfa boyutu değişince yinelenen aynı adaylar son geçerli kanıtla açıklanır', async t => {
  const stack = stackFor(t);
  const text = 'Okuma görevi';
  const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', text }] };
  const cut = { ...emptyRound, finishReason: 'length' };
  stack.provider.enqueue(nativePlan(request, [{ name: 'rota_task_search', arguments: { text, limit: 1 } }]), cut, cut);
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), mode: 'deep', message: 'Okuma görevinin durumu nedir?' })).assistantMessage;
  assert.equal(answer.finishReason, 'clarification');
  assert.deepEqual(answer.evidence.map(item => item.id), ['R2']);
  assert.match(answer.content, /Okuma görevi bir/);
  assert.match(answer.content, /Okuma görevi iki/);
  drained(stack.provider);
});
