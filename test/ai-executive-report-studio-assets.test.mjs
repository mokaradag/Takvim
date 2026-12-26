import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
const { validateExecutiveReportTemplate } = await import('../src/server/ai/report/reportDocx.js');
const { load: loadYaml } = await import('js-yaml');
const { loadStudioAssets, loadStudioStyle, resetStudioAssetsForTests, StudioAssetError } = await import('../src/server/ai/report/reportStudioAssets.js');

test('Word yüklenirken okunan başlıklar şablon hatasından sonra yeniden okunur', async (t) => {
  const folder = path.join('config', 'ai');
  const name = 'bilgin_rapor_stili.yaml';
  const original = await readFile(path.join(folder, name), 'utf8');
  const root = await mkdtemp(path.join(tmpdir(), 'bilgin-stil-yenileme-'));
  const stylePath = path.join(root, folder, name);
  const readStarted = Promise.withResolvers();
  const finishRead = Promise.withResolvers();
  const open = fs.open;
  const mocked = t.mock.method(fs, 'open', async (file, ...args) => {
    if (String(file).endsWith('.docx')) {
      readStarted.resolve();
      await finishRead.promise;
    }
    return open(file, ...args);
  });
  syncBuiltinESMExports();
  t.mock.method(process, 'cwd', () => root);
  t.after(async () => {
    finishRead.resolve();
    mocked.mock.restore();
    syncBuiltinESMExports();
    resetStudioAssetsForTests();
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(path.join(root, folder), { recursive: true });
  await writeFile(stylePath, original);
  const failedPair = assert.rejects(loadStudioAssets(), { reason: 'sablon' });
  await readStarted.promise;
  const stale = await loadStudioStyle();
  const repaired = original.replace('Yetkin', 'Kurumsal');
  assert.notEqual(repaired, original);
  await writeFile(stylePath, repaired);
  finishRead.resolve();
  await failedPair;
  assert.notDeepEqual(await loadStudioStyle(), stale);
  assert.match(JSON.stringify(await loadStudioStyle()), /Kurumsal/u);
});

test('stüdyo varlıkları: normal dosya ve ağaç yapılı stil gerekir, başarısız yükleme yeniden denenebilir', async (t) => {
  const folder = 'config/ai';
  const styleName = 'bilgin_rapor_stili.yaml';
  const templateName = 'bilgin_kurumsal_rapor_sablonu.docx';
  const [style, template] = await Promise.all([
    readFile(path.join(folder, styleName), 'utf8'), readFile(path.join(folder, templateName))
  ]);
  const root = await mkdtemp(path.join(tmpdir(), 'studyo-varliklari-'));
  t.after(async () => {
    resetStudioAssetsForTests();
    await rm(root, { recursive: true, force: true });
  });
  t.mock.method(process, 'cwd', () => root);
  const stylePath = path.join(root, folder, styleName);
  const templatePath = path.join(root, folder, templateName);
  await mkdir(templatePath, { recursive: true });
  await writeFile(stylePath, 'gecersiz: true\n');
  const invalid = loadStudioStyle();
  assert.equal(loadStudioStyle(), invalid);
  await assert.rejects(invalid, { reason: 'stil' });
  await writeFile(stylePath, style);
  const pending = loadStudioStyle();
  assert.equal(loadStudioStyle(), pending);
  const [first, second] = await Promise.all([pending, loadStudioStyle()]);
  assert.equal(first, second);
  assert.equal(await loadStudioStyle(), first);
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');
  assert.notEqual(await loadStudioStyle(), first);

  await rm(templatePath, { recursive: true });
  await writeFile(templatePath, template);
  await writeFile(stylePath, `${style.trimEnd()}\nek_bilgi: &bilgi {deger: örnek}\nek_bilgi_kopyasi: *bilgi\n`);
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'stil');

  const toneStart = style.indexOf('ton: "Yetkin') + 'ton: "'.length;
  assert.ok(toneStart >= 'ton: "'.length);
  await writeFile(stylePath, Buffer.concat([Buffer.from(style.slice(0, toneStart)), Buffer.from([0xff]), Buffer.from(style.slice(toneStart + 1))]));
  await assert.rejects(loadStudioAssets(), { name: 'StudioAssetError', reason: 'stil' });
  const chartStyle = style.replace('acik_gorev_termin_dagilimi', 'bilinmeyen_olcu');
  assert.notEqual(chartStyle, style);
  await writeFile(stylePath, chartStyle);
  await assert.rejects(loadStudioAssets(), { name: 'StudioAssetError', reason: 'stil' });

  await writeFile(stylePath, style);
  const styleModel = loadYaml(style);
  const repacked = writeOoxmlPackage([...readZipEntries(template)]);
  assert.doesNotThrow(() => validateExecutiveReportTemplate(repacked, styleModel));
  const signed = readZipEntries(template);
  const numbering = signed.get('word/numbering.xml').toString('utf8');
  signed.set('word/numbering.xml', Buffer.from(numbering.replace(/w:numId="3"/u, 'w:numId="+3"')));
  assert.doesNotThrow(() => validateExecutiveReportTemplate(writeOoxmlPackage([...signed]), styleModel));
  const broken = readZipEntries(template);
  broken.set('[Content_Types].xml', Buffer.from('<Other/>'));
  await writeFile(templatePath, writeOoxmlPackage([...broken]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  const missingCaption = readZipEntries(template);
  const documentXml = missingCaption.get('word/document.xml').toString('utf8');
  assert.ok(documentXml.includes('{{TABLO_1_BASLIGI}}'));
  missingCaption.set('word/document.xml', Buffer.from(documentXml.replaceAll('{{TABLO_1_BASLIGI}}', 'Tablo')));
  await writeFile(templatePath, writeOoxmlPackage([...missingCaption]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  const missingCardSpacer = readZipEntries(template);
  const cardSpacer = '<w:tc><w:tcPr><w:tcW w:w="240" w:type="dxa"/><w:tcBorders><w:left w:val="single" w:sz="6" w:space="0" w:color="CCD6E7"/></w:tcBorders></w:tcPr><w:p></w:p></w:tc>';
  assert.ok(documentXml.includes(cardSpacer));
  missingCardSpacer.set('word/document.xml', Buffer.from(documentXml.replaceAll(cardSpacer, '')));
  await writeFile(templatePath, writeOoxmlPackage([...missingCardSpacer]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  const missingNumbering = readZipEntries(template);
  assert.ok(missingNumbering.delete('word/numbering.xml'));
  await writeFile(templatePath, writeOoxmlPackage([...missingNumbering]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  for (const [part, before, after] of [
    ['word/header1.xml', '{{DONEM}}', 'Dönem'],
    ['word/header1.xml', /<w:r><w:rPr><w:color w:val="595959"\/><\/w:rPr><w:t xml:space="preserve">\{\{DONEM\}\}<\/w:t><\/w:r>/u, '<!-- {{DONEM}} -->'],
    ['word/document.xml', '<w:r><w:t xml:space="preserve">{{KURUM_LOGOSU}}</w:t></w:r>', '<!-- {{KURUM_LOGOSU}} -->'],
    ['word/document.xml', '<w:r><w:t xml:space="preserve">{{SEKIL_1}}</w:t></w:r>', '<!-- {{SEKIL_1}} -->'],
    ['word/document.xml', '<w:r><w:t xml:space="preserve">{{SEKIL_1}}</w:t></w:r>',
      '<!-- <w:r><w:t>{{SEKIL_1}}</w:t></w:r> --><w:r><w:t>Yer tutucu yok</w:t></w:r>'],
    ['word/document.xml', /\{\{BIRIM\}\}([\s\S]*?)\{\{HAZIRLAYAN\}\}/u, '{{BIRIM}}{{HAZIRLAYAN}}$1'],
    ['word/document.xml', /Dönemde Tamamlanan([\s\S]*?)Veri Kapsamı/u, 'Veri Kapsamı$1Dönemde Tamamlanan'],
    ['word/styles.xml', /(<w:style\b[^>]*w:styleId="BilginListeMaddesi"[^>]*>[\s\S]*?<w:numId w:val=")2"/u, '$10"'],
    ['word/document.xml', /(<w:p><w:pPr><w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Riskler, Engeller ve Bağımlılıklar<\/w:t><\/w:r><\/w:p>)(\s*<w:p><w:pPr><w:pStyle w:val="BilginGovde"\/><\/w:pPr><w:r><w:t xml:space="preserve">\{\{RISKLER\}\}<\/w:t><\/w:r><\/w:p>)/u, '$2$1'],
    ['word/numbering.xml', '<w:numFmt w:val="decimal"/>', '<w:numFmt w:val="upperRoman"/>'],
    ['word/numbering.xml', '<w:lvlText w:val="%1."/>', '<w:lvlText w:val="■"/>'],
    ['word/styles.xml', /<w:style\b[^>]*w:styleId="Heading2"[^>]*>[\s\S]*?<\/w:style>/u, ''],
    ['word/document.xml', /<wp:anchor(?=[\s>])[^>]*>[\s\S]*?<\/wp:anchor>/u, ''],
    ['word/_rels/document.xml.rels', /<Relationship\b[^>]*Type="[^"]*\/numbering"[^>]*\/>/u, '']
  ]) {
    const entries = readZipEntries(template);
    const source = entries.get(part).toString('utf8');
    const modified = source.replace(before, after);
    assert.notEqual(source, modified, part);
    entries.set(part, Buffer.from(modified));
    await writeFile(templatePath, writeOoxmlPackage([...entries]));
    await assert.rejects(loadStudioAssets(), { name: 'StudioAssetError', reason: 'sablon' }, part);
  }

  await writeFile(templatePath, template);
  assert.ok(style.includes('BilginKapakBasligi: ana_lacivert'));
  await writeFile(stylePath, style.replace('BilginKapakBasligi: ana_lacivert', 'BilinmeyenKapakStili: ana_lacivert'));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  await writeFile(stylePath, style);
  const assets = await loadStudioAssets();
  assert.equal(await loadStudioStyle(), assets.style);
  assert.deepEqual(assets.template, template);
  assert.ok(Object.isFrozen(assets.style));
});

test('Stil dosyasının kapatma hatasında kapsam ve model seçenekleri kalır', async (t) => {
  const { withStudioStack } = await import('./helpers/executiveStudioHarness.mjs');
  const { loadStudioOptions } = await import('../src/server/ai/report/reportStudioService.js');
  const open = fs.open;
  const mocked = t.mock.method(fs, 'open', async (...args) => {
    const file = await open(...args);
    if (String(args[0]).endsWith('bilgin_rapor_stili.yaml')) {
      const close = file.close;
      file.close = async () => {
        await close.call(file);
        throw new Error('Sentetik kapatma hatası.');
      };
    }
    return file;
  });
  syncBuiltinESMExports();
  try {
    await withStudioStack({}, async ({ deps }) => {
      const view = await loadStudioOptions({ deps });
      assert.equal(view.yapiBasliklari, null);
      assert.ok(view.kapsam.ekip.length > 0);
      assert.ok(view.modeller.length > 0);
    });
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});
