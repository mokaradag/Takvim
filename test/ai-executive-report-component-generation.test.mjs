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
import { MONTHLY_TEAM_LEADER, monthlyTeamReportSeed, MONTHLY_TEAM_NOW } from './helpers/monthlyTeamReportScenario.mjs';
import { executiveReportBenchmarkSeed, REPORT_BENCH_USERS } from './helpers/executiveReportBenchmarkSeed.mjs';
import { checkOoxmlElementOrder, parseDocxXml, readDocxStringProperties } from './helpers/docxXml.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { componentGateway, evidenceOf, planOf, proposalsFor } from './helpers/reportComponentScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { renderExecutiveReportDocx, validateExecutiveReportTemplate } = await import('../src/server/ai/report/reportDocx.js');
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
  for (const kapsam of [[], ['P-A', 'P-A'], ['P-A', ' '], ['P-A', null], ['P-A', 'P-C']]) {
    const evidence = { istek: { kapsam: { tur: 'projeler', kimlikler: ['P-A', 'P-B'] } }, kanitlar: [{ ...base, kapsam }] };
    const ref = { tur: 'gonderge', gonderge: base.id };
    assert.equal(composition.resolveReportMeasure(ref, composition.reportMeasureIndex(evidence), evidence).kod, 'OLCU');
  }
  for (const label of ['Şube Açılışı #1', 'Çalışma…', ' ', 'A\u0001', 'X'.repeat(161)]) {
    const evidence = { kanitlar: [{ ...base, kapsam: [label] }] };
    const result = composition.resolveReportMeasure({ tur: 'gonderge', gonderge: base.id }, composition.reportMeasureIndex(evidence), evidence);
    if (label.startsWith('Ş') || label.startsWith('Ç')) assert.equal(result.olcu.kapsam.kimlik, label);
    else assert.equal(result.kod, 'OLCU');
  }
  for (const [left, right] of [['P-A', 'P-B'], ['P A', 'ÇALIŞMA'], ['PRJ #1', 'PRJ #2']]) {
    const evidence = { ...PKG, kanitlar: [{ ...base, id: 'E1', kapsam: [left] }, { ...base, id: 'E2', kapsam: [right] }] };
    const index = composition.reportMeasureIndex(evidence);
    assert.deepEqual(composition.resolveReportMeasure({ tur: 'fark', eksilen: 'E1', cikan: 'E2' }, index, evidence), { kod: 'OLCU' });
    assert.deepEqual(composition.resolveReportMeasure({ tur: 'gonderge', gonderge: 'E1' }, index, evidence).olcu.kapsam, { tur: 'proje', kimlik: left });
  }
});

test('paylaşılan notlar: kısmi görünürlük ve farklı ölçüm dönemi notta belirtilir; dayanak yazılmaz', () => {
  const partial = composition.reportPartialMeasureRefs(PKG.kanitlar);
  assert.deepEqual([...partial], ['E5']);
  const card = (ref) => ({ tur: 'gosterge_karti', kaynaklar: [ref], veri: { kartlar: [{ etiket: 'Ölçü', olcu: resolve({ tur: 'gonderge', gonderge: ref }).olcu }] } });
  assert.match(composition.reportComponentSourceNote(card('E5'), partial), /yalnızca yetkili görünür görevleri yansıtır/u);
  assert.equal(composition.reportComponentSourceNote(card('E1'), partial), '', 'söylenecek bir şey yoksa not yazılmaz');
  const measure = resolve({ tur: 'gonderge', gonderge: 'E5' }).olcu;
  const REPORT = { donem: measure.donem, veri_ani: '2026-11-09T08:30:00+03:00' };
  assert.equal(composition.reportMeasureNote(measure), '2–8 Kasım 2026 · P-A');
  assert.equal(composition.reportMeasureNote(measure, REPORT), 'P-A', 'rapor dönemi üst bilgide ve kaynak notundadır; kartta yinelenmez');
  const chart = { tur: 'grafik', kaynaklar: ['E5'], veri: { baslik: 'Görevler', cizim: 'cubuk', seriler: [{ ad: 'Tamamlanan', noktalar: [{ etiket: 'P-A', olcu: measure }] }] } };
  assert.match(composition.reportComponentSourceNote(chart), /^Ölçüm dönemi: 2–8 Kasım 2026\./u);
  assert.equal(composition.reportComponentSourceNote(chart, new Set(), REPORT), '');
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
    const messages = gateway.calls[0].messages;
    assert.match(messages[0].content, /"bilesenler"/u);
    for (const field of ['gonderge', 'eksilen', 'cikan']) {
      assert.ok(messages[0].content.includes(field) && messages.at(-1).content.includes(field));
    }
    // Son kabul kapısı: sunucu görselleri açıkken kart ve grafiklerin tekrar kuralları ayrıdır.
    // Az veriye grafik önerilmez ve paralel öğeler madde ile verilir.
    const saved = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime()).entry;
    const keys = [...composition.reportServerShownValues(saved.evidencePackage)];
    assert.ok(keys.length && messages.at(-1).content.includes(keys.join(', ') + '.'));
    assert.match(messages.at(-1).content, /Az veri için grafik çizme: çizgi grafik aynı ölçünün her seride aynı hizadaki en az üç ardışık dönemini/u);
    assert.match(messages.at(-1).content, /tek bir değer bile kart grubunu eler.*Grafik en az bir yeni değer veya yeni bir yüzde dağılımı sunmalı/u);
    assert.match(messages.at(-1).content, /Grafikte bu ölçüleri ancak yeni bir değer/u);
    assert.match(messages[0].content, /Yönetici değerlendirmesinde yalnızca o bölümde izinli.*Önceliklerde yalnızca o bölümde izinli/u);
    assert.match(messages.at(-1).content, /Paralel ve kısa öğeleri madde ile ver/u);
    // Yığılmış alan ve zaman çizelgesi yazara önerilmez.
    assert.deepEqual(composition.REPORT_SERVER_CHART_KINDS, ['yigilmis_alan', 'zaman_cizelgesi']);
    for (const kind of composition.REPORT_CHART_KINDS) assert.equal(messages.at(-1).content.includes(`"${kind}"`), !composition.REPORT_SERVER_CHART_KINDS.includes(kind), kind);
    assert.match(messages.at(-1).content, /toplam en çok 12 bileşen/u);
    assert.ok(messages.at(-1).content.includes('[a-z][a-z0-9_]{0,23}'));
    const blocks = freeBlocks(view);
    const types = new Set(view.kompozisyon.bolumler.flatMap((section) => section.bloklar.map((block) => block.tur)));
    for (const type of ['paragraf', 'alt_baslik', 'madde_listesi', 'numarali_liste', 'tablo', 'gosterge_karti', 'grafik', 'vurgu_kutusu']) assert.ok(types.has(type), type);
    // Bileşen kimliği tür sırasıyla verilir; reddedilen öneri numarasını korur (kimlik konum değildir). Proje tablosunu
    // (Tablo 1) yineleyen grafik (`faaliyetler:grafik.1`) düşer, numarası başka bileşene verilmez.
    assert.deepEqual(blocks.filter((block) => block.kimlik.startsWith('faaliyetler:')).map((block) => block.kimlik),
      ['faaliyetler:alt_baslik.1', 'faaliyetler:tablo.1', 'faaliyetler:madde_listesi.1']);
    for (const block of blocks) {
      assert.equal(block.sahip, composition.REPORT_DATA_COMPONENTS.includes(block.tur) ? 'sunucu' : 'model', block.kimlik);
    }
    // Öne çıkan tespit bölümün ilk cümlesidir; serbest bileşenler anlatıdan hemen sonra, kartlardan önce gelir.
    const opening = view.kompozisyon.bolumler.find((section) => section.kimlik === 'yonetici_degerlendirmesi');
    assert.deepEqual(opening.bloklar.map((block) => block.icerik), ['one_cikan_tespit', 'anlati', 'bilesen', 'gosterge_kartlari']);
    const cards = blocks.find((block) => block.tur === 'gosterge_karti');
    const evidence = evidenceOf(gateway.calls[0].messages);
    const value = (name) => evidence.kanitlar.find((item) => item.olcu === name && item.kapsam.length > 1).deger;
    // Model kartı sunucu kartlarında olmayan bir değeri gösterir; grafik dönem hareketini kesitle birlikte verir.
    assert.deepEqual(cards.veri.kartlar.map((card) => card.olcu.deger), [value('history.undatedDone')]);
    const chart = blocks.find((block) => block.kimlik === 'one_cikan_gelismeler:grafik.1');
    assert.deepEqual(chart.veri.seriler[0].noktalar.map((point) => point.olcu.deger), [value('hareket'), value('tamamlanan'), value('acik')]);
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
      // Sunucunun proje tablosu (Tablo 1) aynı proje değerlerini gösterir; grafikle yeniden çizilmez.
      ['faaliyetler', 'grafik', 'TEKRAR'],
      ['faaliyetler', 'tablo', 'OLCU'],
      // İki noktalı, dönemsiz çizgi grafik az veri için uygun değildir.
      ['oncelikler', 'grafik', 'UYGUNLUK'],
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
    // Kanonik stilde kartlar açık görev dağılımını gösterdiğinden sunucu Şekil 1'i çizmez; proje tablosunu yineleyen
    // grafik düştüğünden geriye modelin sütun grafiği ile sunucunun zaman çizelgesi kalır.
    assert.equal(view.sunum.sekil1, null);
    assert.deepEqual(expected('Şekil'), [1, 2], 'bileşen şekilleri numaralanır');
    assert.deepEqual(expected('Şekil'), expected('Şekil').map((_, index) => index + 1), 'numaralar kesintisiz');
    assert.ok(texts.some((text) => text.startsWith('Tablo') && text.includes('Proje bazında dönemde tamamlanan görevler')));
    assert.ok(texts.some((text) => /yalnızca yetkili görünür görevleri yansıtır/u.test(text)), 'kısmi görünürlük notu');
    const partialRefs = composition.reportPartialMeasureRefs(view.kanitlar);
    for (const block of freeBlocks(view).filter(composition.reportComponentHasMeasures)) {
      const note = composition.reportComponentSourceNote(block, partialRefs, view.kompozisyon.rapor);
      assert.ok(!note || texts.includes(note), note);
    }
    assert.ok((document.xml.match(/<w:tblHeader\/>/gu) ?? []).length >= 2, 'bileşen tablosu başlık satırını yineler');
    const componentTable = [...document.xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/gu)].map((match) => match[0]).find((table) => table.includes('>Tamamlanan<'));
    assert.ok(componentTable, 'bileşen tablosu bulundu');
    assert.equal(/w:lastRow="1"|w:val="0060"/u.test(componentTable), false, 'bileşen tablosunda toplam satırı vurgusu yok');
    assert.equal(document.props.get('BilginKompozisyonSurumu'), composition.REPORT_COMPOSITION_SCHEMA_V3);
    assert.equal(Number(document.props.get('BilginBilesenSayisi')), freeBlocks(view).length);
    const charts = [...document.entries.keys()].filter((name) => /^word\/charts\/chart-bilesen\d+\.xml$/u.test(name));
    assert.equal(charts.length, freeBlocks(view).filter((block) => block.tur === 'grafik').length);
    const chartKinds = charts.map((name) => document.entries.get(name).toString('utf8'));
    // Az veriye çizgi grafik ve Tablo 1'i yineleyen yatay çubuk eklenmez: belgede sütun grafik ve zaman çizelgesi vardır.
    assert.deepEqual(freeBlocks(view).filter((block) => block.tur === 'grafik').map((block) => block.veri.cizim), ['cubuk', 'zaman_cizelgesi']);
    assert.deepEqual(chartKinds.map((xml) => /<c:barDir val="(\w+)"\/>/u.exec(xml)?.[1] ?? (xml.includes('<c:lineChart>') ? 'cizgi' : '?')), ['col', 'bar']);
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
    assert.deepEqual(componentIssues(prose).filter((issue) => issue.kod !== 'IZIN').map(({ bilesenTuru, kod }) => [bilesenTuru, kod]), [['alt_baslik', 'YAPI']]);
    // Sorunsuz senaryoda üç veri bileşeni (kart, grafik ve tablo) anlatı odaklı sunumda izinli değildir.
    assert.equal(componentIssues(prose).filter((issue) => issue.kod === 'IZIN').length, 3);
    assert.ok(!freeBlocks(prose).some((block) => block.tur === 'alt_baslik'));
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
    // Alt başlık ve madde listesi bu bölümde seçilmediğinden izinli değildir.
    assert.deepEqual(componentIssues(view).filter((issue) => issue.bolum === 'faaliyetler').map((issue) => [issue.bilesenTuru, issue.kod]), [['alt_baslik', 'IZIN'], ['madde_listesi', 'IZIN']]);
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
    assert.doesNotMatch(composition.reportComponentSourceNote(karma), /Bilgin|Tipli|Dayanak/u);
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

