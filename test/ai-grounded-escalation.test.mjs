import { nativeDeclaration } from './helpers/evidenceScenario.mjs';
/** Rota AI · muhakeme devri, ortak bütçeler ve içeriksiz boş yanıt tanısı. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as immediate } from 'node:timers/promises';
import { captureConsole, createAiStack, readSse, sendTurn, turnRequest, turnsRoute } from './helpers/aiStack.mjs';
import { AYSE, MEHMET, NOW, PROJECTS, rotaToolSeed, TASKS } from './helpers/aiToolFixtures.mjs';
import { declared, systemText } from './helpers/evidenceScenario.mjs';

const { GROUNDING_FAILURE_TEXT } = await import('../src/domain/ai/evidenceContract.js');
const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { snapshotOperations } = await import('../src/server/observability/telemetryRegistry.js');
const { aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { aiRuntimeLoad } = await import('../src/server/ai/aiRuntime.js');
const { activeAssistantGenerationCountForTests } = await import('../src/server/ai/assistant/assistantGenerations.js');
const { assistantStreamErrorPayload } = await import('../src/server/ai/assistant/assistantStreamResponse.js');
const { AiError } = await import('../src/server/ai/aiErrors.js');
const { parseChatCompletion } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
const { reportedReasoningTokens } = await import('../src/server/ai/providers/openAiCompatibleStream.js');
const { generateAssistantAnswer, prepareAssistantTurn } = await import('../src/server/ai/assistant/assistantService.js');

const STANDARD = DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools'].model;
const DEEP = DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'].model;
const INVALID = 'Projede 42 gecikmiş görev var.';
const QUESTION = `Radar Modernizasyonu projesinde kaç görev var? ${PROJECTS.FULL}`;

const fixedClocks = new WeakSet();

function stackFor(t, { env = {} } = {}) {
  if (!fixedClocks.has(t)) {
    fixedClocks.add(t);
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
  }
  const stack = createAiStack(t, { sicil: AYSE, env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true', ...env }, seed: rotaToolSeed() });
  t.after(() => assert.equal(stack.provider.pendingCount, 0, 'bütün sağlayıcı yanıtları tüketildi'));
  return stack;
}

const toolResultsOf = (call) => (call.messages || []).filter((message) => message.role === 'tool').map((message) => JSON.parse(message.content)).filter((body) => body.tool !== 'rota_plan');
const eventsOf = (response, type) => response.events.filter((event) => event.event === type);
const deltas = (response) => eventsOf(response, 'delta').map((event) => event.data.text);
const doneOf = (response) => eventsOf(response, 'done')[0]?.data;
const factAnswer = (onCall = null) => ({ type: 'script', respond: (call) => {
  onCall?.(call);
  return { type: 'answer', text: JSON.stringify({ kind: 'rota', facts: [`${toolResultsOf(call)[0].evidenceId}:totalCount`] }) };
} });
const toolQueries = (stack) => (stack.db.aiToolLog || []).filter((entry) => entry.query === 'task-facts').length;
const countFull = { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_task_search' }, entities: [{ type: 'project', id: PROJECTS.FULL }] };
const searchFull = { type: 'tool-calls', preface: [declared(countFull)], calls: [{ name: 'rota_task_search', arguments: { projectId: PROJECTS.FULL } }] };
/**
 * Adla çözülen görevin durumu ve projesi: proje adı ve kodu aynı ölçüyü taşır,
 * bu yüzden sunucu seçim türetmez ve olguları model seçer (devir bu yolda sınanır).
 */
const NAMED = 'Radar test planı';
const NAMED_QUESTION = `${NAMED} görevinin durumu ve projesi nedir?`;
const NAMED_ANSWER = /görevinin durumu \*\*Yapılacak\*\*/;
const statusNamed = { operation: 'value', metrics: ['task.status', 'task.project'], reasoning: 'synthesis', fields: [{ metric: 'task.project', tool: 'rota_task_search', path: 'data.tasks.*.project.name' }], entities: [{ type: 'task', text: NAMED }] };
const searchNamed = { type: 'tool-calls', preface: [declared(statusNamed)], calls: [{ name: 'rota_task_search', arguments: { text: NAMED } }] };
const synthesizeNamed = { ...searchNamed, preface: [declared({ ...statusNamed, reasoning: 'synthesis', population: { tool: 'rota_task_search' } })] };
const statusAnswer = (onCall = null) => ({ type: 'script', respond: (call) => {
  onCall?.(call);
  const id = toolResultsOf(call)[0].evidenceId;
  return { type: 'answer', text: JSON.stringify({ kind: 'rota', facts: [`${id}:data.tasks.0.status`, `${id}:data.tasks.0.project.name`] }) };
} });
const logLines = (lines, operation) => lines.filter((line) => line.includes(`"operation":"${operation}"`)).map((line) => JSON.parse(line.slice(line.indexOf('{'))));

async function until(predicate, rounds = 2000) {
  for (let round = 0; round < rounds && !predicate(); round += 1) await immediate();
  assert.ok(predicate(), 'beklenen durum oluşmadı');
}

