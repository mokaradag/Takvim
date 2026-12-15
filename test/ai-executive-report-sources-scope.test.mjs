/**
 * Bilgin Aşama 4I-E4B — kaynak inceleme ve kapsam: sınırlı önizleme (yalnızca sunucunun çıkardığı metin ve hücre
 * değerleri), PDF sayfa aralığı ve Excel çalışma sayfası/hücre aralığı seçimi, kapsam dışı içeriğin pakete ve yazar
 * iletilerine sızmaması, eksik hücrenin sıfır sayılmaması, formülün çalıştırılmaması, uyarıların kapsamla yeniden
 * sayılması, kaynak bağının kapsamla dondurulması ve kapsam değişikliğinin mevcut geçersizleştirme yaşam döngüsüyle
 * taslağı kapatması. İnceleme hiçbir şeyi değiştirmez ve model çağırmaz. Bütün dosyalar sentetiktir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { minimalDocx, minimalPdf, minimalXlsx } from './helpers/reportSourceFixtures.mjs';
import { studioGateway, withStudioStack } from './helpers/executiveStudioHarness.mjs';
import { REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import {
  validateReportSourcePackage,
  formatReportSourceCellRange,
  parseReportSourceCellRange,
  reportSourceColumnIndex,
  reportSourceColumnLetters,
  reportSourceScopeKey
} from '../src/domain/ai/report/reportSources.js';
import {
  inspectionPlacement,
  inspectionConsequence,
  inspectionFacts,
  inspectionResultMessage,
  inspectionScopeRequest,
  pdfRangeCheck,
  pdfRangeSummary,
  pdfSelectionFrom,
  xlsxGrid,
  xlsxRangeCheck,
  xlsxRangeFromCells,
  xlsxSelectionFrom
} from '../src/features/ai/reports/executive/studioSourceInspection.js';

import { studioBoundScopeChanged, studioSourceSummaries } from '../src/features/ai/reports/executive/studioModel.js';

registerServerOnlyShim();
const sources = await import('../src/server/ai/report/reportSourceService.js');
const svc = await import('../src/server/ai/report/reportStudioService.js');
const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
const { ReportSourceError } = await import('../src/server/ai/report/reportSourceErrors.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');

const SICIL = 900001;
const OTHER = 900002;
const START = Date.parse('2026-12-14T09:00:00.000Z');
// Kapsam dışında kalması gereken sentetik işaretler: pakete, yazar iletisine ya da önizlemeye sızmamalıdır.
const OUTSIDE_PAGE = 'KAPSAMDISISAYFA';
const OUTSIDE_SHEET = 'KAPSAMDISITABLO';
const HIDDEN_SHEET = 'GIZLISAYFAICERIGI';
const CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});

const pdf = () => minimalPdf([
  { metin: 'Birinci sayfa tedarik ozeti' },
  { gorsel: true },
  { metin: 'Ucuncu sayfa butce notu' },
  { metin: `Dorduncu sayfa ${OUTSIDE_PAGE}` }
]);

/** Ölçümler sayfasında B3 boştur (sıfır değildir); Arşiv kapsam dışıdır; Gizli sayfa hiç okunmaz; Formül sayfasında önbelleksiz formül vardır. */
const workbook = () => minimalXlsx([
  { ad: 'Ölçümler', satirlar: [['Ölçüt', 'Değer'], ['Teslim', 12], ['Gecikme'], ['İptal', 3]] },
  { ad: 'Arşiv', satirlar: [[OUTSIDE_SHEET, 99]] },
  { ad: 'Gizli', gizli: true, satirlar: [[HIDDEN_SHEET, 7]] },
  { ad: 'Formül', xml: '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1"><f>SUM(B1:C1)</f></c><c r="B1"><v>5</v></c><c r="C1"><v>6</v></c></row></sheetData></worksheet>' }
]);

function harness() {
  resetSourceStoreForTests();
  const state = { clock: START, sicil: SICIL, flag: true };
  const deps = {
    readConfig: () => ({ enabled: true, available: true }),
    studioFlag: () => true,
    sourcesFlag: () => state.flag,
    currentSicil: async () => state.sicil,
    now: () => new Date(state.clock)
  };
  return { deps, state };
}

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ReportSourceError || error?.code, `${error?.name}: ${error?.message}`);
    assert.equal(error.code, code, `${error.code} ≠ ${code}: ${error.message}`);
    check?.(error);
    return true;
  });
}

async function openWith(deps, files) {
  let view = (await sources.createReportSourceSession({ deps })).kaynakOturumu;
  for (const [ad, buffer] of files) {
    view = (await sources.uploadReportSource({ sessionId: view.oturum, deps, readBody: async () => ({ ad, icerik: buffer.toString('base64') }) })).kaynakOturumu;
  }
  return view;
}

const inspect = (deps, sessionId, body) => sources.inspectReportSource({ sessionId, deps, body: body && 'kapsam' in body ? { kapsamSurumu: 0, ...body } : body });
const packageText = (deps, sessionId) => JSON.stringify(sources.resolveGenerationSources({ raw: { oturum: sessionId }, sicil: SICIL, now: deps.now().getTime(), deps }).paket);

test.afterEach(() => resetSourceStoreForTests());

test('inceleme: PDF önizlemesi sayfa durumlarını ve yalnızca çıkarılan metni verir; inceleme hiçbir şeyi değiştirmez', async () => {
  const { deps } = harness();
  const session = await openWith(deps, [['rapor.pdf', pdf()]]);
  const before = packageText(deps, session.oturum);
  const result = await inspect(deps, session.oturum, { belge: 'Y1' });
  assert.equal(result.degisti, false);
  assert.equal(result.gecersizTaslak, 0);
  assert.equal(result.belge.kapsam, null);
  assert.equal(result.belge.kapsanabilir, true);
  assert.deepEqual(result.belge.sayfalar.map(({ sayfa, durum, kapsamda }) => [sayfa, durum, kapsamda]),
    [[1, 'okundu', true], [2, 'metinsiz', true], [3, 'okundu', true], [4, 'okundu', true]]);
  assert.match(result.belge.sayfalar[0].metin, /Birinci sayfa tedarik ozeti/u);
  assert.equal(result.belge.sayfalar[1].metin, '', 'metinsiz sayfa için metin uydurulmaz');
  const text = JSON.stringify(result.belge);
  assert.equal(text.includes('%PDF'), false, 'ham dosya baytı önizlemede yoktur');
  assert.equal(text.includes('/Im1'), false, 'PDF iç nesnesi önizlemede yoktur');
  assert.equal(result.kaynakOturumu.belgeler[0].kapsam, undefined);
  assert.equal(packageText(deps, session.oturum), before, 'inceleme paketi değiştirmez');
});

