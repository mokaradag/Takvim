import 'server-only';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, ReportSourceError, splitLines } from './reportSourceErrors.js';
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
const BUILTIN_TIME_FORMATS = new Set([18, 19, 20, 21, 45, 46, 47]);
const BUILTIN_SECONDS_FORMATS = new Set([19, 21, 45, 46, 47]);
const BUILTIN_PERCENT_FORMATS = new Set([9, 10]);
const NUMBER_FORMATS = Object.fromEntries(['decimal', 'percent'].map((style) => [style, {
  ordinary: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100 }),
  scientific: new Intl.NumberFormat('tr-TR', { style, maximumFractionDigits: 100, notation: 'scientific' })
}]));
const CELL_REF = /^([A-Z]{1,3})([1-9]\d{0,6})$/u;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DAY_SECONDS = 86400;
const MAX_XLSX_COLUMNS = 16384;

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
  const sections = [{ tokens: '' }];
  // Köşeli ayraçlı biçim belirteçleri iç içe geçmez.
  for (const token of code.split(/("[^"]*"|\\.|[_*].|\[[^[\]]*\]|;)/gu)) {
    const current = sections.at(-1);
    if (token === ';') sections.push({ tokens: '' });
    else if (token.startsWith('[')) {
      const elapsed = /^\[([hms])\1*\]$/iu.exec(token);
      const condition = /^\[(<=|>=|<>|=|<|>)(.+)\]$/u.exec(token);
      if (elapsed) current.elapsed = elapsed[1].toLowerCase();
      if (condition && DECIMAL.test(condition[2])) current.condition = [condition[1], Number(condition[2])];
    } else if (!/^["\\_*]/u.test(token)) current.tokens += token.toLowerCase();
  }
  return sections.slice(0, 3);
}

const FORMAT_CONDITIONS = {
  '<': (value, limit) => value < limit,
  '>': (value, limit) => value > limit,
  '<=': (value, limit) => value <= limit,
  '>=': (value, limit) => value >= limit,
  '<>': (value, limit) => value !== limit,
  '=': (value, limit) => value === limit
};

function classifyFormat(sections, value) {
  const selected = sections.some(({ condition }) => condition)
    ? sections.find(({ condition }) => condition && FORMAT_CONDITIONS[condition[0]](value, condition[1]))
      ?? sections.find(({ condition }) => !condition)
    : sections[value === 0 && sections.length === 3 ? 2 : value < 0 && sections.length > 1 ? 1 : 0];
  if (!selected) return {};
  const { tokens, elapsed } = selected;
  const date = /[dy]/u.test(tokens);
  const time = !date && !elapsed && /[hs]/u.test(tokens);
  return {
    date, time: time || (date && /[hs]/u.test(tokens)), elapsed,
    month: !date && !time && !elapsed ? /m+/u.exec(tokens)?.[0].length : null,
    minutes: tokens.includes('m'), seconds: tokens.includes('s'), percent: tokens.includes('%')
  };
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatSerial(serial, date1904, kind) {
  if (kind.elapsed) {
    const total = Math.round(Math.abs(serial) * DAY_SECONDS);
    if (!Number.isSafeInteger(total)) return null;
    const sign = serial < 0 ? '-' : '';
    if (kind.elapsed === 's') return `${sign}${total}`;
    const parts = [String(Math.floor(total / (kind.elapsed === 'h' ? 3600 : 60)))];
    if (kind.elapsed === 'h' && (kind.minutes || kind.seconds)) parts.push(pad(Math.floor(total / 60) % 60));
    if (kind.seconds) parts.push(pad(total % 60));
    return sign + parts.join(':');
  }
  if (serial < 0 || serial >= 2958466) return null;
  const exactDays = Math.floor(serial);
  const total = kind.time ? Math.round((serial - exactDays) * DAY_SECONDS) : 0;
  const days = exactDays + Math.floor(total / DAY_SECONDS);
  const time = `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor(total / 60) % 60)}${kind.seconds ? `:${pad(total % 60)}` : ''}`;
  if (kind.time && !kind.date) return time;
  // Excel 1900 sistemindeki uyumluluk günü olan 29 Şubat, 1 Marttan ayrı tutulur.
  const offset = date1904 ? 24107 : (days >= 61 ? 25569 : 25568);
  const date = new Date((days - offset) * DAY_SECONDS * 1000);
  if (kind.month) {
    const month = !date1904 && days === 60 ? new Date(Date.UTC(1900, 1, 28)) : date;
    const names = ['numeric', '2-digit', 'short', 'long'];
    return new Intl.DateTimeFormat('tr-TR', { month: names[Math.min(kind.month, names.length) - 1], timeZone: 'UTC' }).format(month);
  }
  const day = !date1904 && days === 60 ? '29.02.1900' : `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
  return kind.time ? `${day} ${time}` : day;
}

function formatNumber(raw, number, { percent }) {
  const formats = NUMBER_FORMATS[percent ? 'percent' : 'decimal'];
  const formatter = Math.abs(number) < 1e-90 ? formats.scientific : formats.ordinary;
  return /^[-+]?0*(?:\.0*)?(?:e[+-]?\d+)?$/iu.test(raw) ? formats.ordinary.format(raw) : formatter.format(raw);
}

function decodeSpreadsheetString(text) {
  // ST_Xstring tek geçişte çözülür. Kaçırılmış bir alt çizgi, ardından gelen belirteci ikinci kez çözmez.
  return text.replace(/_x([0-9a-f]{4})_/giu, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

async function readStyles(buffer, checkpoint) {
  const custom = new Map();
  const formats = [];
  if (!buffer) return { formats, custom };
  let inCellXfs = false;
  await parseSourceXml(buffer, {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'numFmt') custom.set(Number(attribute(node, 'numFmtId', NO_NAMESPACE)), attribute(node, 'formatCode', NO_NAMESPACE));
      else if (node.local === 'cellXfs') inCellXfs = true;
      else if (inCellXfs && node.local === 'xf') formats.push(Number(attribute(node, 'numFmtId', NO_NAMESPACE) ?? 0));
    },
    close(node) {
      if (S.has(node.uri) && node.local === 'cellXfs') inCellXfs = false;
    }
  }, checkpoint);
  return { formats, custom };
}

async function readSharedStrings(buffer, checkpoint) {
  const strings = [];
  if (!buffer) return strings;
  let item = null;
  let phonetic = 0;
  let inText = false;
  await parseSourceXml(buffer, {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'si') item = [];
      else if (node.local === 'rPh') phonetic += 1;
      else if (node.local === 't' && item && !phonetic) inText = true;
    },
    close(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'si') {
        strings.push(decodeSpreadsheetString(item.join('')));
        item = null;
      } else if (node.local === 'rPh') phonetic -= 1;
      else if (node.local === 't') inText = false;
    },
    text(value) {
      if (inText && item) item.push(value);
    }
  }, checkpoint);
  return strings;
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
  let date1904 = false;
  let externalReferences = false;
  await parseSourceXml(head.parts.get(workbookPart), {
    open(node) {
      if (!S.has(node.uri)) return;
      if (node.local === 'sheet') {
        sheets.push({ name: decodeSpreadsheetString(attribute(node, 'name', NO_NAMESPACE) ?? ''), state: attribute(node, 'state', NO_NAMESPACE) ?? 'visible', rid: attribute(node, 'id', R) });
      } else if (node.local === 'workbookPr') {
        const value = attribute(node, 'date1904', NO_NAMESPACE);
        date1904 = value === '1' || value === 'true';
      } else if (node.local === 'externalReference') {
        externalReferences = true;
      }
    }
  }, checkpoint);
  const target = (relation) => (relation && !relation.external ? resolvePartTarget(baseDir, relation.target) : null);
  const byType = (suffix) => [...relations.values()].find((relation) => relation.type.endsWith(suffix));
  const sharedName = target(byType('/sharedStrings'));
  const stylesName = target(byType('/styles'));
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
  const styles = await readStyles(part(stylesName), checkpoint);
  const strings = await readSharedStrings(part(sharedName), checkpoint);
  const formatKind = new Map();
  const kindOfStyle = (styleIndex, value) => {
    const id = styles.formats[styleIndex] ?? 0;
    if (id === 46) return { elapsed: 'h', minutes: true, seconds: true };
    if (BUILTIN_TIME_FORMATS.has(id)) return { time: true, seconds: BUILTIN_SECONDS_FORMATS.has(id) };
    if (BUILTIN_DATE_FORMATS.has(id)) return { date: true, time: id === 22 };
    if (BUILTIN_PERCENT_FORMATS.has(id)) return { percent: true };
    if (!styles.custom.has(id)) return {};
    if (!formatKind.has(id)) formatKind.set(id, formatSections(styles.custom.get(id) ?? ''));
    return classifyFormat(formatKind.get(id), value);
  };

  const sections = [];
  const counts = { cells: 0, cached: 0, missing: 0, empty: 0, charts: 0 };
  let sawComments = false;
  for (const sheet of visible) {
    checkpoint();
    if (sheet.chart) {
      counts.charts += 1;
      continue;
    }
    const xml = part(sheet.part);
    if (!xml) throw new ReportSourceError('SOURCE_CORRUPT');
    const rows = new Map();
    let cellNode = null;
    let rowNumber = 0;
    let rowStyle = null;
    let columnStyles = null;
    let inColumns = false;
    let columnCursor = 0;
    let textTarget = null;
    let phonetic = 0;
    await parseSourceXml(xml, {
      open(node) {
        if (!S.has(node.uri)) return;
        switch (node.local) {
          case 'cols':
            inColumns = true;
            break;
          case 'col': {
            if (!inColumns) break;
            const min = Number(attribute(node, 'min', NO_NAMESPACE));
            const max = Number(attribute(node, 'max', NO_NAMESPACE));
            const style = Number(attribute(node, 'style', NO_NAMESPACE) ?? NaN);
            if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && max <= MAX_XLSX_COLUMNS
              && Number.isInteger(style) && style >= 0 && style < styles.formats.length) {
              columnStyles ??= new Uint32Array(MAX_XLSX_COLUMNS + 1);
              columnStyles.fill(style, min, max + 1);
            }
            break;
          }
          case 'row': {
            const declared = Number(attribute(node, 'r', NO_NAMESPACE));
            rowNumber = Number.isSafeInteger(declared) && declared > 0 ? declared : rowNumber + 1;
            columnCursor = 0;
            const customFormat = attribute(node, 'customFormat', NO_NAMESPACE);
            rowStyle = customFormat === '1' || customFormat === 'true' ? Number(attribute(node, 's', NO_NAMESPACE) ?? 0) : null;
            break;
          }
          case 'c': {
            const ref = attribute(node, 'r', NO_NAMESPACE);
            const match = ref ? CELL_REF.exec(ref) : null;
            const column = match ? columnIndex(match[1]) : columnCursor + 1;
            const row = match ? Number(match[2]) : rowNumber;
            columnCursor = column;
            const explicitStyle = attribute(node, 's', NO_NAMESPACE);
            // Açık s=0 bile satır ve sütun biçimine göre önceliklidir.
            const style = explicitStyle === null ? (rowStyle ?? columnStyles?.[column] ?? 0) : Number(explicitStyle);
            cellNode = { row, column, type: attribute(node, 't', NO_NAMESPACE) ?? 'n', style, value: null, inline: [], formula: false };
            break;
          }
          case 'f':
            if (cellNode) cellNode.formula = true;
            break;
          case 'v':
            if (cellNode) {
              cellNode.value = '';
              textTarget = 'v';
            }
            break;
          case 't':
            if (cellNode?.type === 'inlineStr' && !phonetic) textTarget = 'is';
            break;
          case 'rPh':
            phonetic += 1;
            break;
          case 'legacyDrawing':
            sawComments = true;
            break;
          default:
            break;
        }
      },
      close(node) {
        if (!S.has(node.uri)) return;
        if (node.local === 'cols') inColumns = false;
        if (node.local === 'row') rowStyle = null;
        if (node.local === 'rPh') phonetic -= 1;
        if (node.local === 'v' || node.local === 't') textTarget = null;
        if (node.local !== 'c' || !cellNode) return;
        const cell = cellNode;
        cellNode = null;
        let text = null;
        if (cell.type === 'inlineStr') text = decodeSpreadsheetString(cell.inline.join(''));
        else if (cell.value?.trim()) {
          const raw = cell.value.trim();
          switch (cell.type) {
            case 's': {
              const index = Number(raw);
              if (!Number.isSafeInteger(index) || index < 0 || index >= strings.length) throw new ReportSourceError('SOURCE_CORRUPT');
              text = strings[index];
              break;
            }
            case 'str':
              text = decodeSpreadsheetString(cell.value);
              break;
            case 'b':
              if (raw !== '1' && raw !== '0') throw new ReportSourceError('SOURCE_CORRUPT');
              text = raw === '1' ? 'DOĞRU' : 'YANLIŞ';
              break;
            case 'e':
              text = raw;
              break;
            case 'd': {
              const date = /^(\d{4})-(\d{2})-(\d{2})(?:T(.+))?$/u.exec(raw);
              text = date ? `${date[3]}.${date[2]}.${date[1]}${date[4] ? ` ${date[4]}` : ''}` : raw;
              break;
            }
            default: {
              const number = Number(raw);
              if (!DECIMAL.test(raw) || !Number.isFinite(number)) {
                text = raw;
                break;
              }
              const kind = kindOfStyle(cell.style, number);
              if (kind.date || kind.time || kind.elapsed || kind.month) text = formatSerial(number, date1904, kind);
              text ??= formatNumber(raw, number, kind);
            }
          }
        }
        if (cell.formula) {
          if (text === null || text === '') {
            counts.missing += 1;
            return;
          }
          counts.cached += 1;
        }
        const clean = text === null ? '' : cleanExtractedText(text);
        if (!clean) return;
        counts.cells += 1;
        if (counts.cells > cellsLeft) throw new ReportSourceError('SOURCE_CELL_LIMIT', { hucre: counts.cells, kalan: cellsLeft, enAz: true });
        const row = rows.get(cell.row);
        const value = /[|"\\\t\n]/u.test(clean) ? JSON.stringify(clean) : clean;
        const entry = `${columnLetters(cell.column)}=${value}`;
        budget.add((row ? ' | ' : `Satır ${cell.row}: `) + entry);
        if (!row) rows.set(cell.row, []);
        rows.get(cell.row).push({ column: cell.column, entry });
      },
      text(value) {
        if (!cellNode || !textTarget) return;
        if (textTarget === 'v') cellNode.value += value;
        else cellNode.inline.push(value);
      }
    }, checkpoint);
    if (!rows.size) {
      counts.empty += 1;
      continue;
    }
    const lines = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]) => {
      cells.sort((a, b) => a.column - b.column);
      return {
        row,
        min: cells[0].column,
        max: cells.at(-1).column,
        text: `Satır ${row}: ` + cells.map((cell) => cell.entry).join(' | ')
      };
    });
    const sheetName = sheet.name || 'Adsız sayfa';
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      budget.add('\n'.repeat(group.length - 1));
      const minColumn = Math.min(...group.map((line) => line.min));
      const maxColumn = Math.max(...group.map((line) => line.max));
      const first = `${columnLetters(minColumn)}${group[0].row}`;
      const last = `${columnLetters(maxColumn)}${group.at(-1).row}`;
      sections.push({
        icerik: 'tablo',
        konum: { tur: 'hucre', sayfa: sheetName, aralik: first === last ? first : `${first}:${last}` },
        metin: group.map((line) => line.text).join('\n')
      });
    }
  }
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  const visuals = counts.charts + body.names.filter((name) => /^xl\/(?:charts\/chart\d+\.xml|media\/[^/]+)$/iu.test(name)).length;
  const external = externalReferences || [...relations.values()].some((relation) => relation.external)
    || body.names.some((name) => /^xl\/(?:externalLinks\/|connections\.xml$)/iu.test(name));
  const warnings = [];
  if (hidden.length) warnings.push({ kod: 'gizli_calisma_sayfasi', sayi: hidden.length });
  if (counts.empty) warnings.push({ kod: 'bos_calisma_sayfasi', sayi: counts.empty });
  if (counts.cached) warnings.push({ kod: 'formul_onbellek', sayi: counts.cached });
  if (counts.missing) warnings.push({ kod: 'formul_degeri_yok', sayi: counts.missing });
  if (sawComments || body.names.some((name) => /(?:^|\/)(?:comments\d*\.xml|threadedComments\/)/iu.test(name))) {
    warnings.push({ kod: 'xlsx_aciklama_islenmedi' });
  }
  if (visuals) warnings.push({ kod: 'gorsel_islenmedi', sayi: visuals });
  if (external) warnings.push({ kod: 'dis_baglanti_izlenmedi' });
  return {
    dosya_turu: 'xlsx',
    bolumler: sections,
    ozet: { calisma_sayfasi: sheetCount, hucre: counts.cells },
    uyarilar: warnings
  };
}