test("bildirilmiş sentez aynı kanıtla Derin düşünmede bir kez sonuçlanır ve tek yanıt gösterir", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  let queriesBeforeDeep = null;
  stack.provider.enqueue(synthesizeNamed, { type: 'answer', text: INVALID }, statusAnswer(() => { queriesBeforeDeep = toolQueries(stack); }));
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.equal(response.status, 200);
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, DEEP, DEEP], JSON.stringify(response.events));
  assert.equal(stack.provider.calls[1].toolChoice, 'none', 'kanıt varken Derin düşünme yalnızca yanıtı yazar');
  assert.deepEqual(stack.provider.calls[1].tools.map((tool) => tool.name), ['rota_task_search'], 'seçim turunda yalnızca okunan aracın şeması kalır');
  // Devir temiz dökümle yapılır ama bu turun yetkili kanıtını (araç çağrısı ve sonucu) taşır.
  const handedOver = toolResultsOf(stack.provider.calls[1]);
  assert.deepEqual(handedOver.map((result) => [result.ok, result.evidenceId]), [[true, 'R1']]);
  assert.ok(handedOver[0].data.tasks.some((row) => row.title === NAMED), 'Derin düşünme kanıtın değerlerini görür');
  // Tek düzeltme bütçesi Standart modelde harcanmaz: aynı sorunu devredilen tur düzeltir.
  assert.doesNotMatch(systemText(stack.provider.calls[1].messages), /SUNUCU DOĞRULAMASI/);
  assert.match(systemText(stack.provider.calls[2].messages), /SUNUCU DOĞRULAMASI/);
  assert.ok(queriesBeforeDeep > 0);
  assert.equal(toolQueries(stack), queriesBeforeDeep, 'araç SQL’i Derin düşünmede yeniden çalışmaz');
  const done = doneOf(response);
  assert.equal(deltas(response).length, 1, 'kullanıcı tek yanıt görür');
  assert.equal(deltas(response)[0], done.assistantMessage.content);
  assert.match(done.assistantMessage.content, NAMED_ANSWER);
  assert.equal(done.assistantMessage.finishReason, 'stop');
  assert.equal(done.assistantMessage.mode, 'standard', 'istenen kip korunur');
  assert.deepEqual(done.assistantMessage.evidence.map((item) => item.id), ['R1']);
  assert.equal(response.text.includes('42 gecikmiş'), false);
  const { grounding } = aiTelemetrySnapshot();
  assert.deepEqual(grounding.escalations, { total: 1, byReason: { SYNTHESIS_REQUIRED: 1 }, byOutcome: { grounded: 1 } });
  assert.equal(grounding.grounded, 1);
  assert.equal(grounding.failed, 0);
  // Devir ayrı bir başarı satırı yazmaz: özeti turun tek tamamlanma kaydındadır.
  assert.deepEqual(logLines(logs, 'ai.grounded.escalation'), []);
  const turnLines = logLines(logs, 'ai.grounded.turn');
  assert.equal(turnLines.length, 1);
  assert.deepEqual(turnLines[0].context.escalation, { requestedMode: 'standard', models: [STANDARD, DEEP], reason: 'SYNTHESIS_REQUIRED', kind: 'select', toolsReused: true, outcome: 'grounded' });
  assert.equal(turnLines[0].context.escalated, true);
  for (const secret of [NAMED_QUESTION, NAMED, INVALID, 'Radar Modernizasyonu', String(AYSE)]) {
    assert.equal(logs.some((line) => line.includes(secret)), false, `günlük içerik taşımaz: ${secret}`);
  }
});

test("doğrulanmış Standart yanıt turu Standart kipte tutar ve onarım harcamaz", async (t) => {
  const stack = stackFor(t);
  // İstek kanıttaki olguyu belirliyorsa sunucu seçer: ikinci model turu yoktur.
  stack.provider.enqueue(searchFull);
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD]);
  assert.match(doneOf(response).assistantMessage.content, /\*\*8\*\*/);
  // Seçimi model yaptığında da tur Standart kipte kalır.
  stack.provider.enqueue({ ...searchNamed, preface: [declared({ ...statusNamed, reasoning: 'deterministic' })] });
  const named = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.deepEqual(stack.provider.calls.slice(1).map((call) => call.model), [STANDARD]);
  assert.match(doneOf(named).assistantMessage.content, NAMED_ANSWER);
  const { grounding } = aiTelemetrySnapshot();
  assert.equal(grounding.escalations.total, 0);
  assert.equal(grounding.repaired, 0);
  assert.equal(grounding.grounded, 2);
  assert.equal(grounding.serverSelected, 2);
});

test("Derin devir zaman aşımı doğrulama hatası yerine sınırlı zaman aşımıyla biter", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(synthesizeNamed, { type: 'status', status: 504 });
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, DEEP]);
  const [failure] = eventsOf(response, 'error');
  assert.equal(failure.data.code, 'AI_TIMEOUT');
  assert.equal(failure.data.retryable, true, 'süresi dolan tur kullanıcı tarafından yeniden denenebilir');
  assert.deepEqual(deltas(response), [], 'ne uydurma yanıt ne de doğrulama iletisi gösterilir');
  assert.deepEqual(stack.db.aiConversationMessages.map((row) => row.Role), ['user'], 'süresi dolan tur yazılmaz');
  assert.equal(stack.db.aiMessageEvidence.length, 0);
  const { grounding } = aiTelemetrySnapshot();
  assert.deepEqual(grounding.escalations, { total: 1, byReason: { SYNTHESIS_REQUIRED: 1 }, byOutcome: { timeout: 1 } });
  assert.equal(grounding.failed, 0, 'sağlayıcı süre aşımı doğrulama hatası sayılmaz');
  assert.deepEqual(logLines(logs, 'ai.grounded.escalation'), []);
  const [turnLine] = logLines(logs, 'ai.grounded.turn');
  assert.deepEqual([turnLine.context.outcome, turnLine.context.code, turnLine.context.escalation.outcome], ['error', 'AI_TIMEOUT', 'timeout']);
});

for (const cancelled of [false, true]) {
  test(`geç Standart devir özgün üretim son süresini korur (${cancelled ? 'cancel' : 'timeout'})`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
    fixedClocks.add(t);
    const stack = stackFor(t, { env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000',
      MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: '100000', MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS: '100000' } });
    const controller = new AbortController();
    stack.provider.enqueue({ type: 'deferred-stream' }, { type: 'deferred-stream' });
    const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'standard' }) });
    t.after(() => turn.claim.release());
    const pending = generateAssistantAnswer(turn, { signal: controller.signal, onText: async () => {} });
    const rejected = assert.rejects(pending, { code: cancelled ? 'AI_CANCELLED' : 'AI_TIMEOUT' });
    await until(() => Boolean(stack.provider.calls[0]?.emit));
    t.mock.timers.tick(44000);
    stack.provider.calls[0].emitPlan({ intent: 'rota', language: 'tr', request: statusNamed,
      calls: [{ name: 'rota_task_search', arguments: { text: NAMED } }] });
    await until(() => Boolean(stack.provider.calls[1]?.emit));
    assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, DEEP]);
    t.mock.timers.tick(1999);
    await immediate();
    assert.equal(stack.provider.calls[1].aborted, false, 'Derin kalan süreyi kullanır');
    if (cancelled) controller.abort();
    else t.mock.timers.tick(1);
    // Eski uygulamada Derin kendi 225 saniyelik bütçesini alırdı.
    assert.equal(stack.provider.calls[1].signal.aborted, true, 'özgün sınır/iptal Derin sağlayıcıya ulaşır');
    await rejected;
    assert.deepEqual(stack.db.aiConversationMessages.map((row) => row.Role), ['user']);
    assert.equal(aiRuntimeLoad().active, 0);
    assert.equal(stack.provider.activeCount, 0);
    const telemetry = aiTelemetrySnapshot().grounding;
    assert.equal(telemetry.failed, 0);
    assert.deepEqual(telemetry.escalations.byOutcome, cancelled ? { error: 1 } : { timeout: 1 });
  });
}

