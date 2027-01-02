/**
 * Yapay zekâ · sınırlı eşzamanlılık, geri basınç, süre sınırı ve iptal.
 *
 * Kapasite her yolda (başarı, hata, süre aşımı, iptal) bırakılır; sıra
 * sınırlıdır; tek bir küresel kilit yoktur; iptal edilen ya da süresi dolan
 * isteğin geç gelen yanıtı uygulanmaz. Süre testleri duvar saatini beklemez:
 * zamanlayıcılar sahte saatle ilerletilir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeAiProvider } from './helpers/fakeAiProvider.mjs';
import { DEFAULT_KEY, PERSONAL_KEY_A } from './helpers/aiStack.mjs';

const { createAiAdmissionController } = await import('../src/server/ai/admissionController.js');
const { createAiDeadline, raceWithAbort, abortableDelay } = await import('../src/server/ai/aiDeadline.js');
const { createAiGateway } = await import('../src/server/ai/aiGateway.js');
const { parseAiConfig } = await import('../src/server/ai/aiConfig.js');
const { validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');

const MESSAGES = [{ role: 'user', content: 'Deneme isteği' }];
const REGISTRY = validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY).registry;

function limits(overrides = {}) {
  return { maxActive: 4, maxQueued: 4, maxActivePerUser: 2, maxQueuedPerUser: 2, ...overrides };
}

/** Sinyale eklenen ve kaldırılan dinleyicileri sayar. */
function countedSignal(controller = new AbortController()) {
  const { signal } = controller;
  const counts = { added: 0, removed: 0 };
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...args) => { counts.added += 1; return add(...args); };
  signal.removeEventListener = (...args) => { counts.removed += 1; return remove(...args); };
  return { controller, signal, counts };
}

function gatewayFor(t, { provider, env = {}, sicils = null, credential = { source: 'personal', apiKey: PERSONAL_KEY_A }, random = () => 0 } = {}) {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const config = parseAiConfig({
    MERGEN_ROTA_AI_ENABLED: 'true',
    MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
    MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY,
    ...env
  });
  assert.deepEqual(config.issues, []);
  const admission = createAiAdmissionController({ limits: config.limits });
  const queue = sicils ? [...sicils] : null;
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    loadRegistry: async () => REGISTRY,
    resolveCredential: async () => credential,
    currentSicil: async () => (queue ? queue.shift() : 900001),
    verifySicil: async () => {},
    random
  });
  const chat = (options = {}) => gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, ...options });
  return { gateway, admission, chat, config };
}

/* ── Kapasite denetimi ────────────────────────────────────── */

test('küresel sınır içinde farklı kullanıcılar birlikte yürür; sıra FIFO ile ve dolunca AI_BUSY ile çalışır', async () => {
  const admission = createAiAdmissionController({ limits: limits({ maxActive: 2, maxQueued: 2 }) });
  const a = await admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  const b = await admission.acquire({ userKey: 'b', modelKey: 'm', timeoutMs: 60000 });
  assert.equal(admission.status().active, 2);
  const order = [];
  const c = admission.acquire({ userKey: 'c', modelKey: 'm', timeoutMs: 60000 }).then((lease) => { order.push('c'); return lease; });
  const d = admission.acquire({ userKey: 'd', modelKey: 'm', timeoutMs: 60000 }).then((lease) => { order.push('d'); return lease; });
  assert.equal(admission.status().queued, 2);
  await assert.rejects(admission.acquire({ userKey: 'e', modelKey: 'm', timeoutMs: 60000 }), (error) => {
    assert.equal(error.code, 'AI_BUSY');
    assert.equal(error.status, 503);
    assert.equal(error.details.scope, 'global');
    assert.equal(error.retryAfterMs, 2000);
    return true;
  });
  a.release();
  const leaseC = await c;
  b.release();
  const leaseD = await d;
  assert.deepEqual(order, ['c', 'd']);
  assert.ok(leaseC.queueWaitMs >= 0);
  leaseC.release();
  leaseD.release();
  leaseD.release();
  assert.deepEqual({ active: admission.status().active, queued: admission.status().queued }, { active: 0, queued: 0 });
  assert.equal(admission.status().counters.rejectedBusy, 1);
});

test('kullanıcı sınırına takılan bekleyen, başka kullanıcının isteğini engellemez; kullanıcı sırası da sınırlıdır', async () => {
  const admission = createAiAdmissionController({ limits: limits({ maxActivePerUser: 1, maxQueuedPerUser: 1 }) });
  const first = await admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  const second = admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  await assert.rejects(admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 }), (error) => error.code === 'AI_BUSY' && error.details.scope === 'user');
  const other = await admission.acquire({ userKey: 'b', modelKey: 'm', timeoutMs: 60000 });
  assert.equal(admission.status().active, 2, 'B, A’nın bekleyeninin arkasında kalmaz');
  first.release();
  const secondLease = await second;
  secondLease.release();
  other.release();
  assert.equal(admission.status().active, 0);
});

test('model başına sınır yalnızca o modeli sıraya alır', async () => {
  const admission = createAiAdmissionController({ limits: limits() });
  const heavy = await admission.acquire({ userKey: 'a', modelKey: 'agir', modelLimit: 1, timeoutMs: 60000 });
  const heavyWaiting = admission.acquire({ userKey: 'b', modelKey: 'agir', modelLimit: 1, timeoutMs: 60000 });
  const light = await admission.acquire({ userKey: 'b', modelKey: 'hafif', modelLimit: 1, timeoutMs: 60000 });
  assert.deepEqual({ active: admission.status().active, queued: admission.status().queued }, { active: 2, queued: 1 });
  heavy.release();
  (await heavyWaiting).release();
  light.release();
  assert.equal(admission.status().active, 0);
});

test('sırada süresi dolan istek AI_QUEUE_TIMEOUT alır ve sıradan çıkar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const admission = createAiAdmissionController({ limits: limits({ maxActive: 1 }) });
  const holder = await admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  const waiting = admission.acquire({ userKey: 'b', modelKey: 'm', timeoutMs: 500 });
  t.mock.timers.tick(499);
  assert.equal(admission.status().queued, 1);
  t.mock.timers.tick(1);
  await assert.rejects(waiting, (error) => error.code === 'AI_QUEUE_TIMEOUT' && error.status === 503 && error.details.queueTimeoutMs === 500);
  assert.equal(admission.status().queued, 0);
  assert.equal(admission.status().counters.queueTimeouts, 1);
  holder.release();
  assert.equal(admission.status().active, 0);
});

test('sıradayken iptal edilen istek hemen çıkar ve dinleyici bırakılır; kabul edilen bekleyenin dinleyicisi de kaldırılır', async () => {
  const admission = createAiAdmissionController({ limits: limits({ maxActive: 1 }) });
  const holder = await admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  const cancelled = countedSignal();
  const waiting = admission.acquire({ userKey: 'b', modelKey: 'm', signal: cancelled.signal, timeoutMs: 60000 });
  cancelled.controller.abort();
  await assert.rejects(waiting, (error) => error.code === 'AI_CANCELLED' && error.status === 499);
  assert.equal(admission.status().queued, 0);
  assert.equal(cancelled.counts.removed, cancelled.counts.added);

  const admitted = countedSignal();
  const next = admission.acquire({ userKey: 'b', modelKey: 'm', signal: admitted.signal, timeoutMs: 60000 });
  holder.release();
  (await next).release();
  assert.equal(admitted.counts.removed, admitted.counts.added, 'kabul edilen bekleyenin dinleyicisi kalmaz');
  await assert.rejects(admission.acquire({ userKey: 'c', modelKey: 'm', signal: AbortSignal.abort(), timeoutMs: 60000 }), { code: 'AI_CANCELLED' });
  assert.equal(admission.status().active, 0);
});