test('kapsam: PDF sayfa aralığı yalnızca seçilen sayfaları pakete koyar ve uyarıları aralığa göre yeniden sayar', async () => {
  const { deps } = harness();
  const session = await openWith(deps, [['rapor.pdf', pdf()]]);
  assert.ok(packageText(deps, session.oturum).includes(OUTSIDE_PAGE), 'kapsamsız pakette dördüncü sayfa vardır');
  const result = await inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 3] } });
  assert.equal(result.degisti, true);
  assert.equal(result.belge.kapsam.etiket, 'Sayfa 1–3');
  assert.ok(result.belge.kapsam.karakter < result.belge.karakter, 'kullanılan karakter tüm belgeden azdır');
  assert.deepEqual(result.belge.sayfalar.map(({ kapsamda }) => kapsamda), [true, true, true, false]);
  assert.equal(result.kaynakOturumu.belgeler[0].kapsam.etiket, 'Sayfa 1–3');
  const text = packageText(deps, session.oturum);
  assert.equal(text.includes(OUTSIDE_PAGE), false, 'kapsam dışı sayfa pakete sızmaz');
  assert.match(text, /Ucuncu sayfa butce notu/u);
  const pkg = sources.resolveGenerationSources({ raw: { oturum: session.oturum }, sicil: SICIL, now: deps.now().getTime(), deps });
  const document = pkg.paket.kaynaklar.find(({ kimlik }) => kimlik === 'Y1');
  assert.deepEqual(document.kapsam, { tur: 'sayfa', sayfa: [1, 3] });
  assert.equal(document.ozet.sayfa, 3);
  assert.equal(document.ozet.okunan_sayfa, 2);
  assert.deepEqual(document.uyarilar.filter(({ kod }) => kod === 'okunamayan_sayfa').map(({ sayi }) => sayi), [1]);
  assert.deepEqual(pkg.belgeler.map(({ kimlik, kapsam }) => [kimlik, kapsam]), [['Y1', reportSourceScopeKey({ tur: 'sayfa', sayfa: [1, 3] })]]);
  const writer = sources.resolveGenerationSources({ raw: { oturum: session.oturum }, sicil: SICIL, now: deps.now().getTime(), deps });
  const { buildReportSourceMessages } = await import('../src/domain/ai/report/reportSources.js');
  const messages = buildReportSourceMessages(writer.paket, { maxBytes: 32 * 1024, maxMessages: 3 });
  assert.ok(messages.some((message) => message.includes('"secilen_kapsam":"Sayfa 1–3"')), 'yazar seçilen kapsamı görür');
  assert.equal(messages.some((message) => message.includes(OUTSIDE_PAGE)), false);
});

test('kapsam: Excel aralığı gizli sayfayı göstermez, eksik hücreyi sıfır saymaz, formülü çalıştırmaz ve kapsam dışını sızdırmaz', async () => {
  const { deps } = harness();
  const session = await openWith(deps, [['tablo.xlsx', workbook()]]);
  const preview = (await inspect(deps, session.oturum, { belge: 'Y1' })).belge;
  assert.deepEqual(preview.calismaSayfalari.map(({ ad, aralik }) => [ad, aralik]), [['Ölçümler', 'A1:B4'], ['Arşiv', 'A1:B1'], ['Formül', 'B1:C1']]);
  assert.equal(JSON.stringify(preview).includes(HIDDEN_SHEET), false, 'gizli çalışma sayfası önizlemede yoktur');
  const measures = preview.calismaSayfalari[0];
  assert.deepEqual(measures.satirlar.find(({ satir }) => satir === 3).hucreler.map(({ sutun }) => sutun), [1], 'boş B3 hücresi yoktur, sıfır değildir');
  const formula = preview.calismaSayfalari[2];
  assert.deepEqual(formula.satirlar[0].hucreler.map(({ sutun, deger }) => [sutun, deger]), [[2, '5'], [3, '6']], 'önbelleksiz formül hesaplanmaz');

  const result = await inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: ' b4:a2 ' } });
  assert.equal(result.degisti, true);
  assert.equal(result.belge.kapsam.aralik, 'A2:B4', 'aralık kanonik biçime getirilir');
  assert.equal(result.belge.kapsam.etiket, '“Ölçümler” çalışma sayfası · A2:B4');
  assert.deepEqual(result.belge.calismaSayfalari.map(({ kapsamda }) => kapsamda), [true, false, false]);
  assert.equal(result.belge.calismaSayfalari[0].secim, 'A2:B4');
  const text = packageText(deps, session.oturum);
  for (const leaked of [OUTSIDE_SHEET, HIDDEN_SHEET, 'Ölçüt']) assert.equal(text.includes(leaked), false, `kapsam dışı içerik sızmaz: ${leaked}`);
  assert.match(text, /Teslim/u);
  assert.match(text, /Gecikme/u);
  assert.equal(/B=0\b/u.test(text), false, 'eksik hücre sıfır olarak yazılmaz');
  // Formül sayfasındaki önbelleksiz formül sayısı kapsam için ölçülmez; yazar iletisi bu sayının bütün belgeye ait
  // olduğunu açıkça okur ve seçilen aralıkta formül varmış gibi gösterilmez.
  const { buildReportSourceMessages, reportSourceWarningText } = await import('../src/domain/ai/report/reportSources.js');
  const scopedPackage = sources.resolveGenerationSources({ raw: { oturum: session.oturum }, sicil: SICIL, now: deps.now().getTime(), deps }).paket;
  const writerText = buildReportSourceMessages(scopedPackage, { maxBytes: 32 * 1024, maxMessages: 3 }).join('\n');
  assert.match(writerText, /1 formül hücresinin kayıtlı değeri yok; bu hücreler boş gösterildi\. Bu sayı belgenin tamamına aittir; seçilen kapsam için ayrıca ölçülmedi\./u);
  assert.equal(reportSourceWarningText({ kod: 'formul_degeri_yok', sayi: 1 }), '1 formül hücresinin kayıtlı değeri yok; bu hücreler boş gösterildi.', 'kapsamsız kaynağın metni değişmez');
  assert.equal(reportSourceWarningText({ kod: 'okunamayan_sayfa', sayi: 1 }, { kapsamli: true }).includes('belgenin tamamına'), false, 'kapsam için yeniden ölçülen uyarı etiketlenmez');

  // Tek hücre de geçerli bir kapsamdır.
  const single = await inspect(deps, session.oturum, { belge: 'Y1', kapsamSurumu: 1, kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'a2' } });
  assert.equal(single.belge.kapsam.aralik, 'A2');
  const singleText = packageText(deps, session.oturum);
  assert.match(singleText, /Teslim/u);
  for (const leaked of ['Gecikme', 'B=12', OUTSIDE_SHEET]) assert.equal(singleText.includes(leaked), false, `tek hücre kapsamı komşu hücreyi taşımaz: ${leaked}`);
});

