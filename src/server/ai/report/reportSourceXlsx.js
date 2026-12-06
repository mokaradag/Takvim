import 'server-only';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, renderSourceScript, ReportSourceError, splitLines } from './reportSourceErrors.js';
import { attribute, OOXML_NS, parseSourceXml, readRelationships } from './reportSourceXml.js';
import { findPart, readSourceZip, resolvePartTarget } from './reportSourceZip.js';

/**
 * Bilgin Aşama 4I-E1 — Excel (XLSX) çalışma kitabından sınırlı veri çıkarımı.
 *
 * Yalnızca görünür çalışma sayfalarının dolu hücreleri okunur. Hücre türü dosyadaki türden alınır: metin hücresi hiçbir
 * zaman sayıya çevrilmez; sayılar Türkçe gösterimle, tarih biçimli sayılar (1900 ve 1904 tarih sistemleri) tarih olarak
 * yazılır. Formüller yeniden hesaplanmaz: dosyada kayıtlı son değer kullanılır ve bildirilir; kayıtlı değeri olmayan
 * formül boş gösterilir. Dış bağlantılar, veri bağlantıları, grafikler ve görseller izlenmez/incelenmez. Her parça hücre
 * aralığı ve sayfa adıyla köken taşır.
 */

const S = OOXML_NS.S;
const R = OOXML_NS.R;
const NO_NAMESPACE = new Set();
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_TIME_FORMATS = new Set([18, 19, 20, 21, 32, 33, 45, 46, 47]);
const BUILTIN_SECONDS_FORMATS = new Set([19, 21, 33, 45, 46, 47]);
const BUILTIN_PERCENT_FORMATS = new Set([9, 10]);
const LOCAL_CURRENCY_FORMATS = new Set([5, 6, 7, 8, 42, 44]);
const MAX_FORMAT_CHARS = 255;
const NUMBER_FORMATS = Object.fromEntries(['decimal', 'percent'].map((style) => [style, {
  ordinary: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100 }),
  scientific: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100, notation: 'scientific' })
}]));
const CELL_REF = /^([A-Z]{1,3})([1-9]\d{0,6})$/u;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DAY_SECONDS = 86400;
const MAX_XLSX_COLUMNS = 16384;
const MAX_XLSX_ROWS = 1048576;
const FORMAT_LITERAL = '\uFFFC';
const XLSX_EXTENSION = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';

function unsigned(value) {
  return /^\+?\d+$/u.test(value?.trim() ?? '') ? Number(value) : NaN;
}

function columnIndex(letters) {
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index;
}

