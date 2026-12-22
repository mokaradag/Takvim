/**
 * Liste görünümünün sütunları.
 *
 * Görev başlığı her zaman görünür. Diğer sütunlar kişiye göre gizlenebilir;
 * gizlemek yalnızca gösterimi etkiler, görev verisine ve dışa aktarıma dokunmaz.
 */
export const TASK_COLUMNS = Object.freeze([
  Object.freeze({ id: 'proje', label: 'Proje' }),
  Object.freeze({ id: 'task', label: 'Görev', required: true }),
  Object.freeze({ id: 'keyword', label: 'Etiket' }),
  Object.freeze({ id: 'sorumlu', label: 'Sorumlu' }),
  Object.freeze({ id: 'status', label: 'Durum' }),
  Object.freeze({ id: 'priority', label: 'Öncelik' }),
  Object.freeze({ id: 'progress', label: 'İlerleme' }),
  Object.freeze({ id: 'plannedStart', label: 'Başlangıç' }),
  Object.freeze({ id: 'plannedFinish', label: 'Bitiş' }),
  Object.freeze({ id: 'targetFinish', label: 'Termin' })
]);

const HIDEABLE = new Set(TASK_COLUMNS.filter((column) => !column.required).map((column) => column.id));

/** Saklanan metni geçerli sütun kimliklerine çevirir; tanınmayanlar yok sayılır. */
export function parseHiddenColumns(value = '') {
  return new Set(String(value).split(',').map((id) => id.trim()).filter((id) => HIDEABLE.has(id)));
}

export function serializeHiddenColumns(hidden) {
  return TASK_COLUMNS.filter((column) => hidden.has(column.id)).map((column) => column.id).join(',');
}

export function isFilterActive(value) {
  return Array.isArray(value) || typeof value === 'string' ? value.length > 0 : Boolean(value);
}

/**
 * Tabloda çizilen sütunlar. Süzgeci etkin olan gizli sütun da görünür:
 * kullanıcı satırların neden azaldığını görür ve süzgeci başlıktan kaldırabilir.
 */
export function visibleTaskColumns(hidden, filters = {}) {
  return new Set(TASK_COLUMNS
    .filter((column) => !hidden.has(column.id) || isFilterActive(filters[column.id]))
    .map((column) => column.id));
}