test('kapsam: belgenin tamamına eşit seçim kapsam sayılmaz; aynı kapsam yeniden gönderilince hiçbir şey değişmez', async () => {
  const { deps } = harness();
  const session = await openWith(deps, [['rapor.pdf', pdf()], ['tek.xlsx', minimalXlsx([{ ad: 'Tek', satirlar: [['a', 1], ['b', 2]] }])]]);
  const full = await inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 4] } });
  assert.equal(full.degisti, false);
  assert.equal(full.belge.kapsam, null);
  assert.equal((await inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [2, 4] } })).degisti, true);
  const again = await inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [2, 4] } });
  assert.equal(again.degisti, false);
  assert.equal(again.gecersizTaslak, 0);
  assert.equal((await inspect(deps, session.oturum, { belge: 'Y1', kapsamSurumu: 1, kapsam: null })).belge.kapsam, null, 'kapsam kaldırılır');
  const sheet = await inspect(deps, session.oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Tek', aralik: 'A1:B2' } });
  assert.equal(sheet.degisti, false, 'tek dolu sayfanın tüm alanı tüm belgedir');
  assert.equal(sheet.belge.kapsam, null);
});

test('kapsam hataları: geçersiz sayfa, boş aralık, bilinmeyen ya da gizli sayfa, sınır dışı aralık ve Word kapsamı Türkçe ve içeriksiz reddedilir', async () => {
  const { deps } = harness();
  const session = await openWith(deps, [['rapor.pdf', pdf()], ['tablo.xlsx', workbook()], ['not.docx', minimalDocx([{ metin: 'Word paragrafi' }])]]);
  const id = session.oturum;
  const noLeak = (error) => {
    for (const leaked of [OUTSIDE_PAGE, OUTSIDE_SHEET, HIDDEN_SHEET, 'rapor.pdf', 'tablo.xlsx', id]) assert.equal(error.message.includes(leaked), false, `ileti içerik taşımaz: ${leaked}`);
    assert.match(error.message, /[ğüşıöçİ]/u, 'ileti Türkçedir');
  };
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [0, 2] } }), 'SOURCE_SCOPE_INVALID', (error) => { assert.equal(error.details.neden, 'sayfa'); noLeak(error); });
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [3, 2] } }), 'SOURCE_SCOPE_INVALID', noLeak);
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [2, 5] } }), 'SOURCE_SCOPE_INVALID', noLeak);
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [2, 2] } }), 'SOURCE_SCOPE_EMPTY', noLeak);
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1] } }), 'SOURCE_INVALID_REQUEST');
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 2], fazla: true } }), 'SOURCE_INVALID_REQUEST');
  await rejects(inspect(deps, id, { belge: 'Y1', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1' } }), 'SOURCE_INVALID_REQUEST');
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Yok', aralik: 'A1' } }), 'SOURCE_SCOPE_INVALID', (error) => assert.equal(error.details.neden, 'calisma_sayfasi'));
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Gizli', aralik: 'A1' } }), 'SOURCE_SCOPE_INVALID', (error) => assert.equal(error.details.neden, 'calisma_sayfasi'));
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A0' } }), 'SOURCE_SCOPE_INVALID', (error) => assert.equal(error.details.neden, 'aralik'));
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1:Z99' } }), 'SOURCE_SCOPE_INVALID', (error) => {
    assert.equal(error.details.neden, 'sinir');
    assert.match(error.message, /A1:B4/u, 'ileti yalnızca dolu alanın koordinatını verir');
    noLeak(error);
  });
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'B3' } }), 'SOURCE_SCOPE_EMPTY', noLeak);
  await rejects(inspect(deps, id, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1:'.padEnd(40, 'B') } }), 'SOURCE_INVALID_REQUEST');
  await rejects(inspect(deps, id, { belge: 'Y3', kapsam: { tur: 'sayfa', sayfa: [1, 1] } }), 'SOURCE_SCOPE_UNSUPPORTED', noLeak);
  await rejects(inspect(deps, id, { belge: 'Y9' }), 'SOURCE_DOCUMENT_NOT_FOUND');
  for (const body of [null, {}, { belge: 'Y1', fazla: 1 }, { belge: '../Y1' }, { belge: 1 }]) await rejects(inspect(deps, id, body), 'SOURCE_INVALID_REQUEST');
  const word = (await inspect(deps, id, { belge: 'Y3' })).belge;
  assert.equal(word.kapsanabilir, false);
  assert.deepEqual(word.bolumler.map(({ metin }) => metin), ['Word paragrafi']);
  for (const document of (await sources.readReportSourceSession({ sessionId: id, deps })).kaynakOturumu.belgeler) assert.equal(document.kapsam, undefined, 'reddedilen istek kapsamı değiştirmez');
});

