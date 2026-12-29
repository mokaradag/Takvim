/**
 * Yönetici raporu yazımının süre sınırları.
 *
 * Yazar çağrısı sağlayıcıdan akışla alınır ve bütün olarak döner. Toplam süre ile ilerlemesiz bekleme ayrı sınırlardır:
 * süren yazım dört dakikayı aşabilir, duran yazım toplam süre beklenmeden kesilir. Süreler sahte saatle ilerletilir;
 * ağ geçidi ve sağlayıcı bağdaştırıcısı gerçektir, yalnızca `fetch` yapaydır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_KEY, SICIL_A } from './helpers/aiStack.mjs';

const { createAiAdmissionController } = await import('../src/server/ai/admissionController.js');
const { createAiGateway } = await import('../src/server/ai/aiGateway.js');
const { AI_DOCUMENT_STALL_MS } = await import('../src/server/ai/aiDeadline.js');
const { parseAiConfig } = await import('../src/server/ai/aiConfig.js');
const { AI_REPORT_PROFILES, resolveModelProfile, validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
const { DEFAULT_AI_MODEL_REGISTRY } = await import('../src/server/ai/defaultModelRegistry.js');
const { createOpenAiCompatibleProvider } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');

const MINUTE = 60000;
const PROFILE = AI_REPORT_PROFILES.WRITER;
const REGISTRY = validateModelRegistry(DEFAULT_AI_MODEL_REGISTRY).registry;
const ROUTE = resolveModelProfile(REGISTRY, PROFILE).route;
const MESSAGES = [{ role: 'system', content: 'Raporu yaz.' }, { role: 'user', content: 'Kanıt' }];
const encoder = new TextEncoder();

const olay = (delta, extra = {}) => `data: ${JSON.stringify({ id: 'r1', model: ROUTE.model, choices: [{ index: 0, delta, ...extra }] })}\n\n`;
const BITIS = `${olay({}, { finish_reason: 'stop' })}data: [DONE]\n\n`;

/** Bekleyen söz ve akış adımlarını sahte saatten bağımsız bitirir. */
async function bosalt() {
  for (let adim = 0; adim < 20; adim += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Testin parça parça beslediği tek sağlayıcı yanıtı. */
function saglayiciAkisi({ headers = { 'content-type': 'text/event-stream' } } = {}) {
  const durum = { istekler: [], iptal: false, kapandi: false };
  let kontrol;
  const govde = new ReadableStream({
    start(controller) { kontrol = controller; },
    cancel() { durum.kapandi = true; }
  });
  durum.yaz = async (metin) => { kontrol.enqueue(encoder.encode(metin)); await bosalt(); };
  durum.bitir = async () => { kontrol.close(); await bosalt(); };
  durum.fetchImpl = async (url, init) => {
    durum.istekler.push({ url, govde: JSON.parse(init.body), headers: init.headers });
    init.signal.addEventListener('abort', () => {
      durum.iptal = true;
      try { kontrol.error(init.signal.reason); } catch { /* akış zaten kapandı */ }
    }, { once: true });
    return new Response(govde, { status: 200, headers });
  };
  return durum;
}

function kur(t, fetchImpl, { env = {} } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const config = parseAiConfig({
    MERGEN_ROTA_AI_ENABLED: 'true',
    MERGEN_ROTA_AI_BASE_URL: 'http://127.0.0.1:9/v1',
    MERGEN_ROTA_AI_DEFAULT_API_KEY: DEFAULT_KEY,
    ...env
  });
  assert.deepEqual(config.issues, []);
  const admission = createAiAdmissionController({ limits: config.limits });
  const provider = createOpenAiCompatibleProvider({ fetchImpl });
  const gateway = createAiGateway({
    getProvider: () => provider,
    getAdmission: () => admission,
    loadConfig: () => config,
    loadRegistry: async () => REGISTRY,
    resolveCredential: async () => ({ source: 'default', apiKey: DEFAULT_KEY }),
    currentSicil: async () => SICIL_A,
    verifySicil: async () => {},
    now: () => Date.now()
  });
  const yaz = (options = {}) => {
    const pending = gateway.completeChat({ profile: PROFILE, messages: MESSAGES, requireText: true, callerInput: false, allowRetry: false, ...options });
    // Reddin yakalanması testin beklediği ana bırakılır; arada "yakalanmamış" sayılmaz.
    pending.catch(() => {});
    return pending;
  };
  const ilerlet = async (ms) => { t.mock.timers.tick(ms); await bosalt(); };
  return { admission, yaz, ilerlet };
}

test('yazar profilinin toplam süresi 15 dakikadır; üst sınır yalnızca yazar için genişler', () => {
  assert.equal(ROUTE.timeoutMs, 15 * MINUTE);
  assert.equal(AI_DOCUMENT_STALL_MS, 240000);
  assert.ok(AI_DOCUMENT_STALL_MS < ROUTE.timeoutMs);
  assert.ok(AI_DOCUMENT_STALL_MS < 5 * MINUTE, 'duran yazım, fetch katmanının 5 dakikalık sessizlik sınırından önce sınıflandırılır');
  const denetle = (profile, timeoutMs) => validateModelRegistry({
    ...DEFAULT_AI_MODEL_REGISTRY,
    profiles: { ...DEFAULT_AI_MODEL_REGISTRY.profiles, [profile]: { ...DEFAULT_AI_MODEL_REGISTRY.profiles[profile], timeoutMs } }
  });
  assert.equal(denetle(PROFILE, 900000).ok, true);
  const yazarFazla = denetle(PROFILE, 900001);
  assert.equal(yazarFazla.ok, false);
  assert.match(JSON.stringify(yazarFazla), /1000-900000/);
  const sohbetFazla = denetle('chat.reasoning', 600001);
  assert.equal(sohbetFazla.ok, false);
  assert.match(JSON.stringify(sohbetFazla), /1000-600000/);
});

test('dört dakikayı aşan ama süren yazım kesilmeden bütün belgeyle biter', async (t) => {
  const akis = saglayiciAkisi();
  const { yaz, ilerlet, admission } = kur(t, akis.fetchImpl);
  const pending = yaz({ sampling: { temperature: 0.2, topP: 0.9 }, maxOutputTokens: 4000 });
  await bosalt();
  assert.equal(akis.istekler.length, 1);
  assert.equal(akis.istekler[0].govde.stream, true);
  assert.deepEqual(akis.istekler[0].govde.stream_options, { include_usage: true });
  assert.equal(akis.istekler[0].govde.temperature, 0.2);
  assert.equal(akis.istekler[0].govde.top_p, 0.9);
  assert.equal(akis.istekler[0].govde.max_tokens, 4000);
  // Üç buçuk dakikada bir gelen parça: toplam on dört dakika.
  await ilerlet(3.5 * MINUTE);
  await akis.yaz(olay({ role: 'assistant', reasoning_content: 'plan' }));
  await ilerlet(3.5 * MINUTE);
  await akis.yaz(olay({ content: '{"rapor":' }));
  await ilerlet(3.5 * MINUTE);
  await akis.yaz(olay({ content: '"Şantiye öğesi"' }));
  await ilerlet(3.5 * MINUTE);
  assert.equal(akis.iptal, false);
  await akis.yaz(olay({ content: '}' }) + BITIS);
  const result = await pending;
  assert.equal(result.text, '{"rapor":"Şantiye öğesi"}');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.model, ROUTE.model);
  assert.equal(result.durationMs, 14 * MINUTE);
  assert.equal(admission.status().active, 0);
});

test('duran yazım toplam süre beklenmeden kesilir; canlı tutma satırı ilerleme sayılmaz', async (t) => {
  const akis = saglayiciAkisi();
  const { yaz, ilerlet, admission } = kur(t, akis.fetchImpl);
  const pending = yaz();
  await bosalt();
  await akis.yaz(olay({ content: 'yarım metin' }));
  await ilerlet(AI_DOCUMENT_STALL_MS / 2);
  await akis.yaz(': canli\n\n');
  await ilerlet(AI_DOCUMENT_STALL_MS / 2 - 1);
  assert.equal(akis.iptal, false);
  await ilerlet(1);
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, 'AI_TIMEOUT');
    assert.equal(error.details.reason, 'PROVIDER_STALLED');
    assert.doesNotMatch(JSON.stringify(error), /yarım metin/, 'yarım metin hata ayrıntısına girmez');
    return true;
  });
  assert.equal(akis.iptal, true);
  assert.equal(akis.istekler.length, 1, 'yazım yinelenmez');
  assert.equal(admission.status().active, 0);
});