test('Word: sekiz sütuna pozitif genişlik ayırır, kart kopyalarının yer işaretini çoğaltmaz ve grafik boşluklarını açıklar', async () => {
  const gateway = studioGateway((request) => {
    const response = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    const open = evidence.kanitlar.find(({ olcu }) => olcu === 'acik');
    const overdue = evidence.kanitlar.find(({ olcu }) => olcu === 'geciken');
    const moved = evidence.kanitlar.find(({ olcu }) => olcu === 'hareket');
    const undated = evidence.kanitlar.find(({ olcu }) => olcu === 'history.undatedDone');
    const prior = evidence.turetilmis.find(({ tur }) => tur === 'karsilastirma').girdiler[1];
    const gonderge = (item) => ({ tur: 'gonderge', gonderge: item.id });
    const chapter = response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    chapter.bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Sekiz sütunlu tablo', sutunlar: [
        { kimlik: 'not', baslik: 'Görev', tur: 'metin' },
        ...Array.from({ length: 7 }, (_, index) => ({ kimlik: `olcu_${index}`, baslik: `Durum ${index}`, tur: 'olcu', birim: 'adet' }))
      ], satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Dönem görevleri' }, ...Array(7).fill(gonderge(open))], kanitlar: [open.id] }] } },
      // Kart sunucu kartlarını ve proje tablosunu yinelemez (TEKRAR); grafik bir eksik değerle birlikte üç bilinen değer
      // taşır (UYGUNLUK değil).
      { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Tarihsiz tamamlanan', olcu: gonderge(undated) },
        { etiket: 'Önceki tamamlanmalar', olcu: { tur: 'gonderge', gonderge: prior } }] } },
      { tur: 'grafik', veri: { baslik: 'Görev görünümü', birim: 'adet', cizim: 'cubuk', seriler: [{ ad: 'Görev_x0041_',
        noktalar: [{ etiket: 'Açık_x000D_', olcu: gonderge(open) }, { etiket: 'Eksik zaman', olcu: { tur: 'bos' } },
          { etiket: 'Gerçek sıfır', olcu: gonderge(overdue) }, { etiket: 'Hareket', olcu: gonderge(moved) }] }] } }
    ];
    assert.equal(overdue.deger, 0, 'sentetik gecikme sayısı sıfır');
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const assets = await loadStudioAssets();
    const parts = readZipEntries(assets.template);
    const source = parts.get('word/document.xml').toString('utf8');
    const marked = source.replaceAll('<w:pStyle w:val="Caption"/>', '$&<w:keepNext w:val="0"/><w:jc w:val="left"/>')
      .replace(/(<w:p[ >][^<]*(?:(?!<w:p[ >])[\s\S])*?\{\{G1_DEGER\}\}[\s\S]*?<\/w:p>)/u,
      (paragraph) => paragraph.replace('</w:p>', '<w:bookmarkStart w:id="701" w:name="SentetikKart"/><w:bookmarkEnd w:id="701"/></w:p>'));
    assert.notEqual(marked, source);
    parts.set('word/document.xml', Buffer.from(marked));
    const template = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(template, assets.style);
    const style = structuredClone(assets.style);
    style.gorseller.gosterge_kartlari = ['acik', 'geciken', 'yaklasan_7_gun'];
    const context = { ...deps, loadAssets: async () => ({ ...assets, template, style }) };
    const body = config({ gorseller: 'ayrintili' });
    body.istek.karsilastirma = 'onceki_donem';
    const view = await generate(context, body);
    assert.deepEqual(componentIssues(view), []);
    const reviewed = await review(context, view);
    const document = await exportDocx(context, await approve(context, reviewed));
    const caption = paragraphs(document.xml).find(({ text }) => text.includes('Şekil 1') && text.includes('Görev görünümü'));
    assert.ok(caption);
    const captionXml = [...document.xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].find(([xml]) => xml.includes('Görev görünümü') && xml.includes('Caption'))[0];
    assert.equal(captionXml.match(/<w:keepNext\b/gu)?.length, 1);
    assert.ok(captionXml.includes('<w:keepNext/>'));
    assert.equal(captionXml.match(/<w:jc\b/gu)?.length, 1);
    assert.match(captionXml, /<w:ind /u);
    const table = [...document.xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/gu)].map(([xml]) => xml).find((xml) => xml.includes('>Durum 6<'));
    const widths = [...table.matchAll(/<w:gridCol w:w="(-?\d+)"\/>/gu)].map(([, width]) => Number(width));
    assert.equal(widths.length, 8);
    assert.ok(widths[0] >= 2700 && widths.slice(1).every((width) => width >= 900));
    assert.ok(widths.every((width) => width > 0));
    assert.equal(widths.reduce((sum, width) => sum + width), 9026);
    for (const label of ['Tarihsiz tamamlanan', 'Önceki tamamlanmalar']) assert.ok(paragraphs(document.xml).some(({ text }) => text === label));
    assert.equal([...document.xml.matchAll(/<w:bookmarkStart w:id="701"/gu)].length, 1);
    assert.equal([...document.xml.matchAll(/<w:bookmarkEnd w:id="701"/gu)].length, 1);
    // Sütun grafikte gerçek sıfır çizilir; yalnızca eksik değer grafiğin altındaki notta açıklanır (sıfır sayılmaz).
    assert.ok(paragraphs(document.xml).some(({ text }) => text.includes('Eksik zaman: Yetkili kayıtlarda değer yok') && !text.includes('Gerçek sıfır')));
    const chart = document.entries.get('word/charts/chart-bilesen1.xml').toString('utf8');
    assert.match(chart, /<c:pt idx="2"><c:v>0<\/c:v><\/c:pt>/u);
    assert.doesNotMatch(chart.slice(chart.indexOf('<c:numCache>')), /<c:pt idx="1">/u);
    // Sütunun değer etiketi ucundadır; boş noktanın değeri olmadığından etiketi de yoktur ve boşluk olarak çizilir.
    assert.match(chart, /<c:dLbls>[\s\S]*<c:dLblPos val="outEnd"\/>/u);
    assert.match(chart, /<c:valAx>[\s\S]*<c:delete val="1"\/>/u);
    assert.match(chart, /<c:dispBlanksAs val="gap"\/>/u);
    assert.match(chart, /<c:legend>/u);
    assert.match(chart, /Görev_x0041_/u);
    const workbook = readZipEntries(document.entries.get('word/embeddings/bilesen-verisi1.xlsx'));
    const sheet = workbook.get('xl/worksheets/sheet1.xml').toString('utf8');
    assert.match(sheet, /Görev_x005F_x0041_/u);
    assert.match(sheet, /Açık_x005F_x000D_/u);
    parts.set('word/styles.xml', Buffer.from(parts.get('word/styles.xml').toString('utf8')
      .replace(/<w:style\b[^>]*w:styleId="BilginSekilAlani"[^>]*>[\s\S]*?<\/w:style>/u, '')));
    const legacyTemplate = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(legacyTemplate, assets.style);
    await assert.rejects(approve({ ...context, loadAssets: async () => ({ ...assets, template: legacyTemplate }) }, reviewed),
      (error) => error.code === 'STUDIO_ASSETS_UNAVAILABLE');
  });
});

