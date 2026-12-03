/**
 * Bilgin Aşama 4I-D — onaylı Stüdyo taslağının kurumsal Word belgesi: zengin metin blokları şablon stillerine,
 * biçimler güvenli OOXML çalıştırma özelliklerine eşlenir; her numaralı liste 1'den başlar; onay, sürüm, düzenleme,
 * görev seçimi ve kapak özellikleri belgeye yazılır; önizleme sunum modeli belgeyle aynı olgulardan gelir.
 * Bütün veri sentetiktir.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { studioGateway, withStudioStack, writerResponseFor } from './helpers/executiveStudioHarness.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, attr, child, children, parseDocxXml, readDocxStringProperties } from './helpers/docxXml.mjs';

const { validateModelRegistry } = await import('../src/domain/ai/aiModelRegistry.js');
const { REPORT_BENCH_USERS } = await import('./helpers/executiveReportBenchmarkSeed.mjs');
const svc = await import('../src/server/ai/report/reportStudioService.js');

async function approvedDocument(deps, config, mutate) {
  const view = await svc.generateStudioDraft({ deps, body: { yapilandirma: config }, emit: () => {} });
  let status = view;
  if (mutate) {
    const belge = JSON.parse(JSON.stringify(view.belge));
    mutate(belge);
    status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: { surum: status.surum, belge } });
  }
  status = await svc.saveStudioDraft({ draftId: view.kimlik, deps, body: {
    surum: status.surum, incelemeSurumu: status.incelemeSurumu,
    inceleme: view.belge.bolumler.map((section) => ({ bolum: section.kimlik, incelendi: true }))
  } });
  const { surum, incelemeSurumu } = status;
  await svc.approveStudioDraft({ draftId: view.kimlik, deps, body: { surum, incelemeSurumu, beyan: true } });
  const result = await svc.exportStudioDraft({ draftId: view.kimlik, deps, body: { surum } });
  const parts = readZipEntries(result.buffer);
  return { view, result, parts, xml: (name) => parts.get(name).toString('utf8') };
}

const CONFIG = Object.freeze({
  sema: '4i-studyo-1',
  istek: { rapor_turu: 'haftalik', kapsam: { tur: 'ekip', kimlikler: ['tum_ekip'] }, ayrinti: 'standart' },
  sunum: { gorseller: 'temel', kapak: 'koyu' }
});

test('belge: zengin metin blokları şablon stillerine, biçimler w:b, w:i ve w:u çalıştırma özelliklerine eşlenir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { xml, parts } = await approvedDocument(deps, CONFIG, (belge) => {
      belge.bolumler[0].bloklar = [
        { tur: 'alt_baslik', parcalar: [{ metin: 'Genel görünüm' }] },
        { tur: 'paragraf', parcalar: [{ metin: 'Düz ' }, { metin: 'kalın', kalin: true }, { metin: ' ' }, { metin: 'eğik', italik: true }, { metin: ' ' }, { metin: 'altı çizili', alti_cizili: true }] },
        { tur: 'madde', parcalar: [{ metin: 'Madde satırı' }] }
      ];
    });
    const documentXml = xml('word/document.xml');
    assert.match(documentXml, /<w:pStyle w:val="Heading2"\/>[\s\S]*?Genel görünüm/u);
    const runs = all(parseDocxXml(documentXml, 'word/document.xml'), 'w:r');
    for (const [text, marks] of [['kalın', ['w:b', 'w:bCs']], ['eğik', ['w:i', 'w:iCs']], ['altı çizili', ['w:u']]]) {
      const run = runs.find((node) => children(node, 'w:t')[0]?.textContent === text);
      assert.ok(run, text);
      const [properties] = children(run, 'w:rPr');
      assert.ok(properties, text);
      assert.deepEqual([...properties.children].map((node) => node.tagName), marks);
      if (marks.includes('w:u')) assert.equal(attr(children(properties, 'w:u')[0], 'w:val'), 'single');
    }
    assert.match(documentXml, /<w:pStyle w:val="BilginListeMaddesi"\/>[\s\S]*?Madde satırı/u);
    assert.equal(/<w:hyperlink|<w:instrText|<w:object|<w:pict|<w:altChunk/u.test(documentXml), false, 'güvensiz OOXML öğesi üretilmez');
    // Belgedeki tek alan kodları üreticinin Şekil/Tablo sıra numaralarıdır; düzenlenen metinden alan kodu doğmaz.
    for (const match of documentXml.matchAll(/<w:fldSimple w:instr="([^"]*)"/gu)) assert.match(match[1], /^ SEQ (Tablo|Şekil) \\\* ARABIC $/u);
    // Bütün XML parçaları iyi biçimlidir; paket gömülü nesne ya da makro taşımaz.
    for (const name of parts.keys()) {
      assert.doesNotMatch(name, /vbaProject|activeX|oleObject/iu, name);
      if (/\.(xml|rels)$/u.test(name)) parseDocxXml(parts.get(name).toString('utf8'), name);
    }
  });
});

test('belge: ayrı numaralı listeler 1\'den yeniden başlar; numaralandırma örnekleri şablonun soyut listesine bağlanır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { xml } = await approvedDocument(deps, CONFIG, (belge) => {
      belge.bolumler[0].bloklar.push(
        { tur: 'numara', parcalar: [{ metin: 'Birinci liste bir' }] },
        { tur: 'numara', parcalar: [{ metin: 'Birinci liste iki' }] },
        { tur: 'paragraf', parcalar: [] },
        { tur: 'numara', parcalar: [{ metin: 'İkinci liste bir' }] }
      );
    });
    const document = parseDocxXml(xml('word/document.xml'), 'word/document.xml');
    const numIds = all(document, 'w:numPr').map((paragraphNumbering) => {
      assert.deepEqual([...paragraphNumbering.children].map((node) => node.localName), ['ilvl', 'numId']);
      assert.equal(attr(child(paragraphNumbering, 'w:ilvl')), '0');
      const id = attr(child(paragraphNumbering, 'w:numId'));
      assert.match(id ?? '', /^\d+$/u);
      return id;
    });
    assert.equal(numIds.length, 3);
    assert.equal(numIds[0], numIds[1], 'aynı listenin maddeleri aynı numaralandırma örneğini kullanır');
    assert.notEqual(numIds[1], numIds[2], 'ayrı liste yeni örnekle 1\'den başlar');
    const numbering = parseDocxXml(xml('word/numbering.xml'), 'word/numbering.xml');
    const instances = all(numbering, 'w:num');
    for (const id of new Set(numIds)) {
      const matches = instances.filter((node) => attr(node, 'w:numId') === id);
      assert.equal(matches.length, 1, `Numaralandırma örneği ${id}`);
      const [instance] = matches;
      assert.deepEqual([...instance.children].map((node) => node.localName), ['abstractNumId', 'lvlOverride']);
      assert.equal(attr(child(instance, 'w:abstractNumId')), '3');
      const override = child(instance, 'w:lvlOverride');
      assert.equal(attr(override, 'w:ilvl'), '0');
      assert.deepEqual([...override.children].map((node) => node.localName), ['startOverride']);
      assert.equal(attr(child(override, 'w:startOverride')), '1');
    }
  });
});

test('belge: onay, taslak sürümü, düzenlenen bölümler, görev seçimi ve açık kapak özelliklere yazılır; kaynak notu onayı bildirir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const config = { ...CONFIG, istek: { ...CONFIG.istek, gorev_secimi: { oncelik: 'yuksek_ve_uzeri', odaklar: ['geciken'] } }, sunum: { gorseller: 'temel', kapak: 'acik' } };
    const { xml, view } = await approvedDocument(deps, config, (belge) => { belge.bolumler[1].bloklar[0].parcalar = [{ metin: 'Yönetici bu bölümü yeniden yazdı.' }]; });
    const properties = readDocxStringProperties(xml('docProps/custom.xml'));
    assert.equal(properties.get('BilginOnayDurumu'), 'onaylandi');
    assert.equal(properties.get('BilginTaslakSurumu'), '2', 'inceleme işareti sürüm üretmez; yalnızca içerik değişikliği üretir');
    assert.equal(properties.get('BilginDuzenlenenBolumler'), view.belge.bolumler[1].kimlik);
    assert.equal(properties.get('BilginKapakVaryanti'), 'acik');
    assert.match(properties.get('BilginGorevSecimi') ?? '', /yuksek_ve_uzeri/u);
    assert.match(properties.get('BilginOnayAni') ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/u);
    const documentXml = xml('word/document.xml');
    assert.match(documentXml, /yönetici tarafından düzenlenmiştir/u);
    assert.match(documentXml, /incelenerek onaylanmıştır/u);
  });
});

test('belge: tam ekip takma adı kapakta ve önizlemede okunur kurumsal etiketle gösterilir', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { xml, view } = await approvedDocument(deps, CONFIG);
    assert.equal(view.rapor.kapsam, 'Yönetim kapsamındaki tüm ekip');
    const documentXml = xml('word/document.xml');
    assert.match(documentXml, /Yönetim kapsamındaki tüm ekip/u);
    assert.equal(/>tum_ekip</u.test(documentXml), false, 'ham kapsam kimliği belgeye yazılmaz');
  });
});

test('belge: Türkçe tam ekip takma adları ile açıkça seçilen aynı adlı ekip ayrı etiketlenir', async () => {
  const { REPORT_NAMED_TEAM_PREFIX } = await import('../src/domain/ai/report/reportRequest.js');
  await withStudioStack({}, async ({ deps, stack }) => {
    stack.db.people.find(({ Sicil }) => Sicil === REPORT_BENCH_USERS.CAN).Team = 'Tüm Ekip';
    for (const [id, label] of [
      ['tüm_ekip', 'Yönetim kapsamındaki tüm ekip'],
      ['Tüm Ekip', 'Yönetim kapsamındaki tüm ekip'],
      [REPORT_NAMED_TEAM_PREFIX + 'Tüm Ekip', 'Tüm Ekip']
    ]) {
      const config = { ...CONFIG, istek: { ...CONFIG.istek, kapsam: { tur: 'ekip', kimlikler: [id] } } };
      const { xml, view } = await approvedDocument(deps, config);
      assert.equal(view.rapor.kapsam, label);
      assert.ok(xml('word/document.xml').includes(`>${label}<`));
    }
  });
});

test('önizleme sunum modeli: gösterge kartları ve tablo belgedeki sunucu olgularıyla aynı değerleri taşır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const { xml, view } = await approvedDocument(deps, { ...CONFIG, istek: { ...CONFIG.istek, kapsam: { tur: 'projeler', kimlikler: ['PRJ-KUZEY', 'PRJ-MELTEM', 'PRJ-PUSULA'] } } });
    const documentXml = xml('word/document.xml');
    assert.ok(view.sunum.kartlar.length >= 3);
    const cells = documentXml.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/gu);
    for (const card of view.sunum.kartlar) {
      const cell = cells.find((part) => part.includes(`>${card.etiket}<`));
      assert.ok(cell, card.etiket);
      assert.ok(cell.includes(`>${card.degerMetni}<`), card.etiket);
    }
    assert.ok(view.sunum.tablo1);
    const document = parseDocxXml(documentXml, 'word/document.xml');
    const table = all(document, 'w:tbl').find((candidate) => all(candidate, 'w:tblHeader').length);
    assert.ok(table, 'Tablo 1 belgenin içinde bulunmalıdır');
    const rows = children(table, 'w:tr').map((row) => children(row, 'w:tc').map((cell) =>
      all(cell, 'w:t').map((text) => text.textContent).join('')
    ));
    assert.deepEqual(rows.slice(1, -1), view.sunum.tablo1.satirlar.map((row) => [row.proje, row.degerMetni, row.kapsam]));
    assert.deepEqual(rows.at(-1).slice(1), [view.sunum.tablo1.toplam.degerMetni, view.sunum.tablo1.toplam.kapsam]);
  });
});

test('Belge: düzenlenmeyen bölümün satır yapısı incelenen metne uyar', async () => {
  const gateway = studioGateway(({ messages }) => ({
    text: writerResponseFor(messages, { paragraphText: () => 'Birinci satır.\nİkinci satır.' })
  }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, xml } = await approvedDocument(deps, CONFIG);
    assert.equal(view.belge.bolumler[0].bloklar[0].parcalar[0].metin, 'Birinci satır. İkinci satır.');
    assert.match(xml('word/document.xml'), /Birinci satır\. İkinci satır\./u);
  });
});


test('belge: uzun geçerli model kimliği ve geçersiz dizin künyesi onaylı indirmeyi engellemez', async () => {
  const model = 'm'.repeat(200);
  const { ok, registry } = validateModelRegistry({
    version: 1,
    models: [{ id: model, provider: 'onprem', capabilities: ['chat'], contextTokens: 200000, maxConcurrency: null, enabled: true }],
    profiles: { 'report.writer': { model, maxOutputTokens: 65536 } }
  });
  assert.ok(ok);
  const gateway = studioGateway((options) => ({ text: writerResponseFor(options.messages), model, configuredModel: model }));
  await withStudioStack({ gateway, registry }, async ({ deps, stack }) => {
    const person = stack.db.people.find(({ Sicil }) => Sicil === REPORT_BENCH_USERS.YONETICI);
    for (const invalid of ['\t', '\uFFFF']) {
      person.DisplayName = `Selin${invalid}Karahan`;
      person.Department = `Geçersiz${invalid}Müdürlük`;
      const { view, xml } = await approvedDocument(deps, CONFIG);
      assert.equal(view.rapor.hazirlayan, 'Yetkili yönetici');
      assert.ok(xml('docProps/custom.xml').includes(model));
      assert.match(xml('word/document.xml'), /Sistem Tasarım Birimi/u);
    }
  });
});
