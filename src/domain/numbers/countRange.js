/**
 * Sunucuda süzülen sayı sütunlarının aralığı.
 *
 * Sütun süzgeci (`numericMatchesFilter`) adresle "en az-en çok" metni olarak
 * taşınır: `3-7`, `5-`, `-2`. Uçlar dahildir; sayılan değerler tam sayıdır.
 */
const LIMIT = 2147483647;
const edge = (value, round) => (value == null || value === '' ? '' : Math.min(LIMIT, Math.max(0, round(Number(value)))));

/** Sütun süzgecinden adres metni; süzgeç yoksa boş. */
export function countRangeText(filter) {
  if (!filter) return '';
  if (filter.mode === 'before') {
    const end = edge(filter.to, Math.ceil);
    return end > 0 ? `-${end - 1}` : '1-0';
  }
  if (filter.mode === 'after') return `${edge(filter.from, Math.floor) + 1}-`;
  if (filter.mode === 'equals') return `${edge(filter.eq, Math.ceil)}-${edge(filter.eq, Math.floor)}`;
  return `${edge(filter.from, Math.ceil)}-${edge(filter.to, Math.floor)}`;
}

/** Adres metninden güvenli uçlar; tanınmayan metin süzgeç sayılmaz. */
export function parseCountRange(text) {
  const [, min, max] = /^(\d{0,10})-(\d{0,10})$/.exec(String(text ?? '')) || [];
  const read = (value) => (value ? Math.min(LIMIT, Number(value)) : null);
  return { min: read(min), max: read(max) };
}
