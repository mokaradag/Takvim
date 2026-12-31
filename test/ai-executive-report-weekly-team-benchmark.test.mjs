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
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { proposalMeasure } from '../scripts/haftalik-ekip-raporu-kiyasi.mjs';
import { disDizin } from '../scripts/kurumsal-arayuz-kabul.mjs';
import { canonicalJson } from '../src/domain/ai/report/reportProvenance.js';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, parseDocxXml } from './helpers/docxXml.mjs';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import {
  documentTextProblems, evaluateWeeklyTeamDraft, weeklyWordText, loadWeeklyTeamDocumentTexts, textPdf, WEEKLY_TEAM_LEADER, WEEKLY_TEAM_LEDGER,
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
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');

const L = WEEKLY_TEAM_LEDGER;
const WEEKLY_TEAM_DOCUMENT_TEXTS = loadWeeklyTeamDocumentTexts();
const KIYAS_BETIGI = fileURLToPath(new URL('../scripts/haftalik-ekip-raporu-kiyasi.mjs', import.meta.url));
const EVIDENCE_PREAMBLE = 'KANIT İLETİSİ';
const SOURCE_PREAMBLE = 'EK KAYNAK İLETİSİ';
const taskByCode = new Map(L.gorevler.map((task) => [task.kod, task]));
const negativeTaskIds = L.negatif_kontroller.filter((item) => item.tur !== 'haric_belge').map((item) => item.kimlik);

function displayedWordText(xml, part) {
  return all(parseDocxXml(xml, part), 'w:p')
    .map((paragraph) => all(paragraph, 'w:t').map((run) => run.textContent).join(''))
    .join('\n');
}

function externalRecordRoot(prefix) {
  const fallback = fileURLToPath(new URL('../..', import.meta.url));
  for (const parent of new Set([os.tmpdir(), fallback])) {
    try {
      return fs.mkdtempSync(disDizin(path.join(parent, prefix)));
    } catch { /* Kayıt dizini depo dışında ve yazılabilir olmalı. */ }
  }
  throw new Error('Haftalık kıyas sınaması için depo dışında yazılabilir geçici dizin bulunamadı.');
}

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
  const isOverdue = (task) => task.durum !== 'done' && task.hedef_bitis < L.donem.bugun;
  assert.equal(totals.geciken, count(isOverdue));
  assert.deepEqual(Object.fromEntries(L.is_akislari.map(({ kod }) => [
    kod, count((task) => task.is_akisi === kod && isOverdue(task))
  ])), totals.is_akisi_geciken);
  const countsByStream = Object.fromEntries(L.is_akislari.map(({ kod }) => [kod, 0]));
  for (const { is_akisi } of L.gorevler) countsByStream[is_akisi] = (countsByStream[is_akisi] ?? 0) + 1;
  assert.deepEqual(countsByStream, totals.is_akisi_gorev);
  assert.equal(Object.values(totals.sorumlu_gorev).reduce((sum, value) => sum + value, 0), 50);
  assert.deepEqual(Object.fromEntries([...members].map((sicil) => [
    sicil, count(({ sorumlu }) => sorumlu === sicil)
  ])), totals.sorumlu_gorev, 'Her sorumlunun görev sayısı cetveldeki dağılımla aynı olmalı.');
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

test('haftalık kıyas yönetici notu üretim kurallarına, 600 karaktere ve tek paragrafa uyar', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const note = documents.Y0.metin;
  documents.Y0.metin = note + '\u200B';
  assert.deepEqual(documentTextProblems(documents, L), ['Y0: karakter']);
  documents.Y0.metin = note + '😀'.repeat(600 - Array.from(note).length);
  assert.deepEqual(documentTextProblems(documents, L), []);
  documents.Y0.metin += 'a';
  assert.deepEqual(documentTextProblems(documents, L), ['Y0: uzunluk']);
  documents.Y0.metin = note + '\r\n \r\nİkinci paragraf.';
  assert.deepEqual(documentTextProblems(documents, L), ['Y0: paragraf']);
});

test('sentetik Word ve Excel metinleri XML 1.0 ile uyumlu olmalıdır', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  documents.Y1.baslik += ' \t😀';
  assert.deepEqual(documentTextProblems(documents, L), []);
  documents.Y1.paragraflar[0] += '\u000C';
  documents.Y3.aciklamalar.SAHA += '\u0000';
  documents.Y4.baslik += '\uD800';
  assert.deepEqual(documentTextProblems(documents, L), ['Y1: XML karakteri', 'Y3: XML karakteri', 'Y4: XML karakteri']);
});

test('Y3 açıklamaları dolu ve her zorunlu olgu kendi iş akışı hücresinde olmalı', () => {
  const texts = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS);
  const original = texts.belgeler.Y3.aciklamalar;
  for (const invalid of [[], { ...original, SAHA: '  ' }, { ...original, GUVEN: 17 }]) {
    texts.belgeler.Y3.aciklamalar = invalid;
    assert.deepEqual(documentTextProblems(texts.belgeler, L), ['Y3: biçim']);
    assert.throws(() => weeklyTeamReportSources({ texts }), /Y3/u);
  }
  texts.belgeler.Y3.aciklamalar = { ...original, VERI: original.DESTEK, DESTEK: original.VERI };
  assert.deepEqual(documentTextProblems(texts.belgeler, L), [
    'Y3: VERI satırında eksik "1,2 milyon"', 'Y3: DESTEK satırında eksik "Açık bilet sayısı 180’den 95’e indi."'
  ]);
  texts.belgeler.Y3.aciklamalar = { ...original, SAHA: 'Çalışmalar sürüyor.', GUVEN: 'Çalışmalar sürüyor.' };
  assert.deepEqual(documentTextProblems(texts.belgeler, L), [
    'Y3: SAHA satırında eksik "Bölge 1 kabulü tamamlandı"',
    'Y3: GUVEN satırında eksik "kritik bulguların tamamı kapatıldı"'
  ]);
  texts.belgeler.Y3.aciklamalar = original;
  texts.belgeler.Y3.toplam_aciklama = '   ';
  assert.deepEqual(documentTextProblems(texts.belgeler, L), ['Y3: biçim']);
});

test('Y3 iş akışı açıklamalarında Unicode karakter sınırı 140’tır', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const descriptions = documents.Y3.aciklamalar;
  descriptions.SAHA += '😀'.repeat(140 - Array.from(descriptions.SAHA).length);
  assert.deepEqual(documentTextProblems(documents, L), []);
  descriptions.SAHA += 'a';
  assert.deepEqual(documentTextProblems(documents, L), ['Y3: SAHA açıklaması 140 karakteri aşıyor']);
});

test('Y1, Y2 ve Y4 gövde paragraflarının sayısı ve içeriği doğrulanır', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  for (const [id, min, max] of [['Y1', 5, 7], ['Y2', 4, 6], ['Y4', 2, 3]]) {
    const doc = documents[id];
    const original = structuredClone(doc);
    doc.baslik += ' ' + doc.paragraflar.join(' ');
    for (const length of [min, max]) {
      doc.paragraflar = Array(length).fill('Gövde metni.');
      if (id === 'Y4') doc.paragraflar[0] += ' NEGATIF_IZ_HARIC_BELGE';
      assert.deepEqual(documentTextProblems(documents, L), []);
    }
    for (const paragraphs of [[], Array(min - 1).fill('Gövde metni.'), Array(max + 1).fill('Gövde metni.'),
      ['  ', ...Array(min - 1).fill('Gövde metni.')]]) {
      doc.paragraflar = paragraphs;
      const expected = [`${id}: paragraf`];
      if (id === 'Y4') expected.push('Y4: İlk paragraf NEGATIF_IZ_HARIC_BELGE ile bitmeli');
      assert.deepEqual(documentTextProblems(documents, L), expected);
    }
    documents[id] = { ...original, baslik: ' \t ' };
    const titleProblems = documentTextProblems(documents, L);
    assert.ok(titleProblems.includes(`${id}: başlık`), `${id}: boş başlık reddedilmeli.`);
    documents[id] = original;
  }
});

test('Y4 negatif işareti ilk gövde paragrafını bitirir', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const paragraphs = documents.Y4.paragraflar;
  const marker = 'NEGATIF_IZ_HARIC_BELGE';
  paragraphs[0] += '  ';
  assert.deepEqual(documentTextProblems(documents, L), []);
  paragraphs[0] += ' Ek metin.';
  assert.deepEqual(documentTextProblems(documents, L), [`Y4: İlk paragraf ${marker} ile bitmeli`]);
  paragraphs[0] = paragraphs[0].replace(marker, 'eski belge');
  paragraphs[2] += ` ${marker}`;
  assert.deepEqual(documentTextProblems(documents, L), [`Y4: İlk paragraf ${marker} ile bitmeli`]);
});

test('Y3 yönü, Y4 eski geçiş tarihi ve silinmiş görev izi sentetik sözleşmeyle denetlenir', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const deleted = L.negatif_kontroller.find(({ kod }) => kod === 'N3');
  assert.equal(deleted.iz, null);
  documents.Y1.paragraflar[0] += ` ${deleted.baslik}`;
  documents.Y3.aciklamalar.DESTEK = 'Açık bilet sayısı 95’ten 180’e çıktı.';
  documents.Y4.paragraflar[1] = 'İkinci paragraf güncelliğini yitirmiştir.';
  assert.deepEqual(documentTextProblems(documents, L), [
    `Y1: negatif iz "${deleted.baslik}"`,
    'Y3: DESTEK satırında eksik "Açık bilet sayısı 180’den 95’e indi."',
    'Y4: eksik "canlı geçişin 2 Kasım’da yapıldığı"'
  ]);
});

test('Y3 zorunlu sayıları bağımsız sayısal değerlerle eşleştirir', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  documents.Y3.aciklamalar.DESTEK = 'Açık bilet sayısı 180’den 95’e indi.';
  assert.deepEqual(documentTextProblems(documents, L), []);
  documents.Y3.aciklamalar.DESTEK = 'Açık bilet sayısı 1800’den 195’e indi.';
  documents.Y3.aciklamalar.VERI = 'Göç provası 11,2 milyon kayıtla tamamlandı.';
  assert.deepEqual(documentTextProblems(documents, L), [
    'Y3: VERI satırında eksik "1,2 milyon"', 'Y3: DESTEK satırında eksik "Açık bilet sayısı 180’den 95’e indi."'
  ]);
});

test('işaret veya rakam eklenen sayılar zorunlu olumlu olguları karşılamaz', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  documents.Y3.aciklamalar.DESTEK = 'Açık bilet sayısı -180’den −95’e indi.';
  documents.Y2.paragraflar = documents.Y2.paragraflar.map((text) => text.replace('12 kritik bulgu', '112 kritik bulgu'));
  assert.deepEqual(documentTextProblems(documents, L), [
    'Y2: eksik "12 kritik bulgu"', 'Y3: DESTEK satırında eksik "Açık bilet sayısı 180’den 95’e indi."'
  ]);
});

