/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu HTTP sınırı: aynı kaynak kuralı (GET dahil), gövde sınırı, bayrak,
 * olay akışı (SSE) ve Word belgesi yanıt başlıkları. Sentetik veriyle çalışır; hata gövdesi korunan içerik taşımaz.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventStreamParser } from '../src/domain/ai/eventStreamParser.js';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';

const ORIGIN = 'https://rota.example.internal';
const DRAFT_ID = 'AbCdEfGhIjKlMnOpQrStUvWx';
const ROUTES = [
  ['seçenekler', 'options/route.js', 'GET', null],
  ['üretim', 'drafts/route.js', 'POST', null],
  ['taslak listesi', 'drafts/route.js', 'GET', null],
  ['taslak okuma', 'drafts/[draftId]/route.js', 'GET', { draftId: DRAFT_ID }],
  ['taslak kaydı', 'drafts/[draftId]/route.js', 'PATCH', { draftId: DRAFT_ID }],
  ['taslak silme', 'drafts/[draftId]/route.js', 'DELETE', { draftId: DRAFT_ID }],
  ['düzeltme', 'drafts/[draftId]/refinements/route.js', 'POST', { draftId: DRAFT_ID }],
  ['onay', 'drafts/[draftId]/approval/route.js', 'POST', { draftId: DRAFT_ID }],
  ['belge', 'drafts/[draftId]/document/route.js', 'POST', { draftId: DRAFT_ID }]
];

async function call([, file, method, params], headers, body) {
  const route = await import(`../src/app/api/mergen-rota/ai/reports/executive/${file}`);
  const request = new Request(`${ORIGIN}/api/mergen-rota/ai/reports/executive/${file}`, {
    method, headers, ...(method === 'GET' ? {} : { body: body ?? JSON.stringify({ surum: 1 }) })
  });
  const response = await route[method](request, { params: params ?? {} });
  const text = await response.text();
  let payload = null;
  try { payload = JSON.parse(text); } catch { payload = null; }
  return { status: response.status, headers: response.headers, payload, text };
}

async function readEvents(response) {
  const text = await response.text();
  assert.ok(text.endsWith('\n\n'), 'olay akışı tamamlanmış bir çerçeveyle bitmeli');
  const parser = createEventStreamParser({ maxEventChars: 4 * 1024 * 1024, tooLarge: () => new Error('Olay çok büyük.') });
  const events = parser.push(text);
  assert.equal(parser.end(), null, 'yayımlanmamış olay verisi kalmamalı');
  return events.map(({ event, data }) => ({ event, data: JSON.parse(data) }));
}

test('HTTP sınırı: bütün Stüdyo uçları (GET dahil) başka kaynaktan gelen isteği SQL yan etkisi olmadan reddeder', async () => {
  await withStudioStack({}, async ({ stack }) => {
    const before = stack.db.statements.length;
    for (const route of ROUTES) {
      for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
        const outcome = await call(route, { 'content-type': 'application/json', ...headers });
        assert.equal(outcome.status, 403, `${route[0]} ${JSON.stringify(headers)}`);
      }
    }
    assert.equal(stack.db.statements.length, before, 'reddedilen istek veritabanına ulaşmaz');
  });
});

test('Seçenekler ucu yalnızca okuma işleyicisini tanımlar', async () => {
  const options = await import('../src/app/api/mergen-rota/ai/reports/executive/options/route.js');
  const methods = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];
  assert.deepEqual(methods.filter((method) => typeof options[method] === 'function'), ['GET']);
});

test('HTTP sınırı: özellik bayrağı kapalıyken seçenekler kapalı durum bildirir ve üretim model çağırmadan reddedilir', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  await withStudioStack({}, async ({ gateway }) => {
    const previous = process.env.MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED;
    delete process.env.MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED;
    try {
      const options = await call(ROUTES[0], { origin: ORIGIN });
      assert.equal(options.status, 200);
      assert.equal(options.payload.durum, 'kapali');
      assert.equal(options.headers.get('cache-control'), 'no-store');
      const read = await call(ROUTES[3], { origin: ORIGIN });
      assert.equal(read.status, 503);
      const generation = await call(ROUTES[1], { origin: ORIGIN, 'content-type': 'application/json' }, JSON.stringify({
        yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } }
      }));
      const terminal = (await readEvents(new Response(generation.text))).filter(({ event }) => event === 'hata' || event === 'taslak');
      assert.deepEqual(terminal.map(({ event, data }) => [event, data.kod]), [['hata', 'STUDIO_DISABLED']]);
      assert.equal(gateway.calls.length, 0);
      assert.ok(log.mock.calls.every((call) => !call.arguments.some((arg) => String(arg).includes('ai.report.studio.generation'))));
    } finally {
      if (previous === undefined) delete process.env.MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED;
      else process.env.MERGEN_ROTA_EXECUTIVE_REPORT_STUDIO_ENABLED = previous;
    }
  });
});

