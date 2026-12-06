import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { minimalPdf, toUnicodeFont } from './helpers/reportSourceFixtures.mjs';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';

registerServerOnlyShim();
const { extractReportSource } = await import('../src/server/ai/report/reportSourceExtract.js');

const remaining = Object.freeze({ chars: 100000, pages: 100, sheets: 10, cells: 10000 });
const read = async (buffer) => (await extractReportSource({ buffer, declaredType: 'pdf', remaining })).extraction;
const readPdf = (pages, options) => read(minimalPdf(pages, options));
const textOf = (extraction) => extraction.bolumler.map(({ metin }) => metin).join('\n');

function appendRevision(original, objects, size = 9) {
  const previous = /startxref\s+(\d+)/u.exec(original.toString('latin1'))[1];
  let body = '';
  const rows = [];
  for (const { id, generation = 0, value } of objects) {
    const offset = String(original.length + body.length).padStart(10, '0');
    rows.push(`${id} 1\n${offset} ${String(generation).padStart(5, '0')} n \n`);
    body += `${id} ${generation} obj\n${value}\nendobj\n`;
  }
  const xref = `xref\n${rows.join('')}trailer\n<< /Size ${size} /Root 1 0 R /Prev ${previous} >>\nstartxref\n${original.length + body.length}\n%%EOF\n`;
  return Buffer.concat([original, Buffer.from(body + xref, 'latin1')]);
}

test('PDF: komşu tabana göre üst simge korunur, bütünü yükseltilen satır normal kalır', async () => {
  const extraction = await readPdf([{ akis: [
    'BT /F1 12 Tf 72 720 Td (10) Tj /F1 8 Tf 3 Ts (6) Tj ET',
    'BT /F1 12 Tf 72 690 Td (Deger: 106) Tj ET',
    'BT 4 Ts 72 660 Td (Butce: 106 TL) Tj ET'
  ].join(' ') }]);
  assert.equal(textOf(extraction), '10⁶\nDeger: 106\nButce: 106 TL');
});

test('PDF: kırpma kutusu yoksa ortam kutusu kullanılır, varsa kesişim korunur', async () => {
  const extraction = await readPdf([
    { akis: 'BT /F1 12 Tf 72 710 Td (1200) Tj 0 120 Td (850) Tj ET' },
    { akis: 'BT /F1 12 Tf 72 710 Td (Kesisim) Tj 0 120 Td (Disarida) Tj ET', ek: ' /CropBox [0 0 612 900]' }
  ]);
  assert.equal(textOf(extraction), '1200\nKesisim');
  assert.deepEqual(extraction.bolumler.map(({ konum }) => konum.sayfa), [[1, 1], [2, 2]]);
});

test('PDF: döndürülmüş iç içe formlarda her formun kendi kırpma kutusu uygulanır', async () => {
  const extraction = await readPdf([{ akis: '/Dis Do' }], {
    forms: {
      Dis: {
        dict: '/Type /XObject /Subtype /Form /BBox [0 0 120 100] /Matrix [0 1 -1 0 210 500] /Resources << /Font << /F1 3 0 R >> /XObject << /Ic 6 0 R >> >>',
        stream: Buffer.from('BT /F1 12 Tf 10 30 Td (Gorunen dis) Tj 0 80 Td (Disarida) Tj ET /Ic Do')
      },
      Ic: {
        dict: '/Type /XObject /Subtype /Form /BBox [0 0 120 50] /Matrix [1 0 0 1 0 80]',
        stream: Buffer.from('BT /F1 12 Tf 10 5 Td (Gorunen ic) Tj 0 25 Td (Dis sinir disinda) Tj 0 -32 Td (Ic sinir disinda) Tj ET')
      }
    }
  });
  assert.equal(textOf(extraction), 'Gorunen dis\nGorunen ic');
});

test('PDF: çizim ve kırpma yolları ayrı değerlendirilir, boyanan grafik sayısız uyarılır', async () => {
  const text = 'BT /F1 12 Tf 72 710 Td (Rapor) Tj ET';
  const painted = await readPdf([{ akis: `${text} 20 20 40 40 re f 0 0 m 100 100 l S` }]);
  assert.deepEqual(painted.uyarilar, [{ kod: 'pdf_vektor_gorsel_islenmedi' }]);
  const clipped = await readPdf([{ akis: `${text} 0 0 20 20 re W n` }]);
  assert.deepEqual(clipped.uyarilar, []);
});

