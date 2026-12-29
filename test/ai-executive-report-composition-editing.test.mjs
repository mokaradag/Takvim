/**
 * Bilgin Aşama 4I-E4A — etkileşimli rapor kompozisyonu.
 *
 * Katman A (saf alan): düzen sözleşmesi, konum ve liste kuralı, adım adım taşıma, yapısal dönüşümler, ölçüden bileşen,
 * kimlik üretimi. Katman B (bütünleşme): gerçek Stüdyo hizmeti, kayıt, kimlik geçmişi, onay yaşam döngüsü ve Word
 * belgesi bellek içi ikizle çalışır; model yanıtı belirlenimcidir ve yeni model çağrısı yapılmaz. Veriler sentetiktir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readDocxStringProperties } from './helpers/docxXml.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { componentGateway, evidenceOf } from './helpers/reportComponentScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const richText = await import('../src/domain/ai/report/reportRichText.js');
const editing = await import('../src/domain/ai/report/reportCompositionEditing.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const sectionPlan = await import('../src/domain/ai/report/reportSectionPlan.js');
const { REPORT_CANONICAL_NARRATIVE_SECTIONS: CANONICAL } = await import('../src/domain/ai/report/reportStructure.js');

const paragraph = (metin) => ({ tur: 'paragraf', parcalar: [{ metin }] });
const item = (tur, metin) => ({ tur, parcalar: [{ metin }] });
const entry = (kimlik, konum, kaynak = { tur: 'taslak', bilesen: kimlik }) => ({ kimlik, konum, kaynak });

// ---------------------------------------------------------------- Katman A: saf alan

test('düzen sözleşmesi kapalıdır: kimlik bölüme ait, konum aralıkta, liste bölünmez, alanlar sınırlıdır', () => {
  const blocks = [paragraph('Birinci.'), item('madde', 'Bir'), item('madde', 'İki'), paragraph('Son.')];
  const valid = richText.validateRichTextLayout([entry('faaliyetler:grafik.1', 1), entry('faaliyetler:tablo.1', 3)], 'faaliyetler', blocks);
  assert.deepEqual(valid.map((value) => [value.kimlik, value.konum, value.baslik, value.cizim]), [['faaliyetler:grafik.1', 1, null, null], ['faaliyetler:tablo.1', 3, null, null]]);
  const rejects = (raw) => assert.throws(() => richText.validateRichTextLayout(raw, 'faaliyetler', blocks), richText.RichTextError);
  rejects([entry('faaliyetler:grafik.1', 2)]);
  rejects([entry('riskler:grafik.1', 0)]);
  rejects([entry('faaliyetler:grafik.1', 5)]);
  rejects([entry('faaliyetler:grafik.1', 3), entry('faaliyetler:tablo.1', 1)]);
  rejects([entry('faaliyetler:paragraf.1', 0)]);
  rejects([entry('faaliyetler:grafik.01', 0)]);
  rejects([{ ...entry('faaliyetler:grafik.1', 0), veri: {} }]);
  rejects([{ ...entry('faaliyetler:grafik.1', 0), cizim: 'radar' }]);
  rejects([{ ...entry('faaliyetler:grafik.1', 0), boyut: 'dev' }]);
  rejects([{ ...entry('faaliyetler:tablo.1', 0), boyut: 'kompakt' }]);
  assert.deepEqual(richText.validateRichTextLayout([{ ...entry('faaliyetler:grafik.1', 0), cizim: 'pasta', boyut: 'kompakt' }], 'faaliyetler', blocks)
    .map((value) => [value.cizim, value.boyut]), [['pasta', 'kompakt']]);
  rejects([{ ...entry('faaliyetler:vurgu_kutusu.1', 0, { tur: 'yonetici', nitelik: 'bilgi', metin: 'x'.repeat(601) }) }]);
  rejects([entry('faaliyetler:alt_baslik.1', 0, { tur: 'olcu', olculer: ['E1'] })]);
  rejects([entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: ['E1', 'E1'] })]);
  rejects([{ ...entry('faaliyetler:madde_listesi.1', 0), baslik: 'Başlık' }]);
});

test('belge düzeyinde kimlik tektir ve bir taslak bileşeni en çok bir kez yerleşir; düzensiz bölümün anahtarı değişmez', () => {
  const section = (kimlik, bilesenler) => ({ kimlik, bloklar: [paragraph('Metin.')], ...(bilesenler ? { bilesenler } : {}) });
  const doc = (a, b) => ({ sema: richText.RICH_TEXT_SCHEMA, bolumler: [section('faaliyetler', a), section('riskler', b)] });
  const ids = ['faaliyetler', 'riskler'];
  assert.throws(() => richText.validateRichTextDocument(doc([entry('faaliyetler:grafik.1', 0)], [entry('riskler:grafik.1', 1, { tur: 'taslak', bilesen: 'faaliyetler:grafik.1' })]), { sectionIds: ids }), (error) => error.code === 'RICH_TEXT_LAYOUT');
  assert.throws(() => richText.validateRichTextDocument(doc([
    entry('faaliyetler:grafik.1', 0), entry('faaliyetler:grafik.1', 1, { tur: 'olcu', olculer: ['E1'] })
  ]), { sectionIds: ids }), (error) => error.code === 'RICH_TEXT_LAYOUT');
  const plain = richText.validateRichTextDocument(doc(), { sectionIds: ids });
  assert.equal(Object.hasOwn(plain.bolumler[0], 'bilesenler'), false);
  assert.equal(richText.richTextSectionKey(plain.bolumler[0]), '{"kimlik":"faaliyetler","bloklar":[{"tur":"paragraf","parcalar":[{"metin":"Metin."}]}],"one_cikan_tespit":null}');
  assert.equal(richText.richTextSectionKey(plain.bolumler[0]), richText.richTextNarrativeKey(plain.bolumler[0]));
  const placed = richText.validateRichTextDocument(doc([entry('faaliyetler:grafik.1', 0)]), { sectionIds: ids });
  assert.notEqual(richText.richTextSectionKey(placed.bolumler[0]), richText.richTextSectionKey(plain.bolumler[0]));
  assert.equal(richText.richTextNarrativeKey(placed.bolumler[0]), richText.richTextNarrativeKey(plain.bolumler[0]));
});

test('adım adım taşıma önce komşu bileşenle yer değiştirir, sonra anlatı sınırı atlar; liste içine düşmez', () => {
  const blocks = [paragraph('A'), item('numara', '1'), item('numara', '2'), paragraph('B')];
  assert.deepEqual(editing.validLayoutPositions(blocks), [0, 1, 3, 4]);
  let entries = [entry('faaliyetler:tablo.1', 4), entry('faaliyetler:grafik.1', 4)];
  entries = editing.stepLayoutEntry(entries, 'faaliyetler:grafik.1', -1, blocks);
  assert.deepEqual(entries.map((value) => [value.kimlik, value.konum]), [['faaliyetler:grafik.1', 4], ['faaliyetler:tablo.1', 4]]);
  entries = editing.stepLayoutEntry(entries, 'faaliyetler:grafik.1', -1, blocks);
  assert.deepEqual(entries.map((value) => [value.kimlik, value.konum]), [['faaliyetler:grafik.1', 3], ['faaliyetler:tablo.1', 4]]);
  entries = editing.stepLayoutEntry(entries, 'faaliyetler:grafik.1', -1, blocks);
  assert.equal(entries[0].konum, 1, 'numaralı liste atlanır');
  entries = editing.stepLayoutEntry(entries, 'faaliyetler:grafik.1', -1, blocks);
  entries = editing.stepLayoutEntry(entries, 'faaliyetler:grafik.1', -1, blocks);
  assert.equal(entries, null, 'bölüm başında adım yok');
  assert.equal(editing.normalizeLayoutPosition(blocks, 2), 3);
  assert.deepEqual(editing.layoutAfterNarrativeReplace([entry('faaliyetler:tablo.1', 1)], blocks.slice(0, 2)).map((value) => value.konum), [2]);
});

const cell = (deger, kanit, birim = 'adet') => ({ tur: 'deger', deger, birim, donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, kapsam: { tur: 'rapor' }, kaynak: 'rota', kanitlar: [kanit] });

test('tablo↔grafik dönüşümü değeri ve eksik değeri korur; kanıt kaybı ya da karışık birim dönüşümü kapatır', () => {
  const table = {
    kimlik: 'faaliyetler:tablo.1', tur: 'tablo', sahip: 'sunucu', veri: {
      baslik: 'Projeye göre tamamlanan', sutunlar: [{ kimlik: 'proje', baslik: 'Proje', tur: 'metin' }, { kimlik: 'tamam', baslik: 'Tamamlanan', tur: 'olcu', birim: 'adet' }],
      satirlar: [{ hucreler: [{ tur: 'metin', metin: 'PRJ-A' }, cell(3, 'E1')], kanitlar: ['E1'] }, { hucreler: [{ tur: 'metin', metin: 'PRJ-B' }, { tur: 'bos' }], kanitlar: ['E2'] }]
    }
  };
  assert.throws(() => editing.convertComponentData(table, 'grafik'), (error) => error instanceof editing.ReportLayoutError && /dayanak/u.test(error.reason));
  table.veri.sutunlar.push({ kimlik: 'acik', baslik: 'Açık', tur: 'olcu', birim: 'adet' });
  table.veri.satirlar[0].hucreler.push({ tur: 'bos' });
  table.veri.satirlar[1].hucreler.push(cell(2, 'E2'));
  // İki bilinen değer grafik için azdır (son kabul kapısı): dönüşüm kapalıdır ve nedeni yöneticiye söylenir.
  assert.throws(() => editing.convertComponentData(table, 'grafik', { cizim: 'cubuk' }),
    (error) => error instanceof editing.ReportLayoutError && /en az üç değer/u.test(error.reason));
  table.veri.satirlar.push({ hucreler: [{ tur: 'metin', metin: 'PRJ-C' }, cell(5, 'E3'), cell(1, 'E3')], kanitlar: ['E3'] });
  assert.throws(() => editing.convertComponentData(table, 'grafik'), /Aynı ölçü/u);
  table.veri.satirlar[2].hucreler[2] = cell(1, 'E4');
  table.veri.satirlar[2].kanitlar.push('E4');
  composition.validateReportComponent({ ...table, sira: 1, icerik: 'bilesen', kaynaklar: ['E1', 'E2', 'E3', 'E4'] },
    { bolum: { kimlik: 'faaliyetler' }, koken: 'sunucu', generated: true, deriveRefs: true });
  const chart = editing.convertComponentData(table, 'grafik', { cizim: 'cubuk' });
  assert.equal(chart.cizim, 'cubuk');
  assert.deepEqual(chart.seriler[0].noktalar.map((point) => point.olcu.tur === 'deger' ? point.olcu.deger : null), [3, null, 5], 'eksik değer sıfıra dönmez');
  assert.deepEqual(editing.convertComponentData({ tur: 'grafik', veri: chart }, 'tablo').satirlar[1].kanitlar, ['E2']);
  assert.throws(() => editing.convertComponentData({ tur: 'grafik', veri: { ...chart, seriler: chart.seriler.slice(0, 1) } }, 'tablo'), editing.ReportLayoutError, 'değersiz kategori tabloda dayanaksız kalır');
  assert.throws(() => editing.convertComponentData(table, 'grafik', { cizim: 'cizgi' }), editing.ReportLayoutError);
  const mixed = structuredClone(table);
  mixed.veri.sutunlar.push({ kimlik: 'oran', baslik: 'Oran', tur: 'olcu', birim: 'yuzde' });
  for (const row of mixed.veri.satirlar) row.hucreler.push({ tur: 'bos' });
  assert.throws(() => editing.convertComponentData(mixed, 'grafik'), /aynı birimde/u);
  const options = editing.componentConversionOptions({ tur: 'madde_listesi', veri: { ogeler: [] } });
  assert.ok(options.every((option) => !option.uygun && option.neden));
});

test('ölçülerden kurulan bileşen yalnızca dolu ve aynı birimli değerleri kullanır; kimlik yeniden verilmez', () => {
  const measures = [{ kimlik: 'E1', etiket: 'Açık görev', olcu: cell(4, 'E1') }, { kimlik: 'E2', etiket: 'Geciken görev', olcu: cell(1, 'E2') }];
  // İki ölçü grafik için azdır; aynı ölçüler kart olarak kurulur.
  assert.throws(() => editing.buildMeasureComponentData('grafik', measures, { baslik: 'Açık iş görünümü' }),
    (error) => error instanceof editing.ReportLayoutError && /en az üç değer/u.test(error.reason));
  assert.equal(editing.buildMeasureComponentData('gosterge_karti', measures).kartlar.length, 2);
  measures.push({ kimlik: 'E4', etiket: 'Yaklaşan termin', olcu: cell(2, 'E4') });
  const chart = editing.buildMeasureComponentData('grafik', measures, { baslik: 'Açık iş görünümü' });
  assert.deepEqual(chart.seriler[0].noktalar.map((point) => point.olcu.deger), [4, 1, 2]);
  assert.throws(() => editing.buildMeasureComponentData('gosterge_karti', [...measures, { etiket: 'Pay', olcu: cell(25, 'E3', 'yuzde') }]), /aynı birimde/u);
  assert.throws(() => editing.buildMeasureComponentData('grafik', [...measures, { kimlik: 'E3', etiket: 'Pay', olcu: cell(25, 'E3', 'yuzde') }]), editing.ReportLayoutError);
  assert.throws(() => editing.materializeLayoutEntry(entry('faaliyetler:tablo.3', 0, { tur: 'olcu', olculer: ['E9'] }), { draftComponents: new Map(), measures: new Map() }), editing.ReportLayoutError);
  assert.equal(editing.nextLayoutId('faaliyetler', 'grafik', ['faaliyetler:grafik.1', 'faaliyetler:grafik.3', 'riskler:grafik.7']), 'faaliyetler:grafik.4');
  const callout = editing.materializeLayoutEntry(entry('riskler:vurgu_kutusu.2', 0, { tur: 'yonetici', nitelik: 'karar_ihtiyaci', metin: 'Bütçe onayı gerekiyor.' }), { draftComponents: new Map(), measures: new Map() });
  assert.deepEqual([callout.sahip, callout.veri.kanitlar], ['kullanici', []]);
});

test('bölüm sırası: yalnızca özel yapıda açılış ile kapanış arası yer değiştirir; belge bu kuralla doğrulanır', () => {
  const plan = (kip) => ({ yapi: { kip }, bolumler: ['yonetici_degerlendirmesi', 'faaliyetler', 'riskler', 'oncelikler', 'genel_sonuc'].map((kimlik) => ({ kimlik })) });
  assert.deepEqual(sectionPlan.reportMovableSections(plan('ozel')), ['faaliyetler', 'riskler', 'oncelikler']);
  assert.deepEqual(sectionPlan.reportMovableSections(plan('akilli')), [], 'akıllı yapıda sıra kurumsal sıradır');
  assert.deepEqual(sectionPlan.reportMovableSections({ bolumler: plan('ozel').bolumler }), [], 'yapısız planda taşıma yok');
  const ok = ['yonetici_degerlendirmesi', 'oncelikler', 'faaliyetler', 'riskler', 'genel_sonuc'];
  assert.equal(sectionPlan.reportSectionOrderValid(plan('ozel'), ok), true);
  const sparse = [...ok];
  delete sparse[2];
  assert.equal(sectionPlan.reportSectionOrderValid(plan('ozel'), sparse), false);
  assert.equal(sectionPlan.reportSectionOrderValid(plan('akilli'), ok), false);
  assert.equal(sectionPlan.reportSectionOrderValid(plan('ozel'), ['faaliyetler', 'yonetici_degerlendirmesi', 'riskler', 'oncelikler', 'genel_sonuc']), false, 'açılış yerinde kalır');
  assert.equal(sectionPlan.reportSectionOrderValid(plan('ozel'), ['yonetici_degerlendirmesi', 'faaliyetler', 'faaliyetler', 'oncelikler', 'genel_sonuc']), false, 'yinelenen bölüm');
  assert.throws(() => sectionPlan.reorderReportSectionPlan(plan('ozel'), ok, {}), (error) => error.code === 'PLAN_BINDING', 'köken bağı olmayan plan sıralanmaz');
  const sections = ['yonetici_degerlendirmesi', 'faaliyetler', 'riskler', 'genel_sonuc'];
  const document = (ids) => ({ sema: richText.RICH_TEXT_SCHEMA, bolumler: ids.map((kimlik) => ({ kimlik, bloklar: [paragraph(kimlik)] })) });
  const swapped = ['yonetici_degerlendirmesi', 'riskler', 'faaliyetler', 'genel_sonuc'];
  assert.throws(() => richText.validateRichTextDocument(document(swapped), { sectionIds: sections }), (error) => error.code === 'RICH_TEXT_SECTIONS');
  assert.deepEqual(richText.validateRichTextDocument(document(swapped), { sectionIds: sections, movableSectionIds: ['faaliyetler', 'riskler'] }).bolumler.map((value) => value.kimlik), swapped);
  assert.throws(() => richText.validateRichTextDocument(document(['faaliyetler', 'yonetici_degerlendirmesi', 'riskler', 'genel_sonuc']), { sectionIds: sections, movableSectionIds: ['faaliyetler', 'riskler'] }));
  assert.throws(() => richText.validateRichTextDocument(document(['yonetici_degerlendirmesi', 'riskler', 'riskler', 'genel_sonuc']), { sectionIds: sections, movableSectionIds: ['faaliyetler', 'riskler'] }));
});

// ---------------------------------------------------------------- Katman B: gerçek Stüdyo hattı

const TEAM = Object.freeze({ tur: 'ekip', kimlikler: ['tum_ekip'] });
const config = (gorseller = 'ayrintili') => ({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: TEAM, ayrinti: 'standart' },
  yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
  sunum: { gorseller, kapak: 'koyu', bilesenler: { bolumler: [] } }
});
const generate = (deps, body) => svc.generateStudioDraft({ deps, body: { yapilandirma: body } });
const save = (deps, state, belge) => svc.saveStudioDraft({ draftId: state.kimlik, deps, body: { surum: state.surum, incelemeSurumu: state.incelemeSurumu, belge } });
const withLayout = (view, sectionId, layout) => ({
  ...structuredClone(view.belge),
  bolumler: view.belge.bolumler.map((section) => (section.kimlik === sectionId ? { ...structuredClone(section), bilesenler: layout } : structuredClone(section)))
});
const freeOf = (state, sectionId) => state.kompozisyon.bolumler.find((section) => section.kimlik === sectionId).bloklar.filter((block) => block.icerik === 'bilesen');
async function rejectsCode(promise, kod = null) {
  await assert.rejects(promise, (error) => error.code === 'STUDIO_EDIT_INVALID' && (!kod || error.details?.kod === kod));
}
function wordParagraphs(buffer) {
  const xml = readZipEntries(buffer).get('word/document.xml').toString('utf8');
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map((match) => [...match[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((part) => part[1]).join(''));
}

test('yönetici düzeni: araya yerleştirme, dönüştürme, yeni kimlik, yönetici vurgusu; kayıt, inceleme, onay ve Word aynı kompozisyonu taşır', async () => {
  const gateway = componentGateway({ ikiParagraf: true, faaliyetBeyani: true });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    assert.equal(gateway.calls.length, 1);
    const section = view.belge.bolumler.find((value) => value.kimlik === 'faaliyetler');
    const original = freeOf(view, 'faaliyetler');
    assert.ok(original.every((block) => !Object.hasOwn(block, 'konum')), 'varsayılan düzende konum yok');
    const table = original.find((block) => block.tur === 'tablo');
    const chartId = editing.nextLayoutId('faaliyetler', 'grafik', view.duzen.kimlikler);
    const calloutId = editing.nextLayoutId('faaliyetler', 'vurgu_kutusu', view.duzen.kimlikler);
    const layout = [
      { kimlik: chartId, konum: 0, kaynak: { tur: 'taslak', bilesen: table.kimlik }, baslik: 'İş akışına göre tamamlanan', cizim: 'yatay_cubuk' },
      { kimlik: calloutId, konum: 1, kaynak: { tur: 'yonetici', nitelik: 'karar_ihtiyaci', metin: 'Saha ekibine ek kaynak kararı bu hafta verilmeli.' }, baslik: null, cizim: null },
      ...original.filter((block) => block.kimlik !== table.kimlik).map((block) => ({ kimlik: block.kimlik, konum: section.bloklar.length, kaynak: { tur: 'taslak', bilesen: block.kimlik }, baslik: null, cizim: null }))
    ];
    const claimsBefore = view.iddialar.length;
    const activity = view.iddialar.find((claim) => claim.bolum === 'faaliyetler');
    assert.ok(activity);
    const saved = await save(deps, view, withLayout(view, 'faaliyetler', layout));
    assert.equal(saved.surum, view.surum + 1, 'yerleşim maddi değişikliktir');
    const placed = freeOf(saved, 'faaliyetler');
    const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
    const { style } = await loadStudioAssets();
    const checkCount = (count) => composition.validateReportCompositionV3(saved.kompozisyon, { style, blockCounts: new Map([['faaliyetler', count]]) });
    checkCount(section.bloklar.length);
    for (const count of [NaN, -1, 2.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => checkCount(count), (error) => error.code === 'SIRA');
    assert.throws(() => checkCount(0), (error) => error.code === 'SIRA');
    assert.deepEqual(placed.map((block) => [block.kimlik, block.konum]), layout.map((value) => [value.kimlik, value.konum]));
    const chart = placed[0];
    assert.equal(chart.tur, 'grafik');
    assert.equal(chart.veri.baslik, 'İş akışına göre tamamlanan');
    assert.deepEqual(chart.veri.seriler.flatMap((series) => series.noktalar.map((point) => point.olcu)),
      table.veri.sutunlar.flatMap((column, index) => column.tur === 'olcu' ? table.veri.satirlar.map((row) => row.hucreler[index]) : []), 'değerler aynen taşınır');
    assert.equal(placed[1].sahip, 'kullanici');
    const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(reopened.iddialar.find((claim) => claim.bolum === 'faaliyetler'), activity);
    assert.equal(reopened.iddialar.length, claimsBefore, 'yalnızca yerleşim değişikliği yazar beyanlarını düşürmez');
    assert.deepEqual(reopened.belge.bolumler.find((value) => value.kimlik === 'faaliyetler').bilesenler.map((value) => value.kimlik), layout.map((value) => value.kimlik));
    assert.ok(reopened.duzen.kimlikler.includes(chartId));
    assert.ok(saved.kimlikler.includes(calloutId));
    assert.equal(saved.yerlesimDegisti, true);
    assert.equal(reopened.duzen.duzenlendi, true);

    // Silinen kimlik başka türetimle yeniden kullanılamaz; özgün tablonun kimliği yeni bir yerleşim için verilmez.
    const retired = await save(deps, reopened, withLayout(reopened, 'faaliyetler', layout.slice(1)));
    assert.ok(!freeOf(retired, 'faaliyetler').some((item) => item.kimlik === chartId));
    assert.ok(retired.kimlikler.includes(chartId));
    // Üç proje ölçüsü grafik için yeterlidir; tek ret nedeni kimliğin yeniden kullanılmasıdır.
    const projectMeasures = view.duzen.olcuKatalogu.filter((measure) => measure.olcu.tur === 'deger' && measure.olcu.kapsam?.tur === 'proje').slice(0, 3);
    assert.equal(projectMeasures.length, 3);
    const reuse = layout.map((value) => (value.kimlik === chartId ? { ...value, kaynak: { tur: 'olcu', olculer: projectMeasures.map((measure) => measure.kimlik) } } : value));
    await rejectsCode(save(deps, retired, withLayout(reopened, 'faaliyetler', reuse)), 'STUDIO_EDIT_LAYOUT_ID');
    const restored = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: retired.surum, geriYukle: saved.surum } });
    // Liste içine konum ve izin dışı tür reddedilir; taslak değişmez.
    const listed = { ...structuredClone(reopened.belge.bolumler.find((value) => value.kimlik === 'faaliyetler')) };
    listed.bloklar = [paragraph('Giriş.'), item('madde', 'Bir'), item('madde', 'İki')];
    listed.bilesenler = [{ ...layout[1], konum: 2 }];
    await rejectsCode(save(deps, restored, { ...reopened.belge, bolumler: reopened.belge.bolumler.map((value) => (value.kimlik === 'faaliyetler' ? listed : value)) }), 'RICH_TEXT_LAYOUT');
    const unchanged = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(unchanged.surum, restored.surum);

    // İnceleme, onay ve Word: Word anlatıyı konumdan böler, numaralar ve bileşen sayısı kompozisyonla aynıdır.
    const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: unchanged.surum, incelemeSurumu: unchanged.incelemeSurumu,
      inceleme: unchanged.belge.bolumler.filter((value) => value.bloklar.length).map((value) => ({ bolum: value.kimlik, incelendi: true }))
    } });
    const issues = (unchanged.sorunluIddialar ?? []).filter((issue) => issue.durum !== 'korundu');
    const decided = issues.length
      ? await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, sorunKararlari: issues.map((issue) => ({ kimlik: issue.kimlik, korundu: true })) } })
      : reviewed;
    const approved = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: decided.surum, incelemeSurumu: decided.incelemeSurumu, beyan: true } });
    assert.equal(approved.durum, 'onaylandi');
    const exported = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
    const texts = wordParagraphs(exported.buffer);
    const narrative = section.bloklar.map(richText.richTextBlockText);
    const first = texts.indexOf(narrative[0]);
    const number = composition.reportCompositionCaptions(unchanged.kompozisyon).get(chartId).numara;
    const caption = texts.indexOf(`Şekil ${number}: İş akışına göre tamamlanan`);
    const callout = texts.findIndex((text) => text.includes('Saha ekibine ek kaynak kararı') && text.endsWith('(Yönetici notu)'));
    assert.ok(caption >= 0 && first >= 0 && caption < first, 'konum 0: grafik ilk paragraftan önce');
    assert.equal(narrative.length, 2);
    assert.ok(callout > first && callout < texts.indexOf(narrative[1]), 'konum 1: vurgu birinci paragraftan sonra');
    const props = readDocxStringProperties(readZipEntries(exported.buffer).get('docProps/custom.xml').toString('utf8'));
    assert.equal(Number(props.get('BilginBilesenSayisi')), approved.kompozisyon?.bolumler
      ? approved.kompozisyon.bolumler.flatMap((value) => value.bloklar).filter((block) => block.icerik === 'bilesen').length
      : (await svc.readStudioDraft({ draftId: view.kimlik, deps })).kompozisyon.bolumler.flatMap((value) => value.bloklar).filter((block) => block.icerik === 'bilesen').length);
    assert.equal(gateway.calls.length, 1, 'düzenleme ve dışa aktarma model çağırmaz');
  });
});

test('bölümler arası taşıma yeni kimlik alır; düzen ancak bileşenli taslakta kabul edilir', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    const source = freeOf(view, 'one_cikan_gelismeler').find((block) => block.tur === 'grafik');
    const target = view.belge.bolumler.find((value) => value.kimlik === 'faaliyetler');
    const movedId = editing.nextLayoutId('faaliyetler', 'grafik', view.duzen.kimlikler);
    const belge = structuredClone(view.belge);
    for (const value of belge.bolumler) {
      if (value.kimlik === 'one_cikan_gelismeler') value.bilesenler = freeOf(view, 'one_cikan_gelismeler').filter((block) => block.kimlik !== source.kimlik)
        .map((block) => ({ kimlik: block.kimlik, konum: value.bloklar.length, kaynak: { tur: 'taslak', bilesen: block.kimlik } }));
      if (value.kimlik === 'faaliyetler') value.bilesenler = [
        ...freeOf(view, 'faaliyetler').map((block) => ({ kimlik: block.kimlik, konum: target.bloklar.length, kaynak: { tur: 'taslak', bilesen: block.kimlik } })),
        { kimlik: movedId, konum: target.bloklar.length, kaynak: { tur: 'taslak', bilesen: source.kimlik } }
      ];
    }
    const duplicate = structuredClone(belge);
    delete duplicate.bolumler.find((item) => item.kimlik === 'one_cikan_gelismeler').bilesenler;
    await rejectsCode(save(deps, view, duplicate), 'RICH_TEXT_LAYOUT');
    const saved = await save(deps, view, belge);
    assert.ok(freeOf(saved, 'faaliyetler').some((block) => block.kimlik === movedId));
    assert.ok(!freeOf(saved, 'one_cikan_gelismeler').some((block) => block.kimlik === source.kimlik));
    // Aynı kimlikle taşımak (bölüm değişse de kimliği korumak) reddedilir: kimlik bölüme aittir.
    const sameId = structuredClone(belge);
    sameId.bolumler.find((value) => value.kimlik === 'faaliyetler').bilesenler.at(-1).kimlik = source.kimlik;
    await assert.rejects(save(deps, saved, sameId));
  });
  await withStudioStack({}, async ({ deps }) => {
    const legacy = await generate(deps, { ...config(), sunum: { gorseller: 'ayrintili', kapak: 'koyu' } });
    assert.equal(legacy.duzen, undefined);
    const belge = structuredClone(legacy.belge);
    belge.bolumler[0].bilesenler = [];
    await rejectsCode(save(deps, legacy, belge));
  });
});

test('özel yapıda bölüm sırası: kayıt maddi değişikliktir; kompozisyon, onay ve Word aynı sırayı taşır; sabit bölümler taşınamaz', async () => {
  const gateway = componentGateway({ faaliyetBeyani: true });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, { ...config(), yapi: { kip: 'ozel', yaklasim: 'faaliyet', bolumler: CANONICAL.map((kimlik) => ({ kimlik })) } });
    const ids = view.belge.bolumler.map((value) => value.kimlik);
    assert.ok(view.tasinabilirBolumler.length >= 2 && view.tasinabilirBolumler.every((id) => CANONICAL.slice(1, -1).includes(id)), 'açılış ve kapanış dışındaki bölümler taşınabilir');
    assert.deepEqual([ids[0], ids.at(-1)], [CANONICAL[0], CANONICAL.at(-1)]);
    assert.ok(view.tasinabilirBolumler.includes(ids[1]) && view.tasinabilirBolumler.includes(ids[2]));
    const [a, b] = [ids[1], ids[2]];
    const reordered = structuredClone(view.belge);
    [reordered.bolumler[1], reordered.bolumler[2]] = [reordered.bolumler[2], reordered.bolumler[1]];
    const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
    const { validateExecutiveReportTemplate } = await import('../src/server/ai/report/reportDocx.js');
    const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
    const assets = await loadStudioAssets();
    const parts = readZipEntries(assets.template);
    let xml = parts.get('word/document.xml').toString('utf8');
    for (const id of [a, b]) {
      const title = assets.style.yapi.bolumler.find((item) => item.kimlik === id).baslik;
      const at = xml.indexOf('</w:p>', xml.indexOf(title));
      assert.ok(xml.includes(title) && at > 0);
      xml = xml.slice(0, at) + (id === a ? '<w:bookmarkStart w:id="030" w:name="Bolumler"/>' : '<w:bookmarkEnd w:id="30"/>') + xml.slice(at);
    }
    parts.set('word/document.xml', Buffer.from(xml));
    const template = writeOoxmlPackage([...parts]);
    const marked = { ...assets, template, ...validateExecutiveReportTemplate(template, assets.style) };
    assert.deepEqual(marked.templateLayout.headingPairs, [[a, b]]);
    const bound = { ...deps, loadAssets: async () => marked };
    await rejectsCode(save(bound, view, reordered), 'STUDIO_EDIT_SECTION_ORDER');
    assert.equal((await svc.readStudioDraft({ draftId: view.kimlik, deps: bound })).surum, view.surum);
    const saved = await save(deps, view, reordered);
    assert.equal(saved.surum, view.surum + 1, 'bölüm sırası maddi değişikliktir');
    assert.match(saved.yapiDuzeniNotu ?? '', /Bölüm düzeni yönetici tarafından belirlenmiştir/u);
    const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(reopened.belge.bolumler.map((value) => value.kimlik).slice(0, 3), [ids[0], b, a]);
    const order = reopened.kompozisyon.bolumler.map((value) => value.kimlik);
    assert.deepEqual(order.filter((id) => ids.includes(id)), reordered.bolumler.map(({ kimlik }) => kimlik), 'kompozisyon yönetici sırasını izler');
    const moved = view.iddialar.find((claim) => [a, b].includes(claim.bolum));
    assert.ok(moved);
    assert.deepEqual(reopened.iddialar.find((claim) => claim.bolum === moved.bolum), moved);
    assert.equal(reopened.iddialar.length, view.iddialar.length, 'yalnızca sıra değişikliği yazar beyanlarını düşürmez');
    // Açılış ve kapanış yerinde kalır.
    const opening = structuredClone(reopened.belge);
    [opening.bolumler[0], opening.bolumler[1]] = [opening.bolumler[1], opening.bolumler[0]];
    await rejectsCode(save(deps, reopened, opening), 'RICH_TEXT_SECTIONS');
    const closing = structuredClone(reopened.belge);
    const last = closing.bolumler.length - 1;
    [closing.bolumler[last - 1], closing.bolumler[last]] = [closing.bolumler[last], closing.bolumler[last - 1]];
    await rejectsCode(save(deps, reopened, closing), 'RICH_TEXT_SECTIONS');

    const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: reopened.surum, incelemeSurumu: reopened.incelemeSurumu,
      inceleme: reopened.belge.bolumler.filter((value) => value.bloklar.length).map((value) => ({ bolum: value.kimlik, incelendi: true }))
    } });
    const issues = (reopened.sorunluIddialar ?? []).filter((issue) => issue.durum !== 'korundu');
    const decided = issues.length
      ? await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, sorunKararlari: issues.map((issue) => ({ kimlik: issue.kimlik, korundu: true })) } })
      : reviewed;
    const approved = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: decided.surum, incelemeSurumu: decided.incelemeSurumu, beyan: true } });
    assert.equal(approved.durum, 'onaylandi');
    const exported = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
    const texts = wordParagraphs(exported.buffer);
    const heading = (id) => texts.findIndex((text) => text === view.bolumler.find((value) => value.kimlik === id).baslik);
    assert.ok(heading(b) > 0 && heading(a) > heading(b), 'Word başlıkları yönetici sırasıyla yazılır');
    // Sıra değişince onay düşer.
    const back = structuredClone((await svc.readStudioDraft({ draftId: view.kimlik, deps })).belge);
    [back.bolumler[1], back.bolumler[2]] = [back.bolumler[2], back.bolumler[1]];
    const current = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const restored = await save(deps, current, back);
    assert.equal(restored.onay, null, 'sıra değişikliği onayı düşürür');
    const reviews = (state) => [a, b, ids[0]].map((id) => state.bolumler.find(({ kimlik }) => kimlik === id).incelendi);
    assert.deepEqual(reviews(current), [true, true, true]);
    assert.deepEqual(reviews(restored), [true, true, true], 'yalnızca yeri değişen bölüm yeniden incelenmez');
    assert.deepEqual(restored.revizyonlar.at(-1).bolumler.sort(), [a, b].sort(), 'geçmiş, yeri değişen bölümleri gösterir');
    assert.equal(gateway.calls.length, 1, 'sıralama ve dışa aktarma model çağırmaz');
  });
  await withStudioStack({ gateway: componentGateway() }, async ({ deps }) => {
    const smart = await generate(deps, { ...config(), yapi: { kip: 'akilli', yaklasim: 'faaliyet' } });
    assert.equal(smart.yapi.kip, 'akilli');
    assert.equal(smart.tasinabilirBolumler, undefined, 'akıllı yapıda taşınabilir bölüm yok');
    const reordered = structuredClone(smart.belge);
    [reordered.bolumler[1], reordered.bolumler[2]] = [reordered.bolumler[2], reordered.bolumler[1]];
    await rejectsCode(save(deps, smart, reordered), 'RICH_TEXT_SECTIONS');
  });
});


test('yönetici notu kayıt ve yeniden açma sonrası düzenlenir, emekli kimlik yalnızca revizyonla döner', async () => {
  await withStudioStack({ gateway: componentGateway() }, async ({ deps }) => {
    const view = await generate(deps, config());
    const id = 'faaliyetler:vurgu_kutusu.1';
    const note = entry(id, 0, { tur: 'yonetici', nitelik: 'bilgi', metin: 'İlk not.' });
    const first = await save(deps, view, withLayout(view, 'faaliyetler', [note]));
    const read = () => svc.readStudioDraft({ draftId: view.kimlik, deps });
    const opened = await read();
    note.kaynak = { tur: 'yonetici', nitelik: 'risk', metin: 'İkinci değerlendirme.' };
    const second = entry(editing.nextLayoutId('faaliyetler', 'vurgu_kutusu', first.kimlikler), 1, { ...note.kaynak, metin: 'Ek not.' });
    const edited = await save(deps, opened, withLayout(opened, 'faaliyetler', [note, second]));
    assert.deepEqual(freeOf(await read(), 'faaliyetler').map(({ veri }) => veri.metin), ['İkinci değerlendirme.', 'Ek not.']);
    const retired = await save(deps, edited, withLayout(opened, 'faaliyetler', [second]));
    assert.equal(editing.nextLayoutId('faaliyetler', 'vurgu_kutusu', retired.kimlikler), 'faaliyetler:vurgu_kutusu.3');
    await rejectsCode(save(deps, retired, withLayout(opened, 'faaliyetler', [note])), 'STUDIO_EDIT_LAYOUT_ID');
    await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: retired.surum, geriYukle: first.surum } });
    assert.equal(freeOf(await read(), 'faaliyetler')[0].veri.metin, 'İlk not.');
  });
});

test('boş bölüm, gerçek son başlık, görünmez karakter ve toplam yazı sınırı kayıttan önce reddedilir', () => {
  const validate = (bloklar, bilesenler) => richText.validateRichTextDocument({
    sema: richText.RICH_TEXT_SCHEMA, bolumler: [{ kimlik: 'riskler', bloklar, bilesenler }]
  }, { sectionIds: ['riskler'] });
  const heading = (i, pos) => entry('riskler:alt_baslik.' + i, pos);
  const note = (metin) => entry('riskler:vurgu_kutusu.1', 0, { tur: 'yonetici', nitelik: 'bilgi', metin });
  const blocks = [paragraph('A'), paragraph('B')];
  validate(blocks, [heading(1, 0), heading(2, 1)]);
  const titled = [item('alt_baslik', 'İzleme'), paragraph('A')];
  assert.throws(() => validate(titled, [heading(1, 0), note('Not')].map((value, i) => ({ ...value, konum: i }))), richText.RichTextError);
  assert.throws(() => validate(titled, [heading(1, 1)]), richText.RichTextError);
  validate(titled, [heading(1, 0), note('Not')]);
  validate(blocks, [heading(1, 2), entry('riskler:tablo.1', 2)]);
  for (const layout of [[heading(1, 2)], [heading(1, 0), heading(2, 0)], [note('Bir\nİki')], [note('Plan ☀️')],
    [{ ...entry('riskler:tablo.1', 0), baslik: 'Plan ☀️' }]]) assert.throws(() => validate(blocks, layout), richText.RichTextError);
  assert.throws(() => validate([], [note('İş')]), richText.RichTextError);
  const full = Array.from({ length: 15 }, () => paragraph('ş'.repeat(4000)));
  validate(full, []);
  assert.throws(() => validate(full, [note('İş')]), (error) => error.code === 'RICH_TEXT_LIMIT');
  assert.throws(() => editing.nextLayoutId('riskler', 'tablo', ['riskler:tablo.99']), editing.ReportLayoutError);
  assert.throws(() => editing.placeLayoutEntry([note('A'), note('B')], note('A').kimlik, 0), editing.ReportLayoutError);
});

test('katalog sınırı, on iki ölçü, karma dönem ve kapsam, eksik kart ve boş etiket korunur', () => {
  const kanitlar = Array.from({ length: 61 }, (_, i) => ({
    id: 'E' + (i + 1), tur: 'olcu', olcu: 'tamamlanan', kapsam: ['P' + i], tamlik: 'complete', deger: i,
    donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }
  }));
  kanitlar[1].donem = { baslangic: '2026-10-26', bitis: '2026-11-01' };
  const pkg = { kanitlar, istek: { donem: kanitlar[0].donem } };
  const catalog = editing.reportMeasureCatalog(pkg);
  assert.equal(catalog.length, 60);
  assert.equal(editing.reportMeasureCatalog({ ...pkg, kanitlar: kanitlar.slice(1) }).at(-1).kimlik, 'E61');
  assert.equal(editing.buildMeasureComponentData('tablo', catalog.slice(0, 12)).satirlar.length, 12);
  assert.throws(() => editing.buildMeasureComponentData('tablo', catalog.slice(0, 13)), editing.ReportLayoutError);
  assert.throws(() => editing.buildMeasureComponentData('grafik', catalog.slice(0, 2)), editing.ReportLayoutError);
  const table = { kimlik: 'faaliyetler:tablo.1', tur: 'tablo', sahip: 'sunucu', kaynaklar: ['E1', 'E2'],
    veri: editing.buildMeasureComponentData('tablo', catalog.slice(0, 2)) };
  const options = () => editing.componentConversionOptions(table, composition.conversionEvidenceCheck(pkg));
  assert.ok(options().filter(({ tur }) => tur === 'grafik').every(({ uygun }) => !uygun));
  table.veri.satirlar[0].hucreler[0] = { tur: 'bos' };
  composition.validateReportComponent({ ...table, icerik: 'bilesen', sira: 1 }, { bolum: { kimlik: 'faaliyetler' }, generated: true, deriveRefs: true });
  assert.match(options().find(({ tur }) => tur === 'grafik').neden, /etiket gerekli/u);
  assert.equal(options().find(({ tur }) => tur === 'gosterge_karti').uygun, false);
  assert.equal(options().find(({ tur }) => tur === 'tablo').uygun, true);
  const cards = { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'A', olcu: { tur: 'bos' } }, { etiket: 'B', olcu: cell(0, 'E1') }] } };
  // Tek bilinen değer grafik için azdır; üç bilinen değerle eksik kart sıfıra dönmeden grafiğe taşınır.
  assert.throws(() => editing.convertComponentData(cards, 'grafik'), (error) => error instanceof editing.ReportLayoutError && /en az üç değer/u.test(error.reason));
  cards.veri.kartlar.push({ etiket: 'C', olcu: cell(2, 'E3') }, { etiket: 'D', olcu: cell(3, 'E4') });
  const converted = editing.convertComponentData(cards, 'grafik');
  assert.deepEqual(converted.seriler[0].noktalar.map((p) => p.olcu), [{ tur: 'bos' }, cell(0, 'E1'), cell(2, 'E3'), cell(3, 'E4')]);
  assert.throws(() => editing.convertComponentData(cards, 'tablo'), editing.ReportLayoutError);
  const note = composition.reportComponentSourceNote(table, new Set(), null, { baslik: 'Not', kaynak: { tur: 'olcu' } });
  assert.match(note, /^Ölçüm dönemi: 2–8 Kasım 2026, 26 Ekim – 1 Kasım 2026\.$/u);
});

test('sıra önbelleği doluyken isabet aynı planı döndürür', async () => {
  const { bindReportPlan } = await import('../src/domain/ai/report/reportProvenance.js');
  const pkg = {};
  const plan = bindReportPlan({ yapi: { kip: 'ozel' }, bolumler: CANONICAL.map((kimlik) => ({ kimlik })) }, pkg);
  const orders = (ids) => ids.length ? ids.flatMap((id) => orders(ids.filter((key) => key !== id)).map((rest) => [id, ...rest])) : [[]];
  const keys = orders(CANONICAL.slice(1, -1)).slice(1, 17).map((ids) => [CANONICAL[0], ...ids, CANONICAL.at(-1)]);
  const plans = keys.map((ids) => sectionPlan.reorderReportSectionPlan(plan, ids, pkg));
  assert.equal(sectionPlan.reorderReportSectionPlan(plan, keys[15], pkg), plans[15]);
});

test('Tek serbest alt başlık anlatıdan önce ve iki paragraf arasında kaydedilir, en sonda reddedilir', async () => {
  await withStudioStack({ gateway: componentGateway({ ikiParagraf: true }) }, async ({ deps }) => {
    const view = await generate(deps, config());
    const heading = freeOf(view, 'faaliyetler').find(({ tur }) => tur === 'alt_baslik');
    const place = (konum) => withLayout(view, 'faaliyetler', [entry(heading.kimlik, konum)]);
    const first = await save(deps, view, place(0));
    const between = await save(deps, first, place(1));
    const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
    const { style } = await loadStudioAssets();
    const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
    const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
    const { entry: stored } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const direct = (blocks, konum) => composition.composeReportDraft({
      draftId: view.kimlik, style, plan: stored.plan, evidencePackage: stored.evidencePackage, presentation: view.sunum,
      digests: { kanit: stored.kanitOzeti, tercih: view.kompozisyon.rapor.tercih_ozeti },
      draft: { ...stored.draft, bolumler: stored.draft.bolumler.map((section) => section.kimlik !== 'faaliyetler' ? section
        : { ...section, paragraflar: richText.richTextBlocksToDraftParagraphs(blocks), bilesenler: [{ ...heading, konum }] }) }
    });
    const list = [item('numara', 'A'), item('numara', 'B')];
    direct(list, 0);
    assert.throws(() => direct(list, 1), { code: 'SIRA' });
    const tail = [item('alt_baslik', 'Başlık'), paragraph('Gövde')];
    direct([paragraph('Giriş'), ...tail], 0);
    assert.throws(() => direct([paragraph('\u200b'), ...tail], 0), { code: 'SIRA' });
    const validate = (count) => composition.validateReportCompositionV3(between.kompozisyon, {
      style, blockCounts: count === undefined ? null : new Map([['faaliyetler', count]])
    });
    validate(2);
    assert.throws(() => validate(), (error) => error.code === 'SIRA' && error.path.endsWith('.konum'));
    assert.throws(() => validate(0), (error) => error.code === 'SIRA');
    assert.throws(() => validate(1), (error) => error.code === 'BLOK');
    await rejectsCode(save(deps, between, place(2)), 'RICH_TEXT_LAYOUT');
    const opened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(opened.surum, between.surum);
    assert.equal(freeOf(opened, 'faaliyetler')[0].konum, 1);
  });
});

test('boş bölümde örtük veya açık bileşen görünmez, özgün kaynak başka bölümde kullanılabilir', () => {
  const original = { kimlik: 'riskler:tablo.1' };
  const empty = { kimlik: 'riskler', bloklar: [] };
  assert.deepEqual(editing.effectiveLayout(empty, [original]), []);
  assert.deepEqual(editing.effectiveLayout({ ...empty, bilesenler: [] }, [original]), []);
  const restored = { ...empty, bloklar: [paragraph('Riskler')] };
  assert.equal(editing.effectiveLayout(restored, [original])[0].kimlik, original.kimlik);
  assert.deepEqual(editing.effectiveLayout({ ...restored, bilesenler: [] }, [original]), []);
  const other = { kimlik: 'faaliyetler', bloklar: [paragraph('Saha')], bilesenler: [
    entry('faaliyetler:tablo.1', 1, { tur: 'taslak', bilesen: original.kimlik })
  ] };
  const check = (section) => richText.validateRichTextDocument({ sema: richText.RICH_TEXT_SCHEMA, bolumler: [section, other] },
    { sectionIds: ['riskler', 'faaliyetler'], originals: new Map([['riskler', [original]]]) });
  check(empty);
  assert.throws(() => check(restored), richText.RichTextError);
});

test('başlık geri eklenirken ve taşınırken boşta kalan veya bitişik başlık adımı atlanır', () => {
  const a = entry('riskler:alt_baslik.1', 0);
  const b = entry('riskler:alt_baslik.2', 1);
  const blocks = ['A', 'B', 'C'].map(paragraph);
  const placed = editing.insertLayoutEntry([], a, blocks, null);
  assert.equal(placed[0].konum, 2);
  assert.deepEqual(editing.stepLayoutEntry([a, b], a.kimlik, 1, blocks).map((item) => item.konum), [1, 2]);
  assert.deepEqual(editing.layoutAfterNarrativeReplace([a, b], blocks.slice(0, 2)).map((item) => item.konum), [0, 1]);
  assert.ok(!richText.layoutHeadingsValid(editing.layoutAfterNarrativeReplace([a, b], blocks.slice(0, 1)), [paragraph('A')]));
});

test('kart dönüşümünde ölçü adı, dönem, proje ve dayanak korunur, sığmayan grafik reddedilir', () => {
  const points = ['P01', 'P02', 'P03'].map((etiket, i) => ({ etiket, olcu: { ...cell(i, 'E' + (i + 1)), kapsam: { tur: 'proje', kimlik: etiket } } }));
  const chart = { tur: 'grafik', veri: { seriler: [{ ad: 'Geciken', noktalar: points }], cizim: 'cubuk', birim: 'adet' } };
  const table = { tur: 'tablo', veri: editing.convertComponentData(chart, 'tablo') };
  const titled = { ...table, veri: { ...table.veri, baslik: 'Görevler' } };
  assert.deepEqual(editing.convertComponentData(titled, 'gosterge_karti').kartlar.map((c) => c.etiket),
    ['Görevler · Geciken · P01', 'Görevler · Geciken · P02', 'Görevler · Geciken · P03']);
  for (const component of [chart, table]) {
    const cards = editing.convertComponentData(component, 'gosterge_karti');
    assert.deepEqual(cards.kartlar.map((c) => c.etiket), ['Geciken · P01', 'Geciken · P02', 'Geciken · P03']);
    for (const card of cards.kartlar) card.etiket = 'Geciken';
    const source = { tur: 'gosterge_karti', veri: cards };
    const rows = editing.convertComponentData(source, 'tablo').satirlar;
    const data = editing.convertComponentData(source, 'grafik').seriler[0].noktalar;
    points.forEach(({ olcu }, i) => {
      assert.ok(rows[i].hucreler[0].metin.includes(composition.reportMeasureNote(olcu)));
      assert.equal(data[i].etiket, rows[i].hucreler[0].metin);
      assert.deepEqual(data[i].olcu, olcu);
    });
    cards.kartlar[0].etiket = 'A'.repeat(40);
    assert.throws(() => editing.convertComponentData(source, 'grafik'), editing.ReportLayoutError);
  }
});

test('katalog tek projeli ekip toplamını, kısmi sayımı, önceki dönemi ve çakışan proje adını ayırır', () => {
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const item = { tur: 'olcu', olcu: 'tamamlanan', kapsam: ['P01'], tamlik: 'partial', deger: 3, donem };
  const catalog = editing.reportMeasureCatalog({ istek: { donem, karsilastirma: 'onceki_donem' }, kanitlar: [
    { ...item, id: 'E1', ekip: 'Saha' },
    { ...item, id: 'E2', kapsam: ['Proje'.repeat(12)], donem: { baslangic: '2026-10-26', bitis: '2026-11-01' } },
    { tur: 'gorev', id: 'E3', proje: 'P01', proje_adi: 'Değer' },
    { ...item, id: 'E4', deger: null, tamlik: 'unavailable', donem: { baslangic: '2026-10-26', bitis: '2026-11-01' } }
  ] });
  assert.equal(catalog[0].olcu.kapsam.tur, 'rapor');
  assert.ok(catalog[0].kismi);
  assert.doesNotMatch(catalog[0].etiket, /P01/u);
  assert.match(catalog[1].etiket, /önceki dönem/u);
  assert.deepEqual(catalog[2].olcu, { tur: 'bos' });
  assert.match(catalog[2].etiket, /önceki dönem · P01/u);
  assert.notEqual(editing.buildMeasureComponentData('tablo', catalog.slice(0, 2)).sutunlar[1].baslik, 'Değer');
  // Tek ölçü grafik için azdır; seri adı üç ölçülü grafikte de proje adıyla çakışmaz.
  assert.throws(() => editing.buildMeasureComponentData('grafik', catalog.slice(0, 1)), (error) => /en az üç değer/u.test(error.reason));
  const wide = editing.reportMeasureCatalog({ istek: { donem }, kanitlar: [
    { tur: 'gorev', id: 'E3', proje: 'P01', proje_adi: 'Değer' },
    ...['P01', 'P02', 'P03'].map((code, i) => ({ ...item, id: 'E' + (i + 5), kapsam: [code], deger: i + 1 }))
  ] });
  assert.notEqual(editing.buildMeasureComponentData('grafik', wide).seriler[0].ad, 'Değer');
});

test('isteğe bağlı bölümün kaldırılması ve özgün bileşenlerin geri eklenmesi kayıtta korunur', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    const id = 'oncelikler';
    const originals = freeOf(view, id);
    assert.ok(originals.length > 0);
    const empty = withLayout(view, id, undefined);
    empty.bolumler.find((section) => section.kimlik === id).bloklar = [];
    const cleared = await save(deps, view, empty);
    assert.ok(!cleared.kompozisyon.bolumler.some((item) => item.kimlik === id));
    const read = () => svc.readStudioDraft({ draftId: view.kimlik, deps });
    const omitted = await read();
    assert.ok(omitted.duzen.taslakBilesenleri.some((item) => item.bolum === id));
    const restored = await save(deps, omitted, withLayout(view, id, [entry(originals[0].kimlik, 0)]));
    assert.equal(freeOf(restored, id).length, 1);
    empty.bolumler.find((section) => section.kimlik === id).bilesenler = [];
    const removed = await save(deps, restored, empty);
    assert.ok(!removed.kompozisyon.bolumler.some((item) => item.kimlik === id));
    const narrative = await save(deps, removed, withLayout(view, id, []));
    assert.deepEqual(freeOf(narrative, id), []);
    assert.equal(gateway.calls.length, 1);
  });
});

test('katalog dönem ve kapsamı birlikte doğrular, özel aralık ve proje ekseni dönüşümde korunur', () => {
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const prior = { baslangic: '2025-11-03', bitis: '2025-11-09' };
  const item = { tur: 'olcu', olcu: 'tamamlanan', kapsam: ['P1'], tamlik: 'complete', deger: 3, donem };
  const pkg = { istek: { donem, karsilastirma: 'ozel_donem', karsilastirma_donemi: prior }, kanitlar: [
    { ...item, id: 'E1' }, { ...item, id: 'E2', donem: prior }, { ...item, id: 'E3', kapsam: ['P2'] },
    { ...item, id: 'E4', olcu: 'acik', ekip: 'Saha', kapsam: ['P1', 'P2'] },
    { tur: 'gorev', id: 'E5', proje: 'P1', proje_adi: 'Değer' },
    { ...item, id: 'E6', kapsam: ['P3'] }
  ] };
  const catalog = editing.reportMeasureCatalog(pkg);
  const [current, previous, other, open, third] = catalog;
  const chart = (...entries) => editing.buildMeasureComponentData('grafik', entries);
  assert.match(previous.etiket, /özel dönem/u);
  // İki dönemin karşılaştırması grafik değil, önceki dönemli karttır; az veri kuralı ölçü katalogunda da geçerlidir.
  assert.throws(() => chart(current, previous), /en az üç değer/u);
  assert.equal(editing.buildMeasureComponentData('tablo', [previous]).satirlar[0].hucreler[0].metin, previous.etiket);
  assert.equal(chart(current, other, third).seriler[0].noktalar.length, 3);
  assert.throws(() => chart(open, previous), /dönem ve kapsam/u);
  const measures = new Map(catalog.map((value) => [value.kimlik, value]));
  assert.throws(() => editing.materializeLayoutEntry(entry('riskler:grafik.1', 1, { tur: 'olcu', olculer: ['E4', 'E2'] }), { measures }), /dönem ve kapsam/u);
  const cards = { kimlik: 'riskler:gosterge_karti.1', tur: 'gosterge_karti', sahip: 'sunucu', kaynaklar: ['E4', 'E1', 'E3'],
    veri: { kartlar: [{ etiket: 'Açık', olcu: open.olcu }, { etiket: 'İlk proje', olcu: current.olcu }, { etiket: 'İkinci proje', olcu: other.olcu }] } };
  const check = composition.conversionEvidenceCheck(pkg);
  assert.equal(editing.componentConversionOptions(cards, check, current.eksen).find((choice) => choice.tur === 'grafik').uygun, false);
  cards.veri.kartlar[0] = { etiket: 'Üçüncü proje', olcu: third.olcu };
  cards.kaynaklar[0] = third.kimlik;
  const options = editing.componentConversionOptions(cards, check, current.eksen);
  for (const tur of ['tablo', 'grafik']) {
    const { veri } = editing.materializeLayoutEntry(entry('riskler:' + tur + '.1', 0, { tur: 'taslak', bilesen: cards.kimlik }),
      { measures, draftComponents: new Map([[cards.kimlik, cards]]) });
    assert.ok(options.find((choice) => choice.tur === tur).uygun);
    assert.ok(!check(cards, tur, veri));
    assert.notEqual(tur === 'grafik' ? veri.seriler[0].ad : veri.sutunlar[1].baslik, 'Değer');
  }
});

test('boş numara ayırıcısı içerik sayılmaz, yalnız açık düzende bitişik alt başlık reddedilir', () => {
  const blocks = [item('numara', 'A'), { tur: 'paragraf', parcalar: [] }, item('numara', 'B')];
  const a = entry('riskler:alt_baslik.1', 1);
  const b = entry('riskler:alt_baslik.2', 2);
  assert.equal(richText.layoutHeadingsValid([a, b], blocks), false);
  assert.equal(richText.layoutHeadingsValid([a, entry('riskler:tablo.1', 2), b], blocks), true);
  const originals = new Map([['riskler', [a, entry('riskler:tablo.1', 1)]]]);
  const validate = (bilesenler) => richText.validateRichTextDocument({ sema: richText.RICH_TEXT_SCHEMA,
    bolumler: [{ kimlik: 'riskler', bloklar: [paragraph('A'), item('alt_baslik', 'Risk')], bilesenler }] },
  { sectionIds: ['riskler'], originals });
  assert.equal(validate().bolumler[0].bilesenler, undefined);
  assert.deepEqual(validate([]).bolumler[0].bilesenler, []);
  assert.throws(() => validate(originals.get('riskler').map((value) => ({ ...value, konum: 2 }))), richText.RichTextError);
});

test('açık bırakma sınırında başlık yer bulamazsa başka paragrafa taşınmaz', () => {
  const blocks = [paragraph('A'), item('alt_baslik', 'Risk'), paragraph('B')];
  const heading = entry('riskler:alt_baslik.1', 0);
  assert.equal(editing.insertLayoutEntry([], heading, blocks, 3), null);
  assert.deepEqual(editing.insertLayoutEntry([], heading, blocks), [heading]);
  const table = entry('riskler:tablo.1', 3);
  assert.deepEqual(editing.insertLayoutEntry([table], heading, blocks, 3), [{ ...heading, konum: 3 }, table]);
});

test('uzun proje kodu, kısmi satır ve özgün başlık dönüşümde kaybolmaz', () => {
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const codes = ['A', 'B', 'C'].map((end) => 'PROJE-'.repeat(8) + end);
  const catalog = editing.reportMeasureCatalog({ istek: { donem }, kanitlar: codes.map((code, i) => ({
    tur: 'olcu', id: 'E' + (i + 1), olcu: 'tamamlanan', kapsam: [code], donem, deger: i, tamlik: i ? 'complete' : 'partial'
  })) });
  const kaynak = { tur: 'olcu', olculer: ['E1', 'E2', 'E3'] };
  for (const tur of ['tablo', 'grafik']) {
    const veri = editing.buildMeasureComponentData(tur, catalog);
    const note = composition.reportComponentSourceNote({ tur, veri, kaynaklar: kaynak.olculer }, new Set(['E1']), null, { kaynak });
    const labels = tur === 'tablo' ? veri.satirlar.map((row) => row.hucreler[0].metin) : veri.seriler[0].noktalar.map((point) => point.etiket);
    codes.forEach((code, i) => assert.ok(tur === 'tablo' ? labels[i].includes(code) : note.includes(labels[i] + ' → ' + code)));
    assert.ok(note.includes(labels[0] + ' · ' + codes[0]));
    assert.ok(!note.includes(labels[1] + ' · ' + codes[1]));
    assert.throws(() => editing.convertComponentData({ tur, veri: { ...veri, baslik: 'A'.repeat(60) } }, 'gosterge_karti'), /sığmıyor/u);
  }
  const chart = { tur: 'grafik', veri: { baslik: 'Tamamlanan görevler', seriler: [{ ad: 'Sayı', noktalar: [{ etiket: 'P1', olcu: cell(0, 'E1') }] }] } };
  assert.deepEqual(editing.convertComponentData(chart, 'gosterge_karti').kartlar, [{ etiket: 'Tamamlanan görevler · Sayı · P1', olcu: cell(0, 'E1') }]);
});

test('kartın üretilen dönem etiketi başka projeyle çakışınca dayanakla ayrılır', () => {
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const pkg = { istek: { donem }, kanitlar: ['P1', 'P3', 'P4'].map((code, i) => ({ id: 'E' + (i ? i + 2 : 1), tur: 'olcu', olcu: 'tamamlanan', kapsam: [code], tamlik: 'complete', deger: 3 + i, donem })) };
  const measures = editing.reportMeasureCatalog(pkg).map((value) => value.olcu);
  const olcu = measures[0];
  // Grafiğe dönüşüm üç değer ister; çakışma ilk kartın üretilen etiketindedir.
  const cards = { kimlik: 'riskler:gosterge_karti.1', tur: 'gosterge_karti', sahip: 'sunucu', kaynaklar: ['E1', 'E3', 'E4'],
    veri: { kartlar: measures.map((value) => ({ etiket: 'Sayı', olcu: value })) } };
  const collision = 'Sayı · ' + composition.reportMeasureNote(olcu);
  pkg.kanitlar.push({ tur: 'gorev', id: 'E2', proje: 'P2', proje_adi: collision });
  const check = composition.conversionEvidenceCheck(pkg);
  const conversionLabels = editing.componentConversionLabels([cards], pkg);
  for (const tur of ['tablo', 'grafik']) {
    assert.equal(check(cards, tur, editing.convertComponentData(cards, tur)), 'OLCU');
    const { veri } = editing.materializeLayoutEntry(entry('riskler:' + tur + '.1', 0, { tur: 'taslak', bilesen: cards.kimlik }),
      { draftComponents: new Map([[cards.kimlik, cards]]), conversionLabels });
    assert.ok(!check(cards, tur, veri));
    assert.equal(tur === 'grafik' ? veri.seriler[0].noktalar[0].etiket : veri.satirlar[0].hucreler[0].metin, collision + ' · E1');
  }
});

test('önceki grafik kalkınca numarası değişen şeklin ve ona gönderme yapan bölümün incelemesi düşer', async () => {
  // İki ardışık şekil: biri dönem hareketini, öteki tamamlanma kaydını gösterir; ikisi de kartları ve birbirini yinelemez.
  const gateway = studioGateway((request) => {
    const response = JSON.parse(writerResponseFor(request.messages));
    const { kanitlar } = evidenceOf(request.messages);
    const measure = (name) => ({ tur: 'gonderge', gonderge: kanitlar.find((item) => item.olcu === name && item.kapsam.length > 1).id });
    const chart = (baslik, points) => ({ tur: 'grafik', veri: { baslik, cizim: 'cubuk', birim: 'adet',
      seriler: [{ ad: 'Görev', noktalar: points.map(([etiket, name]) => ({ etiket, olcu: measure(name) })) }] } });
    response.bolumler.find((section) => section.kimlik === 'one_cikan_gelismeler').bilesenler = [
      chart('Dönem hareketi', [['Hareket gören', 'hareket'], ['Tamamlanan', 'tamamlanan'], ['Açık', 'acik']])];
    response.bolumler.find((section) => section.kimlik === 'faaliyetler').bilesenler = [
      chart('Tamamlanma kaydı', [['Tarihsiz tamamlanan', 'history.undatedDone'], ['Tamamlanan', 'tamamlanan'], ['Yaklaşan', 'yaklasan_7_gun']])];
    response.bolumler.find((section) => section.kimlik === 'yonetici_degerlendirmesi').paragraflar[0].metin += ' Ayrıntılar için bkz. Şekil 1 ve 2. Her iki şekil birlikte değerlendirilmiştir.';
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    // Önce gelen bölümdeki grafik kalkınca sonraki şekil 2 yerine 1 olur: şeklin gösterilen numarası değişmiştir, metninde
    // "Şekil 2" diyen bölümün göndergesi ise boşa düşer.
    const review = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: view.surum, incelemeSurumu: view.incelemeSurumu, inceleme: ['faaliyetler', 'yonetici_degerlendirmesi'].map((bolum) => ({ bolum, incelendi: true }))
    } });
    const original = freeOf(view, 'one_cikan_gelismeler');
    const layout = editing.defaultLayoutEntries(original, view.belge.bolumler.find((s) => s.kimlik === 'one_cikan_gelismeler').bloklar.length);
    const id = original.find((item) => item.tur === 'grafik').kimlik;
    assert.ok(freeOf(view, 'faaliyetler').some((item) => item.tur === 'grafik'), 'sonraki bölümde numaralı şekil var');
    const renamed = layout.map((entry) => entry.kimlik === id ? { ...entry, baslik: 'İşler' } : entry);
    const titled = await save(deps, review, withLayout(view, 'one_cikan_gelismeler', renamed));
    const reviewed = (status, key) => status.bolumler.find((s) => s.kimlik === key).incelendi;
    assert.ok(reviewed(titled, 'faaliyetler'));
    const removed = await save(deps, titled, withLayout(view, 'one_cikan_gelismeler', layout.filter((entry) => entry.kimlik !== id)));
    assert.ok(reviewed(titled, 'yonetici_degerlendirmesi'), 'başlık değişikliği numarayı ve göndergeyi değiştirmez');
    assert.ok(!reviewed(removed, 'faaliyetler'), 'bölümde gösterilen şeklin numarası değişti');
    assert.ok(!reviewed(removed, 'yonetici_degerlendirmesi'));
    const second = freeOf(view, 'faaliyetler');
    const secondLayout = editing.defaultLayoutEntries(second, view.belge.bolumler.find(item => item.kimlik === 'faaliyetler').bloklar.length);
    const secondId = second.find(item => item.tur === 'grafik').kimlik;
    const restored = await save(deps, removed, view.belge);
    const reviewedAgain = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: restored.surum, incelemeSurumu: restored.incelemeSurumu,
      inceleme: view.belge.bolumler.map(item => ({ bolum: item.kimlik, incelendi: true }))
    } });
    assert.ok(reviewed(reviewedAgain, 'yonetici_degerlendirmesi'));
    const withoutSecond = await save(deps, reviewedAgain, withLayout(view, 'faaliyetler', secondLayout.filter(entry => entry.kimlik !== secondId)));
    assert.ok(!reviewed(withoutSecond, 'yonetici_degerlendirmesi'));
    const decided = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: withoutSecond.surum, incelemeSurumu: withoutSecond.incelemeSurumu,
      inceleme: view.belge.bolumler.filter(item => item.kimlik !== 'yonetici_degerlendirmesi')
        .map(item => ({ bolum: item.kimlik, incelendi: true }))
    } });
    await assert.rejects(svc.approveStudioDraft({ draftId: view.kimlik, deps, body: {
      surum: decided.surum, incelemeSurumu: decided.incelemeSurumu, beyan: true
    } }), { code: 'STUDIO_REVIEW_INCOMPLETE', details: { bolumler: ['yonetici_degerlendirmesi'] } });
  });
});

test('kart dönüşümünde kategori, başlık ve ölçü ayrı kalır, kısmi değer kendi etiketiyle belirtilir', () => {
  const noktalar = ['Durum', 'Sayı', 'Toplam'].map((etiket, i) => ({ etiket, olcu: cell(i, 'E' + (i + 1)) }));
  const chart = { tur: 'grafik', veri: { baslik: 'Durum', seriler: [{ ad: 'Sayı', noktalar }], cizim: 'cubuk', birim: 'adet' } };
  const table = { tur: 'tablo', veri: editing.convertComponentData(chart, 'tablo') };
  for (const source of [chart, table]) {
    const cards = editing.convertComponentData(source, 'gosterge_karti');
    assert.deepEqual(cards.kartlar.map((card) => card.etiket), ['Durum · Sayı · Durum', 'Durum · Sayı · Sayı', 'Durum · Sayı · Toplam']);
  }
  const kaynak = { tur: 'taslak', bilesen: 'riskler:gosterge_karti.1' };
  const cards = { tur: 'gosterge_karti', veri: { kartlar: noktalar } };
  for (const tur of ['tablo', 'grafik']) {
    const veri = editing.convertComponentData(cards, tur);
    if (tur === 'grafik') veri.seriler[0].noktalar.unshift({ etiket: 'Yok', olcu: { tur: 'bos' } });
    const note = composition.reportComponentSourceNote({ tur, veri, kaynaklar: ['E1', 'E2', 'E3'] }, new Set(['E2']), null, { kaynak });
    const labels = tur === 'tablo' ? veri.satirlar.map((row) => row.hucreler[0].metin) : veri.seriler[0].noktalar.map((point) => point.etiket);
    assert.ok(note.includes(labels.at(-2)));
    assert.ok(!note.includes(labels.at(-1)));
    assert.ok(!note.includes('Yok'));
  }
});

test('bölümün izin vermediği yönetici notu geçerli sınırda da reddedilir, sürüm değişmez', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const options = config();
    options.yapi = { kip: 'ozel' };
    options.sunum.bilesenler.bolumler = [{ bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }] }];
    const view = await generate(deps, options);
    assert.ok(!view.duzen.izinler.find((item) => item.bolum === 'faaliyetler').izinli.some((item) => item.tur === 'vurgu_kutusu'));
    const note = entry('faaliyetler:vurgu_kutusu.1', 0, { tur: 'yonetici', metin: 'Karar', nitelik: 'bilgi' });
    await rejectsCode(save(deps, view, withLayout(view, 'faaliyetler', [note])), 'STUDIO_EDIT_LAYOUT');
    const opened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.equal(opened.surum, view.surum);
    assert.deepEqual(opened.belge, view.belge);
  });
});

test('kaydedilmiş alt başlık aralıkta listenin arkasında, bölüm dönüşümünde önünde kalır', async () => {
  const gateway = componentGateway({ ikiParagraf: true });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { studioGateway } = await import('./helpers/executiveStudioHarness.mjs');
    const response = [{ tur: 'madde', metin: 'İlk adım' }, { tur: 'madde', metin: 'Son adım' }];
    const transform = studioGateway(() => ({ text: JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar: response }) }));
    for (const target of [{ kapsam: 'blok', bloklar: { ilk: 0, son: 0 } }, { kapsam: 'bolum' }]) {
      const view = await generate(deps, config());
      const heading = freeOf(view, 'faaliyetler').find(({ tur }) => tur === 'alt_baslik');
      const saved = await save(deps, view, withLayout(view, 'faaliyetler', [entry(heading.kimlik, 1)]));
      const proposal = await svc.refineStudioDraft({ draftId: view.kimlik, deps: { ...deps, gateway: () => transform },
        body: { surum: saved.surum, bolum: 'faaliyetler', eylem: 'maddele', ...target } });
      assert.deepEqual(proposal.oneri.bloklar, response);
      const current = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      const belge = structuredClone(current.belge);
      const section = belge.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
      assert.deepEqual(section.bilesenler, [{ ...entry(heading.kimlik, 1), baslik: null, cizim: null }]);
      const list = proposal.oneri.bloklar.map(({ tur, metin }) => ({ tur, parcalar: [{ metin }] }));
      section.bloklar = target.bloklar ? [...list, ...section.bloklar.slice(1)] : list;
      section.bilesenler = target.bloklar
        ? editing.layoutAfterBlockRangeReplace(section.bilesenler, target.bloklar, list.length, section.bloklar)
        : editing.layoutAfterNarrativeReplace(section.bilesenler, list);
      const applied = await save(deps, current, belge);
      assert.deepEqual(freeOf(applied, 'faaliyetler').map(({ kimlik, konum }) => [kimlik, konum]), [[heading.kimlik, target.bloklar ? 2 : 0]]);
    }
    assert.equal(transform.calls.length, 2);
  });
});

test('kayıtlı iki ölçülü grafik yeniden kurulur, yeni kimlik, ölçü ya da çizim yoğunluk sınırını aşamaz', () => {
  const measures = new Map(['E1', 'E2', 'E3'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const old = entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: ['E1', 'E2'] });
  const context = { measures, savedDocument: { bolumler: [{ bilesenler: [old] }] } };
  const chart = editing.materializeLayoutEntry({ ...old, boyut: 'tam', baslik: 'Dönem' }, context).veri;
  assert.equal(chart.boyut, 'tam');
  assert.equal(chart.seriler[0].noktalar.length, 2);
  const draft = { kimlik: old.kimlik, tur: 'grafik', veri: chart };
  const source = { tur: 'taslak', bilesen: draft.kimlik };
  const original = { measures, draftComponents: new Map([[draft.kimlik, draft]]) };
  assert.equal(editing.materializeLayoutEntry({ ...old, kaynak: source }, original).veri.cizim, chart.cizim);
  assert.throws(() => editing.materializeLayoutEntry({ ...old, kimlik: 'faaliyetler:grafik.2', kaynak: source }, original), editing.ReportLayoutError);
  for (const change of [{ kimlik: 'faaliyetler:grafik.2' }, { cizim: 'cubuk' }, { kaynak: { tur: 'olcu', olculer: ['E3', 'E2'] } }]) {
    assert.throws(() => editing.materializeLayoutEntry({ ...old, ...change }, context), editing.ReportLayoutError);
  }
  const moved = { ...old, kimlik: 'riskler:grafik.1' };
  const document = { bolumler: [{ bilesenler: [moved] }] };
  assert.equal(editing.materializeLayoutEntry(moved, { ...context, document }).veri.cizim, chart.cizim);
  assert.throws(() => editing.materializeLayoutEntry(moved, { ...context, document: { bolumler: [...document.bolumler, ...context.savedDocument.bolumler] } }), editing.ReportLayoutError);
  const removed = { bolumler: [{ kimlik: 'faaliyetler', bilesenler: [] }] };
  const restored = { ...old, kaynak: source };
  assert.equal(editing.materializeLayoutEntry(restored, { ...original, savedDocument: removed,
    document: { bolumler: [{ bilesenler: [restored] }] } }).veri.cizim, chart.cizim);
  const second = { ...old, kimlik: 'faaliyetler:grafik.2' };
  const pair = { ...context, savedDocument: { bolumler: [{ bilesenler: [old, second] }] } };
  const returned = { ...old, kimlik: 'faaliyetler:grafik.3' };
  const both = { bolumler: [{ bilesenler: [returned, moved] }] };
  for (const item of [returned, moved]) assert.equal(editing.materializeLayoutEntry(item, { ...pair, document: both }).veri.cizim, chart.cizim);
  assert.throws(() => editing.materializeLayoutEntry(moved, { ...context, document: both }), editing.ReportLayoutError);
  const history = (before, after) => editing.clearedLayoutEntries([], { bolumler: before.bolumler.map((item, i) =>
    ({ ...item, kimlik: i ? 'riskler' : 'faaliyetler' })) }, after, 1);
  assert.equal(editing.materializeLayoutEntry(old, { ...context, savedDocument: removed, clearedEntries: history(context.savedDocument, removed),
    document: context.savedDocument }).veri.cizim, chart.cizim);
  const remaining = { ...moved, kimlik: 'riskler:grafik.2' };
  const cleared = { bolumler: [...removed.bolumler, { bilesenler: [remaining] }] };
  const restoredPair = { bolumler: [...context.savedDocument.bolumler, { bilesenler: [remaining] }] };
  const restoration = { measures, savedDocument: cleared, clearedEntries: history(restoredPair, cleared), document: restoredPair };
  assert.equal(editing.materializeLayoutEntry(old, restoration).veri.cizim, chart.cizim);
  assert.throws(() => editing.materializeLayoutEntry(old, { ...restoration, clearedEntries: history(context.savedDocument, cleared) }), editing.ReportLayoutError);
  assert.throws(() => editing.materializeLayoutEntry(second, restoration), editing.ReportLayoutError);
  const layout = (left, right, extra = []) => ({ bolumler: [
    { kimlik: 'faaliyetler', bilesenler: left, bloklar: left.length ? [{}] : [] },
    { kimlik: 'riskler', bilesenler: right, bloklar: right.length ? [{}] : [] },
    { kimlik: 'oncelikler', bilesenler: extra, bloklar: [{}] }
  ] });
  const other = { ...moved, baslik: 'Diğer' };
  const start = layout([old], [other]);
  const firstClear = editing.clearedLayoutEntries([], start, layout([], [other]), 1);
  const swap = editing.clearedLayoutEntries(firstClear, layout([], [other]), layout([old], []), 2);
  assert.deepEqual(swap, [{ item: other, version: 2 }]);
  for (const transfer of [old, other]) {
    const after = layout([], [], [{ ...transfer, kimlik: 'oncelikler:grafik.4' }]);
    const records = editing.clearedLayoutEntries([], start, after, 3);
    assert.deepEqual(records, [{ item: transfer === old ? other : old, version: 3 }]);
    assert.equal(editing.clearedLayoutEntries(records, after, start, 4).length, 0);
  }
  const identical = layout([old], [moved]);
  const remainingChart = { ...old, kimlik: 'oncelikler:grafik.4' };
  const single = layout([], [], [remainingChart]);
  const pending = editing.clearedLayoutEntries([], identical, single, 4);
  assert.equal(pending.length, 1);
  for (const restored of [old, moved]) {
    const document = layout(restored === old ? [old] : [], restored === moved ? [moved] : [], [remainingChart]);
    const state = { measures, savedDocument: single, document, clearedEntries: pending };
    assert.equal(editing.materializeLayoutEntry(restored, state).veri.cizim, chart.cizim);
    assert.equal(editing.clearedLayoutEntries(pending, single, document, 5).length, 0);
    assert.throws(() => editing.materializeLayoutEntry(restored, { ...state, document: layout([old], [moved], [remainingChart]) }), editing.ReportLayoutError);
  }
  const defaults = { bolumler: [{ kimlik: 'faaliyetler', bloklar: [{}] }] };
  const records = editing.clearedLayoutEntries([], defaults, removed, 5, [draft]);
  assert.equal(records[0].item.kimlik, draft.kimlik);
  const implicit = { ...moved, kaynak: source };
  assert.equal(editing.materializeLayoutEntry(implicit, { ...original, savedDocument: { bolumler: [{ kimlik: 'faaliyetler', bloklar: [{}] }] },
    document: { bolumler: [{ kimlik: 'faaliyetler', bilesenler: [] }, { bilesenler: [implicit] }] } }).veri.cizim, chart.cizim);
  assert.equal(editing.componentConversionOptions(draft).find(({ cizim }) => cizim === chart.cizim).uygun, false);
  assert.equal(editing.buildMeasureComponentData('grafik', [...measures.values()]).seriler[0].noktalar.length, 3);
});

test('boşaltılan isteğe bağlı bölümün kaydından sonra geri alma eski grafiği bir kez geri getirir', async () => {
  const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
  const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
  await withStudioStack({ gateway: studioGateway() }, async ({ deps }) => {
    const view = await generate(deps, config());
    const id = 'oncelikler:grafik.1';
    const old = { ...entry(id, 0, { tur: 'olcu', olculer: ['E3', 'E4'] }), cizim: 'cubuk', baslik: 'Açık ve geciken görevler' };
    const previous = withLayout(view, 'oncelikler', [old]);
    await rejectsCode(save(deps, view, previous));
    // Eski sürümden gelen, sunucuda kayıtlı iki ölçülü yerleşim.
    const stored = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    stored.belge = stored.revizyonlar[0].belge = previous;
    stored.duzenKimlikleri.set(id, editing.layoutDerivationKey(old));
    const cleared = withLayout(view, 'oncelikler', []);
    cleared.bolumler.find((section) => section.kimlik === 'oncelikler').bloklar = [];
    const empty = await save(deps, view, cleared);
    const copy = withLayout(view, 'oncelikler', [{ ...old, kimlik: 'oncelikler:grafik.2' }]);
    await rejectsCode(save(deps, empty, copy));
    const unrelated = structuredClone(cleared);
    const other = unrelated.bolumler.find((section) => section.kimlik === 'faaliyetler');
    other.bloklar[0].parcalar[0].metin += ' Ek bilgi.';
    const later = await save(deps, empty, unrelated);
    const restored = structuredClone(unrelated);
    restored.bolumler[restored.bolumler.findIndex((section) => section.kimlik === 'oncelikler')] =
      previous.bolumler.find((section) => section.kimlik === 'oncelikler');
    const replacement = structuredClone(restored);
    const section = (doc) => doc.bolumler.find((item) => item.kimlik === 'oncelikler');
    section(replacement).bilesenler = [];
    section(replacement).bloklar[0].parcalar[0].metin = 'Yeni öncelikler değerlendirilmektedir.';
    const written = await save(deps, later, replacement);
    const again = await save(deps, written, unrelated);
    const undo = await save(deps, again, restored);
    const read = await svc.readStudioDraft({ draftId: undo.kimlik, deps });
    assert.deepEqual(freeOf(read, 'oncelikler').map((item) => [item.kimlik, item.veri.cizim]), [[id, 'cubuk']]);
    const removed = await save(deps, read, cleared);
    const moved = structuredClone(previous);
    const target = moved.bolumler.find((item) => item.kimlik === 'faaliyetler');
    target.bilesenler = [{ ...old, kimlik: 'faaliyetler:grafik.9' }];
    await rejectsCode(save(deps, removed, moved));
    section(moved).bilesenler = [];
    const withoutUndo = structuredClone(moved);
    section(withoutUndo).bloklar = [];
    await rejectsCode(save(deps, removed, withoutUndo));
    const transfer = await save(deps, removed, moved);
    assert.equal(freeOf(transfer, 'faaliyetler')[0].veri.cizim, 'cubuk');
    section(moved).bilesenler = [old];
    await rejectsCode(save(deps, transfer, moved));
  });
});

test('iki ayrı boşaltma sonrasında iki özgün grafik her iki sırada geri alınır, üçüncü kopya kaydedilemez', async () => {
  const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
  const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
  const sections = ['riskler', 'oncelikler'];
  for (const order of [sections, [...sections].reverse()]) {
    await withStudioStack({}, async ({ deps }) => {
      const body = config();
      body.istek.kapsam = { tur: 'projeler', kimlikler: ['PRJ-PUSULA'] };
      let view = await generate(deps, body);
      const stored = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
      const original = structuredClone(view.belge);
      const section = (doc, id) => doc.bolumler.find((item) => item.kimlik === id);
      for (const id of sections) {
        const chart = { ...entry(id + ':grafik.1', 0, { tur: 'olcu', olculer: ['E3', 'E4'] }), cizim: 'cubuk', baslik: 'Görevler ' + id };
        section(original, id).bilesenler = [chart];
        stored.duzenKimlikleri.set(chart.kimlik, editing.layoutDerivationKey(chart));
      }
      stored.belge = stored.revizyonlar[0].belge = original;
      const doc = structuredClone(original);
      for (const id of sections) {
        Object.assign(section(doc, id), { bloklar: [], bilesenler: [] });
        view = await save(deps, view, structuredClone(doc));
      }
      for (const id of order) {
        Object.assign(section(doc, id), section(original, id));
        view = await save(deps, view, structuredClone(doc));
      }
      const reopened = await svc.readStudioDraft({ draftId: view.kimlik, deps });
      for (const id of sections) assert.deepEqual(freeOf(reopened, id).map((c) => [c.kimlik, c.veri.cizim]), [[id + ':grafik.1', 'cubuk']]);
      const [first] = section(doc, order[0]).bilesenler;
      await rejectsCode(save(deps, reopened, withLayout(reopened, order[0], [first, { ...first, kimlik: order[0] + ':grafik.2' }])));
      const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
        surum: reopened.surum, incelemeSurumu: reopened.incelemeSurumu,
        inceleme: reopened.belge.bolumler.filter((item) => item.bloklar.length).map((item) => ({ bolum: item.kimlik, incelendi: true }))
      } });
      const approved = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
      const exported = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
      const texts = wordParagraphs(exported.buffer);
      for (const id of sections) assert.ok(texts.some((text) => text.includes('Görevler ' + id)));
    });
  }
});

test('kayıtlı karma kapsamlı katalog grafiği ve yinelenen ölçülü tablo dönüşümü yalnız aynı kaynağa bağlıdır', () => {
  const measures = new Map(['E1', 'E2', 'E3'].map((id, i) => {
    const olcu = cell(4, id);
    if (i) olcu.kapsam = { tur: 'proje', kimlik: 'P' + i };
    return [id, { kimlik: id, etiket: id, olcu, buyukluk: 'tamamlanan' }];
  }));
  const chart = entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: [...measures.keys()] });
  const savedDocument = { bolumler: [{ bilesenler: [chart] }] };
  assert.equal(editing.materializeLayoutEntry(chart, { measures, savedDocument }).veri.seriler[0].noktalar.length, 3);
  assert.throws(() => editing.materializeLayoutEntry(chart, { measures }), editing.ReportLayoutError);
  assert.throws(() => editing.materializeLayoutEntry({ ...chart, cizim: 'cubuk' }, { measures, savedDocument }), editing.ReportLayoutError);
  const table = { tur: 'tablo', kimlik: 'faaliyetler:tablo.1', sahip: 'sunucu', veri: {
    baslik: 'İşler', sutunlar: [{ tur: 'metin', baslik: 'Ad' }, { tur: 'olcu', baslik: 'Adet', birim: 'adet' }],
    satirlar: ['E5', 'E6', 'E7', 'E5'].map((ref, i) => ({ hucreler: [{ tur: 'metin', metin: 'Satır ' + i }, cell(i % 3, ref)], kanitlar: [ref] }))
  } };
  const draftComponents = new Map([[table.kimlik, table]]);
  const cards = entry('faaliyetler:gosterge_karti.1', 0, { tur: 'taslak', bilesen: table.kimlik });
  const context = { draftComponents, savedDocument: { bolumler: [{ bilesenler: [cards] }] } };
  const converted = { ...cards, kimlik: 'faaliyetler:grafik.2', cizim: 'cubuk' };
  const saved = { draftComponents, savedDocument: { bolumler: [{ bilesenler: [converted] }] } };
  assert.equal(editing.materializeLayoutEntry(converted, saved).veri.seriler[0].noktalar.length, 4);
  assert.throws(() => editing.materializeLayoutEntry({ ...converted, cizim: 'yatay_cubuk' }, saved), editing.ReportLayoutError);
  assert.throws(() => editing.materializeLayoutEntry(converted, { draftComponents }), editing.ReportLayoutError);
  assert.equal(editing.materializeLayoutEntry(cards, context).veri.kartlar.length, 4);
  assert.throws(() => editing.materializeLayoutEntry(cards, { draftComponents }), editing.ReportLayoutError);
  assert.throws(() => editing.materializeLayoutEntry({ ...cards, kimlik: 'faaliyetler:gosterge_karti.2' }, context), editing.ReportLayoutError);
});

test('proje adı başka bir sütunun koduysa seri adları ayrılır ve ölçüler korunur', () => {
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const codes = ['P1', 'P2', 'P3'];
  const pkg = { istek: { donem }, kanitlar: ['acik', 'geciken'].flatMap((olcu, i) => codes.map((code, j) => ({
    id: 'E' + (1 + 3 * i + j), tur: 'olcu', olcu, kapsam: [code], tamlik: 'complete', deger: 5 - i + j, donem
  }))) };
  pkg.kanitlar.push({ tur: 'gorev', id: 'E7', proje: 'P2', proje_adi: 'P1' });
  const cells = editing.reportMeasureCatalog(pkg).map((item) => item.olcu);
  const table = { kimlik: 'riskler:tablo.1', tur: 'tablo', sahip: 'sunucu', kaynaklar: cells.flatMap((cell) => cell.kanitlar), veri: {
    baslik: 'Proje durumu', sutunlar: [{ tur: 'metin', baslik: 'Gösterge' },
      ...['Altyapı', 'Portal', 'Veri'].map((baslik) => ({ tur: 'olcu', birim: 'adet', baslik }))],
    satirlar: ['Açık', 'Geciken'].map((metin, i) => {
      const row = cells.slice(i * 3, i * 3 + 3);
      return { hucreler: [{ tur: 'metin', metin }, ...row], kanitlar: row.flatMap((item) => item.kanitlar) };
    })
  } };
  const check = composition.conversionEvidenceCheck(pkg);
  const labels = editing.componentConversionLabels([table], pkg).get(table.kimlik);
  for (const cizim of ['cubuk', 'yatay_cubuk']) {
    const data = editing.convertComponentData(table, 'grafik', { cizim, labels });
    assert.equal(check(table, 'grafik', data), null);
    assert.deepEqual(data.seriler.map((series) => series.ad), ['P1… (1)', 'P2', 'P3']);
    for (const [i, series] of data.seriler.entries()) assert.deepEqual(series.noktalar.map((point) => point.olcu), [cells[i], cells[i + 3]]);
  }
});

test('başlığı değişen taşıma ve alternatif kimlikle geri alma aynı kayıtta ikinci kopya üretmez', () => {
  const measures = new Map(['E1', 'E2'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const a = { ...entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: ['E1', 'E2'] }), baslik: 'İşler' };
  const b = { ...a, kimlik: 'riskler:grafik.1', baslik: 'Riskler' };
  const target = { ...a, kimlik: 'oncelikler:grafik.1', baslik: 'Yeni başlık' };
  const layout = (...items) => ({ bolumler: ['faaliyetler', 'riskler', 'oncelikler'].map((kimlik) => {
    const bilesenler = items.filter((item) => item.kimlik.startsWith(kimlik + ':'));
    return { kimlik, bilesenler, bloklar: bilesenler.length ? [paragraph('Metin')] : [] };
  }) });
  const savedDocument = layout(target);
  for (const second of [b, { ...b, baslik: a.baslik }]) {
    const records = editing.clearedLayoutEntries([], layout(a, second), savedDocument, 1);
    assert.equal(records.length, 1);
    for (const original of [a, second]) {
      const document = layout(original, target);
      const state = { measures, savedDocument, clearedEntries: records, document };
      assert.equal(editing.materializeLayoutEntry(original, state).veri.seriler[0].noktalar.length, 2);
      assert.deepEqual(editing.clearedLayoutEntries(records, savedDocument, document, 2), []);
      assert.throws(() => editing.materializeLayoutEntry(original, { ...state, document: layout(a, second, target) }), editing.ReportLayoutError);
    }
  }
  const identical = { ...b, baslik: a.baslik };
  const kept = { ...target, baslik: a.baslik };
  const single = layout(kept);
  const prior = editing.clearedLayoutEntries([], layout(a, identical), single, 1);
  const moved = { ...a, kimlik: 'faaliyetler:grafik.2' };
  const together = layout(a, moved);
  for (const item of [a, moved]) {
    assert.equal(editing.materializeLayoutEntry(item, { measures, savedDocument: single, clearedEntries: prior, document: together }).veri.seriler[0].noktalar.length, 2);
  }
  assert.deepEqual(editing.clearedLayoutEntries(prior, single, together, 2), []);
});

test('taşınan grafik eski başlığı alınca iki olası kaynaktan yalnız biri geri alınabilir', () => {
  const a = { ...entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: ['E1', 'E2'] }), baslik: 'İşler' };
  const c = { ...a, kimlik: 'riskler:grafik.1', baslik: 'Riskler' };
  const moved = { ...a, kimlik: 'oncelikler:grafik.1' };
  const before = { bolumler: [{ kimlik: 'faaliyetler', bloklar: [], bilesenler: [] }, { kimlik: 'riskler', bloklar: [{}], bilesenler: [c] }] };
  const after = { bolumler: [before.bolumler[0], { kimlik: 'riskler', bloklar: [], bilesenler: [] },
    { kimlik: 'oncelikler', bloklar: [{}], bilesenler: [moved] }] };
  const records = editing.clearedLayoutEntries([{ item: a, version: 1 }], before, after, 2);
  assert.deepEqual(records, [{ item: c, version: 2, alternatives: [a] }]);
  const measures = new Map(['E1', 'E2'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const state = { measures, savedDocument: after, clearedEntries: records };
  const restore = (item) => editing.materializeLayoutEntry(item, { ...state, document: { bolumler: [{ bilesenler: [item, moved] }] } });
  assert.equal(restore(c).veri.seriler[0].noktalar.length, 2);
  assert.equal(restore(a).veri.seriler[0].noktalar.length, 2);
  for (const original of [a, c]) {
    const restored = { bolumler: after.bolumler.map((part) => original.kimlik.startsWith(part.kimlik + ':')
      ? { ...part, bloklar: [{}], bilesenler: [original] } : part) };
    assert.deepEqual(editing.clearedLayoutEntries(records, after, restored, 3), []);
    assert.throws(() => editing.materializeLayoutEntry(original, { ...state,
      document: { bolumler: [{ bilesenler: [a, c, moved] }] } }), editing.ReportLayoutError);
  }

  const transfer = { ...moved, kimlik: 'oncelikler:grafik.2', baslik: 'İzleme', boyut: 'tam' };
  const candidate = { bolumler: [{ ...after.bolumler[0], bloklar: [paragraph('Açıldı')] }, after.bolumler[1],
    { ...after.bolumler[2], bilesenler: [moved, transfer] }] };
  assert.equal(editing.materializeLayoutEntry(transfer, { ...state, document: candidate }).veri.seriler[0].noktalar.length, 2);
  assert.deepEqual(editing.clearedLayoutEntries(records, after, candidate, 3), []);
  assert.throws(() => editing.materializeLayoutEntry(a, { ...state,
    document: { bolumler: [{ ...candidate.bolumler[0], bilesenler: [a] }, ...candidate.bolumler.slice(1)] }
  }), editing.ReportLayoutError);
  // Alternatif sunumla başka bölüme taşınırsa ilgisiz bekleyen kayıt tüketilmez.
  const other = { item: { ...c, kimlik: 'riskler:grafik.2', baslik: 'Başka' }, version: 1 };
  const next = { bolumler: [
    { kimlik: 'faaliyetler', bloklar: [{}], bilesenler: [] }, { kimlik: 'riskler', bloklar: [{}], bilesenler: [] },
    { kimlik: 'oncelikler', bloklar: [{}], bilesenler: [moved, { ...moved, kimlik: 'oncelikler:grafik.2' }] }
  ] };
  assert.deepEqual(editing.clearedLayoutEntries([other, ...records], after, next, 3), [{ ...other, claims: [0], reserved: records }]);
});

test('metni kalan bölümden başlığı ve boyutu değiştirilerek taşınan grafik önceki boşaltmayı tüketmez', async () => {
  const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
  const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
  for (const reopen of [false, true]) await withStudioStack({}, async ({ deps }) => {
    const body = config();
    body.istek.kapsam = { tur: 'projeler', kimlikler: ['PRJ-PUSULA'] };
    let view = await generate(deps, body);
    const stored = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    const doc = structuredClone(view.belge);
    const section = (id) => doc.bolumler.find((part) => part.kimlik === id);
    const a = { ...entry('oncelikler:grafik.1', 0, { tur: 'olcu', olculer: ['E3', 'E4'] }), cizim: 'cubuk', baslik: 'İşler', boyut: 'kompakt' };
    const b = { ...a, kimlik: 'riskler:grafik.1', baslik: 'Riskler', boyut: 'tam' };
    for (const item of [a, b]) {
      section(item.kimlik.split(':')[0]).bilesenler = [item];
      stored.duzenKimlikleri.set(item.kimlik, editing.layoutDerivationKey(item));
    }
    stored.belge = stored.revizyonlar[0].belge = structuredClone(doc);
    const first = view.surum;
    const commit = async () => { view = await save(deps, view, structuredClone(doc)); };
    const blocks = section('oncelikler').bloklar;
    Object.assign(section('oncelikler'), { bloklar: [], bilesenler: [] });
    await commit();
    if (reopen) {
      section('oncelikler').bloklar = blocks;
      await commit();
    }
    section('riskler').bilesenler = [];
    section('faaliyetler').bilesenler = [{ ...a, kimlik: 'faaliyetler:grafik.9' }];
    await commit();
    Object.assign(section('oncelikler'), { bloklar: blocks, bilesenler: [a] });
    await commit();
    assert.equal(freeOf(view, 'oncelikler')[0].veri.cizim, 'cubuk');
    await rejectsCode(save(deps, view, withLayout({ belge: doc }, 'riskler', [b])));
    view = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu, geriYukle: first } });
    view = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const changed = { ...b, baslik: 'Değişen riskler', boyut: 'standart' };
    const later = await save(deps, view, withLayout(view, 'riskler', [changed]));
    assert.equal(freeOf(later, 'riskler')[0].veri.baslik, changed.baslik);
  });
});

test('canlı taşıma, ayrı boşaltmalar ve ortak alternatifler belge sırasından bağımsız tüketilir', () => {
  const measures = new Map(['E1', 'E2'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const a = { ...entry('faaliyetler:grafik.1', 0, { tur: 'olcu', olculer: ['E1', 'E2'] }), baslik: 'İşler' };
  const b = { ...a, kimlik: 'riskler:grafik.1', baslik: 'Riskler' };
  const c = { ...a, kimlik: 'oncelikler:grafik.1', baslik: 'Plan' };
  const d = { ...a, kimlik: 'genel_sonuc:grafik.1', baslik: 'Yeni' };
  for (const reverse of [false, true]) {
    const order = (list) => reverse ? [...list].reverse() : list;
    const layout = (items, open = []) => ({ bolumler: order([a, b, c, d]).map((source) => {
      const kimlik = source.kimlik.split(':')[0];
      const bilesenler = order(items.filter((item) => item.kimlik.startsWith(kimlik + ':')));
      return { kimlik, bilesenler, bloklar: bilesenler.length || open.includes(source) ? [paragraph('Metin')] : [] };
    }) });
    const replay = (...docs) => docs.reduce((rights, doc, i) => i ? editing.clearedLayoutEntries(rights, docs[i - 1], doc, i) : rights, []);
    const original = layout([a, b, c]);
    const cleared = layout([b, c]);
    const moved = { ...d, baslik: a.baslik };
    const separate = layout([moved], [b]);
    assert.deepEqual(new Set(replay(original, cleared, separate).map((r) => r.item.kimlik)), new Set([a.kimlik, c.kimlik]));
    assert.deepEqual(replay(original, cleared, separate, layout([moved, c]), layout([moved, a, c])), []);
    // Başlığı korunan tek bir taşıma varken öbür grafiğin silinmesi geri alma hakkı doğurmaz.
    const onlyMove = layout([{ ...d, baslik: c.baslik }], [b]);
    assert.deepEqual(replay(cleared, onlyMove), []);
    assert.throws(() => editing.materializeLayoutEntry(c, {
      measures, savedDocument: onlyMove, document: layout([c, ...onlyMove.bolumler.flatMap((part) => part.bilesenler)]),
      clearedEntries: replay(cleared, onlyMove)
    }), editing.ReportLayoutError);
    const similar = { ...c, baslik: a.baslik };
    const sameTitle = replay(layout([a, b, similar]), layout([b, similar]), separate);
    assert.deepEqual(new Set(sameTitle.map((r) => r.item.kimlik)), new Set([a.kimlik, c.kimlik]));
    const shared = layout([d]);
    const records = replay(original, shared);
    assert.equal(records.length, 2);
    const alternative = records[0].alternatives[0];
    const restored = layout([alternative, records[0].item, d]);
    assert.deepEqual(replay(original, shared, restored), []);
    const once = layout([alternative, d]);
    const twice = layout([d, { ...d, kimlik: 'genel_sonuc:grafik.2', baslik: alternative.baslik }], [alternative]);
    const remaining = replay(original, shared, once, twice);
    assert.equal(remaining.length, 1);
    assert.ok(!remaining[0].alternatives?.some((item) => item.kimlik === alternative.kimlik));
    const pair = replay(original, cleared, shared);
    assert.equal(pair.length, 2);
    for (const item of [b, c]) assert.throws(() => editing.materializeLayoutEntry(item, {
      measures, savedDocument: shared, document: layout([b, c, d]), clearedEntries: pair
    }), editing.ReportLayoutError);
  }
});

test('örtüşen geri alma kayıtları gerçek boşaltma ve taşımalardan kurulur, her grafik ayrı hak kullanır', () => {
  const measures = new Map(['E1', 'E2'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const chart = (kimlik, baslik) => ({ ...entry(kimlik, 0, { tur: 'olcu', olculer: ['E1', 'E2'] }), baslik });
  const p = chart('oncelikler:grafik.1', 'Geçmiş');
  const b = chart('oncelikler:grafik.2', 'Ortak');
  const d = chart('riskler:grafik.1', 'Ortak');
  const c = chart('riskler:grafik.2', 'Plan');
  const s = chart('faaliyetler:grafik.1', 'Ortak');
  const t = chart('faaliyetler:grafik.2', 'Yeni');
  const layout = (items, open = []) => ({ bolumler: ['riskler', 'oncelikler', 'faaliyetler', 'genel_sonuc'].map((kimlik) => {
    const bilesenler = items.filter((item) => item.kimlik.startsWith(kimlik + ':'));
    return { kimlik, bilesenler, bloklar: bilesenler.length || open.includes(kimlik) ? [paragraph('Metin')] : [] };
  }) });
  const verify = (prior, savedDocument, document) => {
    for (const item of document.bolumler.flatMap((part) => part.bilesenler)) {
      const data = editing.materializeLayoutEntry(item, { measures, savedDocument, document, clearedEntries: prior });
      assert.equal(data.veri.seriler[0].noktalar.length, 2);
    }
    assert.deepEqual(editing.clearedLayoutEntries(prior, savedDocument, document, 3), []);
  };
  // İki taşımanın biri sunumunu korur. Diğeri iki kaydın da olası kaynağıdır.
  const saved = layout([s, t]);
  const rights = editing.clearedLayoutEntries([], layout([b, c, d, p]), saved, 1);
  assert.deepEqual(rights.map((r) => [r.item.kimlik, r.alternatives.map((item) => item.kimlik).sort()]),
    [[d.kimlik, [p.kimlik, b.kimlik]], [c.kimlik, [p.kimlik]]]);
  const moved = { ...s, kimlik: 'genel_sonuc:grafik.1', boyut: 'tam', baslik: 'Son durum' };
  verify(rights, saved, layout([s, t, p, c]));
  verify(rights, saved, layout([p, b, moved, t]));
  verify([...rights].reverse(), saved, layout([t, moved, b, p]));
  for (const [first, second] of [[p, b], [b, p], [p, c], [c, p]]) {
    const one = layout([s, t, first]);
    const left = editing.clearedLayoutEntries(rights, saved, one, 2);
    assert.equal(left.length, 1);
    verify(left, one, layout([s, t, first, second]));
  }
  // Eski başlığın geri geldiği taşımada B hem birincil hem alternatif kimliktir.
  const old = { ...p, kimlik: 'riskler:grafik.1' };
  const source = { ...c, kimlik: 'faaliyetler:grafik.2' };
  const first = layout([b, c]);
  const second = layout([{ ...s, baslik: p.baslik }]);
  const empty = layout([source, b]);
  const cleared = editing.clearedLayoutEntries([], layout([old, b, source]), empty, 1);
  const pending = editing.clearedLayoutEntries(cleared, empty, first, 2);
  const competing = editing.clearedLayoutEntries(pending, first, second, 2);
  assert.ok(competing.some((r) => r.item.kimlik === b.kimlik));
  assert.ok(competing.some((r) => r.alternatives?.some((item) => item.kimlik === b.kimlik)));
  verify(competing, second, layout([b, { ...moved, kimlik: 'oncelikler:grafik.3' }, s], ['riskler']));
  // Canlı grafik aynı bölüme taşınabilir. Boşaltılmış grafik yalnız başka bölüme taşınabilir.
  const before = layout([s]);
  const previous = editing.clearedLayoutEntries([], layout([s, { ...p, kimlik: 'riskler:grafik.1' }]), before, 1);
  verify(previous, before, layout([{ ...s, kimlik: 'oncelikler:grafik.2' }, { ...p, kimlik: 'riskler:grafik.3' }]));
});

test('üç örtüşen kayıtta toplu ve ardışık geri alma bire bir eşleştirmeyle aynı sonucu verir', () => {
  const measures = new Map(['E1', 'E2'].map((kimlik) => [kimlik, { kimlik, etiket: kimlik, olcu: cell(3, kimlik) }]));
  const charts = [1, 2, 3, 4, 5].map((n) => entry('oncelikler:grafik.' + n, 0, { tur: 'olcu', olculer: ['E1', 'E2'] }));
  const layout = (bilesenler) => ({ bolumler: [{ kimlik: 'oncelikler', bilesenler, bloklar: [paragraph('Metin')] }] });
  // B → A, C → B, D → C. Son grafiğin aynı başlığı ve aynı kaynağı vardır ama hakkı yoktur.
  const rights = charts.slice(1, 4).map((item, i) => ({ item, alternatives: [charts[i]], version: 1 }));
  const possible = (items, slots) => !items.length || slots.some((slot) =>
    [slot.item, ...slot.alternatives].includes(items[0]) && possible(items.slice(1), slots.filter((other) => other !== slot)));
  function check(items, records, before) {
    for (const item of charts.filter((chart) => !items.includes(chart))) {
      const next = [...items, item];
      const document = layout(next);
      const materialize = (prior, savedDocument) => editing.materializeLayoutEntry(item, { measures, savedDocument, document, clearedEntries: prior });
      const expected = possible(next, rights);
      for (const attempt of [() => materialize(rights, layout([])), () => materialize(records, before)]) {
        if (expected) assert.doesNotThrow(attempt);
        else assert.throws(attempt, editing.ReportLayoutError);
      }
      if (expected) {
        const left = editing.clearedLayoutEntries(records, before, document, next.length + 1);
        assert.equal(left.length, rights.length - next.length);
        check(next, left, document);
      }
    }
  }
  check([], rights, layout([]));
});

test('çakışma sonrası atlanan sürümde boşaltılan özgün grafik başka bölüme bir kez geri eklenebilir', async () => {
  const { mountComponent } = await import('./helpers/clientComponentHarness.mjs');
  const { useCompositionEditing } = await import('../src/features/ai/reports/executive/StudioComposition.jsx');
  const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
  const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
  await withStudioStack({ gateway: studioGateway() }, async ({ deps }) => {
    const view = await generate(deps, config());
    const { entry: stored } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const source = 'oncelikler';
    const section = (doc) => doc.bolumler.find((item) => item.kimlik === source);
    // Eski bir taslaktaki iki noktalı özgün çizimi ve dayanaklarını birlikte kur.
    const original = structuredClone(stored.draft);
    const points = ['E3', 'E4'].map((ref) => {
      const { olcu, etiket } = view.duzen.olcuKatalogu.find((item) => item.kimlik === ref);
      return { olcu, etiket };
    });
    const chart = { kimlik: 'oncelikler:grafik.1', tur: 'grafik', sahip: 'sunucu', icerik: 'bilesen', sira: 1,
      kaynaklar: ['E3', 'E4'], veri: { cizim: 'cubuk', baslik: 'Görevler', birim: 'adet', seriler: [{ ad: 'Değer', noktalar: points }] } };
    section(original).bilesenler = [chart];
    delete stored.duzenKimlikleri;
    const { bindReportDraft } = await import('../src/domain/ai/report/reportProvenance.js');
    stored.draft = bindReportDraft(original, stored.plan, stored.evidencePackage);
    const read = () => svc.readStudioDraft({ draftId: view.kimlik, deps });
    const first = await read();
    const cleared = withLayout(first, source, []);
    section(cleared).bloklar = [];
    const empty = await save(deps, first, cleared);
    const reopened = withLayout(first, source, []);
    await save(deps, empty, reopened);
    await assert.rejects(save(deps, first, first.belge), { code: 'STUDIO_VERSION_CONFLICT' });
    const current = await read();
    assert.equal(current.surum, first.surum + 2);
    let edited;
    const props = (draft) => ({ draft, doc: draft.belge, docRef: { current: draft.belge }, emitDocument(next) { edited = next; } });
    const editor = mountComponent(useCompositionEditing, props(first));
    try {
      assert.deepEqual(current.duzen.geriEkleme, { surum: current.surum,
        grafikler: [{ kimlik: chart.kimlik, bilesen: chart.kimlik, surum: first.surum }] });
      editor.render(props(current));
      const { bilesen } = editor.output.removedDrafts.find((item) => item.bilesen.kimlik === chart.kimlik);
      const insert = () => editor.output.insert('faaliyetler', { tur: bilesen.tur, kaynak: { tur: 'taslak', bilesen: bilesen.kimlik } }, 0);
      const stale = mountComponent(useCompositionEditing, props({ ...current, duzen: { ...current.duzen,
        geriEkleme: { ...current.duzen.geriEkleme, surum: first.surum } } }));
      try {
        assert.equal(stale.output.insert('faaliyetler', { tur: bilesen.tur, kaynak: { tur: 'taslak', bilesen: bilesen.kimlik } }, 0), null);
      } finally { stale.unmount(); }
      const id = insert();
      assert.ok(id);
      const saved = await save(deps, current, edited);
      assert.equal(freeOf(saved, 'faaliyetler').find((item) => item.kimlik === id).veri.seriler[0].noktalar.length, 2);
      await save(deps, saved, reopened);
      editor.render(props(await read()));
      assert.equal(insert(), null);
    } finally { editor.unmount(); }
  });
});
