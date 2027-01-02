/**
 * Yapay zekâ · model ve yetenek kaydı.
 *
 * İş kodu profili ister; profil → model eşlemesi veridir. Model dizisi
 * değiştiğinde yalnızca kayıt belgesi değişir. Bozuk kayıt sessizce
 * varsayılana düşmez.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAiStack, runProbe } from './helpers/aiStack.mjs';

const {
  AI_NO_PREPROCESSING,
  AI_PROFILES,
  AI_REPORT_PROFILES,
  AI_PROFILE_RESOLUTION_FAILURES,
  aiProfileRequirements,
  describeModelRegistry,
  resolveModelProfile,
  validateModelRegistry
} = await import('../src/domain/ai/aiModelRegistry.js');
const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { aiModelRegistryState, loadAiModelRegistry, resetAiModelRegistryForTests } = await import('../src/server/ai/modelRegistryLoader.js');
const operationalRegistry = JSON.parse(await readFile(new URL('../config/ai-model-registry.onprem.json', import.meta.url), 'utf8'));

function registry(overrides = {}) {
  return {
    version: 1,
    models: [
      { id: 'hizli-model', capabilities: ['chat', 'tools'] },
      { id: 'dusunen-model', capabilities: ['chat', 'reasoning'] },
      { id: 'gomme-model', capabilities: ['embedding'], contextTokens: 512 },
      { id: 'kapali-model', capabilities: ['chat'], enabled: false }
    ],
    profiles: {
      'chat.fast': { model: 'hizli-model', maxOutputTokens: 256 },
      'chat.reasoning': { model: 'dusunen-model', timeoutMs: 120000 },
      embedding: { model: 'gomme-model' }
    },
    ...overrides
  };
}

async function tempRegistryFile(t, document) {
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-registry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  await writeFile(file, typeof document === 'string' ? document : JSON.stringify(document), 'utf8');
  return file;
}

test('varsayılan kayıt geçerlidir ve her profil gerekli yetenekleri taşıyan bir modele çözülür', () => {
  const validated = validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY);
  assert.equal(validated.ok, true, JSON.stringify(validated.issues));
  for (const profile of Object.values(AI_PROFILES)) {
    const resolved = resolveModelProfile(validated.registry, profile);
    assert.equal(resolved.ok, true, profile);
    for (const capability of aiProfileRequirements(profile)) {
      assert.ok(resolved.route.capabilities.includes(capability), `${profile} → ${capability}`);
    }
  }
  const fast = resolveModelProfile(validated.registry, AI_PROFILES.CHAT_FAST).route;
  assert.equal(fast.provider, 'onprem');
  assert.equal(fast.maxOutputTokens, 512);
  // Hızlı profil düşünme kipine sahip olmayan güncel kurum içi modele bağlıdır.
  assert.equal(fast.model, 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4');
  assert.equal(fast.contextTokens, 114688);
});

for (const [source, document] of [['varsayılan', DEFAULT_AI_MODEL_REGISTRY], ['operasyonel JSON', operationalRegistry]]) {
  test(`${source}: yalnızca güncel ve desteklenen kurum içi modeller bulunur`, () => {
    const validated = validateModelRegistry(document);
    assert.equal(validated.ok, true, JSON.stringify(validated.issues));
    // 18.12.2026 katalog uzlaştırması: yeni modeller ekrandaki TAM kimliğiyle kayıtlıdır. Bu ekranlarda görünmeyen
    // Qwen3.8-27B ve Qwen3.6-35B-A3B yalnızca görünmedikleri için silinmez; canlı katalog doğrulaması bekler.
    assert.deepEqual([...validated.registry.models.keys()].sort(), [
      'VoxCPM2', 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4', 'Qwen4-35B-A3B', 'DeepSeek-V4.1-Flash-1214', 'Qwen3.8-Flash-Next-FP8', 'FLUX.2-dev',
      'intfloat/multilingual-e5-large', 'tts-1-hd', 'whisper-large-v3',
      'openai/gpt-oss-120b', 'Qwen3-Next-80B-A3B-Instruct', 'tts-1',
      'Qwen3-Embedding-8B', 'bge-reranker-v2-m3', 'Qwen3-Reranker-8B',
      'gemma-4-31B-it', 'Qwen3.6-35B-A3B', 'Qwen3-VL-8B-Instruct', 'Qwen3.8-27B'
    ].sort());
    // Eski, daha az belirgin kimlikler geri gelmez; yeteneği bilinmeyen özel hizmet (laya-multilingual) kayda alınmaz.
    for (const excluded of [
      'dall-e-3', 'Qwen3.5-397B-A17B-FP8', 'laya-multilingual',
      'Qwen3-30B-A3B-Instruct-2507', 'Qwen3-Coder-30B-A3B-Instruct',
      'Qwen2.5-VL-7B-Instruct', 'Qwen3-VL-30B-A3B-Instruct',
      'DeepSeek-V4.1-Flash-1017', 'DeepSeek-V4.1-Flash', 'Qwen3.8-Flash-Next'
    ]) {
      assert.equal(validated.registry.models.has(excluded), false, excluded);
    }
    for (const model of validated.registry.models.values()) {
      assert.equal(model.enabled, true, model.id);
      assert.equal(model.provider, 'onprem', model.id);
    }
  });

  test(`${source}: yeni modeller ve güncellenen yetenekler platform kataloğuyla eşleşir`, () => {
    const { registry: parsed } = validateModelRegistry(document);
    for (const [id, capabilities, contextTokens] of [
      ['Qwen3.8-Flash-Next-FP8', ['chat', 'tools', 'reasoning', 'vision'], 262144],
      ['Nemotron-3.5-Super-VL-120B-A12B-NVFP4', ['chat', 'tools', 'vision'], 114688],
      ['Qwen4-35B-A3B', ['chat', 'tools', 'reasoning', 'vision'], 262144],
      ['DeepSeek-V4.1-Flash-1214', ['chat', 'tools', 'reasoning', 'vision'], 524288],
      ['FLUX.2-dev', ['image.generation'], null],
      ['Qwen3-Reranker-8B', ['rerank'], 32768],
      ['bge-reranker-v2-m3', ['rerank'], 8192]
    ]) {
      const model = parsed.models.get(id);
      assert.ok(model, id);
      assert.deepEqual([...model.capabilities].sort(), [...capabilities].sort(), id);
      assert.equal(model.contextTokens, contextTokens, id);
    }
  });

  test(`${source}: tercih edilen modeller seçilir ve diğer profil eşlemeleri korunur`, () => {
    const { registry: parsed } = validateModelRegistry(document);
    const expectedProfiles = {
      'chat.fast': 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      'chat.general': 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      'chat.tools': 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      'chat.reasoning': 'Qwen4-35B-A3B',
      'chat.tools.reasoning': 'Qwen4-35B-A3B',
      'report.writer': 'DeepSeek-V4.1-Flash-1214',
      'report.writer.balanced': 'Qwen4-35B-A3B',
      'report.writer.fast': 'Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      vision: 'Qwen3-VL-8B-Instruct',
      embedding: 'intfloat/multilingual-e5-large',
      rerank: 'Qwen3-Reranker-8B',
      'speech.stt': 'whisper-large-v3',
      'speech.tts.fast': 'tts-1',
      'speech.tts.quality': 'tts-1-hd',
      'image.generation': 'FLUX.2-dev'
    };
    assert.deepEqual([...parsed.profiles.keys()].sort(), Object.keys(expectedProfiles).sort());
    for (const [profile, model] of Object.entries(expectedProfiles)) {
      const resolved = resolveModelProfile(parsed, profile);
      assert.equal(resolved.ok, true, profile);
      assert.equal(resolved.route.model, model, profile);
      for (const capability of aiProfileRequirements(profile)) {
        assert.ok(resolved.route.capabilities.includes(capability), `${profile} → ${capability}`);
      }
    }
  });
}

test('operasyonel JSON ile varsayılan kaydın modelleri, yetenekleri ve profil ayarları aynıdır', () => {
  const normalize = (document) => ({
    ...document,
    models: document.models.map((model) => ({ ...model, capabilities: [...model.capabilities].sort() }))
      .sort((left, right) => left.id.localeCompare(right.id))
  });
  assert.deepEqual(normalize(operationalRegistry), normalize(DEFAULT_AI_MODEL_REGISTRY));
});

test('profil yapılandırılmış modele çözülür; bilinmeyen, eksik ya da kapalı profil kararlı nedenle reddedilir', () => {
  const { registry: parsed } = validateModelRegistry(registry({
    profiles: {
      'chat.fast': { model: 'hizli-model', maxOutputTokens: 256 },
      'chat.general': { model: 'kapali-model', enabled: false },
      embedding: { model: 'gomme-model' }
    }
  }));
  const fast = resolveModelProfile(parsed, 'chat.fast');
  assert.deepEqual(
    { ok: fast.ok, model: fast.route.model, tokens: fast.route.maxOutputTokens, timeout: fast.route.timeoutMs },
    { ok: true, model: 'hizli-model', tokens: 256, timeout: null }
  );
  assert.equal(resolveModelProfile(parsed, 'chat.fastest').reason, AI_PROFILE_RESOLUTION_FAILURES.UNKNOWN_PROFILE);
  assert.equal(resolveModelProfile(parsed, '__proto__').reason, AI_PROFILE_RESOLUTION_FAILURES.UNKNOWN_PROFILE);
  assert.equal(resolveModelProfile(parsed, 'vision').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_NOT_CONFIGURED);
  assert.equal(resolveModelProfile(parsed, 'chat.general').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_DISABLED);
  const summary = describeModelRegistry(parsed);
  assert.deepEqual(summary.find((entry) => entry.profile === 'chat.fast'), {
    profile: 'chat.fast', label: 'Hızlı sohbet', model: 'hizli-model', available: true, reason: null
  });
  assert.equal(summary.find((entry) => entry.profile === 'vision').available, false);
});

test('geçersiz kayıt belgesi bütün sorunlarıyla reddedilir ve değerleri yansıtmaz', () => {
  const secretLookingId = 'sk-bu-bir-anahtar-degil-ama-yansitilmamali';
  const result = validateModelRegistry({
    version: 2,
    models: [
      { id: 'hizli-model', capabilities: ['chat', 'uçan-halı'] },
      { id: 'hizli-model', capabilities: ['chat'] },
      { id: 'uzak-model', provider: 'bulut', capabilities: ['chat'] },
      { id: 'gomme-model', capabilities: ['embedding'], contextTokens: -5 },
      { id: 'bos-yetenek', capabilities: [] },
      { id: ' ', capabilities: ['chat'] }
    ],
    profiles: {
      'chat.fast': { model: secretLookingId },
      embedding: { model: 'hizli-model' },
      'sohbet.super': { model: 'hizli-model' },
      'chat.general': { model: 'gomme-model', maxOutputTokens: 0 }
    }
  });
  assert.equal(result.ok, false);
  const text = result.issues.join('\n');
  for (const expected of [
    'version', 'models[0].capabilities', 'models[1].id', 'models[2].provider', 'models[3].contextTokens',
    'models[4].capabilities', 'models[5].id', 'profiles.chat.fast.model', 'profiles.embedding.model',
    'tanınmayan profil', 'profiles.chat.general.maxOutputTokens'
  ]) {
    assert.ok(text.includes(expected), `${expected} bildirilmelidir:\n${text}`);
  }
  assert.equal(text.includes(secretLookingId), false);
  assert.equal(validateModelRegistry(null).ok, false);
  assert.equal(validateModelRegistry({ version: 1, models: [], profiles: {} }).ok, false);
});

test('etkin profil kapalı modele ya da yeteneği eksik modele bağlanamaz', () => {
  const disabledModel = validateModelRegistry(registry({ profiles: { 'chat.fast': { model: 'kapali-model' } } }));
  assert.match(disabledModel.issues.join('\n'), /profiles\.chat\.fast\.model: etkin profil kapalı bir modele bağlanamaz/);
  const mismatch = validateModelRegistry(registry({ profiles: { 'chat.reasoning': { model: 'hizli-model' } } }));
  assert.match(mismatch.issues.join('\n'), /gerekli yeteneği taşımıyor \(reasoning\)/);
  const disabledProfile = validateModelRegistry(registry({ profiles: { 'chat.fast': { model: 'kapali-model', enabled: false } } }));
  assert.equal(disabledProfile.ok, true);
});

test('gömme modelinin ön işlemesi kapalı, belirteçli veridir ve profilin rotasına taşınır', () => {
  // Kurum içi gömme profili E5'in belgelenmiş önekleriyle çalışır; varsayılan kayıt ile operasyonel JSON aynıdır.
  for (const document of [DEFAULT_AI_MODEL_REGISTRY, operationalRegistry]) {
    const route = resolveModelProfile(validateModelRegistry(document).registry, AI_PROFILES.EMBEDDING).route;
    assert.deepEqual(route.preprocessing, { id: 'e5-query-passage', queryPrefix: 'query: ', documentPrefix: 'passage: ', truncateTokens: 512 });
    assert.equal(route.contextTokens, 512);
    assert.equal(Object.isFrozen(route.preprocessing), true);
  }
  // Ön işlemesi bildirilmeyen model önek kullanmaz; sohbet modeli de öyle.
  const plain = validateModelRegistry(registry()).registry;
  assert.deepEqual(resolveModelProfile(plain, AI_PROFILES.EMBEDDING).route.preprocessing, AI_NO_PREPROCESSING);
  assert.deepEqual(resolveModelProfile(plain, AI_PROFILES.CHAT_FAST).route.preprocessing, AI_NO_PREPROCESSING);
  const withPreprocessing = (preprocessing, id = 'gomme-model') => validateModelRegistry(registry({
    models: registry().models.map((model) => (model.id === id ? { ...model, preprocessing } : model))
  }));
  // Önekler kırpılmaz; yalnızca sorgu öneki de geçerlidir (ör. sorgu yönergesi).
  const instruction = validateModelRegistry(registry({ models: registry().models.map((model) => (model.id === 'gomme-model'
    ? { ...model, preprocessing: { id: 'sorgu-yonergesi.v1', queryPrefix: 'Instruct: x\nQuery: ' } } : model)) }));
  assert.equal(instruction.ok, true, JSON.stringify(instruction.issues));
  assert.deepEqual(resolveModelProfile(instruction.registry, AI_PROFILES.EMBEDDING).route.preprocessing,
    { id: 'sorgu-yonergesi.v1', queryPrefix: 'Instruct: x\nQuery: ', documentPrefix: '', truncateTokens: null });
  assert.equal(withPreprocessing({ id: 'none' }).ok, true);
  // Kesme sınırı modelin penceresine eşit olabilir; önekten bağımsızdır.
  assert.equal(resolveModelProfile(withPreprocessing({ id: 'none', truncateTokens: 512 }).registry, AI_PROFILES.EMBEDDING).route.preprocessing.truncateTokens, 512);
  for (const [preprocessing, issue, id] of [
    [{ id: 'e5', queryPrefix: 'query: ' }, /models\[0\]\.preprocessing: ön işleme yalnızca gömme modelinde/, 'hizli-model'],
    ['e5-query-passage', /models\[2\]\.preprocessing: ön işleme bir nesne olmalıdır/],
    [{ id: 'e5', queryPrefix: 'q: ', prefix: 'x' }, /models\[2\]\.preprocessing: tanınmayan alan "prefix"/],
    [{ queryPrefix: 'q: ' }, /models\[2\]\.preprocessing\.id: küçük harf/],
    [{ id: 'E5 Query', queryPrefix: 'q: ' }, /models\[2\]\.preprocessing\.id: küçük harf/],
    [{ id: 'none', queryPrefix: 'query: ' }, /models\[2\]\.preprocessing\.id: önek kullanılıyorsa/],
    [{ id: 'e5-query-passage' }, /models\[2\]\.preprocessing\.id: önek kullanılıyorsa/],
    [{ id: 'e5', queryPrefix: 7 }, /models\[2\]\.preprocessing\.queryPrefix: en fazla 200/],
    [{ id: 'e5', documentPrefix: 'p'.repeat(201) }, /models\[2\]\.preprocessing\.documentPrefix: en fazla 200/],
    // Yazılmış değer yokluk sayılmaz: `null` ön işleme ve `null` önek uzayı sessizce değiştiremez.
    [null, /models\[2\]\.preprocessing: ön işleme bir nesne olmalıdır/],
    [null, /models\[0\]\.preprocessing: ön işleme yalnızca gömme modelinde/, 'hizli-model'],
    [{ id: 'e5', queryPrefix: null }, /models\[2\]\.preprocessing\.queryPrefix: en fazla 200/],
    [{ id: 'e5', queryPrefix: 'q: ', truncateTokens: null }, /models\[2\]\.preprocessing\.truncateTokens: pozitif tam sayı/],
    [{ id: 'e5', queryPrefix: 'q: ', truncateTokens: 0 }, /models\[2\]\.preprocessing\.truncateTokens: pozitif tam sayı/],
    [{ id: 'e5', queryPrefix: 'q: ', truncateTokens: '512' }, /models\[2\]\.preprocessing\.truncateTokens: pozitif tam sayı/],
    [{ id: 'e5', queryPrefix: 'q: ', truncateTokens: 512.5 }, /models\[2\]\.preprocessing\.truncateTokens: pozitif tam sayı/],
    [{ id: 'e5', queryPrefix: 'q: ', truncateTokens: 513 }, /models\[2\]\.preprocessing\.truncateTokens: modelin bağlam penceresinden/]
  ]) {
    const result = withPreprocessing(preprocessing, id);
    assert.equal(result.ok, false, JSON.stringify(preprocessing));
    assert.match(result.issues.join('\n'), issue, JSON.stringify(preprocessing));
  }
});

test('uçun bildirdiği öteki model adları açık, kapalı ve tekil veridir; yalnızca yanıtındaki adı denetlenen modelde tanımlanır', () => {
  const withModels = (map) => validateModelRegistry(registry({
    models: [...registry().models.map((model) => map(model)), { id: 'sirala-model', capabilities: ['rerank'] }]
  }));
  const aliased = withModels((model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['gomme', 'org/gomme-model'] } : model));
  assert.equal(aliased.ok, true, JSON.stringify(aliased.issues));
  const route = resolveModelProfile(aliased.registry, AI_PROFILES.EMBEDDING).route;
  assert.deepEqual(route.reportedModels, ['gomme', 'org/gomme-model']);
  assert.equal(Object.isFrozen(route.reportedModels), true);
  assert.deepEqual(resolveModelProfile(aliased.registry, AI_PROFILES.CHAT_FAST).route.reportedModels, []);
  for (const [map, issue] of [
    [(model) => (model.id === 'hizli-model' ? { ...model, reportedModels: ['hizli'] } : model), /models\[0\]\.reportedModels: yalnızca gömme, yeniden sıralama ya da konuşma/],
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: null } : model), /models\[2\]\.reportedModels: modelin kendi kimliğinden farklı/],
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: [] } : model), /models\[2\]\.reportedModels: modelin kendi kimliğinden farklı/],
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['*'] } : model), /models\[2\]\.reportedModels: modelin kendi kimliğinden farklı/],
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['gomme-model'] } : model), /models\[2\]\.reportedModels: modelin kendi kimliğinden farklı/],
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['a', 'a'] } : model), /models\[2\]\.reportedModels: modelin kendi kimliğinden farklı/],
    // Başka bir modelin kimliği ya da adı kabul edilseydi gerçekten farklı bir modelin yanıtı bu rotayı karşılardı.
    [(model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['hizli-model'] } : model), /models\[2\]\.reportedModels: başka bir modelin/]
  ]) {
    const result = withModels(map);
    assert.equal(result.ok, false);
    assert.match(result.issues.join('\n'), issue);
  }
  const shared = validateModelRegistry(registry({ models: [
    ...registry().models.map((model) => (model.id === 'gomme-model' ? { ...model, reportedModels: ['ortak'] } : model)),
    { id: 'sirala-model', capabilities: ['rerank'], reportedModels: ['ortak'] }
  ] }));
  assert.match(shared.issues.join('\n'), /models\[4\]\.reportedModels: başka bir modelin/);
});

test('model dizisi iş kodu değişmeden değişir: kayıt dosyası profili başka modele yönlendirir', async (t) => {
  const file = await tempRegistryFile(t, registry({ profiles: { 'chat.fast': { model: 'hizli-model', maxOutputTokens: 32 } } }));
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  const probe = await runProbe();
  assert.equal(probe.status, 200);
  assert.equal(probe.body.result.model, 'hizli-model');
  assert.equal(probe.body.result.profile, 'chat.fast');
  assert.equal(provider.calls[0].model, 'hizli-model');
  // Profilin çıktı sınırı çağıranın isteğini daraltır.
  assert.equal(provider.calls[0].maxOutputTokens, 32);
  assert.equal(aiModelRegistryState().source, 'file');
});

test('okunamayan ya da geçersiz kayıt dosyası varsayılana düşmez; yapılandırma hatası verir ve beklemeden sonra yeniden denenir', async (t) => {
  const broken = await tempRegistryFile(t, '{ "version": 1, "models": [ bozuk');
  const { provider, setEnv } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: broken } });
  const probe = await runProbe();
  assert.equal(probe.status, 503);
  assert.equal(probe.body.error.code, 'AI_CONFIGURATION_ERROR');
  assert.equal(probe.body.error.details.reason, 'MODEL_REGISTRY_INVALID');
  assert.equal(provider.calls.length, 0);
  assert.equal(aiModelRegistryState().status, 'error');
  assert.match(aiModelRegistryState().issues[0], /ayrıştırılamadı/);

  const invalid = await tempRegistryFile(t, registry({ profiles: { 'chat.fast': { model: 'olmayan-model' } } }));
  setEnv({ MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: invalid });
  assert.equal((await runProbe()).body.error.details.reason, 'MODEL_REGISTRY_INVALID');
  assert.match(aiModelRegistryState().issues.join('\n'), /profiles\.chat\.fast\.model/);

  setEnv({ MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: path.join(path.dirname(invalid), 'yok.json') });
  assert.equal((await runProbe()).body.error.details.reason, 'MODEL_REGISTRY_INVALID');
  assert.match(aiModelRegistryState().issues[0], /okunamadı/);
});

test('bozuk kayıt dosyası düzeltildiğinde bekleme süresi dolunca yeniden okunur', async (t) => {
  const file = await tempRegistryFile(t, '[]');
  resetAiModelRegistryForTests();
  t.after(() => resetAiModelRegistryForTests());
  let now = 1000;
  await assert.rejects(loadAiModelRegistry({ path: file, now: () => now }), { code: 'AI_CONFIGURATION_ERROR' });
  await writeFile(file, JSON.stringify(registry()), 'utf8');
  now += 1000;
  await assert.rejects(loadAiModelRegistry({ path: file, now: () => now }), { code: 'AI_CONFIGURATION_ERROR' }, 'bekleme sürerken yeniden okunmaz');
  now += 30000;
  const loaded = await loadAiModelRegistry({ path: file, now: () => now });
  assert.equal(resolveModelProfile(loaded, 'chat.fast').route.model, 'hizli-model');
});

test('kapalı ya da tanımsız yetenek istendiğinde sağlayıcı çağrılmaz', async (t) => {
  const file = await tempRegistryFile(t, registry({ profiles: { 'chat.fast': { model: 'hizli-model', enabled: false } } }));
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file } });
  const probe = await runProbe();
  assert.equal(probe.status, 503);
  assert.equal(probe.body.error.code, 'AI_CONFIGURATION_ERROR');
  assert.equal(probe.body.error.details.reason, 'PROFILE_DISABLED');
  assert.equal(probe.body.error.message, 'İstenen yapay zekâ yeteneği yapılandırılmamış.');
  assert.equal(provider.calls.length, 0);
});

test('iş kodu somut model adı içermez; model adları yalnızca kayıt verisinde durur', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const modelIds = DEFAULT_AI_MODEL_REGISTRY.models.map((model) => model.id);
  const walk = async (directory) => (await Promise.all((await readdir(directory, { withFileTypes: true })).map((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  }))).flat();
  const files = (await walk(path.join(root, 'src'))).filter((file) => /\.(js|jsx)$/.test(file)
    && !file.endsWith(path.join('server', 'ai', 'defaultModelRegistry.js')));
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const id of modelIds) assert.equal(source.includes(`'${id}'`), false, `${path.relative(root, file)} → ${id}`);
  }
});

test('tanınmayan alan yazım hatası sayılır: güvenlik sınırı sessizce kalkmaz', () => {
  const typo = validateModelRegistry(registry({
    models: [
      { id: 'hizli-model', capabilities: ['chat', 'tools'], maxConcurreny: 1 },
      { id: 'gomme-model', capabilities: ['embedding'] }
    ],
    profiles: {
      'chat.fast': { model: 'hizli-model', timeoutMS: 5000, maxOutputToken: 64 },
      embedding: { model: 'gomme-model' }
    }
  }));
  assert.equal(typo.ok, false);
  const text = typo.issues.join('\n');
  assert.match(text, /models\[0\]: tanınmayan alan "maxConcurreny"/);
  assert.match(text, /profiles\.chat\.fast: tanınmayan alan "timeoutMS"/);
  assert.match(text, /profiles\.chat\.fast: tanınmayan alan "maxOutputToken"/);
  const topLevel = validateModelRegistry({ ...registry(), modeller: [] });
  assert.match(topLevel.issues.join('\n'), /\$: tanınmayan alan "modeller"/);
  // Alan adı değer gibi yansıtılmaz; biçimsiz ad gizlenir.
  const odd = validateModelRegistry(registry({ models: [{ id: 'hizli-model', capabilities: ['chat'], 'sk anahtar?': 1 }] }));
  assert.match(odd.issues.join('\n'), /tanınmayan alan \(geçersiz ad\)/);
  // Güncel kurum içi katalog ve varsayılan kayıt yalnızca tanınan alanları kullanır.
  assert.equal(validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY).ok, true);
});

test('etkin profilin çıktı sınırı modelin bağlam penceresini aşamaz', () => {
  const tooLarge = validateModelRegistry(registry({
    models: [{ id: 'kucuk-model', capabilities: ['chat'], contextTokens: 32 }],
    profiles: { 'chat.fast': { model: 'kucuk-model', maxOutputTokens: 512 } }
  }));
  assert.equal(tooLarge.ok, false);
  assert.match(tooLarge.issues.join('\n'), /profiles\.chat\.fast\.maxOutputTokens: modelin bağlam penceresinden/);
  const disabled = validateModelRegistry(registry({
    models: [{ id: 'kucuk-model', capabilities: ['chat'], contextTokens: 32 }],
    profiles: { 'chat.fast': { model: 'kucuk-model', maxOutputTokens: 512, enabled: false } }
  }));
  assert.equal(disabled.ok, true, 'kapalı profil istek üretmez');
  const fits = validateModelRegistry(registry({
    models: [{ id: 'kucuk-model', capabilities: ['chat'], contextTokens: 512 }],
    profiles: { 'chat.fast': { model: 'kucuk-model', maxOutputTokens: 512 } }
  }));
  assert.equal(fits.ok, true);
});

test('UTF-8 BOM ile kaydedilmiş geçerli kayıt dosyası okunur', async (t) => {
  const file = await tempRegistryFile(t, `﻿${JSON.stringify(registry())}`);
  resetAiModelRegistryForTests();
  t.after(() => resetAiModelRegistryForTests());
  const loaded = await loadAiModelRegistry({ path: file });
  assert.equal(resolveModelProfile(loaded, 'chat.fast').route.model, 'hizli-model');
});

test('boyut sınırı okunan baytlara uygulanır: boyutunu bildirmeyen büyük dosya da reddedilir', async (t) => {
  resetAiModelRegistryForTests();
  t.after(() => resetAiModelRegistryForTests());
  const tooLarge = await tempRegistryFile(t, JSON.stringify({ ...registry(), padding: 'x'.repeat(300 * 1024) }));
  await assert.rejects(loadAiModelRegistry({ path: tooLarge }), { code: 'AI_CONFIGURATION_ERROR' });
  assert.match(aiModelRegistryState().issues[0], /izin verilen boyutu \(256 KiB\) aşıyor/);

  // `/proc` dosyaları `stat` ile 0 bayt görünür ama okunduğunda çok daha
  // büyüktür: sınır yalnızca `stat` sonucuna dayansaydı bu dosya okunurdu.
  const { existsSync, statSync } = await import('node:fs');
  const procFile = '/proc/kallsyms';
  if (!existsSync(procFile) || statSync(procFile).size !== 0) {
    t.diagnostic('`/proc/kallsyms` bu ortamda yok; okunan bayt sınırı dolaylı sınanmadı.');
    return;
  }
  resetAiModelRegistryForTests();
  await assert.rejects(loadAiModelRegistry({ path: procFile }), { code: 'AI_CONFIGURATION_ERROR' });
  // Genel okuma hatası değil, OKUNAN bayt sınırı reddetti.
  assert.match(aiModelRegistryState().issues[0], /izin verilen boyutu \(256 KiB\) aşıyor/);
});

test('süre aşımına uğrayan dosya okuması bitmeden yeni okuma başlatılmaz', { skip: process.platform === 'win32' }, async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { open: openFile, unlink } = await import('node:fs/promises');
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-registry-fifo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  // Yazıcısı olmayan FIFO'yu açmak, erişilemeyen bir UNC paylaşımı gibi askıda kalır.
  execFileSync('mkfifo', [file]);
  resetAiModelRegistryForTests();
  t.after(() => resetAiModelRegistryForTests());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000;
  const first = loadAiModelRegistry({ path: file, now: () => now });
  t.mock.timers.tick(5000);
  await assert.rejects(first, { code: 'AI_CONFIGURATION_ERROR' });
  assert.match(aiModelRegistryState().issues[0], /süre sınırında yanıt vermedi/);

  // Bekleme süresi dolsa bile alttaki açma işlemi sürdükçe yeni okuma başlamaz.
  now += 60000;
  await assert.rejects(loadAiModelRegistry({ path: file, now: () => now }), { code: 'AI_CONFIGURATION_ERROR' });
  assert.equal(aiModelRegistryState().status, 'error');

  // Takılı okuma çözülünce işaret kalkar; dosya düzelince yeniden okunur.
  const writer = await openFile(file, 'w');
  await writer.writeFile(JSON.stringify(registry()));
  await writer.close();
  await unlink(file);
  await writeFile(file, JSON.stringify(registry()), 'utf8');
  // Takılı işlemin kapanışı iş parçacığı havuzunda (açma, stat, kapatma)
  // tamamlanır; sabit sayıda olay döngüsü turu yerine gözlenen sonuca kadar,
  // duvar saatiyle sınırlı beklenir (`Date.now` sahte değildir).
  const waitUntil = Date.now() + 5000;
  let loaded = null;
  while (!loaded) {
    now += 60000;
    try {
      loaded = await loadAiModelRegistry({ path: file, now: () => now });
    } catch (error) {
      if (Date.now() > waitUntil) throw error;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  assert.equal(resolveModelProfile(loaded, 'chat.fast').route.model, 'hizli-model');
});

test('sabit sınamanın bağlama sığıp sığmadığı tahminle kapatılmaz; çıktı sınırı bağlam penceresiyle daraltılır', async () => {
  const probeProfile = await import('../src/server/ai/aiProbeProfile.js');
  const { describeAiProbe, resolveAiProbeRoute } = probeProfile;
  const { parseAiConfig } = await import('../src/server/ai/aiConfig.js');
  assert.equal('AI_PROBE_CONTEXT_TOKENS' in probeProfile, false, 'belirteç sayısı için sabit bir "üst sınır" iddiası yoktur');
  const tiny = validateModelRegistry({
    version: 1,
    models: [{ id: 'kucuk-model', capabilities: ['chat'], contextTokens: 16 }],
    profiles: { 'chat.fast': { model: 'kucuk-model' } }
  });
  assert.equal(tiny.ok, true, 'kayıt geçerlidir');
  // Sığıp sığmadığına sağlayıcı kendi belirteçleyicisi ve şablonuyla karar verir.
  assert.equal(resolveAiProbeRoute(tiny.registry).ok, true);

  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-probe-context-'));
  try {
    const file = path.join(directory, 'ai-models.json');
    await writeFile(file, JSON.stringify({
      version: 1,
      models: [{ id: 'kucuk-model', capabilities: ['chat'], contextTokens: 16 }],
      profiles: { 'chat.fast': { model: 'kucuk-model' } }
    }), 'utf8');
    resetAiModelRegistryForTests();
    const config = parseAiConfig({
      MERGEN_ROTA_AI_ENABLED: 'true',
      MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
      MERGEN_ROTA_AI_DEFAULT_API_KEY: 'rota-test-corporate-default-Xy7Pq3Rs',
      MERGEN_ROTA_AI_MODEL_REGISTRY_PATH: file
    });
    const probe = await describeAiProbe(config);
    assert.equal(probe.available, true);
    assert.equal(probe.reason, null);
  } finally {
    resetAiModelRegistryForTests();
    await rm(directory, { recursive: true, force: true });
  }
});

test('kayıt dosyasında aynı nesnede yinelenen alan adı sessizce son değere düşmez; kayıt reddedilir', async (t) => {
  const { findDuplicateJsonKey } = await import('../src/server/ai/modelRegistryLoader.js');
  assert.equal(findDuplicateJsonKey('{"a":1,"b":{"a":2},"c":[{"a":3},{"a":4}]}'), null, 'farklı nesnelerdeki aynı ad yinelenme değildir');
  assert.equal(findDuplicateJsonKey('{"a":"{\\"a\\":1}","b":"x,\\"a\\""}'), null, 'metin değerlerinin içeriği alan adı sayılmaz');
  assert.equal(findDuplicateJsonKey('{"p":{"chat.fast":{"model":"m"},"chat.fast":{"model":"n"}}}'), 'chat.fast');
  assert.equal(findDuplicateJsonKey('{"x\\"y":1,"x\\"y":2}'), 'x"y');

  resetAiModelRegistryForTests();
  t.after(() => resetAiModelRegistryForTests());
  const directory = await mkdtemp(path.join(tmpdir(), 'rota-ai-registry-duplicate-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ai-models.json');
  // Birleştirme hatası: güvenlik sınırı ikinci değerle sessizce kalkardı.
  await writeFile(file, `{
    "version": 1,
    "models": [{ "id": "hizli-model", "capabilities": ["chat"], "maxConcurrency": 1, "maxConcurrency": 1000 }],
    "profiles": { "chat.fast": { "model": "hizli-model" } }
  }`, 'utf8');
  await assert.rejects(loadAiModelRegistry({ path: file }), (error) => error.code === 'AI_CONFIGURATION_ERROR'
    && error.details.reason === 'MODEL_REGISTRY_INVALID');
  assert.match(aiModelRegistryState().issues[0], /yinelenen alan adı: "maxConcurrency"/);
});

test('harici kayıtta eski profil kalsa bile rapor yazarı kaldırıldığında yedek kullanılmaz', async (t) => {
  resetAiModelRegistryForTests();
  t.after(resetAiModelRegistryForTests);
  assert.deepEqual(Object.values(AI_REPORT_PROFILES), ['report.writer.fast', 'report.writer.balanced', 'report.writer']);
  const copy = structuredClone(operationalRegistry);
  copy.profiles['report.writer.quality'] = copy.profiles['report.writer'];
  for (const profile of Object.values(AI_REPORT_PROFILES)) delete copy.profiles[profile];
  const file = await tempRegistryFile(t, copy);
  const loaded = await loadAiModelRegistry({ path: file });
  assert.equal(loaded.profiles.has('report.writer.quality'), false);
  assert.equal(resolveModelProfile(loaded, 'report.writer.quality').ok, false);
  for (const profile of Object.values(AI_REPORT_PROFILES)) {
    assert.equal(resolveModelProfile(loaded, profile).reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_NOT_CONFIGURED);
  }
  assert.equal(resolveModelProfile(loaded, AI_PROFILES.CHAT_FAST).ok, true);
});

test('hızlı ve dengeli rapor yazarı Bilgin modellerini izler, açık eşleme ve kapatma önceliklidir', () => {
  const resolve = (profiles, models = {}) => {
    const { ok, registry: parsed, issues } = validateModelRegistry({
      version: 1,
      models: [
        { id: 'standart', capabilities: ['chat', 'tools'], contextTokens: 30000, ...models.standart },
        { id: 'derin', capabilities: ['chat', 'tools', 'reasoning'], ...models.derin },
        { id: 'yazar', capabilities: ['chat'], contextTokens: 500000 }
      ],
      profiles
    });
    assert.ok(ok, JSON.stringify(issues));
    return (profile) => resolveModelProfile(parsed, profile);
  };
  const chat = { 'chat.tools': { model: 'standart', maxOutputTokens: 512, timeoutMs: 60000 }, 'chat.tools.reasoning': { model: 'derin' } };
  const writer = { 'report.writer': { model: 'yazar', maxOutputTokens: 65536, timeoutMs: 700000 } };

  const followed = resolve({ ...chat, ...writer });
  assert.deepEqual([followed('report.writer.fast').route.model, followed('report.writer.balanced').route.model], ['standart', 'derin']);
  // Çıktı bağlam penceresinin üçte birini aşmaz; penceresi bildirilmeyen modelde yazarın sınırı geçerlidir. Süre yazarındır.
  assert.deepEqual(['fast', 'balanced'].map((id) => followed(`report.writer.${id}`).route.maxOutputTokens), [10000, 65536]);
  assert.deepEqual(['fast', 'balanced'].map((id) => followed(`report.writer.${id}`).route.timeoutMs), [700000, 700000]);

  // Yazar kapalıysa öteki seçenekler de kapanır; hiç eşlenmemişse rapor yazımı bütünüyle kapanır.
  const paused = resolve({ ...chat, 'report.writer': { model: 'yazar', enabled: false } });
  assert.equal(paused('report.writer').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_DISABLED);
  assert.equal(paused('report.writer.fast').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_DISABLED);
  const override = { 'report.writer.fast': { model: 'derin' } };
  assert.equal(resolve(override)('report.writer.fast').ok, false);
  assert.equal(resolve({ ...override, ...writer }, { derin: { contextTokens: 8192 } })('report.writer.fast').route.maxOutputTokens, 2730);
  const unmapped = resolve(chat);
  for (const id of Object.values(AI_REPORT_PROFILES)) assert.equal(unmapped(id).reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_NOT_CONFIGURED);

  // İzlenen sohbet profili yoksa ya da kapalıysa seçenek de yoktur; açık eşleme izlemenin yerine geçer.
  const partial = resolve({ 'chat.tools': { model: 'standart', enabled: false }, ...writer });
  assert.equal(partial('report.writer.fast').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_DISABLED);
  assert.equal(partial('report.writer.balanced').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_NOT_CONFIGURED);
  const explicit = resolve({ ...chat, ...writer, 'report.writer.fast': { model: 'derin', timeoutMs: 900000 }, 'report.writer.balanced': { model: 'derin', enabled: false } });
  assert.deepEqual([explicit('report.writer.fast').route.model, explicit('report.writer.fast').route.timeoutMs], ['derin', 900000]);
  // Açık eşlemede yazılmayan sınırlar da yazarındır.
  const bare = resolve({ ...chat, ...writer, 'report.writer.fast': { model: 'derin' } })('report.writer.fast').route;
  assert.deepEqual([bare.model, bare.timeoutMs, bare.maxOutputTokens], ['derin', 700000, 65536]);
  assert.equal(explicit('report.writer.balanced').reason, AI_PROFILE_RESOLUTION_FAILURES.PROFILE_DISABLED);
});
