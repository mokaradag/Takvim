/**
 * Sunucuda süzülen sayı sütunlarının aralığı.
 *
 * Sütun süzgeci (`numericMatchesFilter`) adresle "en az-en çok" metni olarak
 * taşınır: `3-7`, `5-`, `-2`. Uçlar dahildir; sayılan değerler tam sayıdır.
 */
const LIMIT = 2147483647;
export function countRangeText(filter) {
  if (!filter) return '';
  const number = (value) => value == null || value === '' ? null : Number(value);
  let from = number(filter.from);
  let to = number(filter.to);
  if (filter.mode === 'equals') from = to = number(filter.eq);
  if (filter.mode === 'before' && to != null) to = Math.ceil(to) - 1;
  if (filter.mode === 'after' && from != null) from = Math.floor(from) + 1;
  if ((from != null && from > LIMIT) || (to != null && to < 0)) return '1-0';
  const min = from == null ? '' : Math.max(0, Math.ceil(from));
  const max = to == null ? '' : Math.min(LIMIT, Math.floor(to));
  return `${min}-${max}`;
}

export function parseCountRange(text) {
  const [, min, max] = /^(\d{0,10})-(\d{0,10})$/.exec(String(text ?? '')) || [];
  const read = (value) => (value ? Math.min(LIMIT, Number(value)) : null);
  return { min: read(min), max: read(max) };
}