test('bileşenli kayıt, önizlemeden sonra kapsam kalkarsa içerik döndürmez', async () => {
  await withStudioStack({ gateway: componentGateway() }, async ({ deps, stack }) => {
    const view = await generate(deps, config());
    const belge = structuredClone(view.belge);
    belge.bolumler[0].bloklar[0].parcalar = [{ metin: 'Yeni değerlendirme.' }];
    stack.db.executiveScope.splice(0);
    await assert.rejects(svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } }),
      (error) => error.code === 'STUDIO_DRAFT_INVALIDATED' && error.details.neden === 'yetki');
  });
});

test('ölçü karşılaştırması nüfusu, tamlığı, kesit anını ve sayım türünü gözetir', () => {
  const check = (change, cell) => {
    const pkg = structuredClone(PKG);
    change(pkg);
    return composition.resolveReportMeasure(cell, composition.reportMeasureIndex(pkg), pkg);
  };
  const fark = { tur: 'fark', eksilen: 'E2', cikan: 'E3' };
  for (const change of [{ tamlik: 'partial' }, { kayit_kapsami: 'partial' }, { veri_ani: '2026-11-09T06:30:00Z' },
    { olcu: 'history.undatedDone' }, { olcu: 'hareket' }]) {
    assert.deepEqual(check((pkg) => Object.assign(pkg.kanitlar[2], change), fark), { kod: 'OLCU' });
    assert.deepEqual(check((pkg) => Object.assign(pkg.kanitlar[2], change, { deger: null }), fark), { kod: 'OLCU' });
  }
  for (const cell of [{ tur: 'oran', pay: 'E3', payda: 'E2' }, { tur: 'gonderge', gonderge: 'F1' }]) {
    for (const field of ['ekip', 'sorumlu', 'birim', 'mudurluk', 'direktorluk', 'genel_mudurluk']) {
      assert.deepEqual(check((pkg) => { pkg.kanitlar[2][field] = 'Diğer'; }, cell), { kod: 'OLCU' });
    }
    assert.deepEqual(check((pkg) => { pkg.turetilmis[0].deger.oran_yuzde = 24; }, cell), { kod: 'OLCU' });
    assert.equal(check((pkg) => {
      pkg.kanitlar[1].deger = 6;
      pkg.turetilmis[0].deger.oran_yuzde = 33.3;
      pkg.kanitlar[1].veri_ani = '2026-11-08T22:00:00Z';
      pkg.kanitlar[2].veri_ani = '2026-11-09T01:00:00+03:00';
    }, cell).olcu.donem.baslangic, '2026-11-09');
  }
});

test('yerel eleme alt başlığı başka içeriğe taşımaz, geçerli kardeşleri ardışık sıralar', () => {
  const liste = { tur: 'madde_listesi', veri: { ogeler: [{ metin: 'Kontrol', kanitlar: ['E1'] }] } };
  const tablo = { tur: 'tablo', veri: { baslik: 'Sonuç', sutunlar: [
    { tur: 'metin', kimlik: 'ad', baslik: 'Ad' }, { tur: 'olcu', kimlik: 'adet', baslik: 'Adet', birim: 'adet' }
  ], satirlar: [{ hucreler: [{ tur: 'metin', metin: 'Durum' }, { tur: 'bos' }], kanitlar: ['E1'] }] } };
  const pkg = structuredClone(PKG);
  pkg.kanitlar.push({ ...pkg.kanitlar[4], id: 'E8', kapsam: ['P-B'] },
    { ...pkg.kanitlar[0], id: 'E9', olcu: 'hareket' },
    { ...pkg.kanitlar[0], id: 'E10', donem: { baslangic: '2026-10-26', bitis: '2026-11-01' } });
  const run = (items) => composition.assembleSectionComponents(items, { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' },
    izinli: composition.REPORT_MODEL_COMPONENT_TYPES.map((tur) => ({ tur, en_cok: 3 })), evidencePackage: pkg, knownRefs: new Set(composition.reportMeasureIndex(pkg).keys()) });
  const result = run([{ tur: 'alt_baslik', veri: { metin: 'Sonuçlar' } }, tablo, liste, liste]);
  assert.deepEqual(result.bilesenler.map(({ tur, sira }) => [tur, sira]), [['madde_listesi', 1], ['madde_listesi', 2]]);
  assert.deepEqual(result.sorunlar.map(({ kod }) => kod).sort(), ['VERI_YOK', 'YAPI']);
  const grafik = (refs) => ({ tur: 'grafik', veri: { baslik: 'Akış', cizim: 'cizgi', birim: 'adet',
    seriler: [{ ad: 'Adet', noktalar: refs.map((gonderge) => ({ etiket: gonderge, olcu: { tur: 'gonderge', gonderge } })) }] } });
  // Sonuç: kabul, ölçü hatası (OLCU) ya da ölçüleri geçerli ama az veri taşıyan grafik (UYGUNLUK). Ölçü denetimi
  // yoğunluktan önce çalışır; iki noktalı grafikler bağları doğruysa yalnızca uygunluk nedeniyle düşer.
  const outcome = (item) => { const out = run([item]); return out.bilesenler.length === 1 ? 'kabul' : out.sorunlar[0].kod; };
  assert.equal(outcome(grafik(['E1', 'E2'])), 'OLCU');
  assert.equal(outcome(grafik(['E1', 'E9'])), 'OLCU');
  assert.equal(outcome(grafik(['E1', 'E10'])), 'UYGUNLUK');
  // Aynı ölçünün ardışık üç dönemi eğilim çizgisidir; ters sıralı dönemler eğilim sayılmaz.
  pkg.kanitlar.push({ ...pkg.kanitlar[0], id: 'E11', donem: { baslangic: '2026-10-19', bitis: '2026-10-25' } });
  assert.equal(outcome(grafik(['E11', 'E10', 'E1'])), 'kabul');
  assert.equal(outcome(grafik(['E1', 'E10', 'E11'])), 'UYGUNLUK');
  assert.equal(outcome(grafik(['E5', 'E8'])), 'UYGUNLUK');
  pkg.kanitlar.find(({ id }) => id === 'E9').deger = null;
  assert.equal(outcome(grafik(['E1', 'E9'])), 'OLCU');
  assert.equal(outcome(grafik(['E1', 'E6'])), 'UYGUNLUK');
  for (const cizim of ['cizgi', 'yatay_cubuk']) {
    const chart = grafik(['E5', 'E8']);
    chart.veri.cizim = cizim;
    const [a, b] = chart.veri.seriler[0].noktalar;
    a.etiket = 'P-B';
    b.etiket = 'P-A';
    assert.equal(outcome(chart), 'OLCU');
    a.etiket = 'P-A';
    b.etiket = 'P-B';
    assert.equal(outcome(chart), 'UYGUNLUK');
  }
  const karisik = grafik(['F1', 'E6']);
  karisik.veri.cizim = 'cubuk';
  karisik.veri.birim = 'yuzde';
  assert.equal(outcome(karisik), 'OLCU');
  karisik.veri.seriler[0].noktalar[1].olcu = { tur: 'bos' };
  assert.equal(outcome(karisik), 'UYGUNLUK');
  const row = tablo.veri.satirlar[0];
  for (const [ref, other] of [['E5', 'E1'], ['E1', 'E10'], ['E2', 'E3'], ['E3', 'E2']]) {
    row.kanitlar = [ref];
    row.hucreler[1] = { tur: 'gonderge', gonderge: other };
    assert.equal(run([tablo]).sorunlar[0].kod, 'OLCU');
    row.kanitlar.push(other);
    assert.equal(run([tablo]).bilesenler.length, 1);
    row.kanitlar = [ref];
    row.hucreler[1].gonderge = ref;
    assert.equal(run([tablo]).bilesenler.length, 1);
  }
  row.hucreler[1] = { tur: 'fark', eksilen: 'E2', cikan: 'E3' };
  assert.equal(run([tablo]).bilesenler.length, 1);
  row.hucreler[1] = { tur: 'gonderge', gonderge: 'E8' };
  row.kanitlar = ['E5'];
  assert.equal(run([tablo]).sorunlar[0].kod, 'OLCU');
  row.kanitlar.push('E8');
  assert.equal(run([tablo]).bilesenler.length, 1);
});

test('son kompozisyon çözülmemiş ölçüyü, yanlış sahibi ve dizi olmayan kaynakları kabul etmez', async () => {
  await withStudioStack({ gateway: componentGateway() }, async ({ deps }) => {
    const view = await generate(deps, config());
    const { style } = await loadStudioAssets();
    const check = (change) => {
      const copy = structuredClone(view);
      const blocks = freeBlocks(copy);
      change(blocks.find((b) => b.tur === 'gosterge_karti'), blocks.find((b) => b.tur === 'tablo'), copy.kompozisyon.bolumler[0]);
      return composition.validateReportCompositionV3(copy.kompozisyon, { style });
    };
    check(() => {});
    assert.throws(() => check((card) => {
      const first = card.veri.kartlar[0];
      first.olcu = { tur: 'gonderge', gonderge: first.olcu.kanitlar[0] };
    }));
    assert.throws(() => check((card, table) => { table.veri.satirlar[0].kanitlar = []; }));
    assert.throws(() => check((card, table, section) => { section.bloklar.find(({ icerik }) => icerik === 'bilesen').sahip = 'kullanici'; }));
    assert.throws(() => check((card) => {
      card.sahip = 'model';
      card.kaynaklar = [];
      for (const item of card.veri.kartlar) item.olcu = { tur: 'bos' };
    }));
    assert.throws(() => check((card, table, section) => {
      section.kaynaklar = { ...section.kaynaklar, length: section.kaynaklar.length };
    }));
  });
});