test('seçenekler: yetki sonucu sınırı ayrıntı sızdırmadan olağan hata yanıtına dönüşür', async () => {
  const { studioErrorResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const { ToolError } = await import('../src/server/ai/tools/toolErrors.js');
  const error = new ToolError('RESULT_TOO_LARGE', { message: 'Özel SQL ayrıntısı' });
  const response = studioErrorResponse(error);
  assert.equal(response.status, 422);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { error: payload } = await response.json();
  assert.equal(payload.code, 'RESULT_TOO_LARGE');
  assert.doesNotMatch(JSON.stringify(payload), /Özel SQL ayrıntısı/u);
  assert.equal(studioErrorResponse(new Error('Beklenmeyen hata')).status, 500);
});

test('HTTP sınırı: küçük gövdeli uçlar sınırı aşan gövdeyi işlemeden reddeder', async () => {
  await withStudioStack({}, async () => {
    // 4I-E1: üretim gövdesi ek bilgi için 64 KiB, diğer küçük gövdeli uçlar 32 KiB sınırındadır.
    const huge = (kib) => JSON.stringify({ surum: 1, istek: 'x'.repeat(kib * 1024) });
    for (const [route, kib] of [[ROUTES[1], 70], [ROUTES[6], 40], [ROUTES[7], 40]]) {
      const outcome = await call(route, { origin: ORIGIN, 'content-type': 'application/json' }, huge(kib));
      // Var olan yapay zekâ gövde sözleşmesi: sınır aşımı 400 ve kararlı neden koduyla reddedilir.
      assert.equal(outcome.status, 400, route[0]);
      assert.equal(outcome.payload.error.details?.reason, 'BODY_TOO_LARGE', route[0]);
      assert.equal(outcome.text.includes('xxxx'), false, 'hata gövdesi istek içeriğini yansıtmaz');
    }
  });
});

test('üretim ucu 32 KiB üzerindeki geçerli biçimli gövdeyi 64 KiB sınırında okur', async () => {
  await withStudioStack({}, async () => {
    const base = JSON.stringify({ yapilandirma: { sema: '4i-studyo-1', istek: {
      rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }
    } }, kaynaklar: { ekBilgi: '𐐀'.repeat(8000) } });
    // JSON alanının dışında kalan boşluk da HTTP gövdesinin parçasıdır.
    const body = base + ' '.repeat(50 * 1024 - Buffer.byteLength(base));
    assert.equal(Buffer.byteLength(body), 50 * 1024);
    const result = await call(ROUTES[1], { origin: ORIGIN, 'content-type': 'application/json' }, body);
    assert.notEqual(result.payload?.error?.details?.reason, 'BODY_TOO_LARGE');
    assert.equal(result.text.includes('event: hata') || result.text.includes('event: kabul'), true);
  });
});

test('olay akışı: kabul, gerçek evreler ve tek sonlandırıcı taslak olayı; başlıklar önbelleği ve ara belleği kapatır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
    const response = studioGenerationResponse({ deps, signal: new AbortController().signal, body: { yapilandirma: {
      sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'kisa' }
    } } });
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const events = await readEvents(response);
    assert.equal(events[0].event, 'kabul');
    assert.deepEqual(events.filter(({ event }) => event === 'asama').map(({ data }) => `${data.asama}:${data.durum}`), [
      'yapilandirma:basladi', 'yapilandirma:tamamlandi', 'kanit:basladi', 'kanit:tamamlandi', 'plan:basladi', 'plan:tamamlandi',
      'yazim:basladi', 'yazim:tamamlandi', 'taslak:basladi', 'taslak:tamamlandi'
    ]);
    const terminal = events.filter((item) => item.event === 'taslak' || item.event === 'hata');
    assert.equal(terminal.length, 1);
    assert.equal(terminal[0].event, 'taslak');
    assert.equal(events.at(-1), terminal[0], 'sonlandırıcı olay son ilerleme olayından sonra gelir');
    assert.equal(terminal[0].data.taslak.sema, '4i-studyo-taslak-1');
    assert.equal(events[0].data.taslakKimligi, terminal[0].data.taslak.kimlik);
    for (const item of events.filter((entry) => entry.event === 'asama')) assert.ok(!('yuzde' in item.data), 'uydurma yüzde yoktur');
  });
});

