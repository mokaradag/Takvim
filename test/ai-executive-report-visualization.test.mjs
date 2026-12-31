/**
 * Bilgin 4I son kabul kapısı — akıllı görselleştirme, aylık senaryo ve belge sunumu kabulü (belirlenimci katman).
 *
 * Model yanıtları belirlenimcidir; bütün veri sentetiktir. Sınamalar gerçek kanıt kurucu, bölüm planı, yazar istemi,
 * kompozisyon, onay ve Word hattını bellek içi SQL ikiziyle çalıştırır ve şunları doğrular:
 *   - 64 görevli aylık cetvelin iç tutarlılığı ve sunucu ölçülerinin cetvelle eşitliği (karşılaştırma dönemi dahil),
 *   - yeni bileşen ölçülerinin yalnızca bileşenler açıkken pakete girmesi,
 *   - on grafik türünün tek yazım çağrısıyla oluşturulması, Word'de yerel ve düzenlenebilir çizilmesi; görünen
 *     değerlerin gömülü çalışma kitabı ve grafik önbelleğiyle aynı olması,
 *   - parça–bütün, kart ve boyut sözleşmelerinin karşıt örneklerle sınanması,
 *   - uzun dönem sözcük bütçesinin seçimi.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, checkChartWorkbook, componentChartLinks, drawnChartSeries, parseDocxXml } from './helpers/docxXml.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { componentGateway, evidenceOf, planOf, VISUALIZATION_SETS } from './helpers/reportComponentScenario.mjs';
import {
  evaluateMonthlyTeamDraft, MONTHLY_TEAM_LEADER, MONTHLY_TEAM_LEDGER as L, MONTHLY_TEAM_NOW, monthlyTeamReportConfig, monthlyTeamReportSeed
} from './helpers/monthlyTeamReportScenario.mjs';
import { WEEKLY_TEAM_LEADER, WEEKLY_TEAM_NOW, weeklyTeamReportConfig, weeklyTeamReportSeed, weeklyWordText } from './helpers/weeklyTeamReportScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const editing = await import('../src/domain/ai/report/reportCompositionEditing.js');
const svc = await import('../src/server/ai/report/reportStudioService.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const composition = await import('../src/domain/ai/report/reportComponentComposition.js');
const { isLongReportPeriod, REPORT_LONG_PERIOD_MIN_DAYS } = await import('../src/domain/ai/report/reportSectionPlan.js');

const KIYAS_BETIGI = fileURLToPath(new URL('../scripts/haftalik-ekip-raporu-kiyasi.mjs', import.meta.url));
const COMPONENTS = { bolumler: [] };
const ref = (gonderge) => ({ tur: 'gonderge', gonderge });
// Word metin alanı genişliği (reportDocx.js ile aynı): grafik genişlik oranı bu değere göre ölçülür.
const TEXT_WIDTH_EMU = 5731510;

/** WCAG 2.x göreli parlaklık ve karşıtlık oranı (onaltılık veya RGB). */
function luminance(hex) {
  const rgb = hex.match(/^rgb\((\d+) (\d+) (\d+)\)$/u);
  const value = rgb ? rgb.slice(1).map((part) => {
    assert.ok(Number(part) <= 255);
    return Number(part).toString(16).padStart(2, '0');
  }).join('') : hex.replace('#', '');
  assert.match(value, /^[a-f\d]{6}$/iu);
  const channel = (offset) => {
    const c = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}
function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
/** `oklch(L% C h)` → #rrggbb (koyu tema kâğıdı); OKLab → doğrusal sRGB → sRGB. */
function oklchHex(value) {
  const [l, c, h] = value.match(/oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:deg)?\)/u).slice(1).map(Number);
  const L = l / 100;
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_];
  return '#' + linear.map((v) => Math.round(Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) * 255)
    .toString(16).padStart(2, '0')).join('');
}

const generate = (deps, yapilandirma) => svc.generateStudioDraft({ deps, body: { yapilandirma } });
const componentIssues = (view) => (view.sorunluIddialar ?? []).filter((issue) => issue.tur === 'bilesen');
const freeCharts = (view) => view.kompozisyon.bolumler.flatMap((section) => section.bloklar
  .filter((block) => block.icerik === 'bilesen' && block.tur === 'grafik'));

async function approveAndExport(deps, draft) {
  // Düşen bileşen önerileri yöneticinin açık "Bileşensiz devam et" kararını bekler (STUDIO_CLAIMS_UNRESOLVED korunur).
  const open = (draft.sorunluIddialar ?? []).filter((issue) => issue.durum === 'acik');
  const view = open.length ? await svc.saveStudioDraft({ draftId: draft.kimlik, deps, body: { surum: draft.surum, incelemeSurumu: draft.incelemeSurumu,
    sorunKararlari: open.map((issue) => ({ kimlik: issue.kimlik, korundu: true })) } }) : draft;
  const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
    inceleme: draft.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
  const approved = await svc.approveStudioDraft({ draftId: reviewed.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
  const exported = await svc.exportStudioDraft({ draftId: approved.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
  return Buffer.from(exported.buffer);
}

function withMonthly(gateway, work) {
  return withStudioStack({ sicil: MONTHLY_TEAM_LEADER, seed: monthlyTeamReportSeed(), gateway, now: MONTHLY_TEAM_NOW }, work);
}

/** Paket ölçüsü: ad, kapsam (proje kodu ya da toplam) ve dönem (rapor/karşılaştırma) ile. */
function measure(pkg, name, { project = null, donem = undefined } = {}) {
  const matches = pkg.kanitlar.filter((item) => item.tur === 'olcu' && item.olcu === name
    && (project ? item.kapsam?.length === 1 && item.kapsam[0] === project : !(item.kapsam?.length === 1))
    && (donem === undefined ? true : donem === null ? !item.donem
      : item.donem?.baslangic === donem.baslangic && item.donem?.bitis === donem.bitis));
  assert.equal(matches.length, 1, `${name}${project ? ` (${project})` : ''} ölçüsü tekil olmalı`);
  return matches[0];
}

test('proje satırı toplamın açık proje listesinde yer alır, kişi toplamı liste gerektirmez', async () => {
  const { isSnapshotProjectRow } = await import('../src/domain/ai/report/reportRequest.js');
  const project = { tur: 'olcu', olcu: 'acik', kapsam: ['P1'], sorumlu: '1', veri_ani: MONTHLY_TEAM_NOW };
  const total = { ...project, kapsam: ['P2', 'P3'] };
  const pkg = { kanitlar: [project, total] };
  assert.equal(isSnapshotProjectRow(project, pkg), false);
  total.kapsam.push('P1');
  assert.equal(isSnapshotProjectRow(project, pkg), true);
  delete total.kapsam;
  assert.equal(isSnapshotProjectRow(project, pkg), true);
});

test('Stüdyo gecikme payını sayılardan yuvarlar ve tarihsel kanıtı değiştirmez', async () => {
  const seed = monthlyTeamReportSeed({ negatifler: false });
  const open = seed.tasks.find((task) => task.Status === 'in-progress');
  for (let i = 0; i < 375; i++) {
    const TaskId = '75000000-0000-4000-9000-' + String(1000 + i).padStart(12, '0');
    seed.tasks.push({ ...open, TaskId, TargetFinish: i < 196 ? '2026-11-20' : null, UpdatedAt: open.CreatedAt, ActualStart: null });
    seed.taskAssignees.push({ TaskId, Sicil: seed.taskAssignees[0].Sicil });
  }
  await withStudioStack({ sicil: MONTHLY_TEAM_LEADER, seed, gateway: studioGateway(), now: MONTHLY_TEAM_NOW }, async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const { entry } = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime());
    const share = entry.evidencePackage.turetilmis.find((item) => item.tur === 'gecikme_payi');
    const cell = view.duzen.olcuKatalogu.find((item) => item.kimlik === share.id).olcu;
    const valueOf = (id) => entry.evidencePackage.kanitlar.find((item) => item.id === id)?.deger;
    assert.equal(composition.formatReportMeasure(cell, composition.reportShareParts(cell, valueOf)), '%50,3');
    const chart = { cizim: 'cubuk', baslik: 'Pay', seriler: [{ ad: 'Gecikme', noktalar: [{ etiket: 'Açık', olcu: cell }] }] };
    assert.match(composition.reportChartDescription(chart, null, valueOf), /%50,3/u);
    const belge = structuredClone(view.belge);
    const section = belge.bolumler.find((item) => item.kimlik === 'riskler');
    const old = { kimlik: 'riskler:grafik.1', konum: 0, kaynak: { tur: 'olcu', olculer: [share.id] }, cizim: 'cubuk', baslik: 'Gecikme payı' };
    // Sunucunun tamamladığı grafikler bu tarihsel kaydın parçası değildir.
    for (const item of belge.bolumler) item.bilesenler = [];
    section.bilesenler = [old];
    entry.belge = entry.revizyonlar[0].belge = structuredClone(belge);
    entry.duzenKimlikleri.set(old.kimlik, editing.layoutDerivationKey(old));
    old.boyut = 'kompakt';
    await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu, belge } });
    const saved = await svc.readStudioDraft({ draftId: view.kimlik, deps });
    const parts = readZipEntries(await approveAndExport(deps, saved));
    assert.match(parts.get('word/document.xml').toString(), /<wp:docPr [^>]*descr="[^"]*%50,3/u);
    const [link] = componentChartLinks(parts);
    const expected = structuredClone(freeCharts(saved)[0].veri.seriler);
    assert.equal(expected[0].noktalar[0].olcu.deger, 50.2);
    expected[0].noktalar[0].olcu.deger = 50.3;
    checkChartWorkbook(link.doc, readZipEntries(parts.get(link.workbookName)), expected);
    assert.equal(share.deger.oran_yuzde, 50.2);
    assert.ok(view.kanitlar.find((item) => item.kimlik === share.id).ozet.includes('%50,3'));
  });
});

test('aylık cetvel: toplamlar görev kayıtlarından yeniden hesaplanır, dönemler ve kontroller tutarlıdır', () => {
  const tasks = L.gorevler;
  const expected = L.beklenen_toplamlar;
  const open = tasks.filter((task) => task.durum !== 'done');
  const inRange = (day, from, to) => day >= from && day <= to;
  assert.equal(tasks.length, expected.yetkili_gorev);
  assert.equal(new Set(tasks.map((task) => task.kimlik)).size, tasks.length);
  assert.equal(tasks.filter((task) => task.kategori === 'donemde_tamamlanan').length, expected.donemde_tamamlanan);
  assert.ok(tasks.filter((task) => task.kategori === 'donemde_tamamlanan').every((task) => inRange(task.gercek_bitis, L.donem.baslangic, L.donem.bitis)));
  assert.equal(tasks.filter((task) => task.kategori === 'donem_oncesi_tamamlanan' && inRange(task.gercek_bitis, L.donem.karsilastirma.baslangic, L.donem.karsilastirma.bitis)).length,
    expected.karsilastirma_donemi_tamamlanan);
  assert.ok(tasks.filter((task) => task.kategori === 'donem_oncesi_tamamlanan').every((task) => task.gercek_bitis < L.donem.baslangic));
  assert.equal(open.length, expected.acik);
  for (const [status, count] of [['in-progress', expected.devam_eden], ['blocked', expected.engelli], ['planned', expected.planlanan]]) {
    assert.equal(open.filter((task) => task.durum === status).length, count);
  }
  assert.equal(expected.devam_eden + expected.engelli + expected.planlanan, expected.acik);
  // Açık görevlerin termin bölüntüsü birbirini dışlar ve bütünü tamamlar.
  assert.equal(expected.geciken + expected.yaklasan_7_gun + expected.acik_diger, expected.acik);
  assert.ok(open.every((task) => !(task.geciken && task.yaklasan_7_gun)));
  assert.equal(open.filter((task) => task.hedef_bitis && task.hedef_bitis < L.donem.bugun).length, expected.geciken);
  for (const key of ['is_akisi_gorev', 'is_akisi_donemde_tamamlanan', 'is_akisi_acik', 'is_akisi_geciken']) {
    const total = { is_akisi_gorev: expected.yetkili_gorev, is_akisi_donemde_tamamlanan: expected.donemde_tamamlanan, is_akisi_acik: expected.acik, is_akisi_geciken: expected.geciken }[key];
    assert.equal(Object.values(expected[key]).reduce((sum, value) => sum + value, 0), total, key);
  }
  const codes = new Set(tasks.map((task) => task.kod));
  assert.equal(L.kritik_olgular.length, 12);
  for (const fact of L.kritik_olgular.filter((item) => item.tur === 'kilometre_tasi')) {
    assert.ok(fact.gorevler.every((code) => open.some((task) => task.kod === code && task.kilometre_tasi)), fact.kod);
  }
  assert.ok(L.kritik_olgular.every((fact) => fact.gorevler.length && fact.gorevler.every((code) => codes.has(code))));
  assert.ok(L.bagimliliklar.every((edge) => codes.has(edge.ardil) && codes.has(edge.oncul)));
  assert.ok(L.negatif_kontroller.every((item) => !tasks.some((task) => task.kimlik === item.kimlik || task.baslik === item.baslik)));
  assert.ok(new Date(L.negatif_kontroller.find((item) => item.kod === 'N4').olusturma) > MONTHLY_TEAM_NOW);
  assert.equal(L.veri, 'sentetik');
});

