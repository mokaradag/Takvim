/**
 * Rota AI · HTTP uçları ve akış protokolü sözleşmesi.
 *
 * Kimlik, aynı kaynak koruması (ters vekil başlıkları dâhil), girdi
 * doğrulaması, kip → profil eşlemesi, akış başlıkları, olay sırası ve
 * biçimi, sonlandırıcı hata, istemci iptali, canlı tutma ve hiçbir yanıtta
 * anahtar, adres, model adı, sistem yönergesi ya da akıl yürütme metni
 * bulunmaması sınanır.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_KEY,
  MASTER_KEY,
  PERSONAL_KEY_A,
  aiRequest,
  assistantReadiness,
  captureConsole,
  conversationRoute,
  createAiStack,
  deleteAssistantConversation,
  listAssistantConversations,
  loadAssistantConversation,
  parseSseText,
  readJson,
  saveKey,
  sendTurn,
  turnRequest,
  turnsRoute
} from './helpers/aiStack.mjs';

const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { resolveModelProfile, validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
const { aiRuntimeLoad } = await import('../src/server/ai/aiRuntime.js');
const { activeAssistantGenerationCountForTests } = await import('../src/server/ai/assistant/assistantGenerations.js');
const { assistantStreamResponse, assistantStreamErrorPayload } = await import('../src/server/ai/assistant/assistantStreamResponse.js');
const { ASSISTANT_PROTOCOL_HEADER, ASSISTANT_PROTOCOL_VERSION, ASSISTANT_TIMING, ASSISTANT_MAX_NO_PROGRESS_MS, assistantGenerationStallMs } = await import('../src/domain/ai/assistantContract.js');
const { parseAiConfig } = await import('../src/server/ai/aiConfig.js');

const REGISTRY = validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY).registry;
const MODEL_NAMES = [...REGISTRY.models.keys()];

test("sunucu duraklama süresi sağlayıcı ayarını izler; istemci ilerlemesi bütün son süreleri kapsar", () => {
  for (const [queue, first, idle] of [[20000, 60000, 45000], [120000, 600000, 1000], [100, 1000, 600000], [100, 1000, 1000]]) {
    const config = parseAiConfig({ MERGEN_ROTA_AI_ENABLED: 'true', MERGEN_ROTA_AI_BASE_URL: 'https://fixture.invalid/v1', MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY,
      MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS: String(queue), MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: String(first), MERGEN_ROTA_AI_PROVIDER_IDLE_TIMEOUT_MS: String(idle) });
    assert.equal(config.available, true, JSON.stringify(config.issues));
    assert.equal(assistantGenerationStallMs(config), ASSISTANT_TIMING.setupMs + queue + Math.max(first, idle));
    const terminal = assistantGenerationStallMs(config) + ASSISTANT_TIMING.progressEventMs + ASSISTANT_TIMING.tickerMs + ASSISTANT_TIMING.stallGraceMs;
    assert.ok(ASSISTANT_MAX_NO_PROGRESS_MS >= terminal + ASSISTANT_TIMING.marginMs);
  }
  assert.ok(assistantGenerationStallMs({ queueTimeoutMs: 100, providerProgress: { firstEventMs: 1000, idleMs: 1000 } }) < 90000,
    'küçük sağlayıcı sınırı gereksiz uzun sabit gözcüye dönüşmez');
});
const CROSS_SITE = [
  { origin: 'https://kardes.example.internal' },
  { 'sec-fetch-site': 'same-site' },
  { 'sec-fetch-site': 'cross-site', origin: 'https://baska.example' }
];

function assertNoLeak(text, extra = []) {
  for (const secret of [DEFAULT_KEY, PERSONAL_KEY_A, MASTER_KEY, '127.0.0.1:9', 'Authorization', 'Bearer', 'ÖNEMLİ SINIR', ...MODEL_NAMES, ...extra]) {
    assert.equal(text.includes(secret), false, `yanıt sızdırmamalı: ${secret}`);
  }
}

async function tempRegistry(t, document) {
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-assistant-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify(document), 'utf8');
  return file;
}

async function until(predicate, rounds = 400) {
  for (let round = 0; round < rounds && !predicate(); round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(predicate(), 'beklenen durum oluşmadı');
}

function rawTurn(body, headers = {}) {
  return turnsRoute.POST(new Request('http://localhost/api/mergen-rota/ai/assistant/turns', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body
  })).then(readJson);
}

/* ── Kimlik ve aynı kaynak ────────────────────────────────── */

test('oturumu olmayan çağıran hiçbir Rota AI ucuna erişemez; yapay zekâ kapalıyken de yanıt aynıdır', async (t) => {
  const { db, provider, setEnv } = createAiStack(t, { env: { MERGEN_ROTA_DEV_SICIL: null } });
  const conversationId = randomUUID();
  const calls = () => [
    assistantReadiness(),
    listAssistantConversations(),
    loadAssistantConversation(conversationId),
    deleteAssistantConversation(conversationId),
    sendTurn({ turnId: randomUUID(), message: 'Merhaba' })
  ];
  for (const response of await Promise.all(calls())) {
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'UNAUTHORIZED');
    assertNoLeak(response.text);
  }
  setEnv({ MERGEN_ROTA_AI_ENABLED: 'false' });
  for (const response of await Promise.all(calls())) assert.equal(response.status, 401);
  assert.equal(provider.calls.length, 0);
  assert.equal(db.aiConversations.length, 0);
});

test('tur ve silme yalnızca aynı kaynaktan kabul edilir; ters vekilin iletilen başlıklarıyla aynı kaynak geçerlidir', async (t) => {
  const { db, provider } = createAiStack(t);
  const { body } = await sendTurn({ turnId: randomUUID(), message: 'Kalıcı konuşma' }).then((result) => ({ body: result }));
  const conversationId = body.events[0].data.conversation.id;
  for (const headers of CROSS_SITE) {
    const turn = await sendTurn({ turnId: randomUUID(), message: 'Başka siteden' }, { headers });
    const removed = await deleteAssistantConversation(conversationId, { headers });
    for (const response of [turn, removed]) {
      assert.equal(response.status, 403, JSON.stringify(headers));
      assert.equal(response.body.error.code, 'FORBIDDEN');
    }
  }
  assert.equal(provider.calls.length, 1);
  assert.equal(db.aiConversations.length, 1);

  // /bilge gibi ön ekli yayında Nginx özgün ana makineyi ve şemayı iletir; koruma gevşetilmeden aynı kaynak tanınır.
  const proxied = {
    origin: 'https://rota.example.internal',
    'sec-fetch-site': 'same-origin',
    'x-forwarded-host': 'rota.example.internal',
    'x-forwarded-proto': 'https'
  };
  const accepted = await sendTurn({ turnId: randomUUID(), message: 'Vekil arkasından' }, { headers: proxied });
  assert.equal(accepted.status, 200);
  const wrongProto = await sendTurn({ turnId: randomUUID(), message: 'Şema uyuşmuyor' }, { headers: { ...proxied, 'x-forwarded-proto': 'http' } });
  assert.equal(wrongProto.status, 403);
  const wrongHost = await sendTurn({ turnId: randomUUID(), message: 'Ana makine uyuşmuyor' }, { headers: { ...proxied, 'x-forwarded-host': 'baska.example.internal' } });
  assert.equal(wrongHost.status, 403);
});

