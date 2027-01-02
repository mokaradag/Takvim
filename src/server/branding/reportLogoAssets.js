import 'server-only';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { SaxesParser } from 'saxes';
import { crc32 } from '../../lib/xlsx/zipArchive.js';
import { companyLogoSource } from './companyLogo.js';

/**
 * Bilgin Aşama 4I-C — yönetici raporu belgesine gömülecek kurum logosu varlıklarının güvenli yüklenmesi.
 *
 * Kaynaklar yalnızca sunucu ortam ayarlarıdır; rapor isteği yol seçemez ve yeni HTTP ucu yoktur.
 *   - koyu zemin (açık renkli logo, lacivert kapak): mevcut `MERGEN_ROTA_COMPANY_LOGO_PATH` çözümü aynen kullanılır;
 *   - açık zemin (beyaz zemin logosu, açık kapak ve iç sayfa üst bilgisi): `MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH`.
 * Her varyant, açılış ekranının logosu gibi sunucunun okuyabildiği mutlak `.svg` yoludur (Windows'ta sürücü ya da
 * paylaşım). Aynı klasördeki aynı adlı `.png` yedeği SVG gösteremeyen Word içindir; yoksa logo yalnızca SVG ile gömülür ve
 * o sürümlerde alan boş kalır (SVG sunucuda rasterleştirilmez). SVG güvenlik denetiminden geçmezse doğrulanmış PNG tek
 * başına gömülür. URL kaynağı ağdan indirilmez. Yanıt vermeyen paylaşım belgeyi bekletmez: süresi dolan logo yok sayılır.
 * `durum` özeti yalnızca içeriksiz kodlar taşır; yol ve hata ayrıntısı döndürülmez.
 */

export const LIGHT_BACKGROUND_LOGO_ENV = 'MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH';

export const REPORT_LOGO_LIMITS = Object.freeze({
  maxBytes: 1024 * 1024,
  maxDimension: 4096,
  maxPixels: 16 * 1024 * 1024,
  maxDecodedBytes: 32 * 1024 * 1024
});

