/**
 * Yapay zekâ · sağlayıcı akışı (OpenAI uyumlu Server-Sent Events).
 *
 * Çözücü yapay gövdelerle bayt düzeyinde sınanır (parça sınırları, UTF-8
 * bölünmesi, `[DONE]`, bozuk olay, erken bitiş, sınırlar); bağdaştırıcı ise
 * gerçek soketler üzerinden yerel ağ geçidi ikizine karşı sınanır (akış
 * isteği, hata durumları, yarıda kopan bağlantı, iptalin sağlayıcıya ulaşması).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { sseChunksFor, startFakeOpenAiCompatibleServer } from './helpers/fakeOpenAiCompatibleServer.mjs';
import { PERSONAL_KEY_A, captureConsole } from './helpers/aiStack.mjs';

const { createOpenAiCompatibleProvider } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
const {
  AI_STREAM_LIMITS,
  createLeadingThinkFilter,
  readChatCompletionStream
} = await import('../src/server/ai/providers/openAiCompatibleStream.js');
const { createEventStreamParser } = await import('../src/domain/ai/eventStreamParser.js');

const MESSAGES = [{ role: 'system', content: 'Kısa yanıt ver.' }, { role: 'user', content: 'Merhaba' }];
const encoder = new TextEncoder();

function sse(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function delta(content, extra = {}) {
  return sse({ id: 'c1', object: 'chat.completion.chunk', model: 'akis-modeli', choices: [{ index: 0, delta: { content }, ...extra }] });
}

function finish(reason = 'stop') {
  return sse({ id: 'c1', model: 'akis-modeli', choices: [{ index: 0, delta: {}, finish_reason: reason }] });
}

/** Parçaları sırayla veren yapay yanıt gövdesi; iptal edilip edilmediği izlenir. */
function bodyFrom(chunks) {
  const queue = chunks.map((chunk) => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk));
  const state = { cancelled: false, reads: 0 };
  state.stream = new ReadableStream({
    pull(controller) {
      state.reads += 1;
      if (queue.length) controller.enqueue(queue.shift());
      else controller.close();
    },
    cancel() {
      state.cancelled = true;
    }
  });
  return state;
}

/** Metni verilen bayt boyutunda parçalara böler (çok baytlı karakterler de bölünür). */
function byteChunks(text, size) {
  const bytes = encoder.encode(text);
  const chunks = [];
  for (let index = 0; index < bytes.length; index += size) chunks.push(bytes.slice(index, index + size));
  return chunks;
}

async function collect(iterable) {
  const events = [];
  for await (const event of iterable) events.push(event);
  return events;
}

function textOf(events) {
  return events.filter((event) => event.type === 'text').map((event) => event.text).join('');
}

async function rejectsWithReason(pending, code, reason) {
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.details?.reason, reason);
    return true;
  });
}

async function fakeServer(t, options = {}) {
  const server = await startFakeOpenAiCompatibleServer(options);
  t.after(() => server.close());
  return server;
}

function stream(provider, server, overrides = {}) {
  return provider.streamChatCompletion({
    baseUrl: server.baseUrl,
    apiKey: PERSONAL_KEY_A,
    model: 'akis-modeli',
    messages: MESSAGES,
    maxOutputTokens: 256,
    signal: new AbortController().signal,
    ...overrides
  });
}

/* ── Olay akışı çözücüsü (sunucu ve tarayıcının ortak saf modülü) ── */

test('olay çözücü CRLF, CR ve LF satır sonlarını parçalar arasında da tek satır sonu sayar', () => {
  const parser = createEventStreamParser({ maxEventChars: 1024, tooLarge: () => new Error('büyük') });
  const events = [
    ...parser.push('data: bir\r'),
    ...parser.push('\n\r\ndata: iki\r\r'),
    ...parser.push('event: özel\ndata: üç\ndata: dört\n\n')
  ];
  assert.deepEqual(events, [
    { event: 'message', data: 'bir' },
    { event: 'message', data: 'iki' },
    { event: 'özel', data: 'üç\ndört' }
  ]);
});

test('olay çözücü yorumları veri saymaz; boş veri olayı yayımlanmaz; yarım olay yalnız sonda döner', () => {
  const comments = [];
  const parser = createEventStreamParser({ maxEventChars: 1024, tooLarge: () => new Error('büyük'), onComment: (text) => comments.push(text) });
  assert.deepEqual(parser.push(': keepalive\n\n:\n\ndata:\n\ndata: \n\n'), []);
  assert.deepEqual(comments, ['keepalive', '']);
  assert.deepEqual(parser.push('data:\ndata:\n\n'), [{ event: 'message', data: '\n' }]);
  assert.deepEqual(parser.push('data: yarım'), []);
  assert.equal(parser.end(), 'yarım');
  const emptyTail = createEventStreamParser({ maxEventChars: 1024, tooLarge: () => new Error('büyük') });
  emptyTail.push('data:');
  assert.equal(emptyTail.end(), null);
});

