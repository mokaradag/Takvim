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
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const studioConfig = await import('../src/domain/ai/report/reportStudioConfig.js');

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
  turetilmis: [{ id: 'F1', tur: 'gecikme_payi', girdiler: ['E2', 'E3'], deger: { oran_yuzde: 25 } }]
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
  assert.deepEqual(share.kanitlar, ['E3', 'E2']);
  assert.equal(composition.formatReportMeasure(share), '%25');
  assert.equal(resolve({ tur: 'fark', eksilen: 'E2', cikan: 'E3' }).olcu.deger, 6);
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E3', payda: 'E4' }), { kod: 'PAYDA' });
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E2', payda: 'E3' }), { kod: 'OLCU' }, 'yüzde 100 üstü oran reddedilir');
  assert.deepEqual(resolve({ tur: 'fark', eksilen: 'E3', cikan: 'E2' }), { kod: 'OLCU' }, 'negatif fark reddedilir');
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E1', payda: 'E2' }), { kod: 'OLCU' }, 'farklı dönem karşılaştırılmaz');
  assert.deepEqual(resolve({ tur: 'fark', eksilen: 'E1', cikan: 'E5' }), { kod: 'OLCU' }, 'farklı kapsam karşılaştırılmaz');
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E2', payda: 'E2' }), { kod: 'OLCU' });
  assert.deepEqual(resolve({ tur: 'oran', pay: 'E6', payda: 'E1' }).olcu, { tur: 'bos' }, 'eksik girdi eksik sonuç verir');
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
  assert.deepEqual(cell.kanitlar, ['F1', 'E2']);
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

const planOf = (messages) => JSON.parse(messages[1].content.slice(messages[1].content.indexOf('\n{') + 1));
const evidenceOf = (messages) => JSON.parse(messages[2].content.slice(messages[2].content.indexOf('\n{') + 1));
const ref = (gonderge) => ({ tur: 'gonderge', gonderge });

/** Kanıt paketinden proje bazlı tamamlanma ölçüleri (tek kapsam kodlu, dönemli sayımlar). */
function projectCompletions(evidence) {
  return evidence.kanitlar.filter((item) => item.tur === 'olcu' && item.olcu === 'tamamlanan' && item.kapsam?.length === 1 && item.donem);
}
function snapshot(evidence, name) {
  return evidence.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === name && item.kapsam?.length > 1).id;
}

