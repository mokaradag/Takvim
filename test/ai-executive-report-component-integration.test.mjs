/**
 * Bilgin Aşama 4I-E3A — bileşen sözleşmesi ve bölüm sunum tercihlerinin gerçek Stüdyo hattıyla bütünleşme matrisi
 * (Katman B). Gerçek Stüdyo hizmeti, kanıt kurucu, bölüm planı, yazar istemi, ayrıştırıcı, ek kaynak çıkarıcısı,
 * kompozisyon, onay ve Word belge üreticisi bellek içi SQL ikiziyle çalışır; yalnızca model yanıtı belirlenimcidir.
 *
 * Her vaka için beklenen davranış önceden tanımlıdır ve her vakada aynı E3A güvenceleri denetlenir:
 *   1. Üretilen v1/v2 kompozisyonunun her bölümü `rapor-bileseni-1` sözleşmesine kayıpsız izdüşer.
 *   2. Bölüm sunum tercihleri gerçek çözülmüş yapıya göre doğrulanır (özel kipte geçerli, akıllı kipte reddedilir) ve
 *      bugünkü bileşenler varsayılan çözümle uyumludur.
 *   3. Üretim yanıtı, kalıcı taslak ve Word belgesi E3A alanı taşımaz; üretim yapılandırması yeni alanları reddeder.
 * Bütün veri ve belgeler sentetiktir.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { readDocxStringProperties } from './helpers/docxXml.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { minimalDocx, minimalXlsx } from './helpers/reportSourceFixtures.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

// `server-only` korumalı sunucu modülleri dinamik içe aktarılmadan önce çözümleme kancası açıkça kaydedilir; yardımcı
// düzeneğin yan etkisine güvenilmez.
registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const sources = await import('../src/server/ai/report/reportSourceService.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
const components = await import('../src/domain/ai/report/reportComponents.js');
const presentation = await import('../src/domain/ai/report/reportSectionPresentation.js');
const structureModule = await import('../src/domain/ai/report/reportStructure.js');
const studioConfig = await import('../src/domain/ai/report/reportStudioConfig.js');

const CANONICAL = structureModule.REPORT_CANONICAL_NARRATIVE_SECTIONS;
const SOURCE_PREAMBLE = 'EK KAYNAK İLETİSİ';
const FIXTURE_DIR = new URL('./fixtures/report-sources/', import.meta.url);
const FILES = Object.freeze({
  docx: { ad: 'sentetik-rapor-libreoffice.docx', icerik: fs.readFileSync(new URL('sentetik-rapor-libreoffice.docx', FIXTURE_DIR)) },
  pdf: { ad: 'sentetik-rapor-chromium.pdf', icerik: fs.readFileSync(new URL('sentetik-rapor-chromium.pdf', FIXTURE_DIR)) },
  xlsx: { ad: 'sentetik-butce-libreoffice.xlsx', icerik: fs.readFileSync(new URL('sentetik-butce-libreoffice.xlsx', FIXTURE_DIR)) }
});
/** Beş belgelik sınır ve çelişki vakaları için içeriği birbirinden farklı küçük sentetik belgeler. */
const synthetic = (index, text) => ({ ad: `sentetik-ek-${index}.docx`, icerik: minimalDocx([{ metin: `Sentetik ek belge ${index}`, baslik: 1 }, { metin: text }]) });

let scopeOptions = null;
async function scopes(deps) {
  scopeOptions ??= (await svc.loadStudioOptions({ deps })).kapsam;
  return scopeOptions;
}
const firstValue = (options, type) => options[type][0].deger;

function baseConfig(kapsam, { ayrinti = 'standart', sunum = {}, kapali = null, yapi, rapor_turu = 'haftalik', kunye = null } = {}) {
  return {
    sema: '4i-studyo-1',
    istek: { rapor_turu, kapsam, ayrinti },
    yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik', ...(kapali ? { kapali_bolumler: kapali } : {}) },
    sunum: { gorseller: 'temel', kapak: 'koyu', ...sunum },
    ...(kunye ? { kunye } : {}),
    ...(yapi === undefined ? {} : { yapi })
  };
}
const custom = (...extra) => [...CANONICAL.slice(0, -1).map((kimlik) => ({ kimlik })), ...extra, { kimlik: 'genel_sonuc' }];

async function withSourceStack(options, work) {
  resetSourceStoreForTests();
  try {
    return await withStudioStack(options, async (context) => {
      let flag = true;
      const deps = { ...context.deps, sourcesFlag: () => flag };
      const sourceDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => flag, now: deps.now };
      return work({ ...context, deps, sourceDeps, setSourcesFlag(next) { flag = next; } });
    });
  } finally {
    resetSourceStoreForTests();
  }
}