/* ── Süre sınırı yardımcıları ─────────────────────────────── */

test('süre sınırı ile iptal ayrı kodlarla bildirilir; ilk neden korunur ve temizlik dinleyiciyi kaldırır', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const timed = createAiDeadline({ timeoutMs: 1000 });
  t.mock.timers.tick(1000);
  assert.equal(timed.failure().code, 'AI_TIMEOUT');
  assert.equal(timed.signal.reason.code, 'AI_TIMEOUT');
  timed.dispose();

  const parent = countedSignal();
  const cancelled = createAiDeadline({ timeoutMs: 1000, parentSignal: parent.signal });
  parent.controller.abort();
  t.mock.timers.tick(1000);
  assert.equal(cancelled.failure().code, 'AI_CANCELLED', 'ilk neden iptaldir');
  cancelled.dispose();
  assert.equal(parent.counts.removed, parent.counts.added);

  const quiet = countedSignal();
  const disposed = createAiDeadline({ timeoutMs: 1000, parentSignal: quiet.signal });
  disposed.dispose();
  t.mock.timers.tick(5000);
  assert.equal(disposed.failure(), null, 'bırakılan süre sınırı sonradan tetiklenmez');
  assert.equal(quiet.counts.removed, quiet.counts.added);

  const raced = countedSignal();
  assert.equal(await raceWithAbort(() => 'tamam', raced.signal), 'tamam');
  assert.equal(raced.counts.removed, raced.counts.added);
  const delayed = new AbortController();
  const waiting = abortableDelay(10000, delayed.signal);
  delayed.abort(new Error('iptal'));
  await assert.rejects(waiting, /iptal/);
});

/* ── Ağ geçidi: kapasite her yolda bırakılır ──────────────── */

test('izin verilen istekler gerçekten eşzamanlı yürür; küresel serileştirme yoktur', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred' }, { type: 'deferred' }, { type: 'deferred' });
  const { admission, chat } = gatewayFor(t, { provider, sicils: [900001, 900002, 900003] });
  const results = [chat(), chat(), chat()];
  await provider.waitForActive(3);
  assert.equal(admission.status().active, 3);
  assert.equal(provider.peakActive, 3);
  provider.calls.forEach((call, index) => call.resolve(`yanıt ${index}`));
  const settled = await Promise.all(results);
  assert.deepEqual(settled.map((result) => result.text), ['yanıt 0', 'yanıt 1', 'yanıt 2']);
  assert.equal(admission.status().active, 0);
});

test('kullanıcı sınırı ağ geçidinde de uygulanır; sınır aşımı AI_BUSY ile sağlayıcıya gitmeden reddedilir', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred' }, { type: 'deferred' });
  const { admission, chat } = gatewayFor(t, {
    provider,
    env: { MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1', MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: '0', MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS: '0' }
  });
  const first = chat();
  await provider.waitForActive(1);
  await assert.rejects(chat(), (error) => error.code === 'AI_BUSY' && error.details.scope === 'user');
  assert.equal(provider.calls.length, 1);
  provider.calls[0].resolve();
  await first;
  assert.equal(admission.status().active, 0);
});

test('kapasite başarıdan, sağlayıcı hatasından ve ağ hatasından sonra bırakılır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'reply' }, { type: 'status', status: 401 }, { type: 'network', code: 'ECONNRESET' }, { type: 'malformed' });
  const { admission, chat } = gatewayFor(t, { provider });
  assert.equal((await chat()).credentialSource, 'personal');
  assert.equal(admission.status().active, 0);
  await assert.rejects(chat(), { code: 'AI_KEY_INVALID' });
  assert.equal(admission.status().active, 0);
  await assert.rejects(chat(), { code: 'AI_PROVIDER_UNAVAILABLE' });
  assert.equal(admission.status().active, 0);
  await assert.rejects(chat(), { code: 'AI_PROVIDER_RESPONSE_INVALID' });
  assert.equal(admission.status().active, 0);
  assert.equal(provider.calls.length, 4, 'yalnızca bağlantı kurulamadığında yeniden denenir');
});

test('yavaş sağlayıcı süre sınırıyla kesilir: AI_TIMEOUT döner, sağlayıcı çağrısı iptal edilir, kapasite bırakılır', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'stall' });
  const { admission, chat } = gatewayFor(t, { provider, env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '30000' } });
  const pending = chat();
  await provider.waitForActive(1);
  t.mock.timers.tick(29999);
  assert.equal(admission.status().active, 1);
  t.mock.timers.tick(1);
  await assert.rejects(pending, (error) => error.code === 'AI_TIMEOUT' && error.status === 504 && error.details.timeoutMs === 30000);
  assert.equal(provider.calls[0].aborted, true);
  assert.equal(provider.calls[0].signal.aborted, true);
  assert.equal(admission.status().active, 0);
});

test('istemci iptali sağlayıcı çağrısını keser ve kapasiteyi bırakır; zaman aşımından ayrı bildirilir', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'stall' });
  const { admission, chat } = gatewayFor(t, { provider });
  const client = countedSignal();
  const pending = chat({ signal: client.signal });
  await provider.waitForActive(1);
  client.controller.abort();
  await assert.rejects(pending, (error) => error.code === 'AI_CANCELLED' && error.status === 499);
  assert.equal(provider.calls[0].aborted, true);
  assert.equal(admission.status().active, 0);
  assert.equal(client.counts.removed, client.counts.added, 'istemci sinyalinde dinleyici kalmaz');
});

test('sıradayken iptal edilen istek sağlayıcıya hiç gitmez', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred' });
  const { admission, chat } = gatewayFor(t, { provider, env: { MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '1', MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1' } });
  const holder = chat();
  await provider.waitForActive(1);
  const client = new AbortController();
  const queued = chat({ signal: client.signal });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(admission.status().queued, 1);
  client.abort();
  await assert.rejects(queued, { code: 'AI_CANCELLED' });
  assert.equal(provider.calls.length, 1);
  provider.calls[0].resolve();
  await holder;
  assert.equal(admission.status().active, 0);
});

test('iptalden sonra gelen geç yanıt uygulanmaz; kapasite sağlayıcıyı beklemeden bırakılır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred', ignoreAbort: true });
  const { admission, chat } = gatewayFor(t, { provider });
  const client = new AbortController();
  const pending = chat({ signal: client.signal });
  await provider.waitForActive(1);
  client.abort();
  await assert.rejects(pending, { code: 'AI_CANCELLED' });
  assert.equal(admission.status().active, 0, 'sinyale uymayan sağlayıcı kapasiteyi tutamaz');
  provider.calls[0].resolve('geç gelen yanıt');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(admission.status().active, 0);
  // Geç yanıt hiçbir yerde başarı olarak işlenmez (`gatewayFor` telemetriyi sıfırlar).
  const { aiTelemetrySnapshot: snapshot } = await import('../src/server/ai/aiTelemetry.js');
  assert.equal(snapshot().succeeded, 0, 'geç yanıt başarı olarak kaydedilmez');
  assert.equal(snapshot().provider.lastContactAt, null, 'geç yanıt sağlayıcı erişimi olarak kaydedilmez');
});

test('süre dolduktan sonra gelen yanıt uygulanmaz', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred', ignoreAbort: true });
  const { admission, chat } = gatewayFor(t, { provider, env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '2000' } });
  const pending = chat();
  await provider.waitForActive(1);
  t.mock.timers.tick(2000);
  await assert.rejects(pending, { code: 'AI_TIMEOUT' });
  provider.calls[0].resolve('çok geç');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(admission.status().active, 0);
  const { aiTelemetrySnapshot: snapshot } = await import('../src/server/ai/aiTelemetry.js');
  assert.equal(snapshot().succeeded, 0, 'geç yanıt başarı olarak kaydedilmez');
  assert.equal(snapshot().provider.lastContactAt, null, 'geç yanıt sağlayıcı erişimi olarak kaydedilmez');
  assert.equal(snapshot().provider.lastFailureCode, 'AI_TIMEOUT');
});