test('aylık kanıt paketi: sunucu ölçüleri cetvelle eşleşir, önceki dönem hareket kaydından sayılır ve negatif kontroller sızmaz', async () => {
  const gateway = studioGateway((request) => {
    const draft = JSON.parse(writerResponseFor(request.messages));
    const comparison = evidenceOf(request.messages).turetilmis.find((item) => item.tur === 'karsilastirma');
    draft.bolumler[0].paragraflar[0].kanitlar.push(comparison.id);
    return { text: JSON.stringify(draft) };
  });
  // Ekim hareketini koruyup yedek tarihi kaldır. Yalnız tarih alanını okuyan hesap 13 bulur.
  const seed = monthlyTeamReportSeed();
  const previous = seed.tasks.find((task) => task.TaskId.endsWith('0039'));
  assert.equal(previous.ActualFinish, '2026-10-07');
  previous.ActualFinish = null;
  await withStudioStack({ sicil: MONTHLY_TEAM_LEADER, seed, gateway, now: MONTHLY_TEAM_NOW }, async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    assert.equal(gateway.calls.length, 1, 'tek yazım çağrısı');
    const entry = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry;
    const pkg = entry.evidencePackage;
    const { istek } = pkg;
    assert.equal(istek.rapor_turu, 'aylik');
    assert.deepEqual([istek.donem.baslangic, istek.donem.bitis], [L.donem.baslangic, L.donem.bitis]);
    assert.deepEqual([istek.karsilastirma_donemi.baslangic, istek.karsilastirma_donemi.bitis], [L.donem.karsilastirma.baslangic, L.donem.karsilastirma.bitis]);
    const expected = L.beklenen_toplamlar;
    assert.equal(measure(pkg, 'tamamlanan', { donem: istek.donem }).deger, expected.donemde_tamamlanan);
    assert.equal(measure(pkg, 'tamamlanan', { donem: istek.karsilastirma_donemi }).deger, expected.karsilastirma_donemi_tamamlanan);
    for (const [name, value] of [['acik', expected.acik], ['geciken', expected.geciken], ['yaklasan_7_gun', expected.yaklasan_7_gun], ['acik_diger', expected.acik_diger]]) {
      assert.equal(measure(pkg, name, { donem: null }).deger, value, name);
    }
    for (const stream of L.is_akislari) {
      assert.equal(measure(pkg, 'acik', { project: stream.proje_kodu }).deger, expected.is_akisi_acik[stream.kod]);
      assert.equal(measure(pkg, 'geciken', { project: stream.proje_kodu }).deger, expected.is_akisi_geciken[stream.kod]);
      assert.equal(measure(pkg, 'tamamlanan', { project: stream.proje_kodu, donem: istek.donem }).deger, expected.is_akisi_donemde_tamamlanan[stream.kod]);
    }
    const comparison = pkg.turetilmis.find((item) => item.tur === 'karsilastirma');
    assert.deepEqual(comparison.deger, { mevcut: 22, onceki: 14, fark: 8, yuzde_degisim: 57.1 });
    const plan = planOf(gateway.calls[0].messages);
    assert.equal(plan.bolumler.reduce((sum, section) => sum + section.sozcuk_araligi[0], 0) >= 1500, true);

    const docx = await approveAndExport(deps, view);
    const metrics = evaluateMonthlyTeamDraft(entry, { messages: gateway.calls[0].messages, docxText: await weeklyWordText(docx) });
    assert.equal(metrics.yetkili_gorev, 64);
    assert.equal(metrics.kapsamda_uygun, 64);
    assert.equal(metrics.paket_gorev_kimligi, 45);
    assert.equal(pkg.tamlik.gorevler.dahil, 45);
    const tasks = (rows) => rows.filter((item) => item.tur === 'gorev').map((item) => item.id).sort();
    const sent = tasks(evidenceOf(gateway.calls[0].messages).kanitlar);
    assert.deepEqual(sent, tasks(pkg.kanitlar));
    assert.equal(sent.length, 45);
    assert.equal(metrics.modele_giden_gorev, 45);
    assert.equal(metrics.disarida_kalan_gorev, 19);
    const { anlatiHedefi } = await import('../scripts/haftalik-ekip-raporu-kiyasi.mjs');
    assert.deepEqual(anlatiHedefi(plan), [1510, 2500]);
    const lengths = [380, 500, 750, 500, 250, 130];
    assert.ok(lengths.every((n, i) => n >= plan.bolumler[i].sozcuk_araligi[0] && n <= plan.bolumler[i].sozcuk_araligi[1]));
    assert.ok(lengths.reduce((sum, n) => sum + n, 0) > anlatiHedefi(plan)[1]);
    assert.deepEqual(metrics.karsilastirma, { kimlik: comparison.id, deger: comparison.deger, atif: true });
    for (const key of ['negatif_iz_iletide', 'negatif_iz_taslakta', 'negatif_iz_wordde', 'negatif_baslik_iletide', 'negatif_baslik_taslakta', 'negatif_baslik_wordde']) {
      assert.deepEqual(metrics[key], [], key);
    }
    const taskIds = new Set(pkg.kanitlar.filter((item) => item.tur === 'gorev').map((item) => item.gorev));
    assert.ok(L.negatif_kontroller.every((item) => !taskIds.has(item.kimlik)));
  });
});

test('bileşen ölçüleri yalnızca bileşenler açıkken pakete girer ve önceki kimlikleri kaydırmaz', async () => {
  const packages = {};
  for (const [label, bilesenler] of [['kapali', null], ['acik', COMPONENTS], ['anlati', COMPONENTS], ['liste', COMPONENTS]]) {
    const gateway = studioGateway();
    await withStudioStack({ sicil: WEEKLY_TEAM_LEADER, seed: weeklyTeamReportSeed(), gateway, now: WEEKLY_TEAM_NOW }, async ({ deps }) => {
      const config = structuredClone(weeklyTeamReportConfig({ ayrinti: 'standart', haricBelgeler: [], bilesenler }));
      if (label === 'liste') {
        config.yapi = { kip: 'ozel' };
        config.sunum.gorseller = 'temel';
        const { REPORT_CANONICAL_NARRATIVE_SECTIONS } = await import('../src/domain/ai/report/reportStructure.js');
        config.sunum.bilesenler = { bolumler: REPORT_CANONICAL_NARRATIVE_SECTIONS.map((bolum) => ({
          bolum, bicimler: [{ tur: 'madde_listesi', en_cok: 1 }]
        })) };
      }
      if (label === 'anlati') config.sunum.gorseller = 'duzyazi_agirlikli';
      const view = await generate(deps, config);
      packages[label] = findStudioDraft(view.kimlik, WEEKLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage;
    });
  }
  const { kapali, acik } = packages;
  const isNew = (item) => item.tur === 'olcu' && !item.donem && (item.olcu === 'acik_diger' || item.kapsam?.length === 1);
  assert.equal(kapali.kanitlar.some(isNew), false, 'bileşensiz pakette yeni ölçü yok');
  assert.deepEqual(packages.anlati.kanitlar, kapali.kanitlar, 'anlatı sunumunda liste ve vurgu grafik bütçesi ayırmaz');
  assert.deepEqual(packages.liste.kanitlar, kapali.kanitlar, 'yalnızca listeye izin veren özel yapı grafik ölçülerine yer ayırmaz');
  const added = acik.kanitlar.filter(isNew);
  assert.equal(added.length, 1 + 4 * 4);
  // Yaklaşan ve diğer açık görevlerin proje satırları yalnızca sunucu grafiğini dayandırır; yazara gitmez.
  const written = added.filter((item) => item.kapsam?.length !== 1 || ['acik', 'geciken'].includes(item.olcu));
  assert.equal(written.length, 1 + 2 * 4);
  const { prepareReportWriterRequest } = await import('../src/server/ai/report/reportWriter.js');
  const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
  const { REPORT_CANONICAL_NARRATIVE_SECTIONS } = await import('../src/domain/ai/report/reportStructure.js');
  const { style } = await loadStudioAssets();
  const options = { evidencePackage: acik, style, yapi: { kip: 'ozel' }, bilesenler: { gorseller: 'temel',
    bolumler: REPORT_CANONICAL_NARRATIVE_SECTIONS.map((bolum) => ({
      bolum, bicimler: [{ tur: bolum === 'riskler' ? 'grafik' : 'madde_listesi', en_cok: 1 }]
    })) } };
  const closed = prepareReportWriterRequest({ ...options, kapaliBolumler: ['riskler'] });
  const retained = prepareReportWriterRequest(options);
  assert.equal(evidenceOf(closed.messages).kanitlar.some(isNew), false);
  assert.deepEqual(evidenceOf(retained.messages).kanitlar.filter(isNew).map(({ id }) => id), written.map(({ id }) => id));
  assert.equal(acik.kanitlar.filter(isNew).length, added.length);
  // Yeni ölçüler paketin sonuna eklenir; önceki kanıtlar aynı kimlik ve içerikle kalır.
  assert.deepEqual(acik.kanitlar.slice(0, kapali.kanitlar.length), kapali.kanitlar);
  const value = (name, project = null) => measure(acik, name, { project, donem: null }).deger;
  assert.equal(value('acik_diger'), value('acik') - value('geciken') - value('yaklasan_7_gun'));
  const projects = added.filter((item) => item.olcu === 'acik').map((item) => item.kapsam[0]);
  assert.equal(projects.reduce((sum, code) => sum + value('acik', code), 0), value('acik'));
  assert.equal(projects.reduce((sum, code) => sum + value('geciken', code), 0), value('geciken'));
  for (const code of projects) assert.equal(value('acik', code), value('geciken', code) + value('yaklasan_7_gun', code) + value('acik_diger', code), code);
  assert.ok(added.every((item) => item.tamlik === 'complete' && item.veri_ani));
});

test('grafik uygunluğu ve tekrarsızlık: her küme tek yazım çağrısıdır; az veri ve yinelenen değer grafiğe dönüşmez, kabul edilen türler Word\'de yerel ve çalışma kitabıyla aynıdır', async () => {
  const plots = { cubuk: ['c:barChart', 'col', 'clustered'], yatay_cubuk: ['c:barChart', 'bar', 'clustered'], cizgi: ['c:lineChart'],
    pasta: ['c:pieChart'], halka: ['c:doughnutChart'], yigilmis_cubuk: ['c:barChart', 'col', 'stacked'], yigilmis_yatay_cubuk: ['c:barChart', 'bar', 'stacked'],
    yuzde_yigilmis_cubuk: ['c:barChart', 'col', 'percentStacked'], yuzde_yigilmis_yatay_cubuk: ['c:barChart', 'bar', 'percentStacked'], yigilmis_alan: ['c:areaChart'], zaman_cizelgesi: ['c:barChart', 'bar', 'clustered'] };
  const covered = new Set();
  for (const [set, expected] of Object.entries(VISUALIZATION_SETS)) {
    const gateway = componentGateway({ gorsellestirme: set });
    await withMonthly(gateway, async ({ deps }) => {
      const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
      assert.equal(gateway.calls.length, 1, `${set}: görselleştirme için ikinci model çağrısı yok`);
      const issues = componentIssues(view).map((issue) => issue.kod);
      const counts = Object.fromEntries([...new Set(issues)].map((code) => [code, issues.filter((item) => item === code).length]));
      assert.deepEqual(counts, expected.sorunlar, `${set}: sorun kodları`);
      const charts = freeCharts(view);
      assert.deepEqual(charts.map((chart) => chart.veri.cizim).sort(), [...expected.kabul, ...(expected.tamamlanan ?? [])].sort(), `${set}: kabul edilen ve sunucunun tamamladığı grafikler`);
      charts.forEach((chart) => covered.add(chart.veri.cizim));
      // Sayımlar aynıysa pasta ayrıca gecikmelerin projelere dağılımını göstermelidir.
      const entry = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry;
      const pkg = entry.evidencePackage;
      if (set === 'katalog-a') {
        const saved = structuredClone(view.kompozisyon);
        const chart = freeCharts({ kompozisyon: saved })[0];
        const section = saved.bolumler.find((item) => item.bloklar.includes(chart));
        const refs = [null, L.is_akislari[0].proje_kodu].map((project) => measure(pkg, 'tamamlanan', { project, donem: pkg.istek.donem }).id);
        chart.kaynaklar = refs;
        chart.veri = { baslik: 'Tamamlanan işler', cizim: 'cubuk', birim: 'adet', seriler: refs.map((id, i) => ({
          ad: i ? 'Proje' : 'Toplam', noktalar: [{ etiket: 'Dönem', olcu: view.duzen.olcuKatalogu.find((entry) => entry.kimlik === id).olcu }]
        })) };
        section.kaynaklar = [...new Set(section.bloklar.flatMap((block) => block.kaynaklar))];
        const validate = () => composition.validateReportCompositionV3(saved, { evidencePackage: pkg, style: entry.style });
        validate();
        assert.equal(composition.conversionEvidenceCheck(pkg)(chart, chart.tur, chart.veri), 'OLCU');
        chart.veri.seriler[0].noktalar[0].olcu = { ...chart.veri.seriler[0].noktalar[0].olcu, deger: 9999 };
        assert.throws(validate, composition.ReportCompositionError);
      }
      const shown = composition.reportServerShownValues(pkg);
      const seen = new Set();
      for (const chart of charts) {
        assert.equal(composition.reportChartSparseReason(chart.veri), null);
        const keys = composition.reportComponentValueKeys(chart);
        if (set === 'rapor' && chart.veri.cizim === 'pasta') {
          assert.ok(keys.every((key) => seen.has(key)));
          assert.deepEqual(composition.reportChartShares(chart.veri)[0].parcalar.map(({ pay }) => pay).sort(), [20, 20, 20, 40]);
        } else if (expected.tamamlanan?.includes(chart.veri.cizim)) {
          assert.ok(keys.some((key) => !shown.has(key) && !seen.has(key)), `${set}/${chart.veri.cizim}: kartlarda olmayan değer taşır`);
        } else assert.equal(keys.some((key) => shown.has(key) || seen.has(key)), false, `${set}/${chart.veri.cizim}: yinelenen değer`);
        keys.forEach((key) => seen.add(key));
      }
      // Kartlar açık, geciken ve yaklaşan görevleri gösterdiğinden sunucu Şekil 1'i çizmez; model grafiği Şekil 1 olur.
      assert.match(view.sunum.kartlar.find((item) => item.name === 'tamamlanan').aciklama, /Önceki dönem: 14 · artış \+8 \(\+%57,1\)/u);
      assert.equal(view.sunum.kartlar.find((item) => item.name === 'geciken').pay, 20);
      assert.equal(view.sunum.sekil1, null);
      assert.equal(view.kompozisyon.bolumler.some((section) => section.bloklar.some((block) => block.icerik === 'sekil_1')), false);
      if (set === 'rapor') {
        const lists = view.kompozisyon.bolumler.flatMap((section) => section.bloklar).filter((block) => ['madde_listesi', 'numarali_liste'].includes(block.tur));
        assert.deepEqual(lists.map((block) => block.tur), ['madde_listesi', 'madde_listesi', 'numarali_liste'], 'paralel faaliyet, öncelik ve kararlar madde olarak');
        const nameOf = (id) => pkg.kanitlar.find((item) => item.id === id)?.olcu ?? null;
        // Geciken katman dikkat tonunda, gecikmeyen açık görevler nötr tondadır (renk tek başına anlam taşımaz; değerler yazılıdır).
        assert.deepEqual(composition.reportChartPartTones(charts.find(({ veri }) => veri.cizim === 'yigilmis_yatay_cubuk').veri, nameOf), ['dikkat', 'diger']);
      }

      const docx = await approveAndExport(deps, view);
      const parts = readZipEntries(docx);
      const types = parts.get('[Content_Types].xml').toString('utf8');
      assert.doesNotMatch(types, /macroEnabled|vbaProject|oleObject/iu);
      assert.equal([...parts.keys()].some((name) => /vbaProject|activeX|oleObject|externalLink/iu.test(name)), false);
      assert.equal(parts.has('word/charts/chart1.xml'), false, 'Şekil 1 Word\'e de yazılmaz');
      const documentXml = parts.get('word/document.xml').toString('utf8');
      const bar = documentXml.match(/<w:tbl><w:tblPr><w:tblW w:w="1976" w:type="dxa"\/>[\s\S]*?<\/w:tbl>/u)?.[0];
      assert.ok(bar, 'Dört açılış kartında dağılım çubuğu hücre iç genişliğine sığmalı.');
      assert.deepEqual([...bar.matchAll(/<w:gridCol w:w="(\d+)"/gu)].map(([, width]) => Number(width)), [395, 1581]);
      assert.deepEqual([...bar.matchAll(/<w:tcW w:w="(\d+)"/gu)].map(([, width]) => Number(width)), [395, 1581]);
      const extents = [...documentXml.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/gu)].map(([xml]) => xml)
        .filter((xml) => /r:id="rIdBilesenGrafik\d*"/u.test(xml)).map((xml) => Number(xml.match(/<wp:extent cx="(\d+)"/u)[1]));
      assert.equal(extents.length, charts.length);
      const links = componentChartLinks(parts);
      assert.equal(links.length, charts.length);
      for (const [index, chart] of charts.entries()) {
        const { name, doc, workbookName } = links[index];
        assert.ok(types.includes(`PartName="/${name}"`), `${name} içerik türü`);
        const [element, direction, grouping] = plots[chart.veri.cizim];
        assert.equal(all(doc, element).length, 1, `${chart.veri.cizim}: ${element}`);
        if (direction) {
          assert.equal(all(doc, 'c:barDir')[0].getAttribute('val'), direction);
          assert.equal(all(doc, 'c:grouping')[0].getAttribute('val'), grouping);
        }
        const rels = parts.get(`word/charts/_rels/chart-bilesen${index + 1}.xml.rels`).toString('utf8');
        assert.doesNotMatch(rels, /TargetMode="External"/u);
        assert.ok(rels.includes(`Target="../embeddings/bilesen-verisi${index + 1}.xlsx"`), `grafik ${index + 1} kendi çalışma kitabını gösterir`);
        const workbook = readZipEntries(parts.get(workbookName));
        assert.equal([...workbook.keys()].some((key) => /vbaProject|externalLink/iu.test(key)), false);
        const shape = composition.REPORT_CHART_SHAPES[chart.veri.cizim];
        const drawn = drawnChartSeries(composition, chart.veri, { kanitTuru: (ref) => pkg.kanitlar.find((item) => item.id === ref).olcu });
        checkChartWorkbook(doc, workbook, drawn);
        if (set === 'katalog-a' && chart.veri.cizim === 'cubuk') {
          const types = '[Content_Types].xml';
          const original = parts.get(types).toString();
          const declaration = '<Override PartName="/' + workbookName + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>';
          assert.ok(original.includes(declaration));
          for (const invalid of [original.replace(declaration, '').replace(/<Default [^>]*Extension="xlsx"[^>]*\/>/u, ''),
            original.replace(declaration, '<Override PartName="/' + workbookName + '" ContentType="application/xml"/>')]) {
            assert.throws(() => componentChartLinks(new Map(parts).set(types, Buffer.from(invalid))));
          }
          const absolute = new Map(parts);
          const file = `word/charts/_rels/chart-bilesen${index + 1}.xml.rels`;
          absolute.set(file, Buffer.from(parts.get(file).toString().replace('../embeddings/', '/word/embeddings/')));
          assert.equal(componentChartLinks(absolute)[index].workbookName, workbookName);
          const broken = new Map(workbook);
          broken.delete('_rels/.rels');
          assert.throws(() => checkChartWorkbook(doc, broken, chart.veri.seriler));
          broken.set('_rels/.rels', Buffer.from(workbook.get('_rels/.rels').toString().replace('/officeDocument"', '/worksheet"')));
          assert.throws(() => checkChartWorkbook(doc, broken, chart.veri.seriler));
        }
        for (const [seriesIndex, series] of chart.veri.seriler.entries()) {
          const cache = all(doc, 'c:ser')[seriesIndex];
          for (const { etiket, olcu } of series.noktalar) {
            // Uzun görev adı etiket sınırında kısaltılır.
            if (shape.cizelge) assert.ok(pkg.kanitlar.find((item) => item.id === olcu.kanitlar[0]).baslik.startsWith(etiket.replace('…', '')), etiket);
            else assert.equal(etiket, shape.zaman ? composition.formatReportMeasurePeriod(olcu) : olcu.kapsam.kimlik);
            const counts = olcu.kanitlar.map((ref) => pkg.kanitlar.find((item) => item.id === ref).deger);
            assert.equal(olcu.deger, counts[0] - (counts[1] ?? 0));
          }
          // Etiket karşıtlığı: dolgu üstündeki (yığın) etiket dolguya, dışarıdaki etiket beyaz kâğıda karşı en az 4,5:1.
          const fill = all(all(cache, 'c:spPr')[0] ?? cache, 'a:srgbClr')[0]?.getAttribute('val');
          const labels = all(cache, 'c:dLbls')[0];
          // Halkanın sayısı kendi diliminin üstünde, zeminsiz ve dilimle karşıt mürekkeple yazılır.
          if (chart.veri.cizim === 'halka') {
            const drawnLabels = all(labels, 'c:dLbl').filter((node) => !all(node, 'c:delete').length);
            assert.ok(drawnLabels.length);
            for (const node of drawnLabels) {
              const at = all(node, 'c:idx')[0].getAttribute('val');
              const slice = all(cache, 'c:dPt').find((point) => all(point, 'c:idx')[0].getAttribute('val') === at);
              assert.equal(all(all(node, 'c:spPr')[0], 'a:solidFill').length, 0, 'etiketin zemin kutusu yoktur');
              assert.ok(contrast(all(all(node, 'c:txPr')[0], 'a:srgbClr')[0].getAttribute('val'), all(slice, 'a:srgbClr')[0].getAttribute('val')) >= 4.5);
            }
            continue;
          }
          assert.equal(all(labels, 'c:showVal')[0].getAttribute('val'), '1');
          const ink = all(all(labels, 'c:txPr')[0], 'a:srgbClr')[0].getAttribute('val');
          const inside = all(labels, 'c:dLblPos')[0]?.getAttribute('val') === 'ctr';
          assert.ok(contrast(ink, inside ? fill : 'FFFFFF') >= 4.5, `${chart.veri.cizim}: ${ink} etiket ${inside ? fill : 'FFFFFF'} zeminde`);
        }
        // Seyrek grafik metin genişliğinden dardır ve ortalanmış şekil paragrafındadır.
        const { boyut, genislik } = composition.reportChartLayout(chart.veri);
        assert.equal(Math.round((extents[index] / TEXT_WIDTH_EMU) * 100), Math.round(genislik * 100), `${chart.veri.cizim}: ${boyut} genişliği`);
        // Başlık ve notlar çizimle birlikte ortalanır: şekil paragrafını izleyen bütün başlık ve not paragrafları iki
        // yandan çizimin kenarına girintilidir (metin alanı 9026 twip); tam genişlikte girinti yoktur.
        const shares = composition.reportChartShares(chart.veri);
        const paragraphs = [...documentXml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/gu)].map(([xml]) => xml);
        const drawingAt = paragraphs.findIndex((xml) => xml.includes(`r:id="${[...documentXml.matchAll(/r:id="(rIdBilesenGrafik\d*)"/gu)][index][1]}"`));
        assert.ok(drawingAt >= 0);
        const paragraph = paragraphs[drawingAt];
        assert.ok(paragraph.includes('<w:pStyle w:val="BilginSekilAlani"/>'));
        const styles = parseDocxXml(parts.get('word/styles.xml').toString('utf8'), 'styles.xml');
        const drawingStyle = all(styles, 'w:style').find((node) => node.getAttribute('w:styleId') === 'BilginSekilAlani');
        assert.equal(paragraph.match(/<w:jc w:val="([^"]+)"/u)?.[1] ?? all(drawingStyle, 'w:jc')[0].getAttribute('w:val'), 'center');
        const following = [];
        for (let at = drawingAt + 1; at < paragraphs.length && paragraphs[at].includes('<w:pStyle w:val="Caption"/>'); at++) {
          if (following.length && paragraphs[at].includes(' SEQ ')) break;
          following.push(paragraphs[at]);
        }
        const visible = following.map((xml) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/gu)].map((m) => m[1]).join(''));
        if (shape.yigin && !shape.zaman) {
          for (const category of shares) for (const part of category.parcalar) {
            const note = visible.find((line) => line.startsWith(category.etiket + ': '));
            if (part.deger === 0 && shape.yigin !== 'yuzde') assert.ok(note?.includes(`${part.ad} 0`));
          }
          // %100 yığının payları 0–100 ekseninden okunur; not kategori kategori yinelenmez.
          if (shape.yigin === 'yuzde') {
            assert.equal(visible.filter((line) => line.startsWith(composition.REPORT_SHARE_SCALE_NOTE)).length, 1);
            const axisNode = all(doc, 'c:valAx')[0];
            assert.deepEqual(['c:min', 'c:max', 'c:majorUnit'].map((tag) => all(axisNode, tag)[0].getAttribute('val')), ['0', '1', '0.25']);
          }
        }
        if (shape.dilim) {
          assert.ok(visible.some((line) => line.includes(`${shares[0].etiket} · Toplam ${shares[0].toplam}`)));
        }
        assert.match(following[0] ?? '', / SEQ Şekil /u, `${chart.veri.cizim}: şekil başlığı çizimi izler`);
        const note = composition.reportComponentSourceNote(chart, composition.reportPartialMeasureRefs(view.kanitlar), view.kompozisyon.rapor);
        if (note) assert.ok(visible.includes(note), `${chart.veri.cizim}: not şekil başlığını izler`);
        const inset = Math.round((9026 * (1 - genislik)) / 2);
        // Aynı şeklin başlık ve notları arasında boşluk yoktur; boşluk yalnızca son satırdan sonra gelir.
        for (const [line, xml] of following.entries()) {
          assert.equal(xml.includes('<w:contextualSpacing/>'), line < following.length - 1, `${chart.veri.cizim}: başlık bloğu bitişiktir`);
          if (inset) assert.ok(xml.includes(`<w:ind w:left="${inset}" w:right="${inset}"/>`), `${chart.veri.cizim}: ${boyut} başlık ve not girintisi`);
          else assert.doesNotMatch(xml, /<w:ind /u);
        }
      }
    });
  }
  // Yığılmış alan yeni raporlarda kurulmaz; yalnızca kayıtlı taslaklarda okunur.
  assert.deepEqual([...covered].sort(), composition.REPORT_CHART_KINDS.filter((kind) => kind !== 'yigilmis_alan').sort(), 'yazılan türlerin tamamı çizildi');
});