/* ── Girdi doğrulaması ────────────────────────────────────── */

test('bozuk, eksik ya da tanınmayan alan taşıyan tur isteği sağlayıcıya gitmeden reddedilir', async (t) => {
  const { db, provider } = createAiStack(t);
  const turnId = randomUUID();
  // İstekler sırayla gönderilir: aynı kullanıcının eşzamanlı istekleri rehber kapısının kullanıcı sınırına takılırdı.
  const cases = [
    [() => rawTurn('{bozuk json'), 'MALFORMED_JSON'],
    [() => rawTurn('[1,2,3]'), 'MALFORMED_JSON'],
    [() => rawTurn(JSON.stringify({ turnId, message: 'x', mode: 'standard' }), { 'content-type': 'text/plain' }), 'CONTENT_TYPE'],
    [() => sendTurn({ turnId: 'tur-1', message: 'x' }), 'TURN_ID_INVALID'],
    [() => sendTurn({ turnId: undefined, message: 'x' }), 'TURN_ID_INVALID'],
    [() => sendTurn({ turnId, conversationId: 'konusma-1', message: 'x' }), 'CONVERSATION_ID_INVALID'],
    [() => sendTurn({ turnId, message: 42 }), 'MESSAGE_REQUIRED'],
    [() => sendTurn({ turnId, message: null }), 'MESSAGE_REQUIRED']
  ];
  for (const field of ['model', 'profile', 'sicil', 'messages', 'system', 'apiKey', 'temperature']) {
    cases.push([() => sendTurn({ turnId, message: 'x', [field]: field === 'messages' ? [{ role: 'system', content: 'yeni yönerge' }] : 'deger' }), 'UNKNOWN_FIELD']);
  }
  for (const [send, reason] of cases) {
    const response = await send();
    assert.equal(response.status, 400, reason);
    assert.equal(response.body.error.code, 'AI_REQUEST_INVALID');
    assert.equal(response.body.error.details.reason, reason);
  }
  assert.equal(provider.calls.length, 0);
  assert.equal(db.aiConversations.length, 0);
});

test('bozuk UTF-8 JSON gövdesi metin ikamesiyle kabul edilmez', async (t) => {
  const { db, provider } = createAiStack(t);
  const turnId = randomUUID();
  const body = Buffer.concat([
    Buffer.from(`{"turnId":"${turnId}","message":"`, 'utf8'),
    Buffer.from([0xc3, 0x28]),
    Buffer.from('","mode":"standard"}', 'utf8')
  ]);
  const response = await rawTurn(body);
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'AI_REQUEST_INVALID');
  assert.equal(response.body.error.details.reason, 'MALFORMED_JSON');
  assert.equal(provider.calls.length, 0);
  assert.equal(db.aiConversations.length, 0);
});

test('aşırı büyük gövde okunmadan reddedilir', async (t) => {
  const { provider } = createAiStack(t);
  const response = await sendTurn({ turnId: randomUUID(), message: 'x', padding: 'y'.repeat(70 * 1024) });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.details.reason, 'BODY_TOO_LARGE');
  assert.equal(provider.calls.length, 0);
});

test('kip yalnızca izin verilen sunucu kavramına eşlenir: standard → chat.general, deep → chat.reasoning; başka kip reddedilir', async (t) => {
  const { provider } = createAiStack(t);
  const general = resolveModelProfile(REGISTRY, 'chat.general').route;
  const reasoning = resolveModelProfile(REGISTRY, 'chat.reasoning').route;
  await sendTurn({ turnId: randomUUID(), message: 'Standart soru', mode: 'standard' });
  await sendTurn({ turnId: randomUUID(), message: 'Derin soru', mode: 'deep' });
  assert.deepEqual(provider.calls.map((call) => [call.model, call.maxOutputTokens]), [
    [general.model, general.maxOutputTokens],
    [reasoning.model, reasoning.maxOutputTokens]
  ]);
  for (const mode of ['tools', 'chat.tools', 'chat.general', 'fast', '', null]) {
    const response = await sendTurn({ turnId: randomUUID(), message: 'x', mode });
    assert.equal(response.status, 400, String(mode));
    assert.equal(response.body.error.details.reason, 'MODE_UNSUPPORTED');
  }
  assert.equal(provider.calls.length, 2);
});

test('kurulumda kapalı olan derin düşünme kipi seçilemez; hazırlık durumu bunu bildirir', async (t) => {
  const document = {
    ...DEFAULT_AI_MODEL_REGISTRY,
    profiles: { ...DEFAULT_AI_MODEL_REGISTRY.profiles, 'chat.reasoning': { ...DEFAULT_AI_MODEL_REGISTRY.profiles['chat.reasoning'], enabled: false } }
  };
  const file = await tempRegistry(t, document);
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  const readiness = await assistantReadiness();
  assert.equal(readiness.body.assistant.available, true);
  assert.deepEqual(readiness.body.assistant.modes.map((mode) => [mode.id, mode.available]), [['standard', true], ['deep', false]]);
  const deep = await sendTurn({ turnId: randomUUID(), message: 'Derin', mode: 'deep' });
  assert.equal(deep.body.error.code, 'AI_CONFIGURATION_ERROR');
  assert.equal(deep.body.error.details.reason, 'MODE_UNAVAILABLE');
  assert.equal(provider.calls.length, 0);
});

/* ── Hazırlık durumu ─────────────────────────────────────── */