test('özel sunumda hazır ayar kapalı bölümü korur, başlık ve kapasite planla eşleşir', () => {
  const body = config({ yapi: { kip: 'ozel' } });
  body.yazim.kapali_bolumler = ['riskler'];
  const headings = { headings: { yonetici_degerlendirmesi: 'Yönetim Özeti' } };
  const opening = studioComponentSections(body, headings)[0];
  assert.equal(opening.baslik, 'Yönetim Özeti');
  assert.ok(!opening.secili.includes('gosterge_karti'));
  assert.deepEqual(studioConfig.applyStudioPreset(body, 'ust_yonetim_ozeti').yazim.kapali_bolumler, ['riskler']);
  const bolum = 'faaliyetler';
  const plan = composition.buildReportComponentPlan({ bolumler: [{ kimlik: bolum }] }, {
    gorseller: 'temel', bolumler: [{ bolum, bicimler: [{ tur: 'alt_baslik', en_cok: 1 }] }]
  });
  assert.deepEqual(plan.bolumler[0].izinli, []);
  const saved = config({ yapi: { kip: 'ozel' }, bilesenler: { bolumler: [{ bolum, bicimler: [{ tur: 'alt_baslik', en_cok: 1 }] }] } });
  assert.equal(reconcileStudioComponents(saved), saved);
  const active = (state) => studioComponentSections(state).find((entry) => entry.kimlik === bolum).secili;
  assert.deepEqual(active(saved), []);
  const edited = toggleStudioComponent(saved, bolum, 'madde_listesi');
  assert.deepEqual(active(edited), ['alt_baslik', 'madde_listesi']);
  const hidden = toggleStudioComponent(edited, bolum, 'madde_listesi');
  assert.deepEqual(active(hidden), []);
  assert.deepEqual(toggleStudioComponent(hidden, bolum, 'madde_listesi'), edited);
  const disabled = toggleStudioComponent(edited, bolum, 'alt_baslik');
  assert.deepEqual(active(toggleStudioComponent(toggleStudioComponent(disabled, bolum, 'madde_listesi'), bolum, 'madde_listesi')), ['madde_listesi']);
  assert.equal(edited.sunum.bilesenler.bolumler[0].bicimler.find(({ tur }) => tur === 'alt_baslik').en_cok, 1);
  const explicit = config({ yapi: { kip: 'ozel' }, bilesenler: { bolumler: [{ bolum, bicimler: 'tumu' }] } });
  assert.ok(studioComponentSections(explicit).find((entry) => entry.kimlik === bolum).varsayilan);
});

test('Word yalnızca taslağın bileşenlerini ve planın görsel sunumunu kabul eder', async () => {
  await withStudioStack({ gateway: componentGateway({ faulty: false }) }, async ({ deps }) => {
    const view = await generate(deps, config());
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const { template, style } = await loadStudioAssets();
    const input = { template, style, plan: entry.plan, draft: entry.draft, evidencePackage: entry.evidencePackage,
      kunye: { hazirlayan: 'Yönetici', hazirlanmaAni: entry.evidencePackage.veri_ani }, kompozisyon: view.kompozisyon };
    const render = (extra) => renderExecutiveReportDocx({ ...input, ...extra });
    const changed = structuredClone(view);
    freeBlocks(changed).find(({ tur }) => tur === 'gosterge_karti').veri.kartlar[0].olcu.deger = 654321;
    for (const extra of [{ kompozisyon: null }, { kompozisyon: changed.kompozisyon }, { secenekler: { gorseller: 'duzyazi_agirlikli' } }]) {
      assert.throws(() => render(extra), (error) => error.code === 'REPORT_DOCX_COMPONENT_INVALID');
    }
    const result = render({});
    // Sunucu kartları ve modelin tek kartı (kartları yinelemeyen değer) sayılır.
    assert.equal(result.ozet.gostergeKartlari, view.sunum.kartlar.length + 1);
    const xml = readZipEntries(result.buffer).get('word/document.xml').toString('utf8');
    assert.deepEqual([...xml.matchAll(/<wp:docPr [^>]*name="Şekil (\d+)"/gu)].map((match) => Number(match[1])), Array.from({ length: result.ozet.sekiller }, (_, i) => i + 1));
    assert.match(xml, /PRJ-UFUK/u);
    assert.doesNotMatch(xml, /Sayılar, tablolar ve grafikler sunucu/u, 'metin tablosu hesaplanmış sayılmaz');
    assert.match(xml, /Sayısal değerler ve grafik verileri sunucu/u);
    const parts = readZipEntries(template);
    const alias = new Map(parts);
    const source = parts.get('word/document.xml').toString('utf8')
      .replace('<w:document ', '<w:document xmlns:b="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ')
      .replace('<w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t xml:space="preserve">Şekil ',
        '<b:pPr><w:pStyle w:val="Caption"/><b:keepNext w:val="0"/><b:ind w:left="17"/></b:pPr><w:r><w:t xml:space="preserve">Şekil ');
    assert.ok(source.includes('<b:pPr>'));
    alias.set('word/document.xml', Buffer.from(source));
    const aliased = writeOoxmlPackage([...alias]);
    validateExecutiveReportTemplate(aliased, style);
    const aliasedXml = readZipEntries(render({ template: aliased }).buffer).get('word/document.xml').toString('utf8');
    assert.match(aliasedXml, /<b:pPr><w:pStyle w:val="Caption"\/><w:keepNext\/><w:ind w:left="2031" w:right="2031"\/><w:contextualSpacing\/><\/b:pPr>/u);
    const custom = structuredClone(style);
    custom.sablon.belge_ozellikleri.bilginbilesensayisi = 'Örnek';
    const props = parts.get('docProps/custom.xml').toString('utf8');
    parts.set('docProps/custom.xml', Buffer.from(props.replace('</Properties>',
      '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="24" name="bilginbilesensayisi"><vt:lpwstr>Örnek</vt:lpwstr></property></Properties>')));
    const output = render({ template: writeOoxmlPackage([...parts]), style: custom });
    const names = readDocxStringProperties(readZipEntries(output.buffer).get('docProps/custom.xml').toString('utf8'));
    assert.equal(names.has('bilginbilesensayisi'), false);
    assert.equal(names.get('BilginBilesenSayisi'), String(freeBlocks(view).length));
    const styles = parts.get('word/styles.xml').toString('utf8');
    const reviewed = await review(deps, view);
    for (const name of ['BilginTabloBasligi', 'BilginTabloMetni', 'Caption']) {
      parts.set('word/styles.xml', Buffer.from(styles.replaceAll(name, 'OzelStil')));
      const modified = writeOoxmlPackage([...parts]);
      validateExecutiveReportTemplate(modified, custom);
      assert.throws(() => render({ template: modified, style: custom }),
        (error) => error.code === 'REPORT_DOCX_TEMPLATE_INVALID' && error.reason === 'bilesen_stilleri');
      await assert.rejects(approve({ ...deps, loadAssets: async () => ({ style: custom, template: modified }) }, reviewed),
        (error) => error.code === 'STUDIO_ASSETS_UNAVAILABLE');
    }
  });
});

test('bileşen önerilmeyen v3 taslağı onaylanır ve anlatı odaklı Word belgesi verir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const view = await generate(deps, config({ gorseller: 'duzyazi_agirlikli' }));
    assert.equal(freeBlocks(view).length, 0);
    const document = await exportDocx(deps, await approve(deps, await review(deps, view)));
    assert.equal(document.props.get('BilginBilesenSayisi'), '0');
    assert.equal(document.props.get('BilginGorselTercihi'), 'duzyazi_agirlikli');
  });
});

test('vurgu ve liste öğesinin kaynakları düzenleme ve Word aktarımında kendi metinlerini izler', async () => {
  const gateway = studioGateway((request) => {
    const response = JSON.parse(writerResponseFor(request.messages));
    const section = response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    section.bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Dayanaklar', sutunlar: [{ kimlik: 'not', baslik: 'Not', tur: 'metin' }],
        satirlar: ['E3', 'B1'].map((ref) => ({ hucreler: [{ tur: 'metin', metin: 'Durum' }], kanitlar: [ref] })) } },
      { tur: 'vurgu_kutusu', veri: { nitelik: 'bilgi', metin: 'Ek değerlendirme', kanitlar: ['B1'] } },
      { tur: 'madde_listesi', veri: { ogeler: [{ metin: 'Görev durumu', kanitlar: ['E3'] },
        { metin: 'Birleşik sonuç', kanitlar: ['B1', 'E3'] }] } }
    ];
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async (stack) => {
    const deps = { ...stack.deps, sourcesFlag: () => true };
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config(), kaynaklar: { ekBilgi: 'Ek değerlendirme' } } });
    assert.deepEqual(componentIssues(view), []);
    const section = view.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    assert.ok(section.kanitlar.includes('B1') && section.kanitlar.includes('E3'));
    const belge = structuredClone(view.belge);
    belge.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bloklar[0].parcalar[0].metin += ' Ek yorum.';
    const saved = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, belge } });
    assert.deepEqual(freeBlocks(saved), freeBlocks(view));
    const current = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const document = await exportDocx(deps, await approve(deps, await review(deps, current)));
    const text = paragraphs(document.xml).map((item) => item.text).join(' ');
    const table = freeBlocks(view).find(({ tur }) => tur === 'tablo');
    const note = composition.reportComponentSourceNote(table, new Set(), view.kompozisyon.rapor);
    assert.equal(note, 'Satır 1: Rota kayıtları. Satır 2: yöneticinin sağladığı ek kaynaklar.');
    // Tekrarlı «Dayanak:» kalıbı gelmez; ancak farklı satır kaynakları ve ek kaynaklı öğeler özlü biçimde korunur.
    assert.deepEqual(table.veri.satirlar.map(({ kanitlar }) => kanitlar.includes('B1')), [false, true]);
    assert.ok(text.includes('Ek değerlendirme (yöneticinin sağladığı ek kaynaklar)'));
    assert.ok(text.includes('Görev durumu') && !text.includes('Görev durumu (Rota kayıtları)'));
    assert.ok(text.includes('Birleşik sonuç (Rota kayıtları ve yöneticinin sağladığı ek kaynaklar)'));
    assert.ok(text.includes(note));
    assert.doesNotMatch(text, /Dayanak:/u);
    assert.match(text, /Kaynak ve Yöntem Notu: .*doğrulanmış Rota kaydı değildir/u);
    assert.equal(gateway.calls.length, 1);
  });
});

test('boş metin tablosu tek tablo hakkını tüketmez', () => {
  const table = (cell) => ({ tur: 'tablo', veri: { baslik: 'İşler', sutunlar: [{ kimlik: 'is', baslik: 'İş', tur: 'metin' }],
    satirlar: [{ hucreler: [cell], kanitlar: ['E7'] }] } });
  const result = composition.assembleSectionComponents([table({ tur: 'bos' }), table({ tur: 'metin', metin: 'Hazır' })], {
    bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' }, izinli: [{ tur: 'tablo', en_cok: 1 }],
    evidencePackage: PKG, knownRefs: new Set(INDEX.keys())
  });
  assert.deepEqual(result.sorunlar.map(({ kod }) => kod), ['VERI_YOK']);
  assert.deepEqual(result.bilesenler.map(({ kimlik }) => kimlik), ['faaliyetler:tablo.2']);
});

