import assert from 'node:assert/strict';
import test from 'node:test';
import { REPORT_REFINEMENT_TIMEOUT_MS } from '../src/domain/ai/report/reportRefinementActions.js';
import { RICH_TEXT_SCHEMA } from '../src/domain/ai/report/reportRichText.js';
import { defaultStudioConfig, STUDIO_DRAFT_VIEW_SCHEMA } from '../src/domain/ai/report/reportStudioConfig.js';
import { discardStudioDraft, downloadStudioDocument, refineStudioDraft, saveStudioDraft, streamStudioGeneration } from '../src/features/ai/reports/executive/studioClient.js';

test('istemci: gerekçesiz silme geçerli JSON gönderir ve boş başarı yanıtını doğrulanmış saymaz', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ silindi: true }));
  assert.equal((await discardStudioDraft('taslak')).silindi, true);
  assert.equal(fetch.mock.calls[0].arguments[1].body, '{}');
  fetch.mock.mockImplementation(async () => new Response(null, { status: 200 }));
  assert.equal((await discardStudioDraft('taslak', { reason: 'riza_geri_cekildi' })).code, 'INVALID_RESPONSE');
  assert.equal((await saveStudioDraft('taslak', { surum: 1 })).code, 'INVALID_RESPONSE');
});

test('istemci: indirme başlıklarından sonra kesilen gövde ağ hatası olarak döner', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError('Bağlantı kesildi')); }
  }), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } }));
  const result = await downloadStudioDocument('taslak', 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NETWORK');
});

test('istemci: AbortSignal birleştirme API’leri olmadan belge indirme iptal edilebilir', async (t) => {
  t.mock.method(AbortSignal, 'any', () => assert.fail('Tarayıcı bu API’yi desteklemiyor.'));
  t.mock.method(AbortSignal, 'timeout', () => assert.fail('Tarayıcı bu API’yi desteklemiyor.'));
  const controller = new AbortController();
  const reading = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    reading.resolve();
  }));
  const download = downloadStudioDocument('taslak', 1, { signal: controller.signal });
  await Promise.race([reading.promise, download.then(() => assert.fail('Belge isteği başlamadı.'))]);
  controller.abort();
  assert.equal((await download).code, 'REQUEST_CANCELLED');
});

test('istemci: başarısız HTTP yanıtı okunurken iptal sonucu korunur', async (t) => {
  const controller = new AbortController();
  const reading = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (_url, options) => ({
    ok: false, status: 400, headers: new Headers({ 'content-type': 'application/json' }),
    json: () => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      reading.resolve();
    })
  }));
  const pending = streamStudioGeneration({}, { signal: controller.signal });
  await Promise.race([
    reading.promise,
    pending.then(() => assert.fail('İstemci hata gövdesini okumadan döndü.'))
  ]);
  controller.abort();
  assert.deepEqual(await pending, {
    ok: false, code: 'REQUEST_CANCELLED', message: 'Rapor üretimi iptal edildi.', cancelled: true
  });
});

test('istemci: düzeltme uzun model süresini karşılar ve çağıran isteği iptal edebilir', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  let requestSignal;
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    requestSignal = signal;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const pending = refineStudioDraft('taslak', { surum: 1 }, { signal: controller.signal });
  t.mock.timers.tick(120_000 + 600_000 + 45_000);
  assert.equal(requestSignal.aborted, false);
  controller.abort();
  assert.equal((await pending).code, 'REQUEST_CANCELLED');
});

test('istemci: yanıt vermeyen düzeltme isteği kendi süre sınırında durur', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requestSignal;
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    requestSignal = signal;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const pending = refineStudioDraft('taslak', { surum: 1 });
  t.mock.timers.tick(REPORT_REFINEMENT_TIMEOUT_MS - 1);
  assert.equal(requestSignal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(requestSignal.aborted, true);
  assert.equal((await pending).code, 'REQUEST_TIMEOUT');
});

test('istemci: kesilen hata gövdesini bozuk veya geçerli JSON yanıtından ayırır', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError('Bağlantı kesildi')); }
  }), { status: 503, headers: { 'content-type': 'application/json' } }));
  for (const request of [() => downloadStudioDocument('taslak', 1), () => streamStudioGeneration({})]) {
    const disconnect = await request();
    assert.equal(disconnect.code, 'NETWORK');
    fetch.mock.mockImplementation(async () => new Response('{', { status: 503 }));
    assert.equal((await request()).code, 'REQUEST_FAILED');
    fetch.mock.mockImplementation(async () => Response.json({ error: { code: 'AI_BUSY' } }, { status: 503 }));
    assert.equal((await request()).code, 'AI_BUSY');
    fetch.mock.mockImplementation(async () => new Response(new ReadableStream({
      start(controller) { controller.error(new TypeError('Bağlantı kesildi')); }
    }), { status: 503 }));
  }
});

test('istemci: aşama işleyicisi iptal edince aynı parçadaki taslağı teslim etmez', async (t) => {
  const doc = { sema: RICH_TEXT_SCHEMA, bolumler: [] };
  const taslak = {
    kimlik: 'yeni', sema: STUDIO_DRAFT_VIEW_SCHEMA, surum: 1, kalanMs: 60_000,
    yapilandirma: defaultStudioConfig(), belge: doc, ozgun: doc, bolumler: [], iddialar: [],
    kanitlar: [], revizyonlar: [], rapor: {}, sunum: {}, model: {}
  };
  const accepted = 'event: kabul\ndata: {"taslakKimligi":"yeni"}\n\n';
  const frames = accepted + 'event: asama\ndata: {"asama":"kanit","durum":"basladi"}\n\n'
    + `event: taslak\ndata: ${JSON.stringify({ taslak })}\n\n`;
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(frames, { headers: { 'content-type': 'text/event-stream' } }));
  const controller = new AbortController();
  const result = await streamStudioGeneration({}, { signal: controller.signal, onStage: () => controller.abort() });
  assert.equal(result.code, 'REQUEST_CANCELLED');
  assert.equal(result.uncertain, true);
  assert.equal(result.draftId, taslak.kimlik);
  assert.equal((await streamStudioGeneration({})).taslak.kimlik, 'yeni');
  fetch.mock.mockImplementation(async () => new Response(frames.split('event: taslak')[0], { headers: { 'content-type': 'text/event-stream' } }));
  const incomplete = await streamStudioGeneration({});
  assert.equal(incomplete.code, 'STREAM_INCOMPLETE');
  assert.equal(incomplete.draftId, 'yeni');
  assert.match(incomplete.message, /Yapılandır/u);
  for (const unusable of [[], { kimlik: 'yeni' }, { ...taslak, kimlik: 'baska' }]) {
    fetch.mock.mockImplementation(async () => new Response(accepted + `event: taslak\ndata: ${JSON.stringify({ taslak: unusable })}\n\n`,
      { headers: { 'content-type': 'text/event-stream' } }));
    const invalid = await streamStudioGeneration({});
    assert.equal(invalid.code, 'INVALID_RESPONSE');
    assert.equal(invalid.draftId, 'yeni');
    assert.equal(invalid.uncertain, true);
  }
  const count = fetch.mock.callCount();
  const beforeDispatch = await streamStudioGeneration({}, { signal: controller.signal });
  assert.equal(beforeDispatch.code, 'REQUEST_CANCELLED');
  assert.equal(beforeDispatch.uncertain, undefined);
  assert.equal(fetch.mock.callCount(), count);
});
