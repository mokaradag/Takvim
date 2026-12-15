import 'server-only';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, codePointLength, renderSourceRuns, renderSourceSymbolFont, ReportSourceError, splitFramedSourceValue, splitLines } from './reportSourceErrors.js';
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
const NUMBER_FIELD = /[0#?][0#?,]*(?:\.[0#?]*)?,*/gu;
const MAX_DECIMAL_EXPONENT = 500;
const NUMBER_FORMATS = Object.fromEntries(['decimal', 'percent'].map((style) => [style, {
  ordinary: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100 }),
  scientific: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100, notation: 'scientific' })
}]));
const CELL_REF = /^([A-Z]{1,3})([1-9]\d{0,6})$/u;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DAY_SECONDS = 86400;
const MONTH_FORMATS = ['numeric', '2-digit', 'short', 'long'].map((month) => new Intl.DateTimeFormat('tr-TR', { month, timeZone: 'UTC' }));
const WEEKDAY_FORMATS = ['short', 'long'].map((weekday) => new Intl.DateTimeFormat('tr-TR', { weekday, timeZone: 'UTC' }));
const ISO_CLOCK = '(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?';
const ISO_CELL = new RegExp(`^(?:(\\d{4}-\\d{2}-\\d{2})(?:T(${ISO_CLOCK})(Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)?)?|(${ISO_CLOCK}))$`, 'u');
const MAX_XLSX_COLUMNS = 16384;
const MAX_XLSX_ROWS = 1048576;
const FORMAT_LITERAL = '\uFFFC';
const XLSX_EXTENSION = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
const RICH_DATA = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata';
const THAI_STANDARD = new Map([[67, '0%'], [68, '0.00%'], [75, 'hh:mm'], [76, 'hh:mm:ss'],
  [78, 'mm:ss'], [79, '[h]:mm:ss'], [80, 'mm:ss.0']]);
