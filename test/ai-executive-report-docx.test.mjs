/**
 * Bilgin Aşama 4I-C · kurumsal yönetici raporu DOCX üretimi.
 *
 * Belirlenimci belge üreticisinin gözlenebilir sözleşmelerini sınar: geçerli OPC paketi, kanonik şablon ve stil
 * sözleşmesinin korunması, model düzyazısının aynen yerleşmesi, sunucu verisinden gelen kart/tablo/grafik, eksik
 * değerin sıfır gösterilmemesi, isteğe bağlı bölümlerin temiz kaldırılması, kapak varyantları, ortam tabanlı güvenli
 * logo seçimi ve etkin içerik ya da dış bağlantı bulunmaması. Görsel kalite bu sınamaların değil, bütün sayfaların
 * gerçek çizimle incelenmesinin konusudur (yol haritası 4I-C görsel kabul kaydı).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsPromises, { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { buildZipArchive } from '../src/lib/xlsx/zipArchive.js';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, attr, checkOoxmlElementOrder, child, parseDocxXml, serializeDocxXml } from './helpers/docxXml.mjs';
import { createActualStack } from './helpers/actualStack.mjs';
import { SCENARIO_NOW, SCENARIO_TODAY, WEEK, scenarioSeed } from './helpers/executiveReportWriterScenarios.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const { loadReportStyle, loadWriterPackageSet, readRepoFile } = await import('./helpers/executiveReportWriterBenchmark.mjs');
const { renderExecutiveReportDocx, validateExecutiveReportTemplate, REPORT_DOCX_ERROR_CODES } = await import('../src/server/ai/report/reportDocx.js');
const { readOoxmlPackage, writeOoxmlPackage, crc32, OoxmlPackageError } = await import('../src/server/ai/report/ooxmlPackage.js');
const { parseReportDraft } = await import('../src/domain/ai/report/reportDraft.js');
const { canonicalJson } = await import('../src/domain/ai/report/reportProvenance.js');
const { validateEvidencePackageContract } = await import('../src/domain/ai/report/reportRequest.js');
const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
const logoModule = await import('../src/server/branding/reportLogoAssets.js');
const { pairArchivedDraft } = await import('../scripts/yonetici-belgesi-onizleme.mjs');
const { readFileSync } = await import('node:fs');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const style = loadReportStyle();
// Kanonik stilde kartlar açık, geciken ve yaklaşan görevleri gösterdiğinden Şekil 1 aynı dağılımı yinelemez ve çizilmez.
// Şekil 1'in kurulum, çalışma kitabı ve paketleme sınamaları yaklaşan kartı olmayan bir stil türeviyle çalışır.
const FIGURE_STYLE = (() => {
  const value = structuredClone(style);
  value.gorseller.gosterge_kartlari = ['tamamlanan', 'acik', 'geciken'];
  return value;
})();
const template = readFileSync(path.join(ROOT, 'config/ai/bilgin_kurumsal_rapor_sablonu.docx'));
const packages = new Map(loadWriterPackageSet().paketler.map((entry) => [entry.senaryo, entry.paket]));
const TURKISH = 'Çç Ğğ İı Öö Şş Üü';
const KUNYE = Object.freeze({ hazirlayan: 'Deniz Aydın (sentetik)', hazirlanmaAni: '2026-11-09T09:00:00+03:00', yazarModeli: 'sentetik-yazar' });

function pkgOf(id) {
  return structuredClone(packages.get(id));
}

/** Sınama mutasyonundan sonra paket karakter sayısını sözleşmeye uygun biçimde yeniden yazar. */
function reseal(pkg) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const contract = validateEvidencePackageContract(pkg);
    if (contract.ok) return pkg;
    pkg.tamlik.karakter_sayisi = contract.serializedChars;
  }
  assert.fail('mutasyon sonrası paket sözleşmesi sağlanamadı');
}

/** Plan bölümleri için ayrıştırıcıdan geçmiş sentetik taslak (gerçek `parseReportDraft` çıktısı). */
function draftFor(pkg, plan, { omit = [], paragraphs = {} } = {}) {
  const firstRef = pkg.kanitlar[0].id;
  const bolumler = plan.bolumler.filter((section) => !omit.includes(section.kimlik)).map((section, index) => ({
    kimlik: section.kimlik,
    paragraflar: (paragraphs[section.kimlik] ?? [`${section.baslik} bölümü için ${TURKISH} harflerini taşıyan sentetik paragraf ${index + 1}.`])
      .map((metin) => ({ metin, kanitlar: [firstRef] })),
    ...(section.one_cikan_tespit ? { one_cikan_tespit: { metin: `Öne çıkan sentetik tespit: ${TURKISH}.`, kanitlar: [firstRef] } } : {})
  }));
  const iddialar = [{ bolum: bolumler[0].kimlik, paragraf: 1, alinti: bolumler[0].paragraflar[0].metin.slice(0, 12), sinif: 'editoryal_dil', kanitlar: [] }];
  return parseReportDraft(JSON.stringify({ sozlesme: '4i-yazim-1', bolumler, iddialar }), { plan, evidencePackage: pkg });
}

function render(id, { pkg = pkgOf(id), secenekler = {}, logolar = {}, kunye = KUNYE, draftOptions = {}, kapaliBolumler = [],
  reportStyle = style, reportTemplate = template } = {}) {
  const plan = buildReportSectionPlan(pkg, reportStyle, { kapaliBolumler });
  const draft = draftFor(pkg, plan, draftOptions);
  const result = renderExecutiveReportDocx({ template: reportTemplate, style: reportStyle, evidencePackage: pkg, plan, draft, kunye, secenekler, logolar });
  return { ...result, plan, draft, pkg, parts: readZipEntries(result.buffer) };
}
const renderFigure = (id, options = {}) => render(id, { reportStyle: FIGURE_STYLE, ...options });

const text = (parts, name) => parts.get(name).toString('utf8');
const xmlOf = (parts, name) => parseDocxXml(text(parts, name), name);
const paragraphStyle = (paragraph) => attr(child(child(paragraph, 'w:pPr'), 'w:pStyle'));
function patchedTemplate(edit) {
  const entries = readOoxmlPackage(template);
  edit(entries);
  return writeOoxmlPackage([...entries]);
}
const paragraphText = (paragraph) => all(paragraph, 'w:t').map((node) => node.textContent).join('');
const sourceNote = (parts) => paragraphText(all(xmlOf(parts, 'word/document.xml'), 'w:p')
  .find((paragraph) => paragraphStyle(paragraph) === 'BilginKaynakNotu'));
const headings = (parts) => all(xmlOf(parts, 'word/document.xml'), 'w:p')
  .filter((paragraph) => ['Heading1', 'BilginEkBasligi'].includes(paragraphStyle(paragraph))).map(paragraphText);
const cardValues = (parts) => all(xmlOf(parts, 'word/document.xml'), 'w:p')
  .filter((paragraph) => paragraphStyle(paragraph) === 'BilginGostergeDegeri').map(paragraphText);
const measure = (pkg, name) => pkg.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === name && item.veri_ani === pkg.veri_ani);

/** Sınama için belirgin biçimde geometrik, kurumsal olmayan PNG (düz renkli dikdörtgen). */
function syntheticPng(width, height, { imageData, palette, colour = 2, depth = 8, interlace = 0, metadata = [] } = {}) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = colour;
  header[12] = interlace;
  if (!imageData) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) raw.set([0x07, 0x77, 0x80], y * (width * 3 + 1) + 1 + x * 3);
    }
    imageData = deflateSync(raw);
  }
  const chunks = [Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)];
  if (palette) chunks.push(chunk('PLTE', palette));
  chunks.push(...metadata.map(([type, data]) => chunk(type, data)));
  return Buffer.concat([...chunks, chunk('IDAT', imageData), chunk('IEND', Buffer.alloc(0))]);
}
const SYNTHETIC_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 10"><rect width="40" height="10" fill="#077780"/><circle cx="5" cy="5" r="4" fill="#FF8022"/></svg>');
const syntheticLogo = (width = 40) => Object.freeze({
  svg: Buffer.from(SYNTHETIC_SVG.toString().replace('cx="5"', `cx="${width / 8}"`)),
  png: syntheticPng(width, 10), genislik: width, yukseklik: 10
});
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const readRelations = (parts, name) => [...xmlOf(parts, name).getElementsByTagNameNS(RELATIONSHIP_NS, 'Relationship')];

// ------------------------------------------------------------------ paket ve sözleşme

