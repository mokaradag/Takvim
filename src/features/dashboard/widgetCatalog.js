/**
 * Bileşen panosunun kuralları: katalog, hazır düzenler, saklama ve düzenleme.
 *
 * Ana sayfa ve Raporlar aynı kuralları kendi kataloglarıyla kullanır. Düzen
 * yalnızca sunumdur: hangi bileşenin hangi sırada ve genişlikte duracağı. Bütün
 * bileşenler ekranda zaten bulunan yetkili görevlerden beslenir; düzen
 * değiştirmek yeni veri istemez. Düzen, görünüm tercihleriyle aynı kayıtta kısa
 * bir metin olarak saklanır ve okunurken burada doğrulanır.
 */

/** Her sayfanın üç hazır düzeni vardır; geri kalan bileşenler katalogdadır. */
export const READY_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'plain', label: 'Sade' }),
  Object.freeze({ id: 'standard', label: 'Varsayılan' }),
  Object.freeze({ id: 'full', label: 'Ayrıntılı' })
]);

/** Bileşen ve izin verilen boyları (sütun × satır; ızgara 12 sütundur). */
export const widget = (id, name, group, sizes, details = {}) => Object.freeze({ id, name, group, sizes: Object.freeze(sizes), ...details });

export function sizeOf(size) {
  const [columns, rows] = size.split('x').map(Number);
  return { columns, rows };
}

export function moveWidget(items, id, index) {
  const from = items.findIndex((item) => item.id === id);
  const to = Math.max(0, Math.min(items.length - 1, index));
  if (from < 0 || from === to) return items;
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function removeWidget(items, id) {
  return items.filter((item) => item.id !== id);
}

/**
 * @param {object} definition
 * @param {Array<{id: string, label: string}>} definition.groups katalog başlıkları
 * @param {Array<object>} definition.widgets `widget()` ile kurulan katalog
 * @param {Object<string, {plain: string, standard: string, full: string}>} definition.ready
 *   sayfa başına hazır düzenler; ilk sayfa bilinmeyen sayfanın karşılığıdır
 * @param {(item: object, page: string) => boolean} [definition.available] bileşen bu sayfada anlamlı mı
 */
export function createWidgetCatalog({ groups, widgets, ready, available = () => true }) {
  const byId = new Map(widgets.map((item) => [item.id, item]));
  const fallback = Object.keys(ready)[0];
  const widgetById = (id) => byId.get(id) || null;
  const itemText = ({ id, size }) => (size === byId.get(id).sizes[0] ? id : `${id}.${size}`);
  const sameLayout = (left, right) => left.map(itemText).join() === right.map(itemText).join();

  /** Aynı boyu olmayan ya da katalogdan çıkmış kayıt sessizce ayıklanır. */
  function parseItems(text) {
    const seen = new Set();
    return String(text || '').split(/[\s,]+/).flatMap((token) => {
      const [id, size] = token.split('.');
      const item = byId.get(id);
      if (!item || seen.has(id)) return [];
      seen.add(id);
      return [{ id, size: item.sizes.includes(size) ? size : item.sizes[0] }];
    });
  }

  /** "mine:counts,horizon.12x5;team:…": yalnızca kullanıcının değiştirdiği sayfalar yazılıdır. */
  function parseLayouts(value) {
    const layouts = {};
    for (const part of String(value || '').split(';')) {
      const [page, items] = part.split(':');
      if (Object.hasOwn(ready, page) && items !== undefined) layouts[page] = parseItems(items);
    }
    return layouts;
  }

  const readyLayout = (page, id = 'standard') => parseItems((ready[page] || ready[fallback])[id]);

  return Object.freeze({
    groups: Object.freeze(groups.map((group) => Object.freeze(group))),
    widgets: Object.freeze(widgets),
    available,
    widgetById,
    readyLayout,
    /** Kayıtlı düzen yoksa varsayılan gelir; varsayılan iyileştikçe kullanıcı da izler. */
    layoutFor: (value, page) => parseLayouts(value)[page] || readyLayout(page),
    storeLayout(value, page, items) {
      const layouts = { ...parseLayouts(value), [page]: items };
      if (sameLayout(items, readyLayout(page))) delete layouts[page];
      return Object.entries(layouts).map(([key, list]) => `${key}:${list.map(itemText).join(',')}`).join(';');
    },
    /** Düzen hangi hazır düzene eşit? Değiştirilmişse `null`. */
    matchReadyLayout: (items, page) => READY_LAYOUTS.find((layout) => sameLayout(items, readyLayout(page, layout.id)))?.id ?? null,
    resizeWidget: (items, id, size) => items.map((item) => (item.id === id && widgetById(id).sizes.includes(size) ? { ...item, size } : item)),
    addWidget(items, id) {
      const item = widgetById(id);
      return !item || items.some((entry) => entry.id === id) ? items : [...items, { id, size: item.sizes[0] }];
    }
  });
}