/* ── Yeniden deneme politikası ────────────────────────────── */

test('yalnızca bağlantı kurulamadığında, bir kez ve titreşimli beklemeyle yeniden denenir', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply', text: 'ikinci denemede' });
  const { chat } = gatewayFor(t, { provider });
  const result = await chat();
  assert.equal(result.text, 'ikinci denemede');
  assert.equal(provider.calls.length, 2);

  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  await assert.rejects(chat(), (error) => error.code === 'AI_PROVIDER_UNAVAILABLE' && error.details.networkCode === 'ECONNREFUSED');
  assert.equal(provider.calls.length, 4, 'ikinci başarısızlıktan sonra yeniden denenmez');
});

for (const [label, behavior] of [
  ['geçersiz anahtar', { type: 'status', status: 401 }],
  ['yetki', { type: 'status', status: 403 }],
  ['oran sınırı', { type: 'status', status: 429 }],
  ['sağlayıcı hatası', { type: 'status', status: 503 }],
  ['istek geçersiz', { type: 'status', status: 400 }],
  ['bağlantı sıfırlandı', { type: 'network', code: 'ECONNRESET' }]
]) {
  test(`${label} yeniden denenmez`, async (t) => {
    const provider = createFakeAiProvider();
    provider.enqueue(behavior, { type: 'reply' });
    const { chat } = gatewayFor(t, { provider });
    await assert.rejects(chat());
    assert.equal(provider.calls.length, 1);
  });
}

test('kalan süre yetmiyorsa bağlantı hatası da yeniden denenmez', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  const { chat } = gatewayFor(t, { provider, env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000' } });
  await assert.rejects(chat(), { code: 'AI_PROVIDER_UNAVAILABLE' });
  assert.equal(provider.calls.length, 1);
});

test('geçersiz iletiler sağlayıcıya gitmeden AI_REQUEST_INVALID ile reddedilir', async (t) => {
  const provider = createFakeAiProvider();
  const { gateway } = gatewayFor(t, { provider });
  for (const messages of [[], [{ role: 'root', content: 'x' }], [{ role: 'user', content: 'x'.repeat(40000) }], 'metin']) {
    await assert.rejects(gateway.completeChat({ profile: 'chat.fast', messages }), { code: 'AI_REQUEST_INVALID' });
  }
  await assert.rejects(gateway.completeChat({ profile: 'embedding', messages: MESSAGES }), (error) => error.code === 'AI_CONFIGURATION_ERROR' && error.details.reason === 'CAPABILITY_MISMATCH');
  assert.equal(provider.calls.length, 0);
});

/* ── Yineleme kaydı, kapasite ad alanı ve doygunluk ────────── */

const { aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { resetTelemetryRegistryForTests, snapshotOperations } = await import('../src/server/observability/telemetryRegistry.js');
const { captureConsole } = await import('./helpers/aiStack.mjs');

function retryLogs(lines) {
  return lines.filter((line) => line.includes('"AI_PROVIDER_RETRY"'));
}

test('yineleme, ikinci deneme GERÇEKTEN başladığında kaydedilir; bekleme sırasında iptal edilen istek yinelenmiş sayılmaz', async (t) => {
  const logs = captureConsole(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  const { chat } = gatewayFor(t, { provider });
  const client = new AbortController();
  const pending = chat({ signal: client.signal });
  await provider.waitForCalls(1);
  await new Promise((resolve) => setImmediate(resolve));
  client.abort();
  await assert.rejects(pending, { code: 'AI_CANCELLED' });
  assert.equal(provider.calls.length, 1, 'ikinci deneme başlamadı');
  assert.deepEqual(retryLogs(logs), [], 'başlamayan yineleme günlüğe yazılmaz');
  assert.equal(aiTelemetrySnapshot().retries, 0);

  const retrying = createFakeAiProvider();
  retrying.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  const second = gatewayFor(t, { provider: retrying });
  const done = second.chat();
  await retrying.waitForCalls(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(retryLogs(logs), [], 'bekleme sürerken yineleme henüz kaydedilmez');
  t.mock.timers.tick(600);
  assert.equal((await done).text.length > 0, true);
  assert.equal(retryLogs(logs).length, 1);
  assert.equal(aiTelemetrySnapshot().retries, 1, 'günlük ile sayaç uyuşur');
});

test('sağlayıcı düzeyindeki iş model sayacına girmez; kayıttaki bir modelin sınırını tüketemez', async () => {
  const admission = createAiAdmissionController({ limits: limits() });
  const validation = await admission.acquire({ userKey: 'a', modelKey: null, timeoutMs: 60000 });
  // Kayıtta `provider:models` adında sınırlı bir model olsa bile doğrulama onu doldurmaz.
  const model = await admission.acquire({ userKey: 'b', modelKey: 'provider:models', modelLimit: 1, timeoutMs: 60000 });
  assert.equal(admission.status().active, 2);
  model.release();
  validation.release();
  assert.equal(admission.status().active, 0);

  const provider = createFakeAiProvider();
  const seen = [];
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => ({ acquire: async (options) => { seen.push(options.modelKey); return { queueWaitMs: 0, release() {} }; } }),
    loadConfig: () => parseAiConfig({
      MERGEN_ROTA_AI_ENABLED: 'true',
      MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
      MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: Buffer.alloc(32, 7).map((value, index) => value + index).toString('base64url')
    }),
    readPersonalCredential: async () => ({ apiKey: PERSONAL_KEY_A, rowVersion: Buffer.alloc(8) }),
    storeValidation: async () => ({ recorded: true, credential: null }),
    currentSicil: async () => 900001,
    verifySicil: async () => {}
  });
  await gateway.validatePersonalCredential();
  assert.deepEqual(seen, [null]);
});

test('kapasite reddi ve sıra süre aşımı neyin dolduğunu bildirir; süre aşımı beklemeyi taşır', async (t) => {
  const admission = createAiAdmissionController({ limits: limits({ maxActive: 2, maxActivePerUser: 1, maxQueued: 1, maxQueuedPerUser: 0 }) });
  const own = await admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  await assert.rejects(admission.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 }),
    (error) => error.details.scope === 'user' && error.details.saturation === 'user');
  const other = await admission.acquire({ userKey: 'b', modelKey: 'm', timeoutMs: 60000 });
  await assert.rejects(admission.acquire({ userKey: 'c', modelKey: 'm', timeoutMs: 60000 }),
    (error) => error.details.saturation === 'global', 'küresel sınır doluyken reddedilen istek paylaşılan baskıdır');
  own.release();
  other.release();

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queued = createAiAdmissionController({ limits: limits({ maxActive: 1 }) });
  const holder = await queued.acquire({ userKey: 'a', modelKey: 'm', timeoutMs: 60000 });
  const waiting = queued.acquire({ userKey: 'b', modelKey: 'm', timeoutMs: 500 });
  t.mock.timers.tick(500);
  await assert.rejects(waiting, (error) => error.code === 'AI_QUEUE_TIMEOUT'
    && error.details.saturation === 'global' && Number.isFinite(error.details.queueWaitMs));
  holder.release();
});