test('hazırlık durumu kullanılabilirliği ve kipleri bildirir; yapılandırma değeri, adres, anahtar ya da model adı taşımaz', async (t) => {
  const { setEnv } = createAiStack(t);
  const ready = await assistantReadiness();
  assert.equal(ready.status, 200);
  assert.equal(ready.headers.get('cache-control'), 'no-store');
  assert.deepEqual(ready.body.assistant, {
    available: true,
    reason: null,
    credentialSource: 'default',
    modes: [{ id: 'standard', label: 'Standart', available: true }, { id: 'deep', label: 'Derin düşünme', available: true }],
    limits: { maxMessageChars: 8000, maxConversationMessages: 100 },
    speech: { available: true, timeoutMs: 180_000 }
  });
  assertNoLeak(ready.text);
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await assistantReadiness()).body.assistant.credentialSource, 'personal');

  setEnv({ MERGEN_ROTA_AI_DEFAULT_API_KEY: null });
  const { removeKey } = await import('./helpers/aiStack.mjs');
  await removeKey();
  const missing = await assistantReadiness();
  assert.deepEqual([missing.body.assistant.available, missing.body.assistant.reason], [false, 'AI_KEY_MISSING']);
  setEnv({ MERGEN_ROTA_AI_ENABLED: 'false' });
  const disabled = await assistantReadiness();
  assert.deepEqual([disabled.body.assistant.available, disabled.body.assistant.reason], [false, 'AI_DISABLED']);
  assertNoLeak(disabled.text);
});

/* ── Akış protokolü ───────────────────────────────────────── */

test('akış başlıkları önbelleğe alınmayı ve ara bellekte bekletilmeyi engeller; protokol sürümü bildirilir', async (t) => {
  createAiStack(t);
  const result = await sendTurn({ turnId: randomUUID(), message: 'Başlıklar' });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.match(result.headers.get('cache-control'), /no-cache/);
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.match(result.headers.get('cache-control'), /no-transform/);
  assert.equal(result.headers.get('x-accel-buffering'), 'no');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(result.headers.get(ASSISTANT_PROTOCOL_HEADER), String(ASSISTANT_PROTOCOL_VERSION));
});

test('olay sırası ve biçimi: accepted → status → delta… → done; sonlandırıcı tektir ve yanıt metni done içinde yinelenmez', async (t) => {
  const { provider } = createAiStack(t);
  provider.enqueue({ type: 'stream', chunks: ['Bir', 'iki', 'üç'] });
  const turnId = randomUUID();
  const result = await sendTurn({ turnId, message: 'Olaylar' });
  assert.deepEqual(result.events.map((event) => event.event), ['accepted', 'status', 'delta', 'delta', 'delta', 'done']);
  const [acceptedEvent, status] = result.events;
  assert.deepEqual(Object.keys(acceptedEvent.data).sort(), ['context', 'conversation', 'mode', 'replay', 'userMessage', 'v']);
  assert.equal(acceptedEvent.data.v, ASSISTANT_PROTOCOL_VERSION);
  assert.equal(acceptedEvent.data.mode, 'standard');
  assert.equal(acceptedEvent.data.replay, false);
  assert.deepEqual(Object.keys(acceptedEvent.data.conversation).sort(), ['createdAt', 'id', 'messageCount', 'title', 'updatedAt']);
  assert.equal(acceptedEvent.data.userMessage.content, 'Olaylar');
  assert.equal(acceptedEvent.data.userMessage.turnId, turnId);
  assert.deepEqual(status.data, { phase: 'generating' });
  assert.deepEqual(result.events.filter((event) => event.event === 'delta').map((event) => event.data), [{ text: 'Bir' }, { text: 'iki' }, { text: 'üç' }]);
  const done = result.events.at(-1).data;
  assert.equal(done.replayed, false);
  assert.equal('content' in done.assistantMessage, false);
  assert.equal(done.assistantMessage.length, 'Birikiüç'.length);
  assert.equal(done.assistantMessage.role, 'assistant');
  assert.equal(done.conversation.messageCount, 2);
});

test('derin düşünme evresi bildirilir ama akıl yürütme metni hiçbir olaya girmez', async (t) => {
  const { provider } = createAiStack(t);
  provider.enqueue({ type: 'stream', reasoning: 2, chunks: ['Sonuç'] });
  const result = await sendTurn({ turnId: randomUUID(), message: 'Derin soru', mode: 'deep' });
  assert.deepEqual(result.events.filter((event) => event.event === 'status').map((event) => event.data.phase), ['generating', 'thinking']);
  assert.equal(result.events.filter((event) => event.event === 'delta').map((event) => event.data.text).join(''), 'Sonuç');
});

test('akış ortasında kesilen yanıt tek bir sonlandırıcı hata olayıyla biter ve kısmi olduğu bildirilir; yanıt yazılmaz', async (t) => {
  const { db, provider } = createAiStack(t);
  provider.enqueue({ type: 'interrupt', chunks: ['yarım '] });
  const result = await sendTurn({ turnId: randomUUID(), message: 'Kesilecek' });
  assert.deepEqual(result.events.map((event) => event.event), ['accepted', 'status', 'delta', 'error']);
  assert.deepEqual(result.events.at(-1).data, {
    code: 'AI_PROVIDER_UNAVAILABLE',
    message: 'Yapay zekâ yanıtı tamamlanmadan bağlantı kesildi.',
    reason: 'STREAM_INTERRUPTED',
    retryable: true,
    retryAfterMs: null,
    // Anahtar kaynağı yalnızca anahtarla ilgili hatalarda taşınır (Phase 1 sözleşmesi).
    credentialSource: null,
    partial: true
  });
  assert.deepEqual(db.aiConversationMessages.map((row) => row.Role), ['user']);
});

test('başlamadan başarısız olan üretim hata olayıyla biter: oran sınırı bekleme süresini, reddedilen kişisel anahtar kaynağını taşır', async (t) => {
  const { provider } = createAiStack(t);
  provider.enqueue({ type: 'status', status: 429, retryAfter: '12' });
  const limited = await sendTurn({ turnId: randomUUID(), message: 'Sınır' });
  const limitedError = limited.events.at(-1);
  assert.equal(limitedError.event, 'error');
  assert.equal(limitedError.data.code, 'AI_RATE_LIMITED');
  assert.equal(limitedError.data.retryAfterMs, 12000);
  assert.equal(limitedError.data.partial, false);

  await saveKey(PERSONAL_KEY_A);
  provider.enqueue({ type: 'status', status: 401 }, { type: 'stream' });
  const rejected = await sendTurn({ turnId: randomUUID(), message: 'Kişisel anahtar' });
  assert.equal(rejected.events.at(-1).data.code, 'AI_KEY_INVALID');
  assert.equal(rejected.events.at(-1).data.credentialSource, 'personal');
  // Birinci çağrı kurumsal anahtarla (oran sınırı), ikincisi kişisel anahtarla; kurumsal anahtara geri düşen üçüncü çağrı yoktur.
  assert.deepEqual(provider.calls.map((call) => call.apiKey), [DEFAULT_KEY, PERSONAL_KEY_A]);
});

