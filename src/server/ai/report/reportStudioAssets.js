import 'server-only';
import { constants, open } from 'node:fs/promises';
import path from 'node:path';
import { CORE_SCHEMA, load } from 'js-yaml';
import { requireWriterStyle } from '../../../domain/ai/report/reportSectionPlan.js';
import { REPORT_DOCX_ERROR_CODES, validateExecutiveReportTemplate } from './reportDocx.js';

/**
 * Bilgin Aşama 4I-D — Yönetici Rapor Stüdyosu kurumsal varlık yükleyicisi.
 *
 * Kanonik stil belgesi (tek doğruluk kaynağı) ve onunla aynı stili anlatan Word şablonu çalışma zamanında YALNIZCA
 * bu modülden okunur (4I-0/4I-D sınır sınaması). Dosya yolları sabittir; kullanıcı ya da istek yol seçemez, yol
 * tarayıcıya veya günlüğe yazılmaz. YAML güvenli çekirdek şemayla ayrıştırılır ve yazar alt kümesi doğrulanır;
 * bozuk stil kapalı reddedilir. Okunan baytlar süreç ömrü boyunca değişmez varsayılır ve bir kez önbelleğe alınır.
 */

const STYLE_FILE = path.join('config', 'ai', 'bilgin_rapor_stili.yaml');
const TEMPLATE_FILE = path.join('config', 'ai', 'bilgin_kurumsal_rapor_sablonu.docx');
const MAX_STYLE_BYTES = 256 * 1024;
const MAX_TEMPLATE_BYTES = 4 * 1024 * 1024;
const CACHE_KEY = Symbol.for('mergen-rota.executive-report-studio-assets');

/** Varlık yükleme hatası: yol ya da dosya içeriği yansıtmaz. */
export class StudioAssetError extends Error {
  constructor(reason) {
    super('Kurumsal rapor stili ya da şablonu yüklenemedi.');
    this.name = 'StudioAssetError';
    this.reason = reason;
  }
}

async function readBounded(file, maxBytes, reason) {
  let handle;
  try {
    handle = await open(path.resolve(process.cwd(), file), constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) throw new StudioAssetError(reason);
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new StudioAssetError(reason);
    return buffer.subarray(0, offset);
  } catch {
    throw new StudioAssetError(reason);
  } finally {
    await handle?.close();
  }
}

async function loadAssets() {
  const [styleBytes, template] = await Promise.all([
    readBounded(STYLE_FILE, MAX_STYLE_BYTES, 'stil'),
    readBounded(TEMPLATE_FILE, MAX_TEMPLATE_BYTES, 'sablon')
  ]);
  let style;
  try {
    style = load(new TextDecoder('utf-8', { fatal: true }).decode(styleBytes), { schema: CORE_SCHEMA });
    freezeStyleTree(style);
    // Yazar alt kümesi burada doğrulanır; belge üreticisi kendi stil denetimini ayrıca yapar.
    requireWriterStyle(style);
  } catch {
    throw new StudioAssetError('stil');
  }
  try {
    return Object.freeze({ style, template, ...validateExecutiveReportTemplate(template, style) });
  } catch (error) {
    throw new StudioAssetError(error?.code === REPORT_DOCX_ERROR_CODES.STYLE ? 'stil' : 'sablon');
  }
}

function freezeStyleTree(style) {
  const seen = new WeakSet();
  const pending = [style];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    if (seen.has(value)) throw new StudioAssetError('stil');
    seen.add(value);
    for (const child of Object.values(value)) pending.push(child);
    Object.freeze(value);
  }
}

/**
 * Doğrulanmış stil belgesi ve şablon baytlarını döndürür. Başarısız yükleme önbelleğe alınmaz: dosya düzeltilince
 * yeniden başlatma olmadan bir sonraki istek yeniden dener.
 *
 * @returns {Promise<{ style: object, template: Buffer, supportsHeaderLogo: boolean }>} Kurumsal varlıklar.
 */
export function loadStudioAssets() {
  const cached = globalThis[CACHE_KEY];
  if (cached) return cached;
  const pending = loadAssets().catch((error) => {
    if (globalThis[CACHE_KEY] === pending) globalThis[CACHE_KEY] = undefined;
    throw error;
  });
  globalThis[CACHE_KEY] = pending;
  return pending;
}

/** Yalnızca sınamalar: önbelleği temizler. */
export function resetStudioAssetsForTests() {
  globalThis[CACHE_KEY] = undefined;
}