test('sırada süresi dolan istek sıra bekleme ölçümüne başarısız örnek olarak girer', async (t) => {
  resetTelemetryRegistryForTests();
  t.after(() => resetTelemetryRegistryForTests());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'deferred' });
  const { chat } = gatewayFor(t, {
    provider,
    env: { MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '1', MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1', MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS: '1000' }
  });
  const holder = chat();
  await provider.waitForActive(1);
  const waiting = chat();
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1000);
  await assert.rejects(waiting, { code: 'AI_QUEUE_TIMEOUT' });
  const snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.latency.queueWait.count, 1, 'süre aşımına uğrayan bekleme özetten düşmez');
  assert.ok(snapshot.lastQueueTimeoutAt, 'paylaşılan kapasite baskısı olarak işaretlenir');
  const queueWait = snapshotOperations().find((row) => row.operation === 'ai.queue.wait');
  assert.equal(queueWait.errorCount, 1);
  assert.equal(queueWait.topFailureCode, 'AI_QUEUE_TIMEOUT');
  provider.calls[0].resolve();
  await holder;
});

test('doğrulama sonucunun yazımı da süre sınırına ve iptale bağlıdır; kapasite yazımı beklemeden bırakılır', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'reply' });
  const config = parseAiConfig({
    MERGEN_ROTA_AI_ENABLED: 'true',
    MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
    MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: Buffer.alloc(32, 7).map((value, index) => value + index).toString('base64url'),
    MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '5000'
  });
  const admission = createAiAdmissionController({ limits: config.limits });
  let storeSignal = null;
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    readPersonalCredential: async () => ({ apiKey: PERSONAL_KEY_A, rowVersion: Buffer.alloc(8) }),
    // Takılan SQL yazımı: çağıranın sinyaline uymayan bir sürücü.
    storeValidation: ({ signal }) => { storeSignal = signal; return new Promise(() => {}); },
    currentSicil: async () => 900001,
    verifySicil: async () => {}
  });
  const pending = gateway.validatePersonalCredential();
  for (let round = 0; round < 10 && !storeSignal; round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(storeSignal, 'yazım süre sınırı sinyaliyle çağrılır');
  assert.equal(admission.status().active, 1);
  t.mock.timers.tick(5000);
  await assert.rejects(pending, { code: 'AI_TIMEOUT' });
  assert.equal(storeSignal.aborted, true);
  assert.equal(admission.status().active, 0);
});

/* ── Sağlık izi, anahtar kaynağı ve yanıt doğrulaması ─────── */

test('reddedilen KURUMSAL anahtar paylaşılan sağlık hatasıdır; KİŞİSEL anahtarın oran sınırı değildir', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 401 });
  const corporate = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(corporate.chat(), { code: 'AI_KEY_INVALID' });
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'failure');
  assert.equal(aiTelemetrySnapshot().provider.lastFailureCode, 'AI_KEY_INVALID');

  provider.enqueue({ type: 'status', status: 429, retryAfter: '5' });
  const personal = gatewayFor(t, { provider });
  await assert.rejects(personal.chat(), { code: 'AI_RATE_LIMITED' });
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'contact', 'kişisel oran sınırı sağlayıcıya erişimdir');

  provider.enqueue({ type: 'status', status: 403 });
  await assert.rejects(personal.chat(), { code: 'AI_UNAUTHORIZED' });
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'contact', 'kişisel anahtarın yetkisi paylaşılan sağlık değildir');

  provider.enqueue({ type: 'status', status: 429 });
  const corporateLimited = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(corporateLimited.chat(), { code: 'AI_RATE_LIMITED' });
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'failure', 'kurumsal anahtarın oran sınırı herkesi etkiler');
});

test('anahtar çözülemeden düşen istek kaynağıyla sayılır', async (t) => {
  const provider = createFakeAiProvider();
  const { gateway } = gatewayFor(t, { provider });
  const missing = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => ({ acquire: async () => ({ queueWaitMs: 0, release() {} }) }),
    loadConfig: () => parseAiConfig({ MERGEN_ROTA_AI_ENABLED: 'true', MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1', MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY }),
    loadRegistry: async () => REGISTRY,
    resolveCredential: async () => {
      const { AiError } = await import('../src/server/ai/aiErrors.js');
      throw new AiError('AI_KEY_MISSING', { details: { credentialSource: 'missing' } });
    },
    currentSicil: async () => 900001,
    verifySicil: async () => {}
  });
  assert.ok(gateway);
  await assert.rejects(missing.completeChat({ profile: 'chat.fast', messages: MESSAGES }), { code: 'AI_KEY_MISSING' });
  assert.equal(aiTelemetrySnapshot().bySource.missing, 1);
});

test('metin beklenen çağrıda boş yanıt sağlayıcı hatasıdır ve sağlık izine hata olarak yazılır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'empty' }, { type: 'empty' });
  const { chat } = gatewayFor(t, { provider });
  await assert.rejects(chat({ requireText: true }), (error) => error.code === 'AI_PROVIDER_RESPONSE_INVALID' && error.details.reason === 'EMPTY_COMPLETION');
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'failure');
  // Metin istenmeyen çağrıda (ör. ileride araç çağrısı) boş içerik kendisi hata değildir.
  assert.equal((await chat()).text, '');
});

test('rapor yazarının boş yanıtı yazara döner ama sağlık izine, sayaca ve istek sonucuna hata olarak yazılır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'empty' });
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  assert.equal((await chat({ profile: 'report.writer' })).text, '');
  const failed = aiTelemetrySnapshot();
  assert.deepEqual([failed.emptyCompletions, failed.requests, failed.succeeded, failed.provider.lastOutcome, failed.provider.lastFailureCode],
    [1, 1, 0, 'failure', 'AI_PROVIDER_RESPONSE_INVALID']);
  // Okunan yanıt hizmeti yeniden sağlıklı gösterir.
  assert.ok((await chat({ profile: 'report.writer' })).text);
  const recovered = aiTelemetrySnapshot();
  assert.deepEqual([recovered.emptyCompletions, recovered.requests, recovered.succeeded, recovered.provider.lastOutcome], [1, 2, 1, 'contact']);
});

test('yanıtı gerçekten üreten model bildirilir; yapılandırılan modelden ayrılabilir', async (t) => {
  const provider = createFakeAiProvider();
  const chatCompletion = provider.chatCompletion.bind(provider);
  provider.chatCompletion = async (input) => ({ ...(await chatCompletion(input)), model: 'yedek-model' });
  const { chat } = gatewayFor(t, { provider });
  const result = await chat();
  assert.equal(result.model, 'yedek-model');
  assert.equal(result.configuredModel, 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4');

  // Sağlayıcı modeli bildirmediyse yanıtlayan model bilinmez; yapılandırılan model onun yerine konmaz.
  provider.chatCompletion = async (input) => ({ ...(await chatCompletion(input)), model: null });
  const unreported = await chat();
  assert.equal(unreported.model, null);
  assert.equal(unreported.configuredModel, 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4');
});

test('başarısız sağlayıcı çağrıları da gecikme özetine girer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'stall' });
  const { chat } = gatewayFor(t, { provider, env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '30000' } });
  const pending = chat();
  await provider.waitForActive(1);
  t.mock.timers.tick(30000);
  await assert.rejects(pending, { code: 'AI_TIMEOUT' });
  const latency = aiTelemetrySnapshot().latency.provider;
  assert.equal(latency.count, 1, 'süre aşımına uğrayan en yavaş çağrı P95 dışında kalmaz');
});

