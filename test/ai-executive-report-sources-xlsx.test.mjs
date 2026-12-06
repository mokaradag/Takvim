import assert from 'node:assert/strict';
import test from 'node:test';
import { minimalXlsx } from './helpers/reportSourceFixtures.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');

const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const remaining = { chars: 100000, pages: 100, sheets: 10, cells: 10000 };
const worksheet = (body) => `<worksheet xmlns="${sheetNamespace}">${body}</worksheet>`;
const sheet = (cells, extras = '') => worksheet(`<sheetData><row r="1">${cells}</row></sheetData>${extras}`);
const extract = (buffer, budget = remaining) => extractReportSource({ buffer, declaredType: 'xlsx', remaining: budget });
const textOf = (report) => report.extraction.bolumler.map(({ metin }) => metin).join('\n');
const warningCodes = (report) => report.extraction.uyarilar.map(({ kod }) => kod);

function formatBook(cases) {
  const sets = cases.map(([value, formatCode, id], index) => {
    const cell = `<c r="${String.fromCharCode(65 + index)}1" s="${index + 1}"><v>${value}</v></c>`;
    return { cell, formatCode, id: id ?? 164 + index };
  });
  return minimalXlsx([{ ad: 'Ölçümler', xml: sheet(sets.map(({ cell }) => cell).join('')) }], {
    formats: sets.map(({ id }) => id),
    custom: sets.map(({ id, formatCode }) => [id, formatCode])
  });
}