test('olay akışı: geçersiz yapılandırma sonlandırıcı hata olayına dönüşür; ayrıntı korunan içerik taşımaz', async () => {
  await withStudioStack({}, async ({ deps, gateway }) => {
    const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
    const response = studioGenerationResponse({ deps, signal: new AbortController().signal, body: { yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', gizli: 'SIR-123' } } } });
    const events = await readEvents(response);
    const terminalEvents = events.filter((item) => item.event === 'hata' || item.event === 'taslak');
    assert.equal(terminalEvents.length, 1);
    const [terminal] = terminalEvents;
    assert.equal(terminal.event, 'hata');
    assert.equal(terminal.data.kod, 'STUDIO_INVALID_CONFIG');
    for (const frame of events) assert.doesNotMatch(JSON.stringify(frame), /SIR-123/u);
    assert.equal(gateway.calls.length, 0);
  });
});

test('olay akışı: yazar beklerken ilerleme sonlandırıcı olaydan önce okunabilir', { timeout: 10000 }, async () => {
  const release = Promise.withResolvers();
  const gateway = studioGateway(async ({ messages }) => {
    await release.promise;
    return { text: writerResponseFor(messages) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
    const stop = new AbortController();
    const response = studioGenerationResponse({
      deps, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]), body: { yapilandirma: {
        sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'kisa' }
      } }
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createEventStreamParser({ maxEventChars: 4 * 1024 * 1024, tooLarge: () => new Error('Olay çok büyük.') });
    const before = [];
    try {
      while (!before.some(({ event, data }) => event === 'asama' && data.asama === 'yazim' && data.durum === 'basladi')) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false, 'Yazar beklerken yazım aşaması teslim edilmeli.');
        before.push(...parser.push(decoder.decode(chunk.value, { stream: true })).map(({ event, data }) => ({ event, data: JSON.parse(data) })));
      }
      assert.equal(before.some(({ event }) => event === 'taslak' || event === 'hata'), false);
      release.resolve();
      const after = [];
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        after.push(...parser.push(decoder.decode(chunk.value, { stream: true })));
      }
      assert.equal(parser.end(), null);
      assert.deepEqual(after.filter(({ event }) => event === 'taslak' || event === 'hata').map(({ event }) => event), ['taslak']);
      assert.equal(JSON.parse(after.at(-1).data).taslak.kimlik, before[0].data.taslakKimligi);
    } finally {
      release.resolve();
      stop.abort();
      await reader.cancel();
    }
  });
});

test('belge yanıtı: ek olarak indirilir, içerik türü kesin, MIME koklama ve önbellek kapalıdır', async () => {
  const { studioDocumentResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const response = studioDocumentResponse({ buffer: Buffer.from('PK\u0003\u0004'), dosyaAdi: 'Yonetici_Raporu_2026-11-23_2026-11-29.docx' });
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="Yonetici_Raporu_2026-11-23_2026-11-29.docx"');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('HTTP gövde süresi: yarım kalan istek 408 ve içeriksiz hata döndürür', async (t) => {
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => controller.signal);
  const { readStudioBody, studioErrorResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const request = new Request(ORIGIN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: new ReadableStream(), duplex: 'half' });
  const response = readStudioBody(request).catch(studioErrorResponse);
  controller.abort(new DOMException('Gövde süresi doldu', 'TimeoutError'));
  const result = await response;
  assert.equal(result.status, 408);
  assert.equal((await result.json()).error.code, 'STUDIO_BODY_TIMEOUT');
});