test('olay çözücü tamamlanmamış satırı ve tek olayı sınırlar; sınır aşılınca üretilen hata fırlar', () => {
  const tooLarge = () => new Error('OLAY_ÇOK_BÜYÜK');
  const pending = createEventStreamParser({ maxEventChars: 16, tooLarge });
  assert.throws(() => pending.push(`data: ${'x'.repeat(20)}`), /OLAY_ÇOK_BÜYÜK/);
  const joined = createEventStreamParser({ maxEventChars: 16, tooLarge });
  assert.throws(() => joined.push('data: 12345678\ndata: 12345678\n'), /OLAY_ÇOK_BÜYÜK/);
});

/* ── Sağlayıcı akışının çözümü ─────────────────────────────── */

test('geçerli akış: metin parçaları, bitiş nedeni, model ve kullanım; [DONE] sonrası okunmaz', async () => {
  const body = bodyFrom([...sseChunksFor('akis-modeli', 'Merhaba dünya, akış çalışıyor.'), delta('DONE sonrası görünmemeli')]);
  const events = await collect(readChatCompletionStream(body.stream));
  assert.equal(textOf(events), 'Merhaba dünya, akış çalışıyor.');
  const done = events.at(-1);
  assert.deepEqual(done, {
    type: 'done',
    finishReason: 'stop',
    model: 'akis-modeli',
    usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 }
  });
  assert.equal(events.filter((event) => event.type === 'done').length, 1);
  assert.equal(body.cancelled, true, '[DONE] gelince sağlayıcı bağlantısı bırakılır');
});

test('parça sınırları: her bayt ayrı gelse de, bütün olaylar tek parçada gelse de sonuç aynıdır', async () => {
  const text = 'Çok baytlı karakterler: ğüşiöç İĞÜŞ — ve bir emoji 🚀 ile Türkçe metin.';
  const raw = sseChunksFor('akis-modeli', text).join('');
  for (const chunks of [byteChunks(raw, 1), byteChunks(raw, 3), byteChunks(raw, 7), [raw]]) {
    const events = await collect(readChatCompletionStream(bodyFrom(chunks).stream));
    assert.equal(textOf(events), text);
    assert.equal(events.at(-1).finishReason, 'stop');
  }
});

test('UTF-8 karakteri iki ağ parçasına bölünse de bozulmaz', async () => {
  const raw = delta('ş🙂ğ') + finish() + 'data: [DONE]\n\n';
  const bytes = encoder.encode(raw);
  const split = raw.indexOf('ş');
  const cut = encoder.encode(raw.slice(0, split)).length + 1;
  const events = await collect(readChatCompletionStream(bodyFrom([bytes.slice(0, cut), bytes.slice(cut, cut + 2), bytes.slice(cut + 2)]).stream));
  assert.equal(textOf(events), 'ş🙂ğ');
});

test('boş parçalar, bilinmeyen alanlar, yorumlar ve rol olayı metin üretmez', async () => {
  const events = await collect(readChatCompletionStream(bodyFrom([
    ': keepalive\n\n',
    sse({ choices: [{ index: 0, delta: { role: 'assistant' } }], system_fingerprint: 'x', yeniAlan: { a: 1 } }),
    delta(''),
    sse({ choices: [] }),
    delta('Yanıt'),
    sse({ choices: [{ index: 0, delta: { content: null, tool_calls: null } }] }),
    finish('length'),
    'data: [DONE]\n\n'
  ]).stream));
  assert.equal(textOf(events), 'Yanıt');
  assert.equal(events.filter((event) => event.type === 'text').length, 1);
  assert.equal(events.at(-1).finishReason, 'length');
});

test('akıl yürütme alanları ve baştaki <think> bloğu görünür metne girmez; yalnızca evre bildirilir', async () => {
  const events = await collect(readChatCompletionStream(bodyFrom([
    sse({ choices: [{ index: 0, delta: { reasoning_content: 'gizli düşünce 1' } }] }),
    sse({ choices: [{ index: 0, delta: { reasoning: 'gizli düşünce 2' } }] }),
    delta('<thi'),
    delta('nk>iç ses </th'),
    delta('ink>\n\nGörünür yanıt.'),
    finish(),
    'data: [DONE]\n\n'
  ]).stream));
  assert.equal(textOf(events), 'Görünür yanıt.');
  assert.ok(events.some((event) => event.type === 'reasoning'));
  assert.doesNotMatch(JSON.stringify(events), /gizli düşünce|iç ses/);
});

test('tek JSON, JSON akış yedeği ve SSE yalnızca açık metin parçalarını aynı sırayla gösterir', async () => {
  const request = { baseUrl: 'http://local', model: 'm', messages: MESSAGES };
  const mixed = [
    { type: 'reasoning', text: 'gizli hesap' },
    { type: 'text', text: '<thi' },
    { type: 'output_text', text: 'nk>gizli not</think> Görünür ' },
    { type: 'bilinmeyen', text: 'gizli ek' },
    { type: 'text', text: 'yanıt.' }
  ];
  for (const [fields, expected] of [
    [{ content: mixed }, 'Görünür yanıt.'],
    [{ content: '<think>gizli not</think> Yanıt', reasoning: 'gizli hesap' }, 'Yanıt'],
    [{ content: null, reasoning_content: 'gizli not' }, ''],
    [{ content: '<think>gizli not' }, ''],
    [{ content: [{ type: 'thinking', text: 'gizli not' }] }, '']
  ]) {
    const message = { role: 'assistant', ...fields };
    const json = { choices: [{ message, finish_reason: 'stop' }] };
    const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => Response.json(json) });
    const completion = await provider.chatCompletion(request);
    assert.equal(completion.text, expected);
    assert.equal(completion.reasoningReceived, true);
    assert.doesNotMatch(JSON.stringify(completion), /gizli/);
    const raw = sse({ choices: [{ delta: message }] }) + finish();
    for (const events of [
      await collect((await provider.streamChatCompletion(request)).events),
      await collect(readChatCompletionStream(bodyFrom(byteChunks(raw, 3)).stream))
    ]) {
      assert.equal(textOf(events), expected);
      assert.equal(events.filter((event) => event.type === 'reasoning').length, 1);
      assert.equal(events.at(-1).finishReason, 'stop');
      assert.doesNotMatch(JSON.stringify(events), /gizli/);
    }
  }
});