test('farklı yazı sistemlerindeki rakamlar aynı sayıyı bölemez', () => {
  const documents = structuredClone(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const paragraphs = documents.Y1.paragraflar;
  for (const count of ['١48', '48١', '١,48', '48.١']) {
    documents.Y1.paragraflar = paragraphs.map((text) => text.replace('48 cihaz', `${count} cihaz`));
    assert.deepEqual(documentTextProblems(documents, L), ['Y1: eksik "48 cihaz"']);
  }
});

test('sentetik PDF iki sayfada Türkçe ve ek düzlem karakterlerini eksiksiz çıkarır', async () => {
  const title = `Durum 😀 özeti ${'uzun başlık '.repeat(9)}12 kritik bulgu`;
  const last = 'İkinci sayfa 𠀀 güvenlik özeti';
  const buffer = textPdf(title, [...Array(22).fill('Şehir çalışmaları sürüyor.'), last]);
  const { extraction } = await extractReportSource({
    buffer, declaredType: 'pdf', remaining: { chars: 10000, pages: 10, sheets: 10, cells: 10000 }
  });
  const text = extraction.bolumler.map(({ metin }) => metin).join('\n');
  assert.ok(text.replace(/\s+/gu, ' ').includes(title), 'Uzun başlık bütün sözcükleriyle çıkarılmalı.');
  assert.match(text, /İkinci sayfa 𠀀 güvenlik özeti/u);
  assert.equal(extraction.ozet.sayfa, 2);
});

test('sentetik PDF uzun sözcük ve bölünmez boşluktan sonraki olguyu korur', async () => {
  const buffer = textPdf('Güvenlik özeti', [`${'A'.repeat(120)}\u00A012 kritik bulgu`]);
  const { extraction } = await extractReportSource({
    buffer, declaredType: 'pdf', remaining: { chars: 10000, pages: 10, sheets: 10, cells: 10000 }
  });
  const text = extraction.bolumler.map(({ metin }) => metin).join('\n');
  assert.equal([...text].filter((char) => char === 'A').length, 120);
  assert.match(text.replace(/\s+/gu, ' '), /12 kritik bulgu/u);
});

test('haftalık kıyas tohumu: Kapsamlı ayrıntıda 50 yetkili görevin tamamı pakete ve modele gider, negatif kontroller hiç girmez', async () => {
  const gateway = studioGateway();
  await withWeeklyStack(gateway, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ haricBelgeler: [] }) } });
    const entry = entryOf(view, deps);
    assert.equal(STUDIO_DETAIL_EVIDENCE_LIMITS.kapsamli.maxSelectedTasks, 120, 'Kapsamlı sınırı ekibin bütün görevlerini taşır');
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
    const summary = entry.evidencePackage.kanitlar.find((item) => item.tur === 'hareket').donem_ozeti;
    assert.deepEqual([measure('hareket'), summary.toplam_hareket, summary.etkilenen_gorev], [29, 29, 27]);
    assert.equal(summary.silinen_gorev, 1);
    for (const stream of L.is_akislari) assert.equal(measure('tamamlanan', [stream.proje_kodu]), totals.is_akisi_donemde_tamamlanan[stream.kod], stream.proje_kodu);
    const delay = entry.evidencePackage.turetilmis.find((item) => item.tur === 'gecikme_payi');
    assert.deepEqual({ geciken: delay.deger.geciken, acik: delay.deger.acik }, { geciken: totals.geciken, acik: totals.acik });
    const taskEvidence = view.kanitlar.filter((item) => item.tur === 'gorev');
    assert.equal(taskEvidence.filter((item) => item.isaretler.includes('Kilometre taşı')).length, totals.kilometre_tasi);
    assert.equal(taskEvidence.filter((item) => item.isaretler.includes('Dönemde tamamlandı')).length, totals.donemde_tamamlanan);
  });
});

test('haftalık ekipte hareket sayısı ile hareket gören görev sayısı ayrıdır', async () => {
  await withStudioStack({ sicil: WEEKLY_TEAM_LEADER, seed: weeklyTeamReportSeed({ negatifler: false }), gateway: studioGateway(), now: WEEKLY_TEAM_NOW }, async ({ deps }) => {
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ haricBelgeler: [] }) } });
    const items = entryOf(view, deps).evidencePackage.kanitlar;
    const summary = items.find((item) => item.tur === 'hareket').donem_ozeti;
    assert.equal(items.find((item) => item.olcu === 'hareket').deger, 28);
    assert.deepEqual([summary.toplam_hareket, summary.etkilenen_gorev], [28, 26]);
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

for (const [ayrinti, excluded] of [['kapsamli', []], ['standart', ['G09', 'G24', 'G37', 'G47', 'G48']]]) {
  test(`haftalık kıyas taban çizgisi: ${ayrinti} ayrıntıda beklenen görevler kaynaklı ve kaynaksız yazar iletisine girer`, async () => {
    const baseline = studioGateway();
    const withSources = studioGateway();
    const expected = L.gorevler.filter((task) => !excluded.includes(task.kod));
    const expectedTitles = new Set(expected.map((task) => task.baslik));
    const expectedIds = new Set(expected.map((task) => task.kimlik));
    let rotaOnly;
    await withWeeklyStack(baseline, async ({ deps }) => {
      const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ ayrinti, haricBelgeler: [] }) } });
      const entry = entryOf(view, deps);
      rotaOnly = entry.evidencePackage.tamlik;
      assert.deepEqual(new Set(packageTaskIds(entry)), expectedIds);
    });
    await withWeeklyStack(withSources, async ({ deps, sourceDeps }) => {
      const session = await openWeeklySources(sourceDeps);
      const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: weeklyTeamReportConfig({ ayrinti }), kaynaklar: { oturum: session.oturum, ekBilgi: session.ekBilgi } } });
      const entry = entryOf(view, deps);
      assert.deepEqual(entry.evidencePackage.tamlik, rotaOnly, 'ek kaynak Rota kanıt paketini değiştirmez');
      assert.deepEqual(new Set(packageTaskIds(entry)), expectedIds);
    });
    const baselineMessages = baseline.calls[0].messages;
    const sourcedMessages = withSources.calls[0].messages;
    assert.deepEqual(new Set(writerTaskRefs(baselineMessages).keys()), expectedTitles);
    assert.deepEqual(new Set(writerTaskRefs(sourcedMessages).keys()), expectedTitles);
    assert.deepEqual(evidenceMessages(sourcedMessages), evidenceMessages(baselineMessages));
    assert.equal(sourceBodies(baselineMessages).length, 0);
    assert.ok(sourceBodies(sourcedMessages).length > 0);
  });
}