test('istemci bağlantıyı kesince üretim sağlayıcıya kadar iptal edilir, kapasite ve üretim hakkı bırakılır, yanıt yazılmaz', async (t) => {
  const { db, provider } = createAiStack(t);
  provider.enqueue({ type: 'deferred-stream' });
  const controller = new AbortController();
  const response = await turnsRoute.POST(turnRequest({ turnId: randomUUID(), message: 'İptal', mode: 'standard', conversationId: null }, { signal: controller.signal }));
  const reader = response.body.getReader();
  await reader.read();
  await provider.waitForActive(1);
  provider.calls[0].emit('başladı');
  assert.equal(aiRuntimeLoad().active, 1);
  controller.abort();
  await reader.cancel();
  await until(() => aiRuntimeLoad().active === 0 && activeAssistantGenerationCountForTests() === 0);
  assert.equal(provider.calls[0].aborted, true);
  assert.deepEqual(db.aiConversationMessages.map((row) => row.Role), ['user']);
});

test('hiçbir akış olayı anahtar, sağlayıcı adresi, model adı, sistem yönergesi ya da akıl yürütme metni taşımaz', async (t) => {
  const { provider } = createAiStack(t);
  provider.enqueue({ type: 'stream', reasoning: 1, chunks: ['Güvenli yanıt'] }, { type: 'status', status: 401 });
  await saveKey(PERSONAL_KEY_A);
  const ok = await sendTurn({ turnId: randomUUID(), message: 'Güvenlik', mode: 'deep' });
  const failed = await sendTurn({ turnId: randomUUID(), message: 'Hata' });
  const list = await listAssistantConversations();
  const loaded = await loadAssistantConversation(ok.events[0].data.conversation.id);
  for (const text of [ok.text, failed.text, list.text, loaded.text]) assertNoLeak(text);
});

/* ── Akış yanıtının iç işleyişi ───────────────────────────── */

function fakeTurn(overrides = {}) {
  let released = 0;
  const claim = { signal: new AbortController().signal, release: () => { released += 1; } };
  return {
    turn: {
      claim,
      mode: 'standard',
      conversation: { id: randomUUID(), title: 'Deneme', createdAt: 'x', updatedAt: 'x', messageCount: 1 },
      userMessage: { id: randomUUID(), sequence: 1, role: 'user', content: 'Soru', turnId: randomUUID(), replyToId: null, mode: null, finishReason: null, createdAt: 'x' },
      replay: null,
      context: { trimmed: false, omittedMessages: 0 },
      ...overrides
    },
    released: () => released
  };
}

test('ilk metni bekleyen yavaş modelde bağlantı canlı tutulur; canlı tutma veri değil yorumdur ve akış bitince durur', async (t) => {
  // Canlı tutma zamanlayıcısı süreci ayakta tutmaz (unref); gerçek sunucuda HTTP soketi tutar, testte bu zamanlayıcı.
  const hold = setInterval(() => {}, 1000);
  t.after(() => clearInterval(hold));
  const { turn, released } = fakeTurn();
  let finish;
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5,
    generate: async (_turn, { onText }) => {
      await new Promise((resolve) => { finish = resolve; });
      await onText('Geç gelen yanıt');
      return { conversation: turn.conversation, answer: { id: randomUUID(), sequence: 2, role: 'assistant', content: 'Geç gelen yanıt', turnId: null, replyToId: turn.userMessage.id, mode: 'standard', finishReason: 'stop', createdAt: 'x' } };
    }
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while ((text.match(/: keepalive/g) || []).length < 2) text += decoder.decode((await reader.read()).value, { stream: true });
  finish();
  for (let step = await reader.read(); !step.done; step = await reader.read()) text += decoder.decode(step.value, { stream: true });
  const parsed = parseSseText(text);
  assert.ok(parsed.comments >= 2);
  assert.deepEqual(parsed.events.map((event) => event.event), ['accepted', 'delta', 'done']);
  assert.equal(released(), 1, 'üretim hakkı tam bir kez bırakılır');
  const settled = text.length;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(text.length, settled);
});

const finalAnswer = (turn, content = 'Yanıt') => ({ conversation: turn.conversation,
  answer: { id: randomUUID(), sequence: 2, role: 'assistant', content, turnId: null, replyToId: turn.userMessage.id, mode: 'standard', finishReason: 'stop', createdAt: 'x' } });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Akışın zamanlayıcıları süreci ayakta tutmaz (unref); gerçek sunucuda HTTP soketi tutar, testte bu zamanlayıcı.
const holdLoop = (t) => {
  const hold = setInterval(() => {}, 1000);
  t.after(() => clearInterval(hold));
};

/* ── Canlılık: taşıma canlı tutması üretim ilerlemesi değildir ── */

test('canlı tutma ilerleme sayılmaz: ilerlemeyen üretim sınırda kesilir, tek hata olayı gelir ve üretim hakkı bir kez bırakılır', async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  let observed = null;
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 60, graceMs: 200,
    // Sinyale uyan ama hiç ilerlemeyen üretim (takılan sağlayıcı ya da araç).
    generate: (_turn, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      observed = signal.reason;
      reject(signal.reason);
    }, { once: true }))
  });
  const text = await response.text();
  const parsed = parseSseText(text);
  assert.ok(parsed.comments >= 2, 'canlı tutma yorumları akmaya devam etti');
  assert.deepEqual(parsed.events.map((event) => event.event), ['accepted', 'error']);
  assert.equal(parsed.events[1].data.code, 'AI_TIMEOUT');
  assert.equal(parsed.events[1].data.reason, 'GENERATION_STALLED');
  assert.equal(observed?.details?.reason, 'GENERATION_STALLED', 'üretim kesildi');
  assert.equal(released(), 1);
});

test('sinyale uymayan üretim bekleme süresi sonunda zorla bitirilir; geç gelen sonuç ikinci olay ya da ikinci bırakma üretmez', async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  let finish;
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 30, graceMs: 30,
    generate: () => new Promise((resolve) => { finish = resolve; })
  });
  const parsed = parseSseText(await response.text());
  assert.deepEqual(parsed.events.map((event) => event.event), ['accepted', 'error']);
  assert.equal(parsed.events[1].data.reason, 'GENERATION_STALLED');
  assert.equal(released(), 1, 'hak, takılan üretim sürerken bırakıldı');
  finish(finalAnswer(turn));
  await pause(10);
  assert.equal(released(), 1);
});

