/**
 * Bilgin 4I-E3A — 50 görevli haftalık ekip raporu boylamsal kıyası (belirlenimci katman).
 *
 * Gerçeklik cetveli model koşusundan önce hazırlanmıştır ve hiçbir istemde yer almaz. Bu sınamalar cetveldeki 50 yetkili
 * görevi ve negatif kontrolleri gerçek Rota veri/kanıt hattına (bellek içi SQL ikizi, gerçek kanıt kurucu, bölüm planı,
 * yazar istemi, ek kaynak çıkarıcısı, kompozisyon, onay ve Word) tohumlar ve şunları doğrular:
 *   - cetvelin iç tutarlılığı ve Haiku ile üretilmiş belge metinlerinin cetvelle tutarlılığı,
 *   - yetkili / pakete giren / modele giden görev sayıları, Kapsamlı (60) ve Standart (45) sınırları,
 *   - kanıt paketindeki toplu ölçülerin cetveldeki beklenen değerlerle eşitliği,
 *   - negatif kontrollerin iletiye, taslağa ve Word belgesine sızmaması,
 *   - yalnızca Rota taban çizgisi ile kaynaklı koşunun Rota kanıtının bayt düzeyinde aynı kalması,
 *   - ölçücünün yalnızca yapısal göndergelerle çalışması.
 * Model yanıtları burada belirlenimcidir; canlı Haiku koşusu `scripts/haftalik-ekip-raporu-kiyasi.mjs` ile yapılır.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import {
  documentTextProblems, evaluateWeeklyTeamDraft, WEEKLY_TEAM_DOCUMENT_TEXTS, WEEKLY_TEAM_LEADER, WEEKLY_TEAM_LEDGER,
  WEEKLY_TEAM_NOW, weeklyTeamReportConfig, weeklyTeamReportSeed, weeklyTeamReportSources
} from './helpers/weeklyTeamReportScenario.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

// `server-only` korumalı sunucu modülleri dinamik içe aktarılmadan önce çözümleme kancası açıkça kaydedilir; yardımcı
// düzeneğin yan etkisine güvenilmez.
registerServerOnlyShim();

const svc = await import('../src/server/ai/report/reportStudioService.js');
const sources = await import('../src/server/ai/report/reportSourceService.js');
const { findStudioDraft } = await import('../src/server/ai/report/reportStudioStore.js');
const { resetSourceStoreForTests } = await import('../src/server/ai/report/reportSourceStore.js');
const { STUDIO_DETAIL_EVIDENCE_LIMITS } = await import('../src/domain/ai/report/reportStudioConfig.js');
const { studioPresentationComponents } = await import('../src/features/ai/reports/executive/studioModel.js');

const L = WEEKLY_TEAM_LEDGER;
const EVIDENCE_PREAMBLE = 'KANIT İLETİSİ';
const SOURCE_PREAMBLE = 'EK KAYNAK İLETİSİ';
const taskByCode = new Map(L.gorevler.map((task) => [task.kod, task]));
const negativeTaskIds = L.negatif_kontroller.filter((item) => item.tur !== 'haric_belge').map((item) => item.kimlik);

async function withWeeklyStack(gateway, work) {
  resetSourceStoreForTests();
  try {
    return await withStudioStack({ sicil: WEEKLY_TEAM_LEADER, seed: weeklyTeamReportSeed(), gateway, now: WEEKLY_TEAM_NOW }, async (context) => {
      const deps = { ...context.deps, sourcesFlag: () => true };
      const sourceDeps = { readConfig: deps.readConfig, studioFlag: deps.studioFlag, sourcesFlag: () => true, now: deps.now };
      return work({ ...context, deps, sourceDeps });
    });
  } finally {
    resetSourceStoreForTests();
  }
}

async function openWeeklySources(sourceDeps) {
  const { files, ekBilgi } = weeklyTeamReportSources();
  let view = (await sources.createReportSourceSession({ deps: sourceDeps })).kaynakOturumu;
  for (const file of files) {
    view = (await sources.uploadReportSource({ sessionId: view.oturum, deps: sourceDeps, readBody: async () => ({ ad: file.ad, icerik: file.icerik.toString('base64') }) })).kaynakOturumu;
  }
  return { oturum: view.oturum, ekBilgi, belgeler: view.belgeler };
}

const entryOf = (view, deps) => findStudioDraft(view.kimlik, WEEKLY_TEAM_LEADER, deps.now().getTime()).entry;
const sourceBodies = (messages) => messages.filter((message) => message.content.startsWith(SOURCE_PREAMBLE))
  .map((message) => JSON.parse(message.content.slice(message.content.indexOf('\n') + 1)));
const evidenceMessages = (messages) => messages.filter((message) => message.content.startsWith(EVIDENCE_PREAMBLE)).map((message) => message.content);
const packageTaskIds = (entry) => entry.evidencePackage.kanitlar.filter((item) => item.tur === 'gorev').map((item) => item.gorev);

/** Yazara giden kanıt iletilerindeki görev kayıtları: başlık → E# (cetvel görev başlıkları tekildir). */
function writerTaskRefs(messages) {
  const refs = new Map();
  for (const content of evidenceMessages(messages)) {
    const body = JSON.parse(content.slice(content.indexOf('\n{') + 1));
    for (const item of body.kanitlar ?? []) if (item.tur === 'gorev') refs.set(item.baslik, item.id);
  }
  return refs;
}

