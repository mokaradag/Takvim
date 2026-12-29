/**
 * Rota AI · tarayıcı istemcisi: akış protokolü çözücüsü ve istek sarmalayıcısı.
 *
 * Çözücü ağdan bağımsız sınanır (parça sınırları, birden çok olay, eksik son
 * parça, bilinmeyen olay, sonlandırıcılar, bozuk protokol, sınırlar). İstek
 * sarmalayıcısı sahte `fetch` ile sınanır: gövde yalnızca konuşma kimliği, tur
 * kimliği, ileti ve kip taşır; iptal, durgun bağlantı, ağ hatası, HTTP hatası
 * ve beklenmeyen yanıt kararlı sonuç biçimine çevrilir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const {
  ASSISTANT_INVALID_RESPONSE,
  createAssistantStreamDecoder,
  deleteAssistantConversationRequest,
  listAssistantConversationsRequest,
  loadAssistantConversationRequest,
  loadAssistantReadinessRequest,
  streamAssistantTurnRequest
} = await import('../src/features/ai/assistant/assistantClient.js');

const CONVERSATION_ID = '6f1c2d3e-4a5b-4c6d-8e7f-001122334455';
const TURN_ID = '0a1b2c3d-4e5f-4a6b-9c7d-8e9fa0b1c2d3';
const USER_ID = '11111111-2222-4333-8444-555555555555';
const ANSWER_ID = '99999999-8888-4777-8666-555555555555';
const encoder = new TextEncoder();
const originalFetch = globalThis.fetch;

const conversation = { id: CONVERSATION_ID, title: 'Deneme', createdAt: '2026-09-26T10:00:00.000Z', updatedAt: '2026-09-26T10:00:00.000Z', messageCount: 1 };
const userMessage = { id: USER_ID, sequence: 1, role: 'user', content: 'Soru', turnId: TURN_ID, replyToId: null, mode: null, finishReason: null, createdAt: 'x', length: 4 };
const assistantMessage = { id: ANSWER_ID, sequence: 2, role: 'assistant', turnId: null, replyToId: USER_ID, mode: 'standard', finishReason: 'stop', createdAt: 'x', length: 13 };

function frame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

const ACCEPTED = frame('accepted', { v: 1, conversation, userMessage, mode: 'standard', replay: false, context: { trimmed: false, omittedMessages: 0 } });
const DONE = frame('done', { conversation: { ...conversation, messageCount: 2 }, assistantMessage, replayed: false });
/** Alınan metnin (kalıcılıktaki gibi kırpılmış) uzunluğunu taşıyan `done`. */
const doneFor = (text) => frame('done', { conversation: { ...conversation, messageCount: 2 }, assistantMessage: { ...assistantMessage, length: text.trim().length }, replayed: false });
const STREAM_HEADERS = Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8', 'x-mergen-rota-assistant-protocol': '1' });

function types(events) {
  return events.map((event) => event.type);
}

/* ── Çözücü ───────────────────────────────────────────────── */

test('çözücü: olaylar parça sınırlarından bağımsız çözülür; bir parça birden çok olay taşıyabilir', () => {
  const raw = ACCEPTED + frame('status', { phase: 'generating' }) + frame('delta', { text: 'Merhaba ' }) + frame('delta', { text: 'dünya' }) + DONE;
  for (const size of [1, 2, 5, 17, raw.length]) {
    const decoder = createAssistantStreamDecoder();
    const events = [];
    for (let index = 0; index < raw.length; index += size) events.push(...decoder.push(raw.slice(index, index + size)));
    assert.deepEqual(types(events), ['accepted', 'status', 'delta', 'delta', 'done'], `parça boyu ${size}`);
    assert.equal(events.filter((event) => event.type === 'delta').map((event) => event.data.text).join(''), 'Merhaba dünya');
    assert.equal(decoder.terminal.type, 'done');
  }
});

test('çözücü: tanınmayan olay ve tanınmayan evre yok sayılır; yorum satırı olay değildir', () => {
  const decoder = createAssistantStreamDecoder();
  const events = decoder.push(ACCEPTED + ': keepalive\n\n' + frame('gelecekteki-olay', { x: 1 }) + frame('status', { phase: 'yeni-evre' }) + frame('delta', { text: 'a' }));
  assert.deepEqual(types(events), ['accepted', 'delta']);
});

