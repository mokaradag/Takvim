import { readFile, stat } from 'node:fs/promises';
import { companyLogoSource } from './companyLogo.js';

/**
 * Bilgin Aşama 4I-C — yönetici raporu belgesine gömülecek kurum logosu varlıklarının güvenli yüklenmesi.
 *
 * Kaynaklar yalnızca sunucu ortam ayarlarıdır; rapor isteği yol seçemez ve yeni HTTP ucu yoktur.
 *   - koyu zemin (açık renkli logo, lacivert kapak): mevcut `MERGEN_ROTA_COMPANY_LOGO_PATH` çözümü aynen kullanılır;
 *   - açık zemin (beyaz zemin logosu, açık kapak ve iç sayfa üst bilgisi): `MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH`.
 * Her varyant mutlak yerel `.svg` yoludur; Word'ün SVG desteklemeyen sürümleri için aynı klasörde aynı adlı `.png`
 * yedeği zorunludur (SVG sunucuda rasterleştirilmez). URL kaynağı ağdan indirilmez. Dosya yolu, dosya içeriği ya da
 * hata ayrıntısı günlüğe yazılmaz ve dönüş değerine konmaz; yalnızca içeriksiz durum kodu döner.
 */

export const LIGHT_BACKGROUND_LOGO_ENV = 'MERGEN_ROTA_COMPANY_LOGO_LIGHT_BACKGROUND_PATH';

export const REPORT_LOGO_LIMITS = Object.freeze({
  maxBytes: 1024 * 1024,
  maxDimension: 4096,
  maxPixels: 16 * 1024 * 1024
});

/** İçeriksiz logo durum kodları (belge özelliğine ve özete yazılabilir). */
export const REPORT_LOGO_STATUS = Object.freeze({
  READY: 'var',
  MISSING: 'yok',
  URL_UNSUPPORTED: 'url_desteklenmez',
  INVALID: 'gecersiz',
  FALLBACK_MISSING: 'png_yedegi_yok'
});

const ABSOLUTE_SVG_PATH = /^(?:\\\\|[a-z]:[\\/]|\/)/iu;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/**
 * SVG metninin dar ve güvenli bir alt kümede olduğunu doğrular. Etkin içerik, dış başvuru, DTD/varlık
 * bildirimi ve animasyon reddedilir; yalnızca belge içi `#` başvurularına izin verilir.
 *
 * @param {Buffer} buffer - SVG baytları.
 * @returns {boolean} Güvenli ise true.
 */
export function isSafeSvgLogo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > REPORT_LOGO_LIMITS.maxBytes) return false;
  let text;
  try {
    text = utf8.decode(buffer).replace(/^\uFEFF/u, '');
  } catch {
    return false;
  }
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/iu.test(text)) return false;
  const forbidden = [
    /<!DOCTYPE/iu,
    /<!ENTITY/iu,
    /<\s*(?:[a-z][\w.-]*:)?(?:script|foreignObject|iframe|object|embed|audio|video|animate\w*|set|handler|listener)\b/iu,
    /\son[a-z]+\s*=/iu,
    /\b(?:xlink:)?href\s*=\s*(["'])\s*(?!#)/iu,
    /url\(\s*(["']?)\s*(?!#)/iu,
    /@import/iu,
    /javascript:/iu
  ];
  return !forbidden.some((pattern) => pattern.test(text));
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
  let dimensions = null;
  let sawData = false;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (!/^[A-Za-z]{4}$/u.test(type) || end + 4 > buffer.length) return null;
    if (crc32(buffer.subarray(offset + 4, end)) !== buffer.readUInt32BE(end)) return null;
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13) return null;
      const width = buffer.readUInt32BE(offset + 8);
      const height = buffer.readUInt32BE(offset + 12);
      const depth = buffer[offset + 16];
      const colour = buffer[offset + 17];
      const validDepth = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }[colour];
      if (!validDepth?.includes(depth) || buffer[offset + 18] !== 0 || buffer[offset + 19] !== 0 || buffer[offset + 20] > 1) return null;
      if (width < 1 || height < 1 || width > REPORT_LOGO_LIMITS.maxDimension || height > REPORT_LOGO_LIMITS.maxDimension
        || width * height > REPORT_LOGO_LIMITS.maxPixels) return null;
      dimensions = { genislik: width, yukseklik: height };
    } else if (type === 'IDAT') {
      sawData = true;
    } else if (type === 'IEND') {
      return length === 0 && end + 4 === buffer.length && sawData ? dimensions : null;
    }
    offset = end + 4;
  }
  return null;
}

