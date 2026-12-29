/**
 * Tablo sütunlarının kişisel sırası.
 *
 * Her tablonun sırası tek bir metinde, tablo adıyla saklanır: `liste=task,proje;ekip=…`.
 * Kimlikler kararlıdır; etiket ya da dil değişse de sıra korunur. Sıra yalnızca
 * gösterimdir: tabloya kimlik eklemez, dolayısıyla kullanıcıya kapalı bir sütunu açamaz.
 */
export const COLUMN_ORDERINGS = Object.freeze([
  { id: 'ikisi', label: 'Başlık ve menü' },
  { id: 'baslik', label: 'Yalnız başlık' },
  { id: 'menu', label: 'Yalnız menü' }
].map(Object.freeze));

export const resolveColumnOrdering = (value) => (COLUMN_ORDERINGS.some(({ id }) => id === value) ? value : COLUMN_ORDERINGS[0].id);

const IDENTIFIER = /^[A-Za-z][\w-]{0,39}$/;
const MAX_TABLES = 40;
export const MAX_COLUMNS = 40;

export const columnKey = (column) => column.key ?? column.id;

/** Saklanan metin; bozuk ya da tekrarlanan kayıtlar atılır, ölçüsü sınırlı kalır. */
export function parseColumnOrders(stored) {
  const orders = new Map();
  for (const entry of String(stored || '').split(';')) {
    const [table, list, ...rest] = entry.split('=');
    if (rest.length || !IDENTIFIER.test(table) || orders.has(table) || orders.size === MAX_TABLES) continue;
    const ids = [...new Set(String(list || '').split(',').filter((id) => IDENTIFIER.test(id)))].slice(0, MAX_COLUMNS);
    if (ids.length) orders.set(table, ids);
  }
  return orders;
}

/** Tek tablonun sırasını yazar; açılış sırası saklanmaz, öteki tablolara dokunulmaz. */
export function writeColumnOrder(stored, table, order, initial) {
  const orders = parseColumnOrders(stored);
  if (order.join() === initial.join()) orders.delete(table);
  else if (IDENTIFIER.test(table)) {
    const ids = [...new Set(order.filter(id => IDENTIFIER.test(id)))].slice(0, MAX_COLUMNS);
    if (ids.length) {
      if (!orders.has(table) && orders.size === MAX_TABLES) orders.delete(orders.keys().next().value);
      orders.set(table, ids);
    }
  }
  return [...orders].map(([id, ids]) => `${id}=${ids.join(',')}`).join(';');
}

/**
 * Saklanan sırayı tablonun bugünkü sütunlarına uygular. Kaldırılan sütunun kaydı
 * yok sayılır; sonradan eklenen sütun, açılış sırasında kendinden önce gelenin ardına girer.
 */
export function resolveColumnOrder(initial, saved = []) {
  const known = new Set(initial);
  const order = [...new Set(saved)].filter((id) => known.has(id));
  if (!order.length) return [...initial];
  initial.forEach((id, index) => {
    if (order.includes(id)) return;
    const previous = initial.slice(0, index).findLast((item) => order.includes(item));
    order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, id);
  });
  return order;
}

/**
 * Sütunu `before` sütununun önüne, `before` boşsa görünen son sütunun ardına taşır.
 * Gizli sütunlar kendi yerlerinde kalır.
 */
export function moveColumn(order, id, before = null, visible = order) {
  const available = new Set(visible);
  const shown = order.filter(item => available.has(item));
  if (id === before || !shown.includes(id) || (before !== null && !shown.includes(before))) return order;
  const next = shown.filter(item => item !== id);
  next.splice(before === null ? next.length : next.indexOf(before), 0, id);
  if (next.every((item, index) => item === shown[index])) return order;
  const replacements = next.values();
  return order.map(item => available.has(item) ? replacements.next().value : item);
}

/** Bir adım sola (-1) ya da sağa (1) taşımanın hedefi; kenarda `undefined`. */
export function stepTarget(visible, id, direction) {
  const index = visible.indexOf(id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= visible.length) return undefined;
  return direction < 0 ? visible[next] : visible[next + 1] ?? null;
}

/** İmlecin bırakacağı yer: ortası imlecin solunda kalan sütun sayısı. */
export const dropIndex = (centers, x) => centers.filter((center) => center < x).length;
