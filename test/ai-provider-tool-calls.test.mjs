/**
 * Yapay zekâ · araç çağrısı (OpenAI uyumlu `tools` / `tool_calls`).
 *
 * Bağdaştırıcı: sunucunun sabit kataloğu ve sağlayıcıdan bağımsız iletiler tel
 * biçimine doğru çevrilir; akışta parçalara bölünmüş çağrılar birleştirilir,
 * yalnızca akış TAMAMLANINCA verilir ve sınırlarla korunur. Ağ geçidi: araçlı
 * tur tek kapasite kirasıyla yürür, döküm doğrulanır, araç yeteneği olmayan
 * profil reddedilir ve açık SQL işlemi içinde model beklenmez.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeAiProvider } from './helpers/fakeAiProvider.mjs';
import { DEFAULT_KEY, PERSONAL_KEY_A, SICIL_A, createAiStack } from './helpers/aiStack.mjs';

const { createOpenAiCompatibleProvider } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
const { readChatCompletionStream } = await import('../src/server/ai/providers/openAiCompatibleStream.js');
const { createAiAdmissionController } = await import('../src/server/ai/admissionController.js');
const { createAiGateway } = await import('../src/server/ai/aiGateway.js');
const { parseAiConfig } = await import('../src/server/ai/aiConfig.js');
const { validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { resetAiTelemetryForTests, aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { resetTelemetryRegistryForTests } = await import('../src/server/observability/telemetryRegistry.js');
const { getAiGateway } = await import('../src/server/ai/aiRuntime.js');
const { withSqlTransaction } = await import('../src/server/db/pool.js');

const encoder = new TextEncoder();
const TOOLS = Object.freeze([{
  name: 'rota_task_search',
  description: 'Yetkili görevleri arar.',
  parameters: { type: 'object', additionalProperties: false, properties: { projectId: { type: 'string' } } }
}]);
const TRANSCRIPT = Object.freeze([
  { role: 'system', content: 'Yönerge' },
  { role: 'user', content: 'Radar görevleri?' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'call_a', name: 'rota_task_search', arguments: '{"projectId":"p1"}' }] },
  { role: 'tool', toolCallId: 'call_a', content: '{"ok":true,"evidenceId":"R1"}' }
]);

function sse(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chunk(delta, extra = {}) {
  return sse({ id: 'c1', object: 'chat.completion.chunk', model: 'arac-modeli', choices: [{ index: 0, delta, ...extra }] });
}

function sseResponse(parts) {
  const body = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    }
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function providerWith(respond) {
  const requests = [];
  const provider = createOpenAiCompatibleProvider({
    fetchImpl: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return respond();
    }
  });
  return { provider, requests };
}

function toolStream(provider, overrides = {}) {
  return provider.streamToolCompletion({
    baseUrl: 'http://ag-gecidi.test/v1',
    apiKey: PERSONAL_KEY_A,
    model: 'arac-modeli',
    messages: TRANSCRIPT,
    tools: TOOLS,
    toolChoice: 'auto',
    maxOutputTokens: 512,
    signal: new AbortController().signal,
    ...overrides
  });
}

async function collect(opened) {
  const events = [];
  for await (const event of opened.events) events.push(event);
  return events;
}

async function rejectsWithReason(pending, reason) {
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, 'AI_PROVIDER_RESPONSE_INVALID');
    assert.equal(error.details?.reason, reason);
    return true;
  });
}

/* ── Bağdaştırıcı ─────────────────────────────────────────── */

