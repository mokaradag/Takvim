/**
 * Bilgin · sesle yazma, sunucu tarafı: ses sözleşmesi, sağlayıcı bağdaştırıcısı, ağ geçidi ve uç.
 *
 * Gerçek model YOKTUR: yazıya çevirme ucunu yerel HTTP ikizi ve süreç içi sağlayıcı ikizi üstlenir. Burada sınanan
 * doğruluk değil, yol, sınır ve temizliktir.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  assistantReadiness, captureConsole, createAiStack, DEFAULT_KEY, PERSONAL_KEY_A, readJson, saveKey, SICIL_A, SICIL_B, SICIL_UNKNOWN
} from './helpers/aiStack.mjs';
import { createFakeAiProvider } from './helpers/fakeAiProvider.mjs';
import { startFakeOpenAiCompatibleServer } from './helpers/fakeOpenAiCompatibleServer.mjs';
import { konusmaWav } from './helpers/konusmaKaydi.mjs';
import { assertIdle, registryWith, semanticGatewayFor } from './helpers/semanticGateway.mjs';
import { encodeSpeechWav, inspectSpeechWav, normalizeTranscript, SPEECH_INPUT, SPEECH_MAX_BYTES } from '../src/domain/ai/speechInput.js';

const { AI_PROFILES } = await import('../src/domain/ai/aiModelRegistry.js');
const { aiTelemetrySnapshot } = await import('../src/server/ai/aiTelemetry.js');
const { createOpenAiCompatibleProvider } = await import('../src/server/ai/providers/openAiCompatibleProvider.js');
const { activeSpeechTranscriptionsForTests: suren } = await import('../src/server/ai/assistant/speechTranscription.js');
const { POST } = await import('../src/app/api/mergen-rota/ai/assistant/transcriptions/route.js');

const { aiCallBudgetMs, AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS } = await import('../src/server/ai/aiDeadline.js');
const { readAiConfig } = await import('../src/server/ai/aiConfig.js');

const SOZ = 'Pompa istasyonu projesinde geciken görevler hangileri?';
const MODEL = 'whisper-large-v3';

function istek(body, { headers = {}, signal } = {}) {
  return new Request('http://localhost/api/mergen-rota/ai/assistant/transcriptions', {
    method: 'POST', headers: { 'content-type': 'audio/wav', ...headers }, body, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}), ...(signal ? { signal } : {})
  });
}
const gonder = (body = konusmaWav(), options) => POST(istek(body, options)).then(readJson);
const nedeni = ({ status, body }) => [status, body?.error?.code, body?.error?.details?.reason];

/** Okunup okunmadığını bildiren gövde. */
function izlenenGovde(bytes = konusmaWav()) {
  const izleme = { okundu: false };
  const body = new ReadableStream({
    pull(controller) {
      izleme.okundu = true;
      controller.enqueue(bytes);
      controller.close();
    }
  }, { highWaterMark: 0 });
  return { izleme, body };
}

/* ── Ses sözleşmesi ──────────────────────────────────────── */

test('tarayıcının kodladığı kayıt sunucunun denetiminden geçer; süre bayttan hesaplanır', () => {
  const wav = konusmaWav(1500);
  assert.equal(wav.byteLength, 44 + 1500 * 32);
  assert.deepEqual(inspectSpeechWav(wav), { ok: true, durationMs: 1500 });
  // Büyük bir arabelleğin içinden gelen görünüm de kendi baytlarıyla denetlenir.
  const genis = new Uint8Array(wav.length + 7);
  genis.set(wav, 7);
  assert.equal(inspectSpeechWav(genis.subarray(7)).ok, true);
  const kirpilan = new DataView(encodeSpeechWav(Float32Array.from({ length: 1600 }, (_, index) => (index % 2 ? 3 : -3))));
  assert.deepEqual([kirpilan.getInt16(44, true), kirpilan.getInt16(46, true)], [-32767, 32767], 'aralık dışı örnek taşmaz');
});

