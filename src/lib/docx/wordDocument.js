import { buildZipArchive, encodeUtf8 } from '../xlsx/zipArchive.js';
import { escapeXml } from '../xlsx/xlsxWorkbook.js';

/**
 * Bağımlılıksız `.docx` (WordprocessingML) yazıcısı; tarayıcıda çalışır.
 *
 * Girdi, güvenli Markdown çözücüsünün blok ağacıdır (paragraf, başlık, liste, tablo, alıntı, kod, çizgi) ve metin her
 * zaman kaçışlı yazılır. Paragrafın `style` alanı belgenin biçemlerinden birini seçer. Makro, dış şablon ya da uzaktan
 * yüklenen içerik yoktur; yalnızca çözücünün kabul ettiği bağlantılar dış ilişki olarak yazılır.
 */

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const WORD_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const OFFICE_RELATION = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WORD_CONTENT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A4, 2 cm kenar: metin sütununun genişliği (1/20 punto). */
const TEXT_WIDTH = 9638;
const MAX_LIST_LEVEL = 8;
const INDENT = 360;

/* ── Satır içi ─────────────────────────────────────────────────── */

/** Sıra, biçim şemasının beklediği sıradır. */
const RUN_PROPERTIES = [
  ['code', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'],
  ['strong', '<w:b/>'],
  ['em', '<w:i/>'],
  ['del', '<w:strike/>'],
  ['link', '<w:color w:val="1F5AA6"/><w:u w:val="single"/>'],
  ['sup', '<w:vertAlign w:val="superscript"/>']
];

function run(text, marks) {
  const properties = RUN_PROPERTIES.filter(([mark]) => marks.includes(mark)).map(([, xml]) => xml).join('');
  const lines = String(text ?? '').split('\n').map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`);
  return `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}${lines.join('<w:br/>')}</w:r>`;
}

function inline(nodes = [], context, marks = []) {
  return nodes.map((node) => {
    if (node.type === 'break') return '<w:r><w:br/></w:r>';
    if (node.type === 'text') return run(node.value, marks);
    if (node.type === 'code') return run(node.value, [...marks, 'code']);
    const content = inline(node.children, context, [...marks, node.type]);
    if (node.type !== 'link') return content;
    context.links.push(node.href);
    return `<w:hyperlink r:id="baglanti${context.links.length}">${content}</w:hyperlink>`;
  }).join('');
}

/* ── Bloklar ───────────────────────────────────────────────────── */

const paragraph = (style, content, properties = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${properties}</w:pPr>${content}</w:p>`;
const indent = (level) => (level ? `<w:ind w:left="${level * INDENT}"/>` : '');

/** Sütunun payı en uzun hücresine göredir; çok uzun metin öbür sütunları ezmez. */
function columnWidths(rows, columns) {
  const length = (cell = []) => cell.reduce((sum, node) => sum + (node.children ? length(node.children) : String(node.value ?? '').length), 0);
  const weights = Array.from({ length: columns }, (_, index) => Math.min(40, Math.max(8, ...rows.map((row) => length(row[index])))));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => Math.floor((weight / total) * TEXT_WIDTH));
}

