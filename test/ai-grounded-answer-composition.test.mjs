/**
 * Rota AI · doğrulanmış kanıttan doğal yanıt (uçtan uca).
 *
 * Gerçek uç, konuşma deposu, ağ geçidi araç oturumu, araç yürütücüsü ve yetki yükleyicisi bellek içi
 * SQL ikiziyle çalışır; yalnızca dil modeli belirlenimci ikizdir. Sınanan sözleşme: düzen turu aynı
 * oturumda, araçsız, dar çıktı sınırıyla ve tek kez yürür; değerleri, tabloları ve kaynakları sunucu
 * yazar; düzenin her başarısızlığı (bozuk çıktı, kesik çıktı, boş yanıt, sağlayıcı hatası, süre) aynı
 * doğrulanmış belirlenimci anlatıma döner; yapısal ret, boş ya da kesik düzen Derin düşünmeye yalnızca
 * önerme sayfasıyla BİR kez devredilir (zayıf modelin çıktısı taşınmaz), düzeltme turu yoktur; iptal
 * hiçbir şey yazmaz; günlük içerik taşımaz.
 */
import { ANSWER_DETAIL_CONTRACT } from '../src/domain/ai/answerDetail.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { captureConsole, createAiStack, readSse, sendTurn } from './helpers/aiStack.mjs';
import { AYSE, LEAD, NOW, PROJECTS, rotaToolSeed } from './helpers/aiToolFixtures.mjs';
import { composer, compositionView, coveringBlocks, isCompositionCall } from './helpers/compositionScenario.mjs';
import { declared } from './helpers/evidenceScenario.mjs';

const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { aiHealthComponent } = await import('../src/server/ai/aiHealth.js');
const { compositionSystemPrompt } = await import('../src/server/ai/assistant/groundedPrompt.js');
const { COMPOSITION_RUNTIME } = await import('../src/server/ai/assistant/answerComposition.js');
const { activeAssistantGenerationCountForTests } = await import('../src/server/ai/assistant/assistantGenerations.js');
const { prepareAssistantTurn, generateAssistantAnswer } = await import('../src/server/ai/assistant/assistantService.js');
const { presentationRoute } = await import('../src/server/ai/assistant/groundedAnswer.js');
const { parseAnswerChart } = await import('../src/domain/ai/answerChart.js');
const { parseAssistantMarkdown } = await import('../src/features/ai/assistant/assistantMarkdown.js');

const STANDARD = DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools'];
const DEEP = DEFAULT_AI_MODEL_REGISTRY.profiles['chat.tools.reasoning'];
const QUESTION = 'Geciken görevlerimi göster.';
const OVERDUE_LIST = { operation: 'list', metrics: ['tasks.total', 'task.targetFinish', 'task.overdueDays'],
  population: { tool: 'rota_task_search', collection: 'tasks', sort: 'overdue_days_desc' }, layout: 'auto', filters: { deadline: 'overdue', assignee: 'me' } };
const plan = (request = OVERDUE_LIST, { language = 'tr' } = {}) => ({ type: 'tool-calls', preface: [declared(request, { language })], calls: [] });

function stackFor(t, { composition = true, env = {} } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  return createAiStack(t, { sicil: AYSE, seed: rotaToolSeed(), env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true', MERGEN_ROTA_AI_ANSWER_COMPOSITION: composition ? 'true' : 'false', ...env } });
}

const doneOf = (response) => {
  const done = response.events.find((event) => event.event === 'done');
  assert.ok(done, `done olayı yok: ${response.text}`);
  return done.data;
};
const turnLines = (logs) => logs.filter((line) => line.includes('"operation":"ai.grounded.turn"')).map((line) => JSON.parse(line.slice(line.indexOf('{'))));

test('kanıtlı yanıt aynı oturumda tek, araçsız ve dar sınırlı düzen turuyla doğal yazılır', async (t) => {
  let deterministic;
  await t.test('belirlenimci karşılaştırma', async (inner) => {
    const stack = stackFor(inner, { composition: false });
    stack.provider.enqueue(plan());
    doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION }));
    deterministic = stack.db.aiMessageEvidence.map((row) => JSON.parse(row.EvidenceJson));
  });
  const stack = stackFor(t);
  const logs = captureConsole(t);
  let sheet;
  stack.provider.enqueue(plan(), composer((view) => {
    return { blocks: [{ type: 'details', source: 'D1' }, { type: 'say', items: view.propositions.filter((item) => item.kind !== 'count').slice(0, 3).map((item) => item.id) }, { type: 'rows', source: 'T1', style: 'table' }, { type: 'chart', source: 'G1', style: 'bar' }] };
  }, (view) => { sheet = view; }));
  const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  const answer = doneOf(response).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD.model, STANDARD.model], 'düzen Standart modelde kalır');
  const compose = stack.provider.calls[1];
  assert.ok(isCompositionCall(compose));
  // Anlatım turunun çıktı sınırı ayrıntı sözleşmesindendir (varsayılan Dengeli); profil sınırını hiçbir zaman aşmaz.
  const composeBudget = Math.min(STANDARD.maxOutputTokens, Math.max(COMPOSITION_RUNTIME.maxOutputTokens, ANSWER_DETAIL_CONTRACT.balanced.maxOutputTokens));
  assert.deepEqual([compose.tools ?? [], compose.toolChoice ?? 'none', compose.maxOutputTokens], [[], 'none', composeBudget]);
  assert.equal(compose.messages[0].content, compositionSystemPrompt(), 'sabit önek');
  assert.equal(compose.messages.length, 2, 'düzen turu konuşma geçmişini ve araç sonuçlarını yeniden göndermez');
  assert.equal(sheet.question, QUESTION);
  assert.ok(response.events.some((event) => event.event === 'status' && event.data.phase === 'composing'));
  assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
  const blocks = parseAssistantMarkdown(answer.content);
  const chart = parseAnswerChart(blocks.find((block) => block.type === 'code').text);
  assert.deepEqual(chart.items.map((item) => [item.label, item.value]), [['Haftalık durum toplantısı', 23], ['Radar test planı', 10], ['Kısmi kendi görevim', 1]]);
  assert.deepEqual(answer.evidence.map((item) => item.id), ['R1']);
  // Kalıcı kanıt düzenden bağımsızdır: belirlenimci yoldakiyle aynı kayıt ve takip kümesi.
  const stored = stack.db.aiMessageEvidence.map((row) => JSON.parse(row.EvidenceJson));
  assert.deepEqual(stored.map((row) => [row.tool, row.resultScope]), deterministic.map((row) => [row.tool, row.resultScope]));
  const [line] = turnLines(logs);
  assert.equal(turnLines(logs).length, 1, 'tek tamamlanma kaydı');
  assert.deepEqual({ ...line.context.presentation, ms: null }, { mode: 'composed', server: false, reason: null, issue: null, blocks: 4, said: 3, tables: 1, notes: 0, titled: false, chart: 'bar', charts: 1, ms: null, rejected: null });
  assert.deepEqual(line.context.rounds.map((round) => [round.purpose, round.budget, round.calls]), [['plan', STANDARD.maxOutputTokens, 1], ['compose', composeBudget, 0]]);
  assert.equal(line.context.escalated, false);
  for (const secret of [QUESTION, 'Haftalık durum toplantısı', 'Radar test planı', String(AYSE), 'gecikmiş göreviniz']) {
    assert.equal(logs.some((text) => text.includes(secret)), false, `günlük içerik taşımaz: ${secret}`);
  }
  const { grounding } = aiTelemetrySnapshot();
  assert.deepEqual(grounding.presentation, { composed: 1, narrative: 0, unavailable: 0, byReason: {}, charts: 1 });
  assert.equal(grounding.escalations.total, 0);
});

