/**
 * Bilgin yönetici raporu — zaman grafikleri, değer ekseni ve belge sunumu kabulü.
 *
 * Bütün veri sentetiktir. Gerçek kanıt kurucu, yazar istemi, kompozisyon, Stüdyo görünümü ve Word hattı bellek içi SQL
 * ikiziyle çalışır; günlük değerler cetveldeki görev tarihlerinden bağımsız olarak yeniden sayılır.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleReportText } from '../src/domain/ai/report/reportRichText.js';
import { mountDom } from './helpers/clientDomHarness.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, componentChartLinks, parseDocxXml } from './helpers/docxXml.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { componentGateway, evidenceOf } from './helpers/reportComponentScenario.mjs';
import { MONTHLY_TEAM_LEADER, MONTHLY_TEAM_LEDGER as AY, MONTHLY_TEAM_NOW, monthlyTeamReportConfig, monthlyTeamReportSeed } from './helpers/monthlyTeamReportScenario.mjs';
import { WEEKLY_TEAM_LEADER, WEEKLY_TEAM_LEDGER as HAFTA, WEEKLY_TEAM_NOW, weeklyTeamReportConfig, weeklyTeamReportSeed } from './helpers/weeklyTeamReportScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const editing = await import('../src/domain/ai/report/reportCompositionEditing.js');
const { REPORT_TIMELINE_MEASURES: CIZELGE, REPORT_TIMELINE_ROWS, REPORT_TREND_MAX_DAYS, REPORT_TREND_MEASURES: OLCULER, isServerChartMeasure, isTimelineMeasure, isTrendMeasure, validateEvidencePackageContract } = await import('../src/domain/ai/report/reportRequest.js');
const { parseReportDraft } = await import('../src/domain/ai/report/reportDraft.js');

const BILESENLER = { bolumler: [] };
const AYLIK = { sicil: MONTHLY_TEAM_LEADER, seed: monthlyTeamReportSeed, now: MONTHLY_TEAM_NOW, config: monthlyTeamReportConfig };
const HAFTALIK = { sicil: WEEKLY_TEAM_LEADER, seed: weeklyTeamReportSeed, now: WEEKLY_TEAM_NOW, config: (secim) => weeklyTeamReportConfig({ ...secim, haricBelgeler: [] }) };

/** Taslağı üretir; kanıt paketi, yazara giden iletiler ve görünümle birlikte `work` işlevine verir. */
async function uret(senaryo, work, { yapilandirma = { bilesenler: BILESENLER }, seed = senaryo.seed(), respond } = {}) {
  const gateway = studioGateway(respond);
  return withStudioStack({ sicil: senaryo.sicil, seed, gateway, now: senaryo.now }, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: senaryo.config(yapilandirma) } });
    const { entry } = findStudioDraft(view.kimlik, senaryo.sicil, deps.now().getTime());
    return work({ view, entry, deps, pkg: entry.evidencePackage, messages: gateway.calls[0].messages });
  });
}

const egri = (pkg, olcu) => pkg.kanitlar.filter((item) => item.olcu === olcu);
const grafikler = (view) => view.kompozisyon.bolumler.flatMap((section) => section.bloklar).filter((block) => block.tur === 'grafik');

async function wordeAktar(deps, view) {
  const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
  const approved = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
  const exported = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
  return readZipEntries(Buffer.from(exported.buffer));
}

test('görünür karakteri olmayan görev adı boş sayılır; yerine yedek ad yazılır', () => {
  assert.deepEqual(['\u2800', '\u200b \u2800', ' Plan\u200b  A '].map(visibleReportText), ['', '', 'Plan A']);
});