test('model grafik önermediğinde sunucu grafikleri yetkili ölçülerden tamamlar; Anlatı odaklı sunuma grafik eklemez', async () => {
  for (const [gorseller, kinds] of [['duzyazi_agirlikli', []], ['temel', ['cizgi']], ['ayrintili', ['cizgi', 'cizgi', 'yuzde_yigilmis_yatay_cubuk', 'zaman_cizelgesi']]]) {
    const count = kinds.length;
    const gateway = studioGateway();
    await withMonthly(gateway, async ({ deps }) => {
      const view = await generate(deps, monthlyTeamReportConfig({ gorseller, bilesenler: COMPONENTS }));
      assert.equal(gateway.calls.length, 1, `${gorseller}: grafik için ikinci model çağrısı yok`);
      assert.deepEqual(componentIssues(view), [], `${gorseller}: tamamlama yöneticiye sorun olarak yansımaz`);
      const charts = freeCharts(view);
      assert.deepEqual(charts.map((chart) => chart.veri.cizim).sort(), kinds, gorseller);
      if (count < 3) return;
      const pkg = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage;
      const projects = charts.find((chart) => chart.veri.cizim === 'yuzde_yigilmis_yatay_cubuk');
      assert.ok(projects, `${gorseller}: proje kırılımı çizilir`);
      const value = (name, project) => measure(pkg, name, { project, donem: null }).deger;
      const [late, soon, other] = projects.veri.seriler.map((series) => series.noktalar.map(({ olcu }) => [olcu.kapsam.kimlik, olcu.deger]));
      assert.equal(late.length, L.is_akislari.length);
      for (const [code, amount] of late) assert.equal(amount, value('geciken', code), code);
      for (const [i, [code, amount]] of soon.entries()) assert.equal(amount + other[i][1], value('acik', code) - value('geciken', code), code);
      const parts = readZipEntries(await approveAndExport(deps, view));
      assert.equal(componentChartLinks(parts).length, count, `${gorseller}: grafikler Word belgesinde de vardır`);
    });
  }
});