test('istek: katalog "function" aracı, seçim kipi ve araçlı döküm OpenAI tel biçimindedir', async () => {
  const { provider, requests } = providerWith(() => sseResponse([chunk({ content: 'Tamam' }), chunk({}, { finish_reason: 'stop' }), 'data: [DONE]\n\n']));
  await collect(await toolStream(provider));
  await collect(await toolStream(provider, { toolChoice: 'none' }));
  await collect(await toolStream(provider, { toolChoice: { name: 'rota_task_search' } }));
  await collect(await toolStream(provider, { toolChoice: { name: 'rota_unknown' } }));
  await collect(await toolStream(provider, { model: 'Qwen3-Next-80B-A3B-Instruct', profile: 'chat.tools', toolChoice: { name: 'rota_task_search' } }));
  const [auto, none, named, unknown, qwenNamed] = requests;
  assert.deepEqual(named.body.tool_choice, { type: 'function', function: { name: 'rota_task_search' } }, 'zorunlu plan aracı adlı işlev seçimidir');
  assert.equal(unknown.body.tool_choice, 'auto', 'sunulmayan araç zorunlu seçilemez');
  assert.equal(qwenNamed.body.tool_choice, 'auto', 'standart araç profili adlı seçim yerine uyumlu auto kullanır');
  assert.equal(auto.url, 'http://ag-gecidi.test/v1/chat/completions');
  assert.equal(auto.body.stream, true);
  assert.equal(auto.body.max_tokens, 512);
  assert.deepEqual(auto.body.tools, [{ type: 'function', function: { name: 'rota_task_search', description: 'Yetkili görevleri arar.', parameters: TOOLS[0].parameters } }]);
  assert.equal(auto.body.tool_choice, 'auto');
  assert.equal(none.body.tool_choice, 'none');
  assert.deepEqual(auto.body.messages, [
    { role: 'system', content: 'Yönerge' },
    { role: 'user', content: 'Radar görevleri?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'rota_task_search', arguments: '{"projectId":"p1"}' } }] },
    { role: 'tool', tool_call_id: 'call_a', content: '{"ok":true,"evidenceId":"R1"}' }
  ]);
  const plain = providerWith(() => sseResponse([chunk({ content: 'x' }, { finish_reason: 'stop' })]));
  await collect(await toolStream(plain.provider, { tools: [] }));
  assert.equal(Object.hasOwn(plain.requests[0].body, 'tools'), false, 'katalog yoksa araç alanı gönderilmez');
  assert.equal(Object.hasOwn(plain.requests[0].body, 'tool_choice'), false);
});

test('istek: geçersiz model araç adı sağlayıcıya yeniden oynatılırken güvenli ada çevrilir', async () => {
  const invalid = providerWith(() => sseResponse([chunk({ content: 'Tamam' }), chunk({}, { finish_reason: 'stop' }), 'data: [DONE]\n\n']));
  await collect(await toolStream(invalid.provider, {
    messages: [
      { role: 'system', content: 'Yönerge' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'bad', name: 'functions.rota_task_search', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'bad', content: '{"ok":false,"error":{"code":"UNKNOWN_TOOL"}}' }
    ]
  }));
  assert.equal(invalid.requests[0].body.messages[1].tool_calls[0].function.name, 'unknown_tool');
});

test('akış: parçalara bölünmüş ad ve bağımsız değişkenler birleştirilir; çağrılar yalnızca sonda ve dizin sırasıyla verilir', async () => {
  const { provider } = providerWith(() => sseResponse([
    chunk({ content: 'Bakıyorum. ' }),
    chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'rota_port', arguments: '' } }] }),
    chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'rota_task_', arguments: '{"proj' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { name: 'search', arguments: 'ectId":"p1"}' } }] }),
    chunk({ tool_calls: [{ index: 1, function: { name: 'folio_summary', arguments: '{}' } }] }),
    chunk({}, { finish_reason: 'tool_calls' }),
    'data: [DONE]\n\n'
  ]));
  const events = await collect(await toolStream(provider));
  // Bağımsız değişken parçaları görünür olay üretmez; yalnızca ilerleme olarak bildirilir.
  assert.deepEqual(events.map((event) => event.type).filter((type) => type !== 'progress'), ['text', 'tool_call_started', 'tool_call_started', 'done']);
  assert.equal(events.filter((event) => event.type === 'progress').length, 3);
  const done = events.at(-1);
  assert.equal(done.finishReason, 'tool_calls');
  assert.deepEqual(done.toolCalls, [
    { id: 'call_a', name: 'rota_task_search', arguments: '{"projectId":"p1"}', oversize: false },
    { id: 'call_b', name: 'rota_portfolio_summary', arguments: '{}', oversize: false }
  ]);
});

test('akış: kimliksiz ya da dizinsiz çağrılara kararlı kimlik verilir; yinelenen kimlik ayrıştırılır', async () => {
  const { provider } = providerWith(() => sseResponse([
    chunk({ tool_calls: [{ function: { name: 'rota_a', arguments: '{}' } }] }),
    chunk({ tool_calls: [{ id: 'x', function: { name: 'rota_b', arguments: '{}' } }] }),
    chunk({ tool_calls: [{ index: 7, id: 'x', function: { name: 'rota_c', arguments: '{}' } }] }),
    chunk({}, { finish_reason: 'tool_calls' })
  ]));
  const done = (await collect(await toolStream(provider))).at(-1);
  assert.deepEqual(done.toolCalls.map((call) => [call.id, call.name]), [['call_1', 'rota_a'], ['x', 'rota_b'], ['x_3', 'rota_c']]);
});

