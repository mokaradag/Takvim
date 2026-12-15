/**
 * Bilgin Aşama 4I-E1 — ek kaynak oturumu yaşam döngüsü ve sınırları: özellik bayrağı, kullanıcı yalıtımı, oturum
 * kapasitesi, birikimli belge/boyut/metin/sayfa/hücre bütçesi, yineleme, eşzamanlılık (oturum kilidi ve süreç geneli
 * ayrıştırma yuvası), 60 dakikalık ömür, silme ve HTTP sınırı. Çıkarıcı gerektirmeyen sınamalarda belirlenimci sahte
 * çıkarıcı kullanılır; dosyalar sentetiktir. Hata iletileri Türkçedir ve içerik ya da iç ayrıntı taşımaz.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const sources = await import('../src/server/ai/report/reportSourceService.js');
const { REPORT_SOURCE_SESSION_LIMITS, resetSourceStoreForTests, sourceStoreStatus } = await import('../src/server/ai/report/reportSourceStore.js');
const { ReportSourceError } = await import('../src/server/ai/report/reportSourceErrors.js');

const SICIL = 900001;
const OTHER = 900002;
const START = Date.parse('2026-11-02T09:00:00.000Z');
const MIB = 1024 * 1024;

function fakeExtraction({ chars = 10, pages = 0, sheets = 0, cells = 0, type = 'docx' } = {}) {
  const ozet = type === 'pdf' ? { sayfa: pages, okunan_sayfa: pages } : type === 'xlsx' ? { calisma_sayfasi: sheets, hucre: cells } : { paragraf: 1, baslik: 0, tablo: 0 };
  const konum = type === 'pdf' ? { tur: 'sayfa', sayfa: [1, 1] } : type === 'xlsx' ? { tur: 'hucre', sayfa: 'A', aralik: 'A1:A1' } : { tur: 'bolum', baslik: null, paragraf: [1, 1] };
  return { extraction: { dosya_turu: type, bolumler: [{ icerik: 'metin', konum, metin: 'x'.repeat(chars) }], ozet, uyarilar: [] }, usage: { chars, pages, sheets, cells } };
}

function harness({ flag = true, extract = null } = {}) {
  resetSourceStoreForTests();
  const state = { clock: START, sicil: SICIL, flag, calls: [] };
  const deps = {
    readConfig: () => ({ enabled: true, available: true }),
    studioFlag: () => true,
    sourcesFlag: () => state.flag,
    currentSicil: async () => state.sicil,
    now: () => new Date(state.clock),
    extract: async (input) => {
      state.calls.push(input);
      return extract ? extract(input, state) : fakeExtraction({ type: input.declaredType });
    }
  };
  return { deps, state };
}

let fileCounter = 0;
/** Her çağrıda farklı içerikli (yinelenmeyen) sentetik dosya gövdesi. */
function body(name = 'belge.docx', size = 64) {
  fileCounter += 1;
  const buffer = Buffer.alloc(size, 0x20);
  buffer.write(`sentetik-${fileCounter}`, 0, 'latin1');
  return { ad: name, icerik: buffer.toString('base64') };
}

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ReportSourceError, `${error?.name}: ${error?.message}`);
    assert.equal(error.code, code);
    check?.(error);
    return true;
  });
}

/** Koşul sağlanana dek olay döngüsüne döner (en çok 1.000 tur). */
async function until(condition) {
  for (let turn = 0; turn < 1000 && !condition(); turn += 1) await new Promise(setImmediate);
  assert.ok(condition(), 'beklenen durum oluşmadı');
}

const create = (deps) => sources.createReportSourceSession({ deps }).then((result) => result.kaynakOturumu);
const upload = (deps, sessionId, payload = body(), extra = {}) => sources.uploadReportSource({ sessionId, deps, readBody: async () => payload, ...extra });

test.afterEach(() => resetSourceStoreForTests());