test('belge: geçerli OPC paketi üretir; içerik türleri, ilişkiler, XML ve alt öğe sırası geçerlidir; yer tutucu kalmaz', () => {
  const { parts } = renderFigure('S07', { secenekler: { gorseller: 'ayrintili' } });
  const types = xmlOf(parts, '[Content_Types].xml');
  const overrides = new Map([...types.getElementsByTagNameNS(types.documentElement.namespaceURI, 'Override')].map((item) => [attr(item, 'PartName'), attr(item, 'ContentType')]));
  const defaults = new Map([...types.getElementsByTagNameNS(types.documentElement.namespaceURI, 'Default')].map((item) => [attr(item, 'Extension'), attr(item, 'ContentType')]));
  assert.equal(overrides.get('/word/charts/chart1.xml'), 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
  assert.equal(defaults.get('xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const ids = new Set();
  for (const [name, content] of parts) {
    assert.doesNotMatch(name, /vbaProject|activeX|oleObject|customXml|externalLink/iu, name);
    if (name.endsWith('.rels')) {
      const source = name === '_rels/.rels' ? '' : name.replace(/(^|\/)_rels\/([^/]+)\.rels$/u, '$1$2');
      const relationships = readRelations(parts, name);
      assert.ok(relationships.length > 0, `${name}: ilişki eksik`);
      assert.equal(xmlOf(parts, name).documentElement.namespaceURI, RELATIONSHIP_NS);
      const relationshipIds = new Set();
      for (const relationship of relationships) {
        const id = attr(relationship, 'Id');
        assert.ok(id && !relationshipIds.has(id), name + ': ilişki kimliği tekil ve dolu olmalıdır');
        relationshipIds.add(id);
        assert.notEqual(relationship.getAttribute('TargetMode'), 'External', `${name}: dış ilişki yasak`);
        const target = relationship.getAttribute('Target');
        assert.ok(target, `${name}: ilişki hedefi eksik`);
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(source), target));
        assert.ok(parts.has(resolved), `${name}: ilişki hedefi pakette yok: ${resolved}`);
      }
      continue;
    }
    const extension = path.posix.extname(name).slice(1);
    assert.ok(overrides.get('/' + name) || defaults.get(extension), name + ': içerik türü eksik');
    if (/\.(xml|svg)$/u.test(name)) {
      const document = parseDocxXml(content.toString('utf8'), name);
      if (name.startsWith('word/') && !name.includes('charts/')) checkOoxmlElementOrder(document, name);
      assert.doesNotMatch(content.toString('utf8'), /\{\{[A-Z0-9_]+\}\}/u, `${name}: yer tutucu kaldı`);
    }
  }
  for (const name of ['word/document.xml', 'word/header1.xml']) {
    for (const docPr of all(xmlOf(parts, name), 'wp:docPr')) {
      assert.equal(ids.has(docPr.getAttribute('id')), false, 'çizim kimliği tekil olmalıdır');
      ids.add(docPr.getAttribute('id'));
    }
  }
  assert.doesNotMatch(text(parts, '[Content_Types].xml'), /macroEnabled|vbaProject|oleObject/iu);
});

test('belge: A4 dikey sayfa, kenar boşlukları ve kanonik stiller şablonla aynıdır; sürüm özellikleri taşınır', () => {
  const { parts } = render('S01');
  const templateParts = readOoxmlPackage(template);
  const sect = all(xmlOf(parts, 'word/document.xml'), 'w:sectPr')[0];
  assert.equal(attr(child(sect, 'w:pgSz'), 'w:w'), String(style.sayfa.genislik_twip));
  assert.equal(attr(child(sect, 'w:pgSz'), 'w:h'), String(style.sayfa.yukseklik_twip));
  for (const [side, amount] of Object.entries({
    top: style.sayfa.kenar_twip.ust, bottom: style.sayfa.kenar_twip.alt,
    left: style.sayfa.kenar_twip.sol, right: style.sayfa.kenar_twip.sag,
    header: style.sayfa.ust_bilgi_twip, footer: style.sayfa.alt_bilgi_twip
  })) assert.equal(attr(child(sect, 'w:pgMar'), 'w:' + side), String(amount), side);
  for (const name of ['word/styles.xml', 'word/numbering.xml', 'word/theme/theme1.xml', 'word/settings.xml', 'word/footer1.xml']) {
    assert.ok(parts.get(name).equals(templateParts.get(name)), `${name} koyu kapakta şablonla aynı kalır`);
  }
  const custom = text(parts, 'docProps/custom.xml');
  for (const name of style.surumleme.rapor_belge_ozellikleri) assert.match(custom, new RegExp(`name="${name}"`, 'u'), name);
  for (const [name, value] of Object.entries(style.sablon.belge_ozellikleri)) assert.ok(custom.includes(`name="${name}"><vt:lpwstr>${value}<`), name);
  assert.match(custom, /name="BilginOnayDurumu"><vt:lpwstr>taslak</u);
  const core = readRelations(parts, '_rels/.rels')
    .filter((relation) => relation.getAttribute('Type') === `${RELATIONSHIP_NS}/metadata/core-properties`);
  assert.equal(core.length, 1, 'OPC çekirdek özellik ilişkisi tekildir');
  const coreXml = xmlOf(parts, core[0].getAttribute('Target'));
  assert.equal(all(coreXml, 'dc:language')[0].textContent, 'tr-TR');
  assert.equal(all(coreXml, 'dc:title')[0].textContent, 'Yönetici Değerlendirmesi ve Dönem Özeti');
  const compatibility = all(xmlOf(parts, 'word/settings.xml'), 'w:compat')[0];
  assert.ok(child(compatibility, 'w:doNotExpandShiftReturn'), 'iki yana yaslanan satır sonları genişletilmez');
});

test('belge: bölümler plan sırasıyla ve numaralı başlıkla yazılır; yazılmayan isteğe bağlı bölüm başlığıyla kaldırılır', () => {
  const full = render('S07');
  assert.deepEqual(headings(full.parts), full.plan.bolumler.map((section) => section.baslik));
  const omitted = render('S07', { draftOptions: { omit: ['riskler'] } });
  assert.deepEqual(headings(omitted.parts), full.plan.bolumler.filter((section) => section.kimlik !== 'riskler').map((section) => section.baslik));
  assert.equal(text(omitted.parts, 'word/document.xml').includes('Riskler, Engeller ve Bağımlılıklar'), false);
  // Numara Word numaralandırmasından gelir; kaldırılan bölüm boşluk bırakmaz.
  assert.ok(all(xmlOf(omitted.parts, 'word/document.xml'), 'w:numPr').length === 0, 'başlık numarası doğrudan yazılmaz, stilden gelir');
  const personal = render('S01');
  assert.ok(headings(personal.parts).includes('Faaliyetler ve İlerleme'), 'bireysel raporda kişi başlığı kullanılır');
  assert.equal(headings(personal.parts).includes('Proje Faaliyetleri ve İlerleme'), false);
});

test('belge: farklı XML biçimindeki bölüm stilleri tanınır ve bölünmüş başlığın metni tek kez yazılır', () => {
  const name = 'word/document.xml';
  const reportTemplate = patchedTemplate((entries) => {
    const original = text(entries, name);
    const edited = original.replaceAll('<w:pPr><w:pStyle w:val="Heading1"/>', "<w:pPr>\r\n<w:pStyle w:val = 'Heading1' />")
      .replace('>Proje Faaliyetleri ve İlerleme</w:t></w:r>',
        '>Proje </w:t></w:r><w:r w:rsidR="00000001"><w:rPr><w:lang w:val="tr-TR"/></w:rPr><w:t>Faaliyetleri ve İlerleme</w:t></w:r>');
    assert.notEqual(edited, original);
    entries.set(name, Buffer.from(edited));
  });
  const { parts } = render('S01', { reportTemplate, draftOptions: { omit: ['riskler'] } });
  const document = xmlOf(parts, name);
  const activity = all(document, 'w:p').find((paragraph) => paragraphText(paragraph) === 'Faaliyetler ve İlerleme');
  assert.ok(activity);
  assert.equal(attr(child(child(all(activity, 'w:r').at(-1), 'w:rPr'), 'w:lang')), 'tr-TR');
  assert.equal(headings(parts).includes('Riskler, Engeller ve Bağımlılıklar'), false);
});

test('belge: mevcut dul/yetim denetimi etkinleştirilir ve eksikse özellik sırasına eklenir', () => {
  const name = 'word/document.xml';
  const templateStyle = '<w:pStyle w:val="BilginGovde"/>';
  const reportTemplate = patchedTemplate((entries) => {
    const edited = text(entries, name).replaceAll(templateStyle,
      (match, index, xml) => match + (xml.slice(index).startsWith(match + '</w:pPr><w:r><w:t xml:space="preserve">{{YONETICI_DEGERLENDIRMESI}}')
        ? '<w:keepNext/><w:framePr/><w:widowControl w:val="0"/><w:spacing w:after="100"/>'
        : '<w:keepNext/><w:spacing w:after="100"/>'));
    assert.match(edited, /w:widowControl w:val="0"/u);
    entries.set(name, Buffer.from(edited));
  });
  const { parts } = render('S07', { reportTemplate });
  const paragraphs = all(xmlOf(parts, name), 'w:p').filter((paragraph) => paragraphStyle(paragraph) === 'BilginGovde');
  const withKeep = paragraphs.filter((paragraph) => child(child(paragraph, 'w:pPr'), 'w:keepNext'));
  assert.ok(withKeep.length >= 2);
  assert.ok(withKeep.some((paragraph) => child(child(paragraph, 'w:pPr'), 'w:framePr')));
  for (const paragraph of withKeep) {
    const properties = [...child(paragraph, 'w:pPr').children];
    const names = properties.map((property) => property.tagName);
    const widow = names.indexOf('w:widowControl');
    assert.equal(names.lastIndexOf('w:widowControl'), widow);
    assert.ok(widow > names.indexOf('w:keepNext') && widow > names.indexOf('w:framePr') && widow < names.indexOf('w:spacing'));
    assert.equal(properties[widow].hasAttribute('w:val'), false);
  }
});

test('belge: model düzyazısı aynen ve sırasıyla yerleştirilir; Türkçe karakterler ve satır sonları korunur', () => {
  const paragraphs = [`İlk paragraf ${TURKISH}; “tırnak” — uzun tire ve 1.234 görev.`, 'İkinci paragraf.\nAynı paragrafta yeni satır.'];
  const { parts, draft } = render('S07', { draftOptions: { paragraphs: { yonetici_degerlendirmesi: paragraphs } } });
  const body = child(xmlOf(parts, 'word/document.xml').documentElement, 'w:body');
  const rendered = [];
  let current;
  for (const paragraph of body.children) {
    if (paragraph.localName !== 'p') continue;
    const name = paragraphStyle(paragraph);
    if (name === 'Heading1') {
      current = { heading: paragraphText(paragraph), paragraphs: [] };
      rendered.push(current);
    } else if (name === 'BilginEkBasligi' || name === 'BilginKaynakNotu') {
      current = null;
    } else if (current && ['BilginGovde', 'BilginListeMaddesi'].includes(name)) {
      current.paragraphs.push([...paragraph.getElementsByTagName('*')]
        .map((node) => (node.localName === 't' ? node.textContent : node.localName === 'br' ? '\n' : '')).join(''));
    }
  }
  assert.deepEqual(rendered, draft.bolumler.map((section) => ({
    heading: section.baslik,
    paragraphs: section.paragraflar.map((paragraph) => paragraph.metin)
  })));
  assert.ok(text(parts, 'word/document.xml').includes(TURKISH));
  assert.ok(text(parts, 'word/document.xml').includes('Öne çıkan sentetik tespit'), 'öne çıkan tespit vurgu notunda yer alır');
});

test('belge: model metnindeki XML ve alan kodu girişimi düz metin olarak kaçışlanır; etkin içerik oluşmaz', () => {
  const attack = '</w:t></w:r><w:fldSimple w:instr="DDEAUTO cmd"><w:r><w:t>x</w:t></w:r></w:fldSimple><script>alert(1)</script> & "son"';
  const { parts } = render('S07', { draftOptions: { paragraphs: { genel_sonuc: [attack] } } });
  const documentXml = text(parts, 'word/document.xml');
  const fields = all(xmlOf(parts, 'word/document.xml'), 'w:fldSimple').map((field) => attr(field, 'w:instr').trim());
  assert.ok(fields.every((instr) => /^SEQ (?:Şekil|Tablo) \\\* ARABIC$/u.test(instr)), 'yalnızca şekil/tablo sayaçları vardır');
  assert.ok(documentXml.includes('&lt;/w:t&gt;&lt;/w:r&gt;&lt;w:fldSimple'), 'girişim metin olarak kalır');
  assert.equal(documentXml.includes('<script>'), false);
  assert.ok(all(xmlOf(parts, 'word/document.xml'), 'w:t').some((node) => node.textContent === attack), 'düzyazı aynen okunur');
  assert.throws(() => render('S07', { kunye: { ...KUNYE, hazirlayan: 'Ad\u0007Soyad' } }), (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
  assert.throws(() => render('S07', { kunye: { ...KUNYE, baslik: 'x'.repeat(161) } }), (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
});

// ------------------------------------------------------------------ sunucu verisi: kartlar, tablolar, grafik

test('belge: gösterge kartları yalnızca sunucu ölçülerinden gelir; değeri olmayan ölçü sıfır ya da boş kart olarak gösterilmez', () => {
  const pkg = pkgOf('S07');
  const { parts } = render('S07', { pkg });
  const total = pkg.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === 'tamamlanan' && item.donem?.baslangic === pkg.istek.donem.baslangic);
  assert.deepEqual(cardValues(parts), [total.deger, measure(pkg, 'acik').deger, measure(pkg, 'geciken').deger, measure(pkg, 'yaklasan_7_gun').deger].map(String));
  // Bilinmeyen değer (null) sıfır değildir: kart ve grafik oluşturulmaz.
  const withoutOverdue = pkgOf('S07');
  withoutOverdue.kanitlar.find((item) => item.tur === 'olcu' && item.olcu === 'geciken').deger = null;
  withoutOverdue.turetilmis = withoutOverdue.turetilmis.filter((item) => item.tur !== 'gecikme_payi');
  const reduced = render('S07', { pkg: reseal(withoutOverdue) });
  assert.deepEqual(cardValues(reduced.parts), [String(total.deger), String(measure(pkg, 'acik').deger), String(measure(pkg, 'yaklasan_7_gun').deger)]);
  assert.equal(text(reduced.parts, 'word/document.xml').includes('Geciken Görev'), false);
  assert.equal(reduced.ozet.sekiller, 0, 'eksik ölçüyle grafik kurulmaz');
});

test('belge: gösterge değeri tek renk özelliği taşır ve işaretli sıfır sıfır olarak görünür', () => {
  const name = 'word/document.xml';
  const reportTemplate = patchedTemplate((entries) => {
    const edited = text(entries, name).replace(/(<w:pStyle w:val="BilginGostergeDegeri"\/>)<\/w:pPr><w:r>(?=<w:t xml:space="preserve">\{\{G2_DEGER)/u,
      '$1<w:keepLines/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="FFFFFF" w:themeColor="background1"/><w:lang w:val="tr-TR"/></w:rPr>');
    assert.match(edited, /w:themeColor="background1"/u);
    entries.set(name, Buffer.from(edited));
  });
  const pkg = pkgOf('S07');
  measure(pkg, 'acik').deger = -0;
  assert.ok(Object.is(measure(pkg, 'acik').deger, -0));
  const { parts } = render('S07', { reportTemplate, pkg: reseal(pkg) });
  const card = all(xmlOf(parts, name), 'w:p').find((paragraph) => paragraphStyle(paragraph) === 'BilginGostergeDegeri'
    && child(child(paragraph, 'w:pPr'), 'w:keepLines'));
  assert.equal(paragraphText(card), '0');
  const run = child(card, 'w:r');
  assert.equal(all(run, 'w:rPr').length, 1);
  const props = child(run, 'w:rPr');
  assert.ok(child(props, 'w:b'));
  assert.equal(attr(child(props, 'w:lang')), 'tr-TR');
  const colours = all(props, 'w:color');
  assert.equal(colours.length, 1);
  assert.equal(attr(colours[0]), style.palet.ana_lacivert);
  assert.equal(colours[0].hasAttribute('w:themeColor'), false);
});

test('belge: proje tablosu sunucu kırılımından gelir; kapsam toplamı çekirdek ölçüdür ve satır toplamı olarak hesaplanmaz', () => {
  const pkg = pkgOf('S07');
  const { parts } = render('S07', { pkg });
  const table = all(xmlOf(parts, 'word/document.xml'), 'w:tbl').find((node) => attr(child(child(node, 'w:tblPr'), 'w:tblStyle')) === 'BilginTablo');
  const rows = all(table, 'w:tr').map((row) => all(row, 'w:tc').map(paragraphText));
  assert.deepEqual(rows[0], style.tablolar.donem_gorev_ozeti.sutunlar);
  const perProject = pkg.kanitlar.filter((item) => item.tur === 'olcu' && item.olcu === 'tamamlanan' && item.kapsam?.length === 1);
  for (const item of perProject) {
    const name = pkg.kanitlar.find((entry) => entry.proje === item.kapsam[0])?.proje_adi;
    assert.ok(rows.some((row) => row[0] === name && row[1] === String(item.deger) && row[2] === 'Tam'), `${name} satırı`);
  }
  assert.equal(all(table, 'w:tblHeader').length, 1, 'başlık satırı sayfa geçişinde yinelenir');
  // Toplam ölçü satırların toplamından farklıysa çekirdek değer gösterilir ve fark açıklanır.
  const divergent = pkgOf('S07');
  divergent.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.length === 3).deger = 19;
  const out = render('S07', { pkg: reseal(divergent) });
  assert.match(text(out.parts, 'word/document.xml'), /Kapsam toplamı tekil görev sayısıdır/u);
  const totalRow = all(xmlOf(out.parts, 'word/document.xml'), 'w:tr')
    .find((row) => paragraphText(child(row, 'w:tc')) === 'Kapsam Toplamı');
  assert.deepEqual(all(totalRow, 'w:tc').map(paragraphText), ['Kapsam Toplamı', '19', 'Tam']);
  // Tek projeli kapsamda tablo ve başlığı bütünüyle kaldırılır.
  const single = render('S10');
  assert.equal(single.ozet.tablolar, 0);
  assert.equal(text(single.parts, 'word/document.xml').includes('Dönemde Tamamlanan'), false);
});

test('belge: kapsam toplamı yoksa yalnızca kısmi proje satırları dipnotu tetikler', () => {
  const pkg = pkgOf('S07');
  const total = pkg.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.length === 3);
  const project = pkg.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.length === 1);
  const footnote = /“Kısmi” satırlar yetki/u;
  total.deger = null;
  const { parts } = render('S07', { pkg: reseal(pkg) });
  const totalRow = all(xmlOf(parts, 'word/document.xml'), 'w:tr')
    .find((row) => paragraphText(child(row, 'w:tc')) === 'Kapsam Toplamı');
  assert.deepEqual(all(totalRow, 'w:tc').map(paragraphText), ['Kapsam Toplamı', '—', '—']);
  assert.doesNotMatch(text(parts, 'word/document.xml'), footnote);

  project.tamlik = 'partial';
  assert.match(text(render('S07', { pkg: reseal(pkg) }).parts, 'word/document.xml'), footnote);
});

test('belge: Şekil 1 aynı açık görev nüfusundan kurulur; kapsam ya da tamlık uyuşmazsa ve tek kategori doluysa çizilmez', () => {
  const pkg = pkgOf('S07');
  // Kanonik stil: kartlar aynı dağılımı gösterir; şekil, grafik parçası ve çalışma kitabı eklenmez.
  const canonical = render('S07', { pkg, secenekler: { gorseller: 'ayrintili' } });
  assert.equal(canonical.ozet.sekiller, 0);
  assert.equal(canonical.ozet.gostergeKartlari, 4);
  assert.equal([...canonical.parts.keys()].some((name) => /^word\/(charts|embeddings)\//u.test(name)), false);
  assert.equal(all(xmlOf(canonical.parts, 'word/document.xml'), 'w:fldSimple').some((field) => /SEQ Şekil/u.test(attr(field, 'w:instr'))), false);
  const { parts, ozet } = renderFigure('S07', { pkg });
  assert.equal(ozet.sekiller, 1);
  const chart = text(parts, 'word/charts/chart1.xml');
  const values = [...chart.matchAll(/<c:numCache>[\s\S]*?<\/c:numCache>/gu)][0][0].match(/<c:v>(\d+)<\/c:v>/gu).map((v) => Number(v.replace(/\D/gu, '')));
  const open = measure(pkg, 'acik').deger;
  const overdue = measure(pkg, 'geciken').deger;
  const dueSoon = measure(pkg, 'yaklasan_7_gun').deger;
  assert.deepEqual(values, [overdue, dueSoon, open - overdue - dueSoon]);
  assert.ok(chart.includes('Geciken') && chart.includes('7 gün içinde terminli'));
  const workbook = readOoxmlPackage(parts.get('word/embeddings/sekil-1-verisi.xlsx'));
  const sheet = xmlOf(workbook, 'xl/worksheets/sheet1.xml');
  const worksheetRows = [...sheet.getElementsByTagName('row')].slice(1);
  const worksheetData = worksheetRows.map((row) => [row.querySelector('t').textContent, Number(row.querySelector('v').textContent)]);
  const chartXml = xmlOf(parts, 'word/charts/chart1.xml');
  const categories = chartXml.getElementsByTagName('c:cat')[0];
  const valuesRef = chartXml.getElementsByTagName('c:val')[0];
  const labels = [...categories.getElementsByTagName('c:v')].map((cell) => cell.textContent);
  const sheetName = attr(xmlOf(workbook, 'xl/workbook.xml').getElementsByTagName('sheet')[0], 'name');
  const [categoryColumn, valueColumn] = ['A', 'B'].map((column) => {
    const addresses = worksheetRows.map((row) => attr([...row.getElementsByTagName('c')].find((cell) => attr(cell, 'r')?.startsWith(column)), 'r'));
    assert.deepEqual(addresses, worksheetRows.map((_, index) => column + (index + 2)));
    return sheetName + '!$' + column + '$2:$' + column + '$' + (worksheetRows.length + 1);
  });
  assert.deepEqual([categories, valuesRef].map((series) => series.getElementsByTagName('c:f')[0].textContent), [categoryColumn, valueColumn]);
  assert.deepEqual(worksheetData, values.map((value, index) => [labels[index], value]));
  assert.equal([...workbook.keys()].some((name) => /vbaProject|externalLink/iu.test(name)), false);
  assert.doesNotMatch(text(parts, 'word/charts/_rels/chart1.xml.rels'), /External/u);
  const mixed = pkgOf('S07');
  mixed.kanitlar.find((item) => item.olcu === 'geciken').tamlik = 'partial';
  assert.equal(renderFigure('S07', { pkg: reseal(mixed) }).ozet.sekiller, 0, 'farklı tamlıkta ölçüler aynı paydada birleştirilmez');
  const differentScope = pkgOf('S07');
  measure(differentScope, 'geciken').kapsam = ['PRJ-PUSULA'];
  assert.equal(renderFigure('S07', { pkg: reseal(differentScope) }).ozet.sekiller, 0, 'farklı kapsamlar aynı paydada birleştirilmez');
  const flat = pkgOf('S07');
  flat.kanitlar.find((item) => item.olcu === 'geciken').deger = 0;
  flat.kanitlar.find((item) => item.olcu === 'yaklasan_7_gun').deger = 0;
  flat.turetilmis = flat.turetilmis.filter((item) => item.tur !== 'gecikme_payi');
  assert.equal(renderFigure('S07', { pkg: reseal(flat) }).ozet.sekiller, 0, 'tek dolu kategori dağılım değildir');
});

test('belge: görsel tercihleri kart, tablo, grafik ve ek tablosunu belirler; şekil ve tablo numaraları sırayla atanır', () => {
  const prose = renderFigure('S07', { secenekler: { gorseller: 'duzyazi_agirlikli' } });
  assert.deepEqual([prose.ozet.gostergeKartlari, prose.ozet.tablolar, prose.ozet.sekiller, prose.ozet.ekler], [0, 0, 0, false]);
  assert.ok(text(prose.parts, 'word/document.xml').includes('Kaynak ve Yöntem Notu:'), 'kaynak notu kaldırılamaz');
  assert.equal(prose.parts.has('word/charts/chart1.xml'), false);
  const detailed = renderFigure('S07', { secenekler: { gorseller: 'ayrintili' } });
  assert.deepEqual([detailed.ozet.tablolar, detailed.ozet.sekiller, detailed.ozet.ekler], [2, 1, true]);
  const counters = all(xmlOf(detailed.parts, 'word/document.xml'), 'w:fldSimple').map((field) => `${attr(field, 'w:instr').trim().split(' ')[1]} ${paragraphText(field)}`);
  assert.deepEqual(counters, ['Şekil 1', 'Tablo 1'], 'ek tablosu başlığıyla tanınır; ayrı tablo numarası almaz');
  assert.equal(headings(detailed.parts).at(-1), 'Ek A. Kanıt paketindeki görevler');
  const closed = renderFigure('S07', { secenekler: { gorseller: 'ayrintili', kapaliBolumler: ['ekler'] } });
  assert.equal(closed.ozet.ekler, false);
  assert.ok(!headings(closed.parts).some((heading) => /^Ek/u.test(heading)), 'kapatılan ekler başlığıyla kaldırılır');
});

test('belge: kaynak ve yöntem notu yapay zekâ desteğini, taslak durumunu ve kanıt sınırlarını açıkça yazar', () => {
  const truncated = render('S07');
  const note = all(xmlOf(truncated.parts, 'word/document.xml'), 'w:p').filter((paragraph) => paragraphStyle(paragraph) === 'BilginKaynakNotu').map(paragraphText)[0];
  assert.match(note, /yapay zekâ desteğiyle yazılmış bir taslaktır/u);
  assert.match(note, /yetkili yönetici incelemesi ve onayı/u);
  assert.match(note, /Kanıt paketi boyut sınırı nedeniyle \d+ kanıt rapora alınmamıştır/u);
  assert.doesNotMatch(note, /doğrulanmıştır|doğrulandı/u, 'anlatı bağımsız olarak doğrulanmış gibi sunulmaz');
  const noNotes = render('S26');
  assert.ok(text(noNotes.parts, 'word/document.xml').includes('Görev notları bu rapora dahil edilmemiştir.'));
});

test('belge: dışarıda kalan ve metni kırpılan notları birlikte, geçerli XML olarak açıklar', () => {
  const pkg = pkgOf('S09');
  const retainedNote = pkg.kanitlar.find((item) => item.tur === 'not');
  assert.ok(retainedNote);
  retainedNote.kirpildi = true;
  pkg.tamlik.notlar = 'ilk 1 not (1 not sınır nedeniyle dışarıda); sentetik\uFFFF';
  Object.assign(pkg.tamlik.not_ozeti, { disarida_kalan: 1, kirpilan: 1 });
  const { parts } = render('S09', { pkg: reseal(pkg), secenekler: { gorseller: 'duzyazi_agirlikli' } });
  const clipped = /Rapora alınan 1 görev notunun metni karakter sınırında kırpılmıştır/u;
  assert.match(sourceNote(parts), /1 not sınır nedeniyle dışarıda.*sentetik�/u);
  assert.match(sourceNote(parts), clipped);
  pkg.tamlik.not_ozeti.disarida_kalan = 0;
  pkg.tamlik.notlar = 'Tüm notlar rapora alındı';
  assert.match(sourceNote(render('S09', { pkg: reseal(pkg) }).parts), clipped);
  const noConsent = pkgOf('S26');
  noConsent.tamlik.not_ozeti.kirpilan = 1;
  assert.doesNotMatch(sourceNote(render('S26', { pkg: reseal(noConsent) }).parts), clipped);
});

// ------------------------------------------------------------------ seçenek, kapak ve logo

test('belge: plan dışı taslak bölümü, plandan farklı kapatma tercihi, bilinmeyen kapak ve geçersiz paket reddedilir', () => {
  const pkg = pkgOf('S07');
  const plan = buildReportSectionPlan(pkg, style, { kapaliBolumler: ['riskler'] });
  const fullPlan = buildReportSectionPlan(pkg, style);
  const draft = draftFor(pkg, fullPlan);
  const base = { template, style, evidencePackage: pkg, kunye: KUNYE };
  assert.throws(() => renderExecutiveReportDocx({ ...base, plan, draft }), (error) => error.code === REPORT_DOCX_ERROR_CODES.DRAFT);
  assert.throws(() => renderExecutiveReportDocx({ ...base, plan: fullPlan, draft, secenekler: { kapaliBolumler: ['riskler'] } }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
  assert.throws(() => renderExecutiveReportDocx({ ...base, plan: fullPlan, draft, secenekler: { kapak: 'turuncu' } }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
  assert.throws(() => renderExecutiveReportDocx({ ...base, plan: fullPlan, draft, secenekler: { gorseller: 'renkli' } }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
  assert.throws(() => renderExecutiveReportDocx({ ...base, evidencePackage: { ...pkg, sema: 'baska' }, plan: fullPlan, draft }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.EVIDENCE);
  // Stil sürümüyle uyuşmayan şablon kullanılmaz.
  const entries = readOoxmlPackage(template);
  entries.set('docProps/custom.xml', Buffer.from(text(entries, 'docProps/custom.xml').replaceAll(style.surum, '9.9.9')));
  assert.throws(() => renderExecutiveReportDocx({ ...base, template: writeOoxmlPackage([...entries]), plan: fullPlan, draft }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE);
});

test('belge: açık kapak varyantı açık medyayı ve kendi yazı renklerini kullanır; kullanılmayan kapak medyası pakete girmez', () => {
  const dark = render('S05', { secenekler: { kapak: 'koyu' } });
  const light = render('S05', { secenekler: { kapak: 'acik' } });
  assert.ok(dark.parts.has('word/media/kapak-yedigen.png') && !dark.parts.has('word/media/kapak-yedigen-acik.png'));
  assert.ok(light.parts.has('word/media/kapak-yedigen-acik.png') && !light.parts.has('word/media/kapak-yedigen.png'));
  assert.match(text(light.parts, 'word/document.xml'), /r:embed="rIdKapakAcikPng"/u);
  const colourOf = (parts, id) => {
    const entry = all(xmlOf(parts, 'word/styles.xml'), 'w:style').find((node) => attr(node, 'w:styleId') === id);
    return attr(child(child(entry, 'w:rPr'), 'w:color'));
  };
  assert.equal(colourOf(dark.parts, 'BilginKapakBasligi'), 'FFFFFF');
  assert.equal(colourOf(light.parts, 'BilginKapakBasligi'), style.palet.ana_lacivert);
  assert.equal(colourOf(light.parts, 'BilginKapakDonemi'), style.palet.ana_lacivert);
  assert.equal(colourOf(light.parts, 'BilginKapakTuru'), style.palet.destek.koyu_turuncu);
  assert.equal(colourOf(light.parts, 'BilginKapakAltBasligi'), style.palet.notr.ikincil_metin);
  assert.match(text(light.parts, 'docProps/custom.xml'), /name="BilginKapakVaryanti"><vt:lpwstr>acik</u);
});

test('belge: şablonda kapak arka planı çizimi yoksa oluşturma reddedilir', () => {
  const name = 'word/document.xml';
  const reportTemplate = patchedTemplate((entries) => {
    const original = text(entries, name);
    const edited = original.replace(/<w:drawing><wp:anchor\b[\s\S]*?<\/wp:anchor><\/w:drawing>/u, '');
    assert.notEqual(edited, original);
    entries.set(name, Buffer.from(edited));
  });
  assert.throws(() => render('S05', { reportTemplate, secenekler: { kapak: 'acik' } }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'kapak_medyasi');
});

test('belge: açık kapak rengi tema özniteliklerine öncelik verir ve diğer biçimi korur', () => {
  const name = 'word/styles.xml';
  const reportTemplate = patchedTemplate((entries) => {
    const edited = text(entries, name)
      .replace('<w:styles ', '<w:styles xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
        + 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ')
      .replace(/<w:style [^>]*w:styleId="BilginKapakBasligi">[\s\S]*?<\/w:style>/u,
        (block) => block.replace('<w:color w:val="FFFFFF"/>',
          '<w:color w:themeColor="background1" w:themeTint="AA" w:val="FFFFFF" w:themeShade="44" mc:Ignorable="w14" />'));
    assert.match(edited, /w:themeColor="background1"/u);
    entries.set(name, Buffer.from(edited));
  });
  const { parts } = render('S05', { reportTemplate, secenekler: { kapak: 'acik' } });
  const entry = all(xmlOf(parts, name), 'w:style').find((node) => attr(node, 'w:styleId') === 'BilginKapakBasligi');
  const run = child(entry, 'w:rPr');
  const colour = child(run, 'w:color');
  assert.ok(child(run, 'w:b'));
  assert.equal(attr(colour), style.palet.ana_lacivert);
  assert.equal(attr(colour, 'mc:Ignorable'), 'w14');
  for (const attribute of ['w:themeColor', 'w:themeTint', 'w:themeShade']) assert.equal(attr(colour, attribute), null);
});

test('ana ilişki parçası farklı harf büyüklüğüyle okunur ve belgenin tam adıyla yazılır', () => {
  const original = 'word/_rels/document.xml.rels';
  const renamed = 'word/_rels/Document.xml.rels';
  const reportTemplate = patchedTemplate((entries) => {
    entries.set(renamed, entries.get(original));
    entries.delete(original);
  });
  const { parts } = renderFigure('S07', { reportTemplate, logolar: { koyuZemin: syntheticLogo() } });
  assert.equal(parts.has(renamed), false);
  assert.equal(parts.has(original), true);
  const rels = new Map(readRelations(parts, original).map((node) => [attr(node, 'Id'), attr(node, 'Target')]));
  const document = xmlOf(parts, 'word/document.xml');
  const chart = document.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/chart', 'chart')[0];
  const chartTarget = rels.get(attr(chart, 'r:id'));
  assert.ok(parts.has('word/' + chartTarget), 'grafik ilişkisi ve hedefi mevcut');
  const logoTargets = all(document, 'a:blip').map((node) => rels.get(attr(node, 'r:embed')));
  assert.ok(logoTargets.includes('media/logo-kapak.png'));
  assert.ok(!rels.has('rIdKapakAcikPng'), 'kullanılmayan kapak ilişkisi kaldırılır');
});

test('belge: kapak değişiminde ortak medya ve yaşayan ilişkiler korunur; boşa çıkan parçalar kaldırılır', () => {
  const document = 'word/document.xml';
  const documentRels = 'word/_rels/document.xml.rels';
  const footer = 'word/footer1.xml';
  const footerRels = 'word/_rels/footer1.xml.rels';
  const manifest = '[Content_Types].xml';
  const png = 'word/media/kapak-yedigen.png';
  const svg = 'word/media/kapak-yedigen.svg';
  for (const reuseInMain of [false, true]) {
    const reportTemplate = patchedTemplate((entries) => {
      const anchor = /<wp:anchor [\s\S]+?<\/wp:anchor>/u.exec(text(entries, document))[0];
      const footerAnchor = anchor.replace(/<a:extLst>[\s\S]*?<\/a:extLst>/u, '')
        .replace('id="1"', 'id="20"').replace('rIdKapakPng', 'rIdAltBilgiResmi');
      entries.set(footer, Buffer.from(text(entries, footer).replace('</w:ftr>', `<w:p><w:r><w:drawing>${footerAnchor}</w:drawing></w:r></w:p></w:ftr>`)));
      const imageType = attr(readRelations(entries, documentRels).find((rel) => attr(rel, 'Id') === 'rIdKapakPng'), 'Type');
      entries.set(footerRels, Buffer.from(`<Relationships xmlns="${RELATIONSHIP_NS}">`
        + `<Relationship Id="rIdAltBilgiResmi" Type="${imageType}" Target="../word/media/kapak-yedigen.png"/>`
        + '</Relationships>'));
      entries.set(manifest, Buffer.from(text(entries, manifest).replace('</Types>',
        `<Override PartName="/${png}" ContentType="image/png"/><Override PartName="/${svg}" ContentType="image/svg+xml"/></Types>`)));
      if (reuseInMain) entries.set(document, Buffer.from(text(entries, document).replace('</w:drawing></w:r></w:p>',
        `</w:drawing></w:r></w:p><w:p><w:r><w:drawing>${anchor.replace('id="1"', 'id="21"')}</w:drawing></w:r></w:p>`)));
    });
    const { parts } = render('S05', { reportTemplate, secenekler: { kapak: 'acik' } });
    const renders = all(xmlOf(parts, document), 'a:blip').map((node) => attr(node, 'r:embed'));
    assert.deepEqual(renders, reuseInMain ? ['rIdKapakAcikPng', 'rIdKapakPng'] : ['rIdKapakAcikPng']);
    assert.ok(parts.has(png));
    assert.equal(parts.has(svg), reuseInMain);
    assert.ok(text(parts, manifest).includes(`PartName="/${png}"`));
    assert.equal(text(parts, manifest).includes(`PartName="/${svg}"`), reuseInMain);
    for (const name of [...parts.keys()].filter((part) => part.endsWith('.rels'))) {
      const base = name.slice(0, name.lastIndexOf('_rels/'));
      for (const rel of readRelations(parts, name)) {
        assert.ok(parts.has(path.posix.normalize(base + attr(rel, 'Target'))), `${name}: ${attr(rel, 'Target')}`);
      }
    }
  }
});

test('logo: yalnızca kapakta, zemine uygun varyantla yer alır; iç sayfalarda logo yoktur', () => {
  const logolar = { koyuZemin: syntheticLogo(), acikZemin: syntheticLogo(32) };
  for (const [kapak, expected] of [['koyu', logolar.koyuZemin], ['acik', logolar.acikZemin]]) {
    const { parts, ozet } = render('S01', { secenekler: { kapak }, logolar });
    assert.deepEqual(ozet.logo, { kapak: 'var' });
    assert.deepEqual(parts.get('word/media/logo-kapak.png'), expected.png);
    assert.deepEqual([...parts.keys()].filter((name) => name.includes('logo')).sort(), ['word/media/logo-kapak.png', 'word/media/logo-kapak.svg']);
    for (const part of [...parts.keys()].filter((name) => /^word\/(?:header|footer)\d+\.xml$/u.test(name))) assert.equal(all(xmlOf(parts, part), 'w:drawing').length, 0, part);
    const extent = all(xmlOf(parts, 'word/document.xml'), 'wp:inline').map((node) => child(node, 'wp:extent'))[0];
    assert.equal(Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy')), expected.genislik / expected.yukseklik, 'logo oranı korunur');
  }
  for (const [kapak, only] of [['acik', { koyuZemin: syntheticLogo() }], ['koyu', { acikZemin: syntheticLogo() }]]) {
    const mismatch = render('S01', { secenekler: { kapak }, logolar: only });
    assert.deepEqual(mismatch.ozet.logo, { kapak: 'yok' }, 'uyumsuz varyant ikame edilmez');
    assert.equal([...mismatch.parts.keys()].some((name) => name.includes('logo')), false);
  }
});

test('logo: şablon yalnızca parça bazında resim türü bildirirse eklenen logolar da bildirilir', () => {
  const manifest = '[Content_Types].xml';
  const typeByExtension = new Map([['png', 'image/png'], ['svg', 'image/svg+xml']]);
  const reportTemplate = patchedTemplate((entries) => {
    const types = text(entries, manifest).replace(/<Default Extension="(?:png|svg)"[^>]*\/>/gu, '');
    const imageTypes = [...entries.keys()].flatMap((part) => {
      const type = typeByExtension.get(path.posix.extname(part).slice(1));
      return type ? [`<Override PartName="/${part}" ContentType="${type}"/>`] : [];
    }).join('');
    entries.set(manifest, Buffer.from(types.replace('</Types>', imageTypes + '</Types>')));
  });
  const { parts } = render('S07', { reportTemplate, logolar: { koyuZemin: syntheticLogo(), acikZemin: syntheticLogo() } });
  const types = xmlOf(parts, manifest);
  const defaults = [...types.getElementsByTagNameNS(types.documentElement.namespaceURI, 'Default')];
  assert.ok(defaults.every((node) => !typeByExtension.has(attr(node, 'Extension'))));
  const overrides = new Map([...types.getElementsByTagNameNS(types.documentElement.namespaceURI, 'Override')]
    .map((node) => [attr(node, 'PartName'), attr(node, 'ContentType')]));
  for (const [extension, type] of typeByExtension) {
    const part = `word/media/logo-kapak.${extension}`;
    assert.ok(parts.has(part));
    assert.equal(overrides.get('/' + part), type);
  }
  assert.equal(overrides.get('/word/media/kapak-yedigen.svg'), 'image/svg+xml');
  assert.equal(overrides.has('/word/media/kapak-yedigen-acik.svg'), false);
});

test('logo: eksik logoda alan boş kalır; yer tutucu metni, ayar adı ya da dosya yolu belgeye girmez', () => {
  const { parts, ozet } = render('S01');
  assert.deepEqual(ozet.logo, { kapak: 'yok' });
  for (const [name, content] of parts) {
    if (!/\.(xml|rels)$/u.test(name)) continue;
    assert.doesNotMatch(content.toString('utf8'), /KURUM_LOGOSU|MERGEN_ROTA|COMPANY_LOGO|logo\.svg|[A-Z]:\\|\/home\//u, name);
  }
  assert.match(text(parts, 'docProps/custom.xml'), /name="BilginLogoDurumu"><vt:lpwstr>kapak=yok</u);
});

test('logo yükleyici: yerel SVG ve PNG baytları varyantlarda, içeriksiz kodlar durum özetinde döner', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bilgin-logo-'));
  try {
    const svgPath = path.join(dir, 'sentetik-logo.svg');
    await writeFile(svgPath, SYNTHETIC_SVG);
    const missingFallback = await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: svgPath });
    assert.equal(missingFallback.durum.koyuZemin, logoModule.REPORT_LOGO_STATUS.FALLBACK_MISSING);
    const { svg, png, genislik, yukseklik } = missingFallback.koyuZemin;
    assert.deepEqual([svg, genislik, yukseklik], [SYNTHETIC_SVG, 4096, 1024], 'PNG yedeği olmayan logo SVG ile ve kendi oranıyla gömülür');
    assert.deepEqual(logoModule.readSafePngDimensions(png), { genislik: 1, yukseklik: 1 });
    for (const unusable of [syntheticPng(40, 12), syntheticPng(4800, 1200), Buffer.alloc(logoModule.REPORT_LOGO_LIMITS.maxBytes + 1)]) {
      await writeFile(path.join(dir, 'sentetik-logo.png'), unusable);
      assert.deepEqual(await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: svgPath }), missingFallback, 'kullanılamayan yedek geçerli SVG logoyu düşürmez');
    }
    await writeFile(path.join(dir, 'sentetik-logo.png'), syntheticPng(40, 10));
    const ready = await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: svgPath, [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: svgPath });
    assert.deepEqual(ready.durum, { koyuZemin: 'var', acikZemin: 'var' });
    assert.deepEqual([ready.koyuZemin.genislik, ready.koyuZemin.yukseklik], [40, 10]);
    assert.deepEqual(ready.koyuZemin.svg, SYNTHETIC_SVG);
    assert.deepEqual(ready.koyuZemin.png, syntheticPng(40, 10));
    assert.equal(JSON.stringify(ready.durum).includes(dir), false);
    assert.equal(Object.values(ready.koyuZemin).some((value) => typeof value === 'string'), false, 'dönüşte yol yoktur');
    const remote = await logoModule.loadReportLogoAssets({ NEXT_PUBLIC_MERGEN_ROTA_COMPANY_LOGO_URL: 'https://ornek.invalid/logo.svg', [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: 'https://ornek.invalid/acik.svg' });
    assert.deepEqual(remote.durum, { koyuZemin: 'url_desteklenmez', acikZemin: 'url_desteklenmez' });
    const otherScheme = await logoModule.loadReportLogoAssets({
      MERGEN_ROTA_COMPANY_LOGO_PATH: 'ftp://ornek.invalid/logo.svg', [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: 'file:///sentetik.svg'
    });
    assert.deepEqual(otherScheme.durum, { koyuZemin: 'url_desteklenmez', acikZemin: 'url_desteklenmez' });
    assert.equal((await logoModule.loadReportLogoAssets({ [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: 'goreli/logo.svg' })).durum.acikZemin, 'gecersiz');
    assert.equal((await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: 'goreli/logo.svg' })).durum.koyuZemin, 'gecersiz');
    const missingLogo = path.join(dir, 'olmayan.svg');
    assert.deepEqual((await logoModule.loadReportLogoAssets({
      MERGEN_ROTA_COMPANY_LOGO_PATH: missingLogo, [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: missingLogo
    })).durum, { koyuZemin: 'yok', acikZemin: 'yok' }, 'olmayan dosya iki varyantta da yok sayılır');
    assert.equal((await logoModule.loadReportLogoAssets({})).durum.koyuZemin, 'yok');
    const activePath = path.join(dir, 'etkin.svg');
    await writeFile(activePath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.deepEqual(await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: activePath }),
      { koyuZemin: null, acikZemin: null, durum: { koyuZemin: 'gecersiz', acikZemin: 'yok' } });
    await writeFile(path.join(dir, 'etkin.png'), syntheticPng(4, 4));
    const yalnizPng = await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: activePath });
    assert.deepEqual([yalnizPng.durum.koyuZemin, yalnizPng.koyuZemin], ['var', { svg: null, png: syntheticPng(4, 4), genislik: 4, yukseklik: 4 }], 'güvenli olmayan SVG belgeye girmez');
    const largePath = path.join(dir, 'buyuk.svg');
    await writeFile(largePath, Buffer.concat([SYNTHETIC_SVG, Buffer.alloc(logoModule.REPORT_LOGO_LIMITS.maxBytes)]));
    assert.equal((await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: largePath })).durum.koyuZemin, 'gecersiz');
    await writeFile(path.join(dir, 'etkin.png'), syntheticPng(4800, 1200));
    assert.equal((await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: activePath })).durum.koyuZemin, 'gecersiz', 'SVG de yedek de kullanılamıyorsa logo yoktur');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('logo yükleyici: Windows yolunda sürücü ve paylaşım tamdır, o anki sürücüye bağlı yol değildir', () => {
  const uygun = (yol) => logoModule.isReadableSvgPath(yol, path.win32);
  for (const yol of ['\\\\sunucu\\paylasim\\kurum.svg', '//sunucu/paylasim/kurum.SVG', 'C:\\logo\\kurum.svg']) assert.equal(uygun(yol), true, yol);
  for (const yol of ['\\kurum.svg', 'C:kurum.svg', 'kurum.svg', 'C:\\logo\\kurum.png', null]) assert.equal(uygun(yol), false, String(yol));
});

test('logo yükleyici: yanıt vermeyen paylaşım belgeyi bekletmez, öteki logoyu düşürmez ve askıdaki okumalar çoğalmaz', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bilgin-logo-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const yerel = path.join(dir, 'yerel.svg');
  const askida = path.join(dir, 'askida.svg');
  await writeFile(yerel, SYNTHETIC_SVG);
  await writeFile(askida, SYNTHETIC_SVG);
  const { open } = fsPromises;
  const paylasim = Promise.withResolvers();
  let askidakiOkuma = 0;
  t.mock.method(fsPromises, 'open', async (dosya, ...kalan) => {
    if (dosya === askida) { askidakiOkuma += 1; await paylasim.promise; }
    return open(dosya, ...kalan);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = { MERGEN_ROTA_COMPANY_LOGO_PATH: yerel, [logoModule.LIGHT_BACKGROUND_LOGO_ENV]: askida };
  const istekler = [logoModule.loadReportLogoAssets(env), logoModule.loadReportLogoAssets(env)];
  // Yerel logonun okuması aynı okumayı paylaşan bu çağrıyla biter; süre ondan sonra dolar.
  await logoModule.loadReportLogoAssets({ MERGEN_ROTA_COMPANY_LOGO_PATH: yerel });
  t.mock.timers.tick(5_000);
  for (const logolar of await Promise.all(istekler)) {
    assert.deepEqual(logolar.durum, { koyuZemin: 'png_yedegi_yok', acikZemin: 'zaman_asimi' });
    assert.deepEqual([logolar.koyuZemin.svg, logolar.acikZemin], [SYNTHETIC_SVG, null]);
  }
  assert.equal(askidakiOkuma, 1, 'ikinci indirme süren okumayı bekler');
  // Paylaşım geri gelince logo yeniden okunur.
  paylasim.resolve();
  assert.equal((await logoModule.loadReportLogoAssets(env)).durum.acikZemin, 'png_yedegi_yok');
  assert.equal((await logoModule.loadReportLogoAssets(env)).durum.acikZemin, 'png_yedegi_yok');
  assert.equal(askidakiOkuma, 2);
});

test('logo: SVG kullanılamıyorsa kapakta yalnızca PNG yer alır', () => {
  const { parts, ozet } = render('S01', { logolar: { koyuZemin: { ...syntheticLogo(), svg: null } } });
  assert.deepEqual(ozet.logo, { kapak: 'var' });
  assert.deepEqual([...parts.keys()].filter((name) => name.includes('logo')), ['word/media/logo-kapak.png']);
  assert.equal(parts.get('word/document.xml').toString('utf8').includes('rIdLogoKapakSvg'), false);
  assert.doesNotMatch(parts.get('[Content_Types].xml').toString('utf8'), /logo-kapak\.svg/);
});

test('logo yükleyici: oranı SVG ile eşleşmeyen PNG yedeği kullanılmaz; eşleşme piksel yuvarlamasını tolere eder', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bilgin-logo-orani-'));
  const svgPath = path.join(dir, 'sentetik.svg');
  const pngPath = path.join(dir, 'sentetik.png');
  const env = { MERGEN_ROTA_COMPANY_LOGO_PATH: svgPath };
  try {
    await writeFile(svgPath, SYNTHETIC_SVG);
    await writeFile(pngPath, syntheticPng(10, 10));
    const mismatch = await logoModule.loadReportLogoAssets(env);
    assert.equal(mismatch.durum.koyuZemin, 'png_yedegi_yok');
    assert.deepEqual([mismatch.koyuZemin.svg, mismatch.koyuZemin.genislik, mismatch.koyuZemin.yukseklik], [SYNTHETIC_SVG, 4096, 1024], 'oranı uymayan yedek belgeye girmez');
    const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect width="1" height="1"/></svg>`;
    await writeFile(svgPath, svg('width="1in" height="25.4mm" viewBox="0 0 40 10"'));
    assert.equal((await logoModule.loadReportLogoAssets(env)).durum.koyuZemin, 'var');
    await writeFile(svgPath, svg('width="100%" height="auto" viewBox="0 0 31 10"'));
    await writeFile(pngPath, syntheticPng(16, 5));
    assert.equal((await logoModule.loadReportLogoAssets(env)).durum.koyuZemin, 'var');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('logo yükleyici: SVG etkin içerik ve dış başvuruyu, PNG bozuk ya da sınır aşan görüntüyü reddeder', () => {
  const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`);
  assert.equal(logoModule.isSafeSvgLogo(SYNTHETIC_SVG), true);
  assert.equal(logoModule.isSafeSvgLogo(svg('<use href="#a"/>')), true, 'belge içi başvuru izinlidir');
  assert.equal(logoModule.isSafeSvgLogo(svg(`<defs><linearGradient id="gradyan-ışık"/><rect id="şekil"/></defs>
    <use href="#şekil"/><rect fill="url(#gradyan-ışık)" style="stroke:url('#gradyan-ışık')"/>`)), true);
  assert.equal(logoModule.isSafeSvgLogo(svg('<use href="şekil.svg#şekil"/>')), false);
  assert.equal(logoModule.isSafeSvgLogo(svg('<rect fill="url(#gradyan/ışık)"/>')), false);
  assert.equal(logoModule.isSafeSvgLogo(svg('<rect fill="url( &quot;#gradyan-ışık&quot; )"/>')), true);
  assert.equal(logoModule.isSafeSvgLogo(svg('<rect fill="url( &quot;#gradyan-ışık&apos; )"/>')), false);
  assert.equal(logoModule.isSafeSvgLogo(svg(`<defs><linearGradient id="a"/></defs><rect fill="url('#a')" style='stroke:url("#a")'/>`)), true);
  assert.equal(logoModule.isSafeSvgLogo(svg('<g><rect></g>')), false, 'bozuk XML reddedilir');
  for (const body of ['<foreignObject/>', '<rect onload="x()"/>', '<image href="https://ornek.invalid/a.png"/>',
    '<image xlink:href="file:///etc/passwd"/>', '<rect style="fill:url(https://ornek.invalid/x)"/>', '<style>@import "x.css";</style>',
    '<animate attributeName="href" to="javascript:x"/>', '<a href="javascript:alert(1)"/>']) {
    assert.equal(logoModule.isSafeSvgLogo(svg(body)), false, body);
  }
  assert.equal(logoModule.isSafeSvgLogo(Buffer.from('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>')), false);
  assert.equal(logoModule.isSafeSvgLogo(Buffer.from('<html><svg/></html>')), false);
  assert.deepEqual(logoModule.readSafePngDimensions(syntheticPng(40, 10)), { genislik: 40, yukseklik: 10 });
  const corrupt = syntheticPng(40, 10);
  corrupt[20] ^= 0xff;
  assert.equal(logoModule.readSafePngDimensions(corrupt), null, 'bozuk sağlama toplamı reddedilir');
  assert.equal(logoModule.readSafePngDimensions(syntheticPng(5000, 1)), null, 'kenar sınırı aşılamaz');
  assert.equal(logoModule.readSafePngDimensions(SYNTHETIC_SVG), null);
  assert.equal(logoModule.readSafePngDimensions(syntheticPng(2, 2, { imageData: Buffer.alloc(0) })), null);
  assert.equal(logoModule.readSafePngDimensions(syntheticPng(2, 2, { imageData: deflateSync(Buffer.alloc(1)) })), null);
  const indexed = { colour: 3, imageData: deflateSync(Buffer.alloc(6)) };
  assert.equal(logoModule.readSafePngDimensions(syntheticPng(2, 2, indexed)), null);
  assert.deepEqual(logoModule.readSafePngDimensions(syntheticPng(2, 2, { ...indexed, palette: Buffer.alloc(3) })),
    { genislik: 2, yukseklik: 2 });
  const smallPalette = { colour: 3, depth: 2, palette: Buffer.alloc(6) };
  const validSamples = Buffer.from([0, 0x40, 2, 0]);
  const invalidFilteredSample = Buffer.from([0, 0x40, 2, 0x40]);
  assert.deepEqual(logoModule.readSafePngDimensions(syntheticPng(2, 2, { ...smallPalette, imageData: deflateSync(validSamples) })),
    { genislik: 2, yukseklik: 2 });
  assert.equal(logoModule.readSafePngDimensions(syntheticPng(2, 2, { ...smallPalette, imageData: deflateSync(invalidFilteredSample) })), null);
  // Adam7, 2x2: geçişler (0,0), (1,0), ardından ikinci satır.
  const interlacedSamples = Buffer.from([0, 0, 0, 0x40, 0, 0x40]);
  assert.deepEqual(logoModule.readSafePngDimensions(syntheticPng(2, 2, {
    ...smallPalette, interlace: 1, imageData: deflateSync(interlacedSamples)
  })), { genislik: 2, yukseklik: 2 });
});

// ------------------------------------------------------------------ belirlenimcilik, sınırlar ve yüzey

test('belge: üretim belirlenimcidir, boyutu sınırlıdır ve ham kanıt paketi ya da istem belgeye gömülmez', () => {
  const first = render('S07', { secenekler: { gorseller: 'ayrintili' } });
  const second = render('S07', { secenekler: { gorseller: 'ayrintili' } });
  assert.ok(first.buffer.equals(second.buffer), 'aynı girdi aynı baytları üretir');
  assert.ok(first.buffer.length < 1024 * 1024, 'temsilî belge 1 MiB altındadır');
  const note = first.pkg.kanitlar.find((item) => item.tur === 'not')?.metin;
  assert.ok(note, 'sınama paketi ham not içermelidir');
  for (const [name, content] of first.parts) {
    if (!/\.(xml|rels)$/u.test(name)) continue;
    const body = content.toString('utf8');
    assert.equal(body.includes('"sema"') || body.includes('4i-kanit-1"'), false, `${name}: ham paket yok`);
    const decoded = parseDocxXml(body, name);
    assert.equal(decoded.documentElement.textContent.includes(note), false, name + ': ham not metni yok');
  }
});

test('paket: ZIP yazıcısı geri okunabilir belirlenimci paket üretir; okuyucu bozuk ve sınır dışı paketi reddeder', () => {
  const entries = [['a.xml', Buffer.from('<a>Çğ</a>')], ['b/resim.png', syntheticPng(2, 2)]];
  const buffer = writeOoxmlPackage(entries);
  assert.deepEqual([...readOoxmlPackage(buffer).entries()].map(([name, content]) => [name, content.toString('latin1')]),
    entries.map(([name, content]) => [name, content.toString('latin1')]));
  assert.ok(readZipEntries(buffer).has('a.xml'), 'katı sınama okuyucusu da paketi kabul eder');
  const corrupt = Buffer.from(buffer);
  corrupt[40] ^= 0xff;
  assert.throws(() => readOoxmlPackage(corrupt), OoxmlPackageError);
  assert.throws(() => writeOoxmlPackage([['../kacak.xml', Buffer.from('x')]]), OoxmlPackageError);
  assert.throws(() => writeOoxmlPackage([['a.xml', Buffer.from('x')], ['A.xml', Buffer.from('y')]]), OoxmlPackageError);
  const maxEntry = Buffer.alloc(8 * 1024 * 1024);
  assert.throws(() => writeOoxmlPackage([['a.xml', Buffer.alloc(maxEntry.length + 1)]]),
    (error) => error.reason === 'acilmis_boyut');
  assert.throws(() => writeOoxmlPackage([['a.png', maxEntry], ['b.png', maxEntry]]),
    (error) => error.reason === 'boyut');
});

test('paket: parça adları UTF-8 ile taşınır ve her yerel başlık kendi dizin girdisiyle eşleşir', () => {
  const name = 'Türkçe/şablon.xml';
  const entries = [[name, Buffer.from('<content/>')]];
  const archive = writeOoxmlPackage(entries);
  assert.deepEqual([...readOoxmlPackage(archive)], entries);
  assert.throws(() => writeOoxmlPackage([[`word/${String.fromCharCode(0xd800)}.xml`, Buffer.from('<content/>')]]),
    (error) => error.reason === 'girdi_adi');

  const badLocalSize = Buffer.from(archive);
  badLocalSize.writeUInt32LE(entries[0][1].length + 1, 22);
  assert.throws(() => readOoxmlPackage(badLocalSize), (error) => error.reason === 'yerel_uyumsuzluk');

  const badLocalName = Buffer.from(archive);
  badLocalName[30] = 'X'.charCodeAt(0);
  assert.throws(() => readOoxmlPackage(badLocalName), (error) => error.reason === 'yerel_uyumsuzluk');
});

test('paket: merkezi dizin yalnızca tamamlanmış ve tekil girdiler taşır', () => {
  const caseCollision = Buffer.from(buildZipArchive([{ name: 'a.xml', data: '<a/>' }, { name: 'A.xml', data: '<A/>' }]));
  assert.throws(() => readOoxmlPackage(caseCollision), (error) => error.reason === 'girdi_adi');

  const archive = writeOoxmlPackage([['a.xml', Buffer.from('<a/>')]]);
  const end = archive.length - 22;
  const start = archive.readUInt32LE(end + 16);
  const truncatedName = Buffer.from(archive);
  truncatedName.writeUInt16LE(archive.length, start + 28);
  assert.throws(() => readOoxmlPackage(truncatedName), (error) => error.reason === 'dizin_girdisi');

  const padding = Buffer.alloc(1);
  const extra = Buffer.concat([archive.subarray(0, end), padding, archive.subarray(end)]);
  extra.writeUInt32LE(archive.readUInt32LE(end + 12) + padding.length, end + padding.length + 12);
  assert.throws(() => readOoxmlPackage(extra), (error) => error.reason === 'dizin_araligi');
});

test('yüzey: belge üreticisi model çağırmaz, ağa çıkmaz, dosya ya da ortam okumaz; logo ucu rapor varlıklarını sunmaz', () => {
  for (const file of ['src/server/ai/report/reportDocx.js', 'src/server/ai/report/ooxmlPackage.js']) {
    const body = readRepoFile(file);
    assert.doesNotMatch(body, /completeChat|gateway|fetch\(|process\.env|node:fs|node:https?|node:net|child_process|bilgin_rapor_stili|bilgin_kurumsal_rapor_sablonu/u, file);
  }
  const loader = readRepoFile('src/server/branding/reportLogoAssets.js');
  assert.doesNotMatch(loader, /fetch\(|node:https?|console\./u, 'logo yükleyici ağa çıkmaz ve günlüğe yazmaz');
  const routes = readFileSync(path.join(ROOT, 'src/app/api/mergen-rota/company-logo/route.js'), 'utf8');
  assert.doesNotMatch(routes, /reportLogoAssets|reportDocx/u, 'mevcut logo ucu rapor varlıklarını sunmaz');
});

test('önizleme: arşiv taslağı yalnızca güncel paket özeti ve güncel yazım sözleşmesiyle eşleşirse kullanılır', () => {
  const records = new Map(readRepoFile('docs/kayitlar/4i-b-vekil-kosusu-2026-11-25/kosu-kaydi.jsonl').trim().split('\n')
    .map((line) => JSON.parse(line)).map((record) => [record.senaryo, record]));
  const entries = new Map(loadWriterPackageSet().paketler.map((entry) => [entry.senaryo, entry]));
  const paired = pairArchivedDraft(records.get('S01'), entries.get('S01'), style);
  assert.equal(paired.hata, undefined);
  assert.equal(paired.draft.sozlesme, '4i-yazim-1');
  const original = records.get('S01');
  const reported = original.model.bildirilen[0];
  assert.equal(pairArchivedDraft({ ...original, model: { ...original.model, bildirilen: reported } },
    entries.get('S01'), style).model, reported);
  assert.match(pairArchivedDraft(original, { ...entries.get('S01'), paket: {} }, style).hata, /^guncel_sozlesmeye_uymuyor:/u);
  assert.equal(pairArchivedDraft(records.get('S04'), entries.get('S04'), style).hata, 'paket_ozeti_uyusmuyor');
  assert.match(pairArchivedDraft(records.get('S19'), entries.get('S19'), style).hata, /^guncel_sozlesmeye_uymuyor:/u);
  assert.equal(pairArchivedDraft(records.get('S01'), entries.get('S02'), style).hata, 'paket_ozeti_uyusmuyor', 'başka senaryonun paketiyle eşleştirilmez');
});

test('belge: taslak ve plan aynı kanıt içeriğine bağlıdır; yinelenen kanıt kimlikleri yeterli değildir', () => {
  const { pkg, plan, draft } = render('S01');
  const equivalent = structuredClone(pkg);
  const changed = structuredClone(pkg);
  changed.kanitlar[0].deger += 1;
  const base = { template, style, evidencePackage: equivalent, plan, draft, kunye: KUNYE };
  assert.doesNotThrow(() => renderExecutiveReportDocx(base));
  assert.throws(() => renderExecutiveReportDocx({ ...base, evidencePackage: reseal(changed) }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.DRAFT && error.reason === 'kanit_bagi');
  const otherPlan = buildReportSectionPlan(changed, style);
  const wrongDraft = draftFor(pkg, otherPlan);
  assert.throws(() => renderExecutiveReportDocx({ ...base, evidencePackage: changed, plan: otherPlan, draft: wrongDraft }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.DRAFT && error.reason === 'kanit_bagi');
});

test('belge: mevcut plan kapatmaları devralınır ve kapak seçeneği metin olmalıdır', () => {
  const closed = render('S07', { kapaliBolumler: ['riskler', 'oncelikler'] });
  assert.equal(closed.ozet.bolumler.includes('riskler'), false);
  assert.equal(closed.ozet.bolumler.includes('oncelikler'), false);
  assert.throws(() => render('S01', { secenekler: { kapak: ['koyu'] } }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT);
});

test('belge: değişmez hazırlık zamanı ve şablon anahtarı biçimindeki düz metin korunur', () => {
  const kunye = { hazirlayan: 'Örnek {{VERI_ANI}}', birim: 'Birim {{DONEM}}' };
  const draftOptions = { paragraphs: { genel_sonuc: ['Belgede {{RAPOR_TURU}} düz metin olarak kalır.'] } };
  const first = render('S01', { kunye, draftOptions });
  assert.ok(first.buffer.equals(render('S01', { kunye, draftOptions }).buffer));
  const coreXml = text(first.parts, 'docProps/core.xml');
  assert.ok(coreXml.includes(new Date(first.pkg.veri_ani).toISOString().replace('.000Z', 'Z')));
  const body = text(first.parts, 'word/document.xml');
  for (const literal of ['Örnek {{VERI_ANI}}', 'Birim {{DONEM}}', '{{RAPOR_TURU}} düz metin']) assert.ok(body.includes(literal));
  for (const invalidTime of ['2026-11-09T22:30:00', new Date('+010000-01-01T00:00:00Z'), new Date('0000-01-01T00:00:00Z')]) {
    assert.throws(() => render('S01', { kunye: { ...kunye, hazirlanmaAni: invalidTime } }),
      (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT && error.reason === 'hazirlanma_ani');
  }
  const supportedTime = render('S01', { kunye: { ...kunye, hazirlanmaAni: new Date('9999-12-31T23:59:00Z') } });
  assert.match(text(supportedTime.parts, 'docProps/core.xml'), /9999-12-31T23:59:00Z/u);
  for (const value of ['\uFFFE', '\uFFFF']) {
    assert.throws(() => render('S01', { draftOptions: { paragraphs: { genel_sonuc: [`Geçersiz ${value} metin.`] } } }),
      (error) => error.code === 'REPORT_DRAFT_TEXT_INVALID');
  }
  const parts = readOoxmlPackage(template);
  parts.set('word/document.xml', Buffer.from(text(parts, 'word/document.xml').replace('{{KAPAK_NOTU}}', '{{BILINMEYEN}}')));
  assert.throws(() => renderExecutiveReportDocx({
    template: writeOoxmlPackage([...parts]), style, evidencePackage: first.pkg, plan: first.plan, draft: first.draft, kunye
  }), (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE);
});

test('belge: eşdeğer kesit anları ve İstanbul gününe taşan ek tarihleri kullanılır', () => {
  const pkg = pkgOf('S07');
  const overdue = measure(pkg, 'geciken');
  overdue.veri_ani = new Date(pkg.veri_ani).toISOString();
  assert.notEqual(overdue.veri_ani, pkg.veri_ani);
  const task = pkg.kanitlar.find((item) => item.tur === 'gorev' && !item.kesit_sonrasi_degisti && item.durum === 'tamamlandi');
  task.hedef_bitis = '2026-11-07T22:30:00Z';
  task.gerceklesen_bitis = '2026-11-04T21:30:00Z';
  const result = renderFigure('S07', { pkg: reseal(pkg), secenekler: { gorseller: 'ayrintili' } });
  assert.equal(result.ozet.gostergeKartlari, 3);
  assert.equal(result.ozet.sekiller, 1);
  const row = all(xmlOf(result.parts, 'word/document.xml'), 'w:tr')
    .find((item) => paragraphText(child(item, 'w:tc')) === task.baslik);
  assert.deepEqual(all(row, 'w:tc').map(paragraphText).slice(-2), ['08.11.2026', '05.11.2026']);
  assert.match(sourceNote(result.parts), /^Kaynak ve Yöntem Notu: Bu rapor 2–8 Kasım 2026 dönemini kapsar; 9 Kasım 2026, 08:30 veri anındaki /u,
    'dönem ve veri anı bir kez, kaynak notunda yazılır');
});

test('belge: sırası değişen kapsam toplamı, örgüt ölçülerinden bağımsız proje kırılımı ve eksik satır açıklaması', () => {
  const pkg = pkgOf('S04');
  pkg.kanitlar.reverse();
  const mixed = render('S04', { pkg: reseal(pkg) });
  const rows = all(xmlOf(mixed.parts, 'word/document.xml'), 'w:tr').map((row) => all(row, 'w:tc').map(paragraphText));
  const headerIndex = rows.findIndex(([name]) => name === 'Proje');
  const totalIndex = rows.findIndex(([name]) => name === 'Kapsam Toplamı');
  assert.equal(totalIndex - headerIndex - 1, 9);
  assert.equal(rows[totalIndex][1], '7');

  const selected = pkgOf('S07');
  const codes = selected.istek.kapsam.kimlikler;
  const missing = selected.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.length === 1 && item.kapsam[0] === codes[2]);
  selected.kanitlar = selected.kanitlar.filter((item) => item !== missing);
  selected.tamlik.paket_kesildi = true;
  selected.tamlik.disarida_kalan_kanit += 1;
  for (const task of selected.kanitlar.filter((item) => item.tur === 'gorev' && codes.slice(0, 2).includes(item.proje))) {
    task.proje_adi = 'Modernizasyon';
  }
  const limited = render('S07', { pkg: reseal(selected) });
  const body = text(limited.parts, 'word/document.xml');
  assert.match(body, /Seçili projelerin tümü için ölçü bulunmadığından proje kırılımı eksiktir/u);
  const limitedRows = all(xmlOf(limited.parts, 'word/document.xml'), 'w:tr').map((row) => all(row, 'w:tc').map(paragraphText));
  for (const code of codes.slice(0, 2)) {
    const count = selected.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.[0] === code && item.kapsam.length === 1).deger;
    assert.ok(limitedRows.some(([name, value]) => name === 'Modernizasyon (' + code + ')' && value === String(count)));
  }
});

test('belge: aynı kapsamlı proje ölçüsü varken ekip toplamı ve dönem kırılımı korunur', () => {
  const pkg = pkgOf('S22');
  const aggregate = pkg.kanitlar.find((item) => item.olcu === 'tamamlanan' && item.kapsam?.length > 1);
  const activity = pkg.kanitlar.find((item) => item.olcu === 'hareket' && item.donem?.baslangic === aggregate.donem.baslangic);
  const code = aggregate.kapsam[0];
  aggregate.kapsam = [code];
  activity.kapsam = [code];
  pkg.kanitlar.reverse();
  const { parts, ozet } = render('S22', { pkg: reseal(pkg) });
  assert.equal(cardValues(parts)[0], String(aggregate.deger));
  assert.equal(ozet.tablolar, 1);
  const rows = all(xmlOf(parts, 'word/document.xml'), 'w:tr').map((row) => all(row, 'w:tc').map(paragraphText));
  const first = rows.findIndex(([name]) => name === 'Proje');
  const last = rows.findIndex(([name]) => name === 'Kapsam Toplamı');
  assert.equal(last - first - 1, 2);
  assert.equal(rows[last][1], String(aggregate.deger));
});

test('belge: geciken kartı yalnızca gösterilen açık ve geciken ölçülerden türetilen oranı kullanır', () => {
  const valid = render('S07');
  assert.match(text(valid.parts, 'word/document.xml'), /Açık görevlerdeki payı %13,5/u);

  const pkg = pkgOf('S07');
  const share = pkg.turetilmis.find((item) => item.tur === 'gecikme_payi');
  const open = measure(pkg, 'acik');
  share.girdiler = share.girdiler.map((id) => id === open.id ? measure(pkg, 'yaklasan_7_gun').id : id);
  const otherPopulation = render('S07', { pkg: reseal(pkg) });
  assert.doesNotMatch(text(otherPopulation.parts, 'word/document.xml'), /Açık görevlerdeki payı/u);
  assert.match(text(otherPopulation.parts, 'word/document.xml'), /Hedef tarihi geçmiş/u);
});

test('belge: kısmi özel karşılaştırma değerini ve ilgili kanıt sınırlarını açıklar', () => {
  const pkg = pkgOf('S09');
  const prior = pkg.kanitlar.find((item) => item.olcu === 'tamamlanan'
    && item.donem?.baslangic === pkg.istek.karsilastirma_donemi.baslangic);
  prior.tamlik = 'partial';
  pkg.tamlik.kesit_tutarli = false;
  pkg.tamlik.bagimliliklar = 'partial';
  assert.equal(pkg.tamlik.kapsam_gorunurlugu, 'complete');
  const { parts } = render('S09', { pkg: reseal(pkg) });
  const document = text(parts, 'word/document.xml');
  assert.match(document, /10–19 Ekim 2026: 2 \(görünür görevler\)/u);
  assert.doesNotMatch(document, /Veri anından sonraki değişiklikler/u);
  assert.match(document, /bu sınır yalnızca bağımlılık ilişkilerini etkiler, görev sayılarını etkilemez/u);
  assert.match(document, /Görev bağımlılığı kayıtlarının kapsamı kısmidir/u);
  assert.ok(document.includes(pkg.tamlik.notlar), 'okunan notların kapsamı görünür');

  pkg.tamlik.kapsam_gorunurlugu = 'partial';
  const taskCutoff = sourceNote(render('S09', { pkg: reseal(pkg) }).parts);
  assert.match(taskCutoff, /Veri anından sonraki değişiklikler/u);
  assert.doesNotMatch(taskCutoff, /görev sayılarını etkilemez/u);
});

test('belge: yalnızca karşılaştırmada kullanılan hareket kayıtları doğru döneme bağlanır', async () => {
  const { seed, sicil } = scenarioSeed({
    aktor: 'yonetici',
    gorevler: [
      { p: 'Kuzey', t: 'Önceki dönem görevi', s: 'done', af: '2026-10-28' },
      { p: 'Kuzey', t: 'Açık görev', s: 'planned' }
    ]
  });
  const deleted = seed.tasks.shift();
  seed.taskAssignees = seed.taskAssignees.filter(({ TaskId }) => TaskId !== deleted.TaskId);
  seed.auditLog.push({
    ...seed.auditLog[0], AuditId: 2, OccurredAt: '2026-10-29T13:00:00.000Z', ActionCode: 'DELETE',
    BeforeJson: JSON.stringify({ Title: deleted.Title, Status: 'done', CreatedBySicil: sicil, assigneeIds: [sicil] }),
    AfterJson: null
  });
  const { buildExecutiveReportEvidence } = await import('../src/server/ai/report/reportEvidence.js');
  const previousSicil = process.env.MERGEN_ROTA_DEV_SICIL;
  const stack = await createActualStack(seed, { sicil });
  try {
    process.env.MERGEN_ROTA_DEV_SICIL = String(sicil);
    const request = { rapor_turu: 'haftalik', donem: WEEK, kapsam: { tur: 'proje', kimlikler: ['PRJ-KUZEY'] } };
    const collect = async (karsilastirma) => (await buildExecutiveReportEvidence({
      request: { ...request, karsilastirma }, now: SCENARIO_NOW, today: SCENARIO_TODAY
    })).evidencePackage;
    const pkg = await collect('onceki_donem');
    assert.equal(pkg.kanitlar.find((item) => item.olcu === 'hareket')?.deger, 0);
    assert.equal(pkg.kanitlar.some((item) => item.tur === 'hareket'), false);
    const { parts } = render('S04', { pkg });
    const comparisonSource = /Karşılaştırma döneminin tamamlanan görev sayısı hesaplanırken görev hareketi kayıtlarına da başvurulmuştur/u;
    assert.match(text(parts, 'word/document.xml'), /Önceki dönem: 1/u);
    assert.match(sourceNote(parts), comparisonSource);
    const currentOnly = sourceNote(render('S04', { pkg: await collect('yok') }).parts);
    assert.doesNotMatch(currentOnly, /görev hareketi/u);
  } finally {
    await stack.dispose();
    if (previousSicil === undefined) delete process.env.MERGEN_ROTA_DEV_SICIL;
    else process.env.MERGEN_ROTA_DEV_SICIL = previousSicil;
  }
});

test('belge: önceki dönemin tamamlanan sayısı karşılaştırmanın kanıtına bağlıdır', () => {
  const pkg = pkgOf('S04');
  const comparison = pkg.turetilmis.find((item) => item.tur === 'karsilastirma');
  assert.equal(pkg.istek.karsilastirma, 'onceki_donem');
  const previous = pkg.kanitlar.find((item) => item.id === comparison.girdiler[1]);
  assert.equal(previous.deger, 2);
  const { parts } = render('S04', { pkg });
  assert.match(text(parts, 'word/document.xml'), /Önceki dönem: 2/u);

  comparison.girdiler[1] = pkg.kanitlar.find((item) => item.tur === 'gorev').id;
  const unrelated = render('S04', { pkg: reseal(pkg) });
  assert.doesNotMatch(text(unrelated.parts, 'word/document.xml'), /Önceki dönem: 2/u);
});

test('belge: kart sırası ve grafik renkleri kanonik stilden alınır', () => {
  const reportStyle = structuredClone(style);
  reportStyle.gorseller.gosterge_kartlari = ['geciken', 'tamamlanan'];
  reportStyle.gorseller.sekil_1.renkler = { geciken: 'camgobegi', yaklasan: 'ana_lacivert', diger: 'vurgu_turuncu' };
  const { parts } = render('S07', { reportStyle });
  const labels = all(xmlOf(parts, 'word/document.xml'), 'w:p')
    .filter((item) => paragraphStyle(item) === 'BilginGostergeEtiketi').map(paragraphText);
  assert.deepEqual(labels, ['Geciken Görev', 'Tamamlanan Görev']);
  const chart = xmlOf(parts, 'word/charts/chart1.xml');
  const colours = [...chart.getElementsByTagName('c:dPt')].map((point) => attr(all(point, 'a:srgbClr')[0], 'val'));
  assert.deepEqual(colours, [style.palet.destek.camgobegi, style.palet.ana_lacivert, style.palet.vurgu_turuncu]);
});

const coverParagraphs = (parts, name) => all(xmlOf(parts, 'word/document.xml'), 'w:p').filter((item) => paragraphStyle(item) === name);
const runSize = (paragraph) => attr(all(paragraph, 'w:sz').at(0));
const spacingOf = (paragraph, name) => Number(attr(child(child(paragraph, 'w:pPr'), 'w:spacing'), name));
/** Kapağın akışı: künye tablosundan önceki ara paragrafı ve kapak notunun üst boşluğu (twip). */
function coverSpacing(parts) {
  const note = coverParagraphs(parts, 'BilginKapakNotu').at(0);
  const blocks = [...note.parentNode.childNodes].filter((node) => node.localName);
  const details = blocks.at(blocks.indexOf(note) - 1);
  assert.equal(details.localName, 'tbl', 'kapak notu künyenin hemen altındadır');
  return { ara: spacingOf(blocks.at(blocks.indexOf(details) - 1), 'w:line'), not: spacingOf(note, 'w:before') };
}

test('belge: kapakta kapsam, veri anı ve dayanak yazılmaz; sınıflandırma Sektör İçi olur', () => {
  const { parts, pkg } = render('S07', { logolar: { koyuZemin: syntheticLogo() } });
  const body = xmlOf(parts, 'word/document.xml');
  const paragraphs = all(body, 'w:p');
  const cover = paragraphs.slice(0, paragraphs.findIndex((item) => paragraphStyle(item) === 'Heading1')).map(paragraphText).filter(Boolean);
  assert.deepEqual(cover.slice(0, 2), ['Haftalık Faaliyet Raporu', 'Yönetici Değerlendirmesi ve Dönem Özeti']);
  assert.equal(cover[2], '2–8 Kasım 2026', 'alt başlık verilmediğinde boş satır kalmaz');
  assert.equal(coverParagraphs(parts, 'BilginKapakAltBasligi').length, 0);
  assert.deepEqual(cover.slice(cover.indexOf('Sınıflandırma'), cover.indexOf('Sınıflandırma') + 2), ['Sınıflandırma', 'Sektör İçi']);
  assert.ok(cover.every((line) => !/kapsam|veri anı|08:30/iu.test(line)), cover.join(' | '));
  for (const code of pkg.istek.kapsam.kimlikler) assert.ok(!cover.join(' ').includes(code));
  assert.doesNotMatch(body.documentElement.textContent, /Dayanak|Kurum İçi|Yönetim kapsamındaki/u);
  assert.match(text(parts, 'word/footer1.xml'), /Sektör İçi Yönetim Raporu/u);
});

test('belge: uzun kapak metinleri kapağın alanına sığacak boyuta iner, kısa metinler şablon boyutunda kalır', () => {
  const short = render('S07', { kunye: { ...KUNYE, birim: 'Bilgi Teknolojileri Müdürlüğü', altBaslik: 'Kasım değerlendirmesi' } });
  for (const name of ['BilginKapakBasligi', 'BilginKapakAltBasligi', 'BilginKapakMetaDegeri']) {
    assert.ok(coverParagraphs(short.parts, name).every((item) => runSize(item) == null), name);
  }
  const usual = coverSpacing(short.parts);
  const long = render('S07', { kunye: { ...KUNYE, baslik: 'Kurumsal dönüşüm değerlendirmesi '.repeat(5).slice(0, 160).trim(),
    altBaslik: 'Saha çalışmaları ve öncelikler '.repeat(7).slice(0, 200).trim(), birim: 'BİLGİ TEKNOLOJİLERİ '.repeat(10).trim(),
    hazirlayan: 'MUHAMMED ŞÜKRÜ DEMİRTAŞOĞLU '.repeat(6).slice(0, 160).trim(), kapakNotu: 'Yönetim incelemesi tamamlandı. '.repeat(13).slice(0, 400).trim() } });
  assert.ok(Number(runSize(coverParagraphs(long.parts, 'BilginKapakBasligi')[0])) < 2 * style.stiller.BilginKapakBasligi.boyut);
  assert.equal(runSize(coverParagraphs(long.parts, 'BilginKapakAltBasligi')[0]), '22');
  const [unit, preparer, prepared] = coverParagraphs(long.parts, 'BilginKapakMetaDegeri');
  assert.equal(runSize(unit), '18');
  assert.equal(runSize(preparer), '18');
  assert.equal(runSize(prepared), null, 'kısa alanın boyutu değişmez');
  const tight = coverSpacing(long.parts);
  assert.ok(tight.ara < usual.ara && tight.not < usual.not, JSON.stringify({ usual, tight }));
  const single = render('S07');
  assert.equal(coverParagraphs(single.parts, 'BilginKapakMetaDegeri').length, 3, 'verilmeyen birim satırı kaldırılır');
});

test('belge: küçülen kapak başlığı şablonun önekini ve italik biçimini korur', () => {
  const reportTemplate = patchedTemplate((entries) => {
    const part = 'word/document.xml';
    const source = text(entries, part);
    const mutated = source.replace(/<w:r>(?=<w:t(?:\s[^>]*)?>\{\{RAPOR_(?:ALT_)?BASLIGI\}\})/gu, '<w:r><w:rPr><w:i/></w:rPr>')
      .replace(/\{\{RAPOR_(?:ALT_)?BASLIGI\}\}/gu, 'Kurumsal dosya: $&');
    assert.notEqual(mutated, source);
    entries.set(part, Buffer.from(mutated));
  });
  for (const [title, subtitle, sizes] of [
    ['Kısa başlık', 'Kısa değerlendirme', [null, null]],
    ['Kurumsal inceleme '.repeat(8).trim(), 'Saha değerlendirmesi '.repeat(9).trim(), ['48', '22']]
  ]) {
    const { parts } = render('S07', { reportTemplate, kunye: { ...KUNYE, baslik: title, altBaslik: subtitle } });
    for (const [index, value] of [title, subtitle].entries()) {
      const run = all(xmlOf(parts, 'word/document.xml'), 'w:r').find((candidate) => paragraphText(candidate) === 'Kurumsal dosya: ' + value);
      const properties = child(run, 'w:rPr');
      assert.ok(child(properties, 'w:i'), value);
      assert.equal(attr(child(properties, 'w:sz')), sizes[index], value);
    }
  }
});

test('önizleme: korunan hedefler, bilinmeyen seçenekler ve PDF hatası doğru çıkış durumunu verir', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bilgin-docx-cli-'));
  const script = path.join(ROOT, 'scripts/yonetici-belgesi-onizleme.mjs');
  const run = (destination, ...args) => spawnSync(process.execPath, [script, '--cikti', destination, ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: dir }, timeout: 30_000
  });
  try {
    const alias = path.join(dir, 'alias');
    await symlink(path.join(ROOT, 'config'), alias, 'junction');
    assert.equal(run(path.join(alias, 'never-created')).status, 2);
    assert.equal(run(dir, '--senaryolar', 'S01,UNKNOWN').status, 2);
    assert.equal(run(dir, '--pdf', 'unknown').status, 2);
    assert.equal(run('--pdf', '--senaryolar', 'S01').status, 2);
    assert.equal(run(dir, '--senaryolar', '--pdf').status, 2);
    assert.equal(run(dir, '--pdf', '--cikti').status, 2);
    assert.deepEqual(await readdir(dir), ['alias']);
    assert.equal(run('./--pdf', '--senaryolar', 'S01').status, 0);
    assert.equal(run(dir, '--senaryolar', 'S01').status, 0);
    const pdf = run(dir, '--senaryolar', 'S01', '--pdf', 'evet');
    assert.equal(pdf.status, 1, pdf.stderr);
    assert.match(pdf.stderr, /S01: PDF çizimi başarısız/u);
    const previews = (await readdir(dir)).filter((name) => name.startsWith('belge-onizleme-'));
    assert.equal(previews.length, 2, 'her koşunun kendi dizini vardır');
    for (const preview of previews) assert.ok((await readdir(path.join(dir, preview))).includes('belge-ozeti.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('belge: kişi ve örgüt tamamlamaları kimlikten farklı kanıt etiketleriyle bulunur', () => {
  for (const [id, key, scopeId] of [
    ['S01', 'sorumlu', 'KISI-042'],
    ['S33', 'mudurluk', 'Mühendislik\u001FSistem Geliştirme Müdürlüğü']
  ]) {
    const pkg = pkgOf(id);
    const aggregate = pkg.kanitlar.find((item) => item.id === 'E1');
    pkg.istek.kapsam.kimlikler = [scopeId];
    if (key === 'mudurluk') {
      pkg.kanitlar.unshift({ ...aggregate, id: 'E999', direktorluk: 'Alt birim', mudurluk: 'Yanlış kapsam', deger: 99 });
      const row = pkg.kanitlar.find((item) => item.tur === 'gorev');
      row.baslik = 'Sentetik başlık';
    }
    const result = render(id, { pkg: reseal(pkg) });
    const paragraphs = all(xmlOf(result.parts, 'word/document.xml'), 'w:p');
    const scope = /Rapor kapsamı: (.+?)\. Tamamlanan/u.exec(paragraphText(paragraphs.find((item) => paragraphStyle(item) === 'BilginKaynakNotu')))[1];
    assert.ok(scope.startsWith(aggregate[key]), scope);
    const total = all(xmlOf(result.parts, 'word/document.xml'), 'w:tr')
      .find((item) => paragraphText(child(item, 'w:tc')) === 'Kapsam Toplamı');
    assert.ok(total, 'proje tamamlamaları bulunmalıdır');
    assert.equal(paragraphText(all(total, 'w:tc')[1]), String(aggregate.deger));
    assert.equal(cardValues(result.parts)[0], String(aggregate.deger));
  }

  const noLabel = pkgOf('S33');
  noLabel.istek.kapsam.kimlikler = ['Mühendislik\u001FSistem Geliştirme Müdürlüğü'];
  for (const item of noLabel.kanitlar) delete item.mudurluk;
  assert.match(sourceNote(render('S33', { pkg: reseal(noLabel) }).parts), /Rapor kapsamı: Mühendislik > Sistem Geliştirme Müdürlüğü\. /u);
});

test('belge: geçersiz kanıt karakterleri yalıtılır ve çakışan proje adları tekil kalır', () => {
  const pkg = pkgOf('S07');
  const [first, second, third] = pkg.istek.kapsam.kimlikler;
  const names = new Map([[first, 'Modernizasyon\uFFFF'], [second, 'Modernizasyon\uFFFF'], [third, 'Modernizasyon\uFFFF (' + first + ')']]);
  for (const task of pkg.kanitlar.filter((item) => item.tur === 'gorev' && names.has(item.proje))) {
    task.proje_adi = names.get(task.proje);
    task.baslik = 'Görev ' + task.id + '\uFFFF';
  }
  // İlk iki projenin kodla ayrıştırılmış adı üçüncünün görünen adıyla çakışır.
  const result = render('S07', { pkg: reseal(pkg), secenekler: { gorseller: 'ayrintili' } });
  const doc = xmlOf(result.parts, 'word/document.xml');
  const tables = all(doc, 'w:tbl').filter((item) => attr(child(child(item, 'w:tblPr'), 'w:tblStyle')) === 'BilginTablo');
  const completionRows = all(tables[0], 'w:tr').slice(1, -1).map((item) => paragraphText(child(item, 'w:tc')));
  assert.equal(completionRows.length, 3);
  assert.equal(new Set(completionRows).size, 3);
  assert.ok(completionRows.every((label) => label.includes('\uFFFD')));
  assert.ok(all(tables[1], 'w:t').some((item) => /^Görev E\d+\uFFFD$/u.test(item.textContent)));
});

test('belge: uzun proje kapsamı kapağa taşmaz, kaynak notunda sayısı ve kodlarıyla açıklanır', () => {
  const pkg = pkgOf('S07');
  const original = pkg.istek.kapsam.kimlikler;
  const labels = new Map(original.map((code) => [code, code.padEnd(160, 'A')]));
  const extraCodes = Array.from({ length: 25 - labels.size }, (_unused, index) => `Sentetik proje ${index + 1} `.padEnd(160, 'B'));
  pkg.istek.kapsam.kimlikler = [...labels.values(), ...extraCodes];
  for (const item of pkg.kanitlar) {
    if (Array.isArray(item.kapsam)) item.kapsam = item.kapsam.map((code) => labels.get(code) ?? code);
    if (labels.has(item.proje)) {
      item.proje = labels.get(item.proje);
      if (item.tur === 'gorev') item.proje_adi = item.proje;
    }
  }
  const note = sourceNote(render('S07', { pkg: reseal(pkg) }).parts);
  assert.match(note, /Rapor kapsamı: 25 seçili proje\. /u);
  for (const code of pkg.istek.kapsam.kimlikler) assert.ok(note.includes(code));
});

test('belge: kesit sonrası değişen görevin proje adı kullanılmaz', () => {
  const pkg = pkgOf('S07');
  const code = pkg.istek.kapsam.kimlikler.find((project) => pkg.kanitlar.some((item) => item.tur === 'gorev' && item.proje === project));
  assert.ok(code);
  for (const task of pkg.kanitlar.filter((item) => item.tur === 'gorev' && item.proje === code)) {
    task.kesit_sonrasi_degisti = true;
    task.proje_adi = 'Kesit sonrası sentetik proje adı';
  }
  const { parts } = render('S07', { pkg: reseal(pkg), secenekler: { gorseller: 'ayrintili' } });
  const document = xmlOf(parts, 'word/document.xml');
  assert.doesNotMatch(document.documentElement.textContent, /Kesit sonrası sentetik proje adı/u);
  assert.ok(sourceNote(parts).includes(code));
});

test('belge: plan stil sürümüne bağlıdır ve hazırlık zamanı türden bağımsızdır', () => {
  const pkg = pkgOf('S01');
  const oldStyle = { ...style, surum: '1.1.0' };
  const plan = buildReportSectionPlan(pkg, oldStyle);
  const draft = draftFor(pkg, plan);
  assert.throws(() => renderExecutiveReportDocx({ template, style, evidencePackage: pkg, plan, draft, kunye: KUNYE }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.DRAFT && error.reason === 'plan_stil_surumu');
  for (const value of ['0001-01-01T00:00:00Z', '9999-12-31T23:59:00Z']) {
    const asDate = render('S01', { kunye: { ...KUNYE, hazirlanmaAni: new Date(value) } });
    const asString = render('S01', { kunye: { ...KUNYE, hazirlanmaAni: value } });
    assert.deepEqual(asDate.buffer, asString.buffer);
  }
  for (const value of ['2026-02-29T08:00:00Z', '2026-11-09T08:00:00', '2026-11-09T24:00:00Z', '0000-12-31T23:59:00Z']) {
    assert.throws(() => render('S01', { kunye: { ...KUNYE, hazirlanmaAni: value } }),
      (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT && error.reason === 'hazirlanma_ani');
  }
});

test('belge: kapak stili kendi sınırında kalır ve logo ölçüleri doğrulanır', () => {
  const reportTemplate = patchedTemplate((entries) => {
    const name = 'word/styles.xml';
    const withoutColour = text(entries, name).replace(/<w:style [^>]*w:styleId="BilginKapakDonemi">[\s\S]*?<\/w:style>/u,
      (block) => block.replace(/<w:color w:val="[0-9A-F]{6}"\/>/u, ''));
    assert.notEqual(withoutColour, text(entries, name));
    entries.set(name, Buffer.from(withoutColour));
  });
  assert.throws(() => render('S01', { reportTemplate, secenekler: { kapak: 'acik' } }),
    (error) => error.reason === 'kapak_stili');
  const reportStyle = structuredClone(style);
  delete reportStyle.logo.yerlesim.en_buyuk_mm;
  assert.throws(() => render('S01', { reportStyle }), (error) => error.code === REPORT_DOCX_ERROR_CODES.STYLE);
  for (const genislik of [0, NaN, Infinity]) {
    assert.throws(() => render('S01', { secenekler: { kapak: 'acik' }, logolar: { acikZemin: { ...syntheticLogo(), genislik } } }),
      (error) => error.code === REPORT_DOCX_ERROR_CODES.INPUT && error.reason === 'logo_varligi');
  }
  for (const [kapak, background] of [['koyu', 'Lacivert kapak bandı'], ['acik', 'Açık kapak bandı']]) {
    const { parts } = render('S01', { secenekler: { kapak } });
    const drawing = all(xmlOf(parts, 'word/document.xml'), 'wp:docPr').find((item) => attr(item, 'id') === '1');
    assert.ok(attr(drawing, 'descr').startsWith(background));
  }
});

test('belge: kaldırılan tablonun yalnızca ilk boşluk paragrafı silinir', () => {
  const originalSpacer = '<w:p><w:pPr><w:spacing w:before="76" w:after="0"/></w:pPr></w:p>';
  const spacer = '<w:p><w:pPr><w:spacing w:before="77" w:after="0"/></w:pPr></w:p>';
  const reportTemplate = patchedTemplate((entries) => {
    const name = 'word/document.xml';
    const body = text(entries, name);
    const tableEnd = body.indexOf('</w:tbl>', body.indexOf('{{SATIR_PROJE}}'));
    const originalSpacerEnd = body.indexOf('</w:p>', tableEnd) + '</w:p>'.length;
    const originalSpacerStart = tableEnd + '</w:tbl>'.length;
    assert.match(body.slice(originalSpacerStart, originalSpacerEnd), /^<w:p><w:pPr><w:spacing /u);
    entries.set(name, Buffer.from(body.slice(0, originalSpacerStart) + originalSpacer + spacer + body.slice(originalSpacerEnd)));
  });
  const { parts } = render('S10', { reportTemplate });
  const body = text(parts, 'word/document.xml');
  assert.ok(!body.includes(originalSpacer));
  assert.ok(body.includes(spacer));
});

test('belge: şablonun dış ilişkisi reddedilir', () => {
  const externalMode = patchedTemplate((entries) => entries.set('word/_rels/footer1.xml.rels',
    Buffer.from('<r:Relationships xmlns:r="' + RELATIONSHIP_NS
      + '"><r:Relationship Id="rId1" Type="urn:ornek" Target="settings.xml" TargetMode="External"></r:Relationship></r:Relationships>')));
  assert.throws(() => render('S01', { reportTemplate: externalMode }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'dis_iliski');
});

test('belge: şablonun özel özellikleri çözümlenir ve öznitelik adları kayıpsız yazılır', () => {
  const reportStyle = structuredClone(style);
  const name = 'Sürüm & "Not"';
  reportStyle.sablon.belge_ozellikleri[name] = 'A & B';
  const property = '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="6" name="Sürüm &amp; &quot;Not&quot;">'
    + '<vt:lpwstr>A &amp; B</vt:lpwstr></property>';
  const reportTemplate = patchedTemplate((entries) => {
    const part = 'docProps/custom.xml';
    entries.set(part, Buffer.from(text(entries, part).replace('</Properties>', property + '</Properties>')));
  });
  const { parts } = render('S01', { reportTemplate, reportStyle });
  const properties = xmlOf(parts, 'docProps/custom.xml');
  const nodes = [...properties.getElementsByTagNameNS(properties.documentElement.namespaceURI, 'property')];
  assert.equal(nodes.find((node) => attr(node, 'name') === name)?.textContent, 'A & B');

  const commentedTemplate = patchedTemplate((entries) => {
    const part = 'docProps/custom.xml';
    entries.set(part, Buffer.from(text(entries, part).replace(/<property[^>]*name="BilginSablonSurumu">.*?<\/property>/u, '<!-- $& -->')));
  });
  assert.throws(() => render('S01', { reportTemplate: commentedTemplate }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'sablon_surumu');
});

test('belge: Word düzenleme öznitelikleri taşıyan şablon satırları, hücreleri ve metin parçaları kullanılır', () => {
  const reportTemplate = patchedTemplate((entries) => {
    for (const part of ['word/document.xml', 'word/header1.xml']) {
      entries.set(part, Buffer.from(text(entries, part).replace(/<w:(r|tr|tc)>/gu, '<w:$1 w:rsidR="00112233">')));
    }
  });
  const logolar = { koyuZemin: syntheticLogo(), acikZemin: syntheticLogo() };
  const secenekler = { gorseller: 'ayrintili' };
  const original = render('S07', { logolar, secenekler });
  const { parts, ozet } = render('S07', { reportTemplate, logolar, secenekler });
  assert.equal(ozet.tablolar, original.ozet.tablolar);
  assert.equal(ozet.sekiller, original.ozet.sekiller);
  assert.deepEqual(cardValues(parts), cardValues(original.parts));
  assert.doesNotMatch(text(parts, 'word/document.xml'), /\{\{[A-Z0-9_]+\}\}/u);
  const tableNumbers = all(xmlOf(parts, 'word/document.xml'), 'w:fldSimple')
    .filter((node) => attr(node, 'w:instr').includes('SEQ Tablo')).map(paragraphText);
  assert.deepEqual(tableNumbers, ['1']);
});

test('belge: gösterge tablosunun özellikleri eksikse şablon hatası döner', () => {
  const reportTemplate = patchedTemplate((entries) => {
    const part = 'word/document.xml';
    const original = text(entries, part);
    const changed = original.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/gu, (table) => table.includes('{{G1_DEGER}}')
      ? table.replace(/<w:tblPr>[\s\S]*?<\/w:tblPr>/u, '') : table);
    assert.notEqual(changed, original);
    entries.set(part, Buffer.from(changed));
  });
  assert.throws(() => render('S07', { reportTemplate }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'gosterge_kartlari');
});

test('belge: çizim ve ilişki kimlikleri ile grafik ve logo parçaları çakışmadan eklenir', () => {
  const original = renderFigure('S07', { logolar: { koyuZemin: syntheticLogo() } });
  const relPath = 'word/_rels/document.xml.rels';
  const chart = 'word/charts/chart1.xml';
  const workbook = 'word/embeddings/sekil-1-verisi.xlsx';
  const reportTemplate = patchedTemplate((entries) => {
    const document = 'word/document.xml';
    entries.set(document, Buffer.from(text(entries, document).replace(/(<wp:docPr\s+)id="1"/u, '$1id="2"')));
    const ids = readRelations(original.parts, relPath);
    const kept = ids.filter((node) => ['rIdLogoKapakPng', 'rIdSekil1'].includes(attr(node, 'Id')))
      .map((node) => `<Relationship Id="${attr(node, 'Id')}" Type="${attr(node, 'Type')}" Target="${attr(node, 'Target')}"/>`).join('');
    entries.set(relPath, Buffer.from(text(entries, relPath).replace('</Relationships>', kept + '</Relationships>')));
    for (const part of [chart, workbook, 'word/charts/_rels/chart1.xml.rels', 'word/media/logo-kapak.png', '[Content_Types].xml']) {
      entries.set(part, original.parts.get(part));
    }
  });
  const logolar = { koyuZemin: syntheticLogo(30), acikZemin: syntheticLogo() };
  const { parts } = renderFigure('S07', { reportTemplate, logolar });
  const document = xmlOf(parts, 'word/document.xml');
  const drawings = [...all(document, 'wp:docPr'), ...all(xmlOf(parts, 'word/header1.xml'), 'wp:docPr')];
  const drawingIds = drawings.map((node) => attr(node, 'id'));
  assert.equal(new Set(drawingIds).size, drawingIds.length);
  assert.ok(drawingIds.includes('2'));
  const rels = new Map(readRelations(parts, relPath).map((node) => [attr(node, 'Id'), attr(node, 'Target')]));
  assert.equal(rels.get('rIdLogoKapakPng'), 'media/logo-kapak.png');
  assert.equal(rels.get('rIdSekil1'), 'charts/chart1.xml');
  const cover = all(document, 'a:blip').find((node) => rels.get(attr(node, 'r:embed'))?.startsWith('media/logo-kapak'));
  assert.equal(rels.get(attr(cover, 'r:embed')), 'media/logo-kapak-2.png');
  const chartRef = document.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/chart', 'chart')[0];
  assert.equal(rels.get(attr(chartRef, 'r:id')), 'charts/chart2.xml');
  assert.equal(attr(readRelations(parts, 'word/charts/_rels/chart2.xml.rels')[0], 'Target'), '../embeddings/sekil-1-verisi-2.xlsx');
  assert.ok(parts.has('word/embeddings/sekil-1-verisi-2.xlsx'));
  assert.deepEqual(parts.get(chart), original.parts.get(chart));
  assert.deepEqual(parts.get(workbook), original.parts.get(workbook));
});

test('belge: grafik içerik türlerini tekil tutar ve uyumsuz türü reddeder', () => {
  const part = '[Content_Types].xml';
  const original = renderFigure('S07');
  const inheritedManifest = text(original.parts, part).replace('Extension="xlsx"', "Extension='XlSx'");
  const reportTemplate = patchedTemplate((entries) => entries.set(part, Buffer.from(inheritedManifest)));
  const { parts } = renderFigure('S07', { reportTemplate });
  const manifest = xmlOf(parts, part);
  const typeNodes = (tag) => [...manifest.getElementsByTagNameNS(manifest.documentElement.namespaceURI, tag)];
  assert.equal(typeNodes('Default').filter((node) => attr(node, 'Extension')?.toLowerCase() === 'xlsx').length, 1);
  assert.equal(typeNodes('Override').filter((node) => attr(node, 'PartName') === '/word/charts/chart1.xml').length, 1);
  const incompatible = patchedTemplate((entries) => entries.set(part,
    Buffer.from(inheritedManifest.replace('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/xml'))));
  assert.throws(() => renderFigure('S07', { reportTemplate: incompatible }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'parca_turu');

  const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const workbook = '/word/embeddings/sekil-1-verisi.xlsx';
  const withWorkbookOverride = (overrideType, extensionType) => patchedTemplate((entries) => entries.set(part,
    Buffer.from(inheritedManifest.replace(xlsx, extensionType)
      .replace('</Types>', `<Override PartName="${workbook}" ContentType="${overrideType}"/></Types>`))));
  assert.throws(() => renderFigure('S07', { reportTemplate: withWorkbookOverride('application/xml', xlsx) }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'parca_turu');
  const overridesDefault = renderFigure('S07', { reportTemplate: withWorkbookOverride(xlsx, 'application/xml') }).parts;
  assert.ok(overridesDefault.has(workbook.slice(1)));
  assert.ok(text(overridesDefault, part).includes('Extension="XlSx" ContentType="application/xml"'));
});

test('belge: grafik paketinin girdi sınırını aşması rapor boyutu hatası verir', () => {
  const sizedTemplate = (count) => patchedTemplate((entries) => {
    for (let index = entries.size; index < count; index += 1) {
      entries.set(`word/ek-parcalar/parca-${index}.xml`, Buffer.from('<part/>'));
    }
  });
  const pkg = pkgOf('S07');
  const plan = buildReportSectionPlan(pkg, FIGURE_STYLE);
  const draft = draftFor(pkg, plan);
  const renderSized = (count) => renderExecutiveReportDocx({
    template: sizedTemplate(count), style: FIGURE_STYLE, evidencePackage: pkg, plan, draft, kunye: KUNYE
  });
  assert.equal(readOoxmlPackage(renderSized(255).buffer).size, 256);
  assert.throws(() => renderSized(256), (error) => error.code === REPORT_DOCX_ERROR_CODES.TOO_LARGE);
});

test('belge: grafik için şablonun parça hiyerarşisiyle çakışmayan ad seçilir', () => {
  const childPart = 'word/charts/chart1.xml/veri.xml';
  const reportTemplate = patchedTemplate((entries) => entries.set(childPart, Buffer.from('<part/>')));
  const { parts } = renderFigure('S07', { reportTemplate });
  assert.ok(parts.has(childPart));
  assert.ok(parts.has('word/charts/chart2.xml'));
  const blocked = patchedTemplate((entries) => {
    const manifest = '[Content_Types].xml';
    entries.set('word/charts', Buffer.from('<part/>'));
    entries.set(manifest, Buffer.from(text(entries, manifest).replace('</Types>',
      '<Override PartName="/word/charts" ContentType="application/xml"/></Types>')));
  });
  assert.throws(() => renderFigure('S07', { reportTemplate: blocked }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'parca_adi');
});

test('logo: kök SVG görünüm alanı ve sabit PNG üstveri parçaları doğrulanır', () => {
  const svg = (attrs) => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" ' + attrs + '><g/></svg>');
  assert.equal(logoModule.isSafeSvgLogo(svg('width="100%" viewBox="-2,0,4.5,2e1"')), true);
  assert.equal(logoModule.isSafeSvgLogo(svg('width="10px" height="4mm"')), true);
  for (const attrs of ['', 'height="5"', 'width="auto" height="auto"', 'width="100%" height="100%"',
    'viewBox="0 0 0 10"', 'viewBox="0 0 -1 10"', 'viewBox="0 0 1"', 'height="0%"']) {
    assert.equal(logoModule.isSafeSvgLogo(svg(attrs)), false, attrs);
  }
  const root = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="a"/></defs>';
  assert.equal(logoModule.isSafeSvgLogo(Buffer.from(root + '<rect fill="url( #a )"/></svg>')), true);
  assert.equal(logoModule.isSafeSvgLogo(Buffer.from(root + '<rect fill="url(&#160;#a)"/></svg>')), false);
  assert.equal(logoModule.isSafeSvgLogo(Buffer.from(root + '<use href="&#160;#a"/></svg>')), false);

  const { readSafePngDimensions } = logoModule;
  const indexed = { colour: 3, palette: Buffer.alloc(3), imageData: deflateSync(Buffer.alloc(2)) };
  assert.deepEqual(readSafePngDimensions(syntheticPng(1, 1, { ...indexed, metadata: [['tRNS', Buffer.alloc(1)]] })),
    { genislik: 1, yukseklik: 1 });
  for (const [options, metadata] of [
    [indexed, [['tRNS', Buffer.alloc(2)]]],
    [indexed, [['tRNS', Buffer.alloc(1)], ['tRNS', Buffer.alloc(1)]]],
    [{}, [['tRNS', Buffer.alloc(2)]]],
    [{}, [['pHYs', Buffer.alloc(0)]]],
    [{}, [['gAMA', Buffer.alloc(4)]]],
    [{}, [['sRGB', Buffer.from([4])]]]
  ]) assert.equal(readSafePngDimensions(syntheticPng(1, 1, { ...options, metadata })), null);
  assert.deepEqual(readSafePngDimensions(syntheticPng(1, 1, { metadata: [['pHYs', Buffer.alloc(9)]] })),
    { genislik: 1, yukseklik: 1 });
});

test('logo: PNG piksel sınırı içinde olsa da açılmış satır baytları bütçeye tabidir', () => {
  const width = 4096;
  const readLogo = (height) => {
    const data = Buffer.alloc((width * 4 + 1) * height);
    return logoModule.readSafePngDimensions(syntheticPng(width, height, { colour: 6, imageData: deflateSync(data) }));
  };
  assert.deepEqual(readLogo(2047), { genislik: width, yukseklik: 2047 });
  assert.equal(readLogo(2048), null);
});

test('paket: tek disk, geçerli parça adı ve tam yerel aralık zorunludur', () => {
  const archive = writeOoxmlPackage([['word/a.xml', Buffer.from('<a/>')]]);
  const end = archive.length - 22;
  const centralStart = archive.readUInt32LE(end + 16);
  const disk = Buffer.from(archive);
  disk.writeUInt16LE(1, centralStart + 34);
  assert.throws(() => readOoxmlPackage(disk), (error) => error instanceof OoxmlPackageError && error.reason === 'cok_parcali');
  const filename = Buffer.from(archive);
  filename[centralStart + 46] = 0xff;
  assert.throws(() => readOoxmlPackage(filename), (error) => error instanceof OoxmlPackageError && error.reason === 'girdi_adi');
  for (const name of ['word./a.xml', 'word/a b.xml']) {
    assert.throws(() => writeOoxmlPackage([[name, Buffer.from('<a/>')]]), (error) => error.reason === 'girdi_adi');
    const invalid = Buffer.from(buildZipArchive([{ name, data: '<a/>' }]));
    assert.throws(() => readOoxmlPackage(invalid), (error) => error.reason === 'girdi_adi');
  }

  const insertByte = (prefix, data) => {
    const updated = Buffer.concat([prefix, data, archive.subarray(centralStart)]);
    updated.writeUInt32LE(centralStart + data.length, updated.length - 6);
    return updated;
  };
  const padding = insertByte(archive.subarray(0, centralStart), Buffer.alloc(1));
  assert.throws(() => readOoxmlPackage(padding), (error) => error.reason === 'yerel_aralik');
  const tail = Buffer.from(padding);
  const compressedSize = archive.readUInt32LE(18) + 1;
  tail.writeUInt32LE(compressedSize, 18);
  tail.writeUInt32LE(compressedSize, centralStart + 1 + 20);
  assert.throws(() => readOoxmlPackage(tail), (error) => error.reason === 'sikistirma');

  const record = Buffer.from([1, 0, 0, 0]);
  const withExtra = Buffer.concat([archive.subarray(0, end), record, archive.subarray(end)]);
  withExtra.writeUInt16LE(record.length, centralStart + 30);
  withExtra.writeUInt32LE(end - centralStart + record.length, end + record.length + 12);
  assert.throws(() => readOoxmlPackage(withExtra), (error) => error.reason === 'girdi_bicimi');
});

test('paket: parça adları üst ve alt parça çakışmalarını her iki sırada reddeder', () => {
  const contents = Buffer.from('<part/>');
  const names = ['word/document.xml', 'WORD/Document.xml/details.xml'];
  for (const order of [names, [...names].reverse()]) {
    assert.throws(() => writeOoxmlPackage(order.map((name) => [name, contents])), (error) => error.reason === 'girdi_adi');
    const invalid = Buffer.from(buildZipArchive(order.map((name) => ({ name, data: contents.toString() }))));
    assert.throws(() => readOoxmlPackage(invalid), (error) => error.reason === 'girdi_adi');
  }
  const siblings = ['word/document.xml', 'word/document.xml.backup/details.xml', 'word/document2.xml'];
  assert.deepEqual([...readOoxmlPackage(writeOoxmlPackage(siblings.map((name) => [name, contents]))).keys()], siblings);
});

test('paket: Deflate seçenek bitleri yalnızca Deflate girdilerinde kabul edilir', () => {
  const content = Buffer.from('örnek');
  for (const [name, method] of [['media.png', 0], ['document.xml', 8]]) {
    const archive = writeOoxmlPackage([[name, content]]);
    const centralStart = archive.readUInt32LE(archive.length - 22 + 16);
    assert.equal(archive.readUInt16LE(centralStart + 10), method);
    assert.deepEqual(readOoxmlPackage(archive).get(name), content);
    for (const flags of [0x0802, 0x0804, 0x0806]) {
      archive.writeUInt16LE(flags, 6);
      archive.writeUInt16LE(flags, centralStart + 8);
      if (method === 0) {
        assert.throws(() => readOoxmlPackage(archive), (error) => error.reason === 'girdi_bicimi');
      } else {
        assert.deepEqual(readOoxmlPackage(archive).get(name), content);
      }
    }
  }
});

test('belge: görev kanıtındaki Date nesnesi eşdeğer ISO dizgesi yerine geçemez', () => {
  const pkg = pkgOf('S07');
  const task = pkg.kanitlar.find((item) => item.tur === 'gorev' && !item.kesit_sonrasi_degisti);
  for (const field of ['hedef_bitis', 'gerceklesen_bitis']) task[field] = '2026-11-07T22:30:00.000Z';
  const secenekler = { gorseller: 'ayrintili' };
  const { plan, draft, parts } = render('S07', { pkg: reseal(pkg), secenekler });
  assert.match(text(parts, 'word/document.xml'), /08\.11\.2026/u);
  for (const field of ['hedef_bitis', 'gerceklesen_bitis']) {
    const original = task[field];
    task[field] = new Date(original);
    assert.throws(() => renderExecutiveReportDocx({ template, style, evidencePackage: pkg, plan, draft, kunye: KUNYE, secenekler }),
      (error) => error.code === REPORT_DOCX_ERROR_CODES.EVIDENCE && error.reason === 'kanit_paketi');
    task[field] = original;
  }
});

test('belge: eşdeğer Date nesnesi plan ve taslağa bağlı proje adının yerine geçemez', () => {
  const pkg = pkgOf('S07');
  const task = pkg.kanitlar.find((item) => item.tur === 'gorev' && !item.kesit_sonrasi_degisti);
  task.proje_adi = '2026-11-30T00:00:00.000Z';
  const { plan, draft, parts } = render('S07', { pkg: reseal(pkg) });
  assert.match(text(parts, 'word/document.xml'), /2026-11-30T00:00:00\.000Z/u);
  const input = { template, style, plan, draft, kunye: KUNYE };
  assert.doesNotThrow(() => renderExecutiveReportDocx({ ...input, evidencePackage: JSON.parse(JSON.stringify(pkg)) }));
  task.proje_adi = new Date(task.proje_adi);
  assert.throws(() => renderExecutiveReportDocx({ ...input, evidencePackage: pkg }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.DRAFT && error.reason === 'kanit_bagi');
});

test('kanıt özeti: saf JSON gidiş dönüşte aynı kalır ve Date nesnesi reddedilir', () => {
  const original = { z: undefined, a: '2026-11-30T00:00:00.000Z' };
  assert.equal(canonicalJson(original), canonicalJson(JSON.parse(JSON.stringify(original))));
  assert.throws(() => canonicalJson({ a: new Date(original.a) }), TypeError);
  assert.equal(canonicalJson({ deger: 3, toJSON: () => ({ deger: 4 }) }), '{"deger":3}');
});

test('belge: gösterge kartlarından sonraya taşınan öne çıkan tespit şablonu reddedilir', () => {
  const reportTemplate = patchedTemplate((entries) => {
    const part = 'word/document.xml';
    const document = xmlOf(entries, part);
    const body = all(document, 'w:body')[0];
    const blocks = Array.from(body.children);
    const cards = blocks.find((block) => block.textContent.includes('{{G1_DEGER}}'));
    const highlight = blocks.find((block) => block.textContent.includes('{{ONE_CIKAN_TESPIT}}'));
    assert.ok(blocks.indexOf(highlight) < blocks.indexOf(cards));
    body.insertBefore(highlight, cards.nextSibling);
    entries.set(part, Buffer.from(serializeDocxXml(document)));
  });
  assert.throws(() => render('S07', { reportTemplate }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'yer_tutucular');
});

test('belge: kod yerine geçen proje adı görünmez seçici yüzünden kapakta yinelenmez', () => {
  for (const [code, suffix] of [['Güvenlik ⚠', ''], ['P-A', ' (P-A)']]) {
    const pkg = pkgOf('S10');
    const [old] = pkg.istek.kapsam.kimlikler;
    pkg.istek.kapsam = { tur: 'proje', kimlikler: [code] };
    for (const item of pkg.kanitlar) {
      if (item.kapsam) item.kapsam = [code];
      if (item.proje === old) {
        item.proje = code;
        item.proje_adi = 'Güvenlik ⚠️';
      }
    }
    const { parts } = render('S10', { pkg: reseal(pkg) });
    assert.ok(text(parts, 'word/document.xml').includes('Güvenlik ⚠️' + suffix + ' Projesi'));
  }
});

test('kart şablonunda isteğe bağlı özellikler, ad alanı, stil boşlukları ve kapalı kenarlıklar korunur', () => {
  for (const [variant, width] of [['eksik', 2076], ['önek', 1976], ['ilk satır', 1896], ['ilk satır tablosu', 1896], ['hücre kalıtımı', 1896], ['kısmi kalıtım', 1776], ['stil', 1860], ['kalıtım', 1860], ['ad alanı', 1860], ['kenarlık', 1956]]) {
    const reportTemplate = patchedTemplate((entries) => {
      const name = 'word/document.xml';
      const xml = text(entries, name);
      const start = xml.lastIndexOf('<w:tbl>', xml.indexOf('{{G1_DEGER}}'));
      const end = xml.indexOf('</w:tbl>', start);
      let table = xml.slice(start, end);
      if (variant === 'eksik') table = table.replaceAll(/<w:tcPr>[\s\S]*?<\/w:tcPr>/gu, '');
      if (variant === 'önek') table = table.replaceAll(/w:(tcPr|tcW|tblW)\b/gu, 'q:$1');
      if (variant.startsWith('ilk satır')) {
        const [prop, margin] = variant === 'ilk satır' ? ['tcPr', 'tcMar'] : ['tblPr', 'tblCellMar'];
        table = table.replace('w:firstRow="0"', 'w:firstRow="1"');
        entries.set('word/styles.xml', Buffer.from(text(entries, 'word/styles.xml').replace('</w:styles>',
          `<w:style w:type="table" w:styleId="Kart"><w:tblStylePr w:type="firstRow"><w:${prop}><w:${margin}>`
          + `<w:left w:w="100"/><w:right w:w="80"/></w:${margin}></w:${prop}></w:tblStylePr></w:style></w:styles>`)));
      }
      if (['kalıtım', 'ad alanı'].includes(variant)) {
        const base = variant === 'kalıtım' ? '<w:basedOn w:val="TableNormal"/>' :
          '<w:tblPr><w:tblCellMar><q:start q:w="108"/><q:end q:w="108"/></w:tblCellMar></w:tblPr>';
        entries.set('word/styles.xml', Buffer.from(text(entries, 'word/styles.xml')
          .replace('<w:styles ', '<w:styles xmlns:q="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ')
          .replace('</w:styles>', '<w:style w:type="table" w:styleId="Kart">' + base + '</w:style></w:styles>')));
      }
      if (['hücre kalıtımı', 'kısmi kalıtım'].includes(variant)) {
        table = table.replace('w:firstRow="0"', 'w:firstRow="1"');
        const endSide = variant === 'kısmi kalıtım' ? '' : '<w:end w:w="80"/>';
        entries.set('word/styles.xml', Buffer.from(text(entries, 'word/styles.xml').replace('</w:styles>',
          '<w:style w:type="table" w:styleId="Kart"><w:basedOn w:val="Temel"/><w:tblStylePr w:type="firstRow">'
          + '<w:tblPr><w:tblCellMar><w:left w:w="200"/><w:right w:w="200"/></w:tblCellMar></w:tblPr></w:tblStylePr></w:style>'
          + '<w:style w:type="table" w:styleId="Temel"><w:tblStylePr w:type="firstRow"><w:tcPr><w:tcMar>'
          + '<w:start w:w="100"/>' + endSide + '</w:tcMar></w:tcPr></w:tblStylePr></w:style></w:styles>')));
      }
      if (['stil', 'kalıtım', 'ad alanı', 'hücre kalıtımı', 'kısmi kalıtım', 'ilk satır', 'ilk satır tablosu'].includes(variant)) table = table.replace('<w:tblPr>', '<w:tblPr><w:tblStyle w:val="' + (variant === 'stil' ? 'TableNormal' : 'Kart') + '"/>')
        .replaceAll(/<w:(tcMar|tblCellMar)>[\s\S]*?<\/w:\1>/gu, '');
      if (variant === 'kenarlık') table = table.replaceAll('<w:tcMar>', '<w:tcBorders><w:left w:val="single" w:sz="8"/><w:right w:val="none" w:sz="8"/></w:tcBorders><w:tcMar>');
      const prefix = xml.slice(0, start).replace('<w:document ', '<w:document xmlns:q="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ');
      entries.set(name, Buffer.from(prefix + table + xml.slice(end)));
    });
    validateExecutiveReportTemplate(reportTemplate, style);
    const { parts } = render('S07', { reportTemplate });
    const xml = text(parts, 'word/document.xml');
    assert.ok(xml.includes(`<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/>`), variant);
    assert.doesNotMatch(xml, /<q:tblW|<q:tcW w:w="(?!240")/u);
    xmlOf(parts, 'word/document.xml');
  }
});

test('atlanan şeklin iç bağlantısı metin olarak kalır, şekil çizildiğinde bağlantı korunur', () => {
  const reportTemplate = patchedTemplate((entries) => {
    const name = 'word/document.xml';
    let xml = text(entries, name);
    const caption = xml.indexOf('{{SEKIL_1_BASLIGI}}');
    const end = xml.indexOf('</w:p>', caption);
    xml = xml.slice(0, end) + '<w:bookmarkStart w:id="750" w:name="TerminSekli"/><w:bookmarkEnd w:id="750"/>' + xml.slice(end);
    const at = xml.indexOf('</w:p>', xml.indexOf('{{G1_DEGER}}'));
    for (const part of ['word/header1.xml', 'word/footer1.xml', 'word/header2.xml', 'word/footer2.xml']) {
      entries.set(part, Buffer.from(text(entries, part).replace('</w:p>', '<w:fldSimple w:instr=" PAGEREF terminSEKLI "><w:r><w:t>Eski üst</w:t></w:r></w:fldSimple>'
        + '<w:hyperlink w:anchor="TerminSekli" xmlns:m="http://schemas.openxmlformats.org/markup-compatibility/2006"'
        + ' xmlns:ext="urn:ext" xmlns:ek="urn:ek" xmlns:bos="urn:bos" xmlns:zor="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        + '<w:r m:Ignorable="ext ek" m:MustUnderstand="zor">'
        + '<w:t m:ProcessContent="ext:metin" m:PreserveElements="ek:*" m:PreserveAttributes="ext:ad">Düz yazı</w:t></w:r></w:hyperlink>'
        + '<w:hyperlink w:anchor="TerminSekli" xmlns:m="http://schemas.openxmlformats.org/markup-compatibility/2006"'
        + ' xmlns:x="urn:dis" m:Ignorable="x" m:ProcessContent="x:icerik" m:PreserveElements="x:*" m:PreserveAttributes="x:ad" m:MustUnderstand="w">'
        + '<x:icerik><w:r xmlns:x="urn:ic"><w:t>Kapsam</w:t></w:r></x:icerik>'
        + '<w:r xmlns:x="urn:ic" m:Ignorable="x"><w:t>Çakışma</w:t></w:r></w:hyperlink>'
        + '<w:fldSimple w:instr=" PAGE "><w:r><w:t>Sayfa</w:t></w:r></w:fldSimple></w:p>')));
    }
    entries.set(name, Buffer.from(xml.slice(0, at) + '<w:hyperlink w:anchor="TerminSekli" xmlns:gereksiz="urn:bos" xmlns:q="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><q:r><q:t>Termin görünümü</q:t></q:r></w:hyperlink>'
      + '<w:hyperlink w:anchor="TerminSekli" xmlns:m="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="urn:secim">'
      + '<m:AlternateContent><m:Choice Requires="w14"><w:r><w:t>Seçim</w:t></w:r></m:Choice></m:AlternateContent></w:hyperlink>'
      + '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText> HYPERLINK \\l "TerminSekli" </w:instrText><w:fldChar w:fldCharType="separate"/></w:r>'
      + '<w:r><w:t>Sabit önce</w:t><w:fldChar w:fldCharType="begin"/><w:instrText> PAGEREF TerminSekli </w:instrText></w:r>'
      + '<w:r><w:fldChar w:fldCharType="separate"/><w:t>Eski iç sayfa</w:t><w:fldChar w:fldCharType="end"/></w:r>'
      + '<w:r><w:t>Sabit sonra</w:t><w:fldChar w:fldCharType="end"/></w:r>'
      + '<w:fldSimple w:instr=" PAGEREF TerminSekli "><w:bookmarkStart w:id="751" w:name="Kalan"/><w:r><w:t>Eski sayfa</w:t></w:r></w:fldSimple>'
      + '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText> PAGE</w:instrText></w:r>'
      + '<w:r><w:instrText>REF "TerminSekli" \\h </w:instrText><w:fldChar w:fldCharType="separate"/></w:r>'
      + '<w:fldSimple w:instr=" REF Kalan "><w:r><w:t>İç sonuç</w:t></w:r></w:fldSimple>'
      + '<w:r><w:t>Eski sonuç</w:t></w:r><w:bookmarkEnd w:id="751"/><w:r><w:fldChar w:fldCharType="end"/><w:t>Kalıcı</w:t></w:r>'
      + '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText> REF TerminSekli </w:instrText><w:fldChar w:fldCharType="end"/></w:r>'
      + '<w:fldSimple w:instr=" terminsekli "><w:r><w:t>Örtük sonuç</w:t></w:r></w:fldSimple>'
      + '<w:fldSimple w:instr=" HYPERLINK \\l &quot;TerminSekli&quot; "><w:r><w:t>Bağlantı metni</w:t></w:r></w:fldSimple>'
      + '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText><![CDATA[PAGEREF TerminSekli]]></w:instrText>'
      + '<w:fldChar w:fldCharType="separate"/><w:t>Eski alan</w:t><w:fldChar w:fldCharType="end"/></w:r>'
      + '<w:fldSimple w:instr=" REF TerminSekli2 "><w:r><w:t>Başka</w:t></w:r></w:fldSimple>' + xml.slice(at)));
  });
  validateExecutiveReportTemplate(reportTemplate, style);
  const xml = text(render('S07', { reportTemplate }).parts, 'word/document.xml');
  assert.doesNotMatch(xml, /TerminSekli(?!2)|Eski iç sayfa|Eski sayfa|Eski sonuç|Örtük sonuç|Eski alan|İç sonuç|REF Kalan|urn:bos/iu);
  assert.match(xml, /Bağlantı metni/u);
  assert.match(xml, /Sabit önce[\s\S]*Sabit sonra/u);
  assert.match(xml, /<m:Choice [^>]*xmlns:w14="urn:secim"[^>]*Requires="w14"/u);
  for (const part of ['word/header1.xml', 'word/footer1.xml', 'word/header2.xml', 'word/footer2.xml']) {
    const retained = text(render('S07', { reportTemplate }).parts, part);
    assert.match(retained, /Sayfa/u);
    const runs = all(parseDocxXml(retained, part), 'w:r');
    const run = runs.find((item) => item.textContent === 'Düz yazı');
    const child = runs.find((item) => item.textContent === 'Kapsam');
    const sibling = runs.find((item) => item.textContent === 'Çakışma');
    assert.deepEqual(sibling.getAttribute('m:Ignorable').split(' ').map((key) => sibling.lookupNamespaceURI(key)), ['urn:ic', 'urn:dis']);
    assert.equal(sibling.lookupNamespaceURI(sibling.getAttribute('m:ProcessContent').split(':')[0]), 'urn:dis');
    const scope = child.parentNode;
    assert.equal(scope.localName, 'icerik');
    assert.equal(child.lookupNamespaceURI('x'), 'urn:ic');
    assert.equal(scope.lookupNamespaceURI('x'), 'urn:dis');
    assert.equal(scope.getAttribute('m:Ignorable'), 'x');
    assert.equal(scope.getAttribute('m:MustUnderstand'), 'w');
    assert.equal(scope.getAttribute('m:ProcessContent'), 'x:icerik');
    assert.equal(scope.getAttribute('m:PreserveElements'), 'x:*');
    assert.equal(scope.getAttribute('m:PreserveAttributes'), 'x:ad');
    assert.equal(run.lookupNamespaceURI('ext'), 'urn:ext');
    assert.equal(run.lookupNamespaceURI('ek'), 'urn:ek');
    assert.equal(run.lookupNamespaceURI('zor'), run.namespaceURI);
    assert.doesNotMatch(retained, /urn:bos/u);
    assert.doesNotMatch(retained, /terminsekli|Eski üst/iu);
    assert.match(text(renderFigure('S07', { reportTemplate }).parts, part), /Eski üst/u);
  }
  assert.match(xml, /Kalıcı/u);
  assert.match(xml, /w:name="Kalan"/u);
  assert.match(xml, /w:bookmarkEnd w:id="751"/u);
  assert.match(text(renderFigure('S07', { reportTemplate }).parts, 'word/document.xml'), /Eski sonuç/u);
  assert.match(xml, /REF TerminSekli2/u);
  assert.match(text(renderFigure('S07', { reportTemplate }).parts, 'word/document.xml'), /PAGEREF TerminSekli/u);
  assert.match(xml, /Termin görünümü/u);
  assert.match(text(renderFigure('S07', { reportTemplate }).parts, 'word/document.xml'), /w:anchor="TerminSekli"/u);
});

test('atlanan şekille aynı adı taşıyan yerleşik Word komutları alt bilgide kalır', () => {
  for (const command of ['PAGE', 'NUMPAGES']) {
    const reportTemplate = patchedTemplate((entries) => {
      const xml = text(entries, 'word/document.xml');
      const at = xml.indexOf('</w:p>', xml.indexOf('{{SEKIL_1_BASLIGI}}'));
      entries.set('word/document.xml', Buffer.from(xml.slice(0, at)
        + '<w:bookmarkStart w:id="750" w:name="' + command + '"/><w:bookmarkEnd w:id="750"/>' + xml.slice(at)));
      entries.set('word/footer1.xml', Buffer.from(text(entries, 'word/footer1.xml').replace('</w:p>',
        '<w:fldSimple w:instr=" REF ' + command + ' "><w:r><w:t>Eski alan</w:t></w:r></w:fldSimple></w:p>')));
    });
    const footer = text(render('S07', { reportTemplate }).parts, 'word/footer1.xml');
    assert.match(footer, /\bPAGE\b/u);
    assert.match(footer, /\bNUMPAGES\b/u);
    assert.doesNotMatch(footer, /Eski alan/u);
  }
});

function referenceTemplate(change) {
  return patchedTemplate((entries) => {
    const name = 'word/document.xml';
    const xml = text(entries, name);
    const at = xml.indexOf('</w:p>', xml.indexOf('{{SEKIL_1_BASLIGI}}'));
    entries.set(name, Buffer.from(xml.slice(0, at) + '<w:bookmarkStart w:id="750" w:name="Sekil"/><w:bookmarkEnd w:id="750"/>' + xml.slice(at)));
    change(entries);
  });
}

test('bağlantıdan yüz kısa metne aktarılan uyumluluk kuralı korunur, parça sınırını aşan genişleme reddedilir', () => {
  const header = 'word/header2.xml';
  const make = (uri) => referenceTemplate((entries) => {
    entries.set(header, Buffer.from(text(entries, header).replace('</w:p>',
      '<w:hyperlink w:anchor="Sekil" xmlns:m="http://schemas.openxmlformats.org/markup-compatibility/2006"'
      + ' xmlns:ext="' + uri + '" m:Ignorable="ext"><w:hyperlink w:anchor="Sekil">'
      + '<w:r><w:t>Ş</w:t></w:r>'.repeat(100) + '</w:hyperlink></w:hyperlink></w:p>')));
  });
  const { parts } = render('S07', { reportTemplate: make('urn:ek&amp;ad') });
  const runs = all(xmlOf(parts, header), 'w:r').filter((run) => run.textContent === 'Ş');
  assert.equal(runs.length, 100);
  for (const run of runs) assert.equal(run.lookupNamespaceURI(run.getAttribute('m:Ignorable')), 'urn:ek&ad');
  assert.throws(() => render('S07', { reportTemplate: make('urn:' + 'ş'.repeat(45000)) }),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'yer_isareti');
});

test('gövde, dipnot, sonnot ve yorumlarda yalnız atlanan yer işaretinin başvuruları kaldırılır', () => {
  const stories = ['footnotes', 'endnotes', 'comments'];
  const reportTemplate = referenceTemplate((entries) => {
    const body = 'word/document.xml';
    const xml = text(entries, body);
    const at = xml.indexOf('</w:p>', xml.indexOf('{{G1_DEGER}}'));
    entries.set(body, Buffer.from(xml.slice(0, at) + '<w:bookmarkStart w:id="751" w:name="Kalan"/><w:bookmarkEnd w:id="751"/>'
      + '<w:fldSimple w:instr=" NOTEREF Sekil "><w:r><w:t>Eski not</w:t></w:r></w:fldSimple>' + xml.slice(at)));
    for (const kind of stories) {
      const rel = 'word/_rels/document.xml.rels';
      const part = 'word/' + kind + '.xml';
      const tag = kind.slice(0, -1);
      entries.set(rel, Buffer.from(text(entries, rel).replace('</Relationships>',
        '<Relationship Id="rId' + kind + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + kind
        + '" Target="' + kind + '.xml"/></Relationships>')));
      entries.set('[Content_Types].xml', Buffer.from(text(entries, '[Content_Types].xml').replace('</Types>',
        '<Override PartName="/' + part + '" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' + kind + '+xml"/></Types>')));
      entries.set(part, Buffer.from('<w:' + kind + ' xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:' + tag + ' w:id="1"><w:p>'
        + '<w:fldSimple w:instr=" PAGEREF Sekil "><w:r><w:t>Eski sayfa</w:t></w:r></w:fldSimple>'
        + '<w:hyperlink w:anchor="Sekil"><w:r><w:rPr><w:b/></w:rPr><w:t>Bağlantı</w:t></w:r></w:hyperlink>'
        + '<w:fldSimple w:instr=" NOTEREF Kalan "/><w:fldSimple w:instr=" NUMPAGES "/></w:p></w:' + tag + '></w:' + kind + '>'));
    }
  });
  const omitted = render('S07', { reportTemplate }).parts;
  const kept = renderFigure('S07', { reportTemplate }).parts;
  assert.doesNotMatch(text(omitted, 'word/document.xml'), /NOTEREF Sekil|Eski not/u);
  assert.match(text(kept, 'word/document.xml'), /NOTEREF Sekil/u);
  for (const kind of stories) {
    const name = 'word/' + kind + '.xml';
    xmlOf(omitted, name);
    assert.doesNotMatch(text(omitted, name), /Sekil|Eski sayfa/u);
    assert.match(text(omitted, name), /<w:b\/>.*Bağlantı.*NOTEREF Kalan.*NUMPAGES/u);
    assert.match(text(kept, name), /PAGEREF Sekil.*w:anchor="Sekil"/u);
  }
});

test('sınırdaki üst bilgide iç içe alan ve bağlantıların yalnız kalan UTF-8 baytları sayılır', () => {
  const header = 'word/header2.xml';
  const limit = 8 * 1024 * 1024;
  const make = (count) => referenceTemplate((entries) => {
    const run = '<w:r><w:t>Şığ</w:t></w:r>';
    const uri = 'urn:ş&amp;' + 'ğ'.repeat(180);
    const link = '<w:hyperlink w:anchor="Sekil" xmlns:m="http://schemas.openxmlformats.org/markup-compatibility/2006"'
      + ' xmlns:e="' + uri + '" m:Ignorable="e"><w:hyperlink w:anchor="Sekil">' + run.repeat(count) + '</w:hyperlink></w:hyperlink>';
    const field = '<w:fldSimple w:instr=" REF Sekil "><w:fldSimple w:instr=" PAGEREF Sekil ">' + run + '</w:fldSimple></w:fldSimple>';
    const xml = text(entries, header).replace('</w:p>', field + link + '<w:hyperlink w:anchor="Kalan">' + run + '</w:hyperlink></w:p>');
    entries.set(header, Buffer.from(xml.replace('</w:p>', ' '.repeat(limit - Buffer.byteLength(xml)) + '</w:p>')));
    assert.equal(entries.get(header).length, limit);
  });
  const { pkg, plan, draft } = render('S07');
  const produce = (count) => renderExecutiveReportDocx({ template: make(count), style, evidencePackage: pkg, plan, draft, kunye: KUNYE });
  const parts = readOoxmlPackage(produce(1).buffer);
  assert.ok(parts.get(header).length < limit);
  assert.doesNotMatch(text(parts, header), /Sekil/u);
  assert.match(text(parts, header), /xmlns:e="urn:ş&amp;ğ/u);
  assert.match(text(parts, header), /w:anchor="Kalan"/u);
  assert.throws(() => produce(2),
    (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE && error.reason === 'yer_isareti');
});

test('şablon denetimi alt başlıkla birlikte silinen başlığı ve eksik ek grup stilini reddeder', () => {
  const shared = patchedTemplate((entries) => {
    const name = 'word/document.xml';
    const xml = text(entries, name);
    const start = xml.lastIndexOf('<w:r>', xml.indexOf('{{RAPOR_ALT_BASLIGI}}'));
    const end = xml.indexOf('</w:r>', xml.indexOf('{{RAPOR_ALT_BASLIGI}}')) + 6;
    const at = xml.indexOf('</w:p>', xml.indexOf('{{RAPOR_BASLIGI}}'));
    assert.ok(at > 0 && start > at && end > start);
    entries.set(name, Buffer.from(xml.slice(0, at) + xml.slice(start, end) + xml.slice(at, start) + xml.slice(end)));
  });
  const missing = patchedTemplate((entries) => {
    const name = 'word/styles.xml';
    entries.set(name, Buffer.from(text(entries, name).replace('w:styleId="BilginTabloGrubu"', 'w:styleId="FarkliGrup"')));
  });
  for (const invalid of [shared, missing]) {
    assert.throws(() => validateExecutiveReportTemplate(invalid, style), (error) => error.code === REPORT_DOCX_ERROR_CODES.TEMPLATE);
  }
});

test('yer tutucusuz son kaynak notu taşıyan şablon da değişen kayıt uyarısını notun önüne yazar', () => {
  const legacyStyle = { ...style, yapi: { ...style.yapi, bolumler: style.yapi.bolumler.filter(({ kimlik }) => kimlik !== 'kaynak_ve_yontem') } };
  const reportTemplate = patchedTemplate((entries) => {
    const xml = entries.get('word/document.xml').toString('utf8');
    const slot = xml.indexOf('{{KAYNAK_VE_YONTEM_NOTU}}');
    const start = xml.lastIndexOf('<w:p>', slot);
    const end = xml.indexOf('</w:p>', slot) + '</w:p>'.length;
    const note = xml.slice(start, end).replace('{{KAYNAK_VE_YONTEM_NOTU}}', 'Bu rapor kurumsal kayıtlara dayanır.');
    const rest = xml.slice(0, start) + xml.slice(end);
    const section = rest.lastIndexOf('<w:sectPr');
    entries.set('word/document.xml', Buffer.from(rest.slice(0, section) + note + rest.slice(rest.indexOf('</w:sectPr>', section) + '</w:sectPr>'.length)));
  });
  for (const [kayitlarDegisti, sentence] of [[true, 'bu andan sonra değişmiştir'], [null, 'karşılaştırma tamamlanamadı'], [false, null]]) {
    const { parts } = render('S07', { reportStyle: legacyStyle, reportTemplate, secenekler: { kayitlarDegisti } });
    const paragraphs = all(xmlOf(parts, 'word/document.xml'), 'w:p');
    const at = paragraphs.findIndex((item) => paragraphStyle(item) === 'BilginKaynakNotu');
    assert.ok(paragraphText(paragraphs[at]).endsWith('Bu rapor kurumsal kayıtlara dayanır.'));
    const before = paragraphText(paragraphs[at - 1]);
    if (sentence) assert.ok(before.includes('verileriyle yazılmıştır') && before.includes(sentence), before);
    else assert.ok(!before.includes('verileriyle yazılmıştır'), before);
  }
});