for (const mode of ['standard', 'deep']) {
  test(`${mode === 'standard' ? 'early escalation retains useful Deep time' : 'direct Deep retains its normal budget'} ve üretim süresinin dolması üretim sonrası teslimi zamanlamaz`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
    fixedClocks.add(t);
    const stack = stackFor(t, { env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000',
      MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: '100000', MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS: '100000' } });
    stack.provider.enqueue({ type: 'deferred-stream' });
    if (mode === 'standard') stack.provider.enqueue({ type: 'deferred-stream' });
    const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: NAMED_QUESTION, mode }) });
    t.after(() => turn.claim.release());
    let delivered = null;
    const pending = generateAssistantAnswer(turn, { onText: async () => {}, onDelivery: async (prepare) => {
      assert.equal(aiRuntimeLoad().active, 0, 'kiralar üretim sonunda bırakıldı');
      t.mock.timers.tick(230000);
      delivered = await prepare();
    } });
    await until(() => Boolean(stack.provider.calls[0]?.emit));
    t.mock.timers.tick(mode === 'standard' ? 1000 : 46001);
    stack.provider.calls[0].emitPlan({ intent: 'rota', language: 'tr', request: statusNamed,
      calls: [{ name: 'rota_task_search', arguments: { text: NAMED } }] });
    if (mode === 'standard') {
      await until(() => Boolean(stack.provider.calls[1]?.emit));
      t.mock.timers.tick(14000);
      const id = toolResultsOf(stack.provider.calls[1])[0].evidenceId;
      stack.provider.calls[1].emit(JSON.stringify({ kind: 'rota', facts: [`${id}:data.tasks.0.status`, `${id}:data.tasks.0.project.name`] }));
      stack.provider.calls[1].complete();
    } else {
      // Derin başlangıçtan tek bütçe alır; Standart'ın kısa bütçesine indirgenmez.
      stack.provider.enqueue(statusAnswer());
    }
    const result = await pending;
    assert.equal(result.finishReason, 'stop');
    assert.match(delivered.answer.content, NAMED_ANSWER);
    assert.deepEqual(stack.provider.calls.map((call) => call.model), mode === 'standard' ? [STANDARD, DEEP] : [DEEP, DEEP]);
    assert.equal(aiRuntimeLoad().active, 0);
  });
}

test("tamamlanmış kanıtlı üretim son süreden sonra kaydedilip açıklamayı doğrulayabilir", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  fixedClocks.add(t);
  const stack = stackFor(t, { env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000',
    MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: '100000' } });
  stack.provider.enqueue({ type: 'deferred-stream' });
  const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: QUESTION, mode: 'standard' }) });
  t.after(() => turn.claim.release());
  let release;
  let persisting = false;
  stack.db.commitHook = async transaction => {
    // Engel yalnızca yanıtın yazma işlemini tutar; sonraki salt okunur açıklama işlemini tutmaz.
    const statements = stack.db.statements.slice(transaction.transactionRecord.statementIndex);
    if (!statements.some(row => row.sql.includes('INSERT dbo.MR_AiConversationMessages'))) return;
    persisting = true;
    await new Promise(resolve => { release = resolve; });
  };
  t.after(() => release?.());
  const visible = [];
  const pending = generateAssistantAnswer(turn, { onText: async (text) => { visible.push(text); } });
  await until(() => Boolean(stack.provider.calls[0]?.emit));
  t.mock.timers.tick(45000);
  stack.provider.calls[0].emitPlan({ intent: 'rota', language: 'tr', request: countFull,
    calls: [{ name: 'rota_task_search', arguments: { projectId: PROJECTS.FULL } }] });
  await until(() => persisting);
  assert.equal(aiRuntimeLoad().active, 0);
  t.mock.timers.tick(2000);
  await immediate();
  assert.deepEqual(visible, [], 'kayıt bitmeden kanıt açıklanmaz');
  release();
  const result = await pending;
  assert.equal(result.finishReason, 'stop');
  assert.deepEqual(visible, [result.answer.content]);
  assert.match(result.answer.content, /\*\*8\*\*/);
});

test("boş Standart tamamlama içeriksiz tanılanır; Derin devri olmadan oturumda yeniden denenir", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(
    { type: 'answer', text: '', chunks: [], reasoning: 3, usage: { promptTokens: 900, completionTokens: 512, totalTokens: 1412, reasoningTokens: 512 } },
    { ...searchNamed, preface: [declared({ ...statusNamed, reasoning: 'deterministic' })] }
  );
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, STANDARD]);
  assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
  assert.equal(deltas(response).length, 1);
  const snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.emptyCompletions, 1);
  assert.equal(snapshot.grounding.escalations.total, 0);
  const providerOperation = snapshotOperations().find((entry) => entry.operation === 'ai.provider.stream');
  assert.equal(providerOperation.errorCount, 1);
  assert.equal(providerOperation.topFailureCode, 'AI_PROVIDER_RESPONSE_INVALID');
  const [diagnosis] = logLines(logs, 'ai.provider.empty_completion');
  assert.equal(diagnosis.code, 'AI_EMPTY_COMPLETION');
  assert.equal(diagnosis.context.profile, 'chat.tools');
  assert.equal(diagnosis.context.model, STANDARD);
  assert.equal(diagnosis.context.finishReason, 'stop');
  assert.deepEqual(diagnosis.context.usage, { input: 900, reasoning: 512, completion: 512, visible: 0 });
  assert.equal(diagnosis.context.toolCalls, false);
  assert.equal(diagnosis.context.reasoningReceived, true);
  assert.equal(diagnosis.context.textReceived, false);
  assert.equal(typeof diagnosis.context.firstEventMs, 'number');
  assert.equal(typeof diagnosis.context.providerMs, 'number');
  assert.equal(JSON.stringify(diagnosis).includes(NAMED_QUESTION), false);
});