test('çözücü: sonlandırıcıdan sonra gelen her şey yok sayılır; hata olayı sonlandırıcıdır', () => {
  const decoder = createAssistantStreamDecoder();
  const events = decoder.push(ACCEPTED + frame('error', { code: 'AI_TIMEOUT', message: 'Süre doldu.', partial: false }) + frame('delta', { text: 'geç' }) + DONE);
  assert.deepEqual(types(events), ['accepted', 'error']);
  assert.equal(decoder.terminal.data.code, 'AI_TIMEOUT');
  // Akış başlamadan (accepted olmadan) gelen hata da geçerli sonlandırıcıdır.
  const early = createAssistantStreamDecoder();
  assert.deepEqual(types(early.push(frame('error', { code: 'AI_BUSY', message: 'Yoğun.' }))), ['error']);
});

test('çözücü: sonlandırıcı gelmeden biten akış yarıda kalmıştır; eksik son olay yayımlanmaz', () => {
  const decoder = createAssistantStreamDecoder();
  decoder.push(ACCEPTED + frame('delta', { text: 'yarım' }) + 'event: done\ndata: {"conversation"');
  assert.equal(decoder.end(), null);
});

test('çözücü: protokol ihlalleri AssistantProtocolError fırlatır', () => {
  const cases = [
    [frame('delta', { text: 'accepted olmadan' }), 'UNEXPECTED_EVENT'],
    [ACCEPTED + ACCEPTED, 'UNEXPECTED_EVENT'],
    [frame('accepted', { v: 2, conversation, userMessage }), 'PROTOCOL_VERSION'],
    ['event: accepted\ndata: {bozuk\n\n', 'MALFORMED_EVENT'],
    [frame('accepted', { v: 1, conversation: { id: 'kimlik-değil', title: 'x' }, userMessage }), 'MALFORMED_EVENT'],
    [ACCEPTED + frame('delta', { text: 42 }), 'MALFORMED_EVENT'],
    [ACCEPTED + frame('done', { conversation }), 'MALFORMED_EVENT'],
    [ACCEPTED + frame('error', { code: 7 }), 'MALFORMED_EVENT'],
    [ACCEPTED + frame('status', { phase: 3 }), 'MALFORMED_EVENT']
  ];
  for (const [raw, reason] of cases) {
    assert.throws(() => createAssistantStreamDecoder().push(raw), (error) => error.name === 'AssistantProtocolError' && error.reason === reason, reason);
  }
});

test('çözücü: yanıt metni ve tek olay büyüklüğü sınırlıdır', () => {
  const small = createAssistantStreamDecoder({ maxAnswerChars: 10 });
  small.push(ACCEPTED + frame('delta', { text: '12345' }));
  assert.throws(() => small.push(frame('delta', { text: '678901' })), (error) => error.reason === 'ANSWER_TOO_LARGE');
  const narrow = createAssistantStreamDecoder({ maxEventChars: 64 });
  assert.throws(() => narrow.push(`data: ${'x'.repeat(100)}`), (error) => error.reason === 'EVENT_TOO_LARGE');
});

/* ── Akış isteği ──────────────────────────────────────────── */

/** Parçaları sırayla (ya da test elle ilerletince) veren sahte akış yanıtı. */
function streamResponse(chunks, { status = 200, headers = STREAM_HEADERS, manual = false } = {}) {
  const queue = [...chunks];
  let push = null;
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      push = (chunk) => (chunk == null ? controller.close() : controller.enqueue(encoder.encode(chunk)));
      if (!manual) {
        for (const chunk of queue) controller.enqueue(encoder.encode(chunk));
        controller.close();
      }
    },
    cancel() {
      cancelled = true;
    }
  });
  const response = new Response(body, { status, headers });
  return { response, push: (chunk) => push(chunk), get cancelled() { return cancelled; } };
}

function stubFetch(t, handler) {
  const previous = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), init, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    return handler(call);
  };
  t.after(() => { globalThis.fetch = previous; });
  return calls;
}