test('rehber denetimi sürerken bağlantısını kesen istemci iç hata değil AI_CANCELLED alır', async () => {
  const provider = createFakeAiProvider();
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => createAiAdmissionController({ limits: limits() }),
    loadConfig: () => parseAiConfig({ MERGEN_ROTA_AI_ENABLED: 'true', MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1', MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY }),
    loadRegistry: async () => REGISTRY,
    resolveCredential: async () => ({ source: 'default', apiKey: DEFAULT_KEY }),
    currentSicil: async () => 900001,
    // Sinyale bağlı rehber sorgusu (sınırlı yürütücü gibi): iptalde ham AbortError ile düşer.
    verifySicil: (sicil, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('iptal', 'AbortError')), { once: true });
    })
  });
  const client = new AbortController();
  const pending = gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, signal: client.signal });
  await new Promise((resolve) => setImmediate(resolve));
  client.abort();
  await assert.rejects(pending, (error) => error.code === 'AI_CANCELLED' && error.status === 499);
  assert.equal(provider.calls.length, 0);
});

/* ── Bağlam penceresi ve çıktı sınırı ─────────────────────── */

function contextGateway({ provider, contextTokens, maxOutputTokens = null }) {
  const registry = validateModelRegistry({
    version: 1,
    models: [{ id: 'baglam-model', capabilities: ['chat'], contextTokens }],
    profiles: { 'chat.fast': { model: 'baglam-model', maxOutputTokens } }
  });
  assert.equal(registry.ok, true, JSON.stringify(registry.issues));
  const config = parseAiConfig({ MERGEN_ROTA_AI_ENABLED: 'true', MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1', MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY });
  const admission = createAiAdmissionController({ limits: config.limits });
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    loadRegistry: async () => registry.registry,
    resolveCredential: async () => ({ source: 'default', apiKey: DEFAULT_KEY }),
    currentSicil: async () => 900001,
    verifySicil: async () => {}
  });
  return { gateway, admission };
}

test('istem uzunluğu TAHMİNLE reddedilmez; bağlama sığmayan istemi sağlayıcı kendi belirteçleyicisiyle reddeder', async () => {
  const provider = createFakeAiProvider();
  const { gateway, admission } = contextGateway({ provider, contextTokens: 100 });
  // Karakter/belirteç oranı dile ve içeriğe göre değişir: tahmin ne alt ne üst
  // sınırdır. Yerel ret yerine istek sağlayıcıya gider; kira her yolda bırakılır.
  const repetitive = [{ role: 'user', content: ' '.repeat(1200) }];
  provider.enqueue({ type: 'reply' }, { type: 'status', status: 400 });
  assert.equal((await gateway.completeChat({ profile: 'chat.fast', messages: repetitive })).text.length > 0, true);
  await assert.rejects(
    gateway.completeChat({ profile: 'chat.fast', messages: [{ role: 'user', content: 'ç'.repeat(1200) }] }),
    (error) => error.code === 'AI_REQUEST_INVALID' && error.details.providerStatus === 400
  );
  assert.equal(provider.calls.length, 2);
  assert.equal(admission.status().active, 0);
});

test('çıktı sınırı yalnızca kesin değerlerle daraltılır ve istek hiçbir zaman sınırsız gitmez', async () => {
  const provider = createFakeAiProvider();
  const bounded = contextGateway({ provider, contextTokens: 1000 });
  await bounded.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, maxOutputTokens: 1_000_000 });
  assert.equal(provider.calls[0].maxOutputTokens, 1000, 'modelin bağlam penceresi kesin üst sınırdır');

  const unbounded = contextGateway({ provider, contextTokens: null });
  await unbounded.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, maxOutputTokens: 9_000_000 });
  assert.equal(provider.calls[1].maxOutputTokens, 131072, 'genel üst sınır');

  const capped = contextGateway({ provider, contextTokens: 1000, maxOutputTokens: 64 });
  await capped.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, maxOutputTokens: 500 });
  assert.equal(provider.calls[2].maxOutputTokens, 64, 'profil sınırı korunur');
  await capped.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  assert.equal(provider.calls[3].maxOutputTokens, 64);

  // Ne çağıran ne profil sınır verdiyse sağlayıcının varsayılanı (bağlamın
  // tamamına varabilir) kullanılmaz: sınırlı varsayılan gider.
  await unbounded.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  assert.equal(provider.calls[4].maxOutputTokens, 1024);
  const tiny = contextGateway({ provider, contextTokens: 512 });
  await tiny.gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  assert.equal(provider.calls[5].maxOutputTokens, 512);
});

test('kurumsal anahtarla yapılmış geçersiz istek işletim günlüğüne girmez; reddedilen kurumsal anahtar girer', async (t) => {
  const logs = captureConsole(t);
  const aiWarnings = () => logs.filter((line) => line.includes('"component":"AI"') && line.includes('"operation":"ai.request"'));
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 400 }, { type: 'status', status: 413 }, { type: 'status', status: 401 });
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(chat(), { code: 'AI_REQUEST_INVALID' });
  await assert.rejects(chat(), { code: 'AI_REQUEST_INVALID' });
  assert.deepEqual(aiWarnings(), [], 'kullanıcı isteği kaynaklı sonuç hizmet sorunu değildir');
  await assert.rejects(chat(), { code: 'AI_KEY_INVALID' });
  assert.equal(aiWarnings().length, 1);
  assert.match(aiWarnings()[0], /"code":"AI_KEY_INVALID"/);
});

/* ── Kira öncesi iş, doğrulama telemetrisi ve sağlık ayrımı ─ */

function isolatedGateway({ provider, config, ...overrides }) {
  const admission = createAiAdmissionController({ limits: config.limits });
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    loadRegistry: async () => REGISTRY,
    resolveCredential: async () => ({ source: 'default', apiKey: DEFAULT_KEY }),
    readPersonalCredential: async () => ({ apiKey: PERSONAL_KEY_A, keyNonce: Buffer.alloc(12, 1) }),
    storeValidation: async () => ({ recorded: true, credential: null }),
    currentSicil: async () => 900001,
    verifySicil: async () => {},
    random: () => 0,
    ...overrides
  });
  return { gateway, admission };
}

const PERSONAL_CONFIG = () => parseAiConfig({
  MERGEN_ROTA_AI_ENABLED: 'true',
  MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
  MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY,
  MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: Buffer.alloc(32, 7).map((value, index) => value + index).toString('base64url')
});

test('model kaydı okunurken bağlantısını kesen istemci, takılı okumayı beklemeden AI_CANCELLED alır', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const provider = createFakeAiProvider();
  let registryStarted = false;
  const { gateway, admission } = isolatedGateway({
    provider,
    config: PERSONAL_CONFIG(),
    // Erişilemeyen UNC paylaşımı: okuma hiç bitmez.
    loadRegistry: () => { registryStarted = true; return new Promise(() => {}); }
  });
  const client = new AbortController();
  const pending = gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, signal: client.signal });
  for (let round = 0; round < 10 && !registryStarted; round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(registryStarted);
  client.abort();
  await assert.rejects(pending, (error) => error.code === 'AI_CANCELLED' && error.status === 499);
  assert.equal(admission.status().counters.admitted, 0);
  assert.equal(provider.calls.length, 0);
});