test('bozuk metin parçası reddedilir ve bitişten sonra parça dizisiyle metin eklenemez', async () => {
  const content = [{ type: 'text', text: 42 }];
  const payload = { choices: [{ message: { role: 'assistant', content } }] };
  const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => Response.json(payload) });
  await rejectsWithReason(provider.chatCompletion({ baseUrl: 'http://local', model: 'm', messages: MESSAGES }),
    'AI_PROVIDER_RESPONSE_INVALID', 'INVALID_CONTENT');
  await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([delta(content), finish()]).stream)),
    'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_EVENT_MALFORMED');
  await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([finish(), delta([{ type: 'text', text: 'geç' }])]).stream)),
    'AI_PROVIDER_RESPONSE_INVALID', 'CONTENT_AFTER_FINISH');
});

test('<think> süzgeci: yanıtın ORTASINDAKİ etiket metindir; kapanmayan blok görünür metin üretmez', () => {
  const middle = createLeadingThinkFilter();
  assert.equal(middle.push('Önce yanıt ') + middle.push('<think>bu görünür</think>'), 'Önce yanıt <think>bu görünür</think>');
  const open = createLeadingThinkFilter();
  assert.equal(open.push('<think>sonsuz düşünce'), '');
  assert.equal(open.thinking, true);
  assert.equal(open.end(), '');
  const prefix = createLeadingThinkFilter();
  assert.equal(prefix.push('<th'), '');
  assert.equal(prefix.end(), '<th', 'etikete benzeyen ama tamamlanmayan baş metin kaybolmaz');
});

test('<think> süzgeci: baştaki boşluk artımlı atılır; tutulan önek sınırlı ve tarama işi doğrusal kalır', () => {
  // İş belirlenimci sayılır: süzgecin taradığı karakterler toplanır, süre ölçülmez.
  const fragments = 20000;
  const fragment = ' \n\t';
  let scanned = 0;
  const replace = String.prototype.replace;
  String.prototype.replace = function countingReplace(...args) {
    scanned += this.length;
    return replace.apply(this, args);
  };
  let filter;
  try {
    filter = createLeadingThinkFilter();
    for (let index = 0; index < fragments; index += 1) assert.equal(filter.push(fragment), '');
  } finally {
    String.prototype.replace = replace;
  }
  assert.ok(scanned <= 2 * fragments * fragment.length, `tarama doğrusal kalmalıdır (${scanned})`);
  assert.equal(filter.retainedLength, 0, 'görünmeyen boşluk tutulmaz');

  assert.equal(filter.push('  <thi'), '');
  assert.ok(filter.retainedLength <= '<think>'.length, 'yalnızca etiketin çözülmemiş öneki tutulur');
  assert.equal(filter.push('nk>gizli düşünce</th') + filter.push('ink>\n\n  Görünür yanıt'), 'Görünür yanıt');
  assert.equal(filter.sawThinking, true);

  const plain = createLeadingThinkFilter();
  for (let index = 0; index < 1000; index += 1) plain.push('\n');
  assert.equal(plain.push('  Merhaba '), 'Merhaba ', 'boşluktan sonraki ilk görünür metin aynen korunur');
  assert.equal(plain.push(' dünya'), ' dünya');
});

test('bozuk olaylar AI_PROVIDER_RESPONSE_INVALID olur; beklenmeyen rol kabul edilmez', async () => {
  const cases = [
    ['data: {bozuk json\n\n', 'STREAM_EVENT_MALFORMED'],
    ['data: [1,2]\n\n', 'STREAM_EVENT_MALFORMED'],
    [sse({ choices: 'dizi değil' }), 'STREAM_EVENT_MALFORMED'],
    [sse({ choices: [{ index: 0, delta: { content: 42 } }] }), 'STREAM_EVENT_MALFORMED'],
    [sse({ choices: [{ index: 0, delta: 'metin' }] }), 'STREAM_EVENT_MALFORMED'],
    [sse({ usage: 'yok' }), 'STREAM_EVENT_MALFORMED'],
    [sse({ choices: [{ index: 0, delta: { role: 'user', content: 'isteğin yankısı' } }] }), 'INVALID_ROLE']
  ];
  for (const [chunk, reason] of cases) {
    const body = bodyFrom([delta('önce'), chunk, 'data: [DONE]\n\n']);
    await rejectsWithReason(collect(readChatCompletionStream(body.stream)), 'AI_PROVIDER_RESPONSE_INVALID', reason);
    assert.equal(body.cancelled, true, `${reason}: bağlantı bırakılır`);
  }
  // Yanıtlayan model ilk bildirildiği olaydan alınır; aşırı uzun kimlik kabul edilmez.
  await rejectsWithReason(
    collect(readChatCompletionStream(bodyFrom([sse({ model: 'm'.repeat(513), choices: [] }), 'data: [DONE]\n\n']).stream)),
    'AI_PROVIDER_RESPONSE_INVALID', 'MODEL_ID_TOO_LONG'
  );
});