test('zaman grafiği ölçüleri görev tarihlerinden günlük sayılır; son gün kartlarla ve dönem toplamıyla aynıdır', async () => {
  for (const [senaryo, cetvel, gunSayisi] of [[AYLIK, AY, 10], [HAFTALIK, HAFTA, 7]]) {
    await uret(senaryo, async ({ pkg }) => {
      const { baslangic, bitis } = cetvel.donem;
      const gunler = egri(pkg, OLCULER.geciken).map((item) => item.donem.bitis);
      assert.equal(gunler.length, gunSayisi);
      assert.equal(gunler.at(-1), bitis);
      assert.ok(gunler[0] >= baslangic);
      const bittigi = (gorev) => gorev.gercek_bitis?.slice(0, 10) ?? null;
      for (const [i, gun] of gunler.entries()) {
        const acik = cetvel.gorevler.filter((gorev) => gorev.olusturma.slice(0, 10) <= gun && !(bittigi(gorev) && bittigi(gorev) <= gun));
        const geciken = acik.filter((gorev) => gorev.hedef_bitis && gorev.hedef_bitis <= gun);
        const donemde = (deger) => deger && deger >= baslangic && deger <= gun;
        const beklenen = {
          acik: acik.length, geciken: geciken.length,
          termin: cetvel.gorevler.filter((gorev) => donemde(gorev.hedef_bitis)).length,
          tamamlanan: cetvel.gorevler.filter((gorev) => donemde(bittigi(gorev))).length
        };
        for (const [ad, deger] of Object.entries(beklenen)) {
          const nokta = egri(pkg, OLCULER[ad])[i];
          assert.equal(nokta.deger, deger, `${ad} ${gun}`);
          assert.deepEqual(nokta.donem, { baslangic: ['acik', 'geciken'].includes(ad) ? gun : baslangic, bitis: gun });
        }
      }
      const kart = (olcu) => pkg.kanitlar.find((item) => item.olcu === olcu && item.kapsam?.length !== 1
        && (olcu !== 'tamamlanan' || item.donem.baslangic === baslangic)).deger;
      const son = (ad) => egri(pkg, OLCULER[ad]).at(-1).deger;
      assert.equal(son('geciken'), kart('geciken'));
      assert.equal(son('acik'), kart('acik'));
      assert.equal(son('tamamlanan'), kart('tamamlanan'));
    });
  }
});

test('zaman grafiği ölçüsü yazara gönderilmez, taslakta kaynak gösterilemez ve ölçü kataloğunda seçilemez', async () => {
  await uret(AYLIK, async ({ pkg, entry, view, messages }) => {
    const gizli = pkg.kanitlar.filter((item) => isServerChartMeasure(item, pkg));
    // Dört günlük eğri, zaman çizelgesinin satırları ve dört projenin yaklaşan ile diğer açık görevleri.
    assert.equal(gizli.length, 4 * REPORT_TREND_MAX_DAYS + REPORT_TIMELINE_ROWS.enCok + 2 * 4);
    assert.deepEqual(view.kanitlar.filter((item) => item.yalnizGrafik).map((item) => item.kimlik), gizli.map((item) => item.id), 'kanıt paneli bunları listelemez');
    const gorulen = new Set(evidenceOf(messages).kanitlar.map((item) => item.id));
    assert.ok(gizli.every((item) => !gorulen.has(item.id)));
    for (const ad of [...Object.values(OLCULER), ...Object.values(CIZELGE)]) assert.ok(messages.every(({ content }) => !content.includes(ad)), ad);
    assert.ok(view.duzen.olcuKatalogu.every(({ olcu }) => olcu.kanitlar.every((ref) => gorulen.has(ref) || !ref.startsWith('E'))));
    const yanit = JSON.parse(writerResponseFor(messages));
    yanit.bolumler[0].paragraflar[0].kanitlar = [gizli[0].id];
    assert.throws(() => parseReportDraft(JSON.stringify(yanit), { plan: entry.plan, evidencePackage: pkg }), (error) => /REPORT_DRAFT/u.test(error.code));
  });
  // Bileşensiz raporun kanıt paketinde hiç yer almaz.
  await uret(AYLIK, async ({ pkg }) => assert.equal(pkg.kanitlar.some((item) => isTrendMeasure(item.olcu)), false), { yapilandirma: {} });
});

