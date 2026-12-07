/**
 * Bilgin Aşama 4I-E1 — ek kaynak çıkarıcı sınamaları için sentetik dosya üreticileri.
 *
 * Gerçek kurum belgesi kullanılmaz: ZIP/OPC paketleri ve PDF'ler burada bayt düzeyinde, yalnızca sentetik Türkçe
 * metinle kurulur. Ham ZIP yazıcısı kötü niyetli paketleri (şifreleme bayrağı, yol geçişi, bildirilen boyut
 * uyuşmazlığı) da üretebilir; böylece reddetme yolları gerçek baytlarla sınanır.
 */
import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../../src/lib/xlsx/zipArchive.js';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const DOCX_MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
export const XLSX_MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';

/**
 * Ham ZIP yazıcısı. Her girdi `{ name, data, method?, flags?, declaredSize?, crc? }`.
 *
 * @returns {Buffer} ZIP baytları.
 */
export function rawZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.method ?? 8;
    const stored = method === 8 ? deflateRawSync(data) : data;
    const name = Buffer.from(entry.name, 'utf8');
    const crc = entry.crc ?? crc32(data);
    const size = entry.declaredSize ?? data.length;
    const flags = (entry.flags ?? 0) | 0x0800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, stored);
    centrals.push(central, name);
    offset += local.length + name.length + stored.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

function contentTypes(mainPart, mainType, extra = '') {
  return '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/${mainPart}" ContentType="${mainType}"/>${extra}</Types>`;
}

function packageRels(mainPart) {
  return `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="${mainPart}"/></Relationships>`;
}

const escapeXml = (text) => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;');

/** Paragraf listesinden belge gövdesi: `{ metin, baslik?, gizli? }` ya da ham XML dizgesi. */
export function docxBody(paragraphs) {
  return paragraphs.map((paragraph) => {
    if (typeof paragraph === 'string') return paragraph;
    const style = paragraph.baslik ? `<w:pPr><w:pStyle w:val="Heading${paragraph.baslik}"/></w:pPr>` : '';
    const hidden = paragraph.gizli ? '<w:rPr><w:vanish/></w:rPr>' : '';
    return `<w:p>${style}<w:r>${hidden}<w:t xml:space="preserve">${escapeXml(paragraph.metin)}</w:t></w:r></w:p>`;
  }).join('');
}

const HEADING_STYLES = `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W_NS}">`
  + [1, 2].map((level) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/></w:style>`).join('') + '</w:styles>';

/** En küçük geçerli DOCX. `mainType` makrolu tür gibi sınamalar için değiştirilebilir. */
export function minimalDocx(paragraphs, { mainType = DOCX_MAIN_TYPE, extraEntries = [], doctype = '', stylesXml = HEADING_STYLES, linkedStyles = true, linkedNumbering = true } = {}) {
  const body = `<?xml version="1.0" encoding="UTF-8"?>${doctype}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${docxBody(paragraphs)}</w:body></w:document>`;
  const styleRel = linkedStyles ? `<Relationship Id="styles" Type="${R_NS}/styles" Target="styles.xml"/>` : '';
  const numberingRel = linkedNumbering && extraEntries.some(({ name }) => name === 'word/numbering.xml')
    ? `<Relationship Id="numbering" Type="${R_NS}/numbering" Target="numbering.xml"/>` : '';
  const settingsRel = extraEntries.some(({ name }) => name === 'word/settings.xml')
    ? `<Relationship Id="settings" Type="${R_NS}/settings" Target="settings.xml"/>` : '';
  const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${styleRel}${numberingRel}${settingsRel}</Relationships>`;
  return rawZip([
    { name: '[Content_Types].xml', data: contentTypes('word/document.xml', mainType) },
    { name: '_rels/.rels', data: packageRels('word/document.xml') },
    { name: 'word/document.xml', data: body },
    { name: 'word/styles.xml', data: stylesXml },
    ...(styleRel || numberingRel || settingsRel ? [{ name: 'word/_rels/document.xml.rels', data: rels }] : []),
    ...extraEntries
  ]);
}