test('akış: sınırı aşan bağımsız değişken saklanmaz, çağrı "aşırı büyük" işaretlenir; fazla çağrı yanıtı geçersiz kılar', async () => {
  const huge = 'x'.repeat(40 * 1024);
  const { provider } = providerWith(() => sseResponse([
    chunk({ tool_calls: [{ index: 0, id: 'call_a', function: { name: 'rota_task_search', arguments: `{"text":"${huge}` } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '"}' } }] }),
    chunk({}, { finish_reason: 'tool_calls' })
  ]));
  const [call] = (await collect(await toolStream(provider))).at(-1).toolCalls;
  assert.equal(call.oversize, true);
  assert.equal(call.arguments, '');

  const many = Array.from({ length: 17 }, (_, index) => chunk({ tool_calls: [{ index, id: `c${index}`, function: { name: 'rota_a', arguments: '{}' } }] }));
  const flood = providerWith(() => sseResponse([...many, chunk({}, { finish_reason: 'tool_calls' })]));
  await rejectsWithReason(collect(await toolStream(flood.provider)), 'STREAM_TOOL_CALLS_TOO_MANY');
});

test('akış: bozuk çağrı parçası, bitişten sonra gelen çağrı ve yarıda kalan akış reddedilir; yarım çağrı dışarı verilmez', async () => {
  const cases = [
    [chunk({ tool_calls: [{ index: 0, type: 'code_interpreter', function: { name: 'rota_a' } }] })],
    [chunk({ tool_calls: [{ index: 0, function: { name: 42 } }] })],
    [chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'rota_a' } }] }), chunk({ tool_calls: [{ index: 0, id: 'b' }] })],
    [chunk({ tool_calls: [{ index: 0, id: 'a b', function: { name: 'rota_a' } }] })],
    [chunk({ tool_calls: [{ index: 0, function: { name: 'r'.repeat(65) } }] })],
    [chunk({ tool_calls: [{ index: -1, function: { name: 'rota_a' } }] })]
  ];
  for (const parts of cases) {
    const { provider } = providerWith(() => sseResponse([...parts, chunk({}, { finish_reason: 'tool_calls' })]));
    await rejectsWithReason(collect(await toolStream(provider)), 'STREAM_TOOL_CALL_MALFORMED');
  }
  const late = providerWith(() => sseResponse([
    chunk({}, { finish_reason: 'stop' }),
    chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'rota_a', arguments: '{}' } }] })
  ]));
  await rejectsWithReason(collect(await toolStream(late.provider)), 'CONTENT_AFTER_FINISH');

  const truncated = providerWith(() => sseResponse([chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'rota_a', arguments: '{"x"' } }] })]));
  const seen = [];
  await assert.rejects(async () => {
    for await (const event of (await toolStream(truncated.provider)).events) seen.push(event);
  }, (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && error.details?.reason === 'STREAM_TRUNCATED');
  assert.equal(seen.some((event) => event.type === 'done'), false, 'kesilen akışın çağrısı yürütülmez');
});

test('akışı yok sayan ağ geçidinin tek JSON yanıtındaki çağrılar aynı biçim ve sınırlardan geçer', async () => {
  const payload = {
    id: 'x',
    model: 'arac-modeli',
    choices: [{
      index: 0,
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_a', type: 'function', function: { name: 'rota_task_search', arguments: '{"projectId":"p1"}' } },
          { type: 'function', function: { name: 'rota_portfolio_summary', arguments: {} } }
        ]
      }
    }]
  };
  const { provider } = providerWith(() => Response.json(payload));
  const events = await collect(await toolStream(provider));
  assert.deepEqual(events.map((event) => event.type), ['tool_call_started', 'tool_call_started', 'done']);
  assert.deepEqual(events.at(-1).toolCalls, [
    { id: 'call_a', name: 'rota_task_search', arguments: '{"projectId":"p1"}', oversize: false },
    { id: 'call_2', name: 'rota_portfolio_summary', arguments: '{}', oversize: false }
  ]);
  const tooMany = providerWith(() => Response.json({ ...payload, choices: [{ ...payload.choices[0], message: { ...payload.choices[0].message, tool_calls: Array.from({ length: 17 }, () => payload.choices[0].message.tool_calls[0]) } }] }));
  await rejectsWithReason(toolStream(tooMany.provider), 'STREAM_TOOL_CALLS_TOO_MANY');
});