test('yalıtım ve ömür: başka kullanıcı inceleyemez, süresi dolan ya da kapatılan özellik reddedilir, işlenirken kapsam değişmez', async () => {
  const { deps, state } = harness();
  const session = await openWith(deps, [['rapor.pdf', pdf()]]);
  state.sicil = OTHER;
  await rejects(inspect(deps, session.oturum, { belge: 'Y1' }), 'SOURCE_SESSION_NOT_FOUND');
  await rejects(inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 1] } }), 'SOURCE_SESSION_NOT_FOUND');
  state.sicil = SICIL;
  assert.equal((await sources.readReportSourceSession({ sessionId: session.oturum, deps })).kaynakOturumu.belgeler[0].kapsam, undefined, 'başkasının isteği kapsamı değiştirmez');

  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const slowDeps = { ...deps, extract: async () => { await blocked; return { extraction: { dosya_turu: 'docx', bolumler: [{ icerik: 'metin', konum: { tur: 'bolum', baslik: null, paragraf: [1, 1] }, metin: 'x' }], ozet: { paragraf: 1, baslik: 0, tablo: 0 }, uyarilar: [] }, usage: { chars: 1, pages: 0, sheets: 0, cells: 0 } }; } };
  const pending = sources.uploadReportSource({ sessionId: session.oturum, deps: slowDeps, readBody: async () => ({ ad: 'ek.docx', icerik: Buffer.from('ikinci-belge').toString('base64') }) });
  for (let turn = 0; turn < 200 && !(await sources.readReportSourceSession({ sessionId: session.oturum, deps })).kaynakOturumu.isleniyor; turn += 1) await new Promise(setImmediate);
  await rejects(inspect(deps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 1] } }), 'SOURCE_BUSY');
  assert.equal((await inspect(deps, session.oturum, { belge: 'Y1' })).degisti, false, 'işlem sürerken salt inceleme yapılabilir');
  release();
  await pending;

  state.flag = false;
  await rejects(inspect(deps, session.oturum, { belge: 'Y1' }), 'SOURCES_DISABLED');
  state.flag = true;
  const live = await openWith(deps, [['rapor.pdf', pdf()]]);
  state.clock += 60 * 60 * 1000;
  await rejects(inspect(deps, live.oturum, { belge: 'Y1' }), 'SOURCE_SESSION_EXPIRED');
});

// ------------------------------------------------------------------ Stüdyo bağı

async function withSourceStack(options, work) {
  resetSourceStoreForTests();
  try {
    return await withStudioStack(options, async (context) => {
      const sourceDeps = { readConfig: context.deps.readConfig, studioFlag: context.deps.studioFlag, sourcesFlag: () => true, now: context.deps.now };
      return work({ ...context, deps: { ...context.deps, sourcesFlag: () => true }, sourceDeps });
    });
  } finally {
    resetSourceStoreForTests();
  }
}

async function approveAndExport(deps, view) {
  const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
    surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true }))
  } });
  const status = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
  const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum } });
  return readZipEntries(result.buffer).get('word/document.xml').toString('utf8');
}

const SCOPED_NOTE = /belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığı kullanılmıştır/u;

test('kaynak bağı: inceleme ve aynı kapsam taslağı korur, model çağırmaz; kapsam değişikliği yalnızca o belgeyi kullanan taslağı kapatır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const session = await openWith(sourceDeps, [['rapor.pdf', pdf()]]);
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum: session.oturum } } });
    const calls = gateway.calls.length;
    const sourceMessages = gateway.calls.at(-1).messages.map(({ content }) => content).join('\n');
    assert.ok(sourceMessages.includes(OUTSIDE_PAGE), 'kapsamsız üretimde tüm belge yazara gider');
    assert.equal(view.kaynaklar.belgeler[0].kapsam, undefined);

    assert.equal((await inspect(sourceDeps, session.oturum, { belge: 'Y1' })).gecersizTaslak, 0);
    assert.equal((await inspect(sourceDeps, session.oturum, { belge: 'Y1', kapsam: null })).degisti, false);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik, 'inceleme taslağı geçersiz kılmaz');

    // Sonradan eklenen ve taslakta kullanılmayan belgenin kapsamı taslağı etkilemez.
    await sources.uploadReportSource({ sessionId: session.oturum, deps: sourceDeps, readBody: async () => ({ ad: 'tablo.xlsx', icerik: workbook().toString('base64') }) });
    assert.equal((await inspect(sourceDeps, session.oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1:B4' } })).gecersizTaslak, 0);
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps })).kimlik, view.kimlik);

    const scoped = await inspect(sourceDeps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 3] } });
    assert.equal(scoped.gecersizTaslak, 1);
    assert.equal(findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).missing, 'gecersiz_kaynak');
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_INVALIDATED', (error) => assert.equal(error.details.neden, 'kaynak'));
    assert.equal(gateway.calls.length, calls, 'inceleme ve kapsam kararı model çağırmaz');
  });
});

test('kaynak bağı: kapsamlı üretim yalnızca seçilen içeriği yazara verir, kapsamı taslağa dondurur ve Word notunu yalnız kapsamlıysa yazar', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const plain = await openWith(sourceDeps, [['rapor.pdf', pdf()]]);
    const unscoped = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum: plain.oturum } } });
    assert.doesNotMatch(await approveAndExport(deps, unscoped), SCOPED_NOTE, 'kapsamsız taslağın Word belgesi bugünkü cümlelerle aynıdır');

    const session = await openWith(sourceDeps, [['rapor.pdf', pdf()], ['tablo.xlsx', workbook()]]);
    await inspect(sourceDeps, session.oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 3] } });
    await inspect(sourceDeps, session.oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A2:B4' } });
    const before = gateway.calls.length;
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum: session.oturum } } });
    const sent = gateway.calls.slice(before).flatMap(({ messages }) => messages.map(({ content }) => content)).join('\n');
    for (const leaked of [OUTSIDE_PAGE, OUTSIDE_SHEET, HIDDEN_SHEET]) assert.equal(sent.includes(leaked), false, `yazar kapsam dışını görmez: ${leaked}`);
    assert.match(sent, /"secilen_kapsam":"Sayfa 1–3"/u);
    assert.deepEqual(view.kaynaklar.belgeler.map(({ kimlik, kapsam }) => [kimlik, kapsam]), [['Y1', 'Sayfa 1–3'], ['Y2', '“Ölçümler” çalışma sayfası · A2:B4']]);
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    assert.deepEqual(entry.kaynak.belgeler.map(({ kapsam }) => kapsam), ['sayfa:1-3', 'hucre:A2:B4:Ölçümler']);

    const { studioBoundScopeChanged, studioSourceSummaries, studioSourcesDiffer } = await import('../src/features/ai/reports/executive/studioModel.js');
    const { kaynakOturumu } = await inspect(sourceDeps, session.oturum, { belge: 'Y1' });
    const summaries = studioSourceSummaries(kaynakOturumu.belgeler);
    const resumed = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(summaries.map((item) => item.kapsamAnahtari), ['sayfa:1-3', 'hucre:A2:B4:Ölçümler']);
    assert.equal(studioSourcesDiffer({ oturum: session.oturum, belgeSayisi: 2, belgeKimlikleri: ['Y1', 'Y2'], belgeOzetleri: summaries }, resumed.kaynaklar, null), false);
    for (const item of summaries) {
      assert.equal(studioBoundScopeChanged(resumed.kaynaklar.belgeler, [{ ...item, kapsamAnahtari: null }]), true);
    }
    assert.equal(studioBoundScopeChanged(resumed.kaynaklar.belgeler, [{ kimlik: 'Y3' }]), false);

    // Aynı kapsamın yeniden gönderilmesi taslağı korur.
    assert.equal((await inspect(sourceDeps, session.oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'a2:b4' } })).degisti, false);
    const documentXml = await approveAndExport(deps, await svc.readStudioDraft({ draftId: view.kimlik, deps }));
    assert.match(documentXml, /2 belgenin yalnızca yöneticinin seçtiği sayfa ya da hücre aralığı kullanılmıştır/u);
    for (const leaked of ['Sayfa 1–3', 'A2:B4', 'Ölçümler', 'rapor.pdf']) assert.equal(documentXml.includes(leaked), false, `Word notu kapsam ayrıntısı ya da ad taşımaz: ${leaked}`);
  });
});