test('açık grafik isteği yeni model turu açılamadığında da sunucunun belirlenimci düzenine gider (sessizce düşmez)', () => {
  // Kısmi yanıt (sonraki bölümde sağlayıcı kesildi) ya da düşen Derin anlatım `compose: false` ile biter: model çağrılmaz,
  // ama açık grafik isteği sunucunun belirlenimci düzeniyle (grafik ya da kısa not) karşılanır.
  assert.equal(presentationRoute({ compose: false, composeAnswers: true, visual: true, analytical: false }), 'server');
  assert.equal(presentationRoute({ compose: false, composeAnswers: true, visual: true, analytical: true }), 'server');
  assert.equal(presentationRoute({ compose: false, composeAnswers: true, visual: false, analytical: true }), 'verdict', 'grafiksiz kısmi yanıt doğrulanmış anlatımdır');
  assert.equal(presentationRoute({ compose: true, composeAnswers: false, visual: false, analytical: true }), 'server');
  assert.equal(presentationRoute({ compose: true, composeAnswers: false, visual: false, analytical: false }), 'verdict');
  assert.equal(presentationRoute({ compose: true, composeAnswers: true, visual: false, analytical: false }), 'model');
});

test('düzenin her başarısızlığı aynı doğrulanmış anlatıma döner; yapısal ret yalnızca sayfayla tek Derin anlatım denemesi açar', async (t) => {
  let baseline;
  await t.test('belirlenimci anlatım', async (inner) => {
    const stack = stackFor(inner, { composition: false });
    stack.provider.enqueue(plan());
    baseline = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage.content;
  });
  const failures = [
    ['düz metin', { type: 'answer', native: true, text: 'Şu anda üç gecikmiş göreviniz var.' }, 'INVALID', 'SHAPE_INVALID'],
    ['uydurma yuva', composer(() => ({ blocks: [{ type: 'paragraph', text: 'Toplam {F99}.' }, { type: 'rows', source: 'T1' }] })), 'INVALID', 'BLOCK_INVALID'],
    ['uydurma sayı', composer(() => ({ blocks: [{ type: 'paragraph', text: 'Toplam {F1}, bunların 2 tanesi kritik.' }, { type: 'rows', source: 'T1' }] })), 'INVALID', 'BLOCK_INVALID'],
    ['türetilmemiş ilişki', composer(() => ({ blocks: [{ type: 'say', items: ['P1', 'P9'] }, { type: 'rows', source: 'T1' }] })), 'INVALID', 'UNKNOWN_PROPOSITION'],
    ['önermeye metin', composer(() => ({ blocks: [{ type: 'say', items: ['P1'], text: 'en kısa gecikme' }, { type: 'rows', source: 'T1' }] })), 'INVALID', 'BLOCK_INVALID'],
    ['eksik kapsam', composer(() => ({ blocks: [{ type: 'details', source: 'D1' }] })), 'INVALID', 'COVERAGE_INCOMPLETE'],
    ['kesik çıktı', { type: 'answer', native: true, text: '{"blocks":[{"type":"say","items":["P', finishReason: 'length' }, 'LENGTH', null],
    ['boş yanıt', { type: 'answer', native: true, text: '', chunks: [], finishReason: 'stop' }, 'EMPTY', null]
  ];
  for (const [name, behavior, reason, issue] of failures) await t.test(`davranış: ${name}`, async (inner) => {
    const stack = stackFor(inner);
    const logs = captureConsole(inner);
    // Derin anlatım da aynı biçimde başarısız olur: doğrulanmış anlatım değişmeden gösterilir, üçüncü düzen turu yoktur.
    stack.provider.enqueue(plan(), behavior, behavior);
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    assert.equal(answer.content, baseline, 'doğrulanmış anlatım değişmeden gösterilir');
    assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD.model, STANDARD.model, DEEP.model], 'tek Derin anlatım denemesi; döngü yok');
    const [weak, deep] = stack.provider.calls.slice(1);
    assert.ok(isCompositionCall(weak) && isCompositionCall(deep));
    // Derin yalnızca sabit yönerge ve AYNI önerme sayfasını görür: zayıf modelin çıktısı, plan ya da araç sonucu yoktur.
    assert.deepEqual(deep.messages, weak.messages);
    assert.deepEqual(deep.tools ?? [], []);
    assert.equal(stack.db.aiMessageEvidence.length, 1);
    const [line] = turnLines(logs);
    assert.deepEqual([line.context.presentation.mode, line.context.presentation.reason, line.context.presentation.issue, line.context.presentation.rejected],
      ['narrative', reason, issue, issue || reason]);
    assert.deepEqual([line.context.escalation.kind, line.context.escalation.reason, line.context.escalation.outcome], ['narrate', 'NARRATION_FAILED', 'grounded']);
    assert.deepEqual(aiTelemetrySnapshot().grounding.escalations.byReason, { NARRATION_FAILED: 1 });
  });
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  for (const [name, behavior] of [
    ['sağlayıcı hatası', { type: 'status', status: 503 }],
    ['süzülen düzen', { type: 'answer', text: 'gösterilmemeli', finishReason: 'content_filter' }],
    ['akış hata olayı', { type: 'script', respond() { throw new AiError('AI_PROVIDER_UNAVAILABLE', { details: { reason: 'STREAM_ERROR_EVENT' } }); } }]
  ]) await t.test(`${name} devredilmez, doğrulanmış anlatım korunur`, async (inner) => {
    const stack = stackFor(inner);
    const logs = captureConsole(inner);
    stack.provider.enqueue(plan(), behavior);
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    assert.equal(answer.content, baseline);
    assert.equal(stack.provider.calls.length, 2, 'ikinci düzen turu, düzeltme ya da devir yok');
    assert.ok(stack.provider.calls.every((call) => call.model === STANDARD.model));
    const [line] = turnLines(logs);
    assert.deepEqual([line.context.presentation.mode, line.context.presentation.reason], ['narrative', 'PROVIDER']);
    assert.equal(aiTelemetrySnapshot().grounding.escalations.total, 0);
  });
  await t.test('Derin anlatım başarılıysa zayıf modelin reddi kodla izlenir', async (inner) => {
    const stack = stackFor(inner);
    const logs = captureConsole(inner);
    stack.provider.enqueue(plan(), composer(() => ({ blocks: [{ type: 'say', items: ['P7'] }, { type: 'rows', source: 'T1' }] })),
      composer(() => ({ blocks: [{ type: 'say', items: ['P1', 'P2', 'P3', 'T1'] }, { type: 'rows', source: 'T1', style: 'table' }] })));
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    // Aşama G: sayım ve iki uç tek cümledir; söyleyen paragraf tablo için ayrıca yönlendirme cümlesi kurmaz.
    assert.ok(answer.content.startsWith('Şu anda **3** gecikmiş göreviniz var; en uzun süredir geciken görev **Haftalık durum toplantısı** (**23 gün**), en kısa süredir geciken ise **Kısmi kendi görevim** (**1 gün**).'), answer.content);
    // Paragraf kendi kanıt atfını taşır (atıf kaybı bu senaryoda da yakalanır).
    assert.match(answer.content, /^[^\n]*\(\*\*1 gün\*\*\)\. 【R1】/);
    const [line] = turnLines(logs);
    assert.deepEqual([line.context.presentation.mode, line.context.presentation.rejected, line.context.presentation.said], ['composed', 'UNKNOWN_PROPOSITION', 3]);
    assert.equal(line.context.escalation.kind, 'narrate');
  });
});

