import 'server-only';
import { SaxesParser } from 'saxes';
import { ReportSourceError, yieldToEventLoop } from './reportSourceErrors.js';

/**
 * Bilgin Aşama 4I-E1 — yüklenen Office parçaları için sınırlı, akışlı XML okuyucu.
 *
 * DOCTYPE ve işleme yönergesi dışı yapılar reddedilir (dış varlık ya da varlık genişletme yoktur); metin parçalar
 * hâlinde verilir ve her parçadan sonra süre/iptal denetimi yapılıp olay döngüsüne dönülür. Ayrıştırıcının ham hata
 * metni yansıtılmaz.
 */

const CHUNK_CHARS = 256 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const utf16le = new TextDecoder('utf-16le', { fatal: true });
const utf16be = new TextDecoder('utf-16be', { fatal: true });

export const OOXML_NS = Object.freeze({
  W: new Set(['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main']),
  S: new Set(['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main']),
  R: new Set(['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships']),
  MC: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
  CT: 'http://schemas.openxmlformats.org/package/2006/content-types',
  PR: 'http://schemas.openxmlformats.org/package/2006/relationships'
});

function corrupt() {
  return new ReportSourceError('SOURCE_CORRUPT');
}

/** Öğenin yerel adlı özniteliği; `namespaces` verilmediğinde veya boşsa yalnız öneksiz öznitelikler aranır. */
export function attribute(node, local, namespaces = null) {
  for (const item of Object.values(node.attributes)) {
    if (item.local !== local) continue;
    if (namespaces?.size ? namespaces.has(item.uri) : item.uri === '') return item.value;
  }
  return null;
}

/**
 * XML parçasını olay işleyicilerle akışlı okur.
 *
 * @param {Buffer} buffer - UTF-8 ya da bayt sırası işaretli UTF-16 XML.
 * @param {{ root?: Function, open?: Function, close?: Function, text?: Function }} handlers - Kök denetimi ve XML olayları.
 * @param {() => void} checkpoint - Süre ve iptal denetimi.
 */
export async function parseSourceXml(buffer, handlers, checkpoint) {
  let xml;
  try {
    const signature = buffer.length >= 2 ? buffer.readUInt16BE(0) : 0;
    const decoder = signature === 0xfffe ? utf16le : signature === 0xfeff ? utf16be : utf8;
    xml = decoder.decode(buffer);
  } catch {
    throw corrupt();
  }
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', () => { throw corrupt(); });
  parser.on('doctype', () => { throw corrupt(); });
  let depth = 0;
  parser.on('opentag', (node) => {
    depth += 1;
    if (depth === 1 && handlers.root && !handlers.root(node)) throw corrupt();
    handlers.open?.(node, depth);
  });
  parser.on('closetag', (node) => {
    handlers.close?.(node, depth);
    depth -= 1;
  });
  if (handlers.text) {
    parser.on('text', handlers.text);
    parser.on('cdata', handlers.text);
  }
  let offset = 0;
  try {
    while (offset < xml.length) {
      checkpoint();
      let next = Math.min(xml.length, offset + CHUNK_CHARS);
      // Vekil çifti parça sınırında bölünmez.
      if (next < xml.length && /[\uD800-\uDBFF]/u.test(xml[next - 1])) next += 1;
      parser.write(xml.slice(offset, next));
      offset = next;
      if (offset < xml.length) await yieldToEventLoop();
    }
    parser.close();
  } catch (error) {
    if (error instanceof ReportSourceError || error?.name === 'AbortError') throw error;
    throw corrupt();
  }
}

/** `[Content_Types].xml` içindeki ad → içerik türü eşlemesi (Override) ve uzantı varsayılanları (Default). */
export async function readContentTypes(buffer, checkpoint) {
  const overrides = new Map();
  const defaults = new Map();
  await parseSourceXml(buffer, {
    root: (node) => node.uri === OOXML_NS.CT && node.local === 'Types',
    open(node, depth) {
      if (depth !== 2 || node.uri !== OOXML_NS.CT || !['Override', 'Default'].includes(node.local)) return;
      const part = node.local === 'Override';
      const entries = part ? overrides : defaults;
      const key = (part ? attribute(node, 'PartName')?.replace(/^\/+/u, '') : attribute(node, 'Extension'))?.toLowerCase();
      const type = attribute(node, 'ContentType');
      if (!key || !type || entries.has(key)) throw corrupt();
      entries.set(key, type);
    }
  }, checkpoint);
  return { overrides, defaults };
}

/** İlişki parçası (`*.rels`): kimlik → { tür, hedef, dış }. */
export async function readRelationships(buffer, checkpoint) {
  const relations = new Map();
  await parseSourceXml(buffer, {
    root: (node) => node.uri === OOXML_NS.PR && node.local === 'Relationships',
    open(node, depth) {
      if (depth !== 2 || node.uri !== OOXML_NS.PR || node.local !== 'Relationship') return;
      const id = attribute(node, 'Id');
      if (!id) return;
      if (relations.has(id)) throw corrupt();
      relations.set(id, { type: attribute(node, 'Type') ?? '', target: attribute(node, 'Target') ?? '', external: attribute(node, 'TargetMode') === 'External' });
    }
  }, checkpoint);
  return relations;
}
