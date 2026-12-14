import 'server-only';
import { REPORT_SOURCE_LIMITS, ReportSourceContractError, splitReportSourceText, validateReportSourceExtraction } from '../../../domain/ai/report/reportSources.js';
import { extractDocxSource } from './reportSourceDocx.js';
import { createSourceCheckpoint, createTextBudget, ReportSourceError } from './reportSourceErrors.js';
import { extractPdfSource } from './reportSourcePdf.js';
import { extractXlsxSource } from './reportSourceXlsx.js';
import { OOXML_NS, readContentTypes, readRelationships } from './reportSourceXml.js';
import { findPart, readSourceZip, resolvePartTarget } from './reportSourceZip.js';

/**
 * Bilgin Aşama 4I-E1 — yüklenen dosyanın türünü içerik imzasından belirleyip sınırlı çıkarıcıya yönlendirir.
 *
 * Uzantı yalnızca beyandır; tür ZIP/OPC içerik türleri ve PDF başlığıyla doğrulanır. Eski ikili Office ve parola
 * korumalı Office dosyaları (OLE kapsayıcı), makrolu paketler ve desteklenmeyen türler ayrıştırılmadan reddedilir.
 * İşlem süreç içindedir (yeni bağımlılık, alt süreç ya da harici hizmet yoktur): her dosya süre sınırlı, iptal
 * edilebilir ve bayt/öğe/metin bütçeleriyle sınırlıdır. Çıkan sonuç alan sözleşmesiyle yeniden doğrulanır.
 */

export const REPORT_SOURCE_PARSE_TIMEOUT_MS = 20000;
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const MAIN_TYPES = Object.freeze({
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml': 'xlsx'
});
const MACRO_TYPES = new Set([
  'application/vnd.ms-word.document.macroenabled.main+xml',
  'application/vnd.ms-word.template.macroenabledtemplate.main+xml',
  'application/vnd.ms-excel.sheet.macroenabled.main+xml',
  'application/vnd.ms-excel.template.macroenabled.main+xml',
  'application/vnd.ms-excel.addin.macroenabled.main+xml',
  'application/vnd.ms-excel.sheet.binary.macroenabled.main',
  'application/vnd.ms-excel.macrosheet+xml',
  'application/vnd.ms-excel.intlmacrosheet+xml',
  'application/vnd.ms-office.vbaproject',
  'application/vnd.ms-office.vbaprojectsignature'
]);
const OFFICE_DOCUMENT_TYPES = new Set([...OOXML_NS.R].map((namespace) => `${namespace}/officeDocument`));

function mediaType(value) {
  return value.split(';', 1)[0].trim().toLowerCase();
}

/** Paketin ana parçası ve türü (`docx`/`xlsx`), içerik türleri parçasından. */
async function classifyPackage(buffer, checkpoint) {
  const { names, parts } = await readSourceZip(buffer, {
    want: (name) => name.toLowerCase() === '[content_types].xml' || name.toLowerCase() === '_rels/.rels', checkpoint
  });
  const typesPart = parts.get(findPart(names, '[Content_Types].xml'));
  if (!typesPart) throw new ReportSourceError('SOURCE_TYPE_UNSUPPORTED');
  if (names.some((name) => /(?:^|\/)vbaProject\.bin$/iu.test(name))) throw new ReportSourceError('SOURCE_MACRO');
  const { overrides, defaults } = await readContentTypes(typesPart, checkpoint);
  const types = [...overrides.values(), ...defaults.values()].map(mediaType);
  if (types.some((type) => MACRO_TYPES.has(type))) {
    throw new ReportSourceError('SOURCE_MACRO');
  }
  if (!types.some((type) => Object.hasOwn(MAIN_TYPES, type))) {
    throw new ReportSourceError('SOURCE_TYPE_UNSUPPORTED');
  }
  const rootRels = parts.get(findPart(names, '_rels/.rels'));
  if (!rootRels) throw new ReportSourceError('SOURCE_CORRUPT');
  const relationships = await readRelationships(rootRels, checkpoint);
  const main = [...relationships.values()].filter((relation) => OFFICE_DOCUMENT_TYPES.has(relation.type));
  const target = main.length === 1 && !main[0].external ? resolvePartTarget('', main[0].target) : null;
  const mainPart = target && findPart(names, target);
  const basename = mainPart?.split('/').at(-1).toLowerCase() ?? '';
  const dot = basename.lastIndexOf('.');
  const type = mainPart && (overrides.get(mainPart.toLowerCase()) ?? (dot >= 0 ? defaults.get(basename.slice(dot + 1)) : undefined));
  const kind = type && MAIN_TYPES[mediaType(type)];
  if (!mainPart || (kind !== 'docx' && kind !== 'xlsx')) throw new ReportSourceError('SOURCE_CORRUPT');
  return { kind, mainPart };
}