test('kira öncesi rehber denetimi kendi süre sınırıyla çalışır; takılan denetim veritabanı hatası olarak döner', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createFakeAiProvider();
  let preflightSignal = null;
  const { gateway, admission } = isolatedGateway({
    provider,
    config: PERSONAL_CONFIG(),
    verifySicil: (sicil, { signal }) => { preflightSignal = signal; return new Promise(() => {}); }
  });
  const pending = gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  for (let round = 0; round < 10 && !preflightSignal; round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(preflightSignal, 'rehber denetimi sınırlı bir sinyal alır');
  t.mock.timers.tick(4999);
  assert.equal(preflightSignal.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(pending, (error) => error.code === 'DATABASE_UNAVAILABLE' && error.status === 503
    && error.details.reason === 'DIRECTORY_PREFLIGHT_TIMEOUT');
  assert.equal(preflightSignal.aborted, true, 'takılan SQL sorgusu da iptal edilir');
  assert.equal(admission.status().counters.admitted, 0);
  assert.equal(provider.calls.length, 0);
});

test('doğrulamada paylaşılan kapasite reddi ve sıra beklemesi sohbetteki gibi izlenir; kullanıcı sınırı hizmet hatası değildir', async (t) => {
  resetTelemetryRegistryForTests();
  resetAiTelemetryForTests();
  t.after(() => { resetTelemetryRegistryForTests(); resetAiTelemetryForTests(); });
  const provider = createFakeAiProvider();
  const config = parseAiConfig({
    MERGEN_ROTA_AI_ENABLED: 'true',
    MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
    MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: Buffer.alloc(32, 7).map((value, index) => value + index).toString('base64url'),
    MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '1',
    MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1',
    MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS: '0',
    MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: '0'
  });
  const sicils = [900001, 900002, 900001];
  const { gateway } = isolatedGateway({ provider, config, currentSicil: async () => sicils.shift() });
  provider.enqueue({ type: 'deferred' });
  const holder = gateway.validatePersonalCredential();
  await provider.waitForActive(1);
  // Başka kullanıcı, dolu KÜRESEL kapasiteye takılır: paylaşılan baskı.
  await assert.rejects(gateway.validatePersonalCredential(), (error) => error.code === 'AI_BUSY' && error.details.saturation === 'global');
  let snapshot = aiTelemetrySnapshot();
  assert.ok(snapshot.lastBusyAt, 'doğrulama reddi de kapasite baskısı olarak işaretlenir');
  assert.equal(snapshot.lastFailure.code, 'AI_BUSY');
  provider.calls[0].resolve();
  await holder;
  const waits = snapshotOperations().find((row) => row.operation === 'ai.queue.wait');
  assert.ok(waits.sampleCount >= 1, 'doğrulamanın sıra beklemesi ölçülür');

  // Aynı kullanıcının kendi sınırı: hizmet hatası değildir.
  resetAiTelemetryForTests();
  resetTelemetryRegistryForTests();
  const own = createAiAdmissionController({ limits: { ...config.limits, maxActive: 4 } });
  const ownGateway = isolatedGateway({ provider, config, getAdmission: () => own }).gateway;
  provider.enqueue({ type: 'deferred' });
  const first = ownGateway.validatePersonalCredential();
  await provider.waitForActive(1);
  await assert.rejects(ownGateway.validatePersonalCredential(), (error) => error.code === 'AI_BUSY' && error.details.saturation === 'user');
  snapshot = aiTelemetrySnapshot();
  assert.ok(snapshot.lastUserLimitAt);
  assert.equal(snapshot.lastBusyAt, null);
  assert.equal(snapshot.lastFailure, null);
  const validate = snapshotOperations().find((row) => row.operation === 'ai.credential.validate');
  assert.equal(validate.errorCount, 0, 'kullanıcının kendi sınırı doğrulama hatası sayılmaz');
  provider.calls.at(-1).resolve();
  await first;
});

test('doğrulamada bağlantı kurulamayınca yapılan yineleme sayaca girer; sohbette çift sayılmaz', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const provider = createFakeAiProvider();
  const { gateway } = isolatedGateway({ provider, config: PERSONAL_CONFIG() });
  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  assert.equal((await gateway.validatePersonalCredential()).status, 'VALID');
  assert.equal(aiTelemetrySnapshot().retries, 1);
  provider.enqueue({ type: 'network', code: 'EHOSTUNREACH' }, { type: 'reply' });
  await gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  assert.equal(aiTelemetrySnapshot().retries, 2, 'ağ arabirimi hatası da bağlantı öncesi hatadır ve bir kez yinelenir');
});

test('duvar saati ileri veya geri alınsa da ağ geçidi geçen süreyi tekdüze saatle ölçer', async (t) => {
  t.after(() => resetAiTelemetryForTests());
  let wall = Date.now();
  t.mock.method(Date, 'now', () => wall);
  for (const shift of [120_000, -120_000]) {
    resetAiTelemetryForTests();
    const fake = createFakeAiProvider();
    const provider = { ...fake, chatCompletion(input) {
      wall += shift;
      return fake.chatCompletion(input);
    } };
    const { gateway } = isolatedGateway({ provider, config: { ...PERSONAL_CONFIG(), requestTimeoutMs: 5_000 } });
    const result = await gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
    assert.equal(typeof result.text, 'string');
    assert.equal(fake.calls.length, 1);
    const snapshot = aiTelemetrySnapshot();
    assert.equal(snapshot.latency.provider.count, 1);
    assert.ok(snapshot.latency.provider.p95Ms >= 0 && snapshot.latency.provider.p95Ms < 10_000);
  }
});

test('monoton süre dolduktan sonra gelen üst iptal zaman aşımı, dolmadan önce gelen iptal olarak sınıflandırılır', () => {
  let elapsed = 0;
  const expired = new AbortController();
  const late = createAiDeadline({ timeoutMs: 1_000, parentSignal: expired.signal, now: () => elapsed });
  elapsed = 1_000;
  expired.abort();
  assert.equal(late.failure()?.code, 'AI_TIMEOUT');
  late.dispose();
  elapsed = 0;
  const early = new AbortController();
  const cancelled = createAiDeadline({ timeoutMs: 1_000, parentSignal: early.signal, now: () => elapsed });
  elapsed = 999;
  early.abort();
  assert.equal(cancelled.failure()?.code, 'AI_CANCELLED');
  cancelled.dispose();
});

test('sonlandırılan süre sınırı saat ilerlese de yeniden zaman aşımı üretmez ve sinyali kesmez', () => {
  let elapsed = 0;
  const deadline = createAiDeadline({ timeoutMs: 1_000, now: () => elapsed });
  assert.equal(deadline.failure(), null);
  assert.equal(deadline.signal.aborted, false);
  deadline.dispose();
  elapsed = 60_000;
  assert.equal(deadline.failure(), null);
  assert.equal(deadline.signal.aborted, false);
  assert.equal(deadline.remainingMs(), 0);
});

test('allowRetry kapalıyken bağlantı hatasında ikinci sağlayıcı denemesi yapılmaz; varsayılan sohbet yinelemesi korunur', async (t) => {
  t.after(() => resetAiTelemetryForTests());
  resetAiTelemetryForTests();
  const noRetryProvider = createFakeAiProvider();
  noRetryProvider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  const { gateway: noRetryGateway } = isolatedGateway({ provider: noRetryProvider, config: PERSONAL_CONFIG() });
  await assert.rejects(
    noRetryGateway.completeChat({ profile: 'chat.fast', messages: MESSAGES, allowRetry: false }),
    { code: 'AI_PROVIDER_UNAVAILABLE' }
  );
  assert.equal(noRetryProvider.calls.length, 1);
  assert.equal(aiTelemetrySnapshot().retries, 0);

  resetAiTelemetryForTests();
  const retryProvider = createFakeAiProvider();
  retryProvider.enqueue({ type: 'network', code: 'ECONNREFUSED' }, { type: 'reply' });
  const { gateway: retryGateway } = isolatedGateway({ provider: retryProvider, config: PERSONAL_CONFIG() });
  const ok = await retryGateway.completeChat({ profile: 'chat.fast', messages: MESSAGES });
  assert.equal(typeof ok.text, 'string');
  assert.equal(retryProvider.calls.length, 2);
  assert.equal(aiTelemetrySnapshot().retries, 1);
});

