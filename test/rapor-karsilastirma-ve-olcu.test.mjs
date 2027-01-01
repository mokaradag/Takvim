/**
 * Bilgin yönetici raporu — karşılaştırma tablosu, belge ölçeğindeki grafik ölçüsü ve zaman çizelgesi kabulü.
 *
 * Bütün veri sentetiktir. Tablo sayımları üretim kodundan bağımsız olarak cetveldeki görevlerden yeniden hesaplanır;
 * Stüdyo görünümü ve Word belgesi aynı satırları göstermelidir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { button, click, mountDom } from './helpers/clientDomHarness.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, child, children, componentChartLinks, parseDocxXml } from './helpers/docxXml.mjs';
import { studioGateway, withStudioStack } from './helpers/executiveStudioHarness.mjs';
import { MONTHLY_TEAM_LEADER, MONTHLY_TEAM_LEDGER as AY, MONTHLY_TEAM_NOW, monthlyTeamReportConfig, monthlyTeamReportSeed } from './helpers/monthlyTeamReportScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { mountConfigureStage, openConfigureTab } from './helpers/studioConfigureHarness.mjs';

registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { reportComparisons } = await import('../src/server/ai/report/reportComparisons.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const { validateEvidencePackageContract } = await import('../src/domain/ai/report/reportRequest.js');
const { defaultStudioConfig, validateStudioConfig } = await import('../src/domain/ai/report/reportStudioConfig.js');
const { studioPresentationComponents } = await import('../src/features/ai/reports/executive/studioModel.js');
const { ReportComponent, ReportComponents, StudioMeasureProvider } = await import('../src/features/ai/reports/executive/StudioComponents.jsx');
const { ProjectTable } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');

const { donem } = AY;

async function uret(sunum, work, { seed = monthlyTeamReportSeed(), istek = {}, bilesenler = { bolumler: [] } } = {}) {
  const gateway = studioGateway();
  return withStudioStack({ sicil: MONTHLY_TEAM_LEADER, seed, gateway, now: MONTHLY_TEAM_NOW }, async ({ deps }) => {
    const config = monthlyTeamReportConfig({ bilesenler });
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: { ...config, istek: { ...config.istek, ...istek }, sunum: { ...config.sunum, ...sunum } } } });
    const { entry } = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime());
    return work({ view, deps, pkg: entry.evidencePackage, messages: gateway.calls[0].messages });
  });
}

async function wordeAktar(deps, view) {
  let durum = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
  durum = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: durum.surum, incelemeSurumu: durum.incelemeSurumu, beyan: true } });
  const { buffer } = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: durum.surum, incelemeSurumu: durum.incelemeSurumu } });
  return readZipEntries(Buffer.from(buffer));
}

const grafikler = (view) => view.kompozisyon.bolumler.flatMap((section) => section.bloklar).filter((block) => block.tur === 'grafik');
const metni = (node) => all(node, 'w:t').map((item) => item.textContent).join('');
const belge = (parts) => parseDocxXml(parts.get('word/document.xml').toString('utf8'), 'document.xml');
const gunFarki = (ilk, son) => (Date.parse(son) - Date.parse(ilk)) / 86400000;

/** Cetveldeki görevlerden bir satırın beklenen sayımları. */
function beklenenSayim(gorevler) {
  const acik = gorevler.filter((gorev) => gorev.durum !== 'done');
  const geciken = acik.filter((gorev) => gorev.hedef_bitis && gorev.hedef_bitis < donem.bugun);
  const icinde = ({ baslangic, bitis }) => (gorev) => gorev.durum === 'done' && gorev.gercek_bitis >= baslangic && gorev.gercek_bitis <= bitis;
  const tamamlanan = gorevler.filter(icinde(donem));
  const terminli = tamamlanan.filter((gorev) => gorev.hedef_bitis);
  return {
    acik: acik.length, geciken: geciken.length, gecikme_gunu: geciken.reduce((sum, gorev) => sum + gunFarki(gorev.hedef_bitis, donem.bugun), 0),
    tamamlanan: tamamlanan.length, terminli: terminli.length, zamaninda: terminli.filter((gorev) => gorev.gercek_bitis <= gorev.hedef_bitis).length,
    onceki: gorevler.filter(icinde(donem.karsilastirma)).length
  };
}

test('karşılaştırma tablosu: her satır cetveldeki görevlerden sayılır, Stüdyo ve Word aynı hücreleri gösterir', async () => {
  await uret({ grafik_olcusu: 'uyarlanir', karsilastirma_tablosu: ['oncelik', 'proje', 'birim'] }, async ({ view, deps, pkg, messages }) => {
    const { gruplar, toplam, tam } = pkg.karsilastirmalar;
    assert.equal(tam, true);
    // Ekip tek birimdedir; en az iki satırı olmayan boyut yazılmaz.
    assert.deepEqual(gruplar.map(({ boyut }) => boyut), ['proje', 'oncelik']);
    for (const proje of AY.is_akislari) {
      const { ad: _ad, ...sayim } = gruplar[0].satirlar.find(({ ad }) => ad === proje.proje_kodu || ad === proje.ad);
      assert.deepEqual(sayim, beklenenSayim(AY.gorevler.filter((gorev) => gorev.is_akisi === proje.kod)), proje.kod);
    }
    for (const [ad, oncelik] of [['Kritik', 'critical'], ['Yüksek', 'high'], ['Orta', 'medium'], ['Düşük', 'low']]) {
      const { ad: _ad, ...sayim } = gruplar[1].satirlar.find((row) => row.ad === ad);
      assert.deepEqual(sayim, beklenenSayim(AY.gorevler.filter((gorev) => gorev.oncelik === oncelik)), ad);
    }
    assert.deepEqual(toplam, beklenenSayim(AY.gorevler));
    // Gecikme payı yüksek proje önce gelir.
    const pay = gruplar[0].satirlar.map(({ acik, geciken }) => geciken / acik);
    assert.deepEqual(pay, [...pay].sort((a, b) => b - a));
    assert.ok(messages.every(({ content }) => !content.includes('karsilastirmalar') && !content.includes('gecikme_gunu')), 'tablo yazara gönderilmez');

    const tablo = view.sunum.tablo1;
    assert.equal(tablo.baslik, 'Proje ve öncelik karşılaştırması');
    assert.deepEqual(tablo.sutunlar, ['Kırılım', 'Açık', 'Geciken', 'Ort. gecikme', 'Dönemde tamamlanan', 'Zamanında']);
    assert.equal(tablo.gruplar[1].satirlar[0].dikkat, true, 'kritik görevlerin gecikme payı kapsamın üstündedir');
    assert.equal(tablo.gruplar[1].satirlar.at(-1).hucreler[1], '0', 'sıfırın yanında oran yazılmaz');
    const satirlar = [tablo.sutunlar, ...tablo.gruplar.flatMap((group) => [[group.baslik], ...group.satirlar.map((row) => [row.ad, ...row.hucreler])]), [tablo.toplam.ad, ...tablo.toplam.hucreler]];
    const word = all(belge(await wordeAktar(deps, view)), 'w:tbl').find((node) => all(node, 'w:tblHeader').length);
    assert.deepEqual(children(word, 'w:tr').map((row) => children(row, 'w:tc').map(metni)), satirlar);
    // Boyutun satırları sayfada bölünmez: son satır dışındakiler sonraki satırla kalır.
    const kalir = children(word, 'w:tr').map((row) => all(row, 'w:keepNext').length > 0);
    const oncelikBasi = 2 + tablo.gruplar[0].satirlar.length;
    assert.equal(kalir[oncelikBasi - 1], false);
    assert.ok(kalir.slice(0, oncelikBasi - 1).every(Boolean) && kalir.slice(oncelikBasi, -1).every(Boolean));

    const dom = mountDom(ProjectTable, { table: tablo, number: 3 });
    try {
      assert.deepEqual([...dom.host.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => cell.textContent)), satirlar);
      assert.equal(dom.host.querySelectorAll('td.is-late').length, tablo.gruplar.flatMap(({ satirlar: rows }) => rows).filter(({ dikkat }) => dikkat).length);
      assert.equal(dom.host.querySelector('table').getAttribute('aria-label'), `Tablo 3: ${tablo.baslik}`);
    } finally { dom.unmount(); }
  });
});