const THAI_CALENDAR = new Set([71, 72, 73, 74, 77, 81]);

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
  if (!selected) return { unavailable: true };
  if (!selected.elapsed && !selected.tokens.trim()) return { literal: '' };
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
  const dayField = fields.find((field) => field[0] === 'd' && field.length <= 2);
  const weekdayField = fields.find((field) => field[0] === 'd' && field.length >= 3);
  const yearField = fields.find((field) => field[0] === 'y');
  const date = Boolean(dayField || weekdayField || yearField || (era && /[ge]/u.test(tokens)));
  const numberFields = [...tokens.matchAll(NUMBER_FIELD)];
  const numericPattern = numberFields[0]?.[0] ?? '';
  const scaling = /,+$/u.exec(numericPattern)?.[0].length ?? /,+(?=\.)/u.exec(numericPattern)?.[0].length ?? 0;
  const literals = parts.flatMap(({ text, literal }) => literal ? [text.trim()] : (text.match(/\p{Sc}/gu) ?? []));
  const label = cleanExtractedText(literals.filter((literal) => !/^(?:[-+()]|%)?$/u.test(literal)).join(' '));
  const temporal = date || month || hours || minutes || seconds || elapsed;
  if (elapsed && label && (minutes || seconds)) return { unavailable: true };
  if (!temporal && numberFields.length > 1) return { unavailable: true };
  const hasGeneral = /general/iu.test(selected.tokens);
  if (!temporal && value === 0 && /^\?+$/u.test(numericPattern)) {
    const literal = cleanExtractedText(parts.filter((part) => part.literal).map(({ text }) => text).join(''));
    if (/(?:^|\s)[-–—](?:$|\s)/u.test(literal)) return { literal };
  }
  if (!temporal && !numberFields.length && !hasGeneral) {
    const literal = cleanExtractedText(parts.map(({ text }) => text).join(''));
    return tokens.replace(/[\s\uFFFC()+-]/gu, '') || !literal ? { unavailable: true } : { literal };
  }
  const scientific = /([0#?]+)(?:\.([0#?]+))?e[+-]?[0#?]+/u.exec(selected.tokens);
  // Mühendislik biçimlerinde mantisin tam sayı hane sayısı üsle birlikte değişebilir.
  const significantDigits = scientific?.[1].length === 1 ? 1 + (scientific[2]?.length ?? 0) : null;
  const digits = !scientific && /^0{1,21}$/u.test(numericPattern) ? numericPattern.length : null;
  const displayed = /^[0#?,]+(?:\.([0#?]+))?,*$/u.exec(numericPattern);
  const mask = digits && (digits > 1 || !label.endsWith(','))
    && parts.some((part) => part.literal && /[^\s%]/u.test(part.text)) ? parts : null;
  const threshold = temporal ? null : /^(?:\s|\uFFFC)*([<>≤≥]=?)(?=\s|[0#?])/u.exec(tokens)?.[1]
    ?? (/^[<>≤≥]=?$/u.test(label) && parts[0]?.literal ? label : null);
  return {
    date, dayField, weekdayField, yearField, time: !elapsed && (hours || minutes || seconds), elapsed, month, hours, minutes, seconds,
    fraction: Math.min(6, (elapsed === 's' ? /\.(0+)/u : /s+\.(0+)/u).exec(tokens)?.[1].length ?? 0),
    percent: tokens.includes('%'), literalPercent: literals.includes('%'), scaling: Math.min(scaling, 100), label, digits, mask, threshold,
    displayDecimals: !scientific && displayed ? (displayed[1]?.length ?? 0) : null,
    significantDigits, unavailable: Boolean(scientific && significantDigits === null),
    explicitNegativeSection: selected === sections[1] && !selected.condition && !sections[0].condition
  };
}


function applyTextFormat(sections, value) {
  const last = sections.at(-1);
  const section = sections[3] ?? (last?.tokens.includes('@') ? last : null);
  if (!section) return { text: value };
  if (!section.tokens.includes('@')) {
    if (sections.length !== 4) return { text: value };
    if (section.tokens.replaceAll(FORMAT_LITERAL, '').trim()) return { text: value, unavailable: true };
    return { text: section.parts.map(({ text }) => text).join('') };
  }
  if (!/^\s*@\s*$/u.test(section.tokens.replaceAll(FORMAT_LITERAL, ''))) return { text: value, unavailable: true };
  return { text: section.parts.map(({ text, literal }) => literal ? text : text.replace('@', () => value)).join('') };
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatSerial(serial, date1904, kind, clockFraction = serial - Math.floor(serial)) {
  const precision = 10 ** (kind.fraction ?? 0);
  const suffix = kind.label ? ' ' + kind.label : '';
  const secondsText = (ticks) => {
    const fraction = precision > 1 ? ',' + String(ticks % precision).padStart(kind.fraction, '0') : '';
    return pad(Math.floor(ticks / precision) % 60) + fraction;
  };
  if (kind.elapsed) {
    const ticks = Math.round(Math.abs(serial) * DAY_SECONDS * precision);
    if (!Number.isSafeInteger(ticks)) return null;
    const total = Math.floor(ticks / precision);
    const sign = serial < 0 ? '-' : '';
    if (kind.elapsed === 's') return sign + String(total) + (precision > 1 ? secondsText(ticks).slice(2) : '') + suffix;
    const parts = [String(Math.floor(total / (kind.elapsed === 'h' ? 3600 : 60)))];
    if (kind.elapsed === 'h' && kind.minutes) parts.push(pad(Math.floor(total / 60) % 60));
    if (kind.seconds) parts.push(secondsText(ticks));
    return sign + parts.join(':') + suffix;
  }
  const end = date1904 ? 2957004 : 2958466;
  if (serial < 0 || serial >= end) return null;
  const exactDays = Math.floor(serial);
  const rawTicks = clockFraction * DAY_SECONDS * precision;
  const ticks = !kind.time ? 0 : kind.seconds ? Math.round(rawTicks) : Math.min(DAY_SECONDS - 1, Math.round(rawTicks));
  const total = Math.floor(ticks / precision);
  const days = exactDays + Math.floor(total / DAY_SECONDS);
  const time = [
    ...(kind.hours ? [pad(Math.floor(total / 3600) % 24)] : []),
    ...(kind.minutes ? [pad(Math.floor(total / 60) % 60)] : []),
    ...(kind.seconds ? [secondsText(ticks)] : [])
  ].join(':');
  if (kind.time && !kind.date && !kind.month) return time + suffix;
  if (days >= end || (!date1904 && days < 1)) return null;
  // Excel 1900 sistemindeki uyumluluk günü olan 29 Şubat, 1 Marttan ayrı tutulur.
  const offset = date1904 ? 24107 : (days >= 61 ? 25569 : 25568);
  const date = new Date((days - offset) * DAY_SECONDS * 1000);
  const leapCompatibilityDay = !date1904 && days === 60;
  if (kind.weekdayField && leapCompatibilityDay) return null;
  const fullDate = kind.date && !kind.dayField && !kind.weekdayField && !kind.yearField;
  const year = String(date.getUTCFullYear());
  const month = leapCompatibilityDay ? new Date(Date.UTC(1900, 1, 28)) : date;
  const dayText = leapCompatibilityDay ? '29' : pad(date.getUTCDate());
  const monthText = kind.month && (!kind.date || kind.month >= 3) ? MONTH_FORMATS[Math.min(kind.month, 4) - 1].format(month)
    : leapCompatibilityDay ? '02' : pad(date.getUTCMonth() + 1);
  const dateFields = [
    ...(kind.weekdayField ? [WEEKDAY_FORMATS[kind.weekdayField.length === 3 ? 0 : 1].format(date)] : []),
    ...(fullDate || kind.dayField ? [dayText] : []),
    ...(fullDate || kind.month ? [monthText] : []),
    ...(fullDate || kind.yearField ? [kind.yearField === 'yy' ? year.slice(-2) : year] : [])
  ];
  const day = dateFields.join('.');
  return (kind.time ? `${day} ${time}` : day) + suffix;
}

function formatIsoCell(raw, date1904, styleKind) {
  const match = ISO_CELL.exec(raw);
  if (!match) return null;
  const [, date, dateTime, zone, timeOnly] = match;
  const clock = dateTime ?? timeOnly;
  const time = clock?.split(':').map(Number);
  const fraction = time ? (time[0] * 3600 + time[1] * 60 + time[2]) / DAY_SECONDS : 0;
  if (timeOnly) {
    const kind = styleKind(fraction);
    return ((kind.time && !kind.date && !kind.month) || kind.elapsed) ? formatSerial(fraction, date1904, kind) : timeOnly;
  }
  const timestamp = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  let serial = timestamp / (DAY_SECONDS * 1000) + (date1904 ? 24107 : 25569);
  if (!date1904 && serial < 61) serial -= 1;
  serial += fraction;
  const kind = styleKind(serial);
  if (kind.date || kind.time || kind.elapsed || kind.month) {
    const formatted = formatSerial(serial, date1904, kind, fraction);
    return formatted && kind.time && zone ? formatted + ' ' + zone : formatted;
  }
  return date.split('-').reverse().join('.') + (dateTime ? ' ' + dateTime + (zone ? ' ' + zone : '') : '');
}

function formatNumber(raw, number, { percent, scaling, label, digits, mask, literalPercent, literal, threshold, explicitNegativeSection }) {
  if (literal !== undefined) return literal;
  const [coefficient, exponentText = '0'] = raw.toLowerCase().split('e');
  const zero = !/[1-9]/u.test(coefficient);
  const exponent = Number(exponentText) - 3 * (scaling ?? 0);
  if (!zero && (Math.abs(exponent) > MAX_DECIMAL_EXPONENT || coefficient.length > MAX_DECIMAL_EXPONENT)) return null;
  const value = zero ? 0 : coefficient + 'e' + exponent;
  const suffix = (literalPercent && !percent ? '%' : '') + (label ? ' ' + label : '');
  if ((digits > 1 || mask) && !percent && !scaling && Number.isInteger(number)) {
    let maskPrefix = '';
    for (const part of mask ?? []) {
      const field = part.literal ? -1 : part.text.indexOf('0');
      if (field >= 0) {
        maskPrefix += part.text.slice(0, field);
        break;
      }
      maskPrefix += part.text;
    }
    const explicitSign = explicitNegativeSection && /[-−]\s*$/u.test(maskPrefix);
    const maskedValue = mask && number < 0 ? value.slice(1) : value;
    const formatted = new Intl.NumberFormat('tr-TR', { minimumIntegerDigits: digits, useGrouping: false }).format(maskedValue);
    if (mask) {
      const rendered = mask.map((part) => part.literal ? part.text : part.text.replace(/0{1,21}/u, formatted)).join('');
      return cleanExtractedText((number < 0 && !explicitSign ? '-' : '') + rendered);
    }
    return (threshold ?? '') + formatted + (label === threshold ? '' : suffix);
  }
  const formats = NUMBER_FORMATS[percent ? 'percent' : 'decimal'];
  const formatter = !zero && Math.abs(Number(value)) < 1e-90 ? formats.scientific : formats.ordinary;
  const formatted = formatter.format(value);
  if (threshold) return threshold + formatted + (label === threshold ? '' : suffix);
  return formatted + suffix;
}

function hasExtraPrecision(raw, { displayDecimals, significantDigits, scaling = 0, percent = false }) {
  if (displayDecimals == null && significantDigits == null) return false;
  const [mantissa, exponent = '0'] = raw.toLowerCase().split('e');
  if (!/[1-9]/u.test(mantissa)) return false;
  if (significantDigits != null) return mantissa.replace(/^[+-]/u, '').replace('.', '').replace(/^0+|0+$/gu, '').length > significantDigits;
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  const trailingZeros = /0+$/u.exec(mantissa.replace('.', ''))?.[0].length ?? 0;
  return fraction - trailingZeros - Number(exponent) + scaling * 3 - (percent ? 2 : 0) > displayDecimals;
}

function decodeSpreadsheetString(text) {
  // ST_Xstring tek geçişte çözülür. Kaçırılmış bir alt çizgi, ardından gelen belirteci ikinci kez çözmez.
  return text.replace(/_x([0-9a-fA-F]{4})_/gu, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

async function readStyles(buffer, checkpoint) {
  const custom = new Map();
  const differential = [];
  if (!buffer) return { formats: [0], fonts: [], custom, differential };
  const formats = { cellXfs: [], cellStyleXfs: [] };
  let group = null;
  let inDxf = false;
  let inFonts = false;
  const fonts = [];
  await parseSourceXml(buffer, {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'fonts') inFonts = true;
      else if (inFonts && node.local === 'font') fonts.push({});
      else if (inFonts && fonts.length && ['strike', 'name', 'vertAlign'].includes(node.local)) {
        readRichRunProperty(node, fonts.at(-1));
      } else if (node.local === 'dxf') {
        differential.push(false);
        inDxf = true;
      } else if (inDxf && node.local === 'strike') {
        differential[differential.length - 1] = true;
      } else if (node.local === 'numFmt') {
        if (inDxf) differential[differential.length - 1] = true;
        else custom.set(Number(attribute(node, 'numFmtId', NO_NAMESPACE)), attribute(node, 'formatCode', NO_NAMESPACE));
      }
      else if (node.local === 'cellXfs' || node.local === 'cellStyleXfs') group = node.local;
      else if (group && node.local === 'xf') {
        const id = attribute(node, 'numFmtId', NO_NAMESPACE);
        const parent = attribute(node, 'xfId', NO_NAMESPACE);
        const apply = attribute(node, 'applyNumberFormat', NO_NAMESPACE)?.trim();
        const font = attribute(node, 'fontId', NO_NAMESPACE);
        const applyFont = attribute(node, 'applyFont', NO_NAMESPACE)?.trim();
        formats[group].push({ id: id === null ? null : Number(id), parent: parent === null ? null : Number(parent), inherit: apply === '0' || apply === 'false',
          font: font === null ? null : Number(font), inheritFont: applyFont === '0' || applyFont === 'false' });
      }
    },
    close(node) {
      if (S.has(node.uri) && node.local === group) group = null;
      if (S.has(node.uri) && node.local === 'fonts') inFonts = false;
      if (S.has(node.uri) && node.local === 'dxf') inDxf = false;
    }
  }, checkpoint);
  return {
    formats: formats.cellXfs.length ? formats.cellXfs.map(({ id, parent, inherit }) => {
      const base = formats.cellStyleXfs[parent]?.id ?? 0;
      return inherit ? base : id ?? base;
    }) : [0],
    fonts: formats.cellXfs.length ? formats.cellXfs.map(({ font, parent, inheritFont }) => {
      const base = formats.cellStyleXfs[parent]?.font ?? 0;
      return fonts[inheritFont ? base : font ?? base];
    }) : [fonts[0]],
    custom,
    differential
  };
}

function readRichRunProperty(node, run) {
  if (node.local === 'name' || node.local === 'rFont') run.font = attribute(node, 'val', NO_NAMESPACE);
  if (node.local === 'vertAlign') run.script = attribute(node, 'val', NO_NAMESPACE);
  if (node.local === 'strike') {
    const value = attribute(node, 'val', NO_NAMESPACE)?.trim();
    run.strike = value == null || value === '1' || value === 'true';
  }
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
        strings.push(item);
        item = null;
      } else if (node.local === 'rPh') phonetic -= 1;
      else if (node.local === 't' && segment !== null) {
        item.push({ ...run, text: decodeSpreadsheetString(segment) });
        segment = null;
      } else if (node.local === 'r') run = {};
    },
    text(value) {
      if (segment !== null) segment += value;
    }
  }, checkpoint);
  return strings;
}

async function readImageMetadata(metadata, values, structures, checkpoint) {
  if (!metadata || !values || !structures) return new Set();
  const types = [];
  await parseSourceXml(structures, { open(node) {
    if (node.uri === RICH_DATA && node.local === 's') types.push(attribute(node, 't', NO_NAMESPACE));
  } }, checkpoint);
  const images = [];
  await parseSourceXml(values, { open(node) {
    if (node.uri === RICH_DATA && node.local === 'rv') images.push(/^_(?:local|web)Image$/iu.test(types[unsigned(attribute(node, 's', NO_NAMESPACE))] ?? ''));
  } }, checkpoint);
  const metadataTypes = [];
  const futures = [];
  const result = new Set();
  let container = null;
  let futuresEnabled = false;
  let block = 0;
  await parseSourceXml(metadata, {
    open(node) {
      if (S.has(node.uri) && node.local === 'metadataType') metadataTypes.push(attribute(node, 'name', NO_NAMESPACE));
      if (S.has(node.uri) && ['futureMetadata', 'valueMetadata'].includes(node.local)) {
        container = node.local;
        futuresEnabled = attribute(node, 'name', NO_NAMESPACE) === 'XLRICHVALUE';
      }
      if (S.has(node.uri) && node.local === 'bk') {
        if (container === 'valueMetadata') block += 1;
        if (container === 'futureMetadata' && futuresEnabled) futures.push(null);
      }
      if (container === 'futureMetadata' && futuresEnabled && node.uri === RICH_DATA && node.local === 'rvb' && futures.length) {
        futures[futures.length - 1] = unsigned(attribute(node, 'i', NO_NAMESPACE));
      }
      if (container === 'valueMetadata' && S.has(node.uri) && node.local === 'rc'
        && metadataTypes[unsigned(attribute(node, 't', NO_NAMESPACE)) - 1] === 'XLRICHVALUE') {
        if (images[futures[unsigned(attribute(node, 'v', NO_NAMESPACE))]]) result.add(block);
      }
    },
    close(node) {
      if (S.has(node.uri) && node.local === container) container = null;
    }
  }, checkpoint);
  return result;
}

function isSheetElement(node, local) {
  return node?.local === local && S.has(node.uri);
}

const HEADER_FOOTER_FIELD = /&(?:&|"[^"]*"|K(?:[\da-f]{6}|\d{2}[.+-]\d{3})|\d+|[LCRPNDTFAZGBIESUXYO])/giu;

/**
 * Çalışma sayfasının dolu hücrelerini satır satırlarına ve sınırlı parçalara çevirir. Tam çıkarım ve 4I-E4B kapsam
 * seçimi aynı kuralı kullanır; böylece seçilen aralığın konumu gerçek hücre adreslerini taşır.
 */
function sheetSections(sheetName, rows, merges, budget, bounds = null) {
  const sections = [];
  const maxLength = REPORT_SOURCE_LIMITS.maxChunkChars;
  const lines = [...rows.entries()].sort((a, b) => a[0] - b[0]).flatMap(([row, cells]) => {
    cells.sort((a, b) => a.column - b.column);
    const label = `Satır ${row}: `;
    const rowLines = [];
    let line = null;
    for (const cell of cells) {
      const address = columnLetters(cell.column) + row;
      const merged = merges.get(address);
      const merge = bounds && merged && (merged.column > bounds.sonSutun || merged.row > bounds.sonSatir) ? null : merged;
      const suffix = merge ? ' (birleşik: ' + merge.range + ')' : '';
      budget.add(suffix);
      const entry = cell.entry + suffix;
      const length = codePointLength(entry);
      if (length + label.length > maxLength) {
        line = null;
        const column = columnLetters(cell.column) + '=';
        const limit = maxLength - label.length - column.length - codePointLength(suffix);
        const fragments = splitFramedSourceValue(cell.content, limit, cell.quoted);
        for (const [index, fragment] of fragments.entries()) {
          budget.add(index === 0 ? label : label + column);
          if (index > 0 && cell.quoted) budget.add('""');
          rowLines.push({ row, maxRow: merge?.row ?? row, min: cell.column, max: merge?.column ?? cell.column,
            text: label + column + fragment + (index === fragments.length - 1 ? suffix : ''), length: maxLength });
        }
      } else if (line && line.length + 3 + length <= maxLength) {
        budget.add(' | ');
        line.text += ' | ' + entry;
        line.length += 3 + length;
        line.max = Math.max(line.max, merge?.column ?? cell.column);
        line.maxRow = Math.max(line.maxRow, merge?.row ?? row);
      } else {
        budget.add(label);
        line = { row, maxRow: merge?.row ?? row, min: cell.column, max: merge?.column ?? cell.column,
          text: label + entry, length: label.length + length };
        rowLines.push(line);
      }
    }
    return rowLines;
  });
  for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
    budget.add('\n'.repeat(group.length - 1));
    const minColumn = Math.min(...group.map((line) => line.min));
    const maxColumn = Math.max(...group.map((line) => line.max));
    const first = `${columnLetters(minColumn)}${group[0].row}`;
    const last = columnLetters(maxColumn) + Math.max(...group.map((line) => line.maxRow));
    sections.push({
      icerik: 'tablo',
      konum: { tur: 'hucre', sayfa: sheetName, aralik: first === last ? first : `${first}:${last}` },
      metin: group.map((line) => line.text).join('\n')
    });
  }
  return sections;
}

