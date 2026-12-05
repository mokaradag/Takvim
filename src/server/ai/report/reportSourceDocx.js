import 'server-only';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, ReportSourceError, splitLines } from './reportSourceErrors.js';
import { attribute, OOXML_NS, parseSourceXml } from './reportSourceXml.js';
import { findPart, readSourceZip } from './reportSourceZip.js';

/**
 * Bilgin Aşama 4I-E1 — Word (DOCX) belgesinden sınırlı, yapı korumalı metin çıkarımı.
 *
 * Gövde paragrafları, başlıklar (paragraf ya da stil anahat düzeyi ve yerleşik başlık stilleri), listeler ve
 * tablolar okunur. İzlenen değişikliklerde eklenen metin dahil, silinen metin hariç tutulur; gizli metin ve alan
 * kodları alınmaz. Görseller, çizimler, metin kutuları ve gömülü nesneler incelenmez, sayılıp bildirilir. Yorumlar,
 * dipnotlar, üst ve alt bilgiler işlenmez; metin taşıyorlarsa bildirilir. Metin sınıflandırılmaz ya da özetlenmez.
 */

const W = OOXML_NS.W;
const SKIP_VISUAL = new Set(['drawing', 'pict', 'object']);
const SKIP_DELETED = new Set(['del', 'moveFrom']);
const INSERTED = new Set(['ins', 'moveTo']);
const LABEL_CHARS = 200;
const AUXILIARY_PART = /^word\/(?:comments|footnotes|endnotes|header\d*|footer\d*)\.xml$/iu;
const VISIBLE_WORD_TEXT = /<w:t(?:\s[^>]*)?>\s*[^<\s]/u;

function label(text) {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim());
  return chars.length <= LABEL_CHARS ? chars.join('') : chars.slice(0, LABEL_CHARS - 1).join('') + '…';
}

async function readHeadingStyles(buffer, checkpoint) {
  const styles = new Map();
  if (!buffer) return () => null;
  let current = null;
  let inParagraphProperties = false;
  await parseSourceXml(buffer, {
    open(node) {
      if (!W.has(node.uri)) return;
      if (node.local === 'style' && attribute(node, 'type', W) === 'paragraph') {
        current = { id: attribute(node, 'styleId', W), name: null, basedOn: null, outline: null };
      } else if (current && node.local === 'name') {
        current.name = attribute(node, 'val', W);
      } else if (current && node.local === 'basedOn') {
        current.basedOn = attribute(node, 'val', W);
      } else if (current && node.local === 'pPr') {
        inParagraphProperties = true;
      } else if (current && inParagraphProperties && node.local === 'outlineLvl') {
        current.outline = Number(attribute(node, 'val', W));
      }
    },
    close(node) {
      if (!W.has(node.uri)) return;
      if (node.local === 'pPr') inParagraphProperties = false;
      if (node.local === 'style' && current) {
        if (current.id) styles.set(current.id, current);
        current = null;
      }
    }
  }, checkpoint);
  // Yerleşik başlık stillerinin teknik adları (`heading 1` … `heading 9`, `Title`) ve anahat düzeyi kullanılır.
  const level = (id, depth = 0) => {
    const style = styles.get(id);
    if (!style || depth > 10) return null;
    if (Number.isInteger(style.outline) && style.outline >= 0 && style.outline <= 8) return style.outline + 1;
    const name = String(style.name ?? '').toLowerCase();
    const match = /^heading ([1-9])$/u.exec(name);
    if (match) return Number(match[1]);
    if (name === 'title') return 1;
    return style.basedOn ? level(style.basedOn, depth + 1) : null;
  };
  return level;
}

/**
 * @param {Buffer} buffer - DOCX baytları.
 * @param {{ mainPart: string, checkpoint: Function, budget: { add: Function } }} context - Bağlam.
 * @returns {Promise<object>} `4i-ek-kaynak-1` çıkarım sonucu.
 */