test('JSON ve SSE karma yanıtta tamamlanmış çağrıyı korur, uzunluk sınırında kesileni vermez', async () => {
  const call = { index: 0, id: 'a', type: 'function', function: { name: 'rota_task_search', arguments: '{}' } };
  for (const finish_reason of ['tool_calls', 'length', 'max_tokens', ' MAX_OUTPUT_TOKENS ']) {
    const complete = finish_reason === 'tool_calls';
    const message = {
      role: 'assistant',
      content: [{ type: 'reasoning', text: 'gizli' }, { type: 'text', text: 'Yanıt' }],
      tool_calls: [call]
    };
    const json = () => Response.json({ choices: [{ message, finish_reason }] });
    const expected = complete ? 'tool_calls' : 'length';
    const plain = await providerWith(json).provider.chatCompletion({ baseUrl: 'http://local', model: 'm', messages: TRANSCRIPT });
    assert.equal(plain.finishReason, expected);
    for (const response of [json, () => sseResponse([chunk(message), chunk({}, { finish_reason })])]) {
      const events = await collect(await toolStream(providerWith(response).provider));
      assert.doesNotMatch(JSON.stringify(events), /gizli/);
      assert.equal(events.find((event) => event.type === 'text').text, 'Yanıt');
      assert.equal(events.at(-1).finishReason, expected);
      assert.deepEqual(events.at(-1).toolCalls, complete
        ? [{ id: 'a', name: 'rota_task_search', arguments: '{}', oversize: false }] : []);
    }
  }
});

test('araç istenmeyen akışlı sohbet (Aşama 2) çağrı parçalarını yok sayar; done çağrı taşımaz', async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(chunk({ content: 'Merhaba', tool_calls: [{ index: 0, id: 'a', function: { name: 'rota_a', arguments: '{}' } }] })));
      controller.enqueue(encoder.encode(chunk({}, { finish_reason: 'stop' })));
      controller.close();
    }
  });
  const events = [];
  for await (const event of readChatCompletionStream(body)) events.push(event);
  assert.deepEqual(events.map((event) => event.type).filter((type) => type !== 'progress'), ['text', 'done']);
  assert.equal(Object.hasOwn(events.at(-1), 'toolCalls'), false);
});

/* ── Ağ geçidi: araç oturumu ──────────────────────────────── */

function gatewayFor(t, { provider = createFakeAiProvider(), registry = validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY).registry } = {}) {
  resetAiTelemetryForTests();
  resetTelemetryRegistryForTests();
  t.after(() => {
    resetAiTelemetryForTests();
    resetTelemetryRegistryForTests();
  });
  const config = parseAiConfig({
    MERGEN_ROTA_AI_ENABLED: 'true',
    MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
    MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY
  });
  const admission = createAiAdmissionController({ limits: config.limits });
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    loadRegistry: async () => registry,
    resolveCredential: async () => ({ source: 'personal', apiKey: PERSONAL_KEY_A }),
    currentSicil: async () => SICIL_A,
    verifySicil: async () => {},
    random: () => 0
  });
  return { gateway, admission, provider };
}

test('araç seçimi etkin özel kayıt profilini izler; aynı modelin Derin profili adlı seçimi korur', async (t) => {
  const document = structuredClone(DEFAULT_AI_MODEL_REGISTRY);
  const model = 'custom-tool-model';
  document.models.push({ ...document.models.find(entry => entry.id === document.profiles['chat.tools'].model), id: model, capabilities: ['chat', 'tools', 'reasoning'] });
  document.profiles['chat.tools'].model = model;
  document.profiles['chat.tools.reasoning'].model = model;
  const validated = validateModelRegistry(document);
  assert.equal(validated.ok, true);
  const requests = [];
  const provider = createOpenAiCompatibleProvider({ fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return sseResponse([sse({ model, choices: [{ index: 0, delta: { content: 'Tamam' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']);
  } });
  const { gateway } = gatewayFor(t, { provider, registry: validated.registry });
  for (const [profile, toolChoice] of [['chat.tools', { name: TOOLS[0].name }], ['chat.tools.reasoning', { name: TOOLS[0].name }], ['chat.tools', 'none']]) {
    await gateway.runToolSession({ profile, run: session => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS, toolChoice }) });
  }
  assert.deepEqual(requests.map(body => body.model), [model, model, model]);
  assert.equal(requests[0].tool_choice, 'auto');
  assert.deepEqual(requests[1].tool_choice, { type: 'function', function: { name: TOOLS[0].name } });
  assert.equal(requests[2].tool_choice, 'none');
});

test("ara bellekteki protokol metni sağlayıcı hatasını kısmi teslim saydırmaz", async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'interrupt', text: '{"kind":"rota"}' });
  const { gateway } = gatewayFor(t, { provider });
  await assert.rejects(gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({
    messages: TRANSCRIPT.slice(0, 2), tools: TOOLS, onEvent: async () => undefined
  }) }), (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && !error.details?.partial);
  assert.equal(aiTelemetrySnapshot().streams.interrupted, 0);
  assert.equal(aiTelemetrySnapshot().streams.failed, 1);
});