test('anlık ölçüler kişi ve tek proje için de bulunur, tüm kanıt iletileri sırayla okunur', () => {
  for (const scope of [{ kapsam: ['P-A'] }, { sorumlu: 'Uzman' }]) {
    const messages = ['acik', 'geciken', 'yaklasan_7_gun'].map((olcu, i) => ({
      role: 'user', content: 'KANIT İLETİSİ ' + (i + 1) + '/3\n' + JSON.stringify({ kanitlar: [
        { id: 'E' + (i + 1), olcu, tur: 'olcu', veri_ani: PKG.veri_ani, ...scope }
      ] })
    }));
    const evidence = evidenceOf([...messages, { role: 'user', content: 'EK KAYNAK İLETİSİ\n{"kanitlar":[{}]}' }]);
    assert.equal(evidence.kanitlar.length, 3);
    assert.deepEqual(proposalsFor('yonetici_degerlendirmesi', evidence)[0].veri.kanitlar, ['E3']);
  }
});

test('v3 son doğrulaması yetkili ölçüyü yeniden çözer ve görev göndergesini sayım olarak kabul etmez', async () => {
  await withStudioStack({ gateway: componentGateway({ faulty: false }) }, async ({ deps }) => {
    const view = await generate(deps, config());
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const { evidencePackage } = entry;
    const knownRefs = composition.reportCompositionKnownRefs(evidencePackage);
    const { style } = await loadStudioAssets();
    const check = (doc) => composition.validateReportCompositionV3(doc, { style, evidencePackage, knownRefs });
    check(view.kompozisyon);
    const doc = structuredClone(view.kompozisyon);
    const section = doc.bolumler.find(({ kimlik }) => kimlik === 'one_cikan_gelismeler');
    const card = section.bloklar.find(({ tur }) => tur === 'gosterge_karti');
    const cell = card.veri.kartlar[0].olcu;
    cell.deger += 1;
    assert.throws(() => check(doc), (error) => error.code === 'BLOK');
    cell.deger -= 1;
    cell.kanitlar = [evidencePackage.kanitlar.find(({ tur }) => tur === 'gorev').id];
    card.kaynaklar = [...new Set(card.veri.kartlar.flatMap(({ olcu }) => olcu.kanitlar))];
    section.kaynaklar = [...new Set(section.bloklar.flatMap((block) => block.kaynaklar))];
    assert.throws(() => check(doc), (error) => error.code === 'BLOK');
  });
});

test('Word yüzde grafiği ölçeği değiştirmeden tam sayıda kesir ayırıcı bırakmayan biçimi kullanır', async () => {
  let legacyFixture = false;
  const gateway = studioGateway(({ messages }) => {
    if (legacyFixture) return { text: writerResponseFor(messages) };
    const draft = JSON.parse(writerResponseFor(messages));
    const share = evidenceOf(messages).turetilmis.find(({ tur }) => tur === 'gecikme_payi');
    const points = ['A', 'B', 'C'].map((etiket) => ({ etiket, olcu: { tur: 'gonderge', gonderge: share.id } }));
    draft.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bilesenler = [
      { tur: 'grafik', veri: { baslik: 'Gecikme payı', cizim: 'cubuk', birim: 'yuzde', seriler: [{ ad: 'Pay', noktalar: points }] } }
    ];
    return { text: JSON.stringify(draft) };
  });
  await withStudioStack({ gateway }, async (stack) => {
    // Yeni öneride aynı yüzde üç gözlem sayılmaz. Önceden kaydedilmiş grafik ise özgün biçimiyle açılır.
    const assets = await loadStudioAssets();
    const style = structuredClone(assets.style);
    style.gorseller.gosterge_kartlari = ['tamamlanan', 'acik'];
    const deps = { ...stack.deps, loadAssets: async () => ({ ...assets, style }) };
    const body = config();
    body.istek.kapsam = { tur: 'projeler', kimlikler: ['PRJ-PUSULA'] };
    assert.deepEqual(componentIssues(await generate(stack.deps, body)).map(({ kod }) => kod), ['UYGUNLUK']);
    assert.deepEqual(componentIssues(await generate(deps, body)).map(({ kod }) => kod), ['UYGUNLUK']);
    legacyFixture = true;
    const view = await generate(deps, body);
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const { bindReportDraft } = await import('../src/domain/ai/report/reportProvenance.js');
    const pkg = entry.evidencePackage;
    const share = pkg.turetilmis.find(({ tur }) => tur === 'gecikme_payi');
    const { olcu } = composition.resolveReportMeasure({ tur: 'gonderge', gonderge: share.id }, composition.reportMeasureIndex(pkg), pkg);
    const legacy = structuredClone(entry.draft);
    const component = { tur: 'grafik', kimlik: 'faaliyetler:grafik.1', sahip: 'sunucu', icerik: 'bilesen', sira: 1, kaynaklar: olcu.kanitlar,
      veri: { baslik: 'Gecikme payı', cizim: 'cubuk', birim: 'yuzde', seriler: [{ ad: 'Pay', noktalar: ['A', 'B', 'C'].map((etiket) => ({ etiket, olcu })) }] } };
    assert.equal(composition.reportComponentRepeats(component, composition.reportServerShownValues(pkg)), true);
    assert.equal(composition.reportComponentRepeats(component, composition.reportServerShownValues(pkg, style.gorseller.gosterge_kartlari)), true, 'tek grafikte yinelenen gönderge');
    assert.equal(composition.reportServerShownValues(pkg, style.gorseller.gosterge_kartlari).has(olcu.kanitlar.join('/')), false);
    // Sunucunun tamamladığı grafikler çıkarılır; belgede yalnızca kayıtlı grafik kalır.
    for (const section of legacy.bolumler) section.bilesenler = section.kimlik === 'faaliyetler' ? [component] : [];
    entry.draft = bindReportDraft(legacy, entry.plan, pkg);
    delete entry.duzenKimlikleri;
    const opened = await svc.readStudioDraft({ deps, draftId: view.kimlik });
    const belge = structuredClone(opened.belge);
    belge.bolumler.find((section) => section.kimlik === 'faaliyetler').bilesenler = [
      { kimlik: component.kimlik, konum: 0, boyut: 'tam', kaynak: { tur: 'taslak', bilesen: component.kimlik } }
    ];
    const saved = await svc.saveStudioDraft({ deps, draftId: view.kimlik, body: { belge, surum: opened.surum, incelemeSurumu: opened.incelemeSurumu } });
    const reopened = await svc.readStudioDraft({ deps, draftId: view.kimlik });
    assert.equal(reopened.surum, saved.surum);
    assert.equal(freeBlocks(reopened).find((item) => item.kimlik === component.kimlik).veri.boyut, 'tam');
    const doc = await exportDocx(deps, await approve(deps, await review(deps, reopened)));
    const drawing = doc.xml.match(/<w:drawing>[\s\S]*?<\/w:drawing>/gu).find((part) => part.includes('rIdBilesenGrafik'));
    assert.match(drawing, /<wp:extent cx="5731510"/u);
    const chart = doc.entries.get('word/charts/chart-bilesen1.xml').toString('utf8');
    assert.equal(chart.split('&quot;%&quot;General').length - 1, 3);
    assert.match(chart, /<c:v>50<\/c:v>/u);
  });
});