export async function extractDocxSource(buffer, { mainPart, checkpoint, budget }) {
  const { names, parts } = readSourceZip(buffer, {
    want: (name) => name.toLowerCase() === mainPart.toLowerCase() || /^word\/styles\.xml$/iu.test(name) || AUXILIARY_PART.test(name)
  });
  const documentPart = findPart(names, mainPart);
  if (!documentPart || !parts.has(documentPart)) throw new ReportSourceError('SOURCE_CORRUPT');
  checkpoint();
  const stylesPart = findPart(names, 'word/styles.xml');
  const headingLevel = await readHeadingStyles(stylesPart ? parts.get(stylesPart) : null, checkpoint);

  const sections = [];
  const counts = { paragraf: 0, baslik: 0, tablo: 0, gorsel: 0, gizli: 0, silinen: 0, eklenen: 0 };
  let paragraphIndex = 0;
  let textSection = null;
  const flushText = () => {
    if (!textSection?.lines.length) return;
    for (const group of splitLines(textSection.lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      sections.push({
        icerik: 'metin',
        konum: { tur: 'bolum', baslik: textSection.baslik, paragraf: [group[0].index, group.at(-1).index] },
        metin: group.map((line) => line.text).join('\n')
      });
    }
    textSection = { baslik: textSection.baslik, lines: [] };
  };

  // Ayrıştırma durumu
  const stack = [];
  let skipDepth = 0;
  let paragraph = null;
  let paragraphProperties = false;
  let run = null;
  let inText = false;
  let tableDepth = 0;
  let table = null;
  let row = null;
  let cell = null;

  const appendText = (value) => {
    if (paragraph) paragraph.parts.push(value);
  };
  const finishParagraph = () => {
    const text = cleanExtractedText(paragraph.parts.join('').replace(/\t/gu, ' '));
    const info = paragraph;
    paragraph = null;
    if (!text) return;
    if (cell) {
      cell.push(text);
      return;
    }
    budget.add(text);
    paragraphIndex += 1;
    const level = info.outline ?? (info.style ? headingLevel(info.style) : null);
    if (level !== null) {
      counts.baslik += 1;
      flushText();
      textSection = { baslik: label(text), lines: [{ index: paragraphIndex, text }] };
      return;
    }
    counts.paragraf += 1;
    textSection ??= { baslik: null, lines: [] };
    textSection.lines.push({ index: paragraphIndex, text: info.list ? `- ${text}` : text });
  };
  const finishTable = () => {
    const rows = table.rows;
    table = null;
    counts.tablo += 1;
    const lines = rows.map((cells, index) => ({ index: index + 1, text: cells.join(' | ') })).filter((line) => line.text.replace(/[|\s]/gu, ''));
    if (!lines.length) return;
    flushText();
    for (const line of lines) budget.add(line.text);
    for (const group of splitLines(lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      sections.push({ icerik: 'tablo', konum: { tur: 'tablo', sira: counts.tablo, satir: [group[0].index, group.at(-1).index] }, metin: group.map((line) => line.text).join('\n') });
    }
  };

  await parseSourceXml(parts.get(documentPart), {
    open(node) {
      const parent = stack.at(-1);
      stack.push(node);
      if (skipDepth) {
        skipDepth += 1;
        return;
      }
      if (node.uri === OOXML_NS.MC && node.local === 'Fallback') {
        skipDepth = 1;
        return;
      }
      if (!W.has(node.uri)) return;
      const local = node.local;
      if (SKIP_VISUAL.has(local)) {
        counts.gorsel += 1;
        skipDepth = 1;
        return;
      }
      if (SKIP_DELETED.has(local)) {
        counts.silinen += 1;
        skipDepth = 1;
        return;
      }
      if (local === 'instrText' || local === 'delInstrText') {
        skipDepth = 1;
        return;
      }
      if (INSERTED.has(local)) counts.eklenen += 1;
      switch (local) {
        case 'tbl':
          tableDepth += 1;
          if (tableDepth === 1) table = { rows: [] };
          break;
        case 'tr':
          if (tableDepth === 1) row = [];
          break;
        case 'tc':
          if (tableDepth === 1) cell = [];
          break;
        case 'p':
          paragraph = { parts: [], style: null, outline: null, list: false };
          break;
        case 'pPr':
          paragraphProperties = true;
          break;
        case 'pStyle':
          if (paragraph && paragraphProperties) paragraph.style = attribute(node, 'val', W);
          break;
        case 'outlineLvl': {
          const value = Number(attribute(node, 'val', W));
          if (paragraph && paragraphProperties && Number.isInteger(value) && value >= 0 && value <= 8) paragraph.outline = value + 1;
          break;
        }
        case 'numPr':
          if (paragraph && paragraphProperties) paragraph.list = true;
          break;
        case 'r':
          run = { hidden: false, hasText: false };
          break;
        case 'vanish': {
          const value = attribute(node, 'val', W);
          if (run && parent?.local === 'rPr' && stack.at(-3)?.local === 'r' && value !== 'false' && value !== '0' && value !== 'off') run.hidden = true;
          break;
        }
        case 't':
          inText = Boolean(paragraph && run);
          break;
        case 'tab':
          if (run && !run.hidden && parent?.local === 'r') appendText('\t');
          break;
        case 'br':
        case 'cr':
          if (run && !run.hidden && parent?.local === 'r') appendText('\n');
          break;
        case 'noBreakHyphen':
          if (run && !run.hidden) appendText('-');
          break;
        default:
          break;
      }
    },
    close(node) {
      stack.pop();
      if (skipDepth) {
        skipDepth -= 1;
        return;
      }
      if (!W.has(node.uri)) return;
      switch (node.local) {
        case 't':
          inText = false;
          break;
        case 'r':
          if (run?.hidden && run.hasText) counts.gizli += 1;
          run = null;
          break;
        case 'pPr':
          paragraphProperties = false;
          break;
        case 'p':
          if (paragraph) finishParagraph();
          break;
        case 'tc':
          if (tableDepth === 1 && cell && row) {
            row.push(cell.join(' '));
            cell = null;
          }
          break;
        case 'tr':
          if (tableDepth === 1 && row && table) {
            table.rows.push(row);
            row = null;
          }
          break;
        case 'tbl':
          if (tableDepth === 1 && table) finishTable();
          tableDepth = Math.max(0, tableDepth - 1);
          break;
        default:
          break;
      }
    },
    text(value) {
      if (skipDepth || !inText || !run) return;
      if (run.hidden) {
        if (value.trim()) run.hasText = true;
        return;
      }
      appendText(value);
    }
  }, checkpoint);
  flushText();
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw new ReportSourceError('SOURCE_TOO_COMPLEX');

  const warnings = [];
  if (counts.gorsel) warnings.push({ kod: 'gorsel_islenmedi', sayi: counts.gorsel });
  if (counts.gizli) warnings.push({ kod: 'gizli_metin_dislandi', sayi: counts.gizli });
  if (counts.silinen) warnings.push({ kod: 'silinen_metin_dislandi', sayi: counts.silinen });
  if (counts.eklenen) warnings.push({ kod: 'izlenen_ekleme_dahil', sayi: counts.eklenen });
  if ([...parts].some(([name, data]) => AUXILIARY_PART.test(name) && VISIBLE_WORD_TEXT.test(data.toString('utf8')))) warnings.push({ kod: 'ek_parcalar_islenmedi' });
  return {
    dosya_turu: 'docx',
    bolumler: sections,
    ozet: { paragraf: counts.paragraf, baslik: counts.baslik, tablo: counts.tablo },
    uyarilar: warnings
  };
}
