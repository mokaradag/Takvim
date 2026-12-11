/**
 * Bilgin Aşama 4I-E3B/C — akıllı rapor kompozisyonu, kanıta dayalı bileşen üretimi ve dinamik kurumsal Word raporu.
 *
 * Katman A (saf): ölçü çözümü (gönderge, oran, fark, gecikme payı, eksik değer), Türkçe biçim ve paylaşılan notlar.
 * Katman B (gerçek Stüdyo hattı): gerçek kanıt kurucu, plan, yazar istemi, ayrıştırıcı, kompozisyon, inceleme kararı,
 * onay ve Word üreticisi bellek içi SQL ikiziyle çalışır; yalnızca model yanıtı belirlenimcidir ve tek yazım çağrısıdır.
 * Bütün veri sentetiktir. Türkçe anlam çıkarımı yapılmaz; denetimler yalnızca yapısal ve sayısaldır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readDocxStringProperties } from './helpers/docxXml.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { componentGateway, evidenceOf, planOf } from './helpers/reportComponentScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
const { validateExecutiveReportTemplate } = await import('../src/server/ai/report/reportDocx.js');
const svc = await import('../src/server/ai/report/reportStudioService.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const studioConfig = await import('../src/domain/ai/report/reportStudioConfig.js');
const { reconcileStudioComponents, studioComponentChoices, studioComponentSections, toggleStudioComponent } = await import('../src/features/ai/reports/executive/studioModel.js');
const { buildReportWriterClosingMessage } = await import('../src/domain/ai/report/reportWriterPrompt.js');

// ---------------------------------------------------------------- Katman A: ölçü çözümü

const PKG = Object.freeze({
  veri_ani: '2026-11-09T08:30:00+03:00',
  istek: { kapsam: { tur: 'ekip' } },
  kanitlar: [
    { id: 'E1', tur: 'olcu', olcu: 'tamamlanan', deger: 12, kapsam: ['P-A', 'P-B'], donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'complete' },
    { id: 'E2', tur: 'olcu', olcu: 'acik', deger: 8, kapsam: ['P-A', 'P-B'], veri_ani: '2026-11-09T08:30:00+03:00', tamlik: 'complete' },
    { id: 'E3', tur: 'olcu', olcu: 'geciken', deger: 2, kapsam: ['P-A', 'P-B'], veri_ani: '2026-11-09T08:30:00+03:00', tamlik: 'complete' },
    { id: 'E4', tur: 'olcu', olcu: 'geciken', deger: 0, kapsam: ['P-A', 'P-B'], veri_ani: '2026-11-09T08:30:00+03:00', tamlik: 'complete' },
    { id: 'E5', tur: 'olcu', olcu: 'tamamlanan', deger: 3, kapsam: ['P-A'], donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'partial' },
    { id: 'E6', tur: 'olcu', olcu: 'tamamlanan', deger: null, kapsam: ['P-A', 'P-B'], donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, tamlik: 'complete' },
    { id: 'E7', tur: 'gorev', kapsam: ['P-A'] }
  ],
  turetilmis: [{ id: 'F1', tur: 'gecikme_payi', girdiler: ['E3', 'E2'], deger: { oran_yuzde: 25 } }]
});
const INDEX = composition.reportMeasureIndex(PKG);
const resolve = (cell) => composition.resolveReportMeasure(cell, INDEX, PKG);

test('ölçü çözümü: Rota göndergesi sunucu değerine çevrilir; dönem, kapsam ve kanıt değerle birlikte taşınır', () => {
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E1' }).olcu, {
    tur: 'deger', deger: 12, birim: 'adet', donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, kapsam: { tur: 'rapor' }, kaynak: 'rota', kanitlar: ['E1']
  });
  // Tek proje kapsamlı ölçü proje kapsamıyla işaretlenir; anlık ölçünün dönemi veri anının günüdür.
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E5' }).olcu.kapsam, { tur: 'proje', kimlik: 'P-A' });
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E2' }).olcu.donem, { baslangic: '2026-11-09', bitis: '2026-11-09' });
});

test('ölçü çözümü: eksik değer sıfır sayılmaz; açık eksik değer korunur, sıfır değer sıfır olarak yazılır', () => {
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E6' }).olcu, { tur: 'bos' });
  assert.deepEqual(resolve({ tur: 'bos' }).olcu, { tur: 'bos' });
  assert.equal(resolve({ tur: 'gonderge', gonderge: 'E4' }).olcu.deger, 0);
  assert.equal(composition.formatReportMeasure({ tur: 'bos' }), 'Veri yok');
  assert.equal(composition.formatReportMeasure(resolve({ tur: 'gonderge', gonderge: 'E4' }).olcu), '0');
});

test('ölçü çözümü: oran ve fark yalnızca aynı dönem ve kapsamdaki ölçülerden hesaplanır; payda ve tutarlılık hataları kapalı kodla döner', () => {
  const share = resolve({ tur: 'oran', pay: 'E3', payda: 'E2' }).olcu;
  assert.equal(share.deger, 25);
  assert.equal(share.birim, 'yuzde');
  assert.deepEqual(share.kanitlar, ['F1', 'E3', 'E2']);
  assert.equal(composition.formatReportMeasure(share), '%25');
  assert.equal(resolve({ tur: 'fark', eksilen: 'E2', cikan: 'E3' }).olcu.deger, 6);
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E3', payda: 'E4' }), { kod: 'OLCU' });
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E2', payda: 'E3' }), { kod: 'OLCU' }, 'yüzde 100 üstü oran reddedilir');
  assert.deepEqual(resolve({ tur: 'fark', eksilen: 'E3', cikan: 'E2' }), { kod: 'OLCU' }, 'negatif fark reddedilir');
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E1', payda: 'E2' }), { kod: 'OLCU' }, 'farklı dönem karşılaştırılmaz');
  assert.deepEqual(resolve({ tur: 'fark', eksilen: 'E1', cikan: 'E5' }), { kod: 'OLCU' }, 'farklı kapsam karşılaştırılmaz');
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E2', payda: 'E2' }), { kod: 'OLCU' });
  assert.deepEqual(resolve({ tur: 'fark', eksilen: 'E1', cikan: 'E6' }).olcu, { tur: 'bos' }, 'eksik girdi eksik sonuç verir');
});

test('ölçü çözümü: bilinmeyen, ölçü olmayan ve biçimsiz göndergeler değer üretmez', () => {
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E99' }), { kod: 'GONDERGE' });
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'B1:3' }), { kod: 'GONDERGE' });
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E7' }), { kod: 'OLCU' });
  assert.deepEqual(resolve({ tur: 'gonderge', gonderge: 'E1', deger: 5 }), { kod: 'GONDERGE' });
  assert.deepEqual(resolve({ tur: 'deger', deger: 5 }), { kod: 'YAPI' }, 'model sayı yazamaz');
  assert.deepEqual(resolve('E1'), { kod: 'YAPI' });
});

test('ölçü çözümü: gecikme payı türetimi yüzde olarak çözülür ve girdisinin dönem ve kanıtını taşır', () => {
  const cell = resolve({ tur: 'gonderge', gonderge: 'F1' }).olcu;
  assert.equal(cell.deger, 25);
  assert.equal(cell.birim, 'yuzde');
  assert.deepEqual(cell.kanitlar, ['F1', 'E3', 'E2']);
});

test('ölçü çözümü: açık ve geciken girdileri tam, aynı kesitten ve yetkili türetime bağlı olmalıdır', () => {
  const oran = { tur: 'oran', pay: 'E3', payda: 'E2' };
  const gonderge = { tur: 'gonderge', gonderge: 'F1' };
  const resolveWith = (evidence, cell) => composition.resolveReportMeasure(cell, composition.reportMeasureIndex(evidence), evidence);
  assert.deepEqual(resolveWith({ ...PKG, turetilmis: [] }, oran), { kod: 'PAYDA' });
  for (const [id, change, expected] of [
    ['E2', { deger: 0 }, { kod: 'PAYDA' }],
    ['E2', { tamlik: 'partial' }, { kod: 'PAYDA' }],
    ['E3', { tamlik: 'unknown' }, { olcu: { tur: 'bos' } }],
    ['E3', { veri_ani: '2026-11-09T07:30:00+03:00' }, { kod: 'OLCU' }],
    ['E3', { kapsam: ['P-A', 'P-C'] }, { kod: 'OLCU' }]
  ]) {
    const evidence = { ...PKG, kanitlar: PKG.kanitlar.map((item) => item.id === id ? { ...item, ...change } : item) };
    assert.deepEqual(resolveWith(evidence, gonderge), expected);
    assert.deepEqual(resolveWith(evidence, oran), expected);
  }
});

test('ölçü çözümü: farklı proje kapsamları birleştirilmez, temsil edilemeyen proje kapsamı rapora genişlemez', () => {
  const base = PKG.kanitlar[4];
  for (const [left, right] of [['P-A', 'P-B'], ['P A', 'ÇALIŞMA'], ['PRJ #1', 'PRJ #2']]) {
    const evidence = { ...PKG, kanitlar: [{ ...base, id: 'E1', kapsam: [left] }, { ...base, id: 'E2', kapsam: [right] }] };
    const index = composition.reportMeasureIndex(evidence);
    assert.deepEqual(composition.resolveReportMeasure({ tur: 'fark', eksilen: 'E1', cikan: 'E2' }, index, evidence), { kod: 'OLCU' });
    if (left !== 'P-A') assert.deepEqual(composition.resolveReportMeasure({ tur: 'gonderge', gonderge: 'E1' }, index, evidence), { kod: 'OLCU' });
  }
});

test('paylaşılan notlar: kısmi görünürlükteki ölçü notta açıkça belirtilir; kart notu dönem ve proje kapsamını taşır', () => {
  const partial = composition.reportPartialMeasureRefs(PKG.kanitlar);
  assert.deepEqual([...partial], ['E5']);
  const card = (ref) => ({ tur: 'gosterge_karti', kaynaklar: [ref], veri: { kartlar: [{ etiket: 'Ölçü', olcu: resolve({ tur: 'gonderge', gonderge: ref }).olcu }] } });
  assert.match(composition.reportComponentSourceNote(card('E5'), partial), /yalnızca yetkili görünür görevleri yansıtır/u);
  assert.doesNotMatch(composition.reportComponentSourceNote(card('E1'), partial), /görünür görev/u);
  assert.equal(composition.reportMeasureNote(resolve({ tur: 'gonderge', gonderge: 'E5' }).olcu), '2–8 Kasım 2026 · P-A');
  assert.equal(composition.reportMeasureNote({ tur: 'bos' }), 'Yetkili kayıtlarda değer yok');
  // Stüdyo kanıt görünümündeki `kismi` işareti aynı kümeyi üretir.
  assert.deepEqual([...composition.reportPartialMeasureRefs([{ kimlik: 'E5', tur: 'olcu', kismi: true }, { kimlik: 'E1', tur: 'olcu', kismi: false }])], ['E5']);
});

// ---------------------------------------------------------------- Katman B: gerçek Stüdyo hattı

const TEAM = Object.freeze({ tur: 'ekip', kimlikler: ['tum_ekip'] });

function config({ bilesenler = { bolumler: [] }, gorseller = 'temel', yapi, kapak = 'koyu' } = {}) {
  return {
    sema: '4i-studyo-1',
    istek: { rapor_turu: 'haftalik', kapsam: TEAM, ayrinti: 'standart' },
    yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' },
    sunum: { gorseller, kapak, ...(bilesenler ? { bilesenler } : {}) },
    ...(yapi ? { yapi } : {})
  };
}

const generate = (deps, body) => svc.generateStudioDraft({ deps, body: { yapilandirma: body } });
const freeBlocks = (view) => view.kompozisyon.bolumler.flatMap((section) => section.bloklar.filter((block) => block.icerik === 'bilesen'));
const componentIssues = (view) => (view.sorunluIddialar ?? []).filter((issue) => issue.tur === 'bilesen');

async function review(deps, view, extra = {}) {
  return svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
    surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })),
    ...extra
  } });
}

async function decide(deps, state, decisions) {
  return svc.saveStudioDraft({ draftId: state.kimlik, deps, body: { surum: state.surum, incelemeSurumu: state.incelemeSurumu, sorunKararlari: decisions } });
}

const approve = (deps, state) => svc.approveStudioDraft({ draftId: state.kimlik, deps, body: { surum: state.surum, incelemeSurumu: state.incelemeSurumu, beyan: true } });

async function exportDocx(deps, state) {
  const result = await svc.exportStudioDraft({ draftId: state.kimlik, deps, body: { surum: state.surum, incelemeSurumu: state.incelemeSurumu } });
  const entries = readZipEntries(result.buffer);
  return { buffer: result.buffer, entries, xml: entries.get('word/document.xml').toString('utf8'), props: readDocxStringProperties(entries.get('docProps/custom.xml').toString('utf8')) };
}

/** Word paragraflarının düz metni (yalnızca yapısal okuma). */
function paragraphs(xml) {
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map((match) => ({
    style: match[0].match(/<w:pStyle w:val="([^"]+)"/u)?.[1] ?? null,
    text: [...match[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((part) => part[1]).join('')
  }));
}

test('bileşenli üretim: tek yazım çağrısı, v3 kompozisyonu, sekiz türün tamamı ve sunucunun çözdüğü değerler', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    assert.equal(gateway.calls.length, 1, 'tek yazım çağrısı');
    assert.equal(view.kompozisyon.sema, composition.REPORT_COMPOSITION_SCHEMA_V3);
    const blocks = freeBlocks(view);
    const types = new Set(view.kompozisyon.bolumler.flatMap((section) => section.bloklar.map((block) => block.tur)));
    for (const type of ['paragraf', 'alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']) assert.ok(types.has(type), type);
    // Bileşen kimliği tür sırasıyla verilir; reddedilen öneri numarasını korur (kimlik konum değildir).
    assert.deepEqual(blocks.filter((block) => block.kimlik.startsWith('faaliyetler:')).map((block) => block.kimlik),
      ['faaliyetler:alt_baslik.1', 'faaliyetler:tablo.1', 'faaliyetler:grafik.1', 'faaliyetler:madde_listesi.1']);
    for (const block of blocks) {
      assert.equal(block.sahip, composition.REPORT_DATA_COMPONENTS.includes(block.tur) ? 'sunucu' : 'model', block.kimlik);
    }
    // Serbest bileşenler anlatıdan hemen sonra, sabit sunucu bloklarından önce gelir.
    const opening = view.kompozisyon.bolumler.find((section) => section.kimlik === 'yonetici_degerlendirmesi');
    assert.deepEqual(opening.bloklar.map((block) => block.icerik), ['anlati', 'bilesen', 'gosterge_kartlari', 'one_cikan_tespit']);
    const cards = blocks.find((block) => block.tur === 'gosterge_karti');
    const evidence = evidenceOf(gateway.calls[0].messages);
    const value = (name) => evidence.kanitlar.find((item) => item.olcu === name && item.kapsam.length > 1).deger;
    assert.deepEqual(cards.veri.kartlar.map((card) => card.olcu.deger), [value('acik'), value('acik') - value('geciken'), value('yaklasan_7_gun')]);
    // Model yanıtındaki gönderge değere dönüştü; kompozisyonda çözülmemiş gönderge kalmaz.
    assert.equal(JSON.stringify(view.kompozisyon).includes('"gonderge"'), false);
  });
});