test('PDF: gizli katmanın satır ilerlemesi aynı satırdaki görünür tutarı bölmez', async () => {
  const extraction = await readPdf([{
    akis: 'BT /F1 12 Tf 14 TL 72 710 Td (50) Tj /OC /Kapali BDC (Not) \' EMC 1 0 0 1 85.344 710 Tm (0 TL) Tj ET',
    kaynaklar: '/Properties << /Kapali 5 0 R >>'
  }], {
    extraObjects: ['<< /Type /OCG /Name (Alternatif) >>'],
    catalogExtra: '/OCProperties << /OCGs [5 0 R] /D << /BaseState /ON /OFF [5 0 R] >> >>'
  });
  assert.equal(textOf(extraction), '500 TL');
});

test('PDF: sıfır boyut, sıfır yatay genişlik ve görünmez çizim kanıta girmez', async () => {
  const extraction = await readPdf([{ akis: [
    'BT /F1 0 Tf 72 740 Td (Sifir boyut) Tj ET',
    'q BT /F1 12 Tf 0 Tz 72 720 Td (Sifir genislik) Tj ET Q',
    'q BT /F1 12 Tf 3 Tr 72 700 Td (Gorunmez) Tj ET Q',
    'BT /F1 12 Tf 72 680 Td (Gorunen sonuc) Tj ET'
  ].join(' ') }]);
  assert.equal(textOf(extraction), 'Gorunen sonuc');
});

test('PDF: ActualText aynı metnin dolaylı biçimini okur ve tek mantıksal metin olarak ekler', async () => {
  const extraction = await readPdf([
    { akis: 'BT /F1 12 Tf 72 720 Td (See ) Tj /Span << /ActualText (department) >> BDC (depart-) Tj 0 -14 Td (ment) Tj EMC ( report.) Tj ET' },
    { akis: 'BT /F1 12 Tf 72 720 Td /Span /Metin BDC (department) Tj EMC ET', kaynaklar: '/Properties << /Metin << /ActualText 5 0 R >> >>' },
    { akis: 'BT /F1 12 Tf 72 720 Td (Conf) Tj /Span << /ActualText () >> BDC 0 -14 Td (Not) Tj EMC 1 0 0 1 97.344 720 Tm (irmed) Tj ET' }
  ], { extraObjects: ['(department)'] });
  assert.equal(textOf(extraction), 'See department report.\ndepartment\nConfirmed');
});

test('PDF: ICC profiline bağlı satır içi görselin önündeki ve arkasındaki metin korunur', async () => {
  const extraction = await readPdf([{
    akis: 'BT /F1 12 Tf 72 720 Td (30 days) Tj ET BI /W 1 /H 1 /BPC 8 /CS /Profil ID abc EI BT /F1 12 Tf 72 700 Td (15 days) Tj ET',
    kaynaklar: '/ColorSpace << /Profil [/ICCBased 5 0 R] >>'
  }], { extraObjects: [{ stream: Buffer.from(''), dict: '/N 3 /Alternate /DeviceRGB' }] });
  assert.equal(textOf(extraction), '30 days\n15 days');
  assert.deepEqual(extraction.uyarilar, [{ kod: 'gorsel_islenmedi', sayi: 1 }]);
});

test('PDF: ASCII85 görüntü sınırı kodlama işaretiyle bulunur veya kısmi okuma uyarılır', async () => {
  const opening = 'BT /F1 12 Tf 72 720 Td (Baslangic) Tj ET BI /W 4 /H 1 /BPC 8 /CS /G /F /A85 ID ';
  const closing = ' EI BT /F1 12 Tf 72 700 Td (Sonuc) Tj ET';
  const decoded = await readPdf([{ akis: `${opening}A EI BC~>${closing}` }]);
  assert.equal(textOf(decoded), 'Baslangic\nSonuc');
  assert.deepEqual(decoded.uyarilar, [{ kod: 'gorsel_islenmedi', sayi: 1 }]);
  const incomplete = await readPdf([{ akis: `${opening}AEIBC${closing}` }]);
  assert.equal(textOf(incomplete), 'Baslangic');
  assert.deepEqual(incomplete.uyarilar, [{ kod: 'pdf_kismi_metin', sayi: 1 }, { kod: 'gorsel_islenmedi', sayi: 1 }]);
});

