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
const { loadStudioAssets } = await import('../src/server/ai/report/reportStudioAssets.js');
const { validateExecutiveReportTemplate } = await import('../src/server/ai/report/reportDocx.js');
const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');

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

test('düzyazı ağırlıklı raporun kaynak notu görev seçiminin toplu hesaplara etkisini doğru açıklar', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const config = { ...CONFIG, istek: { ...CONFIG.istek, gorev_secimi: { oncelik: 'kritik', odaklar: [] } },
      sunum: { ...CONFIG.sunum, gorseller: 'duzyazi_agirlikli' } };
    const { view, xml } = await approvedDocument(deps, config);
    const sentence = 'Toplu hesaplamalar bu seçimle süzülmez.';
    assert.deepEqual(view.sunum.kartlar, []);
    assert.equal(view.sunum.sekil1, null);
    assert.equal(view.sunum.tablo1, null);
    assert.ok(view.sunum.kaynakNotu.includes(sentence));
    assert.ok(xml('word/document.xml').includes(sentence));
  });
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
    const document = parseDocxXml(documentXml, 'word/document.xml');
    for (const [text, style] of [['Genel görünüm', 'Heading2'], ['Madde satırı', 'BilginListeMaddesi']]) {
      const paragraph = all(document, 'w:p').find((node) => all(node, 'w:t').map((item) => item.textContent).join('') === text);
      assert.ok(paragraph, text);
      assert.equal(attr(child(child(paragraph, 'w:pPr'), 'w:pStyle')), style);
    }
    const runs = all(document, 'w:r');
    for (const [text, marks] of [['kalın', ['w:b', 'w:bCs']], ['eğik', ['w:i', 'w:iCs']], ['altı çizili', ['w:u']]]) {
      const run = runs.find((node) => children(node, 'w:t')[0]?.textContent === text);
      assert.ok(run, text);
      const [properties] = children(run, 'w:rPr');
      assert.ok(properties, text);
      assert.deepEqual([...properties.children].map((node) => node.tagName), marks);
      for (const mark of marks) {
        const value = attr(child(properties, mark), 'w:val');
        if (mark === 'w:u') assert.equal(value, 'single');
        else assert.ok([null, '1', 'true', 'on'].includes(value), `${mark}: ${value}`);
      }
    }
    for (const tag of ['w:hyperlink', 'w:instrText', 'w:object', 'w:pict', 'w:altChunk']) {
      assert.equal(all(document, tag).length, 0, `belgede üretilmeyen OOXML öğesi: ${tag}`);
    }
    // Belgedeki tek alan kodları üreticinin Şekil/Tablo sıra numaralarıdır; düzenlenen metinden alan kodu doğmaz.
    for (const field of all(document, 'w:fldSimple')) assert.match(attr(field, 'w:instr'), /^ SEQ (Tablo|Şekil) \\\* ARABIC $/u);
    // Bütün XML parçaları iyi biçimlidir; paket gömülü nesne ya da makro taşımaz.
    for (const name of parts.keys()) {
      assert.doesNotMatch(name, /vbaProject|activeX|oleObject/iu, name);
      if (/\.(xml|rels)$/u.test(name)) parseDocxXml(parts.get(name).toString('utf8'), name);
    }
  });
});