test('en uzun kayıt sınırda kesilir ve sınırın kendisi kabul edilir', () => {
  const enUzun = new Uint8Array(encodeSpeechWav(new Float32Array(SPEECH_INPUT.sampleRate * 200)));
  assert.equal(enUzun.byteLength, SPEECH_MAX_BYTES);
  assert.equal(inspectSpeechWav(enUzun).ok, true);
});

test('sözleşme dışındaki her ses nedeniyle reddedilir', () => {
  const bozuk = (offset, value, size = 2) => {
    const wav = konusmaWav(500);
    new DataView(wav.buffer)[`setUint${size * 8}`](offset, value, true);
    return inspectSpeechWav(wav).reason;
  };
  assert.equal(inspectSpeechWav(new Uint8Array(44)).reason, 'AUDIO_EMPTY');
  assert.equal(inspectSpeechWav(new TextEncoder().encode('<!doctype html>'.repeat(10))).reason, 'AUDIO_FORMAT');
  assert.equal(bozuk(20, 3), 'AUDIO_ENCODING', 'kayan noktalı örnek');
  assert.equal(bozuk(22, 2), 'AUDIO_ENCODING', 'iki kanal');
  assert.equal(bozuk(24, 48_000, 4), 'AUDIO_ENCODING', 'başka örnekleme hızı');
  assert.equal(bozuk(34, 8), 'AUDIO_ENCODING', '8 bit');
  assert.equal(bozuk(40, 0xffffffff, 4), 'AUDIO_TRUNCATED', 'bildirilen boyut gövdeyi tutmaz');
  assert.equal(inspectSpeechWav(konusmaWav(500).subarray(0, 9000)).reason, 'AUDIO_TRUNCATED');
  assert.equal(inspectSpeechWav(konusmaWav(50)).reason, 'AUDIO_TOO_SHORT');
  // Uzun sesi sözleşmenin kendi kodlayıcısı üretmez; başlık elle kurulur.
  const uzun = new Uint8Array(SPEECH_MAX_BYTES + 3200);
  uzun.set(konusmaWav(500).subarray(0, 44));
  new DataView(uzun.buffer).setUint32(4, uzun.length - 8, true);
  new DataView(uzun.buffer).setUint32(40, uzun.length - 44, true);
  assert.equal(inspectSpeechWav(uzun).reason, 'AUDIO_TOO_LONG');
});

test('döküm tek paragraf düz metne iner; Türkçe harfler korunur', () => {
  assert.equal(normalizeTranscript('  Geciken\u0000 işleri\r\n\n\tİzle,\u2028 ığüşöç  '), 'Geciken işleri İzle, ığüşöç');
  assert.equal(normalizeTranscript('I\u0307zmir'), 'İzmir');
  assert.equal(normalizeTranscript('   '), '');
});

/* ── Sağlayıcı bağdaştırıcısı ────────────────────────────── */

async function sunucu(t, options) {
  const server = await startFakeOpenAiCompatibleServer(options);
  t.after(() => server.close());
  return server;
}
const cevir = (server, options = {}) => createOpenAiCompatibleProvider().transcribe({
  baseUrl: server.baseUrl, apiKey: PERSONAL_KEY_A, model: MODEL, audio: konusmaWav(), language: 'tr', signal: new AbortController().signal, ...options
});

test('istek yalnızca sözleşmenin alanlarını taşır: dosya, model ve dil', async (t) => {
  const server = await sunucu(t, { text: ` ${SOZ}\n` });
  assert.deepEqual(await cevir(server), { model: null, text: SOZ });
  const [giden] = server.state.requests;
  assert.deepEqual([giden.method, giden.path, giden.bearer], ['POST', '/v1/audio/transcriptions', PERSONAL_KEY_A]);
  const form = await new Response(giden.bytes, { headers: { 'content-type': giden.mediaType } }).formData();
  assert.deepEqual([...form.keys()].sort(), ['file', 'language', 'model']);
  assert.deepEqual([form.get('model'), form.get('language'), form.get('file').type], [MODEL, 'tr', 'audio/wav']);
  assert.deepEqual(new Uint8Array(await form.get('file').arrayBuffer()), konusmaWav());
});