test('kanıt sözleşmesi: günlük ölçü dönem içinde kalır, birikimli ölçü dönem başından başlar ve kendi sayı sınırını taşır', async () => {
  await uret(AYLIK, async ({ pkg }) => {
    assert.deepEqual(validateEvidencePackageContract(pkg).problems ?? [], []);
    const bozuk = (olcu, donem) => {
      const kopya = structuredClone(pkg);
      egri(kopya, olcu)[0].donem = donem;
      return (validateEvidencePackageContract(kopya).problems ?? []).some((item) => item.startsWith('olcu:donem_gecersiz'));
    };
    assert.equal(bozuk(OLCULER.geciken, { baslangic: '2026-11-03', bitis: '2026-11-04' }), true, 'gün sonu tek gündür');
    assert.equal(bozuk(OLCULER.geciken, { baslangic: '2026-10-31', bitis: '2026-10-31' }), true, 'dönem dışı gün');
    assert.equal(bozuk(OLCULER.tamamlanan, { baslangic: '2026-11-02', bitis: '2026-11-03' }), true, 'birikim dönem başından başlar');
    assert.equal(bozuk(OLCULER.tamamlanan, { baslangic: '2026-11-01', bitis: '2026-12-01' }), true, 'dönemden sonraki gün');
    const sinir = structuredClone(pkg);
    sinir.sinirlar.kanit_sayisi_en_fazla = sinir.kanitlar.filter((item) => !isServerChartMeasure(item, sinir)).length;
    const asildi = () => (validateEvidencePackageContract(sinir).problems ?? []).includes('sinir:kanit_sayisi_asildi');
    assert.equal(asildi(), false, 'sunucu grafiklerinin ölçüleri yazarın kanıt payını kullanmaz');
    sinir.sinirlar.kanit_sayisi_en_fazla -= 1;
    assert.equal(asildi(), true);
  });
});

test('zaman grafiği yalnızca güvenilir ve değişen veriyle kurulur', async () => {
  // Lider bütün görevleri göremediğinde stok eksik sayılır; eğri hiç üretilmez.
  await withStudioStack({ gateway: studioGateway() }, async ({ deps }) => {
    const yapilandirma = { ...monthlyTeamReportConfig({ bilesenler: BILESENLER }),
      istek: { rapor_turu: 'haftalik', donem: { baslangic: '2026-11-02', bitis: '2026-11-08' }, kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart', notlar: 'haric' } };
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma } });
    assert.ok(view.kanitlar.some((item) => item.tur === 'olcu' && item.kismi));
    assert.ok(view.kanitlar.every((item) => !isTrendMeasure(item.olcu) || isTimelineMeasure(item.olcu)));
    // Zaman çizelgesi toplam bildirmez; görünür görevlerden kurulur ve bunu notunda söyler.
    const [cizelge] = grafikler(view);
    assert.equal(cizelge.veri.cizim, 'zaman_cizelgesi');
    assert.match(composition.reportComponentSourceNote(cizelge, composition.reportPartialMeasureRefs(view.kanitlar), view.kompozisyon.rapor), /Yalnızca görünür görevler arasından seçilir\.$/u);
    assert.ok(grafikler(view).every(({ veri }) => !composition.REPORT_CHART_SHAPES[veri.cizim].zaman));
  });
  // Dönem boyunca hiçbir görev değişmediyse sabit çizgi çizilmez.
  const seed = monthlyTeamReportSeed({ negatifler: false });
  seed.tasks = seed.tasks.filter((task) => task.Status !== 'done').map((task) => ({ ...task, TargetFinish: '2027-03-01', CreatedAt: '2026-10-01T06:00:00.000Z' }));
  const kalan = new Set(seed.tasks.map((task) => task.TaskId));
  seed.auditLog = seed.auditLog.filter((row) => kalan.has(row.EntityId));
  await uret(AYLIK, async ({ pkg, view }) => {
    assert.equal(new Set(egri(pkg, OLCULER.acik).map((item) => item.deger)).size, 1);
    assert.ok(grafikler(view).every(({ veri }) => !composition.REPORT_CHART_SHAPES[veri.cizim].zaman));
  }, { seed });
});