test('tur isteği yalnızca konuşma kimliği, tur kimliği, ileti ve kip taşır; olaylar sırayla bildirilir', async (t) => {
  const calls = stubFetch(t, () => streamResponse([frame('accepted', { v: 1, conversation, userMessage, mode: 'deep' }), frame('status', { phase: 'generating' }), frame('delta', { text: 'Yanıt ' }), frame('delta', { text: 'metni' }), frame('done', { conversation, assistantMessage: { ...assistantMessage, mode: 'deep', length: 11 } })]).response);
  const seen = [];
  const result = await streamAssistantTurnRequest({ conversationId: CONVERSATION_ID, turnId: TURN_ID, message: 'Soru', mode: 'deep', onEvent: (event) => seen.push(event.type) });
  assert.equal(result.ok, true);
  assert.equal(result.partial, true);
  assert.equal(result.done.assistantMessage.id, ANSWER_ID);
  assert.deepEqual(seen, ['accepted', 'status', 'delta', 'delta', 'done']);
  const [call] = calls;
  assert.match(call.url, /\/api\/mergen-rota\/ai\/assistant\/turns$/);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.accept, 'text/event-stream');
  assert.deepEqual(Object.keys(call.body).sort(), ['conversationId', 'message', 'mode', 'turnId']);
  assert.deepEqual(call.body, { conversationId: CONVERSATION_ID, turnId: TURN_ID, message: 'Soru', mode: 'deep' });
  assert.doesNotMatch(call.init.body, /model|profile|apiKey|sicil|authorization/i);
  assert.doesNotMatch(call.url, /\?/);
});

