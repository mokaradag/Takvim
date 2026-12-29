/**
 * Yinelenebilir rastgelelik ve örnek özetleri.
 *
 * Aynı tohum her zaman aynı diziyi verir; benzetimler bu yüzden aynı veri ve
 * varsayımla aynı sonucu üretir. `Math.random` hiçbir çözümlemede kullanılmaz.
 */

/** Metinden 32 bitlik tohum (FNV-1a). */
export function seedOf(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32: [0, 1) aralığında, tohumu bilinen dizi. */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sıralı örneğin yüzdelik değeri; iki gözlem arasında doğrusal okunur. */
export function quantile(sorted, share) {
  if (!sorted.length) return null;
  const place = (sorted.length - 1) * share;
  const low = Math.floor(place);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (place - low);
}

export const ascending = (values) => Float64Array.from(values).sort();
export const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