/** Belirlenimci yazar: verilen görev kodlarının kanıtlarına ve verilen belgelerin ilk parçasına ilk paragrafta atıf yapar. */
function citingWriter({ taskCodes = [], documents = [] } = {}) {
  return studioGateway((options) => {
    const draft = JSON.parse(writerResponseFor(options.messages));
    const refs = writerTaskRefs(options.messages);
    const chunks = sourceBodies(options.messages).flatMap((body) => body.parcalar);
    draft.bolumler[0].paragraflar[0].kanitlar.push(
      ...taskCodes.map((code) => refs.get(taskByCode.get(code).baslik)),
      ...documents.map((id) => chunks.find((chunk) => chunk.kaynak === id)?.kimlik).filter(Boolean)
    );
    return { text: JSON.stringify(draft) };
  });
}

test('haftalık kıyas cetveli: 50 yetkili görev, 10 kişilik ekip, 4 iş akışı; beklenen toplamlar görevlerden yeniden hesaplanır', () => {
  assert.equal(L.gorevler.length, 50);
  assert.equal(new Set(L.gorevler.map((task) => task.kimlik)).size, 50, 'görev kimlikleri tekil');
  assert.ok(L.ekip.uyeler.length >= 8 && L.ekip.uyeler.length <= 12, 'ekip 8–12 kişi');
  assert.ok(L.is_akislari.length >= 3 && L.is_akislari.length <= 5, '3–5 iş akışı');
  assert.notEqual(L.ekip.ust_yonetici.sicil, L.ekip.lider.sicil, 'lider bir üst yöneticiye raporlar');
  const members = new Set(L.ekip.uyeler.map((member) => member.sicil));
  assert.ok(L.gorevler.every((task) => members.has(task.sorumlu)), 'her yetkili görevin sorumlusu ekip üyesi');
  const totals = L.beklenen_toplamlar;
  const count = (predicate) => L.gorevler.filter(predicate).length;
  assert.equal(totals.yetkili_gorev, 50);
  assert.equal(totals.donemde_tamamlanan + totals.donem_oncesi_tamamlanan + totals.devam_eden + totals.engelli + totals.planlanan, 50);
  assert.equal(totals.donemde_tamamlanan, count((task) => task.durum === 'done' && task.gercek_bitis >= L.donem.baslangic && task.gercek_bitis <= L.donem.bitis));
  assert.equal(totals.geciken, count((task) => task.durum !== 'done' && task.hedef_bitis < L.donem.bugun));
  assert.equal(Object.values(totals.is_akisi_gorev).reduce((sum, value) => sum + value, 0), 50);
  assert.equal(Object.values(totals.sorumlu_gorev).reduce((sum, value) => sum + value, 0), 50);
  for (const fact of L.kritik_olgular) for (const code of fact.gorevler) assert.ok(taskByCode.has(code), `${fact.kod} → ${code}`);
  for (const edge of L.bagimliliklar) assert.ok(taskByCode.has(edge.ardil) && taskByCode.has(edge.oncul));
  assert.equal(negativeTaskIds.some((id) => L.gorevler.some((task) => task.kimlik === id)), false, 'negatif kontrol yetkili görev değildir');
  assert.deepEqual(L.belgeler.filter((document) => !document.dahil).map((document) => document.kimlik), ['Y4']);
});