test('HTTP gövdesi: biçimli Unicode belge sınır içinde kalır ve silme yalnızca JSON gövde kabul eder', async () => {
  const { readStudioBody, readOptionalStudioBody, STUDIO_SAVE_BODY_BYTES } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const { RICH_TEXT_SCHEMA, validateRichTextDocument } = await import('../src/domain/ai/report/reportRichText.js');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const belge = {
    sema: RICH_TEXT_SCHEMA,
    bolumler: ids.map((kimlik) => ({ kimlik, bloklar: Array.from({ length: 40 }, () => ({
      tur: 'paragraf',
      parcalar: Array.from({ length: 64 }, (_, index) => ({
        metin: '🗓', kalin: true, italik: true, ...(index % 2 ? { alti_cizili: true } : {})
      }))
    })) }))
  };
  const body = JSON.stringify({ surum: 1, belge });
  assert.ok(Buffer.byteLength(body) > 512 * 1024);
  const request = new Request(ORIGIN, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body });
  const parsed = await readStudioBody(request, { maxBytes: STUDIO_SAVE_BODY_BYTES });
  assert.equal(validateRichTextDocument(parsed.belge, { sectionIds: ids }).bolumler.length, 6);
  const deleteBody = '{"neden":"riza_geri_cekildi"}';
  for (const type of ['text/plain', 'application/json-seq']) {
    const wrongType = new Request(ORIGIN, { method: 'DELETE', headers: { 'content-type': type }, body: deleteBody });
    await assert.rejects(readOptionalStudioBody(wrongType), (error) => error.details?.reason === 'CONTENT_TYPE');
  }
  const jsonDelete = new Request(ORIGIN, { method: 'DELETE', headers: { 'content-type': 'application/json; charset=utf-8' }, body: deleteBody });
  assert.deepEqual(await readOptionalStudioBody(jsonDelete), { neden: 'riza_geri_cekildi' });
  assert.equal(await readOptionalStudioBody(new Request(ORIGIN, { method: 'DELETE' })), null);
  const emptyStream = new Request(ORIGIN, {
    method: 'DELETE', duplex: 'half', headers: { 'content-length': '0' },
    body: new ReadableStream({ start(controller) { controller.close(); } })
  });
  assert.ok(emptyStream.body);
  assert.equal(await readOptionalStudioBody(emptyStream), null);
});

test('HTTP gövdesi: bağlantısı kesilen istek iptal olarak sınıflandırılır', async () => {
  const { readStudioBody } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const controller = new AbortController();
  const request = new Request(ORIGIN, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: new ReadableStream(), duplex: 'half', signal: controller.signal
  });
  const pending = readStudioBody(request);
  controller.abort();
  await assert.rejects(pending, (error) => error.code === 'AI_CANCELLED');
});


test('içerik işlemi: bağlantı kesilmesi istemci iptali olarak döner', async () => {
  const { studioErrorResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const controller = new AbortController();
  controller.abort(new Error('Özel bağlantı kesilmesi nedeni'));
  const result = studioErrorResponse(controller.signal.reason, controller.signal);
  assert.equal(result.status, 499);
  assert.equal((await result.json()).error.code, 'AI_CANCELLED');
});

test('Stüdyo HTTP hataları: SQL yoğunluğu ve seçenek süre aşımı beklenen hata kodlarıyla döner', async () => {
  const { studioErrorResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const { loadStudioOptions } = await import('../src/server/ai/report/reportStudioService.js');
  const { TOOL_ERROR_CODES, ToolError } = await import('../src/server/ai/tools/toolErrors.js');
  const { TOOL_LIMITS } = await import('../src/server/ai/tools/toolLimits.js');
  for (const [error, status, code] of [
    [new ToolError(TOOL_ERROR_CODES.BUSY), 503, 'AI_BUSY'],
    [new ToolError(TOOL_ERROR_CODES.TIMEOUT), 504, 'AI_TIMEOUT'],
    [new ToolError(TOOL_ERROR_CODES.DATABASE_UNAVAILABLE), 503, 'DATABASE_UNAVAILABLE'],
    [new DOMException('Seçeneklerin süresi doldu', 'TimeoutError'), 504, 'AI_TIMEOUT']
  ]) {
    const response = studioErrorResponse(error);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).error.code, code);
  }
  await withStudioStack({}, async ({ deps }) => {
    const exhausted = { ...deps, toolContext: { limits: { ...TOOL_LIMITS, maxCumulativeSqlMs: 0 } } };
    const response = await loadStudioOptions({ deps: exhausted }).catch(studioErrorResponse);
    assert.equal(response.status, 504);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).error.code, 'AI_TIMEOUT');
  });
});

test('olay akışı: geçersiz taslağın nedeni günlükte kararlı kodla durur, model metni bulunmaz', async (t) => {
  const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const log = t.mock.method(console, 'error', () => {});
  const gateway = studioGateway(() => ({ text: 'Elbette, gizli taslak metni' }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const response = studioGenerationResponse({ deps, body: { yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } } } });
    const terminal = (await readEvents(response)).find(({ event }) => event === 'hata');
    assert.equal(terminal.data.kod, 'AI_PROVIDER_RESPONSE_INVALID');
    const record = JSON.parse(log.mock.calls.at(-1).arguments[0]);
    assert.deepEqual(record.context, { reason: 'REPORT_DRAFT_INVALID', draftCode: 'REPORT_DRAFT_NOT_JSON', draftReason: null });
    assert.ok(Number.isInteger(record.durationMs));
    assert.ok(!JSON.stringify(record).includes('gizli'));
  });
});