test('yerel sorunlar: geçersiz bileşenler ayrı ayrı işaretlenir, bölümün geri kalanı korunur ve ham model içeriği hiçbir yere taşınmaz', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    const issues = componentIssues(view);
    assert.deepEqual(issues.map((issue) => [issue.bolum, issue.bilesenTuru, issue.kod]), [
      ['yonetici_degerlendirmesi', 'gosterge_karti', 'IZIN'],
      ['one_cikan_gelismeler', 'grafik', 'IZIN'],
      ['one_cikan_gelismeler', 'vurgu_kutusu', 'GONDERGE'],
      ['faaliyetler', 'tablo', 'OLCU'],
      ['oncelikler', 'grafik', 'VERI_YOK']
    ]);
    for (const issue of issues) {
      assert.equal(issue.durum, 'acik');
      assert.match(issue.metin, /rapora eklenmedi/u);
      assert.deepEqual(Object.keys(issue).sort(), ['bilesen', 'bilesenTuru', 'bolum', 'durum', 'kimlik', 'kod', 'metin', 'tur']);
    }
    const serialized = JSON.stringify(view);
    for (const secret of ['GİZLİ-BAŞLIK-GRAFİK', 'GİZLİ-METİN-VURGU', 'GİZLİ-BAŞLIK-TABLO', 'GİZLİ-BAŞLIK-BOS', 'E9999']) assert.equal(serialized.includes(secret), false, secret);
    // Geçerli bileşenler aynı bölümde korunur.
    assert.ok(freeBlocks(view).some((block) => block.kimlik === 'one_cikan_gelismeler:grafik.1'));
    assert.ok(freeBlocks(view).some((block) => block.kimlik === 'faaliyetler:tablo.1'));
  });
});

