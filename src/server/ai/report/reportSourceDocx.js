import 'server-only';
import { hasRenderableReportText } from '../../../domain/ai/report/reportRichText.js';
import { REPORT_SOURCE_LIMITS } from '../../../domain/ai/report/reportSources.js';
import { cleanExtractedText, codePointLength, renderSourceRuns, renderSourceSymbolFont, ReportSourceError, splitFramedSourceValue, splitLines } from './reportSourceErrors.js';
import { attribute, OOXML_NS, parseSourceXml, readRelationships } from './reportSourceXml.js';
import { findPart, readSourceZip, resolvePartTarget } from './reportSourceZip.js';

/**
 * Bilgin Aşama 4I-E1 — Word (DOCX) belgesinden sınırlı, yapı korumalı metin çıkarımı.
 *
 * Gövde paragrafları, başlıklar (paragraf ya da stil anahat düzeyi ve yerleşik başlık stilleri), listeler ve
 * tablolar okunur. İzlenen değişikliklerde eklenen metin dahil, silinen metin hariç tutulur; gizli metin ve alan
 * kodları alınmaz. Görseller, çizimler, metin kutuları ve gömülü nesneler incelenmez, sayılıp bildirilir. Yorumlar,
 * dipnotlar, üst ve alt bilgiler işlenmez; metin taşıyorlarsa bildirilir. Metin sınıflandırılmaz ya da özetlenmez.
 */

const W = OOXML_NS.W;
const MATH = new Set(['http://schemas.openxmlformats.org/officeDocument/2006/math', 'http://purl.oclc.org/ooxml/officeDocument/math']);
const WORD_EXTENSION = 'http://schemas.microsoft.com/office/word/2010/wordml';
const WORD_MODERN_EXTENSION = 'http://schemas.microsoft.com/office/word/2012/wordml';
const WORD_EXTENSION_NS = new Set([WORD_EXTENSION]);
const COMPATIBILITY_NS = new Set([OOXML_NS.MC]);
const MATH_GAP = Symbol('denklem');
const SKIP_VISUAL = new Set(['drawing', 'pict', 'object', 'contentPart']);
const SKIP_DELETED = new Set(['del', 'moveFrom']);
const INSERTED = new Set(['ins', 'moveTo']);
const PAST_PROPERTIES = new Set(['pPrChange', 'rPrChange', 'trPrChange', 'tcPrChange', 'tblPrChange', 'sectPrChange']);
const BOUND_CONTROL_TYPES = new Set(['text', 'date', 'comboBox', 'dropDownList', 'picture', 'citation', 'equation', 'group', 'bibliography', 'docPartObj']);
const STYLE_RELATION_TYPES = new Set([...OOXML_NS.R].map((namespace) => `${namespace}/styles`));
const NUMBERING_RELATION_TYPES = new Set([...OOXML_NS.R].map((namespace) => `${namespace}/numbering`));
const SETTINGS_RELATION_TYPES = new Set([...OOXML_NS.R].map((namespace) => `${namespace}/settings`));
const COMPATIBILITY_WRAPPERS = new Set(['AlternateContent', 'Choice', 'Fallback']);
const LABEL_CHARS = 200;
const MAX_TABLE_COLUMNS = 63;
const AUXILIARY_PART = /^word\/(?:comments\d*|footnotes|endnotes|header\d*|footer\d*)\.xml$/iu;

function isWord(node, local) {
  return node?.local === local && W.has(node.uri);
}

function namespaceInScope(stack, depth, prefix) {
  for (let index = depth; index >= 0; index -= 1) {
    const bindings = stack[index].ns;
    if (bindings && Object.hasOwn(bindings, prefix)) return bindings[prefix];
  }
  return null;
}

function ignoredWrapper(node, stack) {
  if (!node.uri || W.has(node.uri) || MATH.has(node.uri) || node.uri === WORD_EXTENSION || node.uri === WORD_MODERN_EXTENSION) return null;
  let ignorable = false;
  let processContent = false;
  for (let depth = stack.length - 1; depth >= 0; depth -= 1) {
    const declared = (name) => attribute(stack[depth], name, COMPATIBILITY_NS)?.trim().split(/\s+/u) ?? [];
    ignorable ||= declared('Ignorable').some((prefix) => namespaceInScope(stack, depth, prefix) === node.uri);
    processContent ||= declared('ProcessContent').some((name) => {
      const [prefix, local] = name.split(':');
      return (local === node.local || local === '*') && namespaceInScope(stack, depth, prefix) === node.uri;
    });
  }
  return ignorable ? (processContent ? 'process' : 'skip') : null;
}

const TRANSPARENT_WRAPPERS = new WeakSet();

function logicalWordParents(stack, end = stack.length - 2) {
  const parents = [];
  for (let index = end; index >= 0 && parents.length < 3; index -= 1) {
    const ancestor = stack[index];
    if ((ancestor.uri !== OOXML_NS.MC || !COMPATIBILITY_WRAPPERS.has(ancestor.local))
      && !TRANSPARENT_WRAPPERS.has(ancestor)) parents.push(ancestor);
  }
  return parents;
}

function chooseWordAlternative(node, stack, alternatives) {
  if (node.local === 'AlternateContent') {
    alternatives.push(false);
    return true;
  }
  const parent = stack.at(-2);
  if (parent?.uri !== OOXML_NS.MC || parent.local !== 'AlternateContent') return true;
  if (alternatives.at(-1)) return false;
  const prefixes = attribute(node, 'Requires')?.trim().split(/\s+/u).filter(Boolean) ?? [];
  const supported = prefixes.length > 0 && prefixes.every((prefix) => W.has(namespaceInScope(stack, stack.length - 1, prefix)));
  if (node.local !== 'Fallback' && !(node.local === 'Choice' && supported)) return false;
  alternatives[alternatives.length - 1] = true;
  return true;
}

function onOff(node) {
  return !['false', '0', 'off'].includes(attribute(node, 'val', W)?.trim());
}

function refreshableField(instruction) {
  return /^\s*(?:(?:LINK|INCLUDETEXT|INCLUDE)(?=\s|$)|=)/iu.test(instruction ?? '');
}