test('kullanıcı durdurunca istek kesilir ve sonuç iptal olarak döner; gelmiş metin kısmi sayılır', async (t) => {
  const stream = streamResponse([], { manual: true });
  stubFetch(t, (call) => {
    call.init.signal.addEventListener('abort', () => stream.push(null));
    return stream.response;
  });
  const controller = new AbortController();
  const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard', signal: controller.signal, onEvent: () => {} });
  await new Promise((resolve) => setImmediate(resolve));
  stream.push(ACCEPTED);
  stream.push(frame('delta', { text: 'kısmi' }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  const result = await pending;
  assert.deepEqual([result.ok, result.code, result.cancelled, result.partial], [false, 'REQUEST_CANCELLED', true, true]);
});

test('sunucudan uzun süre hiç bayt gelmezse bağlantı durgun sayılır', async (t) => {
  const stream = streamResponse([], { manual: true });
  stubFetch(t, (call) => {
    call.init.signal.addEventListener('abort', () => stream.push(null));
    return stream.response;
  });
  const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard', inactivityMs: 30 });
  await new Promise((resolve) => setImmediate(resolve));
  stream.push(ACCEPTED);
  const result = await pending;
  assert.deepEqual([result.ok, result.code, result.retryable, result.cancelled], [false, 'STREAM_STALLED', true, false]);
});

test('sayfa beklerken biriken yanıt durgunluk sayılmaz; veri yine gelmezse bağlantı kesilir', async (t) => {
  // Sayfa durdu: zamanlayıcı süresini aşarak uyanır. Kısa bekleme de burada elle bitirilir.
  const uyan = [];
  let saat = 0;
  t.mock.method(performance, 'now', () => saat);
  t.mock.method(globalThis, 'setTimeout', (geri, sure) => { uyan.push({ geri, sure }); return uyan.length; });
  t.mock.method(globalThis, 'clearTimeout', (kimlik) => { if (uyan[kimlik - 1]) uyan[kimlik - 1].iptal = true; });
  let stream;
  stubFetch(t, (call) => {
    const { push } = stream;
    call.init.signal.addEventListener('abort', () => push(null));
    return stream.response;
  });
  const calistir = async (sonra, birikti = false) => {
    uyan.length = 0;
    stream = streamResponse([], { manual: true });
    const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard', inactivityMs: 1000, progressMs: 90000 });
    await new Promise((resolve) => setImmediate(resolve));
    stream.push(ACCEPTED);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    saat += 60000;
    if (birikti) stream.push(frame('done', { conversation, assistantMessage: { ...assistantMessage, length: 0 } }));
    uyan.findLast(({ sure, iptal }) => sure === 1000 && !iptal).geri();
    const bekleme = uyan.findLast(({ iptal }) => !iptal);
    assert.equal(bekleme.sure, 5000, 'geç uyanan gözcü bir kez kısa süre daha bekler');
    await sonra(bekleme);
    return pending;
  };
  const biriken = await calistir(async () => {}, true);
  assert.equal(biriken.ok, true);
  const kopan = await calistir(async (bekleme) => { saat += 5000; bekleme.geri(); });
  assert.deepEqual([kopan.ok, kopan.code, kopan.reason], [false, 'STREAM_STALLED', 'NO_DATA']);
});

test('canlı tutma bağlantıyı canlı tutar ama ilerleme değildir: olay gelmeyen tur NO_PROGRESS ile biter, ilerleme olayı süreyi yeniler', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let saat = 0;
  t.mock.method(performance, 'now', () => saat);
  const streams = [];
  const calls = stubFetch(t, (call) => {
    const stream = streams.shift();
    assert.ok(stream);
    call.init.signal.addEventListener('abort', () => stream.push(null));
    return stream.response;
  });
  const run = async (between) => {
    const stream = streamResponse([], { manual: true });
    streams.push(stream);
    const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard', inactivityMs: 40, progressMs: 60 });
    await new Promise((resolve) => setImmediate(resolve));
    stream.push(ACCEPTED);
    const signal = calls.at(-1).init.signal;
    // Kuyruktaki veriyi tüketmeden saati ilerletme. Yüklü makinede ilk olay zaman aşımına yenilmesin.
    for (let ms = 10; ms <= 200; ms += 10) {
      await new Promise((resolve) => setImmediate(resolve));
      saat += 10;
      t.mock.timers.tick(10);
      if (signal.aborted) break;
      stream.push(between());
    }
    if (!signal.aborted) stream.push(frame('done', { conversation, assistantMessage: { ...assistantMessage, length: 0 } }));
    return { result: await pending, aborted: signal.aborted };
  };
  const frozen = await run(() => ': keepalive\n\n');
  assert.deepEqual([frozen.result.ok, frozen.result.code, frozen.result.reason, frozen.result.retryable], [false, 'STREAM_STALLED', 'NO_PROGRESS', true]);
  assert.equal(frozen.aborted, true, 'takılan istek sunucuya kadar kesilir');
  assert.equal(saat, 60, 'yaşam işareti ilerleme süresini uzatmaz');
  const progressing = await run(() => frame('progress', {}));
  assert.equal(progressing.result.ok, true, 'ilerleme olayı alan tur kesilmez');
  assert.equal(saat, 260, 'ilerleme boyunca 200 ms daha geçer');
});

test("tamamlanan çok koşulu akış sınaması özgün fetch işlevini geri yükler", () => {
  assert.equal(globalThis.fetch, originalFetch);
});

test('ağ hatası, HTTP hatası, beklenmeyen içerik ve yarıda kalan akış kararlı sonuçlara çevrilir', async (t) => {
  const responses = [
    () => { throw new TypeError('fetch failed'); },
    () => Response.json({ error: { code: 'CONFLICT', message: 'Üretim sürüyor.', details: { reason: 'GENERATION_IN_PROGRESS' } } }, { status: 409 }),
    () => Response.json({ error: { code: 'AI_BUSY', message: 'Yoğun.', details: { retryable: true, retryAfterMs: 2000 } } }, { status: 503 }),
    () => new Response('<html>vekil hata sayfası</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    () => streamResponse([ACCEPTED, frame('delta', { text: 'yarım' })]).response,
    () => streamResponse([ACCEPTED, frame('error', { code: 'AI_PROVIDER_UNAVAILABLE', message: 'Kesildi.', reason: 'STREAM_INTERRUPTED', retryable: true, partial: true })]).response,
    () => streamResponse([ACCEPTED, frame('error', { code: 'AI_CANCELLED', message: 'İptal.', partial: false })]).response,
    () => streamResponse([frame('delta', { text: 'accepted yok' })]).response
  ];
  stubFetch(t, () => responses.shift()());
  const send = () => streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard' });

  const network = await send();
  assert.deepEqual([network.code, network.retryable], ['NETWORK', true]);
  const conflict = await send();
  assert.deepEqual([conflict.code, conflict.reason, conflict.status, conflict.phase], ['CONFLICT', 'GENERATION_IN_PROGRESS', 409, 'request']);
  const busy = await send();
  assert.deepEqual([busy.code, busy.retryable, busy.retryAfterMs], ['AI_BUSY', true, 2000]);
  const html = await send();
  assert.equal(html.code, ASSISTANT_INVALID_RESPONSE);
  const truncated = await send();
  assert.deepEqual([truncated.code, truncated.partial, truncated.retryable, truncated.settled], ['STREAM_INTERRUPTED', true, true, undefined]);
  const interrupted = await send();
  // Sunucunun hata olayı turun son kararıdır; kopan akış değildir.
  assert.deepEqual([interrupted.code, interrupted.reason, interrupted.partial, interrupted.phase, interrupted.settled], ['AI_PROVIDER_UNAVAILABLE', 'STREAM_INTERRUPTED', true, 'stream', true]);
  const cancelled = await send();
  assert.equal(cancelled.cancelled, true);
  const protocol = await send();
  assert.deepEqual([protocol.code, protocol.reason], ['PROTOCOL_ERROR', 'UNEXPECTED_EVENT']);
});

test('protokol hatasında okuma bırakılır ve istek kesilir', async (t) => {
  const stream = streamResponse([], { manual: true });
  let aborted = false;
  stubFetch(t, (call) => {
    call.init.signal.addEventListener('abort', () => { aborted = true; });
    return stream.response;
  });
  const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard' });
  await new Promise((resolve) => setImmediate(resolve));
  stream.push('event: accepted\ndata: {bozuk\n\n');
  const result = await pending;
  assert.equal(result.code, 'PROTOCOL_ERROR');
  assert.equal(aborted, true);
  assert.equal(stream.cancelled, true);
});

/* ── JSON uçları ──────────────────────────────────────────── */

test('JSON uçları beklenen biçimi doğrular; biçimsiz başarılı yanıt başarı sayılmaz', async (t) => {
  const replies = [
    { assistant: { available: true, modes: [{ id: 'standard', label: 'Standart', available: true }], limits: { maxMessageChars: 8000, maxConversationMessages: 100 } } },
    { assistant: { available: 'evet' } },
    { conversations: [conversation], nextCursor: 'abc' },
    { conversations: [{ id: 'kimlik-değil', title: 'x' }] },
    { conversation, messages: [userMessage] },
    { conversation: { ...conversation, id: '22222222-2222-4222-8222-222222222222' }, messages: [] },
    { deleted: true, conversationId: CONVERSATION_ID },
    { ok: true }
  ];
  const calls = stubFetch(t, () => Response.json(replies.shift()));
  assert.equal((await loadAssistantReadinessRequest()).ok, true);
  assert.equal((await loadAssistantReadinessRequest()).code, ASSISTANT_INVALID_RESPONSE);
  assert.equal((await listAssistantConversationsRequest({ cursor: 'a/b c' })).ok, true);
  assert.match(calls.at(-1).url, /\/conversations\/before\/a%2Fb%20c$/);
  assert.equal((await listAssistantConversationsRequest()).code, ASSISTANT_INVALID_RESPONSE);
  assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID)).ok, true);
  assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID)).code, ASSISTANT_INVALID_RESPONSE, 'istenenden başka bir konuşma kabul edilmez');
  assert.equal((await deleteAssistantConversationRequest(CONVERSATION_ID)).ok, true);
  assert.equal(calls.at(-1).init.method, 'DELETE');
  assert.equal((await deleteAssistantConversationRequest(CONVERSATION_ID)).code, ASSISTANT_INVALID_RESPONSE);
  for (const call of calls) assert.doesNotMatch(call.url, /\?/);
});