// ------------------------------------------------------------------ alan ve arayüz modeli

test('hücre aralığı: kanonik yazım, sütun harfleri ve kapsam anahtarı belirlenimcidir', () => {
  assert.deepEqual(parseReportSourceCellRange(' h51:a2 '), { ilkSutun: 1, ilkSatir: 2, sonSutun: 8, sonSatir: 51 });
  assert.equal(formatReportSourceCellRange(parseReportSourceCellRange('h51:a2')), 'A2:H51');
  assert.equal(formatReportSourceCellRange(parseReportSourceCellRange('C7')), 'C7');
  assert.equal(formatReportSourceCellRange(parseReportSourceCellRange('B2:B2')), 'B2');
  for (const invalid of ['', 'ß1', 'A1:ß2', 'ſ1', 'A0', 'A', '1', 'A1:B2:C3', 'XFE1', 'AAAA1', 'A12345678', 'A1-B2', '=A1', null, 7]) assert.equal(parseReportSourceCellRange(invalid), null, String(invalid));
  assert.equal(reportSourceColumnIndex('XFD'), 16384);
  assert.equal(reportSourceColumnIndex('XFE'), null);
  for (const index of [1, 26, 27, 52, 702, 703, 16384]) assert.equal(reportSourceColumnIndex(reportSourceColumnLetters(index)), index);
  assert.equal(reportSourceScopeKey(null), null);
  assert.equal(reportSourceScopeKey({ tur: 'sayfa', sayfa: [2, 4] }), 'sayfa:2-4');
  assert.equal(reportSourceScopeKey({ tur: 'hucre', sayfa: 'Bütçe', aralik: 'A2:H51' }), 'hucre:A2:H51:Bütçe');
});

const pdfPreview = (kapsam = null) => ({
  dosyaTuru: 'pdf', karakter: 900, ozet: { sayfa: 4, okunan_sayfa: 3 }, uyarilar: [{ kod: 'okunamayan_sayfa', sayi: 1 }],
  kapsam, sayfalar: ['okundu', 'metinsiz', 'kismi', 'okundu'].map((durum, index) => ({ sayfa: index + 1, durum, metin: '' }))
});
const xlsxPreview = (kapsam = null) => ({
  dosyaTuru: 'xlsx', karakter: 300, ozet: { calisma_sayfasi: 2, hucre: 5 }, uyarilar: [], kapsam,
  calismaSayfalari: [
    { ad: 'Bütçe', aralik: 'A1:C3', satirlar: [{ satir: 1, hucreler: [{ sutun: 1, deger: 'Kalem' }, { sutun: 3, deger: 'Tutar' }] }, { satir: 3, hucreler: [{ sutun: 2, deger: '0' }, { sutun: 3, deger: '12' }] }] },
    { ad: 'Boş', aralik: null, satirlar: [] }
  ]
});

test('inceleme modeli: PDF seçimi tüm belgeyi kapsama indirger, okunamaz aralığı ayırt eder ve sonucu onaydan önce açıklar', () => {
  const preview = pdfPreview();
  assert.deepEqual(pdfSelectionFrom(preview), { kip: 'tum', ilk: '1', son: '4' });
  assert.deepEqual(pdfSelectionFrom(pdfPreview({ tur: 'sayfa', sayfa: [2, 3], etiket: 'Sayfa 2–3', karakter: 10 })), { kip: 'aralik', ilk: '2', son: '3' });
  assert.equal(pdfRangeCheck({ kip: 'aralik', ilk: 'iki', son: '3' }, 4).ok, false);
  assert.match(pdfRangeCheck({ kip: 'aralik', ilk: '0', son: '3' }, 4).mesaj, /1 ile 4 arasında/u);
  assert.match(pdfRangeCheck({ kip: 'aralik', ilk: '3', son: '2' }, 4).mesaj, /sonra olamaz/u);
  assert.deepEqual(pdfRangeCheck({ kip: 'aralik', ilk: ' 2 ', son: '3' }, 4), { ok: true, sayfa: [2, 3] });
  assert.deepEqual(pdfRangeSummary(preview, [2, 2]), { sayfa: 1, okundu: 0, kismi: 0, metinsiz: 1, okunabilir: false });
  assert.equal(pdfRangeSummary(preview, [2, 3]).okunabilir, true);
  assert.equal(inspectionScopeRequest(preview, { ok: true, sayfa: [1, 4] }), undefined, 'tüm sayfalar kapsamsız belgede değişiklik değildir');
  assert.deepEqual(inspectionScopeRequest(preview, { ok: true, sayfa: [1, 3] }), { tur: 'sayfa', sayfa: [1, 3] });
  assert.equal(inspectionScopeRequest(pdfPreview({ tur: 'sayfa', sayfa: [1, 3] }), { ok: true, sayfa: [1, 4] }), null, 'kapsamlı belgede tüm sayfalar kapsamı kaldırır');
  assert.equal(inspectionScopeRequest(preview, { ok: false }), undefined);
  // Aralık dışında yalnızca metinsiz sayfa kalıyorsa kanıt değişmez; sunucunun içerik eşitliği kuralıyla aynı karar.
  const trailingImage = { ...preview, sayfalar: ['okundu', 'kismi', 'okundu', 'metinsiz'].map((durum, index) => ({ sayfa: index + 1, durum, metin: '' })) };
  assert.equal(inspectionScopeRequest(trailingImage, { ok: true, sayfa: [1, 3] }), undefined, 'okunabilir sayfaların tamamı tüm belgedir');
  assert.deepEqual(inspectionScopeRequest(trailingImage, { ok: true, sayfa: [1, 2] }), { tur: 'sayfa', sayfa: [1, 2] });
  const consequence = inspectionConsequence(preview, { tur: 'sayfa', sayfa: [1, 3] });
  assert.equal(consequence.baslik, 'Kapsam daraltılacak');
  assert.match(consequence.maddeler.join(' '), /yalnızca 1–3\. sayfaları/u);
  assert.match(consequence.maddeler.join(' '), /yeniden üretmeniz gerekir/u);
  assert.match(consequence.maddeler.join(' '), /model çağırmaz/u);
  assert.equal(inspectionConsequence(preview, undefined), null);
  assert.match(inspectionConsequence(preview, null).maddeler[0], /belgenin tamamını/u);
  const facts = inspectionFacts(pdfPreview({ tur: 'sayfa', sayfa: [1, 3], etiket: 'Sayfa 1–3', karakter: 450 }));
  assert.equal(facts.olcu, '4 sayfa · 3 sayfası okundu');
  assert.equal(facts.kapsam, 'Sayfa 1–3');
  assert.equal(facts.karakter, '450 / 900 karakter kullanılıyor');
  assert.equal(facts.durum, 'Okundu, uyarılarla');
});

