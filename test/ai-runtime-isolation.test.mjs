/**
 * Yapay zekâ · olağan Rota işleyişinden yalıtım, telemetri ve sağlık.
 *
 * Temel mimari kural: yavaş, takılı ya da aşırı yüklü bir yapay zekâ isteği
 * anlık görüntüyü, kaydı ve olağan SQL işlerini BEKLETMEZ. Yapay zekâ yolu
 * SQL bağlantısı ya da işlemi tutmaz, açık bir SQL işlemi içinde çalışmayı
 * reddeder ve telemetrisi hiçbir koşulda ne kendini ne de Rota'yı bozar.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { corporateSeed, createActualStack, CORPORATE_ROOT_WBS_ID } from './helpers/actualStack.mjs';
import { createFakeAiProvider } from './helpers/fakeAiProvider.mjs';
import {
  DEFAULT_KEY,
  MASTER_KEY,
  PERSONAL_KEY_A,
  SICIL_A,
  SICIL_B,
  aiRequest,
  captureConsole,
  createAiStack,
  probeRoute,
  readJson,
  runProbe,
  saveKey
} from './helpers/aiStack.mjs';
import { createNewTask } from '../src/state/appState.js';

const { checkAssistantConversationSchema } = await import('../src/server/ai/assistant/assistantService.js');
const { evidenceSchemaState } = await import('../src/server/ai/assistant/conversationStore.js');
const { aiRuntimeLoad, getAiGateway, resetAiRuntimeForTests, setAiProviderForTests } = await import('../src/server/ai/aiRuntime.js');
const { resetAiConfigCacheForTests } = await import('../src/server/ai/aiConfig.js');
const { resetAiModelRegistryForTests } = await import('../src/server/ai/modelRegistryLoader.js');
const { resetAiTelemetryForTests } = await import('../src/server/ai/aiTelemetry.js');
const { isWithinSqlTransaction, withSqlTransaction } = await import('../src/server/db/pool.js');
const { resetTelemetryRegistryForTests, snapshotOperations } = await import('../src/server/observability/telemetryRegistry.js');
const { summarizeApiWindow } = await import('../src/server/observability/systemHealthService.js');
const { resetIntegrationCacheForTests } = await import('../src/server/observability/integrationsService.js');
const { resetHealthProbeCacheForTests } = await import('../src/server/observability/healthProbes.js');
const { resetAdminActionLocksForTests } = await import('../src/server/observability/adminRequestContext.js');
const overviewRoute = await import('../src/app/api/mergen-rota/admin/system/overview/route.js');
const integrationsRoute = await import('../src/app/api/mergen-rota/admin/system/integrations/route.js');
const { COMPONENTS } = await import('../src/domain/observability/eventModel.js');
const { HEALTH_STATES } = await import('../src/domain/observability/healthModel.js');

const AI_ENV = {
  MERGEN_ROTA_AI_ENABLED: 'true',
  MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
  MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY,
  MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: MASTER_KEY
};

function resetAi() {
  resetAiRuntimeForTests();
  resetAiConfigCacheForTests();
  resetAiModelRegistryForTests();
  resetAiTelemetryForTests();
  resetTelemetryRegistryForTests();
}

/** Gerçek Sistem yığınının üstüne yapay zekâyı açar; sağlayıcı SQL işlem durumunu kaydeder. */
function enableAi(t, env = {}) {
  const previous = { ...process.env };
  Object.assign(process.env, AI_ENV, env);
  resetAi();
  const provider = createFakeAiProvider();
  const chatCompletion = provider.chatCompletion.bind(provider);
  provider.insideSqlTransaction = [];
  provider.chatCompletion = (input) => {
    provider.insideSqlTransaction.push(isWithinSqlTransaction());
    return chatCompletion(input);
  };
  setAiProviderForTests(provider);
  t.after(() => {
    setAiProviderForTests(null);
    resetAi();
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  });
  return provider;
}

async function until(predicate, rounds = 200) {
  for (let round = 0; round < rounds && !predicate(); round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(predicate(), 'beklenen durum oluşmadı');
}

function probeInBackground(signal) {
  const state = { settled: false, response: null };
  state.promise = probeRoute.POST(aiRequest('/probe', { method: 'POST', signal })).then((response) => {
    state.settled = true;
    state.response = response;
    return response;
  });
  return state;
}

async function createTask(stack) {
  const project = stack.project('P4417041');
  const task = createNewTask({ ...stack.state, workspaceMode: 'project', selectedProjectId: project.id }, undefined,
    'task-4d5e6f70-8192-4a3b-9c4d-5e6f7a8b9c0d');
  return stack.persistence.mutate('task/create', { type: 'task/add', task });
}

/* ── Temel yalıtım ────────────────────────────────────────── */

test('takılı bir yapay zekâ isteği sürerken anlık görüntü ve görev kaydı bağımsız tamamlanır', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  const provider = enableAi(t);
  provider.enqueue({ type: 'stall' });

  const client = new AbortController();
  t.after(() => client.abort());
  const ai = probeInBackground(client.signal);
  await provider.waitForActive(1);

  const reloaded = await stack.reload({ refreshMode: 'manual' });
  assert.ok(reloaded.projects.some((project) => project.code === 'P4417041'));
  const created = await createTask(stack);
  assert.equal(created.ok, true, created.error?.message);
  assert.equal(stack.db.tasks.length, 1);
  assert.equal(stack.db.tasks[0].WbsId, CORPORATE_ROOT_WBS_ID);

  assert.equal(ai.settled, false, 'yapay zekâ isteği hâlâ sürüyor');
  assert.equal(provider.activeCount, 1);
  // Model yanıtı beklenirken yapay zekâ yolu SQL işlemi ya da bağlantısı tutmaz.
  assert.deepEqual(provider.insideSqlTransaction, [false]);
  assert.equal(stack.db.statements.filter((entry) => entry.sql.includes('MR_AiUserCredentials')).length, 1);
  assert.ok(stack.db.transactions.every((entry) => entry.commitStatementIndex != null || entry.rollbackStatementIndex != null),
    'açık kalan SQL işlemi yoktur');

  client.abort();
  const response = await ai.promise;
  assert.equal(response.status, 499);
  assert.equal(provider.calls[0].aborted, true);
  assert.equal(aiRuntimeLoad().active, 0);
});

test('yapay zekâ kapasitesi dolduğunda istek bekletilmeden AI_BUSY alır; olağan uçlar etkilenmez', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  const provider = enableAi(t, {
    MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '2',
    MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '2',
    MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS: '0',
    MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: '0'
  });
  provider.enqueue({ type: 'stall' }, { type: 'stall' });
  const clients = [new AbortController(), new AbortController()];
  t.after(() => clients.forEach((client) => client.abort()));
  const running = clients.map((client) => probeInBackground(client.signal));
  await provider.waitForActive(2);

  const busy = await readJson(await probeRoute.POST(aiRequest('/probe', { method: 'POST' })));
  assert.equal(busy.status, 503);
  assert.equal(busy.body.error.code, 'AI_BUSY');
  assert.equal(busy.body.error.details.retryable, true);
  assert.equal(busy.headers.get('retry-after'), '2');
  assert.equal(provider.calls.length, 2, 'geri çevrilen istek sağlayıcıya gitmez');

  const reloaded = await stack.reload({ refreshMode: 'manual' });
  assert.ok(reloaded.projects.length > 0);
  assert.equal((await createTask(stack)).ok, true);

  for (const client of clients) client.abort();
  for (const entry of running) assert.equal((await entry.promise).status, 499);
  assert.deepEqual({ active: aiRuntimeLoad().active, queued: aiRuntimeLoad().queued }, { active: 0, queued: 0 });
  assert.equal(aiRuntimeLoad().counters.rejectedBusy, 1);
});