test('çizgi grafik yalnızca en az üç ardışık dönemin eğilimidir; iki dönem karta, kategoriler çubuğa kalır', async () => {
  await withMonthly(studioGateway(), async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const base = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage;
    const current = measure(base, 'tamamlanan', { donem: base.istek.donem });
    const previous = measure(base, 'tamamlanan', { donem: base.istek.karsilastirma_donemi });
    // Sentetik üçüncü dönem: aynı ölçü, aynı kapsam ve tamlık (eğilim kanıtı bugün sunucu paketinde yoktur).
    const pkg = structuredClone(base);
    const next = Math.max(...pkg.kanitlar.map((item) => Number(item.id.slice(1)))) + 1;
    pkg.kanitlar.push({ ...structuredClone(previous), id: `E${next}`, deger: 9, donem: { baslangic: '2026-09-01', bitis: '2026-09-30' } });
    const line = (noktalar) => ({ tur: 'grafik', veri: { baslik: 'Tamamlanan görevlerin eğilimi', cizim: 'cizgi', birim: 'adet', seriler: [{ ad: 'Tamamlanan', noktalar }] } });
    const point = (etiket, id) => ({ etiket, olcu: ref(id) });
    const outcome = (proposal) => {
      const result = composition.assembleSectionComponents([proposal], {
        bolum: { kimlik: 'faaliyetler', rol: 'faaliyet_ilerleme', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 2 }], evidencePackage: pkg,
        knownRefs: composition.reportCompositionKnownRefs(pkg)
      });
      return result.sorunlar.map((issue) => issue.kod)[0] ?? (result.bilesenler.length === 1 ? result.bilesenler[0] : 'YOK');
    };
    const trend = outcome(line([point('Eylül 2026', `E${next}`), point('Ekim 2026', previous.id), point('Kasım 2026', current.id)]));
    assert.equal(trend.veri.cizim, 'cizgi');
    const mislabeled = outcome(line([point('Kasım', `E${next}`), point('Ekim', previous.id), point('Son', current.id)]));
    assert.equal(mislabeled.veri.seriler[0].noktalar[0].etiket, '1–30 Eylül 2026');
    assert.deepEqual(trend.veri.seriler[0].noktalar.map((item) => item.olcu.deger), [9, 14, 22]);
    assert.equal(composition.reportChartLayout(trend.veri).boyut, 'kompakt');
    const labelled = (chart) => chart.seriler[0].noktalar.map((_, i) => composition.reportLinePointLabelled(chart, i));
    assert.deepEqual(labelled(trend.veri), [true, true, true]);
    // Kısa çizgide her değer, uzun çizgide yalnızca ilk ve son değer noktanın üstüne yazılır; ara değerler eksenden okunur.
    const { validateReportComponent } = await import('../src/domain/ai/report/reportComponents.js');
    for (const length of [4, 5, 9]) {
      const candidate = structuredClone(trend);
      candidate.veri.seriler = ['P1', 'P2', 'P3'].map((ad, j) => ({ ad, noktalar: Array.from({ length }, (_, i) => {
        const day = '2026-11-0' + (i + 1);
        return { etiket: day, olcu: { ...trend.veri.seriler[0].noktalar[0].olcu, donem: { baslangic: day, bitis: day },
          kapsam: { tur: 'proje', kimlik: ad }, kanitlar: ['E' + (next + 1 + j * 9 + i)] } };
      }) }));
      const result = validateReportComponent(candidate, { bolum: { kimlik: 'faaliyetler' }, deriveRefs: true });
      assert.equal(composition.reportChartSparseReason(result.veri), null);
      assert.deepEqual(labelled(result.veri), Array.from({ length }, (_, i) => length === 4 || i === 0 || i === length - 1));
    }
    // Üretim paketi yalnız iki döneme izin verir. Üçüncü dönemi yalnız yerel grafik ve Excel yazıcılarına ver.
    const { registerHooks } = await import('node:module');
    const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
    const { style } = await loadStudioAssets();
    const url = new URL('../src/server/ai/report/reportDocx.js?grafik', import.meta.url).href;
    const hook = registerHooks({ load(target, context, next) {
      const result = next(target, context);
      if (target !== url) return result;
      return { ...result, source: result.source + '\nexport { componentChartXml, componentChartWorkbook };' };
    } });
    try {
      const { componentChartXml, componentChartWorkbook } = await import(url);
      const chart = parseDocxXml(componentChartXml(trend.veri, style), 'chart.xml');
      assert.equal(all(chart, 'c:lineChart').length, 1);
      checkChartWorkbook(chart, readZipEntries(componentChartWorkbook(trend.veri)), trend.veri.seriler);
      const nearby = structuredClone(trend.veri);
      nearby.seriler.push({ ...structuredClone(nearby.seriler[0]), ad: 'İkinci' });
      for (const [i, value] of [100, 100, 100].entries()) {
        nearby.seriler[0].noktalar[i].olcu.deger = value;
        nearby.seriler[1].noktalar[i].olcu.deger = [99, 88, 50][i];
      }
      const lines = parseDocxXml(componentChartXml(nearby, style), 'chart.xml');
      const lineSeries = all(lines, 'c:ser');
      assert.equal(lineSeries.length, 2);
      assert.equal(all(lineSeries[0], 'c:delete').length, 0);
      // Üstünde yakın bir çizgi varsa sayı noktanın altına yazılır; altına da sığmayan sayı gizlenir.
      const placed = (node) => all(node, 'c:dLbl').map((item) => [all(item, 'c:idx')[0].getAttribute('val'), all(item, 'c:delete').length ? 'gizli' : all(item, 'c:dLblPos')[0].getAttribute('val')]);
      assert.deepEqual(placed(lineSeries[1]), [['0', 'b'], ['1', 'b']]);
      const crowded = structuredClone(nearby);
      crowded.seriler.push({ ...structuredClone(nearby.seriler[1]), ad: 'Üçüncü' });
      crowded.seriler[2].noktalar.forEach((item, i) => { item.olcu.deger = [98, 1, 49][i]; });
      const third = all(parseDocxXml(componentChartXml(crowded, style), 'chart.xml'), 'c:ser')[2];
      assert.deepEqual(placed(third), [['0', 'gizli'], ['2', 'b']]);
      checkChartWorkbook(lines, readZipEntries(componentChartWorkbook(nearby)), nearby.seriler);
      // Otomatik eksen ve alttaki açıklama çizim alanını daraltır. 100 ile çakışan 94 ve 88 noktanın altında okunur kalır.
      for (const boyut of ['kompakt', 'tam']) {
        const scaled = structuredClone(nearby);
        scaled.boyut = boyut;
        scaled.seriler[1].noktalar[0].olcu.deger = 94;
        const chartXml = parseDocxXml(componentChartXml(scaled, style), 'chart.xml');
        const [first, second] = all(chartXml, 'c:ser');
        assert.equal(all(first, 'c:delete').length, 0);
        assert.deepEqual(placed(second), [['0', 'b'], ['1', 'b']], boyut);
        checkChartWorkbook(chartXml, readZipEntries(componentChartWorkbook(scaled)), scaled.seriler);
      }
      // Uçlara yakın payların önbelleği ve çalışma kitabı, tarihsel kanıt yuvarlamasından bağımsızdır.
      const counts = [0, 1, 2499, 2500];
      const ratios = { ...trend.veri, cizim: 'cubuk', birim: 'yuzde', seriler: [{ ad: 'Pay', noktalar: counts.map((pay, i) => ({
        etiket: String(i), olcu: { tur: 'deger', birim: 'yuzde', kanitlar: ['F' + i, 'E' + i, 'E3'], deger: composition.displayPercent(pay, 2500) }
      })) }] };
      const valueOf = (id) => id.startsWith('E') ? counts[Number(id.slice(1))] : null;
      const plotted = composition.reportChartPresentation(ratios, () => null, valueOf);
      assert.deepEqual(plotted.seriler[0].noktalar.map(({ olcu }) => olcu.deger), [0, 0.04, 99.96, 100]);
      assert.deepEqual(ratios.seriler[0].noktalar.map(({ olcu }) => olcu.deger), [0, 0, 100, 100]);
      assert.match(composition.reportChartDescription(plotted, null, valueOf), /%0,1’den az.*%99,9’dan fazla/u);
      for (const cizim of ['cubuk', 'yatay_cubuk', 'cizgi']) {
        for (const boyut of ['kompakt', 'tam']) {
          const output = parseDocxXml(componentChartXml({ ...plotted, cizim, boyut }, style), 'chart.xml');
          assert.deepEqual(all(output, 'c:dLbl').map((label) => [
            all(label, 'c:idx')[0].getAttribute('val'), all(label, 'c:numFmt')[0].getAttribute('formatCode')
          ]), [['1', '"%0,1’den az"'], ['2', '"%99,9’dan fazla"']]);
          checkChartWorkbook(output, readZipEntries(componentChartWorkbook(plotted)), plotted.seriler);
        }
      }
      const tiny = composition.reportChartPresentation(ratios, () => null, (ref) => ref === 'E3' ? 7000 : valueOf(ref));
      assert.equal(tiny.seriler[0].noktalar[1].olcu.deger, 100 / 7000);
      assert.equal(tiny.seriler[0].noktalar[1].payEtiketi, '%0,1’den az');
      checkChartWorkbook(parseDocxXml(componentChartXml(tiny, style), 'chart.xml'), readZipEntries(componentChartWorkbook(tiny)), tiny.seriler);
      const sample = structuredClone(trend.veri);
      sample.cizim = 'cubuk';
      const [row] = sample.seriler;
      row.ad = row.noktalar[0].etiket = 'Görev_x0041_';
      row.noktalar[0].olcu.deger = 0;
      row.noktalar[1].olcu = { tur: 'bos' };
      const inspect = () => parseDocxXml(componentChartXml(sample, style), 'chart.xml');
      const workbook = readZipEntries(componentChartWorkbook(sample));
      checkChartWorkbook(inspect(), workbook, sample.seriler);
      const missing = inspect();
      all(all(missing, 'c:cat')[0], 'c:pt')[1].remove();
      assert.throws(() => checkChartWorkbook(missing, workbook, sample.seriler));
      row.noktalar[1].olcu = { ...row.noktalar[0].olcu };
      assert.throws(() => checkChartWorkbook(inspect(), workbook, sample.seriler));
      row.noktalar[1].olcu.deger = 1;
      for (const drawing of ['pasta', 'halka']) {
        sample.cizim = drawing;
        const pie = inspect();
        checkChartWorkbook(pie, readZipEntries(componentChartWorkbook(sample)), sample.seriler);
        assert.equal(all(all(pie, 'c:dLbl')[0], 'c:idx')[0].getAttribute('val'), '0');
        assert.equal(all(all(pie, 'c:dLbl')[0], 'c:delete')[0].getAttribute('val'), '1');
      }
      const grey = { ...style, palet: { ...style.palet, ana_lacivert: '808080', metin: '303030' } };
      const stack = { ...trend.veri, cizim: 'yigilmis_cubuk', seriler: [...trend.veri.seriler, { ...trend.veri.seriler[0], ad: 'İkinci' }] };
      const exported = parseDocxXml(componentChartXml(stack, grey), 'chart.xml');
      const labels = all(exported, 'c:dLbls')[0];
      assert.equal(all(labels, 'a:srgbClr')[0].getAttribute('val'), '000000');
    } finally { hook.deregister(); }
    const projects = ['P-A', 'P-B'].map((ad) => ({ ad, noktalar: trend.veri.seriler[0].noktalar.map(({ etiket, olcu }) =>
      ({ etiket, olcu: { ...olcu, kapsam: { tur: 'proje', kimlik: ad } } })) }));
    const multi = composition.reportChartEvidenceLabels({ ...trend.veri, seriler: projects }, () => 'tamamlanan');
    for (const series of multi.seriler) assert.deepEqual(series.noktalar.map((point) => point.etiket), ['1–30 Eylül 2026', '1–31 Ekim 2026', '1–30 Kasım 2026']);
    const legacy = { ...multi, cizim: 'cubuk', seriler: multi.seriler.map((series) => ({
      ...series, noktalar: series.noktalar.map((point, i) => ({ etiket: 'Grup ' + i, olcu: series.noktalar[0].olcu }))
    })) };
    assert.deepEqual(composition.reportChartEvidenceLabels(legacy, () => 'tamamlanan'), legacy);
    const incomplete = structuredClone(trend.veri);
    incomplete.seriler.push(structuredClone(incomplete.seriler[0]));
    incomplete.seriler[0].noktalar[2].olcu = { tur: 'bos' };
    incomplete.seriler[1].noktalar[0].olcu = { tur: 'bos' };
    assert.ok(composition.reportChartSparseReason(incomplete));
    const shifted = structuredClone(trend.veri);
    shifted.seriler.push(structuredClone(shifted.seriler[0]));
    shifted.seriler[1].noktalar[0].olcu.donem.baslangic = '2026-09-02';
    assert.ok(composition.reportChartSparseReason(shifted));
    // İki dönem çizgi olmaz; dönemler sırasız ya da kategoriler (projeler) üzerinde çizgi de çizilmez.
    assert.equal(outcome(line([point('Ekim 2026', previous.id), point('Kasım 2026', current.id)])), 'UYGUNLUK');
    assert.equal(outcome(line([point('Ekim 2026', previous.id), point('Eylül 2026', `E${next}`), point('Kasım 2026', current.id)])), 'UYGUNLUK');
    // Sıralı ama boşluklu dönemler (Temmuz, Ekim, Kasım) kesintisiz eğilim gibi çizilmez; dönemler bitişik olmalıdır.
    pkg.kanitlar.push({ ...structuredClone(previous), id: `E${next + 1}`, deger: 7, donem: { baslangic: '2026-07-01', bitis: '2026-07-31' } });
    assert.equal(outcome(line([point('Temmuz 2026', `E${next + 1}`), point('Ekim 2026', previous.id), point('Kasım 2026', current.id)])), 'UYGUNLUK');
    const codes = L.is_akislari.map((stream) => stream.proje_kodu);
    assert.equal(outcome(line(codes.map((code) => point(code, measure(base, 'geciken', { project: code, donem: null }).id)))), 'UYGUNLUK');
    // Az veri için sütun, pasta ve tek kategorili yığın da kurulmaz.
    const bar = (cizim, noktalar) => ({ tur: 'grafik', veri: { baslik: 'Karşılaştırma', cizim, birim: 'adet', seriler: [{ ad: 'Görev', noktalar }] } });
    assert.equal(outcome(bar('cubuk', ['A', 'B', 'C'].map((label) => point(label, current.id)))), 'UYGUNLUK');
    assert.equal(outcome(bar('cubuk', [point('Ekim 2026', previous.id), point('Kasım 2026', current.id)])), 'UYGUNLUK');
    assert.equal(outcome(bar('cubuk', codes.slice(0, 3).map((code) => point(code, measure(base, 'geciken', { project: code, donem: null }).id)))).veri.cizim, 'cubuk');
  });
  const chart = (cizim, labels, series = 1) => ({ cizim, seriler: Array.from({ length: series }, () => ({ ad: 'S',
    noktalar: labels.map((etiket, i) => ({ etiket, olcu: { tur: 'deger', deger: i + 1, donem: { baslangic: `2026-0${i + 1}-01`, bitis: `2026-0${i + 1}-28` } } })) })) });
  assert.equal(composition.reportChartSparseReason(chart('pasta', ['A', 'B'])) !== null, true);
  assert.equal(composition.reportChartSparseReason(chart('halka', ['A', 'B', 'C'])), null);
  assert.equal(composition.reportChartSparseReason(chart('yigilmis_cubuk', ['A'], 3)) !== null, true);
  assert.equal(composition.reportChartSparseReason(chart('yigilmis_cubuk', ['A', 'B'], 2)), null);
  assert.equal(composition.reportChartSparseReason(chart('cubuk', ['A', 'B'], 2)), null);
  assert.equal(composition.reportChartSparseReason(chart('yatay_cubuk', ['A', 'B'])) !== null, true);
  // Çizgi bitişik dönem ister: ay sonundan ertesi ayın ilk gününe (artık yıl ve yıl dönümü dahil) geçiş kabul edilir.
  const line = (periods) => ({ cizim: 'cizgi', seriler: [{ ad: 'S', noktalar: periods.map(([baslangic, bitis], i) => ({
    etiket: `D${i + 1}`, olcu: { tur: 'deger', deger: i + 1, donem: { baslangic, bitis } } })) }] });
  assert.equal(composition.reportChartSparseReason(line([['2027-12-01', '2027-12-31'], ['2028-01-01', '2028-02-28'], ['2028-02-29', '2028-03-31']])), null);
  assert.notEqual(composition.reportChartSparseReason(line([['2026-01-01', '2026-01-28'], ['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-31']])), null);
  assert.notEqual(composition.reportChartSparseReason(line([['2026-01-01', '2026-01-31'], ['2026-01-31', '2026-02-28'], ['2026-03-01', '2026-03-31']])), null);
});