test("açık teslim edilmiş araç metni kesilmiş yanıtı kısmi işaretler", async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'interrupt', text: 'Delivered text' });
  const { gateway } = gatewayFor(t, { provider });
  await assert.rejects(gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({
    messages: TRANSCRIPT.slice(0, 2), tools: TOOLS, onEvent: async () => true
  }) }), (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && error.details?.partial === true);
  assert.equal(aiTelemetrySnapshot().streams.interrupted, 1);
});

test('araç oturumu tüm model turları boyunca TEK kapasite kirası tutar; iş bitince ya da hata verince kira bırakılır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue(
    { type: 'tool-calls', calls: [{ name: 'rota_task_search', arguments: {} }] },
    { type: 'answer', text: 'Yanıt 【R1】' }
  );
  const { gateway, admission } = gatewayFor(t, { provider });
  const peaks = [];
  const result = await gateway.runToolSession({
    profile: 'chat.tools',
    run: async (session) => {
      assert.equal(session.sicil, SICIL_A);
      const first = await session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS });
      peaks.push(admission.status().active);
      assert.deepEqual(first.toolCalls.map((call) => call.name), ['rota_task_search']);
      const second = await session.round({
        messages: [...TRANSCRIPT.slice(0, 2), { role: 'assistant', content: '', toolCalls: first.toolCalls }, { role: 'tool', toolCallId: first.toolCalls[0].id, content: '{}' }],
        tools: TOOLS,
        toolChoice: 'none'
      });
      peaks.push(admission.status().active);
      return second.text;
    }
  });
  assert.equal(result, 'Yanıt 【R1】');
  assert.deepEqual(peaks, [1, 1]);
  assert.equal(admission.status().active, 0);
  assert.deepEqual(provider.calls.map((call) => [call.kind, call.toolChoice]), [['tools', 'auto'], ['tools', 'none']]);

  await assert.rejects(gateway.runToolSession({ profile: 'chat.tools', run: async () => { throw new Error('tur hatası'); } }));
  assert.equal(admission.status().active, 0, 'hata yolunda da kira bırakılır');
});

test('araç yeteneği olmayan profil ve geçersiz döküm sağlayıcıya gitmeden reddedilir', async (t) => {
  const { gateway, provider, admission } = gatewayFor(t);
  await assert.rejects(
    gateway.runToolSession({ profile: 'vision', run: async () => 'x' }),
    (error) => error.code === 'AI_CONFIGURATION_ERROR' && error.details.reason === 'CAPABILITY_MISMATCH'
  );
  const invalidTranscripts = [
    [{ role: 'user', content: 'x' }, { role: 'tool', toolCallId: 'boşluklu kimlik', content: '{}' }],
    [{ role: 'user', content: 'x' }, { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'rota_a', arguments: {} }] }],
    [{ role: 'developer', content: 'x' }],
    Array.from({ length: 97 }, () => ({ role: 'user', content: 'x' })),
    []
  ];
  for (const messages of invalidTranscripts) {
    await assert.rejects(
      gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({ messages, tools: TOOLS }) }),
      (error) => error.code === 'AI_REQUEST_INVALID' && error.details.reason === 'MESSAGES_INVALID'
    );
  }
  assert.equal(provider.calls.length, 0);
  assert.equal(admission.status().active, 0);
});

test('metin de çağrı da taşımayan model turu geçersiz yanıttır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'answer', text: '', chunks: [] });
  const { gateway } = gatewayFor(t, { provider });
  await assert.rejects(
    gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) }),
    (error) => error.code === 'AI_PROVIDER_RESPONSE_INVALID' && error.details.reason === 'EMPTY_COMPLETION'
  );
});

test("belirteç sınırında boş duran tur uzunluk onarımı için çağırana döner", async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'answer', text: '', chunks: [], finishReason: 'length' });
  const { gateway } = gatewayFor(t, { provider });
  const result = await gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) });
  assert.equal(result.finishReason, 'length');
  assert.equal(result.text, '');
  assert.deepEqual(result.toolCalls, []);
});