test('eşit sayıda farklı görev seçimi ölçümde ayrı ve sıralı kimliklerle görünür', () => {
  const first = L.gorevler.slice(0, 2).map(({ kimlik }) => kimlik);
  const second = L.gorevler.slice(1, 3).map(({ kimlik }) => kimlik);
  const measure = (ids) => evaluateWeeklyTeamDraft({
    evidencePackage: { kanitlar: ids.map((gorev) => ({ tur: 'gorev', gorev })) }
  });
  const firstMeasurement = measure(first.toReversed());
  const secondMeasurement = measure(second);
  assert.equal(firstMeasurement.paket_gorev_kimligi, 2);
  assert.equal(secondMeasurement.paket_gorev_kimligi, 2);
  assert.deepEqual(firstMeasurement.paket_gorev_kimlikleri, first.toSorted());
  assert.deepEqual(secondMeasurement.paket_gorev_kimlikleri, second.toSorted());
  assert.deepEqual(measure([]).paket_gorev_kimlikleri, []);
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

test('bileşen atıfları ve görev başlıkları tarihsel anlatı ölçümünden ayrı sayılır', () => {
  const task = L.gorevler[0];
  const draft = { bolumler: [{ bilesenler: [{ tur: 'madde_listesi', kaynaklar: ['E1', 'B1'],
    veri: { ogeler: [{ metin: task.baslik, kanitlar: ['E1', 'B1'] }] } }] }] };
  const metrics = evaluateWeeklyTeamDraft({ draft, evidencePackage: { kanitlar: [{ id: 'E1', tur: 'gorev', gorev: task.kimlik }] } },
    { messages: [{ content: 'EK KAYNAK İLETİSİ\n{"parcalar":[{"kimlik":"B1","kaynak":"Y1"}]}' }] });
  assert.equal(metrics.atif_yapilan_gorev, 0);
  assert.deepEqual(metrics.kelimesi_kelimesine_baslik, []);
  assert.equal(metrics.bilesenler_dahil.atif_yapilan_gorev, 1);
  assert.deepEqual(metrics.bilesenler_dahil.atif_yapilan_belge, ['Y1']);
  assert.deepEqual(metrics.bilesenler_dahil.kelimesi_kelimesine_baslik, [task.kod]);
});

test('Word negatif kontrolü çizim açıklamasını, seri ve kategori yazılarını okur', async () => {
  const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
  const buffer = writeOoxmlPackage([
    ['word/document.xml', Buffer.from('<wp:docPr xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" descr="NEGATIF_IZ_ACIKLAMA"/>')],
    ['word/charts/chart-bilesen1.xml', Buffer.from('<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:v>NEGATIF_IZ_SERI</c:v><c:v>NEGATIF_IZ_ETIKET</c:v></c:chart>')]
  ]);
  const text = await weeklyWordText(buffer);
  for (const label of ['ACIKLAMA', 'SERI', 'ETIKET']) assert.ok(text.includes('NEGATIF_IZ_' + label));
});

test('altı negatif iz bütün aşamalarda, görev başlığı yalnızca anlatıda ölçülür', () => {
  const [titleInClaim, titleInParagraph] = L.gorevler;
  const traces = L.negatif_kontroller.map(({ iz, baslik }) => iz ?? baslik);
  const text = traces.join('\n');
  const draft = {
    bolumler: [{ kimlik: 'faaliyetler', paragraflar: [{ metin: titleInParagraph.baslik }] }],
    iddialar: [{ alinti: titleInClaim.baslik + '\n' + text }]
  };
  const measured = evaluateWeeklyTeamDraft({ draft }, { messages: [{ content: text }], docxText: text });
  for (const key of ['negatif_iz_iletide', 'negatif_iz_taslakta', 'negatif_iz_wordde']) assert.deepEqual(measured[key], traces);
  assert.deepEqual(measured.kelimesi_kelimesine_baslik, [titleInParagraph.kod]);
  assert.equal(evaluateWeeklyTeamDraft({ draft }).negatif_iz_wordde, null);
});

test('kayıt dizini depo içinde ya da depoya bağlıysa hiçbir alt dizin oluşturulmaz', (t) => {
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const dir = externalRecordRoot('haftalik-kiyas-kayit-yolu-');
  const name = path.basename(dir);
  const link = path.join(dir, 'depo-baglantisi');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.after(() => fs.rmSync(path.join(repo, name), { recursive: true, force: true }));
  fs.symlinkSync(repo, link, 'junction');
  for (const root of [repo, link]) {
    const target = path.join(root, name, 'olcum');
    const run = spawnSync(process.execPath, [KIYAS_BETIGI, 'taban', '--kayit', target], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Kayıt dizini depo dışında olmalı/u);
    assert.equal(fs.existsSync(path.join(repo, name)), false);
  }
});

test('haftalık kıyas betiği: belge üretimi aynı kayıt dizininde yinelenmez; önceki ham yanıt ve kayıt korunur, köprü çağrılmaz', () => {
  const dir = externalRecordRoot('haftalik-kiyas-kaydi-');
  try {
    const raw = path.join(dir, 'belge-ham-yanit.txt');
    const record = path.join(dir, 'belge-uretimi.json');
    fs.writeFileSync(raw, 'önceki ham yanıt');
    fs.writeFileSync(record, '{"kip":"belgeler"}\n');
    // Koruma bozulsa bile canlı çağrı yapılamaz: alt süreç kimlik bilgisi taşımaz ve model komutunu bulamayacağı boş
    // bir PATH ile çalışır (Node mutlak yoldan başlatılır).
    const emptyBin = externalRecordRoot('haftalik-kiyas-bos-path-');
    const env = { PATH: emptyBin, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) };
    const run = spawnSync(process.execPath, [KIYAS_BETIGI, 'belgeler', '--kayit', dir], { encoding: 'utf8', env, timeout: 60_000 });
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

test('haftalık kıyas betiği kayıt ayırma, bütçe ve oynatma sonuçlarını korur', async (t) => {
  const dir = externalRecordRoot('haftalik-kiyas-eszamanli-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const adapter = fileURLToPath(new URL('../scripts/planner-model-adapter.mjs', import.meta.url));
  const harness = new URL('./helpers/executiveStudioHarness.mjs', import.meta.url).href;
  const documents = JSON.stringify(WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
  const service = new URL('../src/server/ai/report/reportStudioService.js', import.meta.url).href;
  const benchmark = new URL('../scripts/haftalik-ekip-raporu-kiyasi.mjs', import.meta.url).href;
  const approvalError = `
    import * as hizmet from ${JSON.stringify(service)};
    export * from ${JSON.stringify(service)};
    let onaySayisi = 0;
    const hata = () => Object.assign(new Error('Sentetik sürüm çakışması.'), { code: 'STUDIO_VERSION_CONFLICT' });
    export function saveStudioDraft(request) {
      if (process.env.KIYAS_ONAY_SINAMA_HATASI === 'donusum-kaydi') throw hata();
      if (process.env.KIYAS_ONAY_SINAMA_HATASI === 'kayit' && request.body.sorunKararlari) throw hata();
      return hizmet.saveStudioDraft(request);
    }
    export function approveStudioDraft(request) {
      if (process.env.KIYAS_ONAY_SINAMA_HATASI === 'ilk-onay') {
        throw Object.assign(new Error('Sentetik varlık hatası.'), { code: 'STUDIO_ASSETS_UNAVAILABLE' });
      }
      if (process.env.KIYAS_ONAY_SINAMA_HATASI === 'onay' && ++onaySayisi === 2) throw hata();
      return hizmet.approveStudioDraft(request);
    }
    export function exportStudioDraft(request) {
      if (process.env.KIYAS_ONAY_SINAMA_HATASI === 'disa-aktarim') {
        throw Object.assign(new Error('Sentetik dışa aktarım hatası.'), { code: 'STUDIO_ASSETS_UNAVAILABLE' });
      }
      return hizmet.exportStudioDraft(request);
    }
  `;
  const approvalModule = `data:text/javascript;base64,${Buffer.from(approvalError).toString('base64')}`;
  const textsPath = fileURLToPath(new URL('./fixtures/weekly-team-report/belge-metinleri.json', import.meta.url));
  const ledgerUrl = new URL('./fixtures/weekly-team-report/haftalik-ekip-cetveli.json', import.meta.url).href;
  const reply = `
    import { appendFileSync } from 'node:fs';
    import { TRANSFORM_PROMPT_MARKER, transformResponseFor, writerResponseFor } from ${JSON.stringify(harness)};
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const durum = process.env.KIYAS_SENTETIK_DURUM;
    // 4I-E4B dönüşüm koşusu: yazar ve dönüşüm istemleri ayrı yanıtlanır; "iki istek" durumu CLI'nin iç devamını taklit eder.
    if (process.argv[1] === 'donusum') {
      const { messages, maxOutputTokens } = JSON.parse(input);
      const env = process.env;
      appendFileSync(env.PLANNER_CLAUDE_LOG + '.sinirlar', JSON.stringify({
        maxOutputTokens, saglayici_istegi: Number(env.PLANNER_CLAUDE_MAX_CALLS), onbelleksiz_girdi: Number(env.PLANNER_CLAUDE_MAX_UNCACHED),
        cikti_dusunme_dahil: Number(env.PLANNER_CLAUDE_OUTPUT_CAP), cagri_suresi_ms: Number(env.PLANNER_MODEL_TIMEOUT_MS)
      }));
      const transform = messages[0].content.includes(TRANSFORM_PROMPT_MARKER);
      const usage = { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 0, output_tokens: 30, output_tokens_details: { thinking_tokens: 5 } };
      // Köprü yer ayırdıktan sonra sonlandırılır (SIGTERM gibi): tamamlama satırı ve yanıt yoktur.
      if (durum === 'donusum-uretim-kesildi' && !transform) {
        appendFileSync(process.env.PLANNER_CLAUDE_LOG, JSON.stringify({ reserved: true, callId: 'kesilen-cagri' }) + '\\n');
        process.exit(143);
      }
      if (durum === 'donusum-zaman-asimi' && !transform) {
        const callId = 'geciken-cagri';
        appendFileSync(process.env.PLANNER_CLAUDE_LOG, JSON.stringify({ reserved: true, callId }) + '\\n');
        appendFileSync(process.env.PLANNER_CLAUDE_LOG, JSON.stringify({ callId, apiCalls: 0, usage: { input_tokens: null, output_tokens: null }, error: 'MODEL_COMMAND_TIMEOUT' }) + '\\n');
        process.stdout.write(JSON.stringify({ error: 'MODEL_COMMAND_TIMEOUT' }) + '\\n');
        process.exit(0);
      }
      if (durum === 'donusum-uretim-iki-istek') {
        appendFileSync(process.env.PLANNER_CLAUDE_LOG, JSON.stringify({ apiCalls: 2, usage, error: 'PLANNER_CALL_COUNT_UNEXPECTED' }) + '\\n');
        process.stdout.write(JSON.stringify({ text: '', toolCalls: [], error: 'PLANNER_CALL_COUNT_UNEXPECTED' }) + '\\n');
        process.exit(0);
      }
      appendFileSync(process.env.PLANNER_CLAUDE_LOG, JSON.stringify({ apiCalls: 1, usage, models: ['claude-haiku-5-5'], thinking: 'on' }) + '\\n');
      let text = transform ? transformResponseFor(messages) : writerResponseFor(messages);
      if (durum === 'donusum-ayni' && transform && JSON.parse(messages[1].content.split('\\n').at(-1)).eylem.kimlik === 'yeniden_sentezle') {
        const { bloklar } = JSON.parse(messages.at(-1).content.split('\\n').at(-1));
        text = JSON.stringify({ sozlesme: '4i-duzeltme-1', bloklar });
      }
      if (durum === 'donusum-rakam' && transform) {
        const response = JSON.parse(text);
        const limit = JSON.parse(messages[1].content.split('\\n').at(-1)).cikti.en_cok_karakter;
        response.bloklar = [{ tur: 'madde', metin: 'Değer ' + limit }, { tur: 'madde', metin: 'Yıl 2026, değerler ٢٠٢ ve ２０２.' }];
        text = JSON.stringify(response);
      }
      if (durum === 'donusum-isaret' && transform) {
        const response = JSON.parse(text);
        response.bloklar = [{ tur: 'madde', metin: '2026 görevde 7 gecikme' }, { tur: 'madde', metin: '−2026 -2026 2026-2026' }];
        text = JSON.stringify(response);
      }
      // İstemde yalnızca 2026 geçerken öneriye eklenen 202 yeni sayıdır. Alt dize eşleşmesi onu örtmemelidir.
      if (durum === 'donusum-alt-sayi' && transform) {
        const response = JSON.parse(text);
        response.bloklar.push({ tur: 'madde', metin: 'Yeni değer 202.' });
        text = JSON.stringify(response);
      }
      process.stdout.write(JSON.stringify({ text, usage, finishReason: 'stop', models: ['claude-haiku-5-5'] }) + '\\n');
      process.exit(0);
    }
    const usage = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1, output_tokens_details: { thinking_tokens: 0 } };
    const timeout = durum === 'zaman-asimi' || durum === 'zaman-asimi-ve-asim';
    if (['asildi', 'eksik-satir-ve-asim', 'yarim-defter-ve-asim', 'zaman-asimi-ve-asim'].includes(durum)) {
      usage.cache_creation_input_tokens = Number(process.env.PLANNER_CLAUDE_MAX_UNCACHED) + 1;
    }
    if (durum === 'olculemedi' || timeout) usage.input_tokens = null;
    if (timeout) usage.output_tokens = null;
    const error = timeout ? 'MODEL_COMMAND_TIMEOUT' : undefined;
    const ledger = process.env.PLANNER_CLAUDE_LOG;
    if (durum !== 'yarim-defter') appendFileSync(ledger, JSON.stringify({ apiCalls: 1, usage, error }) + '\\n');
    if (durum === 'eksik-satir-ve-asim') appendFileSync(ledger, JSON.stringify({ usage: {} }) + '\\n');
    if (durum === 'yarim-defter' || durum === 'yarim-defter-ve-asim') appendFileSync(ledger, '{"usage":');
    if (timeout) {
      process.stdout.write(JSON.stringify({ text: '', toolCalls: [], error }) + '\\n');
      process.exit(0);
    }
    let text = process.argv[1] === 'kosu' ? writerResponseFor(JSON.parse(input).messages) : durum ? ${JSON.stringify(documents)} : 'geçersiz';
    if (durum === 'belge-sinirini-asan-pdf') {
      const documents = JSON.parse(text);
      documents.Y2.paragraflar[0] += ' Ek.'.repeat(102_000);
      text = JSON.stringify(documents);
    }
    if (durum === 'cikarimda-negatif-iz' || durum === 'cikarimda-haric-baslik' || durum === 'haric-baslik') {
      const documents = JSON.parse(text);
      const negative = durum === 'cikarimda-negatif-iz' ? 'NEGATIF_IZ_\u200BHARIC_BELGE'
        : durum === 'cikarimda-haric-baslik' ? 'Dış ekip fi\u200Bber çekimi' : 'Dış ekip fiber çekimi';
      documents.Y1.paragraflar[0] += ' ' + negative;
      text = JSON.stringify(documents);
    }
    if (durum === 'gecersiz-yazar-yaniti') text = 'geçersiz';
    if (durum === 'bilesen-sorunu') {
      const draft = JSON.parse(text);
      draft.bolumler[0].bilesenler = [null];
      text = JSON.stringify(draft);
    }
    if (durum === 'isaretli') {
      const draft = JSON.parse(text);
      draft.iddialar[0].kanitlar = ['E9999'];
      text = JSON.stringify(draft);
    }
    process.stdout.write(JSON.stringify({ text, usage, finishReason: durum === 'kesildi' ? 'length' : 'stop' }) + '\\n');
  `;
  const preload = path.join(dir, 'sahte-model-koprusu.cjs');
  fs.writeFileSync(preload, `
    const child = require('node:child_process');
    const fs = require('node:fs');
    const path = require('node:path');
    const { EventEmitter } = require('node:events');
    const { PassThrough } = require('node:stream');
    const spawn = child.spawn;
    const write = fs.writeFileSync;
    const readFile = fs.readFileSync;
    const rename = fs.renameSync;
    const remove = fs.rmSync;
    const textsPath = ${JSON.stringify(textsPath)};
    const fixture = process.env.KIYAS_BELGE_FIKSTURU;
    const candidate = fixture || path.join(process.argv[4], 'aday-belge-metinleri.json');
    const fixtureFile = (file) => {
      if (file === textsPath || file?.href === require('node:url').pathToFileURL(textsPath).href) return candidate;
      if (typeof file === 'string' && path.dirname(file) === path.dirname(textsPath)) {
        const name = path.basename(file);
        if (name.startsWith('.yayim-') && name.endsWith('-' + path.basename(textsPath))) {
          return path.join(path.dirname(candidate), name);
        }
      }
      return file;
    };
    const durum = process.env.KIYAS_SENTETIK_DURUM;
    fs.readFileSync = (file, ...args) => {
      if (durum === 'donusum-okunamadi' && String(file).endsWith('donusum-uretim-defteri.jsonl')) {
        throw Object.assign(new Error('Sentetik defter okuma hatası.'), { code: 'EACCES' });
      }
      if (durum === 'bozuk-cetvel' && file?.href === ${JSON.stringify(ledgerUrl)}) return '{"gorevler":';
      return readFile(fixture && file?.href === require('node:url').pathToFileURL(textsPath).href ? fixture : file, ...args);
    };
    fs.renameSync = (from, to) => {
      if ((durum === 'belge-kaydi-yayimi' && String(to).endsWith('belge-uretimi.json'))
        || (durum === 'fikstur-yayimi' && to === textsPath)) {
        throw Object.assign(new Error('Sentetik yayımlama hatası.'), { code: 'EIO' });
      }
      return rename(fixtureFile(from), fixtureFile(to));
    };
    fs.rmSync = (file, ...args) => remove(fixtureFile(file), ...args);
    if (process.env.KIYAS_SENTETIK_DURUM === 'erisilemeyen-kok') {
      const exists = fs.existsSync;
      const ancestors = new Set();
      for (let dir = process.argv[4]; !ancestors.has(dir); dir = path.dirname(dir)) ancestors.add(dir);
      fs.existsSync = (file) => !ancestors.has(file) && exists(file);
    }
    fs.writeFileSync = (file, ...args) => {
      file = fixtureFile(file);
      if (process.env.KIYAS_SENTETIK_DURUM === 'belge-yazimi'
        && (file === candidate || String(file).endsWith('-' + path.basename(textsPath)))) {
        write(file, '{');
        throw Object.assign(new Error('Sentetik kısmi yazma hatası.'), { code: 'EFBIG' });
      }
      if (durum === 'taban-yazimi' && String(file).endsWith('taban-kapsamli-olcumu.json')) {
        write(file, '{');
        throw Object.assign(new Error('Sentetik taban yazma hatası.'), { code: 'EFBIG' });
      }
      const hata = process.env.KIYAS_ONAY_SINAMA_HATASI;
      if ((hata === 'word-yazimi' && String(file).endsWith('.docx'))
        || (hata === 'olcum-yazimi' && String(file).endsWith('oynat-olcumu.json'))
        || (hata === 'ham-yanit-yazimi' && /(?:ham-yanit\\.json|belge-ham-yanit\\.txt)$/u.test(String(file)))) {
        write(file, '{');
        throw Object.assign(new Error('Sentetik yazma hatası.'), { code: 'EACCES' });
      }
      return write(file, ...args);
    };
    child.spawn = (command, args, options) => {
      if (args[0] !== ${JSON.stringify(adapter)}) return spawn(command, args, options);
      const [, betik, kip, kayit, dizin] = process.argv;
      fs.appendFileSync(path.join(dizin, 'kopru-cagrilari.txt'), 'çağrı\\n');
      const durum = process.env.KIYAS_SENTETIK_DURUM;
      if (durum === 'surec-baslamadi') return spawn(path.join(dizin, 'bulunmayan-kopru'), [], options);
      if (durum === 'utf8' || durum === 'erken-kapanis') {
        const processDouble = new EventEmitter();
        processDouble.stdin = new PassThrough();
        processDouble.stdout = new PassThrough();
        processDouble.stderr = new PassThrough();
        processDouble.stdin.on('finish', () => {
          if (durum === 'erken-kapanis') {
            processDouble.stdin.emit('error', Object.assign(new Error('Sentetik bağlantı kesintisi.'), { code: 'EPIPE' }));
            processDouble.emit('close', 1);
            return;
          }
          const reply = Buffer.from(JSON.stringify({ text: 'İ', finishReason: 'stop' }) + '\\n');
          const boundary = reply.indexOf(Buffer.from('İ')) + 1;
          processDouble.stdout.write(reply.subarray(0, boundary));
          processDouble.stdout.end(reply.subarray(boundary));
          processDouble.emit('close', 0);
        });
        return processDouble;
      }
      if (!process.env.KIYAS_IKINCI_SUREC && !durum) {
        const { status, stderr } = child.spawnSync(command, ['--require', __filename, betik, kip, kayit, dizin],
          { env: { ...process.env, KIYAS_IKINCI_SUREC: '1' }, encoding: 'utf8', timeout: 20_000 });
        fs.writeFileSync(path.join(dizin, 'ikinci-sonuc.json'), JSON.stringify({ status, stderr }));
      }
      return spawn(command, ['--input-type=module', '-e', ${JSON.stringify(reply)}, kip], options);
    };
    const modules = require('node:module');
    modules.syncBuiltinESMExports();
    if (process.env.KIYAS_ONAY_SINAMA_HATASI) {
      modules.registerHooks({ resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (context.parentURL === ${JSON.stringify(benchmark)} && result.url === ${JSON.stringify(service)}) {
          return { url: ${JSON.stringify(approvalModule)}, format: 'module', shortCircuit: true };
        }
        return result;
      } });
    }
  `);
  const env = { PATH: dir, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) };
  const read = (where, name) => JSON.parse(fs.readFileSync(path.join(where, name), 'utf8'));
  const identity = {
    kiyas: L.kiyas, cetvel_surumu: L.surum, cetvel_ozeti: createHash('sha256').update(canonicalJson(L)).digest('hex')
  };
  await t.test('ilk köprü çağrısı sürerken ikinci süreç aynı kaydı alamaz', () => {
    for (const mode of ['kosu', 'belgeler']) {
      const recordDir = path.join(dir, mode);
      const detail = mode === 'kosu' ? ['--ayrinti', 'standart'] : [];
      const first = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir, ...detail], { encoding: 'utf8', env, timeout: 60_000 });
      const second = read(recordDir, 'ikinci-sonuc.json');
      assert.equal(second.status, 1);
      assert.match(second.stderr, /canlı .*yinelenmez/u);
      assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
      const ledger = mode === 'kosu' ? 'kosu-koprusu-defteri.jsonl' : 'belge-koprusu-defteri.jsonl';
      const ledgerRow = read(recordDir, ledger);
      assert.equal(ledgerRow.apiCalls, 1);
      assert.equal(ledgerRow.usage.input_tokens, 0);
      if (mode === 'belgeler') {
        assert.equal(first.status, 1);
        assert.equal(fs.readFileSync(path.join(recordDir, 'belge-ham-yanit.txt'), 'utf8'), 'geçersiz');
        assert.deepEqual(read(recordDir, 'belge-uretimi.json').sorunlar, ['JSON ayrıştırılamadı']);
      } else {
        assert.equal(first.status, 0, first.stderr);
        const live = read(recordDir, 'kosu-olcumu.json');
        assert.equal(fs.readFileSync(path.join(recordDir, 'kosular.jsonl'), 'utf8').trim().split('\n').length, 1);
        assert.equal(live.onay.sonuc.durum, 'onaylandi_indirildi');
        assert.equal(live.ayrinti, 'standart');
        assert.equal(live.butce_durumu, 'uygun');
        assert.equal(live.kullanim.input_tokens, 0);
        assert.ok(readZipEntries(fs.readFileSync(path.join(recordDir, 'haftalik-ekip-raporu-kosu.docx'))).has('word/document.xml'));
        assert.match(read(recordDir, 'ham-yanit.json').text, /4i-yazim-1/u);
        for (const [otherMode, output] of [['oynat', 'oynat-olcumu.json'], ['taban', 'taban-kapsamli-olcumu.json']]) {
          const run = spawnSync(process.execPath, [KIYAS_BETIGI, otherMode, '--kayit', recordDir], { encoding: 'utf8', env, timeout: 60_000 });
          assert.equal(run.status, 0, run.stderr);
          const measured = read(recordDir, output);
          for (const [key, value] of Object.entries(identity)) assert.equal(measured[key], value);
          if (otherMode === 'oynat') {
            assert.deepEqual(measured.olcum, live.olcum);
            assert.equal(measured.yanit_ozeti, live.yanit_ozeti);
            assert.equal(measured.ayrinti, 'standart');
            assert.equal(measured.ozgun_istem_dogrulandi, true);
          }
        }
        assert.equal(live.olcum.paket_gorev_kimligi, 45);
        assert.equal(live.olcum.paket_gorev_kimlikleri.length, 45);
        for (const [key, value] of Object.entries(identity)) assert.equal(live[key], value);
        assert.equal(live.olcum.iddia_siniflari.nesnel_olgu, 1);
      }
    }
  });

  await t.test('aylık koşu senaryo yazılmadan oynatılır ve açık haftalık seçim reddedilir', () => {
    const recordDir = path.join(dir, 'aylik-oynatma');
    const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', env, timeout: 60_000 });
    const first = run(['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', recordDir, '--senaryo', 'aylik']);
    assert.equal(first.status, 0, first.stderr);
    const args = [KIYAS_BETIGI, 'oynat', '--kayit', recordDir];
    const replay = run(args);
    assert.equal(replay.status, 0, replay.stderr);
    assert.equal(read(recordDir, 'oynat-olcumu.json').senaryo, 'aylik');
    assert.equal(run([...args, '--senaryo', 'haftalik']).status, 1);
    assert.equal(read(recordDir, 'oynat-olcumu.json').neden.kod, 'KIYAS_SENARYO_UYUSMAZ');
  });

  await t.test('bileşen kipi otomatik oynatılır, bileşen sorunu iddia sayısına katılmaz ve onayı engeller', () => {
    const recordDir = path.join(dir, 'bilesen-sorunu');
    const args = [KIYAS_BETIGI, 'kosu', '--kayit', recordDir, '--bilesenler', 'acik'];
    const result = spawnSync(process.execPath, ['--require', preload, ...args],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'bilesen-sorunu' }, timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    const live = read(recordDir, 'kosu-olcumu.json');
    assert.equal(live.isaretli_iddia, 0);
    assert.equal(live.onay.ilk_deneme, 'STUDIO_CLAIMS_UNRESOLVED');
    assert.equal(live.bilesen.sorunlar.length, 1);
    const rawPath = path.join(recordDir, 'ham-yanit.json');
    const raw = read(recordDir, 'ham-yanit.json');
    assert.equal(raw.bilesenler, true);
    delete raw.bilesenler;
    fs.writeFileSync(rawPath, JSON.stringify(raw));
    const replayArgs = [KIYAS_BETIGI, 'oynat', '--kayit', recordDir];
    const replayed = spawnSync(process.execPath, replayArgs, { encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(replayed.status, 0, replayed.stderr);
    const measurement = read(recordDir, 'oynat-olcumu.json');
    assert.equal(measurement.ozgun_istem_dogrulandi, true);
    assert.equal(measurement.isaretli_iddia, 0);
    assert.deepEqual(measurement.bilesen, live.bilesen);
    const conflict = spawnSync(process.execPath, [...replayArgs, '--bilesenler', 'kapali'], { encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(conflict.status, 1);
    assert.match(conflict.stdout, /KIYAS_BILESEN_UYUSMAZ/u);
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
  });

  await t.test('4I-E4B dönüşüm koşusu: üretim, madde dönüşümü ve yeniden sentez ayrı defter ve bütçeyle, en çok üç istekle çalışır', () => {
    const recordDir = path.join(dir, 'donusum');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum' }, timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const record = read(recordDir, 'donusum-olcumu.json');
    assert.equal(record.taslak_kaynagi, 'canli');
    assert.equal(record.toplam_saglayici_istegi, 3);
    assert.equal(record.bilesenler, false);
    assert.deepEqual(record.butce.donusum, { saglayici_istegi: 1, onbelleksiz_girdi: 60000, cikti_dusunme_dahil: 24576, cagri_suresi_ms: 300000 });
    assert.equal(record.adimlar.uretim.sonuc, 'gecerli_taslak');
    assert.equal(record.adimlar.uretim.saglayici_api_istegi, 1);
    const { maddele, sentez } = record.adimlar;
    assert.equal(maddele.sonuc, 'gecerli_oneri');
    assert.equal(maddele.istem_surumu, 'duzeltme-istemi-2');
    assert.deepEqual(maddele.olcum.blok_turleri, { paragraf: 1, madde: 2 });
    assert.equal(maddele.olcum.istemde_olmayan_sayi, 0, 'belirlenimci dönüşüm yeni sayı eklemez');
    assert.equal(maddele.uygulandi, true);
    assert.equal(sentez.sonuc, 'gecerli_oneri');
    assert.notEqual(sentez.bolum, maddele.bolum, 'yeniden sentez başka bölümde yapılır');
    assert.ok(sentez.ek_kaynak_iletisi > 0, 'yeniden sentez izinli ek kaynakları görür');
    assert.equal(sentez.uygulandi, true);
    for (const step of ['uretim', 'maddele', 'sentez']) {
      assert.equal(record.adimlar[step].butce_durumu, 'uygun');
      const { maxOutputTokens, ...limits } = read(recordDir, `donusum-${step}-defteri.jsonl.sinirlar`);
      assert.deepEqual(limits, step === 'uretim' ? record.butce.uretim : record.butce.donusum);
      assert.equal(maxOutputTokens, record.adimlar[step].istenen_cikti_siniri);
      assert.ok(maxOutputTokens > 0 && maxOutputTokens <= limits.cikti_dusunme_dahil);
      assert.equal(read(recordDir, `donusum-${step}-ham-yanit.json`).istem_ozeti, record.adimlar[step].istem_ozeti);
    }
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\nçağrı\nçağrı\n');
    const again = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum' }, timeout: 60_000 });
    assert.equal(again.status, 1);
    assert.match(again.stdout + again.stderr, /yinelenmez|yer ayrılmış/u, 'canlı dönüşüm koşusu aynı kayıtta yinelenmez');
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\nçağrı\nçağrı\n');
  });

  await t.test('önceki haftalık veya aylık Word çıktısı diğer senaryonun koşusunu da engeller', () => {
    for (const [existing, scenario] of [['haftalik', 'aylik'], ['aylik', 'haftalik']]) {
      const recordDir = path.join(dir, 'arsiv-' + existing);
      fs.mkdirSync(recordDir);
      const file = path.join(recordDir, existing + '-ekip-raporu-kosu.docx');
      fs.writeFileSync(file, 'Önceki rapor');
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', recordDir, '--senaryo', scenario],
        { encoding: 'utf8', env, timeout: 60_000 });
      assert.equal(run.status, 1);
      assert.match(run.stderr + run.stdout, /yinelenmez/u);
      assert.equal(fs.readFileSync(file, 'utf8'), 'Önceki rapor');
      assert.equal(fs.existsSync(path.join(recordDir, 'kopru-cagrilari.txt')), false);
    }
  });

  await t.test('ham dönüşüm yanıtı tek başına da yeni koşuyu engeller', () => {
    const recordDir = path.join(dir, 'donusum-arsiv');
    fs.mkdirSync(recordDir);
    for (const step of ['uretim', 'maddele', 'sentez']) {
      const file = path.join(recordDir, `donusum-${step}-ham-yanit.json`);
      const bytes = Buffer.from('Önceki yanıt');
      fs.writeFileSync(file, bytes);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
        { encoding: 'utf8', env, timeout: 60_000 });
      assert.equal(run.status, 1);
      assert.match(run.stderr + run.stdout, /yinelenmez/u);
      assert.deepEqual(fs.readFileSync(file), bytes);
      assert.equal(fs.existsSync(path.join(recordDir, 'kopru-cagrilari.txt')), false);
      fs.unlinkSync(file);
    }
  });

  for (const durum of ['donusum-okunamadi', 'donusum-ayni', 'donusum-rakam']) {
    await t.test('dönüşüm kaydı okuma hatasını, değişmeyen öneriyi ve olgusal sayıları ayırır — ' + durum, () => {
      const recordDir = path.join(dir, durum);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
      const record = read(recordDir, 'donusum-olcumu.json');
      assert.equal(run.status, durum === 'donusum-rakam' ? 0 : 1, run.stderr + run.stdout);
      if (durum === 'donusum-okunamadi') {
        assert.equal(record.toplam_saglayici_istegi, null);
        assert.equal(record.hata.kod, 'EACCES');
        assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8').trim(), 'çağrı');
      } else if (durum === 'donusum-ayni') {
        assert.equal(record.adimlar.sentez.sonuc, 'degisiklik_yok');
        assert.equal(record.adimlar.sentez.uygulandi, false);
      } else {
        assert.equal(record.adimlar.maddele.olcum.sayi, 4);
        assert.equal(record.adimlar.maddele.olcum.istemde_olmayan_sayi, 3, 'Çıktı sınırı ve iki farklı rakam dizisi kanıt değildir, 2026 kanıtta vardır.');
      }
    });
  }

  await t.test('geçerli dönüşüm kaydedilemezse kıyas başarısız olur', () => {
    const recordDir = path.join(dir, 'donusum-kaydi');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum', KIYAS_ONAY_SINAMA_HATASI: 'donusum-kaydi' }, timeout: 60_000 });
    assert.equal(run.status, 1, run.stderr);
    const record = read(recordDir, 'donusum-olcumu.json');
    for (const step of [record.adimlar.maddele, record.adimlar.sentez]) {
      assert.equal(step.sonuc, 'gecerli_oneri');
      assert.equal(step.uygulandi, false);
      assert.equal(step.uygulama_hatasi.kod, 'STUDIO_VERSION_CONFLICT');
    }
  });

  await t.test('iki istek harcayan üretimden sonra yedek taslakla canlı dönüşüm başlatılmaz', () => {
    const recordDir = path.join(dir, 'donusum-iki-istek');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum-uretim-iki-istek' }, timeout: 60_000 });
    assert.equal(run.status, 1, run.stderr);
    const record = read(recordDir, 'donusum-olcumu.json');
    assert.equal(record.adimlar.uretim.sonuc, 'reddedildi');
    assert.equal(record.adimlar.uretim.neden.kod, 'PLANNER_CALL_COUNT_UNEXPECTED');
    assert.equal(record.adimlar.uretim.saglayici_api_istegi, 2);
    assert.equal(record.taslak_kaynagi, 'belirlenimci_yedek');
    assert.equal(record.adimlar.maddele.sonuc, 'calismadi');
    assert.equal(record.adimlar.maddele.neden.kod, 'KIYAS_TOPLAM_ISTEK_SINIRI');
    assert.equal(fs.existsSync(path.join(recordDir, 'donusum-maddele-defteri.jsonl')), false);
    assert.equal(record.adimlar.sentez.sonuc, 'calismadi');
    assert.equal(record.adimlar.sentez.neden.kod, 'KIYAS_TOPLAM_ISTEK_SINIRI');
    assert.equal(record.toplam_saglayici_istegi, 2);
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n', 'çoklu istekten sonra köprü tekrar çağrılmaz');
    assert.equal(fs.existsSync(path.join(recordDir, 'donusum-sentez-defteri.jsonl')), false);
  });

  await t.test('4I-E4B dönüşüm koşusu: istemdeki bir sayının parçası olan yeni sayı, istemde olmayan sayı olarak ölçülür', () => {
    const recordDir = path.join(dir, 'donusum-alt-sayi');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum-alt-sayi' }, timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const maddele = read(recordDir, 'donusum-olcumu.json').adimlar.maddele;
    assert.equal(maddele.sonuc, 'gecerli_oneri');
    assert.equal(maddele.olcum.istemde_olmayan_sayi, 1, '202, istemdeki 2026 içinde geçse de yeni sayıdır');
  });

  await t.test('kıyasta iki eksi yazımı aynı yeni değer sayılır, aralık ve sayısal sözcükler korunur', () => {
    const recordDir = path.join(dir, 'donusum-isaret');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum-isaret' }, timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const { olcum } = read(recordDir, 'donusum-olcumu.json').adimlar.maddele;
    assert.equal(olcum.istemde_olmayan_sayi, 1);
    assert.equal(olcum.sayi, 3);
    assert.equal(olcum.sozcuk.sonra, 7);
  });

  await t.test('süre aşımındaki ölçülmemiş çağrı sıfır sayılmaz ve sonraki dönüşümleri durdurur', () => {
    const recordDir = path.join(dir, 'donusum-zaman-asimi');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum-zaman-asimi' }, timeout: 60_000 });
    assert.equal(run.status, 1, run.stderr);
    const record = read(recordDir, 'donusum-olcumu.json');
    assert.equal(record.adimlar.uretim.saglayici_api_istegi, null);
    assert.equal(record.toplam_saglayici_istegi, null);
    for (const step of ['maddele', 'sentez']) assert.equal(record.adimlar[step].neden.kod, 'KIYAS_TOPLAM_ISTEK_SINIRI');
  });

  await t.test('4I-E4B dönüşüm koşusu: tamamlama satırı olmayan yer ayırma ölçülmemiş sayılır; sonraki canlı adımlar başlatılmaz', () => {
    const recordDir = path.join(dir, 'donusum-kesildi');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'donusum', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'donusum-uretim-kesildi' }, timeout: 60_000 });
    assert.equal(run.status, 1, run.stderr);
    const record = read(recordDir, 'donusum-olcumu.json');
    assert.equal(record.adimlar.uretim.sonuc, 'reddedildi');
    assert.equal(record.taslak_kaynagi, 'belirlenimci_yedek');
    for (const step of ['maddele', 'sentez']) {
      assert.equal(record.adimlar[step].sonuc, 'calismadi', step);
      assert.equal(record.adimlar[step].neden.kod, 'KIYAS_TOPLAM_ISTEK_SINIRI', step);
      assert.equal(record.adimlar[step].neden.ayrinti.kullanilan, null, step);
    }
    assert.equal(record.toplam_saglayici_istegi, null, 'kesilen çağrı sıfır istek sayılmaz');
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n', 'kesintiden sonra köprü yeniden çağrılmaz');
    assert.equal(fs.existsSync(path.join(recordDir, 'donusum-maddele-defteri.jsonl')), false);
  });

  await t.test('bütçe aşımı, eksik kullanım ve kesilen belge yanıtı ölçümde ayrılır', () => {
    for (const [mode, durum] of [['kosu', 'asildi'], ['kosu', 'olculemedi'], ['belgeler', 'asildi'], ['belgeler', 'olculemedi'], ['belgeler', 'kesildi']]) {
      const dirName = path.join(dir, `${mode}-${durum}`);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', dirName],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
      assert.equal(run.status, 1, run.stderr);
      const record = read(dirName, mode === 'kosu' ? 'kosu-olcumu.json' : 'belge-uretimi.json');
      assert.equal(record.saglayici_api_istegi, 1);
      assert.ok(record.yanit_ozeti);
      assert.equal(record.butce_durumu, durum === 'kesildi' ? 'uygun' : durum);
      assert.equal(record.kullanim.input_tokens, durum === 'olculemedi' ? null : 0);
      if (mode === 'kosu') {
        assert.equal(record.olcum, null);
        assert.equal(record.neden.kod, durum === 'asildi' ? 'KIYAS_BUTCE_ASIMI' : 'KIYAS_BUTCE_OLCULEMEDI');
        assert.ok(read(dirName, 'ham-yanit.json').text.includes('4i-yazim-1'));
        const replay = spawnSync(process.execPath, [KIYAS_BETIGI, 'oynat', '--kayit', dirName], { encoding: 'utf8', env, timeout: 60_000 });
        assert.equal(replay.status, 1, replay.stderr);
        assert.equal(read(dirName, 'oynat-olcumu.json').neden.kod, record.neden.kod);
      } else {
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dirName, 'belge-ham-yanit.txt'), 'utf8')), WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
        if (durum === 'kesildi') assert.deepEqual(record.sorunlar, ['REPORT_DRAFT_TRUNCATED']);
        assert.notEqual(record.sorunlar.length, 0);
      }
    }
  });

  await t.test('erişilemeyen dosya sistemi kökünde kayıt dizini araması sonlanır', () => {
    const recordDir = path.join(dir, 'erisilemeyen-kok');
    const attempt = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'erisilemeyen-kok' }, timeout: 5_000 });
    assert.equal(attempt.status, 1, attempt.error?.message ?? attempt.stderr);
    assert.match(attempt.stderr, /Kayıt dizininin dosya sistemi köküne erişilemiyor/u);
    assert.equal(fs.existsSync(recordDir), false);
  });

  await t.test('eksik veya geçersiz seçenekler kayıt ayırmadan reddedilir', () => {
    const invalid = path.join(dir, 'gecersiz-secenekler');
    for (const options of [
      ['--ayrinti'],
      ['--ayrinti', 'yogun'],
      ['--ayrinti', 'standart', '--ayrinti', 'kisa'],
      ['--bilinmeyen', 'deger'],
      ['--yonetici-karari', 'onayla']
    ]) {
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', invalid, ...options],
        { encoding: 'utf8', env, timeout: 20_000 });
      assert.equal(run.status, 2, run.stderr);
      assert.equal(fs.existsSync(invalid), false);
    }
    const documentsWithDetail = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'belgeler', '--kayit', invalid, '--ayrinti', 'kisa'],
      { encoding: 'utf8', env, timeout: 20_000 });
    assert.equal(documentsWithDetail.status, 2);
    assert.match(documentsWithDetail.stderr, /--ayrinti belge üretiminde kullanılamaz/u);
    assert.equal(fs.existsSync(invalid), false);
    const missingPath = spawnSync(process.execPath, [KIYAS_BETIGI, 'kosu', '--kayit', '--ayrinti', 'standart'],
      { encoding: 'utf8', env, timeout: 20_000 });
    assert.equal(missingPath.status, 2, missingPath.stderr);
  });

  await t.test('taban ölçümleri ayrıntı düzeylerini ve önceki ölçüm dosyasını ayrı saklar', () => {
    const baselineDir = path.join(dir, 'taban-duzeyleri');
    fs.mkdirSync(baselineDir);
    const legacy = path.join(baselineDir, 'taban-olcumu.json');
    fs.writeFileSync(legacy, 'eski ölçüm');
    for (const [detail, count] of [['kapsamli', 50], ['standart', 45]]) {
      const options = detail === 'standart' ? ['--ayrinti', detail] : [];
      const run = spawnSync(process.execPath, [KIYAS_BETIGI, 'taban', '--kayit', baselineDir, ...options],
        { encoding: 'utf8', env, timeout: 60_000 });
      assert.equal(run.status, 0, run.stderr);
      const measurement = read(baselineDir, `taban-${detail}-olcumu.json`);
      assert.equal(measurement.ayrinti, detail);
      for (const key of ['yalniz_rota', 'kaynakli']) {
        const metrics = measurement[key].olcum;
        assert.equal(metrics.paket_gorev_kimligi, count);
        assert.equal(new Set(metrics.paket_gorev_kimlikleri).size, count);
      }
      assert.deepEqual(measurement.yalniz_rota.olcum.paket_gorev_kimlikleri, measurement.kaynakli.olcum.paket_gorev_kimlikleri);
    }
    assert.equal(read(baselineDir, 'taban-kapsamli-olcumu.json').yalniz_rota.olcum.modele_giden_gorev, 50);
    assert.equal(fs.readFileSync(legacy, 'utf8'), 'eski ölçüm');
    const record = path.join(baselineDir, 'taban-kapsamli-olcumu.json');
    const previous = fs.readFileSync(record);
    const rejected = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'taban', '--kayit', baselineDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'taban-yazimi' }, timeout: 60_000 });
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /Sentetik taban yazma hatası/u);
    assert.deepEqual(fs.readFileSync(record), previous);
    assert.ok(fs.readdirSync(baselineDir).every((file) => !file.startsWith('.yayim-')));
    assert.equal(fs.existsSync(path.join(baselineDir, 'kopru-cagrilari.txt')), false);
  });

  await t.test('köprü Türkçe karakterleri parçalar arasında korur ve süreç hatalarını kaydeder', () => {
    for (const [durum, mode, code] of [
      ['utf8', 'belgeler', null],
      ['surec-baslamadi', 'belgeler', 'ENOENT'],
      ['erken-kapanis', 'kosu', 'EPIPE']
    ]) {
      const recordDir = path.join(dir, durum);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
      assert.equal(run.status, 1, run.stderr);
      assert.equal(run.signal, null);
      assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
      if (mode === 'kosu') {
        const record = read(recordDir, 'kosu-olcumu.json');
        assert.equal(record.neden.kod, 'KIYAS_KOPRU_HATASI');
        assert.equal(record.neden.ayrinti.kod, code);
        assert.equal(read(recordDir, 'kosular.jsonl').sonuc, 'reddedildi');
      } else {
        const record = read(recordDir, 'belge-uretimi.json');
        assert.equal(record.kopru_hatasi?.kod ?? null, code);
        const raw = fs.readFileSync(path.join(recordDir, 'belge-ham-yanit.txt'), 'utf8');
        assert.equal(raw, durum === 'utf8' ? 'İ' : '');
      }
    }
  });

  await t.test('oynatma eksik özgün kaydı reddeder ve defterdeki aşımı korur', () => {
    const liveDir = path.join(dir, 'kosu');
    const budgetLedger = 'kosu-koprusu-defteri.jsonl';
    for (const [caseName, originalDir, files, rejection] of [
      ['yalniz-ham', liveDir, [], 'KIYAS_BUTCE_OLCULEMEDI'],
      ['eksik-olcum', liveDir, [budgetLedger], 'KIYAS_BUTCE_OLCULEMEDI'],
      ['eksik-olcum-asim', path.join(dir, 'kosu-asildi'), [budgetLedger], 'KIYAS_BUTCE_ASIMI'],
      ['eksik-defter', liveDir, ['kosu-olcumu.json'], 'KIYAS_BUTCE_OLCULEMEDI'],
      ['okunmayan-defter', liveDir, ['kosu-olcumu.json', budgetLedger], 'KIYAS_BUTCE_OLCULEMEDI'],
      ['uyumsuz-defter', liveDir, ['kosu-olcumu.json', budgetLedger], 'KIYAS_BUTCE_OLCULEMEDI'],
      ['eksik-defter-asim', path.join(dir, 'kosu-asildi'), ['kosu-olcumu.json'], 'KIYAS_BUTCE_ASIMI'],
      ['uyumsuz-kimlik', liveDir, ['kosu-olcumu.json', budgetLedger], 'KIYAS_KIMLIK_UYUSMAZ'],
      ['uyumsuz-yanit', liveDir, ['kosu-olcumu.json', budgetLedger], 'KIYAS_YANIT_UYUSMAZ'],
      ['eksik-sonuc', liveDir, ['kosu-olcumu.json', budgetLedger], 'KIYAS_OZGUN_KOSU_EKSIK']
    ]) {
      const replayDir = path.join(dir, caseName);
      fs.mkdirSync(replayDir);
      for (const file of ['ham-yanit.json', ...files]) fs.copyFileSync(path.join(originalDir, file), path.join(replayDir, file));
      if (caseName === 'okunmayan-defter') {
        fs.writeFileSync(path.join(replayDir, budgetLedger), '{"usage":');
      } else if (caseName === 'uyumsuz-defter') {
        const ledger = read(replayDir, budgetLedger);
        ledger.usage.input_tokens += 1;
        fs.writeFileSync(path.join(replayDir, budgetLedger), JSON.stringify(ledger));
      } else if (caseName === 'uyumsuz-yanit') {
        const raw = read(replayDir, 'ham-yanit.json');
        fs.writeFileSync(path.join(replayDir, 'ham-yanit.json'), JSON.stringify({ ...raw, text: raw.text + ' ' }));
      } else if (caseName === 'uyumsuz-kimlik' || caseName === 'eksik-sonuc') {
        const original = read(replayDir, 'kosu-olcumu.json');
        if (caseName === 'uyumsuz-kimlik') original.cetvel_surumu += 1;
        else delete original.onay;
        fs.writeFileSync(path.join(replayDir, 'kosu-olcumu.json'), JSON.stringify(original));
      }
      const run = spawnSync(process.execPath, [KIYAS_BETIGI, 'oynat', '--kayit', replayDir], { encoding: 'utf8', env, timeout: 60_000 });
      assert.equal(run.status, 1, run.stderr);
      const record = read(replayDir, 'oynat-olcumu.json');
      assert.equal(record.neden.kod, rejection);
      assert.equal(record.onay, null);
      assert.equal(record.olcum, null);
      assert.ok(fs.readdirSync(replayDir).every((file) => !file.startsWith('oynatma-belgesi-')));
    }
  });

  await t.test('eksik kullanım satırları bilinen aşımı gizlemez ve toplam olarak kaydedilmez', () => {
    for (const durum of ['eksik-satir-ve-asim', 'yarim-defter-ve-asim']) {
      const recordDir = path.join(dir, durum);
      const run = (mode) => spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
      assert.equal(run('kosu').status, 1);
      const record = read(recordDir, 'kosu-olcumu.json');
      assert.equal(record.sonuc, 'reddedildi');
      assert.equal(record.neden.kod, 'KIYAS_BUTCE_ASIMI');
      assert.equal(record.butce_durumu, 'asildi');
      assert.equal(record.kullanim.cache_creation_input_tokens, null);
      assert.equal(record.saglayici_api_istegi, null);
      fs.rmSync(path.join(recordDir, 'kosu-olcumu.json'));
      assert.equal(run('oynat').status, 1);
      const replay = read(recordDir, 'oynat-olcumu.json');
      assert.equal(replay.ozgun_butce_durumu, 'asildi');
      assert.equal(replay.neden.kod, 'KIYAS_BUTCE_ASIMI');
      assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
    }
  });

  await t.test('köprü zaman aşımı ret nedeni olarak bütçe ölçümünden bağımsız kalır', () => {
    for (const [durum, budget] of [['zaman-asimi', 'olculemedi'], ['zaman-asimi-ve-asim', 'asildi']]) {
      for (const mode of ['kosu', 'belgeler']) {
        const recordDir = path.join(dir, `${mode}-${durum}`);
        const attempt = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir],
          { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
        assert.equal(attempt.status, 1, attempt.stderr);
        const record = read(recordDir, mode === 'kosu' ? 'kosu-olcumu.json' : 'belge-uretimi.json');
        assert.equal(record.butce_durumu, budget);
        assert.equal(record.kullanim.output_tokens, null);
        assert.deepEqual(record.hatalar, ['MODEL_COMMAND_TIMEOUT']);
        if (mode === 'kosu') {
          assert.equal(record.sonuc, 'reddedildi');
          assert.equal(record.neden.kod, 'MODEL_COMMAND_TIMEOUT');
          assert.equal(record.olcum, null);
        } else {
          assert.ok(record.sorunlar.some((problem) => problem.includes('MODEL_COMMAND_TIMEOUT')));
          assert.equal(record.fikstur_yayimlandi, false);
        }
        assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
      }
    }
  });

  await t.test('yarım kalan köprü defteri canlı kiplerde ham yanıtı ve bütçe reddini korur', () => {
    for (const mode of ['kosu', 'belgeler']) {
      const recordDir = path.join(dir, `${mode}-yarim-defter`);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'yarim-defter' }, timeout: 60_000 });
      assert.equal(run.status, 1, run.stderr);
      const record = read(recordDir, mode === 'kosu' ? 'kosu-olcumu.json' : 'belge-uretimi.json');
      assert.equal(record.butce_durumu, 'olculemedi');
      assert.ok(record.yanit_ozeti);
      if (mode === 'kosu') {
        assert.equal(record.neden.kod, 'KIYAS_BUTCE_OLCULEMEDI');
        assert.match(read(recordDir, 'ham-yanit.json').text, /4i-yazim-1/u);
      } else {
        assert.ok(record.sorunlar.includes('Köprü defteri okunamadı.'));
        assert.deepEqual(read(recordDir, 'belge-ham-yanit.txt'), WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
      }
    }
  });

  await t.test('ham yanıt yazılamazsa harcanan istek ve ölçülen aşım iki canlı kipte korunur', () => {
    for (const mode of ['kosu', 'belgeler']) {
      const recordDir = path.join(dir, `${mode}-ham-yanit-hatasi`);
      const run = (kip) => spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, kip, '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'asildi', KIYAS_ONAY_SINAMA_HATASI: 'ham-yanit-yazimi' }, timeout: 60_000 });
      assert.equal(run(mode).status, 1);
      const isReport = mode === 'kosu';
      const record = read(recordDir, isReport ? 'kosu-olcumu.json' : 'belge-uretimi.json');
      assert.equal(record.butce_durumu, 'asildi');
      assert.ok(record.yanit_ozeti);
      assert.equal(record.saglayici_api_istegi, 1);
      assert.ok(record.kullanim.cache_creation_input_tokens > record.butce.onbelleksiz_girdi);
      assert.ok(fs.existsSync(path.join(recordDir, `${mode}-kayit-ayirmasi`)));
      assert.equal(fs.existsSync(path.join(recordDir, isReport ? 'ham-yanit.json' : 'belge-ham-yanit.txt')), false);
      if (isReport) {
        assert.equal(record.sonuc, 'reddedildi');
        assert.equal(record.onay, null);
        assert.equal(record.neden.kod, 'EACCES');
        assert.equal(run('oynat').status, 1);
        const replay = read(recordDir, 'oynat-olcumu.json');
        assert.equal(replay.onay, null);
        assert.equal(replay.ozgun_butce_durumu, 'asildi');
        assert.match(replay.neden.ileti, /ham yanıt yok/u);
      } else {
        assert.equal(record.fikstur_yayimlandi, false);
        assert.ok(record.sorunlar.some((item) => item.includes('Ham belge yanıtı yazılamadı')));
      }
      assert.equal(run(mode).status, 1);
      assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
    }
  });

  await t.test('ilk onay, dışa aktarım ve kayıt hataları ayrı sonuçlar üretir', () => {
    const recordDir = path.join(dir, 'kosu');
    const recordPath = path.join(recordDir, 'oynat-olcumu.json');
    const accepted = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'oynat', '--kayit', recordDir],
      { encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(accepted.status, 0, accepted.stderr);
    const firstWord = read(recordDir, 'oynat-olcumu.json').onay.sonuc.dosya;
    const wordPath = path.join(recordDir, firstWord);
    const firstWordBytes = fs.readFileSync(wordPath);
    const replayFolders = () => fs.readdirSync(recordDir).filter((name) => name.startsWith('oynatma-belgesi-'));
    for (const [step, status, code] of [
      ['ilk-onay', 'onay_hatasi', 'STUDIO_ASSETS_UNAVAILABLE'],
      ['disa-aktarim', 'onaylandi_indirilemedi', 'STUDIO_ASSETS_UNAVAILABLE'],
      ['word-yazimi', 'onaylandi_indirilemedi', 'EACCES'],
      ['olcum-yazimi', null, 'EACCES']
    ]) {
      const previousRecord = fs.readFileSync(recordPath);
      const previousFolders = replayFolders();
      const attempt = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'oynat', '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_ONAY_SINAMA_HATASI: step }, timeout: 60_000 });
      assert.equal(attempt.status, 1, attempt.stderr);
      const lines = fs.readFileSync(path.join(recordDir, 'kosular.jsonl'), 'utf8').trim().split('\n');
      const last = JSON.parse(lines.at(-1));
      assert.equal(last.sonuc, 'reddedildi');
      assert.deepEqual(fs.readFileSync(wordPath), firstWordBytes, 'Önceki Word çıktısı korunmalı.');
      assert.ok(fs.readdirSync(recordDir).every((name) => !name.startsWith('.yayim-')));
      assert.deepEqual(replayFolders(), previousFolders, 'Başarısız oynatma yeni Word çıktısı bırakmamalı.');
      if (status === null) {
        assert.deepEqual(fs.readFileSync(recordPath), previousRecord);
        assert.match(attempt.stderr, /Ölçüm kaydı yazılamadı/u);
        assert.equal(attempt.stdout.trim(), '');
        assert.equal(last.kayit_hatasi.kod, code);
        continue;
      }
      const record = read(recordDir, 'oynat-olcumu.json');
      assert.equal(record.neden.kod, code);
      assert.equal(record.onay.ilk_deneme, step === 'ilk-onay' ? code : 'onaylandi');
      assert.deepEqual(record.onay.sonuc, { durum: status, dosya: null });
      assert.equal(record.olcum.negatif_iz_wordde, null);
    }
  });

  await t.test('bozuk gerçeklik cetveli oynatma reddi yazarken canlı koşu hakkını tüketmez', () => {
    const recordDir = path.join(dir, 'kosu');
    const run = (mode, where, durum) => spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', where],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
    assert.equal(run('oynat', recordDir, 'gecerli-yazar-yaniti').status, 0);
    const success = read(recordDir, 'oynat-olcumu.json');
    assert.equal(success.sonuc, 'gecerli_taslak');
    const originalFiles = ['kosu-olcumu.json', 'ham-yanit.json', 'kosu-koprusu-defteri.jsonl',
      'kopru-cagrilari.txt', success.onay.sonuc.dosya];
    const preserved = originalFiles.map((file) => fs.readFileSync(path.join(recordDir, file)));
    const rejected = run('oynat', recordDir, 'bozuk-cetvel');
    assert.equal(rejected.status, 1, rejected.stderr);
    const replay = read(recordDir, 'oynat-olcumu.json');
    assert.equal(replay.sonuc, 'reddedildi');
    assert.equal(replay.olcum, null);
    assert.equal(replay.ozgun_butce_durumu, 'uygun');
    assert.ok(Object.keys(identity).every((key) => !Object.hasOwn(replay, key)));
    assert.deepEqual(originalFiles.map((file) => fs.readFileSync(path.join(recordDir, file))), preserved);
    const liveDir = path.join(dir, 'bozuk-cetvel');
    assert.equal(run('kosu', liveDir, 'bozuk-cetvel').status, 1);
    assert.deepEqual(fs.readdirSync(liveDir), [], 'Canlı ön denetim çağrı yapmamalı ve yer ayırmamalı.');
  });

  await t.test('ön denetim başarısızlığı koşuyu ayırmaz, belge üretimi bozuk fikstürü yeniler', () => {
    const fixture = path.join(dir, 'deneme-belge-metinleri.json');
    const recordDir = path.join(dir, 'bozuk-belge-fiksturu');
    const run = (mode, durum = 'gecerli-belgeler', where = recordDir) => spawnSync(process.execPath,
      ['--require', preload, KIYAS_BETIGI, mode, '--kayit', where],
      { encoding: 'utf8', env: { ...env, KIYAS_BELGE_FIKSTURU: fixture, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });

    fs.writeFileSync(fixture, '{"belgeler":');
    for (const mode of ['kosu', 'taban']) {
      const strictRead = run(mode);
      assert.equal(strictRead.status, 1, strictRead.stderr);
      assert.match(strictRead.stderr, /SyntaxError/u);
    }
    assert.deepEqual(fs.readdirSync(recordDir), [], 'Ön denetim çağrı hakkını tüketmez.');
    const replaced = run('belgeler');
    assert.equal(replaced.status, 0, replaced.stderr);
    assert.deepEqual(read(dir, path.basename(fixture)).belgeler, WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
    const generation = read(recordDir, 'belge-uretimi.json');
    assert.equal(generation.fikstur_yayimlandi, true);
    assert.equal(read(dir, path.basename(fixture)).uretim.yanit_ozeti, generation.yanit_ozeti);
    const live = run('kosu');
    assert.equal(live.status, 0, live.stderr);
    assert.equal(read(recordDir, 'kosu-olcumu.json').onay.sonuc.durum, 'onaylandi_indirildi');

    const callLog = path.join(recordDir, 'kopru-cagrilari.txt');
    const calls = fs.readFileSync(callLog);
    assert.equal(run('oynat').status, 0);
    assert.equal(read(recordDir, 'oynat-olcumu.json').sonuc, 'gecerli_taslak');
    const kept = fs.readFileSync(fixture);
    fs.writeFileSync(fixture, '{"belgeler":');
    const rejected = run('oynat');
    assert.equal(rejected.status, 1, rejected.stderr);
    const replay = read(recordDir, 'oynat-olcumu.json');
    assert.equal(replay.sonuc, 'reddedildi');
    assert.equal(replay.onay, null);
    assert.equal(replay.istem_karakteri, null);
    assert.deepEqual(fs.readFileSync(callLog), calls);
    fs.writeFileSync(fixture, kept);
    const tracked = fs.readFileSync(textsPath);
    const failedDir = path.join(dir, 'belge-yazim-hatasi');
    const failedWrite = run('belgeler', 'belge-yazimi', failedDir);
    assert.equal(failedWrite.status, 1);
    assert.match(failedWrite.stderr, /Sentetik kısmi yazma hatası/u);
    assert.deepEqual(fs.readFileSync(fixture), kept);
    assert.deepEqual(fs.readFileSync(textsPath), tracked);
    const failed = read(failedDir, 'belge-uretimi.json');
    assert.equal(failed.fikstur_yayimlandi, false);
    assert.equal(failed.butce_durumu, 'uygun');
    assert.ok(failed.sorunlar.some((item) => item.includes('fikstürü yayımlanamadı')));
    assert.ok(fs.readdirSync(dir).every((name) => !name.startsWith('.yayim-')));
    for (const durum of ['belge-kaydi-yayimi', 'fikstur-yayimi']) {
      const where = path.join(dir, durum);
      const failedPublish = run('belgeler', durum, where);
      assert.equal(failedPublish.status, 1, failedPublish.stderr);
      assert.match(failedPublish.stderr, /Sentetik yayımlama hatası/u);
      assert.equal(failedPublish.stdout, '');
      assert.deepEqual(fs.readFileSync(fixture), kept);
      assert.deepEqual(fs.readFileSync(textsPath), tracked);
      assert.deepEqual(read(where, 'belge-ham-yanit.txt'), WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
      assert.equal(read(where, 'belge-koprusu-defteri.jsonl').apiCalls, 1);
      assert.ok(fs.existsSync(path.join(where, 'belgeler-kayit-ayirmasi')));
      assert.ok(fs.readdirSync(where).every((name) => !name.startsWith('.yayim-')));
      if (durum === 'fikstur-yayimi') assert.equal(read(where, 'belge-uretimi.json').fikstur_yayimlandi, false);
      else assert.equal(fs.existsSync(path.join(where, 'belge-uretimi.json')), false);
    }
    assert.deepEqual(read(recordDir, 'belge-uretimi.json'), generation);
  });

  await t.test('yardımcı özet hatasında başarılı koşu oynatılabilir ve ölçülen istem tabanla aynıdır', () => {
    const recordDir = path.join(dir, 'yardimci-ozet-yazilamadi');
    fs.mkdirSync(path.join(recordDir, 'kosular.jsonl'), { recursive: true });
    const run = (mode) => spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, mode, '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'gecerli-yazar-yaniti' }, timeout: 60_000 });
    const liveRun = run('kosu');
    assert.equal(liveRun.status, 0, liveRun.stderr);
    assert.match(liveRun.stderr, /Uyarı: Yardımcı koşu özeti yazılamadı/u);
    const live = read(recordDir, 'kosu-olcumu.json');
    assert.deepEqual(JSON.parse(liveRun.stdout), live);
    assert.equal(live.sonuc, 'gecerli_taslak');
    assert.equal(read(recordDir, 'kosu-koprusu-defteri.jsonl').apiCalls, 1);
    const replay = run('oynat');
    assert.equal(replay.status, 0, replay.stderr);
    assert.match(replay.stderr, /Uyarı: Yardımcı koşu özeti yazılamadı/u);
    const played = read(recordDir, 'oynat-olcumu.json');
    assert.equal(played.ozgun_istem_dogrulandi, true);
    assert.equal(played.istem_karakteri, live.istem_karakteri);
    assert.ok(live.istem_karakteri > 0);
    const baseline = run('taban');
    assert.equal(baseline.status, 0, baseline.stderr);
    assert.equal(read(recordDir, 'taban-kapsamli-olcumu.json').kaynakli.istem_karakteri, live.istem_karakteri);
    assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
  });

  await t.test('geçersiz sentetik yanıt yazar ayrıştırıcısında kesin kodla reddedilir', () => {
    const recordDir = path.join(dir, 'gecersiz-yazar-yaniti');
    const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', recordDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'gecersiz-yazar-yaniti' }, timeout: 60_000 });
    assert.equal(run.status, 1, run.stderr);
    const record = read(recordDir, 'kosu-olcumu.json');
    assert.equal(record.butce_durumu, 'uygun');
    assert.equal(record.sonuc, 'reddedildi');
    assert.equal(record.neden.kod, 'AI_PROVIDER_RESPONSE_INVALID');
    assert.deepEqual(record.neden.ayrinti, { reason: 'REPORT_DRAFT_INVALID', draftCode: 'REPORT_DRAFT_NOT_JSON', path: null, retryable: false });
    assert.equal(read(recordDir, 'ham-yanit.json').text, 'geçersiz');
    assert.ok(record.istem_karakteri > 0);
    assert.equal(record.olcum, null);
  });

  await t.test('belge fikstürü ancak aday dosyaların tamamı mevcut kaynak sınırlarıyla yüklenebildiğinde yazılır', () => {
    const original = fs.readFileSync(textsPath);
    for (const [durum, problem] of [
      ['gecerli-belgeler', null],
      ['belge-sinirini-asan-pdf', 'Belge yükleme doğrulaması: SOURCE_PAGE_LIMIT'],
      ['cikarimda-negatif-iz', 'Y1 (çıkarım): negatif iz "NEGATIF_IZ_HARIC_BELGE"'],
      ['haric-baslik', 'Y1: negatif iz "Dış ekip fiber çekimi"'],
      ['cikarimda-haric-baslik', 'Y1 (çıkarım): negatif iz "Dış ekip fiber çekimi"']
    ]) {
      const recordDir = path.join(dir, durum);
      const run = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'belgeler', '--kayit', recordDir],
        { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: durum }, timeout: 60_000 });
      const record = read(recordDir, 'belge-uretimi.json');
      assert.equal(fs.readFileSync(path.join(recordDir, 'kopru-cagrilari.txt'), 'utf8'), 'çağrı\n');
      assert.equal(record.butce_durumu, 'uygun');
      if (!problem) {
        assert.equal(run.status, 0, run.stderr);
        assert.deepEqual(record.sorunlar, []);
        assert.equal(record.fikstur_yayimlandi, true);
        assert.deepEqual(read(recordDir, 'aday-belge-metinleri.json').belgeler, WEEKLY_TEAM_DOCUMENT_TEXTS.belgeler);
      } else {
        assert.equal(run.status, 1, run.stderr);
        assert.equal(record.fikstur_yayimlandi, false);
        assert.deepEqual(record.sorunlar, [problem]);
        assert.equal(fs.existsSync(path.join(recordDir, 'aday-belge-metinleri.json')), false);
      }
    }
    assert.deepEqual(fs.readFileSync(textsPath), original);
  });

  await t.test('özgün istem, açık yönetici kararı ve her oynatmanın Word çıktısı doğrulanır', () => {
    const flagDir = path.join(dir, 'isaretli-oynatma');
    const first = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'kosu', '--kayit', flagDir],
      { encoding: 'utf8', env: { ...env, KIYAS_SENTETIK_DURUM: 'isaretli' }, timeout: 60_000 });
    assert.equal(first.status, 0, first.stderr);
    const play = (...args) => spawnSync(process.execPath, [KIYAS_BETIGI, 'oynat', '--kayit', flagDir, ...args],
      { encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(play('--ayrinti', 'standart').status, 1);
    assert.equal(read(flagDir, 'oynat-olcumu.json').neden.kod, 'KIYAS_AYRINTI_UYUSMAZ');
    const recorded = play('--yonetici-karari', 'korundu');
    assert.equal(recorded.status, 0, recorded.stderr);
    const success = read(flagDir, 'oynat-olcumu.json');
    const word = path.join(flagDir, success.onay.sonuc.dosya);
    assert.ok(readZipEntries(fs.readFileSync(word)).has('word/document.xml'));
    assert.equal(play().status, 0);
    const blocked = read(flagDir, 'oynat-olcumu.json');
    assert.equal(blocked.onay.ilk_deneme, 'STUDIO_CLAIMS_UNRESOLVED');
    assert.equal(blocked.onay.sonuc.dosya, null);
    assert.equal(blocked.olcum.negatif_iz_wordde, null);
    assert.ok(fs.existsSync(word), 'Geçmiş Word çıktısı korunmalı.');
    for (const step of ['kayit', 'onay']) {
      const failed = spawnSync(process.execPath, ['--require', preload, KIYAS_BETIGI, 'oynat', '--kayit', flagDir, '--yonetici-karari', 'korundu'],
        { encoding: 'utf8', env: { ...env, KIYAS_ONAY_SINAMA_HATASI: step }, timeout: 60_000 });
      assert.equal(failed.status, 1, failed.stderr);
      const measurement = read(flagDir, 'oynat-olcumu.json');
      assert.equal(measurement.neden.kod, 'STUDIO_VERSION_CONFLICT');
      assert.equal(measurement.onay.ilk_deneme, 'STUDIO_CLAIMS_UNRESOLVED');
      assert.equal(measurement.onay.sonuc.dosya, null);
      assert.equal(measurement.onay.yonetici_karari?.karar ?? null, step === 'onay' ? 'korundu' : null);
      assert.equal(measurement.olcum.negatif_iz_wordde, null);
    }
    const raw = read(flagDir, 'ham-yanit.json');
    const { ayrinti: _ayrinti, istem_ozeti: _istem, ...legacyRaw } = raw;
    fs.writeFileSync(path.join(flagDir, 'ham-yanit.json'), JSON.stringify(legacyRaw));
    assert.equal(play().status, 0, 'Eski ham kayıt ayrıntıyı ve özeti özgün ölçümden almalı.');
    assert.equal(read(flagDir, 'oynat-olcumu.json').ozgun_istem_dogrulandi, true);
    fs.writeFileSync(path.join(flagDir, 'ham-yanit.json'), JSON.stringify({ ...raw, istem_ozeti: 'farkli-istem' }));
    assert.equal(play().status, 1);
    const mismatched = read(flagDir, 'oynat-olcumu.json');
    assert.equal(mismatched.neden.kod, 'KIYAS_ISTEM_UYUSMAZ');
    assert.equal(mismatched.ozgun_istem_dogrulandi, false);
  });
});