test('PDF: Flate satır içi görseli izleyen metne akışın bitiminde dönülür', async () => {
  const opening = Buffer.from('BT /F1 12 Tf 72 720 Td (Baslangic) Tj ET BI /W 1 /H 1 /BPC 8 /CS /G /F /Fl ID ');
  const closing = Buffer.from(' EI BT /F1 12 Tf 72 700 Td (Sonuc) Tj ET');
  const extraction = await readPdf([{ akis: Buffer.concat([opening, deflateSync(Buffer.of(128)), closing]) }]);
  assert.equal(textOf(extraction), 'Baslangic\nSonuc');
  assert.deepEqual(extraction.uyarilar, [{ kod: 'gorsel_islenmedi', sayi: 1 }]);
});

test('PDF: artımlı kayıtta geçerli nesil çözülür, önceki nesil yeni yazı tipine bağlanmaz', async () => {
  const original = minimalPdf([{ metin: 'Durum' }, { metin: 'Deger' }]);
  const updated = appendRevision(original, [
    { id: 3, generation: 1, value: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Differences [68 /B] >> >>' },
    { id: 6, value: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 3 1 R >> >> >>' }
  ]);
  const extraction = await read(updated);
  assert.equal(textOf(extraction), 'Burum');
  assert.deepEqual(extraction.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 1 }]);
});

test('PDF: bulunamayan ek içerik akışı sayfayı eksik bırakır ve diğer sayfanın kökeni korunur', async () => {
  const original = minimalPdf([{ metin: 'Birinci sayfa' }, { metin: 'Ikinci sayfa' }]);
  const updated = appendRevision(original, [
    { id: 6, value: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents [5 0 R 9 0 R] /Resources << /Font << /F1 3 0 R >> >> >>' }
  ], 10);
  const extraction = await read(updated);
  assert.equal(textOf(extraction), 'Ikinci sayfa');
  assert.deepEqual(extraction.bolumler[0].konum.sayfa, [2, 2]);
  assert.deepEqual(extraction.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 1 }]);
});

test('PDF: alt düğüm listesi olmayan sayfa ağacı dalı sayfa kabul edilmez', async () => {
  const original = minimalPdf([{ metin: 'Birinci sayfa' }, { metin: 'Ikinci sayfa' }]);
  const updated = appendRevision(original, [{ id: 6, value: '<< /Type /Pages /Count 0 >>' }]);
  await assert.rejects(read(updated), { code: 'SOURCE_CORRUPT' });
});

test('PDF: RunLength ve LZW akışları okunur, eksik akışlar tam sayfa sayılmaz', async () => {
  const commands = Buffer.from('BT /F1 12 Tf 72 720 Td (Durum) Tj ET');
  const runLength = Buffer.concat([Buffer.of(commands.length - 1), commands, Buffer.of(128)]);
  const compressLzw = (endCodes) => {
    const codes = [256, ...commands, ...endCodes].map((code) => code.toString(2).padStart(9, '0')).join('');
    return Buffer.from((codes + '0000000').match(/.{8}/gu).map((byte) => parseInt(byte, 2)));
  };
  const extraction = await readPdf([
    { akis: runLength, akisSozlugu: '/Filter /RunLengthDecode' },
    { akis: Buffer.concat([runLength.subarray(0, -1), Buffer.of(5, 32)]), akisSozlugu: '/Filter /RunLengthDecode' },
    { akis: compressLzw([257]), akisSozlugu: '/Filter /LZWDecode' },
    { akis: compressLzw([]), akisSozlugu: '/Filter /LZWDecode' }
  ]);
  assert.equal(textOf(extraction), 'Durum\nDurum');
  assert.deepEqual(extraction.bolumler.map(({ konum }) => konum.sayfa), [[1, 1], [3, 3]]);
  assert.deepEqual(extraction.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 2 }]);
});