test("asenkron olay gözlemcisi reddi yakalanır ve işlenmemiş redde dönüşmez", async (t) => {
  const unhandled = [];
  const listener = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', listener);
  t.after(() => process.off('unhandledRejection', listener));
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'answer', text: 'Yanıt' });
  const { gateway } = gatewayFor(t, { provider });
  const result = await gateway.runToolSession({ profile: 'chat.tools', run: (session) => session.round({
    messages: TRANSCRIPT.slice(0, 2), tools: TOOLS,
    onEvent: async (event) => { if (event.type === 'generating') throw new Error('stream closed'); return true; }
  }) });
  assert.equal(result.text, 'Yanıt');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test('araç oturumu açık bir SQL işlemi içinde başlatılamaz', async (t) => {
  const { provider } = createAiStack(t);
  await assert.rejects(
    withSqlTransaction(() => getAiGateway().runToolSession({ profile: 'chat.tools', run: async () => 'x' })),
    (error) => error.code === 'AI_INTERNAL_ERROR' && error.details.reason === 'SQL_TRANSACTION_ACTIVE'
  );
  assert.equal(provider.calls.length, 0);
});

test("desteklenen şablonlar sonraki sistem notlarını ve sabit öneki korur", async () => {
  const system = { role: 'system', content: 'STATIC_PREFIX' };
  const note = { role: 'system', content: 'SERVER_VALIDATION_NOTE' };
  const messages = [system, { role: 'user', content: 'question' }, note];
  const supported = providerWith(() => sseResponse([chunk({ content: 'ok' }), chunk({}, { finish_reason: 'stop' }), 'data: [DONE]\n\n']));
  await collect(await toolStream(supported.provider, { messages }));
  assert.deepEqual(supported.requests[0].body.messages, messages);
  assert.equal(supported.requests[0].body.messages[0].content, 'STATIC_PREFIX');
  const unsupported = providerWith(() => new Response('system must be first', { status: 400 }));
  await assert.rejects(toolStream(unsupported.provider, { messages }), error => error.status === 400);
  assert.deepEqual(unsupported.requests[0].body.messages, messages);
  assert.equal(unsupported.requests.length, 1, 'unsupported templates do not trigger an alternate request');
});

for (const format of ['JSON', 'SSE']) {
  const wire = (calls, finish_reason = 'length') => {
    const message = { role: 'assistant', content: null, reasoning_content: 'gizli düşünce', tool_calls: calls };
    return providerWith(() => format === 'JSON' ? Response.json({ choices: [{ message, finish_reason }] })
      : sseResponse([chunk(message), chunk({}, { finish_reason })])).provider;
  };
  test(`${format} kesik çağrının başlangıcını salt akıl yürütmeden ayırır`, async (t) => {
    for (const fn of [null, { arguments: '{"x":' }, { name: 'rota_', arguments: '{' }]) {
      const provider = wire(fn ? [{ type: 'function', function: fn }] : [], 'max_tokens');
      const { gateway } = gatewayFor(t, { provider });
      const result = await gateway.runToolSession({ profile: 'chat.tools', run: session => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) });
      assert.equal(Boolean(result.reasoningOnly), !fn);
      assert.equal(result.finishReason, 'length');
      assert.deepEqual(result.toolCalls, []);
      assert.doesNotMatch(JSON.stringify(result), /gizli düşünce/);
    }
  });

  test(`${format} işlevden önce kesilen çağrı ve filtrelenen plan yürütülmez`, async () => {
    const call = { id: 'call_a', type: 'function' };
    for (const provider of [wire([call]), wire([{ type: 'function', function: null }]), wire([{ id: call.id }]), wire([{ ...call, function: null }]),
      wire([{ ...call, function: { name: 'rota_plan', arguments: '{}' } }], 'content_filter')]) {
      const events = await collect(await toolStream(provider));
      assert.equal(events.some(event => event.type === 'tool_call_started'), true);
      assert.deepEqual(events.at(-1).toolCalls, []);
    }
  });

  test(`${format} uzunluk bildirimi bozuk çağrı yapısını geçerli kılmaz`, async () => {
    for (const call of [{ type: 'custom', function: { name: 'rota_a' } }, { function: [] }, { function: { name: 1 } },
      { function: { name: 'x'.repeat(65) } }, { function: { arguments: 42 } }]) {
      for (const finish of ['length', 'tool_calls']) {
        await assert.rejects(async () => collect(await toolStream(wire([call], finish))),
          error => error.code === 'AI_PROVIDER_RESPONSE_INVALID' && error.details.reason === 'STREAM_TOOL_CALL_MALFORMED');
      }
    }
  });
}