test('akış ortasındaki hata olayı yanıtı yarıda keser (sağlayıcı gövdesi taşınmaz)', async () => {
  for (const chunk of [sse({ error: { message: `Bearer ${PERSONAL_KEY_A} reddedildi` } }), `event: error\ndata: ${JSON.stringify({ message: 'x' })}\n\n`]) {
    await assert.rejects(collect(readChatCompletionStream(bodyFrom([delta('kısmi'), chunk]).stream)), (error) => {
      assert.equal(error.code, 'AI_PROVIDER_UNAVAILABLE');
      assert.equal(error.details.reason, 'STREAM_ERROR_EVENT');
      assert.equal(JSON.stringify({ message: error.message, details: error.details }).includes(PERSONAL_KEY_A), false);
      return true;
    });
  }
});

test('[DONE] ya da bitiş nedeni olmadan kapanan akış kesilmiştir; bitiş nedeni varsa tamamlanmış sayılır', async () => {
  await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([delta('yarım yanıt')]).stream)), 'AI_PROVIDER_UNAVAILABLE', 'STREAM_TRUNCATED');
  await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([]).stream)), 'AI_PROVIDER_UNAVAILABLE', 'STREAM_TRUNCATED');
  const finished = await collect(readChatCompletionStream(bodyFrom([delta('tam yanıt'), finish()]).stream));
  assert.equal(textOf(finished), 'tam yanıt');
  // Son boş satırı gönderilmeden kapanan `[DONE]` de sonlandırıcıdır.
  const unterminated = await collect(readChatCompletionStream(bodyFrom([delta('son'), 'data: [DONE]']).stream));
  assert.equal(textOf(unterminated), 'son');
  for (const tail of [
    'data: not-json',
    `data: ${JSON.stringify({ model: 'akis-modeli', choices: [], usage: { total_tokens: 4 } })}`
  ]) {
    await rejectsWithReason(
      collect(readChatCompletionStream(bodyFrom([delta('tam'), finish(), tail]).stream)),
      'AI_PROVIDER_UNAVAILABLE',
      'STREAM_TRUNCATED'
    );
  }
});

test('sınırlar: ham akış, biriken metin ve tek olay büyüklüğü aşılınca akış kesilir', async () => {
  const limits = { ...AI_STREAM_LIMITS, maxStreamBytes: 512 };
  await rejectsWithReason(
    collect(readChatCompletionStream(bodyFrom(Array.from({ length: 20 }, () => delta('x'.repeat(40)))).stream, { limits })),
    'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_TOO_LARGE'
  );
  await rejectsWithReason(
    collect(readChatCompletionStream(bodyFrom([delta('a'.repeat(30)), delta('b'.repeat(30))]).stream, { limits: { ...AI_STREAM_LIMITS, maxTextChars: 50 } })),
    'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_TEXT_TOO_LARGE'
  );
  const endless = bodyFrom(Array.from({ length: 50 }, () => 'data: ' + 'y'.repeat(100)));
  await rejectsWithReason(
    collect(readChatCompletionStream(endless.stream, { limits: { ...AI_STREAM_LIMITS, maxEventChars: 1024 } })),
    'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_EVENT_TOO_LARGE'
  );
  assert.equal(endless.cancelled, true);
  assert.ok(endless.reads < 50, 'sınır aşılınca geri kalan akış okunmaz');
});

test('okuma hatası yarıda kalmış yanıttır; iptal edilmişse iptal nedeni korunur', async () => {
  const failing = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(delta('ilk')));
    },
    pull(controller) {
      controller.error(new Error('soket kapandı'));
    }
  });
  const iterator = readChatCompletionStream(failing);
  assert.deepEqual((await iterator.next()).value, { type: 'text', text: 'ilk' });
  await rejectsWithReason(iterator.next(), 'AI_PROVIDER_UNAVAILABLE', 'STREAM_INTERRUPTED');

  const controller = new AbortController();
  const reason = new Error('kullanıcı durdurdu');
  const aborted = new ReadableStream({
    start(streamController) {
      streamController.enqueue(encoder.encode(delta('ilk')));
    },
    pull(streamController) {
      controller.abort(reason);
      streamController.error(new DOMException('aborted', 'AbortError'));
    }
  });
  await assert.rejects(collect(readChatCompletionStream(aborted, { signal: controller.signal })), (error) => error === reason);
});

/* ── Gerçek bağdaştırıcı, gerçek soket ─────────────────────── */