test('hiç yanıt başlatmayan sağlayıcı da aynı sınırda bırakılır', async (t) => {
  let iptal = null;
  const { yaz, ilerlet, admission } = kur(t, (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { iptal = signal.reason; reject(signal.reason); }, { once: true });
  }), { env: { MERGEN_ROTA_AI_PROVIDER_FIRST_EVENT_TIMEOUT_MS: '600000' } });
  const pending = yaz();
  await bosalt();
  await ilerlet(AI_DOCUMENT_STALL_MS);
  await assert.rejects(pending, (error) => error.code === 'AI_TIMEOUT' && error.details.reason === 'PROVIDER_STALLED');
  assert.equal(iptal?.code, 'AI_TIMEOUT');
  assert.equal(admission.status().active, 0);
});

test('sürekli ilerleyen ama bitmeyen yazım toplam sürede kesilir; dar iş daha erken biter', async (t) => {
  for (const [secenek, sinir] of [[{}, ROUTE.timeoutMs], [{ maxTimeoutMs: 10 * MINUTE }, 10 * MINUTE]]) {
    const akis = saglayiciAkisi();
    const { yaz, ilerlet, admission } = kur(t, akis.fetchImpl);
    const pending = yaz(secenek);
    await bosalt();
    for (let gecen = MINUTE; gecen < sinir; gecen += MINUTE) {
      await ilerlet(MINUTE);
      await akis.yaz(olay({ content: 'a' }));
    }
    assert.equal(akis.iptal, false);
    await ilerlet(MINUTE);
    await assert.rejects(pending, (error) => error.code === 'AI_TIMEOUT' && error.details?.reason !== 'PROVIDER_STALLED');
    assert.equal(akis.iptal, true);
    assert.equal(admission.status().active, 0);
    t.mock.timers.reset();
  }
});