test('iki kullanıcının istekleri aynı anda yürür; tek kullanıcı herkesi serileştirmez', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  const provider = enableAi(t);
  provider.enqueue({ type: 'deferred' }, { type: 'deferred' });
  const first = probeInBackground();
  await provider.waitForActive(1);
  process.env.MERGEN_ROTA_DEV_SICIL = '900010';
  const second = probeInBackground();
  await provider.waitForActive(2);
  assert.equal(aiRuntimeLoad().activeUsers, 2);
  assert.equal(provider.peakActive, 2);
  provider.calls.forEach((call) => call.resolve());
  assert.equal((await first.promise).status, 200);
  assert.equal((await second.promise).status, 200);
  assert.equal(aiRuntimeLoad().active, 0);
});

test('ağ geçidi açık bir SQL işlemi içinde çalıştırılamaz', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  const provider = enableAi(t);
  await assert.rejects(
    withSqlTransaction(() => getAiGateway().completeChat({ profile: 'chat.fast', messages: [{ role: 'user', content: 'x' }] })),
    (error) => error.code === 'AI_INTERNAL_ERROR' && error.details.reason === 'SQL_TRANSACTION_ACTIVE'
  );
  assert.equal(provider.calls.length, 0);
});

/* ── Telemetri ────────────────────────────────────────────── */

test('yapay zekâ işlemleri kendi ad alanında ölçülür ve olağan API gecikme özetine karışmaz', async (t) => {
  const { provider } = createAiStack(t);
  const logs = captureConsole(t);
  await saveKey(PERSONAL_KEY_A);
  const apiBefore = summarizeApiWindow().count;
  assert.equal((await runProbe()).status, 200);
  provider.enqueue({ type: 'status', status: 503 });
  assert.equal((await runProbe()).status, 502);
  const operations = new Set(snapshotOperations().map((row) => row.operation));
  for (const name of ['ai.api.probe', 'ai.api.credential.save', 'ai.request', 'ai.provider.chat', 'ai.queue.wait']) {
    assert.ok(operations.has(name), `${name} ölçülmelidir`);
  }
  assert.equal([...operations].some((name) => name.startsWith('api.ai')), false);
  assert.equal(summarizeApiWindow().count, apiBefore, 'yavaş model yanıtları API P95 uyarısını kirletmez');
  const failed = snapshotOperations().find((row) => row.operation === 'ai.request');
  assert.equal(failed.errorCount, 1);
  assert.equal(failed.topFailureCode, 'AI_PROVIDER_UNAVAILABLE');
  const record = logs.map((line) => JSON.parse(line))
    .find((entry) => entry.component === 'AI' && entry.code === 'AI_PROVIDER_UNAVAILABLE');
  assert.ok(record, 'sağlayıcı hatası yapılandırılmış günlüğe yazılır');
  assert.deepEqual(
    { keySource: record.context.keySource, profile: record.context.profile, providerStatus: record.context.providerStatus },
    { keySource: 'personal', profile: 'chat.fast', providerStatus: 503 }
  );
});

test('telemetri ve günlük yazımı bozulsa da yapay zekâ isteği ve olağan uçlar çalışır', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  enableAi(t);
  const registryKey = Symbol.for('mergen-rota.telemetry-registry');
  const originalConsole = { error: console.error, warn: console.warn, info: console.info };
  globalThis[registryKey] = { buckets: null, recentEvents: null };
  for (const method of Object.keys(originalConsole)) {
    console[method] = () => { throw new Error('günlük hedefi kullanılamıyor'); };
  }
  t.after(() => {
    Object.assign(console, originalConsole);
    resetTelemetryRegistryForTests();
  });
  const probe = await readJson(await probeRoute.POST(aiRequest('/probe', { method: 'POST' })));
  assert.equal(probe.status, 200);
  assert.equal(probe.body.result.credentialSource, 'default');
  const reloaded = await stack.reload({ refreshMode: 'manual' });
  assert.ok(reloaded.projects.length > 0);
  // Manuel yenilemenin arka plan eşitlemesi bitmeden SQL ikizi kaldırılmaz; olağan yük yolu mevcut işi bekler.
  await stack.reload();
});

/* ── Sağlık ve Sistem Yönetimi ────────────────────────────── */

function adminReset(t) {
  const reset = () => {
    resetIntegrationCacheForTests();
    resetHealthProbeCacheForTests();
    resetAdminActionLocksForTests();
  };
  reset();
  t.after(reset);
}

async function overviewAi() {
  const response = await overviewRoute.GET(new Request('http://localhost/api/mergen-rota/admin/system/overview'));
  assert.equal(response.status, 200);
  const body = await response.json();
  return { body, ai: body.components.find((component) => component.key === COMPONENTS.AI) };
}

test('kapalı yapay zekâ genel sağlığı düşürmeyen “yapılandırılmamış” bileşendir', async (t) => {
  createAiStack(t, { env: { MERGEN_ROTA_AI_ENABLED: 'false' } });
  adminReset(t);
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.NOT_CONFIGURED);
  assert.equal(ai.label, 'Yapay zekâ hizmeti');
  assert.equal(ai.tab, 'entegrasyonlar');
});