test('akış isteği stream:true, model, iletiler, çıktı sınırı ve anahtarla gider; metin parça parça gelir', async (t) => {
  const server = await fakeServer(t);
  const provider = createOpenAiCompatibleProvider();
  const { events } = await stream(provider, server);
  const received = await collect(events);
  assert.equal(textOf(received), 'Merhaba, sahte ağ geçidi yanıt veriyor.');
  assert.ok(received.filter((event) => event.type === 'text').length >= 2, 'metin tek parça beklenmez');
  assert.deepEqual(received.at(-1), { type: 'done', finishReason: 'stop', model: 'akis-modeli', usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 } });
  const [request] = server.state.requests;
  assert.equal(request.path, '/v1/chat/completions');
  assert.equal(request.bearer, PERSONAL_KEY_A);
  assert.deepEqual(request.body, { model: 'akis-modeli', messages: MESSAGES, stream: true, max_tokens: 256 });
});

for (const [status, code] of [[401, 'AI_KEY_INVALID'], [403, 'AI_UNAUTHORIZED'], [429, 'AI_RATE_LIMITED'], [500, 'AI_PROVIDER_UNAVAILABLE'], [504, 'AI_TIMEOUT']]) {
  test(`akış başlamadan HTTP ${status} → ${code}; anahtarı yankılayan hata gövdesi okunmaz ve günlüğe yazılmaz`, async (t) => {
    const server = await fakeServer(t);
    server.setScenario({ status, retryAfter: status === 429 ? 5 : undefined });
    const output = captureConsole(t);
    await assert.rejects(stream(createOpenAiCompatibleProvider(), server), (error) => {
      assert.equal(error.code, code);
      const serialized = JSON.stringify({ message: error.message, details: error.details });
      assert.equal(serialized.includes(PERSONAL_KEY_A), false);
      assert.equal(serialized.includes('Rejected'), false);
      return true;
    });
    assert.equal(output.join('\n').includes(PERSONAL_KEY_A), false);
  });
}

test('SSE olmayan yanıt reddedilir; akışı yok sayıp JSON dönen uyumlu ağ geçidi tek parça metin olarak okunur', async (t) => {
  const server = await fakeServer(t);
  const provider = createOpenAiCompatibleProvider();
  server.setScenario({ stream: { contentType: 'text/html', chunks: ['<html>vekil sayfası</html>'] } });
  await rejectsWithReason(stream(provider, server), 'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_CONTENT_TYPE');
  server.setScenario({ jsonForStream: true, text: '<think>gizli</think>JSON yanıtı' });
  const received = await collect((await stream(provider, server)).events);
  assert.deepEqual(received.map((event) => event.type), ['reasoning', 'text', 'done']);
  assert.equal(textOf(received), 'JSON yanıtı');
});