test("Derin düşünme boş tamamlamayı kendi oturumunda bir kez dener ve döngüye girmez", async (t) => {
  const recovered = stackFor(t);
  recovered.provider.enqueue(searchNamed, { type: 'answer', text: '', chunks: [] }, statusAnswer());
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'deep' });
  assert.deepEqual(recovered.provider.calls.map((call) => call.model), [DEEP, DEEP, DEEP], 'Derin kip bütün tur boyunca Derin profilde kalır');
  assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);

  const exhausted = stackFor(t);
  exhausted.provider.enqueue(searchNamed, { type: 'answer', text: '', chunks: [] }, { type: 'answer', text: '', chunks: [] });
  const failed = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'deep' });
  assert.equal(exhausted.provider.calls.length, 3, 'araç turu + boş yanıt + tek yeniden deneme');
  assert.ok(exhausted.provider.calls.every((call) => call.model === DEEP), 'Derin kip kendine devretmez');
  const [error] = eventsOf(failed, 'error');
  assert.equal(error.data.code, 'AI_PROVIDER_RESPONSE_INVALID');
  assert.equal(error.data.reason, 'EMPTY_COMPLETION');
  assert.equal(error.data.retryable, true, 'kaydedilmeyen tur kullanıcı tarafından yeniden denenebilir');
  assert.deepEqual(exhausted.db.aiConversationMessages.map((row) => row.Role), ['user']);
  assert.equal(aiTelemetrySnapshot().emptyCompletions, 2);
});

test("NOT_FOUND kapsam veya SQL hatasıyla kanıtsız biten tur devredilmez", async (t) => {
  const reject = { type: 'answer', text: '{"kind":"rota","facts":["R9:totalCount"]}' };
  const cases = [
    { name: 'not found', calls: [{ name: 'rota_outlook_status', arguments: { taskId: TASKS.HIDDEN } }], message: `Gizli görevin Outlook durumu nedir? ${TASKS.HIDDEN}`, code: 'NOT_FOUND',
      request: { operation: 'value', metrics: ['subscriptions.active'], entities: [{ type: 'task', id: TASKS.HIDDEN }] } },
    // Kapsam dışı çağrı veri okunmadan reddedilir: Standart tek ucuz düzeltmesini kullanır, devir engellenir.
    { name: 'scope', calls: [{ name: 'rota_task_search', arguments: { text: 'Başka bir konu' } }], message: 'Radar görevleri', code: 'UNSUPPORTED_SCOPE', rounds: 2,
      request: { operation: 'value', metrics: ['tasks.total'], filters: { text: 'Radar' } } },
    { name: 'sql', calls: [{ name: 'rota_task_search', arguments: { projectId: PROJECTS.FULL } }], message: QUESTION, code: 'DATABASE_UNAVAILABLE', failing: 'task-facts', request: countFull }
  ];
  for (const item of cases) {
    const stack = stackFor(t);
    if (item.failing) stack.db.aiToolFailure = { [item.failing]: Object.assign(new Error('bağlantı yok'), { code: 'ESOCKET' }) };
    stack.provider.enqueue({ type: 'tool-calls', preface: [declared(item.request)], calls: item.calls }, ...Array((item.rounds || 3) - 1).fill(reject));
    const response = await sendTurn({ turnId: randomUUID(), message: item.message });
    assert.equal(toolResultsOf(stack.provider.calls[1])[0].error.code, item.code, item.name);
    assert.deepEqual(stack.provider.calls.map((call) => call.model), Array(item.rounds || 3).fill(STANDARD), `${item.name}: Derin düşünmeye devredilmez`);
    assert.equal(doneOf(response).assistantMessage.content, GROUNDING_FAILURE_TEXT);
    assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
  }
});

const tooLarge = () => Object.assign(new Error('AI_TOOL_RESULT_TOO_LARGE'), { number: 51001 });
const countPlan = { type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language: 'tr', request: { ...countFull, layout: 'auto' },
  calls: [{ name: 'rota_task_search', arguments: { projectId: PROJECTS.FULL } }] } }] };

test("başarısız Rota okuması defter boş diye Derin planlamayı yeniden açmaz", async (t) => {
  const stack = stackFor(t);
  stack.db.aiToolFailure = { 'task-facts': tooLarge() };
  stack.provider.enqueue(countPlan, { type: 'answer', text: INVALID }, { type: 'answer', text: INVALID });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, STANDARD, STANDARD]);
  assert.equal(doneOf(response).assistantMessage.finishReason, 'grounding_failed');
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
});

test("kanıt yokken ve araç bütçesi bitmişken veri okuyamayacak Derin tur açılmaz", async (t) => {
  const stack = stackFor(t);
  stack.db.aiToolFailure = { 'task-facts': tooLarge() };
  stack.provider.enqueue(countPlan, countPlan, countPlan, countPlan, { type: 'answer', text: INVALID }, { type: 'answer', text: INVALID });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.ok(stack.provider.calls.every((call) => call.model === STANDARD), JSON.stringify(stack.provider.calls.map((call) => call.model)));
  assert.equal(doneOf(response).assistantMessage.content, GROUNDING_FAILURE_TEXT);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
});

test("eksik bildirim tek Standart onarımı SQL olmadan tüketir; Derin kendi onarımıyla bir kez başlar", async (t) => {
  const stack = stackFor(t);
  const undeclared = { type: 'tool-calls', calls: [{ name: 'rota_task_search', arguments: { projectId: PROJECTS.FULL } }] };
  stack.provider.enqueue(undeclared, undeclared, undeclared, undeclared);
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  // Standart: tek ucuz bildirim düzeltmesi; Derin: temiz başlangıç ve kendi tek düzeltmesi. Tur hiçbir koşulda tekrar Standart'a dönmez.
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, STANDARD, DEEP, DEEP]);
  assert.equal(toolQueries(stack), 0, 'geçerli istek olmadan hiçbir kipte SQL çalışmaz');
  assert.equal(doneOf(response).assistantMessage.content, GROUNDING_FAILURE_TEXT);
  assert.deepEqual(aiTelemetrySnapshot().grounding.escalations, { total: 1, byReason: { REQUEST_DECLARATION: 1 }, byOutcome: { failed: 1 } });
  assert.equal(stack.provider.pendingCount, 0);
});