test('sağlık yoklaması sağlayıcıyı çağırmaz; durum son temaslardan ve kapasiteden türetilir, gizli değer taşımaz', async (t) => {
  const { provider } = createAiStack(t, {
    env: { MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1', MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS: '0', MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: '0' }
  });
  adminReset(t);
  const initial = await overviewAi();
  assert.equal(initial.ai.state, HEALTH_STATES.UNKNOWN);
  assert.equal(provider.calls.length, 0);

  assert.equal((await runProbe()).status, 200);
  await checkAssistantConversationSchema();
  const healthy = await overviewAi();
  assert.equal(healthy.ai.state, HEALTH_STATES.HEALTHY);
  assert.match(healthy.ai.message, /Etkin 0\/8, sırada 0\/0/);
  assert.equal(healthy.ai.detail.telemetry.bySource.default, 1);
  assert.equal(healthy.ai.detail.registry.source, 'default');
  assert.equal(healthy.ai.detail.registry.profiles.find((entry) => entry.profile === 'chat.fast').available, true);
  assert.equal(provider.calls.length, 1, 'genel bakış sağlayıcıya istek göndermez');
  const text = JSON.stringify(healthy.body);
  for (const secret of [DEFAULT_KEY, MASTER_KEY, '127.0.0.1:9']) assert.equal(text.includes(secret), false, secret);

  provider.enqueue({ type: 'stall' });
  const client = new AbortController();
  t.after(() => client.abort());
  const running = probeInBackground(client.signal);
  await provider.waitForActive(1);
  const rejected = await runProbe();
  assert.equal(rejected.status, 503);
  assert.equal(rejected.body.error.details.scope, 'user');
  assert.equal(rejected.body.error.details.saturation, 'user');
  // Tek kullanıcının kendi sınırı hizmetin dolu olduğunu göstermez.
  const ownLimit = await overviewAi();
  assert.equal(ownLimit.ai.state, HEALTH_STATES.HEALTHY);
  assert.doesNotMatch(ownLimit.ai.message, /Kapasite doldu/);
  assert.match(ownLimit.ai.message, /Etkin 1\/8/);
  assert.ok(ownLimit.ai.detail.telemetry.lastUserLimitAt, 'kullanıcı sınırı yine de izlenir');
  client.abort();
  assert.equal((await running.promise).status, 499);
});

test('paylaşılan kapasite dolunca ya da sırada süre dolunca uyarı verilir; yalnız sıra baskısı ret iddia etmez', async (t) => {
  // Sıra süresi uzundur: sıra baskısı ve AI_BUSY adımları duvar saatine bağlı
  // değildir. Sıra süre aşımı ayrıca sahte saatle üretilir.
  const { provider, useSicil } = createAiStack(t, {
    env: {
      MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: '1',
      MERGEN_ROTA_AI_MAX_ACTIVE_PER_USER: '1',
      MERGEN_ROTA_AI_MAX_QUEUED_REQUESTS: '1',
      MERGEN_ROTA_AI_MAX_QUEUED_PER_USER: '1',
      MERGEN_ROTA_AI_QUEUE_TIMEOUT_MS: '60000'
    }
  });
  adminReset(t);
  assert.equal((await runProbe()).status, 200);
  provider.enqueue({ type: 'stall' });
  const client = new AbortController();
  t.after(() => client.abort());
  const running = probeInBackground(client.signal);
  await provider.waitForActive(1);

  // Sırada bekleyen tek istek: sıra baskısı var, geri çevrilen istek yok.
  useSicil(SICIL_B);
  const queuedClient = new AbortController();
  const queued = probeInBackground(queuedClient.signal);
  await until(() => aiRuntimeLoad()?.queued === 1);
  useSicil(SICIL_A);
  const pressure = await overviewAi();
  assert.equal(pressure.ai.state, HEALTH_STATES.WARNING);
  assert.match(pressure.ai.message, /Sıra dolmak üzere; henüz geri çevrilen istek yok/);
  assert.doesNotMatch(pressure.ai.message, /geri çevrildi/);
  queuedClient.abort();
  assert.equal((await queued.promise).status, 499);

  // Sırada süresi dolan istek paylaşılan kapasite baskısıdır.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  useSicil(SICIL_B);
  const expiring = probeInBackground();
  await until(() => aiRuntimeLoad()?.queued === 1);
  t.mock.timers.tick(60000);
  const timedOut = await readJson(await expiring.promise);
  assert.equal(timedOut.body.error.code, 'AI_QUEUE_TIMEOUT');
  useSicil(SICIL_A);
  const afterTimeout = await overviewAi();
  assert.equal(afterTimeout.ai.state, HEALTH_STATES.WARNING);
  assert.match(afterTimeout.ai.message, /sırada beklerken süre doldu/);

  // Paylaşılan sıra doluyken reddedilen istek: kapasite doldu.
  useSicil(SICIL_B);
  const waitingClient = new AbortController();
  const waiting = probeInBackground(waitingClient.signal);
  await until(() => aiRuntimeLoad()?.queued === 1);
  useSicil(SICIL_A);
  const rejected = await runProbe();
  assert.equal(rejected.status, 503);
  assert.equal(rejected.body.error.code, 'AI_BUSY');
  assert.equal(rejected.body.error.details.scope, 'global');
  const busy = await overviewAi();
  assert.match(busy.ai.message, /Kapasite doldu; bazı istekler geri çevrildi/);
  waitingClient.abort();
  await waiting.promise;
  client.abort();
  assert.equal((await running.promise).status, 499);
});

test('hatalı yapılandırma uyarı olarak ve yalnızca ayar ADLARIYLA bildirilir', async (t) => {
  createAiStack(t, { env: { MERGEN_ROTA_AI_BASE_URL: 'http://ai.example.internal/v1', MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: 'çok' } });
  adminReset(t);
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.deepEqual(ai.detail.configuration.issues.sort(), ['MERGEN_ROTA_AI_BASE_URL', 'MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS']);
  assert.equal(JSON.stringify(ai).includes('ai.example.internal'), false);
  assert.equal(JSON.stringify(ai).includes('çok'), false);
});

test('Entegrasyonlar kartı yapay zekâ sağlayıcısını listeler; bağlantı testi üretim yapmaz ve süre sınırlıdır', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  const list = await (await integrationsRoute.GET(new Request('http://localhost/integrations'))).json();
  const card = list.integrations.find((integration) => integration.id === 'ai-provider');
  assert.deepEqual({ label: card.label, configured: card.configured, testable: card.testable }, {
    label: 'Yapay zekâ sağlayıcısı', configured: true, testable: true
  });
  assert.equal(JSON.stringify(list).includes(DEFAULT_KEY), false);

  const post = () => integrationsRoute.POST(new Request('http://localhost/integrations', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ integrationId: 'ai-provider' })
  }));
  const ok = await (await post()).json();
  assert.equal(ok.result.ok, true);
  // Kurumsal anahtarla alınan liste, ucun rastgele bir denetim anahtarını
  // reddettiği görüldükten sonra GÖNDERİLEN anahtarın kanıtı sayılır.
  assert.deepEqual(provider.calls.map((call) => [call.kind, call.control ? 'control' : call.apiKey]), [['models', DEFAULT_KEY], ['models', 'control']]);
  // Kart, son bağlantı testinin süresini gösterir.
  const tested = (await (await integrationsRoute.GET(new Request('http://localhost/integrations'))).json())
    .integrations.find((integration) => integration.id === 'ai-provider');
  assert.equal(typeof tested.durationMs, 'number');
  assert.equal(tested.durationMs, ok.result.durationMs);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  provider.enqueue({ type: 'stall' });
  const pending = post();
  await provider.waitForActive(1);
  t.mock.timers.tick(6000);
  const timedOut = await (await pending).json();
  assert.equal(timedOut.result.ok, false);
  assert.equal(timedOut.result.code, 'PROBE_TIMEOUT');
  assert.equal(provider.calls.at(-1).aborted, true);
});


test('araçlar açıkken bağlantı testi 0018 kanıt şeması durumunu yeniler', async (t) => {
  const { db } = createAiStack(t, {
    env: { MERGEN_ROTA_AI_TOOLS_ENABLED: 'true' },
    seed: { aiEvidenceSchemaMissing: true }
  });
  adminReset(t);
  assert.equal(evidenceSchemaState().ready, null);
  const tested = await postIntegrationTest('ai-provider');
  assert.equal(tested.result.ok, false);
  assert.equal(tested.result.code, 'EVIDENCE_SCHEMA_MISSING');
  assert.equal(evidenceSchemaState().ready, false);

  db.aiEvidenceSchemaMissing = false;
  const installed = await postIntegrationTest('ai-provider');
  assert.equal(installed.result.ok, true);
  assert.equal(evidenceSchemaState().ready, true, 'bağlantı testi taze eksik önbelleğini atlar');

  db.aiEvidenceSchemaMissing = true;
  const removed = await postIntegrationTest('ai-provider');
  assert.equal(removed.result.ok, false);
  assert.equal(removed.result.code, 'EVIDENCE_SCHEMA_MISSING');
  assert.equal(evidenceSchemaState().ready, false, 'bağlantı testi taze hazır önbelleğini atlar');
});

/* ── Sağlık doğruluğu ve bağlantı testi ───────────────────── */

const { recordProviderCall } = await import('../src/server/ai/aiTelemetry.js');
const performanceRoute = await import('../src/app/api/mergen-rota/admin/system/performance/route.js');