async function openSession(sourceDeps, files = []) {
  let view = (await sources.createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
  for (const file of files) {
    view = (await sources.uploadReportSource({ sessionId: view.oturum, deps: sourceDeps, readBody: async () => ({ ad: file.ad, icerik: file.icerik.toString('base64') }) })).kaynakOturumu;
  }
  return view;
}

const generate = (deps, config, kaynaklar) => svc.generateStudioDraft({ deps, body: { yapilandirma: config, ...(kaynaklar === undefined ? {} : { kaynaklar }) } });

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${error.code} ≠ ${code}: ${error.message}`);
    check?.(error);
    return true;
  });
}

const sourceBodies = (messages) => messages.filter((message) => message.content.startsWith(SOURCE_PREAMBLE))
  .map((message) => JSON.parse(message.content.slice(message.content.indexOf('\n') + 1)));
const chunkSourcesOf = (messages = []) => new Map(sourceBodies(messages).flatMap((body) => body.parcalar).map((chunk) => [chunk.kimlik, chunk.kaynak]));
const firstChunk = (messages, sourceId) => sourceBodies(messages).flatMap((body) => body.parcalar).find((chunk) => chunk.kaynak === sourceId)?.kimlik ?? null;

/** Belirlenimci yazar: verilen bölümlerde verilen kaynağın ilk parçasına atıf ekler. */
function citingGateway(bySection) {
  return studioGateway((options) => {
    const draft = JSON.parse(writerResponseFor(options.messages));
    for (const section of draft.bolumler) {
      const chunk = bySection[section.kimlik] ? firstChunk(options.messages, bySection[section.kimlik]) : null;
      if (chunk) section.paragraflar[0].kanitlar.push(chunk);
    }
    return { text: JSON.stringify(draft) };
  });
}

async function approveAll(deps, view) {
  const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
    surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true }))
  } });
  return svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
}

async function exportDocument(deps, view) {
  const status = await approveAll(deps, view);
  assert.equal(status.durum, 'onaylandi');
  const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, incelemeSurumu: status.incelemeSurumu } });
  const entries = readZipEntries(result.buffer);
  const xml = entries.get('word/document.xml').toString('utf8');
  const custom = entries.get('docProps/custom.xml').toString('utf8');
  return { buffer: result.buffer, xml, custom, props: readDocxStringProperties(custom), status };
}

/** Güvence 1 ve 3: kayıpsız izdüşüm, görünümde ve kalıcı kayıtta E3A izi yok. */
function assertProjection(view, { messages = [], deps = null } = {}) {
  const projected = components.projectReportCompositionComponents(view.kompozisyon);
  const chunkSources = chunkSourcesOf(messages);
  const checked = projected.map((list, index) => {
    const section = view.kompozisyon.bolumler[index];
    const result = components.validateReportSectionComponents(JSON.parse(JSON.stringify(list)), {
      bolum: { kimlik: section.kimlik, rol: section.rol, kaynak_izni: section.kaynak_izni ?? null }, chunkSources, izdusum: view.kompozisyon.sema
    });
    assert.deepEqual(result.bilesenler.map(({ veri: _veri, ...block }) => block), JSON.parse(JSON.stringify(section.bloklar)), section.kimlik);
    return result;
  });
  const serialized = JSON.stringify(view);
  for (const marker of ['rapor-bileseni-1', 'bolum-sunumu-1', '"icerik":"bilesen"', '"bicimler"']) assert.equal(serialized.includes(marker), false, marker);
  if (deps) {
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime())?.entry;
    // Kayıtta zamanlayıcı gibi düz olmayan nesneler bulunur; yalnızca düz veri dolaşılır.
    const plain = (key, value) => (value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype ? undefined : value);
    if (entry) assert.equal(JSON.stringify(entry, plain).includes('rapor-bileseni-1'), false, 'kalıcı taslak E3A sözleşmesi taşımaz');
  }
  return checked;
}

/** Taslağın yapılandırma yankısından çözülmüş yapı (yazımda kullanılanla aynı doğrulayıcı). */
function resolvedStructure(view, deps) {
  const normalized = studioConfig.validateStudioConfig(view.yapilandirma, { now: deps.now() });
  return {
    structure: structureModule.resolveReportStructure(normalized.yapi, { scopeType: normalized.istek.kapsam.tur, closedSections: normalized.yazim.kapali_bolumler ?? [] }),
    gorseller: normalized.sunum.gorseller
  };
}

/** Güvence 2: varsayılan çözüm bugünkü bileşenleri kapsar; tercih yalnızca özel kipte geçerlidir. */
function assertPresentation(view, deps, checked, preferences = null) {
  const context = resolvedStructure(view, deps);
  let canonical = null;
  if (preferences) {
    if (context.structure.kip !== 'ozel') {
      assert.throws(() => presentation.validateSectionPresentation(preferences, context), { code: 'KIP' });
    } else {
      canonical = presentation.validateSectionPresentation(preferences, context);
      assert.deepEqual(presentation.validateSectionPresentation(JSON.parse(JSON.stringify(canonical)), context), canonical, 'kanonik gidiş-dönüş');
    }
  }
  const resolved = presentation.resolveSectionPresentation(canonical, context);
  const byId = new Map(resolved.map((entry) => [entry.bolum, entry]));
  for (const list of checked) {
    const entry = byId.get(list.bolum);
    if (entry) assert.equal(presentation.checkComponentsWithinPresentation(list, entry), true, list.bolum);
    else assert.ok(['kaynak_ve_yontem', 'ekler'].includes(list.bolum), `${list.bolum} çözümde yok`);
  }
  return { context, resolved, canonical };
}

const serverContents = (view) => view.kompozisyon.bolumler.flatMap((section) => section.bloklar.filter((block) => block.sahip === 'sunucu').map((block) => block.icerik));

// ---------------------------------------------------------------- yapı, yaklaşım ve kapsam (7 kapsam, 4 yaklaşım)

test('bileşen-01 bugünkü yapı · ekip · Dengeli: v1 kompozisyonu izdüşer, varsayılan tercih çözümü bütün türleri izinli kılar', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    assert.equal(view.kompozisyon.sema, '4i-kompozisyon-1');
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    const { resolved } = assertPresentation(view, deps, checked, [{ bolum: 'faaliyetler', bicimler: 'tumu' }]);
    assert.ok(resolved.every((entry) => entry.kaynak === 'varsayilan' && entry.izinli.length === 8));
    assert.ok(serverContents(view).includes('gosterge_kartlari'));
  });
});

test('bileşen-02 akıllı faaliyet · kişi kapsamı · Anlatı odaklı: veri blokları yok, varsayılan çözüm veri türlerini dışlar', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'kisi', kimlikler: [firstValue(options, 'kisi')] }, { sunum: { gorseller: 'duzyazi_agirlikli' }, yapi: { kip: 'akilli', yaklasim: 'faaliyet' } }));
    assert.equal(view.kompozisyon.rapor.yapi.yaklasim, 'faaliyet');
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    assert.deepEqual(serverContents(view).filter((content) => content !== 'kaynak_notu'), []);
    const { resolved } = assertPresentation(view, deps, checked, [{ bolum: 'faaliyetler', bicimler: 'tumu' }]);
    assert.ok(resolved.every((entry) => entry.izinli.every((choice) => !['tablo', 'gosterge_karti', 'grafik'].includes(choice.tur))));
  });
});

test('bileşen-03 özel proje yaklaşımı · tek proje: tekli tercih gerçek yapıyla doğrulanır, Tablo 1 sabit içerik olarak kalır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'proje', kimlikler: [firstValue(options, 'proje')] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom() } }));
    assert.equal(view.kompozisyon.sema, '4i-kompozisyon-2');
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    const { canonical, resolved } = assertPresentation(view, deps, checked, [{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }]);
    assert.deepEqual(JSON.parse(JSON.stringify(canonical)), [{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }]);
    assert.deepEqual(resolved.find((entry) => entry.bolum === 'faaliyetler').izinli.map((choice) => choice.tur), ['paragraf', 'tablo']);
  });
});

test('bileşen-04 program ve portföy · çoklu proje · Veri zengin: Ek A sunucu bölümünde izdüşer, sunucu bölümü tercih almaz', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'projeler', kimlikler: options.projeler.slice(0, 3).map((entry) => entry.deger) }, {
      sunum: { gorseller: 'ayrintili' }, yapi: { kip: 'ozel', yaklasim: 'program_portfoy', bolumler: custom() }
    }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    assert.ok(serverContents(view).includes('ek_a'));
    assertPresentation(view, deps, checked, [{ bolum: 'one_cikan_gelismeler', bicimler: [{ tur: 'grafik', en_cok: 2 }, { tur: 'vurgu_kutusu', en_cok: 1 }] }]);
    const context = resolvedStructure(view, deps);
    assert.throws(() => presentation.validateSectionPresentation([{ bolum: 'ekler', bicimler: 'tumu' }], context), { code: 'SUNUCU' });
  });
});

test('bileşen-05 karma · birim kapsamı · altı özel bölüm: on iki anlatı bölümünün tamamı tercih alır, on üçüncü tercih reddedilir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const six = Array.from({ length: 6 }, (_, index) => ({ kimlik: `ozel_${index + 1}`, rol: index % 2 ? 'ozel' : 'faaliyet_ilerleme', baslik: `Sentetik konu ${index + 1}` }));
    const view = await generate(deps, baseConfig({ tur: 'birim', kimlikler: [firstValue(options, 'birim')] }, { yapi: { kip: 'ozel', yaklasim: 'karma', bolumler: custom(...six) } }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    // Kanıtı olmayan isteğe bağlı Riskler/Öncelikler yazılmaz; altı özel bölümün tamamı kompozisyondadır.
    assert.deepEqual(six.map((entry) => entry.kimlik).filter((id) => checked.some((list) => list.bolum === id)), six.map((entry) => entry.kimlik));
    const all = [...CANONICAL, ...six.map((entry) => entry.kimlik)].map((bolum) => ({ bolum, bicimler: [{ tur: 'madde_listesi', en_cok: 2 }] }));
    const { canonical } = assertPresentation(view, deps, checked, all);
    assert.equal(canonical.length, 12);
    assert.throws(() => presentation.validateSectionPresentation([...all, { bolum: 'faaliyetler', bicimler: 'tumu' }], resolvedStructure(view, deps)), { code: 'SINIR' });
  });
});

test('bileşen-06 akıllı · müdürlük kapsamı · Kapsamlı: akıllı kipte bölüm tercihi açık kodla reddedilir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'mudurluk', kimlikler: [firstValue(options, 'mudurluk')] }, { ayrinti: 'kapsamli', yapi: { kip: 'akilli', yaklasim: 'program_portfoy' } }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    assertPresentation(view, deps, checked, [{ bolum: 'faaliyetler', bicimler: 'tumu' }]);
  });
});

test('bileşen-07 bugünkü yapı · direktörlük kapsamı · açık kapak ve uzun künye: izdüşüm ve Word belgesi E3A izi taşımaz', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'direktorluk', kimlikler: [firstValue(options, 'direktorluk')] }, {
      sunum: { kapak: 'acik' }, kunye: { baslik: 'Ç'.repeat(120) + ' Direktörlük Değerlendirmesi', alt_baslik: 'Sentetik direktörlük özeti' }
    }));
    assertPresentation(view, deps, assertProjection(view, { messages: gateway.calls[0].messages, deps }));
    const exported = await exportDocument(deps, view);
    for (const marker of ['rapor-bileseni', 'bolum-sunumu', 'bilesen']) {
      assert.equal(exported.xml.includes(marker), false, marker);
      assert.equal(exported.custom.includes(marker), false, marker);
    }
  });
});

test('bileşen-08 özel · ekip · Riskler kapalı: kapalı bölüm tercihi reddedilir, çözüm kapalı bölümü içermez', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { kapali: ['riskler'], yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: custom() } }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    const { resolved } = assertPresentation(view, deps, checked);
    assert.equal(resolved.some((entry) => entry.bolum === 'riskler'), false);
    assert.throws(() => presentation.validateSectionPresentation([{ bolum: 'riskler', bicimler: 'tumu' }], resolvedStructure(view, deps)), { code: 'KAPALI' });
  });
});

test('bileşen-09 özel · 100 karakterlik başlık ve yeniden sıralama: tercih kimliğe bağlı kalır, kanonik sıra yapı sırasıdır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const heading = 'Ş'.repeat(90) + ' Lisanslar';
    const reordered = [{ kimlik: 'yonetici_degerlendirmesi' }, { kimlik: 'ozel_1', rol: 'ozel', baslik: heading }, { kimlik: 'faaliyetler' }, { kimlik: 'one_cikan_gelismeler' }, { kimlik: 'riskler' }, { kimlik: 'oncelikler' }, { kimlik: 'genel_sonuc' }];
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: reordered } }));
    assert.equal(view.kompozisyon.bolumler.find((section) => section.kimlik === 'ozel_1').baslik, heading);
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    const { canonical } = assertPresentation(view, deps, checked, [{ bolum: 'one_cikan_gelismeler', bicimler: 'tumu' }, { bolum: 'ozel_1', bicimler: [{ tur: 'vurgu_kutusu', en_cok: 2 }] }]);
    assert.deepEqual(canonical.map((entry) => entry.bolum), ['ozel_1', 'one_cikan_gelismeler']);
  });
});

test('bileşen-10 hazır ayar (kapsamlı direktörlük): ayarın ürettiği yapılandırma aynı güvencelerle çalışır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const start = baseConfig({ tur: 'direktorluk', kimlikler: [firstValue(options, 'direktorluk')] });
    const preset = studioConfig.applyStudioPreset(start, 'kapsamli_direktorluk', null);
    const view = await generate(deps, preset);
    assert.equal(view.yapilandirma.istek.ayrinti, preset.istek.ayrinti);
    assertPresentation(view, deps, assertProjection(view, { messages: gateway.calls[0].messages, deps }));
  });
});

// ---------------------------------------------------------------- tercihlerin politika uçları

test('bileşen-11 Anlatı odaklı genel sunumda veri biçimi tercihi reddedilir; genel sunum değişimi önce çatışmayı gösterir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const yapi = { kip: 'ozel', yaklasim: 'proje', bolumler: custom({ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }) };
    const visual = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi }));
    const preferences = [{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }] }];
    const { canonical } = assertPresentation(visual, deps, assertProjection(visual, { deps }), preferences);
    assert.deepEqual(presentation.sectionPresentationConflicts(canonical, { gorseller: 'duzyazi_agirlikli' }), ['ozel_1']);
    const prose = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi, sunum: { gorseller: 'duzyazi_agirlikli' } }));
    assertProjection(prose, { deps });
    assert.throws(() => presentation.validateSectionPresentation(preferences, resolvedStructure(prose, deps)), { code: 'GORSEL' });
  });
});

test('bileşen-12 özel bölüm kaldırılınca tercihi başka bölüme devredilmez; açık kararla kaldırılır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const two = [{ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }, { kimlik: 'ozel_2', rol: 'faaliyet_ilerleme', baslik: 'Hizmetler' }];
    const before = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: custom(...two) } }));
    const { canonical } = assertPresentation(before, deps, assertProjection(before, { deps }), [{ bolum: 'ozel_1', bicimler: 'tumu' }, { bolum: 'ozel_2', bicimler: [{ tur: 'tablo', en_cok: 2 }] }]);
    assert.deepEqual(presentation.sectionPresentationConflicts(canonical, { bolum: 'ozel_1' }), ['ozel_1']);
    const after = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: custom(two[1]) } }));
    assertProjection(after, { deps });
    assert.throws(() => presentation.validateSectionPresentation(JSON.parse(JSON.stringify(canonical)), resolvedStructure(after, deps)), { code: 'BOLUM' });
    const decided = presentation.removeSectionPresentation(canonical, 'ozel_1');
    assert.deepEqual(JSON.parse(JSON.stringify(presentation.validateSectionPresentation(JSON.parse(JSON.stringify(decided)), resolvedStructure(after, deps)))), [{ bolum: 'ozel_2', bicimler: [{ tur: 'tablo', en_cok: 2 }] }]);
  });
});

test('bileşen-13 gerçek kompozisyon bloklarına yapılan değişiklik bileşen sözleşmesinde açık kodla reddedilir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom({ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }) } }));
    const projected = JSON.parse(JSON.stringify(components.projectReportCompositionComponents(view.kompozisyon)));
    const index = view.kompozisyon.bolumler.findIndex((section) => section.kimlik === 'faaliyetler');
    const context = { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme', kaynak_izni: null } };
    const mutate = (patch) => {
      const copy = structuredClone(projected[index]);
      patch(copy);
      return copy;
    };
    const table = projected[index].bilesenler.findIndex((block) => block.icerik === 'tablo_1');
    assert.ok(table > 0, 'Tablo 1 faaliyet bölümündedir');
    assert.throws(() => components.validateReportSectionComponents(mutate((copy) => { copy.bilesenler[table].sahip = 'model'; }), context), { code: 'SAHIP' });
    assert.throws(() => components.validateReportSectionComponents(mutate((copy) => { copy.bilesenler[table].kaynaklar = ['E1']; }), context), { code: 'GONDERGE' });
    assert.throws(() => components.validateReportSectionComponents(mutate((copy) => { copy.bilesenler[0].sira = 2; }), context), { code: 'SIRA' });
    assert.throws(() => components.validateReportSectionComponents(mutate((copy) => { copy.bilesenler.splice(0, 1); copy.bilesenler.forEach((block, position) => { block.sira = position + 1; }); }), context), { code: 'YAPI' });
    assert.throws(() => components.validateReportSectionComponents(mutate((copy) => { copy.bilesenler[0].veri = { metin: 'x', kanitlar: ['E1'] }; }), context), { code: 'ALAN' });
    assert.throws(() => components.validateReportSectionComponents(projected[index], { ...context, koken: 'model' }), { code: 'SAHIP' });
    const customIndex = view.kompozisyon.bolumler.findIndex((section) => section.kimlik === 'ozel_1');
    assert.throws(() => components.validateReportSectionComponents(projected[customIndex], { bolum: { kimlik: 'ozel_2', rol: 'ozel' } }), { code: 'BOLUM' });
    assert.throws(() => components.validateReportSectionComponents(projected[customIndex], { bolum: { kimlik: 'ozel_1', rol: 'riskler' } }), { code: 'BOLUM' });
  });
});

test('kanıt satırında tüm ekip kapsamı ham kodla değil adıyla, adı verilmiş ekip kendi adıyla yazılır', async () => {
  await withStudioStack({ gateway: studioGateway() }, async ({ deps, stack }) => {
    for (const person of stack.db.people) person.Team = 'Ekibim';
    const scopes = async (kimlik) => {
      const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: [kimlik] }));
      return view.kanitlar.filter((item) => item.tur === 'olcu').map((item) => item.kapsam);
    };
    const whole = await scopes('tum_ekip');
    assert.ok(whole.length > 0 && whole.some((text) => text.startsWith('Yönetim kapsamındaki tüm ekip')));
    assert.ok(whole.every((text) => !text.includes('tum_ekip')));
    const named = await scopes('ekip:Ekibim');
    assert.ok(named.some((text) => text.startsWith('Ekibim')));
    assert.ok(named.every((text) => !text.includes('Yönetim kapsamındaki tüm ekip')));
  });
});

// ---------------------------------------------------------------- ek kaynaklar (0/1/2–4/5 dosya, 6. ret, hariç, silme, süre sonu)

test('bileşen-14 kaynak özelliği açık ama kaynak yok: ek kaynak özeti boş, izdüşüm B göndergesi taşımaz', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    assert.equal(view.kompozisyon.ek_kaynaklar, null);
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    assert.ok(checked.every((list) => list.bilesenler.every((block) => block.kaynaklar.every((ref) => !ref.startsWith('B')))));
  });
});

test('bileşen-15 tek DOCX otomatik yerleşim: yazarın kaynak atfı bileşen zarfında izinli parça olarak kalır', async () => {
  const gateway = citingGateway({ faaliyetler: 'Y1' });
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const session = await openSession(sourceDeps, [FILES.docx]);
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }), { oturum: session.oturum });
    const messages = gateway.calls[0].messages;
    const checked = assertProjection(view, { messages, deps });
    const chunk = firstChunk(messages, 'Y1');
    assert.ok(checked.find((list) => list.bolum === 'faaliyetler').bilesenler[0].kaynaklar.includes(chunk));
  });
});

test('bileşen-16 DOCX + PDF + XLSX + ek bilgi çoktan çoğa atama: bölüm kaynak izni bileşen sözleşmesinde de uygulanır', async () => {
  const gateway = citingGateway({ ozel_1: 'Y3', faaliyetler: 'Y1' });
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const session = await openSession(sourceDeps, [FILES.docx, FILES.pdf, FILES.xlsx]);
    const yapi = { kip: 'ozel', yaklasim: 'proje', bolumler: custom({ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Bütçe' }), kaynak_esleme: [
      { kaynak: 'Y1', karar: 'ata', bolumler: ['faaliyetler', 'ozel_1'] }, { kaynak: 'Y3', karar: 'ata', bolumler: ['ozel_1'] }, { kaynak: 'Y0', karar: 'ata', bolumler: ['riskler'] }
    ] };
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi }), { oturum: session.oturum, ekBilgi: 'Sentetik ek bilgi: bütçe onayı gecikti.' });
    const messages = gateway.calls[0].messages;
    const checked = assertProjection(view, { messages, deps });
    assertPresentation(view, deps, checked, [{ bolum: 'ozel_1', bicimler: [{ tur: 'tablo', en_cok: 1 }] }]);
    const budget = view.kompozisyon.bolumler.find((section) => section.kimlik === 'ozel_1');
    // Otomatik bırakılan PDF (Y2) her bölümde izinlidir; yalnız Risklere atanan ek bilgi (Y0) bu bölümde izinli değildir.
    assert.deepEqual([...budget.kaynak_izni].sort(), ['Y1', 'Y2', 'Y3']);
    // Faaliyet bölümüne izinli olmayan Y3 parçası bileşen sözleşmesinde de reddedilir.
    const y3 = firstChunk(messages, 'Y3');
    const activity = checked.find((list) => list.bolum === 'faaliyetler');
    const forged = JSON.parse(JSON.stringify(activity));
    forged.bilesenler[0].kaynaklar = [...forged.bilesenler[0].kaynaklar, y3];
    const section = view.kompozisyon.bolumler.find((entry) => entry.kimlik === 'faaliyetler');
    assert.throws(() => components.validateReportSectionComponents(forged, { bolum: { kimlik: 'faaliyetler', kaynak_izni: section.kaynak_izni }, chunkSources: chunkSourcesOf(messages) }), { code: 'GONDERGE' });
  });
});

test('bileşen-17 beş belge sınırı: beş farklı belgeyle üretim yapılır, altıncı belge yüklemede reddedilir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const files = Array.from({ length: 5 }, (_, index) => synthetic(index + 1, `Sentetik durum notu ${index + 1}: iş akışı ${index + 1} için kontrol tamamlandı.`));
    const session = await openSession(sourceDeps, files);
    await rejects(sources.uploadReportSource({ sessionId: session.oturum, deps: sourceDeps, readBody: async () => ({ ad: 'altinci.docx', icerik: synthetic(6, 'Altıncı').icerik.toString('base64') }) }), 'SOURCE_DOCUMENT_LIMIT');
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }), { oturum: session.oturum });
    assert.equal(view.kompozisyon.ek_kaynaklar.kaynaklar.length, 5);
    assertProjection(view, { messages: gateway.calls[0].messages, deps });
  });
});

test('bileşen-18 rapor dışı belge: hariç tutulan belgenin parçası yazara ve kompozisyona girmez, bileşen göndergesi olamaz', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const session = await openSession(sourceDeps, [FILES.docx, FILES.xlsx]);
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'akilli', yaklasim: null, kaynak_esleme: [{ kaynak: 'Y2', karar: 'haric' }] } }), { oturum: session.oturum });
    const messages = gateway.calls[0].messages;
    assert.equal([...chunkSourcesOf(messages).values()].includes('Y2'), false);
    assert.deepEqual(view.kompozisyon.rapor.yapi.haric_kaynaklar, ['Y2']);
    assertProjection(view, { messages, deps });
  });
});

test('bileşen-19 silinen kullanılan belge taslağı geçersiz kılar; süresi dolmuş oturumla üretim modele gitmez', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps, advance }) => {
    const session = await openSession(sourceDeps, [FILES.docx]);
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }), { oturum: session.oturum });
    assertProjection(view, { messages: gateway.calls[0].messages, deps });
    await sources.deleteReportSource({ sessionId: session.oturum, documentId: 'Y1', deps: sourceDeps });
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_INVALIDATED');
    const expired = await openSession(sourceDeps, [FILES.pdf]);
    advance(60 * 60 * 1000 + 1);
    const calls = gateway.calls.length;
    await rejects(generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }), { oturum: expired.oturum }), 'SOURCE_SESSION_EXPIRED');
    assert.equal(gateway.calls.length, calls);
  });
});

test('bileşen-20 çelişen kaynaklar: ek bilgi ve belge farklı tarih bildirir; ikisi de yazara ayrı kökenle gider, karar yazarın ve yöneticinindir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, sourceDeps }) => {
    const session = await openSession(sourceDeps, [synthetic(1, 'Sentetik kurulum 15 Aralık 2026 tarihinde tamamlanacak.')]);
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }), { oturum: session.oturum, ekBilgi: 'Sentetik ek bilgi: kurulum 22 Aralık 2026 tarihine kaydı.' });
    const messages = gateway.calls[0].messages;
    assert.deepEqual([...new Set(chunkSourcesOf(messages).values())].sort(), ['Y0', 'Y1']);
    assertProjection(view, { messages, deps });
  });
});

// ---------------------------------------------------------------- durum, yetki ve bütünlük

test('bileşen-21 Stüdyo bayrağı kapalı ve kaynak bayrağı kapalı: üretim yeni alan olmadan bugünkü kodlarla durur', async () => {
  await withStudioStack({ studioEnabled: false }, async ({ deps }) => {
    await rejects(generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] })), 'STUDIO_DISABLED');
  });
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, setSourcesFlag }) => {
    setSourcesFlag(false);
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    assertProjection(view, { messages: gateway.calls[0].messages, deps });
  });
});

test('bileşen-22 farklı kullanıcı taslağı göremez; üretim yapılandırması E3A alanlarını uçta da reddeder', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps, setSicil }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom() } }));
    assertProjection(view, { deps });
    const config = baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom() } });
    const calls = gateway.calls.length;
    await rejects(generate(deps, { ...config, sunum: { ...config.sunum, bolumler: [{ bolum: 'faaliyetler', bicimler: 'tumu' }] } }), 'STUDIO_INVALID_CONFIG',
      (error) => assert.deepEqual(error.details.alanlar, ['$.sunum:unsupported']));
    await rejects(generate(deps, { ...config, yapi: { ...config.yapi, bolum_sunumlari: [] } }), 'STUDIO_INVALID_CONFIG',
      (error) => assert.deepEqual(error.details.alanlar, ['$.yapi:invalid']));
    assert.equal(gateway.calls.length, calls, 'reddedilen yapılandırma modele gitmez');
    setSicil(REPORT_BENCH_USERS.OKUMA);
    await rejects(svc.readStudioDraft({ draftId: view.kimlik, deps }), 'STUDIO_DRAFT_NOT_FOUND');
  });
});

test('bileşen-23 eski taslak: yapı ve işaret alanı olmayan kayıt okunur, izdüşer, onaylanır ve indirilir', async () => {
  await withSourceStack({}, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    delete entry.yapi;
    delete entry.sorunlar;
    delete entry.sorunKararlari;
    const read = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(read.kompozisyon.sema, '4i-kompozisyon-1');
    assertProjection(read, { deps });
    const exported = await exportDocument(deps, read);
    assert.equal(exported.props.has('BilginRaporYapisi'), false);
  });
});

test('bileşen-24 kayıt ve yeniden oluşturma: kanonik eşdeğer kayıt sürümü korur, yeniden oluşturma yeni taslak kimliği verir', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const config = baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom({ kimlik: 'ozel_1', rol: 'ozel', baslik: 'Tedarik' }) } });
    const first = await generate(deps, config);
    const same = await svc.saveStudioDraft({ draftId: first.kimlik, deps, body: { surum: first.surum, incelemeSurumu: first.incelemeSurumu, belge: structuredClone(first.belge) } });
    assert.equal(same.surum, first.surum, 'kanonik eşdeğer kayıt içerik sürümünü değiştirmez');
    const belge = structuredClone(first.belge);
    belge.bolumler.find((section) => section.kimlik === 'ozel_1').bloklar[0].parcalar = [{ metin: 'Yönetici tedarik değerlendirmesini yeniden yazdı.' }];
    const saved = await svc.saveStudioDraft({ draftId: first.kimlik, deps, body: { surum: first.surum, incelemeSurumu: first.incelemeSurumu, belge } });
    assert.equal(saved.surum, first.surum + 1);
    assertProjection(await svc.readStudioDraft({ draftId: first.kimlik, deps }), { deps });
    const second = await generate(deps, config);
    assert.notEqual(second.kimlik, first.kimlik);
    assertProjection(second, { messages: gateway.calls.at(-1).messages, deps });
  });
});

test('bileşen-25 iptal edilen üretim taslak oluşturmaz; önceki taslak başarı sayılmaz ve değişmeden kalır', async () => {
  const controller = new AbortController();
  const gateway = studioGateway(async (options, position) => {
    if (position === 2) {
      controller.abort();
      throw Object.assign(new Error('İptal edildi.'), { name: 'AbortError' });
    }
    return { text: writerResponseFor(options.messages) };
  });
  await withSourceStack({ gateway }, async ({ deps }) => {
    const first = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    const before = await svc.listStudioDrafts({ deps });
    await assert.rejects(svc.generateStudioDraft({ deps, signal: controller.signal, body: { yapilandirma: baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { sunum: { gorseller: 'ayrintili' } }) } }));
    const after = await svc.listStudioDrafts({ deps });
    assert.deepEqual(after.taslaklar.map((draft) => draft.kimlik), before.taslaklar.map((draft) => draft.kimlik));
    const read = await svc.readStudioDraft({ draftId: first.kimlik, deps });
    assert.equal(read.surum, first.surum);
    assertProjection(read, { deps });
  });
});

test('bileşen-26 geçersiz model yanıtı: taslak oluşmaz, yeniden deneme yapılmaz, önceki taslak yeni üretim sayılmaz', async () => {
  const gateway = studioGateway((options, position) => ({ text: position === 1 ? writerResponseFor(options.messages) : '{"sozlesme":"4i-yazim-1","bolumler":[]}' }));
  await withSourceStack({ gateway }, async ({ deps }) => {
    const first = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }));
    await rejects(generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { sunum: { kapak: 'acik' } })), 'AI_PROVIDER_RESPONSE_INVALID');
    assert.equal(gateway.calls.length, 2, 'tek yazım çağrısı; otomatik tekrar yok');
    const list = await svc.listStudioDrafts({ deps });
    assert.deepEqual(list.taslaklar.map((draft) => draft.kimlik), [first.kimlik]);
  });
});

test('bileşen-27 iddia kararları: açık işaret onayı engeller, karar sürüme bağlanır, gerçek içerik değişikliği kararı düşürür, geri alma yeniden açar', async () => {
  const gateway = studioGateway((options) => {
    const draft = JSON.parse(writerResponseFor(options.messages));
    draft.iddialar.push({ bolum: 'olmayan_bolum', paragraf: 1, alinti: 'raporda hiç geçmeyen sentetik ifade', sinif: 'nesnel_olgu', kanitlar: [] });
    return { text: JSON.stringify(draft) };
  });
  await withSourceStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { yapi: { kip: 'ozel', yaklasim: 'proje', bolumler: custom() } }));
    assert.equal(view.sorunluIddialar.length, 1);
    assertProjection(view, { deps });
    assert.equal(JSON.stringify(view.kompozisyon).includes('raporda hiç geçmeyen'), false, 'işaret kompozisyona girmez');
    const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
      inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
    await rejects(svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } }), 'STUDIO_CLAIMS_UNRESOLVED');
    const decided = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, sorunKararlari: [{ kimlik: 'S1', korundu: true }] } });
    assert.equal(decided.sorunluIddialar[0].durum, 'korundu');
    const belge = structuredClone(view.belge);
    belge.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yönetici açılış değerlendirmesini değiştirdi.' }];
    const changed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: decided.surum, incelemeSurumu: decided.incelemeSurumu, belge } });
    assert.equal(changed.sorunluIddialar[0].durum, 'acik', 'gerçek içerik değişikliği kararı düşürür');
    const again = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: changed.surum, incelemeSurumu: changed.incelemeSurumu, sorunKararlari: [{ kimlik: 'S1', korundu: true }] } });
    const undone = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: again.surum, incelemeSurumu: again.incelemeSurumu, sorunKararlari: [{ kimlik: 'S1', korundu: false }] } });
    assert.equal(undone.sorunluIddialar[0].durum, 'acik', 'geri alma işareti yeniden açar');
    const final = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: undone.surum, incelemeSurumu: undone.incelemeSurumu, sorunKararlari: [{ kimlik: 'S1', korundu: true }] } });
    const exported = await exportDocument(deps, await svc.readStudioDraft({ draftId: final.kimlik, deps }));
    assert.equal(exported.xml.includes('raporda hiç geçmeyen'), false, 'işaret Word belgesine taşınmaz');
    assert.equal(exported.custom.includes('sorun'), false);
  });
});

test('bileşen-28 onay kompozisyon özetine bağlıdır: izdüşüm onaylı kompozisyonu değiştirmez, indirme aynı onayla yapılır', async () => {
  await withSourceStack({}, async ({ deps }) => {
    const view = await generate(deps, baseConfig({ tur: 'ekip', kimlikler: ['tum_ekip'] }, { sunum: { gorseller: 'ayrintili' }, yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: custom({ kimlik: 'ozel_1', rol: 'faaliyet_ilerleme', baslik: 'Hizmetler' }) } }));
    const status = await approveAll(deps, view);
    const entry = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    const digest = entry.onay.kompozisyonOzeti;
    const read = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assertProjection(read, { deps });
    assert.equal(findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry.onay.kompozisyonOzeti, digest);
    const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, incelemeSurumu: status.incelemeSurumu } });
    assert.ok(result.buffer.length > 1000);
  });
});

test('bileşen-29 Ek A ve kapsamlı ayrıntı: sunucu ek tablosu yalnızca Ekler bölümünde, kart ve şekil yalnızca kurumsal bölümlerde izdüşer', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'projeler', kimlikler: options.projeler.slice(0, 2).map((entry) => entry.deger) }, { ayrinti: 'kapsamli', sunum: { gorseller: 'temel', ekler: true } }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    const where = Object.fromEntries(checked.flatMap((list) => list.bilesenler.filter((block) => block.sahip === 'sunucu').map((block) => [block.icerik, list.bolum])));
    assert.equal(where.ek_a, 'ekler');
    assert.equal(where.gosterge_kartlari, 'yonetici_degerlendirmesi');
    assert.equal(where.kaynak_notu, 'kaynak_ve_yontem');
    if (where.sekil_1) assert.equal(where.sekil_1, 'one_cikan_gelismeler');
    if (where.tablo_1) assert.equal(where.tablo_1, 'faaliyetler');
  });
});

test('bileşen-30 kişi kapsamı ve özel kip birlikte: kişi başlıkları korunur, özel bölüm tercihi kimlikle doğrulanır', async () => {
  const gateway = studioGateway();
  await withSourceStack({ gateway }, async ({ deps }) => {
    const options = await scopes(deps);
    const view = await generate(deps, baseConfig({ tur: 'kisi', kimlikler: [firstValue(options, 'kisi')] }, { yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: custom({ kimlik: 'ozel_1', rol: 'faaliyet_ilerleme', baslik: 'Destek Talepleri' }) } }));
    const checked = assertProjection(view, { messages: gateway.calls[0].messages, deps });
    assertPresentation(view, deps, checked, [{ bolum: 'ozel_1', bicimler: [{ tur: 'paragraf', en_cok: 3 }, { tur: 'numarali_liste', en_cok: 1 }] }]);
  });
});
