import { archiveSizeError, buildZipArchive, encodeUtf8, MAX_ZIP_ARCHIVE_BYTES } from '../xlsx/zipArchive.js';
import { escapeXml } from '../xlsx/xlsxWorkbook.js';

/**
 * Bağımlılıksız `.docx` (WordprocessingML) yazıcısı; tarayıcıda çalışır.
 *
 * Girdi, güvenli Markdown çözücüsünün blok ağacıdır (paragraf, başlık, liste, tablo, alıntı, kod, çizgi) ve metin her
 * zaman kaçışlı yazılır. Paragrafın `style` alanı belgenin biçemlerinden birini seçer. Makro, dış şablon ya da uzaktan
 * yüklenen içerik yoktur; yalnızca çözücünün kabul ettiği bağlantılar dış ilişki olarak yazılır.
 */

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const OFFICE_RELATION = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const WORD_NS = { 'xmlns:w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'xmlns:r': OFFICE_RELATION };
const WORD_CONTENT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A4, 2 cm kenar: metin sütununun genişliği (1/20 punto). */
const TEXT_WIDTH = 9638;
const MAX_LIST_LEVEL = 8;
const INDENT = 360;
const RULE_COLOR = 'D3D9E3';

/** Tek XML öğesi. Öznitelik değerleri her zaman kaçışlı yazılır; içerik hazır XML'dir ve yoksa öğe kendini kapatır. */
function tag(name, attributes, ...content) {
  if (!attributes) return content.length ? `<${name}>${content.map((part) => Array.isArray(part) ? part.join('') : part).join('')}</${name}>` : `<${name}/>`;
  const opening = [name, ...Object.entries(attributes || {}).map(([key, value]) => [key, '="', escapeXml(value), '"'].join(''))].join(' ');
  return content.length ? ['<', opening, '>', ...content.flat(), '</', name, '>'].join('') : ['<', opening, '/>'].join('');
}

/** Tek değerli biçim öğesi. */
const val = (name, value) => tag(name, { 'w:val': value });
const styled = (name, content) => (content ? tag(name, null, content) : '');

/* ── Satır içi ─────────────────────────────────────────────────── */

const font = (name) => tag('w:rFonts', { 'w:ascii': name, 'w:hAnsi': name, 'w:cs': name });
const CODE_FONT = font('Consolas');

/** Sıra, biçim şemasının beklediği sıradır. */
const RUN_PROPERTIES = [
  ['code', CODE_FONT],
  ['strong', tag('w:b')],
  ['em', tag('w:i')],
  ['del', tag('w:strike')],
  ['link', val('w:color', '1F5AA6') + val('w:u', 'single')],
  ['sup', val('w:vertAlign', 'superscript')]
];

function run(text, marks) {
  if (!marks.length && typeof text === 'string' && !text.includes('\n')) return `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  const properties = RUN_PROPERTIES.filter(([mark]) => marks.includes(mark)).map(([, xml]) => xml).join('');
  const lines = String(text ?? '').split('\n').map((line) => tag('w:t', { 'xml:space': 'preserve' }, escapeXml(line)));
  return tag('w:r', null, styled('w:rPr', properties), lines.join(tag('w:br')));
}

const hasCitation = (node) => node.type === 'sup' || node.children?.some(hasCitation);

function inline(nodes = [], context, marks = []) {
  return nodes.map((node) => {
    if (node.type === 'break') return tag('w:r', null, tag('w:br'));
    if (node.type === 'text') return run(node.value, marks);
    if (node.type === 'code') return run(node.value, [...marks, 'code']);
    if (node.type === 'link' && hasCitation(node)) {
      const linked = (child) => {
        if (child.type === 'sup' || child.type === 'break' || (!child.children && !child.value?.trim())) return child;
        if (hasCitation(child)) return { ...child, children: child.children.map(linked) };
        return { ...node, children: [child] };
      };
      const before = context.links.length;
      const content = inline(node.children.map(linked), context, marks);
      if (context.links.length !== before) return content;
      return content + inline([{ ...node, children: [{ type: 'text', value: ' Bağlantıyı aç' }] }], context, marks);
    }
    const content = inline(node.children, context, [...marks, node.type]);
    if (node.type !== 'link') return content;
    context.links.push(node.href);
    return tag('w:hyperlink', { 'r:id': `baglanti${context.links.length}` }, content);
  }).join('');
}

/* ── Bloklar ───────────────────────────────────────────────────── */

const paragraph = (style, content, properties = '') => tag('w:p', null, tag('w:pPr', null, val('w:pStyle', style), properties), content);
const indent = (level) => (level ? tag('w:ind', { 'w:left': level * INDENT }) : '');

/** Sütunun payı en uzun hücresine göredir; çok uzun metin öbür sütunları ezmez. */
function columnWidths(rows, columns, width) {
  const length = (cell = []) => cell.reduce((sum, node) => sum + (node.children ? length(node.children) : String(node.value ?? '').length), 0);
  const weights = Array.from({ length: columns }, (_, index) => Math.min(40, Math.max(8, ...rows.map((row) => length(row[index])))));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const minimum = Math.min(360, Math.floor(width / columns));
  const widths = weights.map((weight) => minimum + Math.floor(weight * (width - minimum * columns) / total));
  widths[0] += width - widths.reduce((sum, width) => sum + width, 0);
  return widths;
}

const TWIPS = 'dxa';
const size = (name, width) => tag(name, { 'w:w': width, 'w:type': TWIPS });
const RIGHT = val('w:jc', 'right');

function tableRow(cells, { widths, align, context, style, properties = '' }) {
  const content = widths.map((width, index) => tag('w:tc', null,
    tag('w:tcPr', null, size('w:tcW', width), val('w:vAlign', 'center')),
    paragraph(style, inline(cells[index], context), align[index] === 'right' ? RIGHT : align[index] === 'center' ? val('w:jc', 'center') : '')));
  return tag('w:tr', null, styled('w:trPr', properties), content);
}

const line = (side, attributes) => tag(`w:${side}`, { 'w:val': 'single', ...attributes });

/** Tablodan sonra her zaman bir paragraf gelir: art arda iki tablo Word’de tek tabloya dönüşmez. */
function table({ header = null, rows, align = [] }, context, { level, style }) {
  const all = header ? [header, ...rows] : rows;
  const left = level * INDENT;
  const width = TEXT_WIDTH - left;
  const widths = columnWidths(all, Math.max(...all.map((row) => row.length)), width);
  const borders = ['top', 'bottom', 'insideH'].map((side) => line(side, { 'w:sz': 4, 'w:space': 0, 'w:color': RULE_COLOR }));
  const options = { widths, align, context };
  const margin = Math.min(90, Math.floor(Math.min(...widths) / 6));
  const properties = tag('w:tblPr', null, size('w:tblW', width),
    left ? size('w:tblInd', left) : '', tag('w:tblBorders', null, borders[0], style === 'Alinti' ? quoteLine() : '', borders.slice(1)),
    tag('w:tblLayout', { 'w:type': 'fixed' }), tag('w:tblCellMar', null, size('w:left', margin), size('w:right', margin)));
  return tag('w:tbl', null,
    properties,
    tag('w:tblGrid', null, widths.map((width) => tag('w:gridCol', { 'w:w': width }))),
    header ? tableRow(header, { ...options, style: 'TabloBasligi', properties: tag('w:tblHeader') }) : '',
    rows.map((row, index) => tableRow(row, { ...options, style: rows.length < 16 && index < rows.length - 1 ? 'TabloDevami' : 'Tablo' }))) + paragraph('Aralik', '');
}

function list(block, context, { level, style, quotes = 0 }) {
  const depth = Math.min(level - quotes, MAX_LIST_LEVEL);
  if (block.ordered) context.numberings.push({ depth, start: block.start ?? 1 });
  const id = block.ordered ? context.numberings.length + 1 : 1;
  const marker = tag('w:numPr', null, val('w:ilvl', depth), val('w:numId', id)) + (quotes ? indent(level + 1) : '') + (style === 'Alinti' ? QUOTE_BAR : '');
  return block.items.map((item) => !item.length ? paragraph('Liste', '', marker) : item.map((child, index) => {
    // İm yalnızca maddenin ilk paragrafındadır; devamı aynı girintide sürer.
    if (index === 0 && ['paragraph', 'heading'].includes(child.type)) {
      return paragraph(child.type === 'heading' ? headingStyle(child) : 'Liste', inline(child.children, context), (child.keepNext ? KEEP_NEXT : '') + marker);
    }
    const lead = index === 0 ? paragraph('Liste', '', marker) : '';
    return lead + renderBlock(child, context, { level: depth + quotes + 1, style, quotes });
  }).join('')).join('');
}

const RULE = tag('w:pBdr', null, line('bottom', { 'w:sz': 4, 'w:space': 1, 'w:color': RULE_COLOR }));

const blockInset = ({ level, style }) => (style === 'Alinti' ? QUOTE_BAR : '') + indent(level);
const headingStyle = block => `Heading${Math.min(Math.max(block.level, 1), 7)}`;
const BLOCKS = new Map(Object.entries({
  // `keepNext`: paragraf, altındaki tablo ya da yanıtla aynı sayfada kalır.
  paragraph: (block, context, { level, style }) => paragraph(style || block.style || 'Normal', inline(block.children, context), (block.keepNext ? KEEP_NEXT : '') + indent(level)),
  heading: (block, context, position) => paragraph(headingStyle(block), inline(block.children, context), blockInset(position)),
  code: (block, context, position) => (block.language ? paragraph('Kaynak', run(block.language, []), KEEP_NEXT + blockInset(position)) : '')
    + paragraph('Kod', run(block.text, []), blockInset(position)),
  rule: (block, context, { level }) => paragraph('Aralik', '', RULE + indent(level)),
  quote: (block, context, { level, style, quotes = 0 }) => {
    const extra = Number(style === 'Alinti' || style === 'Not');
    return renderBlocks(block.children, context, { level: level + extra, quotes: quotes + extra, style: block.tone ? 'Not' : 'Alinti' });
  },
  list,
  table: (block, context, position) => table(block, context, position)
}));

function renderBlock(block, context, position) {
  const render = BLOCKS.get(block.type);
  return render ? render(block, context, position) : '';
}

function renderBlocks(blocks, context, position = { level: 0, style: null }) {
  return blocks.map((block) => {
    const xml = renderBlock(block, context, position);
    if (!position.level && !position.style) {
      context.bytes += encodeUtf8(xml).length;
      if (context.bytes > MAX_ZIP_ARCHIVE_BYTES) throw archiveSizeError(MAX_ZIP_ARCHIVE_BYTES);
    }
    return xml;
  }).join('');
}

/* ── Belgenin parçaları ────────────────────────────────────────── */

function styleXml({ id, name, base = 'Normal', next = '', paragraphXml = '', runXml = '' }) {
  const root = id === 'Normal';
  return tag('w:style', { 'w:type': 'paragraph', ...(root ? { 'w:default': 1 } : {}), 'w:styleId': id },
    val('w:name', name),
    root ? '' : val('w:basedOn', base),
    next && val('w:next', next),
    tag('w:qFormat'),
    tag('w:pPr', null, paragraphXml),
    tag('w:rPr', null, runXml));
}

const spacing = (values) => tag('w:spacing', Object.fromEntries(Object.entries(values).map(([key, value]) => [`w:${key}`, value])));
const BOLD = tag('w:b');
const KEEP_NEXT = tag('w:keepNext');
const color = (value) => val('w:color', value);
const points = (halves) => val('w:sz', halves);
const INK = color('14233C');
const MUTED = color('55627A');

const heading = (level, halves, before) => ({
  id: `Heading${level}`,
  name: `heading ${level}`,
  next: 'Normal',
  paragraphXml: KEEP_NEXT + tag('w:keepLines') + spacing({ before, after: 80 }) + val('w:outlineLvl', level - 1),
  runXml: BOLD + INK + points(halves)
});

const quoteLine = () => line('left', { 'w:sz': 12, 'w:space': 8, 'w:color': '9FB2CF' });
const QUOTE_BAR = tag('w:pBdr', null, quoteLine());
const CODE_SHADE = tag('w:shd', { 'w:val': 'clear', 'w:color': 'auto', 'w:fill': 'F3F5F9' });

const STYLES = [
  { id: 'Normal', name: 'Normal', paragraphXml: spacing({ after: 120, line: 276, lineRule: 'auto' }) },
  { id: 'Title', name: 'Title', next: 'Normal', paragraphXml: spacing({ after: 60 }), runXml: BOLD + INK + points(36) },
  heading(1, 28, 360),
  heading(2, 24, 240),
  heading(3, 22, 160),
  heading(4, 21, 140),
  heading(5, 20, 120),
  heading(6, 20, 100),
  heading(7, 20, 100),
  { id: 'Soru', name: 'Soru', next: 'Normal', paragraphXml: KEEP_NEXT + spacing({ before: 360 }) + val('w:outlineLvl', 0), runXml: BOLD },
  { id: 'Not', name: 'Not', runXml: MUTED + points(19) },
  { id: 'Kaynak', name: 'Kaynak', paragraphXml: spacing({ after: 20 }), runXml: MUTED + points(18) },
  { id: 'Alinti', name: 'Alıntı', paragraphXml: QUOTE_BAR },
  { id: 'Liste', name: 'Liste', paragraphXml: spacing({ after: 40 }) },
  { id: 'Kod', name: 'Kod', paragraphXml: CODE_SHADE, runXml: CODE_FONT + points(19) },
  { id: 'Tablo', name: 'Tablo', paragraphXml: spacing({ before: 50, after: 50, line: 240, lineRule: 'auto' }), runXml: points(20) },
  { id: 'TabloDevami', name: 'Bağlı Tablo Satırı', base: 'Tablo', paragraphXml: KEEP_NEXT },
  { id: 'TabloBasligi', name: 'Tablo Başlığı', base: 'Tablo', paragraphXml: KEEP_NEXT, runXml: BOLD + MUTED + points(18) },
  { id: 'Aralik', name: 'Aralık', paragraphXml: spacing({ after: 60, line: 120, lineRule: 'exact' }) }
];

function stylesXml() {
  const run = tag('w:rPr', null, font('Calibri'), color('1D2A41'), points(22), val('w:lang', 'tr-TR'));
  return XML_HEAD + tag('w:styles', WORD_NS, tag('w:docDefaults', null, tag('w:rPrDefault', null, run), tag('w:pPrDefault')), STYLES.map(styleXml));
}

/** 1: madde imi. Her sıralı liste kendi numarasını taşır; ikinci liste birincinin sayısından sürmez. */
function numberingXml(numberings) {
  const kind = (id, format, text) => tag('w:abstractNum', { 'w:abstractNumId': id }, val('w:multiLevelType', 'hybridMultilevel'),
    Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => tag('w:lvl', { 'w:ilvl': level }, val('w:start', 1), val('w:numFmt', format), val('w:lvlText', text(level)),
      val('w:lvlJc', 'left'), tag('w:pPr', null, tag('w:ind', { 'w:left': (level + 1) * INDENT, 'w:hanging': INDENT })))));
  const ordered = numberings.map(({ depth, start }, index) => tag('w:num', { 'w:numId': index + 2 }, val('w:abstractNumId', 1),
    tag('w:lvlOverride', { 'w:ilvl': depth }, val('w:startOverride', start))));
  return XML_HEAD + tag('w:numbering', WORD_NS, kind(0, 'bullet', () => '•'), kind(1, 'decimal', (level) => `%${level + 1}.`),
    tag('w:num', { 'w:numId': 1 }, val('w:abstractNumId', 0)), ordered);
}

/** Word'ün açarken hesapladığı alan (sayfa numarası, sayfa sayısı). */
function field(name) {
  const mark = (type) => tag('w:r', null, tag('w:fldChar', { 'w:fldCharType': type }));
  return [mark('begin'), tag('w:r', null, tag('w:instrText', { 'xml:space': 'preserve' }, ` ${name} `)), mark('separate'), tag('w:r', null, tag('w:t', null, '1')), mark('end')].join('');
}

const footerXml = (text) => XML_HEAD + tag('w:ftr', WORD_NS, paragraph('Kaynak', [run(`${text} · Sayfa `, []), field('PAGE'), run(' / ', []), field('NUMPAGES')].join(''), RIGHT));

const PARTS = [
  ['styles', 'styles.xml'],
  ['numbering', 'numbering.xml'],
  ['settings', 'settings.xml'],
  ['footer', 'footer1.xml']
];

function contentTypesXml() {
  const extension = (name, type) => tag('Default', { Extension: name, ContentType: type });
  const part = (name, type) => tag('Override', { PartName: name, ContentType: type });
  return XML_HEAD + tag('Types', { xmlns: `${PACKAGE}/content-types` },
    extension('rels', 'application/vnd.openxmlformats-package.relationships+xml'),
    extension('xml', 'application/xml'),
    part('/word/document.xml', `${WORD_CONTENT}.document.main+xml`),
    PARTS.map(([type, file]) => part(`/word/${file}`, `${WORD_CONTENT}.${type}+xml`)),
    part('/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'));
}

const relationsXml = (entries) => XML_HEAD + tag('Relationships', { xmlns: `${PACKAGE}/relationships` },
  entries.map(({ id, type, target, external }) => tag('Relationship', { Id: id, Type: type, Target: target, ...(external ? { TargetMode: 'External' } : {}) })));

const CORE_NS = {
  'xmlns:cp': `${PACKAGE}/metadata/core-properties`,
  'xmlns:dc': 'http://purl.org/dc/elements/1.1/',
  'xmlns:dcterms': 'http://purl.org/dc/terms/',
  'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance'
};

const coreXml = ({ title, creator, createdAt }) => XML_HEAD + tag('cp:coreProperties', CORE_NS,
  tag('dc:title', null, escapeXml(title)),
  tag('dc:creator', null, escapeXml(creator)),
  tag('dcterms:created', { 'xsi:type': 'dcterms:W3CDTF' }, `${createdAt.toISOString().slice(0, 19)}Z`));

const settingsXml = () => XML_HEAD + tag('w:settings', WORD_NS, tag('w:compat', null,
  tag('w:compatSetting', { 'w:name': 'compatibilityMode', 'w:uri': 'http://schemas.microsoft.com/office/word', 'w:val': 15 })));

const MARGIN = 1134;
const SECTION = tag('w:sectPr', null,
  tag('w:footerReference', { 'w:type': 'default', 'r:id': 'parca4' }),
  tag('w:pgSz', { 'w:w': 11906, 'w:h': 16838 }),
  tag('w:pgMar', { 'w:top': MARGIN, 'w:right': MARGIN, 'w:bottom': MARGIN, 'w:left': MARGIN, 'w:header': 567, 'w:footer': 567, 'w:gutter': 0 }));

/** Blok ağacı → `.docx` baytları. */
export function buildWordDocument(blocks, options) {
  const context = { links: [], numberings: [], bytes: 0 };
  return packageDocument(renderBlocks(blocks, context), context, options);
}

/** Uzun konuşmalarda turlar arasında tarayıcıya denetim verilir. */
export async function buildWordTurns(turns, options, resume) {
  const context = { links: [], numberings: [], bytes: 0 };
  const parts = [];
  for (const blocks of turns) {
    await resume();
    parts.push(renderBlocks(blocks, context));
  }
  await resume();
  return packageDocument(parts.join(''), context, options);
}

function packageDocument(body, context, { title, creator, footer = creator, createdAt = new Date() }) {
  const relations = [
    ...PARTS.map(([type, target], index) => ({ id: `parca${index + 1}`, type: `${OFFICE_RELATION}/${type}`, target })),
    ...context.links.map((target, index) => ({ id: `baglanti${index + 1}`, type: `${OFFICE_RELATION}/hyperlink`, target, external: true }))
  ];
  const files = {
    '[Content_Types].xml': contentTypesXml(),
    '_rels/.rels': relationsXml([
      { id: 'belge', type: `${OFFICE_RELATION}/officeDocument`, target: 'word/document.xml' },
      { id: 'kunye', type: `${PACKAGE}/relationships/metadata/core-properties`, target: 'docProps/core.xml' }
    ]),
    'word/document.xml': XML_HEAD + tag('w:document', WORD_NS, tag('w:body', null, body, SECTION)),
    'word/_rels/document.xml.rels': relationsXml(relations),
    'word/styles.xml': stylesXml(),
    'word/numbering.xml': numberingXml(context.numberings),
    'word/settings.xml': settingsXml(),
    'word/footer1.xml': footerXml(footer),
    'docProps/core.xml': coreXml({ title, creator, createdAt })
  };
  return buildZipArchive(Object.entries(files).map(([name, text]) => ({ name, data: encodeUtf8(text) })), { modifiedAt: createdAt });
}