test('karakter sınırı daraldığında sığan grafiklerin ölçüleri kalır; sığmayan grafiğin ölçüleri bütün olarak çıkar', async () => {
  const { buildExecutiveReportEvidence } = await import('../src/server/ai/report/reportEvidence.js');
  const { REPORT_EVIDENCE_LIMITS } = await import('../src/domain/ai/report/reportRequest.js');
  await withStudioStack({ sicil: AYLIK.sicil, seed: AYLIK.seed(), gateway: studioGateway(), now: AYLIK.now }, async () => {
    const { istek: { rapor_turu, donem, kapsam } } = AYLIK.config({ bilesenler: BILESENLER });
    const kur = async (maxPackageChars) => (await buildExecutiveReportEvidence({ request: { rapor_turu, donem, kapsam, karsilastirma: 'yok', notlar: 'haric' }, sicil: AYLIK.sicil, now: AYLIK.now,
      studioTeamSelectors: true, componentMeasures: true, limits: { ...REPORT_EVIDENCE_LIMITS, maxPackageChars } })).evidencePackage;
    const say = (pkg) => [[OLCULER.acik, OLCULER.geciken], [OLCULER.termin, OLCULER.tamamlanan], Object.values(CIZELGE)].map((adlar) => pkg.kanitlar.filter((item) => adlar.includes(item.olcu)).length);
    const tam = await kur(REPORT_EVIDENCE_LIMITS.maxPackageChars);
    const grupta = say(tam);
    assert.ok(grupta.every((sayi) => sayi > 0));
    const eksik = say(await kur(tam.tamlik.karakter_sayisi - 100));
    assert.ok(eksik.some((sayi) => sayi > 0), 'sığmayan tek grafik ötekileri düşürmez');
    assert.ok(eksik.some((sayi) => sayi === 0));
    assert.ok(eksik.every((sayi, i) => sayi === 0 || sayi === grupta[i]));
  });
});

test('zaman çizelgesi anlatı görev seçiminden etkilenmez', async () => {
  const cizelge = async (gorev_secimi) => {
    const config = AYLIK.config({ bilesenler: BILESENLER });
    return uret({ ...AYLIK, config: () => ({ ...config, istek: { ...config.istek, ...(gorev_secimi ? { gorev_secimi } : {}) } }) }, async ({ pkg }) => pkg.kanitlar.filter((item) => isTimelineMeasure(item.olcu)).map(({ baslik, donem }) => [baslik, donem.bitis]));
  };
  const butun = await cizelge(null);
  assert.equal(butun.length, REPORT_TIMELINE_ROWS.enCok);
  assert.deepEqual(await cizelge({ oncelik: 'tum', odaklar: ['tamamlanan'] }), butun);
});

test('zaman çizelgesi: görünmez karakterli ve yalnızca yazımı farklı görev adları çizelgeyi düşürmez', async () => {
  const satirlar = await uret(AYLIK, async ({ pkg }) => pkg.kanitlar.filter((item) => isTimelineMeasure(item.olcu)).map(({ baslik }) => baslik));
  const seed = AYLIK.seed();
  const adlar = ['\u26A0\uFE0F Finans\tgösterge seti', 'Yu\u00ADmuşak tire', 'Aynı görev', 'Aynı görev ', 'Ayn\u0131 go\u0308rev', '\u200D'];
  adlar.forEach((ad, i) => { seed.tasks.find(({ Title }) => Title === satirlar[i]).Title = ad; });
  await uret(AYLIK, async ({ view }) => {
    const cizelge = grafikler(view).find(({ veri }) => veri.cizim === 'zaman_cizelgesi');
    assert.ok(cizelge, 'çizelge raporda kalır');
    const etiketler = cizelge.veri.seriler[0].noktalar.map(({ etiket }) => etiket);
    assert.equal(new Set(etiketler).size, etiketler.length);
    assert.ok(etiketler.includes('\u26A0 Finans gösterge seti') && etiketler.includes('Yumuşak tire') && etiketler.includes('Aynı görev'), etiketler.join(' | '));
  }, { seed });
});

test('zaman çizelgesi: adı yalnızca denetim karakteri olan görev kanıt paketini bozmaz, yerini sıradaki görev alır', async () => {
  const adlar = ({ pkg }) => pkg.kanitlar.filter((item) => isTimelineMeasure(item.olcu)).map(({ baslik }) => baslik);
  const ilk = await uret(AYLIK, async (sonuc) => adlar(sonuc));
  const seed = AYLIK.seed();
  seed.tasks.find(({ Title }) => Title === ilk[0]).Title = ' \u0001 \u0002 ';
  const sonra = await uret(AYLIK, async (sonuc) => adlar(sonuc), { seed });
  assert.equal(sonra.length, ilk.length);
  assert.ok(ilk.slice(1).every((ad) => sonra.includes(ad)), sonra.join(' | '));
});