function columnLetters(index) {
  let letters = '';
  let value = index;
  while (value > 0) {
    const rest = (value - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

function formatSections(code) {
  const empty = () => ({ tokens: '', parts: [] });
  const sections = [empty()];
  // Köşeli ayraçlı biçim belirteçleri iç içe geçmez.
  for (let token of code.split(/("[^"]*"|\\.|[_*].|\[[^[\]]*\]|;)/gu).filter(Boolean)) {
    const current = sections.at(-1);
    const addLiteral = (value) => {
      current.tokens += FORMAT_LITERAL;
      const previous = current.parts.at(-1);
      if (previous?.literal) previous.text += value;
      else current.parts.push({ text: value, literal: true });
    };
    if (token === ';') sections.push(empty());
    else if (token.startsWith('[')) {
      const elapsed = /^\[([hms])\1*\]$/iu.exec(token);
      const condition = /^\[(<=|>=|<>|=|<|>)(.+)\]$/u.exec(token);
      if (elapsed) current.elapsed = elapsed[1].toLowerCase();
      if (condition && DECIMAL.test(condition[2])) current.condition = [condition[1], Number(condition[2])];
      if (token.startsWith('[$')) {
        const locale = token.slice(2, -1);
        const separator = locale.indexOf('-');
        const currency = separator < 0 ? locale : locale.slice(0, separator);
        if (currency) addLiteral(currency);
        current.era ||= /^-(?:ja(?:-|$)|0*411$)/iu.test(locale);
      }
    } else if (token.startsWith('"') || token.startsWith('\\')) {
      const value = token.startsWith('"') ? token.slice(1, -1) : token.slice(1);
      addLiteral(value);
    } else if (/^[_*]/u.test(token)) {
      addLiteral(' ');
    } else {
      // Ölçek virgülü, ancak sayı yer tutucusunu doğrudan izlediğinde ölçeği değiştirir.
      const punctuation = current.tokens.endsWith(FORMAT_LITERAL) ? /^,+/u.exec(token)?.[0] : null;
      if (punctuation) {
        addLiteral(punctuation);
        token = token.slice(punctuation.length);
      }
      current.tokens += token.toLowerCase();
      if (token) current.parts.push({ text: token, literal: false });
    }
  }
  return sections;
}

const FORMAT_CONDITIONS = {
  '<': (value, limit) => value < limit,
  '>': (value, limit) => value > limit,
  '<=': (value, limit) => value <= limit,
  '>=': (value, limit) => value >= limit,
  '<>': (value, limit) => value !== limit,
  '=': (value, limit) => value === limit
};

function selectNumberSection(sections, value) {
  const numeric = sections.slice(0, 3);
  if (numeric.at(-1)?.tokens.includes('@')) numeric.pop();
  const positional = numeric[value === 0 && numeric.length === 3 ? 2 : value < 0 && numeric.length > 1 ? 1 : 0];
  const conditional = numeric.find(({ condition }) => condition && FORMAT_CONDITIONS[condition[0]](value, condition[1]));
  if (conditional) return conditional;
  if (!numeric[0]?.condition && !positional?.condition) return positional;
  if (numeric[0]?.condition) return numeric.find(({ condition }) => !condition);
  const fallbacks = numeric.filter(({ condition }) => !condition);
  return fallbacks.length === 1 ? fallbacks[0] : null;
}

function classifyFormat(sections, value) {
  const selected = selectNumberSection(sections, value);
  if (!selected?.tokens.trim()) return { unavailable: true };
  const { elapsed, parts, era } = selected;
  const tokens = selected.tokens.replace(/am\/pm|a\/p|general|(?<=[0#?])e[+-]?[0#?]+/gu, '');
  const fields = tokens.match(/[ydhmseg]+/gu)?.flatMap((field) => field.match(/(.)\1*/gu)) ?? [];
  const hours = fields.some((field) => field[0] === 'h');
  const seconds = fields.some((field) => field[0] === 's');
  let minutes = false;
  let month = null;
  for (const [index, field] of fields.entries()) {
    if (field[0] !== 'm') continue;
    if (field.length <= 2 && (fields[index - 1]?.[0] === 'h' || fields[index + 1]?.[0] === 's' || (index === 0 && elapsed === 'h'))) minutes = true;
    else month = field.length;
  }
  const date = /[dy]/u.test(tokens) || (era && /[ge]/u.test(tokens));
  const numericPattern = /[0#?][0#?,]*(?:\.[0#?]+)?(?:,+)?/u.exec(tokens)?.[0] ?? '';
  const scaling = /,+$/u.exec(numericPattern)?.[0].length ?? /,+(?=\.)/u.exec(numericPattern)?.[0].length ?? 0;
  const literals = parts.flatMap(({ text, literal }) => literal ? [text.trim()] : (text.match(/\p{Sc}/gu) ?? []));
  const label = cleanExtractedText(literals.filter((literal) => !/^(?:[-+()]|%)?$/u.test(literal)).join(' '));
  const numberFields = tokens.match(/[0#?][0#?,]*(?:\.[0#?]+)?(?:,+)?/gu) ?? [];
  const temporal = date || month || hours || minutes || seconds || elapsed;
  if (!temporal && label && numberFields.length > 1) return { unavailable: true };
  return {
    date, time: !elapsed && (hours || minutes || seconds), elapsed, month, hours, minutes, seconds,
    fraction: Math.min(6, (elapsed === 's' ? /\.(0+)/u : /s+\.(0+)/u).exec(tokens)?.[1].length ?? 0),
    percent: tokens.includes('%'), literalPercent: literals.includes('%'), scaling: Math.min(scaling, 100), label,
    digits: /^0{2,21}$/u.test(numericPattern) ? numericPattern.length : null
  };
}

function applyTextFormat(sections, value) {
  const section = sections[3] ?? sections.find(({ tokens }) => tokens.includes('@'));
  if (!section) return { text: value };
  if (!/^\s*@\s*$/u.test(section.tokens.replaceAll(FORMAT_LITERAL, ''))) return { text: value, unavailable: true };
  return { text: section.parts.map(({ text, literal }) => literal ? text : text.replace('@', () => value)).join('') };
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatSerial(serial, date1904, kind) {
  const precision = 10 ** (kind.fraction ?? 0);
  const secondsText = (ticks) => {
    const fraction = precision > 1 ? ',' + String(ticks % precision).padStart(kind.fraction, '0') : '';
    return pad(Math.floor(ticks / precision) % 60) + fraction;
  };
  if (kind.elapsed) {
    const ticks = Math.round(Math.abs(serial) * DAY_SECONDS * precision);
    if (!Number.isSafeInteger(ticks)) return null;
    const total = Math.floor(ticks / precision);
    const sign = serial < 0 ? '-' : '';
    if (kind.elapsed === 's') return sign + String(total) + (precision > 1 ? secondsText(ticks).slice(2) : '');
    const parts = [String(Math.floor(total / (kind.elapsed === 'h' ? 3600 : 60)))];
    if (kind.elapsed === 'h' && (kind.minutes || kind.seconds)) parts.push(pad(Math.floor(total / 60) % 60));
    if (kind.seconds) parts.push(secondsText(ticks));
    return sign + parts.join(':');
  }
  const end = date1904 ? 2957004 : 2958466;
  if (serial < 0 || serial >= end) return null;
  const exactDays = Math.floor(serial);
  const ticks = kind.time ? Math.round((serial - exactDays) * DAY_SECONDS * precision) : 0;
  const total = Math.floor(ticks / precision);
  const days = exactDays + Math.floor(total / DAY_SECONDS);
  const time = [
    ...(kind.hours ? [pad(Math.floor(total / 3600) % 24)] : []),
    ...(kind.minutes ? [pad(Math.floor(total / 60) % 60)] : []),
    ...(kind.seconds ? [secondsText(ticks)] : [])
  ].join(':');
  if (kind.time && !kind.date && !kind.month) return time;
  if (days >= end || (!date1904 && days < 1)) return null;
  // Excel 1900 sistemindeki uyumluluk günü olan 29 Şubat, 1 Marttan ayrı tutulur.
  const offset = date1904 ? 24107 : (days >= 61 ? 25569 : 25568);
  const date = new Date((days - offset) * DAY_SECONDS * 1000);
  if (kind.month && !kind.date) {
    const month = !date1904 && days === 60 ? new Date(Date.UTC(1900, 1, 28)) : date;
    const names = ['numeric', '2-digit', 'short', 'long'];
    const monthText = new Intl.DateTimeFormat('tr-TR', { month: names[Math.min(kind.month, names.length) - 1], timeZone: 'UTC' }).format(month);
    return time ? monthText + ' ' + time : monthText;
  }
  const day = !date1904 && days === 60 ? '29.02.1900' : `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
  return kind.time ? `${day} ${time}` : day;
}

function formatNumber(raw, number, { percent, scaling, label, digits, literalPercent }) {
  const suffix = (literalPercent && !percent ? '%' : '') + (label ? ' ' + label : '');
  if (digits && !percent && !scaling && Number.isInteger(number)) {
    const value = new Intl.NumberFormat('tr-TR', { minimumIntegerDigits: digits, useGrouping: false }).format(raw);
    return value + suffix;
  }
  let value = raw;
  if (scaling) {
    const [coefficient, exponent = '0'] = raw.toLowerCase().split('e');
    value = coefficient + 'e' + (Number(exponent) - 3 * scaling);
  }
  const formats = NUMBER_FORMATS[percent ? 'percent' : 'decimal'];
  const formatter = Math.abs(Number(value)) < 1e-90 ? formats.scientific : formats.ordinary;
  const formatted = (/^[-+]?0*(?:\.0*)?(?:e[+-]?\d+)?$/iu.test(raw) ? formats.ordinary : formatter).format(value);
  return formatted + suffix;
}

function decodeSpreadsheetString(text) {
  // ST_Xstring tek geçişte çözülür. Kaçırılmış bir alt çizgi, ardından gelen belirteci ikinci kez çözmez.
  return text.replace(/_x([0-9a-fA-F]{4})_/gu, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

async function readStyles(buffer, checkpoint) {
  const custom = new Map();
  const differential = [];
  if (!buffer) return { formats: [0], custom, differential };
  const formats = { cellXfs: [], cellStyleXfs: [] };
  let group = null;
  let inDxf = false;
  await parseSourceXml(buffer, {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'dxf') {
        differential.push(false);
        inDxf = true;
      } else if (node.local === 'numFmt') {
        if (inDxf) differential[differential.length - 1] = true;
        else custom.set(Number(attribute(node, 'numFmtId', NO_NAMESPACE)), attribute(node, 'formatCode', NO_NAMESPACE));
      }
      else if (node.local === 'cellXfs' || node.local === 'cellStyleXfs') group = node.local;
      else if (group && node.local === 'xf') {
        const id = attribute(node, 'numFmtId', NO_NAMESPACE);
        const parent = attribute(node, 'xfId', NO_NAMESPACE);
        const apply = attribute(node, 'applyNumberFormat', NO_NAMESPACE)?.trim();
        formats[group].push({ id: id === null ? null : Number(id), parent: parent === null ? null : Number(parent), inherit: apply === '0' || apply === 'false' });
      }
    },
    close(node) {
      if (S.has(node.uri) && node.local === group) group = null;
      if (S.has(node.uri) && node.local === 'dxf') inDxf = false;
    }
  }, checkpoint);
  return {
    formats: formats.cellXfs.length ? formats.cellXfs.map(({ id, parent, inherit }) => {
      const base = formats.cellStyleXfs[parent]?.id ?? 0;
      return inherit ? base : id ?? base;
    }) : [0],
    custom,
    differential
  };
}

function readRichRunProperty(node, run) {
  if (node.local === 'vertAlign') run.script = attribute(node, 'val', NO_NAMESPACE);
  if (node.local === 'strike') {
    const value = attribute(node, 'val', NO_NAMESPACE)?.trim();
    run.strike = value == null || value === '1' || value === 'true';
  }
}

function renderRichRun(text, { script, strike }) {
  const content = renderSourceScript(decodeSpreadsheetString(text), script);
  return strike && content.trim() ? '[üstü çizili: ' + content + ']' : content;
}

async function readSharedStrings(buffer, checkpoint) {
  const strings = [];
  if (!buffer) return strings;
  let item = null;
  let phonetic = 0;
  let segment = null;
  let run = {};
  await parseSourceXml(buffer, {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'si') item = [];
      else if (node.local === 'rPh') phonetic += 1;
      else if (!phonetic) readRichRunProperty(node, run);
      if (node.local === 't' && item && !phonetic) segment = '';
    },
    close(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'si') {
        strings.push(item.join(''));
        item = null;
      } else if (node.local === 'rPh') phonetic -= 1;
      else if (node.local === 't' && segment !== null) {
        item.push(renderRichRun(segment, run));
        segment = null;
      } else if (node.local === 'r') run = {};
    },
    text(value) {
      if (segment !== null) segment += value;
    }
  }, checkpoint);
  return strings;
}

function isSheetElement(node, local) {
  return node?.local === local && S.has(node.uri);
}

const HEADER_FOOTER_FIELD = /&(?:&|"[^"]*"|K(?:[\da-f]{6}|\d{2}[.+-]\d{3})|\d+|[LCRPNDTFAZGBIESUXYO])/giu;

/**
 * @param {Buffer} buffer - XLSX baytları.
 * @param {{ mainPart: string, checkpoint: Function, budget: { add: Function }, sheetsLeft: number, cellsLeft: number }} context - Bağlam.
 */
export async function extractXlsxSource(buffer, { mainPart, checkpoint, budget, sheetsLeft, cellsLeft }) {
  const lowerMain = mainPart.toLowerCase();
  const baseDir = lowerMain.includes('/') ? mainPart.slice(0, mainPart.lastIndexOf('/')) : '';
  const relsName = `${baseDir ? baseDir + '/' : ''}_rels/${mainPart.slice(mainPart.lastIndexOf('/') + 1)}.rels`;
  // Önce çalışma kitabı ve ilişkileri; sayfa parçaları ilişkilerden çözülür.
  const head = await readSourceZip(buffer, { want: (name) => name.toLowerCase() === lowerMain || name.toLowerCase() === relsName.toLowerCase(), checkpoint });
  const workbookPart = findPart(head.names, mainPart);
  const relationsPart = findPart(head.names, relsName);
  if (!workbookPart || !relationsPart) throw new ReportSourceError('SOURCE_CORRUPT');
  checkpoint();
  const relations = await readRelationships(head.parts.get(relationsPart), checkpoint);
  const sheets = [];
  let date1904 = false;
  let externalReferences = false;
  await parseSourceXml(head.parts.get(workbookPart), {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'sheet') {
        const name = decodeSpreadsheetString(attribute(node, 'name', NO_NAMESPACE) ?? '');
        if (!name.trim() || /[\n\t]/u.test(name) || cleanExtractedText(name, false, true) !== name.normalize('NFC')) {
          throw new ReportSourceError('SOURCE_CORRUPT');
        }
        sheets.push({ name, state: attribute(node, 'state', NO_NAMESPACE) ?? 'visible', rid: attribute(node, 'id', R) });
      } else if (node.local === 'workbookPr') {
        const value = attribute(node, 'date1904', NO_NAMESPACE)?.trim();
        date1904 = value === '1' || value === 'true';
      } else if (node.local === 'externalReference') {
        externalReferences = true;
      }
    }
  }, checkpoint);
  const target = (relation) => (relation && !relation.external ? resolvePartTarget(baseDir, relation.target) : null);
  const byType = (suffix) => [...relations.values()].find((relation) => relation.type.endsWith(suffix));
  const sharedName = target(byType('/sharedStrings'));
  const stylesRelation = byType('/styles');
  const stylesName = target(stylesRelation);
  const hidden = sheets.filter((sheet) => sheet.state !== 'visible');
  const visible = sheets.filter((sheet) => sheet.state === 'visible').map((sheet) => {
    const relation = relations.get(sheet.rid);
    // Grafik sayfaları (chartsheet) veri taşımaz; görsel olarak sayılır.
    const isWorksheet = Boolean(relation?.type.endsWith('/worksheet'));
    return { ...sheet, part: isWorksheet ? target(relation) : null, chart: Boolean(relation?.type.endsWith('/chartsheet')) };
  });
  const wanted = new Set([sharedName, stylesName, ...visible.map((sheet) => sheet.part)].filter(Boolean).map((name) => name.toLowerCase()));
  const sheetCount = visible.filter((sheet) => !sheet.chart).length;
  if (sheetCount > sheetsLeft) throw new ReportSourceError('SOURCE_SHEET_LIMIT', { sayfa: sheetCount, kalan: sheetsLeft });
  const body = await readSourceZip(buffer, { want: (name) => wanted.has(name.toLowerCase()), checkpoint });
  const part = (name) => {
    const found = name ? findPart(body.names, name) : null;
    return found ? body.parts.get(found) : null;
  };
  const stylesPart = part(stylesName);
  if (stylesRelation && !stylesPart) throw new ReportSourceError('SOURCE_CORRUPT');
  const styles = await readStyles(stylesPart, checkpoint);
  const strings = await readSharedStrings(part(sharedName), checkpoint);
  const formatKind = new Map();
  const customFormatOf = (id) => {
    if (!formatKind.has(id)) {
      const code = styles.custom.get(id);
      formatKind.set(id, code && code.length <= MAX_FORMAT_CHARS ? formatSections(code) : null);
    }
    return formatKind.get(id);
  };
  const kindOfStyle = (styleIndex, value) => {
    const id = styles.formats[styleIndex] ?? 0;
    if (styles.custom.has(id)) {
      const sections = customFormatOf(id);
      return sections ? classifyFormat(sections, value) : { unavailable: true };
    }
    if (id === 46) return { elapsed: 'h', minutes: true, seconds: true };
    if (BUILTIN_TIME_FORMATS.has(id)) return { time: true, hours: id !== 45 && id !== 47, minutes: true, seconds: BUILTIN_SECONDS_FORMATS.has(id), fraction: id === 47 ? 1 : 0 };
    if (BUILTIN_DATE_FORMATS.has(id)) return { date: true, time: id === 22, hours: id === 22, minutes: id === 22 };
    if (BUILTIN_PERCENT_FORMATS.has(id)) return { percent: true };
    if (LOCAL_CURRENCY_FORMATS.has(id)) return { unavailable: true };
    return {};
  };

  const sections = [];
  const counts = { cells: 0, cached: 0, missing: 0, empty: 0 };
  const countCell = () => {
    counts.cells += 1;
    if (counts.cells > cellsLeft) throw new ReportSourceError('SOURCE_CELL_LIMIT', { hucre: counts.cells, kalan: cellsLeft, enAz: true });
  };
  let conditional = false;
  let badDate = false;
  let unavailableFormat = false;
  let ignoredVisuals = visible.some((sheet) => sheet.chart);
  let ignoredHeaderFooter = false;
  for (const sheet of visible) {
    checkpoint();
    if (sheet.chart) continue;
    const xml = part(sheet.part);
    if (!xml) throw new ReportSourceError('SOURCE_CORRUPT');
    const rows = new Map();
    const merges = new Map();
    const elements = [];
    let cellNode = null;
    let activeRow = null;
    let rowNumber = 0;
    let rowCoordinatesKnown = false;
    let rowStyle = null;
    let columnStyles = null;
    let columnCursor = 0;
    let textTarget = null;
    let inlineText = '';
    let headerFooter = null;
    await parseSourceXml(xml, {
      open(node) {
        const parent = elements.at(-1);
        const grandparent = elements.at(-2);
        elements.push(node);
        if (!parent) {
          if (!isSheetElement(node, 'worksheet')) throw new ReportSourceError('SOURCE_CORRUPT');
          return;
        }
        const sheetChild = parent === elements[0];
        const sheetGrandchild = grandparent === elements[0];
        if (!S.has(node.uri)) {
          if (node.uri === XLSX_EXTENSION) {
            ignoredVisuals ||= node.local === 'sparkline'
              || (node.local === 'cfRule' && ['iconSet', 'dataBar', 'colorScale'].includes(attribute(node, 'type', NO_NAMESPACE)));
          }
          return;
        }
        switch (node.local) {
          case 'col': {
            if (!sheetGrandchild || !isSheetElement(parent, 'cols')) break;
            const min = unsigned(attribute(node, 'min', NO_NAMESPACE));
            const max = unsigned(attribute(node, 'max', NO_NAMESPACE));
            const style = unsigned(attribute(node, 'style', NO_NAMESPACE));
            if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && max <= MAX_XLSX_COLUMNS
              && Number.isInteger(style) && style >= 0 && style < styles.formats.length) {
              columnStyles ??= new Uint32Array(MAX_XLSX_COLUMNS + 1);
              columnStyles.fill(style, min, max + 1);
            }
            break;
          }
          case 'row': {
            if (sheetChild) throw new ReportSourceError('SOURCE_CORRUPT');
            if (!sheetGrandchild || !isSheetElement(parent, 'sheetData')) break;
            const declared = attribute(node, 'r', NO_NAMESPACE);
            rowNumber = declared === null ? rowNumber + 1 : unsigned(declared);
            if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > MAX_XLSX_ROWS) throw new ReportSourceError('SOURCE_CORRUPT');
            activeRow = node;
            rowCoordinatesKnown = declared !== null;
            columnCursor = 0;
            const customFormat = attribute(node, 'customFormat', NO_NAMESPACE)?.trim();
            const declaredStyle = unsigned(attribute(node, 's', NO_NAMESPACE) ?? '0');
            rowStyle = (customFormat === '1' || customFormat === 'true') && Number.isInteger(declaredStyle) && declaredStyle < styles.formats.length
              ? declaredStyle : null;
            break;
          }
          case 'c': {
            if (sheetChild || (sheetGrandchild && isSheetElement(parent, 'sheetData'))) throw new ReportSourceError('SOURCE_CORRUPT');
            if (parent !== activeRow) break;
            const ref = attribute(node, 'r', NO_NAMESPACE);
            const match = ref === null ? null : CELL_REF.exec(ref);
            const column = match ? columnIndex(match[1]) : columnCursor + 1;
            const row = match ? Number(match[2]) : rowNumber;
            if ((ref !== null && !match) || (rowCoordinatesKnown && row !== rowNumber) || row > MAX_XLSX_ROWS || column > MAX_XLSX_COLUMNS) {
              throw new ReportSourceError('SOURCE_CORRUPT');
            }
            rowNumber = row;
            rowCoordinatesKnown = true;
            columnCursor = column;
            const explicitStyle = attribute(node, 's', NO_NAMESPACE);
            // Açık s=0 bile satır ve sütun biçimine göre önceliklidir.
            const style = explicitStyle === null ? (rowStyle ?? columnStyles?.[column] ?? 0) : unsigned(explicitStyle);
            if (!Number.isInteger(style) || style >= styles.formats.length) throw new ReportSourceError('SOURCE_CORRUPT');
            cellNode = { node, row: rowNumber, column, type: attribute(node, 't', NO_NAMESPACE) ?? 'n', style, value: null, inline: [], formula: false, run: {} };
            break;
          }
          case 'f':
            if (cellNode?.node === parent) cellNode.formula = true;
            break;
          case 'v':
            if (cellNode?.node === parent) {
              cellNode.value = '';
              textTarget = node;
            }
            break;
          case 't':
            if (cellNode?.type === 'inlineStr' && (
              (isSheetElement(parent, 'is') && grandparent === cellNode.node)
              || (isSheetElement(parent, 'r') && isSheetElement(grandparent, 'is') && elements.at(-4) === cellNode.node)
            )) {
              textTarget = node;
              inlineText = '';
            }
            break;
          case 'vertAlign':
          case 'strike':
            if (cellNode?.type === 'inlineStr' && isSheetElement(parent, 'rPr') && isSheetElement(grandparent, 'r')
              && isSheetElement(elements.at(-4), 'is') && elements.at(-5) === cellNode.node) {
              readRichRunProperty(node, cellNode.run);
            }
            break;
          case 'cfRule': {
            if (!sheetGrandchild || !isSheetElement(parent, 'conditionalFormatting')) break;
            const format = attribute(node, 'dxfId', NO_NAMESPACE);
            conditional ||= format !== null && Boolean(styles.differential[Number(format)]);
            ignoredVisuals ||= ['iconSet', 'dataBar', 'colorScale'].includes(attribute(node, 'type', NO_NAMESPACE));
            break;
          }
          case 'picture':
          case 'drawing':
          case 'legacyDrawing':
          case 'oleObjects':
            ignoredVisuals ||= sheetChild;
            break;
          case 'oddHeader':
          case 'oddFooter':
          case 'evenHeader':
          case 'evenFooter':
          case 'firstHeader':
          case 'firstFooter':
            if (sheetGrandchild && isSheetElement(parent, 'headerFooter')) headerFooter = { node, text: '' };
            break;
          case 'mergeCell': {
            if (!sheetGrandchild || !isSheetElement(parent, 'mergeCells')) break;
            const range = attribute(node, 'ref', NO_NAMESPACE)?.split(':') ?? [];
            const start = CELL_REF.exec(range[0] ?? '');
            const end = CELL_REF.exec(range[1] ?? '');
            if (range.length !== 2 || !start || !end || columnIndex(start[1]) > columnIndex(end[1])
              || Number(start[2]) > Number(end[2]) || columnIndex(end[1]) > MAX_XLSX_COLUMNS || Number(end[2]) > MAX_XLSX_ROWS) {
              throw new ReportSourceError('SOURCE_CORRUPT');
            }
            merges.set(start[0], { range: range.join(':'), column: columnIndex(end[1]), row: Number(end[2]) });
            break;
          }
          default:
            break;
        }
      },
      close(node) {
        elements.pop();
        if (!S.has(node.uri)) return;
        if (node === headerFooter?.node) {
          const text = headerFooter.text.replace(HEADER_FOOTER_FIELD, (field) => {
            ignoredVisuals ||= field.toUpperCase() === '&G';
            return field === '&&' ? '&' : '';
          });
          ignoredHeaderFooter ||= Boolean(text.trim());
          headerFooter = null;
        }
        if (node === activeRow) activeRow = null;
        if (!cellNode) return;
        if (node.local === 'r' && isSheetElement(elements.at(-1), 'is') && elements.at(-2) === cellNode.node) cellNode.run = {};
        if (textTarget === node) {
          if (node.local === 't') cellNode.inline.push(renderRichRun(inlineText, cellNode.run));
          textTarget = null;
        }
        if (node !== cellNode.node) return;
        const cell = cellNode;
        cellNode = null;
        if (cell.formula) countCell();
        let text = null;
        if (cell.type === 'inlineStr') text = cell.inline.join('');
        else if (cell.type === 'str' && cell.value !== null) text = decodeSpreadsheetString(cell.value);
        else if (cell.value?.trim()) {
          const raw = cell.value.trim();
          switch (cell.type) {
            case 's': {
              const index = Number(raw);
              if (!Number.isSafeInteger(index) || index < 0 || index >= strings.length) throw new ReportSourceError('SOURCE_CORRUPT');
              text = strings[index];
              break;
            }
            case 'b':
              if (raw !== '1' && raw !== '0') throw new ReportSourceError('SOURCE_CORRUPT');
              text = raw === '1' ? 'DOĞRU' : 'YANLIŞ';
              break;
            case 'e':
              text = raw;
              break;
            case 'd': {
              const date = /^(\d{4})-(\d{2})-(\d{2})(?:T(.+))?$/u.exec(raw);
              text = date ? date[3] + '.' + date[2] + '.' + date[1] + (date[4] ? ' ' + date[4] : '') : raw;
              const timestamp = date && Date.parse(raw.length === 10 || /(?:Z|[+-]\d{2}:\d{2})$/u.test(raw) ? raw : raw + 'Z');
              if (Number.isFinite(timestamp)) {
                let serial = timestamp / (DAY_SECONDS * 1000) + (date1904 ? 24107 : 25569);
                if (!date1904 && serial < 61) serial -= 1;
                const kind = kindOfStyle(cell.style, serial);
                if (kind.date || kind.time || kind.elapsed || kind.month) text = formatSerial(serial, date1904, kind) ?? text;
              }
              break;
            }
            default: {
              const number = Number(raw);
              if (!DECIMAL.test(raw) || !Number.isFinite(number)) {
                text = raw;
                break;
              }
              const kind = kindOfStyle(cell.style, number);
              unavailableFormat ||= Boolean(kind.unavailable);
              if (kind.date || kind.time || kind.elapsed || kind.month) {
                text = formatSerial(number, date1904, kind);
                badDate ||= text === null;
              }
              text ??= formatNumber(raw, number, kind);
            }
          }
        }
        if (cell.formula) {
          if (text === null || (text === '' && cell.type !== 'str')) {
            counts.missing += 1;
            return;
          }
          counts.cached += 1;
        }
        const textual = cell.type === 'str' || cell.type === 's' || cell.type === 'inlineStr';
        const format = styles.formats[cell.style];
        if (textual && text?.trim() && styles.custom.has(format)) {
          const sections = customFormatOf(format);
          const formatted = sections ? applyTextFormat(sections, text) : { text, unavailable: true };
          text = formatted.text;
          unavailableFormat ||= Boolean(formatted.unavailable);
        }
        const clean = text === null ? '' : cleanExtractedText(text, !textual, textual);
        if (!clean.trim()) return;
        if (!cell.formula) countCell();
        const row = rows.get(cell.row);
        const value = /[|"\\\t\n]|^\s|\s$/u.test(clean) ? JSON.stringify(clean) : clean;
        const entry = `${columnLetters(cell.column)}=${value}`;
        budget.add((row ? ' | ' : `Satır ${cell.row}: `) + entry);
        if (!row) rows.set(cell.row, []);
        rows.get(cell.row).push({ column: cell.column, entry });
      },
      text(value) {
        if (headerFooter && headerFooter.node === elements.at(-1)) headerFooter.text += value;
        if (!cellNode || textTarget !== elements.at(-1)) return;
        if (textTarget.local === 'v') cellNode.value += value;
        else inlineText += value;
      }
    }, checkpoint);
    if (!rows.size) {
      counts.empty += 1;
      continue;
    }
    const lines = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]) => {
      cells.sort((a, b) => a.column - b.column);
      let maxColumn = cells.at(-1).column;
      let maxRow = row;
      for (const cell of cells) {
        const merge = merges.get(columnLetters(cell.column) + row);
        if (!merge) continue;
        const suffix = ' (birleşik: ' + merge.range + ')';
        budget.add(suffix);
        cell.entry += suffix;
        maxColumn = Math.max(maxColumn, merge.column);
        maxRow = Math.max(maxRow, merge.row);
      }
      return {
        row,
        maxRow,
        min: cells[0].column,
        max: maxColumn,
        text: `Satır ${row}: ` + cells.map((cell) => cell.entry).join(' | ')
      };
    });
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      budget.add('\n'.repeat(group.length - 1));
      const minColumn = Math.min(...group.map((line) => line.min));
      const maxColumn = Math.max(...group.map((line) => line.max));
      const first = `${columnLetters(minColumn)}${group[0].row}`;
      const last = columnLetters(maxColumn) + Math.max(...group.map((line) => line.maxRow));
      sections.push({
        icerik: 'tablo',
        konum: { tur: 'hucre', sayfa: sheet.name, aralik: first === last ? first : `${first}:${last}` },
        metin: group.map((line) => line.text).join('\n')
      });
    }
  }
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  const external = externalReferences || [...relations.values()].some((relation) => relation.external)
    || body.names.some((name) => /^xl\/(?:externalLinks\/|connections\.xml$)/iu.test(name));
  const warnings = [];
  if (hidden.length) warnings.push({ kod: 'gizli_calisma_sayfasi', sayi: hidden.length });
  if (counts.empty) warnings.push({ kod: 'bos_calisma_sayfasi', sayi: counts.empty });
  if (counts.cached) warnings.push({ kod: 'formul_onbellek', sayi: counts.cached });
  if (counts.missing) warnings.push({ kod: 'formul_degeri_yok', sayi: counts.missing });
  if (body.names.some((name) => /(?:^|\/)(?:comments\d*\.xml|threadedComments\/)/iu.test(name))) {
    warnings.push({ kod: 'xlsx_aciklama_islenmedi' });
  }
  if (ignoredVisuals) warnings.push({ kod: 'xlsx_gorsel_islenmedi' });
  if (ignoredHeaderFooter) warnings.push({ kod: 'xlsx_ust_alt_bilgi_islenmedi' });
  if (external) warnings.push({ kod: 'dis_baglanti_izlenmedi' });
  if (conditional) warnings.push({ kod: 'xlsx_kosullu_bicim_islenmedi' });
  if (badDate) warnings.push({ kod: 'xlsx_tarih_bicimlenemedi' });
  if (unavailableFormat) warnings.push({ kod: 'xlsx_sayi_bicimi_islenmedi' });
  return {
    dosya_turu: 'xlsx',
    bolumler: sections,
    ozet: { calisma_sayfasi: sheetCount, hucre: counts.cells },
    uyarilar: warnings
  };
}