test('JSON olmayan geçici HTTP hataları yeniden denenebilir', async (t) => {
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  for (const status of [429, 500, 502, 503, 504, 403]) {
    globalThis.fetch = async () => new Response('<html>Proxy</html>', { status });
    const result = await streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard' });
    assert.equal(result.retryable, status !== 403, String(status));
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'REQUEST_FAILED', details: { retryable: false } } }), { status: 503 });
  assert.equal((await streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard' })).retryable, false);
});

test('olay sözleşmesi kullanıcı ve yanıt rollerini karıştırmaz', () => {
  assert.throws(() => createAssistantStreamDecoder().push(frame('accepted', {
    v: 1, conversation, userMessage: { ...userMessage, role: 'assistant' }
  })), /MALFORMED_EVENT/);
  const decoder = createAssistantStreamDecoder();
  decoder.push(ACCEPTED);
  assert.throws(() => decoder.push(frame('done', {
    conversation, assistantMessage: { ...assistantMessage, role: 'user' }
  })), /MALFORMED_EVENT/);
});

test('çözücü: kabul ve sonuç olayı isteği açan tura, konuşmaya ve alınan metne bağlıdır', () => {
  const OTHER_ID = '22222222-2222-4222-8222-222222222222';
  const bound = () => createAssistantStreamDecoder({ turnId: TURN_ID, conversationId: CONVERSATION_ID });
  const reason = (fn) => { try { fn(); } catch (error) { return error.reason; } return null; };
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: 'Merhaba dünya' }) + DONE)), null);
  assert.equal(reason(() => bound().push(frame('accepted', { v: 1, conversation, userMessage: { ...userMessage, turnId: OTHER_ID } }))), 'TURN_MISMATCH');
  assert.equal(reason(() => bound().push(frame('accepted', { v: 1, conversation: { ...conversation, id: OTHER_ID }, userMessage }))), 'CONVERSATION_MISMATCH');
  // Yeni konuşmada konuşma kimliği yoktur; tur kimliği yine bağlanır.
  assert.equal(reason(() => createAssistantStreamDecoder({ turnId: TURN_ID }).push(frame('accepted', { v: 1, conversation: { ...conversation, id: OTHER_ID }, userMessage }))), null);
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: 'Merhaba dünya' })
    + frame('done', { conversation: { ...conversation, id: OTHER_ID }, assistantMessage, replayed: false }))), 'TURN_MISMATCH');
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: 'Merhaba dünya' })
    + frame('done', { conversation, assistantMessage: { ...assistantMessage, replyToId: OTHER_ID }, replayed: false }))), 'TURN_MISMATCH');
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: 'Merhaba' }) + DONE)), 'ANSWER_LENGTH_MISMATCH');
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: 'Merhaba dünya' })
    + frame('done', { conversation, assistantMessage: { ...assistantMessage, length: -1 }, replayed: false }))), 'MALFORMED_EVENT');
  // Kalıcılıktaki gibi baş/son boşluk sayılmaz.
  assert.equal(reason(() => bound().push(ACCEPTED + frame('delta', { text: '  Merhaba dünya \n' }) + DONE)), null);
});

