import assert from 'node:assert/strict';
import test from 'node:test';
import { minimalXlsx, rawZip } from './helpers/reportSourceFixtures.mjs';
import { readZipEntries } from './helpers/docxPackage.mjs';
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
    custom: sets.filter(({ formatCode }) => formatCode != null).map(({ id, formatCode }) => [id, formatCode])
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
  assert.deepEqual(warningCodes(result), ['xlsx_tarih_bicimlenemedi', 'xlsx_gosterim_hassasiyeti']);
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
    formats: [22, 164], custom: [[164, '0.00;[Red]-0.00']]
  }));
  assert.equal(textOf(result), 'Satır 1: A=05.12.2026 01:30 +03:00 | B=2026-02-31 | C=Ankara');
  assert.deepEqual(warningCodes(result), ['xlsx_tarih_bicimlenemedi']);
});

test('Excel hafta günü, kısmi yerleşik tarih, saat etiketi ve gün sınırını korur', async () => {
  const result = await extract(formatBook([
    [45292, 'ddd'], [45292, 'dddd'], [45292, 'dd'],
    [45292, null, 16], [45292, null, 17], [45302, null, 17], [45292, null, 14],
    [0.375, 'hh:mm "UTC"'], [0.375, 'hh:mm "TSİ"'], [45292.999999, 'dd/mm/yyyy hh:mm']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=Pzt | B=Pazartesi | C=01 | D=01.Oca | E=Oca.24 | F=Oca.24 | G=01.01.2024 | H=09:00 UTC | I=09:00 TSİ | J=01.01.2024 23:59');
  assert.deepEqual(warningCodes(result), []);
  assert.equal(result.extraction.bolumler[0].konum.aralik, 'A1:J1');
});

test('Excel ISO saatleri ve tarih-saatleri hücrenin saniye hassasiyetiyle okur', async () => {
  const xml = sheet('<c r="A1" t="d" s="1"><v>17:35:29.123</v></c>'
    + '<c r="B1" t="d" s="2"><v>17:35:29.123</v></c>'
    + '<c r="C1" t="d" s="3"><v>2024-01-01T17:35:29.123456+03:00</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Saatler', xml }], {
    formats: [164, 165, 166], custom: [[164, 'hh:mm'], [165, 'hh:mm:ss.000'], [166, 'dd/mm/yyyy hh:mm:ss.000000']]
  }));
  assert.equal(textOf(result), 'Satır 1: A=17:35 | B=17:35:29,123 | C=01.01.2024 17:35:29,123456 +03:00');
  assert.deepEqual(warningCodes(result), []);
});

test('Excel eşik işleçlerini ve negatif para maskesindeki tek eksi işaretini korur', async () => {
  const result = await extract(formatBook([
    [0.5, '<0.00'], [0.5, '">"0.00'], [0.5, '>=0.00'], [-125, '"USD "0000;"USD "-0000'],
    [-125, '"USD "0000;"USD "\\-0000'], [-125, '"USD "0000;"USD -"0000'], [125, '"USD "0000;"USD -"0000']
  ]));
  assert.equal(textOf(result), 'Satır 1: A=<0,5 | B=>0,5 | C=>=0,5 | D=USD -0125 | E=USD -0125 | F=USD -0125 | G=USD 0125');
  assert.deepEqual(warningCodes(result), []);
});

test('Excel koşullu üstü çizili biçim kaybını ve sabit durum etiketini bildirir', async () => {
  const stylesXml = `<styleSheet xmlns="${sheetNamespace}"><numFmts><numFmt numFmtId="164" formatCode="0;0;0;&quot;Tamamlandı&quot;"/><numFmt numFmtId="165" formatCode="0;0;0;&quot;Ölçüm yapılmadı&quot;@"/></numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs><dxfs><dxf><font><strike/></font></dxf></dxfs></styleSheet>`;
  const cells = '<c r="A1"><v>80000</v></c><c r="B1" t="inlineStr" s="1"><is><t>Bekliyor</t></is></c>'
    + '<c r="C1" t="str" s="2"><v> </v></c>';
  for (const withRule of [false, true]) {
    const xml = sheet(cells, withRule
      ? '<conditionalFormatting sqref="A1"><cfRule type="expression" dxfId="0" priority="1"><formula>1</formula></cfRule></conditionalFormatting>' : '');
    const result = await extract(minimalXlsx([{ ad: 'Durum', xml }], { stylesXml }));
    assert.equal(textOf(result), 'Satır 1: A=80.000 | B=Tamamlandı | C="Ölçüm yapılmadı "');
    assert.deepEqual(warningCodes(result), withRule ? ['xlsx_kosullu_bicim_islenmedi'] : []);
  }
});