function postIntegrationTest(integrationId) {
  return integrationsRoute.POST(new Request('http://localhost/integrations', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ integrationId })
  })).then((response) => response.json());
}

const stacks = new WeakMap();
const stackOf = (t) => stacks.get(t);

async function aiCard() {
  const list = await (await integrationsRoute.GET(new Request('http://localhost/integrations'))).json();
  return list.integrations.find((integration) => integration.id === 'ai-provider');
}

test('yapılandırılmış dosya kaydı okunmadan bileşen sağlıklı görünmez; bağlantı testi kaydı da okur', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-health-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify({
    version: 1,
    models: [{ id: 'hizli-model', capabilities: ['chat'] }],
    profiles: { 'chat.fast': { model: 'hizli-model' }, 'chat.general': { model: 'hizli-model' } }
  }), 'utf8');
  stacks.set(t, createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } }));
  adminReset(t);
  recordProviderCall({ operation: 'ai.provider.models', latencyMs: 5 });
  const idle = await overviewAi();
  assert.equal(idle.ai.state, HEALTH_STATES.UNKNOWN, 'taze temas, okunmamış kaydı sağlıklı göstermez');
  assert.match(idle.ai.message, /Model kaydı henüz yüklenmedi/);

  const { provider } = stackOf(t);
  // Uç, kayıttaki `chat.fast` modelini listeler.
  provider.enqueue({ type: 'reply', models: ['hizli-model'] });
  const tested = await postIntegrationTest('ai-provider');
  assert.equal(tested.result.ok, true);
  const ready = await overviewAi();
  assert.equal(ready.ai.state, HEALTH_STATES.HEALTHY);
  assert.equal(ready.ai.detail.registry.source, 'file');
});

test('geçersiz etkinleştirme değeri bilinçli kapatmadan ayrılır ve yapılandırma hatası olarak bildirilir', async (t) => {
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_ENABLED: 'tru' } });
  adminReset(t);
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.deepEqual(ai.detail.configuration.issues, ['MERGEN_ROTA_AI_ENABLED']);
  const card = await aiCard();
  assert.equal(card.state, HEALTH_STATES.WARNING);
  assert.deepEqual(card.detail.missing, ['MERGEN_ROTA_AI_ENABLED']);
  const probe = await runProbe();
  assert.equal(probe.status, 503);
  assert.equal(probe.body.error.code, 'AI_CONFIGURATION_ERROR');
  assert.equal(provider.calls.length, 0);
});

test('kurumsal anahtar yokken kişisel anahtar tablosu doğrulanmadan sağlıklı denmez; eksik tablo uyarıdır', async (t) => {
  const { db } = createAiStack(t, { env: { MERGEN_ROTA_AI_DEFAULT_API_KEY: null } });
  adminReset(t);
  db.aiCredentialSchemaMissing = true;
  recordProviderCall({ operation: 'ai.provider.models', latencyMs: 5 });
  const unverified = await overviewAi();
  assert.equal(unverified.ai.state, HEALTH_STATES.UNKNOWN);
  assert.match(unverified.ai.message, /Kişisel anahtar tablosu henüz doğrulanmadı/);

  const missing = await postIntegrationTest('ai-provider');
  assert.equal(missing.result.ok, false);
  assert.equal(missing.result.code, 'CREDENTIAL_SCHEMA_MISSING');
  const warned = await overviewAi();
  assert.equal(warned.ai.state, HEALTH_STATES.WARNING);
  assert.match(warned.ai.message, /Kişisel anahtar tablosu \(0016\) kurulmamış/);

  db.aiCredentialSchemaMissing = false;
  const fixed = await postIntegrationTest('ai-provider');
  assert.equal(fixed.result.ok, true);
  assert.equal(fixed.result.code, 'AUTHENTICATION_REQUIRED');
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('bağlantı testinde reddedilen kurumsal anahtar ve beklenmeyen yanıt önceki başarıya rağmen uyarıdır', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  assert.equal((await aiCard()).state, HEALTH_STATES.HEALTHY);

  provider.enqueue({ type: 'status', status: 401 });
  const rejected = await postIntegrationTest('ai-provider');
  assert.equal(rejected.result.code, 'DEFAULT_KEY_REJECTED');
  const card = await aiCard();
  assert.equal(card.state, HEALTH_STATES.WARNING, 'reddedilen kurumsal anahtar sağlıklı görünmez');
  assert.match(card.message, /AI_KEY_INVALID/);

  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  provider.enqueue({ type: 'status', status: 404 });
  const notFound = await postIntegrationTest('ai-provider');
  assert.equal(notFound.result.code, 'HTTP_404');
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.match(ai.message, /AI_CONFIGURATION_ERROR/);
});

test('olağan istekte reddedilen kurumsal anahtar uyarıdır; kişisel anahtarın oran sınırı paylaşılan sağlığı düşürmez', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  assert.equal((await runProbe()).status, 200);
  provider.enqueue({ type: 'status', status: 403 });
  assert.equal((await runProbe()).body.error.code, 'AI_UNAUTHORIZED');
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.WARNING);

  assert.equal((await runProbe()).status, 200);
  await saveKey(PERSONAL_KEY_A);
  provider.enqueue({ type: 'status', status: 429, retryAfter: '5' });
  assert.equal((await runProbe()).body.error.code, 'AI_RATE_LIMITED');
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('aynı milisaniyede önce başarı sonra hata kaydedilirse son sonuç hatadır', async (t) => {
  // Yalnızca kurumsal anahtar: kişisel anahtar tablosunun doğrulanması bu sınamanın konusu değildir.
  createAiStack(t, { env: { MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: null } });
  adminReset(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-24T10:00:00.000Z') });
  recordProviderCall({ operation: 'ai.provider.chat', latencyMs: 5 });
  recordProviderCall({ operation: 'ai.provider.chat', latencyMs: 5, code: 'AI_PROVIDER_UNAVAILABLE' });
  const { ai } = await overviewAi();
  assert.equal(ai.detail.telemetry.provider.lastContactAt, ai.detail.telemetry.provider.lastFailureAt, 'damgalar eşittir');
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  recordProviderCall({ operation: 'ai.provider.chat', latencyMs: 5 });
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('yapay zekâ bağlantı testi sağlayıcı beklenirken SQL yönetim kilidi ve işlemi tutmaz', async (t) => {
  const { db } = createAiStack(t);
  adminReset(t);
  const before = db.transactions.length;
  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  assert.equal(db.transactions.length, before, 'yapay zekâ testi işlem açmaz');
  assert.equal(db.statements.some((entry) => entry.sql.includes('sp_getapplock') && entry.sql.includes('ai-provider')), false);
  await postIntegrationTest('database');
  assert.ok(db.transactions.length > before, 'veritabanı testi kilidini korur');
});

test('Performans ucu etkin ve sıradaki yapay zekâ isteği ölçümlerini döndürür', async (t) => {
  const { db } = createAiStack(t);
  adminReset(t);
  const bucket = new Date(Date.now() - 10 * 60 * 1000);
  bucket.setUTCSeconds(0, 0);
  db.telemetryGaugeSamples.push(
    { BucketStart: bucket, MetricKey: 'ai.active_requests', SampleCount: 2, ValueAvg: 3, ValueMin: 1, ValueMax: 5 },
    { BucketStart: bucket, MetricKey: 'ai.queued_requests', SampleCount: 2, ValueAvg: 1, ValueMin: 0, ValueMax: 2 }
  );
  const body = await (await performanceRoute.GET(new Request('http://localhost/performance?range=1h'))).json();
  assert.equal(body.ok, true);
  assert.equal(body.gauges['ai.active_requests'].length, 1);
  assert.equal(body.gauges['ai.active_requests'][0].value, 3);
  assert.equal(body.gauges['ai.queued_requests'][0].max, 2);
});

test('araç istenmeyen deneme isteğine metinsiz yanıt geçersiz sağlayıcı yanıtıdır', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  provider.enqueue({ type: 'empty' });
  const probe = await runProbe();
  assert.equal(probe.status, 502);
  assert.equal(probe.body.error.code, 'AI_PROVIDER_RESPONSE_INVALID');
  assert.equal(probe.body.error.details.reason, 'EMPTY_COMPLETION');
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING, 'metinsiz yanıt sağlıklı temas sayılmaz');
});

test('bayat sağlayıcı hatası süreç ömrü boyunca uyarı olarak kalmaz', async (t) => {
  createAiStack(t, { env: { MERGEN_ROTA_AI_CREDENTIAL_MASTER_KEY: null } });
  adminReset(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-24T10:00:00.000Z') });
  recordProviderCall({ operation: 'ai.provider.chat', latencyMs: 5, code: 'AI_PROVIDER_UNAVAILABLE' });
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.WARNING);
  t.mock.timers.tick(16 * 60 * 1000);
  const stale = await overviewAi();
  assert.equal(stale.ai.state, HEALTH_STATES.UNKNOWN);
  assert.match(stale.ai.message, /yakın zamanda erişilmedi/);
});

test('geçersiz kurumsal anahtar "anahtar yok" sayılıp anahtarsız sınanmaz; bağlantı testi başarısız olur', async (t) => {
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_DEFAULT_API_KEY: 'kisa anahtar' } });
  adminReset(t);
  const card = await aiCard();
  assert.equal(card.testable, true);
  const result = await postIntegrationTest('ai-provider');
  assert.equal(result.result.ok, false);
  assert.equal(result.result.code, 'DEFAULT_KEY_INVALID');
  assert.equal(provider.calls.length, 0, 'anahtarsız istek gönderilmez');
});