test('tek JSON opak kimliği yeniler, akışta biçim denetimi sürer', async () => {
  const call = { id: 'gateway/42', type: 'function', function: { name: 'rota_plan', arguments: '{}' } };
  for (const finish_reason of ['tool_calls', 'length']) {
    const message = { role: 'assistant', tool_calls: [call] };
    const { provider } = providerWith(() => Response.json({ choices: [{ message, finish_reason }] }));
    const events = await collect(await toolStream(provider));
    assert.deepEqual(events.at(-1).toolCalls.map(item => item.id), finish_reason === 'length' ? [] : ['call_1']);
    assert.doesNotMatch(JSON.stringify(events), /gateway/);
  }
  const { provider } = providerWith(() => sseResponse([chunk({ tool_calls: [call] }, { finish_reason: 'tool_calls' })]));
  await rejectsWithReason(collect(await toolStream(provider)), 'STREAM_TOOL_CALL_MALFORMED');
});

test('boşluklar düşünme sayılmaz, son geçerli birikimli sayaç tek başına yeterlidir', async (t) => {
  const blank = { reasoning_content: ' \n ', reasoning: ' ', content: [{ type: 'thinking', text: '\t' }] };
  for (const count of [0, 42]) {
    const usage = { reasoning_tokens: count };
    const json = { choices: [{ message: { role: 'assistant', ...blank }, finish_reason: 'length' }], usage };
    const events = [chunk(blank, { finish_reason: 'length' }), sse({ usage: { reasoning_tokens: 0 } }),
      sse({ usage }), sse({ usage }), sse({ choices: [], usage: { total_tokens: 64 } })];
    for (const respond of [() => Response.json(json), () => sseResponse(events)]) {
      const { provider } = providerWith(respond);
      const { gateway } = gatewayFor(t, { provider });
      const result = await gateway.runToolSession({ profile: 'chat.tools', run: session => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) });
      assert.equal(Boolean(result.reasoningOnly), count > 0);
      assert.equal(result.usage.reasoningTokens, count);
    }
  }
});

test('ardışık bölünmüş düşünme blokları gizlenir, yanıt içindeki etiket korunur', async () => {
  const texts = [...'<think>bir<think>iç</think>gizli son</think> \n <think>iki</think> Yanıt <think>örnek</think>'];
  const message = { role: 'assistant', content: texts.map(text => ({ type: 'output_text', text })) };
  const { provider } = providerWith(() => Response.json({ choices: [{ message }] }));
  const options = { messages: TRANSCRIPT };
  const wanted = 'Yanıt <think>örnek</think>';
  assert.equal((await provider.chatCompletion(options)).text, wanted);
  const stream = providerWith(() => sseResponse([...texts.map(content => chunk({ content })), chunk({}, { finish_reason: 'stop' })]));
  for (const adapter of [provider, stream.provider]) {
    const events = await collect(await adapter.streamChatCompletion(options));
    assert.equal(events.filter(event => event.type === 'text').map(event => event.text).join(''), wanted);
  }
});

test('hata gövdesi kısmi seçenekle birlikte gelse de hiçbir JSON yolunda teslim edilmez', async () => {
  const message = { role: 'assistant', content: [{ type: 'text', text: 'kısmi' }], tool_calls: [{ function: { name: 'rota_plan' } }] };
  const { provider } = providerWith(() => Response.json({ error: { message: 'özel' }, choices: [{ message, finish_reason: 'tool_calls' }] }));
  const received = [];
  for (const method of ['chatCompletion', 'streamChatCompletion', 'streamToolCompletion']) {
    await assert.rejects(async () => {
      const result = await provider[method]({ messages: TRANSCRIPT, tools: TOOLS });
      if (result.events) for await (const event of result.events) received.push(event);
    }, error => error.details?.reason === 'STREAM_ERROR_EVENT' && !/özel|kısmi/.test(JSON.stringify(error)));
  }
  assert.deepEqual(received, []);
});

test('çelişen araç bitişleri iki sırada da reddedilir, aynı neden yinelenebilir', async () => {
  const delta = { tool_calls: [{ function: { name: 'rota_plan', arguments: '{}' } }] };
  for (const reasons of [['tool_calls', 'max_tokens'], ['length', 'tool_calls'], ['tool_calls', 'content_filter'], ['tool_calls', 'tool_calls']]) {
    const { provider } = providerWith(() => sseResponse([chunk(delta), ...reasons.map(finish_reason => chunk({}, { finish_reason }))]));
    const events = collect(await toolStream(provider));
    if (reasons[0] !== reasons[1]) await rejectsWithReason(events, 'CONFLICTING_FINISH_REASON');
    else assert.equal((await events).at(-1).toolCalls.length, 1);
  }
});