/**
 * PNG parça sağlama toplamı (IEEE CRC32). Marka katmanı yapay zekâ alt sistemine bağlanmadığından rapor paket
 * modülündeki eşdeğer uygulama içe aktarılmaz.
 */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_value, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function readBoundedRegularFile(filePath) {
  const info = await stat(filePath);
  if (!info.isFile() || info.size === 0 || info.size > REPORT_LOGO_LIMITS.maxBytes) return null;
  const buffer = await readFile(filePath);
  return buffer.length === info.size ? buffer : null;
}

/** Tek logo varyantını yükler; başarısızlıkta yalnızca durum kodu döner (yol ya da hata metni değil). */
async function loadVariant(source) {
  if (!source) return { durum: REPORT_LOGO_STATUS.MISSING, varlik: null };
  if (source.url) return { durum: REPORT_LOGO_STATUS.URL_UNSUPPORTED, varlik: null };
  try {
    const svg = await readBoundedRegularFile(source.path);
    if (!svg || !isSafeSvgLogo(svg)) return { durum: REPORT_LOGO_STATUS.INVALID, varlik: null };
    let png;
    try {
      png = await readBoundedRegularFile(source.path.replace(/\.svg$/iu, '.png'));
    } catch {
      return { durum: REPORT_LOGO_STATUS.FALLBACK_MISSING, varlik: null };
    }
    const dimensions = png ? readSafePngDimensions(png) : null;
    if (!dimensions) return { durum: png ? REPORT_LOGO_STATUS.INVALID : REPORT_LOGO_STATUS.FALLBACK_MISSING, varlik: null };
    return { durum: REPORT_LOGO_STATUS.READY, varlik: Object.freeze({ svg, png, ...dimensions }) };
  } catch {
    return { durum: REPORT_LOGO_STATUS.MISSING, varlik: null };
  }
}

function lightBackgroundSource(env) {
  const raw = String(env[LIGHT_BACKGROUND_LOGO_ENV] || '').trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(raw)) return { url: true };
  return ABSOLUTE_SVG_PATH.test(raw) && /\.svg$/iu.test(raw) ? { path: raw } : { invalid: true };
}

/**
 * Rapor belgesi için iki logo varyantını yükler.
 *
 * @param {Record<string, string|undefined>} [env] - Sunucu ortamı.
 * @returns {Promise<{ koyuZemin: object|null, acikZemin: object|null, durum: { koyuZemin: string, acikZemin: string } }>}
 */
export async function loadReportLogoAssets(env = process.env) {
  // Koyu zemin varyantı açılış ekranıyla aynı çözümü kullanır; HTTP(S) kaynağı rapor için indirilmez.
  const darkSource = companyLogoSource(env);
  const lightSource = lightBackgroundSource(env);
  const [dark, light] = await Promise.all([
    loadVariant(darkSource?.url ? { url: true } : darkSource),
    lightSource?.invalid ? Promise.resolve({ durum: REPORT_LOGO_STATUS.INVALID, varlik: null }) : loadVariant(lightSource)
  ]);
  return Object.freeze({
    koyuZemin: dark.varlik,
    acikZemin: light.varlik,
    durum: Object.freeze({ koyuZemin: dark.durum, acikZemin: light.durum })
  });
}