/* ── İnceleme düzeltmeleri: sağlık, bağlantı testi, yük ölçümü ── */

const { sampleAiLoad } = await import('../src/server/ai/aiRuntime.js');
const { snapshotGauges } = await import('../src/server/observability/telemetryRegistry.js');

function postIntegration(integrationId, { headers = {}, signal } = {}) {
  return integrationsRoute.POST(new Request('http://localhost/integrations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ integrationId }),
    ...(signal ? { signal } : {})
  }));
}

test('kişisel anahtarla yapılan başarılı istek kurumsal anahtarın reddini gizlemez', async (t) => {
  const { provider, useSicil } = createAiStack(t);
  adminReset(t);
  // B kurumsal anahtarla çalışır ve anahtar reddedilir.
  useSicil(SICIL_B);
  provider.enqueue({ type: 'status', status: 401 });
  assert.equal((await runProbe()).body.error.code, 'AI_KEY_INVALID');
  // A kişisel anahtarla başarılı olur: sağlayıcıya erişim var, sorun sürüyor.
  useSicil(SICIL_A);
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await runProbe()).status, 200);
  const masked = await overviewAi();
  assert.equal(masked.ai.state, HEALTH_STATES.WARNING);
  assert.match(masked.ai.message, /Kurumsal anahtar son kullanımında reddedildi \(AI_KEY_INVALID\)/);
  // Yalnızca kurumsal anahtarla yapılan başarılı çağrı uyarıyı kaldırır.
  useSicil(SICIL_B);
  const recovered = await runProbe();
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  useSicil(SICIL_A);
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('boşta bekleyen isteğe bağlı yapay zekâ bileşeninin "bilinmiyor" durumu genel başlığı düşürmez', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  const idle = await overviewAi();
  assert.equal(idle.ai.state, HEALTH_STATES.UNKNOWN, 'bileşen listede görünür kalır');
  const others = idle.body.components.filter((component) => component.key !== COMPONENTS.AI && component.state !== HEALTH_STATES.NOT_CONFIGURED);
  const { aggregateHealthState } = await import('../src/domain/observability/healthModel.js');
  assert.equal(idle.body.state, aggregateHealthState(others), 'başlık yalnızca öteki bileşenlerden türetilir');
  // Uyarı ise başlığa yansır.
  provider.enqueue({ type: 'status', status: 503 });
  await runProbe();
  const warned = await overviewAi();
  assert.equal(warned.ai.state, HEALTH_STATES.WARNING);
  assert.notEqual(warned.body.state, HEALTH_STATES.HEALTHY);
});

test('kişisel anahtar saklama açıkken tablo, kurumsal anahtar tanımlı olsa da doğrulanır', async (t) => {
  const { db } = createAiStack(t);
  adminReset(t);
  db.aiCredentialSchemaMissing = true;
  const tested = await (await postIntegration('ai-provider')).json();
  assert.equal(tested.result.ok, false);
  assert.equal(tested.result.code, 'CREDENTIAL_SCHEMA_MISSING');
  assert.match(tested.result.message, /kişisel anahtarlar kaydedilemez/);
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.match(ai.message, /kişisel anahtar kaydedilemiyor, istekler yalnızca kurumsal anahtarla/);
});

test('bağlantı testi yapılandırma sorunlarını, herkese açık model listesini ve eksik sınama modelini başarı saymaz', async (t) => {
  const { provider, setEnv } = createAiStack(t, { env: { MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: 'çok' } });
  adminReset(t);
  const invalid = await (await postIntegration('ai-provider')).json();
  assert.equal(invalid.result.ok, false);
  assert.equal(invalid.result.code, 'CONFIGURATION_INVALID');

  setEnv({ MERGEN_ROTA_AI_MAX_ACTIVE_REQUESTS: null });
  // Anahtarsız istek de listeyi alıyor: kurumsal anahtar bu testle doğrulanamaz.
  provider.enqueue({ type: 'reply' }, { type: 'reply' });
  const open = await (await postIntegration('ai-provider')).json();
  assert.equal(open.result.ok, false);
  assert.equal(open.result.code, 'DEFAULT_KEY_UNVERIFIED');
  assert.equal((await overviewAi()).ai.state === HEALTH_STATES.HEALTHY, false, 'doğrulanamayan anahtar sağlıklı temas sayılmaz');

  // Uç yanıt veriyor ama `chat.fast` modeli listede yok.
  provider.enqueue({ type: 'reply', models: ['baska-model'] });
  const missing = await (await postIntegration('ai-provider')).json();
  assert.equal(missing.result.code, 'PROBE_MODEL_MISSING');
  assert.match(missing.result.message, /Nemotron-3\.5-Super-VL-120B-A12B-NVFP4/);
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
});

test('chat.fast profili kapatılmışsa sağlayıcı yanıt verse de bileşen sağlıklı değildir', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify({
    version: 1,
    models: [{ id: 'hizli-model', capabilities: ['chat'] }],
    profiles: { 'chat.fast': { model: 'hizli-model', enabled: false }, 'chat.general': { model: 'hizli-model' } }
  }), 'utf8');
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  adminReset(t);
  provider.enqueue({ type: 'reply', models: ['hizli-model'] });
  const tested = await (await postIntegration('ai-provider')).json();
  assert.equal(tested.result.ok, false);
  assert.equal(tested.result.code, 'PROBE_PROFILE_UNAVAILABLE');
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.match(ai.message, /Hızlı sohbet profili \(chat\.fast\) kullanılamıyor/);
});