test('Excel metin bütçesini yalnız yazılan biçimi ve ayraçları kullanarak ölçer', async () => {
  const note = 'a'.repeat(3992) + 'ğ';
  const create = (text) => minimalXlsx([{ ad: 'Bütçe', satirlar: [[text, 850]] }]);
  const expected = await extract(create(note));
  const chars = expected.extraction.bolumler.reduce((count, { metin }) => count + [...metin].length, 0);
  assert.equal(expected.usage.chars, chars);
  const result = await extract(create(note.normalize('NFD')), { ...remaining, chars });
  assert.equal(textOf(result), textOf(expected));
  await assert.rejects(extract(create(note), { ...remaining, chars: chars - 1 }), { code: 'SOURCE_TEXT_LIMIT', details: { karakter: chars, kalan: chars - 1, enAz: true } });
});

test('Excel hücre sayısı dolu boşlukları da kapsar ve hücre devamı özgün adresi korur', async () => {
  const xml = sheet('<c r="A1"><v>250</v></c><c r="B1" t="s"><v>0</v></c>');
  const sharedStringsXml = `<sst xmlns="${sheetNamespace}"><si><t xml:space="preserve"> </t></si></sst>`;
  const book = minimalXlsx([{ ad: 'Bütçe', xml }], { sharedStringsXml });
  await assert.rejects(extract(book, { ...remaining, cells: 1 }), { code: 'SOURCE_CELL_LIMIT' });
  assert.equal((await extract(book)).usage.cells, 2);
  const long = await extract(minimalXlsx([{ ad: 'Durum', satirlar: [[250, 'a'.repeat(4500), 350]] }]));
  const fragments = long.extraction.bolumler.filter(({ konum }) => ['B1', 'B1:C1'].includes(konum.aralik));
  const prefix = 'Satır 1: B=';
  assert.ok(fragments.length > 1 && fragments.every(({ metin }) => metin.startsWith(prefix)));
  assert.equal(fragments.map(({ metin }) => metin.split('\n')[0].slice(prefix.length)).join(''), 'a'.repeat(4500));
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

test('Excel desteklenmeyen görünümü atlar ve tek hücrelik birleşimde veriyi korur', async () => {
  const extras = '<mergeCells><mergeCell ref="A1"/></mergeCells>'
    + '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:gorsel">'
    + '<mc:Choice Requires="x"><x:gorunum/></mc:Choice></mc:AlternateContent>';
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', xml: sheet('<c r="A1"><v>375000</v></c>', extras) }]));
  assert.equal(textOf(result), 'Satır 1: A=375.000');
  assert.deepEqual(warningCodes(result), ['xlsx_uyumluluk_icerigi_islenmedi']);
});

test('Excel yalnız gösterilen birikimli süre alanlarını kullanır ve bileşik birimleri uyarır', async () => {
  const result = await extract(formatBook([[1.2511, '[h]:ss'], [1.2511, '[h]:mm:ss'], [1.2511, '[h]" h "ss" s"']]));
  assert.equal(textOf(result), 'Satır 1: A=30:35 | B=30:01:35 | C=1,2511');
  assert.deepEqual(warningCodes(result), ['xlsx_sayi_bicimi_islenmedi']);
});

test('Excel filtreyle gizlenmiş dolu satırın da okunduğunu bildirir', async () => {
  const xml = worksheet('<sheetData><row r="1"><c r="A1"><v>350</v></c></row>'
    + '<row r="2" hidden="1"><c r="A2"><v>850</v></c></row></sheetData>'
    + '<autoFilter ref="A1:A2"><filterColumn colId="0"><filters><filter val="350"/></filters></filterColumn></autoFilter>');
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', xml }]));
  assert.equal(textOf(result), 'Satır 1: A=350\nSatır 2: A=850');
  assert.deepEqual(warningCodes(result), ['xlsx_gizli_satirlar_islandi']);
});

test('Excel uzun hücrenin her devamında alıntıyı ve adresi korur', async () => {
  const original = 'Alıntı | "karar" \\ kaynak.\n'.repeat(250) + 'Son satır';
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', satirlar: [[original, 850]] }]));
  const lines = textOf(result).split('\n');
  assert.equal(lines.pop(), 'Satır 1: B=850');
  assert.ok(lines.length > 1);
  assert.ok(lines.every((line) => line.startsWith('Satır 1: A=')));
  assert.equal(lines.map((line) => JSON.parse(line.slice('Satır 1: A='.length))).join(''), original);
  assert.ok(result.extraction.bolumler.slice(0, -1).every(({ konum }) => konum.aralik === 'A1'));
});

test('Excel uzun hücrede yalnız boşluktan oluşan devamı tırnak içinde korur', async () => {
  const original = 'A|' + ' '.repeat(9000) + 'B';
  const result = await extract(minimalXlsx([{ ad: 'Bütçe', satirlar: [[original]] }]));
  const lines = textOf(result).split('\n');
  assert.ok(lines.every((line) => line.startsWith('Satır 1: A=')));
  assert.equal(lines.map((line) => JSON.parse(line.slice('Satır 1: A='.length))).join(''), original);
});

test('Excel tek haneli tanımlayıcı önekini, gösterim farkını ve yerel sayı türünü ayırır', async () => {
  const result = await extract(formatBook([
    [4, '"Q"0'], [4, '0"Q"'], [0.0549, '0%'], [999499.56, '0.000,," Milyon TL"'],
    [0.54, null, 67], [0.5, null, 76], [46362, null, 71]
  ]));
  assert.equal(textOf(result), 'Satır 1: A=Q4 | B=4Q | C=%5,49 | D=0,99949956 Milyon TL | E=%54 | F=12:00:00 | G=[takvim biçimi işlenmedi]');
  assert.deepEqual(warningCodes(result), ['xlsx_sayi_bicimi_islenmedi', 'xlsx_gosterim_hassasiyeti']);
});

test('Excel Genel ISO hücreleri iki ayrı saat dilimini korur', async () => {
  const cells = '<c r="A1" t="d"><v>2024-01-01T00:30:00+02:00</v></c>'
    + '<c r="B1" t="d"><v>2024-01-01T00:30:00Z</v></c><c r="C1" t="d"><v>2024-01-01</v></c>';
  const result = await extract(minimalXlsx([{ ad: 'Saatler', xml: sheet(cells) }]));
  assert.equal(textOf(result), 'Satır 1: A=01.01.2024 00:30:00 +02:00 | B=01.01.2024 00:30:00 Z | C=01.01.2024');
});

test('Excel üst simge ve çizili parçaları birleştirir, Wingdings işaretlerini harften ayırır', async () => {
  const style = `<styleSheet xmlns="${sheetNamespace}"><fonts><font><name val="Arial"/></font><font><name val="Wingdings 2"/></font></fonts>
    <cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="0" fontId="1"/></cellXfs></styleSheet>`;
  const run = (text, properties = '') => `<r><rPr>${properties}</rPr><t>${text}</t></r>`;
  const upper = '<vertAlign val="superscript"/>';
  const rich = run('x') + run('2', upper) + run('n', upper + '<b/>') + run('+1', upper) + run(' 80', '<strike/>') + run(' TL', '<strike/><b/>');
  const xml = sheet('<c r="A1" t="inlineStr"><is>' + rich + '</is></c><c r="B1" t="str" s="1"><f>CHAR(80)</f><v>P</v></c>'
    + '<c r="C1" t="inlineStr" s="1"><is><t>O</t></is></c><c r="D1" t="str"><v>P O ✓</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Durum', xml }], { stylesXml: style }));
  assert.equal(textOf(result), 'Satır 1: A=x^(2n+1)[üstü çizili: 80 TL] | B=✓ | C=✗ | D=P O ✓');
  assert.deepEqual(warningCodes(result), ['formul_onbellek']);
});