test("Derin kip ve Derin araç profili olmayan kurulum tek sınırlı onarımı korur", async (t) => {
  const deep = stackFor(t);
  deep.provider.enqueue(searchNamed, { type: 'answer', text: INVALID }, { type: 'answer', text: INVALID });
  const deepResponse = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'deep' });
  assert.equal(deep.provider.calls.length, 3);
  assert.equal(doneOf(deepResponse).assistantMessage.content, GROUNDING_FAILURE_TEXT);

  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-escalation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify({
    ...DEFAULT_AI_MODEL_REGISTRY,
    profiles: { ...DEFAULT_AI_MODEL_REGISTRY.profiles, 'chat.tools.reasoning': { ...DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'], enabled: false } }
  }), 'utf8');
  const standardOnly = stackFor(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  standardOnly.provider.enqueue(searchNamed, { type: 'answer', text: INVALID }, { type: 'answer', text: INVALID });
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.deepEqual(standardOnly.provider.calls.map((call) => call.model), [STANDARD, STANDARD, STANDARD]);
  assert.equal(doneOf(response).assistantMessage.content, GROUNDING_FAILURE_TEXT);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
});

test("çalışamayan Derin oturum ikinci yanıt yerine Standart sonuca döner", async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(synthesizeNamed, { type: 'answer', text: INVALID }, { type: 'status', status: 503 });
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, DEEP, DEEP], JSON.stringify(response.events));
  assert.deepEqual(deltas(response), [GROUNDING_FAILURE_TEXT]);
  assert.equal(doneOf(response).assistantMessage.finishReason, 'grounding_failed');
  assert.deepEqual(aiTelemetrySnapshot().grounding.escalations, { total: 1, byReason: { SYNTHESIS_REQUIRED: 1 }, byOutcome: { error: 1 } });
});

test("Derin sonuçlanmadan kimlik değişirse tur dönüş yapmadan biter", async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(synthesizeNamed, { type: 'script', respond: () => {
    stack.useSicil(MEHMET);
    return { type: 'answer', text: INVALID };
  } });
  const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
  assert.equal(stack.provider.calls.length, 2, 'kimlik değiştikten sonra ek sağlayıcı çağrısı yapılmaz');
  assert.equal(eventsOf(response, 'error').length, 1);
  assert.deepEqual(deltas(response), [], 'Standart güvenli iletisi de gösterilmez');
  assert.deepEqual(stack.db.aiConversationMessages.map((row) => row.Role), ['user']);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 1);
});

test("Derin sonuçlandırmada iptal hiçbir şey yazmaz ve geri dönmez", async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(synthesizeNamed, { type: 'stall' });
  const controller = new AbortController();
  const response = await turnsRoute.POST(turnRequest({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'standard', conversationId: null }, { signal: controller.signal }));
  const reading = readSse(response).catch(() => null);
  await until(() => stack.provider.calls.length === 2 && stack.provider.calls[1].model === DEEP);
  controller.abort();
  await reading;
  await until(() => aiRuntimeLoad().active === 0 && activeAssistantGenerationCountForTests() === 0);
  assert.deepEqual(stack.db.aiConversationMessages.map((row) => row.Role), ['user'], 'ne Derin yanıt ne de Standart güvenli iletisi yazılır');
  assert.equal(stack.db.aiMessageEvidence.length, 0);
  assert.equal(stack.provider.calls.length, 2);
});

test("sağlayıcı yalnızca bildirdiği düşünme sayısını tutar; boş tamamlama kullanıcıca yeniden denenebilir", () => {
  assert.equal(reportedReasoningTokens({ completion_tokens_details: { reasoning_tokens: 40 } }), 40);
  assert.equal(reportedReasoningTokens({ reasoning_tokens: 7 }), 7);
  for (const usage of [{}, { completion_tokens_details: { reasoning_tokens: -1 } }, { reasoning_tokens: '7' }, null, []]) {
    assert.equal(reportedReasoningTokens(usage), null);
  }
  const completion = parseChatCompletion({
    model: 'm', choices: [{ message: { role: 'assistant', content: 'x' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 9, total_tokens: 12, completion_tokens_details: { reasoning_tokens: 6 } }
  });
  assert.deepEqual(completion.usage, { promptTokens: 3, completionTokens: 9, totalTokens: 12, reasoningTokens: 6 });
  const empty = new AiError('AI_PROVIDER_RESPONSE_INVALID', { details: { reason: 'EMPTY_COMPLETION' } });
  assert.equal(assistantStreamErrorPayload(empty).retryable, true);
  assert.equal(assistantStreamErrorPayload(empty, { partial: true }).retryable, false);
  assert.equal(assistantStreamErrorPayload(new AiError('AI_PROVIDER_RESPONSE_INVALID', { details: { reason: 'MISSING_CHOICE' } })).retryable, false);
});

test("planın okumadığı bildirilmiş nüfusu sunucu onarım ve devirden önce okur", async (t) => {
  const stack = stackFor(t);
  const request = { ...countFull, metrics: ['tasks.total', 'tasks.open'], population: { tool: 'rota_task_analytics' },
    fields: ['total', 'open'].map((metric) => ({ metric: `tasks.${metric}`, tool: 'rota_task_analytics', path: `data.totals.${metric}` })) };
  stack.provider.enqueue({ type: 'answer', text: declared(request) });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.equal(doneOf(response).assistantMessage.finishReason, 'stop');
  // Planın çağrısı bildirilen nüfusu okumadı: sunucu nüfus okumasını bildirimden kurar ve olguyu seçer; düzeltme ya da devir yoktur.
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD]);
  assert.deepEqual(doneOf(response).assistantMessage.evidence.map((item) => item.id), ['R1']);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
});

test("sunucunun tamamladığı nüfuslu sentez araçları kapalı Derin kipte bir kez sonuçlanır", async (t) => {
  const stack = stackFor(t);
  // Yanıt iki kanıtın olgularını birlikte ister: seçimi model yapar.
  const request = { ...countFull, reasoning: 'synthesis', metrics: ['project.code', 'tasks.open'], population: { tool: 'rota_task_analytics' },
    fields: [{ metric: 'project.code', tool: 'rota_task_search', path: 'data.project.code' }, { metric: 'tasks.open', tool: 'rota_task_analytics', path: 'data.totals.open' }] };
  stack.provider.enqueue({ ...searchFull, preface: [declared(request)] },
    { type: 'script', respond: (call) => {
      // Sunucunun tamamladığı kanıtla Derin düşünme yalnızca yanıtı yazar: araçlar kapalı, iki kanıt görünür.
      assert.equal(call.toolChoice, 'none');
      assert.equal(toolResultsOf(call).length, 2);
      return { type: 'answer', text: JSON.stringify({ kind: 'rota', facts: ['R1:data.project.code', 'R2:data.totals.open'] }) };
    } });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.equal(doneOf(response).assistantMessage.finishReason, 'stop');
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD, DEEP]);
  assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 1);
});

