import 'server-only';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * Bilgin Aşama 4I-C — yönetici raporu belgesi için sınırlı OPC (ZIP) paket okuyucu ve yazıcısı.
 *
 * Yalnızca kanonik Word şablonunun ve rapor üreticisinin gereksindiği alt küme desteklenir: saklanmış (0) ve
 * deflate (8) girdileri; ZIP64, şifreleme, çok parçalı arşiv, veri betimleyicisi ve girdi yorumu reddedilir.
 * Yazıcı belirlenimcidir: sabit zaman damgası, verilen girdi sırası ve tekrar üretilebilir sıkıştırma.
 * Yeni bağımlılık yoktur; CRC32 Node sürümünden bağımsız olarak burada hesaplanır.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
/** Okunan paket için üst sınırlar (kanonik şablon ve üretilen rapor bu sınırların çok altındadır). */
const OOXML_PACKAGE_LIMITS = Object.freeze({
  maxArchiveBytes: 16 * 1024 * 1024,
  maxEntryBytes: 8 * 1024 * 1024,
  maxTotalBytes: 32 * 1024 * 1024,
  maxEntries: 256
});
/** 1 Ocak 1980 00:00 (DOS zaman damgası); çıktı baytları üretim anından bağımsızdır. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

/** IEEE 802.3 CRC32 sağlama toplamı. */
export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Paket biçimi hatası; içerik ya da yol yansıtmaz. */
export class OoxmlPackageError extends Error {
  constructor(reason) {
    super('Word paketi okunamadı ya da yazılamadı.');
    this.name = 'OoxmlPackageError';
    this.reason = reason;
  }
}

function ensure(condition, reason) {
  if (!condition) throw new OoxmlPackageError(reason);
}

function validPartName(name) {
  return typeof name === 'string' && name.isWellFormed() && name.length > 0 && name.length <= 512
    && !/[\u0000-\u001f\\%:?#]/u.test(name)
    && name.split('/').every((segment) => segment && !/^\.+$/u.test(segment));
}

/**
 * ZIP paketini okur.
 *
 * @param {Buffer} buffer - Paket baytları.
 * @returns {Map<string, Buffer>} Girdi adı → açılmış içerik (paket sırasıyla).
 */
export function readOoxmlPackage(buffer) {
  ensure(Buffer.isBuffer(buffer) && buffer.length >= 22 && buffer.length <= OOXML_PACKAGE_LIMITS.maxArchiveBytes, 'boyut');
  let end = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 22 - 0xffff); offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) {
      end = offset;
      break;
    }
  }
  ensure(end >= 0, 'dizin_sonu');
  const count = buffer.readUInt16LE(end + 10);
  ensure(buffer.readUInt16LE(end + 4) === 0 && buffer.readUInt16LE(end + 6) === 0 && buffer.readUInt16LE(end + 8) === count, 'cok_parcali');
  ensure(count > 0 && count <= OOXML_PACKAGE_LIMITS.maxEntries, 'girdi_sayisi');
  const centralStart = buffer.readUInt32LE(end + 16);
  ensure(centralStart + buffer.readUInt32LE(end + 12) === end, 'dizin_araligi');
  const entries = new Map();
  const seen = new Set();
  let offset = centralStart;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    ensure(offset + 46 <= end && buffer.readUInt32LE(offset) === CENTRAL_SIGNATURE, 'dizin_girdisi');
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const checksum = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    ensure(commentLength === 0 && (method === 0 || method === 8) && (flags & ~0x0806) === 0, 'girdi_bicimi');
    const next = offset + 46 + nameLength + extraLength + commentLength;
    ensure(next <= end, 'dizin_girdisi');
    const nameBytes = buffer.subarray(offset + 46, offset + 46 + nameLength);
    const name = utf8.decode(nameBytes);
    ensure(validPartName(name) && !seen.has(name.toLowerCase()), 'girdi_adi');
    seen.add(name.toLowerCase());
    ensure(localOffset + 30 <= centralStart && buffer.readUInt32LE(localOffset) === LOCAL_SIGNATURE, 'yerel_baslik');
    const localNameStart = localOffset + 30;
    const localNameEnd = localNameStart + buffer.readUInt16LE(localOffset + 26);
    const dataStart = localNameEnd + buffer.readUInt16LE(localOffset + 28);
    ensure(dataStart + compressedSize <= centralStart, 'yerel_aralik');
    ensure(buffer.readUInt16LE(localOffset + 6) === flags && buffer.readUInt16LE(localOffset + 8) === method
      && buffer.readUInt32LE(localOffset + 14) === checksum && buffer.readUInt32LE(localOffset + 18) === compressedSize
      && buffer.readUInt32LE(localOffset + 22) === size && buffer.subarray(localNameStart, localNameEnd).equals(nameBytes), 'yerel_uyumsuzluk');
    total += size;
    ensure(size <= OOXML_PACKAGE_LIMITS.maxEntryBytes && total <= OOXML_PACKAGE_LIMITS.maxTotalBytes, 'acilmis_boyut');
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    try {
      data = method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : Buffer.from(raw);
    } catch {
      throw new OoxmlPackageError('sikistirma');
    }
    ensure(data.length === size && crc32(data) === checksum, 'saglama');
    entries.set(name, data);
    offset = next;
  }
  ensure(offset === end, 'dizin_araligi');
  return entries;
}

/**
 * Girdileri belirlenimci bir ZIP paketine yazar. Metin parçaları deflate ile, hâlihazırda sıkıştırılmış
 * görüntüler (PNG) ve iç içe paketler saklanmış olarak yazılır.
 *
 * @param {Array<[string, Buffer]>} entries - Sıralı (ad, içerik) çiftleri.
 * @returns {Buffer} Paket baytları.
 */
export function writeOoxmlPackage(entries) {
  ensure(Array.isArray(entries) && entries.length > 0 && entries.length <= OOXML_PACKAGE_LIMITS.maxEntries, 'girdi_sayisi');
  const locals = [];
  const centrals = [];
  const seen = new Set();
  let offset = 0;
  let total = 0;
  let centralSize = 0;
  for (const [name, content] of entries) {
    ensure(validPartName(name) && !seen.has(name.toLowerCase()) && Buffer.isBuffer(content), 'girdi_adi');
    seen.add(name.toLowerCase());
    total += content.length;
    ensure(content.length <= OOXML_PACKAGE_LIMITS.maxEntryBytes && total <= OOXML_PACKAGE_LIMITS.maxTotalBytes, 'acilmis_boyut');
    const nameBytes = Buffer.from(name, 'utf8');
    const store = /\.(png|xlsx)$/iu.test(name);
    const data = store ? content : deflateRawSync(content, { level: 9 });
    const method = store ? 0 : 8;
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
    centralSize += 46 + nameBytes.length;
    ensure(offset + centralSize + 22 <= OOXML_PACKAGE_LIMITS.maxArchiveBytes, 'boyut');
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}