test('uç yalnızca chat.fast modelini listeliyorsa Rota AI kip modelleri eksik sayılır', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-assistant-model-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify({
    version: 1,
    models: [
      { id: 'hizli-model', capabilities: ['chat'] },
      { id: 'genel-model', capabilities: ['chat'] },
      { id: 'derin-model', capabilities: ['chat', 'reasoning'] }
    ],
    profiles: {
      'chat.fast': { model: 'hizli-model' },
      'chat.general': { model: 'genel-model' },
      'chat.reasoning': { model: 'derin-model' }
    }
  }), 'utf8');
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  adminReset(t);
  provider.enqueue({ type: 'reply', models: ['hizli-model'] });
  const missing = await (await postIntegration('ai-provider')).json();
  assert.equal(missing.result.ok, false);
  assert.equal(missing.result.code, 'ASSISTANT_MODEL_MISSING');
  assert.match(missing.result.message, /genel-model, derin-model/);
  assert.equal((await overviewAi()).ai.state === HEALTH_STATES.HEALTHY, false);
  // Tek kullanılabilir kip, diğer kipin eksik modelini gizlemez.
  provider.enqueue({ type: 'reply', models: ['hizli-model', 'derin-model'] });
  const partial = (await (await postIntegration('ai-provider')).json()).result;
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'ASSISTANT_MODEL_MISSING');
  assert.match(partial.message, /genel-model/);
  provider.enqueue({ type: 'reply', models: ['hizli-model', 'genel-model', 'derin-model'] });
  assert.equal((await (await postIntegration('ai-provider')).json()).result.ok, true);
});

test('bağlantı testinin tamamı tek süre sınırındadır; bildirilen süre kurulum doğrulamasını kapsar', async (t) => {
  const { db, provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_DEFAULT_API_KEY: null } });
  adminReset(t);
  // Kurulum doğrulaması (şema denetimi) gerçek zamanda yavaş.
  let release;
  db.queryBarrier = { match: (sql) => sql.includes('AS SchemaReady'), entered: 0, released: new Promise((resolve) => { release = resolve; }) };
  const pending = postIntegration('ai-provider');
  await until(() => db.queryBarrier.entered === 1);
  await new Promise((resolve) => setTimeout(resolve, 60));
  release();
  const slow = await (await pending).json();
  assert.equal(slow.result.ok, true);
  assert.ok(slow.result.durationMs >= 50, `kurulum doğrulaması süreye dâhildir: ${slow.result.durationMs}`);

  // Sağlayıcı bütçenin çoğunu harcarsa şema denetimi YENİ bir süre almaz.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  db.queryBarrier = { match: (sql) => sql.includes('AS SchemaReady'), entered: 0, released: new Promise(() => {}) };
  provider.enqueue({ type: 'delay', ms: 5000 });
  const budgeted = postIntegration('ai-provider');
  await provider.waitForActive(1);
  t.mock.timers.tick(5000);
  await until(() => db.queryBarrier.entered === 1);
  t.mock.timers.tick(1000);
  const timedOut = await (await budgeted).json();
  assert.equal(timedOut.result.ok, false);
  assert.equal(timedOut.result.code, 'PROBE_TIMEOUT');
  db.queryBarrier = null;
});

test('yönetici isteği kesilince yapay zekâ bağlantı testi iptal edilir, sonuç yazılmaz ve kilit bırakılır', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  provider.enqueue({ type: 'stall' });
  const client = new AbortController();
  const pending = postIntegration('ai-provider', { signal: client.signal });
  await provider.waitForActive(1);
  client.abort();
  const cancelled = await (await pending).json();
  assert.equal(cancelled.result.code, 'PROBE_CANCELLED');
  assert.equal(provider.calls[0].aborted, true, 'kurumsal anahtarlı sağlayıcı isteği kesilir');
  assert.equal((await aiCard()).lastFailureAt, null, 'iptal bağlantı sonucu olarak kaydedilmez');
  const retried = await (await postIntegration('ai-provider')).json();
  assert.equal(retried.result.ok, true, 'süreç içi kilit hemen bırakılır');
});

test('bağlantı testi aynı sitedeki kardeş kaynaktan tetiklenemez', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  for (const headers of [{ origin: 'https://kardes.example.internal' }, { 'sec-fetch-site': 'same-site' }]) {
    const response = await postIntegration('ai-provider', { headers: { ...headers, 'content-type': 'text/plain' } });
    assert.equal(response.status, 403, JSON.stringify(headers));
  }
  assert.equal(provider.calls.length, 0, 'kurumsal anahtarlı çağrı yapılmaz');
  assert.equal((await postIntegration('ai-provider', { headers: { origin: 'http://localhost' } })).status, 200);
});

test('yapay zekâ yükü telemetri turunun ritminde, boştayken sıfır olarak örneklenir; kapalıyken yazılmaz', async (t) => {
  const { setEnv } = createAiStack(t);
  const at = Date.now();
  sampleAiLoad(at);
  sampleAiLoad(at + 1);
  const gauges = snapshotGauges({ sinceMs: at - 60000 });
  const active = gauges.filter((row) => row.metricKey === 'ai.active_requests');
  assert.equal(active.reduce((sum, row) => sum + row.count, 0), 2, 'çalışma zamanı kurulmadan da örneklenir');
  assert.ok(active.every((row) => row.max === 0));
  resetTelemetryRegistryForTests();
  setEnv({ MERGEN_ROTA_AI_ENABLED: 'false' });
  sampleAiLoad(at + 2);
  assert.equal(snapshotGauges({ sinceMs: at - 60000 }).filter((row) => row.metricKey.startsWith('ai.')).length, 0);
});

test('kira öncesi rehber denetimi ortak SQL havuzunda sınırlı eşzamanlılıkla çalışır', async (t) => {
  const { db, provider, useSicil } = createAiStack(t);
  let release;
  db.queryBarrier = {
    match: (sql) => sql.includes('MR_V_PeopleDirectory') && !sql.includes('MR_AiUserCredentials'),
    entered: 0,
    released: new Promise((resolve) => { release = resolve; })
  };
  // Bir doğrulama düşse bile bariyer açılır: bekleyen istekler test sürecini askıda bırakmaz.
  t.after(() => {
    db.queryBarrier = null;
    release();
  });
  const requests = [];
  for (const sicil of [SICIL_A, SICIL_B, SICIL_A]) {
    useSicil(sicil);
    requests.push(runProbe());
    await new Promise((resolve) => setImmediate(resolve));
  }
  await until(() => db.queryBarrier.entered === 2);
  for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(db.queryBarrier.entered, 2, 'en fazla iki rehber sorgusu aynı anda havuzu kullanır');
  db.queryBarrier = null;
  release();
  for (const response of await Promise.all(requests)) assert.equal(response.status, 200);
  assert.equal(provider.calls.length, 3);
});

test('bileşenin "son başarılı işlem" anı sağlayıcıya erişim değil, uçtan uca başarılı istektir', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  await saveKey(PERSONAL_KEY_A);
  provider.enqueue({ type: 'status', status: 401 });
  assert.equal((await runProbe()).body.error.code, 'AI_KEY_INVALID');
  const rejected = await overviewAi();
  assert.ok(rejected.ai.detail.telemetry.provider.lastContactAt, 'sağlayıcıya erişildi');
  assert.equal(rejected.ai.lastSuccessAt, null, 'reddedilen istek başarılı işlem olarak gösterilmez');
  assert.equal((await runProbe()).status, 200);
  const succeeded = await overviewAi();
  assert.equal(succeeded.ai.lastSuccessAt, succeeded.ai.detail.telemetry.lastSuccessAt);
  assert.ok(succeeded.ai.lastSuccessAt);
});