test('Excel yalnız resim meta verisine bağlı uyumluluk hatasını kanıttan çıkarır', async () => {
  const xml = sheet('<c r="A1" t="e" vm="1"><v>#VALUE!</v></c><c r="B1" t="e"><v>#VALUE!</v></c>');
  const entries = readZipEntries(minimalXlsx([{ ad: 'Durum', xml }]));
  const metadata = `<metadata xmlns="${sheetNamespace}" xmlns:rd="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata">
    <metadataTypes><metadataType name="XLRICHVALUE"/></metadataTypes><futureMetadata name="XLRICHVALUE"><bk><extLst><ext><rd:rvb i="0"/></ext></extLst></bk></futureMetadata>
    <valueMetadata><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>`;
  const richNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata';
  const files = [
    ['sheetMetadata', 'metadata.xml', metadata],
    ['rdRichValue', 'data.xml', `<rvData xmlns="${richNamespace}"><rv s="0"/></rvData>`],
    ['rdRichValueStructure', 'structure.xml', `<rvStructures xmlns="${richNamespace}"><s t="_localImage"/></rvStructures>`]
  ];
  const rels = 'xl/_rels/workbook.xml.rels';
  entries.set(rels, Buffer.from(entries.get(rels).toString().replace('</Relationships>', files.map(([type, path], index) =>
    `<Relationship Id="meta${index}" Type="http://schemas.microsoft.com/office/2017/06/relationships/${type}" Target="${path}"/>`).join('') + '</Relationships>')));
  for (const [, path, data] of files) entries.set('xl/' + path, Buffer.from(data));
  const result = await extract(rawZip([...entries].map(([name, data]) => ({ name, data }))));
  assert.equal(textOf(result), 'Satır 1: B=#VALUE!');
  assert.deepEqual(warningCodes(result), ['xlsx_gorsel_islenmedi']);
});

