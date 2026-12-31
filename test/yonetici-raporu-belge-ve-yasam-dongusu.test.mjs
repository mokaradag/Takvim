import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { mountDom } from './helpers/clientDomHarness.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { all, parseDocxXml } from './helpers/docxXml.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();

const { loadReportStyle, loadWriterPackageSet } = await import('./helpers/executiveReportWriterBenchmark.mjs');
const { buildReportSectionPlan } = await import('../src/domain/ai/report/reportSectionPlan.js');
const { parseReportDraft } = await import('../src/domain/ai/report/reportDraft.js');
const { reportComponentSourceNote } = await import('../src/domain/ai/report/reportComponentComposition.js');
const {
  buildExecutiveReportPresentation,
  renderExecutiveReportDocx,
  validateExecutiveReportTemplate
} = await import('../src/server/ai/report/reportDocx.js');
const { readOoxmlPackage, writeOoxmlPackage } = await import('../src/server/ai/report/ooxmlPackage.js');
const { AppendixTable } = await import('../src/features/ai/reports/executive/StudioVisuals.jsx');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const style = loadReportStyle();
const template = readFileSync(path.join(ROOT, 'config/ai/bilgin_kurumsal_rapor_sablonu.docx'));
const packages = new Map(loadWriterPackageSet().paketler.map((entry) => [entry.senaryo, entry.paket]));
const KUNYE = Object.freeze({
  hazirlayan: 'Deniz Aydın (sentetik)',
  hazirlanmaAni: '2026-11-09T09:00:00+03:00',
  yazarModeli: 'sentetik-yazar'
});

function buildDraft(pkg, plan) {
  const firstRef = pkg.kanitlar[0].id;
  const bolumler = plan.bolumler.map((section, index) => ({
    kimlik: section.kimlik,
    paragraflar: [{ metin: `${section.baslik} bölümü için sentetik paragraf ${index + 1}.`, kanitlar: [firstRef] }],
    ...(section.one_cikan_tespit ? { one_cikan_tespit: { metin: 'Öne çıkan sentetik tespit.', kanitlar: [firstRef] } } : {})
  }));
  const iddialar = [{ bolum: bolumler[0].kimlik, paragraf: 1, alinti: bolumler[0].paragraflar[0].metin.slice(0, 12), sinif: 'editoryal_dil', kanitlar: [] }];
  return parseReportDraft(JSON.stringify({ sozlesme: '4i-yazim-1', bolumler, iddialar }), { plan, evidencePackage: pkg });
}

function mutateTemplateHeaderXml(mutator) {
  const entries = readOoxmlPackage(template);
  const headerName = [...entries.keys()].find((name) => name.startsWith('word/header') && name.endsWith('.xml'));
  const xml = entries.get(headerName).toString('utf8');
  entries.set(headerName, Buffer.from(mutator(xml), 'utf8'));
  return writeOoxmlPackage([...entries]);
}

test('Word şablonu üstbilgi yorum/yer tutucu enjeksiyonunu SaxesParser ile reddeder', () => {
  const injectedComment = mutateTemplateHeaderXml((xml) => xml.replace(
    '</w:hdr>',
    '<!-- {{SAHTE_YERTUTUCU}} --><w:p/></w:hdr>'
  ));
  assert.throws(() => validateExecutiveReportTemplate(injectedComment, style));

  const malformedComment = mutateTemplateHeaderXml((xml) => xml.replace(
    '</w:hdr>',
    '<!-- bozuk --!><w:p/></w:hdr>'
  ));
  assert.throws(() => validateExecutiveReportTemplate(malformedComment, style));
});

const appendixPkgEntry = [...packages.values()].find((item) => item.istek?.ayrinti === 'kapsamli' && item.kanitlar.some((k) => k.tur === 'gorev'));