for (const [name, content, digest, rejection] of [
  ['özgün bütçesi eksik ham yanıt', JSON.stringify({ text: 'geçersiz', finishReason: 'stop', ayrinti: 'kapsamli' }), createHash('sha256').update('geçersiz').digest('hex'), 'KIYAS_BUTCE_OLCULEMEDI'],
  ['özgün ayrıntısı eksik yanıt', JSON.stringify({ text: 'eski kayıt', finishReason: 'stop' }), createHash('sha256').update('eski kayıt').digest('hex'), 'KIYAS_AYRINTI_BILINMIYOR'],
  ['yarım kalmış yanıt dosyası', '{"text":', null, null]
]) {
  test(`yeniden oynatma: ${name} reddi kaydedilir ve betik hata koduyla çıkar`, (t) => {
    const dir = externalRecordRoot('haftalik-kiyas-oynatma-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const raw = path.join(dir, 'ham-yanit.json');
    fs.writeFileSync(raw, content);
    const run = spawnSync(process.execPath, [KIYAS_BETIGI, 'oynat', '--kayit', dir], { encoding: 'utf8', timeout: 60_000 });
    const record = JSON.parse(fs.readFileSync(path.join(dir, 'oynat-olcumu.json'), 'utf8'));
    const log = JSON.parse(fs.readFileSync(path.join(dir, 'kosular.jsonl'), 'utf8'));
    assert.equal(record.sonuc, 'reddedildi');
    assert.equal(record.yanit_ozeti, digest);
    assert.equal(log.sonuc, record.sonuc);
    assert.ok(record.neden.ileti);
    assert.equal(record.neden.kod, rejection);
    assert.equal(record.istem_karakteri, null);
    if (rejection === 'KIYAS_AYRINTI_BILINMIYOR') assert.equal(record.ayrinti, null);
    assert.deepEqual(JSON.parse(run.stdout).neden, record.neden);
    assert.equal(run.status, 1);
    assert.equal(fs.readFileSync(raw, 'utf8'), content);
  });
}

test('haftalık kıyas ölçücüsü iddiaları yapılandırılmış sınıflarına göre sayar', () => {
  const iddialar = ['desteklenen_yorum', 'nesnel_olgu', 'editoryal_dil', 'nesnel_olgu'].map((sinif) => ({ sinif }));
  const metrics = evaluateWeeklyTeamDraft({ draft: { iddialar } });
  assert.equal(metrics.iddia, 4);
  assert.deepEqual(metrics.iddia_siniflari, { nesnel_olgu: 2, desteklenen_yorum: 1, editoryal_dil: 1, desteksiz_maddi_iddia: 0 });
});

test('Word aynı paragraftaki bitişik metin parçalarını tek başlık olarak gösterir', () => {
  const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:body><w:p><w:r><w:t xml:space="preserve">Dış ekip </w:t></w:r>'
    + '<w:r><w:t>fiber çekimi</w:t></w:r></w:p></w:body></w:document>';
  assert.equal(displayedWordText(xml, 'word/document.xml'), 'Dış ekip fiber çekimi');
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
    assert.ok(entries.has('word/document.xml'), 'Word gövdesi bulunmalı.');
    assert.equal(entries.has('word/comments.xml'), false, 'Word iddia işareti ya da yorum taşımaz');
    for (const [part, data] of entries) {
      if (!part.startsWith('word/') || !part.endsWith('.xml')) continue;
      const xml = data.toString('utf8');
      const displayed = displayedWordText(xml, part);
      for (const item of L.negatif_kontroller) {
        if (item.iz) assert.ok(!displayed.includes(item.iz) && !xml.includes(item.iz), `${item.kod} izi ${part} parçasında yok`);
        if (item.tur !== 'haric_belge') {
          assert.ok(!displayed.includes(item.baslik) && !xml.includes(item.baslik), `${item.kod} başlığı ${part} parçasında yok`);
        }
      }
    }
    // Kapsamlı ve veri zengin sunumda Ek A görev tablosu yetkili görevlerden üretilir.
    assert.ok(displayedWordText(entries.get('word/document.xml').toString('utf8'), 'word/document.xml').includes(taskByCode.get('G31').baslik));
  });
});