test('inceleme modeli: Excel ızgarası boş hücreyi sıfır göstermez, aralığı dolu alanla sınırlar ve sonucu Türkçe bildirir', () => {
  const preview = xlsxPreview();
  const [budget, empty] = preview.calismaSayfalari;
  assert.deepEqual(xlsxSelectionFrom(preview), { kip: 'tum', sayfa: 'Bütçe', aralik: 'A1:C3' });
  const grid = xlsxGrid(budget);
  assert.deepEqual(grid.sutunlar.map(({ harf }) => harf), ['A', 'B', 'C']);
  assert.deepEqual(grid.satirlar.map(({ hucreler }) => hucreler.map(({ deger }) => deger)), [['Kalem', null, 'Tutar'], [null, null, null], [null, '0', '12']]);
  assert.equal(grid.kesildi, false);
  assert.equal(xlsxGrid(budget, { satir: 2, sutun: 2 }).kesildi, true);
  assert.deepEqual(xlsxGrid(empty), { sutunlar: [], satirlar: [], kesildi: false });
  assert.match(xlsxRangeCheck({ kip: 'aralik', sayfa: 'Bütçe', aralik: 'A1:D9' }, budget).mesaj, /A1:C3/u);
  assert.match(xlsxRangeCheck({ kip: 'aralik', sayfa: 'Bütçe', aralik: 'A2:A2' }, budget).mesaj, /dolu hücre yok/u);
  assert.match(xlsxRangeCheck({ kip: 'aralik', sayfa: 'Boş', aralik: 'A1' }, empty).mesaj, /boş/u);
  assert.match(xlsxRangeCheck({ kip: 'aralik', sayfa: 'Bütçe', aralik: 'A2-H51' }, budget).mesaj, /A2:H51 biçiminde/u);
  const check = xlsxRangeCheck({ kip: 'aralik', sayfa: 'Bütçe', aralik: 'c3:b3' }, budget);
  assert.deepEqual([check.ok, check.kapsam, check.hucre], [true, { tur: 'hucre', sayfa: 'Bütçe', aralik: 'B3:C3' }, 2]);
  assert.equal(xlsxRangeFromCells({ sutun: 3, satir: 3 }, { sutun: 1, satir: 1 }), 'A1:C3');
  assert.equal(inspectionScopeRequest(preview, { ok: true, kapsam: { tur: 'hucre', sayfa: 'Bütçe', aralik: 'A1:C3' } }), undefined, 'tek dolu sayfanın tamamı tüm belgedir');
  assert.deepEqual(inspectionScopeRequest(preview, check), check.kapsam);
  assert.match(inspectionConsequence(preview, check.kapsam).maddeler[0], /“Bütçe” çalışma sayfasındaki B3:C3 aralığını/u);
  assert.equal(inspectionResultMessage({ degisti: false }), 'Kapsam zaten bu seçimle aynı; hiçbir şey değişmedi.');
  assert.equal(inspectionResultMessage({ degisti: true, gecersizTaslak: 1, belge: { kapsam: { etiket: '“Bütçe” çalışma sayfası · B3:C3' } } }),
    'Kapsam güncellendi: “Bütçe” çalışma sayfası · B3:C3. 1 rapor taslağı geçersiz kılındı.');
  assert.equal(inspectionResultMessage({ degisti: true, gecersizTaslak: 0, belge: { kapsam: null } }), 'Kapsam güncellendi: Tüm belge.');
});