test('yaşam döngüsü: açık bileşen kaydı onayı engeller; açık karar sürüme bağlıdır, geri alınabilir ve düzenleme kararı bayatlatır', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    const reviewed = await review(deps, view);
    await assert.rejects(approve(deps, reviewed), (error) => error.code === 'STUDIO_CLAIMS_UNRESOLVED');
    const ids = componentIssues(view).map((issue) => issue.kimlik);
    let state = await decide(deps, reviewed, ids.map((kimlik) => ({ kimlik, korundu: true })));
    assert.ok(state.sorunluIddialar.every((issue) => issue.durum === 'korundu'));
    state = await decide(deps, state, [{ kimlik: ids[0], korundu: false }]);
    assert.equal(state.sorunluIddialar.find((issue) => issue.kimlik === ids[0]).durum, 'acik', 'karar geri alındı');
    await assert.rejects(approve(deps, state), (error) => error.code === 'STUDIO_CLAIMS_UNRESOLVED');
    state = await decide(deps, state, [{ kimlik: ids[0], korundu: true }]);
    // Metin düzenlemesi yeni sürüm üretir; sürüme bağlı kararlar yeniden açılır.
    const draft = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const belge = structuredClone(draft.belge);
    belge.bolumler[0].bloklar[0].parcalar[0].metin += ' Ek değerlendirme.';
    const edited = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: state.surum, incelemeSurumu: state.incelemeSurumu, belge } });
    assert.ok(edited.sorunluIddialar.filter((issue) => ids.includes(issue.kimlik)).every((issue) => issue.durum === 'acik'), 'bayat karar');
    assert.equal(gateway.calls.length, 1, 'karar ve düzenleme model çağırmaz');
  });
});