test('haftalık kıyas sunum kartı: Yapılandır ekranının bileşen durumları bu yapılandırmanın gerçek kompozisyonuyla tutarlıdır', async () => {
  await withWeeklyStack(studioGateway(), async ({ deps }) => {
    const config = weeklyTeamReportConfig({ haricBelgeler: [] });
    const { yapiBasliklari } = await svc.loadStudioOptions({ deps });
    const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config } });
    const states = Object.fromEntries(studioPresentationComponents(config, yapiBasliklari).map((item) => [item.kimlik, item.durum]));
    // Blok kimliği `bölüm:bileşen:tür` biçimindedir; bileşen kimliği ikinci parçadır.
    const blocks = new Set(view.kompozisyon.bolumler.flatMap((section) => (section.bloklar ?? []).map((block) => block.kimlik.split(':')[1])));
    for (const [id, state] of Object.entries(states)) {
      if (state === 'yok') assert.equal(blocks.has(id), false, `${id} bu sunumda yok`);
      if (state === 'dahil') assert.ok(blocks.has(id), `${id} her raporda`);
    }
    // Bu veri setinde veriye bağlı bileşenlerin koşulu sağlanır: dört projede tamamlama, açık görevlerde termin dağılımı.
    // Kanonik kartlar açık, geciken ve yaklaşan görevleri gösterdiğinden Şekil 1 aynı dağılımı yinelemez (yok).
    for (const id of ['gosterge_kartlari', 'tablo_1', 'ek_a']) assert.equal(states[id], 'kosullu');
    assert.equal(states.sekil_1, 'yok');
    assert.equal(view.sunum.sekil1, null);
    for (const id of ['gosterge_kartlari', 'tablo_1', 'ek_a', 'kaynak_notu']) assert.ok(blocks.has(id), `${id} kompozisyonda`);
  });
});