test('çözücü: sonlandırıcıdan sonraki bozuk olay parça bölünmesinden bağımsız olarak yok sayılır', () => {
  const tail = 'event: delta\ndata: {bozuk\n\n';
  const together = createAssistantStreamDecoder();
  assert.deepEqual(types(together.push(ACCEPTED + frame('error', { code: 'AI_TIMEOUT', message: 'Süre doldu.' }) + tail)), ['accepted', 'error']);
  const split = createAssistantStreamDecoder();
  split.push(ACCEPTED + frame('error', { code: 'AI_TIMEOUT', message: 'Süre doldu.' }));
  assert.deepEqual(split.push(tail), []);
});

test('protokol sürümü başlığı olmayan ya da uyuşmayan akış kabul edilmez', async (t) => {
  const headers = [{ 'content-type': 'text/event-stream' }, { 'content-type': 'text/event-stream', 'x-mergen-rota-assistant-protocol': '2' }];
  stubFetch(t, () => streamResponse([frame('error', { code: 'AI_BUSY', message: 'Yoğun.' })], { headers: headers.shift() }).response);
  for (let index = 0; index < 2; index += 1) {
    const result = await streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard' });
    assert.deepEqual([result.code, result.reason], ['PROTOCOL_ERROR', 'PROTOCOL_VERSION']);
  }
});