test("anlatım kabul kuyruğu süresi dolunca doğrulanmış dönüş teslim edilirken zaman aşımı kaydedilir", async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const { getAiGateway } = await import('../src/server/ai/aiRuntime.js');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  const gateway = getAiGateway();
  const run = gateway.runToolSession.bind(gateway);
  let deepAdmissions = 0;
  t.mock.method(gateway, 'runToolSession', async (options) => {
    if (options.profile === 'chat.tools.reasoning') {
      deepAdmissions += 1;
      assert.equal(options.queueTimeoutMs, 5000);
      throw new AiError('AI_QUEUE_TIMEOUT');
    }
    return run(options);
  });
  stack.provider.enqueue(plan(), composer(() => ({ blocks: [{ type: 'say', items: ['P99'] }, { type: 'rows', source: 'T1' }] })));
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
  assert.equal(deepAdmissions, 1);
  assert.equal(stack.provider.calls.length, 2, 'queue expiry makes no Deep provider call or retry');
  assert.deepEqual(aiTelemetrySnapshot().grounding.escalations.byOutcome, { timeout: 1 });
  assert.equal(turnLines(logs)[0].context.escalation.outcome, 'timeout');
});

test('anlatım devrinde yetki Derin düzen çağrısından ÖNCE yeniden okunur: erişim kalktıysa önerme sayfası Derin sağlayıcıya gitmez', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  // Zayıf anlatım yapısal olarak reddedilir; o sırada kullanıcının erişimi kalkar (Derin kuyruğu beklenirken olabilecek değişiklik).
  stack.provider.enqueue(plan(), composer(() => {
    stack.db.projectAccess = [];
    stack.db.taskAssignees = [];
    stack.db.executiveScope = [];
    for (const project of stack.db.projects) project.LeadSicil = LEAD;
    return { blocks: [{ type: 'say', items: ['P99'] }, { type: 'rows', source: 'T1' }] };
  }));
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.deepEqual(stack.provider.calls.map((call) => call.model), [STANDARD.model, STANDARD.model], 'Derin düzen çağrısı yapılmaz');
  assert.notEqual(answer.finishReason, 'stop');
  assert.equal(answer.content.includes('Haftalık durum toplantısı'), false, 'iptal edilen kayıt açıklanmaz');
  assert.equal(stack.db.aiMessageEvidence.length, 0);
  const [line] = turnLines(logs);
  assert.equal(line.context.escalation.kind, 'narrate');
});

test('Derin kipte düzen Derin oturumunda yürür ve düşünmeye yer bırakan profil sınırını kullanır', async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(plan(), composer());
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION, mode: 'deep' })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.deepEqual(stack.provider.calls.map((call) => [call.model, call.maxOutputTokens]), [[DEEP.model, DEEP.maxOutputTokens], [DEEP.model, DEEP.maxOutputTokens]]);
  assert.ok(answer.content.startsWith('Şu anda **3** gecikmiş göreviniz var; en uzun süredir geciken görev **Haftalık durum toplantısı** (**23 gün**), en kısa süredir geciken ise **Kısmi kendi görevim** (**1 gün**) ve ortalama gecikme **11,3 gün**.'), answer.content);
});

test('kalan süre düzen penceresine yetmiyorsa düzen istenmez; doğrulanmış anlatım gösterilir', async (t) => {
  const stack = stackFor(t, { env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000' } });
  const logs = captureConsole(t);
  let elapsedMs = 0;
  t.mock.method(performance, 'now', () => elapsedMs);
  stack.provider.enqueue(plan());
  const rawStream = stack.provider.streamToolCompletion.bind(stack.provider);
  t.mock.method(stack.provider, 'streamToolCompletion', async (input) => {
    const opened = await rawStream(input);
    async function* timedEvents() {
      try {
        for await (const event of opened.events) {
          yield event;
        }
      } finally {
        // Süre yalnızca plan turunun akışı tamamlanıp kapatılırken ilerletilir; plan AI_TIMEOUT'a düşmeden düzen penceresi bütçe dışı kalır.
        elapsedMs += 40_000;
      }
    }
    return { ...opened, events: timedEvents() };
  });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 1, 'düzen turu açılmadı');
  assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
  const [trace] = turnLines(logs);
  assert.equal(trace.context.outcome, 'grounded');
  assert.equal(trace.context.presentation.reason, 'BUDGET');
});

test('düzen turu takılırsa kendi penceresinde kesilir, oturum düşmez ve doğrulanmış anlatım teslim edilir', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  const stack = createAiStack(t, { sicil: AYSE, seed: rotaToolSeed(), env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true', MERGEN_ROTA_AI_ANSWER_COMPOSITION: 'true',
    MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: '600000', MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS: '600000' } });
  const logs = captureConsole(t);
  stack.provider.enqueue(plan(), { type: 'stall' });
  const pending = sendTurn({ turnId: randomUUID(), message: QUESTION });
  await stack.provider.waitForCalls(2);
  assert.equal(stack.provider.calls.length, 2);
  t.mock.timers.tick(COMPOSITION_RUNTIME.timeoutMs + 1);
  const answer = doneOf(await pending).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
  assert.equal(stack.provider.calls[1].aborted, true, 'takılan istek kesildi');
  assert.equal(turnLines(logs)[0].context.presentation.reason, 'TIMEOUT');
  assert.equal(activeAssistantGenerationCountForTests(), 0);
});

test('düzen sırasında kullanıcı durdurursa hiçbir yanıt ya da kanıt yazılmaz ve kaynaklar bırakılır', async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(plan(), { type: 'deferred-stream' });
  const controller = new AbortController();
  const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: QUESTION, mode: 'standard' }) });
  t.after(() => turn.claim.release());
  const pending = generateAssistantAnswer(turn, { signal: controller.signal, onText: async () => {} });
  for (let index = 0; index < 400 && stack.provider.calls.length < 2; index += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(isCompositionCall(stack.provider.calls[1]));
  controller.abort();
  await assert.rejects(pending, (error) => error.code === 'AI_CANCELLED');
  assert.deepEqual(stack.db.aiConversationMessages.map((row) => row.Role), ['user']);
  assert.equal(stack.db.aiMessageEvidence.length, 0);
  assert.equal(stack.provider.calls[1].aborted, true);
});

test('işletim anahtarı kapalıyken model turu yoktur; geçersiz değer güvenle kapalı sayılır', async (t) => {
  for (const value of ['false', 'tru']) await t.test(`değer: ${value}`, async (inner) => {
    const stack = stackFor(inner, { env: { MERGEN_ROTA_AI_ANSWER_COMPOSITION: value } });
    stack.provider.enqueue(plan());
    const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
    assert.equal(stack.provider.calls.length, 1);
    assert.match(answer.content, /^Şu anda \*\*3\*\* gecikmiş göreviniz var\./);
    assert.equal(/Doğal yanıt düzeni ayarı/.test(aiHealthComponent().message), value === 'tru', 'geçersiz değer yöneticiye bildirilir');
  });
});

