import { isFilterActive } from '../tasks/taskColumns.js';
import { PLAN_VIEWS, planLayout } from './planViews.js';

/** Tablo bölmesinin sütunları, çizim sırasıyla. `type`, ortak sütun süzgecinin türüdür. */
export const GANTT_COLUMNS = Object.freeze([
  { key: 'proje', label: 'Proje', width: 128, type: 'multi' },
  { key: 'keyword', label: 'Etiket', width: 104, type: 'multi' },
  { key: 'duration', label: 'Süre', width: 60, type: 'number', unit: 'g', align: 'end' },
  { key: 'plannedStart', label: 'Başlangıç', width: 90, type: 'date', align: 'end' },
  { key: 'plannedFinish', label: 'Bitiş', width: 84, type: 'date', align: 'end' },
  { key: 'targetFinish', label: 'Termin', width: 84, type: 'date', align: 'end' },
  { key: 'earlyStart', label: 'En erken başlangıç', width: 142, type: 'date', align: 'end' },
  { key: 'earlyFinish', label: 'En erken bitiş', width: 112, type: 'date', align: 'end' },
  { key: 'lateStart', label: 'En geç başlangıç', width: 130, type: 'date', align: 'end' },
  { key: 'lateFinish', label: 'En geç bitiş', width: 100, type: 'date', align: 'end' },
  { key: 'totalFloat', label: 'Bolluk', title: 'Toplam bolluk', width: 70, type: 'number', unit: 'g', align: 'end' },
  { key: 'freeFloat', label: 'Serbest bolluk', width: 116, type: 'number', unit: 'g', align: 'end' },
  { key: 'progress', label: 'İlerleme', width: 80, type: 'number', unit: '%', min: 0, max: 100, align: 'end' },
  { key: 'status', label: 'Durum', width: 118, type: 'multi' },
  { key: 'priority', label: 'Öncelik', width: 84, type: 'multi' },
  { key: 'sorumlu', label: 'Sorumlu', width: 112, type: 'multi' }
].map(Object.freeze));

const BY_KEY = new Map(GANTT_COLUMNS.map((column) => [column.key, column]));
/** Bölme genişletildikçe sırayla açılan sütunlar. */
const REVEAL_ORDER = Object.freeze(['plannedStart', 'plannedFinish', 'totalFloat', 'sorumlu']);
const COLUMN_GAP = 12;
export const MIN_NAME_WIDTH = 190;
export const MAX_NAME_WIDTH = 640;

const inOrder = (keys) => GANTT_COLUMNS.filter((column) => keys.has(column.key)).map((column) => column.key);
const widthOf = (key) => BY_KEY.get(key).width + COLUMN_GAP;
const clampName = (value) => Math.round(Math.min(MAX_NAME_WIDTH, Math.max(MIN_NAME_WIDTH, value)));

/** Kişinin bu düzende seçtiği sütunlar ve ad genişliği; kayıt yoksa ya da bozuksa düzenin açılış hâli. */
export function readGanttTable(stored, view) {
  const layout = planLayout(view);
  const entry = String(stored || '').split(';').map((part) => part.split(/[=:]/)).find(([id]) => id === layout.id);
  const width = Number(entry?.[1]);
  if (!entry || !Number.isFinite(width)) return { name: layout.name, columns: [...layout.columns] };
  return { name: clampName(width), columns: inOrder(new Set(String(entry[2] || '').split(','))) };
}

/** Seçimi öteki düzenlerin kaydına dokunmadan yazar; açılış hâli saklanmaz. */
export function writeGanttTable(stored, view, table) {
  const layout = planLayout(view);
  const columns = inOrder(new Set(table.columns));
  const initial = table.name === layout.name && columns.join() === layout.columns.join();
  return PLAN_VIEWS.flatMap(({ id }) => {
    if (id === layout.id) return initial ? [] : [`${id}=${clampName(table.name)}:${columns.join(',')}`];
    return String(stored || '').split(';').filter((part) => part.startsWith(`${id}=`));
  }).join(';');
}

/**
 * Çizilen sütunlar: seçilenler ve süzgeci etkin olanlar, `ordered` sırasıyla.
 * Görev penceresi yandayken yalnız süzgeçliler kalır.
 */
export function visibleGanttColumns(columns, filters, compact = false, ordered = GANTT_COLUMNS) {
  const chosen = new Set(columns);
  return ordered.filter((column) => (chosen.has(column.key) && !compact) || isFilterActive(filters[column.key]));
}

/** İç boşluklar ve satır eylemi düğmesi; CSS `.gantt-table` ile aynıdır. */
const TABLE_EDGES = 50;
export const ganttTableWidth = (name, columns) => name + columns.reduce((total, column) => total + column.width + COLUMN_GAP, 0) + TABLE_EDGES;

/**
 * Bölme çizgisi çekilince tablonun yeni hâli. Daraltınca önce ad kısalır, sonra
 * sondaki sütun kapanır; genişletince sıradaki sütun açılır, hepsi açıkken ad uzar.
 * Sonuç yalnızca başlangıç hâline ve toplam farka bağlıdır: çizgi geri itilince tablo eski hâline döner.
 */
export function resizeGanttTable({ name, columns }, delta, filters = {}, ordered = GANTT_COLUMNS) {
  const keys = ordered.map(column => column.key).filter(key => columns.includes(key));
  let rest = name + delta;
  while (rest < MIN_NAME_WIDTH) {
    const index = keys.findLastIndex((key) => !isFilterActive(filters[key]));
    if (index < 0) break;
    rest += widthOf(keys.splice(index, 1)[0]);
  }
  for (const key of REVEAL_ORDER) {
    if (keys.includes(key) || isFilterActive(filters[key])) continue;
    const width = widthOf(key);
    if (delta <= 0 || rest < name + width) break;
    keys.push(key);
    rest -= width;
  }
  return { name: clampName(rest), columns: inOrder(new Set(keys)) };
}

export function toggleGanttColumn(columns, key) {
  const keys = new Set(columns);
  if (!keys.delete(key)) keys.add(key);
  return inOrder(keys);
}