test('iptal sağlayıcıya ulaşır; kira, zamanlayıcı ve dinleyici bırakılır', async (t) => {
  const akis = saglayiciAkisi();
  const { yaz, ilerlet, admission } = kur(t, akis.fetchImpl);
  const client = new AbortController();
  const pending = yaz({ signal: client.signal });
  await bosalt();
  await akis.yaz(olay({ content: 'başladı' }));
  await ilerlet(6 * 1000);
  client.abort();
  await assert.rejects(pending, { code: 'AI_CANCELLED' });
  assert.equal(akis.iptal, true);
  assert.equal(admission.status().active, 0);
  // Geç dolan süre yeni bir hata üretmez.
  await ilerlet(ROUTE.timeoutMs);
});

test('yarıda kopan, düşünmesi kapanmayan ve dizi biçimli belge reddedilir', async (t) => {
  for (const [parcalar, beklenen] of [
    [[olay({ content: 'yarım' })], { code: 'AI_PROVIDER_UNAVAILABLE', reason: 'STREAM_TRUNCATED' }],
    [[olay({ content: '<thi' }), olay({ content: 'nk>gizli {}' }), BITIS], { code: 'AI_PROVIDER_RESPONSE_INVALID', reason: 'EMPTY_COMPLETION' }],
    [[olay({ content: [{ type: 'text', text: '{}' }] }), BITIS], { code: 'AI_PROVIDER_RESPONSE_INVALID', reason: 'INVALID_CONTENT' }],
    [[olay({ reasoning_content: 'düşünce' }), BITIS], { code: 'AI_PROVIDER_RESPONSE_INVALID', reason: 'EMPTY_COMPLETION' }]
  ]) {
    const akis = saglayiciAkisi();
    const { yaz } = kur(t, akis.fetchImpl);
    const pending = yaz();
    await bosalt();
    for (const parca of parcalar) await akis.yaz(parca).catch(() => {});
    if (beklenen.reason === 'STREAM_TRUNCATED') await akis.bitir();
    await assert.rejects(pending, (error) => {
      assert.equal(error.code, beklenen.code, beklenen.reason);
      assert.equal(error.details.reason, beklenen.reason);
      assert.doesNotMatch(JSON.stringify(error), /gizli|düşünce/);
      return true;
    });
    t.mock.timers.reset();
  }
});

test('belgenin başındaki düşünme bloğu parçalara bölünse de atılır, sonucun hiçbir yerinde görünmez', async (t) => {
  const akis = saglayiciAkisi();
  const { yaz } = kur(t, akis.fetchImpl);
  const pending = yaz();
  await bosalt();
  for (const parca of [olay({ content: '<thi' }), olay({ content: 'nk>gizli</th' }), olay({ content: 'ink>{"a":"<think>"}' }), BITIS]) await akis.yaz(parca);
  const sonuc = await pending;
  assert.equal(sonuc.text, '{"a":"<think>"}', 'yalnız baştaki blok atılır; belgenin kendi metni değişmez');
  assert.doesNotMatch(JSON.stringify(sonuc), /gizli/);
});