test("yetkisiz veya kullanılamayan nüfus okuması devirsiz erişimi kapatır", async (t) => {
  for (const scenario of ['scope', 'sql']) {
    const stack = stackFor(t);
    // Kullanıcının yazdığı ama göremediği proje; ya da nüfus okuması sırasında SQL kesintisi.
    const projectId = scenario === 'scope' ? PROJECTS.HIDDEN : PROJECTS.FULL;
    const request = { operation: 'value', metrics: ['tasks.total', 'tasks.open'], population: { tool: 'rota_task_analytics' }, entities: [{ type: 'project', id: projectId }],
      fields: ['total', 'open'].map((metric) => ({ metric: `tasks.${metric}`, tool: 'rota_task_analytics', path: `data.totals.${metric}` })) };
    if (scenario === 'sql') stack.db.aiToolFailure = { 'task-facts': Object.assign(new Error('bağlantı yok'), { code: 'ESOCKET' }) };
    stack.provider.enqueue({ type: 'answer', text: declared(request) }, { type: 'answer', text: INVALID }, { type: 'answer', text: INVALID });
    const response = await sendTurn({ turnId: randomUUID(), message: `Projede kaç görev var? ${projectId}` });
    const answer = doneOf(response).assistantMessage;
    assert.ok(answer.content === GROUNDING_FAILURE_TEXT || answer.finishReason === 'unavailable', `${scenario}: ${answer.content}`);
    assert.deepEqual(answer.evidence, []);
    assert.equal(answer.content.includes('42'), false);
    assert.ok(stack.provider.calls.every((call) => call.model === STANDARD), `${scenario}: Derin düşünmeye devredilmez`);
    assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
  }
});

test("Derin devir dahil her sağlayıcı oturumu ilk turdan önce üretim ilerleme noktasıdır", async (t) => {
  stackFor(t);
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  let progress = 0;
  const seen = [];
  const session = (rounds) => ({ signal: new AbortController().signal, remainingMs: () => 60000, round: async (input) => {
    seen.push(progress);
    return rounds.shift()(input);
  } });
  const plan = () => (nativeDeclaration({ text: declared(statusNamed), toolCalls: [{ id: 'call', name: 'rota_task_search', arguments: JSON.stringify({ text: NAMED }) }] }));
  const options = { messages: buildGroundedContext({ userContent: NAMED_QUESTION, now: NOW }).messages, catalog: toolCatalogForModel(),
    context: createToolTurnContext({ sicil: AYSE, now: NOW }), onProgress: () => { progress += 1; }, onText: async () => {} };
  const standard = await runGroundedTurn(session([plan]), { ...options, escalation: true });
  assert.equal(standard.outcome, 'escalate');
  assert.equal(seen[0], 1, 'Standart oturumun kurulması ilk sağlayıcı turundan önce ilerlemedir');
  const before = progress;
  const deep = await runGroundedTurn(session([(input) => {
    const id = toolResultsOf(input)[0].evidenceId;
    return { text: JSON.stringify({ kind: 'rota', facts: [`${id}:data.tasks.0.status`, `${id}:data.tasks.0.project.name`] }), toolCalls: [], finishReason: 'stop' };
  }]), { ...options, resume: standard.resume });
  assert.equal(seen[1], before + 1, 'Derin devri kendi kurulumundan sonra yeni ilerlemeyle başlar; Standart turun ilerlemesini tüketmez');
  assert.equal(deep.outcome, 'grounded');
});

const emptySelection = { type: 'answer', text: '', chunks: [], reasoning: 1 };
const lengthSelection = { ...emptySelection, finishReason: 'length' };

for (const [label, interrupted] of [['boş', emptySelection], ['kesik', { type: 'answer', text: '{', finishReason: 'length' }]]) {
  test(`${label} planın geçici notu aynı oturumdaki model seçimine taşınmaz`, async (t) => {
    const stack = stackFor(t);
    stack.provider.enqueue(interrupted, synthesizeNamed, statusAnswer());
    const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'deep' });
    assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
    const [, repair, selection] = stack.provider.calls;
    assert.match(systemText(repair.messages), /rota_plan çağrısını ver/);
    assert.doesNotMatch(systemText(selection.messages), /rota_plan çağrısını ver/);
    assert.equal(selection.tools.some(tool => tool.name === 'rota_plan'), false);
    assert.equal(toolResultsOf(selection)[0].evidenceId, 'R1');
  });
}

for (const mode of ['standard', 'deep']) {
  test(`${mode} kipinde salt akıl yürütmeyle kesilen sentez aynı kanıtla bir kez onarılır`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    stack.provider.enqueue(synthesizeNamed, lengthSelection, statusAnswer());
    const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode });
    assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
    assert.equal(stack.provider.calls[2].toolChoice, 'none');
    const [{ context }] = logLines(logs, 'ai.grounded.turn');
    assert.deepEqual([context.modelRounds, context.toolCalls, context.repairs, context.escalated], [3, 1, 1, mode === 'standard']);
  });
}

for (const exhausted of [false, true]) {
  test(`eksik ölçü onarımında ${exhausted ? 'kesilme yeni hak açmaz' : 'boş yanıt izinli okumayı yasaklamaz'}`, async (t) => {
    const stack = stackFor(t);
    stack.provider.enqueue(synthesizeNamed, { type: 'answer', text: JSON.stringify({ kind: 'rota', facts: ['R1:data.tasks.0.status'] }) },
      exhausted ? lengthSelection : emptySelection, ...exhausted ? [] : [statusAnswer()]);
    const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION, mode: 'deep' });
    const [, , repair, retry] = stack.provider.calls;
    assert.match(systemText(repair.messages), /METRIC_MISSING/);
    assert.equal(repair.toolChoice, 'auto');
    if (exhausted) {
      assert.equal(retry, undefined);
      assert.notEqual(doneOf(response).assistantMessage.finishReason, 'stop');
    } else {
      assert.equal(retry.toolChoice, 'auto');
      assert.deepEqual(retry.tools, repair.tools);
      assert.doesNotMatch(systemText(retry.messages), /Okunan veriyi yeniden isteme|rota_plan çağrısını ver/);
      assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
    }
  });
}