test('proje grafiği: eksene sığmayan proje adı kısaltılır, grafik düşmez', async () => {
  const seed = AYLIK.seed();
  const uzun = `Uzun proje adı ${'ek '.repeat(40)}`.trim();
  const proje = seed.projects.find(({ ProjectId }) => seed.tasks.some((task) => task.ProjectId === ProjectId && task.Status !== 'done'));
  Object.assign(proje, { ProjectCode: null, ProjectName: uzun });
  const projeGrafigi = (view) => grafikler(view).find(({ veri }) => ['yuzde_yigilmis_yatay_cubuk', 'yigilmis_yatay_cubuk', 'yatay_cubuk'].includes(veri.cizim));
  const onceki = await uret(AYLIK, async ({ view }) => projeGrafigi(view));
  await uret(AYLIK, async ({ view }) => {
    const grafik = projeGrafigi(view);
    assert.equal(grafik?.veri.cizim, onceki.veri.cizim);
    const etiketler = grafik.veri.seriler[0].noktalar.map(({ etiket }) => etiket);
    assert.ok(etiketler.some((etiket) => etiket.startsWith('Uzun proje adı') && etiket.includes('…')), etiketler.join(' | '));
  }, { seed });
});

test('zaman çizelgesi başka türe dönüştürülmez; dönüştürme menüsü nedenini söyler', async () => {
  await uret(AYLIK, async ({ view }) => {
    const cizelge = grafikler(view).find(({ veri }) => veri.cizim === 'zaman_cizelgesi');
    const secenekler = editing.componentConversionOptions(cizelge);
    assert.deepEqual(secenekler.filter(({ uygun }) => uygun).map(({ tur, cizim }) => [tur, cizim]), [['grafik', 'zaman_cizelgesi']], 'yalnızca kendisi olarak kalır');
    assert.ok(secenekler.length > 3 && secenekler.every(({ uygun, neden }) => uygun || neden === 'Zaman çizelgesi dönüştürülmez; hedef tarihler ve kilometre taşları kaybolur.'));
    assert.equal(editing.convertComponentData(cizelge, 'grafik').cizim, 'zaman_cizelgesi', 'kayıtlı yerleşim kendisi olarak kalır');
  });
});

test('Word: halkanın göstergesine sığmayan dilim adları, sayıları ve paylarıyla grafiğin altına yazılır', async () => {
  const goster = async (ek) => {
    const seed = AYLIK.seed();
    for (const project of seed.projects) project.ProjectCode += ek;
    const gateway = componentGateway({ gorsellestirme: 'katalog-a' });
    return withStudioStack({ sicil: AYLIK.sicil, seed, gateway, now: AYLIK.now }, async ({ deps }) => {
      const config = AYLIK.config({ bilesenler: BILESENLER });
      const taslak = await svc.generateStudioDraft({ deps, body: { yapilandirma: { ...config, sunum: { ...config.sunum, grafik_olcusu: 'kompakt' } } } });
      const { surum, incelemeSurumu } = await svc.saveStudioDraft({ draftId: taslak.kimlik, deps, body: { surum: taslak.surum, incelemeSurumu: taslak.incelemeSurumu,
        sorunKararlari: taslak.sorunluIddialar.filter(({ durum }) => durum === 'acik').map(({ kimlik }) => ({ kimlik, korundu: true })) } });
      const view = { ...taslak, surum, incelemeSurumu };
      const parts = await wordeAktar(deps, view);
      const sira = grafikler(view).findIndex(({ veri }) => veri.cizim === 'halka');
      const chart = parseDocxXml(parts.get(componentChartLinks(parts)[sira].name).toString('utf8'), 'chart.xml');
      const adlar = [...new Set(all(all(chart, 'c:cat')[0], 'c:v').map((node) => node.textContent))];
      const metin = all(parseDocxXml(parts.get('word/document.xml').toString('utf8'), 'document.xml'), 'w:t').map((node) => node.textContent).join('');
      return { adlar, yazili: metin.includes(`${adlar.join(' · ')}.`), yukseklik: Number(all(all(chart, 'c:legend')[0], 'c:h')[0].getAttribute('val')) };
    });
  };
  const [kisa, uzun] = [await goster(''), await goster('-MUSTERI-PORTALI-YENILEME')];
  assert.ok(kisa.adlar.length >= 3 && uzun.adlar.length === kisa.adlar.length);
  assert.deepEqual([kisa.yazili, uzun.yazili], [false, true]);
  assert.ok(uzun.yukseklik >= kisa.yukseklik && uzun.yukseklik <= 0.9);
});