function toggle(first, second) {
  return Boolean(first) !== Boolean(second);
}

function outlineLevel(node) {
  const raw = attribute(node, 'val', W);
  if (raw === null) return undefined;
  const level = Number(raw);
  return Number.isInteger(level) && level >= 0 && level <= 9 ? (level === 9 ? null : level + 1) : undefined;
}

function label(text) {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim());
  return chars.length <= LABEL_CHARS ? chars.join('') : chars.slice(0, LABEL_CHARS - 1).join('') + '…';
}

function paragraphText(parts) {
  if (parts.includes(MATH_GAP)) {
    const visible = (part) => part !== MATH_GAP && hasRenderableReportText(part.text);
    const first = parts.findIndex(visible);
    const last = parts.findLastIndex(visible);
    parts = parts.map((part, index) => {
      if (part !== MATH_GAP) return part;
      return { text: index > first && index < last ? ' [denklem işlenmedi] ' : '' };
    });
  }
  return cleanExtractedText(renderSourceRuns(parts).replace(/\t/gu, ' '), true, true);
}

function runScript(node) {
  const value = attribute(node, 'val', W);
  if (node.local === 'vertAlign') return value;
  if (!/^[+-]?\d+$/u.test(value ?? '')) return undefined;
  return Number(value) > 0 ? 'superscript' : Number(value) < 0 ? 'subscript' : 'baseline';
}

async function readWordStyles(buffer, checkpoint) {
  const styles = new Map();
  const defaults = new Map();
  const ancestors = [];
  const alternatives = [];
  const defaultsRun = {};
  let current = null;
  let historicalDepth = 0;
  if (buffer) await parseSourceXml(buffer, {
    root: (node) => isWord(node, 'styles'),
    open(node) {
      ancestors.push(node);
      if (ancestors.length > 128) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      if (historicalDepth || (W.has(node.uri) && PAST_PROPERTIES.has(node.local))) {
        historicalDepth += 1;
        return;
      }
      if (node.uri === OOXML_NS.MC) {
        if (!chooseWordAlternative(node, ancestors, alternatives)) historicalDepth = 1;
        return;
      }
      const compatibility = ignoredWrapper(node, ancestors);
      if (compatibility === 'skip') historicalDepth = 1;
      if (compatibility === 'process') TRANSPARENT_WRAPPERS.add(node);
      if (!W.has(node.uri)) return;
      const [parent, grandparent, greatGrandparent] = logicalWordParents(ancestors);
      if (node.local === 'style' && isWord(parent, 'styles')) {
        current = { id: attribute(node, 'styleId', W), type: attribute(node, 'type', W) };
        if (['1', 'true', 'on'].includes(attribute(node, 'default', W))) defaults.set(current.type, current.id);
      } else if (current && isWord(parent, 'style')) {
        if (node.local === 'name') current.name = attribute(node, 'val', W);
        if (node.local === 'basedOn') current.basedOn = attribute(node, 'val', W);
      } else if (current && isWord(grandparent, 'style') && isWord(parent, 'pPr') && node.local === 'outlineLvl') {
        current.outline = outlineLevel(node);
      } else if (current && isWord(greatGrandparent, 'style') && isWord(grandparent, 'pPr') && isWord(parent, 'numPr')) {
        if (node.local === 'numId') current.list = attribute(node, 'val', W);
        if (node.local === 'ilvl') current.listLevel = attribute(node, 'val', W);
      } else if (isWord(parent, 'rPr')) {
        if (node.local === 'vanish') {
          if (current?.type === 'table' && onOff(node)) {
            const condition = isWord(grandparent, 'tblStylePr') ? attribute(grandparent, 'type', W) : null;
            (current.hiddenTableConditions ??= new Set()).add(condition);
          }
          else if (current && isWord(grandparent, 'style')) {
            if (onOff(node)) current.hidden = true;
          } else if (!current && isWord(grandparent, 'rPrDefault')) defaultsRun.hidden = onOff(node);
        } else if (current && isWord(grandparent, 'style')) {
          if (node.local === 'vertAlign' || node.local === 'position') current.script = runScript(node);
          if (node.local === 'rFonts') current.font = attribute(node, 'ascii', W) ?? attribute(node, 'hAnsi', W);
          if ((node.local === 'strike' || node.local === 'dstrike') && onOff(node)) current[node.local] = true;
        } else if (!current && isWord(grandparent, 'rPrDefault')) {
          if (node.local === 'vertAlign' || node.local === 'position') defaultsRun.script = runScript(node);
          if (node.local === 'rFonts') defaultsRun.font = attribute(node, 'ascii', W) ?? attribute(node, 'hAnsi', W);
          if (node.local === 'strike' || node.local === 'dstrike') defaultsRun[node.local] = onOff(node);
        } else if (current?.type === 'table' && isWord(grandparent, 'tblStylePr')) {
          const strike = (node.local === 'strike' || node.local === 'dstrike') && onOff(node);
          const script = ['vertAlign', 'position'].includes(node.local) && runScript(node);
          if (strike || script) (current.unhandledTableConditions ??= new Set()).add(attribute(grandparent, 'type', W));
        }
      }
    },
    close(node) {
      ancestors.pop();
      if (historicalDepth) {
        historicalDepth -= 1;
        return;
      }
      if (node.uri === OOXML_NS.MC && node.local === 'AlternateContent') alternatives.pop();
      if (isWord(node, 'style') && isWord(logicalWordParents(ancestors, ancestors.length - 1)[0], 'styles') && current) {
        if (current.id) styles.set(current.id, current);
        current = null;
      }
    }
  }, checkpoint);
  const cache = new Map();
  const resolve = (id, type) => {
    const selected = styles.get(id)?.type === type ? id : defaults.get(type);
    if (cache.has(selected)) return cache.get(selected);
    const seen = new Set();
    const result = { outline: undefined, list: undefined, hidden: undefined, hiddenTableConditions: new Set(), unhandledTableConditions: new Set() };
    for (let style = styles.get(selected); style?.type === type; style = styles.get(style.basedOn)) {
      if (seen.has(style.id) || seen.size >= 128) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      seen.add(style.id);
      result.hidden = toggle(result.hidden, style.hidden);
      result.script ??= style.script;
      result.font ??= style.font;
      result.strike = toggle(result.strike, style.strike);
      result.dstrike = toggle(result.dstrike, style.dstrike);
      for (const condition of style.hiddenTableConditions ?? []) result.hiddenTableConditions.add(condition);
      for (const condition of style.unhandledTableConditions ?? []) result.unhandledTableConditions.add(condition);
      result.list ??= style.list;
      result.listLevel ??= style.listLevel;
      if (result.outline === undefined) {
        const name = String(style.name ?? '').toLowerCase();
        const heading = /^heading ([1-9])$/u.exec(name);
        result.outline = style.outline !== undefined ? style.outline : heading ? Number(heading[1]) : name === 'title' ? 1 : undefined;
      }
    }
    if (selected) cache.set(selected, result);
    return result;
  };
  return { resolve, defaultsRun };
}