/**
 * Dosyayı sınırları içinde işler.
 *
 * @param {object} input - Girdiler.
 * @param {Buffer} input.buffer - Dosya baytları (boyut sınırı çağıranca denetlenmiştir).
 * @param {string} input.declaredType - Uzantıdan beyan edilen tür (`docx`, `pdf`, `xlsx`).
 * @param {{ chars: number, pages: number, sheets: number, cells: number }} input.remaining - Oturumda kalan bütçe.
 * @param {AbortSignal|null} [input.signal] - İstemci iptali.
 * @returns {Promise<object>} Doğrulanmış çıkarım ve tüketilen bütçe.
 */
export async function extractReportSource({ buffer, declaredType, remaining, signal = null, timeoutMs = REPORT_SOURCE_PARSE_TIMEOUT_MS, now = () => Date.now() }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ReportSourceError('SOURCE_FILE_EMPTY');
  if (buffer.length > REPORT_SOURCE_LIMITS.maxFileBytes) throw new ReportSourceError('SOURCE_FILE_TOO_LARGE', { boyut: buffer.length });
  const checkpoint = createSourceCheckpoint({ deadline: now() + timeoutMs, signal, now });
  checkpoint();
  if (buffer.subarray(0, 8).equals(OLE)) throw new ReportSourceError('SOURCE_LEGACY_OR_ENCRYPTED');
  let actual;
  let mainPart = null;
  if (buffer.subarray(0, 4).equals(ZIP)) {
    const classified = await classifyPackage(buffer, checkpoint);
    actual = classified.kind;
    mainPart = classified.mainPart;
  } else if (buffer.subarray(0, 1024).indexOf('%PDF-', 0, 'latin1') >= 0) {
    actual = 'pdf';
  } else {
    throw new ReportSourceError(declaredType ? 'SOURCE_TYPE_MISMATCH' : 'SOURCE_TYPE_UNSUPPORTED');
  }
  if (actual !== declaredType) throw new ReportSourceError('SOURCE_TYPE_MISMATCH');
  const budget = createTextBudget(remaining.chars);
  let raw;
  if (actual === 'docx') raw = await extractDocxSource(buffer, { mainPart, checkpoint, budget });
  else if (actual === 'xlsx') raw = await extractXlsxSource(buffer, { mainPart, checkpoint, budget, sheetsLeft: remaining.sheets, cellsLeft: remaining.cells });
  else raw = await extractPdfSource(buffer, { checkpoint, budget, pagesLeft: remaining.pages });
  checkpoint();
  // 4I-E4B: inceleme dizini kapalı çıkarım sözleşmesinin dışında taşınır; modele ve kaynak paketine girmez.
  const { dizin = null, ...contract } = raw;
  let extraction;
  try {
    extraction = validateReportSourceExtraction(contract);
  } catch (error) {
    if (!(error instanceof ReportSourceContractError)) throw error;
    if (error.code === 'SINIR') throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: budget.used, kalan: remaining.chars });
    throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  }
  if (extraction.karakter > remaining.chars) throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: extraction.karakter, kalan: remaining.chars });
  for (const { metin } of extraction.bolumler) {
    checkpoint();
    try {
      splitReportSourceText(metin, REPORT_SOURCE_LIMITS.maxChunkChars);
    } catch (error) {
      if (!(error instanceof ReportSourceContractError) || error.code !== 'SINIR') throw error;
      throw new ReportSourceError('SOURCE_TEXT_UNCHUNKABLE');
    }
  }
  checkpoint();
  const { karakter, ...result } = extraction;
  return {
    extraction: result,
    dizin,
    usage: {
      chars: karakter,
      pages: actual === 'pdf' ? extraction.ozet.sayfa : 0,
      sheets: actual === 'xlsx' ? extraction.ozet.calisma_sayfasi : 0,
      cells: actual === 'xlsx' ? extraction.ozet.hucre : 0
    }
  };
}