test('PDF: CID eşlemesi bilinmeyen yatay tutarlar ve dikey sütunlar ayrı kanıt kalır', async () => {
  const baseFont = toUnicodeFont({ '0030': '0', '0031': '1', '0032': '2', '0035': '5', '0038': '8' });
  const extraction = await readPdf([
    { akis: 'BT /F2 12 Tf 72 720 Td <0031003200300030> Tj ET BT /F2 12 Tf 100 720 Td <003800350030> Tj ET' },
    { akis: 'BT /F3 12 Tf 520 720 Td <0031003200300030> Tj ET BT /F3 12 Tf 500 720 Td <003800350030> Tj ET' }
  ], { fonts: {
    F2: (add) => baseFont(add).replace('/Identity-H', '/UniJIS-UTF16-H').replace('/DW 500', '/DW 1000'),
    F3: (add) => baseFont(add).replace('/Identity-H', '/Identity-V')
  } });
  assert.equal(textOf(extraction), '1200 850\n1200\n850');
  assert.deepEqual(extraction.uyarilar, [{ kod: 'pdf_kismi_metin', sayi: 1 }]);
});

test('PDF: sağdan sola konumlanan harflerin sözcük aralığı korunur, ayrı sayılar birleşmez', async () => {
  const extraction = await readPdf([{ akis: [
    'BT /F2 12 Tf 1 0 0 1 200 720 Tm <0001> Tj 1 0 0 1 194 720 Tm <0002> Tj 1 0 0 1 188 720 Tm <0003> Tj',
    '1 0 0 1 175 720 Tm <0004> Tj 1 0 0 1 169 720 Tm <0005> Tj ET',
    'BT /F1 12 Tf 330 690 Td (1200) Tj 1 0 0 1 72 690 Tm (850) Tj ET'
  ].join(' ') }], { fonts: { F2: toUnicodeFont({ '0001': 'כ', '0002': 'מ', '0003': 'ה', '0004': 'כ', '0005': 'ן' }) } });
  assert.equal(textOf(extraction), 'כמה כן\n1200 850');
});

test('PDF: Dingbats glif adı yalnız ilgili yazı tipi kodlamasında simgeye çevrilir', async () => {
  const extraction = await readPdf([{
    akis: 'BT /F1 12 Tf 72 720 Td (Durum: ) Tj /F2 12 Tf (A) Tj /F1 12 Tf ( / ) Tj /F3 12 Tf (A) Tj ET'
  }], {
    fonts: {
      F2: '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats /Encoding << /Differences [65 /a19] >> >>',
      F3: '<< /Type /Font /Subtype /Type1 /BaseFont /Sentetik /Encoding << /Differences [65 /a19] >> >>'
    }
  });
  assert.equal(textOf(extraction), 'Durum: ✓ / �');
  assert.deepEqual(extraction.uyarilar, [{ kod: 'pdf_kismi_metin', sayi: 1 }]);
});


test('PDF: dikdörtgen kırpma kaydedilir, geri yüklenir ve dik yazı yatay tutarla birleşmez', async () => {
  const result = await readPdf([{ akis: [
    'q 0 0 180 792 re W n BT /F1 12 Tf 72 720 Td (Onay: 850) Tj 200 0 Td (Diger) Tj ET Q',
    'BT /F1 12 Tf 0 1 -1 0 126 720 Tm (1200) Tj ET',
    'BT /F1 12 Tf 250 700 Td (Sonuc) Tj ET'
  ].join(' ') }]);
  assert.equal(textOf(result), 'Onay: 850\n1200\nSonuc');
  assert.deepEqual(result.uyarilar, []);
});

test('PDF: yazı simgeleri, çok karakterli üst simge ve kısaltma noktalaması korunur', async () => {
  const result = await readPdf([
    { akis: 'BT /F1 12 Tf 72 720 Td <7f> Tj ( 10) Tj 4 Ts (st) Tj 0 Ts ( m) Tj ET' },
    { akis: 'BT /F2 12 Tf 1 0 0 1 200 720 Tm <00010002> Tj 1 0 0 1 194 720 Tm <0003> Tj ET' }
  ], { fonts: { F2: toUnicodeFont({ '0001': 'ש', '0002': '״', '0003': 'ח' }) } });
  assert.equal(textOf(result), '• 10^(st) m\nש״ח');
});