test('bozuk, aşırı uzun ve metinsiz yanıtlar kabul edilmez; hata gövdesi taşınmaz', async (t) => {
  const server = await sunucu(t);
  for (const [scenario, code, reason] of [
    [{ transcription: { segments: [] } }, 'AI_PROVIDER_RESPONSE_INVALID', 'TRANSCRIPTION_RESPONSE_INVALID'],
    [{ transcription: { text: 42 } }, 'AI_PROVIDER_RESPONSE_INVALID', 'TRANSCRIPTION_RESPONSE_INVALID'],
    [{ transcription: { text: 'evet '.repeat(2000) } }, 'AI_PROVIDER_RESPONSE_INVALID', 'TRANSCRIPTION_TOO_LONG'],
    [{ malformed: true }, 'AI_PROVIDER_RESPONSE_INVALID'],
    [{ oversizedBytes: 2 * 1024 * 1024 }, 'AI_PROVIDER_RESPONSE_INVALID', 'RESPONSE_TOO_LARGE'],
    [{ status: 404 }, 'AI_CONFIGURATION_ERROR'],
    [{ status: 413 }, 'AI_REQUEST_INVALID'],
    [{ status: 500 }, 'AI_PROVIDER_UNAVAILABLE'],
    [{ redirect: true }, 'AI_CONFIGURATION_ERROR']
  ]) {
    server.state.scenario = scenario;
    await assert.rejects(cevir(server), (error) => {
      assert.equal(error.code, code, JSON.stringify(scenario).slice(0, 60));
      if (reason) assert.equal(error.details.reason, reason);
      assert.equal(JSON.stringify(error).includes(PERSONAL_KEY_A) || error.message.includes(PERSONAL_KEY_A), false);
      return true;
    });
  }
});

test('sesli istek yanlış yola ya da yöntemle giderse ikiz sunucu 404 verir', async (t) => {
  const server = await sunucu(t, { text: SOZ });
  const giden = (yol, method = 'POST') => {
    const form = new FormData();
    form.set('file', new Blob([konusmaWav()], { type: 'audio/wav' }), 'konusma.wav');
    return fetch(`${server.baseUrl}${yol}`, { method, headers: { authorization: `Bearer ${PERSONAL_KEY_A}` }, body: form }).then(({ status }) => status);
  };
  assert.equal(await giden('/audio/transcriptions'), 200);
  for (const scenario of [null, { malformed: true }, { oversizedBytes: 64 }]) {
    server.setScenario(scenario);
    assert.equal(await giden('/audio/translations'), 404);
    assert.equal(await giden('/audio/transcriptions', 'PUT'), 404);
  }
});

/* ── Ağ geçidi ───────────────────────────────────────────── */

const gecit = (t, options) => {
  const kurulum = semanticGatewayFor(t, options);
  return { ...kurulum, transcribe: (ek = {}) => kurulum.gateway.transcribeAudio({ profile: AI_PROFILES.SPEECH_TO_TEXT, audio: konusmaWav(), language: 'tr', ...ek }) };
};

test('model kayıttaki `speech.stt` profilinden gelir; kira bırakılır ve ölçüm ses ya da metin taşımaz', async (t) => {
  const { transcribe, provider, admission } = gecit(t, { provider: createFakeAiProvider({ defaultText: SOZ }) });
  const sonuc = await transcribe();
  assert.equal(sonuc.text, SOZ);
  assert.deepEqual([sonuc.route.profile, sonuc.route.model], ['speech.stt', MODEL]);
  const [call] = provider.calls;
  assert.deepEqual([call.kind, call.model, call.language, call.apiKey], ['transcription', MODEL, 'tr', DEFAULT_KEY]);
  assertIdle(admission);
  assert.equal(JSON.stringify(aiTelemetrySnapshot()).includes('Pompa'), false);
});