test('ek görev listesi eski düz sözleşmeyi korur ve eski istemci verisiyle Studio hatasız çizilir', () => {
  const pkg = structuredClone(appendixPkgEntry);
  const plan = buildReportSectionPlan(pkg, style);
  const presentation = buildExecutiveReportPresentation({
    style,
    evidencePackage: pkg,
    plan
  });

  assert.ok(Array.isArray(presentation.ekler.gruplar));
  assert.ok(Array.isArray(presentation.ekler.satirlar));
  assert.ok(typeof presentation.ekler.giris === 'string');
  assert.ok(typeof presentation.ekler.sira === 'number');

  const legacyOnly = {
    giris: 'Kanıt paketine alınan 1 görev.',
    sira: 1,
    satirlar: [['Alfa', 'Örnek görev', 'Geciken', '10 Eyl 2026', 'Yüksek']]
  };
  const { host, unmount } = mountDom(AppendixTable, { appendix: legacyOnly });
  assert.match(host.textContent, /Örnek görev/);
  assert.match(host.textContent, /Kanıt paketine alınan 1 görev/);
  unmount();
});

const { validateEvidencePackageContract } = await import('../src/domain/ai/report/reportRequest.js');

function reseal(pkg) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const check = validateEvidencePackageContract(pkg);
    if (check.ok) return pkg;
    pkg.tamlik.karakter_sayisi = check.serializedChars;
  }
  assert.fail('kanıt paketi sözleşmesi güncellenemedi');
}

test('Word ek tabloları proje bazlı bölünür, proje + sütun başlığı tekrarlanır ve seçim notu risk tabanını karıştırmaz', () => {
  const pkg = structuredClone(appendixPkgEntry);
  pkg.istek = { ...pkg.istek, gorev_secimi: { oncelik: 'yuksek_ve_uzeri', odaklar: [] } };
  reseal(pkg);
  const plan = buildReportSectionPlan(pkg, style);
  const draft = buildDraft(pkg, plan);
  const { buffer } = renderExecutiveReportDocx({
    template,
    style,
    evidencePackage: pkg,
    plan,
    draft,
    kunye: KUNYE
  });
  const parts = readZipEntries(buffer);
  const docXml = parts.get('word/document.xml').toString('utf8');
  const doc = parseDocxXml(docXml);
  const tables = all(doc, 'w:tbl');
  const fullText = all(doc, 'w:t').map((node) => node.textContent).join('');

  const appendixTables = tables.filter((tbl) => {
    const rows = all(tbl, 'w:tr');
    const headerRows = rows.filter((tr) => all(tr, 'w:tblHeader').length > 0);
    return headerRows.length >= 2;
  });
  assert.ok(appendixTables.length >= 2, 'ek görev tabloları proje bazında bölünmeli ve 2 başlık satırı tekrarlanmalıdır');
  assert.match(fullText, /kanıt paketine alınan \d+ görev/i);
  assert.doesNotMatch(fullText, /seçime uyan \d+ görev/i);
});

test('ek görev tablosunda durum, Word belgesinde ve önizlemede simge ile metni birlikte taşır', () => {
  const pkg = structuredClone(appendixPkgEntry);
  const plan = buildReportSectionPlan(pkg, style);
  const { ekler } = buildExecutiveReportPresentation({ style, evidencePackage: pkg, plan });
  const labels = ekler.gruplar.flatMap((group) => group.satirlar.map((row) => row.durum));
  assert.ok(labels.includes('tamamlandi') && labels.length > 1);

  const { buffer } = renderExecutiveReportDocx({ template, style, evidencePackage: pkg, plan, draft: buildDraft(pkg, plan), kunye: KUNYE });
  const doc = parseDocxXml(readZipEntries(buffer).get('word/document.xml').toString('utf8'));
  const marks = all(doc, 'w:r').filter((run) => all(run, 'w:rFonts').some((font) => font.getAttribute('w:ascii') === 'Segoe UI Symbol'));
  assert.equal(marks.length, labels.length, 'her görev satırında bir durum simgesi');
  for (const mark of marks) {
    const cell = mark.parentNode.textContent;
    assert.ok(cell.replace(mark.textContent, '').trim().length > 0, 'simge durum metninin yerine geçmez');
  }

  const { host, unmount } = mountDom(AppendixTable, { appendix: ekler });
  const cells = [...host.querySelectorAll('.ers-table-status')];
  assert.equal(cells.length, labels.length);
  assert.ok(cells.every((cell) => cell.querySelector('svg') && cell.textContent.trim()));
  unmount();
});

