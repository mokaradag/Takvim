/**
 * Liste görünümünün sütunları.
 *
 * Görev başlığı her zaman görünür. Diğer sütunlar kişiye göre gizlenebilir;
 * gizlemek ve taşımak yalnızca gösterimi etkiler, görev verisine ve dışa aktarıma dokunmaz.
 * `width` sütunun alt sınırı, `type` süzgecinin türüdür.
 */
export const TASK_COLUMNS = Object.freeze([
  Object.freeze({ id: 'proje', label: 'Proje', width: 118, type: 'multi' }),
  Object.freeze({ id: 'task', label: 'Görev', width: 160, type: 'text', required: true }),
  Object.freeze({ id: 'keyword', label: 'Etiket', width: 84, type: 'multi' }),
  Object.freeze({ id: 'sorumlu', label: 'Sorumlu', width: 80, type: 'multi' }),
  Object.freeze({ id: 'status', label: 'Durum', width: 112, type: 'multi' }),
  Object.freeze({ id: 'priority', label: 'Öncelik', width: 72, type: 'multi' }),
  Object.freeze({ id: 'progress', label: 'İlerleme', width: 84, type: 'number' }),
  Object.freeze({ id: 'plannedStart', label: 'Başlangıç', width: 96, type: 'date' }),
  Object.freeze({ id: 'plannedFinish', label: 'Bitiş', width: 88, type: 'date' }),
  Object.freeze({ id: 'targetFinish', label: 'Termin', width: 86, type: 'date' })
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

/** Görev penceresi listenin yanındayken kalan sütunlar. */
export const COMPACT_COLUMNS = Object.freeze(['task', 'status', 'targetFinish']);

/**
 * Tabloda çizilen sütunlar, `ordered` sırasıyla. Süzgeci etkin olan gizli sütun da görünür:
 * kullanıcı satırların neden azaldığını görür ve süzgeci başlıktan kaldırabilir.
 * Yalnızca `only` verilirse geçici olarak daralır; kişinin seçimi değişmez.
 */
export function visibleTaskColumns(hidden, filters = {}, only = null, ordered = TASK_COLUMNS) {
  return new Set(ordered
    .filter((column) => (!hidden.has(column.id) && (!only || only.includes(column.id))) || isFilterActive(filters[column.id]))
    .map((column) => column.id));
}