test('yükleme: gövde beklerken ayrıştırma yuvası tutulmaz ve silme bekleyen okumayı iptal eder', async () => {
  const { deps } = harness();
  const waiting = await create(deps);
  const ready = await create(deps);
  const reading = Promise.withResolvers();
  const pending = sources.uploadReportSource({
    sessionId: waiting.oturum, deps,
    readBody: (signal) => {
      reading.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
  });
  const cancelled = rejects(pending, 'SOURCE_SESSION_NOT_FOUND');
  await reading.promise;
  assert.equal(sourceStoreStatus().parses, 0);
  assert.equal((await upload(deps, ready.oturum)).kaynakOturumu.isleniyor, false);
  await sources.deleteReportSource({ sessionId: waiting.oturum, deps });
  await cancelled;
  assert.equal(sourceStoreStatus().parses, 0);
});

test('bayrak: özellik ya da Stüdyo kapalıyken uçlar reddeder; kapatma var olan oturumları içerikleriyle siler', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  await upload(deps, session.oturum);
  assert.equal(sourceStoreStatus().sessions, 1);
  state.flag = false;
  await rejects(sources.listReportSourceSessions({ deps }), 'SOURCES_DISABLED', (error) => assert.match(error.message, /etkin değil/u));
  assert.equal(sourceStoreStatus().sessions, 0, 'kapatma oturumları siler');
  await rejects(create(deps), 'SOURCES_DISABLED');
  let read = false;
  await rejects(sources.uploadReportSource({ sessionId: session.oturum, deps, readBody: async () => { read = true; return body(); } }), 'SOURCES_DISABLED');
  assert.equal(read, false, 'kapalı özellikte gövde okunmaz');
  state.flag = true;
  await rejects(sources.uploadReportSource({ sessionId: session.oturum, deps: { ...deps, studioFlag: () => false }, readBody: async () => body() }), 'SOURCES_DISABLED');
});

test('silme gövdesi okunurken kapanan özellik oturumu temizler ve işlemi reddeder', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  await upload(deps, session.oturum);
  await rejects(sources.deleteReportSource({
    sessionId: session.oturum, deps,
    readBody: async () => {
      state.flag = false;
      return { belge: 'Y1' };
    }
  }), 'SOURCES_DISABLED');
  assert.equal(sourceStoreStatus().sessions, 0);
});

test('yükleme gövdesi okunurken süresi dolan oturum dosya ayrıştırmasına geçmez', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  await rejects(upload(deps, session.oturum, null, {
    readBody: async () => {
      state.clock += 60 * 60 * 1000;
      return body();
    }
  }), 'SOURCE_SESSION_EXPIRED');
  assert.equal(state.calls.length, 0);
  assert.equal(sourceStoreStatus().parses, 0);
});

test('yalıtım: başka kullanıcının oturumu görülmez, okunamaz, yüklenemez ve silinemez', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  state.sicil = OTHER;
  await rejects(sources.readReportSourceSession({ sessionId: session.oturum, deps }), 'SOURCE_SESSION_NOT_FOUND');
  await rejects(upload(deps, session.oturum), 'SOURCE_SESSION_NOT_FOUND');
  assert.deepEqual((await sources.listReportSourceSessions({ deps })).kaynakOturumlari, []);
  assert.deepEqual(await sources.deleteReportSource({ sessionId: session.oturum, deps }), { silindi: false });
  await rejects(sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } }), 'SOURCE_SESSION_NOT_FOUND');
  state.sicil = SICIL;
  assert.equal((await sources.readReportSourceSession({ sessionId: session.oturum, deps })).kaynakOturumu.oturum, session.oturum);
  await rejects(sources.readReportSourceSession({ sessionId: '../../etc/passwd', deps }), 'SOURCE_SESSION_NOT_FOUND');
});

test('kapasite: kullanıcı başına 2, süreç başına 32 oturum; sınır dolunca var olan oturum silinmez', async () => {
  const { deps, state } = harness();
  const first = await create(deps);
  await create(deps);
  await rejects(create(deps), 'SOURCE_SESSION_LIMIT');
  assert.equal((await sources.readReportSourceSession({ sessionId: first.oturum, deps })).kaynakOturumu.oturum, first.oturum);
  for (let index = 0; index < REPORT_SOURCE_SESSION_LIMITS.maxSessions - 2; index += 1) {
    state.sicil = 910000 + index;
    await create(deps);
  }
  state.sicil = 920000;
  await rejects(create(deps), 'SOURCE_CAPACITY');
});