test('Word: onaylanan bileşenler dinamik tablo ve şekil numarası, yinelenen başlık satırı ve kaynak notuyla yazılır; indirme model çağırmaz', async () => {
  const gateway = componentGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config({ gorseller: 'ayrintili' }));
    const reviewed = await review(deps, view);
    const decided = await decide(deps, reviewed, componentIssues(view).map((issue) => ({ kimlik: issue.kimlik, korundu: true })));
    const approved = await approve(deps, decided);
    assert.equal(approved.durum, 'onaylandi');
    const document = await exportDocx(deps, approved);
    assert.equal(gateway.calls.length, 1, 'onay ve indirme model çağırmaz');
    const captions = composition.reportCompositionCaptions(view.kompozisyon);
    const expected = (label) => [...captions.values()].filter((caption) => caption.etiket === label).map((caption) => caption.numara);
    const texts = paragraphs(document.xml).filter((paragraph) => paragraph.style === 'Caption').map((paragraph) => paragraph.text);
    const numbers = (label) => texts.map((text) => /^(Tablo|Şekil) (\d+)/u.exec(text))
      .filter((match) => match?.[1] === label).map((match) => Number(match[2]));
    assert.deepEqual(numbers('Tablo'), expected('Tablo'), 'tablo numaraları Stüdyo ile aynı');
    assert.deepEqual(numbers('Şekil'), expected('Şekil'), 'şekil numaraları Stüdyo ile aynı');
    assert.ok(expected('Şekil').length >= 3, 'bileşen şekilleri numaralanır');
    assert.deepEqual(expected('Şekil'), expected('Şekil').map((_, index) => index + 1), 'numaralar kesintisiz');
    assert.ok(texts.some((text) => text.startsWith('Tablo') && text.includes('Proje bazında dönemde tamamlanan görevler')));
    assert.ok(texts.some((text) => /yalnızca yetkili görünür görevleri yansıtır/u.test(text)), 'kısmi görünürlük notu');
    assert.ok((document.xml.match(/<w:tblHeader\/>/gu) ?? []).length >= 2, 'bileşen tablosu başlık satırını yineler');
    const componentTable = [...document.xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/gu)].map((match) => match[0]).find((table) => table.includes('>Tamamlanan<'));
    assert.ok(componentTable, 'bileşen tablosu bulundu');
    assert.equal(/w:lastRow="1"|w:val="0060"/u.test(componentTable), false, 'bileşen tablosunda toplam satırı vurgusu yok');
    assert.equal(document.props.get('BilginKompozisyonSurumu'), composition.REPORT_COMPOSITION_SCHEMA_V3);
    assert.equal(Number(document.props.get('BilginBilesenSayisi')), freeBlocks(view).length);
    const charts = [...document.entries.keys()].filter((name) => /^word\/charts\/chart-bilesen\d+\.xml$/u.test(name));
    assert.equal(charts.length, freeBlocks(view).filter((block) => block.tur === 'grafik').length);
    const chartKinds = charts.map((name) => document.entries.get(name).toString('utf8'));
    assert.ok(chartKinds.some((xml) => xml.includes('<c:barDir val="col"/>')) && chartKinds.some((xml) => xml.includes('<c:barDir val="bar"/>'))
      && chartKinds.some((xml) => xml.includes('<c:lineChart>')), 'çubuk, yatay çubuk ve çizgi');
    const body = paragraphs(document.xml).map((paragraph) => paragraph.text).join('\n');
    for (const secret of ['GİZLİ-BAŞLIK-GRAFİK', 'GİZLİ-METİN-VURGU', 'GİZLİ-BAŞLIK-TABLO', 'GİZLİ-BAŞLIK-BOS']) assert.equal(body.includes(secret), false, secret);
    assert.ok(body.includes('Karar ihtiyacı'), 'vurgu kutusu etiketi');
    assert.ok(body.includes('Proje bazında tamamlanan işler'), 'alt başlık');
  });
});