test('Stüdyo grafik etiketleri dolguya ve kâğıda karşı en az 4,5:1 karşıtlıktadır (açık ve koyu tema)', () => {
  const css = readFileSync(new URL('../src/app/styles/executive-report.css', import.meta.url), 'utf8');
  const block = (selector) => {
    const start = css.indexOf(selector + ' {');
    assert.notEqual(start, -1, selector);
    return css.slice(start, css.indexOf('}', start));
  };
  const tokens = (text) => Object.fromEntries([...text.matchAll(/(--ers-[\w-]+):\s*([^;]+);/gu)].map(([, name, value]) => [name, value.trim()]));
  const root = tokens(block('.ers-root'));
  const themes = {
    light: { ...root, ...tokens(block('.theme-light :is(.ers-root, .ers-issue-card)')), ...tokens(block('.theme-light .ers-root')) },
    dark: { ...root, ...tokens(block('.theme-dark :is(.ers-root, .ers-issue-card)')), ...tokens(block('.theme-dark .ers-root')) }
  };
  const resolve = (theme, value) => {
    let current = value;
    for (let depth = 0; depth < 5 && current.startsWith('var('); depth += 1) current = theme[current.slice(4, -1).trim()];
    return current;
  };
  // Stüdyo seri ve parça tonları (StudioComponents.jsx ile aynı belirteçler); yığın etiketi açık temada beyaz, dikkat
  // tonunda ve koyu temada koyu mürekkeptir.
  const fills = ['--ers-heading', '--ers-teal-ink', '--ers-orange-ink', '--ers-warning', '--ers-attention'];
  for (const [name, theme] of Object.entries(themes)) {
    for (const token of fills) {
      const fill = resolve(theme, `var(${token})`);
      const selector = name === 'dark' || token === '--ers-attention' ? '.theme-light .ers-stack-part.is-tone-dikkat .ers-stack-value, .theme-dark .ers-stack-value' : '.ers-stack-value';
      const ink = resolve(theme, block(selector).match(/\bcolor: ([^;]+);/u)[1]).replace(/^#fff$/u, '#ffffff');
      assert.ok(contrast(ink, fill) >= 4.5, `${name}: ${ink} etiket ${token} (${fill}) dolgusunda`);
    }
  }
  const high = { ...themes.light, ...tokens(block('.high-contrast.theme-light .ers-rc-figure')) };
  const attention = resolve(high, 'var(--ers-attention)');
  const ink = block('.high-contrast.theme-light .ers-stack-part.is-tone-dikkat .ers-stack-value').match(/color: ([^;]+)/u)[1];
  assert.ok(contrast(ink.replace(/^#fff$/u, '#ffffff'), attention) >= 4.5);
  assert.ok(contrast(attention, '#ffffff') >= 3);
  // Grafik dışı değer etiketleri (sütun değeri, çizgi etiketi, dilim değeri) başlık rengindedir.
  for (const token of ['--ers-chart-2', '--ers-chart-3', '--ers-chart-4', '--ers-chart-5', '--ers-chart-6']) {
    assert.ok(contrast(resolve(themes.light, `var(${token})`), '#f8fafc') >= 3, token);
  }
  assert.ok(contrast(resolve(themes.light, 'var(--ers-heading)'), '#ffffff') >= 4.5);
  assert.ok(contrast(resolve(themes.dark, 'var(--ers-heading)'), oklchHex(resolve(themes.dark, 'var(--ers-paper)'))) >= 4.5);
});

test('tekrarsızlık kuralı: sunucunun gösterdiği değerler kurumsal stilin kartlarından ve Şekil 1 durumundan türetilir', async () => {
  const { studioPresentationComponents } = await import('../src/features/ai/reports/executive/studioModel.js');
  const veri_ani = '2026-11-09T08:30:00+03:00';
  const donem = { baslangic: '2026-11-02', bitis: '2026-11-08' };
  const snapshot = (id, olcu, deger) => ({ id, tur: 'olcu', olcu, deger, kapsam: ['P-A', 'P-B'], veri_ani, tamlik: 'complete' });
  const pkg = { veri_ani, istek: { kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, donem }, kanitlar: [
    { id: 'E1', tur: 'olcu', olcu: 'tamamlanan', deger: 12, kapsam: ['P-A', 'P-B'], ekip: 'tum_ekip', donem, tamlik: 'complete' },
    snapshot('E2', 'acik', 8), snapshot('E3', 'geciken', 2), snapshot('E4', 'yaklasan_7_gun', 3), snapshot('E5', 'acik_diger', 3),
    { id: 'E6', tur: 'olcu', olcu: 'tamamlanan', deger: 5, kapsam: ['P-A'], ekip: 'tum_ekip', donem, tamlik: 'complete' }
  ], turetilmis: [{ id: 'F1', tur: 'gecikme_payi', girdiler: ['E3', 'E2'], deger: { oran_yuzde: 25 } }] };
  const index = composition.reportMeasureIndex(pkg);
  const key = (cell) => composition.resolveReportMeasure(cell, index, pkg).olcu.kanitlar.join('/');
  // Anahtar bileşen hücresinin çözülmüş kanıt dizisidir: fark ve gecikme payı girdileriyle anahtarlanır.
  const canonical = composition.reportServerShownValues(pkg);
  for (const cell of [ref('E1'), ref('E2'), ref('E3'), ref('E4'), ref('F1')]) {
    assert.ok(canonical.has(key(cell)), JSON.stringify(cell));
  }
  for (const id of ['E5', 'E2/E3', 'E2/E4']) assert.equal(canonical.has(id), false, 'Çıkarılabilen değer gösterilmiş sayılmaz.');
  assert.equal(canonical.has('E6'), false, 'tek projeli kırılımda Tablo 1 çizilmez; değer gösterilmemiştir');
  // Tablo 1 en az iki projenin dönemde tamamlananlarını gösterir: proje değerleri gösterilmiş sayılır, aynı değerlerin
  // grafiği yinelemedir; tablo bileşeni kurala girmez.
  const twoProjects = { ...pkg, kanitlar: [...pkg.kanitlar, { id: 'E7', tur: 'olcu', olcu: 'tamamlanan', deger: 7, kapsam: ['P-B'], ekip: 'tum_ekip', donem, tamlik: 'complete' }] };
  assert.ok(composition.reportServerShownValues(twoProjects, ['acik']).has('E1'));
  const withTable = composition.reportServerShownValues(twoProjects);
  assert.ok(withTable.has('E6') && withTable.has('E7'), 'Tablo 1 proje değerleri');
  const projectIndex = composition.reportMeasureIndex(twoProjects);
  const projectBars = { tur: 'grafik', veri: { cizim: 'yatay_cubuk', birim: 'adet', seriler: [{ ad: 'Tamamlanan', noktalar: ['E6', 'E7'].map((id) => ({ etiket: id,
    olcu: composition.resolveReportMeasure(ref(id), projectIndex, twoProjects).olcu })) }] } };
  assert.equal(composition.reportComponentRepeats(projectBars, withTable), true, 'Tablo 1 değerleri grafikle yeniden çizilmez');
  // Kartlar açık görev dağılımını göstermiyorsa sunucu onu Şekil 1'de çizer; değerler yine gösterilmiştir, gecikme payı ise
  // yalnızca geciken kartında görünür.
  assert.equal(composition.reportCardsCoverOpenTasks(['tamamlanan', 'acik', 'geciken']), false);
  assert.equal(composition.reportCardsCoverOpenTasks(['yaklasan_7_gun', 'geciken', 'acik']), true);
  const figure = composition.reportServerShownValues(pkg, ['tamamlanan']);
  for (const id of ['E1', 'E2', 'E3', 'E4', 'E5']) assert.ok(figure.has(id), id);
  assert.equal(figure.has(key(ref('F1'))), false);
  assert.deepEqual([...composition.reportServerShownValues(pkg, [])].sort(), ['E2', 'E3', 'E4', 'E5']);
  for (const [zero, difference] of [['E4', 'E2/E3'], ['E3', 'E2/E4']]) {
    const example = structuredClone(pkg);
    example.kanitlar.find(({ id }) => id === zero).deger = 0;
    example.kanitlar[4].deger = 8 - example.kanitlar[2].deger - example.kanitlar[3].deger;
    assert.ok(composition.reportServerShownValues(example, []).has(difference));
    assert.ok(!figure.has(difference));
  }
  const draw = (proposal, evidencePackage, gosterilen) => composition.assembleSectionComponents([proposal], {
    bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: proposal.tur, en_cok: 2 }],
    evidencePackage, knownRefs: composition.reportCompositionKnownRefs(evidencePackage), gosterilen
  });
  const parts = (cizim) => ({ tur: 'grafik', veri: { baslik: 'Termin', cizim, birim: 'adet',
    seriler: [{ ad: 'Görev', noktalar: ['E3', 'E4', 'E5'].map((id) => ({ etiket: id, olcu: ref(id) })) }] } });
  const counts = new Set(figure);
  assert.equal(draw(parts('halka'), pkg, counts).bilesenler.length, 1);
  assert.equal(draw(parts('pasta'), pkg, counts).sorunlar[0].kod, 'TEKRAR');
  const remainder = (olcu) => ({ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Kalan', olcu }] } });
  const difference = { tur: 'fark', eksilen: 'E2', cikan: 'E3' };
  const emptyOther = structuredClone(pkg);
  emptyOther.kanitlar[3].deger = 6;
  emptyOther.kanitlar[4].deger = 0;
  assert.equal(draw(remainder(difference), emptyOther, composition.reportServerShownValues(emptyOther)).sorunlar[0].kod, 'TEKRAR');
  const indexOther = composition.reportMeasureIndex(emptyOther);
  const table = { kimlik: 'riskler:tablo.1', tur: 'tablo', sahip: 'sunucu', kaynaklar: ['E2', 'E3', 'E4'], veri: {
    baslik: 'Termin', sutunlar: [{ tur: 'metin' }, { tur: 'olcu', baslik: 'Adet', birim: 'adet' }],
    satirlar: [difference, ref('E4'), ref('E3')].map((item, i) => ({
      hucreler: [{ tur: 'metin', metin: 'Satır ' + i }, composition.resolveReportMeasure(item, indexOther, emptyOther).olcu], kanitlar: []
    }))
  } };
  const check = composition.conversionEvidenceCheck(emptyOther);
  assert.equal(check(table, 'grafik', editing.convertComponentData(table, 'grafik', { cizim: 'cubuk' })), 'TEKRAR');
  const converted = { kimlik: 'riskler:grafik.1', kaynak: { tur: 'taslak', bilesen: table.kimlik }, cizim: 'cubuk' };
  assert.throws(() => editing.materializeLayoutEntry(converted, {
    draftComponents: new Map([[table.kimlik, table]]), checkChart: check
  }), editing.ReportLayoutError);
  assert.ok(editing.componentConversionOptions(table, check).filter((item) => item.tur === 'grafik').every((item) => !item.uygun));
  for (const mismatch of [{ ekip: 'B' }, { deger: 4 }, { kayit_kapsami: 'partial' }]) {
    const other = structuredClone(pkg);
    Object.assign(other.kanitlar[4], mismatch);
    assert.equal(composition.reportServerShownValues(other, []).has('E5'), false);
  }
  for (const soon of [0, 3]) {
    const example = structuredClone(pkg);
    example.kanitlar[3].deger = soon;
    example.kanitlar[4].deger = 6 - soon;
    for (const pair of [[ref('E5'), difference], [difference, ref('E5')]]) {
      const seen = composition.reportServerShownValues(example);
      assert.equal(draw(remainder(pair[0]), example, seen).bilesenler.length, 1);
      assert.deepEqual(draw(remainder(pair[1]), example, seen).sorunlar.map((item) => item.kod), soon ? [] : ['TEKRAR']);
    }
  }
  const single = structuredClone(pkg);
  single.istek.kapsam = { tur: 'proje', kimlikler: ['P-A'] };
  for (const item of single.kanitlar) item.kapsam = ['P-A'];
  assert.ok(composition.reportServerShownValues(single).has('E3'));
  const flat = structuredClone(pkg);
  flat.kanitlar[2].deger = flat.kanitlar[3].deger = 0;
  assert.deepEqual([...composition.reportServerShownValues(flat, ['tamamlanan'])], ['E1']);
  const { buildReportWriterClosingMessage } = await import('../src/domain/ai/report/reportWriterPrompt.js');
  const closing = buildReportWriterClosingMessage({ bolumler: [{ kimlik: 'riskler' }],
    bilesenler: { gorseller: 'temel', bolumler: [{ bolum: 'riskler', izinli: [{ tur: 'grafik' }] }] }
  }, { evidencePackage: flat, serverCards: ['tamamlanan'] });
  assert.match(closing.split('\n').find((line) => line.includes('Gösterilen kanıt kimlikleri')), /: E1\.$/u);
  // Kart tek bir yinelenen değerle, grafik ancak bütün değerleri yinelediğinde düşer; tablo ve metin bileşenleri kurala girmez.
  const value = (cell) => composition.resolveReportMeasure(cell, index, pkg).olcu;
  const card = (...cells) => ({ tur: 'gosterge_karti', veri: { kartlar: cells.map((cell, i) => ({ etiket: 'K' + i, olcu: value(cell) })) } });
  const bars = (...cells) => ({ tur: 'grafik', veri: { cizim: 'cubuk', birim: 'adet', seriler: [{ ad: 'Görev', noktalar: cells.map((cell, i) => ({ etiket: 'N' + i, olcu: value(cell) })) }] } });
  assert.equal(composition.reportComponentRepeats(card(ref('E6'), ref('E2')), canonical), true);
  assert.equal(composition.reportComponentRepeats(card(ref('E6')), canonical), false);
  assert.equal(composition.reportComponentRepeats(card(ref('E6'), ref('E6')), new Set()), true);
  assert.equal(composition.reportComponentRepeats(bars(ref('E2'), ref('E3'), ref('E4'), ref('E2')), new Set()), true);
  const shown = new Set();
  const distribution = composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Gecikme payı', olcu: ref('F1') }] } }], {
    bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'gosterge_karti', en_cok: 1 }], evidencePackage: pkg,
    knownRefs: composition.reportCompositionKnownRefs(pkg), gosterilen: shown
  });
  assert.deepEqual(distribution.sorunlar, []);
  assert.ok(shown.has('E3') && shown.has('E2'));
  assert.equal(composition.reportComponentRepeats(bars(ref('E3'), ref('E4'), ref('E5')), figure), true, 'Şekil 1 dağılımı başka grafikle');
  assert.equal(composition.reportComponentRepeats(bars(ref('E3'), ref('E4'), ref('E6')), canonical), false, 'yeni değer taşıyan grafik');
  assert.equal(composition.reportComponentRepeats({ tur: 'tablo', veri: { sutunlar: [], satirlar: [] } }, canonical), false);
  // Yapılandır ekranı aynı kararı açıklar: kartlar dağılımı gösteriyorsa Şekil 1 'yok', göstermiyorsa koşulludur.
  const config = { sema: '4i-studyo-1', istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
    yazim: { hedef_kitle: 'ust_yonetim', uslup: 'analitik' }, sunum: { gorseller: 'temel', kapak: 'koyu' } };
  const { yapiBasliklari } = await withStudioStack({}, async ({ deps }) => svc.loadStudioOptions({ deps }));
  const figureState = (headings) => studioPresentationComponents(config, headings).find((item) => item.kimlik === 'sekil_1');
  assert.equal(yapiBasliklari.indicatorCardsCoverOpenTasks, true);
  assert.equal(figureState(yapiBasliklari).durum, 'yok');
  assert.match(figureState(yapiBasliklari).aciklama, /aynı dağılım ayrıca çizilmez/u);
  assert.equal(figureState({ ...yapiBasliklari, indicatorCardsCoverOpenTasks: false }).durum, 'kosullu');
});

test('on iki projenin grafik kırılımları düzeltme isteminde notların görev bağlantılarını korur', async () => {
  const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
  const { buildRefinementMessages } = await import('../src/domain/ai/report/reportRefinement.js');
  const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
  const { style } = await loadStudioAssets();
  await withMonthly(studioGateway(), async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const pkg = structuredClone(findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage);
    const totals = pkg.kanitlar.filter((item) => item.tur === 'olcu' && item.kapsam.length > 1);
    const tasks = pkg.kanitlar.filter((item) => item.tur === 'gorev').slice(0, 24);
    const notes = tasks.slice(-16).map((task, i) => ({ id: 'E' + (310 + i), tur: 'not', gorev: task.gorev, metin: 'İş izleniyor.' }));
    const codes = Array.from({ length: 12 }, (_, i) => 'P' + String(i + 1).padStart(2, '0'));
    for (const item of totals) if (!item.donem) item.kapsam = codes;
    const rows = totals.filter((item) => !item.donem && ['acik', 'geciken'].includes(item.olcu))
      .flatMap((item) => codes.map((code) => ({ ...item, kapsam: [code] }))).map((item, i) => ({ ...item, id: 'E' + (350 + i) }));
    assert.equal(rows.length, 24);
    pkg.kanitlar = [...totals, ...tasks, ...notes, ...rows];
    const plan = buildReportSectionPlan(pkg, style);
    const planSection = plan.bolumler.find(({ kimlik }) => kimlik === 'faaliyetler');
    const messages = buildRefinementMessages({ plan, style, planSection, evidencePackage: pkg, scope: 'bolum', actionId: 'kisalt',
      originalSection: { paragraflar: [{ kanitlar: [totals[0].id] }] }, sectionText: 'Dönemde yürütülen işler izleniyor.' });
    const sent = evidenceOf(messages).kanitlar;
    const ids = new Set(sent.filter(({ tur }) => tur === 'gorev').map(({ id }) => id));
    assert.equal(ids.size, 24);
    for (const note of notes) {
      assert.equal(sent.find((item) => item.id === note.id)?.gorev_kaniti, tasks.find((task) => task.gorev === note.gorev).id);
    }
    assert.equal(sent.filter(({ tur, gorev_kaniti }) => tur === 'not' && ids.has(gorev_kaniti)).length, 16);
  });
});