test('akışı yok sayıp tek JSON dönen sağlayıcının belgesi de kabul edilir; uzun belge sohbet metin sınırına takılmaz', async (t) => {
  const uzun = 'ğ'.repeat(120000);
  const json = kur(t, async () => Response.json({ model: ROUTE.model, choices: [{ message: { role: 'assistant', content: uzun }, finish_reason: 'stop' }] }));
  assert.equal((await json.yaz()).text, uzun);
  t.mock.timers.reset();

  const akis = saglayiciAkisi();
  const akisli = kur(t, akis.fetchImpl);
  const pending = akisli.yaz();
  await bosalt();
  for (let index = 0; index < 12; index += 1) await akis.yaz(olay({ content: 'ğ'.repeat(10000) }));
  await akis.yaz(BITIS);
  assert.equal((await pending).text, uzun);
});

test('sohbet profilinin tek yanıtı akış istemez ve kendi süresini korur', async (t) => {
  const istekler = [];
  const { yaz } = kur(t, async (url, init) => {
    istekler.push(JSON.parse(init.body));
    return Response.json({ model: 'm', choices: [{ message: { role: 'assistant', content: 'yanıt' }, finish_reason: 'stop' }] });
  });
  await yaz({ profile: 'chat.general', callerInput: true });
  assert.equal(istekler[0].stream, false);
});

test('tek JSON yanıtında parça geldikçe ilerleme süresi yenilenir', async (t) => {
  const akis = saglayiciAkisi({ headers: { 'content-type': 'application/json' } });
  const { yaz, ilerlet } = kur(t, akis.fetchImpl);
  const pending = yaz();
  await bosalt();
  await ilerlet(180000);
  await akis.yaz('{"choices":[');
  await ilerlet(180000);
  await akis.yaz('{"message":{"role":"assistant","content":"rapor"},"finish_reason":"stop"}]}');
  await akis.bitir();
  assert.equal((await pending).text, 'rapor');
});

test('belge yanıtında eksik veya genel ortam türü sınırlı JSON doğrulamasını değiştirmez', async () => {
  for (const headers of [{}, { 'content-type': 'text/plain' }, { 'content-type': 'application/octet-stream' }]) {
    const yanit = text => new Response(new TextEncoder().encode(text), { headers });
    const govde = JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'rapor' }, finish_reason: 'stop' }] });
    let ilerleme = 0;
    const belge = (text, maxResponseBytes = 256) => createOpenAiCompatibleProvider({
      maxResponseBytes, fetchImpl: async () => yanit(text)
    }).chatCompletion({ model: ROUTE.model, messages: MESSAGES, strictDocument: true, onProgress() { ilerleme += 1; } });
    assert.equal((await belge(govde)).text, 'rapor');
    await assert.rejects(belge(govde, 32), e => e.details?.reason === 'RESPONSE_TOO_LARGE');
    await assert.rejects(belge(': bekle\n\n'), e => e.details?.reason === 'MALFORMED_JSON');
    assert.equal(ilerleme, 1);
  }
});

test('akış metninde çok baytlı harfler sağlayıcı sınırını aşamaz', async () => {
  const provider = createOpenAiCompatibleProvider({
    maxResponseBytes: 32,
    fetchImpl: async () => new Response(olay({ content: 'ğ'.repeat(17) }) + BITIS, { headers: { 'content-type': 'text/event-stream' } })
  });
  await assert.rejects(provider.chatCompletion({ model: ROUTE.model, messages: MESSAGES, onProgress() {} }),
    error => error.details?.reason === 'STREAM_TEXT_TOO_LARGE');
});

test('belge isteği iki biçimi kabul eder, tek büyük olayı ve bölünmüş karakteri sınırında okur', async () => {
  const oku = (parts, maxTextBytes) => createOpenAiCompatibleProvider({
    streamLimits: { maxTextBytes },
    fetchImpl: async (_, init) => {
      assert.equal(init.headers.accept, 'text/event-stream, application/json');
      return new Response(parts.map(content => olay({ content })).join('') + BITIS, { headers: { 'content-type': 'text/event-stream' } });
    }
  }).chatCompletion({ model: ROUTE.model, messages: MESSAGES, onProgress() {} });
  const metin = 'A'.repeat(300000);
  assert.equal((await oku([metin])).text, metin);
  assert.equal((await oku(['\ud83d', '\ude00'], 4)).text, '😀');
  await assert.rejects(oku(['\ud83d', '\ude00'], 3), e => e.details?.reason === 'STREAM_TEXT_TOO_LARGE');
  await assert.rejects(oku(['a'.repeat(1100000)]), e => e.details?.reason === 'STREAM_EVENT_TOO_LARGE');
});
