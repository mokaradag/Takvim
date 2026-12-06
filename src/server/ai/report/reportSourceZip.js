import 'server-only';
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';
import { crc32 } from './ooxmlPackage.js';
import { ReportSourceError } from './reportSourceErrors.js';

/**
 * Bilgin Aşama 4I-E1 — yüklenen Office (DOCX/XLSX) paketleri için sınırlı ZIP okuyucu.
 *
 * Kanonik şablon okuyucusundan (`ooxmlPackage.js`) farklı olarak gerçek dünya üreticilerinin geçerli paketlerini
 * (veri betimleyicili girdiler, arşiv yorumu, sırası farklı yerel başlıklar) kabul eder; buna karşın yalnızca
 * istenen XML parçalarını açar. Şifreleme, ZIP64, çok parçalı arşiv ve saklama/deflate dışı yöntemler reddedilir.
 * Açılan her parça bildirilen boyuta kadar açılır (sıkıştırma bombası koruması) ve CRC32 ile doğrulanır.
 */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const CENTRAL_SIGNATURE = 0x05054b50;
export const SOURCE_ZIP_LIMITS = Object.freeze({
  maxEntries: 4096,
  maxPartBytes: 24 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024
});
const utf8 = new TextDecoder('utf-8', { fatal: true });
const inflate = promisify(inflateRaw);

function corrupt() {
  return new ReportSourceError('SOURCE_CORRUPT');
}

/**
 * @param {Buffer} buffer - Paket baytları.
 * @param {{ want: (name: string) => boolean, checkpoint: () => void }} options - Parça seçimi ve süre denetimi.
 * @returns {Promise<{ names: string[], parts: Map<string, Buffer> }>} Bütün girdi adları ve açılan parçalar.
 */
export async function readSourceZip(buffer, { want, checkpoint }) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw corrupt();
  let end = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 22 - 0xffff); offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw corrupt();
  const count = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralStart = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0 || buffer.readUInt16LE(end + 8) !== count) throw corrupt();
  // 0xFFFF / 0xFFFFFFFF ZIP64 işaretidir; desteklenmez.
  if (count === 0xffff || centralStart === 0xffffffff || centralSize === 0xffffffff) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  if (count === 0) throw corrupt();
  if (count > SOURCE_ZIP_LIMITS.maxEntries) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
  const centralEnd = centralStart + centralSize;
  if (centralEnd !== end || count * 46 > centralSize) throw corrupt();
  const names = [];
  const seen = new Set();
  const parts = new Map();
  let total = 0;
  let offset = centralStart;
  for (let index = 0; index < count; index += 1) {
    if (index % 128 === 0) checkpoint();
    if (offset + 46 > centralEnd || buffer.readUInt32LE(offset) !== CENTRAL) throw corrupt();
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const checksum = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const disk = buffer.readUInt16LE(offset + 34);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > centralEnd || disk !== 0) throw corrupt();
    // Bit 0: geleneksel şifreleme; bit 6: güçlü şifreleme.
    if (flags & 0x0041) throw new ReportSourceError('SOURCE_LEGACY_OR_ENCRYPTED');
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
    let name;
    try {
      name = utf8.decode(buffer.subarray(offset + 46, offset + 46 + nameLength));
    } catch {
      throw corrupt();
    }
    if (!name || name.length > 512 || name.startsWith('/') || name.includes('\\') || name.split('/').some((segment) => segment === '..')) throw corrupt();
    const key = name.toLowerCase();
    if (seen.has(key)) throw corrupt();
    seen.add(key);
    names.push(name);
    if (!name.endsWith('/') && want(name)) {
      if (method !== 0 && method !== 8) throw corrupt();
      if (size > SOURCE_ZIP_LIMITS.maxPartBytes) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      total += size;
      if (total > SOURCE_ZIP_LIMITS.maxTotalBytes) throw new ReportSourceError('SOURCE_TOO_COMPLEX');
      if (localOffset + 30 > centralStart || buffer.readUInt32LE(localOffset) !== LOCAL) throw corrupt();
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const dataStart = localOffset + 30 + localNameLength + buffer.readUInt16LE(localOffset + 28);
      if (dataStart + compressedSize > centralStart || buffer.readUInt16LE(localOffset + 8) !== method) throw corrupt();
      const localName = buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength);
      if (!localName.equals(buffer.subarray(offset + 46, offset + 46 + nameLength))) throw corrupt();
      const raw = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0 && compressedSize !== size) throw corrupt();
      let data;
      try {
        data = method === 8 ? await inflate(raw, { maxOutputLength: Math.max(1, size) }) : raw;
      } catch {
        // Bildirilen boyutu aşan açılım da burada durur.
        throw corrupt();
      }
      checkpoint();
      if (data.length !== size || crc32(data) !== checksum) throw corrupt();
      parts.set(name, data);
    }
    offset = next;
  }
  // OPC, merkez dizinin sonunda yapısal olarak geçerli bir ZIP imza kaydının yok sayılmasına izin verir.
  if (offset !== centralEnd && (offset + 6 > centralEnd || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE
    || offset + 6 + buffer.readUInt16LE(offset + 4) !== centralEnd)) throw corrupt();
  return { names, parts };
}

/** Ad listesinde (büyük/küçük harf duyarsız) parça arar. */
export function findPart(names, wanted) {
  const key = wanted.toLowerCase();
  return names.find((name) => name.toLowerCase() === key) ?? null;
}

/** Hedefi kaynak parçanın klasörüne göre çözer (`../` ve kök yolları desteklenir, paket dışına çıkılamaz). */
export function resolvePartTarget(baseDir, target) {
  if (typeof target !== 'string' || !target || /^[a-z][a-z0-9+.-]*:/iu.test(target)) return null;
  const segments = target.startsWith('/') ? [] : baseDir.split('/').filter(Boolean);
  for (const segment of target.replace(/^\/+/u, '').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!segments.length) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join('/');
}