/** İçeriksiz logo durum kodları (belge özelliğine ve özete yazılabilir). */
export const REPORT_LOGO_STATUS = Object.freeze({
  READY: 'var',
  MISSING: 'yok',
  URL_UNSUPPORTED: 'url_desteklenmez',
  INVALID: 'gecersiz',
  FALLBACK_MISSING: 'png_yedegi_yok',
  TIMED_OUT: 'zaman_asimi'
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const SVG_ELEMENTS = new Set(('svg g defs title desc path rect circle ellipse line polyline polygon use '
  + 'symbol clipPath mask linearGradient radialGradient stop pattern').split(' '));
const SVG_ATTRIBUTES = new Set(('id class version viewBox preserveAspectRatio transform width height x y x1 y1 x2 y2 '
  + 'cx cy r rx ry d pathLength points fx fy fr offset gradientTransform gradientUnits spreadMethod '
  + 'clipPathUnits maskUnits maskContentUnits patternUnits patternContentUnits patternTransform').split(' '));
const SVG_STYLE_PROPERTIES = new Set(('fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap '
  + 'stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset clip-path clip-rule mask color opacity '
  + 'stop-color stop-opacity vector-effect display visibility').split(' '));
// XML 1.0 NCName karakterleri. Önceki ASCII kimlikleri aynı şekilde geçerlidir.
const FRAGMENT_ID = /^[\w.\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]+$/u;
const LOCAL_FRAGMENT = /^[ \t\r\n]*#(?<id>[^ \t\r\n]+)[ \t\r\n]*$/u;
const CSS_FRAGMENT = /^[ \t\r\n\f]*url\([ \t\r\n\f]*(['"]?)#(?<id>[^ \t\r\n\f'")]+)\1[ \t\r\n\f]*\)[ \t\r\n\f]*$/iu;
const SVG_NUMBER = /[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/u.source;
const SVG_SPACE = /[ \t\r\n]*/u.source;
const SVG_SEPARATOR = /(?:[ \t\r\n]*,[ \t\r\n]*|[ \t\r\n]+)/u.source;
const SVG_VIEWBOX = new RegExp('^' + SVG_SPACE + Array(4).fill('(' + SVG_NUMBER + ')').join(SVG_SEPARATOR) + SVG_SPACE + '$', 'u');
const SVG_LENGTH = new RegExp('^' + SVG_SPACE + '(' + SVG_NUMBER + ')(%|em|ex|px|in|cm|mm|pt|pc|q|rem|ch|vw|vh|vmin|vmax)?' + SVG_SPACE + '$', 'u');
const SVG_PX_PER_UNIT = new Map([['px', 1], ['in', 96], ['cm', 96 / 2.54], ['mm', 96 / 25.4],
  ['pt', 96 / 72], ['pc', 16], ['q', 96 / 101.6]]);
const STATIC_STYLE_VALUE = /^[-\w#.%\s,+]+$|^(?:rgba?|hsla?)\([-\d.%\s,+/]+\)$/iu;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const utf8 = new TextDecoder('utf-8', { fatal: true });

function isLocalFragment(value, syntax) {
  const id = syntax.exec(value)?.groups.id;
  return id !== undefined && FRAGMENT_ID.test(id);
}

function safeStyleValue(value) {
  const text = value.trim();
  if (STATIC_STYLE_VALUE.test(text)) return true;
  return isLocalFragment(value, CSS_FRAGMENT);
}

function safeSvgAttribute(attribute) {
  const { uri, local, value } = attribute;
  if (uri === XMLNS_NS) return true;
  if (uri === XML_NS) return local === 'space' && ['preserve', 'default'].includes(value);
  if ((!uri || uri === XLINK_NS) && local === 'href') return isLocalFragment(value, LOCAL_FRAGMENT);
  if (uri) return false;
  if (local === 'style') {
    return value.split(';').every((declaration) => {
      if (!declaration.trim()) return true;
      const colon = declaration.indexOf(':');
      return colon > 0 && SVG_STYLE_PROPERTIES.has(declaration.slice(0, colon).trim().toLowerCase())
        && safeStyleValue(declaration.slice(colon + 1));
    });
  }
  return SVG_ATTRIBUTES.has(local) || (SVG_STYLE_PROPERTIES.has(local) && safeStyleValue(value));
}

function viewportRatio(attributes) {
  const viewBox = attributes.viewBox?.value;
  let viewBoxRatio;
  if (viewBox !== undefined) {
    const match = SVG_VIEWBOX.exec(viewBox);
    if (!match) return null;
    const numbers = match.slice(1).map(Number);
    if (!numbers.every(Number.isFinite) || numbers[2] <= 0 || numbers[3] <= 0) return null;
    viewBoxRatio = numbers[2] / numbers[3];
  }
  const absoluteLengths = [];
  for (const name of ['width', 'height']) {
    const value = attributes[name]?.value;
    if (value === undefined || /^[ \t\r\n]*auto[ \t\r\n]*$/u.test(value)) {
      if (viewBox === undefined) return null;
      continue;
    }
    const match = SVG_LENGTH.exec(value);
    const size = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(size) || size <= 0) return null;
    const unit = SVG_PX_PER_UNIT.get(match[2] ?? 'px');
    if (unit !== undefined) absoluteLengths.push([size, unit]);
    else if (viewBox === undefined) return null;
  }
  const ratio = absoluteLengths.length === 2
    ? (absoluteLengths[0][0] / absoluteLengths[1][0]) * (absoluteLengths[0][1] / absoluteLengths[1][1])
    : viewBoxRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

function readSafeSvgRatio(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > REPORT_LOGO_LIMITS.maxBytes) return null;
  const reject = () => { throw new Error('SVG'); };
  const parser = new SaxesParser({ xmlns: true });
  let ratio = null;
  parser.on('doctype', reject);
  parser.on('processinginstruction', reject);
  parser.on('xmldecl', ({ version, encoding }) => {
    if (version !== '1.0' || (encoding && !/^utf-8$/iu.test(encoding))) reject();
  });
  parser.on('opentag', ({ uri, local, attributes }) => {
    if (uri !== SVG_NS || !SVG_ELEMENTS.has(local)) reject();
    if (ratio === null) {
      if (local !== 'svg') reject();
      ratio = viewportRatio(attributes);
      if (ratio === null) reject();
    }
    if (!Object.values(attributes).every(safeSvgAttribute)) reject();
  });
  try {
    parser.write(utf8.decode(buffer)).close();
    return ratio;
  } catch {
    return null;
  }
}

/** SVG, yalnızca güvenli statik içerik ve belge içi başvurularla kullanılabilir. */
export function isSafeSvgLogo(buffer) {
  return readSafeSvgRatio(buffer) !== null;
}

// Adam7 geçişlerinin başlangıç sütunu/satırı ve sütun/satır adımı.
const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]
];
const PNG_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function pngFilterPredictor(filter, left, above, upperLeft) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return above;
  if (filter === 3) return (left + above) >> 1;
  const fromLeft = Math.abs(above - upperLeft);
  const fromAbove = Math.abs(left - upperLeft);
  const fromUpperLeft = Math.abs(left + above - 2 * upperLeft);
  if (fromLeft <= fromAbove && fromLeft <= fromUpperLeft) return left;
  return fromAbove <= fromUpperLeft ? above : upperLeft;
}

function indexedScanlineInPalette(source, current, previous, filter, columns, depth, paletteSize) {
  const mask = (1 << depth) - 1;
  for (let index = 0; index < source.length; index += 1) {
    current[index] = source[index] + pngFilterPredictor(filter, current[index - 1] ?? 0, previous[index], previous[index - 1] ?? 0);
  }
  for (let column = 0; column < columns; column += 1) {
    const bit = column * depth;
    const sample = (current[bit >> 3] >> (8 - depth - (bit & 7))) & mask;
    if (sample >= paletteSize) return false;
  }
  return true;
}

function validPngScanlines(chunks, width, height, bitsPerPixel, interlace, paletteSize) {
  const passes = (interlace ? ADAM7 : [[0, 0, 1, 1]]).map(([x, y, dx, dy]) => ({
    columns: Math.ceil((width - x) / dx), rows: Math.ceil((height - y) / dy)
  })).filter(({ columns, rows }) => columns > 0 && rows > 0)
    .map(({ columns, rows }) => ({ columns, rows, stride: 1 + Math.ceil(columns * bitsPerPixel / 8) }));
  const expected = passes.reduce((sum, { rows, stride }) => sum + rows * stride, 0);
  if (expected > REPORT_LOGO_LIMITS.maxDecodedBytes) return false;
  const compressed = Buffer.concat(chunks);
  if (compressed.length === 0) return false;
  try {
    const { buffer, engine } = inflateSync(compressed, { maxOutputLength: expected, info: true });
    if (buffer.length !== expected || engine.bytesWritten !== compressed.length) return false;
    let offset = 0;
    const checkPalette = paletteSize > 0 && paletteSize < 2 ** bitsPerPixel;
    for (const { columns, rows, stride } of passes) {
      let previous = checkPalette ? Buffer.alloc(stride - 1) : null;
      let current = checkPalette ? Buffer.alloc(stride - 1) : null;
      for (let row = 0; row < rows; row += 1, offset += stride) {
        const filter = buffer[offset];
        if (filter > 4) return false;
        if (checkPalette) {
          const samples = buffer.subarray(offset + 1, offset + stride);
          if (!indexedScanlineInPalette(samples, current, previous, filter, columns, bitsPerPixel, paletteSize)) return false;
          [previous, current] = [current, previous];
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

function validPngMetadata(type, contents) {
  if (type === 'pHYs') return contents.length === 9 && contents[8] <= 1;
  if (type === 'gAMA') return contents.length === 4 && contents.readUInt32BE(0) > 0;
  if (type === 'sRGB') return contents.length === 1 && contents[0] <= 3;
  return false;
}

/**
 * PNG yedeğinin parça yapısını, sağlama toplamlarını ve boyut sınırlarını doğrular.
 *
 * @param {Buffer} buffer - PNG baytları.
 * @returns {{ genislik: number, yukseklik: number } | null} Geçerliyse piksel ölçüleri.
 */
export function readSafePngDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 57 || buffer.length > REPORT_LOGO_LIMITS.maxBytes) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let offset = 8;
  let width;
  let height;
  let depth;
  let colour;
  let interlace;
  let paletteSize = 0;
  let afterData = false;
  let sawTransparency = false;
  const metadata = new Set();
  const data = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/u.test(type) || end + 4 > buffer.length) return null;
    if (crc32(buffer.subarray(offset + 4, end)) !== buffer.readUInt32BE(end)) return null;
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13) return null;
      width = buffer.readUInt32BE(offset + 8);
      height = buffer.readUInt32BE(offset + 12);
      depth = buffer[offset + 16];
      colour = buffer[offset + 17];
      interlace = buffer[offset + 20];
      if (!PNG_DEPTHS[colour]?.includes(depth) || buffer[offset + 18] !== 0 || buffer[offset + 19] !== 0 || interlace > 1) return null;
      if (width < 1 || height < 1 || width > REPORT_LOGO_LIMITS.maxDimension || height > REPORT_LOGO_LIMITS.maxDimension
        || width * height > REPORT_LOGO_LIMITS.maxPixels) return null;
    } else if (type === 'PLTE') {
      if (paletteSize || data.length || sawTransparency || colour === 0 || colour === 4 || length === 0 || length % 3 !== 0
        || length / 3 > (colour === 3 ? 2 ** depth : 256)) return null;
      paletteSize = length / 3;
    } else if (type === 'tRNS') {
      const validLength = colour === 0 ? length === 2
        : colour === 2 ? length === 6
          : colour === 3 && paletteSize > 0 && length > 0 && length <= paletteSize;
      if (sawTransparency || data.length || !validLength) return null;
      sawTransparency = true;
    } else if (type === 'pHYs' || type === 'gAMA' || type === 'sRGB') {
      if (data.length || (type !== 'pHYs' && paletteSize) || metadata.has(type)
        || !validPngMetadata(type, buffer.subarray(offset + 8, end))) return null;
      metadata.add(type);
    } else if (type === 'IDAT') {
      if (afterData || (colour === 3 && !paletteSize)) return null;
      data.push(buffer.subarray(offset + 8, end));
    } else if (type === 'IEND') {
      return length === 0 && end + 4 === buffer.length
        && validPngScanlines(data, width, height, depth * PNG_CHANNELS[colour], interlace, colour === 3 ? paletteSize : 0)
        ? { genislik: width, yukseklik: height } : null;
    } else {
      if (/^[A-Z]/u.test(type)) return null;
      afterData = data.length > 0;
    }
    offset = end + 4;
  }
  return null;
}

/** Windows'ta yalnızca sürücü ve paylaşım yolları tamdır; `\\logo.svg` o anki sürücüye bağlıdır. */
export function isReadableSvgPath(filePath, { isAbsolute, sep, parse } = path) {
  return typeof filePath === 'string' && isAbsolute(filePath) && (sep !== '\\' || parse(filePath).root.length > 1)
    && filePath.toLowerCase().endsWith('.svg');
}

async function readBoundedRegularFile(filePath) {
  // Doğrulama ile okuma aynı tanıtıcıda yapılır; büyüyen dosya da sınırın ötesinde okunmaz.
  const file = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size === 0 || info.size > REPORT_LOGO_LIMITS.maxBytes) return null;
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return offset === info.size ? buffer.subarray(0, offset) : null;
  } finally {
    await file.close();
  }
}