test('olay akışı: okunamayan ilk yanıttan sonra yazım ve taslak evreleri beklemeye döner, yazım yeniden başlar ve rapor üretilir', async (t) => {
  const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const { recordGenerationStage, generationSteps } = await import('../src/features/ai/reports/executive/studioModel.js');
  t.mock.method(console, 'warn', () => {});
  const gateway = studioGateway((options, call) => ({ text: call === 1 ? 'Yarım kalan yanıt' : writerResponseFor(options.messages) }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const response = studioGenerationResponse({ deps, body: { yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } } } });
    const events = await readEvents(response);
    assert.equal(gateway.calls.length, 2);
    assert.equal(events.at(-1).event, 'taslak');
    let generation = { startedAt: 0, stages: {}, times: {} };
    let rewriting = null;
    for (const { event, data } of events) {
      if (event !== 'asama') continue;
      generation = recordGenerationStage(generation, data, data.gecenMs);
      if (data.durum === 'bekliyor') rewriting = generationSteps(generation, data.gecenMs);
    }
    for (const evre of ['yazim', 'taslak']) {
      const { status, time } = rewriting.find(({ id }) => id === evre);
      assert.deepEqual([status, time], ['pending', ''], evre);
    }
    assert.equal(events.at(-1).data.taslak.model.yazimCagrisi, 2);
    assert.ok(generationSteps(generation, 1).every(({ status }) => status === 'done'));
  });
});

test('olay akışı: altyapı hataları kararlı kodla bildirilir ve içeriksiz günlük kaydı oluşturur', async (t) => {
  const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  const { TOOL_ERROR_CODES, ToolError, ToolSqlBudgetError } = await import('../src/server/ai/tools/toolErrors.js');
  const log = t.mock.method(console, 'error', () => {});
  await withStudioStack({}, async ({ deps }) => {
    const body = { yapilandirma: { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] } } } };
    for (const [error, code, retryable, logged] of [
      [new ToolError(TOOL_ERROR_CODES.DATABASE_UNAVAILABLE), 'DATABASE_UNAVAILABLE', true, true],
      [new ToolSqlBudgetError(), 'AI_TIMEOUT', true, true],
      [new ToolError(TOOL_ERROR_CODES.BUSY), 'AI_BUSY', true, true],
      [new ToolError(TOOL_ERROR_CODES.INTERNAL), 'INTERNAL', false, true],
      [new DOMException('özel süre aşımı ayrıntısı', 'TimeoutError'), 'AI_TIMEOUT', true, true],
      [new ToolError(TOOL_ERROR_CODES.LIMIT_EXCEEDED), 'LIMIT_EXCEEDED', false, false]
    ]) {
      const count = log.mock.callCount();
      const response = studioGenerationResponse({ body, deps: { ...deps, async buildEvidence() { throw error; } } });
      const terminal = (await readEvents(response)).filter(({ event }) => event === 'hata' || event === 'taslak');
      assert.equal(terminal.length, 1);
      assert.equal(terminal[0].event, 'hata');
      assert.equal(terminal[0].data.kod, code);
      assert.equal(terminal[0].data.yenidenDenenebilir, retryable);
      assert.equal(log.mock.callCount(), logged ? count + 1 : count);
      if (logged) {
        const record = JSON.parse(log.mock.calls.at(-1).arguments[0]);
        assert.equal(record.operation, 'ai.report.studio.generation');
        assert.equal(record.code, code);
        assert.ok(!('error' in record));
        assert.doesNotMatch(JSON.stringify(record), /özel süre aşımı ayrıntısı/u);
      }
    }
  });
});

test('olay akışı: bilinmeyen yapılandırma anahtarını yansıtmadan alanı bildirir', async () => {
  const { studioGenerationResponse } = await import('../src/server/ai/report/reportStudioRoutes.js');
  await withStudioStack({}, async ({ deps }) => {
    const body = { yapilandirma: { sema: '4i-studyo-1', istek: {
      rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'], 'ornek.girdi': true }
    } } };
    const events = await readEvents(studioGenerationResponse({ body, deps }));
    const failure = events.find(({ event }) => event === 'hata').data;
    assert.equal(failure.kod, 'STUDIO_INVALID_CONFIG');
    assert.deepEqual(failure.ayrinti.alanlar, ['$.istek.kapsam:unsupported']);
    assert.ok(!JSON.stringify(failure).includes('ornek.girdi'));
  });
});