test('geriye uyum: bileşen tercihi yoksa istem, kompozisyon ve Word bugünküyle aynı sözleşmede kalır; bileşen alanlı yanıt reddedilir', async () => {
  const strict = componentGateway();
  await withStudioStack({ gateway: strict }, async ({ deps }) => {
    // Bugünkü sözleşmede bilinmeyen alan taşıyan model yanıtı kabul edilmez (gevşetilmedi).
    await assert.rejects(generate(deps, config({ bilesenler: null })));
  });
  const gateway = studioGateway();
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config({ bilesenler: null }));
    assert.equal(view.kompozisyon.sema, '4i-kompozisyon-1');
    assert.equal(gateway.calls[0].messages.some((message) => message.content.includes('"bilesenler"')), false, 'istemde bileşen alanı yok');
    assert.equal(componentIssues(view).length, 0, 'bileşen önerileri yok sayılır');
    assert.equal(view.yapilandirma.sunum.bilesenler, undefined);
    const approved = await approve(deps, await review(deps, view));
    const document = await exportDocx(deps, approved);
    assert.equal(document.props.has('BilginKompozisyonSurumu'), false);
    assert.equal(document.props.has('BilginBilesenSayisi'), false);
  });
});

test('yapılandırma: Anlatı odaklı sunumda veri bileşenleri plana girmez; özel yapıda bölüm tercihi izinli biçimleri daraltır', async () => {
  const gateway = componentGateway({ faulty: false });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const prose = await generate(deps, config({ gorseller: 'duzyazi_agirlikli' }));
    const planned = planOf(gateway.calls[0].messages).bolumler.flatMap((section) => section.bilesenler.izinli.map((choice) => choice.tur));
    for (const type of ['tablo', 'gosterge_karti', 'grafik']) assert.equal(planned.includes(type), false, type);
    assert.ok(freeBlocks(prose).every((block) => !composition.REPORT_DATA_COMPONENTS.includes(block.tur)));
    assert.ok(componentIssues(prose).length > 0 && componentIssues(prose).every((issue) => issue.kod === 'IZIN'));
  });
  const custom = componentGateway({ faulty: false });
  await withStudioStack({ gateway: custom }, async ({ deps }) => {
    const yapi = { kip: 'ozel' };
    const body = config({ yapi, bilesenler: { bolumler: [{ bolum: 'faaliyetler', bicimler: [{ tur: 'paragraf', en_cok: 6 }, { tur: 'tablo', en_cok: 1 }] }] } });
    const view = await generate(deps, body);
    assert.equal(view.yapilandirma.yapi.kip, 'ozel');
    const restored = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    assert.deepEqual(restored.yapilandirma, view.yapilandirma);
    const faaliyet = planOf(custom.calls[0].messages).bolumler.find((section) => section.kimlik === 'faaliyetler');
    assert.deepEqual(faaliyet.bilesenler.izinli, [{ tur: 'tablo', en_cok: 1 }]);
    assert.deepEqual(freeBlocks(view).filter((block) => block.kimlik.startsWith('faaliyetler:')).map((block) => block.tur), ['tablo']);
    assert.deepEqual(componentIssues(view).filter((issue) => issue.bolum === 'faaliyetler').map((issue) => issue.kod), ['IZIN', 'IZIN', 'IZIN']);
  });
  assert.throws(() => studioConfig.validateStudioConfig(config({ bilesenler: { bolumler: [{ bolum: 'faaliyetler', bicimler: 'tumu' }] } }), { now: new Date('2026-11-10T09:00:00+03:00') }),
    (error) => error.code === 'STUDIO_PRESENTATION_INVALID', 'akıllı yapıda bölüm tercihi reddedilir');
});