test('ikinci sağlayıcı çağrısından önce yetki, iptal veya süre engeli varsa yineleme sayılmaz', async (t) => {
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  t.after(() => resetAiTelemetryForTests());
  for (const [stop, code] of [
    [(controller) => controller.abort(), 'AI_CANCELLED'],
    [(_controller, expire) => expire(), 'AI_TIMEOUT'],
    [() => { throw new AiError('AI_UNAUTHORIZED'); }, 'AI_UNAUTHORIZED']
  ]) {
    resetAiTelemetryForTests();
    let elapsed = 0;
    const controller = new AbortController();
    const provider = createFakeAiProvider();
    provider.enqueue({ type: 'network', code: 'ECONNREFUSED' });
    const { gateway } = isolatedGateway({ provider, config: PERSONAL_CONFIG(), now: () => elapsed });
    let revalidations = 0;
    let attempts = 0;
    await assert.rejects(gateway.completeChat({
      profile: 'chat.fast', messages: MESSAGES, signal: controller.signal,
      beforeDispatch: () => {
        if (++revalidations === 2) stop(controller, () => { elapsed = 120_000; });
      },
      onProviderAttempt: () => { attempts += 1; }
    }), { code });
    assert.equal(revalidations, 2);
    assert.equal(provider.calls.length, 1);
    assert.equal(attempts, provider.calls.length);
    assert.equal(aiTelemetrySnapshot().retries, 0);
  }
});

test('süre sınırındaki kalıcı anahtar doğrulama sonucu tamamlanan yazımı bildirir', async () => {
  let elapsed = 0;
  const provider = createFakeAiProvider();
  const { gateway } = isolatedGateway({
    provider, config: PERSONAL_CONFIG(), now: () => elapsed,
    storeValidation: async () => {
      elapsed = 15_000;
      return { recorded: true, credential: null };
    }
  });
  assert.deepEqual(await gateway.validatePersonalCredential(), { status: 'VALID', stale: false, credential: null });
});

test('denetim anahtarına yalnızca kimlik doğrulamaya özgü ret (401/403) anahtarın denetlendiğini kanıtlar', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const { AI_CONTROL_KEY_PREFIX } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
  for (const status of [401, 403]) {
    const provider = createFakeAiProvider();
    let stored = 0;
    provider.enqueue({ type: 'reply' }, { type: 'status', status });
    const { gateway } = isolatedGateway({
      provider,
      config: PERSONAL_CONFIG(),
      storeValidation: async () => { stored += 1; return { recorded: true, credential: null }; }
    });
    assert.equal((await gateway.validatePersonalCredential()).status, 'VALID', String(status));
    assert.equal(stored, 1);
    // Denetim isteği başlıksız DEĞİL, hiçbir hesaba ait olamayacak rastgele bir anahtarla gider.
    const control = provider.calls[1];
    assert.ok(control.apiKey.startsWith(AI_CONTROL_KEY_PREFIX), control.apiKey);
    assert.notEqual(control.apiKey, PERSONAL_KEY_A);
  }
});

test('denetim anahtarına dönen geçici ya da yönlendirme yanıtı sonucu belirsiz bırakır; doğrulama yazılmaz', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const cases = [
    [{ type: 'status', status: 404 }, 'AI_CONFIGURATION_ERROR'],
    [{ type: 'status', status: 408 }, 'AI_TIMEOUT'],
    [{ type: 'status', status: 429 }, 'AI_RATE_LIMITED'],
    [{ type: 'status', status: 503 }, 'AI_PROVIDER_UNAVAILABLE'],
    [{ type: 'status', status: 400 }, 'AI_CONFIGURATION_ERROR'],
    [{ type: 'malformed' }, 'AI_PROVIDER_RESPONSE_INVALID']
  ];
  for (const [control, code] of cases) {
    const provider = createFakeAiProvider();
    // `malformed` model listesinde geçersiz 2xx gövdesini (ör. oturum açma sayfası) taklit eder.
    const listModels = provider.listModels.bind(provider);
    provider.listModels = async (input) => {
      if (input.apiKey !== PERSONAL_KEY_A && control.type === 'malformed') {
        const { AiError } = await import('../src/server/ai/aiErrors.js');
        throw new AiError('AI_PROVIDER_RESPONSE_INVALID', { details: { reason: 'MODEL_LIST_INVALID' } });
      }
      return listModels(input);
    };
    provider.enqueue({ type: 'reply' }, control);
    let stored = 0;
    const { gateway } = isolatedGateway({
      provider,
      config: PERSONAL_CONFIG(),
      storeValidation: async () => { stored += 1; return { recorded: true, credential: null }; }
    });
    await assert.rejects(gateway.validatePersonalCredential(), (error) => error.code === code, JSON.stringify(control));
    assert.equal(stored, 0, `${JSON.stringify(control)}: belirsiz sonuç kayda yazılmaz`);
  }
});

test('her boş olmayan anahtarı kabul eden uçta anahtar VALID sayılmaz', async (t) => {
  resetAiTelemetryForTests();
  t.after(() => resetAiTelemetryForTests());
  const provider = createFakeAiProvider();
  // Uç yalnızca başlığın varlığına bakıyor: rastgele denetim anahtarına da liste döner.
  provider.enqueue({ type: 'reply' }, { type: 'reply' });
  let stored = 0;
  const { gateway } = isolatedGateway({
    provider,
    config: PERSONAL_CONFIG(),
    storeValidation: async () => { stored += 1; return { recorded: true, credential: null }; }
  });
  await assert.rejects(gateway.validatePersonalCredential(), (error) => error.code === 'AI_CONFIGURATION_ERROR'
    && error.details.reason === 'MODELS_ENDPOINT_UNAUTHENTICATED');
  assert.equal(stored, 0);
});

test('doğrulamanın sağlayıcıca reddedilen HTTP işlemleri başarısız ölçülür; sabit isteğin 400/413/422 reddi yapılandırma hatasıdır', async (t) => {
  resetTelemetryRegistryForTests();
  resetAiTelemetryForTests();
  t.after(() => { resetTelemetryRegistryForTests(); resetAiTelemetryForTests(); });
  const provider = createFakeAiProvider();
  const { gateway } = isolatedGateway({ provider, config: PERSONAL_CONFIG() });
  provider.enqueue({ type: 'status', status: 401 }, { type: 'status', status: 403 });
  assert.equal((await gateway.validatePersonalCredential()).status, 'REJECTED');
  assert.equal((await gateway.validatePersonalCredential()).status, 'FORBIDDEN');
  let models = snapshotOperations().find((row) => row.operation === 'ai.provider.models');
  assert.equal(models.count, 2);
  assert.equal(models.errorCount, 2, 'reddedilen kişisel anahtar başarılı sağlayıcı çağrısı sayılmaz');
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'contact', 'kişisel anahtarın reddi sağlık hatası değildir');

  // Geçerli anahtar + denetim anahtarının beklenen reddi: iki işlem, biri başarısız.
  resetTelemetryRegistryForTests();
  provider.enqueue({ type: 'reply' });
  assert.equal((await gateway.validatePersonalCredential()).status, 'VALID');
  models = snapshotOperations().find((row) => row.operation === 'ai.provider.models');
  assert.equal(models.count, 2);
  assert.equal(models.errorCount, 1, 'denetim isteğinin 401 yanıtı başarısız HTTP işlemidir');
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'contact');

  for (const status of [400, 413, 422]) {
    resetAiTelemetryForTests();
    provider.enqueue({ type: 'status', status });
    await assert.rejects(gateway.validatePersonalCredential(), (error) => error.code === 'AI_CONFIGURATION_ERROR'
      && error.details.reason === 'PROVIDER_REJECTED_FIXED_REQUEST' && error.details.providerStatus === status);
    const snapshot = aiTelemetrySnapshot();
    assert.equal(snapshot.provider.lastOutcome, 'failure', `${status}: sabit isteğin reddi sağlık hatasıdır`);
    assert.equal(snapshot.lastFailure.code, 'AI_CONFIGURATION_ERROR');
  }
});