/** Sekiz türün tamamını ve yerel sorunları üreten belirlenimci bileşen önerileri. */
function proposalsFor(sectionId, evidence, { faulty = true } = {}) {
  const projects = projectCompletions(evidence);
  const open = snapshot(evidence, 'acik');
  const overdue = snapshot(evidence, 'geciken');
  const soon = snapshot(evidence, 'yaklasan_7_gun');
  if (sectionId === 'yonetici_degerlendirmesi') {
    return [
      { tur: 'vurgu_kutusu', veri: { nitelik: 'karar_ihtiyaci', metin: 'Yaklaşan terminler için kaynak önceliği netleştirilmelidir.', kanitlar: [soon] } },
      // Açılış bölümünde sunucu kartları yer aldığından gösterge kartı izinli değildir (IZIN).
      ...(faulty ? [{ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Açık görev', olcu: ref(open) }] } }] : [])
    ];
  }
  if (sectionId === 'one_cikan_gelismeler') {
    return [
      { tur: 'gosterge_karti', veri: { kartlar: [
        { etiket: 'Açık görev', olcu: ref(open) },
        { etiket: 'Açık ve gecikmeyen', olcu: { tur: 'fark', eksilen: open, cikan: overdue } },
        { etiket: 'Yedi gün içinde terminli', olcu: ref(soon) }
      ] } },
      { tur: 'grafik', veri: { baslik: 'Açık görevlerin termin durumu', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Görev', noktalar: [
        { etiket: 'Açık', olcu: ref(open) }, { etiket: 'Geciken', olcu: ref(overdue) }, { etiket: 'Yedi gün içinde', olcu: ref(soon) }
      ] }] } },
      ...(faulty ? [
        // Sunucu Şekil 1 payını ayırdığından bu bölümde ikinci grafik tekrar sınırını aşar (IZIN).
        { tur: 'grafik', veri: { baslik: 'GİZLİ-BAŞLIK-GRAFİK', cizim: 'cizgi', birim: 'adet', seriler: [{ ad: 'Seri', noktalar: [{ etiket: 'A', olcu: ref(open) }, { etiket: 'B', olcu: ref(soon) }] }] } },
        { tur: 'vurgu_kutusu', veri: { nitelik: 'risk', metin: 'GİZLİ-METİN-VURGU', kanitlar: ['E9999'] } }
      ] : [])
    ];
  }
  if (sectionId === 'faaliyetler') {
    return [
      { tur: 'alt_baslik', veri: { metin: 'Proje bazında tamamlanan işler' } },
      { tur: 'tablo', veri: {
        baslik: 'Proje bazında dönemde tamamlanan görevler',
        sutunlar: [{ kimlik: 'proje', baslik: 'Proje', tur: 'metin' }, { kimlik: 'tamamlanan', baslik: 'Tamamlanan', tur: 'olcu', birim: 'adet' }],
        satirlar: projects.map((item) => ({ hucreler: [{ tur: 'metin', metin: `Proje ${item.kapsam[0]}` }, ref(item.id)], kanitlar: [item.id] }))
      } },
      { tur: 'grafik', veri: { baslik: 'Projelere göre tamamlanan görevler', cizim: 'yatay_cubuk', birim: 'adet', seriler: [{ ad: 'Tamamlanan',
        noktalar: projects.map((item) => ({ etiket: item.kapsam[0], olcu: ref(item.id) })) }] } },
      { tur: 'madde_listesi', veri: { ogeler: projects.slice(0, 2).map((item) => ({ metin: `${item.kapsam[0]} projesinde dönem çalışmaları izlendi.`, kanitlar: [item.id] })) } },
      ...(faulty ? [{ tur: 'tablo', veri: { baslik: 'GİZLİ-BAŞLIK-TABLO', sutunlar: [{ kimlik: 'olcu', baslik: 'Ölçü', tur: 'olcu', birim: 'adet' }],
        satirlar: [{ hucreler: [{ tur: 'oran', pay: open, payda: overdue }], kanitlar: [open] }] } }] : [])
    ];
  }
  if (sectionId === 'oncelikler') {
    return [
      { tur: 'numarali_liste', veri: { ogeler: [{ metin: 'Yaklaşan terminli işler haftalık izlenecek.', kanitlar: [soon] }, { metin: 'Geciken iş kalmaması korunacak.', kanitlar: [overdue] }] } },
      { tur: 'grafik', veri: { baslik: 'Termin görünümü', cizim: 'cizgi', birim: 'adet', seriler: [
        { ad: 'Açık', noktalar: [{ etiket: 'Bugün', olcu: ref(open) }, { etiket: 'Yedi gün', olcu: ref(soon) }] }
      ] } },
      // Bütün noktaları eksik grafik uydurulmaz (VERI_YOK).
      ...(faulty ? [{ tur: 'grafik', veri: { baslik: 'GİZLİ-BAŞLIK-BOS', cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Seri', noktalar: [{ etiket: 'A', olcu: { tur: 'bos' } }, { etiket: 'B', olcu: { tur: 'bos' } }] }] } }] : [])
    ];
  }
  return null;
}

function componentGateway(options = {}) {
  return studioGateway((request) => {
    const draft = JSON.parse(writerResponseFor(request.messages));
    const evidence = evidenceOf(request.messages);
    for (const section of draft.bolumler) {
      const proposals = proposalsFor(section.kimlik, evidence, options);
      if (proposals) section.bilesenler = proposals;
    }
    return { text: JSON.stringify(draft) };
  });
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
      ['faaliyetler', 'tablo', 'PAYDA'],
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
    const numbers = (label) => texts.map((text) => text.match(new RegExp(`^${label} (\\d+)`, 'u'))?.[1]).filter(Boolean).map(Number);
    assert.deepEqual(numbers('Tablo'), expected('Tablo'), 'tablo numaraları Stüdyo ile aynı');
    assert.deepEqual(numbers('Şekil'), expected('Şekil'), 'şekil numaraları Stüdyo ile aynı');
    assert.ok(expected('Şekil').length >= 3, 'bileşen şekilleri numaralanır');
    assert.deepEqual(expected('Şekil'), expected('Şekil').map((_, index) => index + 1), 'numaralar kesintisiz');
    assert.ok(texts.some((text) => text.startsWith('Tablo') && text.includes('Proje bazında dönemde tamamlanan görevler')));
    assert.ok(texts.some((text) => /yalnızca yetkili görünür görevleri yansıtır/u.test(text)), 'kısmi görünürlük notu');
    assert.ok((document.xml.match(/<w:tblHeader\/>/gu) ?? []).length >= 2, 'bileşen tablosu başlık satırını yineler');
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
    const yapi = { kip: 'ozel', yaklasim: 'faaliyet', bolumler: ['yonetici_degerlendirmesi', 'one_cikan_gelismeler', 'faaliyetler', 'riskler', 'oncelikler', 'genel_sonuc'].map((kimlik) => ({ kimlik })) };
    const body = config({ yapi, bilesenler: { bolumler: [{ bolum: 'faaliyetler', bicimler: [{ tur: 'paragraf', en_cok: 6 }, { tur: 'tablo', en_cok: 1 }] }] } });
    const view = await generate(deps, body);
    const faaliyet = planOf(custom.calls[0].messages).bolumler.find((section) => section.kimlik === 'faaliyetler');
    assert.deepEqual(faaliyet.bilesenler.izinli, [{ tur: 'tablo', en_cok: 1 }]);
    assert.deepEqual(freeBlocks(view).filter((block) => block.kimlik.startsWith('faaliyetler:')).map((block) => block.tur), ['tablo']);
    assert.deepEqual(componentIssues(view).filter((issue) => issue.bolum === 'faaliyetler').map((issue) => issue.kod), ['IZIN', 'IZIN', 'IZIN']);
  });
  assert.throws(() => studioConfig.validateStudioConfig(config({ bilesenler: { bolumler: [{ bolum: 'faaliyetler', bicimler: 'tumu' }] } }), { now: new Date('2026-11-10T09:00:00+03:00') }),
    (error) => error.code === 'STUDIO_PRESENTATION_INVALID', 'akıllı yapıda bölüm tercihi reddedilir');
});