test('Excel sayı biçimi birimleri ve sıfır dolgulu sabit yüzdeyi ölçeği değiştirmeden korur', async () => {
  const result = await extract(formatBook([
    [5, '00"%"'], [75, '0" kW"'], [75, '0" MW"'], [12, '0" kg"'],
    [1500, '0"adet",'], [-5000, '#,##0, "bin TL";\\-#,##0, "bin TL"'],
    [1000000, '0,, \\M\\i\\l\\y\\o\\n'], [1500, '#,##0 \\T\\L']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=05% | B=75 kW | C=75 MW | D=12 kg | E=1.500 adet, | F=-5 bin TL | G=1 Milyon | H=1.500 TL');
  assert.deepEqual(warningCodes(result), []);
});

test('Excel özel numFmt tanımları yerleşik kimliklere, uygun koşullar sıralı bölümlere göre önceliklidir', async () => {
  const result = await extract(formatBook([
    [42, '[$₺-41F]0.00', 5], [5000, '0, "bin"', 14],
    [-0.5, '0.0%;-0.0;[=0]0'], [0, '0.0%;[Blue][<0]-0.0;0.0'],
    [0.8, '[>=1]0.0;0.0%'], [3, '[<1]0%;[>5]0']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=42 ₺ | B=5 bin | C=-0,5 | D=0 | E=%80 | F=3');
  assert.deepEqual(warningCodes(result), ['xlsx_sayi_bicimi_islenmedi']);
});

test('Excel yerel ayarı bilimsel sayıyı tarihe çevirmeden gerçek ay ve saat alanlarını korur', async () => {
  const result = await extract(formatBook([
    [1234, '[$-411]0.00E+00'], [1234, '[$-411]General'], [45292.375, 'hh mmm'],
    [0, 'dd/mm/yyyy'], [0, 'hh:mm'], [60, 'dd/mm/yyyy']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=1.234 | B=1.234 | C=Oca 09 | D=0 | E=00:00 | F=29.02.1900');
  assert.deepEqual(warningCodes(result), ['xlsx_tarih_bicimlenemedi']);
});

test('Excel kaynak konumu özgün boşlukları ve büyük X içeren tanımlayıcıları korur', async () => {
  const result = await extract(minimalXlsx([
    { ad: 'Bütçe', satirlar: [[125]] }, { ad: 'Bütçe ', satirlar: [[325]] },
    { ad: 'PROJE_X2025_PLAN', satirlar: [['PROJE_X2025_PLAN', 'Karaca_x011F_']] }
  ]));
  assert.deepEqual(result.extraction.bolumler.map(({ konum }) => konum.sayfa), ['Bütçe', 'Bütçe ', 'PROJE_X2025_PLAN']);
  assert.match(textOf(result), /A=PROJE_X2025_PLAN \| B=Karacağ/u);
});

test('Excel metin biçimi durum etiketini, satır içi ve paylaşılan dizgeler üstü çizili bölümü korur', async () => {
  const rich = '<r><rPr><strike/></rPr><t>80.000 TL</t></r><r><rPr><strike val="0"/></rPr><t> 120.000 TL</t></r>';
  const xml = sheet('<c r="A1" t="inlineStr" s="1"><is><t>P-12</t></is></c>'
    + '<c r="B1" t="str" s="2"><v>P-12</v></c>'
    + `<c r="C1" t="inlineStr"><is>${rich}</is></c><c r="D1" t="s"><v>0</v></c>`);
  const result = await extract(minimalXlsx([{ ad: 'Durum', xml }], {
    formats: [164, 165], custom: [[164, '0;0;0;"İptal "@'], [165, '0;0;0;"Geçerli "@']],
    sharedStringsXml: `<sst xmlns="${sheetNamespace}"><si>${rich}</si></sst>`
  }));
  assert.equal(textOf(result), 'Satır 1: A=İptal P-12 | B=Geçerli P-12 | C=[üstü çizili: 80.000 TL] 120.000 TL | D=[üstü çizili: 80.000 TL] 120.000 TL');
});

test('Excel grafikleri, durum simgeleri ve kullanıcı baskı metni için sayısız kapsam uyarısı verir', async () => {
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', xml: sheet('<c r="A1"><v>250</v></c>',
    '<conditionalFormatting sqref="A1"><cfRule type="iconSet" priority="1"><iconSet showValue="0"/></cfRule>'
    + '<cfRule type="dataBar" priority="2"><dataBar/></cfRule></conditionalFormatting>'
    + '<headerFooter><oddHeader>&amp;LGeçici tahmin, bin TL</oddHeader><oddFooter>&amp;R&amp;P</oddFooter></headerFooter><drawing/>') }], {
    extraEntries: [{ name: 'xl/charts/chart1.xml', data: '<chart/>' }, { name: 'xl/drawings/drawing1.xml', data: '<drawing/>' }]
  }));
  assert.equal(textOf(result), 'Satır 1: A=250');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'xlsx_gorsel_islenmedi' }, { kod: 'xlsx_ust_alt_bilgi_islenmedi' }]);
  for (const kind of ['iconSet', 'dataBar']) {
    const xml = sheet('<c r="A1"><v>250</v></c>', `<conditionalFormatting sqref="A1"><cfRule type="${kind}" priority="1"/></conditionalFormatting>`);
    assert.deepEqual(warningCodes(await extract(minimalXlsx([{ ad: 'Bütçe', xml }]))), ['xlsx_gorsel_islenmedi']);
  }
  const automatic = await extract(minimalXlsx([{ ad: 'Bütçe', xml: sheet('<c r="A1"><v>250</v></c>',
    '<headerFooter><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter>') }]));
  assert.deepEqual(warningCodes(automatic), ['xlsx_ust_alt_bilgi_islenmedi']);
  const numberOnly = await extract(minimalXlsx([{ ad: 'Bütçe', xml: sheet('<c r="A1"><v>250</v></c>',
    '<headerFooter><oddFooter>&amp;R&amp;P</oddFooter></headerFooter>') }]));
  assert.deepEqual(warningCodes(numberOnly), []);
});

test('Excel sayfa kökünü, hücre ve satır adreslerini ve açık hücre biçimini doğrular', async () => {
  const invalidWorksheets = [
    `<farkli xmlns="${sheetNamespace}"><sheetData><row><c><v>250</v></c></row></sheetData></farkli>`,
    worksheet('<sheetData><c r="A1"><v>250</v></c></sheetData>'),
    worksheet('<sheetData><row r="1048577"><c><v>250</v></c></row></sheetData>'),
    sheet('<c r="A0"><v>250</v></c>'), sheet('<c r="A2"><v>250</v></c>'),
    sheet('<c r="XFE1"><v>250</v></c>'), sheet('<c r="XFD1"><v>250</v></c><c><v>350</v></c>'),
    sheet('<c r="A1" s="2"><v>250</v></c>')
  ];
  for (const xml of invalidWorksheets) {
    await assert.rejects(extract(minimalXlsx([{ ad: 'Bütçe', xml }], { formats: [9] })), { code: 'SOURCE_CORRUPT' });
  }
  const xml = worksheet('<cols><col min="1" max="1" style="1"/></cols><sheetData>'
    + '<row s="geçersiz" customFormat="1"><c><v>0.25</v></c><c s="0"><v>0.25</v></c></row>'
    + '<row><c r="XFC7"><v>360</v></c><c><v>370</v></c></row></sheetData>'
    + '<extLst><ext uri="urn:sentetik"><row><c><v>999</v></c></row></ext></extLst>');
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', xml }, { ad: 'Boş sayfa', xml: worksheet('<sheetData/>') }], { formats: [9] }));
  assert.equal(textOf(result), 'Satır 1: A=%25 | B=0,25\nSatır 7: XFC=360 | XFD=370');
  assert.deepEqual(result.extraction.uyarilar, [{ kod: 'bos_calisma_sayfasi', sayi: 1 }]);
});

test('Excel kaydedilmiş sonucu olmayan formülü bir kez hücre bütçesine sayar', async () => {
  const book = minimalXlsx([{ ad: 'Bütçe', xml: sheet('<c><v>250</v></c><c><f>1+1</f></c><c><f>2+2</f><v>4</v></c>') }]);
  await assert.rejects(extract(book, { ...remaining, cells: 2 }), { code: 'SOURCE_CELL_LIMIT' });
  const result = await extract(book, { ...remaining, cells: 3 });
  assert.equal(result.usage.cells, 3);
  assert.equal(textOf(result), 'Satır 1: A=250 | C=4');
  assert.deepEqual(warningCodes(result), ['formul_onbellek', 'formul_degeri_yok']);
});


test('Excel tutar ölçeğini, muhasebe sıfırını, tanımlayıcı konumunu ve gösterilen tarih alanını korur', async () => {
  const accounting = '_([$₺-tr-TR]* #,##0.00_);_([$₺-tr-TR]* (#,##0.00);_([$₺-tr-TR]* "-"??_);_(@_)';
  const result = await extract(formatBook([
    [12, '"KOD-"0000'], [12, '0000"KOD-"'], [123, '000"-"000'], [45292, 'yyyy'], [0.5, '[h]" saat"'],
    [1 / 120, '[m]" dakika"'], [1.25, '[h]'], [2500000, '#,##0., "bin"'], [0, accounting], [0, '0;0;"—"']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=KOD-0012 | B=0012KOD- | C=123 | D=2024 | E=12 saat | F=12 dakika | G=30 | H=2.500 bin | I=₺ - | J=—');
  assert.deepEqual(warningCodes(result), ['xlsx_sayi_bicimi_islenmedi']);
});

test('Excel ISO tarihi takvim gününü korur ve geçersiz gün için uyarır', async () => {
  const xml = sheet('<c r="A1" t="d" s="1"><v>2026-12-05T01:30:00+03:00</v></c>'
    + '<c r="B1" t="d" s="1"><v>2026-02-31</v></c><c r="C1" t="str" s="2"><v>Ankara</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Tarih', xml }], {
    formats: [22, 164], custom: [[164, '0.00;"Eksi: "@']]
  }));
  assert.equal(textOf(result), 'Satır 1: A=05.12.2026 01:30 | B=2026-02-31 | C=Ankara');
  assert.deepEqual(warningCodes(result), ['xlsx_tarih_bicimlenemedi']);
});

test('Excel hücre sayısı dolu boşlukları da kapsar ve hücre devamı özgün adresi korur', async () => {
  const xml = sheet('<c r="A1"><v>250</v></c><c r="B1" t="s"><v>0</v></c>');
  const sharedStringsXml = `<sst xmlns="${sheetNamespace}"><si><t xml:space="preserve"> </t></si></sst>`;
  const book = minimalXlsx([{ ad: 'Bütçe', xml }], { sharedStringsXml });
  await assert.rejects(extract(book, { ...remaining, cells: 1 }), { code: 'SOURCE_CELL_LIMIT' });
  assert.equal((await extract(book)).usage.cells, 2);
  const long = await extract(minimalXlsx([{ ad: 'Durum', satirlar: [[250, 'a'.repeat(4500), 350]] }]));
  assert.ok(long.extraction.bolumler.some(({ metin, konum }) => metin.startsWith('Satır 1: B=') && konum.aralik === 'B1'));
  assert.ok(long.extraction.bolumler.every(({ metin }) => [...metin].length <= 4000));
});

test('Excel geçersiz sayı, yinelenen adres ve devre dışı baskı alanlarını ayırt eder', async () => {
  for (const cells of ['<c r="A1"><v>250</v></c><c r="A1"><v>300</v></c>', '<c r="A1"><v>Yok</v></c>']) {
    await assert.rejects(extract(minimalXlsx([{ ad: 'Durum', xml: sheet(cells) }])), { code: 'SOURCE_CORRUPT' });
  }
  for (const enabled of [false, true]) {
    const xml = sheet('<c r="A1"><v>250</v></c>', `<headerFooter differentFirst="${Number(enabled)}"><firstFooter>Geçici</firstFooter></headerFooter>`);
    assert.equal(warningCodes(await extract(minimalXlsx([{ ad: 'Durum', xml }]))).includes('xlsx_ust_alt_bilgi_islenmedi'), enabled);
  }
});

test('Excel uyumluluk dallarında yalnızca seçilen çalışma sayfası içeriğini okur', async () => {
  const choice = '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:desteklenmeyen">'
    + '<mc:Choice Requires="x"><c r="A1"><v>900</v></c></mc:Choice>'
    + '<mc:Fallback><c r="A1"><v>250</v></c></mc:Fallback></mc:AlternateContent>';
  const result = await extract(minimalXlsx([{ ad: 'Durum', xml: sheet(choice) }]));
  assert.equal(textOf(result), 'Satır 1: A=250');
});