/* ── İnceleme düzeltmeleri: sağlık kararları ve ölçüm doğruluğu ── */

const { recordAiRequest, aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { testAiProviderConnection } = await import('../src/server/ai/aiHealth.js');

test('reddedilen kurumsal anahtar yaşlanarak sağlıklı görünmez; yalnızca kurumsal anahtarın kabulü uyarıyı kaldırır', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  provider.enqueue({ type: 'status', status: 401 });
  assert.equal((await runProbe()).body.error.code, 'AI_KEY_INVALID');
  t.mock.timers.tick(20 * 60 * 1000);
  // Kişisel anahtarla yapılan başarılı istek sağlayıcıya erişimi tazeler.
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await runProbe()).status, 200);
  const stale = await overviewAi();
  assert.equal(stale.ai.state, HEALTH_STATES.WARNING);
  assert.match(stale.ai.message, /Kurumsal anahtar son kullanımında reddedildi \(AI_KEY_INVALID\)/);
  // Kurumsal anahtarın kabul edildiği bağlantı testi uyarıyı kaldırır.
  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('sağlayıcıya ulaşmadan düşen hizmet hatası sağlıklı görünmez; sonraki başarılı istek uyarıyı kaldırır', async (t) => {
  const { db } = createAiStack(t);
  adminReset(t);
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await runProbe()).status, 200);
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
  // Anahtar tablosunun yetkisi alındı: istekler sağlayıcıya ulaşmadan düşer.
  db.aiCredentialPermissionDenied = true;
  const failed = await runProbe();
  assert.equal(failed.status, 500);
  assert.equal(failed.body.error.code, 'AI_INTERNAL_ERROR');
  const warned = await overviewAi();
  assert.equal(warned.ai.state, HEALTH_STATES.WARNING, 'taze sağlayıcı erişimi hizmet hatasını gizlemez');
  assert.match(warned.ai.message, /hizmet hatasıyla sonuçlandı \(AI_INTERNAL_ERROR\)/);
  db.aiCredentialPermissionDenied = false;
  assert.equal((await runProbe()).status, 200);
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
});

test('rehber denetimi kapısının dolması yapay zekâ kapasitesi gibi anlatılmaz', async (t) => {
  createAiStack(t);
  adminReset(t);
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await runProbe()).status, 200);
  recordAiRequest({ profile: 'chat.fast', code: 'AI_BUSY', details: { scope: 'global', saturation: 'directory' }, durationMs: 1 });
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.match(ai.message, /Kurumsal personel denetiminin \(SQL\) sınırlı kapasitesi doldu/);
  assert.doesNotMatch(ai.message, /Kapasite doldu|Etkin \d+\/\d+/, 'boştaki yapay zekâ sayaçları gösterilmez');
  assert.ok(ai.detail.telemetry.lastDirectoryBusyAt);
  assert.equal(ai.detail.telemetry.lastBusyAt, null);
});

test('kişisel anahtar tablosunun eski olumlu gözlemi sağlıklı demek için yetmez', async (t) => {
  createAiStack(t);
  adminReset(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await saveKey(PERSONAL_KEY_A);
  assert.equal((await runProbe()).status, 200);
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
  t.mock.timers.tick(16 * 60 * 1000);
  await checkAssistantConversationSchema();
  // Sağlayıcıya erişim taze, ama 0016 tablosu 16 dakikadır gözlenmedi.
  recordProviderCall({ operation: 'ai.provider.models', latencyMs: 5 });
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.UNKNOWN);
  assert.match(ai.message, /Kişisel anahtar tablosu yakın zamanda doğrulanmadı/);
});

test('önceki sağlıklı teması olan kart, başarısız bağlantı testinden (DEFAULT_KEY_UNVERIFIED) sonra sağlıklı görünmez', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  assert.equal((await aiCard()).state, HEALTH_STATES.HEALTHY);
  provider.enqueue({ type: 'reply' }, { type: 'reply' });
  const unverified = await postIntegrationTest('ai-provider');
  assert.equal(unverified.result.code, 'DEFAULT_KEY_UNVERIFIED');
  const card = await aiCard();
  assert.equal(card.state, HEALTH_STATES.WARNING);
  assert.match(card.message, /Son bağlantı testi başarısız oldu \(DEFAULT_KEY_UNVERIFIED\)/);
  assert.equal(card.lastFailureCode, 'DEFAULT_KEY_UNVERIFIED');
  // Başarılı yeni test kartı yeniden sağlıklı gösterir.
  assert.equal((await postIntegrationTest('ai-provider')).result.ok, true);
  assert.equal((await aiCard()).state, HEALTH_STATES.HEALTHY);
});

test('kurumsal anahtar kabul edilip model eksikse eski anahtar reddi değil asıl yapılandırma sorunu bildirilir', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  provider.enqueue({ type: 'status', status: 401 });
  assert.equal((await postIntegrationTest('ai-provider')).result.code, 'DEFAULT_KEY_REJECTED');
  assert.match((await overviewAi()).ai.message, /Kurumsal anahtar son kullanımında reddedildi/);
  provider.enqueue({ type: 'reply', models: ['baska-model'] });
  assert.equal((await postIntegrationTest('ai-provider')).result.code, 'PROBE_MODEL_MISSING');
  const { ai } = await overviewAi();
  assert.equal(ai.state, HEALTH_STATES.WARNING);
  assert.doesNotMatch(ai.message, /Kurumsal anahtar/);
  assert.match(ai.message, /AI_CONFIGURATION_ERROR/);
  assert.equal(ai.detail.telemetry.provider.defaultKey.lastFailureAt, null, 'kabul edilen anahtarın eski reddi temizlenir');
});

test('bağlantı testinin denetim isteği kendi gecikmesi ve sonucuyla ölçülür', async (t) => {
  const { provider } = createAiStack(t);
  adminReset(t);
  // Anahtarlı liste hızlı; denetim isteği süre sınırına kadar takılı kalır.
  provider.enqueue({ type: 'reply' }, { type: 'stall' });
  const result = await testAiProviderConnection({ timeoutMs: 300 });
  assert.equal(result.code, 'PROBE_TIMEOUT');
  const snapshot = aiTelemetrySnapshot();
  assert.equal(snapshot.latency.provider.count, 2, 'iki HTTP çağrısı ayrı ayrı örneklenir');
  assert.ok(snapshot.latency.provider.p95Ms >= 250, `süre aşımı denetim isteğinin gerçek süresiyle kaydedilir: ${snapshot.latency.provider.p95Ms}`);
  const models = snapshotOperations().find((row) => row.operation === 'ai.provider.models');
  assert.equal(models.count, 2);
  assert.equal(models.errorCount, 1);
});