test('kapalı profil sağlayıcıya gitmeden yapılandırma hatası verir', async (t) => {
  const { transcribe, provider, admission } = gecit(t, { registry: registryWith({ profiles: { 'speech.stt': { model: MODEL, enabled: false } } }) });
  await assert.rejects(transcribe(), { code: 'AI_CONFIGURATION_ERROR' });
  assert.equal(provider.calls.length, 0);
  assertIdle(admission);
});

test('süre aşımı, iptal ve sağlayıcı hatası kirayı bırakır; pahalı model işi yinelenmez', async (t) => {
  const provider = createFakeAiProvider();
  const { transcribe, admission } = gecit(t, { provider, env: { MERGEN_ROTA_AI_REQUEST_TIMEOUT_MS: '1000' } });
  provider.enqueue({ type: 'stall' });
  await assert.rejects(transcribe(), { code: 'AI_TIMEOUT' });
  const iptal = new AbortController();
  provider.enqueue({ type: 'stall' });
  const bekleyen = transcribe({ signal: iptal.signal });
  await provider.waitForActive(1);
  iptal.abort();
  await assert.rejects(bekleyen, { code: 'AI_CANCELLED' });
  provider.enqueue({ type: 'status', status: 500 });
  await assert.rejects(transcribe(), { code: 'AI_PROVIDER_UNAVAILABLE' });
  assert.equal(provider.calls.length, 3);
  provider.enqueue({ type: 'reply', model: 'baska-model' });
  await assert.rejects(transcribe(), (error) => error.details.reason === 'MODEL_MISMATCH');
  assertIdle(admission);
});

test('konuşmaya izni olmayan kurumsal anahtar reddedilmiş ya da hizmet bozuk sayılmaz; geçersiz anahtar sayılır', async (t) => {
  const { transcribe, provider } = gecit(t);
  const anahtar = () => aiTelemetrySnapshot().provider.defaultKey.lastFailureCode;
  provider.enqueue({ type: 'status', status: 403 });
  await assert.rejects(transcribe(), { code: 'AI_UNAUTHORIZED' });
  assert.equal(anahtar(), null);
  assert.equal(aiTelemetrySnapshot().lastFailure, null);
  assert.deepEqual([aiTelemetrySnapshot().provider.lastOutcome, aiTelemetrySnapshot().provider.lastContactAt], [null, null], 'vekilin de verebileceği ret, hizmetin çalıştığını göstermez');
  provider.enqueue({ type: 'status', status: 401 });
  await assert.rejects(transcribe(), { code: 'AI_KEY_INVALID' });
  assert.equal(anahtar(), 'AI_KEY_INVALID');
  assert.equal(aiTelemetrySnapshot().lastFailure.code, 'AI_KEY_INVALID');
});

test('sağlayıcının denetlenmiş kaydı geçersiz bulması kullanıcı hatası değil, yapılandırma sorunudur', async (t) => {
  const { transcribe, provider } = gecit(t);
  for (const status of [400, 422]) {
    provider.enqueue({ type: 'status', status });
    await assert.rejects(transcribe(), (error) => error.code === 'AI_CONFIGURATION_ERROR' && error.details.providerStatus === status && !error.details.retryable, `${status}`);
  }
});

test('uzun kaydın ucun boyut sınırına takılması paylaşılan hizmetin arızası sayılmaz', async (t) => {
  const { transcribe, provider } = gecit(t);
  provider.enqueue({ type: 'status', status: 413 });
  await assert.rejects(transcribe(), (error) => error.code === 'AI_REQUEST_INVALID' && error.details.providerStatus === 413 && !error.details.retryable);
  const { lastFailure, provider: iz } = aiTelemetrySnapshot();
  assert.deepEqual([lastFailure, iz.lastOutcome, iz.defaultKey.lastFailureCode], [null, null, null]);
});

test('konuşma modelinin uçta bildirdiği öteki ad kayıtla tanınır', async (t) => {
  const { transcribe, provider } = gecit(t, { registry: registryWith({ models: (entry) => (entry.id === MODEL ? { ...entry, reportedModels: ['konusma'] } : entry) }) });
  provider.enqueue({ type: 'reply', model: 'konusma', text: SOZ });
  assert.equal((await transcribe()).text, SOZ);
});