test('JSON uçları kimlik, rol bağı, kanonik zaman damgası ve kip sözleşmesini doğrular', async (t) => {
  const replies = [
    { assistant: { available: true, modes: [{ id: 'chat.general', label: 'Genel', available: true }], limits: { maxMessageChars: 8000, maxConversationMessages: 100 } } },
    { assistant: { available: true, modes: [{ id: 'standard', available: true }], limits: { maxMessageChars: 8000, maxConversationMessages: 100 } } },
    { conversations: [{ ...conversation, updatedAt: 123 }], nextCursor: null },
    { conversations: [{ ...conversation, updatedAt: '2026-09-26T13:00:00+03:00' }], nextCursor: null },
    { conversations: [{ ...conversation, updatedAt: '2026-02-30T10:00:00.000Z' }], nextCursor: null },
    { conversations: [{ ...conversation, updatedAt: '2026-09-26T10:00:00Z' }], nextCursor: null },
    { conversation, messages: [{ ...userMessage, turnId: null }] },
    { conversation, messages: [{ ...assistantMessage, content: 'Yanıt', replyToId: null }] },
    { deleted: true, conversationId: '22222222-2222-4222-8222-222222222222' }
  ];
  stubFetch(t, () => Response.json(replies.shift()));
  assert.equal((await loadAssistantReadinessRequest()).code, ASSISTANT_INVALID_RESPONSE, 'bilinmeyen kip');
  assert.equal((await loadAssistantReadinessRequest()).code, ASSISTANT_INVALID_RESPONSE, 'etiketsiz kip');
  assert.equal((await listAssistantConversationsRequest()).code, ASSISTANT_INVALID_RESPONSE, 'metin olmayan zaman damgası');
  assert.equal((await listAssistantConversationsRequest()).code, ASSISTANT_INVALID_RESPONSE, 'UTC olmayan zaman damgası');
  assert.equal((await listAssistantConversationsRequest()).code, ASSISTANT_INVALID_RESPONSE, 'takvim dışı zaman damgası');
  assert.equal((await listAssistantConversationsRequest()).code, ASSISTANT_INVALID_RESPONSE, 'milisaniyesiz zaman damgası');
  assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID)).code, ASSISTANT_INVALID_RESPONSE, 'tur kimliği olmayan kullanıcı iletisi');
  assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID)).code, ASSISTANT_INVALID_RESPONSE, 'bağı olmayan yanıt');
  assert.equal((await deleteAssistantConversationRequest(CONVERSATION_ID)).code, ASSISTANT_INVALID_RESPONSE, 'başka konuşmanın silinmesi');
});