test('ilk parçadan sonra kopan bağlantı: ilk metin iletilmiş olur, ardından yarıda kesilme hatası gelir', async (t) => {
  const server = await fakeServer(t);
  server.setScenario({ stream: { destroyAfter: 2, gapMs: 5 } });
  const received = [];
  await assert.rejects(async () => {
    for await (const event of (await stream(createOpenAiCompatibleProvider(), server)).events) received.push(event);
  }, (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && ['STREAM_INTERRUPTED', 'STREAM_TRUNCATED'].includes(error.details.reason));
  // İki parça yazıldı: rol olayı ve metnin ilk yarısı.
  const text = 'Merhaba, sahte ağ geçidi yanıt veriyor.';
  assert.equal(textOf(received), text.slice(0, Math.ceil(text.length / 2)));
  assert.equal(server.state.streamsClosedByClient, 0);
  await assert.rejects(server.waitForClosedStreams(1, { limitMs: 30 }), /istemci tarafından kapatılmadı/);
});

test('iptal süren akışı sağlayıcı tarafında da kapatır; okuma iptal nedeniyle biter', async (t) => {
  const server = await fakeServer(t);
  server.setScenario({ stream: { hangAfter: 2 } });
  const controller = new AbortController();
  const { events } = await stream(createOpenAiCompatibleProvider(), server, { signal: controller.signal });
  const iterator = events[Symbol.asyncIterator]();
  // Rol parçası metinsiz ilerlemedir; ilk görünür olay metindir.
  let first = await iterator.next();
  while (first.value.type === 'progress') first = await iterator.next();
  assert.equal(first.value.type, 'text');
  const reason = new Error('Durdur');
  const pending = iterator.next();
  controller.abort(reason);
  await assert.rejects(pending, (error) => error === reason);
  await server.waitForClosedStreams(1);
  assert.equal(server.state.streamsCompleted, 0);
});


test('düşünme evresi aynı mantıksal içeriğin parça sınırından bağımsızdır', async () => {
  for (const pieces of [['<think>gizli</think>Yanıt'], ['<think>', 'gizli', '</think>', 'Yanıt']]) {
    const events = await collect(readChatCompletionStream(bodyFrom([...pieces.map((text) => delta(text)), finish(), 'data: [DONE]\n\n']).stream));
    assert.deepEqual(events.map((event) => event.type).filter((type) => type !== 'progress'), ['reasoning', 'text', 'done']);
    assert.equal(textOf(events), 'Yanıt');
  }
});

/* ── Tel biçimi doğrulaması: bozuk alanlar sessizce kabul edilmez ── */

test('olay çözücü: boş parça bekleyen CR durumunu tüketmez (bölünmüş CRLF tek satır sonudur)', () => {
  const events = [];
  const parser = createEventStreamParser({ maxEventChars: 1024, tooLarge: () => new Error('büyük') });
  events.push(...parser.push('data: bir\r'));
  events.push(...parser.push(''));
  events.push(...parser.push('\ndata: iki\r\n\r\n'));
  assert.deepEqual(events, [{ event: 'message', data: 'bir\niki' }]);
});

test('hata olayı verisi [DONE] olsa da hatadır; açıkça sıfırdan farklı seçenek yanıt sayılmaz', async () => {
  await rejectsWithReason(
    collect(readChatCompletionStream(bodyFrom([delta('Metin'), 'event: error\ndata: [DONE]\n\n']).stream)),
    'AI_PROVIDER_UNAVAILABLE',
    'STREAM_ERROR_EVENT'
  );
  const other = sse({ model: 'akis-modeli', choices: [{ index: 1, delta: { content: 'başka seçenek' } }] });
  const events = await collect(readChatCompletionStream(bodyFrom([other, delta('asıl'), finish(), 'data: [DONE]\n\n']).stream));
  assert.equal(textOf(events), 'asıl');
  // Dizin bildirmeyen uyumlu ağ geçidi: ilk seçenek kullanılır.
  const unindexed = sse({ model: 'akis-modeli', choices: [{ delta: { content: 'dizinsiz' } }] });
  assert.equal(textOf(await collect(readChatCompletionStream(bodyFrom([unindexed, finish(), 'data: [DONE]\n\n']).stream))), 'dizinsiz');
});

test('yanlış türdeki bitiş nedeni, model, akıl yürütme ve kullanım alanı olayı bozuk yapar', async () => {
  const cases = [
    [sse({ model: 'akis-modeli', choices: [{ index: 0, delta: {}, finish_reason: 7 }] }), 'STREAM_EVENT_MALFORMED'],
    [sse({ model: 42, choices: [{ index: 0, delta: { content: 'x' } }] }), 'STREAM_EVENT_MALFORMED'],
    [delta('x') + sse({ model: 'baska-model', choices: [{ index: 0, delta: { content: 'y' } }] }), 'MODEL_CHANGED'],
    [delta('x') + sse({ model: 'm'.repeat(600), choices: [] }), 'MODEL_ID_TOO_LONG'],
    [sse({ model: 'akis-modeli', choices: [{ index: 0, delta: { reasoning_content: { metin: 'x' } } }] }), 'STREAM_EVENT_MALFORMED'],
    [sse({ model: 'akis-modeli', choices: [{ index: 0, delta: { reasoning: 5 } }] }), 'STREAM_EVENT_MALFORMED'],
    [sse({ model: 'akis-modeli', choices: [], usage: { prompt_tokens: '20' } }), 'STREAM_EVENT_MALFORMED'],
    [sse({ model: 'akis-modeli', choices: [], usage: { completion_tokens: -1 } }), 'STREAM_EVENT_MALFORMED'],
    [sse({ model: 'akis-modeli', choices: [], usage: { total_tokens: 1.5 } }), 'STREAM_EVENT_MALFORMED']
  ];
  for (const [raw, reason] of cases) {
    await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([raw, finish(), 'data: [DONE]\n\n']).stream)), 'AI_PROVIDER_RESPONSE_INVALID', reason);
  }
  // Bildirilmeyen sayaç `null` kalır.
  const events = await collect(readChatCompletionStream(bodyFrom([delta('x'), sse({ model: 'akis-modeli', choices: [], usage: { prompt_tokens: 3 } }), 'data: [DONE]\n\n']).stream));
  assert.deepEqual(events.at(-1).usage, { promptTokens: 3, completionTokens: null, totalTokens: null });
});

test('bitiş nedeninden sonra gelen yanıt metni kabul edilmez; kullanım kuyruğu kabul edilir', async () => {
  await rejectsWithReason(
    collect(readChatCompletionStream(bodyFrom([delta('Tamam'), finish(), delta(' fazladan'), 'data: [DONE]\n\n']).stream)),
    'AI_PROVIDER_RESPONSE_INVALID',
    'CONTENT_AFTER_FINISH'
  );
  const events = await collect(readChatCompletionStream(bodyFrom([delta('Tamam', { finish_reason: 'stop' }), sse({ model: 'akis-modeli', choices: [], usage: { total_tokens: 4 } }), 'data: [DONE]\n\n']).stream));
  assert.equal(textOf(events), 'Tamam');
});

test('bozuk UTF-8 yerine U+FFFD saklanmaz; yanıt geçersiz sayılır', async () => {
  const prefix = encoder.encode('data: {"model":"akis-modeli","choices":[{"index":0,"delta":{"content":"a');
  const suffix = encoder.encode('b"}}]}\n\n');
  const broken = new Uint8Array([...prefix, 0xff, ...suffix]);
  await rejectsWithReason(collect(readChatCompletionStream(bodyFrom([broken, 'data: [DONE]\n\n']).stream)), 'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_ENCODING_INVALID');
});