test('kurumsal anahtar yokken 403 başarılı bağlantı sayılmaz; 401 erişimdir ama HTTP işlemi başarısız ölçülür', async (t) => {
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_DEFAULT_API_KEY: null } });
  adminReset(t);
  provider.enqueue({ type: 'status', status: 403 });
  const forbidden = await postIntegrationTest('ai-provider');
  assert.equal(forbidden.result.ok, false);
  assert.equal(forbidden.result.code, 'ACCESS_FORBIDDEN');
  const warned = await overviewAi();
  assert.equal(warned.ai.state, HEALTH_STATES.WARNING, 'erişim/ağ politikası reddi sağlıklı temas değildir');

  resetTelemetryRegistryForTests();
  const authRequired = await postIntegrationTest('ai-provider');
  assert.equal(authRequired.result.ok, true);
  assert.equal(authRequired.result.code, 'AUTHENTICATION_REQUIRED');
  const models = snapshotOperations().find((row) => row.operation === 'ai.provider.models');
  assert.equal(models.count, 1);
  assert.equal(models.errorCount, 1, 'anahtarsız 401 başarılı HTTP işlemi sayılmaz');
  assert.equal(aiTelemetrySnapshot().provider.lastOutcome, 'contact', 'sağlık izi erişimdir');
});

test('iki telemetri turu arasında başlayıp biten yük de örneklenir', async (t) => {
  const { provider } = createAiStack(t);
  const startedAt = Date.now();
  sampleAiLoad(startedAt);
  provider.enqueue({ type: 'delay', ms: 40 });
  assert.equal((await runProbe()).status, 200);
  assert.equal(aiRuntimeLoad().active, 0, 'örnek anında etkin istek yok');
  sampleAiLoad(Date.now());
  const active = snapshotGauges({ sinceMs: startedAt - 60000 }).filter((row) => row.metricKey === 'ai.active_requests');
  assert.equal(active.reduce((sum, row) => sum + row.count, 0), 2);
  assert.ok(active.some((row) => row.max > 0), 'tur arasındaki yük zaman ağırlıklı ortalamaya girer');
  assert.ok(active.every((row) => row.max <= 1));
});


test('0017 doğrulanmadan sağlık olumlu olmaz; eksik ve eski şema gözlemi görünür', async (t) => {
  const { db } = createAiStack(t);
  adminReset(t);
  assert.equal((await runProbe()).status, 200);
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.UNKNOWN);
  db.aiConversationSchemaMissing = true;
  await assert.rejects(checkAssistantConversationSchema());
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.WARNING);
  db.aiConversationSchemaMissing = false;
  await checkAssistantConversationSchema();
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.HEALTHY);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.timers.tick(16 * 60 * 1000);
  await saveKey(PERSONAL_KEY_A);
  recordProviderCall({ operation: 'ai.provider.models', latencyMs: 5 });
  const stale = await overviewAi();
  assert.equal(stale.ai.state, HEALTH_STATES.UNKNOWN);
  assert.match(stale.ai.message, /0017/);
});

test('yalnız chat.fast bulunan kayıt Rota AI sağlığını olumlu göstermez', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, JSON.stringify({ version: 1, models: [{ id: 'hizli-model', capabilities: ['chat'] }], profiles: { 'chat.fast': { model: 'hizli-model' } } }));
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  adminReset(t);
  provider.enqueue({ type: 'reply', models: ['hizli-model'] });
  const result = await postIntegrationTest('ai-provider');
  assert.equal(result.result.code, 'ASSISTANT_PROFILE_UNAVAILABLE');
  assert.equal((await overviewAi()).ai.state, HEALTH_STATES.WARNING);
});


test('geçici tur kapasitesi hatası beş dakikalık uyarı penceresini uzatmaz', async (t) => {
  createAiStack(t);
  adminReset(t);
  await saveKey(PERSONAL_KEY_A);
  await runProbe();
  await checkAssistantConversationSchema();
  const { recordAssistantTurn, recordAiRequest } = await import('../src/server/ai/aiTelemetry.js');
  const { aiHealthComponent } = await import('../src/server/ai/aiHealth.js');
  for (const code of ['AI_BUSY', 'AI_QUEUE_TIMEOUT']) {
    recordAiRequest({ profile: 'chat.general', code, details: { scope: 'global', saturation: 'model' }, durationMs: 1 });
    recordAssistantTurn({ code, details: { scope: 'global', saturation: 'model' } });
    assert.equal(aiHealthComponent().state, HEALTH_STATES.WARNING);
    const later = aiHealthComponent({ now: Date.now() + 6 * 60 * 1000 });
    assert.doesNotMatch(later.message, /Son Bilgin turu tamamlanamadı|Kapasite doldu|Kapasite yetersiz/);
  }
  recordAssistantTurn({ code: 'DATABASE_UNAVAILABLE', serviceFailure: true });
  assert.match(aiHealthComponent({ now: Date.now() + 6 * 60 * 1000 }).message, /Son Bilgin turu tamamlanamadı/);
});

test('yapay zekâ SQL kapılarının toplam yeri ortak havuzda olağan Rota için ayrılan bağlantıyı korur', async () => {
  const { aiSqlGateBudget, createAiSqlGate, AI_SQL_CONNECTION_BUDGET, AI_SQL_POOL_SIZE } = await import('../src/server/ai/aiSqlGate.js');
  await import('../src/server/ai/aiCredentialService.js');
  await import('../src/server/ai/tools/toolSqlGate.js');
  const { getSqlServerConfig } = await import('../src/server/db/config.js');
  const budget = aiSqlGateBudget();
  assert.deepEqual(Object.keys(budget.gates).sort(), ['conversation', 'credential', 'directory', 'domain-tools']);
  assert.ok(budget.total <= AI_SQL_CONNECTION_BUDGET, JSON.stringify(budget));
  assert.ok(AI_SQL_CONNECTION_BUDGET < AI_SQL_POOL_SIZE);
  const previous = { server: process.env.MERGEN_ROTA_DB_SERVER, database: process.env.MERGEN_ROTA_DB_DATABASE };
  process.env.MERGEN_ROTA_DB_SERVER = previous.server || 'localhost';
  process.env.MERGEN_ROTA_DB_DATABASE = previous.database || 'MergenRota';
  try {
    assert.equal(getSqlServerConfig().pool.max, AI_SQL_POOL_SIZE, 'bütçe gerçek havuz boyutuyla aynıdır');
  } finally {
    if (previous.server === undefined) delete process.env.MERGEN_ROTA_DB_SERVER; else process.env.MERGEN_ROTA_DB_SERVER = previous.server;
    if (previous.database === undefined) delete process.env.MERGEN_ROTA_DB_DATABASE; else process.env.MERGEN_ROTA_DB_DATABASE = previous.database;
  }
  assert.throws(() => createAiSqlGate({ name: 'extra', slots: AI_SQL_CONNECTION_BUDGET - budget.total + 1, queue: 1, perUserActive: 1, perUserQueued: 1, saturation: 'extra' }),
    /bütçesini aşıyor/);
  assert.equal(aiSqlGateBudget().gates.extra, undefined);
});

test('yapay zekâ kapalıyken olağan anlık görüntü ve görev kaydı yapay zekâya özgü SQL çalıştırmaz', async (t) => {
  const stack = await createActualStack(corporateSeed());
  t.after(() => stack.dispose());
  const before = stack.db.statements.length;
  await stack.reload({ refreshMode: 'manual' });
  const created = await createTask(stack);
  assert.equal(created.ok, true, created.error?.message);
  const statements = stack.db.statements.slice(before).map((entry) => entry.sql);
  assert.ok(statements.length > 0);
  for (const statement of statements) {
    assert.doesNotMatch(statement, /MR_Ai|rota-ai-tool|#AiDisclosure|evidenceSnapshotLimit/, statement.slice(0, 120));
  }
});