test('kişisel anahtarın oran sınırı istek ve doğrulamada hizmet hatası sayılmaz; reddedilen çağrı işlem ölçümünde başarısızdır', async (t) => {
  resetTelemetryRegistryForTests();
  resetAiTelemetryForTests();
  t.after(() => { resetTelemetryRegistryForTests(); resetAiTelemetryForTests(); });
  const logs = captureConsole(t);
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 429 }, { type: 'status', status: 401 });
  const { chat } = gatewayFor(t, { provider });
  await assert.rejects(chat(), { code: 'AI_RATE_LIMITED' });
  await assert.rejects(chat(), { code: 'AI_KEY_INVALID' });
  const snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.lastFailure, null, 'kişisel oran sınırı hizmet hatası değildir');
  assert.equal(snapshot.provider.lastOutcome, 'contact');
  const request = snapshotOperations().find((row) => row.operation === 'ai.request');
  assert.equal(request.errorCount, 0);
  assert.equal(logs.filter((line) => line.includes('"operation":"ai.request"')).length, 0, 'işletim günlüğüne uyarı yazılmaz');
  const providerCalls = snapshotOperations().find((row) => row.operation === 'ai.provider.chat');
  assert.equal(providerCalls.errorCount, 2, 'sağlayıcının reddettiği çağrılar başarılı sayılmaz');

  provider.enqueue({ type: 'status', status: 429 });
  const { gateway } = isolatedGateway({ provider, config: PERSONAL_CONFIG() });
  await assert.rejects(gateway.validatePersonalCredential(), { code: 'AI_RATE_LIMITED' });
  const validate = snapshotOperations().find((row) => row.operation === 'ai.credential.validate');
  assert.equal(validate.errorCount, 0);
  assert.equal(aiTelemetrySnapshot().lastFailure, null);
});

test('kişisel anahtarla yapılan başarılı çağrı, kurumsal anahtarın reddini gizlemez', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 401 });
  const corporate = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(corporate.chat(), { code: 'AI_KEY_INVALID' });
  const { chat: personalChat } = createAiGatewayForSource(provider, 'personal');
  await personalChat();
  let snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.provider.lastOutcome, 'contact', 'sağlayıcıya erişim var');
  assert.equal(snapshot.provider.defaultKey.lastFailureCode, 'AI_KEY_INVALID', 'kurumsal anahtarın reddi korunur');
  // Yalnızca kurumsal anahtarla yapılan başarılı çağrı kaydı temizler.
  const { chat: corporateChat } = createAiGatewayForSource(provider, 'default');
  await corporateChat();
  snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.provider.defaultKey.lastFailureCode, null);
});

test('boş yanıt veren hizmet kurumsal anahtarı kabul etmiştir: eski ret uyarısı kalkar, son çağrı yine başarısızdır', async (t) => {
  const provider = createFakeAiProvider();
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  for (const bosYanit of [
    async () => assert.equal((await chat({ profile: 'report.writer' })).text, ''),
    () => assert.rejects(chat({ requireText: true }), { code: 'AI_PROVIDER_RESPONSE_INVALID' })
  ]) {
    provider.enqueue({ type: 'status', status: 401 }, { type: 'empty' });
    await assert.rejects(chat(), { code: 'AI_KEY_INVALID' });
    assert.equal(aiTelemetrySnapshot().provider.defaultKey.lastFailureCode, 'AI_KEY_INVALID');
    await bosYanit();
    const { defaultKey, lastOutcome, lastFailureCode } = aiTelemetrySnapshot().provider;
    assert.deepEqual([defaultKey.lastFailureCode, lastOutcome, lastFailureCode], [null, 'failure', 'AI_PROVIDER_RESPONSE_INVALID']);
  }
});

function createAiGatewayForSource(provider, source) {
  const config = PERSONAL_CONFIG();
  const { gateway } = isolatedGateway({
    provider,
    config,
    resolveCredential: async () => ({ source, apiKey: source === 'default' ? DEFAULT_KEY : PERSONAL_KEY_A })
  });
  return { chat: () => gateway.completeChat({ profile: 'chat.fast', messages: MESSAGES }) };
}

test('sağlayıcının bulunamayan uç/model yanıtı sohbet yolunda da sağlık hatasıdır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 404 }, { type: 'status', status: 302 });
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(chat(), { code: 'AI_CONFIGURATION_ERROR' });
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'failure');
  assert.equal(aiTelemetrySnapshot().provider.lastFailureCode, 'AI_CONFIGURATION_ERROR');
  await assert.rejects(chat(), { code: 'AI_CONFIGURATION_ERROR' });
  assert.equal(aiTelemetrySnapshot().provider.lastContactAt, null, 'başarısız HTTP yanıtı erişim sayılmaz');
});

test('sabit deneme isteğinin sağlayıcıca reddi kullanıcı hatası değil, yapılandırma ve sağlık hatasıdır', async (t) => {
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 400 }, { type: 'status', status: 400 });
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(chat({ callerInput: false }), (error) => error.code === 'AI_CONFIGURATION_ERROR'
    && error.details.reason === 'PROVIDER_REJECTED_FIXED_REQUEST' && error.details.providerStatus === 400);
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'failure');
  // Çağıranın girdisiyle yapılan istekte aynı yanıt kullanıcı hatasıdır.
  await assert.rejects(chat(), { code: 'AI_REQUEST_INVALID' });
});

test('sabit istekte yerel örnekleme doğrulama hatası sağlayıcı reddine dönüştürülmez', async (t) => {
  const { AiError } = await import('../src/server/ai/aiErrors.js');
  let calls = 0;
  // İstek gönderilmeden önce bağdaştırıcıda yükselen yerel doğrulama hatası (HTTP durumu yok).
  const provider = {
    async chatCompletion() {
      calls += 1;
      throw new AiError('AI_REQUEST_INVALID', { details: { reason: 'SAMPLING_INVALID' } });
    }
  };
  const { chat } = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(chat({ callerInput: false, stream: false }), (error) => error.code === 'AI_REQUEST_INVALID'
    && error.details?.reason === 'SAMPLING_INVALID');
  assert.ok(calls >= 1);
});

test('reddedilen kurumsal anahtar uçtan uca istekte hizmet hatasıdır; kişisel anahtarın reddi değildir', async (t) => {
  resetTelemetryRegistryForTests();
  t.after(() => resetTelemetryRegistryForTests());
  const provider = createFakeAiProvider();
  provider.enqueue({ type: 'status', status: 403 });
  const corporate = gatewayFor(t, { provider, credential: { source: 'default', apiKey: DEFAULT_KEY } });
  await assert.rejects(corporate.chat(), { code: 'AI_UNAUTHORIZED' });
  let request = snapshotOperations().find((row) => row.operation === 'ai.request');
  assert.equal(request.errorCount, 1, 'kurumsal anahtara bağlı herkes etkilenir');
  assert.equal(request.topFailureCode, 'AI_UNAUTHORIZED');
  assert.equal(aiTelemetrySnapshot().lastFailure.code, 'AI_UNAUTHORIZED');

  resetTelemetryRegistryForTests();
  provider.enqueue({ type: 'status', status: 403 });
  const personal = gatewayFor(t, { provider });
  await assert.rejects(personal.chat(), { code: 'AI_UNAUTHORIZED' });
  request = snapshotOperations().find((row) => row.operation === 'ai.request');
  assert.equal(request.errorCount, 0, 'kişisel anahtarın yetkisi yalnızca o kullanıcıyı anlatır');
  assert.equal(aiTelemetrySnapshot().lastFailure, null);
});