async function readListFormats(buffer, styles, checkpoint) {
  const definitions = new Map();
  const lists = new Map();
  let definition = null;
  let list = null;
  let level = null;
  if (buffer) await parseSourceXml(buffer, {
    open(node) {
      if (!W.has(node.uri)) return;
      const val = attribute(node, 'val', W);
      if (node.local === 'abstractNum') {
        definition = { levels: new Map(), style: null };
        definitions.set(attribute(node, 'abstractNumId', W), definition);
      } else if (node.local === 'num') {
        list = { levels: new Map() };
        lists.set(attribute(node, 'numId', W), list);
      } else if (node.local === 'abstractNumId' && list) list.definition = val;
      else if (node.local === 'numStyleLink' && definition) definition.style = val;
      else if (node.local === 'lvl') {
        const id = attribute(node, 'ilvl', W);
        const levels = list?.levels ?? definition?.levels;
        level = {};
        levels?.set(id, level);
      } else if (node.local === 'numFmt' && level) level.format = val;
      else if (node.local === 'lvlText' && level) level.text = val;
      else if (node.local === 'lvlPicBulletId' && level) level.picture = true;
    },
    close(node) {
      if (!W.has(node.uri)) return;
      if (node.local === 'lvl') level = null;
      else if (node.local === 'abstractNum') definition = null;
      else if (node.local === 'num') list = null;
    }
  }, checkpoint);
  return (id, levelId) => {
    const seen = new Set();
    let current = id;
    while (current) {
      if (seen.has(current) || seen.size === 128) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      seen.add(current);
      const list = lists.get(current);
      const definition = definitions.get(list?.definition);
      const base = definition?.levels.get(levelId);
      const override = list?.levels.get(levelId);
      if (override?.format !== undefined || base?.format !== undefined) return { ...base, ...override };
      current = definition?.style ? styles.resolve(definition.style, 'numbering').list : null;
    }
    return {};
  };
}

/**
 * @param {Buffer} buffer - DOCX baytları.
 * @param {{ mainPart: string, checkpoint: Function, budget: { add: Function } }} context - Bağlam.
 * @returns {Promise<object>} `4i-ek-kaynak-1` çıkarım sonucu.
 */
