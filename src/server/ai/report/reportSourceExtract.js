import 'server-only';
import { REPORT_SOURCE_LIMITS, ReportSourceContractError, validateReportSourceExtraction } from '../../../domain/ai/report/reportSources.js';
import { extractDocxSource } from './reportSourceDocx.js';
import { createSourceCheckpoint, createTextBudget, ReportSourceError } from './reportSourceErrors.js';
import { extractPdfSource } from './reportSourcePdf.js';
import { extractXlsxSource } from './reportSourceXlsx.js';
import { readContentTypes } from './reportSourceXml.js';
import { findPart, readSourceZip } from './reportSourceZip.js';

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
  'application/vnd.ms-excel.sheet.binary.macroenabled.main'
]);

/** Paketin ana parçası ve türü (`docx`/`xlsx`), içerik türleri parçasından. */
async function classifyPackage(buffer, checkpoint) {
  const { names, parts } = await readSourceZip(buffer, { want: (name) => name === '[Content_Types].xml', checkpoint });
  const typesPart = parts.get('[Content_Types].xml');
  if (!typesPart) throw new ReportSourceError('SOURCE_TYPE_UNSUPPORTED');
  if (names.some((name) => /(?:^|\/)vbaProject\.bin$/iu.test(name))) throw new ReportSourceError('SOURCE_MACRO');
  const { overrides } = await readContentTypes(typesPart, checkpoint);
  let found = null;
  for (const [name, rawType] of overrides) {
    const type = rawType.toLowerCase();
    if (MACRO_TYPES.has(type)) throw new ReportSourceError('SOURCE_MACRO');
    if (MAIN_TYPES[type]) {
      if (found) throw new ReportSourceError('SOURCE_CORRUPT');
      found = { kind: MAIN_TYPES[type], mainPart: findPart(names, name) };
    }
  }
  if (!found?.mainPart) throw new ReportSourceError('SOURCE_TYPE_UNSUPPORTED');
  return found;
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
  if (buffer.subarray(0, 1024).indexOf('%PDF-', 0, 'latin1') >= 0) {
    actual = 'pdf';
  } else if (buffer.subarray(0, 4).equals(ZIP)) {
    const classified = await classifyPackage(buffer, checkpoint);
    actual = classified.kind;
    mainPart = classified.mainPart;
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
  let extraction;
  try {
    extraction = validateReportSourceExtraction(raw);
  } catch (error) {
    if (!(error instanceof ReportSourceContractError)) throw error;
    if (error.code === 'SINIR') throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: budget.used, kalan: remaining.chars });
    throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  }
  if (extraction.karakter > remaining.chars) throw new ReportSourceError('SOURCE_TEXT_LIMIT', { karakter: extraction.karakter, kalan: remaining.chars });
  checkpoint();
  const { karakter, ...result } = extraction;
  return {
    extraction: result,
    usage: {
      chars: karakter,
      pages: actual === 'pdf' ? extraction.ozet.sayfa : 0,
      sheets: actual === 'xlsx' ? extraction.ozet.calisma_sayfasi : 0,
      cells: actual === 'xlsx' ? extraction.ozet.hucre : 0
    }
  };
}