test('işareti olmadan yalnız grafik etiketine sızan hariç görev başlığı taslakta ve Word içinde yakalanır', async () => {
  const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
  const etiket = L.negatif_kontroller.find(({ kod }) => kod === 'N1').baslik;
  const draft = { bolumler: [{ bilesenler: [{ tur: 'grafik', veri: { seriler: [{ noktalar: [{ etiket }] }] } }] }] };
  const buffer = writeOoxmlPackage([
    ['word/document.xml', Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')],
    ['word/charts/chart-bilesen1.xml', Buffer.from('<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:v>' + etiket + '</c:v></c:chart>')]
  ]);
  const metrics = evaluateWeeklyTeamDraft({ draft }, { docxText: await weeklyWordText(buffer) });
  assert.deepEqual(metrics.negatif_baslik_taslakta, [etiket]);
  assert.deepEqual(metrics.negatif_baslik_wordde, [etiket]);
  assert.equal(evaluateWeeklyTeamDraft({ draft }).negatif_baslik_wordde, null);
});

test('dönüşüm kıyası gruplanan tutarı tek sayı sayar, bağımlılık göndergelerini olgu saymaz', () => {
  const measure = (metin, text, item = {}) => proposalMeasure({ oneri: { bloklar: [{ metin }] } }, [],
    [{}, {}, { content: 'Kanıt\n' + JSON.stringify({ kanitlar: [item] }) }, { content: text }]);
  for (const space of [' ', '\u00a0', '\u202f']) {
    const amount = 'Fark -1' + space + '250 TL.';
    assert.equal(measure(amount, amount).sayi, 1);
    assert.equal(measure(amount, amount).istemde_olmayan_sayi, 0);
    assert.equal(measure('250 TL', amount).istemde_olmayan_sayi, 1);
  }
  for (const key of ['oncul', 'ardil']) {
    const bagimliliklar = { [key]: ['E47'] };
    assert.equal(measure('47 görev', '', { bagimliliklar }).istemde_olmayan_sayi, 1);
    assert.equal(measure('47 görev', '', { bagimliliklar, deger: 47 }).istemde_olmayan_sayi, 0);
  }
});