test('boş ilk plandan sonra ikinci bölümün model seçimi yalnızca güncel isteği görür', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const plan = { intent: 'rota', language: 'tr', request: countFull,
    additionalRequests: [{ ...statusNamed, population: { tool: 'rota_task_search' } }] };
  stack.provider.enqueue(emptySelection, { type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: plan }] },
    { type: 'answer', text: JSON.stringify({ kind: 'rota', facts: ['R2:data.tasks.0.status', 'R2:data.tasks.0.project.name'] }) });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION + ' ' + NAMED_QUESTION, mode: 'deep' });
  const selection = stack.provider.calls.at(-1);
  assert.match(systemText(selection.messages), /2\/2\. bölümü/);
  assert.doesNotMatch(systemText(selection.messages), /rota_plan çağrısını ver/);
  assert.match(doneOf(response).assistantMessage.content, NAMED_ANSWER);
  const [{ context }] = logLines(logs, 'ai.grounded.turn');
  assert.deepEqual([context.parts, context.modelRounds, context.toolCalls], [2, 3, 2]);
});

for (const [label, interruption] of [['kesik', lengthSelection], ['boş', emptySelection]]) {
  test(`okuma bütçesi erişim hatalarıyla bittiğinde ${label} seçimin tekrarı unavailable ister`, async (t) => {
    const stack = stackFor(t);
    stack.db.aiToolFailure = { 'task-facts': Object.assign(new Error('bağlantı yok'), { code: 'ESOCKET' }) };
    stack.provider.enqueue(countPlan, interruption, { type: 'answer', text: '{"kind":"unavailable"}' });
    const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
    const retry = stack.provider.calls.at(-1);
    assert.equal(doneOf(response).assistantMessage.finishReason, 'unavailable');
    assert.equal(stack.provider.calls.length, 3);
    assert.equal(retry.toolChoice, 'none');
    assert.match(retry.messages.at(-1).content, /"kind":"unavailable"/);
  });
}

for (const scenario of ['süre aşımı', 'dolu kuyruk', 'iptal']) {
  test(`Derin kabulünde ${scenario} durumunda ortak süre, kira ve tek onarım sınırı korunur`, async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'bilgin-kapasite-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, 'modeller.json');
    await writeFile(file, JSON.stringify({ ...DEFAULT_AI_MODEL_REGISTRY,
      models: DEFAULT_AI_MODEL_REGISTRY.models.map(model => model.id === DEEP ? { ...model, maxConcurrency: 1 } : model) }));
    const stack = stackFor(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file,
      MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS: scenario === 'süre aşımı' ? '100' : '20000',
      MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: scenario === 'dolu kuyruk' ? '0' : '1' } });
    const logs = captureConsole(t);
    const { getAiGateway } = await import('../src/server/ai/aiRuntime.js');
    const gateway = getAiGateway();
    const slot = Promise.withResolvers();
    const admitted = Promise.withResolvers();
    const occupied = gateway.runToolSession({ profile: 'chat.tools.reasoning', run: () => {
      admitted.resolve();
      return slot.promise;
    } });
    t.after(async () => { slot.resolve(); await occupied; });
    await Promise.race([admitted.promise, occupied]);
    const sessions = t.mock.method(gateway, 'runToolSession');
    const cancelled = scenario === 'iptal';
    stack.provider.enqueue(lengthSelection, ...cancelled ? [] : [countPlan]);
    const controller = new AbortController();
    const pending = sendTurn({ turnId: randomUUID(), message: QUESTION }, { signal: controller.signal });
    if (cancelled) {
      await until(() => aiRuntimeLoad()?.queued === 1, 100000);
      controller.abort();
      await pending.catch(() => null);
      await until(() => aiRuntimeLoad()?.queued === 0 && activeAssistantGenerationCountForTests() === 0);
      assert.deepEqual(stack.db.aiConversationMessages.map(row => row.Role), ['user']);
      assert.equal(stack.provider.calls.length, 1);
      assert.equal(sessions.mock.callCount(), 2);
    } else {
      const answer = doneOf(await pending)?.assistantMessage;
      assert.equal(answer?.finishReason, 'stop');
      const attempts = sessions.mock.calls.map(call => call.arguments[0]);
      assert.deepEqual(attempts.map(item => item.profile), ['chat.tools', 'chat.tools.reasoning', 'chat.tools']);
      assert.ok(attempts[0].lifecycle.deadline);
      assert.ok(attempts.every(item => item.lifecycle === attempts[0].lifecycle));
      assert.deepEqual(stack.provider.calls.map(call => call.model), [STANDARD, STANDARD]);
      const [{ context }] = logLines(logs, 'ai.grounded.turn');
      assert.deepEqual([context.modelRounds, context.repairs, context.toolCalls], [2, 1, 1]);
      assert.equal(context.rounds[1].purpose, 'repair');
      assert.equal(context.escalation.outcome, scenario === 'süre aşımı' ? 'timeout' : 'error');
      assert.equal(context.outcome, 'grounded');
      assert.deepEqual(context.escalation.models, [STANDARD]);
      assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 1);
    }
    slot.resolve();
    await occupied;
    assert.equal(aiRuntimeLoad().active, 0);
  });
}

test('Derin model başladıktan sonra kapasite hatası Standart plana geri dönmez', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(lengthSelection, { type: 'script', respond: () => { throw new AiError('AI_BUSY'); } });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION }))?.assistantMessage;
  assert.equal(answer?.finishReason, 'grounding_failed');
  assert.deepEqual(stack.provider.calls.map(call => call.model), [STANDARD, DEEP]);
  const [{ context }] = logLines(logs, 'ai.grounded.turn');
  assert.deepEqual([context.repairs, context.toolCalls], [0, 0]);
  assert.equal(aiRuntimeLoad().active, 0);
});