test('değer ekseni sıfırdan yuvarlak adımlarla başlar, en yüksek değeri kapsar ve en çok beş aralıktır', () => {
  const grafik = (cizim, seriler, birim = 'adet') => ({ cizim, birim, seriler: seriler.map((degerler, i) => ({ ad: `S${i}`,
    noktalar: degerler.map((deger) => ({ etiket: 'g', olcu: deger === null ? { tur: 'bos' } : { tur: 'deger', deger } })) })) });
  for (const [cizim, seriler, adim, enFazla] of [
    ['yigilmis_alan', [[0, 7], [46, 24]], 10, 50], ['cizgi', [[0, 15], [0, 22]], 5, 25], ['cizgi', [[0, 1]], 1, 2],
    ['cizgi', [[0, 0]], 1, 2], ['cizgi', [[null, 3], [1, null]], 1, 4], ['yigilmis_alan', [[0, 0], [1, 2]], 1, 2], ['cizgi', [[900, 1840]], 500, 2500]
  ]) {
    const eksen = composition.reportValueAxis(grafik(cizim, seriler));
    assert.deepEqual([eksen.adim, eksen.en_fazla, eksen.baslik], [adim, enFazla, 'Görev sayısı'], `${cizim} ${JSON.stringify(seriler)}`);
    assert.ok(eksen.en_fazla / eksen.adim <= 6);
  }
  assert.equal(composition.reportValueAxis(grafik('cizgi', [[40, 98]], 'yuzde')).en_fazla, 100, 'yüzde ekseni yüzü aşmaz');
});

test('zaman ekseni gün ve ayı yazar; dönem yılı değişirse yıl korunur', () => {
  const eksen = (donemler, yerlesim) => {
    const noktalar = donemler.map(([baslangic, bitis]) => {
      const olcu = { tur: 'deger', deger: 1, birim: 'adet', donem: { baslangic, bitis } };
      return { etiket: composition.formatReportMeasurePeriod(olcu), olcu };
    });
    return composition.reportTimeAxisLabels({ cizim: 'cizgi', seriler: [{ ad: 'S', noktalar }], ...(yerlesim ? { yerlesim } : {}) });
  };
  assert.deepEqual(eksen([['2026-11-03', '2026-11-03'], ['2026-11-06', '2026-11-06']]), ['3 Kasım', '6 Kasım']);
  assert.deepEqual(eksen([['2026-11-01', '2026-11-03'], ['2026-11-01', '2026-11-30']]), ['3 Kasım', '30 Kasım']);
  assert.deepEqual(eksen([['2026-11-27', '2026-11-27'], ['2026-11-30', '2026-11-30'], ['2026-12-03', '2026-12-03']], { olcu: 'uyarlanir' }), ['27 Kas', '30', '3 Ara'], 'alçak grafikte ay yalnızca değişince yazılır');
  assert.deepEqual(eksen([['2026-12-30', '2026-12-30'], ['2027-01-02', '2027-01-02']]), ['30 Aralık 2026', '2 Ocak 2027']);
  assert.deepEqual(eksen([['2026-09-01', '2026-09-30'], ['2026-10-01', '2026-10-31']]), ['1–30 Eylül 2026', '1–31 Ekim 2026'], 'ardışık dönemler kısaltılmaz');
});

test('Word: çizgi grafiklerinde başlıklı değer ekseni ve kılavuz çizgileri vardır; not sayımın temelini verir', async () => {
  await uret(AYLIK, async ({ view, deps }) => {
    const cizimler = grafikler(view);
    assert.deepEqual(cizimler.map(({ veri }) => veri.cizim), ['cizgi', 'cizgi', 'yuzde_yigilmis_yatay_cubuk', 'zaman_cizelgesi']);
    assert.deepEqual(cizimler[0].veri.seriler.map(({ ad }) => ad), ['Açık görev', 'Geciken']);
    const parts = await wordeAktar(deps, view);
    const links = componentChartLinks(parts);
    for (const i of [0, 1]) {
      const { doc } = links[i];
      assert.equal(all(doc, 'c:lineChart').length, 1);
      const eksen = all(doc, 'c:valAx')[0];
      const { adim, en_fazla: enFazla, baslik } = composition.reportValueAxis(cizimler[i].veri);
      assert.equal(all(eksen, 'c:delete')[0].getAttribute('val'), '0');
      assert.equal(all(eksen, 'c:min')[0].getAttribute('val'), '0');
      assert.equal(all(eksen, 'c:max')[0].getAttribute('val'), String(enFazla));
      assert.equal(all(eksen, 'c:majorUnit')[0].getAttribute('val'), String(adim));
      assert.equal(all(eksen, 'c:title')[0].textContent, baslik);
      assert.equal(all(eksen, 'c:majorGridlines').length, 1);
    }
    const metin = all(parseDocxXml(parts.get('word/document.xml').toString('utf8'), 'document.xml'), 'w:p').map((p) => all(p, 'w:t').map((t) => t.textContent).join(''));
    assert.ok(metin.includes('Gün sonu sayıları. Görevler rapor günündeki projesinde sayılır; silinenler yer almaz, yeniden açılıp kapananlar son kapanışına kadar açık sayılır.'));
    assert.ok(metin.every((satir) => !satir.startsWith('Ölçüm dönemi')), 'eksende yazan günler notta yinelenmez');
  });
});