test('kapsam: inceleme dizini yalnızca dolu hücreden başlayan birleşimleri saklar; boş sayfada birleşim kalmaz', async () => {
  // Dizin 60 dakikalık oturum boyunca bellekte kalır. Dolu hücreye bağlanmayan binlerce birleşim bölüm üretiminde hiç
  // okunmaz; saklanmaları yalnızca bellek tüketir.
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const unused = Array.from({ length: 500 }, (_, index) => `<mergeCell ref="C${index + 10}:D${index + 10}"/>`).join('');
  const filled = `<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Başlık</t></is></c></row>`
    + `<row r="2"><c r="A2" t="inlineStr"><is><t>Değer</t></is></c></row><row r="3"><c r="C3"><f>SUM(A1:A2)</f></c></row></sheetData>`
    + `<mergeCells><mergeCell ref="A1:B1"/>${unused}</mergeCells></worksheet>`;
  const empty = `<worksheet xmlns="${ns}"><sheetData/><mergeCells>${unused}</mergeCells></worksheet>`;
  const buffer = minimalXlsx([{ ad: 'Dolu', xml: filled }, { ad: 'Bos', xml: empty }]);
  const report = await extractReportSource({ buffer, declaredType: 'xlsx', remaining: { chars: 100000, pages: 100, sheets: 10, cells: 10000 } });
  const { deps } = harness();
  const { oturum } = await openWith(deps, [['birleşim.xlsx', buffer]]);
  const { belge } = await inspect(deps, oturum, { belge: 'Y1' });
  const check = xlsxRangeCheck({ kip: 'aralik', aralik: 'A1:A2' }, belge.calismaSayfalari[0]);
  assert.equal(inspectionScopeRequest(belge, check), undefined, 'birleşimin boş uzantısı kapsamı değiştirmez');
  assert.equal((await inspect(deps, oturum, { belge: 'Y1', kapsam: check.kapsam })).degisti, false);
  assert.equal(belge.ozet.hucre, 3);
  assert.equal(check.hucre, 2);
  const [dolu, bos] = report.dizin.sayfalar;
  assert.deepEqual([...dolu.birlesimler.keys()], ['A1'], 'yalnızca dolu A1 hücresinden başlayan birleşim kalır');
  assert.equal(dolu.birlesimler.get('A1').range, 'A1:B1');
  assert.equal(bos.birlesimler.size, 0, 'boş sayfada birleşim saklanmaz');
  assert.match(report.extraction.bolumler.map(({ metin }) => metin).join('\n'), /birleşik: A1:B1/u, 'kullanılan birleşim çıkarımda korunur');
});

test('üretim öncesinde görülen kapsam değişmişse model çağrılmaz, eski istekler geçerlidir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const { oturum } = await openWith(sourceDeps, [['rapor.pdf', pdf()]]);
    const { belge } = await inspect(sourceDeps, oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 3] } });
    const generate = (kapsamlar) => svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum, belgeKimlikleri: ['Y1'], kapsamlar } } });
    await rejects(generate([null]), 'SOURCE_SELECTION_CHANGED');
    await rejects(generate([]), 'SOURCE_INVALID_REQUEST');
    await rejects(generate([{}]), 'SOURCE_INVALID_REQUEST');
    assert.equal(gateway.calls.length, 0);
    await rejects(generate([belge.kapsam.etiket]), 'SOURCE_SELECTION_CHANGED');
    assert.equal((await generate([reportSourceScopeKey(belge.kapsam)])).kaynaklar.belgeler[0].kapsam, belge.kapsam.etiket);
  });
});

test('hücre adresi Türkçe I biçimlerini kabul eder, belirsiz çalışma sayfası adları reddedilir', async () => {
  for (const letter of ['i', 'I', 'İ', 'ı']) assert.equal(formatReportSourceCellRange(parseReportSourceCellRange(`A1:${letter}10`)), 'A1:I10');
  for (const ad of ['Özet', 'özet', 'B2:X', 'X/Y']) {
    const buffer = minimalXlsx([{ ad: 'Özet', satirlar: [[1]] }, { ad, satirlar: [[2]] }]);
    await rejects(extractReportSource({ buffer, declaredType: 'xlsx', remaining: { chars: 100000, pages: 100, sheets: 10, cells: 10000 } }), 'SOURCE_CORRUPT');
  }
});

test('belge kaldırıldığında ve oturum sona erdiğinde dizin ile etkin içerik de temizlenir', async () => {
  const { findSourceSession, removeSourceDocument, sweepSourceSessions } = await import('../src/server/ai/report/reportSourceStore.js');
  const { deps } = harness();
  const { oturum } = await openWith(deps, [['rapor.pdf', pdf()], ['tablo.xlsx', workbook()]]);
  const { session } = findSourceSession(oturum, SICIL, START);
  const [first, second] = session.belgeler;
  await inspect(deps, oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 1] } });
  await inspect(deps, oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1' } });
  removeSourceDocument(session, 'Y1', START);
  assert.ok(second.dizin && second.etkin);
  sweepSourceSessions(session.sonaErme + 1);
  for (const document of [first, second]) assert.deepEqual([document.extraction, document.dizin, document.etkin], [null, null, null]);
});

test('kapsamdaki sayfa sayıları ile belgenin tümüne ait uyarılar ayırt edilir', async () => {
  const { reportSourceWarningText } = await import('../src/domain/ai/report/reportSources.js');
  for (const kod of ['pdf_katman_islenmedi', 'xlsx_gizli_satirlar_islandi', 'xlsx_tarih_bicimlenemedi']) {
    assert.match(reportSourceWarningText({ kod }, { kapsamli: true }), /belgenin tamamına/u);
    assert.doesNotMatch(reportSourceWarningText({ kod }), /belgenin tamamına/u);
  }
  assert.doesNotMatch(reportSourceWarningText({ kod: 'okunamayan_sayfa', sayi: 1 }, { kapsamli: true }), /belgenin tamamına/u);
});

test('kısmi birleşimde yalnızca seçilen hücrenin konumu ve değeri kanıta girer', async () => {
  const xml = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1"><v>7</v></c><c r="C1"><v>11</v></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
  const { deps } = harness();
  const { oturum } = await openWith(deps, [['durum.xlsx', minimalXlsx([{ ad: 'Ölçümler', xml }])]]);
  await inspect(deps, oturum, { belge: 'Y1', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A1' } });
  const [chunk] = JSON.parse(packageText(deps, oturum)).parcalar;
  assert.equal(chunk.konum.aralik, 'A1');
  assert.equal(chunk.metin, 'Satır 1: A=7');
});

test('atlanmış form yalnızca ilgili PDF sayfasını kısmi yapar ve kapsam uyarısına girer', async () => {
  const { deps } = harness();
  const buffer = minimalPdf([{ akis: 'BT /F1 12 Tf 72 720 Td (Okunan yazi) Tj ET /Eksik Do' }, { metin: 'Tam sayfa' }]);
  const { oturum } = await openWith(deps, [['durum.pdf', buffer]]);
  const { belge } = await inspect(deps, oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 1] } });
  assert.deepEqual(belge.sayfalar.map((page) => page.durum), ['kismi', 'okundu']);
  assert.match(packageText(deps, oturum), /pdf_kismi_metin/u);
});