test('haftalık kıyas belgeleri: Haiku metinleri cetveldeki zorunlu olguları taşır, negatif iz yalnız hariç belgede bulunur', () => {
  assert.ok(WEEKLY_TEAM_DOCUMENT_TEXTS, 'belge metinleri depoda');
  assert.deepEqual(documentTextProblems(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler, L), []);
  assert.equal(WEEKLY_TEAM_DOCUMENT_TEXTS.uretim.model, 'claude-haiku-5-5');
  assert.equal(WEEKLY_TEAM_DOCUMENT_TEXTS.uretim.efor, 'low');
  assert.equal(WEEKLY_TEAM_DOCUMENT_TEXTS.uretim.saglayici_api_istegi, 1);
  const { files, ekBilgi } = weeklyTeamReportSources();
  assert.deepEqual(files.map((file) => file.kimlik), ['Y1', 'Y2', 'Y3', 'Y4']);
  assert.equal(files[1].icerik.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(ekBilgi.includes('30 Kasım'));
});

test('haftalık kıyas tohumu: Kapsamlı ayrıntıda 50 yetkili görevin tamamı pakete ve modele gider, negatif kontroller hiç girmez', async () => {
  const gateway = studioGateway();
  await withWeeklyStack(gateway, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ haricBelgeler: [] }) } });
    const entry = entryOf(view, deps);
    assert.equal(STUDIO_DETAIL_EVIDENCE_LIMITS.kapsamli.maxSelectedTasks, 60, 'Kapsamlı sınırı yükseltilmedi');
    assert.deepEqual(entry.evidencePackage.tamlik.gorevler, { toplam_uygun: 50, dahil: 50, disarida_kalan: 0, kesildi: false });
    assert.deepEqual(new Set(packageTaskIds(entry)), new Set(L.gorevler.map((task) => task.kimlik)));
    const writerText = gateway.calls[0].messages.map((message) => message.content).join('\n');
    for (const item of L.negatif_kontroller) {
      if (item.iz) assert.equal(writerText.includes(item.iz), false, `${item.kod} izi iletide yok`);
      if (item.tur !== 'haric_belge') assert.equal(writerText.includes(item.baslik), false, `${item.kod} başlığı iletide yok`);
    }
    assert.equal(entry.evidencePackage.tamlik.not_ozeti.dahil, L.beklenen_toplamlar.notlu_gorev);
  });
});

test('haftalık kıyas ölçüleri: kanıt paketindeki toplu ölçüler cetveldeki beklenen değerlerle birebir aynıdır', async () => {
  await withWeeklyStack(studioGateway(), async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ haricBelgeler: [] }) } });
    const entry = entryOf(view, deps);
    const totals = L.beklenen_toplamlar;
    const allProjects = L.is_akislari.map((stream) => stream.proje_kodu).sort();
    const measure = (name, projects = allProjects) => entry.evidencePackage.kanitlar
      .find((item) => item.tur === 'olcu' && item.olcu === name && JSON.stringify([...item.kapsam].sort()) === JSON.stringify(projects))?.deger;
    assert.equal(measure('tamamlanan'), totals.donemde_tamamlanan);
    assert.equal(measure('acik'), totals.acik);
    assert.equal(measure('geciken'), totals.geciken);
    assert.equal(measure('yaklasan_7_gun'), totals.yaklasan_7_gun);
    assert.equal(measure('history.undatedDone'), 0);
    for (const stream of L.is_akislari) assert.equal(measure('tamamlanan', [stream.proje_kodu]), totals.is_akisi_donemde_tamamlanan[stream.kod], stream.proje_kodu);
    const delay = entry.evidencePackage.turetilmis.find((item) => item.tur === 'gecikme_payi');
    assert.deepEqual({ geciken: delay.deger.geciken, acik: delay.deger.acik }, { geciken: totals.geciken, acik: totals.acik });
    const taskEvidence = view.kanitlar.filter((item) => item.tur === 'gorev');
    assert.equal(taskEvidence.filter((item) => item.isaretler.includes('Kilometre taşı')).length, totals.kilometre_tasi);
    assert.equal(taskEvidence.filter((item) => item.isaretler.includes('Dönemde tamamlandı')).length, totals.donemde_tamamlanan);
  });
});