test('birikimli sınırlar: belge sayısı, toplam boyut, dosya boyutu ve yükleme denemesi sunucuda uygulanır', async () => {
  const { deps } = harness();
  const session = await create(deps);
  for (let index = 0; index < 5; index += 1) await upload(deps, session.oturum);
  let read = false;
  await rejects(sources.uploadReportSource({ sessionId: session.oturum, deps, readBody: async () => { read = true; return body(); } }), 'SOURCE_DOCUMENT_LIMIT',
    (error) => assert.match(error.message, /5/u));
  assert.equal(read, false, 'sınır doluyken gövde okunmaz');

  const sized = await create(deps);
  for (let index = 0; index < 3; index += 1) await upload(deps, sized.oturum, body('buyuk.pdf', 9 * MIB));
  await rejects(upload(deps, sized.oturum, body('buyuk.pdf', 4 * MIB)), 'SOURCE_TOTAL_TOO_LARGE', (error) => assert.equal(error.details.kalan, 3 * MIB));
  await rejects(upload(deps, sized.oturum, body('tasan.pdf', 10 * MIB + 1)), 'SOURCE_FILE_TOO_LARGE');
  const view = (await upload(deps, sized.oturum, body('kucuk.pdf', 3 * MIB))).kaynakOturumu;
  assert.equal(view.butce.boyut.kullanilan, 30 * MIB, 'tam sınır kabul edilir');
});

test('birikimli sınırlar: kalan metin, PDF sayfası, çalışma sayfası ve hücre bütçesi çıkarıcıya iletilir', async () => {
  const { deps, state } = harness({ extract: (input) => fakeExtraction({ type: input.declaredType, chars: 40000, pages: input.declaredType === 'pdf' ? 60 : 0, sheets: input.declaredType === 'xlsx' ? 4 : 0, cells: input.declaredType === 'xlsx' ? 6000 : 0 }) });
  const session = await create(deps);
  await upload(deps, session.oturum, body('a.pdf'));
  await upload(deps, session.oturum, body('b.xlsx'));
  // Çıkarıcı bütçeyi aşan kullanım bildirse bile hizmet birikimli sınırı yeniden denetler.
  await rejects(upload(deps, session.oturum, body('c.docx')), 'SOURCE_TEXT_LIMIT', (error) => assert.equal(error.details.kalan, 20000));
  const view = (await sources.readReportSourceSession({ sessionId: session.oturum, deps })).kaynakOturumu;
  assert.deepEqual(state.calls.map((call) => call.remaining), [
    { chars: 100000, pages: 100, sheets: 10, cells: 10000 },
    { chars: 60000, pages: 40, sheets: 10, cells: 10000 },
    { chars: 20000, pages: 40, sheets: 6, cells: 4000 }
  ]);
  assert.equal(view.butce.karakter.kullanilan, 80000, 'reddedilen belge bütçe tüketmez');
  assert.equal(view.butce.pdfSayfa.kullanilan, 60);
  assert.equal(view.butce.hucre.kullanilan, 6000);
  assert.equal(view.belgeler.every((document) => !('metin' in document) && !('extraction' in document)), true, 'görünüm metin taşımaz');
});

test('yineleme ve geçersiz gövde: aynı içerik, desteklenmeyen tür, bozuk base64 ve fazladan alan reddedilir', async () => {
  const { deps } = harness();
  const session = await create(deps);
  const payload = body('ayni.docx');
  await upload(deps, session.oturum, payload);
  await rejects(upload(deps, session.oturum, { ...payload, ad: 'baska-ad.docx' }), 'SOURCE_DUPLICATE');
  await rejects(upload(deps, session.oturum, body('tablo.csv')), 'SOURCE_TYPE_UNSUPPORTED');
  await rejects(upload(deps, session.oturum, body('eski.doc')), 'SOURCE_TYPE_UNSUPPORTED');
  await rejects(upload(deps, session.oturum, { ad: 'a.docx', icerik: '***' }), 'SOURCE_INVALID_REQUEST');
  await rejects(upload(deps, session.oturum, { ad: 'a.docx', icerik: 'QUJD', fazla: 1 }), 'SOURCE_INVALID_REQUEST');
  await rejects(upload(deps, session.oturum, { ad: 'a.docx', icerik: '' }), 'SOURCE_FILE_EMPTY');
  const view = (await sources.readReportSourceSession({ sessionId: session.oturum, deps })).kaynakOturumu;
  assert.equal(view.belgeler.length, 1, 'başarısız yükleme bütçe tüketmez');
  assert.equal(view.butce.yukleme.kullanilan, 7, 'her deneme yükleme hakkından düşer');
});