test('Word: dilim renkleri kurumsal paletten gelir ve komşu dilimler farklı tondadır', async () => {
  const { registerHooks } = await import('node:module');
  const { style } = await loadStudioAssets();
  const url = new URL('../src/server/ai/report/reportDocx.js?dilim', import.meta.url).href;
  const hook = registerHooks({ load(target, context, next) {
    const result = next(target, context);
    return target === url ? { ...result, source: result.source + '\nexport { componentChartXml };' } : result;
  } });
  try {
    const { componentChartXml } = await import(url);
    const degerler = [400, 300, 200, 90, 80, 1];
    const veri = { cizim: 'halka', baslik: 'Dağılım', birim: 'adet', seriler: [{ ad: 'Açık', noktalar: degerler.map((deger, i) => ({ etiket: `P${i}`, olcu: { tur: 'deger', birim: 'adet', deger, kanitlar: [`E${i}`] } })) }] };
    const doc = parseDocxXml(componentChartXml(veri, style), 'chart.xml');
    const renkler = all(doc, 'c:dPt').map((node) => all(node, 'a:srgbClr')[0].getAttribute('val'));
    const palet = new Set();
    const topla = (deger) => (typeof deger === 'object' ? Object.values(deger).forEach(topla) : palet.add(String(deger).toUpperCase()));
    topla(style.palet);
    assert.equal(new Set(renkler).size, 6);
    for (const renk of renkler) assert.ok(palet.has(renk.toUpperCase()), renk);
    assert.equal(renkler.includes(String(style.palet.vurgu_turuncu).toUpperCase()), false, 'dikkat rengi gecikmeye ayrılmıştır');
    // Çok dar dilimin sayısı halkaya yazılmaz; göstergede ve başlık toplamında kalır.
    const gizli = all(doc, 'c:dLbl').filter((node) => all(node, 'c:delete').length).map((node) => all(node, 'c:idx')[0].getAttribute('val'));
    assert.deepEqual(gizli, ['5']);
  } finally { hook.deregister(); }
});

test('Word: gösterge kartları anlatıdan önce gelir; bileşenli Öncelikler anlatısı madde imi taşımaz', async () => {
  const respond = ({ messages }) => {
    const yanit = JSON.parse(writerResponseFor(messages));
    const bolum = yanit.bolumler.find(({ kimlik }) => kimlik === 'oncelikler');
    const [paragraf] = bolum.paragraflar;
    bolum.paragraflar = [paragraf, { ...paragraf, metin: `${paragraf.metin} İkinci değerlendirme de düzyazıdır.` }];
    bolum.bilesenler = [{ tur: 'numarali_liste', veri: { ogeler: ['Birinci öncelik izlenir.', 'İkinci öncelik izlenir.'].map((metin) => ({ metin, kanitlar: paragraf.kanitlar })) } }];
    return { text: JSON.stringify(yanit) };
  };
  await uret(AYLIK, async ({ view, deps }) => {
    const bolum = view.belge.bolumler.find(({ kimlik }) => kimlik === 'oncelikler');
    assert.deepEqual(bolum.bloklar.map(({ tur }) => tur), ['paragraf', 'paragraf'], 'Stüdyo da düzyazı gösterir');
    const parts = await wordeAktar(deps, view);
    const doc = parseDocxXml(parts.get('word/document.xml').toString('utf8'), 'document.xml');
    const paragraflar = all(doc, 'w:p').map((p) => ({ stil: all(p, 'w:pStyle')[0]?.getAttribute('w:val') ?? null, metin: all(p, 'w:t').map((t) => t.textContent).join('') }));
    const bas = paragraflar.findIndex(({ stil }) => stil === 'Heading1');
    const kart = paragraflar.findIndex(({ stil }, i) => i > bas && stil === 'BilginGostergeDegeri');
    const govde = paragraflar.findIndex(({ stil }, i) => i > bas && stil === 'BilginGovde');
    assert.ok(bas >= 0 && kart > bas && govde > kart);
    const oncelik = paragraflar.findIndex(({ stil, metin }) => stil === 'Heading1' && metin === 'Önümüzdeki Dönem Öncelikleri');
    const son = paragraflar.findIndex(({ stil }, i) => i > oncelik && stil === 'Heading1');
    assert.deepEqual(paragraflar.slice(oncelik + 1, son).map(({ stil }) => stil), ['BilginGovde', 'BilginGovde', 'BilginNumaraliMadde', 'BilginNumaraliMadde', 'BilginSekilAlani', 'Caption', 'Caption']);
  }, { respond });
});