test('karşılaştırma tablosu: yönetici kapatabilir; seçeneksiz eski yapılandırma önceki proje tablosunu ve grafik ölçüsünü korur', async () => {
  await uret({ karsilastirma_tablosu: [] }, async ({ view, pkg }) => {
    assert.equal(view.sunum.tablo1, null);
    assert.equal(Object.hasOwn(pkg, 'karsilastirmalar'), false);
  });
  await uret({}, async ({ view, pkg, deps }) => {
    assert.equal(Object.hasOwn(pkg, 'karsilastirmalar'), false);
    assert.ok(view.sunum.tablo1.satirlar.every((row) => typeof row.degerMetni === 'string'));
    assert.equal(Object.hasOwn(view.yapilandirma.sunum, 'grafik_olcusu'), false);
    // Hiçbir grafik yan yana dizilmez: her çizim kendi paragrafındadır.
    const doc = belge(await wordeAktar(deps, view));
    assert.equal(all(doc, 'w:tbl').filter((node) => all(node, 'w:drawing').length).length, 0);
    assert.equal(all(doc, 'w:drawing').filter((node) => all(node, 'c:chart').length).length, grafikler(view).length);
  });
});

test('karşılaştırma tablosu: kısmi görünürlükte oran ve ortalama yazılmaz; bozuk sayım kanıt sözleşmesinden geçmez', async () => {
  await withStudioStack({ gateway: studioGateway() }, async ({ deps }) => {
    const yapilandirma = { ...monthlyTeamReportConfig(), istek: { rapor_turu: 'haftalik', donem: { baslangic: '2026-11-02', bitis: '2026-11-08' },
      kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart', notlar: 'haric' } };
    yapilandirma.sunum = { ...yapilandirma.sunum, karsilastirma_tablosu: ['proje', 'birim', 'oncelik'] };
    const { sunum: { tablo1 } } = await svc.generateStudioDraft({ deps, body: { yapilandirma } });
    assert.deepEqual(tablo1.sutunlar, ['Kırılım', 'Açık', 'Geciken', 'Dönemde tamamlanan']);
    assert.ok([...tablo1.gruplar.flatMap(({ satirlar }) => satirlar), tablo1.toplam].every(({ hucreler, dikkat }) => !dikkat && hucreler.every((value) => !value.includes('%'))));
    assert.match(tablo1.notlar.join(' '), /Yalnızca görünür görevler sayılmıştır; oran ve ortalama hesaplanmadı\./u);
  });
  await uret({ karsilastirma_tablosu: ['proje'] }, async ({ pkg }) => {
    assert.equal(validateEvidencePackageContract(pkg).ok, true);
    for (const boz of [(value) => { value.toplam.geciken = value.toplam.acik + 1; }, (value) => { value.gruplar[0].satirlar.length = 1; },
      (value) => { value.gruplar[0].boyut = 'kisi'; }, (value) => { value.gruplar.push(value.gruplar[0]); }]) {
      const kopya = structuredClone(pkg);
      boz(kopya.karsilastirmalar);
      assert.equal(validateEvidencePackageContract(kopya).ok, false);
    }
  });
});

const birimliGorev = (id, birimler, extra = {}) => ({ id, birimler, priority: 'high', targetFinish: '2026-11-10', gecikme: 0, ...extra });
/** Birim yolu `direktörlük/müdürlük/birim` yazılır; boş kademe kayıtta yoktur. */
const birimleriSay = (acik, extra = {}) => reportComparisons({
  boyutlar: ['birim'], acik, tamamlanan: [], onceki: null, gecikmeGunu: (task) => task.gecikme, tamamlanmaGunu: () => null, projesi: () => 'P', projeAdi: (id) => id,
  birimleri: (task) => task.birimler.map((yol) => { const [ad, ...ustler] = yol.split('/').reverse(); return { anahtar: yol, ad, ustler: ustler.map((ust) => ust || null) }; }), tam: true, ...extra
});

test('karşılaştırma tablosu: adı görünür karakter taşımayan birim, birimi bilinmeyen satırında sayılır', async () => {
  const seed = monthlyTeamReportSeed();
  const ekip = new Set(seed.taskAssignees.map(({ Sicil }) => Sicil));
  const [bos, ...kalan] = seed.people.filter(({ Sicil }) => ekip.has(Sicil));
  bos.Unit = ' \u0001 ';
  for (const kisi of kalan) kisi.Unit = 'Dolu Birim';
  await uret({ karsilastirma_tablosu: ['birim'] }, async ({ pkg, view }) => {
    assert.deepEqual(pkg.karsilastirmalar.gruplar[0].satirlar.map(({ ad }) => ad).sort(), ['Birimi bilinmeyen', 'Dolu Birim']);
    assert.ok(view.sunum.tablo1);
  }, { seed });
});

test('karşılaştırma tablosu: yalnızca tablonun yazdığı proje değeri gösterilmiş sayılır', async () => {
  await uret({ karsilastirma_tablosu: ['proje', 'oncelik'] }, async ({ pkg }) => {
    const projeler = pkg.kanitlar.filter((item) => item.olcu === 'tamamlanan' && item.kapsam?.length === 1 && item.donem.baslangic === pkg.istek.donem.baslangic);
    assert.ok(projeler.length >= 2);
    const gosterilen = (karsilastirmalar, acik = true) => {
      const values = composition.reportServerShownValues({ ...pkg, karsilastirmalar }, [], acik);
      return projeler.filter(({ id }) => values.has(id)).map(({ kapsam: [ad] }) => ad).sort();
    };
    const butun = projeler.map(({ kapsam: [ad] }) => ad).sort();
    const [proje, oncelik] = pkg.karsilastirmalar.gruplar;
    assert.deepEqual(gosterilen(pkg.karsilastirmalar), butun);
    assert.deepEqual(gosterilen(undefined), [], 'tablo kapalıyken hiçbir proje değeri gösterilmez');
    assert.deepEqual(gosterilen({ ...pkg.karsilastirmalar, gruplar: [oncelik] }), [], 'proje boyutu seçilmemiştir');
    const [ilk, ...kalan] = proje.satirlar;
    const toplu = { ...pkg.karsilastirmalar, gruplar: [{ ...proje, satirlar: [...kalan, { ...ilk, ad: 'Diğer 1 proje' }] }] };
    assert.deepEqual(gosterilen(toplu), butun.filter((ad) => ad !== ilk.ad), 'toplu satırdaki proje ayrı gösterilmez');
    const benzer = { ...pkg.karsilastirmalar, gruplar: [{ ...proje, satirlar: [...kalan, { ...ilk, toplu: true }] }] };
    assert.deepEqual(gosterilen(benzer), butun.filter((ad) => ad !== ilk.ad), 'toplu satırın adı ve sayısı projeninkiyle aynı olsa da proje gösterilmiş sayılmaz');
    const adas = { ...pkg.karsilastirmalar, gruplar: [{ ...proje, satirlar: [...proje.satirlar, { ...ilk, tamamlanan: ilk.tamamlanan + 1 }] }] };
    assert.deepEqual(gosterilen(adas), butun, 'toplu satırla aynı adı taşıyan projenin kendi satırı gösterilmiştir');
    assert.deepEqual(gosterilen(undefined, false), butun, 'seçeneksiz eski yapılandırmada proje tablosu çizilir');
  });
});

test('karşılaştırma sayımı: görev her sorumlu biriminde sayılır, toplam tekildir; taşan satırlar ve birimi bilinmeyenler toplanır', () => {
  const [gorev, say] = [birimliGorev, birimleriSay];
  const { gruplar: [grup], toplam } = say([gorev('1', ['A/Yazılım', 'B/Yazılım'], { gecikme: 4 }), gorev('2', ['A/Yazılım']), gorev('3', [])]);
  assert.deepEqual(grup.satirlar.map(({ ad, acik }) => [ad, acik]), [['Yazılım (B)', 1], ['Yazılım (A)', 2], ['Birimi bilinmeyen', 1]]);
  assert.equal(toplam.acik, 3, 'iki birimdeki görev toplamda bir kez sayılır');
  assert.equal(toplam.gecikme_gunu, 4);
  const genis = say(Array.from({ length: 11 }, (_, i) => gorev(String(i), [`Birim ${String(i).padStart(2, '0')}`]))).gruplar[0].satirlar;
  assert.equal(genis.length, 8);
  assert.deepEqual([genis.at(-1).ad, genis.at(-1).acik], ['Diğer 4 birim', 4]);
  assert.deepEqual(genis.map(({ toplu }) => Boolean(toplu)), [...Array(7).fill(false), true]);
  assert.equal(say([gorev('1', ['A'])]), null, 'tek satır karşılaştırma değildir');
  const bilinmeyenli = say([gorev('x', []), ...Array.from({ length: 8 }, (_, i) => gorev(String(i), [`Birim ${i}`]))]).gruplar[0].satirlar;
  assert.deepEqual([bilinmeyenli.length, ...bilinmeyenli.slice(-2).map(({ ad, acik }) => [ad, acik])], [8, ['Diğer 2 birim', 2], ['Birimi bilinmeyen', 1]], 'bilinmeyen satırı sınırın içindedir');
});

test('karşılaştırma sayımı: aynı adlı birimler ayırt edilene kadar üst birimleriyle yazılır', () => {
  const adlar = (...yollar) => birimleriSay(yollar.map((yol, i) => birimliGorev(String(i), [yol]))).gruplar[0].satirlar.map(({ ad }) => ad).sort();
  assert.deepEqual(adlar('A/Planlama/Destek', 'B/Planlama/Destek', 'A/Planlama/Yazılım'), ['Destek (Planlama · A)', 'Destek (Planlama · B)', 'Yazılım']);
  assert.deepEqual(adlar('A/Planlama/Destek', 'A/Üretim/Destek'), ['Destek (Planlama)', 'Destek (Üretim)']);
  assert.deepEqual(adlar('A//Destek', '/A/Destek'), ['Destek (A · —)', 'Destek (— · A)'], 'eksik kademe iki birimi birleştirmez');
});

test('karşılaştırma sayımı: işi olmayan seçili proje satırını korur; yeri bilinmeyen tamamlanma varken satırlar dönem farkı vermez', () => {
  const [bir, iki] = [birimliGorev('1', ['A'], { proje: 'P1' }), birimliGorev('2', ['B'], { proje: 'P1', priority: 'low' })];
  const say = (extra) => birimleriSay([bir], { boyutlar: ['proje', 'birim', 'oncelik'], tamamlanan: [iki], onceki: [bir, iki], projesi: (task) => task.proje, ...extra });
  const projeler = say({ seciliProjeler: ['P1', 'P2'] }).gruplar[0];
  assert.deepEqual([projeler.boyut, ...projeler.satirlar.map(({ ad, acik, tamamlanan, onceki }) => [ad, acik, tamamlanan, onceki])], ['proje', ['P1', 1, 1, 2], ['P2', 0, 0, 0]]);
  const farklar = (extra) => Object.fromEntries(say({ seciliProjeler: ['P1', 'P2'], ...extra }).gruplar.map(({ boyut, satirlar }) => [boyut, satirlar.map(({ onceki }) => onceki)]));
  assert.deepEqual(farklar({}), { proje: [2, 0], birim: [1, 1], oncelik: [1, 1] });
  assert.deepEqual(farklar({ oncekiKayitDisi: ['P2'] }), { proje: [2, 1], birim: [null, null], oncelik: [null, null] }, 'silinen görevin projesi bilinir, birimi ve önceliği bilinmez');
  assert.deepEqual(farklar({ kayitDisi: [null] }), { proje: [null, null], birim: [null, null], oncelik: [null, null] });
  assert.equal(say({ oncekiKayitDisi: ['P2'] }).toplam.onceki, 3, 'toplam farkı kalır');
});

test('Yapılandır: grafik ölçüsü ve karşılaştırma boyutları rapor hazırlanmadan seçilir; geçersiz değer reddedilir', () => {
  const base = defaultStudioConfig();
  assert.deepEqual([base.sunum.grafik_olcusu, base.sunum.karsilastirma_tablosu], ['uyarlanir', ['proje']]);
  base.istek.kapsam = { tur: 'ekip', kimlikler: ['tum_ekip'] };
  const now = MONTHLY_TEAM_NOW;
  const sunumu = (sunum) => validateStudioConfig({ ...base, sunum: { ...base.sunum, ...sunum } }, { now }).sunum;
  assert.deepEqual(sunumu({ karsilastirma_tablosu: ['oncelik', 'proje'] }).karsilastirma_tablosu, ['proje', 'oncelik'], 'sıra belgedeki sıradır');
  for (const bozuk of [{ grafik_olcusu: 'dev' }, { karsilastirma_tablosu: ['kisi'] }, { karsilastirma_tablosu: ['proje', 'proje'] }, { karsilastirma_tablosu: 'proje' }]) {
    assert.throws(() => sunumu(bozuk), (error) => error.code === 'STUDIO_INVALID_OPTION', JSON.stringify(bozuk));
  }

  const initialConfig = { ...base, sunum: { ...base.sunum, bilesenler: { bolumler: [] } } };
  const options = { yapiBasliklari: { appendixHeading: 'Ekler', hasIndicatorCards: true }, modeller: [{ kimlik: 'otomatik', etiket: 'Otomatik' }],
    kapsam: { ekip: [{ deger: 'tum_ekip', etiket: 'Tüm ekip' }] } };
  const view = mountConfigureStage({ initialConfig, options, now: now.getTime() });
  try {
    openConfigureTab(view.host, 'sunum');
    const olcu = (value) => view.host.querySelector(`input[type="radio"][value="${value}"]`);
    assert.equal(olcu('uyarlanir').checked, true);
    click(olcu('kompakt'));
    assert.equal(olcu('kompakt').checked, true);
    assert.equal(document.getElementById(olcu('kompakt').closest('[role="radiogroup"]').getAttribute('aria-describedby')).textContent, 'Grafikler daha dar ve alçaktır; uygun ikisi yan yana gelir.');
    const boyut = (label) => button(label, view.host);
    assert.equal(boyut('Projeler').getAttribute('aria-pressed'), 'true');
    click(boyut('Öncelikler'));
    assert.equal(boyut('Öncelikler').getAttribute('aria-pressed'), 'true');
    const bilesen = () => [...view.host.querySelectorAll('.ers-component')].find((item) => item.querySelector('strong').textContent === 'Karşılaştırma tablosu').textContent;
    assert.match(bilesen(), /Projeler, Öncelikler: en az iki satırı olan boyut yazılır\./u);
    click(boyut('Öncelikler'));
    click(boyut('Projeler'));
    assert.match(bilesen(), /Karşılaştırma tablosu kapatıldı\./u);
    click(olcu('duzyazi_agirlikli'));
    assert.equal(olcu('kompakt'), null, 'anlatı odaklı sunumda grafik ve tablo seçeneği yoktur');
  } finally { view.unmount(); }
});

test('sunum durumu: tek projede yalnızca proje boyutu seçiliyse tablo yer almaz, başka boyut eklenince koşullu olur', () => {
  const durum = (kapsam, boyutlar) => studioPresentationComponents({ ...defaultStudioConfig(), istek: { kapsam }, sunum: { gorseller: 'temel', ...(boyutlar ? { karsilastirma_tablosu: boyutlar } : {}) } })
    .find(({ kimlik }) => kimlik === 'tablo_1');
  const tek = { tur: 'proje', kimlikler: ['PRJ'] };
  const ekip = { tur: 'ekip', kimlikler: ['tum_ekip'] };
  assert.deepEqual([[tek, ['proje']], [tek, ['proje', 'oncelik']], [ekip, ['proje']], [ekip, []], [ekip, null]].map(([kapsam, boyutlar]) => durum(kapsam, boyutlar).durum),
    ['yok', 'kosullu', 'kosullu', 'yok', 'kosullu']);
  assert.equal(durum(ekip, null).etiket, 'Tablo 1 · Proje tablosu', 'eski taslağın tablosu adını korur');
});

test('Yapılandır: karşılaştırma alanı olmayan eski taslakta proje tablosu açık görünür, boş seçim kapalı görünür', () => {
  const base = defaultStudioConfig();
  base.istek.kapsam = { tur: 'ekip', kimlikler: ['tum_ekip'] };
  const options = { yapiBasliklari: { appendixHeading: 'Ekler', hasIndicatorCards: true }, modeller: [{ kimlik: 'otomatik', etiket: 'Otomatik' }], kapsam: { ekip: [{ deger: 'tum_ekip', etiket: 'Tüm ekip' }] } };
  for (const [secim, basili, ipucu] of [[undefined, 'true', 'Bu taslakta önceki proje tablosu kullanılır'], [[], 'false', 'Tablo eklenmez'], [['proje'], 'true', 'Seçilenler tek tabloda']]) {
    const { karsilastirma_tablosu: _eski, ...sunum } = base.sunum;
    const view = mountConfigureStage({ initialConfig: { ...base, sunum: { ...sunum, ...(secim ? { karsilastirma_tablosu: secim } : {}) } }, options, now: MONTHLY_TEAM_NOW.getTime() });
    try {
      openConfigureTab(view.host, 'sunum');
      assert.equal(button('Projeler', view.host).getAttribute('aria-pressed'), basili, ipucu);
      assert.ok(view.host.textContent.includes(ipucu), ipucu);
    } finally { view.unmount(); }
  }
});

const nokta = (etiket, deger, donemi = null) => ({ etiket, olcu: { tur: 'deger', birim: 'adet', deger, kanitlar: ['E1'], ...(donemi ? { donem: donemi } : {}) } });
const gunler = (n) => Array.from({ length: n }, (_, i) => `2026-11-${String(i * 3 + 1).padStart(2, '0')}`);
const grafik = (kimlik, cizim, seriler, extra = {}, konum = 1) => ({ kimlik, tur: 'grafik', konum, kaynaklar: ['E1'], veri: { baslik: kimlik, cizim, birim: 'adet', seriler, ...extra } });
const cizgi = (kimlik, extra, konum) => grafik(kimlik, 'cizgi', ['Açık', 'Geciken'].map((ad, s) => ({ ad, noktalar: gunler(10).map((gun, i) => nokta(gun, 20 - i - s * 6, { baslangic: gun, bitis: gun })) })), extra, konum);

test('grafik ölçüsü: iki kısa grafik yalnızca art arda, aynı yerde ve otomatik boyutta yan yana gelir; yükseklik ölçüye göre azalır', () => {
  const satirlar = (components, olcu) => composition.reportComponentRows(components, olcu).map((row) => row.map(({ bilesen }) => bilesen.kimlik));
  const kart = { kimlik: 'kart', tur: 'gosterge_karti', konum: 1, veri: { kartlar: [] } };
  const pasta = grafik('pasta', 'halka', [{ ad: 'Açık', noktalar: [nokta('A', 3), nokta('B', 2), nokta('C', 1)] }]);
  assert.deepEqual(satirlar([cizgi('a'), cizgi('b'), cizgi('c')], 'uyarlanir'), [['a', 'b'], ['c']]);
  assert.deepEqual(satirlar([cizgi('a'), cizgi('b')], 'kompakt'), [['a', 'b']]);
  for (const olcu of ['normal', undefined]) assert.deepEqual(satirlar([cizgi('a'), cizgi('b')], olcu), [['a'], ['b']], String(olcu));
  assert.deepEqual(satirlar([cizgi('a'), kart, cizgi('b')], 'uyarlanir'), [['a'], ['kart'], ['b']], 'araya giren bileşen');
  assert.deepEqual(satirlar([cizgi('a'), cizgi('b', {}, 2)], 'uyarlanir'), [['a'], ['b']], 'anlatıda ayrı yer');
  assert.deepEqual(satirlar([cizgi('a', { boyut: 'tam' }), cizgi('b')], 'uyarlanir'), [['a'], ['b']], 'yöneticinin boyutu önceliklidir');
  assert.deepEqual(satirlar([pasta, cizgi('b')], 'uyarlanir'), [['pasta'], ['b']], 'halkanın göstergesi yarıma sığmaz');
  const [cift] = composition.reportComponentRows([cizgi('a'), cizgi('b')], 'uyarlanir');
  assert.equal(cift[0].yerlesim.yukseklik, cift[1].yerlesim.yukseklik);
  const yukseklik = (olcu) => composition.reportChartLayout({ ...cizgi('a').veri, ...(olcu ? { yerlesim: { olcu } } : {}) }).yukseklik;
  assert.ok(yukseklik('kompakt') < yukseklik('uyarlanir') && yukseklik('uyarlanir') < yukseklik(null));
});

test('grafik ölçüsü: çok satırlı yatay grafik Word sayfasının metin alanını aşmaz', () => {
  const noktalar = Array.from({ length: 12 }, (_, i) => nokta(`Proje ${i}`, i + 1));
  for (const olcu of ['uyarlanir', 'kompakt', 'normal']) for (const sayi of [1, 3, 4]) {
    const chart = { ...grafik('g', 'yatay_cubuk', Array.from({ length: sayi }, (_, i) => ({ ad: `Seri ${i}`, noktalar }))).veri, yerlesim: { olcu } };
    assert.ok(composition.reportChartLayout(chart).yukseklik <= 20 * 360000, `${olcu}, ${sayi} seri`);
  }
});

test('Stüdyo: %100 yığının açılan tablosu sayının yanında payı, yüzde eğrisinin ekseni yüzde birimini yazar', () => {
  const ciz = (component, olcu) => mountDom(StudioMeasureProvider, { evidence: [], grafikOlcusu: olcu, children: React.createElement(ReportComponent, { component, captions: new Map([[component.kimlik, { numara: 1 }]]) }) });
  const gun = { baslangic: '2026-11-30', bitis: '2026-11-30' };
  const yigin = ciz(grafik('riskler:grafik.1', 'yuzde_yigilmis_yatay_cubuk', [['Geciken', 1, 0], ['Diğer', 999, 4]].map(([ad, a, b]) => ({ ad, noktalar: [nokta('A', a, gun), nokta('B', b, gun)] }))), 'uyarlanir');
  try {
    assert.deepEqual([...yigin.host.querySelectorAll('.ers-chart-values tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent)),
      [['A', '1 (%0,1)', '999 (%99,9)'], ['B', '0 (%0)', '4 (%100)']]);
  } finally { yigin.unmount(); }
  const yuzde = cizgi('riskler:grafik.1');
  yuzde.veri.birim = 'yuzde';
  yuzde.veri.seriler.forEach(({ noktalar }) => noktalar.forEach(({ olcu }) => { olcu.birim = 'yuzde'; }));
  const egri = ciz(yuzde, 'uyarlanir');
  try {
    const eksen = [...egri.host.querySelectorAll('.ers-line-tick')].map((node) => node.textContent);
    assert.ok(eksen.length > 1 && eksen.every((value) => value.startsWith('%')), eksen.join());
  } finally { egri.unmount(); }
});

test('Stüdyo: çizim yüksekliği belge ölçüsünden gelir; yöneticinin boyut seçtiği grafikte belge ölçüsü uygulanmaz', () => {
  const kutu = (component, grafikOlcusu) => {
    const dom = mountDom(StudioMeasureProvider, { evidence: [], grafikOlcusu, children: React.createElement(ReportComponent, { component, captions: new Map([[component.kimlik, { numara: 1 }]]) }) });
    const { className, style } = dom.host.querySelector('.ers-rc-figure');
    const sonuc = [className.includes('is-olculu'), Number.parseInt(style.getPropertyValue('--ers-plot-height'), 10)];
    dom.unmount();
    return sonuc;
  };
  const [[uyarlanir, yuksek], [kompakt, alcak]] = ['uyarlanir', 'kompakt'].map((olcu) => kutu(cizgi('riskler:grafik.1'), olcu));
  assert.deepEqual([uyarlanir, kompakt], [true, true]);
  assert.ok(alcak >= 120 && alcak < yuksek);
  assert.deepEqual(kutu(cizgi('riskler:grafik.1', { boyut: 'tam' }), 'uyarlanir'), [false, NaN]);
  assert.deepEqual(kutu(cizgi('riskler:grafik.1'), undefined), [false, NaN]);
});

test('Word: uyarlanır ölçüde iki çizgi grafiği tek satırdadır, normal ölçüde her grafik kendi satırındadır', async () => {
  const cizim = {};
  for (const olcu of ['uyarlanir', 'normal', 'kompakt']) {
    await uret({ grafik_olcusu: olcu, karsilastirma_tablosu: [] }, async ({ view, deps }) => {
      const parts = await wordeAktar(deps, view);
      const doc = belge(parts);
      const cift = all(doc, 'w:tbl').filter((node) => all(node, 'c:chart').length);
      assert.equal(cift.length, olcu === 'normal' ? 0 : 1, olcu);
      if (cift.length) {
        assert.deepEqual(children(child(cift[0], 'w:tr'), 'w:tc').map((cell) => all(cell, 'c:chart').length).filter(Boolean), [1, 1]);
        assert.match(metni(cift[0]), /Şekil 1.*Şekil 2/u, 'başlıklar kendi grafiğinin altındadır');
      }
      assert.equal(componentChartLinks(parts).length, grafikler(view).length);
      cizim[olcu] = all(doc, 'wp:inline').filter((node) => all(node, 'c:chart').length).reduce((sum, node) => {
        const boyut = all(node, 'wp:extent')[0];
        return sum + Number(boyut.getAttribute('cx')) * Number(boyut.getAttribute('cy'));
      }, 0);
    });
  }
  assert.ok(cizim.kompakt < cizim.uyarlanir && cizim.uyarlanir < cizim.normal * 0.75, 'uyarlanır ölçü çizim alanını belirgin azaltır');
});

test('Stüdyo: zaman çizelgesi hedef tarihleri ve kilometre taşlarını, %100 yığın ortak ölçeği gösterir; iki çizgi yan yanadır', async () => {
  await uret({ grafik_olcusu: 'uyarlanir', karsilastirma_tablosu: ['proje'] }, async ({ view, pkg }) => {
    const captions = composition.reportCompositionCaptions(view.kompozisyon);
    const Belge = ({ components }) => React.createElement(StudioMeasureProvider, { evidence: view.kanitlar, grafikOlcusu: view.yapilandirma.sunum.grafik_olcusu },
      React.createElement(ReportComponents, { components, captions, partialRefs: new Set(), report: view.kompozisyon.rapor }));
    const bolum = (kimlik) => view.kompozisyon.bolumler.find((section) => section.kimlik === kimlik).bloklar.filter(({ icerik }) => icerik === 'bilesen');
    const cizelge = bolum('oncelikler').find(({ veri }) => veri.cizim === 'zaman_cizelgesi');
    const dom = mountDom(Belge, { components: bolum('oncelikler') });
    try {
      const satirlar = [...dom.host.querySelectorAll('.ers-timeline-row:not(.is-axis)')];
      assert.equal(satirlar.length, cizelge.veri.seriler[0].noktalar.length);
      for (const [i, { olcu }] of cizelge.veri.seriler[0].noktalar.entries()) {
        const kanit = pkg.kanitlar.find((item) => item.id === olcu.kanitlar[0]);
        assert.equal(satirlar[i].querySelector('.ers-timeline-date').textContent, composition.formatShortReportDay(kanit.donem.bitis));
        assert.equal(satirlar[i].classList.contains('is-milestone'), kanit.olcu === 'kilometre_tasina_kalan_gun');
      }
      assert.ok(satirlar.some((row) => row.textContent.startsWith('◆')));
      assert.equal(dom.host.querySelector('.ers-chart-legend'), null, 'tek serili çizelgenin göstergesi yoktur');
    } finally { dom.unmount(); }
    const yigin = mountDom(Belge, { components: bolum('riskler') });
    try {
      assert.deepEqual([...yigin.host.querySelectorAll('.ers-stack-scale > span')].map((node) => node.textContent), ['%0', '%25', '%50', '%75', '%100']);
      assert.ok([...yigin.host.querySelectorAll('.ers-stack-label')].every((node) => /\(\d+\)/u.test(node.textContent)), 'toplam kategori adının yanındadır');
      assert.ok(yigin.host.textContent.includes(composition.REPORT_SHARE_SCALE_NOTE));
    } finally { yigin.unmount(); }
    const cift = mountDom(Belge, { components: bolum('yonetici_degerlendirmesi') });
    try {
      assert.equal(cift.host.querySelector('.ers-rc-pair').querySelectorAll('figure').length, 2);
      const [acik, geciken] = [...cift.host.querySelectorAll('polyline')].map((node) => node.getAttribute('stroke'));
      assert.deepEqual([acik, geciken], ['var(--ers-heading)', 'var(--ers-attention)'], 'geciken eğrisi dikkat tonundadır');
    } finally { cift.unmount(); }
  });
});

test('uzun çizgide uç etiket kendi noktasıyla eşleşir ve başka serinin noktasını örtmez', (t) => {
  const observer = globalThis.ResizeObserver;
  t.after(() => { globalThis.ResizeObserver = observer; });
  let olc;
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(node) { if (node.classList.contains('ers-line-area')) olc = () => this.callback([{ contentRect: { height: 200 } }]); }
    disconnect() {}
  };
  const component = cizgi('riskler:grafik.1');
  const dom = mountDom(ReportComponent, { component, captions: new Map([[component.kimlik, { numara: 1 }]]) });
  try {
    const alan = dom.host.querySelector('.ers-line-area');
    alan.getBoundingClientRect = () => ({ bottom: 200 });
    // Yatayda gün, dikeyde seri: alt serinin son noktası üst serinin son noktasının 12 piksel altındadır.
    const yeri = (node) => {
      const [seri, sira] = node.dataset.ersNokta.split(':').map(Number);
      return { x: sira * 40, y: seri ? (sira === 9 ? 92 : 150) : 80 };
    };
    for (const node of dom.host.querySelectorAll('.ers-line-point')) {
      const { x, y } = yeri(node);
      node.getBoundingClientRect = () => ({ left: x - 4, top: y - 4, width: 8, height: 8 });
    }
    const etiketler = [...dom.host.querySelectorAll('.ers-line-label')];
    assert.deepEqual(etiketler.map((node) => node.dataset.ersNokta), ['0:0', '0:9', '1:0', '1:9']);
    for (const node of etiketler) {
      const { x, y } = yeri(node);
      node.getBoundingClientRect = () => ({ left: x - 8, top: y + (node.classList.contains('is-below') ? 8 : -20), width: 16, height: 12 });
    }
    act(() => olc());
    assert.deepEqual(etiketler.map((node) => [node.style.visibility, node.classList.contains('is-below')]), [['', false], ['', false], ['', false], ['', true]]);
  } finally { dom.unmount(); }
});

test('Word çalışma kitabı: halka ve %100 yığın etiketleri sayılardan formülle kurulur, ham ad ayrı sütundadır', async () => {
  await uret({ grafik_olcusu: 'uyarlanir', karsilastirma_tablosu: [] }, async ({ view, deps }) => {
    const parts = await wordeAktar(deps, view);
    const sira = grafikler(view).findIndex(({ veri }) => veri.cizim === 'yuzde_yigilmis_yatay_cubuk');
    const { veri } = grafikler(view)[sira];
    const sayfa = parseDocxXml(readZipEntries(parts.get(componentChartLinks(parts)[sira].workbookName)).get('xl/worksheets/sheet1.xml').toString('utf8'), 'sheet1.xml');
    const hucre = new Map([...sayfa.getElementsByTagNameNS('*', 'c')].map((node) => [node.getAttribute('r'), node]));
    const toplamlar = composition.reportChartShares(veri).map(({ toplam }) => toplam);
    for (const [i, { etiket }] of veri.seriler[0].noktalar.entries()) {
      const satir = i + 2;
      assert.equal(hucre.get(`E${satir}`).textContent, etiket, 'ham ad serilerden sonraki sütundadır');
      const [formul, sonuc] = ['f', 'v'].map((tag) => hucre.get(`A${satir}`).getElementsByTagNameNS('*', tag)[0].textContent);
      assert.equal(formul, `E${satir}&" ("&FIXED(SUM(B${satir}:D${satir}),0)&")"`);
      assert.equal(sonuc, `${etiket} (${toplamlar[i]})`);
    }
  });
});

test('açık görev eğrisi: yeniden açılan görev kapalı kaldığı günlerde açık sayılmaz', async () => {
  const gorev = AY.gorevler.find((item) => item.durum !== 'done' && item.olusturma < '2026-11-01' && item.hedef_bitis > '2026-12-05');
  const egri = async (seed) => uret({}, async ({ pkg }) => new Map(pkg.kanitlar.filter((item) => item.olcu === 'acik_gun_sonu').map((item) => [item.donem.bitis, item.deger])), { seed });
  const seed = monthlyTeamReportSeed();
  const kayit = (at, once, sonra) => seed.auditLog.push({ AuditId: 0, ActionCode: 'UPDATE', EntityType: 'TASK', CorrelationId: `77000000-0000-4000-8000-${String(seed.auditLog.length).padStart(12, '0')}`,
    OccurredAt: at, ActorSicil: gorev.sorumlu, ActorDisplayName: 'Üye', EntityId: gorev.kimlik, ProjectId: AY.is_akislari.find(({ kod }) => kod === gorev.is_akisi).proje_kimligi,
    BeforeJson: JSON.stringify({ Status: once }), AfterJson: JSON.stringify({ Status: sonra }) });
  kayit('2026-11-08T09:00:00.000Z', 'in-progress', 'done');
  kayit('2026-11-20T09:00:00.000Z', 'done', 'in-progress');
  seed.auditLog.sort((a, b) => a.OccurredAt.localeCompare(b.OccurredAt)).forEach((row, i) => { row.AuditId = i + 1; });
  const [once, sonra] = [await egri(monthlyTeamReportSeed()), await egri(seed)];
  assert.ok(once.size > 3);
  for (const [gun, deger] of once) assert.equal(sonra.get(gun), deger - (gun >= '2026-11-08' && gun < '2026-11-20' ? 1 : 0), gun);
});

/** Tek görevi değiştirilen cetvelin gün sonu eğrisi: gün → değer. */
const gunSonu = (olcu, seed = monthlyTeamReportSeed()) => uret({}, async ({ pkg }) => new Map(pkg.kanitlar.filter((item) => item.olcu === olcu).map((item) => [item.donem.bitis, item.deger])), { seed });
const denetimKaydi = (seed, gorev, at, once, sonra) => {
  seed.auditLog.push({ AuditId: 0, ActionCode: 'UPDATE', EntityType: 'TASK', CorrelationId: `78000000-0000-4000-8000-${String(seed.auditLog.length).padStart(12, '0')}`,
    OccurredAt: at, ActorSicil: gorev.sorumlu, ActorDisplayName: 'Üye', EntityId: gorev.kimlik, ProjectId: AY.is_akislari.find(({ kod }) => kod === gorev.is_akisi).proje_kimligi,
    BeforeJson: JSON.stringify(once), AfterJson: JSON.stringify(sonra) });
  seed.auditLog.sort((a, b) => a.OccurredAt.localeCompare(b.OccurredAt)).forEach((row, i) => { row.AuditId = i + 1; });
};

test('geciken görev eğrisi: hedefi ertelenen görev, ertelenene kadar eski hedefiyle sayılır', async () => {
  const gorev = AY.gorevler.find((item) => item.durum !== 'done' && item.olusturma < '2026-11-01' && item.hedef_bitis > '2026-12-05');
  const seed = monthlyTeamReportSeed();
  denetimKaydi(seed, gorev, '2026-11-09T09:00:00.000Z', { TargetFinish: '2026-11-02' }, { TargetFinish: '2026-11-07' });
  denetimKaydi(seed, gorev, '2026-11-20T09:00:00.000Z', { TargetFinish: '2026-11-07' }, { TargetFinish: gorev.hedef_bitis });
  const [once, sonra] = [await gunSonu('geciken_gun_sonu'), await gunSonu('geciken_gun_sonu', seed)];
  assert.ok(once.size > 3);
  assert.ok([...once.keys()].some((gun) => gun >= '2026-11-02' && gun < '2026-11-20'));
  for (const [gun, deger] of once) assert.equal(sonra.get(gun), deger + (gun >= '2026-11-02' && gun < '2026-11-20' ? 1 : 0), gun);
});

test('açık görev eğrisi: bitiş günü denetim kaydından bulunur; bulunamıyorsa eğri tam gösterilmez', async () => {
  const biten = AY.gorevler.find((item) => item.durum === 'done' && item.gercek_bitis > donem.baslangic && item.gercek_bitis <= donem.bitis);
  const tarihsiz = (updatedAt, kayitli = false) => {
    const seed = monthlyTeamReportSeed();
    Object.assign(seed.tasks.find(({ TaskId }) => TaskId.toLowerCase() === biten.kimlik.toLowerCase()), { ActualFinish: null, UpdatedAt: updatedAt });
    seed.auditLog = seed.auditLog.filter(({ EntityId }) => EntityId.toLowerCase() !== biten.kimlik.toLowerCase());
    if (kayitli) denetimKaydi(seed, biten, '2026-10-20T09:00:00.000Z', { Status: 'in-progress' }, { Status: 'done' });
    return seed;
  };
  assert.equal((await gunSonu('acik_gun_sonu', tarihsiz('2026-11-15T09:00:00.000Z'))).size, 0, 'dönem içinde değişen görevin ne zaman bittiği bilinmez');
  assert.ok((await gunSonu('acik_gun_sonu', tarihsiz('2026-10-15T09:00:00.000Z'))).size > 3, 'dönemden önce son kez değişen görev her günde kapalıdır');
  assert.ok((await gunSonu('acik_gun_sonu', tarihsiz('2026-11-15T09:00:00.000Z', true))).size > 3, 'denetim kaydı günü söyler');
});

test('termini gelen eğrisi: sonradan oluşturulan görev geçmişteki hedef gününde beklenen iş sayılmaz', async () => {
  const gorev = AY.gorevler.find((item) => item.durum !== 'done' && item.olusturma < '2026-11-01' && item.hedef_bitis > donem.baslangic && item.hedef_bitis < '2026-11-25');
  const seed = monthlyTeamReportSeed();
  seed.tasks.find(({ TaskId }) => TaskId.toLowerCase() === gorev.kimlik.toLowerCase()).CreatedAt = '2026-11-25T09:00:00.000Z';
  const [once, sonra] = [await gunSonu('termini_gelen_birikimli'), await gunSonu('termini_gelen_birikimli', seed)];
  assert.ok(once.size > 3);
  for (const [gun, deger] of once) assert.equal(sonra.get(gun), deger - (gun >= gorev.hedef_bitis && gun < '2026-11-25' ? 1 : 0), gun);
});

test('termini gelen eğrisi: termini geldikten sonra ertelenen görev gelmiş kalır, gelmeden ertelenen yeni gününde sayılır', async () => {
  const gorev = AY.gorevler.find((item) => item.durum !== 'done' && item.olusturma < '2026-11-01' && item.hedef_bitis > '2026-12-05');
  const once = await gunSonu('termini_gelen_birikimli');
  assert.ok(once.size > 3);
  const ertelenen = async (degisim) => {
    const seed = monthlyTeamReportSeed();
    denetimKaydi(seed, gorev, degisim, { TargetFinish: '2026-11-12' }, { TargetFinish: gorev.hedef_bitis });
    return gunSonu('termini_gelen_birikimli', seed);
  };
  const [gectikten, gelmeden] = [await ertelenen('2026-11-20T09:00:00.000Z'), await ertelenen('2026-11-05T09:00:00.000Z')];
  for (const [gun, deger] of once) {
    assert.equal(gectikten.get(gun), deger + (gun >= '2026-11-12' ? 1 : 0), gun);
    assert.equal(gelmeden.get(gun), deger, gun);
  }
});

test('üretilen bileşen sınırı dolu bölüme sunucu grafiği eklenmez', async () => {
  await uret({}, async ({ view, pkg }) => {
    const sinir = composition.REPORT_GENERATED_COMPONENT_LIMITS.perSection;
    const dolu = Array.from({ length: sinir }, (_, i) => ({ kimlik: `yonetici_degerlendirmesi:alt_baslik.${i + 1}`, tur: 'alt_baslik', sira: i + 1, kaynaklar: [], veri: { metin: `Başlık ${i}` } }));
    const bolumler = view.kompozisyon.bolumler.filter(({ bloklar }) => bloklar.some(({ icerik }) => icerik === 'anlati')).map(({ kimlik, rol }) => ({ kimlik, rol, bilesenler: kimlik === 'yonetici_degerlendirmesi' ? dolu : [] }));
    const sonuc = composition.completeSectionCharts(bolumler, { gorseller: 'ayrintili', sorunlar: [], context: (kimlik) => ({
      bolum: { kimlik, rol: bolumler.find((section) => section.kimlik === kimlik).rol, kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 2 }],
      evidencePackage: pkg, knownRefs: composition.reportCompositionKnownRefs(pkg)
    }) });
    assert.equal(sonuc.find(({ kimlik }) => kimlik === 'yonetici_degerlendirmesi').bilesenler.length, sinir);
    assert.equal(sonuc.flatMap(({ bilesenler }) => bilesenler).filter(({ tur }) => tur === 'grafik').length, 4, 'grafikler uygun öteki bölümlere gider');
  });
});