test('eşzamanlılık: aynı oturuma ikinci yükleme beklemeden reddedilir; süreç geneli ayrıştırma yuvası sınırlıdır', async () => {
  const gates = [];
  let released = false;
  const { deps } = harness({ extract: async (input) => {
    if (!released) {
      const gate = Promise.withResolvers();
      gates.push(gate);
      await gate.promise;
    }
    return fakeExtraction({ type: input.declaredType });
  } });
  const first = await create(deps);
  const pending = upload(deps, first.oturum);
  await until(() => gates.length === 1);
  await rejects(upload(deps, first.oturum), 'SOURCE_BUSY', (error) => assert.match(error.message, /işleniyor/u));
  const second = await sources.createReportSourceSession({ deps: { ...deps, currentSicil: async () => SICIL } }).then((result) => result.kaynakOturumu);
  const secondPending = upload(deps, second.oturum);
  await until(() => gates.length === 2);
  const third = await sources.createReportSourceSession({ deps: { ...deps, currentSicil: async () => OTHER } }).then((result) => result.kaynakOturumu);
  const otherDeps = { ...deps, currentSicil: async () => OTHER };
  for (let attempt = 0; attempt <= REPORT_SOURCE_SESSION_LIMITS.maxUploadsPerSession; attempt += 1) {
    await rejects(upload(otherDeps, third.oturum), 'SOURCE_CAPACITY');
  }
  assert.equal(sourceStoreStatus().parses, 2);
  released = true;
  for (const gate of gates) gate.resolve();
  await Promise.all([pending, secondPending]);
  assert.equal(sourceStoreStatus().parses, 0, 'yuvalar bırakılır');
  await upload(otherDeps, third.oturum);
});

test('eşzamanlılık: işlem sürerken oturum silinirse çıkarım iptal edilir ve sonuç kaydedilmez', async () => {
  const started = Promise.withResolvers();
  const { deps } = harness({ extract: async (input) => {
    started.resolve();
    await new Promise((resolve) => input.signal.addEventListener('abort', resolve, { once: true }));
    return fakeExtraction();
  } });
  const session = await create(deps);
  const pending = upload(deps, session.oturum);
  await started.promise;
  assert.deepEqual(await sources.deleteReportSource({ sessionId: session.oturum, deps }), { silindi: true });
  await assert.rejects(pending);
  await rejects(sources.readReportSourceSession({ sessionId: session.oturum, deps }), 'SOURCE_SESSION_NOT_FOUND');
  assert.equal(sourceStoreStatus().parses, 0);
});

test('ömür: oturum 60 dakika sonra içerikleriyle silinir ve süresi doldu olarak bildirilir; ömür uzatılmaz', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  state.clock += 59 * 60 * 1000;
  const view = (await upload(deps, session.oturum)).kaynakOturumu;
  assert.equal(view.kalanMs, 60 * 1000, 'yükleme ömrü uzatmaz');
  state.clock += 60 * 1000;
  await rejects(sources.readReportSourceSession({ sessionId: session.oturum, deps }), 'SOURCE_SESSION_EXPIRED', (error) => assert.match(error.message, /60 dakika|süresi/u));
  assert.equal(sourceStoreStatus().sessions, 0);
});

test('silme: tek belge silinir, bütçe geri kazanılır; bilinmeyen belge ve geçersiz gövde reddedilir', async () => {
  const { deps } = harness();
  const session = await create(deps);
  await upload(deps, session.oturum);
  await upload(deps, session.oturum);
  const after = await sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } });
  assert.deepEqual(after.kaynakOturumu.belgeler.map((document) => document.kimlik), ['Y2']);
  assert.equal(after.kaynakOturumu.butce.belge.kullanilan, 1);
  await rejects(sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } }), 'SOURCE_DOCUMENT_NOT_FOUND');
  await rejects(sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: '../Y1' } }), 'SOURCE_INVALID_REQUEST');
  const next = (await upload(deps, session.oturum)).kaynakOturumu;
  assert.deepEqual(next.belgeler.map((document) => document.kimlik), ['Y2', 'Y3'], 'kimlikler yeniden kullanılmaz');
});

