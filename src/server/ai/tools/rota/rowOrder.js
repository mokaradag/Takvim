import 'server-only';

/**
 * Sıralama isteğinin satır sırası.
 *
 * Sıra modelin bağımsız değişkeni değildir: sunucu, veri okunmadan önce doğrulanmış istekten kurar ve yalnızca aracın
 * kayıtlı ölçülerinden biri olabilir (`tool.rowOrders`). Nüfusu, yetkiyi ve satır sınırını değiştirmez; yalnızca sınıra
 * sığmayan nüfusta sayfanın hangi satırlarla dolduğunu belirler. Sınıra sığan nüfusta aracın kendi sırası korunur.
 */

function compareValues(left, right, direction) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -direction : direction;
}

/**
 * @param {object[]} rows Aracın kendi sırasındaki bütün satırlar (eşit değerde bu sıra korunur).
 * @param {{ limit: number, order: { metric: string, order: 'asc'|'desc' }|null, values: Record<string, (row: object) => unknown>,
 *   keys?: Record<string, (value: unknown) => unknown> }} options `keys`: yazılı değeri karşılaştırılabilir değere çevirir (ör. ondalık saat).
 * @returns {{ rows: object[], order: object|null, boundary: (page: object[], collection: string) => object }}
 *   `order`: uygulanan sıra; uygulanmadıysa `null`. `boundary`: sayfanın dışında kalan ilk değerin kanıtı.
 */
export function orderRows(rows, { limit, order, values, keys = {} }) {
  const read = order && rows.length > limit && Object.hasOwn(values, order.metric) ? values[order.metric] : null;
  if (!read) return { rows, order: null, boundary: () => ({}) };
  const valueOf = (row) => read(row) ?? null;
  const toKey = new Map(Object.entries(keys)).get(order.metric);
  const keyOf = (value) => (value === null || !toKey ? value : toKey(value));
  const direction = order.order === 'asc' ? 1 : -1;
  const ordered = rows.map((row, index) => ({ row, index, value: keyOf(valueOf(row)) }))
    .sort((left, right) => compareValues(left.value, right.value, direction) || left.index - right.index)
    .map((item) => item.row);
  return {
    rows: ordered,
    order: { metric: order.metric, order: order.order },
    boundary: (page, collection) => (page.length < ordered.length ? {
      rankingBoundary: { collection, metric: order.metric, order: order.order, returnedCount: page.length, nextValue: valueOf(ordered[page.length]) }
    } : {})
  };
}
