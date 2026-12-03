import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const { writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
const { loadStudioAssets, resetStudioAssetsForTests, StudioAssetError } = await import('../src/server/ai/report/reportStudioAssets.js');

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
  await writeFile(stylePath, style);
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  await rm(templatePath, { recursive: true });
  await writeFile(templatePath, template);
  await writeFile(stylePath, `${style.trimEnd()}\nek_bilgi: &bilgi {deger: örnek}\nek_bilgi_kopyasi: *bilgi\n`);
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'stil');

  await writeFile(stylePath, style);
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
  const cardSpacer = '<w:tc><w:tcPr><w:tcW w:w="120" w:type="dxa"/></w:tcPr><w:p></w:p></w:tc>';
  assert.ok(documentXml.includes(cardSpacer));
  missingCardSpacer.set('word/document.xml', Buffer.from(documentXml.replaceAll(cardSpacer, '')));
  await writeFile(templatePath, writeOoxmlPackage([...missingCardSpacer]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  const missingNumbering = readZipEntries(template);
  assert.ok(missingNumbering.delete('word/numbering.xml'));
  await writeFile(templatePath, writeOoxmlPackage([...missingNumbering]));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  await writeFile(templatePath, template);
  assert.ok(style.includes('BilginKapakEtiketi: ana_lacivert'));
  await writeFile(stylePath, style.replace('BilginKapakEtiketi: ana_lacivert', 'BilinmeyenKapakStili: ana_lacivert'));
  await assert.rejects(loadStudioAssets(), (error) => error instanceof StudioAssetError && error.reason === 'sablon');

  await writeFile(stylePath, style);
  const assets = await loadStudioAssets();
  assert.deepEqual(assets.template, template);
  assert.ok(Object.isFrozen(assets.style));
});
