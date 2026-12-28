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
const MAX_COLUMNS = 40;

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
  else orders.set(table, order);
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
  if (id === before || !order.includes(id)) return order;
  const rest = order.filter((item) => item !== id);
  const last = visible.findLast((item) => item !== id);
  const index = before === null ? rest.indexOf(last) + 1 : rest.indexOf(before);
  if (index < 0) return order;
  const next = [...rest.slice(0, index), id, ...rest.slice(index)];
  // Görünen sıra değişmiyorsa saklanan sıra da değişmez.
  const seen = (ids) => ids.filter((item) => visible.includes(item)).join();
  return seen(next) === seen(order) ? order : next;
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