test('PDF: boş form ve beyaz zemin uyarı üretmez, yalnız görünmez işaret taşıyan sayfa atlanır', async () => {
  const result = await readPdf([
    { akis: '1 g 0 0 612 792 re f BT /F1 12 Tf 72 720 Td (Onay) Tj ET' },
    { akis: 'BT /F1 12 Tf 72 720 Td 3 Tr (Taslak) Tj ET' }
  ], { catalogExtra: '/AcroForm << /Fields [] >>' });
  assert.equal(textOf(result), 'Onay');
  assert.deepEqual(result.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 1 }]);
});

test('PDF WinAnsi kısa çizgi kodlarını görünür negatif tutar olarak okur', async () => {
  const extraction = await readPdf([
    { akis: 'BT /F1 12 Tf 72 720 Td <2d38353020455552> Tj ET' },
    { akis: 'BT /F1 12 Tf 72 720 Td <ad38353020455552> Tj ET' }
  ]);
  assert.equal(textOf(extraction), '-850 EUR\n-850 EUR');
  assert.deepEqual(extraction.uyarilar, []);
});

test('PDF sayfa birimi yinelenen çizim ile ayrı fiziksel satırları ayırt eder', async () => {
  const extraction = await readPdf([{ ek: '/UserUnit 100', akis: 'BT /F1 .12 Tf .72 7.2 Td (850 EUR) Tj'
    + ' 1 0 0 1 .72 6.98 Tm (850 EUR) Tj 1 0 0 1 .72 6.98 Tm (850 EUR) Tj ET' }]);
  assert.equal(textOf(extraction), '850 EUR\n850 EUR');
});

test('PDF Form kutusunun dolaylı koordinatlarını ve boş ek listesini çözer', async () => {
  const result = await readPdf([{ akis: '/Tam Do' }], {
    forms: { Tam: { dict: '/Subtype 6 0 R /BBox [0 0 7 0 R 792] /Matrix [8 0 R 0 0 1 0 0]',
      stream: Buffer.from('1 g 0 0 612 792 re f BT /F1 12 Tf 72 720 Td (Onay) Tj ET') } },
    extraObjects: ['/Form', '612', '1'],
    catalogExtra: '/Names << /EmbeddedFiles << /Kids [<< /Names [] >>] >> >>'
  });
  assert.equal(textOf(result), 'Onay');
  assert.deepEqual(result.uyarilar, []);
  const attached = await readPdf([{ metin: 'Onay' }], { catalogExtra: '/Names << /EmbeddedFiles << /Names [(Ek) << /Type /Filespec >>] >> >>' });
  assert.deepEqual(attached.uyarilar, [{ kod: 'pdf_ek_icerik_islenmedi' }]);
});

test('PDF grafik durumu seçilen yazı tipini, dolgu ve kenar görünürlüğünü ayrı uygular', async () => {
  const result = await readPdf([{
    kaynaklar: '/ExtGState << /DolguYok << /ca 0 /Font [3 0 R 12] >> /KenarYok << /CA 0 >> >>',
    akis: 'q /DolguYok gs BT 72 720 Td (Gorunmez) Tj 1 Tr 0 -18 Td (Kenar) Tj /KenarYok gs 2 Tr 0 -18 Td (Gorunmez) Tj ET Q'
      + ' BT /F1 12 Tf 72 650 Td (Normal) Tj ET'
  }]);
  assert.equal(textOf(result), 'Kenar\nNormal');
});

test('PDF glif kırpması çözülemeyince görüntü durumunu geri yükleyene kadar uyarır', async () => {
  const result = await readPdf([{
    akis: 'q BT /F1 12 Tf 7 Tr 72 720 Td (Kenar) Tj ET BT 0 Tr /F1 12 Tf 72 702 Td (Kesilen) Tj ET Q'
      + ' BT /F1 12 Tf 72 650 Td (Normal) Tj ET'
  }]);
  assert.equal(textOf(result), 'Normal');
  assert.deepEqual(result.uyarilar, [{ kod: 'pdf_kismi_metin', sayi: 1 }]);
});