test('proje kodu ve tekil adı tablo ve grafikte aynı yetkili ölçüyü gerektirir', () => {
  const pkg = structuredClone(PKG);
  pkg.kanitlar.push({ id: 'E8', tur: 'gorev', proje: 'P-A', proje_adi: 'Kuzey' },
    { id: 'E9', tur: 'gorev', proje: 'P-B', proje_adi: 'Ufuk' });
  const run = (etiket, gonderge) => {
    const olcu = { tur: 'gonderge', gonderge };
    const result = composition.assembleSectionComponents([
      { tur: 'tablo', veri: { baslik: 'Sonuç', sutunlar: [{ tur: 'metin', kimlik: 'ad', baslik: 'Ad' },
        { tur: 'olcu', kimlik: 'adet', baslik: 'Adet', birim: 'adet' }],
        satirlar: [{ hucreler: [{ tur: 'metin', metin: etiket }, olcu], kanitlar: [gonderge] }] } },
      { tur: 'grafik', veri: { baslik: 'Sonuç', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Adet', noktalar: [{ etiket, olcu }] }] } }
    ], { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' }, izinli: ['tablo', 'grafik'].map((tur) => ({ tur, en_cok: 1 })),
      evidencePackage: pkg, knownRefs: composition.reportCompositionKnownRefs(pkg) });
    return result.sorunlar.map(({ kod }) => kod);
  };
  // Ölçü bağı geçerli olduğunda tablo kalır; tek değerli grafik ise ölçü denetiminden geçip yalnızca az veri nedeniyle
  // (UYGUNLUK) düşer. Bağ geçersizse iki bileşen de OLCU ile düşer.
  const valid = ['UYGUNLUK'];
  for (const label of ['P-A', 'Kuzey']) {
    assert.deepEqual(run(label, 'E5'), valid);
    assert.deepEqual(run(label, 'E1'), ['OLCU', 'OLCU']);
  }
  for (const label of ['P-B', 'Ufuk']) assert.deepEqual(run(label, 'E5'), ['OLCU', 'OLCU']);
  assert.deepEqual(run('Toplam', 'E1'), valid);
  assert.deepEqual(run('Kuzey ve çevresi', 'E1'), valid);
  pkg.kanitlar.at(-1).proje_adi = 'Kuzey';
  assert.deepEqual(run('Kuzey', 'E1'), valid);
  assert.deepEqual(run('P-A', 'E1'), ['OLCU', 'OLCU']);
});

test('çok sütunlu tabloda dönem, eksik sayımın birimi ve proje kapsamı korunur', () => {
  const pkg = structuredClone(PKG);
  pkg.kanitlar.push({ ...pkg.kanitlar[0], id: 'E8', olcu: 'hareket' },
    { ...pkg.kanitlar[0], id: 'E9', deger: 4, donem: { baslangic: '2026-10-26', bitis: '2026-11-01' } },
    { ...pkg.kanitlar[4], id: 'E10', deger: null });
  const run = (ref, birim, kanitlar = ['E1', 'E8'], metin = 'Hafta') => composition.assembleSectionComponents([
    { tur: 'tablo', veri: { baslik: 'Ölçüler', sutunlar: [{ tur: 'metin', kimlik: 'ad', baslik: 'Ad' },
      { tur: 'olcu', kimlik: 'sonuc', baslik: 'Sonuç', birim }, { tur: 'olcu', kimlik: 'diger', baslik: 'Diğer', birim: 'adet' }],
    satirlar: [{ hucreler: [{ tur: 'metin', metin }, ref ? { tur: 'gonderge', gonderge: ref } : { tur: 'bos' },
      { tur: 'gonderge', gonderge: 'E8' }], kanitlar }] } }
  ], { bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme' }, izinli: [{ tur: 'tablo', en_cok: 1 }],
    evidencePackage: pkg, knownRefs: composition.reportCompositionKnownRefs(pkg) }).sorunlar.map(({ kod }) => kod);
  assert.deepEqual(run('E1', 'adet'), []);
  assert.deepEqual(run('E9', 'adet', ['E1', 'E8', 'E9']), []);
  assert.deepEqual(run('E9', 'adet'), ['OLCU']);
  assert.deepEqual(run('E6', 'yuzde'), ['OLCU']);
  assert.deepEqual(run('E6', 'adet', ['E6', 'E8']), []);
  assert.deepEqual(run(null, 'yuzde'), []);
  assert.deepEqual(run('E10', 'adet', ['E10', 'E8'], 'P-B'), ['OLCU']);
});

test('v3 doğrulaması paket dışı metin atfını ve başka projeye taşınan etiketi reddeder', async () => {
  await withStudioStack({ gateway: componentGateway({ faulty: false }) }, async ({ deps }) => {
    const view = await generate(deps, config());
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const { style } = await loadStudioAssets();
    const check = (doc) => composition.validateReportCompositionV3(doc, { style, evidencePackage: entry.evidencePackage });
    check(view.kompozisyon);
    for (const type of ['vurgu_kutusu', 'grafik', 'tablo']) {
      const doc = structuredClone(view.kompozisyon);
      const section = doc.bolumler.find(({ kimlik }) => kimlik === (type === 'vurgu_kutusu' ? 'yonetici_degerlendirmesi' : 'faaliyetler'));
      let block = section.bloklar.find((item) => item.tur === (type === 'grafik' ? 'tablo' : type) && item.icerik === 'bilesen');
      if (type === 'grafik') {
        // Proje grafiği Tablo 1'i yinelediğinden üretimde düşer; saklı kompozisyonun doğrulaması tablodan kurulan proje
        // etiketli grafikle sınanır (önce geçerli olduğu doğrulanır).
        const chart = { ...block, kimlik: block.kimlik.replace(':tablo.', ':grafik.'), tur: 'grafik', veri: { baslik: block.veri.baslik, cizim: 'yatay_cubuk', birim: 'adet',
          seriler: [{ ad: 'Tamamlanan', noktalar: block.veri.satirlar.map((row) => ({ etiket: row.hucreler[1].kapsam.kimlik, olcu: row.hucreler[1] })) }] } };
        section.bloklar[section.bloklar.indexOf(block)] = block = chart;
        check(doc);
      }
      if (type === 'vurgu_kutusu') {
        block.veri.kanitlar = block.kaynaklar = ['E9999'];
        section.kaynaklar = [...new Set(section.bloklar.flatMap((item) => item.kaynaklar))];
      } else if (type === 'tablo') {
        block.veri.satirlar[0].hucreler[0].metin = block.veri.satirlar[1].hucreler[1].kapsam.kimlik;
      } else {
        const [a, b] = block.veri.seriler[0].noktalar;
        [a.etiket, b.etiket] = [b.etiket, a.etiket];
      }
      assert.throws(() => check(doc), (error) => error.code === 'BLOK', type);
    }
  });
});

test('önceki dönem tek projenin ikinci satırına dönüşmez', async () => {
  await withStudioStack({ gateway: componentGateway({ faulty: false }) }, async ({ deps }) => {
    const body = config();
    body.istek.kapsam = { tur: 'proje', kimlikler: ['PRJ-KUZEY'] };
    body.istek.karsilastirma = 'onceki_donem';
    const view = await generate(deps, body);
    // Tek projeli kapsamda proje grafiği önerilmez; tablo kalır.
    assert.deepEqual(componentIssues(view), []);
    const rows = freeBlocks(view).find(({ tur }) => tur === 'tablo').veri.satirlar;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].hucreler[1].donem.baslangic, view.kompozisyon.rapor.donem.baslangic);
  });
});

test('Word kartları en çok üçlü sıralar, kısa metinli geniş tabloda ölçü başlıklarına yer ayırır', async () => {
  for (const count of [1, 4, 5, 6]) {
    const gateway = studioGateway(({ messages }) => {
      const response = JSON.parse(writerResponseFor(messages));
      const available = evidenceOf(messages).kanitlar.filter((item) => item.olcu && !item.donem && item.kapsam?.length === 1);
      assert.ok(available.length >= count);
      const { id } = evidenceOf(messages).kanitlar.find(({ olcu }) => olcu === 'hareket');
      const olcu = { tur: 'gonderge', gonderge: id };
      const headings = ['Tamamlanan', 'Açık', 'Geciken', 'Yaklaşan', 'Tamamlanan (önceki)', 'Engellenen', 'Gecikmedeki'];
      response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bilesenler = [
        { tur: 'gosterge_karti', veri: { kartlar: Array.from({ length: count }, (_, i) => ({
          etiket: 'İnceleme bekleyen faaliyetlerin dönem göstergesi ' + (i + 1), olcu: { tur: 'gonderge', gonderge: available[i].id }
        })) } },
        { tur: 'tablo', veri: { baslik: 'Dönem göstergeleri', sutunlar: [{ kimlik: 'ad', baslik: 'Proje', tur: 'metin' },
          ...headings.map((baslik, i) => ({ kimlik: 'durum_' + i, baslik, tur: 'olcu', birim: 'adet' }))],
        satirlar: [{ kanitlar: [id], hucreler: [{ tur: 'metin', metin: 'Proje 1' }, ...headings.map(() => olcu)] }] } }
      ];
      return { text: JSON.stringify(response) };
    });
    await withStudioStack({ gateway, seed: monthlyTeamReportSeed(), now: MONTHLY_TEAM_NOW, sicil: MONTHLY_TEAM_LEADER }, async (stack) => {
      const assets = await loadStudioAssets();
      const parts = readZipEntries(assets.template);
      const name = 'word/document.xml';
      const source = parts.get(name).toString('utf8');
      const keep = count === 5 ? '<w:keepNext/>' : count === 6 ? '<w:keepNext w:val="0"/>' : '';
      const spacing = '<w:spacing w:after="47"/>';
      const custom = source.replace('<w:pStyle w:val="BilginGostergeDegeri"/>', '$&' + keep + spacing)
        .replaceAll('<w:tblW w:w="9026" w:type="dxa"/>', '<w:tblW w:type="dxa" w:w="9026"/><w:jc w:val="left"/>');
      assert.notEqual(custom, source);
      parts.set(name, Buffer.from(custom));
      const template = writeOoxmlPackage([...parts]);
      validateExecutiveReportTemplate(template, assets.style);
      const deps = { ...stack.deps, loadAssets: async () => ({ ...assets, template }) };
      const view = await generate(deps, config());
      assert.deepEqual(componentIssues(view), []);
      const doc = await exportDocx(deps, await approve(deps, await review(deps, view)));
      const tables = [...doc.xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/gu)].map(([xml]) => xml);
      const cards = tables.find((xml) => xml.includes('İnceleme bekleyen faaliyetlerin'));
      checkOoxmlElementOrder(parseDocxXml(doc.xml, name), name);
      if (count === 1) {
        assert.ok(cards.includes('<w:tblW w:w="3000" w:type="dxa"/>'));
        assert.deepEqual(cards.match(/<w:jc\b[^>]*>/gu), ['<w:jc w:val="left"/>'], 'kartlar gövde metniyle aynı hizadan başlar');
      }
      assert.equal(cards.split(spacing).length - 1, count);
      const rows = [...cards.matchAll(/<w:tr>[\s\S]*?<\/w:tr>/gu)].map(([xml]) => xml);
      assert.equal(rows.length, Math.ceil(count / 3));
      assert.equal((cards.match(/İnceleme bekleyen faaliyetlerin|Geciken görev/gu) ?? []).length, count);
      assert.ok(rows.every((row) => (row.match(/<w:tc>/gu) ?? []).length <= 5 && row.includes('<w:cantSplit')));
      rows.forEach((row, i) => {
        const paragraphs = [...row.matchAll(/<w:p>[\s\S]*?<\/w:p>/gu)];
        assert.ok(paragraphs.length);
        for (const [xml] of paragraphs) assert.equal(xml.includes('<w:keepNext/>'), i < rows.length - 1, xml);
      });
      const table = tables.find((xml) => xml.includes('Gecikmedeki'));
      const widths = [...table.matchAll(/<w:gridCol w:w="(\d+)"\/>/gu)].map(([, width]) => Number(width));
      assert.equal(widths.reduce((sum, width) => sum + width), 9026);
      assert.ok(widths[0] > 0 && widths.slice(1).every((width) => width >= 1100));
    });
  }
});