for (const code of ['AI_BUSY', 'AI_QUEUE_TIMEOUT', 'AI_TIMEOUT', 'AI_UNAUTHORIZED']) {
  test(`Derin kabul edilmediğinde Standart onarımın ${code} sonucu tek devirle kaydedilir`, async t => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    const { getAiGateway } = await import('../src/server/ai/aiRuntime.js');
    const gateway = getAiGateway();
    const run = gateway.runToolSession.bind(gateway);
    const sessions = t.mock.method(gateway, 'runToolSession', async options => {
      if (options.profile === 'chat.tools.reasoning') throw new AiError('AI_QUEUE_TIMEOUT');
      if (sessions.mock.callCount() > 1) throw new AiError(code);
      return run(options);
    });
    stack.provider.enqueue(lengthSelection);
    const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
    const capacity = ['AI_BUSY', 'AI_QUEUE_TIMEOUT'].includes(code);
    if (capacity) assert.equal(doneOf(response)?.assistantMessage.finishReason, 'grounding_failed');
    else {
      assert.equal(eventsOf(response, 'error')[0]?.data.code, code);
      assert.equal(doneOf(response), undefined);
      assert.deepEqual(stack.db.aiConversationMessages.map(row => row.Role), ['user']);
    }
    const traces = logLines(logs, 'ai.grounded.turn');
    assert.equal(traces.length, 1);
    assert.equal(traces[0].context.outcome, capacity ? 'failed' : 'error');
    assert.equal(traces[0].context.escalation.outcome, 'timeout');
    assert.deepEqual(traces[0].context.escalation.models, [STANDARD]);
    assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 1);
    assert.equal(sessions.mock.callCount(), 3);
    assert.equal(stack.provider.calls.length, 1);
  });
}

for (const finishReason of ['content_filter', 'error']) {
  test(`Sağlayıcı ${finishReason} ile durduğunda okuma, tekrar ve kayıt yapılmaz`, async t => {
    const stack = stackFor(t);
    stack.provider.enqueue({ ...searchFull, finishReason });
    const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
    assert.equal(doneOf(response), undefined);
    assert.equal(stack.provider.calls.length, 1);
    assert.equal(toolQueries(stack), 0);
    assert.deepEqual(stack.db.aiConversationMessages.map(row => row.Role), ['user']);
    assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
  });
}
for (const started of [true, false]) {
  test(`Boş yanıt özetinde ${started ? 'kesik plan' : 'yalnız düşünme sayacı'} tur kararıyla uyumludur`, async t => {
    const stack = stackFor(t, { env: { MERGEN_ROTA_LOG_FORMAT: 'both' } });
    const logs = captureConsole(t);
    stack.provider.enqueue(started ? { ...searchFull, preface: [], reasoning: 1, finishReason: 'length' }
      : { ...lengthSelection, reasoning: 0, usage: { reasoningTokens: 10 } }, searchFull);
    await sendTurn({ turnId: randomUUID(), message: QUESTION, mode: 'deep' });
    const [entry] = logLines(logs, 'ai.provider.empty_completion');
    assert.equal(entry.context.toolCalls, started);
    assert.equal(logs.find(line => line.includes('AI WARN empty completion')).includes('reasoning only'), !started);
  });
}

test('Derin kuyruğu ikinci seçimi reddederse Standart aynı iki kanıtla araçsız onarır', async t => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const { getAiGateway } = await import('../src/server/ai/aiRuntime.js');
  const gateway = getAiGateway();
  const run = gateway.runToolSession.bind(gateway);
  const sessions = t.mock.method(gateway, 'runToolSession', async options => {
    if (options.profile === 'chat.tools.reasoning') throw new AiError('AI_QUEUE_TIMEOUT');
    return run(options);
  });
  const text = 'Okuma görevi';
  const request = { operation: 'value', metrics: ['task.status'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', text }] };
  const plan = { intent: 'rota', language: 'tr', request, additionalRequests: [{ ...statusNamed, population: { tool: 'rota_task_search' } }] };
  stack.provider.enqueue({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: plan }] },
    { type: 'answer', text: '{"kind":"clarification","evidence":"R1"}' }, lengthSelection,
    { type: 'answer', text: '{"kind":"rota","facts":["R2:data.tasks.0.status","R2:data.tasks.0.project.name"]}' });
  const response = await sendTurn({ turnId: randomUUID(), message: 'Okuma görevinin durumu nedir? ' + NAMED_QUESTION });
  const answer = doneOf(response).assistantMessage;
  assert.match(answer.content, NAMED_ANSWER);
  assert.deepEqual(answer.evidence.map(item => item.id), ['R1', 'R2']);
  assert.equal(stack.provider.calls.at(-1).toolChoice, 'none');
  assert.equal(sessions.mock.callCount(), 3);
  const [{ context }] = logLines(logs, 'ai.grounded.turn');
  assert.deepEqual([context.repairs, context.toolCalls, context.modelRounds], [1, 2, 4]);
});

for (const filtered of [true, false]) {
  test(`Derin seçimde ${filtered ? 'süzülen geçerli olgular' : 'sağlayıcı hata olayı'} başarı olarak saklanmaz`, async t => {
    const stack = stackFor(t);
    stack.provider.enqueue(synthesizeNamed, { type: 'script', respond(call) {
      if (!filtered) throw new AiError('AI_PROVIDER_UNAVAILABLE', { details: { reason: 'STREAM_ERROR_EVENT' } });
      return { ...statusAnswer().respond(call), finishReason: 'content_filter' };
    } });
    const response = await sendTurn({ turnId: randomUUID(), message: NAMED_QUESTION });
    assert.equal(doneOf(response), undefined);
    assert.deepEqual(stack.provider.calls.map(call => call.model), [STANDARD, DEEP]);
    assert.deepEqual(stack.db.aiConversationMessages.map(row => row.Role), ['user']);
    assert.equal(stack.db.aiMessageEvidence.length, 0);
  });
}

test('dizi biçimli plan veri okumadan reddedilir ve yalnız düzeltilen plan yürür', async t => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue({ type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: '[]' }] },
    { type: 'script', respond() {
      assert.equal(toolQueries(stack), 0);
      return countPlan;
    } });
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  assert.match(doneOf(response).assistantMessage.content, /\*\*8\*\*/);
  assert.deepEqual(stack.provider.calls.map(call => call.model), [STANDARD, STANDARD]);
  const [{ context }] = logLines(logs, 'ai.grounded.turn');
  assert.equal(context.toolCalls, 1);
});
