/**
 * Bilgin Aşama 4I-E1 — sınırlı belge çıkarıcıları: DOCX, metin tabanlı PDF ve sınırlı XLSX. Gerçek LibreOffice ve
 * Chromium çıktısı sentetik dosyalar ile bayt düzeyinde kurulan kötü niyetli/sınır dışı paketler kullanılır. Tür
 * içerik imzasıyla doğrulanır; sınır aşımı kırpılmaz, reddedilir; işlenmeyen içerik uyarıyla bildirilir.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import zlib from 'node:zlib';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
import { DOCX_MAIN_TYPE, minimalDocx, minimalPdf, minimalXlsx, rawZip, toUnicodeFont } from './helpers/reportSourceFixtures.mjs';

registerServerOnlyShim();
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');
const { ReportSourceError } = await import('../src/server/ai/report/reportSourceErrors.js');

const FIXTURES = new URL('./fixtures/report-sources/', import.meta.url);
const fixture = (name) => {
  assert.match(name, /^[a-z0-9-]+\.(?:docx|pdf|xlsx)$/u);
  return fs.readFileSync(new URL(name, FIXTURES));
};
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
  assert.match(textOf(cached), /C=2\.230\.000,5/u);
  const missing = await extract(fixture('sentetik-butce-onbelleksiz.xlsx'), 'xlsx');
  assert.ok(missing.extraction.uyarilar.some((warning) => warning.kod === 'formul_degeri_yok'));
  const crafted = await extract(minimalXlsx([{ ad: 'Bütçe', satirlar: [['Kalem', 'Tutar'], ['Donanım', 1234.5]] }, { ad: 'Gizli', gizli: true, satirlar: [['g']] }]), 'xlsx');
  assert.deepEqual(crafted.extraction.bolumler[0].konum, { tur: 'hucre', sayfa: 'Bütçe', aralik: 'A1:B2' });
  assert.match(textOf(crafted), /B=1\.234,5/u);
  assert.deepEqual(crafted.extraction.uyarilar, [{ kod: 'gizli_calisma_sayfasi', sayi: 1 }]);
  const chars = crafted.extraction.bolumler.reduce((sum, section) => sum + [...section.metin].length, 0);
  assert.deepEqual(crafted.usage, { chars, pages: 0, sheets: 1, cells: 4 });
  await rejects(extract(minimalXlsx([{ ad: 'Bütçe', satirlar: [['a'], ['b']] }]), 'xlsx', { ...FULL, chars: [...'Satır 1: A=aSatır 2: A=b'].length }), 'SOURCE_TEXT_LIMIT');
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

test('PDF: karma çapraz başvuruda ek akış aynı sürümde geçerlidir ve daha yeni nesneyi gölgelemez', async () => {
  const original = minimalPdf([{ metin: 'Tutar: 1234' }]);
  original.write('%PDF-1.5', 'latin1');
  const originalXref = Number(/startxref\n(\d+)/u.exec(original.toString('latin1'))[1]);
  const entry = (offset) => `${String(offset).padStart(10, '0')} 00000 n \n`;
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [84 /S] >> >>';
  const compressedFont = `3 0 ${font}`;
  const fontStream = Buffer.from(`7 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${compressedFont.length} >>\nstream\n${compressedFont}\nendstream\nendobj\n`, 'latin1');
  const xrefStreamOffset = original.length + fontStream.length;
  const xrefStream = Buffer.concat([
    Buffer.from('8 0 obj\n<< /Type /XRef /Size 9 /Index [3 1] /W [1 2 1] /Length 4 >>\nstream\n', 'latin1'),
    Buffer.from([2, 0, 7, 0]),
    Buffer.from('\nendstream\nendobj\n', 'latin1')
  ]);
  const hybridXref = xrefStreamOffset + xrefStream.length;
  const hybrid = Buffer.concat([original, fontStream, xrefStream, Buffer.from(
    `xref\n3 1\n0000000000 00000 f \n7 2\n${entry(original.length)}${entry(xrefStreamOffset)}`
      + `trailer\n<< /Size 9 /Root 1 0 R /Prev ${originalXref} /XRefStm ${xrefStreamOffset} >>\nstartxref\n${hybridXref}\n%%EOF\n`, 'latin1'
  )]);
  assert.equal(textOf(await extract(hybrid, 'pdf')), 'Sutar: 1234');

  const newFont = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [84 /B] >> >>\nendobj\n`;
  const updated = Buffer.concat([hybrid, Buffer.from(newFont
    + `xref\n3 1\n${entry(hybrid.length)}trailer\n<< /Size 9 /Root 1 0 R /Prev ${hybridXref} >>\nstartxref\n${hybrid.length + newFont.length}\n%%EOF\n`, 'latin1')]);
  assert.equal(textOf(await extract(updated, 'pdf')), 'Butar: 1234');
});

test('PDF: yerleşik simgesel yazı tipleri için Latin harfi uydurulmaz ve tanımlı eşlemeler korunur', async () => {
  const result = await extract(minimalPdf([{
    akis: 'BT /F1 12 Tf 72 720 Td (Degisim: ) Tj /F2 12 Tf (D) Tj /F3 12 Tf (A) Tj /F4 12 Tf (D) Tj /F1 12 Tf ( = 1234) Tj ET'
  }], { fonts: {
    F2: '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>',
    F3: '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>',
    F4: '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /Encoding << /Differences [68 /uni0394] >> >>'
  } }), 'pdf');
  assert.equal(textOf(result), 'Degisim: ∆✡Δ = 1234');
  assert.deepEqual(result.extraction.uyarilar, []);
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

test('ZIP: bildirilenden uzun bir parça açılım sırasında durdurulur', async (t) => {
  const original = zlib.inflateRaw;
  let seen;
  const inflate = t.mock.method(zlib, 'inflateRaw', (input, options, callback) => {
    original(input, options, (error, output) => {
      seen = { limit: options.maxOutputLength, error: error?.code };
      callback(error, output);
    });
  });
  syncBuiltinESMExports();
  try {
    const { readSourceZip } = await import('../src/server/ai/report/reportSourceZip.js?sinama=acilim');
    const packet = rawZip([{ name: 'icerik.xml', data: 'Bir küçük belge', declaredSize: 5 }]);
    await rejects(readSourceZip(packet, { want: () => true, checkpoint() {} }), 'SOURCE_CORRUPT');
    assert.deepEqual(seen, { limit: 5, error: 'ERR_BUFFER_TOO_LARGE' });
  } finally {
    inflate.mock.restore();
    syncBuiltinESMExports();
  }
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
  let calls = 0;
  await rejects(extract(fixture('sentetik-rapor-libreoffice.pdf'), 'pdf', FULL, { timeoutMs: 1, now: () => calls++ }), 'SOURCE_TIMEOUT');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(extract(fixture('sentetik-rapor-libreoffice.docx'), 'docx', FULL, { signal: controller.signal }), (error) => error.name === 'AbortError');
});

test('DOCX: stil katmanları, güncel paragraf özellikleri ve tablo sütunları korunur', async () => {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = `<w:styles xmlns:w="${word}">
    <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
    <w:style w:type="paragraph" w:styleId="NormalHeading"><w:basedOn w:val="Heading1"/><w:pPr><w:outlineLvl w:val="9"/><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr></w:style>
    <w:style w:type="character" w:styleId="Hidden"><w:rPr><w:vanish/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="Derived"><w:basedOn w:val="Hidden"/></w:style>
  </w:styles>`;
  const p = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const tc = (text, span) => `<w:tc>${span ? `<w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>` : ''}${p(text)}</w:tc>`;
  const body = [
    { metin: 'Ekip 👩‍💻', baslik: 1 },
    '<w:p><w:pPr><w:pStyle w:val="NormalHeading"/><w:pPrChange><w:pPr><w:pStyle w:val="Heading1"/></w:pPr></w:pPrChange></w:pPr>'
      + '<w:r><w:rPr><w:rStyle w:val="Derived"/></w:rPr><w:t>çıkarılmayan metin</w:t></w:r>'
      + '<w:r><w:t>12</w:t><w:ptab/><w:t>34</w:t><w:sym w:font="Wingdings" w:char="F0FC"/></w:r></w:p>',
    `<w:tbl><w:tr>${tc('Kalem')}${tc('Plan')}${tc('Gerçek')}</w:tr>
      <w:tr><w:trPr><w:del/></w:trPr>${tc('Silinen satır')}</w:tr>
      <w:tr>${tc('Toplam', 2)}<w:tc>${p('5')}<w:tbl><w:tr>${tc('İç satır')}</w:tr></w:tbl></w:tc></w:tr></w:tbl>`,
    '<w:altChunk/>'
  ];
  const footer = `<?xml version="1.0" encoding="UTF-16"?><alt:ftr xmlns:alt="${word}"><alt:p><alt:r><alt:t>Alt bilgi</alt:t></alt:r></alt:p></alt:ftr>`;
  const data = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(footer, 'utf16le')]);
  const result = await extract(minimalDocx(body, { stylesXml, extraEntries: [{ name: 'word/footer1.xml', data }] }), 'docx');
  assert.match(textOf(result), /- 12 34/u);
  assert.match(textOf(result), /Toplam \|  \| 5/u);
  assert.doesNotMatch(textOf(result), /çıkarılmayan metin|Silinen satır|İç satır|Alt bilgi/u);
  assert.equal(result.extraction.ozet.baslik, 1);
  assert.deepEqual(result.extraction.uyarilar.map(({ kod }) => kod), [
    'gizli_metin_dislandi', 'silinen_metin_dislandi', 'docx_ic_tablo_islenmedi', 'docx_aktarilan_icerik_islenmedi',
    'docx_simge_islenmedi', 'docx_liste_numarasi_islenmedi', 'ek_parcalar_islenmedi'
  ]);
});

test('DOCX: izlenen hücre silme içeriği dışlar, eski hücre özellikleri güncel değeri etkilemez', async () => {
  const cell = (text, properties = '') => `<w:tc>${properties}<w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
  const current = '<w:tcPr><w:cellDel w:id="1"/></w:tcPr>';
  const previous = '<w:tcPr><w:tcPrChange w:id="2"><w:tcPr><w:cellDel w:id="3"/></w:tcPr></w:tcPrChange></w:tcPr>';
  const result = await extract(minimalDocx([
    `<w:tbl><w:tr>${cell('Plan')}${cell('Silinen 900', current)}${cell('120', previous)}</w:tr>`
      + `<w:tr>${cell('Silinen 800', current)}</w:tr></w:tbl>`
  ]), 'docx');
  assert.equal(textOf(result), 'Plan | 120');
  assert.equal(result.usage.chars, 'Plan | 120'.length);
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'silinen_metin_dislandi', sayi: 2 }]);
});

test('XLSX: sayı hassasiyeti, tarih ve süre ayrımı, açıklamalar ve çalışma sayfası kimliği korunur', async () => {
  const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const xml = `<worksheet xmlns="${sheetNs}"><sheetData><row r="1">
    <c r="A1"><v>9007199254740993</v></c><c r="B1"><v>1e-12</v></c>
    <c r="C1" t="d"><v>2026-12-05T09:15:56</v></c>
    <c r="D1" s="1"><v>0.5</v></c><c r="E1" s="2"><v>1.25</v></c>
    <c r="F1" s="3"><v>44899</v></c><c r="G1" s="4"><v>-0.5</v></c>
    <c r="H1" t="b"><f>1=1</f><v/></c><c r="I1" t="b"><v>0</v></c>
    <c r="J1" t="inlineStr"><is><t>Kod _x005F_x0041_ | Son</t><rPh><t>fonetik</t></rPh></is></c>
  </row></sheetData></worksheet>`;
  const book = minimalXlsx([{ ad: 'Proje A', xml }, { ad: 'Proje  A', satirlar: [['ikinci']] }, { ad: 'Boş', satirlar: [] }], {
    date1904: true, formats: [21, 46, 164, 165], custom: [[164, 'mmmm'], [165, '[Red]0.0%;[Blue][<0]-0.0;0.0']],
    extraEntries: [
      { name: 'xl/comments/comment1.xml', data: '<comments/>' },
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments/comment1.xml"/></Relationships>' }
    ]
  });
  const result = await extract(book, 'xlsx');
  assert.deepEqual(result.extraction.bolumler.map(({ konum }) => konum.sayfa), ['Proje A', 'Proje  A']);
  assert.equal(result.usage.sheets, 3);
  const text = textOf(result);
  assert.match(text, /A=9\.007\.199\.254\.740\.993 \| B=0,000000000001 \| C=05\.12\.2026 09:15:56/u);
  assert.match(text, /D=12:00:00 \| E=30:00:00 \| F=Aralık \| G=-0,5 \| I=YANLIŞ \| J="Kod _x0041_ \| Son"/u);
  assert.deepEqual(result.extraction.uyarilar, [
    { kod: 'bos_calisma_sayfasi', sayi: 1 }, { kod: 'formul_degeri_yok', sayi: 1 }, { kod: 'xlsx_aciklama_islenmedi' }
  ]);
  await rejects(extract(book, 'xlsx', { ...FULL, sheets: 2 }), 'SOURCE_SHEET_LIMIT');
  const earlyDates = `<worksheet xmlns="${sheetNs}"><sheetData><row r="1">
    <c r="A1" s="1"><v>60</v></c><c r="B1" s="1"><v>61</v></c></row></sheetData></worksheet>`;
  const dates = await extract(minimalXlsx([{ ad: 'Dönem "A"', xml: earlyDates }], { formats: [14] }), 'xlsx');
  assert.equal(dates.extraction.bolumler[0].konum.sayfa, 'Dönem "A"');
  assert.match(textOf(dates), /A=29\.02\.1900 \| B=01\.03\.1900/u);
});

test('XLSX: açık hücre biçimi, özel satır biçimi ve sütun varsayılanı doğru sırada uygulanır', async () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const xml = `<worksheet xmlns="${ns}">
    <cols><col min="1" max="1" style="1"/><col min="2" max="2" style="2"/></cols>
    <sheetData>
      <row r="1"><c r="A1"><v>44927</v></c><c r="B1"><v>0.25</v></c></row>
      <row r="2" s="1" customFormat="1"><c r="A2" s="0"><v>44927</v></c><c r="B2"><v>44927</v></c></row>
      <row r="3" s="2" customFormat="0"><c r="A3"><v>44927</v></c><c r="B3" s="0"><v>0.25</v></c><c r="C3"><v>0.25</v></c></row>
      <row r="4" s="2" customFormat="true"><c r="A4"><v>0.25</v></c><c r="B4"><v>0.25</v></c></row>
    </sheetData>
  </worksheet>`;
  const result = await extract(minimalXlsx([{ ad: 'Biçimler', xml }, { ad: 'Varsayılan', satirlar: [[44927, 0.25]] }], { formats: [14, 9] }), 'xlsx');
  assert.deepEqual(textOf(result).split('\n'), [
    'Satır 1: A=01.01.2023 | B=%25',
    'Satır 2: A=44.927 | B=01.01.2023',
    'Satır 3: A=01.01.2023 | B=0,25 | C=0,25',
    'Satır 4: A=%25 | B=%25',
    'Satır 1: A=44.927 | B=0,25'
  ]);
});

test('PDF: metin nesneleri arasındaki boşluk ve saklanan yazı tipi korunur, kısmi metin uyarılır', async () => {
  const fonts = { F2: toUnicodeFont({ '0001': 'İ', '0002': 'Ş', '0003': 'ü' }), F3: toUnicodeFont({ '0001': 'K' }) };
  const page = { akis: 'BT /F1 12 Tf 72 710 Td (100) Tj ET BT /F1 12 Tf 144 710 Td (200) Tj ET '
    + 'BT /F2 12 Tf 72 680 Td <000100020003> Tj q /F3 12 Tf <0001> Tj Q <000100020003000400010002> Tj ET' };
  const result = await extract(minimalPdf([page], { fonts }), 'pdf');
  assert.match(textOf(result), /100 200\nİŞüKİŞü�İŞ/u);
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'pdf_kismi_metin', sayi: 1 }]);
  const longPage = Array.from({ length: 18 }, (_, index) => (
    `BT /F1 12 Tf 72 ${720 - index * 14} Td (Toplanti Toplanti Toplanti Toplanti Toplanti) Tj ET`
  )).join(' ');
  await rejects(extract(minimalPdf([{ akis: longPage }]), 'pdf', { ...FULL, chars: 300 }), 'SOURCE_TEXT_LIMIT');
});

test('PDF: sayfa ve form dönüşümleri farklı satırlardaki tutarları ayırır, döndürülmüş satırı korur', async () => {
  const result = await extract(minimalPdf([{
    akis: [
      'q 2 0 0 2 10 600 cm',
      'q 1 0 0 1 20 25 cm BT /F1 12 Tf 0 2 Td (1234) Tj ET Q',
      'q 1 0 0 1 20 10 cm BT /F1 12 Tf 0 2 Td (5678) Tj ET Q',
      'BT /F1 12 Tf 65 12 Td (99) Tj ET',
      'BT /F1 12 Tf 20 0 Td (90) Tj ET /Fm1 Do Q',
      'BT /F1 12 Tf 16 520 Td (Son) Tj ET'
    ].join(' ')
  }, {
    akis: 'q 0 1 -1 0 200 300 cm BT /F1 12 Tf (A) Tj ET '
      + 'BT /F1 12 Tf 50 0 Td (B) Tj ET BT /F1 12 Tf 0 15 Td (C) Tj ET Q'
  }], { forms: { Fm1: {
    dict: '/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Matrix [1 0 0 1 60 0]',
    stream: Buffer.from('BT /F1 12 Tf (12) Tj ET', 'latin1')
  } } }), 'pdf');
  assert.equal(textOf(result), '1234\n5678 99\n90 12\nSon\nA B\nC');
  assert.deepEqual(result.extraction.uyarilar, []);
});

test('PDF: standart glif genişliği, Differences ve yazı tipi tanımlayıcısı sayı sınırlarını korur', async () => {
  const result = await extract(minimalPdf([{
    akis: [
      'BT /F1 12 Tf 72 710 Td (1234) Tj ET BT /F1 12 Tf 98.688 710 Td (5678) Tj ET',
      'BT /F2 12 Tf 72 680 Td (42) Tj ET BT /F2 12 Tf 86.4 680 Td (56) Tj ET',
      'BT /F3 12 Tf 72 650 Td (1) Tj ET BT /F3 12 Tf 83.328 650 Td (2) Tj ET',
      'BT /F4 12 Tf 72 620 Td (21) Tj ET BT /F4 12 Tf 85.2 620 Td (3) Tj ET',
      'q BT /F1 12 Tf 4 Tc 75 Tz 72 590 Td (12) Tj ET BT /F1 12 Tf 88.008 590 Td (34) Tj ET Q',
      'q BT /F1 12 Tf 6 Tw 72 560 Td (12 3) Tj ET BT /F1 12 Tf 101.352 560 Td (4) Tj ET Q'
    ].join(' ')
  }], { fonts: {
    F2: '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Oblique >>',
    F3: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [49 /W] >> >>',
    F4: (add) => {
      const descriptor = add('<< /Type /FontDescriptor /FontName /Sentetik /MissingWidth 700 >>');
      return `<< /Type /Font /Subtype /Type1 /BaseFont /Sentetik /FirstChar 50 /LastChar 50 /Widths [400] /FontDescriptor ${descriptor} 0 R >>`;
    }
  } }), 'pdf');
  assert.equal(textOf(result), '12345678\n4256\nW2\n213\n1234\n12 34');
  assert.deepEqual(result.extraction.uyarilar, []);
});

test('PDF: standart ve MacRoman kodları ile glif varyantları kaynak metnini korur', async () => {
  const result = await extract(minimalPdf([
    { akis: 'BT /Std 12 Tf 72 720 Td <41A3AE492D> Tj /Mac 12 Tf <20DB> Tj /Diff 12 Tf <202122> Tj ET' }
  ], { fonts: {
    Std: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    Mac: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /MacRomanEncoding >>',
    Diff: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [33 /hyphen /fi.alt] >> >>'
  } }), 'pdf');
  assert.equal(textOf(result), 'A£fiI- ¤ -fi');
});

test('PDF: kırpma, katman görünürlüğü, metin karşılığı ve üst simge birlikte korunur', async () => {
  const pdf = minimalPdf([{
    akis: [
      'BT /F1 12 Tf 72 450 Td (Kapsam disinda) Tj ET',
      'BT /F1 12 Tf 72 710 Td (10) Tj 3 Ts (6) Tj ET',
      '/Span << /ActualText <FEFF01300020004F006E00610079> >> BDC BT /F1 12 Tf 72 680 Td (Degistir) Tj ET EMC',
      '/OC /Katman BDC BT /F1 12 Tf 72 650 Td (Kapali katman) Tj ET EMC'
    ].join(' '),
    ek: ' /CropBox [0 500 612 792]', kaynaklar: '/Properties << /Katman 5 0 R >>'
  }], {
    extraObjects: ['<< /Type /OCG /Name (Alternatif) >>'],
    catalogExtra: '/OCProperties << /OCGs [5 0 R] /D << /BaseState /ON /OFF [5 0 R] >> >>'
  });
  assert.equal(textOf(await extract(pdf, 'pdf')), '10⁶\nİ Onay');
});

test('PDF: ters çizim, yinelenen baskı ve net TJ boşluğu birbirinden ayrılır', async () => {
  const result = await extract(minimalPdf([{
    akis: 'BT /F1 12 Tf 1 0 0 1 330 710 Tm (1200) Tj 1 0 0 1 72 710 Tm (Tutar:) Tj '
      + '1 0 0 1 72.15 710 Tm (Tutar:) Tj 1 0 0 1 72 680 Tm [(1) -200 200 (23)] TJ ET'
  }]), 'pdf');
  assert.equal(textOf(result), '1200 Tutar:\n123');
});

test('PDF: başlık önündeki ek baytlarla normal çapraz başvuru okunur; LZW metin değeri korunur', async () => {
  const source = 'BT /F1 12 Tf 72 720 Td (Onayli rapor) Tj ET';
  const codes = [256, ...Buffer.from(source), 257];
  const packed = codes.map((code) => code.toString(2).padStart(9, '0')).join('');
  const bytes = Buffer.from((packed + '0000000').match(/.{8}/gu).map((byte) => Number.parseInt(byte, 2)));
  const pdf = minimalPdf([{ akis: bytes, akisSozlugu: '/Filter /LZWDecode' }]);
  const withPreamble = Buffer.concat([Buffer.from('Dosya onsozu\n'), pdf]);
  assert.equal(textOf(await extract(withPreamble, 'pdf')), 'Onayli rapor');
});

test('PDF: çözülemeyen sayfa okunabilir kanıtın oturum bütçesini harcamaz', async () => {
  const result = await extract(minimalPdf([
    { akis: 'BT /F2 12 Tf 72 710 Td <' + '0002'.repeat(1200) + '> Tj ET' },
    { metin: 'Onay tamamlandi.' }
  ], { fonts: { F2: toUnicodeFont({ '0001': 'A' }) } }), 'pdf', { ...FULL, chars: 20 });
  assert.equal(textOf(result), 'Onay tamamlandi.');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 1 }]);
});

test('DOCX: okuma açıklaması, alan komutu ve doldurulmamış denetim kanıta karışmaz', async () => {
  const run = (text) => '<w:r><w:t>' + text + '</w:t></w:r>';
  const field = (type, dirty = false) => '<w:r><w:fldChar w:fldCharType="' + type + '"' + (dirty ? ' w:dirty="1"' : '') + '/></w:r>';
  const result = await extract(minimalDocx([
    '<w:p><w:r><w:ruby><w:rt>' + run('okunuş') + '</w:rt><w:rubyBase>' + run('Asıl') + '</w:rubyBase></w:ruby></w:r>'
      + '<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>' + run('Yer tutucu') + '</w:sdtContent></w:sdt>'
      + field('begin', true) + field('begin') + field('separate') + run('150') + field('end') + field('separate') + run(' 200')
      + field('end') + '</w:p>'
  ]), 'docx');
  assert.equal(textOf(result), 'Asıl 200');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'docx_alan_onbellek' }]);
});

test('DOCX: üst simge, üstü çizili değer, birleştirilmiş paragraf ve tablo düzende ayırt edilir', async () => {
  const p = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const result = await extract(minimalDocx([
    '<w:p><w:pPr><w:framePr w:dropCap="drop"/></w:pPr><w:r><w:t>O</w:t></w:r></w:p>', p('nay'),
    '<w:p><w:pPr><w:rPr><w:del/></w:rPr></w:pPr><w:r><w:t>150.</w:t></w:r></w:p>', p('000 TL'),
    '<w:p><w:r><w:t>10</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>6</w:t></w:r>'
      + '<w:r><w:rPr><w:strike/></w:rPr><w:t> 80 TL</w:t></w:r></w:p>',
    '<w:tbl><w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>' + p('P12') + '</w:tc>'
      + '<w:tc>' + p('Analiz') + p('Teslim') + '</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>'
      + p('') + '</w:tc><w:tc>' + p('Test') + '</w:tc></w:tr></w:tbl>'
  ]), 'docx');
  assert.match(textOf(result), /Onay\n150\.000 TL\n10⁶\[üstü çizili: 80 TL\]/u);
  assert.match(textOf(result), /P12 \| "Analiz\\nTeslim"\n\[dikey birleşim: 1\. satır\] \| Test/u);
});

test('DOCX: desteklenen tek uyumluluk seçeneği alınır, atlanan denklem ve alt bilgi bildirilir', async () => {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const p = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const result = await extract(minimalDocx([
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:bilinmeyen">'
      + '<mc:Choice Requires="x">' + p('İlk tercih') + '</mc:Choice><mc:Choice Requires="w">' + p('Geçerli içerik')
      + '</mc:Choice><mc:Choice Requires="w">' + p('İkinci tercih') + '</mc:Choice><mc:Fallback>' + p('Yedek')
      + '</mc:Fallback></mc:AlternateContent>',
    '<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath><m:r><m:t>2</m:t></m:r></m:oMath></m:oMathPara>'
  ], { extraEntries: [{ name: 'word/footer1.xml', data: '<w:ftr xmlns:w="' + word + '"><w:p><w:r><w:drawing/></w:r></w:p></w:ftr>' }] }), 'docx');
  assert.equal(textOf(result), 'Geçerli içerik');
  assert.deepEqual(result.extraction.uyarilar.map(({ kod }) => kod), ['docx_denklem_islenmedi', 'ek_parcalar_islenmedi']);
});

test('XLSX: tutar ölçeği, para birimi, ön sıfırlar ve sabit yüzde işareti korunur', async () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const entries = [['250000', 1], ['2500000', 2], ['42.5', 3], ['123', 4], ['25', 5], ['0.25', 6], ['25', 7]];
  const cells = entries.map(([value, style], index) => '<c r="' + String.fromCharCode(65 + index) + '1" s="' + style + '"><v>' + value + '</v></c>').join('');
  const xml = '<worksheet xmlns="' + ns + '"><sheetData><row r="1">' + cells + '</row></sheetData></worksheet>';
  const formats = ['#,##0,', '#,##0.0,,', '[$USD-409]0.00', '000000', '0"%"', '0%', '0\\%'];
  const result = await extract(minimalXlsx([{ ad: 'Tutar', xml }], {
    formats: formats.map((_, index) => 165 + index), custom: formats.map((format, index) => [165 + index, format])
  }), 'xlsx');
  assert.equal(textOf(result), 'Satır 1: A=250 | B=2,5 | C=42,5 USD | D=000123 | E=25% | F=%25 | G=25%');
});

test('XLSX: saat alanları, kesirli saniye, takvim ayı ve tarih sınırları korunur', async () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const entries = [['0.0625', 1], ['0.0625', 2], ['0.00001736111111111111', 3], ['1.375', 4], ['1', 5], ['2957004', 5], ['2026-12-05T09:15:56', 6, 'd'], ['1', 7]];
  const cells = entries.map(([value, style, type], index) => '<c r="' + String.fromCharCode(65 + index) + '1" s="' + style + '" t="' + (type ?? 'n') + '"><v>' + value + '</v></c>').join('');
  const xml = '<worksheet xmlns="' + ns + '"><sheetData><row r="1">' + cells + '</row></sheetData></worksheet>';
  const result = await extract(minimalXlsx([{ ad: 'Saat', xml }], {
    date1904: ' true ', formats: [165, 45, 166, 167, 14, 20, 33], custom: [[165, 'hh'], [166, 'ss.000'], [167, 'mmm hh:mm']]
  }), 'xlsx');
  assert.match(textOf(result), /A=01 \| B=30:00 \| C=01,500 \| D=Oca 09:00 \| E=02\.01\.1904 \| F=2\.957\.004 \| G=09:15 \| H=00:00:00/u);
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'xlsx_tarih_bicimlenemedi' }]);
});

test('XLSX: stil mirası, koşullu biçim uyarısı, zengin metin ve birleşim sınırları birlikte korunur', async () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const stylesXml = '<styleSheet xmlns="' + ns + '"><cellStyleXfs><xf numFmtId="0"/><xf numFmtId="9"/></cellStyleXfs>'
    + '<cellXfs><xf numFmtId="0"/><xf xfId="1" applyNumberFormat="0"/></cellXfs><dxfs><dxf><numFmt numFmtId="165" formatCode="0%"/></dxf></dxfs></styleSheet>';
  const xml = '<worksheet xmlns="' + ns + '" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
    + '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><t>BİR  A</t></r></is></c>'
    + '<c r="B1" s="1"><v>0.25</v></c><c r="C1" t="inlineStr"><is><r><t>10</t></r><r><rPr><vertAlign val="superscript"/></rPr><t>6</t></r></is></c>'
    + '<c r="D1" t="inlineStr"><is><r><t>_x0</t></r><r><t>041_</t></r></is></c><c r="E1" t="str"><f>""</f><v xml:space="preserve"> </v></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A1:A3"/></mergeCells><conditionalFormatting sqref="B1"><cfRule type="expression" dxfId="0" priority="1"><formula>1</formula></cfRule></conditionalFormatting>'
    + '<legacyDrawing/><extLst><ext uri="urn:sentetik"><x14:sparkline/></ext></extLst></worksheet>';
  const result = await extract(minimalXlsx([{ ad: 'Proje', xml }], { stylesXml }), 'xlsx');
  assert.equal(textOf(result), 'Satır 1: A=BİR  A (birleşik: A1:A3) | B=%25 | C=10⁶ | D=_x0041_');
  assert.equal(result.extraction.bolumler[0].konum.aralik, 'A1:D3');
  assert.deepEqual(result.extraction.uyarilar.map(({ kod }) => kod), ['formul_onbellek', 'xlsx_gorsel_islenmedi', 'xlsx_kosullu_bicim_islenmedi']);
});

test('DOCX: yalnız numaralı liste için numara kaybı uyarılır ve açık görünürlük uygulanır', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = '<w:styles xmlns:w="' + ns + '"><w:style w:type="paragraph" w:styleId="Base"><w:rPr><w:vanish/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Visible"><w:basedOn w:val="Base"/><w:rPr><w:vanish w:val="0"/></w:rPr></w:style></w:styles>';
  const numbering = '<w:numbering xmlns:w="' + ns + '"><w:abstractNum w:abstractNumId="4"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>'
    + '<w:abstractNum w:abstractNumId="5"><w:lvl w:ilvl="0"><w:start w:val="4"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>'
    + '<w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num><w:num w:numId="5"><w:abstractNumId w:val="5"/></w:num></w:numbering>';
  const item = (id, text) => '<w:p><w:pPr><w:pStyle w:val="Visible"/><w:numPr><w:numId w:val="' + id
    + '"/></w:numPr></w:pPr><w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:t>' + text + '</w:t></w:r></w:p>';
  const options = { stylesXml, extraEntries: [{ name: 'word/numbering.xml', data: numbering }] };
  const bullet = await extract(minimalDocx([item(4, 'Madde')], options), 'docx');
  assert.equal(textOf(bullet), '- Madde');
  assert.deepEqual(bullet.extraction.uyarilar, []);
  const numbered = await extract(minimalDocx([item(5, 'İnceleme'), item(5, 'Onay')], options), 'docx');
  assert.equal(textOf(numbered), '- İnceleme\n- Onay');
  assert.deepEqual(numbered.extraction.uyarilar, [{ kod: 'docx_liste_numarasi_islenmedi' }]);
});

test('DOCX: geçerli karakter stili simgeyi ve çizili metni korur, eski stil özellikleri uygulanmaz', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = `<w:styles xmlns:w="${ns}">
    <w:style w:type="character" w:styleId="Power"><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="DerivedPower"><w:basedOn w:val="Power"/></w:style>
    <w:style w:type="character" w:styleId="OldValue"><w:rPr><w:strike/></w:rPr></w:style>
    <w:style w:type="table" w:styleId="Table"><w:rPr><w:rPrChange><w:rPr><w:vanish/></w:rPr></w:rPrChange></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Normal"><w:pPr><w:pPrChange><w:pPr><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr></w:pPrChange></w:pPr></w:style>
  </w:styles>`;
  const result = await extract(minimalDocx([
    '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t>10</w:t></w:r>'
      + '<w:r><w:rPr><w:rStyle w:val="DerivedPower"/></w:rPr><w:t>6</w:t></w:r>'
      + '<w:r><w:rPr><w:rStyle w:val="Power"/><w:vertAlign w:val="baseline"/></w:rPr><w:t xml:space="preserve"> 25</w:t></w:r>'
      + '<w:r><w:rPr><w:rStyle w:val="OldValue"/></w:rPr><w:t>35</w:t></w:r></w:p>',
    '<w:tbl><w:tblPr><w:tblStyle w:val="Table"/></w:tblPr><w:tr><w:tc><w:p><w:r><w:t>Güncel hücre</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  ], { stylesXml }), 'docx');
  assert.equal(textOf(result), '10⁶ 25[üstü çizili: 35]\nGüncel hücre');
  assert.deepEqual(result.extraction.uyarilar, []);
});

test('DOCX: yalnız bağlı stiller uygulanır ve doğrudan görünürlük karakter stilinden önce gelir', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = `<w:styles xmlns:w="${ns}">
    <w:style w:type="paragraph" w:styleId="Hidden"><w:rPr><w:vanish/></w:rPr></w:style>
    <w:style w:type="character" w:styleId="Inherit"><w:rPr><w:vanish w:val="0"/></w:rPr></w:style>
  </w:styles>`;
  const body = ['<w:p><w:pPr><w:pStyle w:val="Hidden"/></w:pPr>'
    + '<w:r><w:rPr><w:rStyle w:val="Inherit"/></w:rPr><w:t>Başlık</w:t></w:r>'
    + '<w:r><w:rPr><w:rStyle w:val="Inherit"/><w:vanish w:val="0"/></w:rPr><w:t xml:space="preserve"> Açıklama</w:t></w:r></w:p>'];
  const linked = await extract(minimalDocx(body, { stylesXml }), 'docx');
  assert.equal(textOf(linked), 'Açıklama');
  assert.deepEqual(linked.extraction.uyarilar, [{ kod: 'gizli_metin_dislandi', sayi: 1 }]);
  const unlinked = await extract(minimalDocx(body, { stylesXml, linkedStyles: false }), 'docx');
  assert.equal(textOf(unlinked), 'Başlık Açıklama');
  assert.deepEqual(unlinked.extraction.uyarilar, []);
});

test('DOCX: stil ayırıcı paragrafları birleştirir, anlamlı boşlukları ve işlenmeyen denklem sınırını korur', async () => {
  const math = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
  const result = await extract(minimalDocx([
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:rPr><w:specVanish/></w:rPr></w:pPr><w:r><w:t xml:space="preserve">PRJ  01: </w:t></w:r></w:p>',
    '<w:p><w:r><w:t>150</w:t></w:r><m:oMath xmlns:m="' + math + '"><m:r><m:t>≤</m:t></m:r></m:oMath><w:r><w:t>200 TL</w:t></w:r></w:p>',
    { metin: 'Sonraki paragraf' }
  ]), 'docx');
  assert.equal(textOf(result), 'PRJ  01: 150 [denklem işlenmedi] 200 TL\nSonraki paragraf');
  assert.equal(result.extraction.bolumler[0].konum.baslik, 'PRJ 01:');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'docx_denklem_islenmedi' }]);
});

test('DOCX: iç içe liste düzeyi ve işaretsiz liste birbirinden ayrılır', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const numbering = `<w:numbering xmlns:w="${ns}"><w:abstractNum w:abstractNumId="4">
    <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl>
    <w:lvl w:ilvl="2"><w:numFmt w:val="none"/></w:lvl></w:abstractNum><w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num></w:numbering>`;
  const item = (level, value) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>${value}</w:t></w:r></w:p>`;
  const result = await extract(minimalDocx([item(0, 'Proje A'), item(1, 'Gecikme'), item(2, 'İşaretsiz not'), item(0, 'Proje B')], {
    extraEntries: [{ name: 'word/numbering.xml', data: numbering }]
  }), 'docx');
  assert.equal(textOf(result), '- Proje A\n- [düzey 2] Gecikme\nİşaretsiz not\n- Proje B');
  assert.deepEqual(result.extraction.uyarilar, []);
});

test('DOCX: resimli madde işareti yerine yedek onay simgesi aktarılmaz', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const numbering = `<w:numbering xmlns:w="${ns}"><w:numPicBullet w:numPicBulletId="7"/>
    <w:abstractNum w:abstractNumId="4"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/>
    <w:lvlText w:val="✓"/><w:lvlPicBulletId w:val="7"/></w:lvl></w:abstractNum>
    <w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num></w:numbering>`;
  const item = '<w:p><w:pPr><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr><w:r><w:t>Kalite onayı</w:t></w:r></w:p>';
  const result = await extract(minimalDocx([item], { extraEntries: [{ name: 'word/numbering.xml', data: numbering }] }), 'docx');
  assert.equal(textOf(result), '[resimli madde işareti işlenmedi] Kalite onayı');
  assert.ok(result.extraction.uyarilar.some(({ kod, sayi }) => kod === 'gorsel_islenmedi' && sayi === 1));
});

test('DOCX: onay kutusunda güncel durum varsayılan değerden önce gelir', async () => {
  const checkbox = (label, settings) => `<w:p><w:r><w:t xml:space="preserve">${label}: </w:t></w:r>`
    + `<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox>${settings}</w:checkBox></w:ffData></w:fldChar></w:r>`
    + '<w:r><w:instrText>FORMCHECKBOX</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
  const result = await extract(minimalDocx([
    checkbox('İnceleme', '<w:default w:val="0"/><w:checked w:val="1"/>'),
    checkbox('Onay', '<w:default w:val="1"/><w:checked w:val="0"/>'),
    checkbox('Gönderim', '<w:default w:val="1"/>'),
    checkbox('Arşiv', '')
  ]), 'docx');
  assert.equal(textOf(result), 'İnceleme: ☒\nOnay: ☐\nGönderim: ☒\nArşiv: ☐');
  assert.deepEqual(result.extraction.uyarilar, []);
});

test('DOCX: kapanmamış karmaşık alan yarım kanıt üretmez', async () => {
  await rejects(extract(minimalDocx([
    { metin: 'Önceki paragraf' }, '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p>', { metin: 'Sonraki paragraf' }
  ]), 'docx'), 'SOURCE_CORRUPT');
});

test('DOCX: zengin metin bağlaması uyarılmaz, düz metin bağlamasının önbellek uyarısı korunur', async () => {
  const control = (type) => '<w:p><w:sdt><w:sdtPr><w:dataBinding w:xpath="/belge"/>' + type
    + '</w:sdtPr><w:sdtContent><w:r><w:t>Güncel karar</w:t></w:r></w:sdtContent></w:sdt></w:p>';
  const rich = await extract(minimalDocx([control('<w:richText/>')]), 'docx');
  const gallery = await extract(minimalDocx([control('<w:docPartList/>')]), 'docx');
  const plain = await extract(minimalDocx([control('<w:text/>')]), 'docx');
  assert.equal(textOf(rich), textOf(plain));
  assert.deepEqual(rich.extraction.uyarilar, []);
  assert.deepEqual(gallery.extraction.uyarilar, []);
  assert.deepEqual(plain.extraction.uyarilar, [{ kod: 'docx_alan_onbellek' }]);
});

test('Word bağlı ve yeniden hesaplanan alanlarda kayıtlı sonucu uyarıyla gösterir', async () => {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const settings = (value) => ({ name: 'word/settings.xml', data: `<w:settings xmlns:w="${word}"><w:updateFields w:val="${value}"/></w:settings>` });
  const modern = '<w:p><w:sdt><w:sdtPr><w:text/><w15:dataBinding xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" w15:xpath="/deger"/></w:sdtPr>'
    + '<w:sdtContent><w:r><w:t>250 TL</w:t></w:r></w:sdtContent></w:sdt></w:p>';
  const field = (instruction, locked = false) => '<w:p><w:fldSimple w:instr="' + instruction + '"'
    + (locked ? ' w:fldLock="1"' : '') + '><w:r><w:t>250 TL</w:t></w:r></w:fldSimple></w:p>';
  const complexLink = '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> LI</w:instrText></w:r>'
    + '<w:r><w:instrText>NK Excel.Arşiv</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:t>250 TL</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
  for (const [document, extraEntries, warning] of [
    [modern, [], true], [complexLink, [], true], [field('=SUM(ABOVE)'), [], true],
    [complexLink.replace(' LI', ' INCLUDE').replace('NK Excel.Arşiv', 'TEXT EkBelge'), [], true],
    [field('INCLUDETEXT EkBelge'), [], true], [field('HYPERLINK YerIsareti'), [], false],
    [field('DOCPROPERTY Deger'), [settings(1)], true],
    [field('DOCPROPERTY Deger', true), [settings(1)], false],
    [field('DOCPROPERTY Deger'), [settings(0)], false]
  ]) {
    const result = await extract(minimalDocx([document], { extraEntries }), 'docx');
    assert.equal(textOf(result), '250 TL');
    assert.equal(result.extraction.uyarilar.some(({ kod }) => kod === 'docx_alan_onbellek'), warning);
  }
});

test('Word izlenen hücre eklemesini ve açılmayan alt belgeyi ayrı bildirir', async () => {
  const document = '<w:tbl><w:tr><w:tc><w:tcPr><w:cellIns w:id="1"/></w:tcPr><w:p><w:r><w:t>375 TL</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    + '<w:p><w:subDoc r:id="ek-bolum"/><w:r><w:t>Karar</w:t></w:r></w:p>';
  const result = await extract(minimalDocx([document]), 'docx');
  assert.match(textOf(result), /375 TL/u);
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'izlenen_ekleme_dahil', sayi: 1 }, { kod: 'docx_aktarilan_icerik_islenmedi', sayi: 1 }]);
});

test('Word tamamen boş dikey birleşimi kaynak kanıtı olarak üretmez', async () => {
  const emptyMerge = '<w:tbl><w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p/></w:tc></w:tr>'
    + '<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>';
  await rejects(extract(minimalDocx([emptyMerge]), 'docx'), 'SOURCE_NO_TEXT');
  const result = await extract(minimalDocx([emptyMerge, { metin: 'Onay özeti' }]), 'docx');
  assert.equal(textOf(result), 'Onay özeti');
});

test('Word stillerinde etkin uyumluluk dalı ve görünürlük geçersiz kılma korunur', async () => {
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const mc = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  const stylesXml = `<w:styles xmlns:w="${w}" xmlns:mc="${mc}" xmlns:x="urn:ornek">
    <w:style w:type="character" w:styleId="Kosullu"><w:rPr><mc:AlternateContent>
      <mc:Choice Requires="x"><w:vanish w:val="0"/></mc:Choice>
      <mc:Fallback><w:vanish/></mc:Fallback></mc:AlternateContent></w:rPr></w:style></w:styles>`;
  const source = '<w:p><w:r><w:rPr><w:rStyle w:val="Kosullu"/></w:rPr><w:t>Biçim örneği</w:t></w:r>'
    + '<w:r><w:rPr><w:rStyle w:val="Kosullu"/><w:vanish w:val="0"/></w:rPr><w:t>Görünür karar</w:t></w:r></w:p>';
  assert.equal(textOf(await extract(minimalDocx([source], { stylesXml }), 'docx')), 'Görünür karar');
});

test('Word tablo görünümü yalnız açıkça devre dışı gizli stil koşulunu yok sayar', async () => {
  const stylesXml = '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:style w:type="table" w:styleId="Ozet"><w:tblStylePr w:type="firstRow"><w:rPr><w:vanish/></w:rPr></w:tblStylePr></w:style></w:styles>';
  const source = (enabled) => `<w:tbl><w:tblPr><w:tblStyle w:val="Ozet"/><w:tblLook w:firstRow="${enabled}"/></w:tblPr>
    <w:tr><w:tc><w:p><w:r><w:t>850 TL</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
  assert.equal(textOf(await extract(minimalDocx([source(0)], { stylesXml }), 'docx')), '850 TL');
  await rejects(extract(minimalDocx([source(1)], { stylesXml }), 'docx'), 'SOURCE_TOO_COMPLEX');
});

test('Word komşu üst simge ve üstü çizili çalıştırmaları tek ifadede tutar', async () => {
  const run = (text, style = '') => `<w:r><w:rPr>${style}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const source = '<w:p>' + run('x') + run('2', '<w:position w:val="3"/>') + run('n', '<w:b/><w:vertAlign w:val="superscript"/>')
    + run('+1', '<w:position w:val="3"/>') + run(' CO') + run('2', '<w:position w:val="-2"/>')
    + run(' 80', '<w:strike/>') + run(' TL', '<w:b/><w:strike/>') + run(' 120 TL')
    + run(' P O', '<w:rFonts w:ascii="Wingdings 2"/>') + '</w:p>';
  assert.equal(textOf(await extract(minimalDocx([source]), 'docx')), 'x^(2n+1) CO₂[üstü çizili: 80 TL] 120 TL ✓ ✗');
});

test('Word bitişik tabloları birleştirir, yer tutucu ile yatay birleşimin sütununu korur', async () => {
  const cell = (value, properties = '') => `<w:tc><w:tcPr>${properties}</w:tcPr><w:p><w:r><w:t>${value}</w:t></w:r></w:p></w:tc>`;
  const row = (...cells) => '<w:tr>' + cells.join('') + '</w:tr>';
  const table = (rows) => '<w:tbl><w:tblPr><w:tblStyle w:val="Ozet"/></w:tblPr>' + rows + '</w:tbl>';
  const headers = table(row(cell('İş'), cell('Teklif'), cell('Onay')));
  const placeholder = '<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>' + cell('Yer tutucu') + '</w:sdtContent></w:sdt>';
  const values = table(row(cell('Bakım'), placeholder, cell('375 TL'))
    + row(cell('Saha'), cell('250 TL', '<w:hMerge w:val="restart"/>'), cell('850 TL', '<w:hMerge/>')));
  const result = await extract(minimalDocx([headers, values, '<w:p/>', headers]), 'docx');
  assert.equal(result.extraction.ozet.tablo, 2);
  assert.deepEqual(result.extraction.bolumler[0].konum.satir, [1, 3]);
  assert.match(textOf(result), /Bakım \|  \| 375 TL/u);
  assert.ok(textOf(result).includes('Saha | "250 TL\\n850 TL" | '));
});

test('Word uzun hücrenin her bağımsız kanıtında sütun ve dengeli alıntı vardır', async () => {
  const long = 'Arşiv | 250 TL '.repeat(650);
  const source = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>' + long + '</w:t></w:r></w:p></w:tc>'
    + '<w:tc><w:p><w:r><w:t>850 TL</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const result = await extract(minimalDocx([source]), 'docx');
  const lines = textOf(result).split('\n');
  assert.ok(lines.length > 2);
  assert.equal(JSON.parse(lines.pop().replace(/^Sütun 2=/u, '')), '850 TL');
  const prefix = 'Sütun 1=';
  assert.ok(lines.every((line) => line.startsWith(prefix)));
  assert.equal(lines.map((line) => JSON.parse(line.slice(prefix.length))).join(''), long.trim());
});

test('Word boş normal metin formu varsayılanı kullanır ve hesap alanı kullanmaz', async () => {
  const run = (content) => `<w:r>${content}</w:r>`;
  const marker = (type) => run(`<w:fldChar w:fldCharType="${type}"/>`);
  const form = (type, cached = '') => '<w:p>' + run('<w:fldChar w:fldCharType="begin"><w:ffData><w:textInput>'
    + `<w:type w:val="${type}"/><w:default w:val="Reddedildi"/></w:textInput></w:ffData></w:fldChar>`)
    + run('<w:instrText> FORMTEXT </w:instrText>') + marker('separate') + (cached ? run(`<w:t>${cached}</w:t>`) : '')
    + marker('end') + '</w:p>';
  const result = await extract(minimalDocx([form('regular'), form('regular', 'Onaylandı'), form('calculation')]), 'docx');
  assert.equal(textOf(result), 'Reddedildi\nOnaylandı');
});

test('Word yalnız bölümde etkin olan bağlı üst bilgi için atlama uyarısı verir', async () => {
  const relation = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  for (const [enabled, revised] of [[false, false], [true, false], [false, true], [true, true]]) {
    const entries = readZipEntries(minimalDocx([{ metin: 'Onay özeti' },
      '<w:sectPr><w:headerReference w:type="first" r:id="ilk"/>' + (enabled ? '<w:titlePg/>' : '')
      + (revised ? '<w:sectPrChange w:id="1"><w:sectPr><w:pgMar w:left="1440"/></w:sectPr></w:sectPrChange>' : '')
      + '</w:sectPr>'], {
      extraEntries: [{ name: 'word/header1.xml', data: '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Özet</w:t></w:r></w:p></w:hdr>' }]
    }));
    const relPath = 'word/_rels/document.xml.rels';
    entries.set(relPath, Buffer.from(entries.get(relPath).toString().replace('</Relationships>',
      `<Relationship Id="ilk" Type="${relation}/header" Target="header1.xml"/></Relationships>`)));
    const result = await extract(rawZip([...entries].map(([name, data]) => ({ name, data }))), 'docx');
    assert.equal(result.extraction.uyarilar.some(({ kod }) => kod === 'ek_parcalar_islenmedi'), enabled);
  }
});

test('DOCX: desteklenmeyen uyumluluk içeriği uyarılır ve sonraki geçerli seçim okunur', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const mc = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  const p = (value) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
  const alt = (prefix, value) => `<mc:AlternateContent xmlns:mc="${mc}" xmlns="${ns}"><mc:Choice Requires="${prefix}">${p(value)}</mc:Choice></mc:AlternateContent>`;
  const result = await extract(minimalDocx([alt('', 'Geçersiz seçenek'), alt('w', 'Geçerli seçenek')]), 'docx');
  assert.equal(textOf(result), 'Geçerli seçenek');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'docx_uyumluluk_icerigi_islenmedi' }]);
});

test('Word uyumluluk dalının çalıştırma biçimini seçer ve doğrudan görünürlük ayarını korur', async () => {
  const properties = (setting) => '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:desteklenmeyen">'
    + '<mc:Choice Requires="x"><w:rPr><w:vanish w:val="0"/></w:rPr></mc:Choice>'
    + '<mc:Fallback><w:rPr>' + setting + '</w:rPr></mc:Fallback></mc:AlternateContent>';
  const result = await extract(minimalDocx(['<w:p><w:r>' + properties('<w:vanish/>') + '<w:t>Biçim önizlemesi</w:t></w:r>'
    + '<w:r>' + properties('<w:vanish w:val="0"/>') + '<w:t>Onay özeti</w:t></w:r></w:p>']), 'docx');
  assert.equal(textOf(result), 'Onay özeti');
});

test('Word tablo ve varsayılan yazı biçimindeki üstü çizili değerleri işaretler', async () => {
  const stylesXml = '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:docDefaults><w:rPrDefault><w:rPr><w:strike/></w:rPr></w:rPrDefault></w:docDefaults>'
    + '<w:style w:type="table" w:styleId="Eski"><w:rPr><w:dstrike/></w:rPr></w:style></w:styles>';
  const result = await extract(minimalDocx([
    '<w:p><w:r><w:t>Eski not</w:t></w:r></w:p>',
    '<w:tbl><w:tblPr><w:tblStyle w:val="Eski"/></w:tblPr><w:tr><w:tc><w:p>'
      + '<w:r><w:rPr><w:strike w:val="0"/></w:rPr><w:t>80 TL</w:t></w:r>'
      + '<w:r><w:rPr><w:strike w:val="0"/><w:dstrike w:val="0"/></w:rPr><w:t> 120 TL</w:t></w:r>'
      + '</w:p></w:tc></w:tr></w:tbl>'
  ], { stylesXml }), 'docx');
  assert.match(textOf(result), /\[üstü çizili: Eski not\]/u);
  assert.match(textOf(result), /\[üstü çizili: 80 TL\] 120 TL/u);
});

test('Word bağlı liste başlığını ve yalnız onay işareti olan tablo hücresini kanıtta korur', async () => {
  const numbering = '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="1">'
    + '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="✓"/></w:lvl></w:abstractNum>'
    + '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>';
  const number = '<w:numPr><w:numId w:val="1"/></w:numPr>';
  const document = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/>' + number + '</w:pPr><w:r><w:t>Onay özeti</w:t></w:r></w:p>',
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Bakım</w:t></w:r></w:p></w:tc><w:tc><w:p><w:pPr>' + number + '</w:pPr></w:p></w:tc></w:tr></w:tbl>'
  ];
  const extraEntries = [{ name: 'word/numbering.xml', data: numbering }];
  const linked = await extract(minimalDocx(document, { extraEntries }), 'docx');
  assert.match(textOf(linked), /✓ Onay özeti/u);
  assert.match(textOf(linked), /Bakım \| ✓/u);
  assert.equal(linked.extraction.bolumler[0].konum.baslik, 'Onay özeti');
  const unlinked = await extract(minimalDocx(document, { extraEntries, linkedNumbering: false }), 'docx');
  assert.doesNotMatch(textOf(unlinked), /✓/u);
});

test('Word satır içi görselin iki yanındaki değerleri ayrı gösterir', async () => {
  const result = await extract(minimalDocx(['<w:p><w:r><w:t>850</w:t><w:drawing/><w:t>1200 TL</w:t></w:r></w:p>'
    + '<w:p><w:r><w:contentPart r:id="murekkep"/><w:t>Karar</w:t></w:r></w:p>']), 'docx');
  assert.equal(textOf(result), '850 1200 TL\nKarar');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'gorsel_islenmedi', sayi: 2 }]);
});

test('OPC: kök ilişki adı ve parça ilişkisi harf biçiminden bağımsız çözülür', async () => {
  const ct = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const pr = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const zip = rawZip([
    { name: '[Content_Types].xml', data: `<Types xmlns="${ct}"><Override PartName="/gOvDe" ContentType="${DOCX_MAIN_TYPE}"/></Types>` },
    { name: '_RELS/.RELS', data: `<Relationships xmlns="${pr}" xmlns:x="urn:ek"><Relationship Id="belge" Type="${rel}/officeDocument" x:Target="yan.xml" Target="GOVDE"/></Relationships>` },
    { name: 'Govde', data: `<w:document xmlns:w="${word}"><w:body><w:p><w:r><w:t>Gövde metni</w:t></w:r></w:p></w:body></w:document>` }
  ]);
  assert.equal(textOf(await extract(zip, 'docx')), 'Gövde metni');
});

test('OPC: aynı uzantının birden çok içerik türü bildirimi reddedilir', async () => {
  const ct = 'http://schemas.openxmlformats.org/package/2006/content-types';
  const doc = rawZip([{ name: '[Content_Types].xml', data: `<Types xmlns="${ct}">`
    + '<Default Extension="txt" ContentType="text/plain"/><Default Extension="TXT" ContentType="text/plain"/></Types>' }]);
  await rejects(extract(doc, 'docx'), 'SOURCE_CORRUPT');
});

test('ZIP: geçerli arşiv yorumu okunur, yarım arşiv yorumuyla belge kabul edilmez', async () => {
  const zip = minimalDocx([{ metin: 'Arşiv metni' }]);
  const comment = Buffer.from('Arşiv açıklaması');
  zip.writeUInt16LE(comment.length, zip.length - 2);
  const withComment = Buffer.concat([zip, comment]);
  assert.equal(textOf(await extract(withComment, 'docx')), 'Arşiv metni');
  await rejects(extract(withComment.subarray(0, -1), 'docx'), 'SOURCE_CORRUPT');
});

test('ZIP: eksiksiz merkez dizin imza kaydı belge metnini etkilemez', async () => {
  const zip = minimalDocx([{ metin: 'İmza kaydı' }]);
  const signature = Buffer.alloc(9);
  signature.writeUInt32LE(0x05054b50);
  signature.writeUInt16LE(3, 4);
  const end = zip.subarray(zip.length - 22);
  end.writeUInt32LE(end.readUInt32LE(12) + signature.length, 12);
  const signed = Buffer.concat([zip.subarray(0, -22), signature, end]);
  assert.equal(textOf(await extract(signed, 'docx')), 'İmza kaydı');
});

test('PDF: BOM içermeyen belge dizgisinde PDFDocEncoding eksi işaretini korur', async () => {
  const result = await extract(minimalPdf([{
    akis: '/Span << /ActualText <546f74616c3a208a31303030> >> BDC BT /F1 12 Tf 72 720 Td (Total: -1000) Tj ET EMC'
  }]), 'pdf');
  assert.equal(textOf(result), 'Total: −1000');
});

test('PDF: ardışık ve dizili CMap aralıkları geçerli Unicode karakterleri çözer', async () => {
  const font = (add) => {
    const cmap = '1 begincodespacerange <0000> <FFFF> endcodespacerange '
      + '2 beginbfrange <0100> <0101> <0030> <0200> <0201> [<011F> <00FC>] endbfrange';
    const cmapId = add({ stream: Buffer.from(cmap), dict: '' });
    return '<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode ' + cmapId + ' 0 R >>';
  };
  const pdf = minimalPdf([{ akis: 'BT /F2 12 Tf 72 720 Td <0100010102000201> Tj ET' }], { fonts: { F2: font } });
  assert.equal(textOf(await extract(pdf, 'pdf')), '01ğü');
});

test('XLSX: ölçeklenmiş sayı, büyüklük ve para birimi etiketini birlikte taşır', async () => {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const xml = '<worksheet xmlns="' + ns + '"><sheetData><row r="1">'
    + '<c r="A1" s="1"><v>1000000</v></c><c r="B1" s="2"><v>-2500000</v></c>'
    + '<c r="C1" s="3"><v>5000</v></c></row></sheetData></worksheet>';
  const result = await extract(minimalXlsx([{ ad: 'Tutarlar', xml }], {
    formats: [165, 166, 167],
    custom: [[165, '0,, "Milyon TL"'], [166, '0.0,, "Milyon TL";(0.0,, "Milyon TL")'], [167, '0, "bin" [$USD-409]']]
  }), 'xlsx');
  assert.equal(textOf(result), 'Satır 1: A=1 Milyon TL | B=-2,5 Milyon TL | C=5 bin USD');
});


test('DOCX: stil düzeyinde kapalı gizleme kalıtımı bırakır, doğrudan görünürlük uygulanır', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = `<w:styles xmlns:w="${ns}">
    <w:style w:type="paragraph" w:styleId="Temel"><w:rPr><w:vanish/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Alt"><w:basedOn w:val="Temel"/><w:rPr><w:vanish w:val="0"/></w:rPr></w:style>
  </w:styles>`;
  const doc = minimalDocx(['<w:p><w:pPr><w:pStyle w:val="Alt"/></w:pPr><w:r><w:t>Gizli not</w:t></w:r>'
    + '<w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:t>Açık not</w:t></w:r></w:p>'], { stylesXml });
  const result = await extract(doc, 'docx');
  assert.equal(textOf(result), 'Açık not');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'gizli_metin_dislandi', sayi: 1 }]);
});

test('DOCX: seçili uyumluluk dalı ve okuma açıklamasının tabanı özgün sırada okunur', async () => {
  const xml = '<w:p xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:r>'
    + '<mc:AlternateContent><mc:Choice Requires="w"><w:t>Güncel</w:t></mc:Choice>'
    + '<mc:Fallback><w:t>Yedek</w:t></mc:Fallback></mc:AlternateContent></w:r>'
    + '<w:r><w:rPr><w:strike/></w:rPr><w:ruby><w:rt><w:r><w:t>Okunuş</w:t></w:r></w:rt>'
    + '<w:rubyBase><w:r><w:t>Eski</w:t></w:r></w:rubyBase></w:ruby></w:r></w:p>';
  const result = await extract(minimalDocx([xml]), 'docx');
  assert.equal(textOf(result), 'Güncel[üstü çizili: Eski]');
});

test('Word yazı tipi ve üst simgeyi belge ile tablo stillerinden alır, açık biçimi korur', async () => {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const stylesXml = `<w:styles xmlns:w="${ns}">
    <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Wingdings 2"/></w:rPr></w:rPrDefault></w:docDefaults>
    <w:style w:type="table" w:styleId="Karar"><w:rPr><w:rFonts w:ascii="Wingdings"/><w:vertAlign w:val="superscript"/></w:rPr></w:style>
    </w:styles>`;
  const direct = '<w:rFonts w:ascii="Arial"/>';
  const run = (metin, style = '') => `<w:r><w:rPr>${style}</w:rPr><w:t>${metin}</w:t></w:r>`;
  const table = `<w:tbl><w:tblPr><w:tblStyle w:val="Karar"/></w:tblPr><w:tr><w:tc><w:p>${run('10', direct + '<w:vertAlign w:val="baseline"/>')}${run('6', direct)}</w:p></w:tc>
    <w:tc><w:p>${run('&#xF0FC;', '<w:vertAlign w:val="baseline"/>')}</w:p></w:tc></w:tr></w:tbl>`;
  const result = await extract(minimalDocx([`<w:p>${run('PO')}${run(' P', direct)}</w:p>`, table], { stylesXml }), 'docx');
  assert.match(textOf(result), /✓✗ P/u);
  assert.match(textOf(result), /10⁶ \| ✓/u);
  assert.deepEqual(result.extraction.uyarilar, []);
  const defaults = `<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr><w:vertAlign w:val="subscript"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`;
  const subscript = await extract(minimalDocx([`<w:p>${run('H', '<w:vertAlign w:val="baseline"/>')}${run('2')}${run('O', '<w:vertAlign w:val="baseline"/>')}</w:p>`],
    { stylesXml: defaults }), 'docx');
  assert.equal(textOf(subscript), 'H₂O');
});

test('Word etkin ve çözülemeyen koşullu üstü çizili tablo biçimini bildirir', async () => {
  const stylesXml = '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:style w:type="table" w:styleId="Bütçe"><w:tblStylePr w:type="firstRow"><w:rPr><w:strike/></w:rPr></w:tblStylePr></w:style></w:styles>';
  for (const enabled of [0, 1]) {
    const table = `<w:tbl><w:tblPr><w:tblStyle w:val="Bütçe"/><w:tblLook w:firstRow="${enabled}"/></w:tblPr>
      <w:tr><w:tc><w:p><w:r><w:t>80 TL</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>120 TL</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const result = await extract(minimalDocx([table], { stylesXml }), 'docx');
    assert.match(textOf(result), /80 TL[\s\S]*120 TL/u);
    assert.equal(result.extraction.uyarilar.some(({ kod }) => kod === 'docx_kosullu_tablo_bicimi_islenmedi'), Boolean(enabled));
  }
});

test('Office çıkarımı paket bildirimi, ilişki, çalışma kitabı ve bağlı stil köklerini doğrular', async () => {
  const docx = minimalDocx([{ metin: 'Geçerli metin' }]);
  const xlsx = minimalXlsx([{ ad: 'Ölçüm', satirlar: [[42]] }]);
  for (const [buffer, type, part, root] of [
    [docx, 'docx', '[Content_Types].xml', 'Types'],
    [docx, 'docx', '_rels/.rels', 'Relationships'],
    [docx, 'docx', 'word/styles.xml', 'w:styles'],
    [xlsx, 'xlsx', 'xl/workbook.xml', 'workbook']
  ]) {
    const entries = [...readZipEntries(buffer)].map(([name, data]) => ({ name, data: name !== part ? data
      : data.toString('utf8').replace('<' + root, '<' + root + 'Bozuk').replace('</' + root + '>', '</' + root + 'Bozuk>') }));
    await rejects(extract(rawZip(entries), type), 'SOURCE_CORRUPT');
  }
  const noStyles = await extract(minimalDocx([{ metin: 'Stilsiz belge' }], { linkedStyles: false }), 'docx');
  assert.equal(textOf(noStyles), 'Stilsiz belge');
});

test('Word uyumlulukta atlanan ve işlenen sarmalayıcıları ayırır', async () => {
  const paragraph = (word) => '<w:p><w:r><w:t>' + word + '</w:t></w:r></w:p>';
  const document = '<x:gecir xmlns:x="urn:ornek" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
    + ' mc:Ignorable="x" mc:ProcessContent="x:gecir"><x:atla>' + paragraph('Atlanan') + '</x:atla>'
    + paragraph('İşlenen') + '</x:gecir>';
  const result = await extract(minimalDocx([{ metin: 'Normal' }, document]), 'docx');
  assert.equal(textOf(result), 'Normal\nİşlenen');
});

test('Word modern XML bağlamasında açık ve örtük zengin metnin kayıtlı sonucunu bildirir', async () => {
  for (const [binding, type, warned] of [
    ['', '<w:richText/>', false], ['<w:dataBinding w:xpath="/deger"/>', '<w:richText/>', false],
    ...['', '<w:richText/>', '<w:text/>'].map((type) => [
      '<w15:dataBinding xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" w15:xpath="/deger"/>', type, true
    ])
  ]) {
    const word = '<w:p><w:sdt><w:sdtPr>' + binding + type + '</w:sdtPr>'
      + '<w:sdtContent><w:r><w:t>Kayıtlı tutar</w:t></w:r></w:sdtContent></w:sdt></w:p>';
    const result = await extract(minimalDocx([word]), 'docx');
    assert.equal(textOf(result), 'Kayıtlı tutar');
    assert.deepEqual(result.extraction.uyarilar, warned ? [{ kod: 'docx_alan_onbellek' }] : []);
  }
});

test('Word çözülemeyen koşullu üst simgeyi bildirir ve doğrudan taban çizgisini korur', async () => {
  const stylesXml = '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:style w:type="table" w:styleId="Ölçüm"><w:tblStylePr w:type="firstRow"><w:rPr>'
    + '<w:vertAlign w:val="superscript"/></w:rPr></w:tblStylePr></w:style></w:styles>';
  for (const flag of [0, 1]) {
    const row = '<w:tr><w:tc><w:p><w:r><w:rPr><w:vertAlign w:val="baseline"/></w:rPr>'
      + '<w:t>10</w:t></w:r><w:r><w:t>6</w:t></w:r></w:p></w:tc></w:tr>';
    const table = '<w:tbl><w:tblPr><w:tblStyle w:val="Ölçüm"/><w:tblLook w:firstRow="' + flag + '"/></w:tblPr>' + row.repeat(2) + '</w:tbl>';
    const result = await extract(minimalDocx([table], { stylesXml }), 'docx');
    assert.equal(textOf(result), '106\n106');
    assert.deepEqual(result.extraction.uyarilar, flag ? [{ kod: 'docx_kosullu_tablo_bicimi_islenmedi' }] : []);
  }
});