test('gerçek çıkarıcı: görünüm adları, özetleri ve Türkçe uyarı metinlerini taşır; metin içeriği taşımaz', async () => {
  resetSourceStoreForTests();
  const { deps } = harness();
  const real = { ...deps };
  delete real.extract;
  const session = await create(real);
  const file = fs.readFileSync(new URL('./fixtures/report-sources/sentetik-gizli-metin.docx', import.meta.url));
  const view = (await upload(real, session.oturum, { ad: 'C:\\Belgeler\\sentetik-gizli-metin.docx', icerik: file.toString('base64') })).kaynakOturumu;
  const [document] = view.belgeler;
  assert.equal(document.ad, 'sentetik-gizli-metin.docx', 'yol bileşenleri atılır');
  assert.equal(document.dosyaTuru, 'docx');
  assert.ok(document.uyarilar.every((warning) => typeof warning.metin === 'string' && warning.metin.length > 0));
  assert.equal(JSON.stringify(view).includes('metin":"'), true);
  assert.equal(Object.keys(document).sort().join(','), 'ad,boyut,dosyaTuru,eklenme,kapsamSurumu,karakter,kimlik,ozet,uyarilar');
});

test('hata iletileri: bütün kaynak hata kodlarının Türkçe iletisi vardır ve iç ayrıntı taşımaz', () => {
  const codes = ['SOURCES_DISABLED', 'SOURCE_INVALID_REQUEST', 'SOURCE_SESSION_NOT_FOUND', 'SOURCE_SESSION_EXPIRED', 'SOURCE_SESSION_LIMIT', 'SOURCE_DOCUMENT_NOT_FOUND',
    'SOURCE_BUSY', 'SOURCE_CAPACITY', 'SOURCE_UPLOAD_LIMIT', 'SOURCE_DOCUMENT_LIMIT', 'SOURCE_FILE_EMPTY', 'SOURCE_FILE_TOO_LARGE', 'SOURCE_TOTAL_TOO_LARGE', 'SOURCE_DUPLICATE',
    'SOURCE_TYPE_UNSUPPORTED', 'SOURCE_TYPE_MISMATCH', 'SOURCE_LEGACY_OR_ENCRYPTED', 'SOURCE_MACRO', 'SOURCE_ENCRYPTED_PDF', 'SOURCE_CORRUPT', 'SOURCE_TOO_COMPLEX',
    'SOURCE_TIMEOUT', 'SOURCE_NO_TEXT', 'SOURCE_TEXT_LIMIT', 'SOURCE_PAGE_LIMIT', 'SOURCE_SHEET_LIMIT', 'SOURCE_CELL_LIMIT', 'SOURCE_NOTE_INVALID'];
  for (const code of codes) {
    const error = new ReportSourceError(code, { kalan: 1000, karakter: 1200, sayfa: 120, hucre: 12000, boyut: 11 * MIB });
    assert.ok(error.message.length > 10, code);
    assert.match(error.message, /[çğıöşüÇĞİÖŞÜ]|[a-z]/u, code);
    assert.equal(/Error|undefined|null|NaN|\/src\//u.test(error.message), false, `${code}: ${error.message}`);
    assert.ok(error.status >= 400 && error.status < 600, code);
  }
});

test('HTTP sınırı: kaynak uçları başka kaynağı reddeder; özellik kapalıyken gövde okunmadan içeriksiz 503 döner', async (t) => {
  const { setCurrentUserProvider } = await import('../src/server/identity/currentUserProvider.js');
  const flag = 'MERGEN_ROTA_EXECUTIVE_REPORT_SOURCES_ENABLED';
  const oldFlag = process.env[flag];
  setCurrentUserProvider({ getCurrentSicil: async () => SICIL });
  process.env[flag] = 'false';
  t.after(() => {
    setCurrentUserProvider(null);
    if (oldFlag === undefined) delete process.env[flag];
    else process.env[flag] = oldFlag;
  });
  const ORIGIN = 'https://rota.example.internal';
  const ID = 'AbCdEfGhIjKlMnOpQrStUvWx';
  const routes = [
    ['sources/route.js', 'GET', {}], ['sources/route.js', 'POST', {}],
    ['sources/[sessionId]/route.js', 'GET', { sessionId: ID }], ['sources/[sessionId]/route.js', 'POST', { sessionId: ID }], ['sources/[sessionId]/route.js', 'DELETE', { sessionId: ID }],
    // 4I-E4B: inceleme ve kapsam kararı aynı kaynak adresinde PATCH ile yapılır; aynı köken ve özellik denetimine tabidir.
    ['sources/[sessionId]/route.js', 'PATCH', { sessionId: ID }]
  ];
  for (const [file, method, params] of routes) {
    const route = await import(`../src/app/api/mergen-rota/ai/reports/executive/${file}`);
    const send = async (headers) => {
      const request = new Request(`${ORIGIN}/api/mergen-rota/ai/reports/executive/${file}`, {
        method, headers: { 'content-type': 'application/json', ...headers },
        ...(method === 'GET' ? {} : { body: JSON.stringify(method === 'DELETE' || method === 'PATCH' ? { belge: 'Y1', ...(method === 'PATCH' ? { kapsam: { tur: 'sayfa', sayfa: [1, 1] }, ad: 'GIZLI-AD' } : {}) } : { ad: 'GIZLI-AD.docx', icerik: 'R0laTEk=' }) })
      });
      const response = await route[method](request, { params });
      assert.equal(request.bodyUsed, false, `${method} ${file}: reddedilen isteğin gövdesi okunmaz`);
      return response;
    };
    for (const headers of [{ origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await send(headers)).status, 403, `${method} ${file}`);
    }
    const response = await send({ origin: ORIGIN });
    const text = await response.text();
    assert.equal(response.status, 503, `${method} ${file}`);
    assert.equal(JSON.parse(text).error.code, 'SOURCES_DISABLED');
    assert.equal(text.includes('GIZLI-AD'), false, 'yanıt istek içeriğini yansıtmaz');
  }
});

test('üretim: başka sekmede değişen belge listesi yeni kaynaklar sessizce eklenmeden reddedilir', async () => {
  const { deps, state } = harness();
  const session = await create(deps);
  const { kaynakOturumu } = await upload(deps, session.oturum, body('onayli.docx'));
  const previous = kaynakOturumu.belgeler.map(({ kimlik }) => kimlik);
  await upload(deps, session.oturum, body('takvim.docx'));
  const resolve = (belgeKimlikleri) => sources.resolveGenerationSources({
    raw: { oturum: session.oturum, belgeKimlikleri }, sicil: state.sicil, now: state.clock, deps
  });
  assert.throws(() => resolve(previous), { code: 'SOURCE_SELECTION_CHANGED' });
  assert.deepEqual(resolve(['Y1', 'Y2']).belgeler.map(({ kimlik }) => kimlik), ['Y1', 'Y2']);
  await sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } });
  assert.throws(() => resolve(['Y1', 'Y2']), { code: 'SOURCE_SELECTION_CHANGED' });
  assert.deepEqual(resolve(['Y2']).belgeler.map(({ kimlik }) => kimlik), ['Y2']);
});

test('eşzamanlılık: belge bütçesini değiştiren silme ayrıştırma tamamlanana kadar bekletilir', async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let extractionCount = 0;
  const { deps } = harness({ extract: async () => {
    if (extractionCount++ === 0) return fakeExtraction({ chars: 80000 });
    started.resolve();
    await release.promise;
    return fakeExtraction({ chars: 20000 });
  } });
  const session = await create(deps);
  await upload(deps, session.oturum, body('ilk.docx'));
  const pending = upload(deps, session.oturum, body('ikinci.docx'));
  await started.promise;
  try {
    await rejects(sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } }), 'SOURCE_BUSY');
  } finally {
    release.resolve();
    await pending;
  }
  const deleted = await sources.deleteReportSource({ sessionId: session.oturum, deps, body: { belge: 'Y1' } });
  assert.equal(deleted.kaynakOturumu.butce.karakter.kullanilan, 20000);
});