test('Excel gizlenen sütun yalnızca kanıta dolu hücre aktardığında bildirilir', async () => {
  for (const hiddenValue of ['', '<v>850</v>']) {
    const xml = worksheet('<cols><col min="2" max="3" hidden="1"/></cols><sheetData>'
      + '<row r="1"><c r="A1"><v>350</v></c><c r="C1">' + hiddenValue + '</c></row></sheetData>');
    const result = await extract(minimalXlsx([{ ad: 'Bütçe', xml }]));
    assert.equal(textOf(result), hiddenValue ? 'Satır 1: A=350 | C=850' : 'Satır 1: A=350');
    assert.deepEqual(warningCodes(result), hiddenValue ? ['xlsx_gizli_sutunlar_islandi'] : []);
  }
});

test('yerleşik sayı biçimleri kayıtlı hassasiyeti korur ve gösterim farkını bildirir', async () => {
  for (const id of [1, 2, 3, 4]) {
    const rounded = await extract(formatBook([[12.345, null, id]]));
    assert.equal(textOf(rounded), 'Satır 1: A=12,345');
    assert.deepEqual(warningCodes(rounded), ['xlsx_gosterim_hassasiyeti']);
    const exact = await extract(formatBook([[id % 2 === 0 ? 12.34 : 12, null, id]]));
    assert.deepEqual(warningCodes(exact), []);
  }
});

test('Excel aynı hafta gününe gelen farklı tarihlerde ayın gününü korur', async () => {
  const result = await extract(formatBook([[46363, 'dddd, d mmmm yyyy'], [46370, 'dddd, d mmmm yyyy']]));
  assert.equal(textOf(result), 'Satır 1: A=Pazartesi.07.Aralık.2026 | B=Pazartesi.14.Aralık.2026');
});

test('Excel ISO tarihinin işlenmeyen takvim biçimini uyarır ve geçerli tarihi korur', async () => {
  const xml = sheet('<c r="A1" t="d" s="1"><v>2026-12-06</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Tarih', xml }], { formats: [71] }));
  assert.equal(textOf(result), 'Satır 1: A=06.12.2026');
  assert.deepEqual(warningCodes(result), ['xlsx_sayi_bicimi_islenmedi']);
});