test('isteğe bağlı bileşen biçimleri: bozuk tablo yerel sorun verir, null öneri sayılmaz, geçerli metin ve ölçüler korunur', async () => {
  const gateway = studioGateway((request) => {
    const response = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    const chapter = response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    const scope = evidence.kanitlar.find(({ olcu }) => olcu === 'acik').id;
    chapter.bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Bozuk sütun', sutunlar: {}, satirlar: [{ hucreler: [{ tur: 'bos' }], kanitlar: [scope] }] } },
      { tur: 'tablo', veri: { baslik: 'Durum notları', sutunlar: [{ kimlik: 'not', baslik: 'Not', tur: 'metin' }],
        satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Planlanan işler' }], kanitlar: [scope] }] } },
      { tur: 'tablo', veri: { baslik: 'Görev durumu', sutunlar: [{ kimlik: 'not', baslik: 'Not', tur: 'metin' }, { kimlik: 'olcu', baslik: 'Sayı', tur: 'olcu', birim: 'adet' }],
        satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Açık görevler' }, { tur: 'gonderge', gonderge: scope }], kanitlar: [scope] }] } }
    ];
    response.bolumler[0].bilesenler = null;
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    assert.deepEqual(componentIssues(view).map(({ kod }) => kod), ['YAPI']);
    const [metin, karma] = freeBlocks(view);
    assert.equal(metin.sahip, 'model');
    assert.equal(karma.sahip, 'sunucu');
    assert.doesNotMatch(composition.reportComponentSourceNote(metin), /sunucu tarafından/u);
    assert.match(composition.reportComponentSourceNote(karma), /Tablo metni Bilgin önerisidir.*Tipli ölçüler/u);
    const section = view.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    assert.ok(section.kanitlar.includes(karma.veri.satirlar[0].hucreler[1].kanitlar[0]));
    assert.ok(view.belge.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bloklar.length);
  });
});

test('yazım iskeleti yalnızca bileşen kapasitesi olan bölümlerde öneri alanı gösterir', () => {
  const plan = {
    bolumler: [{ kimlik: 'faaliyetler' }, { kimlik: 'oncelikler' }],
    bilesenler: { bolumler: [{ bolum: 'faaliyetler', izinli: [] }, { bolum: 'oncelikler', izinli: [{ tur: 'madde_listesi', en_cok: 1 }] }] }
  };
  const closing = buildReportWriterClosingMessage(plan);
  const skeleton = JSON.parse(closing.split('\n').find((line) => line.startsWith('İSKELET: ')).slice('İSKELET: '.length));
  assert.deepEqual(skeleton.bolumler.map((section) => Object.hasOwn(section, 'bilesenler')), [false, true]);
});

test('bölüm tercihi: tür değişiminde tekrar sınırları, genel sunum daraltıldığında anlatı korunur', () => {
  const body = config({ yapi: { kip: 'ozel' }, bilesenler: { bolumler: [{
    bolum: 'faaliyetler', bicimler: [{ tur: 'tablo', en_cok: 1 }]
  }] } });
  let edited = body;
  for (const type of studioComponentChoices(body).filter((type) => type !== 'tablo')) edited = toggleStudioComponent(edited, 'faaliyetler', type);
  const [explicit] = edited.sunum.bilesenler.bolumler;
  assert.equal(explicit.bicimler.find(({ tur }) => tur === 'tablo').en_cok, 1);
  const prose = reconcileStudioComponents({ ...body, sunum: { ...body.sunum, gorseller: 'duzyazi_agirlikli' } });
  assert.deepEqual(prose.sunum.bilesenler.bolumler[0].bicimler.map(({ tur }) => tur), ['paragraf']);
  assert.equal(studioConfig.validateStudioConfig(prose, { now: new Date('2026-11-10T09:00:00+03:00') }).yapi.kip, 'ozel');
  assert.equal(studioConfig.validateStudioConfig(config({ yapi: { kip: 'ozel' }, bilesenler: null }), { now: new Date('2026-11-10T09:00:00+03:00') }).yapi, null);
});

test('bölüm tercihi: bütün uygun biçimler varsayılan sınırla seçilince genel sunumun varsayılanlarına dönülür', () => {
  for (const gorseller of ['temel', 'duzyazi_agirlikli']) {
    const body = config({ yapi: { kip: 'ozel' }, gorseller });
    const narrowed = toggleStudioComponent(body, 'faaliyetler', 'madde_listesi');
    const restored = toggleStudioComponent(narrowed, 'faaliyetler', 'madde_listesi');
    assert.deepEqual(restored.sunum.bilesenler.bolumler, []);
    const detailed = { ...restored, sunum: { ...restored.sunum, gorseller: 'ayrintili' } };
    const section = studioComponentSections(detailed).find(({ kimlik }) => kimlik === 'faaliyetler');
    assert.equal(section.varsayilan, true);
    assert.ok(section.secili.includes('tablo') && section.secili.includes('gosterge_karti') && section.secili.includes('grafik'));
  }
});

test('Word: sekiz sütuna pozitif genişlik ayırır, kart kopyalarının yer işaretini çoğaltmaz ve çizgi boşluklarını açıklar', async () => {
  const gateway = studioGateway((request) => {
    const response = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    const open = evidence.kanitlar.find(({ olcu }) => olcu === 'acik');
    const overdue = evidence.kanitlar.find(({ olcu }) => olcu === 'geciken');
    const gonderge = (item) => ({ tur: 'gonderge', gonderge: item.id });
    const chapter = response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    chapter.bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Sekiz sütunlu tablo', sutunlar: [
        { kimlik: 'not', baslik: 'Görev', tur: 'metin' },
        ...Array.from({ length: 7 }, (_, index) => ({ kimlik: `olcu_${index}`, baslik: `Durum ${index}`, tur: 'olcu', birim: 'adet' }))
      ], satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Dönem görevleri' }, ...Array(7).fill(gonderge(open))], kanitlar: [open.id] }] } },
      { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Açık görev', olcu: gonderge(open) }, { etiket: 'Geciken görev', olcu: gonderge(overdue) }] } },
      { tur: 'grafik', veri: { baslik: 'Görev çizgisi', birim: 'adet', cizim: 'cizgi', seriler: [{ ad: 'Görev',
        noktalar: [{ etiket: 'Açık', olcu: gonderge(open) }, { etiket: 'Eksik zaman', olcu: { tur: 'bos' } },
          { etiket: 'Gerçek sıfır', olcu: gonderge(overdue) }] }] } }
    ];
    assert.equal(overdue.deger, 0, 'sentetik gecikme sayısı sıfır');
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const assets = await loadStudioAssets();
    const parts = readZipEntries(assets.template);
    const source = parts.get('word/document.xml').toString('utf8');
    const marked = source.replace(/(<w:p[ >][^<]*(?:(?!<w:p[ >])[\s\S])*?\{\{G1_DEGER\}\}[\s\S]*?<\/w:p>)/u,
      (paragraph) => paragraph.replace('</w:p>', '<w:bookmarkStart w:id="701" w:name="SentetikKart"/><w:bookmarkEnd w:id="701"/></w:p>'));
    assert.notEqual(marked, source);
    parts.set('word/document.xml', Buffer.from(marked));
    const template = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(template, assets.style);
    const context = { ...deps, loadAssets: async () => ({ ...assets, template }) };
    const view = await generate(context, config({ gorseller: 'ayrintili' }));
    assert.deepEqual(componentIssues(view), []);
    const reviewed = await review(context, view);
    const document = await exportDocx(context, await approve(context, reviewed));
    const table = [...document.xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/gu)].map(([xml]) => xml).find((xml) => xml.includes('>Durum 6<'));
    const widths = [...table.matchAll(/<w:gridCol w:w="(-?\d+)"\/>/gu)].map(([, width]) => Number(width));
    assert.equal(widths.length, 8);
    assert.ok(widths.every((width) => width > 0));
    assert.equal(widths.reduce((sum, width) => sum + width), 9026);
    assert.equal([...document.xml.matchAll(/<w:bookmarkStart w:id="701"/gu)].length, 1);
    assert.equal([...document.xml.matchAll(/<w:bookmarkEnd w:id="701"/gu)].length, 1);
    assert.ok(paragraphs(document.xml).some(({ text }) => text.includes('Eksik zaman: Yetkili kayıtlarda değer yok') && text.includes('Gerçek sıfır: 0')));
    const chart = document.entries.get('word/charts/chart-bilesen1.xml').toString('utf8');
    assert.match(chart, /<c:pt idx="2"><c:v>0<\/c:v><\/c:pt>/u);
    assert.doesNotMatch(chart.slice(chart.indexOf('<c:numCache>')), /<c:pt idx="1">/u);
    assert.doesNotMatch(chart, /<c:dLbls>/u);
    parts.set('word/styles.xml', Buffer.from(parts.get('word/styles.xml').toString('utf8')
      .replace(/<w:style\b[^>]*w:styleId="BilginSekilAlani"[^>]*>[\s\S]*?<\/w:style>/u, '')));
    const legacyTemplate = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(legacyTemplate, assets.style);
    await assert.rejects(approve({ ...context, loadAssets: async () => ({ ...assets, template: legacyTemplate }) }, reviewed),
      (error) => error.code === 'STUDIO_ASSETS_UNAVAILABLE');
  });
});