test('hiç bitmeyen ve iptali yok sayan üretim zorla kapanınca gözcü kaynakları bırakılır', { timeout: 2000 }, async (t) => {
  holdLoop(t);
  const active = new Set();
  const schedule = globalThis.setInterval;
  const clear = globalThis.clearInterval;
  t.mock.method(globalThis, 'setInterval', (...args) => {
    const timer = schedule(...args);
    active.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    active.delete(timer);
    return clear(timer);
  });
  // Başarısız beklenti de gerçek zamanlayıcı bırakmaz.
  t.after(() => { for (const timer of active) clear(timer); });
  const { turn, released } = fakeTurn();
  let generationSignal;
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 20, graceMs: 20,
    generate: (_turn, { signal }) => {
      generationSignal = signal;
      return new Promise(() => {});
    }
  });
  assert.equal(active.size, 1);
  assert.equal(getEventListeners(generationSignal, 'abort').length, 1);
  const events = parseSseText(await response.text()).events;
  assert.deepEqual(events.map((event) => event.event), ['accepted', 'error']);
  assert.equal(events.at(-1).data.reason, 'GENERATION_STALLED');
  assert.equal(generationSignal.aborted, true);
  assert.equal(released(), 1);
  assert.equal(active.size, 0, 'sağlayıcı dönmeden gözcü aralığı temizlenir');
  assert.equal(getEventListeners(generationSignal, 'abort').length, 0);
});

// İlerleme adımlarını işlemci yükünden bağımsız olarak gözcüyle aynı saatte yürüt.
function generationClock(t) {
  let saat = 0;
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.mock.method(performance, 'now', () => saat);
  return async (count, ms) => {
    for (let index = 0; index < count; index += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      saat += ms;
      t.mock.timers.tick(ms);
    }
    await new Promise((resolve) => setImmediate(resolve));
  };
}

test('gerçek ilerleme uzun üretimi canlı tutar ve seyreltilmiş progress olaylarıyla bildirilir', async (t) => {
  const advance = generationClock(t);
  const { turn, released } = fakeTurn();
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 50, progressEventMs: 40,
    generate: async (_turn, { onProgress, onText }) => {
      for (let index = 0; index < 20; index += 1) {
        await pause(8);
        onProgress();
      }
      await onText('Uzun düşünmenin yanıtı');
      return finalAnswer(turn, 'Uzun düşünmenin yanıtı');
    }
  });
  const reading = response.text();
  await advance(20, 8);
  const events = parseSseText(await reading).events.map((event) => event.event);
  assert.equal(events.at(-1), 'done', 'ilerleyen üretim kesilmedi');
  const progress = events.filter((event) => event === 'progress').length;
  assert.ok(progress >= 1 && progress <= 6, `ilerleme olayları seyreltilir (${progress})`);
  assert.equal(released(), 1);
});

test('üretim gözcüsü yalnızca üretimi korur: üretimden sonraki yavaş yazım ve açıklama doğrulanmış yanıtı kesmez', async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 30, graceMs: 30,
    generate: async (_turn, { onGenerated, onDelivery }) => {
      onGenerated?.();
      // Yazım ve teslim öncesi erişim denetimi üretim gözcüsünün sınırından uzun sürer (kendi bütçeleri içinde).
      await pause(120);
      return onDelivery(async () => {
        await pause(120);
        return { ...finalAnswer(turn, 'Kayıtlı yanıt'), contentAuthoritative: true };
      });
    }
  });
  const events = parseSseText(await response.text()).events;
  assert.deepEqual(events.map((event) => event.event), ['accepted', 'delta', 'done']);
  assert.equal(events[1].data.text, 'Kayıtlı yanıt');
  assert.equal(released(), 1);
});

test('uzlaştırılan yanıt gösterilmiş taslağın yerini alır: revise ardından tek yetkili metin ve tek done gelir', async (t) => {
  holdLoop(t);
  const { createAssistantStreamDecoder } = await import('../src/features/ai/assistant/assistantClient.js');
  const stamp = '2026-10-13T10:00:00.000Z';
  const { turn: base } = fakeTurn();
  const { db } = createAiStack(t);
  const { turn, released } = fakeTurn({ sicil: 900001, conversation: { ...base.conversation, createdAt: stamp, updatedAt: stamp } });
  db.aiConversations.push({ ConversationId: turn.conversation.id, OwnerSicil: turn.sicil, Title: turn.conversation.title });
  db.aiConversationMessages.push({ MessageId: turn.userMessage.id, ConversationId: turn.conversation.id, Sequence: 1, Role: 'user' });
  const draft = 'T'.repeat(30);
  const stored = 'K'.repeat(30);
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 1000, stallMs: 1000,
    generate: async (_turn, { onText, onGenerated }) => {
      await onText(draft);
      onGenerated?.();
      // Aynı turun yanıtını başka bir yazıcı kaydetmişti: kayıtlı (yetkili) yanıt döner.
      const result = finalAnswer(turn, stored);
      db.aiConversationMessages.push({ MessageId: result.answer.id, ConversationId: turn.conversation.id, Sequence: 2, Role: 'assistant' });
      return { ...result, answer: { ...result.answer, finishReason: 'general', createdAt: stamp }, reconciled: true };
    }
  });
  const text = await response.text();
  assert.deepEqual(parseSseText(text).events.map((event) => event.event), ['accepted', 'delta', 'revise', 'delta', 'done']);
  // Taslak ve kayıtlı yanıt ayrı ayrı sınırın içindedir; birleşimleri sınırı aşar ama istemci taslağı siler.
  const decoder = createAssistantStreamDecoder({ maxAnswerChars: 40 });
  const shown = { answer: '' };
  for (const event of decoder.push(text)) {
    if (event.type === 'revise') shown.answer = '';
    if (event.type === 'delta') shown.answer += event.data.text;
  }
  assert.equal(decoder.end()?.type, 'done');
  assert.equal(shown.answer, stored);
  assert.equal(released(), 1);
});

test('okumayan istemci turu tutamaz: teslim beklemesi sınırlıdır, üretim kesilir ve hak bırakılır', async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  let failure = null;
  const response = assistantStreamResponse(turn, {
    keepaliveMs: 5, stallMs: 1000, graceMs: 30, deliveryTimeoutMs: 40,
    generate: async (_turn, { onText }) => {
      try {
        for (let index = 0; ; index += 1) await onText(`parça ${index} `.repeat(64));
      } catch (error) {
        failure = error;
        throw error;
      }
    }
  });
  for (let waited = 0; released() === 0 && waited < 2000; waited += 10) await pause(10);
  assert.equal(released(), 1, 'hak okunmayan akışa rağmen bırakıldı');
  assert.equal(failure?.details?.reason, 'DELIVERY_STALLED');
  await response.body.cancel();
});