test('parça–bütün sözleşmesi: geçersiz grafikler yalnızca kendi yerinde düşer, eksik veri sıfır sayılmaz', async () => {
  await withMonthly(studioGateway(), async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const base = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage;
    const id = (name, options) => measure(base, name, options).id;
    const codes = L.is_akislari.map((stream) => stream.proje_kodu);
    const slices = (name, list = codes) => list.map((code) => ({ etiket: code, olcu: ref(id(name, { project: code, donem: null })) }));
    const pie = (noktalar, cizim = 'pasta') => ({ tur: 'grafik', veri: { baslik: 'Dağılım', cizim, birim: 'adet', seriler: [{ ad: 'Görev', noktalar }] } });
    const stacked = (cizim, seriler) => ({ tur: 'grafik', veri: { baslik: 'Bileşim', cizim, birim: 'adet', seriler } });
    const assemble = (proposal, pkg = base) => composition.assembleSectionComponents([proposal], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 2 }], evidencePackage: pkg,
      knownRefs: composition.reportCompositionKnownRefs(pkg)
    });
    const outcome = (proposal, pkg) => {
      const result = assemble(proposal, pkg);
      return result.sorunlar.map((issue) => issue.kod)[0] ?? (result.bilesenler.length === 1 ? 'GECERLI' : 'YOK');
    };
    const snapshot = (name) => ref(id(name, { donem: null }));
    const catalog = new Map(view.duzen.olcuKatalogu.map((entry) => [entry.kimlik, entry]));
    const convert = (ids, cizim) => editing.buildMeasureComponentData('grafik', ids.map((key) => catalog.get(key)), { cizim, measures: catalog });
    const totals = (names) => names.map((name) => id(name, { donem: null }));
    for (const kind of ['pasta', 'halka']) {
      const projects = codes.map((project) => id('acik', { project, donem: null }));
      assert.throws(() => convert(projects.slice(0, 3), kind), editing.ReportLayoutError);
      assert.throws(() => convert(totals(['acik', 'geciken', 'yaklasan_7_gun']), kind), editing.ReportLayoutError);
      assert.throws(() => convert(codes.map((project) => id('tamamlanan', { project, donem: base.istek.donem })), kind), editing.ReportLayoutError);
      assert.equal(convert(projects, kind).cizim, kind);
      const truncated = structuredClone(catalog);
      truncated.get(projects[0]).olcu.deger += truncated.get(projects[3]).olcu.deger;
      truncated.delete(projects[3]);
      assert.throws(() => editing.buildMeasureComponentData('grafik', projects.slice(0, 3).map((key) => truncated.get(key)),
        { cizim: kind, measures: truncated }), editing.ReportLayoutError);
      assert.equal(convert(totals(['acik_diger', 'geciken', 'yaklasan_7_gun']), kind).cizim, kind);
    }
    const checkChart = composition.conversionEvidenceCheck(base);
    for (const mixed of [true, false]) {
      const ids = [mixed ? id('acik', { donem: null }) : id('acik', { project: codes[2], donem: null }),
        ...codes.slice(0, 2).map((project) => id('acik', { project, donem: null }))];
      const veri = editing.buildMeasureComponentData('grafik', ids.map((key) => catalog.get(key)),
        { cizim: 'cubuk', measures: catalog, savedDrawing: 'cubuk' });
      const component = { kimlik: 'riskler:grafik.1', tur: 'grafik', sahip: 'sunucu', kaynaklar: ids, veri };
      const menu = editing.componentConversionOptions(component, checkChart).find((item) => item.cizim === 'yatay_cubuk');
      assert.equal(menu.uygun, !mixed);
      const entry = { kimlik: component.kimlik, kaynak: { tur: 'taslak', bilesen: component.kimlik } };
      const context = { draftComponents: new Map([[component.kimlik, component]]), checkChart };
      assert.equal(editing.materializeLayoutEntry(entry, context).veri.cizim, 'cubuk');
      const convert = () => editing.materializeLayoutEntry({ ...entry, cizim: 'yatay_cubuk' }, context);
      if (mixed) assert.throws(convert, editing.ReportLayoutError);
      else assert.equal(convert().veri.cizim, 'yatay_cubuk');
    }
    // Aynı proje kodları ve eşit sayılar farklı ekiplerin kanıtlarını birleştirmez.
    const teams = structuredClone(base);
    const others = teams.kanitlar.filter((item) => item.tur === 'olcu' && !item.donem)
      .map((item) => ({ ...item, id: 'E90' + item.id.slice(1), ekip: 'B' }));
    teams.kanitlar.unshift(...others);
    for (const kind of ['pasta', 'halka']) {
      const points = slices('acik');
      assert.equal(outcome(pie(points, kind), teams), 'GECERLI');
      for (const [i, point] of points.entries()) {
        point.olcu = ref('E90' + point.olcu.gonderge.slice(1));
        if (i === 0) assert.equal(outcome(pie(points, kind), teams), 'PARCA');
      }
      assert.equal(outcome(pie(points, kind), teams), 'GECERLI');
    }
    const single = structuredClone(base);
    single.istek.kapsam = { tur: 'proje', kimlikler: [codes[0]] };
    single.kanitlar = single.kanitlar.filter((item) => item.tur === 'olcu' && !item.donem && item.kapsam.length > 1);
    for (const item of single.kanitlar) { delete item.ekip; item.kapsam = [codes[0]]; }
    const deadlines = pie(['geciken', 'yaklasan_7_gun', 'acik_diger'].map((name) => ({ etiket: name, olcu: snapshot(name) })));
    assert.equal(outcome(deadlines, single), 'GECERLI');
    const deadlineCollision = structuredClone(single);
    deadlineCollision.istek.kapsam.kimlikler = ['Geciken görev'];
    for (const item of deadlineCollision.kanitlar) item.kapsam = ['Geciken görev'];
    const deadlineChart = assemble(deadlines, deadlineCollision).bilesenler[0].veri;
    assert.notEqual(deadlineChart.seriler[0].noktalar[0].etiket, 'Geciken görev');
    assert.deepEqual(composition.reportChartEvidenceLabels(deadlineChart,
      (ref) => deadlineCollision.kanitlar.find((item) => item.id === ref)?.olcu), deadlineChart);
    single.kanitlar.find((item) => item.olcu === 'geciken').deger = 0;
    single.kanitlar.find((item) => item.olcu === 'acik_diger').deger += 5;
    assert.equal(outcome(deadlines, single), 'UYGUNLUK');
    const wrong = slices('acik').map((point, i) => ({ ...point, etiket: codes[(i + 1) % codes.length] }));
    assert.equal(outcome(pie(wrong)), 'OLCU');
    const aliases = wrong.map((point) => ({ ...point, etiket: point.etiket + ' projesi' }));
    assert.deepEqual(assemble(pie(aliases)).bilesenler[0].veri.seriler[0].noktalar.map(({ etiket }) => etiket), codes);
    for (const olcu of [slices('geciken')[0].olcu, ref(id('tamamlanan', { project: codes[0], donem: base.istek.donem }))]) {
      const mixed = slices('acik');
      mixed[0].olcu = olcu;
      assert.equal(outcome(pie(mixed, 'cubuk')), 'OLCU');
    }
    const rows = (name, order = codes) => slices(name, order).map((point, i) => ({ ...point, etiket: 'Sıra ' + (i + 1) }));
    const converted = { tur: 'tablo', veri: { baslik: 'Dağılım',
      sutunlar: [{ tur: 'metin' }, { tur: 'olcu', birim: 'adet', baslik: 'Açık görev' }],
      satirlar: aliases.map(({ etiket, olcu }) => ({ kanitlar: [olcu.gonderge],
        hucreler: [{ tur: 'metin', metin: etiket }, catalog.get(olcu.gonderge).olcu] })) } };
    for (const cizim of ['pasta', 'halka', 'yatay_cubuk']) {
      const chart = editing.convertComponentData(converted, 'grafik', { cizim });
      assert.deepEqual(chart.seriler[0].noktalar.map((point) => point.etiket), codes);
    }
    const mixedPoints = rows('geciken');
    mixedPoints[0] = rows('acik')[0];
    const mixedRows = stacked('cubuk', [{ ad: 'Bir', noktalar: mixedPoints }]);
    assert.equal(outcome(mixedRows), 'OLCU');
    const legacyMixed = structuredClone(mixedRows.veri);
    for (const point of legacyMixed.seriler[0].noktalar) point.olcu = catalog.get(point.olcu.gonderge).olcu;
    assert.equal(composition.reportChartEvidenceLabels(legacyMixed, (key) => catalog.get(key).buyukluk).seriler[0].ad, 'Bir');
    const grouped = (second) => stacked('cubuk', [{ ad: 'A', noktalar: rows('acik') }, { ad: 'B', noktalar: second }]);
    assert.equal(outcome(grouped(rows('geciken', [...codes].reverse()))), 'OLCU');
    assert.equal(outcome(grouped(rows('geciken'))), 'GECERLI');
    const split = (points, parity) => points.map((point, i) => i % 2 === parity ? point : { ...point, olcu: { tur: 'bos' } });
    const repeated = assemble(stacked('cubuk', [{ ad: 'A', noktalar: split(rows('acik'), 0) }, { ad: 'B', noktalar: split(rows('acik'), 1) }]));
    assert.equal(new Set(repeated.bilesenler[0].veri.seriler.map((item) => item.ad)).size, 2);
    const gap = rows('acik');
    gap[1].olcu = { tur: 'bos' };
    const sparse = assemble(pie(gap, 'cubuk')).bilesenler[0].veri.seriler[0].noktalar;
    assert.equal(sparse[1].olcu.tur, 'bos');
    assert.equal(sparse[1].etiket, 'Sıra 2');
    gap[1].etiket = codes[1];
    assert.equal(assemble(pie(gap, 'cubuk')).bilesenler[0].veri.seriler[0].noktalar[1].etiket, codes[1]);
    for (const label of ['1–30 Kasım 2026', 'Açık görev']) {
      const other = structuredClone(base);
      for (const item of other.kanitlar) if (item.kapsam) item.kapsam = item.kapsam.map((code) => code === codes[0] ? label : code);
      const chart = assemble(pie(rows('acik'), 'cubuk'), other).bilesenler[0].veri;
      assert.notEqual(chart.seriler[0].ad, chart.seriler[0].noktalar[0].etiket);
      assert.notEqual(chart.seriler[0].noktalar[0].etiket, '1–30 Kasım 2026');
      const table = structuredClone(converted);
      table.kimlik = 'riskler:tablo.1';
      table.veri.satirlar[0].hucreler[1].kapsam.kimlik = label;
      const labels = editing.componentConversionLabels([table], other).get(table.kimlik);
      assert.deepEqual(editing.convertComponentData(table, 'grafik', { cizim: 'halka', labels })
        .seriler[0].noktalar.map((point) => point.etiket), chart.seriler[0].noktalar.map((point) => point.etiket));
      assert.deepEqual(composition.reportChartEvidenceLabels(chart, () => 'acik'), chart);
    }
    for (const metin of ['İş yükü', 'Uzun açıklama '.repeat(5)]) {
      const table = structuredClone(converted);
      for (const row of table.veri.satirlar) row.hucreler[0].metin = metin;
      const chart = editing.convertComponentData(table, 'grafik', { cizim: 'cubuk' });
      assert.deepEqual(chart.seriler[0].noktalar.map((p) => p.etiket), codes);
      assert.equal(table.veri.satirlar[0].hucreler[0].metin, metin);
    }
    const collision = structuredClone(base);
    collision.kanitlar.find((item) => item.tur === 'gorev' && item.proje === codes[1] && !item.kesit_sonrasi_degisti).proje_adi = codes[0];
    assert.equal(outcome(pie(rows('acik'), 'cubuk'), collision), 'GECERLI');
    assert.equal(outcome(pie(slices('acik'), 'cubuk'), collision), 'OLCU');
    const saved = assemble(pie(rows('acik'), 'cubuk'), collision).bilesenler[0].veri;
    assert.notEqual(saved.seriler[0].noktalar[0].etiket, codes[0]);
    assert.deepEqual(composition.reportChartEvidenceLabels(saved, () => 'acik'), saved);
    const overdue = slices('geciken').find(({ olcu }) => base.kanitlar.find((item) => item.id === olcu.gonderge).deger > 0);
    const card = composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: { kartlar: [{ etiket: 'Geciken', olcu: overdue.olcu }] } }], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'gosterge_karti', en_cok: 1 }],
      evidencePackage: base, knownRefs: composition.reportCompositionKnownRefs(base)
    });
    assert.equal(card.bilesenler[0].veri.kartlar[0].etiket, 'Geciken görev · ' + overdue.etiket);
    for (const i of [0, 2, 3]) assert.equal(sparse[i].etiket, codes[i]);
    assert.equal(outcome(pie([...rows('acik'), { etiket: 'Başka', olcu: snapshot('geciken') }], 'cubuk')), 'OLCU');
    const series = codes.map((code) => ({ ad: code, noktalar: ['acik', 'geciken'].map((name) => ({
      etiket: name, olcu: ref(id(name, { project: code, donem: null }))
    })) }));
    assert.equal(outcome(stacked('cubuk', series)), 'GECERLI');
    const transposed = { tur: 'tablo', veri: { baslik: 'Projeler',
      sutunlar: [{ tur: 'metin' }, ...codes.map((_, i) => ({ tur: 'olcu', birim: 'adet', baslik: codes[(i + 1) % codes.length] }))],
      satirlar: ['Açık', 'Geciken'].map((metin, j) => ({ kanitlar: [], hucreler: [
        { tur: 'metin', metin }, ...series.map((row) => catalog.get(row.noktalar[j].olcu.gonderge).olcu)
      ] })) } };
    for (const cizim of ['cubuk', 'yatay_cubuk']) {
      assert.deepEqual(editing.convertComponentData(transposed, 'grafik', { cizim }).seriler.map((item) => item.ad), codes);
    }
    const sameProject = assemble(stacked('cubuk', [{ ad: 'A', noktalar: split(series[0].noktalar, 0) },
      { ad: 'B', noktalar: split(series[0].noktalar, 1) }, ...series.slice(1, 3)]));
    assert.equal(new Set(sameProject.bilesenler[0].veri.seriler.map((item) => item.ad)).size, 4);
    [series[1].noktalar[0].olcu, series[1].noktalar[1].olcu] = [series[1].noktalar[1].olcu, series[1].noktalar[0].olcu];
    assert.equal(outcome(stacked('cubuk', series)), 'OLCU');
    const old = structuredClone(series.slice(0, 2));
    for (const row of old) for (const point of row.noktalar) point.olcu = catalog.get(point.olcu.gonderge).olcu;
    const legacy = stacked('cubuk', old).veri;
    assert.deepEqual(composition.reportChartEvidenceLabels(legacy, (key) => catalog.get(key).buyukluk), legacy);
    const long = structuredClone(base);
    const names = codes.map((code) => 'KURUMSAL-UYGULAMA-MODERNIZASYONU-EKIP-' + code);
    for (const item of long.kanitlar) {
      if (item.kapsam) item.kapsam = item.kapsam.map((code) => names[codes.indexOf(code)] ?? code);
    }
    const positive = slices('geciken').filter(({ olcu }) => catalog.get(olcu.gonderge).olcu.deger > 0);
    const pair = structuredClone(long);
    for (const item of pair.kanitlar) if (item.kapsam) item.kapsam = item.kapsam.map((code) => 'ORTAK-' + code);
    const group = composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: { kartlar: positive.map(({ olcu }, i) => ({ olcu, etiket: String(i) })) } }], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'gosterge_karti', en_cok: 1 }],
      evidencePackage: pair, knownRefs: composition.reportCompositionKnownRefs(pair)
    }).bilesenler[0].veri.kartlar;
    assert.ok(group.length > 1);
    assert.equal(new Set(group.map(({ etiket }) => etiket)).size, group.length);
    const risk = composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: {
      kartlar: [{ etiket: 'Tamamlanan görev', olcu: overdue.olcu }] } }], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'gosterge_karti', en_cok: 1 }],
      evidencePackage: long, knownRefs: composition.reportCompositionKnownRefs(long)
    }).bilesenler[0].veri.kartlar[0];
    assert.equal(risk.olcu.kapsam.kimlik, names[codes.indexOf(overdue.etiket)]);
    assert.equal(risk.etiket, ('Geciken görev · ' + risk.olcu.kapsam.kimlik).slice(0, 59) + '…');
    const ring = assemble(pie(rows('acik'), 'halka'), long).bilesenler[0].veri;
    const note = composition.reportComponentSourceNote({ tur: 'grafik', veri: ring, kaynaklar: [] });
    const reserved = structuredClone(long);
    const alias = ring.seriler[0].noktalar[0].etiket;
    reserved.kanitlar.find((item) => item.tur === 'gorev' && item.proje === codes[3] && !item.kesit_sonrasi_degisti).proje_adi = alias;
    const three = assemble(pie(rows('acik').slice(0, 3), 'cubuk'), reserved).bilesenler[0];
    assert.notEqual(three.veri.seriler[0].noktalar[0].etiket, alias);
    assert.equal(ring.baslik, 'Açık görev');
    assert.equal(new Set(ring.seriler[0].noktalar.map((point) => point.etiket)).size, codes.length);
    for (const [i, point] of ring.seriler[0].noktalar.entries()) {
      assert.ok(point.etiket.length <= 40);
      assert.equal(point.olcu.kapsam.kimlik, names[i]);
      assert.ok(composition.reportChartDescription(ring).includes(names[i]));
      assert.ok(note.includes(point.etiket + ' → ' + names[i]));
    }
    // Geçerli bölüntüler.
    assert.equal(outcome(pie(slices('acik'), 'halka')), 'GECERLI');
    assert.equal(outcome(pie(slices('geciken'))), 'GECERLI');
    assert.equal(outcome(pie([{ etiket: 'Geciken', olcu: snapshot('geciken') }, { etiket: 'Yaklaşan', olcu: snapshot('yaklasan_7_gun') }, { etiket: 'Diğer', olcu: snapshot('acik_diger') }])), 'GECERLI');
    const missingWhole = structuredClone(base);
    missingWhole.kanitlar = missingWhole.kanitlar.filter((item) => item.id !== id('acik', { donem: null }));
    assert.notEqual(outcome(pie(slices('acik')), missingWhole), 'GECERLI');
    const zeroSlice = structuredClone(base);
    const first = measure(zeroSlice, 'acik', { project: codes[0], donem: null });
    measure(zeroSlice, 'acik', { project: codes[1], donem: null }).deger += first.deger;
    first.deger = 0;
    assert.equal(outcome(pie(slices('acik')), zeroSlice), 'GECERLI');
    const incomplete = structuredClone(base);
    incomplete.kanitlar.find((item) => item.id === id('acik', { donem: null })).tamlik = 'partial';
    assert.equal(outcome(pie(['geciken', 'yaklasan_7_gun', 'acik_diger'].map((name) => ({ etiket: name, olcu: snapshot(name) }))), incomplete), 'PAYDA');
    // Bütün ve onun alt kümesi aynı grafikte dilim olamaz.
    assert.equal(outcome(pie([{ etiket: 'Açık', olcu: snapshot('acik') }, { etiket: 'Geciken', olcu: snapshot('geciken') }])), 'PARCA');
    // Eksik proje dilimi bütünü sessizce yeniden oranlamaz.
    assert.equal(outcome(pie(slices('acik', codes.slice(0, 3)))), 'PARCA');
    // Aynı proje iki kez dilim olamaz.
    assert.equal(outcome(pie([...slices('acik', codes.slice(0, 3)), slices('acik', codes.slice(0, 1))[0]].map((point, index) => ({ ...point, etiket: `Dilim ${index + 1}` })))), 'PARCA');
    // Bölüntünün eksik parçası (diğer açık görevler olmadan) pasta olamaz.
    assert.equal(outcome(pie([{ etiket: 'Geciken', olcu: snapshot('geciken') }, { etiket: 'Yaklaşan', olcu: snapshot('yaklasan_7_gun') }])), 'PARCA');
    // Dönem ölçüsü anlık ölçüyle aynı bütünde birleşmez.
    assert.equal(outcome(pie([{ etiket: 'Tamamlanan', olcu: ref(id('tamamlanan', { donem: base.istek.donem })) }, { etiket: 'Geciken', olcu: snapshot('geciken') }])), 'PARCA');
    // Boş dilim sıfır sayılmaz.
    assert.equal(outcome(pie([{ etiket: 'Geciken', olcu: snapshot('geciken') }, { etiket: 'Yaklaşan', olcu: snapshot('yaklasan_7_gun') }, { etiket: 'Diğer', olcu: { tur: 'bos' } }])), 'PARCA');
    // Tek dilim ve tek serili yığın yapı hatasıdır; model boyut seçemez.
    assert.equal(outcome(pie(slices('acik', codes.slice(0, 1)))), 'YAPI');
    assert.equal(outcome(stacked('yigilmis_cubuk', [{ ad: 'Geciken', noktalar: slices('geciken') }])), 'YAPI');
    assert.equal(outcome({ ...pie(slices('acik')), veri: { ...pie(slices('acik')).veri, boyut: 'tam' } }), 'YAPI');
    // Yığında bütün ile parçası katman olamaz; %100 yığın bölüntünün bütün parçalarını ister.
    const fark = (code) => ({ tur: 'fark', eksilen: id('acik', { project: code, donem: null }), cikan: id('geciken', { project: code, donem: null }) });
    assert.equal(outcome(stacked('yigilmis_cubuk', [{ ad: 'Açık', noktalar: slices('acik') }, { ad: 'Geciken', noktalar: slices('geciken') }])), 'PARCA');
    assert.equal(outcome(stacked('yuzde_yigilmis_cubuk', [{ ad: 'Geciken', noktalar: slices('geciken') }, { ad: 'Gecikmeyen', noktalar: codes.map((code) => ({ etiket: code, olcu: fark(code) })) }])), 'GECERLI');
    assert.equal(outcome(stacked('yuzde_yigilmis_yatay_cubuk', [{ ad: 'Geciken', noktalar: [{ etiket: 'Açık', olcu: snapshot('geciken') }] }, { ad: 'Yaklaşan', noktalar: [{ etiket: 'Açık', olcu: snapshot('yaklasan_7_gun') }] }])), 'PARCA');

    const normal = stacked('yigilmis_cubuk', [{ ad: 'Gecikmeyen', noktalar: slices('geciken') },
      { ad: 'Geciken', noktalar: codes.map((code) => ({ etiket: code, olcu: fark(code) })) }]);
    assert.deepEqual(assemble(normal).bilesenler[0].veri.seriler.map(({ ad }) => ad), ['Geciken görev', 'Gecikmeyen açık']);
    const savedStack = structuredClone(assemble(normal).bilesenler[0].veri);
    for (const row of savedStack.seriler) {
      row.noktalar[0].olcu.kapsam.kimlik = 'Geciken görev';
      row.ad = 'Yanlış ad';
    }
    const legends = composition.reportChartEvidenceLabels(savedStack, (key) => catalog.get(key).buyukluk);
    assert.match(legends.seriler[0].ad, /^Geciken görev…/u);
    assert.equal(legends.seriler[1].ad, 'Gecikmeyen açık');
    const teamShown = new Set();
    composition.assembleSectionComponents([normal], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 1 }],
      evidencePackage: teams, knownRefs: composition.reportCompositionKnownRefs(teams), gosterilen: teamShown
    });
    assert.ok(codes.every((project) => teamShown.has(id('acik', { project, donem: null }))));
    assert.ok(others.every((item) => !teamShown.has(item.id)));
    const shown = new Set(composition.reportComponentValueKeys(assemble(normal).bilesenler[0]));
    const result = composition.assembleSectionComponents([normal], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 1 }], evidencePackage: base,
      knownRefs: composition.reportCompositionKnownRefs(base), gosterilen: shown
    });
    assert.equal(result.bilesenler.length, 1, 'Yığın daha önce gösterilmeyen proje toplamlarını ekler.');
    assert.ok(codes.every((project) => shown.has(id('acik', { project, donem: null }))));
    const mixed = structuredClone(base);
    const total = measure(mixed, 'acik', { project: codes[0], donem: null });
    total.veri_ani = new Date(total.veri_ani).toISOString();
    const displayed = new Set();
    composition.assembleSectionComponents([normal], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 1 }], evidencePackage: mixed,
      knownRefs: composition.reportCompositionKnownRefs(mixed), gosterilen: displayed
    });
    assert.ok(displayed.has(total.id));
    const percent = (cizim) => composition.assembleSectionComponents([stacked(cizim, normal.veri.seriler)], {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 1 }], evidencePackage: base,
      knownRefs: composition.reportCompositionKnownRefs(base), gosterilen: shown
    });
    assert.equal(percent('yuzde_yigilmis_yatay_cubuk').bilesenler.length, 1);
    assert.equal(percent('yuzde_yigilmis_cubuk').sorunlar[0].kod, 'TEKRAR');
    assert.equal(percent('yigilmis_yatay_cubuk').sorunlar[0].kod, 'TEKRAR');
    const subset = structuredClone(base);
    const upcoming = slices('geciken').map(({ etiket, olcu }, i) => {
      const source = subset.kanitlar.find((item) => item.id === olcu.gonderge);
      const key = 'E' + (210 + i);
      subset.kanitlar.push({ ...source, id: key, olcu: 'yaklasan_7_gun', deger: 1 });
      return { etiket, olcu: ref(key) };
    });
    const layers = [{ ad: 'Geciken', noktalar: slices('geciken') }, { ad: 'Yaklaşan', noktalar: upcoming }];
    assert.equal(outcome(stacked('yigilmis_cubuk', layers), subset), 'GECERLI');
    assert.equal(outcome(stacked('yuzde_yigilmis_cubuk', layers), subset), 'PARCA');
    const exactSum = structuredClone(subset);
    for (const [i, project] of codes.entries()) {
      const overdue = measure(exactSum, 'geciken', { project, donem: null }).deger;
      measure(exactSum, 'acik', { project, donem: null }).deger = overdue + (i ? 2 : 1);
    }
    const stackContext = {
      bolum: { kimlik: 'riskler', rol: 'riskler', kaynak_izni: null }, izinli: [{ tur: 'grafik', en_cok: 1 }, { tur: 'gosterge_karti', en_cok: 1 }],
      evidencePackage: exactSum, knownRefs: composition.reportCompositionKnownRefs(exactSum), gosterilen: new Set()
    };
    const stack = composition.assembleSectionComponents([stacked('yigilmis_cubuk', layers)], stackContext);
    assert.equal(stack.bilesenler.length, 1);
    const openCard = (project) => composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: {
      kartlar: [{ etiket: 'Açık', olcu: ref(id('acik', { project, donem: null })) }] } }], stackContext);
    assert.equal(openCard(codes[0]).sorunlar[0]?.kod, 'TEKRAR');
    assert.equal(openCard(codes[1]).bilesenler.length, 1);
    const coverage = structuredClone(subset);
    coverage.kanitlar.find((item) => item.id === 'E210').kayit_kapsami = 'partial';
    assert.equal(outcome(stacked('yigilmis_cubuk', layers), coverage), 'PARCA');
    for (const item of coverage.kanitlar) if (item.tur === 'olcu') item.kayit_kapsami = 'partial';
    assert.equal(outcome(stacked('yigilmis_cubuk', layers), coverage), 'GECERLI');
    // Sıfır bütün ve kısmi görünürlük payda sorunudur.
    const zero = structuredClone(base);
    for (const item of zero.kanitlar) if (item.tur === 'olcu' && item.olcu === 'geciken' && !item.donem) item.deger = 0;
    assert.equal(outcome(pie(slices('geciken')), zero), 'PAYDA');
    for (const item of zero.kanitlar) if (item.olcu === 'acik' && !item.donem) item.deger = 0;
    assert.equal(outcome(normal, zero), 'UYGUNLUK');
    zero.kanitlar.find((item) => item.id === id('acik', { project: codes[0], donem: null })).deger = 1;
    assert.equal(outcome(normal, zero), 'GECERLI');
    const partial = structuredClone(base);
    partial.kanitlar.find((item) => item.id === id('acik', { project: codes[0], donem: null })).tamlik = 'partial';
    assert.equal(outcome(pie(slices('acik'), 'halka'), partial), 'PAYDA');
    // Toplamı bütünle uyuşmayan kırılım reddedilir (sunucu kaydı değiştirilmiş olsa bile).
    const mismatch = structuredClone(base);
    mismatch.kanitlar.find((item) => item.id === id('acik', { project: codes[1], donem: null })).deger += 1;
    assert.equal(outcome(pie(slices('acik'), 'halka'), mismatch), 'PARCA');
  });
});