test('sayısal hücre ve satır dayanakları Stüdyo ile Word notuna birlikte girer', async () => {
  const gateway = studioGateway(({ messages }) => {
    const response = JSON.parse(writerResponseFor(messages));
    response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Dayanaklar', sutunlar: [{ kimlik: 'adet', baslik: 'Adet', tur: 'olcu', birim: 'adet' }],
        satirlar: ['E3', 'E4'].map((gonderge, i) => ({ hucreler: [{ tur: 'gonderge', gonderge }], kanitlar: [i ? gonderge : 'B1'] })) } }
    ];
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async (stack) => {
    const deps = { ...stack.deps, sourcesFlag: () => true };
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config(), kaynaklar: { ekBilgi: 'Yönetici notu' } } });
    const table = freeBlocks(view).find(({ tur }) => tur === 'tablo');
    const note = composition.reportComponentSourceNote(table, new Set(), view.kompozisyon.rapor);
    const doc = await exportDocx(deps, await approve(deps, await review(deps, view)));
    assert.ok(table.kaynaklar.includes('B1') && table.kaynaklar.includes('E3'), 'dayanaklar bileşende saklanır');
    assert.match(note, /Satır 1: Rota kayıtları ve yöneticinin sağladığı ek kaynaklar\. Satır 2: Rota kayıtları\./u);
    assert.ok(paragraphs(doc.xml).some(({ text }) => text.includes(note)));
    assert.ok(paragraphs(doc.xml).every(({ text }) => !/Dayanak:/u.test(text)));
    assert.ok(paragraphs(doc.xml).some(({ text }) => /^Kaynak ve Yöntem Notu: .*doğrulanmış Rota kaydı değildir/u.test(text)));
  });
});