function tableRow(cells, { widths, align, context, style, properties = '' }) {
  const content = widths.map((width, index) => {
    const justify = align[index] === 'right' ? '<w:jc w:val="right"/>' : '';
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${paragraph(style, inline(cells[index], context), justify)}</w:tc>`;
  });
  return `<w:tr><w:trPr><w:cantSplit/>${properties}</w:trPr>${content.join('')}</w:tr>`;
}

/** Tablodan sonra her zaman bir paragraf gelir: art arda iki tablo Word’de tek tabloya dönüşmez. */
function table({ header = null, rows, align = [] }, context) {
  const all = header ? [header, ...rows] : rows;
  const widths = columnWidths(all, Math.max(...all.map((row) => row.length)));
  const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D3D9E3"/>`;
  const options = { widths, align, context };
  return `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/><w:tblBorders>${['top', 'bottom', 'insideH'].map(border).join('')}</w:tblBorders>`
    + '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>'
    + `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`
    + (header ? tableRow(header, { ...options, style: 'TabloBasligi', properties: '<w:tblHeader/>' }) : '')
    + rows.map((row) => tableRow(row, { ...options, style: 'Tablo' })).join('')
    + `</w:tbl>${paragraph('Aralik', '')}`;
}

function list(block, context, level, style) {
  const depth = Math.min(level, MAX_LIST_LEVEL);
  if (block.ordered) context.numberings.push({ depth, start: block.start ?? 1 });
  const id = block.ordered ? context.numberings.length + 1 : 1;
  const marker = `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${id}"/></w:numPr>`;
  return block.items.map((item) => item.map((child, index) => {
    // İm yalnızca maddenin ilk paragrafındadır; devamı aynı girintide sürer.
    if (index === 0 && child.type === 'paragraph') return paragraph('Liste', inline(child.children, context), marker);
    const lead = index === 0 ? paragraph('Liste', '', marker) : '';
    return lead + renderBlock(child, context, { level: depth + 1, style });
  }).join('')).join('');
}

const BLOCKS = {
  paragraph: (block, context, { level, style }) => paragraph(block.style || style || 'Normal', inline(block.children, context), indent(level)),
  heading: (block, context) => paragraph(`Heading${Math.min(Math.max(block.level, 1), 3)}`, inline(block.children, context)),
  code: (block, context, { level }) => paragraph('Kod', run(block.text, []), indent(level)),
  rule: () => paragraph('Aralik', '', '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="D3D9E3"/></w:pBdr>'),
  quote: (block, context, { level }) => renderBlocks(block.children, context, { level, style: 'Alinti' }),
  list: (block, context, { level, style }) => list(block, context, level, style),
  table: (block, context) => table(block, context)
};

function renderBlock(block, context, position) {
  return BLOCKS[block.type]?.(block, context, position) || '';
}

function renderBlocks(blocks, context, position = { level: 0, style: null }) {
  return blocks.map((block) => renderBlock(block, context, position)).join('');
}

/* ── Belgenin parçaları ────────────────────────────────────────── */

function styleXml({ id, name, base = 'Normal', next = '', paragraphXml = '', runXml = '' }) {
  return `<w:style w:type="paragraph"${id === 'Normal' ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>`
    + `${id === 'Normal' ? '' : `<w:basedOn w:val="${base}"/>`}${next && `<w:next w:val="${next}"/>`}<w:qFormat/><w:pPr>${paragraphXml}</w:pPr><w:rPr>${runXml}</w:rPr></w:style>`;
}

const heading = (level, size, before) => ({
  id: `Heading${level}`, name: `heading ${level}`, next: 'Normal',
  paragraphXml: `<w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/>`,
  runXml: `<w:b/><w:color w:val="14233C"/><w:sz w:val="${size}"/>`
});

const STYLES = [
  { id: 'Normal', name: 'Normal', paragraphXml: '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/>' },
  { id: 'Title', name: 'Title', next: 'Normal', paragraphXml: '<w:spacing w:after="60"/>', runXml: '<w:b/><w:color w:val="14233C"/><w:sz w:val="36"/>' },
  heading(1, 28, 360),
  heading(2, 24, 240),
  heading(3, 22, 160),
  { id: 'Soru', name: 'Soru', next: 'Normal', paragraphXml: '<w:keepNext/><w:spacing w:before="360"/><w:outlineLvl w:val="0"/>', runXml: '<w:b/>' },
  { id: 'Not', name: 'Not', runXml: '<w:color w:val="55627A"/><w:sz w:val="19"/>' },
  { id: 'Kaynak', name: 'Kaynak', paragraphXml: '<w:spacing w:after="20"/>', runXml: '<w:color w:val="55627A"/><w:sz w:val="18"/>' },
  { id: 'Alinti', name: 'Alıntı', paragraphXml: '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="9FB2CF"/></w:pBdr>' },
  { id: 'Liste', name: 'Liste', paragraphXml: '<w:spacing w:after="40"/>' },
  { id: 'Kod', name: 'Kod', paragraphXml: '<w:shd w:val="clear" w:color="auto" w:fill="F3F5F9"/>', runXml: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>' },
  { id: 'Tablo', name: 'Tablo', paragraphXml: '<w:spacing w:before="50" w:after="50" w:line="240" w:lineRule="auto"/>', runXml: '<w:sz w:val="20"/>' },
  { id: 'TabloBasligi', name: 'Tablo Başlığı', base: 'Tablo', paragraphXml: '<w:keepNext/>', runXml: '<w:b/><w:color w:val="55627A"/><w:sz w:val="18"/>' },
  { id: 'Aralik', name: 'Aralık', paragraphXml: '<w:spacing w:after="60" w:line="120" w:lineRule="exact"/>' }
];

const stylesXml = () => `${XML_HEAD}<w:styles ${WORD_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>`
  + '<w:color w:val="1D2A41"/><w:sz w:val="22"/><w:lang w:val="tr-TR"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>'
  + `${STYLES.map(styleXml).join('')}</w:styles>`;

/** 1: madde imi. Her sıralı liste kendi numarasını taşır; ikinci liste birincinin sayısından sürmez. */
function numberingXml(numberings) {
  const levels = (format, text) => Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>`
    + `<w:lvlText w:val="${text(level)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(level + 1) * INDENT}" w:hanging="${INDENT}"/></w:pPr></w:lvl>`).join('');
  return `${XML_HEAD}<w:numbering ${WORD_NS}>`
    + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels('bullet', () => '•')}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels('decimal', (level) => `%${level + 1}.`)}</w:abstractNum>`
    + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    + numberings.map(({ depth, start }, index) => `<w:num w:numId="${index + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${depth}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`).join('')
    + '</w:numbering>';
}

const field = (name) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const footerXml = (text) => `${XML_HEAD}<w:ftr ${WORD_NS}>${paragraph('Kaynak', `${run(`${text} · Sayfa `, [])}${field('PAGE')}${run(' / ', [])}${field('NUMPAGES')}`, '<w:jc w:val="right"/>')}</w:ftr>`;

const PARTS = [
  ['styles', 'styles.xml'],
  ['numbering', 'numbering.xml'],
  ['settings', 'settings.xml'],
  ['footer', 'footer1.xml']
];

const contentTypesXml = () => `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
  + `<Override PartName="/word/document.xml" ContentType="${WORD_CONTENT}.document.main+xml"/>`
  + PARTS.map(([type, file]) => `<Override PartName="/word/${file}" ContentType="${WORD_CONTENT}.${type}+xml"/>`).join('')
  + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';

const relationsXml = (entries) => `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + entries.map(({ id, type, target, external }) => `<Relationship Id="${id}" Type="${type}" Target="${escapeXml(target)}"${external ? ' TargetMode="External"' : ''}/>`).join('')
  + '</Relationships>';

const coreXml = ({ title, creator, createdAt }) => `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
  + `<dc:title>${escapeXml(title)}</dc:title><dc:creator>${escapeXml(creator)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${createdAt.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;

const settingsXml = () => `${XML_HEAD}<w:settings ${WORD_NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

const SECTION = '<w:sectPr><w:footerReference w:type="default" r:id="parca4"/><w:pgSz w:w="11906" w:h="16838"/>'
  + '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';

/** Blok ağacı → `.docx` baytları. */
export function buildWordDocument(blocks, { title, creator, footer = creator, createdAt = new Date() }) {
  const context = { links: [], numberings: [] };
  const body = renderBlocks(blocks, context);
  const relations = [
    ...PARTS.map(([type, target], index) => ({ id: `parca${index + 1}`, type: `${OFFICE_RELATION}/${type}`, target })),
    ...context.links.map((target, index) => ({ id: `baglanti${index + 1}`, type: `${OFFICE_RELATION}/hyperlink`, target, external: true }))
  ];
  const files = {
    '[Content_Types].xml': contentTypesXml(),
    '_rels/.rels': relationsXml([
      { id: 'belge', type: `${OFFICE_RELATION}/officeDocument`, target: 'word/document.xml' },
      { id: 'kunye', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }
    ]),
    'word/document.xml': `${XML_HEAD}<w:document ${WORD_NS}><w:body>${body}${SECTION}</w:body></w:document>`,
    'word/_rels/document.xml.rels': relationsXml(relations),
    'word/styles.xml': stylesXml(),
    'word/numbering.xml': numberingXml(context.numberings),
    'word/settings.xml': settingsXml(),
    'word/footer1.xml': footerXml(footer),
    'docProps/core.xml': coreXml({ title, creator, createdAt })
  };
  return buildZipArchive(Object.entries(files).map(([name, text]) => ({ name, data: encodeUtf8(text) })), { modifiedAt: createdAt });
}