test('İngilizce plan İngilizce olgu sayfası ve yanıt üretir', async (t) => {
  const stack = stackFor(t);
  let sheet;
  stack.provider.enqueue(plan(OVERDUE_LIST, { language: 'en' }), composer(coveringBlocks, (view) => { sheet = view; }));
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: 'Show my overdue tasks.' })).assistantMessage;
  assert.equal(sheet.language, 'en');
  assert.equal(Object.hasOwn(sheet, 'facts'), false);
  assert.ok(answer.content.startsWith('You currently have **3** overdue tasks; the longest-overdue task is **Haftalık durum toplantısı** (**23 days**), and the shortest-overdue is **Kısmi kendi görevim** (**1 day**), with an average delay of **11\\.3 days**.'), answer.content);
  assert.ok(answer.content.includes('with an average delay of **11\\.3 days**. Of these, **2** are more than a week overdue'), answer.content);
  assert.match(answer.content, /\| Task \| Deadline \| Overdue days \|/);
});

test('kısmi kapsamlı kanıtın notu düzenlenmiş yanıta da sunucu tarafından eklenir', async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(plan(), composer());
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.ok(answer.content.trimEnd().endsWith('_Not: Bu yanıt yalnızca görüntüleme yetkiniz bulunan kayıtları kapsar; ilgili projelerin tamamını yansıtmayabilir._'));
});


test('etkin düzen akışı kısa dış gözcüye ilerleme bildirir; ham model metni yayımlanmaz', async (t) => {
  const { assistantStreamResponse } = await import('../src/server/ai/assistant/assistantStreamResponse.js');
  const stack = stackFor(t);
  stack.provider.enqueue(plan(), { type: 'deferred-stream' });
  const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: QUESTION, mode: 'standard' }) });
  t.after(() => turn.claim.release());
  const stallMs = 100;
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  assert.ok(stallMs < COMPOSITION_RUNTIME.timeoutMs);
  const pending = readSse(assistantStreamResponse(turn, { stallMs, keepaliveMs: 10, progressEventMs: 10 }));
  await stack.provider.waitForCalls(2);
  const call = stack.provider.calls[1];
  // Toplam bekleme dış gözcüyü aşar; her olay kendi başına ilerlemedir.
  for (let index = 0; index < 12; index += 1) {
    clock += stallMs / 3;
    call.think();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  call.emit(JSON.stringify(coveringBlocks(compositionView(call))));
  call.complete();
  const response = await pending;
  assert.equal(response.events.some((event) => event.event === 'error'), false, response.text);
  assert.equal(doneOf(response).assistantMessage.finishReason, 'stop');
  assert.ok(response.events.some((event) => event.event === 'progress'));
  assert.equal(response.events.some((event) => event.event === 'delta' && event.data.text?.includes('"blocks"')), false);
  assert.equal(call.streamClosed, true);
  assert.equal(stack.db.aiMessageEvidence.length, 1);
});

test('düzen beklerken geri alınan yetki başarılı ve başarısız düzende kalıcı kanıta ulaşamaz', async (t) => {
  for (const valid of [true, false]) for (const multipart of [false, true]) await t.test(`durum ${valid ? 'geçerli düzen' : 'belirlenimci geri dönüş'} / ${multipart ? 'çok bölüm' : 'tek bölüm'}`, async (inner) => {
    const stack = stackFor(inner);
    const logs = captureConsole(inner);
    const request = { ...OVERDUE_LIST, filters: { deadline: 'overdue' } };
    const { TASKS } = await import('./helpers/aiToolFixtures.mjs');
    if (multipart) stack.db.aiToolFailure = { outlook: Object.assign(new Error('erişilemiyor'), { code: 'ESOCKET' }) };
    const planned = multipart ? { type: 'tool-calls', calls: [{ name: 'rota_plan', arguments: { intent: 'rota', language: 'tr', request,
      additionalRequests: [{ operation: 'value', metrics: ['subscriptions.active'], population: { tool: 'rota_outlook_status' }, entities: [{ type: 'task', id: TASKS.OVERDUE }] }] } }] }
      : plan(request);
    stack.provider.enqueue(planned, { type: 'deferred-stream' });
    const pending = sendTurn({ turnId: randomUUID(), message: multipart ? `Geciken görevleri ve ${TASKS.OVERDUE} görevinin Outlook durumunu göster.` : 'Geciken görevleri göster.' });
    await stack.provider.waitForCalls(2);
    const call = stack.provider.calls[1];
    assert.ok(isCompositionCall(call), 'doğrulanmış sayfa sağlayıcıya ulaştı');
    stack.db.projectAccess = [];
    call.emit(valid ? JSON.stringify(coveringBlocks(compositionView(call))) : '{}');
    call.complete();
    const answer = doneOf(await pending).assistantMessage;
    assert.equal(stack.db.aiMessageEvidence.length, 0, 'yetkisiz kanıt teslimden önce de kaydedilmez');
    assert.equal(answer.finishReason, 'unavailable');
    assert.deepEqual(answer.evidence, []);
    assert.doesNotMatch(answer.content, /Okuma görevi bir|Haftalık durum toplantısı|Radar test planı/);
    const saved = stack.db.aiConversationMessages.filter((row) => row.Role === 'assistant');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].Content, answer.content);
    assert.equal(turnLines(logs)[0].context.presentation.reason, 'AUTHORIZATION');
    assert.equal(turnLines(logs)[0].context.resultScopeOmitted, undefined, 'teslim edilmeyen bölümün kümesi yoktur; saklamada atlanmış sayılmaz');
  });
});

test('yetki iş sayacına göre yenilenir; güncel yollarda ek okuma yoktur ve teslim koruması kalır', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  for (const variant of ['composed', 'disabled', 'single', 'budget', 'revoked']) await t.test(`çeşit: ${variant}`, async (inner) => {
    const stack = stackFor(inner);
    const logs = captureConsole(inner);
    const context = { ...createToolTurnContext({ sicil: AYSE, now: NOW }) };
    let checks = 0;
    const recheck = context.revalidateAuthorization;
    context.revalidateAuthorization = async (...args) => {
      checks += 1;
      if (variant === 'revoked') stack.db.projectAccess = [];
      return recheck(...args);
    };
    const request = variant === 'single' ? { operation: 'value', metrics: ['tasks.total'], reasoning: 'synthesis', population: { tool: 'rota_task_search' }, filters: { deadline: 'overdue', assignee: 'me' } }
      : { ...OVERDUE_LIST, reasoning: 'synthesis', filters: { deadline: 'overdue' } };
    let rounds = 0;
    const session = { signal: new AbortController().signal, profile: 'chat.tools', model: STANDARD.model,
      remainingMs: () => variant === 'budget' ? 0 : 120000,
      round: async (input) => {
        rounds += 1;
        if (rounds === 1) return { text: '', finishReason: 'tool_calls', toolCalls: [{ id: 'plan', name: 'rota_plan', arguments: JSON.stringify({ intent: 'rota', language: 'tr', request }) }] };
        if (!isCompositionCall(input)) return { text: JSON.stringify({ kind: 'rota', facts: variant === 'single' ? ['R1:totalCount']
          : ['R1:totalCount', 'R1:data.tasks.*.title', 'R1:data.tasks.*.targetFinish', 'R1:data.tasks.*.overdueDays'] }), toolCalls: [], finishReason: 'stop' };
        assert.equal(input.resend, false);
        return { text: JSON.stringify(coveringBlocks(compositionView(input))), toolCalls: [], finishReason: 'stop' };
      } };
    const result = await runGroundedTurn(session, { messages: buildGroundedContext({ userContent: QUESTION, now: NOW }).messages,
      catalog: toolCatalogForModel(), context, onText: async () => {}, composeAnswers: variant !== 'disabled' });
    assert.equal(rounds, variant === 'composed' ? 3 : variant === 'revoked' ? 1 : 2);
    assert.equal(checks, variant === 'composed' ? 3 : variant === 'revoked' ? 1 : 2, 'yalnızca gerçek düzen ek yetki okuması yapar');
    if (variant === 'revoked') {
      assert.equal(result.outcome, 'unavailable');
      assert.deepEqual(result.evidenceRows, []);
      assert.equal(turnLines(logs)[0].context.presentation.mode, 'unavailable');
      assert.equal(turnLines(logs)[0].context.presentation.reason, 'AUTHORIZATION');
      assert.equal(aiTelemetrySnapshot().grounding.presentation.narrative, 0);
    } else {
      assert.equal(result.outcome, 'grounded');
      if (variant === 'single') assert.deepEqual([turnLines(logs)[0].context.presentation.mode, turnLines(logs)[0].context.presentation.reason], ['narrative', 'NO_CHOICE']);
      const before = checks;
      const disclose = context.recheckEvidenceDisclosure;
      context.recheckEvidenceDisclosure = (...args) => {
        checks += 1;
        return disclose(...args);
      };
      assert.equal(await result.guardDisclosure(), true);
      assert.equal(checks, before + 1, 'son teslim tek işlemde yeniden doğrulanır');
      const delivery = createToolTurnContext({ sicil: AYSE, now: NOW });
      if (variant === 'single') {
        assert.equal(await result.guardDisclosure(session.signal, { ...delivery, recheckEvidenceDisclosure: async () => { throw new Error('Okunamadı'); } }), false);
      } else {
        stack.db.projectAccess = [];
        assert.equal(await result.guardDisclosure(session.signal, delivery), false, 'erişim kalkınca bellekteki kanıt da gösterilmez');
      }
    }
  });
});