test('önceki hafta sayımı ancak karşılaştırma atfıyla çok sütunlu v3 tabloda kalır', async () => {
  const gateway = studioGateway(({ messages }) => {
    const response = JSON.parse(writerResponseFor(messages));
    const evidence = evidenceOf(messages);
    const [current, previous] = evidence.kanitlar.filter((item) => item.olcu === 'tamamlanan' && item.kapsam.length > 1);
    const activity = evidence.kanitlar.find(({ olcu }) => olcu === 'hareket');
    const row = { hucreler: [previous, activity].map(({ id }) => ({ tur: 'gonderge', gonderge: id })), kanitlar: [current.id, activity.id] };
    const table = { tur: 'tablo', veri: { baslik: 'Haftalık sonuçlar',
      sutunlar: ['tamamlanan', 'hareket'].map((kimlik) => ({ kimlik, baslik: kimlik, tur: 'olcu', birim: 'adet' })), satirlar: [row] } };
    const comparison = structuredClone(table);
    comparison.veri.satirlar[0].kanitlar.push(previous.id);
    response.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bilesenler = [table, comparison];
    return { text: JSON.stringify(response) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const body = config();
    body.istek.karsilastirma = 'onceki_donem';
    const view = await generate(deps, body);
    assert.deepEqual(componentIssues(view).map(({ kod }) => kod), ['OLCU']);
    const { entry } = findStudioDraft(view.kimlik, REPORT_BENCH_USERS.YONETICI, deps.now().getTime());
    const { style } = await loadStudioAssets();
    const doc = structuredClone(view.kompozisyon);
    const check = () => composition.validateReportCompositionV3(doc, { style, evidencePackage: entry.evidencePackage });
    check();
    const section = doc.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    const table = section.bloklar.find(({ tur, icerik }) => tur === 'tablo' && icerik === 'bilesen');
    const row = table.veri.satirlar[0];
    assert.equal(row.kanitlar.pop(), row.hucreler[0].kanitlar[0]);
    assert.throws(check, (error) => error.code === 'BLOK');
  });
});

test('üretim ve son kompozisyon aynı proje, hesap ve dönem bağlarını doğrular', async () => {
  const { validateReportComponent } = await import('../src/domain/ai/report/reportComponents.js');
  await withStudioStack({}, async ({ deps }) => {
    const view = await generate(deps, config({ bilesenler: null }));
    const { style } = await loadStudioAssets();
    const pkg = structuredClone(PKG);
    const [total, open, overdue, zero, north] = pkg.kanitlar;
    const previous = { ...total, id: 'E9', donem: { baslangic: '2026-10-26', bitis: '2026-11-01' }, deger: 0 };
    pkg.istek.donem = total.donem;
    pkg.istek.karsilastirma_donemi = previous.donem;
    const other = { id: 'E11', tur: 'gorev', proje: 'P-B', proje_adi: 'Ufuk' };
    pkg.kanitlar.push({ ...north, id: 'E8', kapsam: ['P-B'], deger: 9 }, previous,
      { id: 'E10', tur: 'gorev', proje: 'P-A', proje_adi: 'Kuzey' }, other, { ...total, id: 'E12', olcu: 'hareket' });
    const bolum = view.kompozisyon.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    const index = composition.reportMeasureIndex(pkg);
    const knownRefs = new Set([...index.keys(), ...view.kompozisyon.bolumler.flatMap((s) => s.kaynaklar)]);
    const ref = (id) => typeof id === 'string' ? { tur: 'gonderge', gonderge: id } : id;
    const chart = (labels, ids, ad = 'Adet', cizim = 'cubuk') => ({ tur: 'grafik', veri: { baslik: 'Sonuç', cizim, birim: 'adet',
      seriler: [{ ad, noktalar: ids.map((id, i) => ({ etiket: labels[i], olcu: ref(id) })) }] } });
    const cards = (etiket, id) => ({ tur: 'gosterge_karti', veri: { kartlar: [{ etiket, olcu: ref(id) }] } });
    const table = (labels, ids, kanitlar, metin = 'Sonuç') => ({ tur: 'tablo', veri: { baslik: 'Sonuç',
      sutunlar: [{ tur: 'metin', kimlik: 'ad', baslik: 'Ad' }, ...labels.map((baslik, i) => ({
        tur: 'olcu', kimlik: 'adet_' + i, baslik, birim: ids[i] === 'F1' ? 'yuzde' : 'adet' }))],
      satirlar: [{ hucreler: [{ tur: 'metin', metin }, ...ids.map(ref)], kanitlar }] } });
    const check = (proposal, valid) => {
      const { tur } = proposal;
      // Son doğrulayıcıya olumsuz örnek de ulaşsın. Hücreleri çöz, bileşeni üretim süzgecinden geçirme.
      const veri = JSON.parse(JSON.stringify(proposal.veri, (_, cell) => ['gonderge', 'fark'].includes(cell?.tur)
        ? composition.resolveReportMeasure(cell, index, pkg).olcu : cell));
      // Bağı geçerli ama az veri taşıyan grafik üretimde yalnızca uygunluk nedeniyle düşer; saklı kompozisyonun son
      // doğrulayıcısı ise yoğunluğu değil bağları denetler (eski kayıtlar okunur kalır).
      const sparse = tur === 'grafik' && veri.seriler.flatMap((series) => series.noktalar).filter((point) => point.olcu.tur === 'deger').length < 3;
      const result = composition.assembleSectionComponents([proposal], { bolum, izinli: [{ tur, en_cok: 1 }], evidencePackage: pkg, knownRefs });
      assert.deepEqual(result.sorunlar.map(({ kod }) => kod), valid ? (sparse ? ['UYGUNLUK'] : []) : ['OLCU'], JSON.stringify(proposal));
      const block = validateReportComponent({ tur, veri, kimlik: 'faaliyetler:' + tur + '.1', sira: 1, kaynaklar: [],
        sahip: 'sunucu', icerik: 'bilesen' }, { bolum, koken: 'sunucu', knownRefs, deriveRefs: true, generated: true });
      const validate = () => composition.buildReportCompositionV3(view.kompozisyon, new Map([[bolum.kimlik, [block]]]),
        { style, knownRefs, evidencePackage: pkg });
      if (valid) validate();
      else assert.throws(validate, (error) => error.code === 'BLOK');
    };
    for (const [ids, valid] of [[['E5', 'E8'], true], [['E8', 'E5'], false]]) {
      const labels = ['P-A', 'P-B'];
      check(chart(labels, ids), valid);
      const series = chart(['Tamamlanan'], [ids[0]], labels[0]);
      series.veri.seriler.push(chart(['Tamamlanan'], [ids[1]], labels[1]).veri.seriler[0]);
      check(series, valid);
      check(table(labels, ids, ids), valid);
      check(cards('P-A', ids[0]), valid);
      check(table(['Projede tamamlanan', 'Rapor toplamı'], [ids[0], 'E1'], [ids[0], 'E1'], 'P-A'), valid);
    }
    check(cards('Kuzey', 'E1'), false);
    check(cards('Toplam', 'E1'), true);
    const gap = (name) => chart(['Sonuç', 'Eksik'], ['E5', 'E6'], name);
    check(gap('Kuzey'), true);
    check(gap('Ufuk'), false);
    // Geçersiz kardeş yalnızca kendi yerinde düşer; üç bilinen değerli geçerli kardeş eksik değeri sıfıra çevirmeden kalır.
    const dense = chart(['Açık', 'Geciken', 'Tamamlanan', 'Eksik'], [open.id, overdue.id, total.id, 'E6'], 'Durum');
    const siblings = composition.assembleSectionComponents([gap('Ufuk'), dense], {
      bolum, izinli: [{ tur: 'grafik', en_cok: 1 }], evidencePackage: pkg, knownRefs
    });
    assert.deepEqual(siblings.sorunlar.map(({ kod }) => kod), ['OLCU']);
    assert.deepEqual(siblings.bilesenler.map(({ veri }) => veri.seriler[0].ad), ['Durum']);
    assert.equal(siblings.bilesenler[0].veri.seriler[0].noktalar[3].olcu.tur, 'bos');
    check(table(['Adet'], ['E1'], ['E1'], 'P-A'), false);
    other.proje_adi = 'Kuzey';
    check(chart(['Kuzey'], ['E5']), false);
    check(chart(['Kuzey (P-A)', 'Kuzey (P-B)'], ['E5', 'E8']), true);
    check(table(['Adet'], ['E8'], ['E8'], 'Kuzey (P-A)'), false);
    other.proje_adi = 'P-A';
    for (const id of ['E5', 'E8']) {
      check(chart(['P-A'], [id]), false);
      check(chart(['P-A (P-B)'], [id]), id === 'E8');
    }
    other.proje_adi = 'Tamamlanan';
    check(chart(['Kuzey', 'P-B'], ['E5', 'E8'], 'Tamamlanan'), true);
    other.proje_adi = 'Açık';
    check(chart(['Açık', 'Geciken', 'Eksik'], [open.id, zero.id, { tur: 'bos' }]), true);
    check(chart(['Açık', 'Kuzey'], ['E5', 'E8']), false);
    const dates = [previous, total].map(({ donem }) => composition.formatReportMeasurePeriod({ tur: 'deger', donem }));
    check(table(['Adet'], ['E9'], ['E9'], dates[0]), true);
    check(table(['Adet'], ['E9'], ['E9'], dates[1]), false);
    check(table(dates, ['E9', 'E1'], ['E9', 'E1']), true);
    check(table(dates, ['E9', 'E1'], ['E9', 'E1'], dates[1]), true);
    check(table(dates, ['E1', 'E9'], ['E9', 'E1']), false);
    check(chart(['Tamamlanan', 'Açık'], ['E1', 'E2']), true);
    for (const kind of ['cizgi', 'cubuk']) {
      check(chart(dates, ['E9', 'E1'], 'Sonuç', kind), true);
      check(chart(dates, ['E1', 'E9'], 'Sonuç', kind), false);
      check(chart(dates, ['E9', 'E5'], 'Sonuç', kind), false);
    }
    for (const calculation of [{ tur: 'fark', eksilen: open.id, cikan: overdue.id }, 'F1']) {
      check(table(['Hesap'], [calculation], [open.id, overdue.id]), true);
      check(table(['Hesap'], [calculation], [total.id]), false);
    }
    for (const refs of [['E9', 'E12'], ['E1', 'E12'], ['E12']]) {
      check(table(['Hafta', 'Hareket'], ['E9', 'E12'], refs), refs.includes('E9'));
    }
    check(table(['Hafta', 'Hareket'], ['E1', 'E12'], ['E12']), true);
  });
});

test('tek projeli ekip toplamı proje kırılımından ayrılır, kısmi kart aynı dönemli tam karttan ayrılır', () => {
  const pkg = structuredClone(PKG);
  pkg.istek = { kapsam: TEAM, donem: pkg.kanitlar[0].donem };
  const [total, activity, open, , project] = pkg.kanitlar;
  Object.assign(total, { ekip: 'Ekip A', kapsam: ['P-A'], tamlik: 'partial' });
  Object.assign(activity, total, { id: 'E2', olcu: 'hareket', kaynak: 'rota_activity_search', tamlik: 'complete', deger: 52 });
  Object.assign(open, { ekip: 'Ekip A', kapsam: ['P-A'] });
  project.ekip = 'Ekip A';
  pkg.kanitlar.reverse();
  const index = composition.reportMeasureIndex(pkg);
  const get = ({ id }) => composition.resolveReportMeasure({ tur: 'gonderge', gonderge: id }, index, pkg).olcu;
  for (const item of [total, activity, open]) assert.deepEqual(get(item).kapsam, { tur: 'rapor' });
  assert.deepEqual(get(project).kapsam, { tur: 'proje', kimlik: 'P-A' });
  project.tamlik = total.tamlik;
  assert.equal(composition.resolveReportMeasure({ tur: 'fark', eksilen: total.id, cikan: project.id }, index, pkg).kod, 'OLCU');
  const kartlar = [{ etiket: 'Tamamlanan', olcu: get(total) }, { etiket: 'Hareket', olcu: get(activity) }];
  const note = composition.reportComponentSourceNote({ tur: 'gosterge_karti', veri: { kartlar }, kaynaklar: ['E1', 'E2'] },
    composition.reportPartialMeasureRefs(pkg.kanitlar), pkg.istek);
  assert.match(note, /^1\. kart · .+ için değerler yalnızca yetkili görünür görevleri yansıtır\.$/u);
  assert.doesNotMatch(note, /Hareket|2\. kart/u);
});

test('model ters sırada yazsa bile yinelenen kart planın ilk bölümünde kalır', async () => {
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const { id } = evidenceOf(messages).kanitlar.find(({ olcu }) => olcu === 'hareket');
    for (const section of draft.bolumler.reverse()) {
      if (['one_cikan_gelismeler', 'faaliyetler'].includes(section.kimlik)) {
        section.bilesenler = [{ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Hareket', olcu: { tur: 'gonderge', gonderge: id } }] } }];
      }
    }
    return { text: JSON.stringify(draft) };
  });
  await withStudioStack({ gateway }, async ({ deps }) => {
    const view = await generate(deps, config());
    assert.deepEqual(componentIssues(view).map(({ kod }) => kod), ['TEKRAR']);
    assert.deepEqual(freeBlocks(view).map(({ kimlik }) => kimlik), ['one_cikan_gelismeler:gosterge_karti.1', 'oncelikler:grafik.1'], 'ikinci öğe sunucunun zaman çizelgesidir');
  });
});

test('öznitelikli kart paragraflarında dağılım çubuğu hücrenin iç genişliğine sığar', async () => {
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const { id } = evidenceOf(messages).turetilmis.find(({ tur }) => tur === 'gecikme_payi');
    draft.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler').bilesenler = [
      { tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Gecikme payı', olcu: { tur: 'gonderge', gonderge: id } }] } }
    ];
    return { text: JSON.stringify(draft) };
  });
  // Bütün açık işler gecikmişse sabit şekil çizilmez ve dağılım kartı yeni bilgi taşır.
  const seed = executiveReportBenchmarkSeed();
  for (const task of seed.tasks) if (task.Status !== 'done') task.TargetFinish = '2026-10-01';
  await withStudioStack({ gateway, seed }, async (stack) => {
    const assets = await loadStudioAssets();
    const style = structuredClone(assets.style);
    style.gorseller.gosterge_kartlari = ['tamamlanan', 'yaklasan_7_gun'];
    const parts = readZipEntries(assets.template);
    const xml = parts.get('word/document.xml').toString('utf8').replaceAll('<w:p>', '<w:p w:rsidR="00000000">')
      .replaceAll('<w:tblW w:w="9026" w:type="dxa"/>', '<w:tblW w:type="dxa" w:w="9026"/>');
    assert.ok(xml.includes('<w:tblW w:type="dxa" w:w="9026"/>'));
    parts.set('word/document.xml', Buffer.from(xml));
    const template = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(template, style);
    const deps = { ...stack.deps, loadAssets: async () => ({ ...assets, style, template }) };
    const body = config();
    body.istek.kapsam = { tur: 'projeler', kimlikler: ['PRJ-PUSULA'] };
    const view = await generate(deps, body);
    assert.deepEqual(componentIssues(view), []);
    const doc = await exportDocx(deps, await approve(deps, await review(deps, view)));
    for (const widthXml of ['<w:tblW w:w="3000" w:type="dxa"/>', '<w:tblW w:w="6240" w:type="dxa"/>']) {
      assert.ok(doc.xml.includes(widthXml));
    }
    // Genişliği olmayan kartta sol boşluk tablodan, sağ boşluk hücreden gelir.
    const start = xml.lastIndexOf('<w:tbl>', xml.indexOf('{{G1_DEGER}}'));
    const inherited = xml.slice(0, start) + xml.slice(start).replace('<w:tblW w:type="dxa" w:w="9026"/>', '')
      .replace('<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>', '<w:tblCellMar><w:left w:w="230" w:type="dxa"/><w:right w:w="190" w:type="dxa"/></w:tblCellMar>')
      .replace('<w:tcW w:w="2076" w:type="dxa"/>', '')
      .replace('<w:left w:w="0" w:type="dxa"/>', '<w:left w:w="2000" w:type="auto"/>');
    parts.set('word/document.xml', Buffer.from(inherited));
    const variant = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(variant, style);
    const alternate = await exportDocx({ ...deps, loadAssets: async () => ({ ...assets, style, template: variant }) },
      await approve(deps, await review(deps, await generate(deps, body))));
    assert.ok(alternate.xml.includes('<w:tblW w:w="3000" w:type="dxa"/><w:tblBorders>'));
    assert.ok(alternate.xml.includes('<w:tcPr><w:tcW w:w="3000" w:type="dxa"/>'));
    assert.ok(alternate.xml.includes('<w:tblW w:w="2670" w:type="dxa"/>'), '3000 − 230 − 100');
    const missing = structuredClone(style);
    delete missing.palet.tonlar.lacivert['60'];
    assert.throws(() => validateExecutiveReportTemplate(template, missing));
    const bar = doc.xml.match(/<w:tbl><w:tblPr><w:tblW w:w="2900" w:type="dxa"\/>[\s\S]*?<\/w:tbl>/u)?.[0];
    assert.ok(bar);
    const share = freeBlocks(view).find(({ tur }) => tur === 'gosterge_karti').veri.kartlar[0].olcu.deger;
    assert.equal(share, 100);
    const filled = 2900;
    const expected = [filled, 2900 - filled].filter(Boolean);
    assert.deepEqual([...bar.matchAll(/<w:gridCol w:w="(\d+)"/gu)].map(([, value]) => Number(value)), expected);
    assert.deepEqual([...bar.matchAll(/<w:tcW w:w="(\d+)"/gu)].map(([, value]) => Number(value)), expected);
  });
  // Pusula'da iki açık işten biri gecikmiş, Meltem'de bir açık iş zamanında.
  await withStudioStack({}, async (stack) => {
    const assets = await loadStudioAssets();
    const style = structuredClone(assets.style);
    style.gorseller.gosterge_kartlari = ['geciken', 'yaklasan_7_gun'];
    const deps = { ...stack.deps, loadAssets: async () => ({ ...assets, style }) };
    const body = config();
    body.istek.kapsam = { tur: 'projeler', kimlikler: ['PRJ-PUSULA', 'PRJ-MELTEM'] };
    const view = await generate(deps, body);
    assert.match(view.sunum.kartlar.find((item) => item.name === 'geciken').aciklama, /%33,3/u);
    const doc = await exportDocx(deps, await approve(deps, await review(deps, view)));
    const bar = doc.xml.match(/<w:tbl><w:tblPr><w:tblW w:w="2900" w:type="dxa"\/>[\s\S]*?<\/w:tbl>/u)?.[0];
    assert.ok(bar);
    const filled = Math.round(2900 / 3);
    for (const pattern of [/<w:gridCol w:w="(\d+)"/gu, /<w:tcW w:w="(\d+)"/gu]) {
      assert.deepEqual([...bar.matchAll(pattern)].map(([, value]) => Number(value)), [filled, 2900 - filled]);
    }
  });
});
