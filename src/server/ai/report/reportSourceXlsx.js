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
const BUILTIN_TIME_FORMATS = new Set([18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_PERCENT_FORMATS = new Set([9, 10]);
const NUMBER = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 10 });
const CELL_REF = /^([A-Z]{1,3})([1-9]\d{0,6})$/u;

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

/** Özel sayı biçiminin ilk bölümünde (metin, kaçış ve renk/yerel ayar köşeli ayraçları atılarak) tarih/saat işareti. */
function classifyFormatCode(code) {
  const section = String(code ?? '').split(';')[0].replace(/"[^"]*"/gu, '').replace(/\\./gu, '').replace(/[_*]./gu, '');
  const elapsed = /\[(?:h+|m+|s+)\]/iu.test(section);
  const stripped = section.replace(/\[[^\]]*\]/gu, '');
  if (/%/u.test(stripped)) return { percent: true };
  if (elapsed || /[dmyhs]/iu.test(stripped)) return { date: /[dy]/iu.test(stripped), time: elapsed || /[hs]/iu.test(stripped) };
  return {};
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatSerialDate(serial, date1904, withTime) {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return NUMBER.format(serial);
  const days = Math.floor(serial);
  // 1900 sisteminde Excel 29 Şubat 1900'ü (60) var sayar; 61 ve sonrası bir gün kaydırılır.
  const offset = date1904 ? 24107 : (days >= 61 ? 25569 : 25568);
  const ms = Math.round((serial - days) * 86400) * 1000;
  const date = new Date((days - offset) * 86400000 + ms);
  const day = `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
  if (!withTime) return day;
  const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
  return days === 0 && !date1904 ? time : `${day} ${time}`;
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
        strings.push(item.join(''));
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
  const head = readSourceZip(buffer, { want: (name) => name.toLowerCase() === lowerMain || name.toLowerCase() === relsName.toLowerCase() });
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
        sheets.push({ name: attribute(node, 'name', NO_NAMESPACE) ?? '', state: attribute(node, 'state', NO_NAMESPACE) ?? 'visible', rid: attribute(node, 'id', R) });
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
  const body = readSourceZip(buffer, { want: (name) => wanted.has(name.toLowerCase()) });
  const part = (name) => {
    const found = name ? findPart(body.names, name) : null;
    return found ? body.parts.get(found) : null;
  };
  const styles = await readStyles(part(stylesName), checkpoint);
  const strings = await readSharedStrings(part(sharedName), checkpoint);
  const formatKind = new Map();
  const kindOfStyle = (styleIndex) => {
    if (formatKind.has(styleIndex)) return formatKind.get(styleIndex);
    const id = styles.formats[styleIndex] ?? 0;
    let kind = {};
    if (BUILTIN_DATE_FORMATS.has(id)) kind = { date: true, time: BUILTIN_TIME_FORMATS.has(id) };
    else if (BUILTIN_PERCENT_FORMATS.has(id)) kind = { percent: true };
    else if (styles.custom.has(id)) kind = classifyFormatCode(styles.custom.get(id));
    formatKind.set(styleIndex, kind);
    return kind;
  };

  const sections = [];
  const counts = { sheets: 0, cells: 0, cached: 0, missing: 0, empty: 0, charts: 0 };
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
    let columnCursor = 0;
    let textTarget = null;
    await parseSourceXml(xml, {
      open(node) {
        if (!S.has(node.uri)) return;
        switch (node.local) {
          case 'row': {
            const declared = Number(attribute(node, 'r', NO_NAMESPACE));
            rowNumber = Number.isSafeInteger(declared) && declared > 0 ? declared : rowNumber + 1;
            columnCursor = 0;
            break;
          }
          case 'c': {
            const ref = attribute(node, 'r', NO_NAMESPACE);
            const match = ref ? CELL_REF.exec(ref) : null;
            const column = match ? columnIndex(match[1]) : columnCursor + 1;
            const row = match ? Number(match[2]) : rowNumber;
            columnCursor = column;
            cellNode = { row, column, type: attribute(node, 't', NO_NAMESPACE) ?? 'n', style: Number(attribute(node, 's', NO_NAMESPACE) ?? 0), value: null, inline: [], formula: false };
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
            if (cellNode && cellNode.type === 'inlineStr') textTarget = 'is';
            break;
          case 'rPh':
            textTarget = null;
            break;
          default:
            break;
        }
      },
      close(node) {
        if (!S.has(node.uri)) return;
        if (node.local === 'v' || node.local === 't') textTarget = null;
        if (node.local !== 'c' || !cellNode) return;
        const cell = cellNode;
        cellNode = null;
        let text = null;
        if (cell.type === 'inlineStr') text = cell.inline.join('');
        else if (cell.value !== null) {
          const raw = cell.value.trim();
          switch (cell.type) {
            case 's': {
              const index = Number(raw);
              if (!Number.isSafeInteger(index) || index < 0 || index >= strings.length) throw new ReportSourceError('SOURCE_CORRUPT');
              text = strings[index];
              break;
            }
            case 'str':
              text = cell.value;
              break;
            case 'b':
              text = raw === '1' ? 'DOĞRU' : 'YANLIŞ';
              break;
            case 'e':
              text = raw;
              break;
            case 'd': {
              const day = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw);
              text = day ? `${day[3]}.${day[2]}.${day[1]}` : raw;
              break;
            }
            default: {
              const number = Number(raw);
              if (!raw || !Number.isFinite(number)) {
                text = raw;
                break;
              }
              const kind = kindOfStyle(cell.style);
              if (kind.date || kind.time) text = formatSerialDate(number, date1904, Boolean(kind.time));
              else if (kind.percent) text = '%' + NUMBER.format(number * 100);
              else text = NUMBER.format(number);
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
        const clean = text === null ? '' : cleanExtractedText(text).replace(/\n+/gu, ' ');
        if (!clean) return;
        counts.cells += 1;
        if (counts.cells > cellsLeft) throw new ReportSourceError('SOURCE_CELL_LIMIT', { hucre: counts.cells, kalan: cellsLeft, enAz: true });
        if (!rows.has(cell.row)) rows.set(cell.row, []);
        rows.get(cell.row).push({ column: cell.column, text: clean });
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
    counts.sheets += 1;
    if (counts.sheets > sheetsLeft) throw new ReportSourceError('SOURCE_SHEET_LIMIT', { sayfa: visible.length - counts.charts, kalan: sheetsLeft });
    const lines = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]) => {
      cells.sort((a, b) => a.column - b.column);
      return {
        row,
        min: cells[0].column,
        max: cells.at(-1).column,
        text: `Satır ${row}: ` + cells.map((cell) => `${columnLetters(cell.column)}=${cell.text}`).join(' | ')
      };
    });
    for (const line of lines) budget.add(line.text);
    const sheetName = cleanExtractedText(sheet.name) || 'Adsız sayfa';
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      const minColumn = Math.min(...group.map((line) => line.min));
      const maxColumn = Math.max(...group.map((line) => line.max));
      const first = `${columnLetters(minColumn)}${group[0].row}`;
      const last = `${columnLetters(maxColumn)}${group.at(-1).row}`;
      sections.push({
        icerik: 'tablo',
        konum: { tur: 'hucre', sayfa: Array.from(sheetName).slice(0, 64).join(''), aralik: first === last ? first : `${first}:${last}` },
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
  if (visuals) warnings.push({ kod: 'gorsel_islenmedi', sayi: visuals });
  if (external) warnings.push({ kod: 'dis_baglanti_izlenmedi' });
  return {
    dosya_turu: 'xlsx',
    bolumler: sections,
    ozet: { calisma_sayfasi: counts.sheets, hucre: counts.cells },
    uyarilar: warnings
  };
}