test('yalnızca sağlayıcıya hiç ulaşmayan istek bir kez yinelenir', async (t) => {
  const { transcribe, provider, admission } = gecit(t, { provider: createFakeAiProvider({ defaultText: SOZ }) });
  provider.enqueue({ type: 'network', code: 'ECONNREFUSED' });
  assert.equal((await transcribe()).text, SOZ);
  assert.equal(provider.calls.length, 2);
  provider.enqueue({ type: 'network', code: 'ECONNRESET' });
  await assert.rejects(transcribe(), { code: 'AI_PROVIDER_UNAVAILABLE' });
  assert.equal(provider.calls.length, 3, 'yarıda kesilen bağlantı yinelenmez');
  assertIdle(admission);
});

/* ── Uç ──────────────────────────────────────────────────── */

test('kayıt metne çevrilir; yanıt yalnızca metindir, önbelleğe alınmaz ve kişisel anahtar kullanılır', async (t) => {
  const { provider } = createAiStack(t);
  await saveKey(PERSONAL_KEY_A);
  provider.enqueue({ type: 'reply', text: SOZ });
  const yanit = await gonder();
  assert.deepEqual([yanit.status, yanit.body, yanit.headers.get('cache-control')], [200, { text: SOZ }, 'no-store']);
  const call = provider.calls.at(-1);
  assert.deepEqual([call.kind, call.apiKey, call.language], ['transcription', PERSONAL_KEY_A, 'tr']);
  assert.deepEqual(new Uint8Array(call.audio), konusmaWav());
  assert.equal(suren(), 0);
});

test('konuşma içermeyen ses boş metinle başarılı döner', async (t) => {
  const { provider } = createAiStack(t);
  provider.enqueue({ type: 'reply', text: ' \n' });
  assert.deepEqual((await gonder()).body, { text: '' });
});

test('oturumsuz, rehberde olmayan ve başka kaynaktan gelen istek reddedilir; sesi hiç okunmaz', async (t) => {
  const yigin = createAiStack(t, { env: { MERGEN_ROTA_DEV_SICIL: null } });
  const dene = async (headers) => {
    const { izleme, body } = izlenenGovde();
    const yanit = await gonder(body, { headers });
    assert.equal(izleme.okundu, false, 'kimlik doğrulanmadan gövde okunmaz');
    return [yanit.status, yanit.body.error.code];
  };
  assert.deepEqual(await dene(), [401, 'UNAUTHORIZED']);
  yigin.useSicil(SICIL_UNKNOWN);
  assert.deepEqual(await dene(), [401, 'UNAUTHORIZED']);
  yigin.useSicil(SICIL_A);
  for (const headers of [{ origin: 'https://baska.ornek' }, { 'sec-fetch-site': 'cross-site' }]) assert.deepEqual(await dene(headers), [403, 'FORBIDDEN']);
  assert.equal(yigin.provider.calls.length, 0);
});