test('içerik türü bildirmeyen başarılı yanıt akış sayılmaz; JSON yedeği sıfırıncı seçeneği ve akıl yürütme işaretini kullanır', async () => {
  const responses = [
    () => new Response(encoder.encode(delta('vekil')), { status: 200 }),
    () => Response.json({
      model: 'akis-modeli',
      choices: [
        { index: 1, message: { role: 'assistant', content: 'yanlış seçenek' }, finish_reason: 'stop' },
        { index: 0, message: { role: 'assistant', content: 'doğru seçenek', reasoning_content: 'gizli düşünce' }, finish_reason: 'stop' }
      ]
    })
  ];
  const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => responses.shift()() });
  const request = { baseUrl: 'http://127.0.0.1:1/v1', apiKey: PERSONAL_KEY_A, model: 'akis-modeli', messages: MESSAGES, signal: new AbortController().signal };
  await rejectsWithReason(provider.streamChatCompletion(request), 'AI_PROVIDER_RESPONSE_INVALID', 'STREAM_CONTENT_TYPE');
  const events = await collect((await provider.streamChatCompletion(request)).events);
  assert.deepEqual(events.map((event) => event.type), ['reasoning', 'text', 'done']);
  assert.equal(textOf(events), 'doğru seçenek');
  assert.equal(JSON.stringify(events).includes('gizli düşünce'), false);
});

test('JSON akış uyarlaması bozuk akıl yürütme ve üstveriyi reddeder', async () => {
  const base = { model: 'm', choices: [{ message: { role: 'assistant', content: 'Yanıt' }, finish_reason: 'stop' }] };
  const bad = [
    { ...base, model: 5 },
    { ...base, usage: [] },
    ...['prompt_tokens', 'completion_tokens', 'total_tokens'].flatMap((key) => [-1, 1.5, '2'].map((value) => ({ ...base, usage: { [key]: value } }))),
    { ...base, choices: [{ ...base.choices[0], finish_reason: 3 }] },
    ...['reasoning', 'reasoning_content'].map((key) => ({ ...base, choices: [{ ...base.choices[0], message: { ...base.choices[0].message, [key]: {} } }] }))
  ];
  for (const payload of bad) {
    const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => Response.json(payload) });
    await assert.rejects(provider.streamChatCompletion({ baseUrl: 'http://local', model: 'm', messages: MESSAGES }), (error) => error.details.reason === 'STREAM_EVENT_MALFORMED');
  }
});

test('normal JSON tamamlama yolu bozuk üstveriyi başarı saymaz', async () => {
  const base = { model: 'm', choices: [{ message: { role: 'assistant', content: 'Yanıt' }, finish_reason: 'stop' }] };
  const bad = [
    { ...base, model: 5 },
    { ...base, usage: [] },
    ...['prompt_tokens', 'completion_tokens', 'total_tokens'].flatMap((key) => [-1, 1.5, '2'].map((value) => ({ ...base, usage: { [key]: value } }))),
    { ...base, choices: [{ ...base.choices[0], finish_reason: 3 }] }
  ];
  for (const payload of bad) {
    const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => Response.json(payload) });
    await assert.rejects(
      provider.chatCompletion({ baseUrl: 'http://local', model: 'm', messages: MESSAGES }),
      (error) => error.code === 'AI_PROVIDER_RESPONSE_INVALID' && error.details.reason === 'COMPLETION_METADATA_INVALID'
    );
  }
});

test('JSON akış uyarlaması bozuk UTF-8 dizisini reddeder', async () => {
  const bytes = Buffer.concat([Buffer.from('{"choices":[{"message":{"role":"assistant","content":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}}]}')]);
  const provider = createOpenAiCompatibleProvider({ fetchImpl: async () => new Response(bytes, { headers: { 'content-type': 'application/json' } }) });
  await assert.rejects(provider.streamChatCompletion({ baseUrl: 'http://local', model: 'm', messages: MESSAGES }), (error) => error.details.reason === 'MALFORMED_JSON');
});

test('bitiş nedeninden sonra akıl yürütme çıktısı kabul edilmez', async () => {
  for (const key of ['reasoning', 'reasoning_content']) {
    const body = bodyFrom([delta('Yanıt'), finish(), sse({ choices: [{ delta: { [key]: 'geç çıktı' } }] }), 'data: [DONE]\n\n']);
    await assert.rejects(collect(readChatCompletionStream(body.stream)), (error) => error.details.reason === 'CONTENT_AFTER_FINISH');
  }
});

test('kesilmiş yanıt sonraki durma bildirimiyle başarıya dönmez', async () => {
  const body = bodyFrom([delta('Kesilmiş yanıt') + finish('length') + finish('stop') + 'data: [DONE]\n\n']);
  await rejectsWithReason(collect(readChatCompletionStream(body.stream)), 'AI_PROVIDER_RESPONSE_INVALID', 'CONFLICTING_FINISH_REASON');
});

test('kapanmamış dış düşünme bloğunda etiket anılması gizli devamı açığa çıkarmaz', () => {
  for (const text of ['<think>İçeride <think> etiketi</think>belirsiz', '<think>gizli</thi']) {
    const filter = createLeadingThinkFilter();
    assert.equal([...text].map(c => filter.push(c)).join('') + filter.end(), '');
    assert.ok(filter.retainedLength < 8);
  }
});

test('son boş satırı olmayan hata olayı DONE verisiyle başarıya dönüşmez', async () => {
  for (const suffix of ['', '\n', '\r\n']) {
    const body = bodyFrom([delta('Yanıt') + finish() + 'event: error\ndata: [DONE]' + suffix]);
    await rejectsWithReason(collect(readChatCompletionStream(body.stream)), 'AI_PROVIDER_UNAVAILABLE', 'STREAM_ERROR_EVENT');
  }
});