/** Eski taslaklarda saklanan yığılmış alan: geciken ve gecikmeyen açık görevler üst üstedir. */
function kayitliAlan(cizgi) {
  const [acik, geciken] = cizgi.veri.seriler;
  const gecikmeyen = acik.noktalar.map(({ etiket, olcu }, i) => ({ etiket, olcu: { ...olcu, deger: olcu.deger - geciken.noktalar[i].olcu.deger } }));
  return { ...cizgi, veri: { ...cizgi.veri, cizim: 'yigilmis_alan', seriler: [{ ad: 'Geciken', noktalar: geciken.noktalar }, { ad: 'Gecikmeyen açık', noktalar: gecikmeyen }] } };
}

test('Stüdyo: kayıtlı alan grafiği eksen, katman ve gün bilgisini gösterir; zaman grafiğine yalnızca zaman grafiği dönüşür', async () => {
  const { ReportComponent } = await import('../src/features/ai/reports/executive/StudioComponents.jsx');
  await uret(HAFTALIK, async ({ view }) => {
    const [cizgi, yigin] = ['cizgi', 'yuzde_yigilmis_yatay_cubuk'].map((tur) => grafikler(view).find(({ veri }) => veri.cizim === tur));
    const alan = kayitliAlan(cizgi);
    const dom = mountDom(ReportComponent, { component: alan, captions: new Map([[alan.kimlik, { numara: 1 }]]) });
    try {
      assert.equal(dom.host.querySelectorAll('polygon').length, 2);
      assert.equal(dom.host.querySelector('.ers-line-title').textContent, 'Görev sayısı');
      const { adim, en_fazla: enFazla } = composition.reportValueAxis(alan.veri);
      assert.deepEqual([...dom.host.querySelectorAll('.ers-line-tick')].map((item) => Number(item.textContent)), Array.from({ length: enFazla / adim + 1 }, (_, i) => i * adim));
      const gunler = [...dom.host.querySelectorAll('.ers-line-hit')].map((item) => item.title);
      assert.equal(gunler.length, 7);
      const [geciken, gecikmeyen] = alan.veri.seriler.map(({ noktalar }) => noktalar.at(-1).olcu.deger);
      assert.equal(gunler.at(-1), `8 Kasım 2026: Geciken ${geciken} · Gecikmeyen açık ${gecikmeyen}`);
      assert.equal(dom.host.querySelector('.ers-line-values'), null, 'eksende okunan değerler listede yinelenmez');
      const satirlar = [...dom.host.querySelectorAll('details.ers-chart-values tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent));
      assert.equal(satirlar.length, 7, 'bütün günlerin değerleri klavyeyle açılan tabloda da vardır');
      assert.deepEqual(satirlar.at(-1), ['8 Kasım 2026', String(geciken), String(gecikmeyen)]);
    } finally { dom.unmount(); }
    assert.equal(editing.convertComponentData(alan, 'grafik', { cizim: 'yigilmis_cubuk' }).cizim, 'yigilmis_cubuk');
    for (const cizim of ['cizgi', 'yigilmis_alan']) assert.throws(() => editing.convertComponentData(yigin, 'grafik', { cizim }), /özgün zaman grafiğinde/u);
    assert.equal(cizgi.veri.seriler.length, 2);
  });
});