export async function extractDocxSource(buffer, { mainPart, checkpoint, budget }) {
  const fileName = mainPart.slice(mainPart.lastIndexOf('/') + 1);
  const baseDir = mainPart.slice(0, Math.max(0, mainPart.lastIndexOf('/')));
  const relsName = `${baseDir ? baseDir + '/' : ''}_rels/${fileName}.rels`;
  const head = await readSourceZip(buffer, { want: (name) => name.toLowerCase() === relsName.toLowerCase(), checkpoint });
  const relsPart = findPart(head.names, relsName);
  const relations = relsPart ? await readRelationships(head.parts.get(relsPart), checkpoint) : new Map();
  const stylesRelation = [...relations.values()].find((relation) => STYLE_RELATION_TYPES.has(relation.type));
  const numberingRelation = [...relations.values()].find((relation) => NUMBERING_RELATION_TYPES.has(relation.type));
  const settingsRelation = [...relations.values()].find((relation) => SETTINGS_RELATION_TYPES.has(relation.type));
  const stylesName = stylesRelation && !stylesRelation.external ? resolvePartTarget(baseDir, stylesRelation.target) : null;
  if (stylesRelation && (!stylesName || !findPart(head.names, stylesName))) throw new ReportSourceError('SOURCE_CORRUPT');
  const numberingName = numberingRelation && !numberingRelation.external ? resolvePartTarget(baseDir, numberingRelation.target) : null;
  const settingsName = settingsRelation && !settingsRelation.external ? resolvePartTarget(baseDir, settingsRelation.target) : null;
  const auxTargets = new Set([...relations.values()]
    .filter((relation) => !relation.external && /\/(?:comments|footnotes|endnotes|header|footer)$/u.test(relation.type))
    .map((relation) => resolvePartTarget(baseDir, relation.target)?.toLowerCase()).filter(Boolean));
  const isAuxiliary = (name) => AUXILIARY_PART.test(name) || auxTargets.has(name.toLowerCase());
  const { names, parts } = await readSourceZip(buffer, {
    want: (name) => name.toLowerCase() === mainPart.toLowerCase() || name.toLowerCase() === stylesName?.toLowerCase()
      || name.toLowerCase() === numberingName?.toLowerCase() || name.toLowerCase() === settingsName?.toLowerCase() || isAuxiliary(name),
    checkpoint
  });
  const documentPart = findPart(names, mainPart);
  if (!documentPart || !parts.has(documentPart)) throw new ReportSourceError('SOURCE_CORRUPT');
  checkpoint();
  const stylesPart = stylesName ? findPart(names, stylesName) : null;
  const styles = await readWordStyles(stylesPart ? parts.get(stylesPart) : null, checkpoint);
  const numberingPart = numberingName ? findPart(names, numberingName) : null;
  const listFormat = await readListFormats(numberingPart ? parts.get(numberingPart) : null, styles, checkpoint);
  const settingsPart = settingsName ? findPart(names, settingsName) : null;
  let updateFields = false;
  let evenAndOddHeaders = false;
  if (settingsPart && parts.has(settingsPart)) {
    await parseSourceXml(parts.get(settingsPart), {
      open(node) {
        if (isWord(node, 'updateFields')) updateFields = onOff(node);
        if (isWord(node, 'evenAndOddHeaders')) evenAndOddHeaders = onOff(node);
      }
    }, checkpoint);
  }

  const sections = [];
  const counts = { paragraf: 0, baslik: 0, tablo: 0, gorsel: 0, gizli: 0, silinen: 0, eklenen: 0, icTablo: 0, aktarilan: 0, simge: 0 };
  let paragraphIndex = 0;
  let textSection = null;
  const flushText = () => {
    if (!textSection?.lines.length) return;
    for (const group of splitLines(textSection.lines, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      budget.add('\n'.repeat(group.length - 1));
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
  const alternatives = [];
  const controls = [];
  const fields = [];
  let outerRun = null;
  let skipDepth = 0;
  let hasBody = false;
  let inBody = false;
  let hasMath = false;
  let missingAlternative = false;
  let missingListNumbers = false;
  let cachedFields = false;
  let unsupportedField = false;
  let unsupportedMerge = false;
  let paragraph = null;
  let paragraphTail = null;
  let run = null;
  let inText = false;
  let instructionField = null;
  let table = null;
  let previousTable = null;
  let row = null;
  let cell = null;
  let sectionHeaders = null;
  let ignoredConditionalFormat = false;
  const effectiveHeaders = new Map();
  const activeHeaderParts = new Set();

  const inFieldResult = (count = fields.length) => fields.every((field, index) => index >= count || (field.result && !field.checkbox && !field.dropdown?.rendered));
  const placeholderContent = () => controls.some((control) => control.placeholder && control.content);
  const appendRun = (value) => {
    if (run && !placeholderContent() && inFieldResult()) {
      if (hasRenderableReportText(value)) fields.forEach((field) => { field.hasResultText = true; });
      run.parts.push(value);
    }
  };
  const flushRun = () => {
    const paragraphStyle = styles.resolve(paragraph.style, 'paragraph');
    const characterStyle = styles.resolve(run.style ?? outerRun?.style, 'character');
    const inheritedHidden = toggle(toggle(styles.defaultsRun.hidden, paragraphStyle.hidden), characterStyle.hidden);
    const hidden = run.hidden ?? outerRun?.hidden ?? inheritedHidden;
    const content = run.parts.join('');
    if (placeholderContent()) {
      run.parts = [];
      run.symbols = 0;
      return;
    }
    if (hidden) {
      if (run.symbols || content.trim()) counts.gizli += 1;
    } else {
      const script = run.script ?? outerRun?.script ?? characterStyle.script ?? paragraphStyle.script
        ?? table?.runStyle?.script ?? styles.defaultsRun.script;
      const inheritedStrike = (property) => toggle(toggle(toggle(styles.defaultsRun[property], table?.runStyle?.[property]),
        paragraphStyle[property]), characterStyle[property]);
      const strike = (run.strike ?? outerRun?.strike ?? inheritedStrike('strike'))
        || (run.dstrike ?? outerRun?.dstrike ?? inheritedStrike('dstrike'));
      const font = run.font ?? outerRun?.font ?? characterStyle.font ?? paragraphStyle.font
        ?? table?.runStyle?.font ?? styles.defaultsRun.font;
      const text = renderSourceSymbolFont(content, font, () => { counts.simge += 1; });
      paragraph.parts.push({ text, script, strike });
      counts.simge += run.symbols;
    }
    run.parts = [];
    run.symbols = 0;
  };
  const finishParagraph = () => {
    if (paragraph.joinNext) {
      if (paragraph.styleSeparator && !paragraph.joinedHeading) {
        const level = paragraph.outline === undefined ? styles.resolve(paragraph.style, 'paragraph').outline : paragraph.outline;
        if (level != null) paragraph.joinedHeading = label(paragraphText(paragraph.parts));
      }
      paragraphTail = paragraph;
      paragraph = null;
      return;
    }
    const text = paragraphText(paragraph.parts);
    const info = paragraph;
    paragraph = null;
    if (placeholderContent()) return;
    const style = styles.resolve(info.style, 'paragraph');
    const list = info.list ?? style.list;
    const listLevel = info.listLevel ?? style.listLevel ?? '0';
    const { format, text: bullet, picture } = list && list !== '0' ? listFormat(list, listLevel) : { format: 'none' };
    if (format !== 'none' && format !== 'bullet') missingListNumbers = true;
    const depth = /^[1-8]$/u.test(listLevel) ? `[düzey ${Number(listLevel) + 1}] ` : '';
    const supportedBullet = !picture && format === 'bullet' && /^[✓✔✗✘☐☑☒•◦▪▫‣⁃–—−-]$/u.test(bullet ?? '');
    if (!hasRenderableReportText(text) && !(cell && supportedBullet && /^[✓✔✗✘☐☑☒]$/u.test(bullet))) return;
    missingListNumbers ||= format === 'bullet' && Boolean(bullet) && !supportedBullet;
    if (picture) counts.gorsel += 1;
    const line = format === 'none' ? text : ((picture ? '[resimli madde işareti işlenmedi]' : supportedBullet ? bullet : '-') + ' ' + depth + text).trimEnd();
    if (cell) {
      cell.parts.push(line);
      return;
    }
    paragraphIndex += 1;
    const level = info.outline === undefined ? style.outline : info.outline;
    const heading = info.joinedHeading || (level != null ? label(text) : null);
    if (heading) {
      budget.add(line);
      counts.baslik += 1;
      flushText();
      textSection = { baslik: heading, lines: [{ index: paragraphIndex, text: line }] };
      return;
    }
    counts.paragraf += 1;
    textSection ??= { baslik: null, lines: [] };
    budget.add(line);
    textSection.lines.push({ index: paragraphIndex, text: line });
  };
  const flushTable = () => {
    if (!previousTable) return;
    const rows = previousTable.rows;
    previousTable = null;
    counts.tablo += 1;
    if (!rows.length) return;
    flushText();
    for (const group of splitLines(rows, REPORT_SOURCE_LIMITS.maxChunkChars)) {
      budget.add('\n'.repeat(group.length - 1));
      sections.push({ icerik: 'tablo', konum: { tur: 'tablo', sira: counts.tablo, satir: [group[0].index, group.at(-1).index] }, metin: group.map((line) => line.text).join('\n') });
    }
  };
  const linkAdjacentTable = () => {
    if (table.started) return;
    table.started = true;
    if (previousTable && previousTable.parent === table.parent && previousTable.style === table.style) {
      table.rows = previousTable.rows;
      table.rowNumber = previousTable.rowNumber;
      table.merges = previousTable.merges;
      previousTable = null;
    }
    flushTable();
  };

  await parseSourceXml(parts.get(documentPart), {
    open(node) {
      const physicalParent = stack.at(-1);
      stack.push(node);
      if (stack.length > 128) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      if (stack.length === 1) {
        if (!isWord(node, 'document')) throw new ReportSourceError('SOURCE_CORRUPT');
        return;
      }
      if (stack.length === 2 && isWord(node, 'body') && isWord(physicalParent, 'document')) {
        if (hasBody) throw new ReportSourceError('SOURCE_CORRUPT');
        hasBody = true;
        inBody = true;
        return;
      }
      if (!inBody) return;
      if (skipDepth) {
        skipDepth += 1;
        return;
      }
      if (cell?.deleted && isWord(physicalParent, 'tc')) {
        skipDepth = 1;
        return;
      }
      if (node.uri === OOXML_NS.MC) {
        if (!chooseWordAlternative(node, stack, alternatives)) skipDepth = 1;
        return;
      }
      const compatibility = ignoredWrapper(node, stack);
      if (compatibility === 'skip') {
        skipDepth = 1;
        return;
      }
      if (compatibility === 'process') TRANSPARENT_WRAPPERS.add(node);
      const [parent, grandparent, greatGrandparent] = logicalWordParents(stack);
      if (MATH.has(node.uri) && (node.local === 'oMath' || node.local === 'oMathPara')) {
        hasMath = true;
        if (paragraph && inFieldResult()) {
          if (run) appendRun(' [denklem işlenmedi] ');
          else paragraph.parts.push(MATH_GAP);
        }
        skipDepth = 1;
        return;
      }
      if (node.uri === WORD_EXTENSION && controls.length) {
        const control = controls.at(-1);
        if (node.local === 'checkbox' && isWord(parent, 'sdtPr')) control.checkbox = { checked: false };
        if (node.local === 'checked' && parent?.uri === WORD_EXTENSION && parent.local === 'checkbox' && control.checkbox) {
          control.checkbox.checked = !['0', 'false', 'off'].includes(attribute(node, 'val', WORD_EXTENSION_NS));
        }
      }
      if (node.uri === WORD_MODERN_EXTENSION && node.local === 'dataBinding' && isWord(parent, 'sdtPr') && controls.length) {
        controls.at(-1).modernBinding = true;
      }
      if (!W.has(node.uri)) return;
      const local = node.local;
      if (SKIP_VISUAL.has(local)) {
        counts.gorsel += 1;
        if (isWord(parent, 'r')) appendRun(' ');
        skipDepth = 1;
        return;
      }
      if (SKIP_DELETED.has(local)) {
        if (paragraph && local === 'del' && isWord(parent, 'rPr') && isWord(grandparent, 'pPr')) paragraph.joinNext = true;
        else counts.silinen += 1;
        if (row && local === 'del' && isWord(parent, 'trPr')) row.deleted = true;
        skipDepth = 1;
        return;
      }
      if (PAST_PROPERTIES.has(local) || local === 'delInstrText') {
        skipDepth = 1;
        return;
      }
      if (INSERTED.has(local)) counts.eklenen += 1;
      switch (local) {
        case 'tbl':
          if (table) {
            counts.icTablo += 1;
            skipDepth = 1;
          } else {
            if (paragraphTail) {
              paragraph = paragraphTail;
              paragraph.joinNext = false;
              finishParagraph();
              paragraphTail = null;
            }
            table = { rows: [], rowNumber: 0, merges: new Map(), parent };
          }
          break;
        case 'tblStyle':
          if (table && isWord(parent, 'tblPr')) table.style = attribute(node, 'val', W);
          break;
        case 'tblLook':
          if (table && isWord(parent, 'tblPr')) {
            const disabled = new Set();
            const value = attribute(node, 'val', W);
            const flags = /^(?:[0-9a-f]{4})$/iu.test(value ?? '') ? Number.parseInt(value, 16) : null;
            for (const [name, flag] of Object.entries({ firstRow: 0x20, lastRow: 0x40, firstColumn: 0x80, lastColumn: 0x100, noHBand: 0x200, noVBand: 0x400 })) {
              const explicit = attribute(node, name, W);
              const negated = name.startsWith('no');
              const enabled = explicit !== null ? ['1', 'true', 'on'].includes(explicit) : flags !== null ? Boolean(flags & flag) : negated ? false : true;
              if (enabled === negated) disabled.add(name);
            }
            table.disabledVisibility = disabled;
          }
          break;
        case 'tr':
          if (table) {
            linkAdjacentTable();
            table.runStyle = styles.resolve(table.style, 'table');
            const disabled = table.disabledVisibility;
            const restrictions = { firstCol: 'firstColumn', lastCol: 'lastColumn', band1Horz: 'noHBand', band2Horz: 'noHBand', band1Vert: 'noVBand', band2Vert: 'noVBand' };
            const enabled = (condition) => !disabled?.has(restrictions[condition] ?? condition);
            if ([...table.runStyle.hiddenTableConditions].some(enabled)) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
            ignoredConditionalFormat ||= [...table.runStyle.unhandledTableConditions].some(enabled);
            row = { cells: [], deleted: false, index: ++table.rowNumber, merges: new Map() };
          }
          break;
        case 'tc':
          if (row?.deleted) skipDepth = 1;
          else if (row) cell = { parts: [], span: 1 };
          break;
        case 'cellDel':
          if (cell && !cell.deleted && isWord(parent, 'tcPr') && isWord(grandparent, 'tc')) {
            cell.deleted = true;
            counts.silinen += 1;
          }
          break;
        case 'cellIns':
          if (cell && isWord(parent, 'tcPr') && isWord(grandparent, 'tc')) counts.eklenen += 1;
          break;
        case 'vMerge':
          if (cell && isWord(parent, 'tcPr')) cell.merge = attribute(node, 'val', W) === 'restart' ? 'start' : 'continue';
          break;
        case 'hMerge':
          if (cell && isWord(parent, 'tcPr')) cell.horizontal = attribute(node, 'val', W) === 'restart' ? 'start' : 'continue';
          break;
        case 'cellMerge':
          if (cell && isWord(parent, 'tcPr')) {
            const change = attribute(node, 'vMerge', W);
            if (change === 'cont' || change === 'rest') {
              cell.revisedMerge = change === 'cont' ? 'continue' : 'start';
              counts.eklenen += 1;
            } else unsupportedMerge = true;
          }
          break;
        case 'gridBefore':
        case 'gridSpan':
          if ((row && local === 'gridBefore' && isWord(parent, 'trPr')) || (cell && local === 'gridSpan' && isWord(parent, 'tcPr'))) {
            const columns = Number(attribute(node, 'val', W));
            if (!Number.isSafeInteger(columns) || columns < 0 || columns > MAX_TABLE_COLUMNS) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
            if (local === 'gridBefore') {
              if (row.cells.length + columns > MAX_TABLE_COLUMNS) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
              row.cells.push(...Array(columns).fill(''));
            }
            else cell.span = Math.max(1, columns);
          }
          break;
        case 'p':
          if (!table) flushTable();
          paragraph = { parts: paragraphTail?.parts ?? [], joinedHeading: paragraphTail?.joinedHeading };
          paragraphTail = null;
          break;
        case 'framePr':
          if (paragraph && isWord(parent, 'pPr') && ['drop', 'margin'].includes(attribute(node, 'dropCap', W))) paragraph.joinNext = true;
          break;
        case 'specVanish':
          if (paragraph && isWord(parent, 'rPr') && isWord(grandparent, 'pPr') && onOff(node)) {
            paragraph.styleSeparator = true;
            paragraph.joinNext = true;
          }
          break;
        case 'pStyle':
          if (paragraph && isWord(parent, 'pPr')) paragraph.style = attribute(node, 'val', W);
          break;
        case 'outlineLvl':
          if (paragraph && isWord(parent, 'pPr')) paragraph.outline = outlineLevel(node);
          break;
        case 'numId':
          if (paragraph && isWord(parent, 'numPr') && isWord(grandparent, 'pPr')) paragraph.list = attribute(node, 'val', W);
          break;
        case 'ilvl':
          if (paragraph && isWord(parent, 'numPr') && isWord(grandparent, 'pPr')) paragraph.listLevel = attribute(node, 'val', W);
          break;
        case 'r':
          if (paragraph) {
            if (run) {
              if (outerRun || !isWord(parent, 'rubyBase') || !isWord(grandparent, 'ruby')) throw new ReportSourceError('SOURCE_CORRUPT');
              flushRun();
              outerRun = run;
            }
            run = { node, parts: [], symbols: 0 };
          }
          break;
        case 'rt':
          if (isWord(parent, 'ruby')) skipDepth = 1;
          break;
        case 'sdt':
          controls.push({ placeholder: false, bound: false });
          break;
        case 'showingPlcHdr':
          if (isWord(parent, 'sdtPr') && controls.length) controls.at(-1).placeholder = onOff(node);
          break;
        case 'dataBinding':
          if (isWord(parent, 'sdtPr') && controls.length) controls.at(-1).bound = true;
          break;
        case 'sdtContent':
          if (controls.at(-1)?.placeholder && (!table || cell || paragraph)) skipDepth = 1;
          else if (controls.length) {
            const control = controls.at(-1);
            control.content = node;
            cachedFields ||= Boolean(control.modernBinding || (control.bound && control.allowsBinding));
          }
          break;
        case 'fldSimple':
          cachedFields ||= ['true', '1', 'on'].includes(attribute(node, 'dirty', W))
            || refreshableField(attribute(node, 'instr', W))
            || (updateFields && !['true', '1', 'on'].includes(attribute(node, 'fldLock', W)));
          break;
        case 'instrText':
          if (isWord(parent, 'r') && fields.length && !fields.at(-1).result) instructionField = fields.at(-1);
          break;
        case 'fldChar': {
          if (!isWord(parent, 'r')) break;
          const type = attribute(node, 'fldCharType', W);
          if (type === 'begin') {
            if (fields.length >= 48) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
            fields.push({ result: false, begin: node, instruction: '', locked: ['true', '1', 'on'].includes(attribute(node, 'fldLock', W)) });
            cachedFields ||= ['true', '1', 'on'].includes(attribute(node, 'dirty', W));
          } else if (type === 'separate' && fields.length) {
            const field = fields.at(-1);
            field.result = true;
            cachedFields ||= refreshableField(field.instruction) || (updateFields && !field.locked);
          }
          else if (type === 'end') {
            const field = fields.pop();
            const input = field?.textInput;
            if (input && !field.hasResultText && (!input.type || input.type === 'regular')
              && (!field.instruction || /^\s*FORMTEXT(?:\s|$)/iu.test(field.instruction)) && input.default) appendRun(input.default);
          }
          break;
        }
        case 'checkBox':
          if (isWord(parent, 'ffData') && fields.at(-1)?.begin === grandparent) fields.at(-1).checkbox = {};
          break;
        case 'ddList':
          if (isWord(parent, 'ffData') && fields.at(-1)?.begin === grandparent) fields.at(-1).dropdown = { options: [] };
          break;
        case 'textInput':
          if (isWord(parent, 'ffData') && fields.at(-1)?.begin === grandparent) fields.at(-1).textInput = {};
          break;
        case 'type':
          if (isWord(parent, 'textInput') && fields.at(-1)?.begin === greatGrandparent && fields.at(-1).textInput) {
            fields.at(-1).textInput.type = attribute(node, 'val', W);
          }
          break;
        case 'checked':
        case 'default':
        case 'result':
        case 'listEntry':
          if (local === 'default' && isWord(parent, 'textInput') && fields.at(-1)?.begin === greatGrandparent && fields.at(-1).textInput) {
            fields.at(-1).textInput.default = attribute(node, 'val', W);
          }
          if (isWord(parent, 'ddList') && isWord(grandparent, 'ffData') && fields.at(-1)?.begin === greatGrandparent) {
            const dropdown = fields.at(-1).dropdown;
            const value = attribute(node, 'val', W);
            if (local === 'listEntry') {
              if (dropdown.options.length >= 256) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
              dropdown.options.push(value);
            } else if (local === 'default' || local === 'result') dropdown[local] = value;
          }

          if (isWord(parent, 'checkBox') && isWord(grandparent, 'ffData') && fields.at(-1)?.begin === greatGrandparent) {
            fields.at(-1).checkbox[local] = onOff(node);
          }
          break;
        case 'rStyle':
          if (run && isWord(parent, 'rPr') && isWord(grandparent, 'r')) run.style = attribute(node, 'val', W);
          break;
        case 'rFonts':
          if (run && isWord(parent, 'rPr') && isWord(grandparent, 'r')) run.font = attribute(node, 'ascii', W) ?? attribute(node, 'hAnsi', W);
          break;
        case 'vanish':
          if (run && isWord(parent, 'rPr') && isWord(grandparent, 'r')) run.hidden = onOff(node);
          break;
        case 'vertAlign':
        case 'position':
          if (run && isWord(parent, 'rPr') && isWord(grandparent, 'r')) run.script = runScript(node);
          break;
        case 'strike':
        case 'dstrike':
          if (run && isWord(parent, 'rPr') && isWord(grandparent, 'r')) run[local] = onOff(node);
          break;
        case 't': {
          inText = Boolean(run && isWord(parent, 'r'));
          const control = controls.at(-1);
          if (inText && inFieldResult() && control?.checkbox && control.content) {
            if (!control.checkbox.rendered) appendRun(control.checkbox.checked ? '☒' : '☐');
            control.checkbox.rendered = true;
            inText = false;
          }
          break;
        }
        case 'tab':
        case 'ptab':
          if (isWord(parent, 'r')) appendRun('\t');
          break;
        case 'br':
        case 'cr':
          if (isWord(parent, 'r')) appendRun('\n');
          break;
        case 'noBreakHyphen':
          if (isWord(parent, 'r')) appendRun('-');
          break;
        case 'altChunk':
        case 'subDoc':
          if (!table) flushTable();
          counts.aktarilan += 1;
          skipDepth = 1;
          break;
        case 'sectPr':
          sectionHeaders = { first: false, refs: new Map() };
          break;
        case 'titlePg':
          if (sectionHeaders && isWord(parent, 'sectPr')) sectionHeaders.first = onOff(node);
          break;
        case 'headerReference':
        case 'footerReference':
          if (sectionHeaders && isWord(parent, 'sectPr')) {
            const type = attribute(node, 'type', W) ?? 'default';
            const rel = relations.get(attribute(node, 'id', OOXML_NS.R));
            if (rel && !rel.external && rel.type.endsWith(local === 'headerReference' ? '/header' : '/footer')) {
              sectionHeaders.refs.set(local + ':' + type, resolvePartTarget(baseDir, rel.target)?.toLowerCase());
            }
          }
          break;
        case 'sym':
          if (run && isWord(parent, 'r')) {
            run.symbols += 1;
            appendRun(' ');
          }
          break;
        default:
          if (isWord(parent, 'sdtPr') && controls.length && BOUND_CONTROL_TYPES.has(local)) controls.at(-1).allowsBinding = true;
          break;
      }
    },
    close(node) {
      stack.pop();
      if (stack.length === 1 && isWord(node, 'body')) {
        if (fields.length) throw new ReportSourceError('SOURCE_CORRUPT');
        inBody = false;
        return;
      }
      if (!inBody) return;
      if (skipDepth) {
        skipDepth -= 1;
        return;
      }
      if (!W.has(node.uri)) {
        if (node.uri === OOXML_NS.MC && node.local === 'AlternateContent') {
          const alternative = alternatives.pop();
          if (!alternative) missingAlternative = true;
        }
        return;
      }
      switch (node.local) {
        case 'instrText':
          instructionField = null;
          break;
        case 't':
          inText = false;
          break;
        case 'fldChar': {
          const field = fields.at(-1);
          if (field?.begin !== node) break;
          field.begin = null;
          if (field.checkbox && run && inFieldResult(fields.length - 1)) {
            const checked = field.checkbox.checked ?? field.checkbox.default ?? false;
            run.parts.push(checked ? '☒' : '☐');
          } else if (field.dropdown && run && inFieldResult(fields.length - 1)) {
            const index = field.dropdown.result ?? field.dropdown.default ?? '0';
            const selected = /^\d+$/u.test(index) ? field.dropdown.options[Number(index)] : null;
            if (selected && hasRenderableReportText(selected)) {
              run.parts.push(selected);
              field.dropdown.rendered = true;
            } else unsupportedField = true;
          }
          break;
        }
        case 'r':
          if (run?.node === node && paragraph) {
            flushRun();
            run = outerRun;
            outerRun = null;
          }
          break;
        case 'sdtContent':
          if (controls.at(-1)?.content === node) {
            const control = controls.at(-1);
            unsupportedField ||= Boolean(control.checkbox && !control.checkbox.rendered);
            control.content = null;
          }
          break;
        case 'sdt':
          controls.pop();
          break;
        case 'p':
          if (paragraph) finishParagraph();
          break;
        case 'tc':
          if (cell && row && !cell.deleted) {
            if (paragraphTail) {
              paragraph = paragraphTail;
              paragraph.joinNext = false;
              finishParagraph();
              paragraphTail = null;
            }
            if (row.cells.length + cell.span > MAX_TABLE_COLUMNS) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
            const column = row.cells.length;
            const merge = cell.revisedMerge ?? cell.merge;
            const continued = merge === 'continue' ? table.merges.get(column) : null;
            let text = cell.parts.join('\n');
            if (continued?.span === cell.span) {
              row.merges.set(column, continued);
              text = continued.hasContent ? '[dikey birleşim: ' + continued.start + '. satır]' : '';
            } else if (merge === 'start') {
              row.merges.set(column, { start: row.index, span: cell.span, hasContent: hasRenderableReportText(text) });
            }
            if (cell.horizontal === 'continue') {
              if (row.horizontal === undefined) unsupportedMerge = true;
              else if (text) {
                row.cells[row.horizontal] = [row.cells[row.horizontal], text].filter(Boolean).join('\n');
                text = '';
              }
            } else row.horizontal = cell.horizontal === 'start' ? column : undefined;
            row.cells.push(text, ...Array(cell.span - 1).fill(''));
          }
          cell = null;
          break;
        case 'tr':
          if (row && table) {
            if (!row.deleted) table.merges = row.merges;
            if (!row.deleted && row.cells.some(Boolean)) {
              const encoded = row.cells.map((text) => /[|"\\\n]/u.test(text) ? JSON.stringify(text) : text);
              const text = encoded.join(' | ');
              const limit = REPORT_SOURCE_LIMITS.maxChunkChars;
              const lines = codePointLength(text) <= limit ? [text] : row.cells.flatMap((content, index) => {
                if (!content) return [];
                const prefix = `Sütun ${index + 1}=`;
                return splitFramedSourceValue(content, limit - codePointLength(prefix), true).map((value) => prefix + value);
              });
              for (const line of lines) {
                budget.add(line);
                table.rows.push({ index: row.index, text: line });
              }
            }
            row = null;
          }
          break;
        case 'tbl':
          if (table) {
            linkAdjacentTable();
            previousTable = table;
            table = null;
          }
          break;
        case 'sectPr':
          if (sectionHeaders) {
            for (const [key, value] of sectionHeaders.refs) effectiveHeaders.set(key, value);
            for (const [key, value] of effectiveHeaders) {
              if (value && (key.endsWith(':default') || (sectionHeaders.first && key.endsWith(':first')) || (evenAndOddHeaders && key.endsWith(':even')))) {
                activeHeaderParts.add(value);
              }
            }
            sectionHeaders = null;
          }
          break;
        default:
          break;
      }
    },
    text(value) {
      if (!skipDepth && instructionField && instructionField.instruction.length < 64) {
        const fragment = instructionField.instruction ? value : value.trimStart();
        instructionField.instruction += fragment.slice(0, 64 - instructionField.instruction.length);
      }
      if (!skipDepth && inText) appendRun(value);
    }
  }, checkpoint);
  if (!hasBody) throw new ReportSourceError('SOURCE_CORRUPT');
  if (paragraphTail) {
    paragraph = paragraphTail;
    paragraph.joinNext = false;
    finishParagraph();
  }
  flushTable();
  flushText();
  if (!sections.length) throw new ReportSourceError('SOURCE_NO_TEXT');
  if (sections.length > REPORT_SOURCE_LIMITS.maxSectionsPerDocument) throw new ReportSourceError('SOURCE_TOO_COMPLEX');

  const warnings = [];
  if (counts.gorsel) warnings.push({ kod: 'gorsel_islenmedi', sayi: counts.gorsel });
  if (counts.gizli) warnings.push({ kod: 'gizli_metin_dislandi', sayi: counts.gizli });
  if (counts.silinen) warnings.push({ kod: 'silinen_metin_dislandi', sayi: counts.silinen });
  if (counts.eklenen) warnings.push({ kod: 'izlenen_ekleme_dahil', sayi: counts.eklenen });
  if (counts.icTablo) warnings.push({ kod: 'docx_ic_tablo_islenmedi', sayi: counts.icTablo });
  if (counts.aktarilan) warnings.push({ kod: 'docx_aktarilan_icerik_islenmedi', sayi: counts.aktarilan });
  if (counts.simge) warnings.push({ kod: 'docx_simge_islenmedi', sayi: counts.simge });
  if (missingAlternative) warnings.push({ kod: 'docx_uyumluluk_icerigi_islenmedi' });
  if (hasMath) warnings.push({ kod: 'docx_denklem_islenmedi' });
  if (missingListNumbers) warnings.push({ kod: 'docx_liste_numarasi_islenmedi' });
  if (cachedFields) warnings.push({ kod: 'docx_alan_onbellek' });
  if (ignoredConditionalFormat) warnings.push({ kod: 'docx_kosullu_tablo_bicimi_islenmedi' });
  if (unsupportedField) warnings.push({ kod: 'docx_form_alani_islenmedi' });
  if (unsupportedMerge) warnings.push({ kod: 'docx_hucre_birlesimi_islenmedi' });
  for (const [name, data] of parts) {
    if (!isAuxiliary(name)) continue;
    if ([...relations.values()].some((rel) => !rel.external && /\/(?:header|footer)$/u.test(rel.type)
      && resolvePartTarget(baseDir, rel.target)?.toLowerCase() === name.toLowerCase()) && !activeHeaderParts.has(name.toLowerCase())) continue;
    let textTag = false;
    let hasText = false;
    await parseSourceXml(data, {
      open(node) {
        if (isWord(node, 't')) textTag = true;
        if ((W.has(node.uri) && (SKIP_VISUAL.has(node.local) || node.local === 'sym'))
          || (MATH.has(node.uri) && (node.local === 'oMath' || node.local === 'oMathPara'))) hasText = true;
      },
      close(node) { if (isWord(node, 't')) textTag = false; },
      text(value) { hasText ||= textTag && Boolean(value.trim()); }
    }, checkpoint);
    if (hasText) {
      warnings.push({ kod: 'ek_parcalar_islenmedi' });
      break;
    }
  }
  return {
    dosya_turu: 'docx',
    bolumler: sections,
    ozet: { paragraf: counts.paragraf, baslik: counts.baslik, tablo: counts.tablo },
    uyarilar: warnings
  };
}