test('seyrek ızgara sınırları aşmadan dolu hücreyle açılır, atama ve kapsam açıklamaları gerçeği yansıtır', () => {
  const grid = xlsxGrid({ aralik: 'A1:AO301', satirlar: [
    { satir: 1, hucreler: [{ sutun: 41, deger: '12' }] }, { satir: 301, hucreler: [{ sutun: 1, deger: '7' }] }
  ] });
  assert.equal(grid.satirlar[0].hucreler[0].deger, '12');
  assert.ok(grid.kesildi && grid.satirlar.length <= 200 && grid.sutunlar.length <= 40);
  const config = { yapi: { kaynak_esleme: [{ kaynak: 'Y1', karar: 'ata', bolumler: ['ozel_1'] }] } };
  assert.match(inspectionPlacement(config, 'Y1', []), /Bölüm adları şu anda gösterilemiyor/u);
  assert.equal(inspectionConsequence(pdfPreview({ tur: 'sayfa', sayfa: [2, 2] }), { tur: 'sayfa', sayfa: [1, 3] }).baslik, 'Kapsam değiştirilecek');
});

test('iki sekme arasında eski kapsam yazması yeni taslağı ezmez, ilk kapsama dönüş eski bağı canlandırmaz', async () => {
  await withSourceStack({}, async ({ deps, sourceDeps }) => {
    const { oturum } = await openWith(sourceDeps, [['rapor.pdf', pdf()]]);
    const generate = () => svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum } } });
    const first = await generate();
    const write = (kapsam, kapsamSurumu) => inspect(sourceDeps, oturum, { belge: 'Y1', kapsam, kapsamSurumu });
    const page = { tur: 'sayfa', sayfa: [1, 1] };
    const saved = await write(page, 0);
    assert.equal(saved.belge.kapsamSurumu, 1);
    const second = await generate();
    await rejects(write({ tur: 'sayfa', sayfa: [3, 3] }, 0), 'SOURCE_SELECTION_CHANGED', (error) => assert.match(error.message, /hücre aralığını/u));
    assert.equal((await write(page, 0)).degisti, false);
    assert.equal((await svc.readStudioDraft({ draftId: second.kimlik, deps })).kaynaklar.belgeler[0].kapsamSurumu, 1);
    const restored = await write(null, 1);
    assert.equal(restored.belge.kapsamSurumu, 2);
    assert.ok(studioBoundScopeChanged(first.kaynaklar.belgeler, studioSourceSummaries(restored.kaynakOturumu.belgeler)));
    await rejects(write(page, 0), 'SOURCE_SELECTION_CHANGED');
    await rejects(svc.readStudioDraft({ draftId: first.kimlik, deps }), 'STUDIO_DRAFT_INVALIDATED', (error) => assert.match(error.message, /sayfa veya hücre/u));
  });
});

for (const queued of [true, false]) test(`Üretim ${queued ? 'kuyrukta' : 'sağlayıcıda'} iken değişip geri alınan kapsamla taslak saklanamaz`, async () => {
  const gateway = queued ? studioGateway(() => assert.fail('Kuyrukta kapsam değişince sağlayıcı çağrılmamalı.')) : studioGateway();
  const send = gateway.completeChat.bind(gateway);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  gateway.completeChat = async (options) => {
    const result = queued ? null : await send(options);
    started.resolve();
    await resume.promise;
    return queued ? send(options) : result;
  };
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const { oturum } = await openWith(sourceDeps, [['rapor.pdf', pdf()]]);
    const pending = rejects(svc.generateStudioDraft({ deps, body: { yapilandirma: CONFIG, kaynaklar: { oturum } } }), 'STUDIO_GENERATION_SCOPE_CHANGED',
      (error) => {
        assert.equal(error.details.neden, 'kaynak');
        assert.match(error.message, /kapsamı değişti/u);
      });
    await started.promise;
    await inspect(sourceDeps, oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 1] } });
    await inspect(sourceDeps, oturum, { belge: 'Y1', kapsamSurumu: 1, kapsam: null });
    resume.resolve();
    await pending;
  });
});

test('paket doğrulaması seçilen sayfa, çalışma sayfası ve hücre sınırlarını aşan parçaları reddeder', async () => {
  const { deps } = harness();
  const { oturum } = await openWith(deps, [['rapor.pdf', pdf()], ['özet.xlsx', workbook()]]);
  await inspect(deps, oturum, { belge: 'Y1', kapsam: { tur: 'sayfa', sayfa: [1, 3] } });
  await inspect(deps, oturum, { belge: 'Y2', kapsam: { tur: 'hucre', sayfa: 'Ölçümler', aralik: 'A2:B4' } });
  for (const konum of [{ tur: 'sayfa', sayfa: [1, 4] }, ...['A1', 'B4:C4', 'B2:B5', 'A1048577'].map((aralik) =>
    ({ tur: 'hucre', sayfa: 'Ölçümler', aralik })), { tur: 'hucre', sayfa: 'Arşiv', aralik: 'A2' }]) {
    const pkg = JSON.parse(packageText(deps, oturum));
    pkg.parcalar.find((chunk) => chunk.konum.tur === konum.tur).konum = konum;
    assert.throws(() => validateReportSourcePackage(pkg), (error) => ['KAPSAM', 'KONUM'].includes(error.code));
  }
  assert.ok(parseReportSourceCellRange('XFD1048576'));
  assert.equal(parseReportSourceCellRange('A1:A1048577'), null);
});

test('seyrek önizleme kayıtlı hücreyi gösterir, kayıtlı değeri olmayan formülü saymaz', () => {
  const sheet = { aralik: 'A1:AO201', secim: 'AO201', satirlar: [
    { satir: 1, hucreler: [{ sutun: 1, deger: 'İlk' }] }, { satir: 201, hucreler: [{ sutun: 41, deger: 'Son' }] }
  ] };
  const wide = xlsxGrid({ aralik: 'A1:AZ10', secim: 'C1:AZ10', satirlar: [
    { satir: 1, hucreler: [{ sutun: 52, deger: 'Uzak' }] },
    { satir: 2, hucreler: [{ sutun: 3, deger: 'Yakın' }] }
  ] });
  assert.equal(wide.sutunlar.length, 40);
  assert.equal(wide.satirlar[1].hucreler[2].deger, 'Yakın');
  const grid = xlsxGrid(sheet);
  assert.equal(grid.satirlar[0].hucreler[0].deger, 'Son');
  assert.ok(grid.kesildi);
  assert.match(inspectionFacts({ dosyaTuru: 'xlsx', ozet: { hucre: 3 }, calismaSayfalari: [sheet], uyarilar: [] }).olcu, /2 dolu hücre/u);
});