test('boş ve iç içe düşünme etiketleri tek başına akıl yürütme değildir', async (t) => {
  const content = '<think>\n<think> </think>\t</think><think></think>';
  for (const respond of [
    () => Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'max_tokens' }] }),
    () => sseResponse([...content].map(text => chunk({ content: text })).concat(chunk({}, { finish_reason: 'max_tokens' })))
  ]) {
    const { gateway } = gatewayFor(t, { provider: providerWith(respond).provider });
    const result = await gateway.runToolSession({ profile: 'chat.tools', run: session => session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) });
    assert.equal(Boolean(result.reasoningOnly), false);
    assert.equal(result.finishReason, 'length');
  }
});

test('bilinen gizli parçanın bozuk alanı araç teslimini bitişten sonra da engeller', async () => {
  const calls = { tool_calls: [{ function: { name: 'rota_plan', arguments: '{}' } }] };
  const finish_reason = 'tool_calls';
  for (const part of [{ type: 'reasoning', text: 42 }, { type: 'thinking', text: 'gizli', thinking: [] }]) {
    const content = [part];
    for (const respond of [
      () => Response.json({ choices: [{ message: { role: 'assistant', ...calls, content }, finish_reason }] }),
      () => sseResponse([chunk({ ...calls, content }, { finish_reason })]),
      () => sseResponse([chunk(calls, { finish_reason }), chunk({ content })])
    ]) {
      await assert.rejects(async () => collect(await toolStream(providerWith(respond).provider)), { code: 'AI_PROVIDER_RESPONSE_INVALID' });
    }
  }
});

for (const finish_reason of ['content_filter', 'error']) {
  test(`JSON ve SSE için ${finish_reason} planı ve dolu seçimi tekrarsız sonlandırır`, async t => {
    for (const delta of [
      { tool_calls: [{ function: { name: 'rota_plan', arguments: '{}' } }] },
      { content: [{ type: 'text', text: '{"kind":' }, { type: 'output_text', text: '"rota"}' }] }
    ]) {
      for (const respond of [
        () => Response.json({ choices: [{ message: { role: 'assistant', ...delta }, finish_reason }] }),
        () => sseResponse([chunk(delta), chunk({}, { finish_reason })])
      ]) {
        const { provider, requests } = providerWith(respond);
        const { gateway } = gatewayFor(t, { provider });
        await assert.rejects(gateway.runToolSession({ profile: 'chat.tools', run: session =>
          session.round({ messages: TRANSCRIPT.slice(0, 2), tools: TOOLS }) }),
        error => error.details?.reason === 'COMPLETION_FAILED');
        assert.equal(requests.length, 1);
        assert.equal(aiTelemetrySnapshot().emptyCompletions, 0);
      }
    }
  });
}

test('tek JSON dizi biçimindeki planı doğrulayıcıya metin olarak verir', async () => {
  const message = { role: 'assistant', tool_calls: [{ function: { name: 'rota_plan', arguments: [] } }] };
  const { provider } = providerWith(() => Response.json({ choices: [{ message, finish_reason: 'tool_calls' }] }));
  assert.equal((await collect(await toolStream(provider))).at(-1).toolCalls[0].arguments, '[]');
});

test('araçsız akış çelişen bitişi reddeder', async () => {
  const { provider } = providerWith(() => sseResponse([chunk({ content: 'metin' }, { finish_reason: 'stop' }), chunk({}, { finish_reason: 'length' })]));
  await rejectsWithReason(collect(await provider.streamChatCompletion({ messages: TRANSCRIPT })), 'CONFLICTING_FINISH_REASON');
});

test('rapor yazarı belge dizesini değişmeden alır; baştaki akıl yürütme bloğu belgeye girmez, dizi biçimli içerik reddedilir', async t => {
  const doc = '  {"blocks":[]}';
  for (const content of [doc, '<think>özel</think>' + doc, '<think></think>' + doc,
    [{ type: 'text', text: '  {"blocks":' }, { type: 'output_text', text: '[]}' }]]) {
    const message = { role: 'assistant', content, reasoning_content: 'özel' };
    const { provider } = providerWith(() => Response.json({ choices: [{ message, finish_reason: 'stop' }] }));
    const { gateway } = gatewayFor(t, { provider });
    const report = gateway.completeChat({ profile: 'report.writer', messages: TRANSCRIPT.slice(0, 2), requireText: true });
    if (typeof content === 'string') assert.equal((await report).text, content === doc ? doc : doc.trim());
    else await assert.rejects(report, error => error.details?.reason === 'INVALID_CONTENT' && !JSON.stringify(error).includes('özel'));
    assert.equal((await provider.chatCompletion({ messages: TRANSCRIPT })).text, doc.trim());
  }
});