/** Kullanılabilir PNG yedeği olmayan logoda SVG gösteremeyen Word'e verilen 1 × 1 piksellik saydam görüntü. */
const TRANSPARENT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64');
/** Yalnızca SVG'den bilinen oran, tam sayı ölçüye bu kenarla çevrilir. */
const RATIO_EDGE = 4096;

/** Bir varyantın belgeyi en çok bekletebileceği süre. */
const LOAD_TIMEOUT_MS = 5_000;
/** Süren okumalar. Askıdaki dosya okuması iptal edilemez; paylaşılmasaydı her indirme sunucuda bir okumayı daha askıda bırakırdı. */
const reading = new Map();

const unavailable = (durum) => ({ durum, varlik: null });
/** PNG dışa aktarımında bir kenar en yakın tam piksele yuvarlanabilir. */
const hasRatio = ({ genislik, yukseklik }, ratio) => Math.abs(genislik - yukseklik * ratio) <= 0.5 || Math.abs(yukseklik - genislik / ratio) <= 0.5;

async function readVariant(svgPath) {
  let svg;
  try {
    svg = await readBoundedRegularFile(svgPath);
  } catch (error) {
    return unavailable(error.code === 'ENOENT' ? REPORT_LOGO_STATUS.MISSING : REPORT_LOGO_STATUS.INVALID);
  }
  const ratio = readSafeSvgRatio(svg);
  const png = await readBoundedRegularFile(`${svgPath.slice(0, -'.svg'.length)}.png`).catch(() => null);
  const dimensions = png ? readSafePngDimensions(png) : null;
  if (dimensions && (ratio === null || hasRatio(dimensions, ratio))) {
    return { durum: REPORT_LOGO_STATUS.READY, varlik: Object.freeze({ svg: ratio === null ? null : svg, png, ...dimensions }) };
  }
  if (ratio === null) return unavailable(REPORT_LOGO_STATUS.INVALID);
  // Yedeğin olmaması da kullanılamaması da geçerli SVG'yi düşürmez.
  return {
    durum: REPORT_LOGO_STATUS.FALLBACK_MISSING,
    varlik: Object.freeze({
      svg, png: TRANSPARENT_PNG,
      genislik: Math.max(1, Math.round(RATIO_EDGE * Math.min(1, ratio))), yukseklik: Math.max(1, Math.round(RATIO_EDGE / Math.max(1, ratio)))
    })
  };
}