function columnName(index) {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

/** En küçük XLSX: `sheets` = `[{ ad, satirlar: [[değer, ...]], gizli? }]`; değerler satır içi dizge ya da sayıdır. */
export function minimalXlsx(sheets, { date1904 = false, formats = [], custom = [], extraEntries = [], stylesXml = null, sharedStringsXml = null } = {}) {
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${S_NS}" xmlns:r="${R_NS}">`
    + `<workbookPr date1904="${typeof date1904 === 'string' ? escapeXml(date1904) : date1904 ? 1 : 0}"/><sheets>`
    + sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.ad)}" sheetId="${index + 1}"${sheet.gizli ? ' state="hidden"' : ''} r:id="rId${index + 1}"/>`).join('')
    + '</sheets></workbook>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${R_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')
    + `<Relationship Id="styles" Type="${R_NS}/styles" Target="styles.xml"/>`
    + (sharedStringsXml ? `<Relationship Id="sharedStrings" Type="${R_NS}/sharedStrings" Target="sharedStrings.xml"/>` : '')
    + '</Relationships>';
  const styles = `<styleSheet xmlns="${S_NS}"><numFmts>`
    + custom.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`).join('') + '</numFmts><cellXfs>'
    + [0, ...formats].map((id) => `<xf numFmtId="${id}"/>`).join('') + '</cellXfs></styleSheet>';
  const sheetXml = (rows) => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${S_NS}"><sheetData>`
    + rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => {
      const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
      return typeof value === 'number' ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(value))}</t></is></c>`;
    }).join('')}</row>`).join('') + '</sheetData></worksheet>';
  const sheetTypes = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  return rawZip([
    { name: '[Content_Types].xml', data: contentTypes('xl/workbook.xml', XLSX_MAIN_TYPE, sheetTypes) },
    { name: '_rels/.rels', data: packageRels('xl/workbook.xml') },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/styles.xml', data: stylesXml ?? styles },
    ...(sharedStringsXml ? [{ name: 'xl/sharedStrings.xml', data: sharedStringsXml }] : []),
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheet.xml ?? sheetXml(sheet.satirlar) })),
    ...extraEntries
  ]);
}

const pdfLiteral = (text) => `(${text.replace(/[\\()]/gu, (char) => `\\${char}`)})`;

/**
 * En küçük PDF. Her sayfa `{ metin }` (WinAnsi Helvetica), `{ akis }` (ham içerik akışı) ya da `{ gorsel: true }`
 * (yalnızca görüntü çizen taranmış sayfa benzeri). `fonts` ek yazı tipleri, `forms` ek form nesneleri,
 * `trailerExtra` ek sözlük girdisidir.
 */
export function minimalPdf(pages, { fonts = null, forms = {}, trailerExtra = '', extraObjects = [], catalogExtra = '' } = {}) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalog = add(null);
  const pagesRoot = add(null);
  const helvetica = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const image = add(null);
  const imageData = Buffer.alloc(3, 0x7f);
  objects[image - 1] = { stream: imageData, dict: '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8' };
  // Yazı tipi gövdesi dizge ya da (ToUnicode akışı gibi ek nesne isteyen) `add => dizge` işlevidir.
  const fontEntries = { F1: `${helvetica} 0 R`, ...(fonts ? Object.fromEntries(Object.entries(fonts).map(([name, body]) => [name, `${add(typeof body === 'function' ? body(add) : body)} 0 R`])) : {}) };
  const xObjects = [`/Im1 ${image} 0 R`, ...Object.entries(forms).map(([name, body]) => `/${name} ${add(body)} 0 R`)].join(' ');
  for (const body of extraObjects) add(body);
  const pageIds = pages.map((page) => {
    const content = page.akis ?? (page.gorsel ? 'q 100 0 0 100 0 0 cm /Im1 Do Q' : `BT /F1 12 Tf 72 720 Td ${pdfLiteral(page.metin)} Tj ET`);
    const contentId = add({ stream: Buffer.from(content, 'latin1'), dict: page.akisSozlugu ?? '' });
    return add(`<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox ${page.mediaBox ?? "[0 0 612 792]"} /Contents ${contentId} 0 R /Resources << /Font << ${Object.entries(fontEntries).map(([name, ref]) => `/${name} ${ref}`).join(' ')} >> /XObject << ${xObjects} >> ${page.kaynaklar ?? ''} >>${page.ek ?? ''} >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRoot} 0 R ${catalogExtra} >>`;
  objects[pagesRoot - 1] = `<< /Type /Pages /Kids [${pageIds.map((pageId) => `${pageId} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let length = chunks[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const head = Buffer.from(`${index + 1} 0 obj\n`, 'latin1');
    const piece = typeof body === 'string'
      ? Buffer.concat([head, Buffer.from(`${body}\nendobj\n`, 'latin1')])
      : Buffer.concat([head, Buffer.from(`<< ${body.dict} /Length ${body.stream.length} >>\nstream\n`, 'latin1'), body.stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
    chunks.push(piece);
    length += piece.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)].join('');
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${trailerExtra} >>\nstartxref\n${length}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(chunks);
}

/** Type0/Identity-H yazı tipi ve ToUnicode eşlemesi: iki baytlık kodlar Türkçe karakterlere eşlenir. */
export function toUnicodeFont(mapping) {
  const entries = Object.entries(mapping).map(([code, char]) => `<${code}> <${char.split('').map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`);
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Sentetik def 1 begincodespacerange <0000> <FFFF> endcodespacerange ${entries.length} beginbfchar ${entries.join(' ')} endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
  return (add) => {
    const cmapId = add({ stream: Buffer.from(cmap, 'latin1'), dict: '' });
    return `<< /Type /Font /Subtype /Type0 /BaseFont /Sentetik /Encoding /Identity-H /ToUnicode ${cmapId} 0 R /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Sentetik /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>] >>`;
  };
}