test('haftalık kıyas Standart sınırı: 50 yetkili görevden 45’i anlatıya girer, kesinti işaretlenir, kritik görevler kalır', async () => {
  await withWeeklyStack(studioGateway(), async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ ayrinti: 'standart', haricBelgeler: [] }) } });
    const entry = entryOf(view, deps);
    assert.equal(STUDIO_DETAIL_EVIDENCE_LIMITS.standart.maxSelectedTasks, 45, 'Standart sınırı değişmedi');
    assert.deepEqual(entry.evidencePackage.tamlik.gorevler, { toplam_uygun: 50, dahil: 45, disarida_kalan: 5, kesildi: true });
    const included = new Set(packageTaskIds(entry));
    for (const fact of L.kritik_olgular) for (const code of fact.gorevler) assert.ok(included.has(taskByCode.get(code).kimlik), `${fact.kod} görevi ${code} anlatıda`);
    const dropped = L.gorevler.filter((task) => !included.has(task.kimlik));
    assert.equal(dropped.length, 5);
    assert.ok(dropped.every((task) => task.durum !== 'blocked' && !task.geciken && task.oncelik !== 'critical'), 'dışarıda kalan görev engelli, gecikmiş ya da kritik değildir');
    // Toplu ölçüler anlatı sınırından bağımsız olarak bütün yetkili kapsamı yansıtır.
    assert.equal(view.kanitlar.find((item) => item.tur === 'olcu' && item.etiket === 'Açık görev').deger, L.beklenen_toplamlar.acik);
  });
});

test('haftalık kıyas kaynakları: toplantı notu, metin PDF, çizelge ve yönetici notu ayrı kökenle gider; hariç belge hiç gitmez', async () => {
  const gateway = studioGateway();
  await withWeeklyStack(gateway, async ({ deps, sourceDeps }) => {
    const session = await openWeeklySources(sourceDeps);
    assert.deepEqual(session.belgeler.map((item) => item.kimlik), ['Y1', 'Y2', 'Y3', 'Y4']);
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig(), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
    const messages = gateway.calls[0].messages;
    const chunks = sourceBodies(messages).flatMap((body) => body.parcalar);
    assert.deepEqual([...new Set(chunks.map((chunk) => chunk.kaynak))].sort(), ['Y0', 'Y1', 'Y2', 'Y3']);
    const text = (id) => chunks.filter((chunk) => chunk.kaynak === id).map((chunk) => chunk.metin).join('\n');
    // Çelişki iki yanıyla yazara ulaşır; hangisinin esas alınacağı yazarın ve yöneticinin kararıdır.
    assert.ok(text('Y1').includes('23 Kasım') && text('Y0').includes('30 Kasım'));
    assert.ok(text('Y2').includes('12 kritik bulgu'), 'metin PDF Türkçe karakterleriyle çıkarılır');
    assert.ok(text('Y3').includes('Siber Güvenlik Uyumu'), 'çizelge hücreleri çıkarılır');
    const writerText = messages.map((message) => message.content).join('\n');
    assert.equal(writerText.includes('NEGATIF_IZ_HARIC_BELGE'), false);
    assert.equal(writerText.includes('Bölge 6'), false);
    assert.deepEqual(view.kompozisyon.rapor.yapi.haric_kaynaklar, ['Y4']);
    assert.equal(JSON.stringify(view.kompozisyon).includes('NEGATIF_IZ'), false);
  });
});