test('istenen kipten farklı kabul olayı protokol hatasıdır', async (t) => {
  stubFetch(t, () => streamResponse([ACCEPTED, frame('delta', { text: 'Yanıt' }), doneFor('Yanıt')]).response);
  const result = await streamAssistantTurnRequest({ conversationId: CONVERSATION_ID, turnId: TURN_ID, message: 'Soru', mode: 'deep' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'MODE_MISMATCH');
});

test('asistan protokolünde bozuk UTF-8 metin olarak kabul edilmez', async (t) => {
  const bytes = Buffer.concat([Buffer.from(ACCEPTED + 'event: delta\ndata: {"text":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n\n' + doneFor('xx'))]);
  stubFetch(t, () => new Response(bytes, { headers: STREAM_HEADERS }));
  const result = await streamAssistantTurnRequest({ conversationId: CONVERSATION_ID, turnId: TURN_ID, message: 'Soru', mode: 'standard' });
  assert.equal(result.code, 'PROTOCOL_ERROR');
  assert.equal(result.reason, 'ENCODING_INVALID');
});

test('ileti sayacı, sıra ve hazırlık sınırları pozitif tamsayı sözleşmesini korur', async (t) => {
  let payload;
  stubFetch(t, () => Response.json(payload));
  for (const count of [undefined, -1, 0.5, '2', Number.MAX_SAFE_INTEGER + 1]) {
    payload = { conversations: [{ ...conversation, messageCount: count }] };
    assert.equal((await listAssistantConversationsRequest()).code, 'INVALID_RESPONSE');
    const decoder = createAssistantStreamDecoder();
    assert.throws(() => decoder.push(frame('accepted', { v: 1, conversation: payload.conversations[0], userMessage, mode: 'standard' })));
  }
  for (const sequence of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    payload = { conversation, messages: [{ ...userMessage, sequence }] };
    assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID)).code, 'INVALID_RESPONSE');
    const decoder = createAssistantStreamDecoder();
    decoder.push(ACCEPTED);
    assert.throws(() => decoder.push(frame('done', { conversation, assistantMessage: { ...assistantMessage, sequence } })));
  }
  const readiness = { available: true, modes: [{ id: 'standard', label: 'Standart', available: true }], limits: { maxMessageChars: 8000, maxConversationMessages: 100 } };
  for (const field of ['maxMessageChars', 'maxConversationMessages']) {
    for (const value of [undefined, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      payload = { assistant: { ...readiness, limits: { ...readiness.limits, [field]: value } } };
      assert.equal((await loadAssistantReadinessRequest()).code, 'INVALID_RESPONSE');
    }
  }
  for (const assistant of [{ ...readiness, available: false }, { ...readiness, modes: [] }]) {
    payload = { assistant };
    assert.equal((await loadAssistantReadinessRequest()).code, 'INVALID_RESPONSE');
  }
  payload = { conversation, messages: [userMessage] };
  assert.equal((await loadAssistantConversationRequest(CONVERSATION_ID.toUpperCase())).ok, true);
});

test('HTTP başlıkları geldiğinde durgunluk sayacı yeniden başlar', async (t) => {
  const timers = new Map();
  let clock = 0;
  let nextId = 0;
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { const id = ++nextId; timers.set(id, { callback, at: clock + delay }); return id; });
  t.mock.method(globalThis, 'clearTimeout', (id) => timers.delete(id));
  let headers;
  let signal;
  stubFetch(t, (call) => {
    signal = call.init.signal;
    return new Promise((resolve) => { headers = resolve; });
  });
  const pending = streamAssistantTurnRequest({ turnId: TURN_ID, message: 'Soru', mode: 'standard', inactivityMs: 45000 });
  clock = 44000;
  const body = streamResponse([], { manual: true });
  headers(body.response);
  await new Promise((resolve) => setImmediate(resolve));
  clock = 46000;
  for (const timer of timers.values()) if (timer.at <= clock) timer.callback();
  assert.equal(signal.aborted, false);
  body.push(ACCEPTED + frame('delta', { text: 'Yanıt' }) + doneFor('Yanıt'));
  assert.equal((await pending).ok, true);
  assert.equal(timers.size, 0);
});

test('kayıtlı yanıt yeniden oynatılırken istek kipinden farklı kayıtlı kip kabul edilir', async (t) => {
  stubFetch(t, () => streamResponse([
    frame('accepted', { v: 1, conversation, userMessage, mode: 'standard', replay: true }),
    frame('delta', { text: 'Yanıt' }), doneFor('Yanıt')
  ]).response);
  const result = await streamAssistantTurnRequest({ conversationId: CONVERSATION_ID, turnId: TURN_ID, message: 'Soru', mode: 'deep' });
  assert.equal(result.ok, true);
  assert.equal(result.done.assistantMessage.mode, 'standard');
});


test('uzlaştırılmış done kayıtlı yanıtı doğrular; bozuk metin kabul edilmez', () => {
  const canonical = 'Önceden kaydedilen yanıt';
  const done = { conversation, reconciled: true, assistantMessage: { ...assistantMessage, content: canonical, length: canonical.length } };
  const decoder = createAssistantStreamDecoder();
  decoder.push(ACCEPTED + frame('delta', { text: 'Farklı yeni yanıt' }) + frame('done', done));
  assert.equal(decoder.terminal.data.assistantMessage.content, canonical);
  for (const broken of [undefined, 12, 'x'.repeat(64001)]) {
    const invalid = createAssistantStreamDecoder();
    assert.throws(() => invalid.push(ACCEPTED + frame('done', { ...done, assistantMessage: { ...done.assistantMessage, content: broken } })));
  }
});