test('gösterge kartları: karşılaştırma yalnızca aynı ölçünün önceki dönemiyle kurulur; değişim yönü renkle yorumlanmaz', async () => {
  await withMonthly(studioGateway(), async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const pkg = findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage;
    const current = measure(pkg, 'tamamlanan', { donem: pkg.istek.donem }).id;
    const previous = measure(pkg, 'tamamlanan', { donem: pkg.istek.karsilastirma_donemi }).id;
    const card = (kartlar) => composition.assembleSectionComponents([{ tur: 'gosterge_karti', veri: { kartlar } }], {
      bolum: { kimlik: 'one_cikan_gelismeler', rol: 'one_cikan_gelismeler', kaynak_izni: null }, izinli: [{ tur: 'gosterge_karti', en_cok: 1 }],
      evidencePackage: pkg, knownRefs: composition.reportCompositionKnownRefs(pkg)
    });
    const valid = card([{ etiket: 'Tamamlanan görev', olcu: ref(current), onceki: ref(previous) }]);
    assert.deepEqual(valid.sorunlar, []);
    const [entry] = valid.bilesenler[0].veri.kartlar;
    const partial = new Set(entry.olcu.kanitlar);
    assert.doesNotMatch(composition.reportMeasureChangeText(entry.olcu, entry.onceki, partial), /%|sıfır/u);
    const custom = { ...entry.onceki, donem: { baslangic: '2026-08-03', bitis: '2026-08-09' } };
    assert.match(composition.reportMeasureChangeText(entry.olcu, custom), /^3–9 Ağustos 2026: 14/u);
    const foreign = structuredClone(pkg);
    foreign.kanitlar.find((item) => item.id === previous).ekip = 'B';
    assert.equal(composition.reportServerShownValues(foreign).has(previous), false);
    const pkgPartial = structuredClone(pkg);
    pkgPartial.kanitlar.find((item) => partial.has(item.id)).tamlik = 'partial';
    assert.equal(composition.reportServerShownValues(pkgPartial).has(entry.onceki.kanitlar[0]), false);
    assert.equal(composition.reportMeasureChangeText(entry.olcu, entry.onceki), '1–31 Ekim 2026: 14 · artış +8 (+%57,1)');
    const adjacent = { ...entry.onceki, donem: { ...entry.onceki.donem, baslangic: '2026-10-02' } };
    assert.match(composition.reportMeasureChangeText(entry.olcu, adjacent), /^2–31 Ekim 2026: 14/u);
    const incorrect = { etiket: 'Geciken görev', olcu: ref(current), onceki: ref(previous) };
    assert.equal(card([incorrect]).bilesenler[0].veri.kartlar[0].etiket, 'Tamamlanan görev');
    assert.equal(card([{ ...incorrect, onceki: { tur: 'bos' } }]).sorunlar[0].kod, 'OLCU');
    assert.equal(card([{ etiket: 'A', olcu: ref(current) }, { etiket: 'B', olcu: ref(current) }]).sorunlar[0].kod, 'TEKRAR');
    partial.add(previous);
    assert.match(composition.reportMeasureChangeText({ ...entry.olcu, deger: 14 }, entry.onceki, partial), /görünür görev sayısı değişmedi/u);
    const note = composition.reportComponentSourceNote(valid.bilesenler[0], partial);
    for (const label of ['Kasım', 'Ekim']) assert.ok(note.includes(label));
    // Önceki değer, karşılaştırma döneminin aynı ölçüsü olmalıdır.
    assert.equal(card([{ etiket: 'Tamamlanan görev', olcu: ref(current), onceki: ref(current) }]).sorunlar[0].kod, 'OLCU');
    assert.equal(card([{ etiket: 'Tamamlanan görev', olcu: ref(previous), onceki: ref(current) }]).sorunlar[0].kod, 'OLCU');
    const prior = pkg.kanitlar.find((item) => item.id === previous);
    prior.kapsam = [...prior.kapsam, 'P99'];
    assert.deepEqual(card([incorrect]).sorunlar, []);
    prior.ekip = 'Başka ekip';
    assert.equal(card([incorrect]).sorunlar[0].kod, 'OLCU');
    assert.equal(card([{ etiket: 'Açık görev', olcu: ref(measure(pkg, 'acik', { donem: null }).id), onceki: ref(previous) }]).sorunlar[0].kod, 'OLCU');
  });
  const value = (deger) => ({ tur: 'deger', deger, birim: 'adet' });
  for (const delta of [-1, 1]) {
    assert.match(composition.reportMeasureChangeText(value(2000 + delta), value(2000)), delta < 0 ? /−%0,1\)/u : /[+]%0,1\)/u);
    assert.match(composition.reportMeasureChangeText(value(2500 + delta), value(2500)), /%0,1’den az/u);
  }
  assert.equal(composition.reportMeasureChangeText(value(3), value(0)), 'Önceki dönem 0 · artış +3 (önceki dönem sıfır olduğundan oransal değişim hesaplanmaz)');
  assert.equal(composition.reportMeasureChangeText(value(4), value(4)), 'Önceki dönem 4 · değişim yok');
  assert.equal(composition.reportMeasureChangeText(value(2), value(8)), 'Önceki dönem 8 · azalış −6 (−%75)');
  assert.equal(composition.reportMeasureChangeText(value(2), { tur: 'bos' }), 'Önceki dönem: veri yok');
});