test('karma kaynaklı tablo satırlarına özlü satır kaynağı yazılır ve Dayanak tekrarı üretilmez', () => {
  const note = reportComponentSourceNote({
    tur: 'tablo',
    baslik: 'Özet Tablo',
    veri: {
      sutunlar: ['Kalem', 'Durum'],
      satirlar: [
        { hucreler: [{ tur: 'metin', metin: 'A' }, { tur: 'metin', metin: 'Açık' }], kanitlar: ['E1'] },
        { hucreler: [{ tur: 'metin', metin: 'B' }, { tur: 'metin', metin: 'Bekliyor' }], kanitlar: ['B1'] }
      ]
    }
  });
  assert.match(note, /Satır 1: Rota kayıtları/);
  assert.match(note, /Satır 2: yöneticinin sağladığı ek kaynaklar/);
  assert.doesNotMatch(note, /Dayanak:/);
});

test('uzun kapak künyesi ile belge hatasız üretilir ve başlık eksiksiz yazılır', () => {
  const pkg = structuredClone(packages.get('S07'));
  const plan = buildReportSectionPlan(pkg, style);
  const draft = buildDraft(pkg, plan);
  const { buffer } = renderExecutiveReportDocx({
    template,
    style,
    evidencePackage: pkg,
    plan,
    draft,
    kunye: {
      ...KUNYE,
      baslik: 'Kurumsal Stratejik Dönüşüm ve Çoklu Portföy Yönetim Programı Haftalık İlerleme Raporu',
      altBaslik: 'Genişletilmiş Kapsam, Risk Değerlendirmesi ve Birimler Arası Koordinasyon Özeti',
      birim: 'Bilgi Teknolojileri ve Kurumsal Yazılım Çözümleri Direktörlüğü',
      hazirlayan: 'Program Yönetim Ofisi ve Stratejik Planlama Ekibi'
    }
  });
  const parts = readZipEntries(buffer);
  const docXml = parts.get('word/document.xml').toString('utf8');
  assert.ok(docXml.includes('Kurumsal Stratejik Dönüşüm'));
});

test('aynı ek kaynağa dayanan tüm satırlarda kaynak niteliği bir kez belirtilir', () => {
  const note = reportComponentSourceNote({
    tur: 'tablo',
    veri: { satirlar: ['4 tedarikçi', '2 ekipman'].map((metin) => ({ hucreler: [{ tur: 'metin', metin }], kanitlar: ['B1'] })) }
  });
  assert.equal(note, 'Kaynak: yöneticinin sağladığı ek kaynaklar.');
});

test('önizleme aynı adlı belgeleri kimlikleriyle ayırır ve doğru kaynak yerleşimini açar', async () => {
  const { StudioDocumentPreview } = await import('../src/features/ai/reports/executive/StudioDocumentPreview.jsx');
  const sourceNames = new Map([['Y1', 'durum.pdf'], ['Y2', 'durum.pdf'], ['Y3', 'özet.pdf']]);
  const plan = [{ kimlik: 'ozel_1', baslik: 'Durum', durum: 'acik', bilesenler: [], kaynaklar: [...sourceNames.keys()] }];
  const opened = [];
  const view = mountDom(StudioDocumentPreview, { plan, sourceNames, cover: { title: 'Deneme' }, onOpen: (...args) => opened.push(args) });
  try {
    const buttons = [...view.host.querySelectorAll('button.ers-plan-source')];
    assert.deepEqual(buttons.map((button) => button.textContent.trim()), ['durum.pdf (Y1)', 'durum.pdf (Y2)', 'özet.pdf']);
    buttons[1].click();
    assert.deepEqual(opened, [['yapi', 'Y2']]);
  } finally { view.unmount(); }
});