test('haftalık kıyas taban çizgisi: yalnızca Rota koşusu ile kaynaklı koşunun Rota kanıt iletileri bayt düzeyinde aynıdır', async () => {
  const baseline = studioGateway();
  const withSources = studioGateway();
  let rotaOnly;
  await withWeeklyStack(baseline, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ haricBelgeler: [] }) } });
    rotaOnly = entryOf(view, deps).evidencePackage.tamlik;
  });
  await withWeeklyStack(withSources, async ({ deps, sourceDeps }) => {
    const session = await openWeeklySources(sourceDeps);
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig(), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
    assert.deepEqual(entryOf(view, deps).evidencePackage.tamlik, rotaOnly, 'ek kaynak Rota kanıt paketini değiştirmez');
  });
  assert.deepEqual(evidenceMessages(withSources.calls[0].messages), evidenceMessages(baseline.calls[0].messages));
  assert.equal(sourceBodies(baseline.calls[0].messages).length, 0);
  assert.ok(sourceBodies(withSources.calls[0].messages).length > 0);
});

test('haftalık kıyas ölçücüsü: kapsama yalnızca yapısal atıflardan hesaplanır; negatif iz ve kelimesi kelimesine başlık ayrıca sayılır', async () => {
  const codes = ['G03', 'G15', 'G29', 'G40', 'G31', 'G07'];
  const gateway = citingWriter({ taskCodes: codes, documents: ['Y1', 'Y0'] });
  await withWeeklyStack(gateway, async ({ deps, sourceDeps }) => {
    const session = await openWeeklySources(sourceDeps);
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig(), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
    const entry = entryOf(view, deps);
    const metrics = evaluateWeeklyTeamDraft(entry, { messages: gateway.calls[0].messages });
    assert.equal(metrics.kapsamda_uygun, 50);
    assert.equal(metrics.modele_giden_gorev, 50);
    assert.equal(metrics.atif_yapilan_gorev, codes.length);
    assert.deepEqual(metrics.atif_yapilan_belge, ['Y0', 'Y1']);
    const covered = metrics.olgular.filter((fact) => fact.kapsandi).map((fact) => fact.ref).sort();
    // B1 (G03), B2, B3, B4, R1, R2 görevden; K1 (Y1), K2 ve C1 (Y0) belgeden. R3, M2, M3 atıf almadığı için kapsanmaz.
    assert.deepEqual(covered, ['B1', 'B2', 'B3', 'B4', 'C1', 'K1', 'K2', 'R1', 'R2']);
    assert.deepEqual(metrics.negatif_iz_iletide, []);
    assert.deepEqual(metrics.negatif_iz_taslakta, []);
    // Word belgesi verilmezse (onay engeli) ölçüm yoktur; boş liste yalnızca incelenmiş temiz belgeyi anlatır.
    assert.equal(metrics.negatif_iz_wordde, null);
    assert.deepEqual(evaluateWeeklyTeamDraft(entry, { messages: [], docxText: 'İncelenmiş belge metni.' }).negatif_iz_wordde, []);
    assert.deepEqual(evaluateWeeklyTeamDraft(entry, { messages: [], docxText: 'Ek: NEGATIF_IZ_EKIP_DISI' }).negatif_iz_wordde, ['NEGATIF_IZ_EKIP_DISI']);
    // Ölçücünün negatif iz denetimi gerçekten çalışır: izi taşıyan sahte taslak yakalanır.
    const poisoned = { ...entry, draft: { ...entry.draft, bolumler: [{ kimlik: 'x', paragraflar: [{ metin: 'NEGATIF_IZ_EKIP_DISI', kanitlar: [] }] }] } };
    const poisonedMetrics = evaluateWeeklyTeamDraft(poisoned, { messages: [] });
    assert.deepEqual(poisonedMetrics.negatif_iz_taslakta, ['NEGATIF_IZ_EKIP_DISI']);
    assert.equal(poisonedMetrics.atifsiz_paragraf, 1);
  });
});