test('beklenmeyen iç hata genel iletiyle bildirilir; hata ayrıntısı akışa taşınmaz', async (t) => {
  const logs = captureConsole(t);
  const { turn, released } = fakeTurn();
  const response = assistantStreamResponse(turn, {
    generate: async () => { throw new Error('SELECT gizli FROM iç_tablo — beklenmeyen'); }
  });
  const parsed = parseSseText(await response.text());
  const error = parsed.events.at(-1);
  assert.equal(error.event, 'error');
  assert.equal(error.data.code, 'AI_INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(parsed.events), /SELECT|iç_tablo/);
  assert.equal(released(), 1);
  const turnLogs = logs.filter((line) => line.includes('ai.assistant.turn') && line.includes('AI_INTERNAL_ERROR'));
  assert.equal(turnLogs.length, 1, 'beklenmeyen hata işletim günlüğüne yalnızca bir kez yazılır');
  assert.equal(assistantStreamErrorPayload(new Error('x')).retryable, false);
});

test('kayıtlı yanıtın yeniden oynatılması modele gitmez ve tek parça metin olarak gelir', async () => {
  const answer = { id: randomUUID(), sequence: 2, role: 'assistant', content: 'Kayıtlı yanıt', turnId: null, replyToId: randomUUID(), mode: 'standard', finishReason: 'stop', createdAt: 'x' };
  const { turn } = fakeTurn({ replay: answer });
  let generated = false;
  const response = assistantStreamResponse(turn, { generate: async () => { generated = true; } });
  const parsed = parseSseText(await response.text());
  assert.deepEqual(parsed.events.map((event) => event.event), ['accepted', 'delta', 'done']);
  assert.equal(parsed.events[0].data.replay, true);
  assert.deepEqual(parsed.events[1].data, { text: 'Kayıtlı yanıt' });
  assert.equal(parsed.events[2].data.replayed, true);
  assert.equal(generated, false);
});

test('okunmayan akış (yavaş istemci) sunucuda sınırsız biriktirilmez: kuyruk dolunca üretim beklemeye alınır', async () => {
  const { turn } = fakeTurn();
  let produced = 0;
  let resumed = null;
  const response = assistantStreamResponse(turn, {
    generate: async (_turn, { onText }) => {
      for (let index = 0; index < 200; index += 1) {
        await onText(`parça ${index} `);
        produced += 1;
      }
      resumed = produced;
      return { conversation: turn.conversation, answer: { id: randomUUID(), sequence: 2, role: 'assistant', content: 'x', turnId: null, replyToId: turn.userMessage.id, mode: 'standard', finishReason: 'stop', createdAt: 'x' } };
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(produced < 200, `okunmayan akışta üretim beklemeli (üretilen ${produced})`);
  const parsed = parseSseText(await response.text());
  assert.equal(resumed, 200);
  assert.equal(parsed.events.filter((event) => event.event === 'delta').length, 200);
  assert.equal(parsed.events.at(-1).event, 'done');
});

test('konuşma okuma ve silme uçları kimlik biçimini doğrular', async (t) => {
  createAiStack(t);
  for (const response of [
    await readJson(await conversationRoute.GET(aiRequest('/assistant/conversations/../../etc'), { params: { conversationId: '../../etc' } })),
    await deleteAssistantConversation('not-a-guid')
  ]) {
    assert.equal(response.status, 400);
    assert.equal(response.body.error.details.reason, 'CONVERSATION_ID_INVALID');
  }
});

test('0017 eksikken hazırlık açık görünmez ve model çağrılmaz', async (t) => {
  const { provider } = createAiStack(t, { seed: { aiConversationSchemaMissing: true } });
  const result = await assistantReadiness();
  assert.equal(result.body.error.code, 'AI_CONFIGURATION_ERROR');
  assert.equal(result.body.error.details.reason, 'CONVERSATION_SCHEMA_MISSING');
  assert.equal(provider.calls.length, 0);
});

test('Standart kapalıyken kullanılabilir derin kip genel hazırlığı açar', async (t) => {
  const file = await tempRegistry(t, { ...DEFAULT_AI_MODEL_REGISTRY, profiles: {
    ...DEFAULT_AI_MODEL_REGISTRY.profiles,
    'chat.general': { ...DEFAULT_AI_MODEL_REGISTRY.profiles['chat.general'], enabled: false }
  } });
  createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  const result = await assistantReadiness();
  assert.equal(result.body.assistant.available, true);
  assert.deepEqual(result.body.assistant.modes.map((mode) => mode.available), [false, true]);
});


test('geri basınçta bekleyen parça üretim iptalinden sonra gönderilmez', async () => {
  const aborted = new AbortController();
  const { turn } = fakeTurn({ claim: { signal: aborted.signal, release() {} } });
  let produced = 0;
  const response = assistantStreamResponse(turn, { generate: async (_turn, { onText }) => {
    for (let index = 0; index < 40; index += 1) {
      await onText(`parça ${index}`);
      aborted.signal.throwIfAborted();
      produced += 1;
    }
  } });
  await new Promise((resolve) => setImmediate(resolve));
  const { QUEUE_HIGH_WATER_MARK } = await import('../src/server/ai/assistant/assistantStreamResponse.js');
  assert.ok(produced > 0 && produced < 40 && produced <= QUEUE_HIGH_WATER_MARK);
  const stalledAt = produced;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(produced, stalledAt);
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  aborted.abort(new AiError('AI_CANCELLED'));
  const parsed = parseSseText(await response.text());
  assert.equal(parsed.events.filter((event) => event.event === 'delta').length, stalledAt);
  assert.equal(parsed.events.at(-1).data.code, 'AI_CANCELLED');
});

test('akış sonrası kalıcılık hatası tur telemetrisine ve işletim günlüğüne girer', async (t) => {
  const { aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  const { ServerPersistenceError } = await import('../src/server/errors.js');
  resetAiTelemetryForTests();
  const logs = captureConsole(t);
  const { turn } = fakeTurn();
  const response = assistantStreamResponse(turn, { generate: async (_turn, { onText }) => {
    await onText('Gizli yanıt içeriği');
    throw new ServerPersistenceError('DATABASE_UNAVAILABLE', 'Veritabanı yok');
  } });
  assert.equal(response.status, 200);
  const events = parseSseText(await response.text()).events;
  assert.equal(events.at(-1).event, 'error');
  const turns = aiTelemetrySnapshot().assistantTurns;
  assert.equal(turns.completed, 0);
  assert.equal(turns.failed, 1);
  assert.equal(turns.lastFailure.code, 'DATABASE_UNAVAILABLE');
  assert.ok(logs.some((line) => line.includes('ai.assistant.turn') && line.includes('DATABASE_UNAVAILABLE')));
  assert.ok(logs.every((line) => !line.includes('Gizli yanıt içeriği')));
});

test('kayıtlı yanıtın yeniden oynatılması tur sayaçlarını artırmaz', async () => {
  const { aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  resetAiTelemetryForTests();
  const { turn } = fakeTurn();
  const replay = { id: randomUUID(), sequence: 2, role: 'assistant', content: 'Kayıtlı yanıt', turnId: null, replyToId: turn.userMessage.id, mode: 'standard', finishReason: 'stop', createdAt: 'x' };
  const response = assistantStreamResponse({ ...turn, replay });
  const events = parseSseText(await response.text()).events;
  assert.equal(events.at(-1).event, 'done');
  assert.equal(events.at(-1).data.replayed, true);
  const turns = aiTelemetrySnapshot().assistantTurns;
  assert.deepEqual([turns.completed, turns.failed, turns.cancelled], [0, 0, 0]);
});

test('turun sayılan sonucu teslim edilen sonlandırıcıdır: başarısız yeniden oynatma ve done sonrası kapanış başarısız tur sayılmaz', async (t) => {
  holdLoop(t);
  const { aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  resetAiTelemetryForTests();
  const { turn } = fakeTurn();
  const replay = { id: randomUUID(), sequence: 2, role: 'assistant', content: 'Kayıtlı yanıt', turnId: null, replyToId: turn.userMessage.id, mode: 'standard', finishReason: 'stop', createdAt: 'x' };
  // Yeniden oynatma teslim edilemedi (istemci bağlantıyı kesti): özgün tur zaten sayılmıştı.
  const stop = new AbortController();
  stop.abort(new AiError('AI_CANCELLED'));
  const failed = assistantStreamResponse({ ...turn, replay, claim: { ...turn.claim, signal: stop.signal } });
  assert.equal(parseSseText(await failed.text()).events.at(-1).event, 'error');
  let turns = aiTelemetrySnapshot().assistantTurns;
  assert.deepEqual([turns.completed, turns.failed, turns.cancelled], [0, 0, 0]);
  // done gönderildikten sonra (üretim dönmeden) istemci kapanırsa tur tamamlanmıştır.
  const { turn: live } = fakeTurn();
  let response;
  response = assistantStreamResponse(live, {
    generate: async (_turn, { onDelivery }) => {
      const result = await onDelivery(async () => ({ ...finalAnswer(live), contentAuthoritative: true }));
      await response.body.cancel();
      return result;
    }
  });
  for (let waited = 0; aiTelemetrySnapshot().assistantTurns.completed + aiTelemetrySnapshot().assistantTurns.cancelled === 0 && waited < 1000; waited += 10) await pause(10);
  turns = aiTelemetrySnapshot().assistantTurns;
  assert.deepEqual([turns.completed, turns.failed, turns.cancelled], [1, 0, 0]);
});

test('kullanıcıya özgü tur hatası (kişisel anahtar, istek) hizmet hatası sayılmaz; kurumsal anahtar reddi sayılır', async (t) => {
  const { aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  resetAiTelemetryForTests();
  const logs = captureConsole(t);
  const fail = async (error) => {
    const { turn } = fakeTurn();
    const response = assistantStreamResponse(turn, { generate: async () => { throw error; } });
    return parseSseText(await response.text()).events.at(-1);
  };
  for (const error of [
    new AiError('AI_KEY_INVALID', { details: { credentialSource: 'personal' } }),
    new AiError('AI_RATE_LIMITED', { details: { credentialSource: 'personal' } }),
    new AiError('AI_REQUEST_INVALID')
  ]) {
    assert.equal((await fail(error)).event, 'error');
  }
  let turns = aiTelemetrySnapshot().assistantTurns;
  assert.equal(turns.failed, 3, 'her sonuç sayılır');
  assert.equal(turns.lastFailure, null, 'kullanıcıya özgü hata sağlık uyarısı üretmez');
  assert.equal(logs.some((line) => line.includes('ai.assistant.turn')), false, 'kullanıcıya özgü hata sistem hatası olarak günlüğe yazılmaz');
  await fail(new AiError('AI_KEY_INVALID', { details: { credentialSource: 'default' } }));
  turns = aiTelemetrySnapshot().assistantTurns;
  assert.equal(turns.lastFailure.code, 'AI_KEY_INVALID');
  assert.ok(logs.some((line) => line.includes('ai.assistant.turn') && line.includes('AI_KEY_INVALID')));
});

test('kuyruğa girmeyen metin parçası yanıtı kısmi yapmaz', async () => {
  const { turn } = fakeTurn();
  const stop = new AbortController();
  const response = assistantStreamResponse({ ...turn, claim: { ...turn.claim, signal: stop.signal } }, {
    generate: async (_turn, { onText }) => {
      stop.abort();
      await onText('Gönderilemeyen metin');
      throw new (await import('../src/server/ai/aiErrors.js')).AiError('AI_CANCELLED');
    }
  });
  const events = parseSseText(await response.text()).events;
  assert.equal(events.some((event) => event.event === 'delta'), false);
  assert.equal(events.at(-1).data.partial, false);
});

test('ağ geçidinin kaydettiği tur hatası ikinci bir işletim olayı üretmez', async (t) => {
  const { recordAiRequest, aiTelemetrySnapshot, resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  resetAiTelemetryForTests();
  const logs = captureConsole(t);
  const error = new AiError('AI_TIMEOUT');
  recordAiRequest({ code: error.code, error, durationMs: 100 });
  const { turn } = fakeTurn();
  await assistantStreamResponse(turn, { generate: async () => { throw error; } }).text();
  assert.equal(logs.filter((line) => line.includes('ai.request')).length, 1);
  assert.equal(logs.filter((line) => line.includes('ai.assistant.turn')).length, 0);
  assert.equal(aiTelemetrySnapshot().assistantTurns.failed, 1);
});

test("teslim sınırı akışla değil her geri basınç bekleyişiyle başlar", async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  const response = assistantStreamResponse(turn, { keepaliveMs: 1000, stallMs: 1000, graceMs: 50, deliveryTimeoutMs: 150,
    generate: async (_turn, { onText, onProgress }) => {
      // Sınırdan uzun süren sağlıklı üretim; ardından okuyucu kısa süre geride kalır.
      for (let index = 0; index < 30; index += 1) { await pause(10); onProgress(); }
      for (let index = 0; index < 40; index += 1) await onText(`parça ${index} `);
      return finalAnswer(turn, 'tamam');
    } });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = decoder.decode((await reader.read()).value, { stream: true });
  await pause(360);
  for (let step = await reader.read(); !step.done; step = await reader.read()) text += decoder.decode(step.value, { stream: true });
  const events = parseSseText(text).events.map((event) => event.event);
  assert.equal(events.at(-1), 'done', text.slice(-300));
  assert.equal(events.includes('error'), false);
  assert.equal(released(), 1);
});

test("üretim duraklaması kısa olsa da teslim geri basıncının ayrı sınırlı saati vardır", async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  let failure;
  const response = assistantStreamResponse(turn, { keepaliveMs: 5, stallMs: 20, graceMs: 30, deliveryTimeoutMs: 80,
    generate: async (_turn, { onText }) => {
      try { for (let index = 0; ; index += 1) await onText(`parça ${index}`); }
      catch (error) { failure = error; throw error; }
    } });
  for (let index = 0; !released() && index < 100; index += 1) await pause(5);
  assert.equal(released(), 1);
  assert.equal(failure?.details?.reason, 'DELIVERY_STALLED');
  await response.body.cancel();
});

test("gizli ilerleme yavaş okuyucuya çerçeve yığmadan üretimi canlı tutar", async (t) => {
  const advance = generationClock(t);
  const { turn, released } = fakeTurn();
  const { QUEUE_HIGH_WATER_MARK } = await import('../src/server/ai/assistant/assistantStreamResponse.js');
  let produced = 0;
  let complete;
  const response = assistantStreamResponse(turn, { keepaliveMs: 5, stallMs: 30, progressEventMs: 1,
    generate: async (_turn, { onProgress }) => {
      for (let index = 0; index < QUEUE_HIGH_WATER_MARK * 4; index += 1) { await pause(2); onProgress(); produced += 1; }
      await new Promise((resolve) => { complete = resolve; });
      return finalAnswer(turn);
    } });
  await advance(QUEUE_HIGH_WATER_MARK * 4, 2);
  assert.equal(produced, QUEUE_HIGH_WATER_MARK * 4);
  assert.equal(released(), 0, 'görünmeyen ilerleme canlıdır');
  complete();
  const events = parseSseText(await response.text()).events;
  assert.ok(events.filter((event) => event.event === 'progress').length < QUEUE_HIGH_WATER_MARK);
  assert.equal(events.at(-1).event, 'done');
  assert.equal(released(), 1);
});

test("duraklama kararından sonra biten üretim DONE yayımlamaz", async (t) => {
  holdLoop(t);
  const { turn, released } = fakeTurn();
  const response = assistantStreamResponse(turn, { stallMs: 10, graceMs: 100, keepaliveMs: 5,
    generate: async (_turn, { signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return finalAnswer(turn);
    } });
  const events = parseSseText(await response.text()).events;
  assert.equal(events.some((event) => event.event === 'done'), false);
  assert.equal(events.at(-1).event, 'error');
  assert.equal(events.at(-1).data.reason, 'GENERATION_STALLED');
  assert.equal(released(), 1);
});

for (const source of ['general', 'rota']) test(`ACCEPTED sonrası silme hazır istem modele gönderilmeden yeniden doğrulanır (${source})`, async (t) => {
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' } });
  const { deleteConversation } = await import('../src/server/ai/assistant/conversationStore.js');
  const { getSqlPool } = await import('../src/server/db/pool.js');
  const { prepareAssistantTurn, generateAssistantAnswer } = await import('../src/server/ai/assistant/assistantService.js');
  const turn = await prepareAssistantTurn({ readBody: async () => ({ turnId: randomUUID(), message: 'private pending prompt', mode: 'standard', source }) });
  assert.equal(turn.grounded, source === 'rota');
  const response = assistantStreamResponse(turn, { generate: async (prepared, options) => {
    // Başka sunucu örneği bu sürecin sahiplik bildirimi olmadan silmeyi kaydeder.
    assert.equal((await deleteConversation(await getSqlPool(), prepared.sicil, { conversationId: prepared.conversation.id })).deleted, true);
    return generateAssistantAnswer(prepared, options);
  } });
  const events = parseSseText(await response.text()).events;
  assert.deepEqual(events.map((event) => event.event), ['accepted', 'error']);
  assert.equal(provider.calls.length, 0);
  assert.equal(provider.semanticCalls.length, 0);
  assert.equal(activeAssistantGenerationCountForTests(), 0);
});

test("üretim sırasında silme sonraki parça silinmiş içeriği açıklamadan taşımayı keser", async (t) => {
  const { db, provider } = createAiStack(t);
  const { deleteConversation } = await import('../src/server/ai/assistant/conversationStore.js');
  const { getSqlPool } = await import('../src/server/db/pool.js');
  provider.enqueue({ type: 'deferred-stream' });
  const response = await turnsRoute.POST(turnRequest({ turnId: randomUUID(), message: 'private prompt for deletion', mode: 'standard', source: 'general' }));
  const body = response.text();
  await provider.waitForActive(1);
  const conversationId = db.aiConversations[0].ConversationId;
  // Ortak kalıcı silme başka süreçten gelebilir.
  assert.equal((await deleteConversation(await getSqlPool(), 900001, { conversationId })).deleted, true);
  provider.calls[0].emit('secret derived from deleted prompt');
  provider.calls[0].complete();
  const text = await body, events = parseSseText(text).events;
  assert.equal(events.some((event) => event.event === 'delta'), false);
  assert.equal(events.at(-1).event, 'error');
  assert.equal(text.includes('secret derived from deleted prompt'), false);
  await until(() => aiRuntimeLoad().active === 0 && activeAssistantGenerationCountForTests() === 0);
  assert.equal(provider.calls[0].aborted, true);
  assert.deepEqual(db.aiConversationMessages, []);
});

for (const source of ['general', 'rota']) test(`kuyrukta silinen istem kabul verilince de taşımaya ulaşmaz (${source})`, async (t) => {
  const { db, provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true', MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '1', MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1' } });
  const { deleteConversation } = await import('../src/server/ai/assistant/conversationStore.js');
  const { getSqlPool } = await import('../src/server/db/pool.js');
  provider.enqueue({ type: 'deferred-stream' }, { type: 'stream', chunks: ['must not be generated'] });
  const first = await turnsRoute.POST(turnRequest({ turnId: randomUUID(), message: 'capacity holder', mode: 'standard', source: 'general' }));
  const firstBody = first.text();
  await provider.waitForActive(1);
  const queued = await turnsRoute.POST(turnRequest({ turnId: randomUUID(), message: 'queued private prompt', mode: 'standard', source }));
  const queuedBody = queued.text();
  await until(() => aiRuntimeLoad().queued === 1);
  const conversationId = db.aiConversations.at(-1).ConversationId;
  assert.equal((await deleteConversation(await getSqlPool(), 900001, { conversationId })).deleted, true);
  provider.calls[0].emit('holder response'); provider.calls[0].complete();
  await firstBody;
  const events = parseSseText(await queuedBody).events;
  assert.equal(provider.calls.length, 1, 'revalidate after queue/credential waits and before opening provider transport');
  assert.equal(provider.semanticCalls.length, 0);
  assert.equal(events.some((event) => event.event === 'delta'), false); assert.equal(events.at(-1).event, 'error');
  assert.equal(aiRuntimeLoad().active, 0); assert.equal(activeAssistantGenerationCountForTests(), 0);
});