test('yanlış tür, boş, bozuk ve büyük gövde sağlayıcıya gitmez', async (t) => {
  const { provider } = createAiStack(t);
  const wav = konusmaWav();
  assert.deepEqual(nedeni(await gonder(wav, { headers: { 'content-type': 'audio/webm' } })), [400, 'AI_REQUEST_INVALID', 'CONTENT_TYPE']);
  assert.deepEqual(nedeni(await gonder(wav, { headers: { 'content-type': 'multipart/form-data; boundary=a' } })), [400, 'AI_REQUEST_INVALID', 'CONTENT_TYPE']);
  assert.deepEqual(nedeni(await gonder(new Uint8Array(0))), [400, 'AI_REQUEST_INVALID', 'EMPTY_BODY']);
  assert.deepEqual(nedeni(await gonder('RIFF değil'.repeat(20))), [400, 'AI_REQUEST_INVALID', 'AUDIO_FORMAT']);
  assert.deepEqual(nedeni(await gonder(konusmaWav(50))), [400, 'AI_REQUEST_INVALID', 'AUDIO_TOO_SHORT']);
  // Boyutunu baştan bildiren istek hiç okunmaz.
  const bildiren = izlenenGovde();
  assert.deepEqual(nedeni(await gonder(bildiren.body, { headers: { 'content-length': String(SPEECH_MAX_BYTES + 1) } })), [400, 'AI_REQUEST_INVALID', 'BODY_TOO_LARGE']);
  assert.equal(bildiren.izleme.okundu, false);
  // Bildirmeyen, sınırı geçtiği parçada kesilir.
  let parca = 0;
  const akan = new ReadableStream({ pull(controller) { parca += 1; controller.enqueue(new Uint8Array(1024 * 1024)); } }, { highWaterMark: 0 });
  assert.deepEqual(nedeni(await gonder(akan)), [400, 'AI_REQUEST_INVALID', 'BODY_TOO_LARGE']);
  assert.equal(parca, 4, 'sınırdan sonrası istenmez');
  assert.equal(provider.calls.length, 0);
  assert.equal(suren(), 0);
});

test('çok küçük parçalarla gelen kayıt bozulmadan birleşir', async (t) => {
  const { provider } = createAiStack(t);
  const wav = konusmaWav(3000);
  let yer = 0;
  const parcali = new ReadableStream({ pull(controller) {
    if (yer >= wav.length) { controller.close(); return; }
    const boy = 1 + (yer % 13);
    controller.enqueue(wav.slice(yer, yer + boy));
    yer += boy;
  } }, { highWaterMark: 0 });
  assert.equal((await gonder(parcali)).status, 200);
  assert.deepEqual(new Uint8Array(provider.calls[0].audio), wav);
});

test('yolda kesilen yükleme yeniden gönderilebilir bildirilir', async (t) => {
  const { provider } = createAiStack(t);
  const kesilen = new ReadableStream({ pull(controller) { controller.error(new Error('ECONNRESET')); } }, { highWaterMark: 0 });
  const yanit = await gonder(kesilen);
  assert.deepEqual(nedeni(yanit), [400, 'AI_REQUEST_INVALID', 'BODY_INTERRUPTED']);
  assert.equal(yanit.body.error.details.retryable, true);
  assert.match(yanit.body.error.message, /tam ulaşmadı/);
  assert.equal(provider.calls.length, 0);
  assert.equal(suren(), 0);
});

test('kullanıcının süren çevirisi varken ikinci istek okunmadan geri çevrilir; başka kullanıcı etkilenmez', async (t) => {
  const { provider, useSicil } = createAiStack(t);
  provider.enqueue({ type: 'deferred' });
  const ilk = gonder();
  await provider.waitForActive(1);
  const ikinci = izlenenGovde();
  const red = await gonder(ikinci.body);
  assert.deepEqual(nedeni(red), [503, 'AI_BUSY', 'SPEECH_IN_PROGRESS']);
  assert.equal(red.headers.get('retry-after'), '2');
  assert.equal(ikinci.izleme.okundu, false);
  useSicil(SICIL_B);
  assert.equal((await gonder()).status, 200);
  useSicil(SICIL_A);
  provider.calls[0].resolve(SOZ);
  assert.deepEqual((await ilk).body, { text: SOZ });
  assert.equal((await gonder()).status, 200, 'biten çeviri hakkı geri verir');
});

test('istemci bağlantıyı keserse çeviri sağlayıcıda da kesilir ve hak hemen bırakılır', async (t) => {
  const { provider } = createAiStack(t);
  const iptal = new AbortController();
  provider.enqueue({ type: 'stall' });
  const giden = gonder(konusmaWav(), { signal: iptal.signal });
  await provider.waitForActive(1);
  iptal.abort();
  assert.equal((await giden).body.error.code, 'AI_CANCELLED');
  assert.equal(provider.calls[0].aborted, true);
  assert.equal(suren(), 0);
  assert.equal((await gonder()).status, 200);
});

