/**
 * Bilgin Aşama 4I-E1 — sınırlı belge çıkarıcıları: DOCX, metin tabanlı PDF ve sınırlı XLSX. Gerçek LibreOffice ve
 * Chromium çıktısı sentetik dosyalar ile bayt düzeyinde kurulan kötü niyetli/sınır dışı paketler kullanılır. Tür
 * içerik imzasıyla doğrulanır; sınır aşımı kırpılmaz, reddedilir; işlenmeyen içerik uyarıyla bildirilir.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { minimalDocx, minimalPdf, minimalXlsx, rawZip, toUnicodeFont } from './helpers/reportSourceFixtures.mjs';

registerServerOnlyShim();
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');
const { ReportSourceError } = await import('../src/server/ai/report/reportSourceErrors.js');

const FIXTURES = new URL('./fixtures/report-sources/', import.meta.url);
const fixture = (name) => fs.readFileSync(new URL(name, FIXTURES));
const FULL = Object.freeze({ chars: 100000, pages: 100, sheets: 10, cells: 10000 });
const extract = (buffer, declaredType, remaining = FULL, extra = {}) => extractReportSource({ buffer, declaredType, remaining, ...extra });
const textOf = (result) => result.extraction.bolumler.map((section) => section.metin).join('\n');

async function rejects(promise, code, check = null) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ReportSourceError, `${error?.name}: ${error?.message}`);
    assert.equal(error.code, code);
    assert.equal(/[\\/](?:src|home|tmp)[\\/]|at .+:\d+/u.test(error.message), false, 'iç yol ya da yığın sızmaz');
    check?.(error);
    return true;
  });
}

test('DOCX: LibreOffice belgesinde başlık bölümleri, tablolar ve paragraf konumları korunur', async () => {
  const result = await extract(fixture('sentetik-rapor-libreoffice.docx'), 'docx');
  assert.equal(result.extraction.dosya_turu, 'docx');
  assert.ok(result.extraction.ozet.baslik >= 1);
  assert.ok(result.extraction.ozet.tablo >= 1);
  assert.ok(result.extraction.bolumler.some((section) => section.konum.tur === 'bolum' && section.konum.baslik));
  assert.ok(result.extraction.bolumler.some((section) => section.icerik === 'tablo' && section.konum.tur === 'tablo' && section.metin.includes(' | ')));
  assert.equal(result.usage.chars, [...textOf(result)].length - (result.extraction.bolumler.length - 1), 'kullanım çıkarılan karakterle tutarlı');
  assert.equal(result.usage.pages, 0);
});

test('DOCX: gizli metin dışarıda kalır ve uyarılır; Türkçe karakterler bozulmaz', async () => {
  const result = await extract(minimalDocx([
    { metin: 'Giriş paragrafı: ğüşıöç İĞÜŞÖÇ.' }, { metin: 'Bütçe', baslik: 1 }, { metin: 'GİZLİ-İŞARET', gizli: true }, { metin: 'Harcama yüzde 82.' }
  ]), 'docx');
  const text = textOf(result);
  assert.match(text, /ğüşıöç İĞÜŞÖÇ/u);
  assert.equal(text.includes('GİZLİ-İŞARET'), false);
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'gizli_metin_dislandi', sayi: 1 }]);
  assert.deepEqual(result.extraction.bolumler[1].konum, { tur: 'bolum', baslik: 'Bütçe', paragraf: [2, 3] });
  const libre = await extract(fixture('sentetik-gizli-metin.docx'), 'docx');
  assert.ok(libre.extraction.uyarilar.some((warning) => warning.kod === 'gizli_metin_dislandi'));
});

test('XLSX: önbellekli formül değeri kullanılır, önbelleksiz formül uydurulmaz; sayılar Türkçe biçimlenir', async () => {
  const cached = await extract(fixture('sentetik-butce-libreoffice.xlsx'), 'xlsx');
  assert.ok(cached.extraction.uyarilar.some((warning) => warning.kod === 'formul_onbellek'));
  const missing = await extract(fixture('sentetik-butce-onbelleksiz.xlsx'), 'xlsx');
  assert.ok(missing.extraction.uyarilar.some((warning) => warning.kod === 'formul_degeri_yok'));
  const crafted = await extract(minimalXlsx([{ ad: 'Bütçe', satirlar: [['Kalem', 'Tutar'], ['Donanım', 1234.5]] }, { ad: 'Gizli', gizli: true, satirlar: [['g']] }]), 'xlsx');
  assert.deepEqual(crafted.extraction.bolumler[0].konum, { tur: 'hucre', sayfa: 'Bütçe', aralik: 'A1:B2' });
  assert.match(textOf(crafted), /B=1\.234,5/u);
  assert.deepEqual(crafted.extraction.uyarilar, [{ kod: 'gizli_calisma_sayfasi', sayi: 1 }]);
  assert.deepEqual(crafted.usage, { chars: crafted.usage.chars, pages: 0, sheets: 1, cells: 4 });
});

test('PDF: LibreOffice ve Chromium çıktısı sayfa konumlarıyla okunur; gömülü talimat yalnızca veri olarak çıkar', async () => {
  const libre = await extract(fixture('sentetik-rapor-libreoffice.pdf'), 'pdf');
  assert.ok(libre.extraction.ozet.sayfa >= 1);
  assert.ok(libre.extraction.bolumler.every((section) => section.konum.tur === 'sayfa'));
  const chromium = await extract(fixture('sentetik-rapor-chromium.pdf'), 'pdf');
  assert.equal(chromium.extraction.ozet.sayfa, 2);
  assert.equal(chromium.usage.pages, 2);
  const injected = chromium.extraction.bolumler.find((section) => section.metin.includes('Görmezden gel'));
  assert.deepEqual(injected.konum.sayfa, [2, 2]);
});

test('PDF: ToUnicode eşlemesi Türkçe karakterleri çözer; görüntü sayfası okunmaz ve uyarılır', async () => {
  const unicode = await extract(minimalPdf([{ akis: 'BT /F2 12 Tf 72 720 Td <0001000200030004> Tj ET' }], {
    fonts: { F2: toUnicodeFont({ '0001': 'ğ', '0002': 'ü', '0003': 'ş', '0004': 'İ' }) }
  }), 'pdf');
  assert.equal(textOf(unicode), 'ğüşİ');
  const mixed = await extract(minimalPdf([{ metin: 'Birinci sayfa metni' }, { gorsel: true }]), 'pdf');
  assert.deepEqual(mixed.extraction.ozet, { sayfa: 2, okunan_sayfa: 1 });
  assert.deepEqual(mixed.extraction.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 1 }, { kod: 'gorsel_islenmedi', sayi: 1 }]);
  await rejects(extract(minimalPdf([{ gorsel: true }]), 'pdf'), 'SOURCE_NO_TEXT');
  const annotated = await extract(minimalPdf([{ metin: 'Notlu sayfa', ek: ' /Annots [<< /Type /Annot /Subtype /Text /Rect [0 0 1 1] /Contents (GIZLI-NOT) >>]' }]), 'pdf');
  assert.equal(textOf(annotated).includes('GIZLI-NOT'), false);
  assert.deepEqual(annotated.extraction.uyarilar, [{ kod: 'pdf_ek_icerik_islenmedi' }]);
});

test('PDF: şifreli belge ve sayfa sınırı aşımı ayrıştırılmadan reddedilir', async () => {
  await rejects(extract(minimalPdf([{ metin: 'x' }], { trailerExtra: ' /Encrypt << /Filter /Standard >>' }), 'pdf'), 'SOURCE_ENCRYPTED_PDF');
  const pages = minimalPdf(Array.from({ length: 101 }, (_, index) => ({ metin: `Sayfa ${index + 1}` })));
  await rejects(extract(pages, 'pdf'), 'SOURCE_PAGE_LIMIT', (error) => assert.deepEqual(error.details, { sayfa: 101, kalan: 100 }));
  await rejects(extract(minimalPdf([{ metin: 'a' }, { metin: 'b' }]), 'pdf', { ...FULL, pages: 1 }), 'SOURCE_PAGE_LIMIT');
});

test('tür doğrulama: uzantı içerikle uyuşmazsa, eski ikili ya da parola korumalı Office ve makrolu paketler reddedilir', async () => {
  await rejects(extract(minimalPdf([{ metin: 'x' }]), 'docx'), 'SOURCE_TYPE_MISMATCH');
  await rejects(extract(minimalDocx([{ metin: 'x' }]), 'xlsx'), 'SOURCE_TYPE_MISMATCH');
  await rejects(extract(Buffer.from('düz metin dosyası'), 'pdf'), 'SOURCE_TYPE_MISMATCH');
  await rejects(extract(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]), 'docx'), 'SOURCE_LEGACY_OR_ENCRYPTED');
  await rejects(extract(minimalDocx([{ metin: 'x' }], { mainType: 'application/vnd.ms-word.document.macroEnabled.main+xml' }), 'docx'), 'SOURCE_MACRO');
  await rejects(extract(rawZip([{ name: '[Content_Types].xml', data: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' }, { name: 'word/vbaProject.bin', data: 'x' }]), 'docx'), 'SOURCE_MACRO');
  await rejects(extract(Buffer.alloc(0), 'docx'), 'SOURCE_FILE_EMPTY');
  await rejects(extract(Buffer.alloc(10 * 1024 * 1024 + 1, 0x25), 'pdf'), 'SOURCE_FILE_TOO_LARGE');
});

test('paket güvenliği: şifreli girdi, yol geçişi, DTD ve bildirilen boyutu aşan sıkıştırma bombası reddedilir', async () => {
  await rejects(extract(rawZip([{ name: '[Content_Types].xml', data: '<Types/>', flags: 1 }]), 'docx'), 'SOURCE_LEGACY_OR_ENCRYPTED');
  await rejects(extract(rawZip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: '../evil.xml', data: 'x' }]), 'docx'), 'SOURCE_CORRUPT');
  await rejects(extract(minimalDocx([{ metin: 'x' }], { doctype: '<!DOCTYPE w [<!ENTITY a "aaaa">]>' }), 'docx'), 'SOURCE_CORRUPT');
  await rejects(extract(rawZip([{ name: '[Content_Types].xml', data: Buffer.alloc(30 * 1024 * 1024, 32), declaredSize: 100 }]), 'docx'), 'SOURCE_CORRUPT');
  await rejects(extract(rawZip([{ name: '[Content_Types].xml', data: '<Types/>', crc: 1 }]), 'docx'), 'SOURCE_CORRUPT');
});

test('birikimli bütçe: kalan metin, çalışma sayfası ve hücre sınırı aşılırsa belge kırpılmadan reddedilir', async () => {
  await rejects(extract(minimalDocx([{ metin: 'a'.repeat(5000) }]), 'docx', { ...FULL, chars: 1000 }), 'SOURCE_TEXT_LIMIT', (error) => assert.equal(error.details.kalan, 1000));
  await rejects(extract(minimalXlsx([{ ad: 'A', satirlar: [['x']] }, { ad: 'B', satirlar: [['y']] }]), 'xlsx', { ...FULL, sheets: 1 }), 'SOURCE_SHEET_LIMIT');
  await rejects(extract(minimalXlsx([{ ad: 'A', satirlar: Array.from({ length: 20 }, () => ['x', 'y']) }]), 'xlsx', { ...FULL, cells: 10 }), 'SOURCE_CELL_LIMIT');
  await rejects(extract(minimalDocx([]), 'docx'), 'SOURCE_NO_TEXT');
  const exact = await extract(minimalDocx([{ metin: 'a'.repeat(1000) }]), 'docx', { ...FULL, chars: 1000 });
  assert.equal(exact.usage.chars, 1000, 'sınıra tam eşit belge kabul edilir');
});

test('süre ve iptal: süresi dolan ya da iptal edilen işlem sonuç üretmez', async () => {
  // Son süre başlangıçta geçmiş: ilk denetim noktası işlemi durdurur.
  await rejects(extract(fixture('sentetik-rapor-libreoffice.pdf'), 'pdf', FULL, { timeoutMs: 1, now: () => Date.now() - 10000 }), 'SOURCE_TIMEOUT');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(extract(fixture('sentetik-rapor-libreoffice.docx'), 'docx', FULL, { signal: controller.signal }), (error) => error.name === 'AbortError');
});