test('olgu sayfası bağlantı hatasında yeniden gönderilmez', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  stack.provider.enqueue(plan(), { type: 'network', code: 'ECONNREFUSED' }, composer());
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  assert.equal(answer.finishReason, 'stop');
  assert.equal(stack.provider.calls.length, 2);
  assert.equal(stack.provider.pendingCount, 1, 'ikinci olgu sayfası gönderimi yapılmaz');
  assert.equal(aiTelemetrySnapshot().retries, 0);
  assert.equal(turnLines(logs)[0].context.presentation.reason, 'PROVIDER');
});

test('son metin sınırı kapsam notunu da içerir; iz teslim edilen sonucun kipini taşır', async (t) => {
  const logs = captureConsole(t);
  const { recordGroundedTurn } = await import('../src/server/ai/aiTelemetry.js');
  const { finalGroundedDisclosure } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { ASSISTANT_LIMITS } = await import('../src/domain/ai/assistantContract.js');
  const summaries = (ids) => ids.map((id) => ({ id, partial: true }));
  const fallback = { kind: 'grounded', normalized: 'Doğrulanmış yanıt', citedIds: ['R1'] };
  const composed = { ...fallback, normalized: 'x'.repeat(ASSISTANT_LIMITS.maxAnswerChars) };
  const result = finalGroundedDisclosure(composed, { fallback, summaries });
  assert.equal(result.exhausted, false);
  assert.deepEqual(result.presentation, { mode: 'narrative', reason: 'LENGTH' });
  assert.equal(result.overflow, true, 'yalnızca kapsam notu sınırı aştırır');
  assert.equal(result.verdict, fallback);
  assert.ok(result.disclosure.text.startsWith(fallback.normalized));
  assert.ok(result.disclosure.text.length < ASSISTANT_LIMITS.maxAnswerChars);
  const unavailable = finalGroundedDisclosure(composed, { fallback: composed, summaries });
  assert.equal(unavailable.exhausted, true);
  assert.deepEqual(unavailable.presentation, { mode: 'unavailable', reason: 'LENGTH_UNAVAILABLE' });
  const noComposition = finalGroundedDisclosure(composed, { summaries });
  assert.deepEqual(noComposition.presentation, unavailable.presentation);
  assert.equal(noComposition.verdict.kind, 'unavailable');
  assert.equal(unavailable.verdict.kind, 'unavailable');
  assert.deepEqual(unavailable.verdict.citedIds, []);
  for (const bounded of [result, unavailable, noComposition]) recordGroundedTurn({ outcome: bounded.verdict.kind, presentation: bounded.presentation });
  assert.deepEqual(turnLines(logs).map((line) => [line.context.outcome, line.context.presentation.mode, line.context.presentation.reason]),
    [['grounded', 'narrative', 'LENGTH'], ['unavailable', 'unavailable', 'LENGTH_UNAVAILABLE'], ['unavailable', 'unavailable', 'LENGTH_UNAVAILABLE']]);
});