/** Tek logo varyantını süre sınırıyla yükler; başarısızlıkta yalnızca durum kodu döner (yol ya da hata metni değil). */
async function loadVariant(source) {
  if (!source) return unavailable(REPORT_LOGO_STATUS.MISSING);
  if (source.url) return unavailable(REPORT_LOGO_STATUS.URL_UNSUPPORTED);
  if (!isReadableSvgPath(source.path)) return unavailable(REPORT_LOGO_STATUS.INVALID);
  const svgPath = source.path;
  if (!reading.has(svgPath)) reading.set(svgPath, readVariant(svgPath).finally(() => reading.delete(svgPath)));
  let timer;
  const expired = new Promise((resolve) => { timer = setTimeout(resolve, LOAD_TIMEOUT_MS, unavailable(REPORT_LOGO_STATUS.TIMED_OUT)); });
  return Promise.race([reading.get(svgPath), expired]).finally(() => clearTimeout(timer));
}

function configuredLogoSource(raw) {
  if (!raw) return null;
  if (!isReadableSvgPath(raw) && /^[a-z][a-z0-9+.-]*:\/\//iu.test(raw)) return { url: true };
  return { path: raw };
}

/**
 * Rapor belgesi için iki logo varyantını yükler.
 *
 * @param {Record<string, string|undefined>} [env] - Sunucu ortamı.
 * @returns {Promise<{ koyuZemin: object|null, acikZemin: object|null, durum: { koyuZemin: string, acikZemin: string } }>}
 */
export async function loadReportLogoAssets(env = process.env) {
  // Koyu zemin varyantı açılış ekranıyla aynı çözümü kullanır; HTTP(S) kaynağı rapor için indirilmez.
  const darkConfigured = String(env.MERGEN_ROTA_COMPANY_LOGO_PATH || env.NEXT_PUBLIC_MERGEN_ROTA_COMPANY_LOGO_URL || '').trim();
  const darkSource = companyLogoSource(env) ?? configuredLogoSource(darkConfigured);
  const lightSource = configuredLogoSource(String(env[LIGHT_BACKGROUND_LOGO_ENV] || '').trim());
  const [dark, light] = await Promise.all([
    loadVariant(darkSource),
    loadVariant(lightSource)
  ]);
  return Object.freeze({
    koyuZemin: dark.varlik,
    acikZemin: light.varlik,
    durum: Object.freeze({ koyuZemin: dark.durum, acikZemin: light.durum })
  });
}