test('belge: ayrı numaralı listeler 1\'den yeniden başlar; numaralandırma örnekleri şablonun soyut listesine bağlanır', async () => {
  await withStudioStack({}, async ({ deps }) => {
    const assets = await loadStudioAssets();
    const parts = readZipEntries(assets.template);
    const source = parts.get('word/numbering.xml').toString('utf8');
    assert.ok(source.includes('</w:numbering>'));
    parts.set('word/numbering.xml', Buffer.from(source.replace('</w:numbering>',
      "<w:num w:numId='42'><w:abstractNumId w:val='1'/></w:num><w:numIdMacAtCleanup w:val='42'/></w:numbering >")));
    const template = writeOoxmlPackage([...parts]);
    validateExecutiveReportTemplate(template, assets.style);
    const { xml } = await approvedDocument({ ...deps, loadAssets: async () => ({ ...assets, template }) }, CONFIG, (belge) => {
      belge.bolumler[0].bloklar.push(
        { tur: 'numara', parcalar: [{ metin: 'Birinci liste bir' }] },
        { tur: 'numara', parcalar: [{ metin: 'Birinci liste iki' }] },
        { tur: 'paragraf', parcalar: [] },
        { tur: 'numara', parcalar: [{ metin: 'İkinci liste bir' }] }
      );
    });
    const document = parseDocxXml(xml('word/document.xml'), 'word/document.xml');
    const paragraphs = all(document, 'w:p');
    const items = ['Birinci liste bir', 'Birinci liste iki', 'İkinci liste bir'].map((text) =>
      paragraphs.find((paragraph) => all(paragraph, 'w:t').map((node) => node.textContent).join('') === text));
    assert.ok(items.every(Boolean));
    const separator = items[1].nextElementSibling;
    assert.equal(separator?.nextElementSibling, items[2]);
    assert.equal(all(separator, 'w:t').map((node) => node.textContent).join(''), '');
    assert.equal(child(child(separator, 'w:pPr'), 'w:numPr'), null);
    const numIds = items.map((item) => {
      const paragraphNumbering = child(child(item, 'w:pPr'), 'w:numPr');
      assert.deepEqual([...paragraphNumbering.children].map((node) => node.localName), ['ilvl', 'numId']);
      assert.equal(attr(child(paragraphNumbering, 'w:ilvl')), '0');
      const id = attr(child(paragraphNumbering, 'w:numId'));
      assert.match(id ?? '', /^\d+$/u);
      return id;
    });
    assert.equal(numIds.length, 3);
    assert.deepEqual(numIds, ['43', '43', '44']);
    assert.equal(numIds[0], numIds[1], 'aynı listenin maddeleri aynı numaralandırma örneğini kullanır');
    assert.notEqual(numIds[1], numIds[2], 'ayrı liste yeni örnekle 1\'den başlar');
    const numbering = parseDocxXml(xml('word/numbering.xml'), 'word/numbering.xml');
    const instances = all(numbering, 'w:num');
    assert.equal(instances.at(-1)?.nextElementSibling?.localName, 'numIdMacAtCleanup');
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
    assert.equal(properties.get('BilginGorevSecimi'), 'oncelik=yuksek_ve_uzeri;odaklar=geciken');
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

test('önizleme: kartlar, tablo ve grafik değerleri ile grafik renkleri Word çıktısıyla eşleşir', async () => {
  const config = { ...CONFIG, istek: { ...CONFIG.istek, kapsam: { tur: 'projeler', kimlikler: ['PRJ-KUZEY', 'PRJ-MELTEM', 'PRJ-PUSULA'] } } };
  // Kanonik stilde kartlar açık görev dağılımını gösterir; önizleme de Word da Şekil 1'i ayrıca çizmez.
  await withStudioStack({}, async ({ deps }) => {
    const { view, parts } = await approvedDocument(deps, config);
    assert.equal(view.sunum.sekil1, null);
    assert.equal(view.sunum.kartlar.length, 4);
    assert.equal([...parts.keys()].some((name) => /^word\/(charts|embeddings)\//u.test(name)), false);
  });
  // Yaklaşan kartı olmayan stil türevinde Şekil 1 çizilir; önizleme ve Word aynı noktaları ve renkleri taşır.
  const assets = await loadStudioAssets();
  const style = structuredClone(assets.style);
  style.gorseller.gosterge_kartlari = ['tamamlanan', 'acik', 'geciken'];
  await withStudioStack({}, async (stack) => {
    const deps = { ...stack.deps, loadAssets: async () => ({ ...assets, style }) };
    const { xml, view, parts } = await approvedDocument(deps, config);
    const documentXml = xml('word/document.xml');
    assert.ok(view.sunum.kartlar.length >= 3);
    const document = parseDocxXml(documentXml, 'word/document.xml');
    const cardText = (cell, style) => {
      const paragraph = children(cell, 'w:p').find((node) => attr(child(child(node, 'w:pPr'), 'w:pStyle')) === style);
      return paragraph && all(paragraph, 'w:t').map((text) => text.textContent).join('');
    };
    const cards = all(document, 'w:tc').map((cell) => [
      cardText(cell, 'BilginGostergeEtiketi'), cardText(cell, 'BilginGostergeDegeri')
    ]).filter(([label, value]) => label !== undefined || value !== undefined);
    assert.deepEqual(cards, view.sunum.kartlar.map(({ etiket, degerMetni }) => [etiket, degerMetni]));
    assert.ok(view.sunum.tablo1);
    const table = all(document, 'w:tbl').find((candidate) => all(candidate, 'w:tblHeader').length);
    assert.ok(table, 'Tablo 1 belgenin içinde bulunmalıdır');
    const rows = children(table, 'w:tr').map((row) => children(row, 'w:tc').map((cell) =>
      all(cell, 'w:t').map((text) => text.textContent).join('')
    ));
    assert.deepEqual(rows.slice(1, -1), view.sunum.tablo1.satirlar.map((row) => [row.proje, row.degerMetni, row.kapsam]));
    assert.deepEqual(rows.at(-1), ['Kapsam Toplamı', view.sunum.tablo1.toplam.degerMetni, view.sunum.tablo1.toplam.kapsam]);
    const chartPart = [...parts.keys()].find((name) => /^word\/charts\/[^/]+\.xml$/u.test(name));
    assert.ok(chartPart);
    const chart = parseDocxXml(xml(chartPart), chartPart);
    const expected = view.sunum.sekil1.noktalar;
    const orderedPoints = (points, readIndex, readValue) => {
      const indexed = new Map();
      for (const point of points) {
        const raw = readIndex(point);
        const index = Number(raw);
        assert.ok(raw !== null && /^\d+$/u.test(raw) && index < expected.length, 'nokta dizini aralık içinde olmalı');
        assert.equal(indexed.has(index), false, 'nokta dizini benzersiz olmalı');
        indexed.set(index, readValue(point));
      }
      assert.equal(indexed.size, expected.length, 'her beklenen nokta dizini bulunmalı');
      return expected.map((_, index) => indexed.get(index));
    };
    const colors = orderedPoints(all(chart, 'c:dPt'), (point) => attr(child(point, 'c:idx'), 'val'), (point) => attr(all(point, 'a:srgbClr')[0], 'val'));
    const labels = orderedPoints(all(all(chart, 'c:cat')[0], 'c:pt'), (point) => attr(point, 'idx'), (point) => child(point, 'c:v').textContent);
    const values = orderedPoints(all(all(chart, 'c:numCache')[0], 'c:pt'), (point) => attr(point, 'idx'), (point) => Number(child(point, 'c:v').textContent));
    assert.deepEqual(labels.map((label, index) => [label, values[index], colors[index]]),
      expected.map(({ etiket, deger, renk }) => [etiket, deger, renk]));
  });
});

test('Belge: düzenlenmeyen bölümün satır yapısı incelenen metne uyar', async () => {
  const gateway = studioGateway(({ messages }) => ({
    text: writerResponseFor(messages, { paragraphText: (section) => section.kimlik === 'yonetici_degerlendirmesi'
      ? 'Birinci satır.\nİkinci satır.' : 'Başka bölümün metni.' })
  }));
  await withStudioStack({ gateway }, async ({ deps }) => {
    const { view, xml } = await approvedDocument(deps, CONFIG);
    const expected = 'Birinci satır. İkinci satır.';
    assert.equal(view.belge.bolumler[0].bloklar[0].parcalar[0].metin, expected);
    const doc = parseDocxXml(xml('word/document.xml'), 'word/document.xml');
    const heading = all(doc, 'w:p').find((p) => all(p, 'w:t').some((node) => node.textContent === 'Yönetici Değerlendirmesi'));
    assert.ok(heading);
    const paragraph = all(doc, 'w:p').slice(all(doc, 'w:p').indexOf(heading) + 1)
      .find((p) => all(p, 'w:t').some((node) => node.textContent.startsWith('Birinci satır.')));
    assert.ok(paragraph);
    assert.equal(all(paragraph, 'w:t').map((node) => node.textContent).join(''), expected);
    assert.equal(all(paragraph, 'w:br').length, 0);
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

test('şablon ön denetimi proje tablosu, çizim parçaları ve kart stillerini doğrular', async () => {
  const { template, style } = await loadStudioAssets();
  const changed = (part, edit) => {
    const entries = readZipEntries(template);
    const source = entries.get(part).toString();
    const updated = edit(source);
    assert.notEqual(updated, source);
    entries.set(part, Buffer.from(updated));
    return writeOoxmlPackage([...entries]);
  };
  assert.throws(() => validateExecutiveReportTemplate(
    changed('word/document.xml', (xml) => xml.replace('<w:tblHeader/>', '')), style), { reason: 'ozet_tablosu' });
  assert.throws(() => validateExecutiveReportTemplate(changed('word/document.xml', (xml) => (
    xml.replace(/\{\{SATIR_PROJE\}\}([\s\S]*?)\{\{SATIR_TAM\}\}/u, '{{SATIR_PROJE}}{{SATIR_TAM}}$1')
  )), style), { reason: 'yer_tutucular' });
  assert.throws(() => validateExecutiveReportTemplate(changed('word/document.xml', (xml) => (
    xml.replace(/<w:t(?:\s[^>]*)?>\{\{ONE_CIKAN_TESPIT\}\}<\/w:t>/u, '<w:delText>{{ONE_CIKAN_TESPIT}}</w:delText>')
  )), style), { reason: 'yer_tutucu:ONE_CIKAN_TESPIT' });
  assert.throws(() => validateExecutiveReportTemplate(
    changed('word/footer1.xml', (xml) => xml.replace('</w:ftr>', '')), style), { reason: 'cizim_kimligi' });
  assert.throws(() => validateExecutiveReportTemplate(
    changed('word/document.xml', (xml) => {
      const token = '{{SATIR_KAPSAM}}';
      const at = xml.indexOf(token);
      assert.ok(at > 0);
      const rowEnd = xml.indexOf('</w:tr>', at) + '</w:tr>'.length;
      const row = `<w:tr><w:tc><w:p><w:r><w:t>${token}</w:t></w:r></w:p></w:tc></w:tr>`;
      return xml.slice(0, at) + xml.slice(at + token.length, rowEnd) + row + xml.slice(rowEnd);
    }), style), { reason: 'yer_tutucular' });
  assert.throws(() => validateExecutiveReportTemplate(
    changed('[Content_Types].xml', (xml) => xml.replace('application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml', 'application/xml')),
    style), { reason: 'numarali_madde' });
  assert.throws(() => validateExecutiveReportTemplate(
    changed('word/numbering.xml', (xml) => xml.replace('</w:numbering>',
      '<w:num w:numId="2147483646"><w:abstractNumId w:val="0"/></w:num></w:numbering>')), style), { reason: 'numarali_madde' });
  const badCards = structuredClone(style);
  badCards.gorseller.gosterge_kartlari = ['acik', 'acik'];
  assert.throws(() => validateExecutiveReportTemplate(template, badCards), { code: 'REPORT_DOCX_STYLE_INVALID' });
  const badPalette = structuredClone(style);
  delete badPalette.palet.destek.camgobegi;
  assert.throws(() => validateExecutiveReportTemplate(template, badPalette), { code: 'REPORT_DOCX_STYLE_INVALID' });
});

test('şablonun eksik eksen rengi, yanlış kapsam toplamı ve başka bölüme taşınmış şekil başlığı reddedilir', async () => {
  const { template, style } = await loadStudioAssets();
  const badPalette = structuredClone(style);
  delete badPalette.palet.tonlar.lacivert['20'];
  assert.throws(() => validateExecutiveReportTemplate(template, badPalette), { code: 'REPORT_DOCX_STYLE_INVALID' });
  const part = 'word/document.xml';
  for (const [edit, reason] of [
    [(xml) => xml.replace('Kapsam Toplamı', 'Satırların aritmetik toplamı'), 'ozet_tablosu'],
    [(xml) => xml.replace(/(<w:p><w:pPr><w:pStyle w:val="Caption"\/><\/w:pPr>(?:(?!<\/w:p>)[\s\S])+?\{\{SEKIL_1_BASLIGI\}\}<\/w:t><\/w:r><\/w:p>)(<w:p><w:pPr><w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t(?: [^>]*)?>Proje Faaliyetleri ve İlerleme<\/w:t><\/w:r><\/w:p>)/u, '$2$1'), 'sekil_sablonu']
  ]) {
    const entries = readZipEntries(template);
    const original = entries.get(part).toString();
    const updated = edit(original);
    assert.notEqual(updated, original);
    entries.set(part, Buffer.from(updated));
    assert.throws(() => validateExecutiveReportTemplate(writeOoxmlPackage([...entries]), style), { reason });
  }
});

test('Word tablo sıra alanının biçimini korur ve ek tablonun önbellekteki numarasını günceller', async () => {
  const assets = await loadStudioAssets();
  const part = 'word/document.xml';
  const entries = readZipEntries(assets.template);
  const original = entries.get(part).toString();
  const sequence = /(<w:fldSimple w:instr=" SEQ Tablo \\\* ARABIC ">)(<w:r>)(<w:t>1<\/w:t>)(<\/w:r><\/w:fldSimple>)/u;
  const literal = original.replace(sequence, '<w:r>$3</w:r>');
  assert.notEqual(literal, original);
  entries.set(part, Buffer.from(literal));
  assert.throws(() => validateExecutiveReportTemplate(writeOoxmlPackage([...entries]), assets.style), { reason: 'baslik_sira_alani' });
  entries.set(part, Buffer.from(original.replace(sequence, '$1$2<w:rPr><w:b/></w:rPr>$3$4')));
  const template = writeOoxmlPackage([...entries]);
  validateExecutiveReportTemplate(template, assets.style);
  await withStudioStack({}, async ({ deps }) => {
    const config = { ...CONFIG,
      istek: { ...CONFIG.istek, kapsam: { tur: 'projeler', kimlikler: ['PRJ-KUZEY', 'PRJ-MELTEM', 'PRJ-PUSULA'] } },
      sunum: { ...CONFIG.sunum, gorseller: 'ayrintili' } };
    const { view, xml } = await approvedDocument({ ...deps, loadAssets: async () => ({ ...assets, template }) }, config);
    assert.equal(view.sunum.ekler.sira, 2);
    const doc = parseDocxXml(xml(part), part);
    const fields = all(doc, 'w:fldSimple').filter((field) => attr(field, 'w:instr').includes('SEQ Tablo'));
    assert.deepEqual(fields.map((field) => all(field, 'w:t')[0].textContent), ['1', '2']);
    assert.ok(fields.every((field) => all(field, 'w:b').length === 1));
  });
});

test('aynı adlı tekil proje ve kişi raporları önizlemede ve Word kapağında ayırt edilir', async () => {
  await withStudioStack({}, async ({ deps, stack }) => {
    const { CAN, MERT, DISARIDAN } = REPORT_BENCH_USERS;
    const projects = ['PRJ-KUZEY', 'PRJ-MELTEM'];
    for (const project of stack.db.projects.filter(({ ProjectCode }) => projects.includes(ProjectCode))) project.ProjectName = 'Pilot Proje';
    for (const member of stack.db.people.filter(({ Sicil }) => [CAN, MERT, DISARIDAN].includes(Sicil))) {
      Object.assign(member, { DisplayName: 'Ortak İsim', Team: 'Saha Ekibi' });
    }
    const options = await svc.loadStudioOptions({ deps });
    for (const [tur, id, label] of [
      ...projects.map((code) => ['proje', code, `Pilot Proje (${code}) Projesi`]),
      ...[CAN, MERT].map((sicil) => ['kisi', String(sicil), `${options.kapsam.kisi.find(({ deger }) => deger === String(sicil)).raporEtiketi} (bireysel)`])
    ]) {
      const config = { ...CONFIG, istek: { ...CONFIG.istek, kapsam: { tur, kimlikler: [id] } } };
      const { view, xml } = await approvedDocument(deps, config);
      assert.ok(label);
      assert.equal(view.rapor.kapsam, label);
      assert.ok(xml('word/document.xml').includes('>' + label + '<'));
      for (const sicil of [CAN, MERT, DISARIDAN]) {
        assert.ok(!xml('word/document.xml').includes('Sicil ' + sicil));
      }
    }
    assert.deepEqual([CAN, MERT].map((sicil) =>
      options.kapsam.kisi.find(({ deger }) => deger === String(sicil)).raporEtiketi),
    ['Ortak İsim (eş ad 1)', 'Ortak İsim (eş ad 2)']);
  });
});

test('üst bilgi sekmesi yalnızca üst bilgi logosu kullanılan kurulumda üretimden önce aranır', async () => {
  const assets = await loadStudioAssets();
  const parts = readZipEntries(assets.template);
  const header = parts.get('word/header1.xml').toString();
  assert.ok(header.includes('<w:r><w:tab/></w:r>'));
  parts.set('word/header1.xml', Buffer.from(header.replace('<w:r><w:tab/></w:r>', '')));
  const template = writeOoxmlPackage([...parts]);
  const layout = validateExecutiveReportTemplate(template, assets.style);
  assert.equal(layout.supportsHeaderLogo, false);
  await withStudioStack({}, async ({ deps, gateway }) => {
    const loadAssets = async () => ({ ...assets, template, ...layout });
    await assert.rejects(svc.generateStudioDraft({ body: { yapilandirma: CONFIG }, deps: {
      ...deps, loadAssets, loadLogos: async () => ({ acikZemin: { variant: 'acik' } })
    } }), { code: 'STUDIO_ASSETS_UNAVAILABLE' });
    assert.equal(gateway.calls.length, 0);
    const { xml } = await approvedDocument({ ...deps, loadAssets }, CONFIG);
    assert.doesNotMatch(xml('word/header1.xml'), /\{\{DONEM\}\}/u);
  });
});