test('çok bölümlü uzunluk geri dönüşü son model işinden sonra kalıcı kanıtın yetkisini yeniler', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { TASKS } = await import('./helpers/aiToolFixtures.mjs');
  for (const revoked of [false, true]) await t.test(`davranış durumu: ${revoked ? 'yetki geri alındı' : 'yetki güncel'}`, async (inner) => {
    const stack = stackFor(inner, { composition: false });
    const context = createToolTurnContext({ sicil: AYSE, now: NOW });
    let rounds = 0;
    const session = { signal: new AbortController().signal, profile: 'chat.tools', model: STANDARD.model, remainingMs: () => 120000,
      round: async () => {
        rounds += 1;
        if (rounds === 1) return { text: '', finishReason: 'tool_calls', toolCalls: [{ id: 'plan', name: 'rota_plan', arguments: JSON.stringify({ intent: 'rota', language: 'tr',
          request: { ...OVERDUE_LIST, filters: { deadline: 'overdue' } },
          additionalRequests: [{ operation: 'value', reasoning: 'synthesis', metrics: ['task.priority'], population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', id: TASKS.OVERDUE }] }] }) }] };
        if (rounds === 3 && revoked) stack.db.projectAccess = [];
        return { text: '{', finishReason: 'length', toolCalls: [] };
      } };
    const result = await runGroundedTurn(session, { messages: buildGroundedContext({ userContent: `${QUESTION} ${TASKS.OVERDUE} görevinin önceliğini de açıkla.`, now: NOW }).messages,
      catalog: toolCatalogForModel(), context, onText: async () => {}, composeAnswers: false });
    assert.equal(rounds, 3, 'son bölüm düzeltme bütçesini tüketir');
    assert.equal(result.outcome, 'unavailable');
    if (revoked) {
      assert.deepEqual(result.evidence, []);
      assert.deepEqual(result.evidenceRows, [], 'geri alınan önceki bölümün kanıtı kalıcı olamaz');
      assert.doesNotMatch(result.text, /Radar test planı|Haftalık durum toplantısı/);
    } else {
      assert.ok(result.evidenceRows.length > 0, 'yetkili önceki bölümün kanıtı korunur');
      assert.ok(result.text.includes('Radar test planı'));
    }
  });
});

test('düzen zaman aşımı son yetki okumasının tam bütçesini teslim payıyla korur', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { compositionWindowMs } = await import('../src/server/ai/assistant/answerComposition.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { createAiDeadline, abortableDelay } = await import('../src/server/ai/aiDeadline.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  createAiStack(t, { sicil: AYSE, seed: rotaToolSeed(), env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' } });
  const logs = captureConsole(t);
  const deadline = createAiDeadline({ timeoutMs: 30000, now: Date.now });
  t.after(() => deadline.dispose());
  let composing = false;
  let validating = false;
  let finalReads = 0;
  const context = { ...createToolTurnContext({ sicil: AYSE, now: NOW }) };
  const recheck = context.revalidateAuthorization;
  context.revalidateAuthorization = async (signal) => {
    if (composing) {
      finalReads += 1;
      validating = true;
      await abortableDelay(TOOL_LIMITS.callTimeoutMs - 1000, signal);
    }
    return recheck(signal);
  };
  const session = { signal: deadline.signal, remainingMs: deadline.remainingMs, profile: 'chat.tools', model: STANDARD.model,
    round: async (input) => {
      if (!isCompositionCall(input)) return { text: '', finishReason: 'tool_calls', toolCalls: [{ id: 'plan', name: 'rota_plan', arguments: JSON.stringify({ intent: 'rota', language: 'tr', request: OVERDUE_LIST }) }] };
      composing = true;
      return new Promise((_resolve, reject) => input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true }));
    } };
  const windowMs = compositionWindowMs(session);
  assert.equal(compositionWindowMs({ remainingMs: () => COMPOSITION_RUNTIME.reserveMs + COMPOSITION_RUNTIME.minMs - 1 }), null);
  const delivered = [];
  const pending = runGroundedTurn(session, { messages: buildGroundedContext({ userContent: QUESTION, now: NOW }).messages,
    catalog: toolCatalogForModel(), context, composeAnswers: true, onText: async (text) => delivered.push(text) });
  pending.catch(() => {});
  const until = async (predicate) => {
    for (let index = 0; index < 400 && !predicate(); index += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(predicate());
  };
  await until(() => composing);
  t.mock.timers.tick(windowMs + 1);
  await until(() => validating);
  t.mock.timers.tick(TOOL_LIMITS.callTimeoutMs - 1000);
  const result = await pending;
  assert.equal(result.outcome, 'grounded');
  assert.equal(finalReads, 1);
  assert.equal(deadline.signal.aborted, false, 'son yetki okuması oturum süresini tüketmez');
  assert.ok(deadline.remainingMs() >= 5000, 'mevcut teslim payı korunur');
  assert.deepEqual(delivered, [result.text]);
  assert.ok(result.evidenceRows.length > 0);
  assert.deepEqual([turnLines(logs)[0].context.presentation.mode, turnLines(logs)[0].context.presentation.reason], ['narrative', 'TIMEOUT']);
});


test('çok bölümlü son teslim: kısmi yanıt kümesi korunur; LENGTH_UNAVAILABLE eski bölümden küme üretmez', async (t) => {
  const { runGroundedTurn } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { createToolTurnContext } = await import('../src/server/ai/tools/toolContext.js');
  const { toolCatalogForModel } = await import('../src/server/ai/tools/toolRegistry.js');
  const { buildGroundedContext } = await import('../src/server/ai/assistant/groundedPrompt.js');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  const { TASKS } = await import('./helpers/aiToolFixtures.mjs');
  const { ASSISTANT_LIMITS } = await import('../src/domain/ai/assistantContract.js');
  for (const reason of ['uzunluk', 'sınır', 'STREAM_ERROR_EVENT', 'COMPLETION_FAILED']) await t.test(`kısmi teslim durumu ${reason}`, async (inner) => {
    const exhausted = reason === 'sınır';
    const failed = reason === 'STREAM_ERROR_EVENT' || reason === 'COMPLETION_FAILED';
    stackFor(inner, { composition: false });
    const logs = captureConsole(inner);
    const signal = new AbortController().signal;
    const options = { messages: buildGroundedContext({ userContent: `${QUESTION} ${TASKS.OVERDUE} görevinin önceliğini de açıkla.`, now: NOW }).messages,
      catalog: toolCatalogForModel(), context: createToolTurnContext({ sicil: AYSE, now: NOW }), composeAnswers: false, onText: async () => {} };
    const first = await runGroundedTurn({ signal, remainingMs: () => 0, round: async () => {
      throw new AiError('AI_PROVIDER_RESPONSE_INVALID', { details: { reason: 'EMPTY_COMPLETION' } });
    } }, { ...options, escalation: true });
    assert.equal(first.outcome, 'escalate');
    let rounds = 0;
    const session = { signal, remainingMs: () => 120000, round: async () => {
      rounds += 1;
      if (rounds === 1) return { text: '', finishReason: 'tool_calls', toolCalls: [{ id: 'plan', name: 'rota_plan', arguments: JSON.stringify({ intent: 'rota', language: 'tr',
        request: OVERDUE_LIST, additionalRequests: [{ operation: 'value', reasoning: 'synthesis', metrics: ['task.priority'],
          population: { tool: 'rota_task_detail' }, entities: [{ type: 'task', id: TASKS.OVERDUE }] }] }) }] };
      const part = first.resume.answers[0];
      assert.ok(part, 'önceki bölüm doğrulanıp biriktirildi');
      assert.equal(part.verdict.kind, 'grounded');
      if (failed) throw new AiError(reason === 'STREAM_ERROR_EVENT' ? 'AI_PROVIDER_UNAVAILABLE' : 'AI_PROVIDER_RESPONSE_INVALID', { details: { reason } });
      // Ayrı ayrı doğrulanmış bölümlerin birleşimi son teslim sınırını aşabilir.
      if (exhausted) part.verdict.normalized = 'Görünmemesi gereken bölüm. '.repeat(Math.ceil(ASSISTANT_LIMITS.maxAnswerChars / 25));
      return { text: '{', finishReason: 'length', toolCalls: [] };
    } };
    const delivered = [];
    const result = await runGroundedTurn(session, { ...options, resume: first.resume, onText: async (text) => delivered.push(text) });
    assert.equal(rounds, failed ? 2 : 3);
    assert.equal(result.outcome, 'unavailable');
    assert.deepEqual(delivered, [result.text], 'yalnızca nihai yanıt teslim edilir');
    const trace = turnLines(logs)[0].context;
    assert.equal(trace.resultScopeOmitted, undefined, 'olmayan küme, saklamada atlanan geçerli küme değildir');
    if (exhausted) {
      assert.equal(trace.presentation.reason, 'LENGTH_UNAVAILABLE');
      assert.deepEqual(result.evidence, []);
      assert.deepEqual(result.evidenceRows, []);
      assert.ok(!result.text.includes('Görünmemesi gereken bölüm'));
    } else {
      assert.ok(result.text.includes('Radar test planı'));
      assert.deepEqual(result.evidence.map((row) => row.id), ['R1']);
      assert.ok(result.text.includes('【R1】'));
      assert.deepEqual(JSON.parse(result.evidenceRows[0].evidenceJson).resultScope,
        { type: 'task', taskIds: [TASKS.SERIES, TASKS.OVERDUE, TASKS.PARTIAL_OWN] });
    }
  });
});


test('sunum telemetrisi yalnız teslim edilen kendi yanıtını ve grafiklerini sayar', async (t) => {
  for (const delivery of ['retained', 'revoked', 'unavailable', 'stored-replacement', 'persistence-error', 'delivery-error']) {
    await t.test(`teslim yolu: ${delivery}`, async (inner) => {
      const stack = stackFor(inner);
      const logs = captureConsole(inner);
      stack.provider.enqueue(plan(), composer((view) => ({ blocks: [
        { type: 'details', source: 'D1' }, { type: 'say', items: view.propositions.filter((item) => item.kind !== 'count').slice(0, 3).map((item) => item.id) },
        { type: 'rows', source: 'T1' }, { type: 'chart', source: 'G1', style: 'bar' }
      ] })));
      const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: QUESTION, mode: 'standard' }) });
      inner.after(() => turn.claim.release());
      const failure = Object.assign(new Error('teslim sınırı sınaması'), { code: 'TEST_DELIVERY' });
      if (delivery === 'persistence-error') stack.db.aiConversationHooks = { beforeAppend() { throw failure; } };
      if (delivery === 'stored-replacement') stack.db.aiConversationHooks = { beforeAppend(params) { params.content = 'Kayıtlı doğrulanmış yanıt. 【R1】'; } };
      const delivered = [];
      const pending = generateAssistantAnswer(turn, { onText: async () => {}, onDelivery: async (prepare) => {
        assert.equal(aiTelemetrySnapshot().grounding.presentation.composed, 0, 'teslim beklerken sayılmaz');
        if (delivery === 'delivery-error') throw failure;
        if (delivery === 'revoked') {
          stack.db.projectAccess = [];
          stack.db.taskAssignees = [];
          stack.db.executiveScope = [];
          for (const project of stack.db.projects) project.LeadSicil = LEAD;
        }
        if (delivery === 'unavailable') stack.db.aiToolFailure = { 'task-visibility': Object.assign(new Error('erişilemiyor'), { code: 'DATABASE_UNAVAILABLE' }) };
        const result = await prepare();
        delivered.push(result.answer);
      } });
      if (delivery.endsWith('-error')) {
        await assert.rejects(pending, error => error === failure);
        assert.deepEqual(delivered, []);
      } else {
        const result = await pending;
        assert.deepEqual(delivered.map(answer => answer.content), [result.answer.content]);
        assert.equal(result.finishReason, delivery === 'revoked' ? 'not_found' : delivery === 'unavailable' ? 'unavailable' : 'stop');
        if (delivery === 'retained') {
          assert.ok(result.answer.content.includes('rota-chart'));
          assert.deepEqual(result.answer.evidence.map(row => row.id), ['R1']);
        } else assert.ok(!result.answer.content.includes('rota-chart'), 'girişimdeki grafik teslim edilmez');
      }
      const traces = turnLines(logs);
      assert.equal(traces.length, 1);
      const trace = traces[0].context;
      const counters = aiTelemetrySnapshot().grounding.presentation;
      assert.ok(trace.rounds.some(round => round.purpose === 'compose'), 'düzen girişiminin iş ölçümü korunur');
      assert.equal(counters.composed, delivery === 'retained' ? 1 : 0);
      assert.equal(counters.charts, delivery === 'retained' ? 1 : 0);
      if (delivery === 'retained') assert.equal(trace.presentation.mode, 'composed');
      else {
        assert.equal(trace.presentation, null, 'teslim edilmeyen sunum son izde kalmaz');
        assert.equal(trace.evidence, 0);
      }
      assert.equal(trace.outcome, delivery.endsWith('-error') ? 'error' : delivery === 'revoked' ? 'not_found' : delivery === 'unavailable' ? 'unavailable' : 'grounded');
    });
  }
});

test('109 son: kabul edilen on iki bloklu model düzeni daha kısa doğrulanmış grafik düzenine döner', async (t) => {
  const logs = captureConsole(t);
  const { buildComposition, validateComposition } = await import('../src/domain/ai/groundedComposition.js');
  const { composeGroundedAnswer } = await import('../src/server/ai/assistant/answerComposition.js');
  const { callRotaTools, PROJECTS } = await import('./helpers/aiToolFixtures.mjs');
  const { verifyRequested } = await import('./helpers/requestScenario.mjs');
  const stack = createAiStack(t, { sicil: AYSE, seed: rotaToolSeed() });
  const groupings = ['status', 'priority', 'deadline'];
  const { ledger } = await callRotaTools(stack, AYSE, groupings.map((groupBy) => ['rota_task_analytics', { projectId: PROJECTS.FULL, groupBy }]));
  const parts = groupings.map((groupBy, index) => {
    const fields = ['data.groups.*.label', 'data.groups.*.count'].map((field) => `R${index + 1}:${field}`);
    const verdict = verifyRequested(ledger, fields, { operation: 'list', metrics: ['tasks.total'],
      population: { tool: 'rota_task_analytics', collection: 'groups', groupBy }, entities: [{ type: 'project', id: PROJECTS.FULL }] });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.issues));
    return { index, presentation: verdict.presentation };
  });
  const composition = buildComposition({ parts, visual: true });
  assert.ok(composition?.render.charts.size);
  const { propositions, titles, tables } = composition.render;
  const blocks = [];
  for (let part = 1; part <= 3; part += 1) {
    blocks.push(...[...titles.values()].filter((item) => item.part === part).map((item) => ({ type: 'title', source: item.id })));
    const ids = [...propositions.values()].filter((item) => item.part === part).slice(0, 3).map((item) => item.id);
    assert.ok(ids.length >= 2);
    blocks.push({ type: 'say', items: ids.slice(0, -1) });
    blocks.push(part < 3 ? { type: 'note', items: ids.slice(-1) } : { type: 'say', items: ids.slice(-1) });
    blocks.push(...[...tables.values()].filter((item) => item.part === part).map((item) => ({ type: 'rows', source: item.id })));
  }
  assert.equal(blocks.length, 12, 'üç başlık, dört paragraf, üç tablo ve iki not');
  const checked = validateComposition(composition, { blocks });
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const result = await composeGroundedAnswer({ session: { remainingMs: () => 120000, signal: new AbortController().signal,
    round: async () => ({ text: JSON.stringify({ blocks }), finishReason: 'stop' }) }, composition });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.charts, 1);
  assert.ok(result.blocks <= 12);
  assert.deepEqual(new Set(result.citedIds), new Set(['R1', 'R2', 'R3']));
  assert.equal(result.serverFallback, true, 'model düzeninin bütünü sunucu düzeniyle değiştirildi');
  const { defaultComposition, responseBlock } = await import('../src/domain/ai/groundedComposition.js');
  const modelBlocks = defaultComposition(composition).blocks.map(responseBlock);
  const genuine = await composeGroundedAnswer({ session: { remainingMs: () => 120000,
    round: async () => ({ text: JSON.stringify({ blocks: modelBlocks }), finishReason: 'stop' }) }, composition });
  assert.equal(genuine.ok, true);
  assert.equal(genuine.charts, 1);
  assert.notEqual(genuine.serverFallback, true, 'grafiği seçen geçerli model düzeni geri dönüş değildir');
  const { presentVerdict } = await import('../src/server/ai/assistant/groundedAnswer.js');
  const { recordGroundedTurn } = await import('../src/server/ai/aiTelemetry.js');
  for (const [layout, server] of [[blocks, true], [modelBlocks, false]]) {
    const turn = { partCount: 3, answers: parts.map(part => ({ index: part.index, entries: [], verdict: { kind: 'grounded', presentation: part.presentation } })),
      presentationIntent: { visual: true }, composeAnswers: true, answerDetail: null, locale: 'tr', question: { text: 'Dağılımları grafikle göster.' },
      context: {}, ledger: { revoked: () => false, ids: () => [] }, trace: { rounds: [] }, work: 0, modelRounds: 0, models: [], status() {}, progress() {},
      session: { remainingMs: () => 120000, round: async () => ({ text: JSON.stringify({ blocks: layout }), finishReason: 'stop' }) } };
    const presented = await presentVerdict(turn, { kind: 'grounded', citedIds: ['R1', 'R2', 'R3'] }, true);
    assert.match(presented.normalized, /```rota-chart/);
    assert.equal(turn.trace.presentation.mode, 'composed');
    assert.equal(turn.trace.presentation.server === true, server, 'nihai iz gerçek model düzenini sunucu değişiminden ayırır');
    assert.equal(turn.trace.presentation.reason ?? null, server ? 'MODEL_LAYOUT_REPLACED' : null, 'sunucu değişiminin raporlanabilir bir nedeni vardır');
    recordGroundedTurn({ outcome: 'grounded', presentation: turn.trace.presentation });
    assert.equal(turnLines(logs).at(-1).context.presentation.reason, server ? 'MODEL_LAYOUT_REPLACED' : null, 'güvenli telemetri nedeni korur');
  }
  assert.equal(aiTelemetrySnapshot().grounding.presentation.byReason.MODEL_LAYOUT_REPLACED, 1);
});

test('tablo girişi: tablo paragrafın hemen ardında değilse (arada başka paragraf varsa) giriş cümlesi korunur', async (t) => {
  // Her düzen kendi yığınında (alt sınama) yürür.
  const answerFor = async (blocks) => {
    let content = null;
    await t.test(JSON.stringify(blocks.map((block) => block.items || block.source)), async (inner) => {
      const stack = stackFor(inner);
      const logs = captureConsole(inner);
      stack.provider.enqueue(plan(), composer(() => ({ blocks })));
      content = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage.content;
      // Modelin düzeni kabul edildi (sunucu düzenine düşmedi): sınanan yol modelin blok sırasıdır.
      assert.equal(turnLines(logs)[0].context.presentation.mode, 'composed');
    });
    return { content };
  };
  // Tablo hemen ardında: söyleyen paragraf ayrıca yönlendirme cümlesi kurmaz.
  const adjacent = await answerFor([{ type: 'say', items: ['P1', 'T1'] }, { type: 'rows', source: 'T1', style: 'table' }, { type: 'say', items: ['P2', 'P3'] }]);
  const first = (content) => content.split('\n\n')[0];
  // Arada başka paragraf: ilk paragraf tablosunu kendi girişiyle adlandırır (tablo başka paragrafın ardında girişsiz kalmaz).
  const separated = await answerFor([{ type: 'say', items: ['P1', 'T1'] }, { type: 'say', items: ['P2', 'P3'] }, { type: 'rows', source: 'T1', style: 'table' }]);
  assert.ok(first(separated.content).length > first(adjacent.content).length, `${adjacent.content}\n---\n${separated.content}`);
  assert.ok(first(separated.content).startsWith(first(adjacent.content).replace(/ 【R\d+】$/u, '')), separated.content);
});

test('düzyazı düzeni: yumuşak işlemin bütün öğelerini düşürdüğü paragraf parçası atlanır, yanıtın tamamı reddedilmez', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  // Düzyazı P1'i söyler; ardından gelen kimlik paragrafı yalnızca yinelenen P1'i taşır (yumuşak işlemle düşer, parça boş kalır).
  stack.provider.enqueue(plan(), composer(() => ({ blocks: [{ type: 'say', text: '{P1} {P2} {P3} {T1}' }, { type: 'say', items: ['P1'] }, { type: 'rows', source: 'T1', style: 'table' }] })));
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: QUESTION })).assistantMessage;
  const presentation = turnLines(logs)[0].context.presentation;
  assert.equal(presentation.mode, 'composed', JSON.stringify(presentation));
  assert.equal(answer.content.split('Şu anda **3** gecikmiş göreviniz var').length - 1, 1, 'yinelenen önerme ikinci kez çizilmez');
});

for (const [finishReason, reason] of [['length', 'LENGTH'], ['stop', 'EMPTY']]) {
  test(`yalnız akıl yürütmeyle biten anlatımda doğrulanmış tablo tek denemede teslim edilir (${finishReason})`, async (t) => {
    const stack = stackFor(t);
    const logs = captureConsole(t);
    stack.provider.enqueue(plan(), { type: 'answer', native: true, reasoning: 1, chunks: [], finishReason });
    const response = await sendTurn({ turnId: randomUUID(), message: QUESTION });
    const answer = doneOf(response).assistantMessage;
    assert.equal(answer.finishReason, 'stop');
    assert.doesNotMatch(answer.content, /^#### /m);
    assert.deepEqual(answer.evidence.map((entry) => entry.id), ['R1']);
    assert.match(answer.content, /\*\*3\*\* gecikmiş/);
    assert.match(answer.content, /\|.*Termin.*\|/);
    assert.equal(stack.db.aiMessageEvidence.length, 1);
    assert.equal(stack.provider.calls.length, 2);
    const [{ context }] = turnLines(logs);
    assert.equal(context.escalated, false);
    assert.deepEqual([context.toolCalls, context.repairs, context.presentation.reason], [1, 0, reason]);
    assert.equal(aiTelemetrySnapshot().emptyCompletions, 1);
  });
}

test('anlatım sınırında yetkisi kaldırılan kaydın metni ve kanıtı teslim edilmez', async (t) => {
  const stack = stackFor(t);
  stack.provider.enqueue(plan(), { type: 'script', respond: () => {
    stack.db.projectAccess = [];
    stack.db.taskAssignees = [];
    return { type: 'answer', native: true, reasoning: 1, chunks: [], finishReason: 'length' };
  } });
  const result = await sendTurn({ turnId: randomUUID(), message: QUESTION });
  const answer = doneOf(result).assistantMessage;
  assert.notEqual(answer.finishReason, 'stop');
  assert.deepEqual(answer.evidence, []);
  assert.equal(stack.provider.calls.length, 2);
  assert.equal(stack.db.aiMessageEvidence.length, 0);
});

test('iki proje aynı bölümde tek projeye ait başlık almaz ve anlatım devrinin tanısı korunur', async (t) => {
  const stack = stackFor(t);
  const logs = captureConsole(t);
  const entities = [PROJECTS.FULL, PROJECTS.READ].map(id => ({ type: 'project', id }));
  const request = { operation: 'value', metrics: ['tasks.total'], population: { tool: 'rota_task_search' }, entities,
    bindings: entities.map((_, entity) => ({ metric: 'tasks.total', entity })) };
  stack.provider.enqueue(plan(request), { type: 'answer', native: true, text: 'geçersiz düzen' },
    { type: 'answer', native: true, reasoning: 1, chunks: [], finishReason: 'length' });
  const answer = doneOf(await sendTurn({ turnId: randomUUID(), message: entities.map(item => item.id).join(' ve ') + ' projelerinde kaçar görev var?' })).assistantMessage;
  const [{ context }] = turnLines(logs);
  assert.equal(answer.finishReason, 'stop');
  assert.deepEqual(answer.evidence.map(entry => entry.id), ['R1', 'R2']);
  assert.match(answer.content, /Radar Modernizasyonu.*【R1】/);
  assert.match(answer.content, /Okuma Projesi.*【R2】/);
  assert.doesNotMatch(answer.content, /^#### .*projesi/im);
  assert.equal(context.toolCalls, 2);
  assert.equal(context.modelRounds, 3);
  const { server, reason, rejected, ms } = context.presentation;
  assert.deepEqual([server, reason, rejected], [true, 'LENGTH', 'SHAPE_INVALID']);
  assert.ok(Number.isFinite(ms));
});