test('ilerleme anlamlı parçadır: canlı tutma yorumu ve boş parça ilerleme değildir; gizli akıl yürütme ve araç bağımsız değişkeni ilerlemedir', async () => {
  const reasoning = (text) => sse({ choices: [{ index: 0, delta: { reasoning_content: text } }] });
  const toolStart = sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'rota_task_search', arguments: '' } }] } }] });
  const toolArgs = sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"text":' } }] } }] });
  const table = [
    ['canlı tutma yorumu', [': keepalive\n\n'], 0],
    ['boş metin parçası', [delta('')], 0],
    ['boş seçenek dizisi', [sse({ choices: [] })], 0],
    ['rol parçası', [sse({ choices: [{ index: 0, delta: { role: 'assistant' } }] })], 1],
    ['gizli akıl yürütmenin sonraki parçaları', [reasoning('a'), reasoning('b'), reasoning('c')], 3],
    ['yalnızca araç bağımsız değişkeni', [toolStart, toolArgs, toolArgs], 3],
    ['yalnızca kullanım parçası', [sse({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })], 1]
  ];
  const before = async (chunks) => {
    const events = await collect(readChatCompletionStream(bodyFrom([...chunks, finish(), 'data: [DONE]\n\n']).stream, { toolCalls: true }));
    return events.slice(0, events.findIndex((event) => event.type === 'done')).length;
  };
  const baseline = await before([]);
  for (const [name, chunks, expected] of table) assert.equal(await before(chunks) - baseline, expected, name);
});

test('yinelenen rol ve bitiş parçaları ilerleme değildir: yalnızca durumu ilk kez değiştiren parça sayılır', async () => {
  const heartbeat = sse({ id: 'c1', model: 'akis-modeli', choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] });
  const events = await collect(readChatCompletionStream(bodyFrom([heartbeat, heartbeat, heartbeat, finish(), finish(), 'data: [DONE]\n\n']).stream));
  assert.deepEqual(events.map((event) => event.type), ['progress', 'progress', 'done'], 'ilk rol ve ilk bitiş');
  const stalled = await collect(readChatCompletionStream(bodyFrom([heartbeat, heartbeat, heartbeat, delta('A'), finish(), 'data: [DONE]\n\n']).stream));
  assert.equal(stalled.filter((event) => event.type === 'progress').length, 2, 'ilk rol ve bitiş; metin kendi olayıdır');
  assert.equal(textOf(stalled), 'A');
  // Yinelenen boş araç parçası ve boş ya da aynı kullanım nesnesi de kalp atışıdır; büyüyen çağrı ve yeni sayı ilerlemedir.
  const fragment = (args) => sse({ id: 'c1', model: 'akis-modeli', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args } }] } }] });
  const usage = (value) => sse({ id: 'c1', model: 'akis-modeli', choices: [], usage: value });
  const tools = await collect(readChatCompletionStream(bodyFrom([fragment('{'), fragment(''), fragment(''), usage({}), usage({}), fragment('}'),
    usage({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }), usage({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }), finish(), 'data: [DONE]\n\n']).stream, { toolCalls: true }));
  const types = tools.map((event) => event.type);
  assert.equal(types.filter((type) => type === 'progress').length, 3, 'büyüyen ikinci parça, yeni kullanım ve bitiş');
  assert.equal(types.filter((type) => type === 'tool_call_started').length, 1);
});

test("atılan büyük araç argüman parçaları anlamlı ilerlemeyi yenileyemez", async () => {
  const fragment = (argumentsText) => sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0,
    function: { arguments: argumentsText } }] } }] });
  const events = await collect(readChatCompletionStream(bodyFrom([fragment('{'), fragment('12345'), fragment('discarded'),
    fragment('discarded again'), finish('tool_calls'), 'data: [DONE]\n\n']).stream,
  { toolCalls: true, limits: { ...AI_STREAM_LIMITS, maxToolArgumentChars: 5 } }));
  assert.deepEqual(events.map((event) => event.type), ['tool_call_started', 'progress', 'progress', 'done'],
    'yalnızca ilk aşım ve bitiş durumu değiştirir; atılan parçalar ilerleme değildir');
  assert.equal(events.at(-1).toolCalls[0].oversize, true);
  assert.equal(events.at(-1).toolCalls[0].arguments, '');
});

test('boş ve kısmi kullanım sayaçları önceki değerleri silmez ve sahte ilerleme üretmez', async () => {
  const values = [{ prompt_tokens: 21, completion_tokens: 10, total_tokens: 31, reasoning_tokens: 9 }, {}, { total_tokens: 31 }];
  const chunks = values.map(usage => sse({ choices: [], usage }));
  const events = await collect(readChatCompletionStream(bodyFrom([...chunks, finish(), 'data: [DONE]\n\n']).stream));
  assert.deepEqual(events.map(item => item.type), ['progress', 'progress', 'done']);
  assert.deepEqual(events.at(-1).usage, { promptTokens: 21, completionTokens: 10, totalTokens: 31, reasoningTokens: 9 });
});