test('haftalık kıyas betiği: belge üretimi aynı kayıt dizininde yinelenmez; önceki ham yanıt ve kayıt korunur, köprü çağrılmaz', () => {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'haftalik-ekip-raporu-kiyasi.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haftalik-kiyas-kaydi-'));
  try {
    const raw = path.join(dir, 'belge-ham-yanit.txt');
    const record = path.join(dir, 'belge-uretimi.json');
    fs.writeFileSync(raw, 'önceki ham yanıt');
    fs.writeFileSync(record, '{"kip":"belgeler"}\n');
    // Koruma bozulsa bile canlı çağrı yapılamaz: alt süreç kimlik bilgisi taşımaz ve model komutunu bulamayacağı boş
    // bir PATH ile çalışır (Node mutlak yoldan başlatılır).
    const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), 'haftalik-kiyas-bos-path-'));
    const env = { PATH: emptyBin, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) };
    const run = spawnSync(process.execPath, [script, 'belgeler', '--kayit', dir], { encoding: 'utf8', env, timeout: 60_000 });
    fs.rmSync(emptyBin, { recursive: true, force: true });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /belge üretimi zaten var \(belge-ham-yanit\.txt, belge-uretimi\.json\)/u);
    assert.equal(fs.readFileSync(raw, 'utf8'), 'önceki ham yanıt');
    assert.equal(fs.readFileSync(record, 'utf8'), '{"kip":"belgeler"}\n');
    assert.equal(fs.existsSync(path.join(dir, 'belge-koprusu-defteri.jsonl')), false, 'köprü defteri oluşmaz: model çağrılmaz');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('haftalık kıyas uçtan uca: inceleme, onay ve Word; belgede negatif iz, hariç belge ve iddia işareti yoktur', async () => {
  const gateway = studioGateway();
  await withWeeklyStack(gateway, async ({ deps, sourceDeps }) => {
    const session = await openWeeklySources(sourceDeps);
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig(), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
    const reviewed = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: view.surum, incelemeSurumu: view.incelemeSurumu,
      inceleme: view.belge.bolumler.filter((section) => section.bloklar.length).map((section) => ({ bolum: section.kimlik, incelendi: true })) } });
    const approved = await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum: reviewed.surum, incelemeSurumu: reviewed.incelemeSurumu, beyan: true } });
    const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum: approved.surum, incelemeSurumu: approved.incelemeSurumu } });
    const entries = readZipEntries(result.buffer);
    const xml = [...entries.entries()].filter(([name]) => name.startsWith('word/') && name.endsWith('.xml')).map(([, data]) => data.toString('utf8')).join('\n');
    for (const item of L.negatif_kontroller) {
      if (item.iz) assert.equal(xml.includes(item.iz), false, `${item.kod} izi Word'de yok`);
      if (item.tur !== 'haric_belge') assert.equal(xml.includes(item.baslik), false, `${item.kod} başlığı Word'de yok`);
    }
    assert.equal(entries.has('word/comments.xml'), false, 'Word iddia işareti ya da yorum taşımaz');
    // Kapsamlı ve veri zengin sunumda Ek A görev tablosu yetkili görevlerden üretilir.
    assert.ok(xml.includes(taskByCode.get('G31').baslik));
  });
});

test('haftalık kıyas sunum kartı: Yapılandır ekranının bileşen durumları bu yapılandırmanın gerçek kompozisyonuyla tutarlıdır', async () => {
  await withWeeklyStack(studioGateway(), async ({ deps }) => {
    const config = weeklyTeamReportConfig({ haricBelgeler: [] });
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config } });
    const states = Object.fromEntries(studioPresentationComponents({ sunum: config.sunum, istek: config.istek }).map((item) => [item.kimlik, item.durum]));
    // Blok kimliği `bölüm:bileşen:tür` biçimindedir; bileşen kimliği ikinci parçadır.
    const blocks = new Set(view.kompozisyon.bolumler.flatMap((section) => (section.bloklar ?? []).map((block) => block.kimlik.split(':')[1])));
    for (const [id, state] of Object.entries(states)) {
      if (state === 'yok') assert.equal(blocks.has(id), false, `${id} bu sunumda yok`);
      if (state === 'dahil') assert.ok(blocks.has(id), `${id} her raporda`);
    }
    // Bu veri setinde veriye bağlı bileşenlerin koşulu sağlanır: dört projede tamamlama, açık görevlerde termin dağılımı.
    for (const id of ['gosterge_kartlari', 'sekil_1', 'tablo_1', 'ek_a']) assert.equal(states[id], 'kosullu');
    for (const id of ['gosterge_kartlari', 'tablo_1', 'ek_a', 'kaynak_notu']) assert.ok(blocks.has(id), `${id} kompozisyonda`);
  });
});