test('grafik yerleşimi: otomatik boyut seyrek grafiği kompakt, yoğun grafiği tam genişlik seçer; yönetici seçimi önceliklidir', () => {
  const chart = (cizim, labels, series = 1, extra = {}) => ({ baslik: 'Grafik', cizim, birim: 'adet', ...extra,
    seriler: Array.from({ length: series }, (_, s) => ({ ad: `Seri ${s + 1}`, noktalar: labels.map((etiket) => ({ etiket, olcu: { tur: 'deger', deger: 1 } })) })) });
  const layout = (...args) => composition.reportChartLayout(chart(...args));
  assert.deepEqual(layout('cubuk', ['A', 'B']), { boyut: 'kompakt', otomatik: true, genislik: 0.55, yukseklik: 2160000 });
  assert.equal(layout('cubuk', ['A', 'B', 'C', 'D']).boyut, 'standart');
  assert.equal(layout('cubuk', ['A', 'B', 'C', 'D'], 2).boyut, 'tam');
  assert.equal(layout('cizgi', Array.from({ length: 12 }, (_, i) => `Ay ${i + 1}`)).boyut, 'tam');
  assert.equal(layout('yatay_cubuk', ['Kısa', 'Ad']).boyut, 'standart');
  assert.equal(layout('yatay_cubuk', ['Çok uzun bir proje adı örneği burada']).boyut, 'tam');
  assert.equal(layout('pasta', ['A', 'B', 'C']).boyut, 'standart', 'ad, sayı ve pay göstergede tek satıra sığar');
  assert.equal(layout('cubuk', ['A', 'B'], 1, { boyut: 'tam' }).boyut, 'tam');
  assert.equal(layout('cubuk', ['A', 'B'], 1, { boyut: 'tam' }).otomatik, false);
  assert.equal(layout('cubuk', Array.from({ length: 10 }, (_, i) => `K${i}`), 1, { boyut: 'kompakt' }).genislik, 0.55);
});

test('paylar yuvarlanır ama değerler yeniden ölçeklenmez; sapma ve bilinmeyen toplam açıkça bildirilir', () => {
  const point = (etiket, deger) => ({ etiket, olcu: deger === null ? { tur: 'bos' } : { tur: 'deger', deger, birim: 'adet' } });
  const stack = { baslik: 'Dağılım', cizim: 'yigilmis_cubuk', seriler: [{ ad: 'X', noktalar: [point('P', 1)] }, { ad: 'Y', noktalar: [point('P', 2)] }] };
  stack.seriler[1].noktalar[0].olcu.kanitlar = ['E2'];
  assert.match(composition.reportChartDescription(stack), /ara toplamı 3/u);
  assert.doesNotMatch(composition.reportChartDescription(stack), /%/u);
  assert.match(composition.reportChartDescription({ ...stack, cizim: 'yuzde_yigilmis_cubuk' }), /%33,3/u);
  assert.doesNotMatch(composition.reportChartDescription(stack, new Set(['E2'])), /%/u);
  const [thirds] = composition.reportChartShares({ cizim: 'pasta', seriler: [{ ad: 'Açık', noktalar: [point('A', 1), point('B', 1), point('C', 1)] }] });
  assert.equal(thirds.toplam, 3);
  assert.deepEqual(thirds.parcalar.map((part) => [part.deger, part.pay]), [[1, 33.3], [1, 33.3], [1, 33.3]]);
  assert.equal(thirds.sapma, true);
  assert.equal(composition.formatReportShare({ pay: 0, deger: 0 }), '%0');
  assert.match(composition.reportChartDescription({ cizim: 'halka', seriler: [{ ad: 'Açık', noktalar: [point('A', 1), point('B', 1000), point('C', 1000)] }] }), /A %0,1’den az/u);
  const [unknown] = composition.reportChartShares({ cizim: 'halka', seriler: [{ ad: 'Açık', noktalar: [point('A', 2), point('B', null)] }] });
  assert.equal(unknown.toplam, null);
  assert.deepEqual(unknown.parcalar.map((part) => part.pay), [null, null]);
  const [empty] = composition.reportChartShares({ cizim: 'yuzde_yigilmis_cubuk', seriler: [{ ad: 'X', noktalar: [point('P', 0)] }, { ad: 'Y', noktalar: [point('P', 0)] }] });
  assert.equal(empty.toplam, 0);
  assert.deepEqual(empty.parcalar.map((part) => part.pay), [null, null]);
  assert.equal(composition.reportChartShares({ cizim: 'cubuk', seriler: [] }), null);
});

test('uzun dönem sözcük bütçesi: aylık ve en az 15 günlük özel dönem uzun bütçeyi, haftalık ve kısa özel dönem standart bütçeyi kullanır', async () => {
  const custom = (baslangic, bitis) => ({ rapor_turu: 'ozel', donem: { baslangic, bitis } });
  assert.equal(REPORT_LONG_PERIOD_MIN_DAYS, 15);
  assert.equal(isLongReportPeriod({ rapor_turu: 'aylik' }), true);
  assert.equal(isLongReportPeriod({ rapor_turu: 'haftalik' }), false);
  assert.equal(isLongReportPeriod(custom('2026-11-01', '2026-11-14')), false);
  assert.equal(isLongReportPeriod(custom('2026-11-01', '2026-11-15')), true);
  const sums = async (ayrinti) => {
    const gateway = studioGateway();
    await withMonthly(gateway, async ({ deps }) => { await generate(deps, monthlyTeamReportConfig({ ayrinti, bilesenler: COMPONENTS })); });
    const plan = planOf(gateway.calls[0].messages);
    return [0, 1].map((side) => plan.bolumler.reduce((sum, section) => sum + section.sozcuk_araligi[side], 0));
  };
  const [standardMin, standardMax] = await sums('standart');
  assert.ok(standardMin >= 1500 && standardMax <= 2550, `aylık standart ${standardMin}–${standardMax}`);
  const [fullMin, fullMax] = await sums('kapsamli');
  assert.ok(fullMin >= 2500 && fullMax <= 3250, `aylık kapsamlı ${fullMin}–${fullMax}`);
});

test('kıyas betiği: aylık senaryo yalnızca koşu ve oynatmada seçilebilir, bilinmeyen senaryo reddedilir', () => {
  const run = (...args) => spawnSync(process.execPath, [KIYAS_BETIGI, ...args], { encoding: 'utf8', timeout: 30000 });
  for (const mode of ['kosu', 'oynat']) {
    const accepted = run(mode, '--senaryo', 'aylik');
    assert.equal(accepted.status, 1);
    assert.match(accepted.stderr, /--kayit <dizin> gerekli/u);
  }
  const unknown = run('kosu', '--kayit', '/tmp/kullanilmayan-kayit', '--senaryo', 'yillik');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /--senaryo haftalik\|aylik yalnızca koşu ve oynatmada/u);
  const wrongMode = run('taban', '--kayit', '/tmp/kullanilmayan-kayit', '--senaryo', 'aylik');
  assert.equal(wrongMode.status, 2);
  assert.match(wrongMode.stderr, /yalnızca koşu ve oynatmada/u);
});

test('bileşensiz kanıtın yuvarlaması ile sunumun simetrik yuvarlaması ayrıdır', async () => {
  const { roundPercent } = await import('../src/domain/ai/report/reportRequest.js');
  assert.equal(roundPercent(201, 400), 50.2);
  assert.equal(composition.displayPercent(201, 400), 50.3);
  for (const total of [null, undefined, 0]) assert.equal(composition.displayPercent(1, total), null);
});

test('pay uçları, yarım basamak ve kısmi dönem değişimleri gerçek sayımlara bağlıdır', () => {
  const value = (deger) => ({ tur: 'deger', deger, birim: 'adet', kanitlar: ['E1'] });
  const shares = (...values) => composition.reportChartShares({ cizim: 'halka', seriler: [{ ad: 'Sayı', noktalar:
    values.map((n, i) => ({ etiket: String(i), olcu: value(n) })) }] })[0].parcalar.map(composition.formatReportShare);
  assert.deepEqual(shares(0, 1, 2499), ['%0', '%0,1’den az', '%99,9’dan fazla']);
  assert.deepEqual(shares(0, 2500), ['%0', '%100']);
  assert.deepEqual(shares(203, 99, 98), ['%50,8', '%24,8', '%24,5']);
  assert.deepEqual(shares(1, 15), ['%6,3', '%93,8']);
  assert.match(composition.reportMeasureChangeText(value(15), value(16)), /−%6,3/u);
  assert.match(composition.reportMeasureChangeText(value(22), value(32)), /−%31,3/u);
  assert.match(composition.reportMeasureChangeText(value(15), value(16)), /−%6,3/u);
  assert.match(composition.reportMeasureChangeText(value(199), value(400)), /−%50,3/u);
  assert.match(composition.reportMeasureChangeText(value(601), value(400)), /[+]%50,3/u);
  assert.match(composition.reportMeasureChangeText(value(17), value(16)), /[+]%6,3/u);
  const partial = composition.reportMeasureChangeText(value(3), value(0), new Set(['E1']));
  assert.match(partial, /kısmi görünürlük/u);
  assert.doesNotMatch(partial, /artış|azalış|sıfır/u);
});

test('görsel ek ölçüler katalogdaki gecikme payını ve bölüm odağındaki not dayanaklarını düşürmez', async () => {
  const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
  const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
  const { style } = await loadStudioAssets();
  await withMonthly(studioGateway(), async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ ayrinti: 'kapsamli', karsilastirma: 'yok', bilesenler: COMPONENTS }));
    const pkg = structuredClone(findStudioDraft(view.kimlik, MONTHLY_TEAM_LEADER, deps.now().getTime()).entry.evidencePackage);
    const core = pkg.kanitlar.filter((item) => item.tur === 'olcu' && item.kapsam.length > 1 && item.olcu !== 'acik_diger').slice(0, 6);
    const extra = measure(pkg, 'acik_diger');
    const project = measure(pkg, 'tamamlanan', { project: L.is_akislari[0].proje_kodu });
    const rows = Array.from({ length: 53 }, (_, i) => ({ ...project, id: 'E' + (300 + i), kapsam: ['P' + i] }));
    const catalog = editing.reportMeasureCatalog({ ...pkg, kanitlar: [...core, ...rows, extra] });
    assert.equal(catalog.length, 60);
    assert.equal(catalog.at(-1).buyukluk, 'gecikme_payi');
    const tasks = pkg.kanitlar.filter((item) => item.tur === 'gorev').slice(0, 38);
    const notes = tasks.slice(-16).map((task, i) => ({ id: 'E' + (400 + i), tur: 'not', gorev: task.gorev, metin: 'İş izleniyor.' }));
    pkg.kanitlar = [...core, ...tasks, ...notes, extra];
    const focus = buildReportSectionPlan(pkg, style).bolumler.find((item) => item.kimlik === 'faaliyetler').odak_kanitlar;
    assert.equal(tasks.filter((task) => focus.includes(task.id)).length, 38);
    assert.equal(notes.filter((note) => focus.includes(note.id)).length, 16);
    assert.ok(!focus.includes(extra.id));
    pkg.kanitlar = tasks.slice(0, 12).map((item) => ({ ...item, durum: 'acik', donemde_hareketli: false, donemde_tamamlandi: false }));
    pkg.turetilmis = [];
    const plan = buildReportSectionPlan(pkg, style);
    const brief = plan.bolumler.find((item) => item.kimlik === 'one_cikan_gelismeler');
    assert.deepEqual(brief.odak_kanitlar, []);
    assert.deepEqual(brief.paragraf_araligi, [1, 1]);
    assert.ok(brief.sozcuk_araligi[1] <= 40);
    const supported = buildReportSectionPlan(pkg, style, { kaynakKimlikleri: ['Y1'] });
    assert.match(brief.yonerge, /aktarılacak bir gelişme ya da kayıt yok/u);
    assert.doesNotMatch(supported.bolumler.find((item) => item.kimlik === brief.kimlik).yonerge, /aktarılacak bir gelişme ya da kayıt yok/u);
    assert.ok(supported.bolumler.find((item) => item.kimlik === brief.kimlik).sozcuk_araligi[1] > 40);
    assert.ok(plan.bolumler.reduce((n, item) => n + item.sozcuk_araligi[0], 0) >= 2500);
  });
});

test('Stüdyo proje serilerini eski istemcinin kategori dizisinden ayrı iletir', async () => {
  const projects = L.is_akislari.slice(0, 3).map((stream) => stream.proje_kodu);
  const gateway = studioGateway(({ messages }) => {
    const draft = JSON.parse(writerResponseFor(messages));
    const pkg = evidenceOf(messages);
    const satirlar = ['acik', 'geciken'].map((name) => {
      const kanitlar = projects.map((project) => measure(pkg, name, { project, donem: null }).id);
      return { hucreler: [{ tur: 'metin', metin: name === 'acik' ? 'Açık' : 'Geciken' }, ...kanitlar.map(ref)], kanitlar };
    });
    const sutunlar = [{ kimlik: 'gosterge', tur: 'metin', baslik: 'Gösterge' }, ...['Altyapı', 'Portal', 'Veri'].map((baslik, i) =>
      ({ kimlik: 'proje' + i, tur: 'olcu', baslik, birim: 'adet' }))];
    draft.bolumler.find((part) => part.kimlik === 'faaliyetler').bilesenler = [
      { tur: 'tablo', veri: { baslik: 'Proje durumu', sutunlar, satirlar } }
    ];
    return { text: JSON.stringify(draft) };
  });
  await withMonthly(gateway, async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const table = view.duzen.taslakBilesenleri.find((item) => item.bilesen.tur === 'tablo');
    assert.ok(table, JSON.stringify(componentIssues(view)));
    assert.ok(table.donusumEtiketleri == null || Array.isArray(table.donusumEtiketleri));
    assert.deepEqual(table.donusumSerileri, projects);
    assert.ok(table.donusumler.some((choice) => choice.cizim === 'cubuk' && choice.uygun));
    assert.equal(table.seriliDonusumler, undefined);
  });
  const seed = monthlyTeamReportSeed();
  seed.projects[1].ProjectName = projects[0];
  await withStudioStack({ sicil: MONTHLY_TEAM_LEADER, seed, gateway, now: MONTHLY_TEAM_NOW }, async ({ deps }) => {
    const view = await generate(deps, monthlyTeamReportConfig({ bilesenler: COMPONENTS }));
    const table = view.duzen.taslakBilesenleri.find((item) => item.bilesen.tur === 'tablo');
    assert.ok(table, JSON.stringify(componentIssues(view)));
    assert.notEqual(table.donusumSerileri[0], projects[0]);
    assert.ok(table.seriliDonusumler.some((choice) => choice.cizim === 'cubuk' && choice.uygun));
    assert.ok(table.donusumler.every((choice) => choice.tur !== 'grafik' || !choice.uygun));
    assert.match(table.donusumler.find((choice) => choice.cizim === 'cubuk').neden, /yenileyin/u);
  });
});