test('PDF ikame metninde dil değişimini çıkarır ve görünür satır ayırıcılarını korur', async () => {
  for (const separator of ['\r', '\u2028', '\u2029']) {
    const text = 'Onay: 850 EUR' + separator + '\u001benUS\u001bIptal: 1200 EUR';
    const hex = 'feff' + Array.from(text, (char) => char.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    const result = await readPdf([{ akis: `BT /F1 12 Tf 72 720 Td /Span << /ActualText <${hex}> >> BDC (Onay) Tj EMC ET` }]);
    assert.equal(textOf(result), 'Onay: 850 EUR\nIptal: 1200 EUR');
  }
});

test('PDF yalnız işaretli metin gösterimindeki glif sırasını tersine çevirir', async () => {
  const result = await readPdf([{ akis: 'BT /F2 12 Tf 72 720 Td /ReversedChars BMC <0004000300020001> Tj EMC /F1 12 Tf ( 850 EUR) Tj ET' }], {
    fonts: { F2: toUnicodeFont({ '0001': 'כ', '0002': 'מ', '0003': 'ו', '0004': 'ת' }) }
  });
  assert.equal(textOf(result), 'כמות 850 EUR');
});

test('PDF aynı metni daha geniş kırpma durumunda yeniden değerlendirir', async () => {
  const result = await readPdf([{
    akis: 'q 78 690 70 70 re W n BT /F1 12 Tf 72 720 Td (AB) Tj ET Q BT /F1 12 Tf 72 720 Td (AB) Tj ET'
  }]);
  assert.match(textOf(result), /AB/u);
});

test('PDF metninde açıkça yazılan iç boşluklar ayrı kayıtları korur', async () => {
  const result = await readPdf([{ akis: 'BT /F1 12 Tf 72 720 Td (ID [AB 17] = 850 EUR) Tj'
    + ' 0 -20 Td (ID [AB  17] = 1200 EUR) Tj ET' }]);
  assert.equal(textOf(result), 'ID [AB 17] = 850 EUR\nID [AB  17] = 1200 EUR');
});

test('PDF glif adındaki birleşik aksan ön birleşimli harf bulunmasa da korunur', async () => {
  const result = await readPdf([{ akis: 'BT /F2 12 Tf 72 720 Td (Aq = 850) Tj ET' }], {
    fonts: { F2: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [113 /qacute] >> >>' }
  });
  assert.equal(textOf(result), 'Aq\u0301 = 850');
});

test('PDF görünür bağlantı içeriğini ve dolaylı açıklama alt türünü uyarıda ayırır', async () => {
  const plain = await readPdf([{ metin: 'Karar', ek: '/Annots [<< /Subtype /Link >>]' }]);
  assert.deepEqual(plain.uyarilar, []);
  for (const options of [
    { ek: '/Annots [<< /Subtype /Link /Contents (Karar notu) >>]' },
    { ek: '/Annots [<< /Subtype 5 0 R >>]', extraObjects: ['/FreeText'] }
  ]) {
    const result = await readPdf([{ metin: 'Karar', ek: options.ek }], { extraObjects: options.extraObjects });
    assert.deepEqual(result.uyarilar, [{ kod: 'pdf_ek_icerik_islenmedi' }]);
  }
});

test('PDF: geçerli Flate ve ASCIIHex okunur, tamamlanmamış akışın sayfası kanıta girmez', async () => {
  const plain = Buffer.from('BT /F1 12 Tf 72 720 Td (Sonuc) Tj ET');
  const flate = deflateSync(plain);
  const result = await readPdf([
    { akis: flate, akisSozlugu: '/Filter /Fl' },
    { akis: flate.subarray(0, -2), akisSozlugu: '/Filter /Fl' },
    { akis: plain.toString('hex') + '>', akisSozlugu: '/Filter /AHx' },
    { akis: plain.toString('hex'), akisSozlugu: '/Filter /AHx' }
  ]);
  assert.deepEqual(result.bolumler.map(({ konum }) => konum.sayfa), [[1, 1], [3, 3]]);
  assert.deepEqual(result.uyarilar, [{ kod: 'okunamayan_sayfa', sayi: 2 }]);
});