test('Excel hücre yazı tipini varsayılan alır, zengin metnin açık biçimini üstün tutar', async () => {
  const stylesXml = `<styleSheet xmlns="${sheetNamespace}"><fonts><font/><font><vertAlign val="superscript"/><strike/></font>
    <font><vertAlign val="subscript"/></font><font><name val="Wingdings"/></font></fonts>
    <cellXfs><xf fontId="0"/><xf fontId="1"/><xf fontId="2"/><xf fontId="3"/></cellXfs></styleSheet>`;
  const xml = sheet('<c r="A1" t="inlineStr" s="1"><is><r><t>2</t></r><r><rPr><strike val="0"/><vertAlign val="baseline"/></rPr><t>3</t></r></is></c>'
    + '<c r="B1" t="str" s="2"><v>2</v></c><c r="C1" t="str" s="3"><v>ü&#xF0FE;</v></c><c r="D1" t="str"><v>ü</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Gösterim', xml }], { stylesXml }));
  assert.equal(textOf(result), 'Satır 1: A=[üstü çizili: ²]3 | B=₂ | C=✓☑ | D=ü');
});

test('Excel kısa metin bölümlerini uygular ve paylaşılan dizgiyi aynı şekilde temizler', async () => {
  const xml = sheet('<c r="A1" t="s" s="1"><v>0</v></c><c r="B1" t="str" s="2"><v>Ankara</v></c>'
    + '<c r="C1" t="inlineStr" s="1"><is><t>Ankara</t></is></c>');
  const result = await extract(minimalXlsx([{ ad: 'Durum', xml }], {
    formats: [164, 165], custom: [[164, '0.00;"\u200bDurum: "@'], [165, '0.00;0.00;"Bölge: "@']],
    sharedStringsXml: `<sst xmlns="${sheetNamespace}"><si><t>Ankara</t></si></sst>`
  }));
  assert.equal(textOf(result), 'Satır 1: A=Durum: Ankara | B=Bölge: Ankara | C=Durum: Ankara');
  assert.deepEqual(warningCodes(result), []);
});

test('Excel bilimsel biçimleri anlamlı basamaklarla karşılaştırır ve ham sayıyı korur', async () => {
  for (const [value, format, id, warning] of [
    [123456, null, 11, true], [123456, '0.000E+00', 164, true],
    [0.0001234, '0.000E+00', 164, false], [123400000, '0.00E+00', 164, true],
    [0.00123, null, 11, false], [0.00123, '0.00', 164, true]
  ]) {
    const result = await extract(formatBook([[value, format, id]]));
    assert.equal(textOf(result), 'Satır 1: A=' + new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 10 }).format(value));
    assert.deepEqual(warningCodes(result), warning ? ['xlsx_gosterim_hassasiyeti'] : []);
  }
});

test('Excel boş sayı bölümü görünmez kalır ve sabit tire negatif işareti yutmaz', async () => {
  const result = await extract(formatBook([[125, '"NET-"0000'], [-125, '"NET-"0000'], [42, ';;;'], [0, '0;0;']]));
  assert.equal(textOf(result), 'Satır 1: A=NET-0125 | B=-NET-0125');
  assert.equal(result.usage.cells, 4);
  assert.deepEqual(warningCodes(result), []);
});

test('Excel sayısal üst ve alt simgeyi ve Symbol gliflerini normal yazıdan ayırır', async () => {
  const stylesXml = `<styleSheet xmlns="${sheetNamespace}"><fonts><font/><font><vertAlign val="superscript"/><strike/></font>
    <font><vertAlign val="subscript"/></font><font><name val="Symbol"/></font></fonts>
    <cellXfs><xf fontId="0"/><xf fontId="1"/><xf fontId="2"/><xf fontId="3"/></cellXfs></styleSheet>`;
  const xml = sheet('<c r="A1"><v>2</v></c><c r="B1" s="1"><v>2</v></c><c r="C1" s="2"><v>2</v></c>'
    + '<c r="D1" t="str" s="3"><v>Dm</v></c><c r="E1" t="str"><v>Dm</v></c>');
  const result = await extract(minimalXlsx([{ ad: 'Ölçümler', xml }], { stylesXml }));
  assert.equal(textOf(result), 'Satır 1: A=2 | B=[üstü çizili: ²] | C=₂ | D=Δμ | E=Dm');
  assert.deepEqual(warningCodes(result), []);
});