const NO_BUDGET = Object.freeze({ add() {} });

/**
 * 4I-E4B: tek çalışma sayfasının sınırlı hücre aralığındaki dolu hücrelerden bölüm üretir. Formül yeniden
 * hesaplanmaz; çıkarımda saklanan görünür değerler aynı satır biçimiyle yeniden kullanılır. Aralık 1 tabanlı ve
 * kapsayıcıdır (`{ ilkSutun, ilkSatir, sonSutun, sonSatir }`).
 *
 * @returns {{ sections: object[], cells: number }} Bölümler ve aralıktaki dolu hücre sayısı.
 */
export function xlsxScopeSections(sheet, bounds) {
  const rows = new Map();
  let cells = 0;
  for (const [row, entries] of sheet.satirlar) {
    if (row < bounds.ilkSatir || row > bounds.sonSatir) continue;
    const kept = entries.filter(({ column }) => column >= bounds.ilkSutun && column <= bounds.sonSutun);
    if (!kept.length) continue;
    rows.set(row, [...kept]);
    cells += kept.length;
  }
  return { sections: rows.size ? sheetSections(sheet.ad, rows, sheet.birlesimler, NO_BUDGET, bounds) : [], cells };
}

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
  const sheetNames = new Set();
  let date1904 = false;
  let externalReferences = false;
  let workbookGroup = null;
  await parseSourceXml(head.parts.get(workbookPart), {
    root: (node) => isSheetElement(node, 'workbook'),
    open(node, depth) {
      if (depth === 2) workbookGroup = S.has(node.uri) ? node.local : null;
      if (!S.has(node.uri)) return;
      if (depth === 3 && workbookGroup === 'sheets' && node.local === 'sheet') {
        const name = decodeSpreadsheetString(attribute(node, 'name', NO_NAMESPACE) ?? '');
        const identity = name.normalize('NFC').toUpperCase();
        if (!name.trim() || /[\n\t:\\/?*[\]]/u.test(name) || sheetNames.has(identity) || cleanExtractedText(name, false, true) !== name.normalize('NFC')) {
          throw new ReportSourceError('SOURCE_CORRUPT');
        }
        sheetNames.add(identity);
        sheets.push({ name, state: attribute(node, 'state', NO_NAMESPACE) ?? 'visible', rid: attribute(node, 'id', R) });
      } else if (depth === 2 && node.local === 'workbookPr') {
        const value = attribute(node, 'date1904', NO_NAMESPACE)?.trim();
        date1904 = value === '1' || value === 'true';
      } else if (depth === 3 && workbookGroup === 'externalReferences' && node.local === 'externalReference') {
        externalReferences = true;
      }
    },
    close(_node, depth) { if (depth === 2) workbookGroup = null; }
  }, checkpoint);
  const target = (relation) => (relation && !relation.external ? resolvePartTarget(baseDir, relation.target) : null);
  const byType = (suffix) => [...relations.values()].find((relation) => relation.type.endsWith(suffix));
  const sharedName = target(byType('/sharedStrings'));
  const stylesRelation = byType('/styles');
  const stylesName = target(stylesRelation);
  const metadataNames = ['/sheetMetadata', '/rdRichValue', '/rdRichValueStructure'].map((suffix) => target(byType(suffix)));
  const hidden = sheets.filter((sheet) => sheet.state !== 'visible');
  const visible = sheets.filter((sheet) => sheet.state === 'visible').map((sheet) => {
    const relation = relations.get(sheet.rid);
    // Grafik sayfaları (chartsheet) veri taşımaz; görsel olarak sayılır.
    const isWorksheet = Boolean(relation?.type.endsWith('/worksheet'));
    return { ...sheet, part: isWorksheet ? target(relation) : null, auxiliary: /\/(?:chartsheet|dialogsheet)$/u.test(relation?.type ?? '') };
  });
  const sheetRels = (name) => name?.replace(/([^/]+)$/u, '_rels/$1.rels');
  const wanted = new Set([sharedName, stylesName, ...metadataNames, ...visible.flatMap(({ part }) => [part, sheetRels(part)])]
    .filter(Boolean).map((name) => name.toLowerCase()));
  const sheetCount = visible.filter((sheet) => !sheet.auxiliary).length;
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
  const imageMetadata = await readImageMetadata(...metadataNames.map(part), checkpoint);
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
    if (THAI_STANDARD.has(id)) return classifyFormat(formatSections(THAI_STANDARD.get(id)), value);
    if (THAI_CALENDAR.has(id)) return { unavailable: true, calendar: true };
    if (id === 11) return { significantDigits: 3 };
    if (id === 48) return { unavailable: true };
    if (id === 46) return { elapsed: 'h', minutes: true, seconds: true };
    if (id === 16) return { date: true, dayField: 'd', month: 3 };
    if (id === 17) return { date: true, month: 3, yearField: 'yy' };
    if (BUILTIN_TIME_FORMATS.has(id)) return { time: true, hours: id !== 45 && id !== 47, minutes: true, seconds: BUILTIN_SECONDS_FORMATS.has(id), fraction: id === 47 ? 1 : 0 };
    if (BUILTIN_DATE_FORMATS.has(id)) return { date: true, time: id === 22, hours: id === 22, minutes: id === 22 };
    if (id >= 1 && id <= 4) return { displayDecimals: id % 2 === 0 ? 2 : 0 };
    if (BUILTIN_PERCENT_FORMATS.has(id)) return { percent: true, displayDecimals: id === 9 ? 0 : 2 };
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
  let precisionDiffers = false;
  let skippedSymbols = false;
  const renderCellRuns = (runs, font) => cleanExtractedText(renderSourceRuns(runs.map((run) => ({
    script: run.script ?? font?.script, strike: run.strike ?? font?.strike,
    text: renderSourceSymbolFont(run.text, run.font ?? font?.font, () => { skippedSymbols = true; })
  }))), false, true);
  let ignoredVisuals = visible.some((sheet) => sheet.auxiliary);
  let ignoredHeaderFooter = false;
  let ignoredComments = false;
  let ignoredCompatibility = false;
  let includedHiddenRows = false;
  let includedHiddenColumns = false;
  const sheetIndex = [];
  for (const sheet of visible) {
    checkpoint();
    if (sheet.auxiliary) continue;
    const xml = part(sheet.part);
    if (!xml) throw new ReportSourceError('SOURCE_CORRUPT');
    const sheetRelationships = part(sheetRels(sheet.part));
    if (sheetRelationships) {
      const links = await readRelationships(sheetRelationships, checkpoint);
      ignoredComments ||= [...links.values()].some(({ type, external }) => !external && /\/(?:comments|threadedComment)$/u.test(type));
    }
    const coordinates = new Map();
    const rows = new Map();
    const merges = new Map();
    const elements = [];
    let cellNode = null;
    let activeRow = null;
    let rowNumber = 0;
    let rowCoordinatesKnown = false;
    let rowStyle = null;
    let columnStyles = null;
    let hiddenColumns = null;
    let columnCursor = 0;
    let textTarget = null;
    let inlineText = '';
    let headerFooter = null;
    const compatibility = [];
    const choices = new Set();
    const ancestry = [];
    let ignoredDepth = 0;
    await parseSourceXml(xml, {
      open(node) {
        const physicalParent = ancestry.at(-1);
        ancestry.push(node);
        if (ignoredDepth) {
          ignoredDepth += 1;
          return;
        }
        if (node.uri === OOXML_NS.MC && node.local === 'AlternateContent') {
          if (compatibility.length >= 32) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
          compatibility.push({ node, chosen: false });
          return;
        }
        const alternative = compatibility.at(-1);
        if (alternative && alternative.node === physicalParent) {
          const prefixes = attribute(node, 'Requires')?.trim().split(/\s+/u).filter(Boolean) ?? [];
          const supported = prefixes.length > 0 && prefixes.every((prefix) => {
            const binding = ancestry.findLast((ancestor) => Object.hasOwn(ancestor.ns ?? {}, prefix));
            return S.has(binding?.ns[prefix]);
          });
          if (alternative.chosen || node.uri !== OOXML_NS.MC
            || (node.local !== 'Fallback' && !(node.local === 'Choice' && supported))) ignoredDepth = 1;
          else {
            alternative.chosen = true;
            choices.add(node);
          }
          return;
        }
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
            if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && max <= MAX_XLSX_COLUMNS) {
              if (Number.isInteger(style) && style >= 0 && style < styles.formats.length) {
                columnStyles ??= new Uint32Array(MAX_XLSX_COLUMNS + 1);
                columnStyles.fill(style, min, max + 1);
              }
              const hidden = /^(?:1|true)$/u.test(attribute(node, 'hidden', NO_NAMESPACE)?.trim());
              if (hidden || hiddenColumns) {
                hiddenColumns ??= new Uint8Array(MAX_XLSX_COLUMNS + 1);
                hiddenColumns.fill(Number(hidden), min, max + 1);
              }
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
            if (!coordinates.has(row)) coordinates.set(row, new Set());
            const columns = coordinates.get(row);
            if (columns.has(column)) throw new ReportSourceError('SOURCE_CORRUPT');
            columns.add(column);
            rowNumber = row;
            rowCoordinatesKnown = true;
            columnCursor = column;
            const explicitStyle = attribute(node, 's', NO_NAMESPACE);
            // Açık s=0 bile satır ve sütun biçimine göre önceliklidir.
            const style = explicitStyle === null ? (rowStyle ?? columnStyles?.[column] ?? 0) : unsigned(explicitStyle);
            if (!Number.isInteger(style) || style >= styles.formats.length) throw new ReportSourceError('SOURCE_CORRUPT');
            cellNode = { node, row: rowNumber, column, type: attribute(node, 't', NO_NAMESPACE) ?? 'n', style, value: null,
              image: imageMetadata.has(unsigned(attribute(node, 'vm', NO_NAMESPACE))), inline: [], formula: false, run: {} };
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
          case 'rFont':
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
            if (sheetGrandchild && isSheetElement(parent, 'headerFooter')) {
              const toggle = node.local.startsWith('first') ? 'differentFirst' : node.local.startsWith('even') ? 'differentOddEven' : null;
              if (!toggle || /^(?:1|true)$/u.test(attribute(parent, toggle, NO_NAMESPACE)?.trim())) headerFooter = { node, text: '' };
            }
            break;
          case 'mergeCell': {
            if (!sheetGrandchild || !isSheetElement(parent, 'mergeCells')) break;
            const range = attribute(node, 'ref', NO_NAMESPACE)?.split(':') ?? [];
            const start = CELL_REF.exec(range[0] ?? '');
            const end = CELL_REF.exec(range[1] ?? range[0] ?? '');
            if (range.length > 2 || !start || !end || columnIndex(start[1]) > columnIndex(end[1])
              || Number(start[2]) > Number(end[2]) || columnIndex(end[1]) > MAX_XLSX_COLUMNS || Number(end[2]) > MAX_XLSX_ROWS) {
              throw new ReportSourceError('SOURCE_CORRUPT');
            }
            if (start[0] !== end[0]) merges.set(start[0], { range: range.join(':'), column: columnIndex(end[1]), row: Number(end[2]) });
            break;
          }
          default:
            break;
        }
      },
      close(node) {
        ancestry.pop();
        if (ignoredDepth) {
          ignoredDepth -= 1;
          return;
        }
        if (choices.delete(node)) return;
        if (compatibility.at(-1)?.node === node) {
          const alternative = compatibility.pop();
          if (!alternative.chosen) {
            if (elements.length === 0) throw new ReportSourceError('SOURCE_CORRUPT');
            ignoredCompatibility = true;
          }
          return;
        }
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
          if (node.local === 't') cellNode.inline.push({ ...cellNode.run, text: decodeSpreadsheetString(inlineText) });
          textTarget = null;
        }
        if (node !== cellNode.node) return;
        const cell = cellNode;
        cellNode = null;
        if (cell.formula || cell.inline.length || (cell.value !== null && cell.value !== '')) countCell();
        if (cell.image && cell.type === 'e' && cell.value?.trim() === '#VALUE!') {
          ignoredVisuals = true;
          return;
        }
        const font = styles.fonts[cell.style];
        let text = null;
        if (cell.type === 'inlineStr') text = renderCellRuns(cell.inline, font);
        else if (cell.type === 'str' && cell.value !== null) text = renderCellRuns([{ text: decodeSpreadsheetString(cell.value) }], font);
        else if (cell.value?.trim()) {
          const raw = cell.value.trim();
          switch (cell.type) {
            case 's': {
              const index = unsigned(raw);
              if (!Number.isSafeInteger(index) || index < 0 || index >= strings.length) throw new ReportSourceError('SOURCE_CORRUPT');
              text = renderCellRuns(strings[index], font);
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
              text = formatIsoCell(raw, date1904, (serial) => {
                const kind = kindOfStyle(cell.style, serial);
                unavailableFormat ||= Boolean(kind.unavailable);
                return kind;
              });
              badDate ||= text === null;
              text ??= raw;
              break;
            }
            case 'n': {
              const number = Number(raw);
              if (!DECIMAL.test(raw) || !Number.isFinite(number)) throw new ReportSourceError('SOURCE_CORRUPT');
              const kind = kindOfStyle(cell.style, number);
              unavailableFormat ||= Boolean(kind.unavailable);
              if (kind.calendar) {
                text = '[takvim biçimi işlenmedi]';
                break;
              }
              if (kind.date || kind.time || kind.elapsed || kind.month) {
                text = formatSerial(number, date1904, kind);
                badDate ||= text === null;
              }
              if (text === null) {
                precisionDiffers ||= hasExtraPrecision(raw, kind);
                text = formatNumber(raw, number, kind);
              }
              if (text === null) {
                unavailableFormat = true;
                text = raw;
              }
              break;
            }
            default:
              throw new ReportSourceError('SOURCE_CORRUPT');
          }
        }
        if (cell.formula) {
          if (text === null || (text === '' && cell.type !== 'str' && !cell.value?.trim())) {
            counts.missing += 1;
            return;
          }
          counts.cached += 1;
        }
        const textual = cell.type === 'str' || cell.type === 's' || cell.type === 'inlineStr';
        const format = styles.formats[cell.style];
        if (textual && text !== null && styles.custom.has(format)) {
          const sections = customFormatOf(format);
          const formatted = sections ? applyTextFormat(sections, text) : { text, unavailable: true };
          text = formatted.text;
          unavailableFormat ||= Boolean(formatted.unavailable);
        }
        if (text === null || !text.trim()) return;
        let clean = cleanExtractedText(text, !textual, textual);
        if (!clean.trim()) return;
        includedHiddenRows ||= /^(?:1|true)$/u.test(attribute(activeRow, 'hidden', NO_NAMESPACE)?.trim());
        includedHiddenColumns ||= Boolean(hiddenColumns?.[cell.column]);
        if (!textual && font) clean = renderSourceRuns([{ text: clean, strike: font.strike, script: font.script }]);
        const row = rows.get(cell.row);
        const quoted = /[|"\\\t\n]|^\s|\s$/u.test(clean);
        const value = quoted ? JSON.stringify(clean) : clean;
        const entry = `${columnLetters(cell.column)}=${value}`;
        budget.add(entry);
        if (!row) rows.set(cell.row, []);
        rows.get(cell.row).push({ column: cell.column, entry, content: clean, quoted });
      },
      text(value) {
        if (ignoredDepth) return;
        if (headerFooter && headerFooter.node === elements.at(-1)) headerFooter.text += value;
        if (!cellNode || textTarget !== elements.at(-1)) return;
        if (textTarget.local === 'v') cellNode.value += value;
        else inlineText += value;
      }
    }, checkpoint);
    // 4I-E4B inceleme dizini: dolu hücreler ve birleşimler, kapsam seçiminde aynı satır kurallarıyla yeniden bölümlenir.
    // Dizin oturum boyunca saklandığı için yalnızca dolu bir hücreden başlayan birleşimler tutulur; boş sayfada hiç
    // birleşim kalmaz. Diğerleri bölüm üretiminde hiç okunmaz ve bellekte tutulmaları gereksizdir.
    const usedMerges = new Map();
    for (const [row, cells] of rows) {
      for (const cell of cells) {
        const address = columnLetters(cell.column) + row;
        const merge = merges.get(address);
        if (merge) usedMerges.set(address, merge);
      }
    }
    sheetIndex.push(Object.freeze({ ad: sheet.name, satirlar: rows, birlesimler: usedMerges }));
    if (!rows.size) {
      counts.empty += 1;
      continue;
    }
    sections.push(...sheetSections(sheet.name, rows, merges, budget));
  }
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  const external = externalReferences || [...relations.values()].some(({ external, type }) => external || /\/(?:externalLink|connections)$/u.test(type))
    || body.names.some((name) => /^xl\/(?:externalLinks\/|connections\.xml$)/iu.test(name));
  const warnings = [];
  if (hidden.length) warnings.push({ kod: 'gizli_calisma_sayfasi', sayi: hidden.length });
  if (counts.empty) warnings.push({ kod: 'bos_calisma_sayfasi', sayi: counts.empty });
  if (counts.cached) warnings.push({ kod: 'formul_onbellek', sayi: counts.cached });
  if (counts.missing) warnings.push({ kod: 'formul_degeri_yok', sayi: counts.missing });
  if (ignoredComments) {
    warnings.push({ kod: 'xlsx_aciklama_islenmedi' });
  }
  if (ignoredVisuals) warnings.push({ kod: 'xlsx_gorsel_islenmedi' });
  if (ignoredHeaderFooter) warnings.push({ kod: 'xlsx_ust_alt_bilgi_islenmedi' });
  if (ignoredCompatibility) warnings.push({ kod: 'xlsx_uyumluluk_icerigi_islenmedi' });
  if (includedHiddenRows) warnings.push({ kod: 'xlsx_gizli_satirlar_islandi' });
  if (includedHiddenColumns) warnings.push({ kod: 'xlsx_gizli_sutunlar_islandi' });
  if (external) warnings.push({ kod: 'dis_baglanti_izlenmedi' });
  if (conditional) warnings.push({ kod: 'xlsx_kosullu_bicim_islenmedi' });
  if (badDate) warnings.push({ kod: 'xlsx_tarih_bicimlenemedi' });
  if (unavailableFormat) warnings.push({ kod: 'xlsx_sayi_bicimi_islenmedi' });
  if (precisionDiffers) warnings.push({ kod: 'xlsx_gosterim_hassasiyeti' });
  if (skippedSymbols) warnings.push({ kod: 'xlsx_simge_islenmedi' });
  return {
    dosya_turu: 'xlsx',
    bolumler: sections,
    ozet: { calisma_sayfasi: sheetCount, hucre: counts.cells },
    uyarilar: warnings,
    dizin: Object.freeze({ sayfalar: Object.freeze(sheetIndex) })
  };
}