test('gövdesini tamamlamayan istemci süre sınırında bırakılır', async (t) => {
  const { provider } = createAiStack(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let birakildi = false;
  const yavas = new ReadableStream({ start: (controller) => controller.enqueue(konusmaWav().subarray(0, 100)), cancel: () => { birakildi = true; } });
  const giden = gonder(yavas);
  for (let tur = 0; tur < 400 && !suren(); tur += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(suren(), 1);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(60_000);
  const yanit = await giden;
  assert.deepEqual(nedeni(yanit), [504, 'AI_TIMEOUT', 'BODY_TIMEOUT']);
  assert.equal(yanit.body.error.details.retryable, true, 'kayıt bozuk değildir, yeniden gönderilebilir');
  assert.match(yanit.body.error.message, /zamanında yüklenemedi/);
  assert.equal(birakildi, true);
  assert.equal(suren(), 0);
  assert.equal(provider.calls.length, 0);
});

test('ses ve döküm günlüğe, adres ve anahtar yanıta sızmaz; ses dosyaya yazılmaz', async (t) => {
  const { provider } = createAiStack(t, { env: { MERGEN_ROTA_AI_BASE_URL: 'https://yapay-zeka.ic.ornek:8080/v1' } });
  const satirlar = captureConsole(t);
  const yazimlar = ['writeFile', 'writeFileSync', 'createWriteStream', 'open', 'openSync'].map((ad) => t.mock.method(fs, ad));
  provider.enqueue({ type: 'reply', text: SOZ });
  assert.deepEqual((await gonder()).body, { text: SOZ });
  provider.enqueue({ type: 'network', code: 'ECONNRESET' });
  const hata = await gonder();
  assert.deepEqual(nedeni(hata).slice(0, 2), [502, 'AI_PROVIDER_UNAVAILABLE']);
  provider.enqueue({ type: 'status', status: 404 });
  const yapilandirma = await gonder();
  assert.equal(nedeni(yapilandirma)[1], 'AI_CONFIGURATION_ERROR');
  assert.equal(provider.calls.length, 3, 'üç kayıt da sağlayıcıya ulaşır');
  for (const metin of [hata.text, yapilandirma.text]) {
    for (const gizli of ['ic.ornek', '8080', DEFAULT_KEY, MODEL]) assert.equal(metin.includes(gizli), false, gizli);
  }
  const gunluk = satirlar.join('\n');
  for (const gizli of ['Pompa', 'RIFF', DEFAULT_KEY, Buffer.from(konusmaWav().subarray(44, 64)).toString('base64')]) assert.equal(gunluk.includes(gizli), false, gizli);
  for (const yazim of yazimlar) assert.equal(yazim.mock.callCount(), 0);
});

test('hazırlık yanıtı yazıya çevirmeyi yalnızca profil açıkken bildirir; model adı vermez', async (t) => {
  createAiStack(t);
  const acik = (await assistantReadiness()).body.assistant.speech;
  assert.equal(acik.available, true);
  const config = readAiConfig();
  assert.equal(acik.timeoutMs, AI_DIRECTORY_PREFLIGHT_TIMEOUT_MS + 60_000 + aiCallBudgetMs(config, config.requestTimeoutMs), 'rehber, yükleme ve ağ geçidi bütçesinin hepsi');
  assert.deepEqual(Object.keys(acik).sort(), ['available', 'timeoutMs']);
  createAiStack(t, { env: { MERGEN_ROTA_AI_ENABLED: 'false' } });
  const kapali = await assistantReadiness();
  assert.equal(kapali.body.assistant.speech, undefined);
  for (const baytlar of [konusmaWav(), new Uint8Array(8)]) {
    const { izleme, body } = izlenenGovde(baytlar);
    assert.equal(nedeni(await gonder(body))[1], 'AI_DISABLED');
    assert.equal(izleme.okundu, false, 'kapalıyken ses okunmaz');
  }
  assert.equal(suren(), 0);
});
